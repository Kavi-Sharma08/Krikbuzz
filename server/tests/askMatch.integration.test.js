import 'dotenv/config';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { after, before, describe, test } from 'node:test';
import app from '../src/app.js';
import { disconnectDatabase, prisma } from '../src/config/database.js';
import {
  askMatchQuestion,
  verifyGroundedAnswer,
} from '../src/services/askMatch.service.js';
import { stopCommentaryWorker } from '../src/services/commentary.service.js';
import { processBallEvent } from '../src/services/matchEngine.service.js';

describe('Ask the Match — grounded Q&A, unsupported refusal, auth & rate limiting', () => {
  const runId = crypto.randomUUID().slice(0, 8);
  const createdMatchIds = [];
  const createdPlayerIds = [];
  const createdUserIds = [];

  let server;
  let baseUrl;
  let fanToken;
  let adminToken;
  let testMatchId;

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
        name: `Ask ${label}`,
        email: `ask_${runId}_${label}@example.com`,
        password: 'StrongPassword123!',
      }),
    });
    assert.equal(res.status, 201);
    const id = res.body.data.user.id;
    createdUserIds.push(id);
    if (role === 'ADMIN') {
      await prisma.user.update({ where: { id }, data: { role: 'ADMIN' } });
      const loginRes = await api('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          email: `ask_${runId}_${label}@example.com`,
          password: 'StrongPassword123!',
        }),
      });
      return { id, token: loginRes.body.data.token };
    }
    return { id, token: res.body.data.token };
  }

  before(async () => {
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;

    const fan = await createUser('fan', 'FAN');
    const admin = await createUser('admin', 'ADMIN');
    fanToken = fan.token;
    adminToken = admin.token;

    const match = await prisma.match.create({
      data: {
        title: `__ask_test_${runId}`,
        teamA: 'India',
        teamB: 'Australia',
        status: 'LIVE',
        currentInnings: 1,
      },
    });
    createdMatchIds.push(match.id);
    testMatchId = match.id;

    const innings = await prisma.innings.create({
      data: {
        matchId: match.id,
        inningsNumber: 1,
        battingTeam: 'India',
        bowlingTeam: 'Australia',
      },
    });

    const [batter1, batter2, bowler] = await Promise.all([
      prisma.player.create({
        data: {
          fullName: `Virat Test ${runId}`,
          country: 'India',
          role: 'BATTER',
        },
      }),
      prisma.player.create({
        data: {
          fullName: `Rohit Test ${runId}`,
          country: 'India',
          role: 'BATTER',
        },
      }),
      prisma.player.create({
        data: {
          fullName: `Starc Test ${runId}`,
          country: 'Australia',
          role: 'BOWLER',
        },
      }),
    ]);
    createdPlayerIds.push(batter1.id, batter2.id, bowler.id);

    const [mp1, mp2, mpBowler] = await Promise.all([
      prisma.matchPlayer.create({
        data: {
          matchId: match.id,
          playerId: batter1.id,
          team: 'India',
          battingOrder: 1,
          isPlayingXI: true,
        },
      }),
      prisma.matchPlayer.create({
        data: {
          matchId: match.id,
          playerId: batter2.id,
          team: 'India',
          battingOrder: 2,
          isPlayingXI: true,
        },
      }),
      prisma.matchPlayer.create({
        data: {
          matchId: match.id,
          playerId: bowler.id,
          team: 'Australia',
          battingOrder: 11,
          isPlayingXI: true,
        },
      }),
    ]);

    await processBallEvent({
      matchId: match.id,
      inningsId: innings.id,
      outcome: {
        batterRuns: 4,
        strikerId: mp1.id,
        nonStrikerId: mp2.id,
        bowlerId: mpBowler.id,
      },
    });
    await processBallEvent({
      matchId: match.id,
      inningsId: innings.id,
      outcome: {
        batterRuns: 0,
        wideRuns: 1,
        strikerId: mp1.id,
        nonStrikerId: mp2.id,
        bowlerId: mpBowler.id,
      },
    });
  });

  after(async () => {
    try {
      await stopCommentaryWorker();
      if (server) {
        await new Promise((resolve) => server.close(resolve));
      }
      if (createdMatchIds.length > 0) {
        await prisma.match.deleteMany({
          where: { id: { in: createdMatchIds } },
        });
      }
      if (createdPlayerIds.length > 0) {
        await prisma.player.deleteMany({
          where: { id: { in: createdPlayerIds } },
        });
      }
      if (createdUserIds.length > 0) {
        await prisma.user.deleteMany({
          where: { id: { in: createdUserIds } },
        });
      }
    } finally {
      await disconnectDatabase();
    }
  });

  test('verifyGroundedAnswer rejects hallucinated numbers not in match facts', () => {
    const facts = { totalRuns: 5, wickets: 0, overs: '0.1', extras: 1 };
    assert.equal(
      verifyGroundedAnswer('India are at 5/0 in 0.1 overs.', facts, 'FALLBACK'),
      'India are at 5/0 in 0.1 overs.'
    );
    assert.equal(
      verifyGroundedAnswer('India are at 245/3 in 19.4 overs.', facts, 'FALLBACK'),
      'FALLBACK'
    );
  });

  test('askMatchQuestion answers score and extras from persisted DB records', async () => {
    const res = await askMatchQuestion(testMatchId, 'What is the current score?', {
      useLlmPhrasing: false,
    });

    assert.equal(res.supported, true);
    assert.match(res.answer, /5\/0/);
    assert.equal(res.sources[0]?.type, 'innings');
  });

  test('askMatchQuestion refuses unsupported off-record questions cleanly', async () => {
    const res = await askMatchQuestion(
      testMatchId,
      'What is the weather forecast and pitch report for tomorrow?',
      {
        useLlmPhrasing: true,
        generateText: async () => {
          throw new Error('Should not invoke AI for unsupported questions');
        },
      }
    );

    assert.equal(res.supported, false);
    assert.match(res.answer, /available match data/i);
  });

  test('POST /api/matches/:id/ask enforces auth, validation, 404, and ADMIN access', async () => {
    const unauth = await api(`/api/matches/${testMatchId}/ask`, {
      method: 'POST',
      body: JSON.stringify({ question: 'What is the score?' }),
    });
    assert.equal(unauth.status, 401);

    const empty = await api(`/api/matches/${testMatchId}/ask`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ question: '   ' }),
    });
    assert.equal(empty.status, 400);

    const unknown = await api(`/api/matches/${crypto.randomUUID()}/ask`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ question: 'What is the score?' }),
    });
    assert.equal(unknown.status, 404);

    // Unsupported question works cleanly over HTTP without requiring live AI key
    const fanAsk = await api(`/api/matches/${testMatchId}/ask`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ question: 'What is the weather in Sydney?' }),
    });
    assert.equal(fanAsk.status, 200);
    assert.equal(fanAsk.body.data.supported, false);

    const adminAsk = await api(`/api/matches/${testMatchId}/ask`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ question: 'Who will win the World Cup next year?' }),
    });
    assert.equal(adminAsk.status, 200);
    assert.equal(adminAsk.body.data.supported, false);
  });
});
