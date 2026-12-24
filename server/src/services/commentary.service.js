import crypto from 'node:crypto';
import { CommentaryStatus } from '@prisma/client';
import { prisma } from '../config/database.js';
import { env } from '../config/env.js';
import { publishCommentaryReady } from '../events/matchEventBus.js';
import { AppError } from '../utils/errors.js';
import { generateAiText } from './aiClient.service.js';

const COMMENTARY_SYSTEM_PROMPT = `You are a concise cricket ball-by-ball commentator.
Write exactly ONE short, vivid sentence describing ONLY this single delivery from the JSON facts provided.
Strict rules:
- Use ONLY the facts in the JSON.
- NEVER invent player names, match totals, run rates, or over summaries.
- If a player name is null, refer to "the batter" or "the bowler".
- If wideRuns > 0, identify it as a wide extra.
- If noBallRuns > 0, identify it as a no-ball (never call it a legal delivery).
- If dismissalType is present, mention the actual dismissal type.
- Output plain text only (max 220 characters).`;

export function buildBallCommentaryInput(ball) {
  return {
    batterRuns: ball.batterRuns,
    wideRuns: ball.wideRuns,
    noBallRuns: ball.noBallRuns,
    byeRuns: ball.byeRuns,
    legByeRuns: ball.legByeRuns,
    penaltyRuns: ball.penaltyRuns,
    totalRuns: ball.totalRuns,
    isLegal: ball.isLegal,
    dismissalType: ball.dismissalType,
    strikerName: ball.striker?.player?.fullName ?? null,
    nonStrikerName: ball.nonStriker?.player?.fullName ?? null,
    bowlerName: ball.bowler?.player?.fullName ?? null,
    fielderName: ball.fielder?.player?.fullName ?? null,
    dismissedPlayerName: ball.dismissedPlayer?.player?.fullName ?? null,
  };
}

export function validateGeneratedCommentary(rawText, ballInput) {
  if (typeof rawText !== 'string') {
    throw new AppError('Invalid commentary response', 502, 'INVALID_COMMENTARY');
  }

  const cleaned = rawText.replace(/\s+/g, ' ').trim();
  if (!cleaned || cleaned.length > 280) {
    throw new AppError(
      'Commentary response out of bounds',
      502,
      'INVALID_COMMENTARY'
    );
  }

  if (ballInput.noBallRuns > 0 && /\blegal delivery\b/i.test(cleaned)) {
    throw new AppError(
      'Commentary contradicted no-ball legality',
      502,
      'INVALID_COMMENTARY'
    );
  }

  return cleaned;
}

export async function ensurePendingCommentary(ballEventId) {
  const id = crypto.randomUUID();
  await prisma.$executeRaw`
    INSERT INTO "Commentary" ("id", "ballEventId", "status", "attempts", "nextAttemptAt", "createdAt", "updatedAt")
    VALUES (${id}::uuid, ${ballEventId}::uuid, 'PENDING'::"CommentaryStatus", 0, DATE_TRUNC('milliseconds', NOW()), NOW(), NOW())
    ON CONFLICT ("ballEventId") DO NOTHING
  `;
}

export async function claimCommentaryJob(ballEventId, leaseMs = 15000) {
  const leaseUntil = new Date(Date.now() + leaseMs);
  const rows = await prisma.$queryRaw`
    UPDATE "Commentary"
    SET "attempts" = "attempts" + 1,
        "nextAttemptAt" = ${leaseUntil},
        "updatedAt" = NOW()
    WHERE "ballEventId" = ${ballEventId}::uuid
      AND "status" = 'PENDING'::"CommentaryStatus"
      AND "nextAttemptAt" <= NOW()
    RETURNING "id", "ballEventId", "attempts"
  `;
  return rows[0] || null;
}

