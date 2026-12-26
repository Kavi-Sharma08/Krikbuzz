import crypto from 'node:crypto';
import { createClient } from 'redis';
import { env } from './env.js';

export const REDIS_MATCH_CHANNEL_PREFIX = 'krikbuzz:match:';
export const REDIS_NOTIFICATION_CHANNEL = 'krikbuzz:notifications';

const SUPPORTED_EVENT_TYPES = new Set([
  'ball',
  'over_settled',
  'chat_message',
  'commentary_ready',
  'innings_summary_ready',
  'match_completed',
  'match_reset',
  'user_notification',
]);

export function buildRedisChannel(eventType, matchId) {
  if (eventType === 'user_notification') {
    return REDIS_NOTIFICATION_CHANNEL;
  }
  return `${REDIS_MATCH_CHANNEL_PREFIX}${matchId}`;
}

export function parseRedisEnvelope(rawMessage) {
  if (typeof rawMessage !== 'string' || !rawMessage) {
    return null;
  }

  let parsed;
  try {
    parsed = JSON.parse(rawMessage);
  } catch {
    return null;
  }

  if (
    !parsed ||
    typeof parsed !== 'object' ||
    !SUPPORTED_EVENT_TYPES.has(parsed.type) ||
    typeof parsed.sourceInstanceId !== 'string' ||
    !parsed.payload ||
    typeof parsed.payload !== 'object'
  ) {
    return null;
  }

  if (parsed.type === 'user_notification') {
    if (typeof parsed.userId !== 'string' || !parsed.userId) {
      return null;
    }
  } else if (typeof parsed.matchId !== 'string' || !parsed.matchId) {
    return null;
  }

  return parsed;
}

export function createRedisPubSubBridge({
  url = env.REDIS_URL,
  required = env.REDIS_REQUIRED,
  instanceId = crypto.randomUUID(),
  createClientFn = createClient,
  onRemoteEvent = () => {},
  logger = console,
} = {}) {
  let publisher = null;
  let subscriber = null;
  let status = url ? 'disconnected' : 'disabled';
  let closing = false;
  let remoteHandler = onRemoteEvent;

  function setRemoteEventHandler(fn) {
    remoteHandler = typeof fn === 'function' ? fn : () => {};
  }

  function handleIncomingMessage(rawMessage) {
    const envelope = parseRedisEnvelope(rawMessage);
    if (!envelope) {
      logger.warn('[Redis] Ignored malformed Pub/Sub message');
      return;
    }

    if (envelope.sourceInstanceId === instanceId) {
      return;
    }

    try {
      remoteHandler(envelope);
    } catch (error) {
      logger.error('[Redis] Failed to dispatch remote event:', error.message);
    }
  }

  async function connect() {
    if (!url) {
      if (required) {
        throw new Error('REDIS_URL is required when REDIS_REQUIRED=true');
      }
      status = 'disabled';
      logger.log('[Redis] Disabled (REDIS_URL not set); running in single-instance mode');
      return { enabled: false, status };
    }

    if (publisher && subscriber && status === 'connected') {
      return { enabled: true, status };
    }

    closing = false;
    status = 'connecting';

    const socketOptions = {
      reconnectStrategy(retries) {
        if (closing) {
          return false;
        }
        return Math.min(retries * 200, 5000);
      },
    };

    publisher = createClientFn({ url, socket: socketOptions });
    subscriber = createClientFn({ url, socket: socketOptions });

    const attachLifecycle = (client, role) => {
      client.on('error', (err) => {
        if (!closing) {
          status = 'disconnected';
          logger.error(`[Redis:${role}] Error: ${err?.message || 'Unknown error'}`);
        }
      });
      client.on('reconnecting', () => {
        if (!closing) {
          status = 'connecting';
          logger.warn(`[Redis:${role}] Reconnecting...`);
        }
      });
      client.on('end', () => {
        if (!closing) {
          status = 'disconnected';
        }
      });
    };

    attachLifecycle(publisher, 'pub');
    attachLifecycle(subscriber, 'sub');

    try {
      await Promise.all([publisher.connect(), subscriber.connect()]);
      await subscriber.pSubscribe(`${REDIS_MATCH_CHANNEL_PREFIX}*`, (message) => {
        handleIncomingMessage(message);
      });
      await subscriber.subscribe(REDIS_NOTIFICATION_CHANNEL, (message) => {
        handleIncomingMessage(message);
      });
      status = 'connected';
      logger.log(`[Redis] Pub/Sub connected (instance=${instanceId})`);
      return { enabled: true, status };
    } catch (error) {
      await close().catch(() => {});
      status = 'error';
      if (required) {
        throw error;
      }
      logger.error(
        `[Redis] Connection failed (${error.message}); multi-instance sync inactive until Redis is available`
      );
      return { enabled: false, status, error: error.message };
    }
  }

  async function publish(event) {
    if (!url || !publisher || status !== 'connected' || closing) {
      return false;
    }

    const channel = buildRedisChannel(event.type, event.matchId);
    const envelope = {
      type: event.type,
      matchId: event.matchId ?? null,
      userId: event.userId ?? null,
      seq: event.seq ?? null,
      payload: event.payload,
      sourceInstanceId: instanceId,
      publishedAt: new Date().toISOString(),
    };

    try {
      await publisher.publish(channel, JSON.stringify(envelope));
      return true;
    } catch (error) {
      logger.error(`[Redis:pub] Publish failed (${event.type}): ${error.message}`);
      return false;
    }
  }

  async function close() {
    closing = true;
    const clients = [subscriber, publisher].filter(Boolean);
    subscriber = null;
    publisher = null;

    await Promise.all(
      clients.map(async (client) => {
        try {
          if (typeof client.quit === 'function' && client.isOpen) {
            await client.quit();
          } else if (typeof client.disconnect === 'function') {
            await client.disconnect();
          }
        } catch {
          try {
            if (typeof client.disconnect === 'function') {
              await client.disconnect();
            }
          } catch {
            // Ignore shutdown disconnect errors.
          }
        }
      })
    );

    status = url ? 'disconnected' : 'disabled';
  }

  async function acquireLock(lockKey, ttlMs = 30000) {
    if (!url || !publisher || status !== 'connected' || closing) {
      return { acquired: true, distributed: false };
    }
    try {
      const res = await publisher.set(lockKey, instanceId, {
        NX: true,
        PX: ttlMs,
      });
      return { acquired: res === 'OK', distributed: true };
    } catch (error) {
      logger.error(`[Redis:lock] Failed to acquire ${lockKey}: ${error.message}`);
      return { acquired: false, distributed: true };
    }
  }

  async function releaseLock(lockKey) {
    if (!url || !publisher || status !== 'connected' || closing) {
      return;
    }
    try {
      const current = await publisher.get(lockKey);
      if (current === instanceId) {
        await publisher.del(lockKey);
      }
    } catch {
      // Ignore lock release errors; TTL will expire.
    }
  }

  return {
    instanceId,
    connect,
    publish,
    close,
    acquireLock,
    releaseLock,
    setRemoteEventHandler,
    handleIncomingMessage,
    getStatus: () => status,
  };
}

export const redisPubSub = createRedisPubSubBridge();
