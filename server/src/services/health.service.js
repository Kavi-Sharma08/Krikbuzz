import { checkDatabaseHealth } from '../config/database.js';

export async function getHealthStatus() {
  const isDatabaseConnected = await checkDatabaseHealth();

  return {
    healthy: isDatabaseConnected,
    payload: {
      status: isDatabaseConnected ? 'ok' : 'degraded',
      database: isDatabaseConnected ? 'connected' : 'disconnected',
      uptime: Math.floor(process.uptime()),
    },
  };
}
