import crypto from 'node:crypto';
import * as webPush from 'web-push';
import { prisma } from '../config/database.js';
import { env } from '../config/env.js';
import {
  publishUserNotification,
  subscribeToAllBallEvents,
} from '../events/matchEventBus.js';
import { AppError } from '../utils/errors.js';

const PUSH_DELIVERY_CONCURRENCY = 5;
const PUSH_TTL_SECONDS = 300;

export function resolveVapidConfig(overrides = {}) {
  const publicKey = (overrides.publicKey ?? env.VAPID_PUBLIC_KEY ?? '').trim();
  const privateKey = (overrides.privateKey ?? env.VAPID_PRIVATE_KEY ?? '').trim();
  const subject = (
    overrides.subject ??
    env.VAPID_SUBJECT ??
    'mailto:admin@krikbuzz.live'
  ).trim();

  return { publicKey, privateKey, subject };
}

export function isPushConfigured(overrides = {}) {
  const { publicKey, privateKey, subject } = resolveVapidConfig(overrides);
  return Boolean(publicKey && privateKey && subject);
}

export function getVapidPublicKey(overrides = {}) {
  const { publicKey, privateKey, subject } = resolveVapidConfig(overrides);
  if (!publicKey || !privateKey || !subject) {
    throw new AppError(
      'Web Push notifications are not configured on this server',
      503,
      'PUSH_NOT_CONFIGURED'
    );
  }
  return publicKey;
}

export async function savePushSubscription({ userId, subscription, userAgent = null }) {
  const endpoint = subscription?.endpoint?.trim();
  const p256dh = subscription?.keys?.p256dh?.trim();
  const auth = subscription?.keys?.auth?.trim();

  if (!endpoint || !p256dh || !auth) {
    throw new AppError(
      'Invalid push subscription payload',
      400,
      'INVALID_SUBSCRIPTION'
    );
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(endpoint);
  } catch {
    throw new AppError(
      'Push subscription endpoint must be a valid URL',
      400,
      'INVALID_SUBSCRIPTION'
    );
  }

  const isLocalhostHttp =
    parsedUrl.protocol === 'http:' &&
    (parsedUrl.hostname === 'localhost' || parsedUrl.hostname === '127.0.0.1');
  if (parsedUrl.protocol !== 'https:' && !isLocalhostHttp) {
    throw new AppError(
      'Push subscription endpoint must use HTTPS',
      400,
      'INVALID_SUBSCRIPTION'
    );
  }

  const id = crypto.randomUUID();
  const safeAgent = userAgent ? String(userAgent).slice(0, 255) : null;

  const rows = await prisma.$queryRaw`
    INSERT INTO "PushSubscription" ("id", "userId", "endpoint", "p256dh", "auth", "userAgent", "createdAt", "updatedAt")
    VALUES (${id}::uuid, ${userId}::uuid, ${endpoint}, ${p256dh}, ${auth}, ${safeAgent}, NOW(), NOW())
    ON CONFLICT ("endpoint") DO UPDATE
    SET "userId" = ${userId}::uuid,
        "p256dh" = ${p256dh},
        "auth" = ${auth},
        "userAgent" = COALESCE(${safeAgent}, "PushSubscription"."userAgent"),
        "updatedAt" = NOW()
    RETURNING "id", "endpoint", "userAgent", "createdAt", "updatedAt"
  `;

  return rows[0];
}

export async function removePushSubscription({ userId, endpoint }) {
  if (!endpoint || typeof endpoint !== 'string') {
    throw new AppError('Subscription endpoint is required', 400, 'INVALID_SUBSCRIPTION');
  }

  const deleted = await prisma.$queryRaw`
    DELETE FROM "PushSubscription"
    WHERE "endpoint" = ${endpoint.trim()}
      AND "userId" = ${userId}::uuid
    RETURNING "id"
  `;

  return { removed: deleted.length > 0 };
}

