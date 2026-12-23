import { ModerationStatus } from '@prisma/client';
import { prisma } from '../config/database.js';
import { env } from '../config/env.js';
import { publishChatMessage } from '../events/matchEventBus.js';
import { AppError } from '../utils/errors.js';
import { moderateChatMessage } from './moderation.service.js';

export const MAX_CHAT_MESSAGE_LENGTH = 500;

async function countRecentUserMessages(tx, userId, windowMs) {
  const cutoff = new Date(Date.now() - windowMs);
  return tx.chatMessage.count({
    where: {
      userId,
      createdAt: { gte: cutoff },
    },
  });
}

export async function sendChatMessage(
  { matchId, userId, text },
  options = {}
) {
  const rateLimitMax = options.rateLimitMax ?? env.CHAT_RATE_LIMIT_MAX;
  const rateLimitWindowMs =
    options.rateLimitWindowMs ?? env.CHAT_RATE_LIMIT_WINDOW_MS;
  const moderate = options.moderate ?? moderateChatMessage;

  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true },
  });
  if (!match) {
    throw new AppError('Match not found', 404, 'MATCH_NOT_FOUND');
  }

  // Fast pre-check before calling the external AI moderation provider.
  const preCount = await countRecentUserMessages(
    prisma,
    userId,
    rateLimitWindowMs
  );
  if (preCount >= rateLimitMax) {
    throw new AppError(
      'Too many messages. Maximum 5 messages every 10 seconds.',
      429,
      'CHAT_RATE_LIMITED'
    );
  }

  const moderationResult = await moderate(text);
  const status = moderationResult.approved
    ? ModerationStatus.APPROVED
    : moderationResult.status === ModerationStatus.REMOVED
    ? ModerationStatus.REMOVED
    : ModerationStatus.FLAGGED;

  const saved = await prisma.$transaction(
    async (tx) => {
      // Lock the user row so concurrent requests cannot bypass the sliding-window limit.
      const lockedUsers = await tx.$queryRaw`
        SELECT "id", "name"
        FROM "User"
        WHERE "id" = ${userId}::uuid
        FOR UPDATE
      `;
      const user = lockedUsers[0];
      if (!user) {
        throw new AppError('Authentication required', 401, 'UNAUTHORIZED');
      }

      const recentCount = await countRecentUserMessages(
        tx,
        userId,
        rateLimitWindowMs
      );
      if (recentCount >= rateLimitMax) {
        throw new AppError(
          'Too many messages. Maximum 5 messages every 10 seconds.',
          429,
          'CHAT_RATE_LIMITED'
        );
      }

      const created = await tx.chatMessage.create({
        data: {
          userId,
          matchId,
          text,
          moderationStatus: status,
        },
        select: {
          id: true,
          matchId: true,
          userId: true,
          text: true,
          moderationStatus: true,
          createdAt: true,
        },
      });

      return {
        ...created,
        senderName: user.name,
      };
    },
    { maxWait: 10000, timeout: 15000 }
  );

  if (saved.moderationStatus !== ModerationStatus.APPROVED) {
    throw new AppError(
      'Message blocked by moderation policy',
      422,
      'MODERATION_BLOCKED'
    );
  }

  const payload = {
    id: saved.id,
    matchId: saved.matchId,
    senderId: saved.userId,
    senderName: saved.senderName,
    text: saved.text,
    createdAt:
      saved.createdAt instanceof Date
        ? saved.createdAt.toISOString()
        : saved.createdAt,
  };

  try {
    publishChatMessage(payload);
  } catch (error) {
    console.error(`[Chat] Failed to publish message: ${error.message}`);
  }

  return payload;
}

export async function getMatchChatMessages(
  matchId,
  { before = null, limit = 50 } = {}
) {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true },
  });
  if (!match) {
    throw new AppError('Match not found', 404, 'MATCH_NOT_FOUND');
  }

  let beforeCursor = null;
  if (before) {
    const cursorRow = await prisma.chatMessage.findUnique({
      where: { id: before },
      select: { id: true, matchId: true, createdAt: true },
    });
    if (!cursorRow || cursorRow.matchId !== matchId) {
      throw new AppError('Invalid pagination cursor', 400, 'INVALID_CURSOR');
    }
    beforeCursor = cursorRow;
  }

  const rows = await prisma.chatMessage.findMany({
    where: {
      matchId,
      moderationStatus: ModerationStatus.APPROVED,
      ...(beforeCursor
        ? {
            OR: [
              { createdAt: { lt: beforeCursor.createdAt } },
              {
                AND: [
                  { createdAt: beforeCursor.createdAt },
                  { id: { lt: beforeCursor.id } },
                ],
              },
            ],
          }
        : {}),
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: limit + 1,
    select: {
      id: true,
      matchId: true,
      userId: true,
      text: true,
      createdAt: true,
      user: {
        select: {
          name: true,
        },
      },
    },
  });

  const hasMore = rows.length > limit;
  const trimmed = hasMore ? rows.slice(0, limit) : rows;
  const ordered = trimmed.reverse();
  const nextBefore = ordered.length > 0 ? ordered[0].id : null;

  return {
    matchId,
    messages: ordered.map((row) => ({
      id: row.id,
      matchId: row.matchId,
      senderId: row.userId,
      senderName: row.user.name,
      text: row.text,
      createdAt:
        row.createdAt instanceof Date
          ? row.createdAt.toISOString()
          : row.createdAt,
    })),
    pagination: {
      limit,
      hasMore,
      nextBefore,
    },
  };
}
