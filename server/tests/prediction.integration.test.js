import 'dotenv/config';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { after, before, describe, test } from 'node:test';
import { WebSocket } from 'ws';
import app from '../src/app.js';
import { disconnectDatabase, prisma } from '../src/config/database.js';
import { processBallEvent } from '../src/services/matchEngine.service.js';
import { settleOverPredictions } from '../src/services/prediction.service.js';
import { attachMatchWebSocket } from '../src/websocket/matchSocket.js';

describe('Over predictions, settlement, leaderboard, and WebSocket events', () => {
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

  async function createFan(label) {
    const res = await api('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({
        name: `Fan ${label}`,
        email: `pred_${runId}_${label}@example.com`,
        password: 'StrongPassword123!',
      }),
    });
    assert.equal(res.status, 201);
    createdUserIds.push(res.body.data.user.id);
    return {
      id: res.body.data.user.id,
      name: res.body.data.user.name,
      token: res.body.data.token,
    };
  }

  async function createLiveMatch(label) {
    const match = await prisma.match.create({
      data: {
        title: `__pred_test_${runId}_${label}`,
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

  test('prediction rules, validation, RBAC, duplicate rejection, and eligibility', async () => {
    const fan = await createFan('rules');
    const admin = await createFan('admin');
    await prisma.user.update({ where: { id: admin.id }, data: { role: 'ADMIN' } });

    const { match, innings } = await createLiveMatch('rules');
    const other = await createLiveMatch('other');

    // Unauthenticated rejected (401)
    const unauth = await api(`/api/matches/${match.id}/predictions`, {
      method: 'POST',
      body: JSON.stringify({ inningsId: innings.id, overNumber: 0, bucket: 'ZERO_TO_FIVE' }),
    });
    assert.equal(unauth.status, 401);

    // ADMIN rejected (403)
    const adminAttempt = await api(`/api/matches/${match.id}/predictions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${admin.token}` },
      body: JSON.stringify({ inningsId: innings.id, overNumber: 0, bucket: 'ZERO_TO_FIVE' }),
    });
    assert.equal(adminAttempt.status, 403);

    // Invalid bucket (400)
    const badBucket = await api(`/api/matches/${match.id}/predictions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fan.token}` },
      body: JSON.stringify({ inningsId: innings.id, overNumber: 0, bucket: 'TWENTY_PLUS' }),
    });
    assert.equal(badBucket.status, 400);

    // Invalid innings/match association (400)
    const mismatch = await api(`/api/matches/${match.id}/predictions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fan.token}` },
      body: JSON.stringify({
        inningsId: other.innings.id,
        overNumber: 0,
        bucket: 'ZERO_TO_FIVE',
      }),
    });
    assert.equal(mismatch.status, 400);

    // Valid prediction before first delivery of over 0
    const ok = await api(`/api/matches/${match.id}/predictions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fan.token}` },
      body: JSON.stringify({
        innings: innings.id,
        over: 0,
        bucket: 'SIX_TO_TEN',
      }),
    });
    assert.equal(ok.status, 201);
    assert.equal(ok.body.data.prediction.status, 'PENDING');

    // Duplicate prediction rejected (409)
    const dup = await api(`/api/matches/${match.id}/predictions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fan.token}` },
      body: JSON.stringify({
        inningsId: innings.id,
        overNumber: 0,
        bucket: 'ZERO_TO_FIVE',
      }),
    });
    assert.equal(dup.status, 409);

    // Bowl first ball (wide) of over 0 -> over 0 locks, over 1 becomes eligible
    await processBallEvent({
      matchId: match.id,
      inningsId: innings.id,
      outcome: { wideRuns: 1 },
    });

    const fan2 = await createFan('after-start');
    const lockedAttempt = await api(`/api/matches/${match.id}/predictions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fan2.token}` },
      body: JSON.stringify({
        inningsId: innings.id,
        overNumber: 0,
        bucket: 'ZERO_TO_FIVE',
      }),
    });
    assert.equal(lockedAttempt.status, 409);

    // Over 1 is eligible during active over 0
    const over1Ok = await api(`/api/matches/${match.id}/predictions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fan2.token}` },
      body: JSON.stringify({
        inningsId: innings.id,
        overNumber: 1,
        bucket: 'ELEVEN_PLUS',
      }),
    });
    assert.equal(over1Ok.status, 201);
  });

  test('automatic settlement, extras, partial final over, idempotency, leaderboard, and WS events', async () => {
    const fanExact = await createFan('exact');
    const fanAdj = await createFan('adj');
    const fanMiss = await createFan('miss');

    const { match, innings } = await createLiveMatch('settle');
    const otherMatch = await createLiveMatch('isolated');

    // Connect WebSocket client to listen for over_settled and leaderboard_updated
    const ws = new WebSocket(`${wsBaseUrl}/ws?matchId=${match.id}&since=0`);
    const wsMessages = [];
    ws.on('message', (raw) => wsMessages.push(JSON.parse(raw.toString())));
    await new Promise((resolve) => {
      const check = setInterval(() => {
        if (wsMessages.some((m) => m.type === 'connected')) {
          clearInterval(check);
          resolve();
        }
      }, 20);
    });

    // Submit predictions for Over 0:
    // Actual Over 0 will score 8 runs (including 1 wide + 1 no-ball + 6 batter runs) => SIX_TO_TEN
    await api(`/api/matches/${match.id}/predictions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanExact.token}` },
      body: JSON.stringify({ inningsId: innings.id, overNumber: 0, bucket: 'SIX_TO_TEN' }),
    });
    await api(`/api/matches/${match.id}/predictions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanAdj.token}` },
      body: JSON.stringify({ inningsId: innings.id, overNumber: 0, bucket: 'ZERO_TO_FIVE' }),
    });
    // Pending prediction on over 1 (should be excluded from leaderboard while pending)
    await processBallEvent({
      matchId: match.id,
      inningsId: innings.id,
      outcome: { wideRuns: 1 },
    });
    await api(`/api/matches/${match.id}/predictions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanMiss.token}` },
      body: JSON.stringify({ inningsId: innings.id, overNumber: 1, bucket: 'ZERO_TO_FIVE' }),
    });

    // Finish over 0: 1 no-ball + 6 legal balls totaling 7 more runs => 8 total runs in Over 0
    await processBallEvent({
      matchId: match.id,
      inningsId: innings.id,
      outcome: { noBallRuns: 1 },
    });
    for (let i = 0; i < 6; i += 1) {
      await processBallEvent({
        matchId: match.id,
        inningsId: innings.id,
        outcome: { batterRuns: i === 0 ? 6 : 0 },
      });
    }

    // Verify WebSocket received over_settled and leaderboard_updated
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(
      wsMessages.some((m) => m.type === 'over_settled' && m.data.actualRuns === 8),
      true
    );
    assert.equal(
      wsMessages.some((m) => m.type === 'leaderboard_updated'),
      true
    );
    ws.close();

    // Verify idempotency: re-running settleOverPredictions returns null
    const secondSettle = await prisma.$transaction((tx) =>
      settleOverPredictions(tx, {
        matchId: match.id,
        inningsId: innings.id,
        overNumber: 0,
      })
    );
    assert.equal(secondSettle, null);

    // Check leaderboard after Over 0 (fanMiss only has pending over 1, excluded)
    const lb1 = await api(`/api/matches/${match.id}/leaderboard`, {
      headers: { Authorization: `Bearer ${fanExact.token}` },
    });
    assert.equal(lb1.status, 200);
    assert.equal(lb1.body.data.rankings.length, 2);
    assert.equal(lb1.body.data.rankings[0].userId, fanExact.id);
    assert.equal(lb1.body.data.rankings[0].totalPoints, 10);
    assert.equal(lb1.body.data.rankings[0].correctPredictions, 1);
    assert.equal(lb1.body.data.rankings[1].userId, fanAdj.id);
    assert.equal(lb1.body.data.rankings[1].totalPoints, 3);

    // Isolated other match has empty leaderboard
    const lbOther = await api(`/api/matches/${otherMatch.match.id}/leaderboard`, {
      headers: { Authorization: `Bearer ${fanExact.token}` },
    });
    assert.equal(lbOther.body.data.rankings.length, 0);

    // End innings 1 early with 10 wickets during partial Over 1 (11 runs -> ELEVEN_PLUS vs fanMiss ZERO_TO_FIVE = 0 pts)
    await processBallEvent({
      matchId: match.id,
      inningsId: innings.id,
      outcome: { batterRuns: 6 },
    });
    await processBallEvent({
      matchId: match.id,
      inningsId: innings.id,
      outcome: { batterRuns: 5 },
    });
    for (let w = 0; w < 10; w += 1) {
      await processBallEvent({
        matchId: match.id,
        inningsId: innings.id,
        outcome: { dismissalType: 'BOWLED' },
      });
    }

    // No pending predictions left in innings 1
    const pendingCount = await prisma.prediction.count({
      where: { inningsId: innings.id, status: 'PENDING' },
    });
    assert.equal(pendingCount, 0);

    // Start innings 2 and verify leaderboard aggregates across innings
    const innings2 = await prisma.innings.create({
      data: {
        matchId: match.id,
        inningsNumber: 2,
        battingTeam: 'Australia',
        bowlingTeam: 'India',
      },
    });
    await prisma.match.update({
      where: { id: match.id },
      data: { currentInnings: 2 },
    });

    await api(`/api/matches/${match.id}/predictions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanAdj.token}` },
      body: JSON.stringify({ inningsId: innings2.id, overNumber: 0, bucket: 'ZERO_TO_FIVE' }),
    });
    for (let i = 0; i < 6; i += 1) {
      await processBallEvent({
        matchId: match.id,
        inningsId: innings2.id,
        outcome: { batterRuns: 0 },
      });
    }

    const lb2 = await api(`/api/matches/${match.id}/leaderboard`, {
      headers: { Authorization: `Bearer ${fanExact.token}` },
    });
    const fanAdjRow = lb2.body.data.rankings.find((r) => r.userId === fanAdj.id);
    assert.equal(fanAdjRow.totalPoints, 13); // 3 from inn1 + 10 from inn2
    assert.equal(fanAdjRow.settledPredictions, 2);
    assert.equal(fanAdjRow.correctPredictions, 1);
  });

  test('concurrent prediction submission racing with first ball of over 0', async () => {
    const fan = await createFan('race');
    const { match, innings } = await createLiveMatch('race');

    const [predRes, ballRes] = await Promise.all([
      api(`/api/matches/${match.id}/predictions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${fan.token}` },
        body: JSON.stringify({
          inningsId: innings.id,
          overNumber: 0,
          bucket: 'ZERO_TO_FIVE',
        }),
      }),
      processBallEvent({
        matchId: match.id,
        inningsId: innings.id,
        outcome: { batterRuns: 1 },
      }),
    ]);

    assert.equal(ballRes.ballEvent.seq, 1);
    // Either prediction won the lock before ball 1 (201), or ball 1 won and prediction was rejected (409)
    assert.equal(predRes.status === 201 || predRes.status === 409, true);
  });
});
