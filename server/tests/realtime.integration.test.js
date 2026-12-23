import 'dotenv/config';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { after, before, describe, test } from 'node:test';
import { WebSocket } from 'ws';
import app from '../src/app.js';
import { disconnectDatabase, prisma } from '../src/config/database.js';
import { publishBallEvent } from '../src/events/matchEventBus.js';
import { processBallEvent } from '../src/services/matchEngine.service.js';
import { attachMatchWebSocket } from '../src/websocket/matchSocket.js';

function createWsClient(url, wsOptions = {}) {
  const ws = new WebSocket(url, wsOptions);
  const messages = [];
  const waiters = [];

  ws.on('message', (raw) => {
    const parsed = JSON.parse(raw.toString());
    messages.push(parsed);
    while (waiters.length > 0) {
      const { predicate, resolve } = waiters[0];
      if (predicate(messages)) {
        waiters.shift();
        resolve([...messages]);
      } else {
        break;
      }
    }
  });

  function waitForMessages(predicate, timeoutMs = 15000) {
    if (predicate(messages)) {
      return Promise.resolve([...messages]);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`Timed out waiting for WS messages. Received: ${JSON.stringify(messages)}`));
      }, timeoutMs);
      waiters.push({
        predicate,
        resolve: (result) => {
          clearTimeout(timer);
          resolve(result);
        },
      });
    });
  }

  function waitForClose(timeoutMs = 5000) {
    if (ws.readyState === WebSocket.CLOSED) {
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timed out waiting for WS close')), timeoutMs);
      ws.once('close', (code, reason) => {
        clearTimeout(timer);
        resolve({ code, reason: reason.toString() });
      });
    });
  }

  return { ws, messages, waitForMessages, waitForClose };
}

