import { env } from './config/env.js';
import app from './app.js';
import { disconnectDatabase } from './config/database.js';
import { redisPubSub } from './config/redis.js';
import {
  startDemoSimulator,
  stopDemoSimulator,
} from './services/matchSimulator.service.js';
import {
  startCommentaryWorker,
  stopCommentaryWorker,
} from './services/commentary.service.js';
import {
  startInningsSummaryWorker,
  stopInningsSummaryWorker,
} from './services/inningsSummary.service.js';
import {
  startNotificationListener,
  stopNotificationListener,
} from './services/notification.service.js';
import { attachMatchWebSocket } from './websocket/matchSocket.js';

const server = app.listen(env.PORT, () => {
  console.log(`Server listening on port ${env.PORT} (${env.NODE_ENV})`);
  redisPubSub.connect().catch((error) => {
    console.error(`[Redis] Fatal startup error: ${error.message}`);
    shutdown('REDIS_STARTUP_FAILURE', 1);
  });
  startCommentaryWorker();
  startInningsSummaryWorker();
  startNotificationListener();

  if (env.SIMULATOR_ENABLED) {
    startDemoSimulator(env.SIMULATOR_INTERVAL_MS).catch((error) => {
      console.error(`[Simulator] Initialization failed: ${error.message}`);
    });
  } else {
    console.log('[Simulator] Disabled (SIMULATOR_ENABLED=false)');
  }
});

const wsServer = attachMatchWebSocket(server);

let isShuttingDown = false;

async function shutdown(signal, exitCode = 0) {
  if (isShuttingDown) {
    return;
  }
  isShuttingDown = true;

  console.log(`Received ${signal}. Shutting down gracefully...`);

  const forceExitTimer = setTimeout(() => {
    console.error('Forced shutdown after timeout');
    process.exit(1);
  }, 10000);
  forceExitTimer.unref();

  try {
    await stopDemoSimulator();
    await stopCommentaryWorker();
    await stopInningsSummaryWorker();
    await stopNotificationListener();
    await wsServer.close();
    await redisPubSub.close();
  } catch (error) {
    console.error('Error during shutdown cleanup:', error.message);
  }

  server.close(async () => {
    try {
      await disconnectDatabase();
      process.exit(exitCode);
    } catch (error) {
      console.error('Error during database disconnect:', error.message);
      process.exit(1);
    }
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled rejection:', reason);
  shutdown('unhandledRejection', 1);
});

process.on('uncaughtException', (error) => {
  console.error('Uncaught exception:', error);
  shutdown('uncaughtException', 1);
});
