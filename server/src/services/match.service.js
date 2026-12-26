import { prisma } from '../config/database.js';
import { AppError } from '../utils/errors.js';
import { BALL_EVENT_SELECT, computeMatchResult } from './matchEngine.service.js';

export { BALL_EVENT_SELECT };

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

export async function getMatchById(matchId) {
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
    },
  });

  if (!match) {
    throw new AppError('Match not found', 404, 'MATCH_NOT_FOUND');
  }

  const firstInnings = match.innings.find((i) => i.inningsNumber === 1) || null;
  const secondInnings = match.innings.find((i) => i.inningsNumber === 2) || null;
  const result =
    match.status === 'COMPLETED' && firstInnings && secondInnings
      ? computeMatchResult({ firstInnings, secondInnings })
      : null;

  return {
    ...match,
    result,
  };
}

export async function getMatchBallsSince(
  matchId,
  { since = 0, before = null, limit = 100 } = {}
) {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true, lastSeq: true },
  });

  if (!match) {
    throw new AppError('Match not found', 404, 'MATCH_NOT_FOUND');
  }

  if (before !== null) {
    const rows = await prisma.ballEvent.findMany({
      where: {
        matchId,
        seq: { lt: before },
      },
      orderBy: { seq: 'desc' },
      take: limit + 1,
      select: BALL_EVENT_SELECT,
    });

    const hasMore = rows.length > limit;
    const trimmed = hasMore ? rows.slice(0, limit) : rows;
    const balls = trimmed.reverse();
    const nextBefore = balls.length > 0 ? balls[0].seq : before;

    return {
      matchId,
      before,
      balls,
      pagination: {
        limit,
        hasMore,
        nextBefore,
      },
    };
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
