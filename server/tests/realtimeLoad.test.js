import 'dotenv/config';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { after, before, describe, test } from 'node:test';
import { WebSocket } from 'ws';
import app from '../src/app.js';
import { disconnectDatabase, prisma } from '../src/config/database.js';
import { stopCommentaryWorker } from '../src/services/commentary.service.js';
import { processBallEvent } from '../src/services/matchEngine.service.js';
import { attachMatchWebSocket } from '../src/websocket/matchSocket.js';

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(
    sorted.length - 1,
    Math.ceil((p / 100) * sorted.length) - 1
  );
  return sorted[idx];
}

describe('Realtime Performance, 50-Client Load & Failure Reliability', () => {
  const runId = crypto.randomUUID().slice(0, 8);
  const createdMatchIds = [];

  let server;
  let wsManager;
  let wsBaseUrl;

  async function createMatch(label) {
    const match = await prisma.match.create({
      data: {
        title: `__load_test_${runId}_${label}`,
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

  function connectClient(matchId, since = 0) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`${wsBaseUrl}/ws?matchId=${matchId}&since=${since}`);
      const balls = [];
      const errors = [];
      let connected = false;

      const timer = setTimeout(() => {
        if (!connected) {
          reject(new Error(`Timed out waiting for connected on match=${matchId}`));
        }
      }, 15000);

      ws.on('message', (raw) => {
        const receivedAt = Date.now();
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'connected') {
          connected = true;
          clearTimeout(timer);
          resolve({ ws, balls, errors });
          return;
        }
        if (msg.type === 'ball' && msg.data) {
          balls.push({ ...msg.data, receivedAt });
        } else if (msg.type === 'error') {
          errors.push(msg.error);
        }
      });

      ws.on('error', (err) => {
        if (!connected) {
          clearTimeout(timer);
          reject(err);
        }
      });
    });
  }

  async function waitForCount(clients, expectedCount, timeoutMs = 10000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (clients.every((c) => c.balls.length >= expectedCount)) {
        return;
      }
      await new Promise((r) => setTimeout(r, 20));
    }
    const counts = clients.map((c) => c.balls.length);
    throw new Error(
      `Timed out waiting for ${expectedCount} events. Counts min=${Math.min(...counts)} max=${Math.max(...counts)}`
    );
  }

  before(async () => {
    server = http.createServer(app);
    wsManager = attachMatchWebSocket(server, { heartbeatIntervalMs: 60000 });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    wsBaseUrl = `ws://127.0.0.1:${port}`;
  });

  after(async () => {
    try {
      await stopCommentaryWorker();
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

  test('50 concurrent WebSocket clients receive all live balls in order with <1s latency and zero duplicates/gaps', async () => {
    const { match, innings } = await createMatch('50clients');
    const CLIENT_COUNT = 50;
    const BALL_COUNT = 10;

    const clients = await Promise.all(
      Array.from({ length: CLIENT_COUNT }, () => connectClient(match.id, 0))
    );

    try {
      assert.equal(wsManager.getClientCount(), CLIENT_COUNT);

      const persistedAtBySeq = new Map();
      for (let i = 1; i <= BALL_COUNT; i += 1) {
        const res = await processBallEvent({
          matchId: match.id,
          inningsId: innings.id,
          outcome: { batterRuns: i % 5 === 0 ? 4 : 1 },
        });
        persistedAtBySeq.set(res.ballEvent.seq, Date.now());
      }

      await waitForCount(clients, BALL_COUNT, 10000);

      const latencies = [];
      for (const client of clients) {
        assert.equal(client.balls.length, BALL_COUNT);
        const seqs = client.balls.map((b) => b.seq);
        assert.deepEqual(
          seqs,
          Array.from({ length: BALL_COUNT }, (_, idx) => idx + 1)
        );
        for (const ball of client.balls) {
          const persistedAt = persistedAtBySeq.get(ball.seq);
          latencies.push(Math.max(0, ball.receivedAt - persistedAt));
        }
      }

      latencies.sort((a, b) => a - b);
      const avg = latencies.reduce((s, v) => s + v, 0) / latencies.length;
      const p95 = percentile(latencies, 95);
      const max = latencies[latencies.length - 1];

      console.log(
        `[LoadTest 50 clients x ${BALL_COUNT} balls = ${latencies.length} deliveries] avg=${avg.toFixed(2)}ms p95=${p95}ms max=${max}ms`
      );
      assert.ok(max < 1000, `Expected max delivery latency < 1000ms, got ${max}ms`);
    } finally {
      for (const c of clients) {
        c.ws.close();
      }
      await new Promise((r) => setTimeout(r, 50));
    }
  });

  test('simultaneous reconnects, missed-event replay, slow-client isolation, match isolation, invalid match, and restart recovery', async () => {
    const { match: m1, innings: i1 } = await createMatch('failure-m1');
    const { match: m2, innings: i2 } = await createMatch('failure-m2');

    // Persist 5 initial balls on m1
    for (let i = 1; i <= 5; i += 1) {
      await processBallEvent({
        matchId: m1.id,
        inningsId: i1.id,
        outcome: { batterRuns: 1 },
      });
    }

    // Connect 10 clients simultaneously with old since=2, plus 1 client on m2
    const reconnectClients = await Promise.all(
      Array.from({ length: 10 }, () => connectClient(m1.id, 2))
    );
    const isolatedM2Client = await connectClient(m2.id, 0);

    try {
      await waitForCount(reconnectClients, 3, 10000);
      for (const c of reconnectClients) {
        assert.deepEqual(
          c.balls.map((b) => b.seq),
          [3, 4, 5]
        );
      }

      // Disconnect 5 clients, emit 2 live balls on m1 and 1 on m2
      for (let i = 0; i < 5; i += 1) {
        reconnectClients[i].ws.close();
      }
      await new Promise((r) => setTimeout(r, 40));

      await processBallEvent({
        matchId: m1.id,
        inningsId: i1.id,
        outcome: { batterRuns: 4 },
      });
      await processBallEvent({
        matchId: m1.id,
        inningsId: i1.id,
        outcome: { batterRuns: 6 },
      });
      await processBallEvent({
        matchId: m2.id,
        inningsId: i2.id,
        outcome: { batterRuns: 2 },
      });

      await waitForCount(reconnectClients.slice(5), 5, 10000);
      await waitForCount([isolatedM2Client], 1, 5000);

      assert.deepEqual(
        isolatedM2Client.balls.map((b) => b.seq),
        [1]
      );
      for (const c of reconnectClients.slice(5)) {
        assert.deepEqual(
          c.balls.map((b) => b.seq),
          [3, 4, 5, 6, 7]
        );
      }

      // Reconnect the 5 disconnected clients with since=5
      const rejoined = await Promise.all(
        Array.from({ length: 5 }, () => connectClient(m1.id, 5))
      );
      try {
        await waitForCount(rejoined, 2, 10000);
        for (const c of rejoined) {
          assert.deepEqual(
            c.balls.map((b) => b.seq),
            [6, 7]
          );
        }
      } finally {
        for (const c of rejoined) c.ws.close();
      }

      // Invalid match subscription rejected cleanly
      const invalidClosed = await new Promise((resolve) => {
        const badWs = new WebSocket(`${wsBaseUrl}/ws?matchId=not-a-uuid&since=0`);
        const msgs = [];
        badWs.on('message', (raw) => msgs.push(JSON.parse(raw.toString())));
        badWs.on('close', (code) => resolve({ code, msgs }));
      });
      assert.equal(invalidClosed.code, 1008);
      assert.equal(invalidClosed.msgs[0]?.error?.code, 'INVALID_MATCH_ID');

      // Backend restart simulation: new WS manager attaches to a fresh HTTP server and replays from PostgreSQL
      const restartServer = http.createServer(app);
      const restartWs = attachMatchWebSocket(restartServer, {
        heartbeatIntervalMs: 60000,
      });
      await new Promise((resolve) => restartServer.listen(0, '127.0.0.1', resolve));
      const { port: restartPort } = restartServer.address();
      try {
        const postRestartClient = await new Promise((resolve, reject) => {
          const ws = new WebSocket(
            `ws://127.0.0.1:${restartPort}/ws?matchId=${m1.id}&since=4`
          );
          const balls = [];
          ws.on('message', (raw) => {
            const msg = JSON.parse(raw.toString());
            if (msg.type === 'ball') balls.push(msg.data);
          });
          setTimeout(() => resolve({ ws, balls }), 2500);
          ws.on('error', reject);
        });
        assert.deepEqual(
          postRestartClient.balls.map((b) => b.seq),
          [5, 6, 7]
        );
        postRestartClient.ws.close();
      } finally {
        await restartWs.close();
        await new Promise((resolve) => restartServer.close(resolve));
      }
    } finally {
      for (const c of reconnectClients.slice(5)) {
        c.ws.close();
      }
      isolatedM2Client.ws.close();
    }
  });
});
