import 'dotenv/config';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, describe, test } from 'node:test';
import { DismissalType, MatchStatus } from '@prisma/client';
import { disconnectDatabase, prisma } from '../src/config/database.js';
import { processBallEvent } from '../src/services/matchEngine.service.js';
import { runSimulationStep } from '../src/services/matchSimulator.service.js';

describe('Match completion and second-innings target rules', () => {
  const runId = crypto.randomUUID().slice(0, 8);
  const createdMatchIds = [];

  async function createChaseFixture({
    label,
    firstRuns = 180,
    secondRuns = 180,
    secondWickets = 3,
    secondLegalBalls = 104,
  }) {
    const match = await prisma.match.create({
      data: {
        title: `__completion_${label}_${runId}`,
        teamA: 'India',
        teamB: 'Australia',
        status: MatchStatus.LIVE,
        currentInnings: 2,
        lastSeq: 10,
      },
    });
    createdMatchIds.push(match.id);

    const inn1 = await prisma.innings.create({
      data: {
        matchId: match.id,
        inningsNumber: 1,
        battingTeam: 'India',
        bowlingTeam: 'Australia',
        totalRuns: firstRuns,
        wickets: 6,
        legalBalls: 120,
      },
    });

    const inn2 = await prisma.innings.create({
      data: {
        matchId: match.id,
        inningsNumber: 2,
        battingTeam: 'Australia',
        bowlingTeam: 'India',
        totalRuns: secondRuns,
        wickets: secondWickets,
        legalBalls: secondLegalBalls,
      },
    });

    return { match, inn1, inn2 };
  }

  after(async () => {
    try {
      if (createdMatchIds.length > 0) {
        await prisma.match.deleteMany({ where: { id: { in: createdMatchIds } } });
      }
    } finally {
      await disconnectDatabase();
    }
  });

  test('A, G, H, I: chasing team reaches target in 18th over -> immediate completion, rejects extra balls, stops simulator', async () => {
    const { match, inn2 } = await createChaseFixture({
      label: 'chase_18th',
      firstRuns: 180,
      secondRuns: 180,
      secondWickets: 4,
      secondLegalBalls: 104, // 17.2 overs
    });

    const res = await processBallEvent({
      matchId: match.id,
      inningsId: inn2.id,
      outcome: { batterRuns: 1 },
    });

    assert.equal(res.innings.totalRuns, 181);
    assert.equal(res.matchCompleted, true);
    assert.equal(res.matchResult.winner, 'Australia');
    assert.equal(res.matchResult.resultText, 'Australia won by 6 wickets');

    const dbMatch = await prisma.match.findUnique({ where: { id: match.id } });
    assert.equal(dbMatch.status, MatchStatus.COMPLETED);
    assert.equal(dbMatch.lastSeq, 11);

    // G: submitting another ball after completion is rejected and stores no extra ball
    await assert.rejects(
      () =>
        processBallEvent({
          matchId: match.id,
          inningsId: inn2.id,
          outcome: { batterRuns: 1 },
        }),
      (err) => err.code === 'MATCH_NOT_LIVE'
    );

    const ballCount = await prisma.ballEvent.count({ where: { matchId: match.id } });
    assert.equal(ballCount, 1);

    // H: simulator does not generate another ball after completion
    const shouldContinue = await runSimulationStep(match.id);
    assert.equal(shouldContinue, false);
    const ballCountAfterSim = await prisma.ballEvent.count({ where: { matchId: match.id } });
    assert.equal(ballCountAfterSim, 1);
  });

  test('B: chasing team reaches target with a six -> immediate completion', async () => {
    const { match, inn2 } = await createChaseFixture({
      label: 'chase_six',
      firstRuns: 150,
      secondRuns: 147,
      secondWickets: 2,
      secondLegalBalls: 90,
    });

    const res = await processBallEvent({
      matchId: match.id,
      inningsId: inn2.id,
      outcome: { batterRuns: 6 },
    });

    assert.equal(res.innings.totalRuns, 153);
    assert.equal(res.matchCompleted, true);
    assert.equal(res.matchResult.winner, 'Australia');
    assert.equal(res.matchResult.resultText, 'Australia won by 8 wickets');
  });

  test('C: chasing team reaches target via wide or no-ball -> immediate completion', async () => {
    const wideFixture = await createChaseFixture({
      label: 'chase_wide',
      firstRuns: 120,
      secondRuns: 120,
      secondWickets: 5,
      secondLegalBalls: 110,
    });

    const wideRes = await processBallEvent({
      matchId: wideFixture.match.id,
      inningsId: wideFixture.inn2.id,
      outcome: { wideRuns: 1 },
    });
    assert.equal(wideRes.innings.totalRuns, 121);
    assert.equal(wideRes.ballEvent.isLegal, false);
    assert.equal(wideRes.matchCompleted, true);
    assert.equal(wideRes.matchResult.winner, 'Australia');

    const nbFixture = await createChaseFixture({
      label: 'chase_noball',
      firstRuns: 130,
      secondRuns: 130,
      secondWickets: 3,
      secondLegalBalls: 115,
    });

    const nbRes = await processBallEvent({
      matchId: nbFixture.match.id,
      inningsId: nbFixture.inn2.id,
      outcome: { noBallRuns: 1 },
    });
    assert.equal(nbRes.innings.totalRuns, 131);
    assert.equal(nbRes.ballEvent.isLegal, false);
    assert.equal(nbRes.matchCompleted, true);
    assert.equal(nbRes.matchResult.winner, 'Australia');
  });

  test('D: chasing team all out before target -> first-innings team wins', async () => {
    const { match, inn2 } = await createChaseFixture({
      label: 'all_out_short',
      firstRuns: 160,
      secondRuns: 145,
      secondWickets: 9,
      secondLegalBalls: 100,
    });

    const res = await processBallEvent({
      matchId: match.id,
      inningsId: inn2.id,
      outcome: { dismissalType: DismissalType.BOWLED },
    });

    assert.equal(res.innings.wickets, 10);
    assert.equal(res.matchCompleted, true);
    assert.equal(res.matchResult.winner, 'India');
    assert.equal(res.matchResult.resultText, 'India won by 15 runs');
  });

  test('E: chasing team finishes 20 overs with fewer runs -> first-innings team wins', async () => {
    const { match, inn2 } = await createChaseFixture({
      label: 'overs_short',
      firstRuns: 170,
      secondRuns: 164,
      secondWickets: 6,
      secondLegalBalls: 119,
    });

    const res = await processBallEvent({
      matchId: match.id,
      inningsId: inn2.id,
      outcome: { batterRuns: 2 },
    });

    assert.equal(res.innings.legalBalls, 120);
    assert.equal(res.innings.totalRuns, 166);
    assert.equal(res.matchCompleted, true);
    assert.equal(res.matchResult.winner, 'India');
    assert.equal(res.matchResult.resultText, 'India won by 4 runs');
  });

  test('F: both teams finish with equal runs -> match is marked as a tie', async () => {
    const { match, inn2 } = await createChaseFixture({
      label: 'tie_match',
      firstRuns: 175,
      secondRuns: 174,
      secondWickets: 7,
      secondLegalBalls: 119,
    });

    const res = await processBallEvent({
      matchId: match.id,
      inningsId: inn2.id,
      outcome: { batterRuns: 1 },
    });

    assert.equal(res.innings.legalBalls, 120);
    assert.equal(res.innings.totalRuns, 175);
    assert.equal(res.matchCompleted, true);
    assert.equal(res.matchResult.isTie, true);
    assert.equal(res.matchResult.winner, null);
    assert.equal(res.matchResult.resultText, 'Match tied');
  });
});
