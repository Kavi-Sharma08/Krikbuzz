import { DismissalType, MatchStatus } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../config/database.js';
import {
  publishBallEvent,
  publishMatchCompleted,
  publishOverSettled,
} from '../events/matchEventBus.js';
import { AppError } from '../utils/errors.js';
import { settleOverPredictions } from './prediction.service.js';
import { scheduleBallCommentary } from './commentary.service.js';
import { scheduleInningsSummary } from './inningsSummary.service.js';

const MAX_WICKETS = 10;
const BALLS_PER_OVER = 6;
const MAX_LEGAL_BALLS_PER_INNINGS = 120;

const nonNegativeInt = z.number().int().min(0);
const optionalUuid = z.string().uuid().nullable().optional().default(null);
const dismissalValues = Object.values(DismissalType);

const processBallSchema = z.object({
  matchId: z.string().uuid('matchId must be a valid UUID'),
  inningsId: z.string().uuid('inningsId must be a valid UUID'),
  outcome: z.object({
    batterRuns: nonNegativeInt.default(0),
    wideRuns: nonNegativeInt.default(0),
    noBallRuns: nonNegativeInt.default(0),
    byeRuns: nonNegativeInt.default(0),
    legByeRuns: nonNegativeInt.default(0),
    penaltyRuns: nonNegativeInt.default(0),
    dismissalType: z.enum(dismissalValues).nullable().optional().default(null),
    strikerId: optionalUuid,
    nonStrikerId: optionalUuid,
    bowlerId: optionalUuid,
    dismissedPlayerId: optionalUuid,
    fielderId: optionalUuid,
    nextBatterId: optionalUuid,
  }),
});

export const BALL_EVENT_SELECT = {
  id: true,
  matchId: true,
  inningsId: true,
  seq: true,
  overNumber: true,
  ballNumber: true,
  batterRuns: true,
  wideRuns: true,
  noBallRuns: true,
  byeRuns: true,
  legByeRuns: true,
  penaltyRuns: true,
  totalRuns: true,
  isLegal: true,
  dismissalType: true,
  strikerId: true,
  nonStrikerId: true,
  bowlerId: true,
  dismissedPlayerId: true,
  fielderId: true,
  createdAt: true,
};

function parseInput(input) {
  const parsed = processBallSchema.safeParse(input);
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => ({
      path: issue.path.join('.'),
      message: issue.message,
    }));
    throw new AppError('Invalid ball outcome input', 400, 'VALIDATION_ERROR', details);
  }

  const { matchId, inningsId, outcome } = parsed.data;
  if (outcome.wideRuns > 0 && outcome.noBallRuns > 0) {
    throw new AppError(
      'A delivery cannot have both wideRuns and noBallRuns',
      400,
      'INVALID_DELIVERY'
    );
  }

  if (outcome.dismissalType === null && (outcome.dismissedPlayerId || outcome.fielderId)) {
    throw new AppError(
      'dismissedPlayerId and fielderId require a dismissalType',
      400,
      'INVALID_DISMISSAL'
    );
  }

  return { matchId, inningsId, outcome };
}

