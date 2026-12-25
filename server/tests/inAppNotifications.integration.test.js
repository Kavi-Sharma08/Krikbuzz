import 'dotenv/config';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { after, before, describe, test } from 'node:test';
import { WebSocket } from 'ws';
import app from '../src/app.js';
import { disconnectDatabase, prisma } from '../src/config/database.js';
import { processBallEvent } from '../src/services/matchEngine.service.js';
import { createInAppWicketNotifications } from '../src/services/notification.service.js';
import { attachMatchWebSocket } from '../src/websocket/matchSocket.js';

describe('In-App Notification Centre — generation, cursor pagination, ownership, and WS delivery', () => {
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

  async function createUser(label) {
    const res = await api('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({
        name: `InApp ${label}`,
        email: `inapp_${runId}_${label}@example.com`,
        password: 'StrongPassword123!',
      }),
    });
    assert.equal(res.status, 201);
    createdUserIds.push(res.body.data.user.id);
    return {
      id: res.body.data.user.id,
      token: res.body.data.token,
    };
  }

  async function connectNotificationWs(token) {
    const ws = new WebSocket(`${wsBaseUrl}/ws/notifications?token=${encodeURIComponent(token)}`);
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

  test('wicket creates idempotent in-app notifications, non-wickets do not, WS delivers only to recipient, and ownership is enforced', async () => {
    const user1 = await createUser('u1');
    const user2 = await createUser('u2');

    const match = await prisma.match.create({
      data: {
        title: `__inapp_test_${runId}_core`,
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

    const ws1 = await connectNotificationWs(user1.token);

    try {
      // Non-wicket deliveries must not create notifications
      const dotRes = await processBallEvent({
        matchId: match.id,
        inningsId: innings.id,
        outcome: { batterRuns: 0 },
      });
      const fourRes = await processBallEvent({
        matchId: match.id,
        inningsId: innings.id,
        outcome: { batterRuns: 4 },
      });
      const wideRes = await processBallEvent({
        matchId: match.id,
        inningsId: innings.id,
        outcome: { wideRuns: 1 },
      });
      const nbRes = await processBallEvent({
        matchId: match.id,
        inningsId: innings.id,
        outcome: { noBallRuns: 1 },
      });

      assert.equal((await createInAppWicketNotifications(dotRes.ballEvent, { recipientUserIds: [user1.id] })).skipped, true);
      assert.equal((await createInAppWicketNotifications(fourRes.ballEvent, { recipientUserIds: [user1.id] })).skipped, true);
      assert.equal((await createInAppWicketNotifications(wideRes.ballEvent, { recipientUserIds: [user1.id] })).skipped, true);
      assert.equal((await createInAppWicketNotifications(nbRes.ballEvent, { recipientUserIds: [user1.id] })).skipped, true);

      // Valid wicket creates 1 notification for user1 and pushes notification:new over WS
      const wicketRes = await processBallEvent({
        matchId: match.id,
        inningsId: innings.id,
        outcome: { dismissalType: 'BOWLED' },
      });
      const created = await createInAppWicketNotifications(wicketRes.ballEvent, {
        recipientUserIds: [user1.id],
      });
      assert.equal(created.createdCount, 1);

      // Replaying same BallEvent creates 0 duplicates
      const replay = await createInAppWicketNotifications(wicketRes.ballEvent, {
        recipientUserIds: [user1.id],
      });
      assert.equal(replay.createdCount, 0);

      await new Promise((r) => setTimeout(r, 80));
      const newEvents = ws1.messages.filter((m) => m.type === 'notification:new');
      assert.equal(newEvents.length, 1);
      assert.equal(newEvents[0].data.userId, user1.id);
      assert.equal(newEvents[0].data.matchId, match.id);

      const notifId = newEvents[0].data.id;

      // User 2 cannot see, mark read, or delete User 1's notification
      const u2List = await api('/api/notifications/in-app', {
        headers: { Authorization: `Bearer ${user2.token}` },
      });
      assert.equal(u2List.status, 200);
      assert.equal(u2List.body.data.notifications.some((n) => n.id === notifId), false);

      const u2Read = await api(`/api/notifications/in-app/${notifId}/read`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${user2.token}` },
      });
      assert.equal(u2Read.status, 404);

      const u2Delete = await api(`/api/notifications/in-app/${notifId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${user2.token}` },
      });
      assert.equal(u2Delete.status, 404);

      // User 1 unread count, mark-read, mark-all-read, and delete
      const unreadRes = await api('/api/notifications/in-app/unread-count', {
        headers: { Authorization: `Bearer ${user1.token}` },
      });
      assert.equal(unreadRes.status, 200);
      assert.equal(unreadRes.body.data.unreadCount, 1);

      const readRes = await api(`/api/notifications/in-app/${notifId}/read`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${user1.token}` },
      });
      assert.equal(readRes.status, 200);
      assert.equal(readRes.body.data.notification.isRead, true);
      assert.equal(readRes.body.data.unreadCount, 0);

      const delRes = await api(`/api/notifications/in-app/${notifId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${user1.token}` },
      });
      assert.equal(delRes.status, 200);
      assert.equal(delRes.body.data.deleted, true);
    } finally {
      ws1.ws.close();
    }
  });

  test('server-side cursor-based pagination returns 10 per page, handles new arrivals between pages, and enforces ownership', async () => {
    const user1 = await createUser('page1');
    const user2 = await createUser('page2');

    const match = await prisma.match.create({
      data: {
        title: `__inapp_test_${runId}_pagination`,
        teamA: 'India',
        teamB: 'Australia',
        status: 'LIVE',
        currentInnings: 1,
      },
    });
    createdMatchIds.push(match.id);

    const inningsId = crypto.randomUUID();
    const baseTime = Date.now() - 60000;
    for (let i = 1; i <= 15; i += 1) {
      const createdAt = new Date(baseTime + i * 1000);
      await prisma.$executeRaw`
        INSERT INTO "InAppNotification" ("id", "userId", "matchId", "inningsId", "ballEventSeq", "type", "title", "message", "isRead", "createdAt")
        VALUES (gen_random_uuid(), ${user1.id}::uuid, ${match.id}::uuid, ${inningsId}::uuid, ${i}::int, 'WICKET', ${`Wicket #${i}`}, ${`Seq ${i}`}, false, ${createdAt})
      `;
    }

    // Initial request returns 10 newest notifications
    const page1 = await api('/api/notifications/in-app?limit=10', {
      headers: { Authorization: `Bearer ${user1.token}` },
    });
    assert.equal(page1.status, 200);
    assert.equal(page1.body.data.notifications.length, 10);
    assert.equal(page1.body.data.hasMore, true);
    assert.ok(page1.body.data.nextCursor);
    assert.equal(page1.body.data.notifications[0].ballEventSeq, 15);
    assert.equal(page1.body.data.notifications[9].ballEventSeq, 6);

    // New notification arrives between page1 and page2
    const arrivedAt = new Date(baseTime + 20000);
    await prisma.$executeRaw`
      INSERT INTO "InAppNotification" ("id", "userId", "matchId", "inningsId", "ballEventSeq", "type", "title", "message", "isRead", "createdAt")
      VALUES (gen_random_uuid(), ${user1.id}::uuid, ${match.id}::uuid, ${inningsId}::uuid, 16, 'WICKET', 'Wicket #16', 'Seq 16', false, ${arrivedAt})
    `;

    // User 2 cannot use User 1's cursor
    const crossCursor = await api(
      `/api/notifications/in-app?limit=10&cursor=${page1.body.data.nextCursor}`,
      { headers: { Authorization: `Bearer ${user2.token}` } }
    );
    assert.equal(crossCursor.status, 400);

    // Page 2 returns remaining 5 without duplicates and hasMore=false
    const page2 = await api(
      `/api/notifications/in-app?limit=10&cursor=${page1.body.data.nextCursor}`,
      { headers: { Authorization: `Bearer ${user1.token}` } }
    );
    assert.equal(page2.status, 200);
    assert.equal(page2.body.data.notifications.length, 5);
    assert.equal(page2.body.data.hasMore, false);
    assert.equal(page2.body.data.nextCursor, null);
    assert.equal(page2.body.data.notifications[0].ballEventSeq, 5);
    assert.equal(page2.body.data.notifications[4].ballEventSeq, 1);

    // Mark all as read sets unreadCount to 0
    const markAll = await api('/api/notifications/in-app/read-all', {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${user1.token}` },
    });
    assert.equal(markAll.status, 200);
    assert.equal(markAll.body.data.unreadCount, 0);
  });
});
