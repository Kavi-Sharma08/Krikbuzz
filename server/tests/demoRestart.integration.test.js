import 'dotenv/config';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { after, before, describe, test } from 'node:test';
import { MatchStatus, PredictionBucket } from '@prisma/client';
import app from '../src/app.js';
import { disconnectDatabase, prisma } from '../src/config/database.js';
import {
  activeSimulators,
  restartDemoMatch,
  seedMatchSquad,
} from '../src/services/matchSimulator.service.js';

describe('Restart Demo Match — RBAC, cleanup, preservation, and simulator safety', () => {
  const runId = crypto.randomUUID().slice(0, 8);
  const createdUserIds = [];
  const createdMatchIds = [];

  let server;
  let baseUrl;
  let fanToken;
  let adminToken;
  let fanUserId;

  before(async () => {
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;

    const fanRes = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Restart Fan',
        email: `restart_fan_${runId}@example.com`,
        password: 'StrongPassword123!',
      }),
    });
    const fanBody = await fanRes.json();
    fanToken = fanBody.data.token;
    fanUserId = fanBody.data.user.id;
    createdUserIds.push(fanUserId);

    const adminRes = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Restart Admin',
        email: `restart_admin_${runId}@example.com`,
        password: 'StrongPassword123!',
      }),
    });
    const adminBody = await adminRes.json();
    adminToken = adminBody.data.token;
    createdUserIds.push(adminBody.data.user.id);
    await prisma.user.update({
      where: { id: adminBody.data.user.id },
      data: { role: 'ADMIN' },
    });
  });

  after(async () => {
    try {
      for (const id of createdMatchIds) {
        const sim = activeSimulators.get(id);
        if (sim) {
          await sim.stop();
        }
      }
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

  test('non-admin and non-demo match restart requests are rejected', async () => {
    const unauth = await fetch(
      `${baseUrl}/api/matches/00000000-0000-4000-8000-000000000001/restart`,
      { method: 'POST' }
    );
    assert.equal(unauth.status, 401);

    const fanAttempt = await fetch(
      `${baseUrl}/api/matches/00000000-0000-4000-8000-000000000001/restart`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${fanToken}` },
      }
    );
    assert.equal(fanAttempt.status, 403);

    const nonDemoId = crypto.randomUUID();
    const nonDemoAttempt = await fetch(`${baseUrl}/api/matches/${nonDemoId}/restart`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(nonDemoAttempt.status, 400);
  });

  test('restarting completed match deletes old match history, preserves players/users/other matches, rejects LIVE & duplicate restarts, and starts simulator once', async () => {
    const targetMatch = await prisma.match.create({
      data: {
        title: `__restart_target_${runId}`,
        teamA: 'India',
        teamB: 'Australia',
        status: MatchStatus.LIVE,
        currentInnings: 1,
        lastSeq: 5,
      },
    });
    createdMatchIds.push(targetMatch.id);
    await seedMatchSquad(targetMatch.id);

    const unrelatedMatch = await prisma.match.create({
      data: {
        title: `__restart_unrelated_${runId}`,
        teamA: 'England',
        teamB: 'New Zealand',
        status: MatchStatus.COMPLETED,
        currentInnings: 2,
        lastSeq: 12,
      },
    });
    createdMatchIds.push(unrelatedMatch.id);

    const unrelatedInn = await prisma.innings.create({
      data: {
        matchId: unrelatedMatch.id,
        inningsNumber: 1,
        battingTeam: 'England',
        bowlingTeam: 'New Zealand',
        totalRuns: 155,
      },
    });
    await prisma.ballEvent.create({
      data: {
        matchId: unrelatedMatch.id,
        inningsId: unrelatedInn.id,
        seq: 1,
        overNumber: 0,
        ballNumber: 1,
        batterRuns: 4,
        totalRuns: 4,
        isLegal: true,
      },
    });

    // Reject restarting a LIVE match
    await assert.rejects(
      () =>
        restartDemoMatch(targetMatch.id, {
          allowedMatchId: targetMatch.id,
          intervalMs: 40,
        }),
      (err) => err.code === 'MATCH_ALREADY_LIVE'
    );

    // Populate match-specific records on targetMatch and mark COMPLETED
    const oldInn = await prisma.innings.create({
      data: {
        matchId: targetMatch.id,
        inningsNumber: 1,
        battingTeam: 'India',
        bowlingTeam: 'Australia',
        totalRuns: 180,
        wickets: 5,
        legalBalls: 120,
      },
    });
    const oldBall = await prisma.ballEvent.create({
      data: {
        matchId: targetMatch.id,
        inningsId: oldInn.id,
        seq: 5,
        overNumber: 0,
        ballNumber: 1,
        batterRuns: 6,
        totalRuns: 6,
        isLegal: true,
      },
    });
    await prisma.commentary.create({
      data: { ballEventId: oldBall.id, text: 'Old commentary', status: 'COMPLETED' },
    });
    await prisma.inningsSummary.create({
      data: {
        matchId: targetMatch.id,
        inningsId: oldInn.id,
        status: 'COMPLETED',
        highlights: ['Old highlight'],
      },
    });
    await prisma.prediction.create({
      data: {
        userId: fanUserId,
        inningsId: oldInn.id,
        overNumber: 0,
        bucket: PredictionBucket.SIX_TO_TEN,
      },
    });
    await prisma.chatMessage.create({
      data: {
        userId: fanUserId,
        matchId: targetMatch.id,
        text: 'Old chat message',
        moderationStatus: 'APPROVED',
      },
    });
    await prisma.inAppNotification.create({
      data: {
        userId: fanUserId,
        matchId: targetMatch.id,
        inningsId: oldInn.id,
        ballEventSeq: 5,
        title: 'Old Wicket',
        message: 'Old wicket message',
      },
    });
    await prisma.match.update({
      where: { id: targetMatch.id },
      data: { status: MatchStatus.COMPLETED },
    });

    const initialPlayerCount = await prisma.matchPlayer.count({
      where: { matchId: targetMatch.id },
    });
    assert.ok(initialPlayerCount > 0);

    // Concurrent restart calls: one succeeds, second is rejected as RESTART_IN_PROGRESS or MATCH_ALREADY_LIVE
    const [r1, r2] = await Promise.allSettled([
      restartDemoMatch(targetMatch.id, {
        allowedMatchId: targetMatch.id,
        intervalMs: 40,
      }),
      restartDemoMatch(targetMatch.id, {
        allowedMatchId: targetMatch.id,
        intervalMs: 40,
      }),
    ]);

    const succeeded = [r1, r2].filter((r) => r.status === 'fulfilled');
    const failed = [r1, r2].filter((r) => r.status === 'rejected');
    assert.equal(succeeded.length, 1);
    assert.equal(failed.length, 1);

    const restartResult = succeeded[0].value;
    assert.equal(restartResult.match.status, MatchStatus.LIVE);
    assert.equal(restartResult.match.currentInnings, 1);
    assert.equal(restartResult.match.lastSeq, 0);
    assert.equal(restartResult.match.innings.length, 1);
    assert.equal(restartResult.match.innings[0].totalRuns, 0);
    assert.equal(restartResult.simulatorStarted, true);

    // Old match-specific records removed
    assert.equal(
      await prisma.commentary.count({ where: { ballEvent: { matchId: targetMatch.id } } }),
      0
    );
    assert.equal(
      await prisma.inningsSummary.count({ where: { matchId: targetMatch.id } }),
      0
    );
    assert.equal(
      await prisma.prediction.count({ where: { innings: { matchId: targetMatch.id } } }),
      0
    );
    assert.equal(
      await prisma.chatMessage.count({ where: { matchId: targetMatch.id } }),
      0
    );
    assert.equal(
      await prisma.inAppNotification.count({ where: { matchId: targetMatch.id } }),
      0
    );
    const oldBallStillExists = await prisma.ballEvent.findUnique({
      where: { id: oldBall.id },
    });
    assert.equal(oldBallStillExists, null);

    // Players, users, and unrelated match preserved
    assert.equal(
      await prisma.matchPlayer.count({ where: { matchId: targetMatch.id } }),
      initialPlayerCount
    );
    assert.equal(
      await prisma.ballEvent.count({ where: { matchId: unrelatedMatch.id } }),
      1
    );

    // Simulator generates new balls starting from seq=1
    let newBalls = [];
    for (let i = 0; i < 40; i += 1) {
      newBalls = await prisma.ballEvent.findMany({
        where: { matchId: targetMatch.id },
        orderBy: { seq: 'asc' },
      });
      if (newBalls.length >= 1) break;
      await new Promise((r) => setTimeout(r, 50));
    }

    const sim = activeSimulators.get(targetMatch.id);
    if (sim) {
      await sim.stop();
    }

    assert.ok(newBalls.length >= 1);
    assert.equal(newBalls[0].seq, 1);
    assert.notEqual(newBalls[0].id, oldBall.id);
  });
});
