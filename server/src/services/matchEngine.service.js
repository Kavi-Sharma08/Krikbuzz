import { DismissalType, MatchStatus } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../config/database.js';
import { publishBallEvent } from '../events/matchEventBus.js';
import { AppError } from '../utils/errors.js';

const MAX_WICKETS = 10;
const BALLS_PER_OVER = 6;

const nonNegativeInt = z.number().int().min(0);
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
  }),
});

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

  return { matchId, inningsId, outcome };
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
          totalRuns: true,
          wickets: true,
          legalBalls: true,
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
      if (innings.wickets >= MAX_WICKETS) {
        throw new AppError('Innings is already completed', 409, 'INNINGS_COMPLETED');
      }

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
        },
        select: {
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
          createdAt: true,
        },
      });

      const updatedInnings = await tx.innings.update({
        where: { id: inningsId },
        data: {
          totalRuns: { increment: totalRuns },
          ...(isWicket ? { wickets: { increment: 1 } } : {}),
          ...(isLegal ? { legalBalls: { increment: 1 } } : {}),
        },
        select: {
          id: true,
          matchId: true,
          inningsNumber: true,
          totalRuns: true,
          wickets: true,
          legalBalls: true,
        },
      });

      return {
        ballEvent,
        innings: updatedInnings,
      };
    },
    { maxWait: 30000, timeout: 30000 }
  );

  try {
    publishBallEvent(result.ballEvent);
  } catch (error) {
    console.error(`[MatchEngine] Failed to publish ball event: ${error.message}`);
  }

  return result;
}
