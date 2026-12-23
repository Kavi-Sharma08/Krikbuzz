import { DismissalType } from '@prisma/client';
import { prisma } from '../config/database.js';
import { AppError } from '../utils/errors.js';

const BOWLER_CREDITED_DISMISSALS = new Set([
  DismissalType.BOWLED,
  DismissalType.CAUGHT,
  DismissalType.LBW,
  DismissalType.STUMPED,
  DismissalType.HIT_WICKET,
]);

function formatOvers(legalBalls) {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

function toPlayerSummary(mp) {
  if (!mp) {
    return null;
  }
  return {
    matchPlayerId: mp.id,
    playerId: mp.player.id,
    fullName: mp.player.fullName,
    role: mp.player.role,
    team: mp.team,
    battingOrder: mp.battingOrder,
    isCaptain: mp.isCaptain,
    isWicketKeeper: mp.isWicketKeeper,
  };
}

export function computeExtrasBreakdown(balls) {
  let wides = 0;
  let noBalls = 0;
  let byes = 0;
  let legByes = 0;
  let penalties = 0;

  for (const ball of balls) {
    wides += ball.wideRuns;
    noBalls += ball.noBallRuns;
    byes += ball.byeRuns;
    legByes += ball.legByeRuns;
    penalties += ball.penaltyRuns;
  }

  return {
    wides,
    noBalls,
    byes,
    legByes,
    penalties,
    total: wides + noBalls + byes + legByes + penalties,
  };
}

export function computeOverSummaries(balls) {
  const overMap = new Map();

  for (const ball of balls) {
    let over = overMap.get(ball.overNumber);
    if (!over) {
      over = {
        overNumber: ball.overNumber,
        overDisplay: ball.overNumber + 1,
        runs: 0,
        wickets: 0,
        legalBalls: 0,
        extras: 0,
        isCompleted: false,
        deliveries: [],
      };
      overMap.set(ball.overNumber, over);
    }

    over.runs += ball.totalRuns;
    over.extras +=
      ball.wideRuns +
      ball.noBallRuns +
      ball.byeRuns +
      ball.legByeRuns +
      ball.penaltyRuns;
    if (ball.dismissalType) {
      over.wickets += 1;
    }
    if (ball.isLegal) {
      over.legalBalls += 1;
    }
    over.isCompleted = over.legalBalls >= 6;
    over.deliveries.push({
      seq: ball.seq,
      ballNumber: ball.ballNumber,
      batterRuns: ball.batterRuns,
      wideRuns: ball.wideRuns,
      noBallRuns: ball.noBallRuns,
      byeRuns: ball.byeRuns,
      legByeRuns: ball.legByeRuns,
      penaltyRuns: ball.penaltyRuns,
      totalRuns: ball.totalRuns,
      isLegal: ball.isLegal,
      dismissalType: ball.dismissalType,
      strikerId: ball.strikerId,
      bowlerId: ball.bowlerId,
    });
  }

  return Array.from(overMap.values()).sort((a, b) => a.overNumber - b.overNumber);
}

export function computeBattingScorecard(battingSquad, balls, playerMap) {
  const statsMap = new Map();
  const dismissalMap = new Map();
  const battedOrder = [];

  const ensureBatter = (mpId) => {
    if (!mpId) return null;
    let entry = statsMap.get(mpId);
    if (!entry) {
      entry = {
        runs: 0,
        ballsFaced: 0,
        fours: 0,
        sixes: 0,
        batted: false,
      };
      statsMap.set(mpId, entry);
      battedOrder.push(mpId);
    }
    return entry;
  };

  for (const ball of balls) {
    if (ball.strikerId) {
      const entry = ensureBatter(ball.strikerId);
      entry.batted = true;
      entry.runs += ball.batterRuns;
      if (ball.wideRuns === 0) {
        entry.ballsFaced += 1;
      }
      if (ball.batterRuns === 4) {
        entry.fours += 1;
      }
      if (ball.batterRuns === 6) {
        entry.sixes += 1;
      }
    }
    if (ball.nonStrikerId) {
      ensureBatter(ball.nonStrikerId);
    }
    if (ball.dismissalType) {
      const dismissedId = ball.dismissedPlayerId || ball.strikerId;
      if (dismissedId && !dismissalMap.has(dismissedId)) {
        const bowlerMp = ball.bowlerId ? playerMap.get(ball.bowlerId) : null;
        const fielderMp = ball.fielderId ? playerMap.get(ball.fielderId) : null;
        dismissalMap.set(dismissedId, {
          type: ball.dismissalType,
          bowlerId: ball.bowlerId,
          bowlerName: bowlerMp?.player.fullName ?? null,
          fielderId: ball.fielderId,
          fielderName: fielderMp?.player.fullName ?? null,
        });
      }
    }
  }

  return battingSquad.map((mp) => {
    const stat = statsMap.get(mp.id);
    const dismissal = dismissalMap.get(mp.id) || null;
    const runs = stat?.runs ?? 0;
    const ballsFaced = stat?.ballsFaced ?? 0;
    const fours = stat?.fours ?? 0;
    const sixes = stat?.sixes ?? 0;
    const batted = Boolean(stat?.batted || dismissal);
    const strikeRate =
      ballsFaced > 0 ? Number(((runs * 100) / ballsFaced).toFixed(2)) : 0;

    return {
      matchPlayerId: mp.id,
      playerId: mp.player.id,
      fullName: mp.player.fullName,
      battingOrder: mp.battingOrder,
      isCaptain: mp.isCaptain,
      isWicketKeeper: mp.isWicketKeeper,
      runs,
      ballsFaced,
      fours,
      sixes,
      strikeRate,
      isOut: Boolean(dismissal),
      notOut: batted && !dismissal,
      didNotBat: !batted,
      dismissal,
    };
  });
}

export function computeBowlingScorecard(balls, playerMap) {
  const bowlerMap = new Map();
  const bowlerOrder = [];

  for (const ball of balls) {
    if (!ball.bowlerId) {
      continue;
    }

    let entry = bowlerMap.get(ball.bowlerId);
    if (!entry) {
      entry = {
        bowlerId: ball.bowlerId,
        legalBalls: 0,
        runsConceded: 0,
        wickets: 0,
        wides: 0,
        noBalls: 0,
        oversMap: new Map(),
      };
      bowlerMap.set(ball.bowlerId, entry);
      bowlerOrder.push(ball.bowlerId);
    }

    const bowlerRunsOnBall = ball.batterRuns + ball.wideRuns + ball.noBallRuns;
    entry.runsConceded += bowlerRunsOnBall;
    entry.wides += ball.wideRuns;
    entry.noBalls += ball.noBallRuns;
    if (ball.isLegal) {
      entry.legalBalls += 1;
    }
    if (ball.dismissalType && BOWLER_CREDITED_DISMISSALS.has(ball.dismissalType)) {
      entry.wickets += 1;
    }

    let overEntry = entry.oversMap.get(ball.overNumber);
    if (!overEntry) {
      overEntry = { legalBalls: 0, runsConceded: 0 };
      entry.oversMap.set(ball.overNumber, overEntry);
    }
    if (ball.isLegal) {
      overEntry.legalBalls += 1;
    }
    overEntry.runsConceded += bowlerRunsOnBall;
  }

  return bowlerOrder.map((bowlerId) => {
    const entry = bowlerMap.get(bowlerId);
    const mp = playerMap.get(bowlerId);

    let maidens = 0;
    for (const over of entry.oversMap.values()) {
      if (over.legalBalls === 6 && over.runsConceded === 0) {
        maidens += 1;
      }
    }

    const economyRate =
      entry.legalBalls > 0
        ? Number(((entry.runsConceded * 6) / entry.legalBalls).toFixed(2))
        : 0;

    return {
      matchPlayerId: bowlerId,
      playerId: mp?.player.id ?? null,
      fullName: mp?.player.fullName ?? 'Unknown Bowler',
      legalBalls: entry.legalBalls,
      overs: formatOvers(entry.legalBalls),
      maidens,
      runsConceded: entry.runsConceded,
      wickets: entry.wickets,
      wides: entry.wides,
      noBalls: entry.noBalls,
      economyRate,
    };
  });
}

export function computeFallOfWickets(balls, playerMap) {
  const fows = [];
  let runningScore = 0;
  let wicketNumber = 0;

  for (let i = 0; i < balls.length; i += 1) {
    const ball = balls[i];
    runningScore += ball.totalRuns;

    if (!ball.dismissalType) {
      continue;
    }

    wicketNumber += 1;
    const dismissedId = ball.dismissedPlayerId || ball.strikerId;
    const dismissedMp = dismissedId ? playerMap.get(dismissedId) : null;
    const bowlerMp = ball.bowlerId ? playerMap.get(ball.bowlerId) : null;
    const fielderMp = ball.fielderId ? playerMap.get(ball.fielderId) : null;

    let incomingMp = null;
    const nextBall = balls[i + 1];
    if (nextBall && dismissedId) {
      const candidates = [nextBall.strikerId, nextBall.nonStrikerId].filter(
        (id) => id && id !== ball.strikerId && id !== ball.nonStrikerId
      );
      if (candidates.length > 0) {
        incomingMp = playerMap.get(candidates[0]) || null;
      }
    }

    fows.push({
      wicketNumber,
      score: runningScore,
      over: `${ball.overNumber}.${ball.ballNumber}`,
      seq: ball.seq,
      dismissalType: ball.dismissalType,
      dismissedPlayer: dismissedMp
        ? { matchPlayerId: dismissedMp.id, fullName: dismissedMp.player.fullName }
        : null,
      bowler: bowlerMp
        ? { matchPlayerId: bowlerMp.id, fullName: bowlerMp.player.fullName }
        : null,
      fielder: fielderMp
        ? { matchPlayerId: fielderMp.id, fullName: fielderMp.player.fullName }
        : null,
      incomingBatter: incomingMp
        ? { matchPlayerId: incomingMp.id, fullName: incomingMp.player.fullName }
        : null,
    });
  }

  return fows;
}

export function computePartnerships(balls, playerMap) {
  const partnerships = [];
  let current = null;
  let runningScore = 0;

  for (const ball of balls) {
    const startScore = runningScore;
    runningScore += ball.totalRuns;

    if (!ball.strikerId || !ball.nonStrikerId) {
      continue;
    }

    if (!current) {
      current = {
        batter1Id: ball.strikerId,
        batter2Id: ball.nonStrikerId,
        runs: 0,
        balls: 0,
        legalBalls: 0,
        startScore,
        endScore: runningScore,
        startSeq: ball.seq,
        endSeq: ball.seq,
        isActive: true,
      };
    }

    current.runs += ball.totalRuns;
    if (ball.wideRuns === 0) {
      current.balls += 1;
    }
    if (ball.isLegal) {
      current.legalBalls += 1;
    }
    current.endScore = runningScore;
    current.endSeq = ball.seq;

    if (ball.dismissalType) {
      current.isActive = false;
      partnerships.push(current);
      current = null;
    }
  }

  if (current) {
    partnerships.push(current);
  }

  return partnerships.map((p, index) => {
    const b1 = playerMap.get(p.batter1Id);
    const b2 = playerMap.get(p.batter2Id);
    return {
      wicketNumber: index + 1,
      batter1: b1
        ? { matchPlayerId: b1.id, fullName: b1.player.fullName }
        : { matchPlayerId: p.batter1Id, fullName: 'Unknown' },
      batter2: b2
        ? { matchPlayerId: b2.id, fullName: b2.player.fullName }
        : { matchPlayerId: p.batter2Id, fullName: 'Unknown' },
      runs: p.runs,
      balls: p.balls,
      legalBalls: p.legalBalls,
      startScore: p.startScore,
      endScore: p.endScore,
      startSeq: p.startSeq,
      endSeq: p.endSeq,
      isActive: p.isActive,
    };
  });
}

export async function getMatchSquad(matchId) {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: {
      id: true,
      title: true,
      teamA: true,
      teamB: true,
      matchPlayers: {
        orderBy: [{ team: 'asc' }, { battingOrder: 'asc' }, { createdAt: 'asc' }],
        select: {
          id: true,
          team: true,
          isPlayingXI: true,
          battingOrder: true,
          isCaptain: true,
          isWicketKeeper: true,
          player: {
            select: {
              id: true,
              fullName: true,
              country: true,
              role: true,
              battingStyle: true,
              bowlingStyle: true,
            },
          },
        },
      },
    },
  });

  if (!match) {
    throw new AppError('Match not found', 404, 'MATCH_NOT_FOUND');
  }

  const formatEntry = (mp) => ({
    matchPlayerId: mp.id,
    playerId: mp.player.id,
    fullName: mp.player.fullName,
    country: mp.player.country,
    role: mp.player.role,
    battingStyle: mp.player.battingStyle,
    bowlingStyle: mp.player.bowlingStyle,
    team: mp.team,
    isPlayingXI: mp.isPlayingXI,
    battingOrder: mp.battingOrder,
    isCaptain: mp.isCaptain,
    isWicketKeeper: mp.isWicketKeeper,
  });

  return {
    matchId: match.id,
    teamA: {
      name: match.teamA,
      players: match.matchPlayers
        .filter((mp) => mp.team === match.teamA)
        .map(formatEntry),
    },
    teamB: {
      name: match.teamB,
      players: match.matchPlayers
        .filter((mp) => mp.team === match.teamB)
        .map(formatEntry),
    },
  };
}

