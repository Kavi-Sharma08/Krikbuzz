import 'dotenv/config';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import http from 'node:http';
import { after, before, describe, test } from 'node:test';
import { WebSocket } from 'ws';
import { disconnectDatabase, prisma } from '../src/config/database.js';
import { createRedisPubSubBridge, parseRedisEnvelope } from '../src/config/redis.js';
import { createMatchEventBus } from '../src/events/matchEventBus.js';
import { attachMatchWebSocket } from '../src/websocket/matchSocket.js';

function createInMemoryRedisBroker() {
  const subscribers = new Set();

  function createClientFn({ url } = {}) {
    const events = new EventEmitter();
    const exactHandlers = new Map();
    const patternHandlers = new Map();
    let isOpen = false;

    const client = {
      get isOpen() {
        return isOpen;
      },
      on(event, listener) {
        events.on(event, listener);
        return client;
      },
      async connect() {
        if (url === 'redis://unreachable:6379') {
          throw new Error('ECONNREFUSED');
        }
        isOpen = true;
        subscribers.add(client);
        events.emit('ready');
      },
      async pSubscribe(pattern, handler) {
        patternHandlers.set(pattern, handler);
      },
      async subscribe(channel, handler) {
        exactHandlers.set(channel, handler);
      },
      async publish(channel, message) {
        if (!isOpen) {
          throw new Error('Client is closed');
        }
        for (const sub of subscribers) {
          if (!sub.isOpen) continue;
          sub._deliver(channel, message);
        }
        return 1;
      },
      _deliver(channel, message) {
        const exact = exactHandlers.get(channel);
        if (exact) {
          queueMicrotask(() => exact(message, channel));
        }
        for (const [pattern, handler] of patternHandlers.entries()) {
          const prefix = pattern.endsWith('*') ? pattern.slice(0, -1) : pattern;
          if (channel.startsWith(prefix)) {
            queueMicrotask(() => handler(message, channel));
          }
        }
      },
      emitLifecycle(eventName, arg) {
        if (eventName === 'end') {
          isOpen = false;
        } else if (eventName === 'ready') {
          isOpen = true;
        }
        events.emit(eventName, arg);
      },
      async quit() {
        isOpen = false;
        subscribers.delete(client);
        events.emit('end');
      },
      async disconnect() {
        isOpen = false;
        subscribers.delete(client);
      },
    };

    return client;
  }

  return { createClientFn };
}

function connectWs(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const messages = [];
    ws.on('message', (raw) => {
      try {
        messages.push(JSON.parse(raw.toString()));
      } catch {
        // Ignore invalid JSON.
      }
    });
    ws.once('open', () => resolve({ ws, messages }));
    ws.once('error', reject);
  });
}

async function waitFor(predicate, timeoutMs = 4000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('Timed out waiting for condition');
}