async function validateAndResolvePlayers(tx, { matchId, innings, outcome }) {
  const strikerId = outcome.strikerId ?? innings.currentStrikerId ?? null;
  const nonStrikerId = outcome.nonStrikerId ?? innings.currentNonStrikerId ?? null;
  const bowlerId = outcome.bowlerId ?? innings.currentBowlerId ?? null;
  let dismissedPlayerId = outcome.dismissedPlayerId ?? null;
  const fielderId = outcome.fielderId ?? null;
  const nextBatterId = outcome.nextBatterId ?? null;

  if (outcome.dismissalType !== null && !dismissedPlayerId && strikerId) {
    dismissedPlayerId = strikerId;
  }

  const idsToCheck = [
    strikerId,
    nonStrikerId,
    bowlerId,
    dismissedPlayerId,
    fielderId,
    nextBatterId,
  ].filter(Boolean);

  if (idsToCheck.length === 0) {
    return {
      strikerId: null,
      nonStrikerId: null,
      bowlerId: null,
      dismissedPlayerId: null,
      fielderId: null,
      nextBatterId: null,
      dismissedSet: new Set(),
      battedSet: new Set(),
      battingSquad: [],
    };
  }

  const uniqueIds = [...new Set(idsToCheck)];
  const players = await tx.matchPlayer.findMany({
    where: { id: { in: uniqueIds } },
    select: {
      id: true,
      matchId: true,
      team: true,
      isPlayingXI: true,
      battingOrder: true,
    },
  });
  const playerMap = new Map(players.map((p) => [p.id, p]));

  const assertMatchPlayer = (id, expectedTeam, roleLabel) => {
    if (!id) {
      return null;
    }
    const mp = playerMap.get(id);
    if (!mp) {
      throw new AppError(`${roleLabel} not found`, 404, 'PLAYER_NOT_FOUND');
    }
    if (mp.matchId !== matchId) {
      throw new AppError(
        `${roleLabel} does not belong to this match`,
        400,
        'PLAYER_MATCH_MISMATCH'
      );
    }
    if (!mp.isPlayingXI) {
      throw new AppError(
        `${roleLabel} is not in the Playing XI`,
        400,
        'PLAYER_NOT_PLAYING_XI'
      );
    }
    if (expectedTeam && mp.team !== expectedTeam) {
      throw new AppError(
        `${roleLabel} does not belong to ${expectedTeam}`,
        400,
        'PLAYER_TEAM_MISMATCH'
      );
    }
    return mp;
  };

  assertMatchPlayer(strikerId, innings.battingTeam, 'Striker');
  assertMatchPlayer(nonStrikerId, innings.battingTeam, 'Non-striker');
  assertMatchPlayer(bowlerId, innings.bowlingTeam, 'Bowler');
  assertMatchPlayer(fielderId, innings.bowlingTeam, 'Fielder');
  assertMatchPlayer(nextBatterId, innings.battingTeam, 'Next batter');

  if (strikerId && nonStrikerId && strikerId === nonStrikerId) {
    throw new AppError(
      'Striker and non-striker must be different players',
      400,
      'INVALID_BATTERS'
    );
  }

  const pastEvents = await tx.ballEvent.findMany({
    where: { inningsId: innings.id },
    select: {
      strikerId: true,
      nonStrikerId: true,
      dismissedPlayerId: true,
    },
  });

  const dismissedSet = new Set();
  const battedSet = new Set();
  for (const ev of pastEvents) {
    if (ev.strikerId) battedSet.add(ev.strikerId);
    if (ev.nonStrikerId) battedSet.add(ev.nonStrikerId);
    if (ev.dismissedPlayerId) dismissedSet.add(ev.dismissedPlayerId);
  }

  if (strikerId && dismissedSet.has(strikerId)) {
    throw new AppError('Striker is already dismissed', 409, 'BATTER_ALREADY_OUT');
  }
  if (nonStrikerId && dismissedSet.has(nonStrikerId)) {
    throw new AppError('Non-striker is already dismissed', 409, 'BATTER_ALREADY_OUT');
  }

  if (outcome.dismissalType !== null && dismissedPlayerId) {
    assertMatchPlayer(dismissedPlayerId, innings.battingTeam, 'Dismissed player');
    if (strikerId && nonStrikerId) {
      if (dismissedPlayerId !== strikerId && dismissedPlayerId !== nonStrikerId) {
        throw new AppError(
          'Dismissed player must be one of the active batters',
          400,
          'INVALID_DISMISSED_PLAYER'
        );
      }
      if (
        outcome.dismissalType !== DismissalType.RUN_OUT &&
        dismissedPlayerId !== strikerId
      ) {
        throw new AppError(
          'Only the striker can be dismissed for this dismissal type',
          400,
          'INVALID_DISMISSED_PLAYER'
        );
      }
    }
  }

  if (nextBatterId) {
    if (dismissedSet.has(nextBatterId)) {
      throw new AppError('Next batter is already dismissed', 409, 'BATTER_ALREADY_OUT');
    }
    if (nextBatterId === strikerId || nextBatterId === nonStrikerId) {
      throw new AppError(
        'Next batter is already at the crease',
        400,
        'INVALID_NEXT_BATTER'
      );
    }
  }

  const battingSquad = await tx.matchPlayer.findMany({
    where: {
      matchId,
      team: innings.battingTeam,
      isPlayingXI: true,
    },
    orderBy: [{ battingOrder: 'asc' }, { createdAt: 'asc' }],
    select: { id: true, battingOrder: true },
  });

  return {
    strikerId,
    nonStrikerId,
    bowlerId,
    dismissedPlayerId,
    fielderId,
    nextBatterId,
    dismissedSet,
    battedSet,
    battingSquad,
  };
}