export async function listUserSubscriptions(userId) {
  return prisma.$queryRaw`
    SELECT "id", "endpoint", "userAgent", "lastDeliveredAt", "createdAt", "updatedAt"
    FROM "PushSubscription"
    WHERE "userId" = ${userId}::uuid
    ORDER BY "createdAt" DESC
  `;
}

export function buildWicketNotificationPayload({
  match,
  innings,
  ballEvent,
  dismissedPlayerName = null,
}) {
  const notificationId = `${match.id}-${innings.id}-${ballEvent.seq}`;
  const scoreText = `${innings.battingTeam} ${innings.totalRuns}/${innings.wickets}`;
  const title = `WICKET! ${innings.battingTeam} lose a wicket!`;
  const body = dismissedPlayerName
    ? `${dismissedPlayerName} is dismissed. ${scoreText}.`
    : `A wicket has fallen in ${match.teamA} vs ${match.teamB}. ${scoreText}.`;

  return {
    type: 'WICKET',
    notificationId,
    matchId: match.id,
    inningsId: innings.id,
    seq: ballEvent.seq,
    title,
    body,
    url: `/matches/${match.id}`,
  };
}

async function sendWithConcurrency(items, concurrency, workerFn) {
  let index = 0;
  async function next() {
    while (index < items.length) {
      const current = items[index];
      index += 1;
      await workerFn(current);
    }
  }
  const workers = Array.from(
    { length: Math.min(concurrency, items.length) },
    () => next()
  );
  await Promise.all(workers);
}

export async function deliverWicketNotification(ballEvent, options = {}) {
  if (!ballEvent || !ballEvent.dismissalType) {
    return { skipped: true, reason: 'NOT_A_WICKET' };
  }

  const vapid = resolveVapidConfig(options.vapid);
  if (!vapid.publicKey || !vapid.privateKey || !vapid.subject) {
    return { skipped: true, reason: 'PUSH_NOT_CONFIGURED' };
  }

  const sendPush =
    options.sendPush ??
    ((sub, payloadStr, reqOptions) =>
      webPush.sendNotification(sub, payloadStr, reqOptions));

  const [match, innings, dismissedMp] = await Promise.all([
    prisma.match.findUnique({
      where: { id: ballEvent.matchId },
      select: { id: true, title: true, teamA: true, teamB: true },
    }),
    prisma.innings.findUnique({
      where: { id: ballEvent.inningsId },
      select: {
        id: true,
        battingTeam: true,
        bowlingTeam: true,
        totalRuns: true,
        wickets: true,
      },
    }),
    ballEvent.dismissedPlayerId
      ? prisma.matchPlayer.findUnique({
          where: { id: ballEvent.dismissedPlayerId },
          select: { player: { select: { fullName: true } } },
        })
      : Promise.resolve(null),
  ]);

  if (!match || !innings) {
    return { skipped: true, reason: 'MATCH_OR_INNINGS_NOT_FOUND' };
  }

  const payload = buildWicketNotificationPayload({
    match,
    innings,
    ballEvent,
    dismissedPlayerName: dismissedMp?.player?.fullName ?? null,
  });
  const payloadJson = JSON.stringify(payload);

  const subscriptions = await prisma.$queryRaw`
    SELECT "id", "endpoint", "p256dh", "auth"
    FROM "PushSubscription"
  `;

  if (subscriptions.length === 0) {
    return { notificationId: payload.notificationId, sent: 0, expired: 0, failed: 0 };
  }

  let sent = 0;
  let expired = 0;
  let failed = 0;
  let deduplicated = 0;

  await sendWithConcurrency(subscriptions, options.concurrency ?? PUSH_DELIVERY_CONCURRENCY, async (sub) => {
    const deliveryId = crypto.randomUUID();
    const claimed = await prisma.$queryRaw`
      INSERT INTO "NotificationDelivery" ("id", "notificationId", "subscriptionId", "status", "createdAt")
      VALUES (${deliveryId}::uuid, ${payload.notificationId}, ${sub.id}::uuid, 'PENDING', NOW())
      ON CONFLICT ("notificationId", "subscriptionId") DO NOTHING
      RETURNING "id"
    `;

    if (claimed.length === 0) {
      deduplicated += 1;
      return;
    }

    const pushSubscription = {
      endpoint: sub.endpoint,
      keys: {
        p256dh: sub.p256dh,
        auth: sub.auth,
      },
    };

    const reqOptions = {
      TTL: PUSH_TTL_SECONDS,
      vapidDetails: {
        subject: vapid.subject,
        publicKey: vapid.publicKey,
        privateKey: vapid.privateKey,
      },
    };

    try {
      await sendPush(pushSubscription, payloadJson, reqOptions);
      await Promise.all([
        prisma.$executeRaw`
          UPDATE "NotificationDelivery"
          SET "status" = 'SENT'
          WHERE "id" = ${deliveryId}::uuid
        `,
        prisma.$executeRaw`
          UPDATE "PushSubscription"
          SET "lastDeliveredAt" = NOW(), "updatedAt" = NOW()
          WHERE "id" = ${sub.id}::uuid
        `,
      ]);
      sent += 1;
    } catch (error) {
      const statusCode = error?.statusCode;
      const safeError = `Push status ${statusCode || 'unknown'}: ${String(error?.message || 'Delivery failed').slice(0, 120)}`;

      if (statusCode === 404 || statusCode === 410) {
        await prisma.$executeRaw`
          DELETE FROM "PushSubscription"
          WHERE "id" = ${sub.id}::uuid
        `;
        expired += 1;
        return;
      }

      if (statusCode === 429 && options.retryOnRateLimit !== false) {
        await new Promise((r) => setTimeout(r, options.rateLimitDelayMs ?? 500));
        try {
          await sendPush(pushSubscription, payloadJson, reqOptions);
          await prisma.$executeRaw`
            UPDATE "NotificationDelivery"
            SET "status" = 'SENT'
            WHERE "id" = ${deliveryId}::uuid
          `;
          sent += 1;
          return;
        } catch {
          // Fall through to mark FAILED without deleting subscription
        }
      }

      await prisma.$executeRaw`
        UPDATE "NotificationDelivery"
        SET "status" = 'FAILED', "lastError" = ${safeError}
        WHERE "id" = ${deliveryId}::uuid
      `;
      failed += 1;
    }
  });

  return {
    notificationId: payload.notificationId,
    sent,
    expired,
    failed,
    deduplicated,
  };
}