export async function processCommentaryJob(ballEventId, options = {}) {
  const maxAttempts = options.maxAttempts ?? env.COMMENTARY_MAX_ATTEMPTS;
  const retryBaseMs = options.retryBaseMs ?? env.COMMENTARY_RETRY_BASE_MS;
  const timeoutMs = options.timeoutMs ?? env.AI_MODERATION_TIMEOUT_MS;
  const generateText = options.generateText ?? generateAiText;
  const publish = options.publish ?? publishCommentaryReady;

  await ensurePendingCommentary(ballEventId);

  const claimed = await claimCommentaryJob(ballEventId, timeoutMs + 5000);
  if (!claimed) {
    return { status: 'SKIPPED' };
  }

  const ball = await prisma.ballEvent.findUnique({
    where: { id: ballEventId },
    select: {
      id: true,
      matchId: true,
      inningsId: true,
      seq: true,
      batterRuns: true,
      wideRuns: true,
      noBallRuns: true,
      byeRuns: true,
      legByeRuns: true,
      penaltyRuns: true,
      totalRuns: true,
      isLegal: true,
      dismissalType: true,
      striker: { select: { player: { select: { fullName: true } } } },
      nonStriker: { select: { player: { select: { fullName: true } } } },
      bowler: { select: { player: { select: { fullName: true } } } },
      fielder: { select: { player: { select: { fullName: true } } } },
      dismissedPlayer: { select: { player: { select: { fullName: true } } } },
    },
  });

  if (!ball) {
    await prisma.$executeRaw`
      UPDATE "Commentary"
      SET "status" = 'FAILED'::"CommentaryStatus",
          "lastError" = 'BallEvent not found',
          "updatedAt" = NOW()
      WHERE "id" = ${claimed.id}::uuid
    `;
    return { status: CommentaryStatus.FAILED };
  }

  const aiInput = buildBallCommentaryInput(ball);

  try {
    const raw = await generateText(
      {
        systemPrompt: COMMENTARY_SYSTEM_PROMPT,
        userPrompt: JSON.stringify(aiInput),
        temperature: 0.3,
        maxTokens: 512,
      },
      options.aiOptions
    );

    const validatedText = validateGeneratedCommentary(raw, aiInput);

    const updated = await prisma.$queryRaw`
      UPDATE "Commentary"
      SET "text" = ${validatedText},
          "status" = 'COMPLETED'::"CommentaryStatus",
          "lastError" = NULL,
          "updatedAt" = NOW()
      WHERE "id" = ${claimed.id}::uuid
        AND "status" = 'PENDING'::"CommentaryStatus"
      RETURNING "id", "ballEventId", "text", "status"
    `;

    const saved = updated[0];
    if (saved) {
      publish({
        matchId: ball.matchId,
        ballEventId: ball.id,
        seq: ball.seq,
        text: saved.text,
        status: saved.status,
      });
      return { status: CommentaryStatus.COMPLETED, text: saved.text };
    }

    return { status: 'SKIPPED' };
  } catch (error) {
    const safeError = String(error?.message || 'Generation failed').slice(0, 200);
    const shouldFailPermanently = claimed.attempts >= maxAttempts;

    if (shouldFailPermanently) {
      await prisma.$executeRaw`
        UPDATE "Commentary"
        SET "status" = 'FAILED'::"CommentaryStatus",
            "lastError" = ${safeError},
            "updatedAt" = NOW()
        WHERE "id" = ${claimed.id}::uuid
          AND "status" = 'PENDING'::"CommentaryStatus"
      `;
      publish({
        matchId: ball.matchId,
        ballEventId: ball.id,
        seq: ball.seq,
        text: null,
        status: CommentaryStatus.FAILED,
      });
      return { status: CommentaryStatus.FAILED, error: safeError };
    }

    const backoffMs = retryBaseMs * 2 ** Math.max(0, claimed.attempts - 1);
    const nextAttemptAt = new Date(Date.now() + backoffMs);
    await prisma.$executeRaw`
      UPDATE "Commentary"
      SET "nextAttemptAt" = NOW() + (${backoffMs} * INTERVAL '1 millisecond'),
          "lastError" = ${safeError},
          "updatedAt" = NOW()
      WHERE "id" = ${claimed.id}::uuid
        AND "status" = 'PENDING'::"CommentaryStatus"
    `;

    return { status: CommentaryStatus.PENDING, nextAttemptAt, retryInMs: backoffMs };
  }
}

