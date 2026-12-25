import crypto from 'node:crypto';
import { prisma } from '../config/database.js';
import { env } from '../config/env.js';
import { publishInningsSummaryReady } from '../events/matchEventBus.js';
import { AppError } from '../utils/errors.js';
import { generateAiText } from './aiClient.service.js';
import {
  computeOverSummaries,
  getMatchScorecard,
} from './scorecard.service.js';

export const SUMMARY_STATUS = {
  PENDING: 'PENDING',
  PROCESSING: 'PROCESSING',
  COMPLETED: 'COMPLETED',
  FAILED: 'FAILED',
};

const MAX_LEGAL_BALLS_PER_INNINGS = 120;
const MAX_WICKETS_PER_INNINGS = 10;

const PERMANENT_VALIDATION_CODES = new Set([
  'INNINGS_NOT_FOUND',
  'INNINGS_NOT_COMPLETED',
  'INVALID_SUMMARY_JSON',
  'INVALID_SUMMARY_STRUCTURE',
  'HALLUCINATED_SUMMARY',
]);

const SUMMARY_SYSTEM_PROMPT = `You are a cricket analyst generating an AI-powered innings summary for Krikbuzz Live.
Generate EXACTLY THREE important highlights from the provided verified innings JSON data.

Strict rules:
1. Use ONLY the statistics, player names, partnerships, overs, and events present in the JSON.
2. NEVER invent player names, scores, wickets, boundaries, partnerships, bowling figures, or turning points.
3. If hasMissingPlayerData is true, do not fabricate player names for events that lack player identities.
4. Do not repeat the same insight across multiple highlights; prefer distinct cricket insights (batting momentum, key individual/partnership contributions, bowling/wicket breakthroughs).
5. Return ONLY valid JSON matching this exact schema (no markdown fences, no extra keys):
{
  "highlights": [
    { "title": "Short title", "description": "Concise 1-2 sentence explanation." },
    { "title": "Short title", "description": "Concise 1-2 sentence explanation." },
    { "title": "Short title", "description": "Concise 1-2 sentence explanation." }
  ]
}`;

export function isInningsCompletedRecord(innings) {
  if (!innings) return false;
  return (
    innings.wickets >= MAX_WICKETS_PER_INNINGS ||
    innings.legalBalls >= MAX_LEGAL_BALLS_PER_INNINGS
  );
}

