import 'dotenv/config';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { disconnectDatabase, prisma } from '../src/config/database.js';

describe('BallEvent Prisma schema integration', () => {
  const runId = crypto.randomUUID();
  const createdMatchIds = [];
  let testMatch;
  let testInnings;
  let otherMatch;
  let otherInnings;

  before(async () => {
    testMatch = await prisma.match.create({
      data: {
        title: `__test_match_${runId}_primary`,
        teamA: 'Test Team A',
        teamB: 'Test Team B',
        status: 'LIVE',
      },
    });
    createdMatchIds.push(testMatch.id);

    testInnings = await prisma.innings.create({
      data: {
        matchId: testMatch.id,
        inningsNumber: 1,
        battingTeam: 'Test Team A',
        bowlingTeam: 'Test Team B',
      },
    });

    otherMatch = await prisma.match.create({
      data: {
        title: `__test_match_${runId}_other`,
        teamA: 'Test Team C',
        teamB: 'Test Team D',
        status: 'UPCOMING',
      },
    });
    createdMatchIds.push(otherMatch.id);

    otherInnings = await prisma.innings.create({
      data: {
        matchId: otherMatch.id,
        inningsNumber: 1,
        battingTeam: 'Test Team C',
        bowlingTeam: 'Test Team D',
      },
    });
  });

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

  test('inserts three BallEvents with sequence numbers 1, 2, and 3', async () => {
    const events = await prisma.$transaction([
      prisma.ballEvent.create({
        data: {
          matchId: testMatch.id,
          inningsId: testInnings.id,
          seq: 1,
          overNumber: 1,
          ballNumber: 1,
          batterRuns: 1,
          totalRuns: 1,
        },
      }),
      prisma.ballEvent.create({
        data: {
          matchId: testMatch.id,
          inningsId: testInnings.id,
          seq: 2,
          overNumber: 1,
          ballNumber: 2,
          batterRuns: 4,
          totalRuns: 4,
        },
      }),
      prisma.ballEvent.create({
        data: {
          matchId: testMatch.id,
          inningsId: testInnings.id,
          seq: 3,
          overNumber: 1,
          ballNumber: 3,
          wideRuns: 1,
          totalRuns: 1,
          isLegal: false,
        },
      }),
    ]);

    assert.equal(events.length, 3);
    assert.deepEqual(
      events.map((event) => event.seq),
      [1, 2, 3]
    );
  });

  test('queries events with seq > 1 ordered ascending and returns only 2 and 3', async () => {
    const events = await prisma.ballEvent.findMany({
      where: {
        matchId: testMatch.id,
        seq: { gt: 1 },
      },
      orderBy: { seq: 'asc' },
    });

    assert.equal(events.length, 2);
    assert.deepEqual(
      events.map((event) => event.seq),
      [2, 3]
    );
    assert.equal(events[0].batterRuns, 4);
    assert.equal(events[1].wideRuns, 1);
    assert.equal(events[1].isLegal, false);
  });

  test('rejects duplicate sequence number for the same match', async () => {
    await assert.rejects(
      () =>
        prisma.ballEvent.create({
          data: {
            matchId: testMatch.id,
            inningsId: testInnings.id,
            seq: 2,
            overNumber: 1,
            ballNumber: 4,
          },
        }),
      (error) => error?.code === 'P2002'
    );
  });

  test('rejects associating an Innings from another match with the test match BallEvent', async () => {
    await assert.rejects(
      () =>
        prisma.ballEvent.create({
          data: {
            matchId: testMatch.id,
            inningsId: otherInnings.id,
            seq: 4,
            overNumber: 1,
            ballNumber: 4,
          },
        }),
      (error) => error?.code === 'P2003'
    );
  });
});