let unsubscribeBallListener = null;
const inFlightDeliveries = new Set();

function formatInAppNotification(row, matchMeta = null) {
  return {
    id: row.id,
    userId: row.userId,
    matchId: row.matchId,
    matchTitle: row.matchTitle ?? matchMeta?.title ?? null,
    inningsId: row.inningsId,
    ballEventSeq: row.ballEventSeq,
    type: row.type,
    title: row.title,
    message: row.message,
    isRead: Boolean(row.isRead),
    readAt:
      row.readAt instanceof Date ? row.readAt.toISOString() : row.readAt ?? null,
    createdAt:
      row.createdAt instanceof Date
        ? row.createdAt.toISOString()
        : row.createdAt,
  };
}

export async function createInAppWicketNotifications(ballEvent, options = {}) {
  if (!ballEvent || !ballEvent.dismissalType) {
    return { skipped: true, reason: 'NOT_A_WICKET', createdCount: 0 };
  }

  const publish = options.publish ?? publishUserNotification;

  const [match, innings, dismissedMp] = await Promise.all([
    prisma.match.findUnique({
      where: { id: ballEvent.matchId },
      select: { id: true, title: true, teamA: true, teamB: true },
    }),
    prisma.innings.findUnique({
      where: { id: ballEvent.inningsId },
      select: {
        id: true,
        battingTeam: true,
        bowlingTeam: true,
        totalRuns: true,
        wickets: true,
      },
    }),
    ballEvent.dismissedPlayerId
      ? prisma.matchPlayer.findUnique({
          where: { id: ballEvent.dismissedPlayerId },
          select: { player: { select: { fullName: true } } },
        })
      : Promise.resolve(null),
  ]);

  if (!match || !innings) {
    return { skipped: true, reason: 'MATCH_OR_INNINGS_NOT_FOUND', createdCount: 0 };
  }

  const payload = buildWicketNotificationPayload({
    match,
    innings,
    ballEvent,
    dismissedPlayerName: dismissedMp?.player?.fullName ?? null,
  });

  // Initial audience policy: all registered authenticated users receive in-app wicket notifications
  // independently of browser Web Push subscriptions.
  let recipientIds = options.recipientUserIds;
  if (!Array.isArray(recipientIds)) {
    const users = await prisma.user.findMany({ select: { id: true } });
    recipientIds = users.map((u) => u.id);
  }

  if (recipientIds.length === 0) {
    return { createdCount: 0 };
  }

  const inserted = await prisma.$queryRaw`
    INSERT INTO "InAppNotification" (
      "id", "userId", "matchId", "inningsId", "ballEventSeq", "type", "title", "message", "isRead", "createdAt"
    )
    SELECT
      gen_random_uuid(),
      u."id",
      ${match.id}::uuid,
      ${innings.id}::uuid,
      ${ballEvent.seq}::int,
      'WICKET',
      ${payload.title},
      ${payload.body},
      false,
      NOW()
    FROM "User" u
    WHERE u."id" = ANY(${recipientIds}::uuid[])
    ON CONFLICT ("userId", "matchId", "inningsId", "ballEventSeq", "type") DO NOTHING
    RETURNING "id", "userId", "matchId", "inningsId", "ballEventSeq", "type", "title", "message", "isRead", "readAt", "createdAt"
  `;

  for (const row of inserted) {
    const formatted = formatInAppNotification(row, match);
    publish(row.userId, formatted);
  }

  return { createdCount: inserted.length };
}

