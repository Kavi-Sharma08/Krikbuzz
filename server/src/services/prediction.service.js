import { MatchStatus, PredictionBucket, PredictionStatus } from '@prisma/client';
import { prisma } from '../config/database.js';
import { AppError } from '../utils/errors.js';

const MAX_OVERS_PER_INNINGS = 20;
const MAX_LEGAL_BALLS_PER_INNINGS = MAX_OVERS_PER_INNINGS * 6;
const MAX_WICKETS_PER_INNINGS = 10;

const BUCKET_ORDER = [
  PredictionBucket.ZERO_TO_FIVE,
  PredictionBucket.SIX_TO_TEN,
  PredictionBucket.ELEVEN_PLUS,
];

export function getBucketForRuns(runs) {
  if (runs <= 5) {
    return PredictionBucket.ZERO_TO_FIVE;
  }
  if (runs <= 10) {
    return PredictionBucket.SIX_TO_TEN;
  }
  return PredictionBucket.ELEVEN_PLUS;
}

export function calculatePredictionPoints(predictedBucket, actualBucket) {
  const predictedIdx = BUCKET_ORDER.indexOf(predictedBucket);
  const actualIdx = BUCKET_ORDER.indexOf(actualBucket);
  if (predictedIdx === -1 || actualIdx === -1) {
    return 0;
  }
  const diff = Math.abs(predictedIdx - actualIdx);
  if (diff === 0) {
    return 10;
  }
  if (diff === 1) {
    return 3;
  }
  return 0;
}

export async function computeEligibleOver(tx, match, innings) {
  if (
    !match ||
    !innings ||
    match.status !== MatchStatus.LIVE ||
    innings.inningsNumber !== match.currentInnings ||
    innings.wickets >= MAX_WICKETS_PER_INNINGS ||
    innings.legalBalls >= MAX_LEGAL_BALLS_PER_INNINGS
  ) {
    return null;
  }

  const currentOver = Math.floor(innings.legalBalls / 6);
  const firstBallOfCurrentOver = await tx.ballEvent.findFirst({
    where: {
      inningsId: innings.id,
      overNumber: currentOver,
    },
    select: { id: true },
  });

  // Lock the current over as soon as its first delivery (including wides/no-balls) is bowled.
  const eligibleOver = firstBallOfCurrentOver ? currentOver + 1 : currentOver;
  if (eligibleOver >= MAX_OVERS_PER_INNINGS) {
    return null;
  }
  return eligibleOver;
}

export async function submitPrediction({
  userId,
  matchId,
  inningsId,
  overNumber,
  bucket,
}) {
  return prisma.$transaction(
    async (tx) => {
      // Lock Match then Innings in the same order as MatchEngine to serialize with ball 1.
      const lockedMatch = await tx.$queryRaw`
        SELECT "id", "status", "currentInnings"
        FROM "Match"
        WHERE "id" = ${matchId}::uuid
        FOR UPDATE
      `;
      const match = lockedMatch[0];
      if (!match) {
        throw new AppError('Match not found', 404, 'MATCH_NOT_FOUND');
      }
      if (match.status !== MatchStatus.LIVE) {
        throw new AppError('Match is not LIVE', 409, 'MATCH_NOT_LIVE');
      }

      const lockedInnings = await tx.$queryRaw`
        SELECT "id", "matchId", "inningsNumber", "wickets", "legalBalls"
        FROM "Innings"
        WHERE "id" = ${inningsId}::uuid
        FOR UPDATE
      `;
      const innings = lockedInnings[0];
      if (!innings) {
        throw new AppError('Innings not found', 404, 'INNINGS_NOT_FOUND');
      }
      if (innings.matchId !== matchId) {
        throw new AppError(
          'Innings does not belong to this match',
          400,
          'INNINGS_MATCH_MISMATCH'
        );
      }
      if (innings.inningsNumber !== match.currentInnings) {
        throw new AppError(
          'Innings is not currently active',
          409,
          'INNINGS_NOT_ACTIVE'
        );
      }
      if (
        innings.wickets >= MAX_WICKETS_PER_INNINGS ||
        innings.legalBalls >= MAX_LEGAL_BALLS_PER_INNINGS
      ) {
        throw new AppError(
          'Innings is already completed',
          409,
          'INNINGS_COMPLETED'
        );
      }

      const eligibleOver = await computeEligibleOver(tx, match, innings);
      if (eligibleOver === null) {
        throw new AppError(
          'No upcoming over is eligible for predictions',
          409,
          'NO_ELIGIBLE_OVER'
        );
      }
      if (overNumber !== eligibleOver) {
        throw new AppError(
          `Predictions are locked or unavailable for over ${overNumber + 1}; eligible over is ${eligibleOver + 1}`,
          409,
          'OVER_NOT_ELIGIBLE',
          { eligibleOver }
        );
      }

      try {
        return await tx.prediction.create({
          data: {
            userId,
            inningsId,
            overNumber,
            bucket,
            status: PredictionStatus.PENDING,
            points: 0,
          },
          select: {
            id: true,
            userId: true,
            inningsId: true,
            overNumber: true,
            bucket: true,
            status: true,
            points: true,
            createdAt: true,
          },
        });
      } catch (error) {
        if (error?.code === 'P2002') {
          throw new AppError(
            'Prediction already submitted for this over',
            409,
            'PREDICTION_EXISTS'
          );
        }
        throw error;
      }
    },
    { maxWait: 10000, timeout: 15000 }
  );
}