export async function getMatchScorecard(matchId) {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: {
      id: true,
      title: true,
      teamA: true,
      teamB: true,
      status: true,
      currentInnings: true,
      lastSeq: true,
      innings: {
        orderBy: { inningsNumber: 'asc' },
        select: {
          id: true,
          inningsNumber: true,
          battingTeam: true,
          bowlingTeam: true,
          totalRuns: true,
          wickets: true,
          legalBalls: true,
          currentStrikerId: true,
          currentNonStrikerId: true,
          currentBowlerId: true,
        },
      },
      matchPlayers: {
        orderBy: [{ battingOrder: 'asc' }, { createdAt: 'asc' }],
        select: {
          id: true,
          team: true,
          isPlayingXI: true,
          battingOrder: true,
          isCaptain: true,
          isWicketKeeper: true,
          player: {
            select: {
              id: true,
              fullName: true,
              role: true,
            },
          },
        },
      },
    },
  });

  if (!match) {
    throw new AppError('Match not found', 404, 'MATCH_NOT_FOUND');
  }

  const allBalls = await prisma.ballEvent.findMany({
    where: { matchId },
    orderBy: { seq: 'asc' },
  });

  const playerMap = new Map(match.matchPlayers.map((mp) => [mp.id, mp]));
  const ballsByInnings = new Map();
  for (const ball of allBalls) {
    const list = ballsByInnings.get(ball.inningsId) || [];
    list.push(ball);
    ballsByInnings.set(ball.inningsId, list);
  }

  const inningsScorecards = match.innings.map((inn) => {
    const innBalls = ballsByInnings.get(inn.id) || [];
    const battingSquad = match.matchPlayers.filter(
      (mp) => mp.team === inn.battingTeam && mp.isPlayingXI
    );

    return {
      id: inn.id,
      inningsNumber: inn.inningsNumber,
      battingTeam: inn.battingTeam,
      bowlingTeam: inn.bowlingTeam,
      totalRuns: inn.totalRuns,
      wickets: inn.wickets,
      legalBalls: inn.legalBalls,
      overs: formatOvers(inn.legalBalls),
      currentStriker: inn.currentStrikerId
        ? toPlayerSummary(playerMap.get(inn.currentStrikerId))
        : null,
      currentNonStriker: inn.currentNonStrikerId
        ? toPlayerSummary(playerMap.get(inn.currentNonStrikerId))
        : null,
      currentBowler: inn.currentBowlerId
        ? toPlayerSummary(playerMap.get(inn.currentBowlerId))
        : null,
      extras: computeExtrasBreakdown(innBalls),
      batting: computeBattingScorecard(battingSquad, innBalls, playerMap),
      bowling: computeBowlingScorecard(innBalls, playerMap),
      fallOfWickets: computeFallOfWickets(innBalls, playerMap),
      partnerships: computePartnerships(innBalls, playerMap),
      overSummaries: computeOverSummaries(innBalls),
    };
  });

  return {
    match: {
      id: match.id,
      title: match.title,
      teamA: match.teamA,
      teamB: match.teamB,
      status: match.status,
      currentInnings: match.currentInnings,
      lastSeq: match.lastSeq,
    },
    innings: inningsScorecards,
  };
}

export async function getMatchOversSummary(matchId, { inningsNumber = null } = {}) {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: {
      id: true,
      innings: {
        where: inningsNumber ? { inningsNumber } : undefined,
        orderBy: { inningsNumber: 'asc' },
        select: {
          id: true,
          inningsNumber: true,
          battingTeam: true,
          bowlingTeam: true,
        },
      },
    },
  });

  if (!match) {
    throw new AppError('Match not found', 404, 'MATCH_NOT_FOUND');
  }

  const inningsIds = match.innings.map((inn) => inn.id);
  const balls =
    inningsIds.length > 0
      ? await prisma.ballEvent.findMany({
          where: { matchId, inningsId: { in: inningsIds } },
          orderBy: { seq: 'asc' },
        })
      : [];

  return {
    matchId: match.id,
    innings: match.innings.map((inn) => ({
      inningsId: inn.id,
      inningsNumber: inn.inningsNumber,
      battingTeam: inn.battingTeam,
      bowlingTeam: inn.bowlingTeam,
      overs: computeOverSummaries(balls.filter((b) => b.inningsId === inn.id)),
    })),
  };
}
