import { prisma } from '../config/database.js';
import { AppError } from '../utils/errors.js';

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
  createdAt: true,
};

export async function listMatches() {
  return prisma.match.findMany({
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      title: true,
      teamA: true,
      teamB: true,
      status: true,
      currentInnings: true,
      lastSeq: true,
    },
  });
}

export async function getMatchBallsSince(matchId, { since = 0, limit = 100 } = {}) {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true, lastSeq: true },
  });

  if (!match) {
    throw new AppError('Match not found', 404, 'MATCH_NOT_FOUND');
  }

  const rows = await prisma.ballEvent.findMany({
    where: {
      matchId,
      seq: { gt: since },
    },
    orderBy: { seq: 'asc' },
    take: limit + 1,
    select: BALL_EVENT_SELECT,
  });

  const hasMore = rows.length > limit;
  const balls = hasMore ? rows.slice(0, limit) : rows;
  const nextSince = balls.length > 0 ? balls[balls.length - 1].seq : since;

  return {
    matchId,
    since,
    balls,
    pagination: {
      limit,
      hasMore,
      nextSince,
    },
  };
}
