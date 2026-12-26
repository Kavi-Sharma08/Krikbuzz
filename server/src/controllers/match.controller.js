import { prisma } from '../config/database.js';
import {
  getMatchBallsSince,
  getMatchById,
  listMatches,
} from '../services/match.service.js';
import {
  getMatchOversSummary,
  getMatchScorecard,
  getMatchSquad,
} from '../services/scorecard.service.js';
import {
  getMatchLeaderboard,
  getPredictionContext,
  getUserMatchPredictions,
  submitPrediction,
} from '../services/prediction.service.js';
import {
  getMatchChatMessages,
  sendChatMessage,
} from '../services/chat.service.js';
import {
  backfillMatchCommentary,
  getMatchCommentary,
} from '../services/commentary.service.js';
import { getInningsSummary } from '../services/inningsSummary.service.js';
import { askMatchQuestion } from '../services/askMatch.service.js';
import {
  restartDemoMatch,
  runSimulationStep,
  startDemoMatch,
} from '../services/matchSimulator.service.js';
import { AppError } from '../utils/errors.js';
import { sendSuccess } from '../utils/response.js';

export async function getMatches(req, res) {
  const matches = await listMatches();
  return sendSuccess(res, { matches });
}

export async function getMatchDetails(req, res) {
  const { id } = req.params;
  const match = await getMatchById(id);
  return sendSuccess(res, { match });
}

export async function getMatchBalls(req, res) {
  const { id } = req.params;
  const { since, before, limit } = req.validatedQuery;
  const result = await getMatchBallsSince(id, { since, before, limit });
  return sendSuccess(res, result);
}

export async function getSquad(req, res) {
  const { id } = req.params;
  const squad = await getMatchSquad(id);
  return sendSuccess(res, squad);
}

export async function getScorecard(req, res) {
  const { id } = req.params;
  const scorecard = await getMatchScorecard(id);
  return sendSuccess(res, scorecard);
}

export async function getOvers(req, res) {
  const { id } = req.params;
  const { inningsNumber } = req.validatedQuery;
  const overs = await getMatchOversSummary(id, { inningsNumber });
  return sendSuccess(res, overs);
}

export async function getMatchPredictionContext(req, res) {
  const { id } = req.params;
  const context = await getPredictionContext(id);
  return sendSuccess(res, context);
}

export async function getMyMatchPredictions(req, res) {
  const { id } = req.params;
  const data = await getUserMatchPredictions(id, req.user.id);
  return sendSuccess(res, data);
}

export async function createMatchPrediction(req, res) {
  const { id } = req.params;
  const { inningsId, overNumber, bucket } = req.body;
  const prediction = await submitPrediction({
    userId: req.user.id,
    matchId: id,
    inningsId,
    overNumber,
    bucket,
  });
  return sendSuccess(res, { prediction }, 201);
}

export async function getLeaderboard(req, res) {
  const { id } = req.params;
  const leaderboard = await getMatchLeaderboard(id);
  return sendSuccess(res, leaderboard);
}

export async function getMatchChat(req, res) {
  const { id } = req.params;
  const { before, limit } = req.validatedQuery;
  const result = await getMatchChatMessages(id, { before, limit });
  return sendSuccess(res, result);
}

export async function postMatchChat(req, res) {
  const { id } = req.params;
  const { text } = req.body;
  const message = await sendChatMessage({
    matchId: id,
    userId: req.user.id,
    text,
  });
  return sendSuccess(res, { message }, 201);
}

export async function getCommentary(req, res) {
  const { id } = req.params;
  const { since, before, limit } = req.validatedQuery;
  const result = await getMatchCommentary(id, { since, before, limit });
  return sendSuccess(res, result);
}

export async function triggerCommentaryBackfill(req, res) {
  const { id } = req.params;
  const { retryFailed, batchSize } = req.body || {};
  const result = await backfillMatchCommentary(id, {
    retryFailed,
    batchSize,
  });
  return sendSuccess(res, result, 202);
}

export async function getMatchInningsSummary(req, res) {
  const { id, inningsId } = req.params;
  const result = await getInningsSummary(id, inningsId);
  return sendSuccess(res, result);
}

export async function askMatch(req, res) {
  const { id } = req.params;
  const { question } = req.body;
  const result = await askMatchQuestion(id, question);
  return sendSuccess(res, result);
}

export async function simulateMatchStep(req, res) {
  const { id } = req.params;
  const match = await prisma.match.findUnique({
    where: { id },
    select: { id: true, status: true },
  });

  if (!match) {
    throw new AppError('Match not found', 404, 'MATCH_NOT_FOUND');
  }

  if (match.status !== 'LIVE') {
    throw new AppError('Match is not LIVE', 409, 'MATCH_NOT_LIVE');
  }

  const continued = await runSimulationStep(id);
  return sendSuccess(res, { matchId: id, simulated: true, continued });
}

export async function restartMatch(req, res) {
  const { id } = req.params;
  const result = await restartDemoMatch(id);
  return sendSuccess(res, result);
}

export async function startMatch(req, res) {
  const { id } = req.params;
  const result = await startDemoMatch(id);
  return sendSuccess(res, result);
}
