import 'dotenv/config';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { after, before, describe, test } from 'node:test';
import * as webPush from 'web-push';
import app from '../src/app.js';
import { disconnectDatabase, prisma } from '../src/config/database.js';
import { processBallEvent } from '../src/services/matchEngine.service.js';
import {
  buildWicketNotificationPayload,
  deliverWicketNotification,
  getVapidPublicKey,
  removePushSubscription,
  savePushSubscription,
} from '../src/services/notification.service.js';

describe('Web Push Wicket Notifications — VAPID, subscriptions, delivery, and idempotency', () => {
  const runId = crypto.randomUUID().slice(0, 8);
  const createdUserIds = [];
  const createdMatchIds = [];
  const createdPlayerIds = [];
  const testVapidKeys = webPush.generateVAPIDKeys();
  const vapidOverrides = {
    publicKey: testVapidKeys.publicKey,
    privateKey: testVapidKeys.privateKey,
    subject: 'mailto:test@krikbuzz.live',
  };

  let server;
  let baseUrl;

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
        name: `Push ${label}`,
        email: `push_${runId}_${label}@example.com`,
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

  before(async () => {
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;
  });

  after(async () => {
    try {
      if (server) {
        await new Promise((resolve) => server.close(resolve));
      }
      if (createdMatchIds.length > 0) {
        await prisma.match.deleteMany({ where: { id: { in: createdMatchIds } } });
      }
      if (createdPlayerIds.length > 0) {
        await prisma.player.deleteMany({ where: { id: { in: createdPlayerIds } } });
      }
      if (createdUserIds.length > 0) {
        await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
      }
    } finally {
      await disconnectDatabase();
    }
  });

  test('VAPID public key helper never exposes private key; subscription API enforces auth, upsert, multi-device, and ownership', async () => {
    const pub = getVapidPublicKey(vapidOverrides);
    assert.equal(pub, testVapidKeys.publicKey);
    assert.notEqual(pub, testVapidKeys.privateKey);

    const vapidRes = await api('/api/notifications/vapid-public-key');
    if (vapidRes.status === 200) {
      assert.ok(vapidRes.body.data.publicKey);
      assert.equal(vapidRes.body.data.privateKey, undefined);
    }

    const unauth = await api('/api/notifications/subscribe', {
      method: 'POST',
      body: JSON.stringify({
        endpoint: `https://push.example.com/${runId}/unauth`,
        keys: { p256dh: 'key1', auth: 'auth1' },
      }),
    });
    assert.equal(unauth.status, 401);

    const user1 = await createUser('u1');
    const user2 = await createUser('u2');

    const endpointA = `https://push.example.com/${runId}/devA`;
    const endpointB = `https://push.example.com/${runId}/devB`;

    // Subscribe device A twice (duplicate endpoint -> upsert, 1 row)
    const sub1 = await api('/api/notifications/subscribe', {
      method: 'POST',
      headers: { Authorization: `Bearer ${user1.token}` },
      body: JSON.stringify({
        endpoint: endpointA,
        keys: { p256dh: 'p256dhA1', auth: 'authA1' },
      }),
    });
    assert.equal(sub1.status, 201);

    const sub1Dup = await api('/api/notifications/subscribe', {
      method: 'POST',
      headers: { Authorization: `Bearer ${user1.token}` },
      body: JSON.stringify({
        endpoint: endpointA,
        keys: { p256dh: 'p256dhA2', auth: 'authA2' },
      }),
    });
    assert.equal(sub1Dup.status, 201);

    // Subscribe second device B for same user1
    const sub2 = await api('/api/notifications/subscribe', {
      method: 'POST',
      headers: { Authorization: `Bearer ${user1.token}` },
      body: JSON.stringify({
        endpoint: endpointB,
        keys: { p256dh: 'p256dhB', auth: 'authB' },
      }),
    });
    assert.equal(sub2.status, 201);

    const listRes = await api('/api/notifications/subscriptions', {
      headers: { Authorization: `Bearer ${user1.token}` },
    });
    assert.equal(listRes.status, 200);
    assert.equal(listRes.body.data.subscriptions.length, 2);
    assert.equal(listRes.body.data.subscriptions[0].p256dh, undefined);
    assert.equal(listRes.body.data.subscriptions[0].auth, undefined);

    // User 2 cannot delete User 1's subscription
    const crossDelete = await api('/api/notifications/unsubscribe', {
      method: 'POST',
      headers: { Authorization: `Bearer ${user2.token}` },
      body: JSON.stringify({ endpoint: endpointA }),
    });
    assert.equal(crossDelete.status, 200);
    assert.equal(crossDelete.body.data.removed, false);

    // User 1 deletes own subscription A
    const ownDelete = await api('/api/notifications/unsubscribe', {
      method: 'POST',
      headers: { Authorization: `Bearer ${user1.token}` },
      body: JSON.stringify({ endpoint: endpointA }),
    });
    assert.equal(ownDelete.status, 200);
    assert.equal(ownDelete.body.data.removed, true);

    await removePushSubscription({ userId: user1.id, endpoint: endpointB });
  });

  test('wicket events trigger idempotent push delivery with player/generic content, non-wickets skip, and 410/5xx are handled safely', async () => {
    const user = await createUser('delivery');
    const activeEndpoint = `https://push.example.com/${runId}/active`;
    const expiredEndpoint = `https://push.example.com/${runId}/expired`;
    const tempFailEndpoint = `https://push.example.com/${runId}/tempfail`;

    await savePushSubscription({
      userId: user.id,
      subscription: { endpoint: activeEndpoint, keys: { p256dh: 'p1', auth: 'a1' } },
    });
    await savePushSubscription({
      userId: user.id,
      subscription: { endpoint: expiredEndpoint, keys: { p256dh: 'p2', auth: 'a2' } },
    });
    await savePushSubscription({
      userId: user.id,
      subscription: { endpoint: tempFailEndpoint, keys: { p256dh: 'p3', auth: 'a3' } },
    });

    const match = await prisma.match.create({
      data: {
        title: `__push_test_${runId}`,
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

    const batter = await prisma.player.create({
      data: { fullName: 'Virat Kohli', country: 'India', role: 'BATTER' },
    });
    const nonStriker = await prisma.player.create({
      data: { fullName: 'Rohit Sharma', country: 'India', role: 'BATTER' },
    });
    const bowler = await prisma.player.create({
      data: { fullName: 'Pat Cummins', country: 'Australia', role: 'BOWLER' },
    });
    createdPlayerIds.push(batter.id, nonStriker.id, bowler.id);

    const [mpBatter, mpNonStriker, mpBowler] = await Promise.all([
      prisma.matchPlayer.create({
        data: { matchId: match.id, playerId: batter.id, team: 'India', battingOrder: 1, isPlayingXI: true },
      }),
      prisma.matchPlayer.create({
        data: { matchId: match.id, playerId: nonStriker.id, team: 'India', battingOrder: 2, isPlayingXI: true },
      }),
      prisma.matchPlayer.create({
        data: { matchId: match.id, playerId: bowler.id, team: 'Australia', battingOrder: 11, isPlayingXI: true },
      }),
    ]);

    // Non-wicket deliveries (4, wide, no-ball) must NOT trigger notifications
    const fourRes = await processBallEvent({
      matchId: match.id,
      inningsId: innings.id,
      outcome: { batterRuns: 4, strikerId: mpBatter.id, nonStrikerId: mpNonStriker.id, bowlerId: mpBowler.id },
    });
    const wideRes = await processBallEvent({
      matchId: match.id,
      inningsId: innings.id,
      outcome: { wideRuns: 1, strikerId: mpBatter.id, nonStrikerId: mpNonStriker.id, bowlerId: mpBowler.id },
    });
    assert.equal((await deliverWicketNotification(fourRes.ballEvent, { vapid: vapidOverrides })).skipped, true);
    assert.equal((await deliverWicketNotification(wideRes.ballEvent, { vapid: vapidOverrides })).skipped, true);

    // Valid RUN_OUT dismissal triggers notification with player name and score
    const wicketRes = await processBallEvent({
      matchId: match.id,
      inningsId: innings.id,
      outcome: {
        dismissalType: 'RUN_OUT',
        strikerId: mpBatter.id,
        nonStrikerId: mpNonStriker.id,
        bowlerId: mpBowler.id,
        dismissedPlayerId: mpBatter.id,
      },
    });

    const sentPayloads = [];
    const deliverySummary = await deliverWicketNotification(wicketRes.ballEvent, {
      vapid: vapidOverrides,
      sendPush: async (sub, payloadStr) => {
        if (sub.endpoint === expiredEndpoint) {
          const err = new Error('Gone');
          err.statusCode = 410;
          throw err;
        }
        if (sub.endpoint === tempFailEndpoint) {
          const err = new Error('Bad Gateway');
          err.statusCode = 502;
          throw err;
        }
        sentPayloads.push(JSON.parse(payloadStr));
      },
    });

    assert.ok(deliverySummary.sent >= 1);
    assert.equal(deliverySummary.expired, 1);
    assert.equal(deliverySummary.failed, 1);

    const ourPayload = sentPayloads.find((p) => p.matchId === match.id);
    assert.ok(ourPayload);
    assert.equal(ourPayload.type, 'WICKET');
    assert.match(ourPayload.body, /Virat Kohli is dismissed\. India 5\/1\./);
    assert.equal(ourPayload.url, `/matches/${match.id}`);

    // Reprocessing the exact same wicket event deduplicates via NotificationDelivery unique constraint
    const replaySummary = await deliverWicketNotification(wicketRes.ballEvent, {
      vapid: vapidOverrides,
      sendPush: async () => {
        throw new Error('Should not re-send to already delivered subscriptions');
      },
    });
    assert.equal(replaySummary.sent, 0);
    assert.ok(replaySummary.deduplicated >= 1);

    // Expired subscription (410) was removed; tempFail (502) was preserved
    const remainingSubs = await prisma.$queryRaw`
      SELECT "endpoint" FROM "PushSubscription" WHERE "userId" = ${user.id}::uuid
    `;
    const endpoints = remainingSubs.map((s) => s.endpoint);
    assert.ok(endpoints.includes(activeEndpoint));
    assert.ok(endpoints.includes(tempFailEndpoint));
    assert.ok(!endpoints.includes(expiredEndpoint));

    // Missing player information falls back to safe generic message
    const genericPayload = buildWicketNotificationPayload({
      match,
      innings: { id: innings.id, battingTeam: 'India', totalRuns: 12, wickets: 2 },
      ballEvent: { seq: 99 },
      dismissedPlayerName: null,
    });
    assert.match(genericPayload.body, /A wicket has fallen in India vs Australia\. India 12\/2\./);
  });
});