export function createCommentaryWorker(options = {}) {
  const concurrency = options.concurrency ?? env.COMMENTARY_CONCURRENCY;
  const queueCapacity = options.queueCapacity ?? env.COMMENTARY_QUEUE_CAPACITY;
  const processJob =
    options.processJob ?? ((id) => processCommentaryJob(id, options));

  const queue = [];
  const queuedIds = new Set();
  const inFlight = new Set();
  const retryTimers = new Set();
  let stopped = false;
  let sweepTimer = null;

  function drain() {
    if (stopped) {
      return;
    }

    while (inFlight.size < concurrency && queue.length > 0) {
      const ballEventId = queue.shift();
      queuedIds.delete(ballEventId);

      const task = Promise.resolve()
        .then(() => processJob(ballEventId))
        .then((res) => {
          if (!stopped && res?.status === CommentaryStatus.PENDING && res.retryInMs) {
            const t = setTimeout(() => {
              retryTimers.delete(t);
              enqueue(ballEventId);
            }, res.retryInMs);
            t.unref?.();
            retryTimers.add(t);
          }
        })
        .catch((error) => {
          console.error(`[Commentary] Worker job error: ${error.message}`);
        })
        .finally(() => {
          inFlight.delete(task);
          drain();
        });

      inFlight.add(task);
    }
  }

  function enqueue(ballEventId, { priority = 'normal' } = {}) {
    if (stopped || !ballEventId || queuedIds.has(ballEventId)) {
      return false;
    }
    if (queue.length >= queueCapacity) {
      if (priority !== 'high') {
        return false;
      }
      // Preempt oldest normal backfill item so live balls always have priority.
      const dropped = queue.pop();
      if (dropped) {
        queuedIds.delete(dropped);
      }
    }
    queuedIds.add(ballEventId);
    if (priority === 'high') {
      queue.unshift(ballEventId);
    } else {
      queue.push(ballEventId);
    }
    setImmediate(drain);
    return true;
  }

  async function recoverPending(limit = queueCapacity) {
    if (stopped) {
      return 0;
    }

    const pendingRows = await prisma.$queryRaw`
      SELECT "ballEventId"
      FROM "Commentary"
      WHERE "status" = 'PENDING'::"CommentaryStatus"
        AND "nextAttemptAt" <= NOW()
      ORDER BY "createdAt" DESC
      LIMIT ${limit}
    `;

    let count = 0;
    for (const row of pendingRows) {
      if (enqueue(row.ballEventId)) {
        count += 1;
      }
    }

    const remainingCapacity = Math.max(0, limit - count);
    if (remainingCapacity > 0) {
      const inserted = await prisma.$queryRaw`
        INSERT INTO "Commentary" ("id", "ballEventId", "status", "attempts", "nextAttemptAt", "createdAt", "updatedAt")
        SELECT gen_random_uuid(), b."id", 'PENDING'::"CommentaryStatus", 0, DATE_TRUNC('milliseconds', NOW()), NOW(), NOW()
        FROM "BallEvent" b
        LEFT JOIN "Commentary" c ON c."ballEventId" = b."id"
        WHERE c."id" IS NULL
        ORDER BY b."createdAt" DESC
        LIMIT ${remainingCapacity}
        ON CONFLICT ("ballEventId") DO NOTHING
        RETURNING "ballEventId"
      `;

      for (const row of inserted) {
        if (enqueue(row.ballEventId)) {
          count += 1;
        }
      }
    }

    return count;
  }

  function start() {
    stopped = false;
    recoverPending().catch((error) => {
      console.error(`[Commentary] Recovery failed: ${error.message}`);
    });

    if (!sweepTimer) {
      sweepTimer = setInterval(() => {
        recoverPending().catch(() => {});
      }, 5000);
      sweepTimer.unref?.();
    }
  }

  async function stop() {
    stopped = true;
    if (sweepTimer) {
      clearInterval(sweepTimer);
      sweepTimer = null;
    }
    for (const timer of retryTimers) {
      clearTimeout(timer);
    }
    retryTimers.clear();
    queue.length = 0;
    queuedIds.clear();
    if (inFlight.size > 0) {
      await Promise.allSettled(Array.from(inFlight));
    }
  }

  return {
    enqueue,
    recoverPending,
    start,
    stop,
    getStats: () => ({
      queued: queue.length,
      inFlight: inFlight.size,
      stopped,
    }),
  };
}

let defaultWorker = null;

export function getCommentaryWorker() {
  if (!defaultWorker) {
    defaultWorker = createCommentaryWorker();
  }
  return defaultWorker;
}

export function startCommentaryWorker() {
  if (!env.COMMENTARY_ENABLED) {
    return;
  }
  getCommentaryWorker().start();
}

