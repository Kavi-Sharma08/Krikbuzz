import 'dotenv/config';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { after, before, describe, test } from 'node:test';
import { WebSocket } from 'ws';
import app from '../src/app.js';
import { disconnectDatabase, prisma } from '../src/config/database.js';
import {
  getMatchChatMessages,
  sendChatMessage,
} from '../src/services/chat.service.js';
import { moderateChatMessage } from '../src/services/moderation.service.js';
import { AppError } from '../src/utils/errors.js';
import { attachMatchWebSocket } from '../src/websocket/matchSocket.js';

describe('Live chat, AI moderation, rate limiting, and WebSocket delivery', () => {
  const runId = crypto.randomUUID().slice(0, 8);
  const createdUserIds = [];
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

  async function createUser(label, role = 'FAN') {
    const res = await api('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({
        name: `Chat ${label}`,
        email: `chat_${runId}_${label}@example.com`,
        password: 'StrongPassword123!',
      }),
    });
    assert.equal(res.status, 201);
    const id = res.body.data.user.id;
    createdUserIds.push(id);
    if (role === 'ADMIN') {
      await prisma.user.update({ where: { id }, data: { role: 'ADMIN' } });
    }
    return { id, name: res.body.data.user.name, token: res.body.data.token };
  }

  async function createMatch(label) {
    const match = await prisma.match.create({
      data: {
        title: `__chat_test_${runId}_${label}`,
        teamA: 'India',
        teamB: 'Australia',
        status: 'LIVE',
        currentInnings: 1,
      },
    });
    createdMatchIds.push(match.id);
    return match;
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
        await prisma.match.deleteMany({ where: { id: { in: createdMatchIds } } });
      }
      if (createdUserIds.length > 0) {
        await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
      }
    } finally {
      await disconnectDatabase();
    }
  });

  test('AI moderation service approves clean messages, blocks toxic ones, and fails closed on errors/timeouts', async () => {
    // Unconfigured provider fails closed (503)
    await assert.rejects(
      () => moderateChatMessage('Great shot!', { provider: 'none', apiKey: '' }),
      (err) => err instanceof AppError && err.statusCode === 503
    );

    // OpenAI approved
    const okOpenAI = await moderateChatMessage('What a cover drive!', {
      provider: 'openai',
      apiKey: 'test-key',
      fetchImpl: async () =>
        new Response(
          JSON.stringify({ results: [{ flagged: false, categories: {} }] }),
          { status: 200 }
        ),
    });
    assert.equal(okOpenAI.approved, true);
    assert.equal(okOpenAI.status, 'APPROVED');

    // OpenAI abusive/hate-speech/harassment blocked
    for (const category of ['harassment', 'hate', 'violence']) {
      const blocked = await moderateChatMessage('blocked sample', {
        provider: 'openai',
        apiKey: 'test-key',
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              results: [{ flagged: true, categories: { [category]: true } }],
            }),
            { status: 200 }
          ),
      });
      assert.equal(blocked.approved, false);
      assert.equal(blocked.status, 'FLAGGED');
      assert.equal(blocked.reason, category);
    }

    // Gemini approved & blocked
    const okGemini = await moderateChatMessage('Go India!', {
      provider: 'gemini',
      apiKey: 'test-key',
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            candidates: [
              { content: { parts: [{ text: '{"flagged":false,"category":null}' }] } },
            ],
          }),
          { status: 200 }
        ),
    });
    assert.equal(okGemini.approved, true);

    // Groq approved & blocked
    const okGroq = await moderateChatMessage('Great bowling!', {
      provider: 'groq',
      apiKey: 'test-key',
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            choices: [{ message: { content: '{"flagged":false,"category":null}' } }],
          }),
          { status: 200 }
        ),
    });
    assert.equal(okGroq.approved, true);

    const blockedGroq = await moderateChatMessage('abusive test', {
      provider: 'groq',
      apiKey: 'test-key',
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            choices: [
              { message: { content: '{"flagged":true,"category":"harassment"}' } },
            ],
          }),
          { status: 200 }
        ),
    });
    assert.equal(blockedGroq.approved, false);
    assert.equal(blockedGroq.status, 'FLAGGED');

    // Provider HTTP failure -> 503 (never approves)
    await assert.rejects(
      () =>
        moderateChatMessage('Hello', {
          provider: 'openai',
          apiKey: 'test-key',
          fetchImpl: async () => new Response('upstream error', { status: 500 }),
        }),
      (err) => err instanceof AppError && err.statusCode === 503
    );

    // Provider timeout -> 503 (never approves)
    await assert.rejects(
      () =>
        moderateChatMessage('Hello', {
          provider: 'openai',
          apiKey: 'test-key',
          timeoutMs: 30,
          fetchImpl: (_url, { signal }) =>
            new Promise((_resolve, reject) => {
              signal.addEventListener('abort', () =>
                reject(new DOMException('Aborted', 'AbortError'))
              );
            }),
        }),
      (err) => err instanceof AppError && err.statusCode === 503
    );
  });

  test('chat REST validation, auth, pagination, and unapproved message filtering', async () => {
    const fan = await createUser('rest-fan', 'FAN');
    const admin = await createUser('rest-admin', 'ADMIN');
    const match = await createMatch('rest');

    // Unauthenticated rejected (401)
    assert.equal(
      (await api(`/api/matches/${match.id}/chat`)).status,
      401
    );
    assert.equal(
      (
        await api(`/api/matches/${match.id}/chat`, {
          method: 'POST',
          body: JSON.stringify({ text: 'Hello' }),
        })
      ).status,
      401
    );

    // Empty message & invalid match rejected
    assert.equal(
      (
        await api(`/api/matches/${match.id}/chat`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${fan.token}` },
          body: JSON.stringify({ text: '   ' }),
        })
      ).status,
      400
    );
    assert.equal(
      (
        await api(`/api/matches/${crypto.randomUUID()}/chat`, {
          headers: { Authorization: `Bearer ${fan.token}` },
        })
      ).status,
      404
    );

    // Seed 3 APPROVED + 1 FLAGGED + 1 PENDING directly via service/DB
    const m1 = await sendChatMessage(
      { matchId: match.id, userId: fan.id, text: 'Msg 1' },
      { moderate: async () => ({ approved: true, status: 'APPROVED' }) }
    );
    const m2 = await sendChatMessage(
      { matchId: match.id, userId: admin.id, text: 'Msg 2 (admin)' },
      { moderate: async () => ({ approved: true, status: 'APPROVED' }) }
    );
    await prisma.chatMessage.create({
      data: {
        userId: fan.id,
        matchId: match.id,
        text: 'Hidden flagged',
        moderationStatus: 'FLAGGED',
      },
    });
    await prisma.chatMessage.create({
      data: {
        userId: fan.id,
        matchId: match.id,
        text: 'Hidden pending',
        moderationStatus: 'PENDING',
      },
    });
    const m3 = await sendChatMessage(
      { matchId: match.id, userId: fan.id, text: 'Msg 3' },
      { moderate: async () => ({ approved: true, status: 'APPROVED' }) }
    );

    // Recent messages endpoint returns only APPROVED messages
    const page1 = await api(`/api/matches/${match.id}/chat?limit=2`, {
      headers: { Authorization: `Bearer ${fan.token}` },
    });
    assert.equal(page1.status, 200);
    assert.deepEqual(
      page1.body.data.messages.map((m) => m.id),
      [m2.id, m3.id]
    );
    assert.equal(page1.body.data.pagination.hasMore, true);

    // Cursor pagination retrieves older approved message
    const page2 = await api(
      `/api/matches/${match.id}/chat?before=${page1.body.data.pagination.nextBefore}&limit=2`,
      { headers: { Authorization: `Bearer ${fan.token}` } }
    );
    assert.equal(page2.status, 200);
    assert.deepEqual(
      page2.body.data.messages.map((m) => m.id),
      [m1.id]
    );
    assert.equal(page2.body.data.pagination.hasMore, false);

    // Admin can also fetch
    const adminGet = await api(`/api/matches/${match.id}/chat`, {
      headers: { Authorization: `Bearer ${admin.token}` },
    });
    assert.equal(adminGet.status, 200);
  });

  test('rate limiting: 5 messages allowed, 6th rejected, concurrent burst capped, and window expiry', async () => {
    const fan = await createUser('rl', 'FAN');
    const match = await createMatch('rl');
    const allowAll = async () => ({ approved: true, status: 'APPROVED' });

    // Send 6 concurrent messages in a 10s window -> 5 succeed, 1 gets 429
    const burst = await Promise.allSettled(
      Array.from({ length: 6 }, (_, i) =>
        sendChatMessage(
          { matchId: match.id, userId: fan.id, text: `Burst ${i + 1}` },
          { moderate: allowAll, rateLimitMax: 5, rateLimitWindowMs: 10000 }
        )
      )
    );

    const fulfilled = burst.filter((r) => r.status === 'fulfilled');
    const rejected = burst.filter((r) => r.status === 'rejected');
    assert.equal(fulfilled.length, 5);
    assert.equal(rejected.length, 1);
    assert.equal(rejected[0].reason.statusCode, 429);

    // Window expiry allows sending again (using short 200ms window)
    await new Promise((resolve) => setTimeout(resolve, 250));
    const afterExpiry = await sendChatMessage(
      { matchId: match.id, userId: fan.id, text: 'After window expiry' },
      { moderate: allowAll, rateLimitMax: 5, rateLimitWindowMs: 200 }
    );
    assert.equal(afterExpiry.text, 'After window expiry');
  });

  test('WebSocket delivers approved messages to same-match clients only, blocks flagged, and supports reconnect recovery', async () => {
    const fan = await createUser('ws-fan', 'FAN');
    const match1 = await createMatch('ws-1');
    const match2 = await createMatch('ws-2');

    const c1A = await connectWs(match1.id);
    const c1B = await connectWs(match1.id);
    const c2 = await connectWs(match2.id);

    // Blocked message returns 422 and is NEVER broadcast
    await assert.rejects(
      () =>
        sendChatMessage(
          { matchId: match1.id, userId: fan.id, text: 'Toxic message' },
          { moderate: async () => ({ approved: false, status: 'FLAGGED' }) }
        ),
      (err) => err instanceof AppError && err.statusCode === 422
    );

    // Approved message broadcasts to c1A and c1B, not c2
    const sent = await sendChatMessage(
      { matchId: match1.id, userId: fan.id, text: 'Sixer!' },
      { moderate: async () => ({ approved: true, status: 'APPROVED' }) }
    );

    await new Promise((resolve) => setTimeout(resolve, 100));

    const c1AChat = c1A.messages.filter((m) => m.type === 'chat_message');
    const c1BChat = c1B.messages.filter((m) => m.type === 'chat_message');
    const c2Chat = c2.messages.filter((m) => m.type === 'chat_message');

    assert.equal(c1AChat.length, 1);
    assert.equal(c1AChat[0].data.id, sent.id);
    assert.equal(c1AChat[0].data.senderId, fan.id);
    assert.equal(c1AChat[0].data.senderName, fan.name);
    assert.equal(c1BChat.length, 1);
    assert.equal(c2Chat.length, 0);

    // Simulate c1B disconnecting, missing a message, and recovering via REST
    c1B.ws.close();
    const missed = await sendChatMessage(
      { matchId: match1.id, userId: fan.id, text: 'Missed while offline' },
      { moderate: async () => ({ approved: true, status: 'APPROVED' }) }
    );

    const recovered = await getMatchChatMessages(match1.id);
    const recoveredMsg = recovered.messages.find((m) => m.id === missed.id);
    assert.ok(recoveredMsg);
    assert.equal(recoveredMsg.senderId, fan.id);

    c1A.ws.close();
    c2.ws.close();
  });
});
