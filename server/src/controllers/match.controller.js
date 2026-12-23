import { prisma } from '../config/database.js';
import { getMatchBallsSince, listMatches } from '../services/match.service.js';
import { runSimulationStep } from '../services/matchSimulator.service.js';
import { AppError } from '../utils/errors.js';
import { sendSuccess } from '../utils/response.js';

export async function getMatches(req, res) {
  const matches = await listMatches();
  return sendSuccess(res, { matches });
}

export async function getMatchBalls(req, res) {
  const { id } = req.params;
  const { since, limit } = req.validatedQuery;
  const result = await getMatchBallsSince(id, { since, limit });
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
