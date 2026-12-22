import { getMatchBallsSince, listMatches } from '../services/match.service.js';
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
