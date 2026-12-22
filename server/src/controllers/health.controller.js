import { getHealthStatus } from '../services/health.service.js';

export async function getHealth(req, res) {
  const { healthy, payload } = await getHealthStatus();
  return res.status(healthy ? 200 : 503).json(payload);
}