function computeNextInningsPlayers({
  outcome,
  isLegal,
  newLegalBalls,
  newWickets,
  players,
}) {
  let nextStrikerId = players.strikerId;
  let nextNonStrikerId = players.nonStrikerId;

  // Crossed runs: batter runs + byes + leg-byes + extra running on wides beyond 1
  const runsRun =
    outcome.batterRuns +
    outcome.byeRuns +
    outcome.legByeRuns +
    Math.max(0, outcome.wideRuns - 1);

  if (runsRun % 2 === 1 && (nextStrikerId || nextNonStrikerId)) {
    [nextStrikerId, nextNonStrikerId] = [nextNonStrikerId, nextStrikerId];
  }

  if (outcome.dismissalType !== null) {
    if (newWickets >= MAX_WICKETS) {
      nextStrikerId = null;
      nextNonStrikerId = null;
    } else if (players.dismissedPlayerId) {
      let incomingId = players.nextBatterId;
      if (!incomingId) {
        const unavailable = new Set([
          ...players.dismissedSet,
          ...players.battedSet,
          players.strikerId,
          players.nonStrikerId,
          players.dismissedPlayerId,
        ]);
        const nextInOrder = players.battingSquad.find((p) => !unavailable.has(p.id));
        incomingId = nextInOrder?.id ?? null;
      }

      if (players.dismissedPlayerId === nextStrikerId) {
        nextStrikerId = incomingId;
      } else if (players.dismissedPlayerId === nextNonStrikerId) {
        nextNonStrikerId = incomingId;
      }
    }
  }

  const isOverComplete = isLegal && newLegalBalls % BALLS_PER_OVER === 0;
  if (isOverComplete && (nextStrikerId || nextNonStrikerId)) {
    [nextStrikerId, nextNonStrikerId] = [nextNonStrikerId, nextStrikerId];
  }

  const nextBowlerId = isOverComplete ? null : players.bowlerId;

  return {
    currentStrikerId: nextStrikerId,
    currentNonStrikerId: nextNonStrikerId,
    currentBowlerId: nextBowlerId,
  };
}

export function computeMatchResult({ firstInnings, secondInnings }) {
  if (!firstInnings || !secondInnings) {
    return null;
  }

  const target = firstInnings.totalRuns + 1;
  if (secondInnings.totalRuns >= target) {
    const wicketsRemaining = Math.max(0, MAX_WICKETS - secondInnings.wickets);
    return {
      winner: secondInnings.battingTeam,
      isTie: false,
      marginType: 'wickets',
      marginValue: wicketsRemaining,
      target,
      resultText: `${secondInnings.battingTeam} won by ${wicketsRemaining} wicket${
        wicketsRemaining === 1 ? '' : 's'
      }`,
    };
  }

  if (secondInnings.totalRuns === firstInnings.totalRuns) {
    return {
      winner: null,
      isTie: true,
      marginType: 'tie',
      marginValue: 0,
      target,
      resultText: 'Match tied',
    };
  }

  const runsMargin = firstInnings.totalRuns - secondInnings.totalRuns;
  return {
    winner: firstInnings.battingTeam,
    isTie: false,
    marginType: 'runs',
    marginValue: runsMargin,
    target,
    resultText: `${firstInnings.battingTeam} won by ${runsMargin} run${
      runsMargin === 1 ? '' : 's'
    }`,
  };
}