export async function aggregateInningsSummaryInput(matchId, inningsId) {
  const scorecard = await getMatchScorecard(matchId);
  const innings = scorecard.innings.find((i) => i.id === inningsId);

  if (!innings) {
    throw new AppError(
      'Innings not found for the specified match',
      404,
      'INNINGS_NOT_FOUND'
    );
  }

  if (!isInningsCompletedRecord(innings)) {
    throw new AppError(
      'Innings is not yet completed',
      409,
      'INNINGS_NOT_COMPLETED'
    );
  }

  const balls = await prisma.ballEvent.findMany({
    where: { matchId, inningsId },
    orderBy: { seq: 'asc' },
    select: {
      seq: true,
      overNumber: true,
      ballNumber: true,
      batterRuns: true,
      wideRuns: true,
      noBallRuns: true,
      byeRuns: true,
      legByeRuns: true,
      penaltyRuns: true,
      totalRuns: true,
      isLegal: true,
      dismissalType: true,
      strikerId: true,
      nonStrikerId: true,
      bowlerId: true,
      dismissedPlayerId: true,
    },
  });

  const overPatterns = computeOverSummaries(balls).map((o) => ({
    overNumber: o.overNumber,
    overDisplay: o.overDisplay,
    runs: o.runs,
    wickets: o.wickets,
    extras: o.extras,
    legalBalls: o.legalBalls,
  }));

  const batted = (innings.batting || [])
    .filter((b) => !b.didNotBat)
    .map((b) => ({
      fullName: b.fullName,
      runs: b.runs,
      ballsFaced: b.ballsFaced,
      fours: b.fours,
      sixes: b.sixes,
      strikeRate: b.strikeRate,
      isOut: b.isOut,
      notOut: b.notOut,
      dismissalType: b.dismissal?.type ?? null,
    }));

  const bowling = (innings.bowling || []).map((b) => ({
    fullName: b.fullName,
    overs: b.overs,
    maidens: b.maidens,
    runsConceded: b.runsConceded,
    wickets: b.wickets,
    wides: b.wides,
    noBalls: b.noBalls,
    economyRate: b.economyRate,
  }));

  const highestScorer =
    batted.length > 0
      ? [...batted].sort((a, b) => b.runs - a.runs || a.ballsFaced - b.ballsFaced)[0]
      : null;

  const bestBowler =
    bowling.length > 0
      ? [...bowling].sort(
          (a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded
        )[0]
      : null;

  const runRate =
    innings.legalBalls > 0
      ? Number(((innings.totalRuns * 6) / innings.legalBalls).toFixed(2))
      : 0;

  const hasMissingPlayerData = balls.some(
    (b) => !b.strikerId || !b.bowlerId
  );

  return {
    overview: {
      matchTitle: scorecard.match.title,
      inningsNumber: innings.inningsNumber,
      battingTeam: innings.battingTeam,
      bowlingTeam: innings.bowlingTeam,
      totalRuns: innings.totalRuns,
      wickets: innings.wickets,
      overs: innings.overs,
      legalBalls: innings.legalBalls,
      runRate,
      extras: innings.extras,
      hasMissingPlayerData,
    },
    batting: batted,
    bowling,
    topPerformers: {
      highestScorer,
      bestBowler,
    },
    fallOfWickets: (innings.fallOfWickets || []).map((f) => ({
      wicketNumber: f.wicketNumber,
      score: f.score,
      over: f.over,
      dismissalType: f.dismissalType,
      dismissedPlayer: f.dismissedPlayer?.fullName ?? null,
      bowler: f.bowler?.fullName ?? null,
    })),
    partnerships: (innings.partnerships || []).map((p) => ({
      wicketNumber: p.wicketNumber,
      batter1: p.batter1?.fullName ?? null,
      batter2: p.batter2?.fullName ?? null,
      runs: p.runs,
      balls: p.balls,
    })),
    overPatterns,
    knownPlayerNames: [
      ...(innings.batting || []).map((b) => b.fullName),
      ...(innings.bowling || []).map((b) => b.fullName),
    ].filter(Boolean),
  };
}

function extractNumbers(text) {
  return (String(text).match(/\d+(?:\.\d+)?/g) || []).map((n) => Number(n));
}

export function validateInningsSummaryResponse(rawText, aggregatedInput) {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    throw new AppError(
      'AI returned an empty innings summary',
      502,
      'INVALID_SUMMARY_JSON'
    );
  }

  let cleaned = rawText.trim();
  const fenceMatch = cleaned.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenceMatch) {
    cleaned = fenceMatch[1].trim();
  }

  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    throw new AppError(
      'AI innings summary is not valid JSON',
      502,
      'INVALID_SUMMARY_JSON'
    );
  }

  if (
    !parsed ||
    typeof parsed !== 'object' ||
    !Array.isArray(parsed.highlights) ||
    parsed.highlights.length !== 3
  ) {
    throw new AppError(
      'AI innings summary must contain exactly 3 highlights',
      502,
      'INVALID_SUMMARY_STRUCTURE'
    );
  }

  const seenTitles = new Set();
  const allowedNumbers = new Set(extractNumbers(JSON.stringify(aggregatedInput)));
  // Allow small structural cricket numbers (1-6 runs/wickets/overs, 10 wickets, 20 overs, 100/120 balls)
  for (const base of [0, 1, 2, 3, 4, 5, 6, 10, 20]) {
    allowedNumbers.add(base);
  }

  const knownNamesLower = new Set(
    (aggregatedInput.knownPlayerNames || []).map((n) => n.toLowerCase())
  );
  const teamNamesLower = new Set([
    String(aggregatedInput.overview?.battingTeam || '').toLowerCase(),
    String(aggregatedInput.overview?.bowlingTeam || '').toLowerCase(),
  ]);

  const validatedHighlights = parsed.highlights.map((item) => {
    if (!item || typeof item !== 'object') {
      throw new AppError(
        'Highlight entry must be an object',
        502,
        'INVALID_SUMMARY_STRUCTURE'
      );
    }

    const title = String(item.title || '').replace(/\s+/g, ' ').trim();
    const description = String(item.description || '')
      .replace(/\s+/g, ' ')
      .trim();

    if (title.length < 3 || title.length > 90) {
      throw new AppError(
        'Highlight title length is out of bounds',
        502,
        'INVALID_SUMMARY_STRUCTURE'
      );
    }

    if (description.length < 15 || description.length > 350) {
      throw new AppError(
        'Highlight description length is out of bounds',
        502,
        'INVALID_SUMMARY_STRUCTURE'
      );
    }

    const titleKey = title.toLowerCase();
    if (seenTitles.has(titleKey)) {
      throw new AppError(
        'Duplicate highlight titles are not allowed',
        502,
        'INVALID_SUMMARY_STRUCTURE'
      );
    }
    seenTitles.add(titleKey);

    const combinedText = `${title} ${description}`;
    const numbersInHighlight = extractNumbers(combinedText);
    for (const num of numbersInHighlight) {
      if (!allowedNumbers.has(num)) {
        throw new AppError(
          `Highlight contains unsupported numeric claim: ${num}`,
          502,
          'HALLUCINATED_SUMMARY'
        );
      }
    }

    // Check multi-word capitalized names in description (e.g. "Virat Kohli")
    const nameMatches = description.match(/\b[A-Z][a-z]{2,}\s+[A-Z][a-z]{2,}\b/g) || [];
    for (const candidateName of nameMatches) {
      const lower = candidateName.toLowerCase();
      if (
        !knownNamesLower.has(lower) &&
        !teamNamesLower.has(lower) &&
        !/^(Powerplay|Death Overs|Middle Overs|First Innings|Second Innings|Run Rate|Strike Rate|Economy Rate|Fall Of)$/i.test(
          candidateName
        )
      ) {
        throw new AppError(
          `Highlight references unknown player name: ${candidateName}`,
          502,
          'HALLUCINATED_SUMMARY'
        );
      }
    }

    return { title, description };
  });

  return { highlights: validatedHighlights };
}

