import 'dotenv/config';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { after, before, describe, test } from 'node:test';
import { PlayerRole } from '@prisma/client';
import app from '../src/app.js';
import { disconnectDatabase, prisma } from '../src/config/database.js';
import { processBallEvent } from '../src/services/matchEngine.service.js';
import { runSimulationStep } from '../src/services/matchSimulator.service.js';
import { AppError } from '../src/utils/errors.js';

describe('Player-aware scorecard, strike rotation, FOW, and partnerships', () => {
  const runId = crypto.randomUUID().slice(0, 8);
  const createdMatchIds = [];
  const createdPlayerIds = [];

  let server;
  let baseUrl;

  async function createMatchWithSquads(label) {
    const match = await prisma.match.create({
      data: {
        title: `__sc_test_${runId}_${label}`,
        teamA: 'India',
        teamB: 'Australia',
        status: 'LIVE',
        currentInnings: 1,
      },
    });
    createdMatchIds.push(match.id);

    const teamAPlayers = [];
    const teamBPlayers = [];

    for (let i = 1; i <= 11; i += 1) {
      const pA = await prisma.player.create({
        data: {
          fullName: `IND_${runId}_${label}_${i}`,
          country: 'India',
          role: i >= 8 ? PlayerRole.BOWLER : PlayerRole.BATTER,
        },
      });
      createdPlayerIds.push(pA.id);
      const mpA = await prisma.matchPlayer.create({
        data: {
          matchId: match.id,
          playerId: pA.id,
          team: 'India',
          isPlayingXI: true,
          battingOrder: i,
          isCaptain: i === 1,
          isWicketKeeper: i === 5,
        },
      });
      teamAPlayers.push(mpA);

      const pB = await prisma.player.create({
        data: {
          fullName: `AUS_${runId}_${label}_${i}`,
          country: 'Australia',
          role: i >= 8 ? PlayerRole.BOWLER : PlayerRole.BATTER,
        },
      });
      createdPlayerIds.push(pB.id);
      const mpB = await prisma.matchPlayer.create({
        data: {
          matchId: match.id,
          playerId: pB.id,
          team: 'Australia',
          isPlayingXI: true,
          battingOrder: i,
          isCaptain: i === 8,
          isWicketKeeper: i === 5,
        },
      });
      teamBPlayers.push(mpB);
    }

    const innings = await prisma.innings.create({
      data: {
        matchId: match.id,
        inningsNumber: 1,
        battingTeam: 'India',
        bowlingTeam: 'Australia',
        currentStrikerId: teamAPlayers[0].id,
        currentNonStrikerId: teamAPlayers[1].id,
        currentBowlerId: teamBPlayers[7].id,
      },
    });

    return { match, innings, teamAPlayers, teamBPlayers };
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
    } finally {
      await disconnectDatabase();
    }
  });

  test('validates player match and team membership strictly', async () => {
    const m1 = await createMatchWithSquads('val1');
    const m2 = await createMatchWithSquads('val2');

    // Player from another match rejected
    await assert.rejects(
      () =>
        processBallEvent({
          matchId: m1.match.id,
          inningsId: m1.innings.id,
          outcome: {
            batterRuns: 1,
            strikerId: m2.teamAPlayers[0].id,
          },
        }),
      (err) => err instanceof AppError && err.code === 'PLAYER_MATCH_MISMATCH'
    );

    // Wrong-team batter rejected
    await assert.rejects(
      () =>
        processBallEvent({
          matchId: m1.match.id,
          inningsId: m1.innings.id,
          outcome: {
            batterRuns: 1,
            strikerId: m1.teamBPlayers[0].id,
          },
        }),
      (err) => err instanceof AppError && err.code === 'PLAYER_TEAM_MISMATCH'
    );

    // Wrong-team bowler rejected
    await assert.rejects(
      () =>
        processBallEvent({
          matchId: m1.match.id,
          inningsId: m1.innings.id,
          outcome: {
            batterRuns: 1,
            bowlerId: m1.teamAPlayers[7].id,
          },
        }),
      (err) => err instanceof AppError && err.code === 'PLAYER_TEAM_MISMATCH'
    );
  });

  test('batting, bowling, maidens, extras, strike rotation, FOW, partnerships, and REST endpoints', async () => {
    const { match, innings, teamAPlayers, teamBPlayers } =
      await createMatchWithSquads('full');

    const batter1 = teamAPlayers[0];
    const batter2 = teamAPlayers[1];
    const batter3 = teamAPlayers[2];
    const bowler1 = teamBPlayers[7];
    const bowler2 = teamBPlayers[8];
    const fielder1 = teamBPlayers[2];

    // Over 0 (bowler1):
    // 0.1: 1 run by batter1 -> strike rotates to batter2
    const b1 = await processBallEvent({
      matchId: match.id,
      inningsId: innings.id,
      outcome: { batterRuns: 1 },
    });
    assert.equal(b1.innings.currentStrikerId, batter2.id);
    assert.equal(b1.innings.currentNonStrikerId, batter1.id);

    // Wide (1 wide) by bowler1 -> strike stays with batter2, legalBalls stays 1
    const b2 = await processBallEvent({
      matchId: match.id,
      inningsId: innings.id,
      outcome: { wideRuns: 1 },
    });
    assert.equal(b2.innings.legalBalls, 1);
    assert.equal(b2.innings.currentStrikerId, batter2.id);

    // No-ball + 4 by batter2 -> counted as ball faced, runs credited to batter2 & bowler1
    const b3 = await processBallEvent({
      matchId: match.id,
      inningsId: innings.id,
      outcome: { noBallRuns: 1, batterRuns: 4 },
    });
    assert.equal(b3.innings.legalBalls, 1);
    assert.equal(b3.innings.currentStrikerId, batter2.id);

    // 0.2: 6 runs by batter2 -> strike stays
    await processBallEvent({
      matchId: match.id,
      inningsId: innings.id,
      outcome: { batterRuns: 6 },
    });

    // 0.3: 1 leg-bye -> not credited to batter2, not charged to bowler1, strike rotates to batter1
    const b5 = await processBallEvent({
      matchId: match.id,
      inningsId: innings.id,
      outcome: { legByeRuns: 1 },
    });
    assert.equal(b5.innings.currentStrikerId, batter1.id);

    // 0.4: RUN_OUT of non-striker (batter2) with 0 runs -> NOT credited to bowler1's wickets; batter3 enters
    const b6 = await processBallEvent({
      matchId: match.id,
      inningsId: innings.id,
      outcome: {
        dismissalType: 'RUN_OUT',
        dismissedPlayerId: batter2.id,
        fielderId: fielder1.id,
      },
    });
    assert.equal(b6.innings.wickets, 1);
    assert.equal(b6.innings.currentStrikerId, batter1.id);
    assert.equal(b6.innings.currentNonStrikerId, batter3.id);

    // 0.5: 0 runs by batter1
    await processBallEvent({
      matchId: match.id,
      inningsId: innings.id,
      outcome: { batterRuns: 0 },
    });

    // 0.6: 0 runs by batter1 -> end of over 0 rotates strike to batter3 & clears currentBowlerId
    const b8 = await processBallEvent({
      matchId: match.id,
      inningsId: innings.id,
      outcome: { batterRuns: 0 },
    });
    assert.equal(b8.innings.legalBalls, 6);
    assert.equal(b8.innings.currentStrikerId, batter3.id);
    assert.equal(b8.innings.currentNonStrikerId, batter1.id);
    assert.equal(b8.innings.currentBowlerId, null);

    // Over 1 (bowler2): maiden over (5 dots + 1 bye -> 0 bowler runs conceded, 6 legal balls => 1 maiden!)
    for (let i = 0; i < 5; i += 1) {
      await processBallEvent({
        matchId: match.id,
        inningsId: innings.id,
        outcome: { batterRuns: 0, bowlerId: bowler2.id },
      });
    }
    const over1End = await processBallEvent({
      matchId: match.id,
      inningsId: innings.id,
      outcome: { byeRuns: 2, bowlerId: bowler2.id },
    });
    assert.equal(over1End.innings.legalBalls, 12);
    // 2 byes (even) + end of over -> strike rotates from batter3 to batter1
    assert.equal(over1End.innings.currentStrikerId, batter1.id);

    // Verify REST /api/matches/:id/squad
    const squadRes = await fetch(`${baseUrl}/api/matches/${match.id}/squad`);
    assert.equal(squadRes.status, 200);
    const squadBody = await squadRes.json();
    assert.equal(squadBody.data.teamA.players.length, 11);
    assert.equal(squadBody.data.teamB.players.length, 11);

    // Verify REST /api/matches/:id/scorecard
    const scRes = await fetch(`${baseUrl}/api/matches/${match.id}/scorecard`);
    assert.equal(scRes.status, 200);
    const scBody = await scRes.json();
    const inn = scBody.data.innings[0];

    // Total: 1 + 1(wd) + 5(nb+4) + 6 + 1(lb) + 0 + 0 + 0 + 2(b) = 16
    assert.equal(inn.totalRuns, 16);
    assert.equal(inn.extras.total, 5); // 1 wd + 1 nb + 1 lb + 2 b
    assert.equal(inn.extras.wides, 1);
    assert.equal(inn.extras.noBalls, 1);
    assert.equal(inn.extras.legByes, 1);
    assert.equal(inn.extras.byes, 2);

    const b2Row = inn.batting.find((r) => r.matchPlayerId === batter2.id);
    assert.equal(b2Row.runs, 10); // 4 + 6
    assert.equal(b2Row.ballsFaced, 3); // nb+4, 6, 1lb (wide excluded, nb included)
    assert.equal(b2Row.fours, 1);
    assert.equal(b2Row.sixes, 1);
    assert.equal(b2Row.isOut, true);
    assert.equal(b2Row.dismissal.type, 'RUN_OUT');

    const bowl1Row = inn.bowling.find((r) => r.matchPlayerId === bowler1.id);
    assert.equal(bowl1Row.legalBalls, 6);
    assert.equal(bowl1Row.overs, '1.0');
    assert.equal(bowl1Row.runsConceded, 13); // 1 + 1wd + 5(nb+4) + 6 (legBye excluded)
    assert.equal(bowl1Row.wickets, 0); // RUN_OUT not credited to bowler
    assert.equal(bowl1Row.maidens, 0);

    const bowl2Row = inn.bowling.find((r) => r.matchPlayerId === bowler2.id);
    assert.equal(bowl2Row.overs, '1.0');
    assert.equal(bowl2Row.runsConceded, 0); // 2 byes excluded
    assert.equal(bowl2Row.maidens, 1);

    assert.equal(inn.fallOfWickets.length, 1);
    assert.equal(inn.fallOfWickets[0].score, 14);
    assert.equal(inn.fallOfWickets[0].dismissedPlayer.matchPlayerId, batter2.id);

    assert.equal(inn.partnerships.length, 2);
    assert.equal(inn.partnerships[0].runs, 14);
    assert.equal(inn.partnerships[0].isActive, false);
    assert.equal(inn.partnerships[1].runs, 2);
    assert.equal(inn.partnerships[1].isActive, true);

    // Verify REST /api/matches/:id/overs
    const oversRes = await fetch(`${baseUrl}/api/matches/${match.id}/overs`);
    assert.equal(oversRes.status, 200);
    const oversBody = await oversRes.json();
    assert.equal(oversBody.data.innings[0].overs.length, 2);
    assert.equal(oversBody.data.innings[0].overs[0].isCompleted, true);
    assert.equal(oversBody.data.innings[0].overs[0].deliveries.length, 8);
  });

  test('10 wickets terminate innings and simulator generates valid player-aware deliveries', async () => {
    const { match, innings, teamBPlayers } = await createMatchWithSquads('ten-wickets');

    // Run 9 BOWLED wickets
    for (let i = 0; i < 9; i += 1) {
      await processBallEvent({
        matchId: match.id,
        inningsId: innings.id,
        outcome: {
          dismissalType: 'BOWLED',
          bowlerId: teamBPlayers[7 + (i >= 6 ? 1 : 0)].id,
        },
      });
    }

    // 10th wicket
    const tenth = await processBallEvent({
      matchId: match.id,
      inningsId: innings.id,
      outcome: { dismissalType: 'BOWLED', bowlerId: teamBPlayers[8].id },
    });
    assert.equal(tenth.innings.wickets, 10);
    assert.equal(tenth.innings.currentStrikerId, null);
    assert.equal(tenth.innings.currentNonStrikerId, null);

    // Subsequent delivery rejected
    await assert.rejects(
      () =>
        processBallEvent({
          matchId: match.id,
          inningsId: innings.id,
          outcome: { batterRuns: 1 },
        }),
      (err) => err instanceof AppError && err.code === 'INNINGS_COMPLETED'
    );

    // Simulator step on a fresh player-aware match
    const simMatch = await createMatchWithSquads('sim');
    const continued = await runSimulationStep(simMatch.match.id, {
      randomFn: () => 0.1,
    });
    assert.equal(continued, true);

    const simBall = await prisma.ballEvent.findFirst({
      where: { matchId: simMatch.match.id },
    });
    assert.ok(simBall.strikerId);
    assert.ok(simBall.nonStrikerId);
    assert.ok(simBall.bowlerId);
    assert.notEqual(simBall.strikerId, simBall.nonStrikerId);
  });
});