export async function processBallEvent(input) {
  const { matchId, inningsId, outcome } = parseInput(input);

  const isLegal = outcome.wideRuns === 0 && outcome.noBallRuns === 0;
  const totalRuns =
    outcome.batterRuns +
    outcome.wideRuns +
    outcome.noBallRuns +
    outcome.byeRuns +
    outcome.legByeRuns +
    outcome.penaltyRuns;
  const isWicket = outcome.dismissalType !== null;

  const result = await prisma.$transaction(
    async (tx) => {
      let match;
      try {
        match = await tx.match.update({
          where: { id: matchId },
          data: { lastSeq: { increment: 1 } },
          select: { lastSeq: true, status: true, currentInnings: true },
        });
      } catch (error) {
        if (error?.code === 'P2025') {
          throw new AppError('Match not found', 404, 'MATCH_NOT_FOUND');
        }
        throw error;
      }

      if (match.status !== MatchStatus.LIVE) {
        throw new AppError('Match is not LIVE', 409, 'MATCH_NOT_LIVE');
      }

      const innings = await tx.innings.findUnique({
        where: { id: inningsId },
        select: {
          id: true,
          matchId: true,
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
      });

      if (!innings) {
        throw new AppError('Innings not found', 404, 'INNINGS_NOT_FOUND');
      }
      if (innings.matchId !== matchId) {
        throw new AppError(
          'Innings does not belong to the specified match',
          400,
          'INNINGS_MATCH_MISMATCH'
        );
      }
      if (innings.inningsNumber !== match.currentInnings) {
        throw new AppError(
          'Innings is not the current active innings',
          409,
          'INNINGS_NOT_ACTIVE'
        );
      }
      if (innings.wickets >= MAX_WICKETS || innings.legalBalls >= MAX_LEGAL_BALLS_PER_INNINGS) {
        throw new AppError('Innings is already completed', 409, 'INNINGS_COMPLETED');
      }

      let firstInnings = null;
      if (innings.inningsNumber === 2) {
        firstInnings = await tx.innings.findUnique({
          where: {
            matchId_inningsNumber: {
              matchId,
              inningsNumber: 1,
            },
          },
          select: {
            id: true,
            battingTeam: true,
            totalRuns: true,
          },
        });

        if (firstInnings && innings.totalRuns >= firstInnings.totalRuns + 1) {
          throw new AppError('Innings is already completed', 409, 'INNINGS_COMPLETED');
        }
      }

      const players = await validateAndResolvePlayers(tx, {
        matchId,
        innings,
        outcome,
      });

      const overNumber = Math.floor(innings.legalBalls / BALLS_PER_OVER);
      const ballNumber = (innings.legalBalls % BALLS_PER_OVER) + 1;

      const ballEvent = await tx.ballEvent.create({
        data: {
          matchId,
          inningsId,
          seq: match.lastSeq,
          overNumber,
          ballNumber,
          batterRuns: outcome.batterRuns,
          wideRuns: outcome.wideRuns,
          noBallRuns: outcome.noBallRuns,
          byeRuns: outcome.byeRuns,
          legByeRuns: outcome.legByeRuns,
          penaltyRuns: outcome.penaltyRuns,
          totalRuns,
          isLegal,
          dismissalType: outcome.dismissalType,
          strikerId: players.strikerId,
          nonStrikerId: players.nonStrikerId,
          bowlerId: players.bowlerId,
          dismissedPlayerId: players.dismissedPlayerId,
          fielderId: players.fielderId,
        },
        select: BALL_EVENT_SELECT,
      });

      const newLegalBalls = innings.legalBalls + (isLegal ? 1 : 0);
      const newWickets = innings.wickets + (isWicket ? 1 : 0);
      const nextPlayers = computeNextInningsPlayers({
        outcome,
        isLegal,
        newLegalBalls,
        newWickets,
        players,
      });

      const updatedInnings = await tx.innings.update({
        where: { id: inningsId },
        data: {
          totalRuns: { increment: totalRuns },
          ...(isWicket ? { wickets: { increment: 1 } } : {}),
          ...(isLegal ? { legalBalls: { increment: 1 } } : {}),
          currentStrikerId: nextPlayers.currentStrikerId,
          currentNonStrikerId: nextPlayers.currentNonStrikerId,
          currentBowlerId: nextPlayers.currentBowlerId,
        },
        select: {
          id: true,
          matchId: true,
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
      });

      const settlements = [];
      const isOverComplete = isLegal && newLegalBalls % BALLS_PER_OVER === 0;
      const isTargetReached =
        innings.inningsNumber === 2 &&
        firstInnings !== null &&
        updatedInnings.totalRuns >= firstInnings.totalRuns + 1;
      const isInningsComplete =
        newWickets >= MAX_WICKETS ||
        newLegalBalls >= MAX_LEGAL_BALLS_PER_INNINGS ||
        isTargetReached;

      let matchCompleted = false;
      let matchResult = null;
      if (isInningsComplete && innings.inningsNumber === 2) {
        await tx.match.update({
          where: { id: matchId },
          data: { status: MatchStatus.COMPLETED },
          select: { id: true },
        });
        matchCompleted = true;
        matchResult = computeMatchResult({
          firstInnings,
          secondInnings: updatedInnings,
        });
      }

      if (isOverComplete || isInningsComplete) {
        const settled = await settleOverPredictions(tx, {
          matchId,
          inningsId,
          overNumber,
        });
        if (settled) {
          settlements.push(settled);
        }
      }

      if (isInningsComplete) {
        const strayPending = await tx.prediction.findMany({
          where: { inningsId, status: 'PENDING' },
          distinct: ['overNumber'],
          select: { overNumber: true },
        });
        for (const item of strayPending) {
          const settled = await settleOverPredictions(tx, {
            matchId,
            inningsId,
            overNumber: item.overNumber,
          });
          if (settled) {
            settlements.push(settled);
          }
        }
      }

      return {
        ballEvent,
        innings: updatedInnings,
        settlements,
        isInningsComplete,
        matchCompleted,
        matchResult,
      };
    },
    { maxWait: 30000, timeout: 30000 }
  );

  try {
    publishBallEvent(result.ballEvent);
    for (const settlement of result.settlements) {
      publishOverSettled(settlement);
    }
    scheduleBallCommentary(result.ballEvent);
    if (result.isInningsComplete) {
      scheduleInningsSummary(matchId, inningsId);
    }
    if (result.matchCompleted) {
      publishMatchCompleted({
        matchId,
        status: MatchStatus.COMPLETED,
        result: result.matchResult,
      });
    }
  } catch (error) {
    console.error(`[MatchEngine] Failed to publish event: ${error.message}`);
  }

  return {
    ballEvent: result.ballEvent,
    innings: result.innings,
    matchCompleted: result.matchCompleted,
    matchResult: result.matchResult,
  };
}