export async function ensurePendingInningsSummary(matchId, inningsId) {
  const innings = await prisma.innings.findUnique({
    where: { id: inningsId },
    select: { id: true, matchId: true, wickets: true, legalBalls: true },
  });

  if (!innings || innings.matchId !== matchId) {
    throw new AppError('Innings not found', 404, 'INNINGS_NOT_FOUND');
  }
  if (!isInningsCompletedRecord(innings)) {
    throw new AppError(
      'Innings is not yet completed',
      409,
      'INNINGS_NOT_COMPLETED'
    );
  }

  const id = crypto.randomUUID();
  await prisma.$executeRaw`
    INSERT INTO "InningsSummary" ("id", "matchId", "inningsId", "status", "attempts", "nextAttemptAt", "createdAt", "updatedAt")
    VALUES (${id}::uuid, ${matchId}::uuid, ${inningsId}::uuid, 'PENDING'::"InningsSummaryStatus", 0, DATE_TRUNC('milliseconds', NOW()), NOW(), NOW())
    ON CONFLICT DO NOTHING
  `;
}

export async function claimInningsSummaryJob(inningsId, leaseMs = 25000) {
  const rows = await prisma.$queryRaw`
    UPDATE "InningsSummary"
    SET "status" = 'PROCESSING'::"InningsSummaryStatus",
        "attempts" = "attempts" + 1,
        "nextAttemptAt" = NOW() + (${leaseMs} * INTERVAL '1 millisecond'),
        "updatedAt" = NOW()
    WHERE "inningsId" = ${inningsId}::uuid
      AND (
        ("status" = 'PENDING'::"InningsSummaryStatus" AND "nextAttemptAt" <= NOW())
        OR ("status" = 'PROCESSING'::"InningsSummaryStatus" AND "nextAttemptAt" <= NOW())
      )
    RETURNING "id", "matchId", "inningsId", "attempts"
  `;
  return rows[0] || null;
}