export async function stopCommentaryWorker() {
  if (!defaultWorker) {
    return;
  }
  await defaultWorker.stop();
  defaultWorker = null;
}

export function scheduleBallCommentary(ballEvent) {
  if (!env.COMMENTARY_ENABLED || !ballEvent?.id) {
    return;
  }
  setImmediate(() => {
    ensurePendingCommentary(ballEvent.id)
      .then(() => {
        getCommentaryWorker().enqueue(ballEvent.id, { priority: 'high' });
      })
      .catch((error) => {
        console.error(`[Commentary] Schedule failed: ${error.message}`);
      });
  });
}

const PERMANENT_ERROR_PATTERNS = [
  /BallEvent not found/i,
  /contradicted/i,
  /out of bounds/i,
  /Invalid commentary/i,
  /\(HTTP 400\)/i,
  /\(HTTP 401\)/i,
  /\(HTTP 403\)/i,
  /\(HTTP 404\)/i,
];

export function isRetryableCommentaryError(lastError) {
  if (!lastError || typeof lastError !== 'string') {
    return true;
  }
  return !PERMANENT_ERROR_PATTERNS.some((pattern) => pattern.test(lastError));
}

export async function backfillMatchCommentary(matchId, options = {}) {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true },
  });
  if (!match) {
    throw new AppError('Match not found', 404, 'MATCH_NOT_FOUND');
  }

  const batchSize = Math.max(1, Math.min(options.batchSize ?? 25, 100));
  const retryFailed = options.retryFailed ?? true;
  const processInline = options.processInline ?? false;
  const delayBetweenMs = options.delayBetweenMs ?? 0;

  let discoveredMissing = 0;
  let eligibleFailedRequeued = 0;
  let permanentFailedSkipped = 0;
  let queued = 0;
  let completed = 0;
  let failed = 0;

  // Step 1: Discover historical BallEvents without Commentary rows in paginated batches.
  let seqCursor = 0;
  while (true) {
    const missingBatch = await prisma.$queryRaw`
      SELECT b."id", b."seq"
      FROM "BallEvent" b
      LEFT JOIN "Commentary" c ON c."ballEventId" = b."id"
      WHERE b."matchId" = ${matchId}::uuid
        AND b."seq" > ${seqCursor}
        AND c."id" IS NULL
      ORDER BY b."seq" ASC
      LIMIT ${batchSize}
    `;

    if (missingBatch.length === 0) {
      break;
    }

    const ids = missingBatch.map((b) => b.id);
    const inserted = await prisma.$queryRaw`
      INSERT INTO "Commentary" ("id", "ballEventId", "status", "attempts", "nextAttemptAt", "createdAt", "updatedAt")
      SELECT gen_random_uuid(), b."id", 'PENDING'::"CommentaryStatus", 0, DATE_TRUNC('milliseconds', NOW()), NOW(), NOW()
      FROM "BallEvent" b
      WHERE b."id" = ANY(${ids}::uuid[])
      ON CONFLICT ("ballEventId") DO NOTHING
      RETURNING "ballEventId"
    `;
    discoveredMissing += inserted.length;
    seqCursor = missingBatch[missingBatch.length - 1].seq;
  }

  // Step 2: Requeue eligible transient FAILED records (never overwriting COMPLETED).
  if (retryFailed) {
    let failedSeqCursor = 0;
    while (true) {
      const failedBatch = await prisma.$queryRaw`
        SELECT c."id", c."lastError", b."seq"
        FROM "Commentary" c
        JOIN "BallEvent" b ON b."id" = c."ballEventId"
        WHERE b."matchId" = ${matchId}::uuid
          AND b."seq" > ${failedSeqCursor}
          AND c."status" = 'FAILED'::"CommentaryStatus"
        ORDER BY b."seq" ASC
        LIMIT ${batchSize}
      `;

      if (failedBatch.length === 0) {
        break;
      }

      const eligibleIds = [];
      for (const row of failedBatch) {
        if (isRetryableCommentaryError(row.lastError)) {
          eligibleIds.push(row.id);
        } else {
          permanentFailedSkipped += 1;
        }
      }

      if (eligibleIds.length > 0) {
        const resetRows = await prisma.$queryRaw`
          UPDATE "Commentary"
          SET "status" = 'PENDING'::"CommentaryStatus",
              "attempts" = 0,
              "nextAttemptAt" = DATE_TRUNC('milliseconds', NOW()),
              "lastError" = NULL,
              "updatedAt" = NOW()
          WHERE "id" = ANY(${eligibleIds}::uuid[])
            AND "status" = 'FAILED'::"CommentaryStatus"
          RETURNING "id"
        `;
        eligibleFailedRequeued += resetRows.length;
      }

      failedSeqCursor = failedBatch[failedBatch.length - 1].seq;
    }
  }

  // Step 3: Enqueue (or process inline) PENDING rows for this match in paginated batches.
  const worker = options.worker ?? getCommentaryWorker();
  if (!processInline && options.startWorker !== false && env.COMMENTARY_ENABLED) {
    worker.start();
  }

  let pendingSeqCursor = 0;
  while (true) {
    const pendingBatch = await prisma.$queryRaw`
      SELECT b."id" AS "ballEventId", b."seq"
      FROM "BallEvent" b
      JOIN "Commentary" c ON c."ballEventId" = b."id"
      WHERE b."matchId" = ${matchId}::uuid
        AND b."seq" > ${pendingSeqCursor}
        AND c."status" = 'PENDING'::"CommentaryStatus"
      ORDER BY b."seq" ASC
      LIMIT ${batchSize}
    `;

    if (pendingBatch.length === 0) {
      break;
    }

    for (const row of pendingBatch) {
      if (processInline) {
        const res = await processCommentaryJob(row.ballEventId, options);
        if (res?.status === CommentaryStatus.COMPLETED) {
          completed += 1;
        } else if (res?.status === CommentaryStatus.FAILED) {
          failed += 1;
        }
        if (delayBetweenMs > 0) {
          await new Promise((r) => setTimeout(r, delayBetweenMs));
        }
      } else if (worker.enqueue(row.ballEventId, { priority: 'normal' })) {
        queued += 1;
      }
    }

    pendingSeqCursor = pendingBatch[pendingBatch.length - 1].seq;
  }

  return {
    matchId,
    discoveredMissing,
    eligibleFailedRequeued,
    permanentFailedSkipped,
    queued,
    completed,
    failed,
  };
}