export async function getInAppUnreadCount(userId) {
  const rows = await prisma.$queryRaw`
    SELECT COUNT(*)::int AS cnt
    FROM "InAppNotification"
    WHERE "userId" = ${userId}::uuid
      AND "isRead" = false
  `;
  return rows[0]?.cnt ?? 0;
}

export async function listInAppNotifications(
  userId,
  { cursor = null, limit = 10, unreadOnly = false } = {}
) {
  const take = Math.max(1, Math.min(Number(limit) || 10, 20));
  let cursorRow = null;

  if (cursor) {
    const found = await prisma.$queryRaw`
      SELECT "id", "createdAt"
      FROM "InAppNotification"
      WHERE "id" = ${cursor}::uuid
        AND "userId" = ${userId}::uuid
    `;
    if (!found[0]) {
      throw new AppError('Invalid pagination cursor', 400, 'INVALID_CURSOR');
    }
    cursorRow = found[0];
  }

  const rows = cursorRow
    ? await prisma.$queryRaw`
        SELECT n."id", n."userId", n."matchId", m."title" AS "matchTitle",
               n."inningsId", n."ballEventSeq", n."type", n."title", n."message",
               n."isRead", n."readAt", n."createdAt"
        FROM "InAppNotification" n
        JOIN "Match" m ON m."id" = n."matchId"
        WHERE n."userId" = ${userId}::uuid
          AND (${unreadOnly}::boolean = false OR n."isRead" = false)
          AND (
            n."createdAt" < ${cursorRow.createdAt}
            OR (n."createdAt" = ${cursorRow.createdAt} AND n."id" < ${cursorRow.id}::uuid)
          )
        ORDER BY n."createdAt" DESC, n."id" DESC
        LIMIT ${take + 1}
      `
    : await prisma.$queryRaw`
        SELECT n."id", n."userId", n."matchId", m."title" AS "matchTitle",
               n."inningsId", n."ballEventSeq", n."type", n."title", n."message",
               n."isRead", n."readAt", n."createdAt"
        FROM "InAppNotification" n
        JOIN "Match" m ON m."id" = n."matchId"
        WHERE n."userId" = ${userId}::uuid
          AND (${unreadOnly}::boolean = false OR n."isRead" = false)
        ORDER BY n."createdAt" DESC, n."id" DESC
        LIMIT ${take + 1}
      `;

  const hasMore = rows.length > take;
  const items = (hasMore ? rows.slice(0, take) : rows).map((r) =>
    formatInAppNotification(r)
  );
  const nextCursor =
    hasMore && items.length > 0 ? items[items.length - 1].id : null;
  const unreadCount = await getInAppUnreadCount(userId);

  return {
    notifications: items,
    nextCursor,
    hasMore,
    unreadCount,
  };
}