export async function processInningsSummaryJob(inningsId, options = {}) {
  const maxAttempts = options.maxAttempts ?? env.COMMENTARY_MAX_ATTEMPTS;
  const retryBaseMs = options.retryBaseMs ?? env.COMMENTARY_RETRY_BASE_MS;
  const timeoutMs = options.timeoutMs ?? Math.max(env.AI_MODERATION_TIMEOUT_MS, 10000);
  const generateText = options.generateText ?? generateAiText;
  const publish = options.publish ?? publishInningsSummaryReady;

  const existing = await prisma.$queryRaw`
    SELECT "matchId", "status"::text
    FROM "InningsSummary"
    WHERE "inningsId" = ${inningsId}::uuid
  `;
  if (!existing[0]) {
    return { status: 'SKIPPED' };
  }
  if (existing[0].status === SUMMARY_STATUS.COMPLETED) {
    return { status: SUMMARY_STATUS.COMPLETED };
  }

  const claimed = await claimInningsSummaryJob(inningsId, timeoutMs + 5000);
  if (!claimed) {
    return { status: 'SKIPPED' };
  }

  try {
    const aggregatedInput = await aggregateInningsSummaryInput(
      claimed.matchId,
      inningsId
    );

    const raw = await generateText(
      {
        systemPrompt: SUMMARY_SYSTEM_PROMPT,
        userPrompt: JSON.stringify(aggregatedInput),
        temperature: 0.2,
        maxTokens: 900,
      },
      { timeoutMs, ...(options.aiOptions || {}) }
    );

    const validatedSummary = validateInningsSummaryResponse(raw, aggregatedInput);
    const highlightsJson = JSON.stringify(validatedSummary);

    const updated = await prisma.$queryRaw`
      UPDATE "InningsSummary"
      SET "status" = 'COMPLETED'::"InningsSummaryStatus",
          "highlights" = ${highlightsJson}::jsonb,
          "lastError" = NULL,
          "generatedAt" = NOW(),
          "updatedAt" = NOW()
      WHERE "id" = ${claimed.id}::uuid
        AND "status" = 'PROCESSING'::"InningsSummaryStatus"
      RETURNING "id", "matchId", "inningsId", "highlights", "generatedAt"
    `;

    const saved = updated[0];
    if (saved) {
      publish({
        matchId: saved.matchId,
        inningsId: saved.inningsId,
        summary: saved.highlights,
        generatedAt:
          saved.generatedAt instanceof Date
            ? saved.generatedAt.toISOString()
            : saved.generatedAt,
      });
      return {
        status: SUMMARY_STATUS.COMPLETED,
        summary: saved.highlights,
        generatedAt: saved.generatedAt,
      };
    }

    return { status: 'SKIPPED' };
  } catch (error) {
    const safeError = String(error?.message || 'Summary generation failed').slice(0, 200);
    const isPermanent =
      PERMANENT_VALIDATION_CODES.has(error?.code) &&
      claimed.attempts >= Math.min(2, maxAttempts);
    const shouldFail = isPermanent || claimed.attempts >= maxAttempts;

    if (shouldFail) {
      await prisma.$executeRaw`
        UPDATE "InningsSummary"
        SET "status" = 'FAILED'::"InningsSummaryStatus",
            "lastError" = ${safeError},
            "updatedAt" = NOW()
        WHERE "id" = ${claimed.id}::uuid
          AND "status" = 'PROCESSING'::"InningsSummaryStatus"
      `;
      return { status: SUMMARY_STATUS.FAILED, error: safeError };
    }

    const backoffMs = retryBaseMs * 2 ** Math.max(0, claimed.attempts - 1);
    await prisma.$executeRaw`
      UPDATE "InningsSummary"
      SET "status" = 'PENDING'::"InningsSummaryStatus",
          "nextAttemptAt" = NOW() + (${backoffMs} * INTERVAL '1 millisecond'),
          "lastError" = ${safeError},
          "updatedAt" = NOW()
      WHERE "id" = ${claimed.id}::uuid
        AND "status" = 'PROCESSING'::"InningsSummaryStatus"
    `;

    return { status: SUMMARY_STATUS.PENDING, retryInMs: backoffMs };
  }
}