export async function getMatchCommentary(
  matchId,
  { since = 0, before = null, limit = 100 } = {}
) {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true },
  });
  if (!match) {
    throw new AppError('Match not found', 404, 'MATCH_NOT_FOUND');
  }

  const selectFields = {
    id: true,
    matchId: true,
    inningsId: true,
    seq: true,
    overNumber: true,
    ballNumber: true,
    createdAt: true,
    commentary: {
      select: {
        id: true,
        text: true,
        status: true,
        createdAt: true,
      },
    },
  };

  let rows;
  let hasMore;

  if (before !== null) {
    const raw = await prisma.ballEvent.findMany({
      where: { matchId, seq: { lt: before } },
      orderBy: { seq: 'desc' },
      take: limit + 1,
      select: selectFields,
    });
    hasMore = raw.length > limit;
    rows = (hasMore ? raw.slice(0, limit) : raw).reverse();
  } else {
    const raw = await prisma.ballEvent.findMany({
      where: { matchId, seq: { gt: since } },
      orderBy: { seq: 'asc' },
      take: limit + 1,
      select: selectFields,
    });
    hasMore = raw.length > limit;
    rows = hasMore ? raw.slice(0, limit) : raw;
  }

  const items = rows.map((row) => ({
    commentaryId: row.commentary?.id ?? null,
    ballEventId: row.id,
    matchId: row.matchId,
    inningsId: row.inningsId,
    seq: row.seq,
    overNumber: row.overNumber,
    ballNumber: row.ballNumber,
    text: row.commentary?.text ?? null,
    status:
      row.commentary?.status ??
      (env.COMMENTARY_ENABLED ? CommentaryStatus.PENDING : CommentaryStatus.FAILED),
    createdAt:
      (row.commentary?.createdAt ?? row.createdAt) instanceof Date
        ? (row.commentary?.createdAt ?? row.createdAt).toISOString()
        : row.commentary?.createdAt ?? row.createdAt,
  }));

  const nextSince = items.length > 0 ? items[items.length - 1].seq : since;
  const nextBefore = items.length > 0 ? items[0].seq : before;

  return {
    matchId,
    items,
    pagination: {
      limit,
      hasMore,
      ...(before !== null ? { nextBefore } : { nextSince }),
    },
  };
}