describe('REST and WebSocket real-time delivery', () => {
  const runId = crypto.randomUUID();
  const createdMatchIds = [];

  let server;
  let baseUrl;
  let wsBaseUrl;
  let wsManager;
  let onBeforeReplayHook = null;

  async function createTestMatch(label, { lastSeq = 0 } = {}) {
    const match = await prisma.match.create({
      data: {
        title: `__rt_test_${runId}_${label}`,
        teamA: 'India',
        teamB: 'Australia',
        status: 'LIVE',
        currentInnings: 1,
        lastSeq,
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

  before(async () => {
    server = http.createServer(app);
    wsManager = attachMatchWebSocket(server, {
      heartbeatIntervalMs: 60000,
      onBeforeReplay: async (ctx) => {
        if (onBeforeReplayHook) {
          await onBeforeReplayHook(ctx);
        }
      },
    });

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

  test('Tests A-D: REST /api/matches and /api/matches/:id/balls', async () => {
    const { match, innings } = await createTestMatch('rest', { lastSeq: 44 });

    for (const runs of [0, 4, 1, 1, 6, 0]) {
      await processBallEvent({
        matchId: match.id,
        inningsId: innings.id,
        outcome: { batterRuns: runs },
      });
    }

    // Test A: GET /api/matches
    const resA = await fetch(`${baseUrl}/api/matches`);
    assert.equal(resA.status, 200);
    const bodyA = await resA.json();
    assert.equal(bodyA.success, true);
    const found = bodyA.data.matches.find((m) => m.id === match.id);
    assert.ok(found);
    assert.equal(found.lastSeq, 50);

    // GET /api/matches/:id returns match snapshot with innings and no ballEvents
    const resDetail = await fetch(`${baseUrl}/api/matches/${match.id}`);
    assert.equal(resDetail.status, 200);
    const bodyDetail = await resDetail.json();
    assert.equal(bodyDetail.data.match.id, match.id);
    assert.equal(bodyDetail.data.match.innings.length, 1);
    assert.equal(bodyDetail.data.match.innings[0].totalRuns, 12);
    assert.equal(bodyDetail.data.match.innings[0].legalBalls, 6);
    assert.equal(bodyDetail.data.match.ballEvents, undefined);

    const resDetail404 = await fetch(`${baseUrl}/api/matches/${crypto.randomUUID()}`);
    assert.equal(resDetail404.status, 404);

    const resDetail400 = await fetch(`${baseUrl}/api/matches/not-a-uuid`);
    assert.equal(resDetail400.status, 400);

    // Test B: GET /api/matches/:id/balls
    const resB = await fetch(`${baseUrl}/api/matches/${match.id}/balls`);
    assert.equal(resB.status, 200);
    const bodyB = await resB.json();
    assert.deepEqual(
      bodyB.data.balls.map((b) => b.seq),
      [45, 46, 47, 48, 49, 50]
    );

    // Test C: since=45 returns 46..50 in ascending order
    const resC = await fetch(`${baseUrl}/api/matches/${match.id}/balls?since=45`);
    assert.equal(resC.status, 200);
    const bodyC = await resC.json();
    assert.deepEqual(
      bodyC.data.balls.map((b) => b.seq),
      [46, 47, 48, 49, 50]
    );
    assert.equal(bodyC.data.pagination.hasMore, false);
    assert.equal(bodyC.data.pagination.nextSince, 50);

    // before=49&limit=2 returns 47, 48 in ascending order with hasMore=true
    const resBefore = await fetch(`${baseUrl}/api/matches/${match.id}/balls?before=49&limit=2`);
    assert.equal(resBefore.status, 200);
    const bodyBefore = await resBefore.json();
    assert.deepEqual(
      bodyBefore.data.balls.map((b) => b.seq),
      [47, 48]
    );
    assert.equal(bodyBefore.data.pagination.hasMore, true);
    assert.equal(bodyBefore.data.pagination.nextBefore, 47);

    // Test D: invalid since, invalid UUID, and nonexistent match
    const resBadSince = await fetch(`${baseUrl}/api/matches/${match.id}/balls?since=-1`);
    assert.equal(resBadSince.status, 400);

    const resAlphaSince = await fetch(`${baseUrl}/api/matches/${match.id}/balls?since=abc`);
    assert.equal(resAlphaSince.status, 400);

    const resBadId = await fetch(`${baseUrl}/api/matches/not-a-uuid/balls`);
    assert.equal(resBadId.status, 400);

    const resNotFound = await fetch(`${baseUrl}/api/matches/${crypto.randomUUID()}/balls`);
    assert.equal(resNotFound.status, 404);
  });

  test('Tests E-H & N: subscribe, live broadcast, match isolation, multi-client, and cleanup', async () => {
    const { match: match1, innings: innings1 } = await createTestMatch('ws-1');
    const { match: match2, innings: innings2 } = await createTestMatch('ws-2');

    const client1A = createWsClient(`${wsBaseUrl}/ws?matchId=${match1.id}&since=0`);
    const client1B = createWsClient(`${wsBaseUrl}/ws?matchId=${match1.id}&since=0`);
    const client2 = createWsClient(`${wsBaseUrl}/ws?matchId=${match2.id}&since=0`);

    await Promise.all([
      client1A.waitForMessages((m) => m.some((x) => x.type === 'connected')),
      client1B.waitForMessages((m) => m.some((x) => x.type === 'connected')),
      client2.waitForMessages((m) => m.some((x) => x.type === 'connected')),
    ]);

    // Test F & H: multiple clients on match1 receive live event
    await processBallEvent({
      matchId: match1.id,
      inningsId: innings1.id,
      outcome: { batterRuns: 4 },
    });

    const [msgs1A, msgs1B] = await Promise.all([
      client1A.waitForMessages((m) => m.some((x) => x.type === 'ball' && x.data.seq === 1)),
      client1B.waitForMessages((m) => m.some((x) => x.type === 'ball' && x.data.seq === 1)),
    ]);
    assert.equal(msgs1A.filter((x) => x.type === 'ball').length, 1);
    assert.equal(msgs1B.filter((x) => x.type === 'ball').length, 1);

    // Test G: client2 on match2 only receives match2 events
    await processBallEvent({
      matchId: match2.id,
      inningsId: innings2.id,
      outcome: { batterRuns: 6 },
    });
    const msgs2 = await client2.waitForMessages((m) =>
      m.some((x) => x.type === 'ball' && x.data.seq === 1)
    );
    assert.equal(
      msgs2.filter((x) => x.type === 'ball').every((x) => x.data.matchId === match2.id),
      true
    );
    assert.equal(client1A.messages.filter((x) => x.type === 'ball').length, 1);

    // Test N: closed connections are removed from subscriptions
    client1A.ws.close();
    client1B.ws.close();
    client2.ws.close();
    await Promise.all([
      client1A.waitForClose(),
      client1B.waitForClose(),
      client2.waitForClose(),
    ]);
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(wsManager.getClientCount(), 0);
  });

  test('Tests I-K: reconnect replay since=45, event during replay, and deduplication', async () => {
    const { match, innings } = await createTestMatch('replay', { lastSeq: 44 });

    for (const outcome of [
      { batterRuns: 0 },
      { batterRuns: 4 },
      { batterRuns: 1 },
      { wideRuns: 1 },
      { batterRuns: 6 },
      { batterRuns: 0 },
    ]) {
      await processBallEvent({ matchId: match.id, inningsId: innings.id, outcome });
    }

    // Test I: reconnect with since=45 receives 46..50 in order
    const clientI = createWsClient(`${wsBaseUrl}/ws?matchId=${match.id}&since=45`);
    const msgsI = await clientI.waitForMessages(
      (m) => m.filter((x) => x.type === 'ball').length === 5
    );
    assert.deepEqual(
      msgsI.filter((x) => x.type === 'ball').map((x) => x.data.seq),
      [46, 47, 48, 49, 50]
    );
    clientI.ws.close();
    await clientI.waitForClose();

    // Test J & K: event created during replay (after watermark) + duplicate publish
    let injectedBall = null;
    onBeforeReplayHook = async ({ matchId: hookMatchId }) => {
      if (hookMatchId === match.id) {
        onBeforeReplayHook = null;
        const res = await processBallEvent({
          matchId: match.id,
          inningsId: innings.id,
          outcome: { batterRuns: 2 },
        });
        injectedBall = res.ballEvent;
      }
    };

    const clientJ = createWsClient(`${wsBaseUrl}/ws?matchId=${match.id}&since=45`);
    const msgsJ = await clientJ.waitForMessages(
      (m) => m.filter((x) => x.type === 'ball').length === 6
    );
    assert.deepEqual(
      msgsJ.filter((x) => x.type === 'ball').map((x) => x.data.seq),
      [46, 47, 48, 49, 50, 51]
    );

    // Test K: duplicate publish of seq 51 is ignored
    publishBallEvent(injectedBall);
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(clientJ.messages.filter((x) => x.type === 'ball').length, 6);

    clientJ.ws.close();
    await clientJ.waitForClose();
  });

  test('Test L: sequence gap triggers DB recovery in ascending order', async () => {
    const { match, innings } = await createTestMatch('gap');

    await processBallEvent({
      matchId: match.id,
      inningsId: innings.id,
      outcome: { batterRuns: 1 },
    });

    const client = createWsClient(`${wsBaseUrl}/ws?matchId=${match.id}&since=0`);
    await client.waitForMessages((m) => m.some((x) => x.type === 'ball' && x.data.seq === 1));

    // Insert seq 2 and 3 directly in DB without publishing, then publish seq 4 via bus
    const [b2, b3, b4] = await prisma.$transaction([
      prisma.ballEvent.create({
        data: {
          matchId: match.id,
          inningsId: innings.id,
          seq: 2,
          overNumber: 0,
          ballNumber: 2,
          batterRuns: 2,
          totalRuns: 2,
        },
      }),
      prisma.ballEvent.create({
        data: {
          matchId: match.id,
          inningsId: innings.id,
          seq: 3,
          overNumber: 0,
          ballNumber: 3,
          batterRuns: 4,
          totalRuns: 4,
        },
      }),
      prisma.ballEvent.create({
        data: {
          matchId: match.id,
          inningsId: innings.id,
          seq: 4,
          overNumber: 0,
          ballNumber: 4,
          batterRuns: 6,
          totalRuns: 6,
        },
      }),
    ]);
    assert.ok(b2 && b3);
    publishBallEvent(b4);

    const msgs = await client.waitForMessages(
      (m) => m.filter((x) => x.type === 'ball').length === 4
    );
    assert.deepEqual(
      msgs.filter((x) => x.type === 'ball').map((x) => x.data.seq),
      [1, 2, 3, 4]
    );

    client.ws.close();
    await client.waitForClose();
  });

  test('Test M: invalid matchId, invalid since, and nonexistent match are rejected safely', async () => {
    const badIdClient = createWsClient(`${wsBaseUrl}/ws?matchId=invalid&since=0`);
    const badIdMsgs = await badIdClient.waitForMessages((m) => m.some((x) => x.type === 'error'));
    assert.equal(badIdMsgs[0].error.code, 'INVALID_MATCH_ID');
    const badIdClose = await badIdClient.waitForClose();
    assert.equal(badIdClose.code, 1008);

    const badSinceClient = createWsClient(
      `${wsBaseUrl}/ws?matchId=${crypto.randomUUID()}&since=-5`
    );
    const badSinceMsgs = await badSinceClient.waitForMessages((m) =>
      m.some((x) => x.type === 'error')
    );
    assert.equal(badSinceMsgs[0].error.code, 'INVALID_SINCE');
    const badSinceClose = await badSinceClient.waitForClose();
    assert.equal(badSinceClose.code, 1008);

    const missingClient = createWsClient(`${wsBaseUrl}/ws?matchId=${crypto.randomUUID()}&since=0`);
    const missingMsgs = await missingClient.waitForMessages((m) =>
      m.some((x) => x.type === 'error')
    );
    assert.equal(missingMsgs[0].error.code, 'MATCH_NOT_FOUND');
    const missingClose = await missingClient.waitForClose();
    assert.equal(missingClose.code, 1008);
  });

  test('Tests O-P: slow client buffer limit and heartbeat dead-connection detection', async () => {
    const { match, innings } = await createTestMatch('slow-hb');
    await processBallEvent({
      matchId: match.id,
      inningsId: innings.id,
      outcome: { batterRuns: 1 },
    });

    // Dedicated server instance with tight buffer and short heartbeat
    const isolatedServer = http.createServer(app);
    let pauseReplay;
    const isolatedWs = attachMatchWebSocket(isolatedServer, {
      heartbeatIntervalMs: 60000,
      maxBufferSize: 2,
      onBeforeReplay: async () => {
        await new Promise((resolve) => {
          pauseReplay = resolve;
        });
      },
    });
    await new Promise((resolve) => isolatedServer.listen(0, '127.0.0.1', resolve));
    const { port } = isolatedServer.address();
    const isolatedUrl = `ws://127.0.0.1:${port}`;

    try {
      // Test O: overflow replay buffer (maxBufferSize=2 -> 3rd event overflows)
      const slowClient = createWsClient(`${isolatedUrl}/ws?matchId=${match.id}&since=0`);
      await slowClient.waitForMessages((m) => m.some((x) => x.type === 'connected'));

      for (const seq of [2, 3, 4]) {
        publishBallEvent({
          matchId: match.id,
          inningsId: innings.id,
          seq,
          overNumber: 0,
          ballNumber: seq,
          batterRuns: 1,
          wideRuns: 0,
          noBallRuns: 0,
          byeRuns: 0,
          legByeRuns: 0,
          penaltyRuns: 0,
          totalRuns: 1,
          isLegal: true,
          dismissalType: null,
          createdAt: new Date(),
        });
      }

      const slowMsgs = await slowClient.waitForMessages((m) => m.some((x) => x.type === 'error'));
      assert.equal(slowMsgs.some((x) => x.error?.code === 'BUFFER_OVERFLOW'), true);
      await slowClient.waitForClose();
      pauseReplay?.();

      // Test P: heartbeat terminates dead client that stops sending pong
      let deadClient;
      const hbServer = http.createServer(app);
      const hbWs = attachMatchWebSocket(hbServer, { heartbeatIntervalMs: 200 });
      await new Promise((resolve) => hbServer.listen(0, '127.0.0.1', resolve));
      const hbPort = hbServer.address().port;

      try {
        deadClient = createWsClient(`ws://127.0.0.1:${hbPort}/ws?matchId=${match.id}&since=0`, {
          autoPong: false,
        });
        await deadClient.waitForMessages((m) => m.some((x) => x.type === 'connected'));
        // Override pong to ensure ws client doesn't respond to pings
        deadClient.ws.pong = () => {};
        await deadClient.waitForClose(3000);
        assert.equal(hbWs.getClientCount(), 0);
      } finally {
        await hbWs.close();
        await new Promise((resolve) => hbServer.close(resolve));
      }
    } finally {
      await isolatedWs.close();
      await new Promise((resolve) => isolatedServer.close(resolve));
    }
  });
});