export function createInningsSummaryWorker(options = {}) {
  const concurrency = options.concurrency ?? 1;
  const queueCapacity = options.queueCapacity ?? 50;
  const processJob =
    options.processJob ?? ((id) => processInningsSummaryJob(id, options));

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
      const inningsId = queue.shift();
      queuedIds.delete(inningsId);

      const task = Promise.resolve()
        .then(() => processJob(inningsId))
        .then((res) => {
          if (!stopped && res?.status === SUMMARY_STATUS.PENDING && res.retryInMs) {
            const t = setTimeout(() => {
              retryTimers.delete(t);
              enqueue(inningsId);
            }, res.retryInMs);
            t.unref?.();
            retryTimers.add(t);
          }
        })
        .catch((err) => {
          console.error(`[InningsSummary] Worker job error: ${err.message}`);
        })
        .finally(() => {
          inFlight.delete(task);
          drain();
        });

      inFlight.add(task);
    }
  }

  function enqueue(inningsId) {
    if (stopped || !inningsId || queuedIds.has(inningsId)) {
      return false;
    }
    if (queue.length >= queueCapacity) {
      return false;
    }
    queuedIds.add(inningsId);
    queue.push(inningsId);
    setImmediate(drain);
    return true;
  }

  async function recoverPending(limit = queueCapacity) {
    if (stopped) {
      return 0;
    }

    const rows = await prisma.$queryRaw`
      SELECT "inningsId"
      FROM "InningsSummary"
      WHERE (
        ("status" = 'PENDING'::"InningsSummaryStatus" AND "nextAttemptAt" <= NOW())
        OR ("status" = 'PROCESSING'::"InningsSummaryStatus" AND "nextAttemptAt" <= NOW())
      )
      ORDER BY "createdAt" ASC
      LIMIT ${limit}
    `;

    let count = 0;
    for (const row of rows) {
      if (enqueue(row.inningsId)) {
        count += 1;
      }
    }
    return count;
  }

  function start() {
    stopped = false;
    recoverPending().catch((err) => {
      console.error(`[InningsSummary] Recovery failed: ${err.message}`);
    });

    if (!sweepTimer) {
      sweepTimer = setInterval(() => {
        recoverPending().catch(() => {});
      }, 10000);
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
  };
}

let defaultSummaryWorker = null;

export function getInningsSummaryWorker() {
  if (!defaultSummaryWorker) {
    defaultSummaryWorker = createInningsSummaryWorker();
  }
  return defaultSummaryWorker;
}

export function startInningsSummaryWorker() {
  if (!env.COMMENTARY_ENABLED) {
    return;
  }
  getInningsSummaryWorker().start();
}

export async function stopInningsSummaryWorker() {
  if (!defaultSummaryWorker) {
    return;
  }
  await defaultSummaryWorker.stop();
  defaultSummaryWorker = null;
}

export function scheduleInningsSummary(matchId, inningsId) {
  if (!env.COMMENTARY_ENABLED || !matchId || !inningsId) {
    return;
  }
  setImmediate(() => {
    ensurePendingInningsSummary(matchId, inningsId)
      .then(() => {
        getInningsSummaryWorker().enqueue(inningsId);
      })
      .catch((error) => {
        console.error(`[InningsSummary] Schedule failed: ${error.message}`);
      });
  });
}

export async function getInningsSummary(matchId, inningsId) {
  const innings = await prisma.innings.findUnique({
    where: { id: inningsId },
    select: {
      id: true,
      matchId: true,
      inningsNumber: true,
      battingTeam: true,
      bowlingTeam: true,
      totalRuns: true,
      wickets: true,
      legalBalls: true,
    },
  });

  if (!innings || innings.matchId !== matchId) {
    throw new AppError(
      'Innings not found for the specified match',
      404,
      'INNINGS_NOT_FOUND'
    );
  }

  const rows = await prisma.$queryRaw`
    SELECT "id", "status"::text, "highlights", "generatedAt", "createdAt"
    FROM "InningsSummary"
    WHERE "matchId" = ${matchId}::uuid
      AND "inningsId" = ${inningsId}::uuid
  `;
  const row = rows[0] || null;
  const completed = isInningsCompletedRecord(innings);

  return {
    matchId,
    inningsId,
    inningsNumber: innings.inningsNumber,
    battingTeam: innings.battingTeam,
    bowlingTeam: innings.bowlingTeam,
    totalRuns: innings.totalRuns,
    wickets: innings.wickets,
    overs: `${Math.floor(innings.legalBalls / 6)}.${innings.legalBalls % 6}`,
    isInningsCompleted: completed,
    status: row ? row.status : completed ? SUMMARY_STATUS.PENDING : 'NOT_AVAILABLE',
    summary: row?.status === SUMMARY_STATUS.COMPLETED ? row.highlights : null,
    generatedAt:
      row?.generatedAt instanceof Date
        ? row.generatedAt.toISOString()
        : row?.generatedAt ?? null,
  };
}
