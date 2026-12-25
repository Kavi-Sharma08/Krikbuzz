import 'dotenv/config';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { after, before, describe, test } from 'node:test';
import { WebSocket } from 'ws';
import app from '../src/app.js';
import { disconnectDatabase, prisma } from '../src/config/database.js';
import {
  aggregateInningsSummaryInput,
  claimInningsSummaryJob,
  createInningsSummaryWorker,
  ensurePendingInningsSummary,
  processInningsSummaryJob,
  SUMMARY_STATUS,
  validateInningsSummaryResponse,
} from '../src/services/inningsSummary.service.js';
import { processBallEvent } from '../src/services/matchEngine.service.js';
import { attachMatchWebSocket } from '../src/websocket/matchSocket.js';

describe('G2: AI-Powered Innings Summary — aggregator, validation, worker, REST, and WebSocket', () => {
  const runId = crypto.randomUUID().slice(0, 8);
  const createdMatchIds = [];
  const createdPlayerIds = [];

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

  async function createCompletedInningsMatch(label, { withPlayers = true } = {}) {
    const match = await prisma.match.create({
      data: {
        title: `__summary_test_${runId}_${label}`,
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
        totalRuns: 24,
        wickets: 10,
        legalBalls: 18,
      },
    });

    if (withPlayers) {
      const [p1, p2, pBowl] = await Promise.all([
        prisma.player.create({
          data: { fullName: 'Virat Kohli', country: 'India', role: 'BATTER' },
        }),
        prisma.player.create({
          data: { fullName: 'Rohit Sharma', country: 'India', role: 'BATTER' },
        }),
        prisma.player.create({
          data: { fullName: 'Mitchell Starc', country: 'Australia', role: 'BOWLER' },
        }),
      ]);
      createdPlayerIds.push(p1.id, p2.id, pBowl.id);

      const [mp1, mp2, mpBowl] = await Promise.all([
        prisma.matchPlayer.create({
          data: {
            matchId: match.id,
            playerId: p1.id,
            team: 'India',
            battingOrder: 1,
            isPlayingXI: true,
          },
        }),
        prisma.matchPlayer.create({
          data: {
            matchId: match.id,
            playerId: p2.id,
            team: 'India',
            battingOrder: 2,
            isPlayingXI: true,
          },
        }),
        prisma.matchPlayer.create({
          data: {
            matchId: match.id,
            playerId: pBowl.id,
            team: 'Australia',
            battingOrder: 11,
            isPlayingXI: true,
          },
        }),
      ]);

      await prisma.ballEvent.create({
        data: {
          matchId: match.id,
          inningsId: innings.id,
          seq: 1,
          overNumber: 0,
          ballNumber: 1,
          batterRuns: 6,
          totalRuns: 6,
          isLegal: true,
          strikerId: mp1.id,
          nonStrikerId: mp2.id,
          bowlerId: mpBowl.id,
        },
      });
    } else {
      await prisma.ballEvent.create({
        data: {
          matchId: match.id,
          inningsId: innings.id,
          seq: 1,
          overNumber: 0,
          ballNumber: 1,
          batterRuns: 4,
          totalRuns: 4,
          isLegal: true,
        },
      });
    }

    return { match, innings };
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
      if (createdPlayerIds.length > 0) {
        await prisma.player.deleteMany({
          where: { id: { in: createdPlayerIds } },
        });
      }
    } finally {
      await disconnectDatabase();
    }
  });

  test('validateInningsSummaryResponse enforces JSON, 3 highlights, and rejects hallucinated numbers or names', () => {
    const aggregatedInput = {
      overview: {
        battingTeam: 'India',
        bowlingTeam: 'Australia',
        totalRuns: 185,
        wickets: 6,
      },
      knownPlayerNames: ['Virat Kohli', 'Mitchell Starc'],
    };

    const validJson = JSON.stringify({
      highlights: [
        {
          title: 'Strong batting total',
          description: 'India posted 185 runs for 6 wickets against Australia.',
        },
        {
          title: 'Virat Kohli sets the tone',
          description: 'Virat Kohli anchored the innings with composed strokeplay.',
        },
        {
          title: 'Mitchell Starc leads attack',
          description: 'Mitchell Starc applied pressure with disciplined bowling.',
        },
      ],
    });

    const validated = validateInningsSummaryResponse(validJson, aggregatedInput);
    assert.equal(validated.highlights.length, 3);

    // Reject non-JSON
    assert.throws(
      () => validateInningsSummaryResponse('Not JSON', aggregatedInput),
      /not valid JSON/i
    );

    // Reject wrong highlight count
    assert.throws(
      () =>
        validateInningsSummaryResponse(
          JSON.stringify({ highlights: [JSON.parse(validJson).highlights[0]] }),
          aggregatedInput
        ),
      /exactly 3 highlights/i
    );

    // Reject hallucinated numeric claim (e.g., 240 not in input)
    assert.throws(
      () =>
        validateInningsSummaryResponse(
          JSON.stringify({
            highlights: [
              {
                title: 'Huge total',
                description: 'India reached 240 runs in a dominant display.',
              },
              ...JSON.parse(validJson).highlights.slice(1),
            ],
          }),
          aggregatedInput
        ),
      /unsupported numeric claim/i
    );

    // Reject hallucinated player name
    assert.throws(
      () =>
        validateInningsSummaryResponse(
          JSON.stringify({
            highlights: [
              {
                title: 'Unexpected star',
                description: 'Fake Batter scored briskly against Australia.',
              },
              ...JSON.parse(validJson).highlights.slice(1),
            ],
          }),
          aggregatedInput
        ),
      /unknown player name/i
    );
  });

  test('incomplete innings cannot create summary; completed innings aggregates safely even without player IDs', async () => {
    const match = await prisma.match.create({
      data: {
        title: `__summary_test_${runId}_incomplete`,
        teamA: 'India',
        teamB: 'Australia',
        status: 'LIVE',
        currentInnings: 1,
      },
    });
    createdMatchIds.push(match.id);
    const incompleteInnings = await prisma.innings.create({
      data: {
        matchId: match.id,
        inningsNumber: 1,
        battingTeam: 'India',
        bowlingTeam: 'Australia',
        totalRuns: 10,
        wickets: 1,
        legalBalls: 12,
      },
    });

    await assert.rejects(
      () => ensurePendingInningsSummary(match.id, incompleteInnings.id),
      /not yet completed/i
    );

    const { match: mNoPlayers, innings: innNoPlayers } =
      await createCompletedInningsMatch('no-players', { withPlayers: false });
    const aggregated = await aggregateInningsSummaryInput(
      mNoPlayers.id,
      innNoPlayers.id
    );
    assert.equal(aggregated.overview.hasMissingPlayerData, true);
    assert.equal(aggregated.overview.totalRuns, 24);
  });

  test('ensurePendingInningsSummary & claimInningsSummaryJob are idempotent and recover abandoned PROCESSING jobs', async () => {
    const { match, innings } = await createCompletedInningsMatch('idempotent');

    await Promise.all([
      ensurePendingInningsSummary(match.id, innings.id),
      ensurePendingInningsSummary(match.id, innings.id),
    ]);

    const rows = await prisma.$queryRaw`
      SELECT COUNT(*)::int AS cnt FROM "InningsSummary" WHERE "inningsId" = ${innings.id}::uuid
    `;
    assert.equal(rows[0].cnt, 1);

    const [c1, c2] = await Promise.all([
      claimInningsSummaryJob(innings.id, 15000),
      claimInningsSummaryJob(innings.id, 15000),
    ]);
    assert.equal([c1, c2].filter(Boolean).length, 1);

    // Simulate abandoned PROCESSING job whose lease expired
    await prisma.$executeRaw`
      UPDATE "InningsSummary"
      SET "nextAttemptAt" = NOW() - INTERVAL '5 seconds'
      WHERE "inningsId" = ${innings.id}::uuid
    `;

    const recoveredClaim = await claimInningsSummaryJob(innings.id, 15000);
    assert.ok(recoveredClaim);
    assert.equal(recoveredClaim.attempts, 2);
  });

  test('processInningsSummaryJob completes, broadcasts WS innings_summary to matching match only, and serves REST endpoint', async () => {
    const { match, innings } = await createCompletedInningsMatch('ws-rest');
    const { match: otherMatch } = await createCompletedInningsMatch('other-match');

    await ensurePendingInningsSummary(match.id, innings.id);

    const sub = await connectWs(match.id);
    const subOther = await connectWs(otherMatch.id);

    try {
      const result = await processInningsSummaryJob(innings.id, {
        generateText: async () =>
          JSON.stringify({
            highlights: [
              {
                title: 'India post 24 all out',
                description:
                  'India finished on 24 runs for 10 wickets in 3.0 overs against Australia.',
              },
              {
                title: 'Virat Kohli strikes six',
                description:
                  'Virat Kohli cleared the boundary for 6 runs early in the innings.',
              },
              {
                title: 'Mitchell Starc leads attack',
                description:
                  'Mitchell Starc bowled with discipline for Australia.',
              },
            ],
          }),
      });

      assert.equal(result.status, SUMMARY_STATUS.COMPLETED);

      await new Promise((r) => setTimeout(r, 80));
      const summaryEvents = sub.messages.filter(
        (m) => m.type === 'innings_summary'
      );
      const otherEvents = subOther.messages.filter(
        (m) => m.type === 'innings_summary'
      );

      assert.equal(summaryEvents.length, 1);
      assert.equal(summaryEvents[0].inningsId, innings.id);
      assert.equal(summaryEvents[0].summary.highlights.length, 3);
      assert.equal(otherEvents.length, 0);

      // REST endpoint returns completed summary
      const restRes = await api(
        `/api/matches/${match.id}/innings/${innings.id}/summary`
      );
      assert.equal(restRes.status, 200);
      assert.equal(restRes.body.data.status, 'COMPLETED');
      assert.equal(restRes.body.data.summary.highlights.length, 3);

      // Mismatched match/innings returns 404
      const mismatchRes = await api(
        `/api/matches/${otherMatch.id}/innings/${innings.id}/summary`
      );
      assert.equal(mismatchRes.status, 404);
    } finally {
      sub.ws.close();
      subOther.ws.close();
    }
  });

  test('provider failure triggers retry and exhausts into FAILED without creating fake summary; worker recovers pending on restart', async () => {
    const { match, innings } = await createCompletedInningsMatch('fail-retry');
    await ensurePendingInningsSummary(match.id, innings.id);

    const worker = createInningsSummaryWorker({
      concurrency: 1,
      queueCapacity: 10,
      maxAttempts: 2,
      retryBaseMs: 20,
      generateText: async () => {
        throw new Error('Provider unavailable (HTTP 503)');
      },
    });

    try {
      const recovered = await worker.recoverPending(10);
      assert.ok(recovered >= 1);

      const deadline = Date.now() + 10000;
      while (Date.now() < deadline) {
        const res = await api(
          `/api/matches/${match.id}/innings/${innings.id}/summary`
        );
        if (res.body?.data?.status === 'FAILED') {
          assert.equal(res.body.data.summary, null);
          break;
        }
        await new Promise((r) => setTimeout(r, 40));
      }

      const finalRes = await api(
        `/api/matches/${match.id}/innings/${innings.id}/summary`
      );
      assert.equal(finalRes.status, 200);
      assert.equal(finalRes.body.data.status, 'FAILED');
      assert.equal(finalRes.body.data.summary, null);
    } finally {
      await worker.stop();
    }
  });

  test('Match Engine innings completion triggers summary without blocking ball processing', async () => {
    const match = await prisma.match.create({
      data: {
        title: `__summary_test_${runId}_engine_hook`,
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
        totalRuns: 80,
        wickets: 9,
        legalBalls: 59,
      },
    });

    const res = await processBallEvent({
      matchId: match.id,
      inningsId: innings.id,
      outcome: { dismissalType: 'BOWLED' },
    });

    assert.equal(res.innings.wickets, 10);
    await new Promise((r) => setTimeout(r, 250));

    const summaryRows = await prisma.$queryRaw`
      SELECT "status"::text FROM "InningsSummary" WHERE "inningsId" = ${innings.id}::uuid
    `;
    assert.equal(summaryRows.length, 1);
  });
});