describe('Redis Pub/Sub multi-instance real-time delivery & resilience', () => {
  const runId = crypto.randomUUID().slice(0, 8);
  const createdMatchIds = [];

  let matchA;
  let matchB;
  let inningsA;

  const broker = createInMemoryRedisBroker();
  let bridgeA;
  let bridgeB;
  let busA;
  let busB;
  let httpA;
  let httpB;
  let wsA;
  let wsB;
  let portA;
  let portB;

  before(async () => {
    matchA = await prisma.match.create({
      data: {
        title: `__redis_a_${runId}`,
        teamA: 'India',
        teamB: 'Australia',
        status: 'LIVE',
        currentInnings: 1,
        lastSeq: 1,
      },
    });
    createdMatchIds.push(matchA.id);

    inningsA = await prisma.innings.create({
      data: {
        matchId: matchA.id,
        inningsNumber: 1,
        battingTeam: 'India',
        bowlingTeam: 'Australia',
      },
    });

    await prisma.ballEvent.create({
      data: {
        matchId: matchA.id,
        inningsId: inningsA.id,
        seq: 1,
        overNumber: 0,
        ballNumber: 1,
        batterRuns: 4,
        totalRuns: 4,
        isLegal: true,
      },
    });

    matchB = await prisma.match.create({
      data: {
        title: `__redis_b_${runId}`,
        teamA: 'England',
        teamB: 'New Zealand',
        status: 'LIVE',
        currentInnings: 1,
        lastSeq: 0,
      },
    });
    createdMatchIds.push(matchB.id);

    bridgeA = createRedisPubSubBridge({
      url: 'redis://127.0.0.1:6379',
      instanceId: 'instance-a',
      createClientFn: broker.createClientFn,
      logger: { log() {}, warn() {}, error() {} },
    });
    bridgeB = createRedisPubSubBridge({
      url: 'redis://127.0.0.1:6379',
      instanceId: 'instance-b',
      createClientFn: broker.createClientFn,
      logger: { log() {}, warn() {}, error() {} },
    });

    busA = createMatchEventBus({ instanceId: 'instance-a', transport: bridgeA });
    busB = createMatchEventBus({ instanceId: 'instance-b', transport: bridgeB });

    await Promise.all([bridgeA.connect(), bridgeB.connect()]);

    httpA = http.createServer();
    httpB = http.createServer();
    wsA = attachMatchWebSocket(httpA, { eventBus: busA });
    wsB = attachMatchWebSocket(httpB, { eventBus: busB });

    await Promise.all([
      new Promise((resolve) => httpA.listen(0, '127.0.0.1', resolve)),
      new Promise((resolve) => httpB.listen(0, '127.0.0.1', resolve)),
    ]);

    portA = httpA.address().port;
    portB = httpB.address().port;
  });

  after(async () => {
    try {
      await wsA?.close();
      await wsB?.close();
      await bridgeA?.close();
      await bridgeB?.close();
      if (httpA) await new Promise((r) => httpA.close(r));
      if (httpB) await new Promise((r) => httpB.close(r));
      if (createdMatchIds.length > 0) {
        await prisma.match.deleteMany({ where: { id: { in: createdMatchIds } } });
      }
    } finally {
      await disconnectDatabase();
    }
  });

  test('cross-instance ball/chat/settlement/commentary/summary delivery, no duplicates, match isolation, and no duplicate worker triggers', async () => {
    const clientA = await connectWs(`ws://127.0.0.1:${portA}/ws?matchId=${matchA.id}&since=1`);
    const clientB = await connectWs(`ws://127.0.0.1:${portB}/ws?matchId=${matchA.id}&since=1`);
    const clientOtherMatch = await connectWs(
      `ws://127.0.0.1:${portB}/ws?matchId=${matchB.id}&since=0`
    );

    const instanceBWorkerCalls = [];
    const unsubBAll = busB.subscribeToAllBallEvents((ev) => {
      instanceBWorkerCalls.push(ev);
    });

    try {
      await waitFor(
        () =>
          clientA.messages.some((m) => m.type === 'connected') &&
          clientB.messages.some((m) => m.type === 'connected') &&
          clientOtherMatch.messages.some((m) => m.type === 'connected')
      );

      // Instance A publishes a ball event -> Instance A and Instance B WS clients each get it ONCE
      busA.publishBallEvent({
        matchId: matchA.id,
        inningsId: inningsA.id,
        seq: 2,
        overNumber: 0,
        ballNumber: 2,
        batterRuns: 6,
        wideRuns: 0,
        noBallRuns: 0,
        byeRuns: 0,
        legByeRuns: 0,
        penaltyRuns: 0,
        totalRuns: 6,
        isLegal: true,
        dismissalType: null,
        createdAt: new Date().toISOString(),
      });

      await waitFor(
        () =>
          clientA.messages.filter((m) => m.type === 'ball').length === 1 &&
          clientB.messages.filter((m) => m.type === 'ball').length === 1
      );

      // Allow a brief tick to verify Instance A does NOT receive a duplicate echo
      await new Promise((r) => setTimeout(r, 60));
      assert.equal(clientA.messages.filter((m) => m.type === 'ball').length, 1);
      assert.equal(clientB.messages.filter((m) => m.type === 'ball').length, 1);
      assert.equal(clientB.messages.find((m) => m.type === 'ball').data.seq, 2);

      // Instance B's local background worker (subscribeToAllBallEvents) must NOT run for remote Redis events
      assert.equal(instanceBWorkerCalls.length, 0);

      // Match isolation: client subscribed to matchB must NOT receive matchA's ball
      assert.equal(clientOtherMatch.messages.filter((m) => m.type === 'ball').length, 0);

      // Cross-instance chat, settlement, commentary, and innings summary events
      busA.publishChatMessage({
        id: 'chat-1',
        matchId: matchA.id,
        userId: 'u1',
        text: 'What a shot!',
      });
      busA.publishOverSettled({ matchId: matchA.id, overNumber: 0, totalRuns: 10 });
      busA.publishCommentaryReady({
        matchId: matchA.id,
        ballEventId: 'b2',
        seq: 2,
        text: 'Launched over long-on for six!',
        status: 'COMPLETED',
      });
      busA.publishInningsSummaryReady({
        matchId: matchA.id,
        inningsId: inningsA.id,
        status: 'COMPLETED',
        highlights: ['H1', 'H2', 'H3'],
      });

      await waitFor(
        () =>
          clientB.messages.some((m) => m.type === 'chat_message') &&
          clientB.messages.some((m) => m.type === 'over_settled') &&
          clientB.messages.some((m) => m.type === 'commentary') &&
          clientB.messages.some((m) => m.type === 'innings_summary')
      );
    } finally {
      unsubBAll();
      clientA.ws.close();
      clientB.ws.close();
      clientOtherMatch.ws.close();
    }
  });

  test('malformed Redis messages, unavailable startup, and DB sequence replay on reconnect', async () => {
    // 1. Malformed JSON / invalid envelopes do not throw
    assert.equal(parseRedisEnvelope('not-json'), null);
    assert.equal(parseRedisEnvelope(JSON.stringify({ type: 'unknown' })), null);
    bridgeB.handleIncomingMessage('{{{broken');
    bridgeB.handleIncomingMessage(JSON.stringify({ type: 'ball', sourceInstanceId: 'x' }));

    // 2. Startup failure handling: optional vs required
    const optionalBridge = createRedisPubSubBridge({
      url: 'redis://unreachable:6379',
      required: false,
      createClientFn: broker.createClientFn,
      logger: { log() {}, warn() {}, error() {} },
    });
    const optionalRes = await optionalBridge.connect();
    assert.equal(optionalRes.enabled, false);
    assert.equal(optionalBridge.getStatus(), 'error');

    const requiredBridge = createRedisPubSubBridge({
      url: 'redis://unreachable:6379',
      required: true,
      createClientFn: broker.createClientFn,
      logger: { log() {}, warn() {}, error() {} },
    });
    await assert.rejects(() => requiredBridge.connect(), /ECONNREFUSED/);

    // 3. Reconnecting client recovers missed DB-persisted ball events via since=<seq>
    await prisma.ballEvent.create({
      data: {
        matchId: matchA.id,
        inningsId: inningsA.id,
        seq: 2,
        overNumber: 0,
        ballNumber: 2,
        batterRuns: 2,
        totalRuns: 2,
        isLegal: true,
      },
    });
    await prisma.match.update({
      where: { id: matchA.id },
      data: { lastSeq: 2 },
    });

    const reconnected = await connectWs(`ws://127.0.0.1:${portB}/ws?matchId=${matchA.id}&since=1`);
    try {
      await waitFor(() =>
        reconnected.messages.some((m) => m.type === 'ball' && m.data.seq === 2)
      );
      const replayedBalls = reconnected.messages.filter((m) => m.type === 'ball');
      assert.equal(replayedBalls.length, 1);
      assert.equal(replayedBalls[0].data.seq, 2);
    } finally {
      reconnected.ws.close();
    }
  });
});