export async function markInAppNotificationRead(userId, notificationId) {
  const rows = await prisma.$queryRaw`
    UPDATE "InAppNotification"
    SET "isRead" = true,
        "readAt" = COALESCE("readAt", NOW())
    WHERE "id" = ${notificationId}::uuid
      AND "userId" = ${userId}::uuid
    RETURNING "id", "userId", "matchId", "inningsId", "ballEventSeq", "type", "title", "message", "isRead", "readAt", "createdAt"
  `;

  if (!rows[0]) {
    throw new AppError('Notification not found', 404, 'NOTIFICATION_NOT_FOUND');
  }

  const unreadCount = await getInAppUnreadCount(userId);
  return {
    notification: formatInAppNotification(rows[0]),
    unreadCount,
  };
}

export async function markAllInAppNotificationsRead(userId) {
  const updated = await prisma.$queryRaw`
    UPDATE "InAppNotification"
    SET "isRead" = true,
        "readAt" = COALESCE("readAt", NOW())
    WHERE "userId" = ${userId}::uuid
      AND "isRead" = false
    RETURNING "id"
  `;

  return {
    updatedCount: updated.length,
    unreadCount: 0,
  };
}

export async function deleteInAppNotification(userId, notificationId) {
  const deleted = await prisma.$queryRaw`
    DELETE FROM "InAppNotification"
    WHERE "id" = ${notificationId}::uuid
      AND "userId" = ${userId}::uuid
    RETURNING "id"
  `;

  if (!deleted[0]) {
    throw new AppError('Notification not found', 404, 'NOTIFICATION_NOT_FOUND');
  }

  const unreadCount = await getInAppUnreadCount(userId);
  return {
    deleted: true,
    unreadCount,
  };
}

export function startNotificationListener() {
  if (unsubscribeBallListener) {
    return;
  }

  const pushEnabled = isPushConfigured();
  if (!pushEnabled) {
    console.log('[Push] VAPID keys not configured; Web Push disabled (in-app notifications active)');
  } else {
    console.log('[Push] Wicket push notification listener started');
  }

  unsubscribeBallListener = subscribeToAllBallEvents((ballEvent) => {
    if (!ballEvent?.dismissalType) {
      return;
    }

    const inAppTask = createInAppWicketNotifications(ballEvent)
      .catch((error) => {
        console.error(`[InAppNotification] Creation error: ${error.message}`);
      })
      .finally(() => {
        inFlightDeliveries.delete(inAppTask);
      });
    inFlightDeliveries.add(inAppTask);

    if (pushEnabled) {
      const pushTask = deliverWicketNotification(ballEvent)
        .catch((error) => {
          console.error(`[Push] Delivery error: ${error.message}`);
        })
        .finally(() => {
          inFlightDeliveries.delete(pushTask);
        });
      inFlightDeliveries.add(pushTask);
    }
  });
}

export async function stopNotificationListener() {
  if (unsubscribeBallListener) {
    unsubscribeBallListener();
    unsubscribeBallListener = null;
  }
  if (inFlightDeliveries.size > 0) {
    await Promise.allSettled(Array.from(inFlightDeliveries));
  }
}
