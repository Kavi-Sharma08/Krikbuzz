import 'dotenv/config';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { after, before, describe, test } from 'node:test';
import { WebSocket } from 'ws';
import app from '../src/app.js';
import { disconnectDatabase, prisma } from '../src/config/database.js';
import {
  backfillMatchCommentary,
  buildBallCommentaryInput,
  claimCommentaryJob,
  createCommentaryWorker,
  ensurePendingCommentary,
  getMatchCommentary,
  validateGeneratedCommentary,
} from '../src/services/commentary.service.js';
import { attachMatchWebSocket } from '../src/websocket/matchSocket.js';

describe('AI Ball-by-Ball Commentary worker, idempotency, REST, and WebSocket', () => {
  const runId = crypto.randomUUID().slice(0, 8);
  const createdMatchIds = [];

  let server;
  let wsManager;
  let baseUrl;
  let wsBaseUrl;

  async function api(path, options = {}) {
    const res = await fetch(`${baseUrl}${path}`, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
    });
    const body = await res.json().catch(() => null);
    return { status: res.status, body };
  }

  async function createMatchWithInnings(label) {
    const match = await prisma.match.create({
      data: {
        title: `__commentary_test_${runId}_${label}`,
        teamA: 'India',
        teamB: 'Australia',
        status: 'LIVE',
        currentInnings: 1,
      },
    });
    createdMatchIds.push(match.id);

    const innings = await prisma.innings.create({
      data: {
        matchId: match.id,
        inningsNumber: 1,
        battingTeam: 'India',
        bowlingTeam: 'Australia',
      },
    });

    return { match, innings };
  }

  async function createBallDirectly(matchId, inningsId, seq, overrides = {}) {
    return prisma.ballEvent.create({
      data: {
        matchId,
        inningsId,
        seq,
        overNumber: 0,
        ballNumber: seq,
        batterRuns: 0,
        wideRuns: 0,
        noBallRuns: 0,
        byeRuns: 0,
        legByeRuns: 0,
        penaltyRuns: 0,
        totalRuns: 0,
        isLegal: true,
        dismissalType: null,
        ...overrides,
      },
    });
  }

  async function connectWs(matchId) {
    const ws = new WebSocket(`${wsBaseUrl}/ws?matchId=${matchId}&since=0`);
    const messages = [];
    ws.on('message', (raw) => messages.push(JSON.parse(raw.toString())));
    await new Promise((resolve) => {
      const check = setInterval(() => {
        if (messages.some((m) => m.type === 'connected')) {
          clearInterval(check);
          resolve();
        }
      }, 15);
    });
    return { ws, messages };
  }

  before(async () => {
    server = http.createServer(app);
    wsManager = attachMatchWebSocket(server, { heartbeatIntervalMs: 60000 });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;
    wsBaseUrl = `ws://127.0.0.1:${port}`;
  });

  after(async () => {
    try {
      await wsManager?.close();
      if (server) {
        await new Promise((resolve) => server.close(resolve));
      }
      if (createdMatchIds.length > 0) {
        await prisma.match.deleteMany({
          where: { id: { in: createdMatchIds } },
        });
      }
    } finally {
      await disconnectDatabase();
    }
  });

  test('buildBallCommentaryInput isolates single-ball data without cumulative stats', () => {
    const input = buildBallCommentaryInput({
      overNumber: 2,
      ballNumber: 4,
      batterRuns: 4,
      wideRuns: 0,
      noBallRuns: 0,
      byeRuns: 0,
      legByeRuns: 0,
      penaltyRuns: 0,
      totalRuns: 4,
      isLegal: true,
      dismissalType: null,
      striker: { player: { fullName: 'Virat Kohli' } },
      nonStriker: { player: { fullName: 'Rohit Sharma' } },
      bowler: { player: { fullName: 'Mitchell Starc' } },
    });

    assert.equal(input.batterRuns, 4);
    assert.equal(input.strikerName, 'Virat Kohli');
    assert.equal(input.bowlerName, 'Mitchell Starc');
    assert.equal(input.score, undefined);
    assert.equal(input.inningsTotal, undefined);
  });

  test('validateGeneratedCommentary normalizes whitespace and rejects invalid output or contradictions', () => {
    assert.equal(
      validateGeneratedCommentary('  Crisp cover drive   for four!  ', { noBallRuns: 0 }),
      'Crisp cover drive for four!'
    );
    assert.throws(
      () => validateGeneratedCommentary('   ', { noBallRuns: 0 }),
      /out of bounds/i
    );
    assert.throws(
      () => validateGeneratedCommentary('What a legal delivery!', { noBallRuns: 1 }),
      /no-ball legality/i
    );
  });

  test('ensurePendingCommentary and claimCommentaryJob are idempotent under concurrency', async () => {
    const { match, innings } = await createMatchWithInnings('idempotent');
    const ballEvent = await createBallDirectly(match.id, innings.id, 1, {
      batterRuns: 6,
      totalRuns: 6,
    });

    await Promise.all([
      ensurePendingCommentary(ballEvent.id),
      ensurePendingCommentary(ballEvent.id),
    ]);

    const [claim1, claim2] = await Promise.all([
      claimCommentaryJob(ballEvent.id, 15000),
      claimCommentaryJob(ballEvent.id, 15000),
    ]);

    const count = await prisma.commentary.count({
      where: { ballEventId: ballEvent.id },
    });
    assert.equal(count, 1);
    assert.equal([claim1, claim2].filter(Boolean).length, 1);
  });

  test('worker generates commentary asynchronously, emits WS event to matching match, and retries transient failures', async () => {
    const { match, innings } = await createMatchWithInnings('worker');
    const { match: otherMatch } = await createMatchWithInnings('other');

    const ball1 = await createBallDirectly(match.id, innings.id, 1, {
      batterRuns: 4,
      totalRuns: 4,
    });
    const ball2 = await createBallDirectly(match.id, innings.id, 2, {
      batterRuns: 0,
      totalRuns: 0,
      dismissalType: 'BOWLED',
    });

    const subMatch = await connectWs(match.id);
    const subOther = await connectWs(otherMatch.id);

    let ball2Attempts = 0;
    const worker = createCommentaryWorker({
      concurrency: 2,
      queueCapacity: 10,
      maxAttempts: 3,
      retryBaseMs: 30,
      generateText: async ({ userPrompt }) => {
        const ballInput = JSON.parse(userPrompt);
        if (ballInput.dismissalType === 'BOWLED') {
          ball2Attempts += 1;
          if (ball2Attempts === 1) {
            throw new Error('Simulated transient provider timeout');
          }
          return 'Clean bowled! Timber shattered!';
        }
        return 'Cracking boundary through the covers!';
      },
    });

    try {
      worker.enqueue(ball1.id);
      worker.enqueue(ball2.id);

      // Wait for both jobs to complete (including retry on ball2)
      const deadline = Date.now() + 15000;
      while (Date.now() < deadline) {
        const rows = await prisma.commentary.findMany({
          where: { ballEventId: { in: [ball1.id, ball2.id] } },
        });
        if (rows.length === 2 && rows.every((r) => r.status === 'COMPLETED')) {
          break;
        }
        await new Promise((r) => setTimeout(r, 40));
      }

      const [c1, c2] = await Promise.all([
        prisma.commentary.findUnique({ where: { ballEventId: ball1.id } }),
        prisma.commentary.findUnique({ where: { ballEventId: ball2.id } }),
      ]);

      assert.equal(c1.status, 'COMPLETED');
      assert.equal(c1.text, 'Cracking boundary through the covers!');
      assert.equal(c2.status, 'COMPLETED');
      assert.equal(c2.text, 'Clean bowled! Timber shattered!');
      assert.equal(ball2Attempts, 2);

      await new Promise((r) => setTimeout(r, 60));
      const matchCommentaryEvents = subMatch.messages.filter(
        (m) => m.type === 'commentary'
      );
      const otherCommentaryEvents = subOther.messages.filter(
        (m) => m.type === 'commentary'
      );

      assert.equal(matchCommentaryEvents.length, 2);
      assert.equal(otherCommentaryEvents.length, 0);
    } finally {
      await worker.stop();
      subMatch.ws.close();
      subOther.ws.close();
    }
  });

  test('GET /api/matches/:id/commentary returns ordered commentary with pagination and 404 on unknown match', async () => {
    const { match, innings } = await createMatchWithInnings('rest');
    const b1 = await createBallDirectly(match.id, innings.id, 1, {
      batterRuns: 1,
      totalRuns: 1,
    });
    const b2 = await createBallDirectly(match.id, innings.id, 2, {
      batterRuns: 4,
      totalRuns: 4,
    });

    await prisma.commentary.upsert({
      where: { ballEventId: b1.id },
      update: { text: 'Worked away for a single.', status: 'COMPLETED' },
      create: {
        ballEventId: b1.id,
        text: 'Worked away for a single.',
        status: 'COMPLETED',
      },
    });
    await prisma.commentary.upsert({
      where: { ballEventId: b2.id },
      update: { text: 'Driven through mid-off for four!', status: 'COMPLETED' },
      create: {
        ballEventId: b2.id,
        text: 'Driven through mid-off for four!',
        status: 'COMPLETED',
      },
    });

    const page1 = await api(`/api/matches/${match.id}/commentary?since=0&limit=1`);
    assert.equal(page1.status, 200);
    assert.equal(page1.body.data.items.length, 1);
    assert.equal(page1.body.data.items[0].seq, 1);
    assert.equal(page1.body.data.pagination.hasMore, true);

    const page2 = await getMatchCommentary(match.id, { since: 1, limit: 10 });
    assert.equal(page2.items.length, 1);
    assert.equal(page2.items[0].seq, 2);
    assert.equal(page2.items[0].text, 'Driven through mid-off for four!');

    const missing = await api(`/api/matches/${crypto.randomUUID()}/commentary`);
    assert.equal(missing.status, 404);
  });

  test('permanent provider failure marks job FAILED and emits FAILED WS event instead of staying PENDING', async () => {
    const { match, innings } = await createMatchWithInnings('permanent-fail');
    const ball = await createBallDirectly(match.id, innings.id, 1, {
      batterRuns: 1,
      totalRuns: 1,
    });

    const sub = await connectWs(match.id);
    const worker = createCommentaryWorker({
      concurrency: 1,
      queueCapacity: 10,
      maxAttempts: 2,
      retryBaseMs: 20,
      generateText: async () => {
        throw new Error('Persistent provider outage');
      },
    });

    try {
      worker.enqueue(ball.id);
      const deadline = Date.now() + 10000;
      while (Date.now() < deadline) {
        const row = await prisma.commentary.findUnique({
          where: { ballEventId: ball.id },
        });
        if (row?.status === 'FAILED') {
          break;
        }
        await new Promise((r) => setTimeout(r, 40));
      }

      const row = await prisma.commentary.findUnique({
        where: { ballEventId: ball.id },
      });
      assert.equal(row.status, 'FAILED');
      assert.equal(row.text, null);

      await new Promise((r) => setTimeout(r, 60));
      const failedEvents = sub.messages.filter(
        (m) => m.type === 'commentary' && m.data?.ballEventId === ball.id
      );
      assert.equal(failedEvents.length, 1);
      assert.equal(failedEvents[0].data.status, 'FAILED');
    } finally {
      await worker.stop();
      sub.ws.close();
    }
  });

  test('recoverPending discovers both existing PENDING rows and BallEvents missing Commentary rows', async () => {
    const { match, innings } = await createMatchWithInnings('recover');
    const orphanBall = await createBallDirectly(match.id, innings.id, 1, {
      batterRuns: 2,
      totalRuns: 2,
    });
    const pendingBall = await createBallDirectly(match.id, innings.id, 2, {
      batterRuns: 4,
      totalRuns: 4,
    });
    await ensurePendingCommentary(pendingBall.id);

    const worker = createCommentaryWorker({
      concurrency: 5,
      queueCapacity: 10,
      maxAttempts: 2,
      retryBaseMs: 20,
      generateText: async () => 'Recovered commentary line.',
    });

    try {
      const recoveredCount = await worker.recoverPending(50);
      assert.ok(recoveredCount >= 2);

      const deadline = Date.now() + 10000;
      while (Date.now() < deadline) {
        const rows = await prisma.commentary.findMany({
          where: { ballEventId: { in: [orphanBall.id, pendingBall.id] } },
        });
        if (rows.length === 2 && rows.every((r) => r.status === 'COMPLETED')) {
          break;
        }
        await new Promise((r) => setTimeout(r, 40));
      }

      const [c1, c2] = await Promise.all([
        prisma.commentary.findUnique({ where: { ballEventId: orphanBall.id } }),
        prisma.commentary.findUnique({ where: { ballEventId: pendingBall.id } }),
      ]);
      assert.equal(c1?.status, 'COMPLETED');
      assert.equal(c2?.status, 'COMPLETED');
    } finally {
      await worker.stop();
    }
  });

  test('backfillMatchCommentary discovers missing rows, requeues transient failures, skips permanent failures, and preserves COMPLETED', async () => {
    const { match, innings } = await createMatchWithInnings('backfill');
    const bMissing = await createBallDirectly(match.id, innings.id, 1, {
      batterRuns: 1,
      totalRuns: 1,
    });
    const bCompleted = await createBallDirectly(match.id, innings.id, 2, {
      batterRuns: 4,
      totalRuns: 4,
    });
    const bTransientFail = await createBallDirectly(match.id, innings.id, 3, {
      batterRuns: 2,
      totalRuns: 2,
    });
    const bPermanentFail = await createBallDirectly(match.id, innings.id, 4, {
      batterRuns: 0,
      totalRuns: 0,
    });

    await prisma.commentary.create({
      data: {
        ballEventId: bCompleted.id,
        text: 'Existing completed commentary.',
        status: 'COMPLETED',
      },
    });
    await prisma.$executeRaw`
      INSERT INTO "Commentary" ("id", "ballEventId", "status", "attempts", "lastError", "nextAttemptAt", "createdAt", "updatedAt")
      VALUES
        (gen_random_uuid(), ${bTransientFail.id}::uuid, 'FAILED'::"CommentaryStatus", 3, 'AI provider request failed (HTTP 429)', NOW(), NOW(), NOW()),
        (gen_random_uuid(), ${bPermanentFail.id}::uuid, 'FAILED'::"CommentaryStatus", 3, 'Commentary contradicted no-ball legality', NOW(), NOW(), NOW())
    `;

    const summary = await backfillMatchCommentary(match.id, {
      retryFailed: true,
      batchSize: 2,
      processInline: true,
      generateText: async () => 'Backfilled commentary line.',
    });

    assert.equal(summary.discoveredMissing, 1);
    assert.equal(summary.eligibleFailedRequeued, 1);
    assert.equal(summary.permanentFailedSkipped, 1);
    assert.ok(summary.completed >= 1);

    const [cMissing, cCompleted, cTransient, cPermanent] = await Promise.all([
      prisma.commentary.findUnique({ where: { ballEventId: bMissing.id } }),
      prisma.commentary.findUnique({ where: { ballEventId: bCompleted.id } }),
      prisma.commentary.findUnique({ where: { ballEventId: bTransientFail.id } }),
      prisma.commentary.findUnique({ where: { ballEventId: bPermanentFail.id } }),
    ]);

    assert.equal(cMissing.status, 'COMPLETED');
    assert.equal(cCompleted.text, 'Existing completed commentary.');
    assert.equal(cTransient.status, 'COMPLETED');
    assert.equal(cPermanent.status, 'FAILED');

    // Second run should be idempotent (0 new discoveries/requeues)
    const secondRun = await backfillMatchCommentary(match.id, {
      retryFailed: true,
      processInline: true,
      generateText: async () => 'Should not run.',
    });
    assert.equal(secondRun.discoveredMissing, 0);
    assert.equal(secondRun.eligibleFailedRequeued, 0);
    assert.equal(secondRun.completed, 0);

    // Unauthenticated POST /backfill is rejected with 401
    const unauth = await api(`/api/matches/${match.id}/commentary/backfill`, {
      method: 'POST',
    });
    assert.equal(unauth.status, 401);
  });
});
