import 'dotenv/config';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, describe, test } from 'node:test';
import { DismissalType } from '@prisma/client';
import { disconnectDatabase, prisma } from '../src/config/database.js';
import {
  createMatchSimulator,
  DEMO_MATCH_ID,
  ensureDemoMatch,
  generateBallOutcome,
  runSimulationStep,
} from '../src/services/matchSimulator.service.js';

const VALID_DISMISSALS = new Set(Object.values(DismissalType));

describe('Match Simulator integration', () => {
  const runId = crypto.randomUUID();
  const createdMatchIds = [];

  async function createTestMatch(label, { currentInnings = 1, lastSeq = 0, legalBalls = 0 } = {}) {
    const match = await prisma.match.create({
      data: {
        title: `__sim_test_${runId}_${label}`,
        teamA: 'India',
        teamB: 'Australia',
        status: 'LIVE',
        currentInnings,
        lastSeq,
      },
    });
    createdMatchIds.push(match.id);

    const innings = await prisma.innings.create({
      data: {
        matchId: match.id,
        inningsNumber: currentInnings,
        battingTeam: currentInnings === 1 ? 'India' : 'Australia',
        bowlingTeam: currentInnings === 1 ? 'Australia' : 'India',
        legalBalls,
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

  test('Test A: outcome generation satisfies Match Engine contract and covers categories', () => {
    const categories = new Set();

    for (let i = 0; i < 1000; i += 1) {
      const outcome = generateBallOutcome();
      const runFields = [
        outcome.batterRuns,
        outcome.wideRuns,
        outcome.noBallRuns,
        outcome.byeRuns,
        outcome.legByeRuns,
        outcome.penaltyRuns,
      ];

      for (const value of runFields) {
        assert.equal(Number.isInteger(value), true);
        assert.equal(value >= 0, true);
      }

      assert.equal(outcome.wideRuns > 0 && outcome.noBallRuns > 0, false);

      if (outcome.dismissalType !== null) {
        assert.equal(VALID_DISMISSALS.has(outcome.dismissalType), true);
        categories.add('wicket');
      } else if (outcome.wideRuns > 0) {
        categories.add('wide');
      } else if (outcome.noBallRuns > 0) {
        categories.add('noBall');
      } else {
        categories.add(`runs_${outcome.batterRuns}`);
      }
    }

    for (const expected of [
      'runs_0',
      'runs_1',
      'runs_2',
      'runs_3',
      'runs_4',
      'runs_6',
      'wide',
      'noBall',
      'wicket',
    ]) {
      assert.equal(categories.has(expected), true, `Missing outcome category: ${expected}`);
    }
  });

  test('Test B: demo initialization is idempotent and preserves existing state', async () => {
    const first = await ensureDemoMatch();
    const countBefore = await prisma.ballEvent.count({ where: { matchId: DEMO_MATCH_ID } });

    const second = await ensureDemoMatch();
    const matches = await prisma.match.findMany({ where: { id: DEMO_MATCH_ID } });
    const firstInnings = await prisma.innings.findMany({
      where: { matchId: DEMO_MATCH_ID, inningsNumber: 1 },
    });
    const countAfter = await prisma.ballEvent.count({ where: { matchId: DEMO_MATCH_ID } });

    assert.equal(first.match.id, DEMO_MATCH_ID);
    assert.equal(second.match.id, DEMO_MATCH_ID);
    assert.equal(second.innings.id, first.innings.id);
    assert.equal(matches.length, 1);
    assert.equal(firstInnings.length, 1);
    assert.equal(countAfter >= countBefore, true);
  });

  test('Test C: simulator processes BallEvents through Match Engine', async () => {
    const { match, innings } = await createTestMatch('exec');
    const simulator = createMatchSimulator(match.id, { intervalMs: 50 });

    const started = simulator.start();
    assert.equal(started, true);
    assert.equal(simulator.start(), false);

    const deadline = Date.now() + 15000;
    let eventCount = 0;
    while (Date.now() < deadline) {
      eventCount = await prisma.ballEvent.count({ where: { matchId: match.id } });
      if (eventCount >= 2) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }

    await simulator.stop();

    const events = await prisma.ballEvent.findMany({
      where: { matchId: match.id },
      orderBy: { seq: 'asc' },
    });
    const updatedInnings = await prisma.innings.findUnique({ where: { id: innings.id } });

    assert.equal(events.length >= 2, true);
    assert.deepEqual(
      events.map((e) => e.seq),
      events.map((_, idx) => idx + 1)
    );
    assert.equal(
      updatedInnings.totalRuns,
      events.reduce((sum, e) => sum + e.totalRuns, 0)
    );
  });

  test('Test D: simulator prevents overlapping ticks when processing exceeds interval', async () => {
    let activeTicks = 0;
    let maxConcurrentTicks = 0;
    let completedTicks = 0;

    const simulator = createMatchSimulator(crypto.randomUUID(), {
      intervalMs: 20,
      stepFn: async () => {
        activeTicks += 1;
        maxConcurrentTicks = Math.max(maxConcurrentTicks, activeTicks);
        await new Promise((resolve) => setTimeout(resolve, 120));
        activeTicks -= 1;
        completedTicks += 1;
        return completedTicks < 3;
      },
    });

    simulator.start();
    await new Promise((resolve) => setTimeout(resolve, 500));
    await simulator.stop();

    assert.equal(maxConcurrentTicks, 1);
    assert.equal(completedTicks, 3);
  });

  test('Test E: stop waits for pending tick and prevents further events', async () => {
    let ticksStarted = 0;
    let ticksFinished = 0;

    const simulator = createMatchSimulator(crypto.randomUUID(), {
      intervalMs: 20,
      stepFn: async () => {
        ticksStarted += 1;
        await new Promise((resolve) => setTimeout(resolve, 120));
        ticksFinished += 1;
        return true;
      },
    });

    simulator.start();
    await new Promise((resolve) => setTimeout(resolve, 60));
    await simulator.stop();

    const finishedAtStop = ticksFinished;
    await new Promise((resolve) => setTimeout(resolve, 150));

    assert.equal(ticksStarted, finishedAtStop);
    assert.equal(ticksFinished, finishedAtStop);
    assert.equal(simulator.isRunning(), false);
  });

  test('Test F: transitions from innings 1 to innings 2 and preserves match-wide seq', async () => {
    const { match } = await createTestMatch('transition', {
      currentInnings: 1,
      lastSeq: 5,
      legalBalls: 119,
    });

    const shouldContinue = await runSimulationStep(match.id, {
      generateOutcome: () => ({
        batterRuns: 1,
        wideRuns: 0,
        noBallRuns: 0,
        byeRuns: 0,
        legByeRuns: 0,
        penaltyRuns: 0,
        dismissalType: null,
      }),
    });

    assert.equal(shouldContinue, true);

    const updatedMatch = await prisma.match.findUnique({ where: { id: match.id } });
    const inningsList = await prisma.innings.findMany({
      where: { matchId: match.id },
      orderBy: { inningsNumber: 'asc' },
    });

    assert.equal(updatedMatch.currentInnings, 2);
    assert.equal(updatedMatch.lastSeq, 6);
    assert.equal(inningsList.length, 2);
    assert.equal(inningsList[1].battingTeam, 'Australia');

    await runSimulationStep(match.id, {
      generateOutcome: () => ({
        batterRuns: 4,
        wideRuns: 0,
        noBallRuns: 0,
        byeRuns: 0,
        legByeRuns: 0,
        penaltyRuns: 0,
        dismissalType: null,
      }),
    });

    const secondInningsBall = await prisma.ballEvent.findUnique({
      where: { matchId_seq: { matchId: match.id, seq: 7 } },
    });
    assert.equal(secondInningsBall.inningsId, inningsList[1].id);
    assert.equal(secondInningsBall.overNumber, 0);
    assert.equal(secondInningsBall.ballNumber, 1);
  });

  test('Test G: completes match at end of innings 2 and stops generating balls', async () => {
    const { match } = await createTestMatch('complete', {
      currentInnings: 2,
      lastSeq: 200,
      legalBalls: 119,
    });

    const shouldContinue = await runSimulationStep(match.id, {
      generateOutcome: () => ({
        batterRuns: 2,
        wideRuns: 0,
        noBallRuns: 0,
        byeRuns: 0,
        legByeRuns: 0,
        penaltyRuns: 0,
        dismissalType: null,
      }),
    });

    assert.equal(shouldContinue, false);

    const completedMatch = await prisma.match.findUnique({ where: { id: match.id } });
    assert.equal(completedMatch.status, 'COMPLETED');
    assert.equal(completedMatch.lastSeq, 201);

    const afterComplete = await runSimulationStep(match.id);
    assert.equal(afterComplete, false);

    const eventCount = await prisma.ballEvent.count({ where: { matchId: match.id } });
    assert.equal(eventCount, 1);
  });
});
