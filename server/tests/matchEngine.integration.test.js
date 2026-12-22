import 'dotenv/config';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, describe, test } from 'node:test';
import { disconnectDatabase, prisma } from '../src/config/database.js';
import { processBallEvent } from '../src/services/matchEngine.service.js';
import { AppError } from '../src/utils/errors.js';

describe('Match Engine integration', () => {
  const runId = crypto.randomUUID();
  const createdMatchIds = [];

  async function createLiveMatchWithInnings(label, { status = 'LIVE', inningsNumber = 1 } = {}) {
    const match = await prisma.match.create({
      data: {
        title: `__engine_test_${runId}_${label}`,
        teamA: 'Alpha XI',
        teamB: 'Beta XI',
        status,
        currentInnings: inningsNumber,
      },
    });
    createdMatchIds.push(match.id);

    const innings = await prisma.innings.create({
      data: {
        matchId: match.id,
        inningsNumber,
        battingTeam: 'Alpha XI',
        bowlingTeam: 'Beta XI',
      },
    });

    return { match, innings };
  }

  after(async () => {
    try {
      if (createdMatchIds.length > 0) {
        await prisma.match.deleteMany({
          where: { id: { in: createdMatchIds } },
        });
      }
    } finally {
      await disconnectDatabase();
    }
  });

  test('Test A-D: legal four, wide, no-ball, and wicket updates', async () => {
    const { match, innings } = await createLiveMatchWithInnings('abcd');

    // Test A: Successful legal delivery (4 runs)
    const resA = await processBallEvent({
      matchId: match.id,
      inningsId: innings.id,
      outcome: { batterRuns: 4 },
    });
    assert.equal(resA.ballEvent.seq, 1);
    assert.equal(resA.ballEvent.overNumber, 0);
    assert.equal(resA.ballEvent.ballNumber, 1);
    assert.equal(resA.ballEvent.totalRuns, 4);
    assert.equal(resA.ballEvent.isLegal, true);
    assert.equal(resA.innings.totalRuns, 4);
    assert.equal(resA.innings.legalBalls, 1);

    // Test B: Wide delivery after legal delivery
    const resB = await processBallEvent({
      matchId: match.id,
      inningsId: innings.id,
      outcome: { wideRuns: 1 },
    });
    assert.equal(resB.ballEvent.seq, 2);
    assert.equal(resB.ballEvent.overNumber, 0);
    assert.equal(resB.ballEvent.ballNumber, 2);
    assert.equal(resB.ballEvent.isLegal, false);
    assert.equal(resB.ballEvent.totalRuns, 1);
    assert.equal(resB.innings.legalBalls, 1);
    assert.equal(resB.innings.totalRuns, 5);

    // Test C: No-ball delivery with batter runs
    const resC = await processBallEvent({
      matchId: match.id,
      inningsId: innings.id,
      outcome: { noBallRuns: 1, batterRuns: 2 },
    });
    assert.equal(resC.ballEvent.seq, 3);
    assert.equal(resC.ballEvent.overNumber, 0);
    assert.equal(resC.ballEvent.ballNumber, 2);
    assert.equal(resC.ballEvent.isLegal, false);
    assert.equal(resC.ballEvent.totalRuns, 3);
    assert.equal(resC.innings.legalBalls, 1);
    assert.equal(resC.innings.totalRuns, 8);

    // Test D: Wicket on a legal delivery
    const resD = await processBallEvent({
      matchId: match.id,
      inningsId: innings.id,
      outcome: { dismissalType: 'BOWLED' },
    });
    assert.equal(resD.ballEvent.seq, 4);
    assert.equal(resD.ballEvent.dismissalType, 'BOWLED');
    assert.equal(resD.ballEvent.isLegal, true);
    assert.equal(resD.innings.wickets, 1);
    assert.equal(resD.innings.legalBalls, 2);
  });

  test('Test E: sequential and match-wide sequence allocation across innings', async () => {
    const { match, innings: innings1 } = await createLiveMatchWithInnings('seq');

    const r1 = await processBallEvent({
      matchId: match.id,
      inningsId: innings1.id,
      outcome: { batterRuns: 1 },
    });
    const r2 = await processBallEvent({
      matchId: match.id,
      inningsId: innings1.id,
      outcome: { batterRuns: 2 },
    });

    const innings2 = await prisma.innings.create({
      data: {
        matchId: match.id,
        inningsNumber: 2,
        battingTeam: 'Beta XI',
        bowlingTeam: 'Alpha XI',
      },
    });
    await prisma.match.update({
      where: { id: match.id },
      data: { currentInnings: 2 },
    });

    const r3 = await processBallEvent({
      matchId: match.id,
      inningsId: innings2.id,
      outcome: { batterRuns: 6 },
    });

    assert.deepEqual([r1.ballEvent.seq, r2.ballEvent.seq, r3.ballEvent.seq], [1, 2, 3]);
    assert.equal(r3.ballEvent.overNumber, 0);
    assert.equal(r3.ballEvent.ballNumber, 1);
  });

  test('Test F: rejects invalid inputs without partial DB writes', async () => {
    const { match, innings } = await createLiveMatchWithInnings('invalid-input');

    const invalidCases = [
      { batterRuns: -1 },
      { batterRuns: 1.5 },
      { dismissalType: 'NOT_A_DISMISSAL' },
      { wideRuns: 1, noBallRuns: 1 },
    ];

    for (const outcome of invalidCases) {
      await assert.rejects(
        () =>
          processBallEvent({
            matchId: match.id,
            inningsId: innings.id,
            outcome,
          }),
        (err) => err instanceof AppError && err.statusCode === 400
      );
    }

    const matchAfter = await prisma.match.findUnique({ where: { id: match.id } });
    const eventCount = await prisma.ballEvent.count({ where: { matchId: match.id } });
    assert.equal(matchAfter.lastSeq, 0);
    assert.equal(eventCount, 0);
  });

  test('Test G: rejects mismatched match and innings and rolls back sequence increment', async () => {
    const { match: match1 } = await createLiveMatchWithInnings('mismatch-1');
    const { innings: innings2 } = await createLiveMatchWithInnings('mismatch-2');

    await assert.rejects(
      () =>
        processBallEvent({
          matchId: match1.id,
          inningsId: innings2.id,
          outcome: { batterRuns: 1 },
        }),
      (err) => err instanceof AppError && err.code === 'INNINGS_MATCH_MISMATCH'
    );

    const matchAfter = await prisma.match.findUnique({ where: { id: match1.id } });
    const inningsAfter = await prisma.innings.findUnique({ where: { id: innings2.id } });
    const eventCount = await prisma.ballEvent.count({ where: { matchId: match1.id } });
    assert.equal(matchAfter.lastSeq, 0);
    assert.equal(inningsAfter.totalRuns, 0);
    assert.equal(inningsAfter.legalBalls, 0);
    assert.equal(eventCount, 0);
  });

  test('Test H: concurrent sequence allocation with 10 simultaneous requests', async () => {
    const { match, innings } = await createLiveMatchWithInnings('concurrent');

    const outcomes = [
      { batterRuns: 1 },
      { batterRuns: 4 },
      { wideRuns: 1 },
      { batterRuns: 0 },
      { noBallRuns: 1, batterRuns: 1 },
      { batterRuns: 6 },
      { byeRuns: 1 },
      { legByeRuns: 2 },
      { batterRuns: 2 },
      { batterRuns: 0, dismissalType: 'CAUGHT' },
    ];

    const results = await Promise.all(
      outcomes.map((outcome) =>
        processBallEvent({
          matchId: match.id,
          inningsId: innings.id,
          outcome,
        })
      )
    );

    assert.equal(results.length, 10);

    const events = await prisma.ballEvent.findMany({
      where: { matchId: match.id },
      orderBy: { seq: 'asc' },
    });

    assert.equal(events.length, 10);
    assert.deepEqual(
      events.map((e) => e.seq),
      [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
    );

    const finalMatch = await prisma.match.findUnique({ where: { id: match.id } });
    const finalInnings = await prisma.innings.findUnique({ where: { id: innings.id } });

    const expectedTotalRuns = events.reduce((sum, e) => sum + e.totalRuns, 0);
    const expectedLegalBalls = events.filter((e) => e.isLegal).length;
    const expectedWickets = events.filter((e) => e.dismissalType !== null).length;

    assert.equal(finalMatch.lastSeq, 10);
    assert.equal(finalInnings.totalRuns, expectedTotalRuns);
    assert.equal(finalInnings.legalBalls, expectedLegalBalls);
    assert.equal(finalInnings.wickets, expectedWickets);
  });
});