export async function settleOverPredictions(tx, { matchId, inningsId, overNumber }) {
  const pending = await tx.prediction.findMany({
    where: {
      inningsId,
      overNumber,
      status: PredictionStatus.PENDING,
    },
    select: {
      id: true,
      bucket: true,
    },
  });

  if (pending.length === 0) {
    return null;
  }

  const agg = await tx.ballEvent.aggregate({
    where: { inningsId, overNumber },
    _sum: { totalRuns: true },
  });
  const actualRuns = agg._sum.totalRuns ?? 0;
  const actualBucket = getBucketForRuns(actualRuns);

  const distinctBuckets = [...new Set(pending.map((p) => p.bucket))];
  let settledCount = 0;

  for (const predictedBucket of distinctBuckets) {
    const points = calculatePredictionPoints(predictedBucket, actualBucket);
    const res = await tx.prediction.updateMany({
      where: {
        inningsId,
        overNumber,
        status: PredictionStatus.PENDING,
        bucket: predictedBucket,
      },
      data: {
        status: PredictionStatus.SETTLED,
        points,
      },
    });
    settledCount += res.count;
  }

  return {
    matchId,
    inningsId,
    overNumber,
    actualRuns,
    actualBucket,
    settledCount,
  };
}

export async function getPredictionContext(matchId) {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: {
      id: true,
      status: true,
      currentInnings: true,
      innings: {
        orderBy: { inningsNumber: 'asc' },
        select: {
          id: true,
          inningsNumber: true,
          battingTeam: true,
          bowlingTeam: true,
          wickets: true,
          legalBalls: true,
        },
      },
    },
  });

  if (!match) {
    throw new AppError('Match not found', 404, 'MATCH_NOT_FOUND');
  }

  const activeInnings =
    match.innings.find((i) => i.inningsNumber === match.currentInnings) || null;
  const eligibleOver = activeInnings
    ? await computeEligibleOver(prisma, match, activeInnings)
    : null;

  return {
    matchId: match.id,
    status: match.status,
    currentInnings: match.currentInnings,
    activeInningsId: activeInnings?.id ?? null,
    eligibleOver,
  };
}

export async function getUserMatchPredictions(matchId, userId) {
  const context = await getPredictionContext(matchId);

  const predictions = await prisma.prediction.findMany({
    where: {
      userId,
      innings: { matchId },
    },
    orderBy: [{ createdAt: 'desc' }],
    select: {
      id: true,
      inningsId: true,
      overNumber: true,
      bucket: true,
      status: true,
      points: true,
      createdAt: true,
      innings: {
        select: {
          inningsNumber: true,
          battingTeam: true,
        },
      },
    },
  });

  return {
    ...context,
    predictions: predictions.map((p) => ({
      id: p.id,
      inningsId: p.inningsId,
      inningsNumber: p.innings.inningsNumber,
      battingTeam: p.innings.battingTeam,
      overNumber: p.overNumber,
      bucket: p.bucket,
      status: p.status,
      points: p.points,
      createdAt: p.createdAt,
    })),
  };
}

export async function getMatchLeaderboard(matchId) {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true, title: true },
  });

  if (!match) {
    throw new AppError('Match not found', 404, 'MATCH_NOT_FOUND');
  }

  const settled = await prisma.prediction.findMany({
    where: {
      status: PredictionStatus.SETTLED,
      innings: { matchId },
    },
    select: {
      userId: true,
      points: true,
      user: {
        select: {
          id: true,
          name: true,
        },
      },
    },
  });

  const totalsMap = new Map();
  for (const row of settled) {
    let entry = totalsMap.get(row.userId);
    if (!entry) {
      entry = {
        userId: row.userId,
        name: row.user.name,
        totalPoints: 0,
        correctPredictions: 0,
        settledPredictions: 0,
      };
      totalsMap.set(row.userId, entry);
    }
    entry.totalPoints += row.points;
    entry.settledPredictions += 1;
    if (row.points === 10) {
      entry.correctPredictions += 1;
    }
  }

  const rankings = Array.from(totalsMap.values())
    .sort((a, b) => {
      if (b.totalPoints !== a.totalPoints) {
        return b.totalPoints - a.totalPoints;
      }
      if (b.correctPredictions !== a.correctPredictions) {
        return b.correctPredictions - a.correctPredictions;
      }
      return a.userId.localeCompare(b.userId);
    })
    .map((entry, idx) => ({
      rank: idx + 1,
      ...entry,
    }));

  return {
    matchId: match.id,
    rankings,
  };
}
