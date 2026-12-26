import { DismissalType, MatchStatus, PlayerRole } from '@prisma/client';
import { prisma } from '../config/database.js';
import { env } from '../config/env.js';
import { redisPubSub } from '../config/redis.js';
import { publishMatchReset } from '../events/matchEventBus.js';
import { AppError } from '../utils/errors.js';
import { processBallEvent } from './matchEngine.service.js';

export const DEMO_MATCH_KEY = 'demo';
export const DEMO_MATCH_ID = '00000000-0000-4000-8000-000000000001';
export const MAX_LEGAL_BALLS_PER_INNINGS = 120;
export const MAX_WICKETS_PER_INNINGS = 10;

const MATCH_KEY_MAP = new Map([[DEMO_MATCH_KEY, DEMO_MATCH_ID]]);

const DEMO_SQUADS = {
  India: [
    { fullName: 'Rohit Sharma', role: PlayerRole.BATTER, isCaptain: true },
    { fullName: 'Shubman Gill', role: PlayerRole.BATTER },
    { fullName: 'Virat Kohli', role: PlayerRole.BATTER },
    { fullName: 'Suryakumar Yadav', role: PlayerRole.BATTER },
    { fullName: 'KL Rahul', role: PlayerRole.WICKET_KEEPER, isWicketKeeper: true },
    { fullName: 'Hardik Pandya', role: PlayerRole.ALL_ROUNDER },
    { fullName: 'Ravindra Jadeja', role: PlayerRole.ALL_ROUNDER },
    { fullName: 'Kuldeep Yadav', role: PlayerRole.BOWLER },
    { fullName: 'Mohammed Shami', role: PlayerRole.BOWLER },
    { fullName: 'Jasprit Bumrah', role: PlayerRole.BOWLER },
    { fullName: 'Mohammed Siraj', role: PlayerRole.BOWLER },
  ],
  Australia: [
    { fullName: 'Travis Head', role: PlayerRole.BATTER },
    { fullName: 'Mitchell Marsh', role: PlayerRole.ALL_ROUNDER },
    { fullName: 'Steve Smith', role: PlayerRole.BATTER },
    { fullName: 'Marnus Labuschagne', role: PlayerRole.BATTER },
    { fullName: 'Josh Inglis', role: PlayerRole.WICKET_KEEPER, isWicketKeeper: true },
    { fullName: 'Glenn Maxwell', role: PlayerRole.ALL_ROUNDER },
    { fullName: 'Marcus Stoinis', role: PlayerRole.ALL_ROUNDER },
    { fullName: 'Pat Cummins', role: PlayerRole.BOWLER, isCaptain: true },
    { fullName: 'Mitchell Starc', role: PlayerRole.BOWLER },
    { fullName: 'Adam Zampa', role: PlayerRole.BOWLER },
    { fullName: 'Josh Hazlewood', role: PlayerRole.BOWLER },
  ],
};

const DISMISSAL_TYPES = [
  DismissalType.BOWLED,
  DismissalType.CAUGHT,
  DismissalType.LBW,
  DismissalType.RUN_OUT,
  DismissalType.STUMPED,
  DismissalType.HIT_WICKET,
];

const FIELDER_DISMISSALS = new Set([
  DismissalType.CAUGHT,
  DismissalType.RUN_OUT,
  DismissalType.STUMPED,
]);

const WEIGHTED_OUTCOMES = [
  { weight: 30, create: () => ({ batterRuns: 0 }) },
  { weight: 30, create: () => ({ batterRuns: 1 }) },
  { weight: 12, create: () => ({ batterRuns: 2 }) },
  { weight: 2, create: () => ({ batterRuns: 3 }) },
  { weight: 12, create: () => ({ batterRuns: 4 }) },
  { weight: 6, create: () => ({ batterRuns: 6 }) },
  { weight: 5, create: () => ({ wideRuns: 1 }) },
  { weight: 2, create: () => ({ noBallRuns: 1 }) },
  {
    weight: 1,
    create: (randomFn) => ({
      dismissalType: DISMISSAL_TYPES[Math.floor(randomFn() * DISMISSAL_TYPES.length)],
    }),
  },
];

const TOTAL_WEIGHT = WEIGHTED_OUTCOMES.reduce((sum, entry) => sum + entry.weight, 0);

// In-process guard only; multi-instance deployments require a distributed lock.
const activeSimulators = new Map();

export function resolveMatchId(identifier) {
  return MATCH_KEY_MAP.get(identifier) ?? identifier;
}

export function generateBallOutcome(randomFn = Math.random) {
  let roll = randomFn() * TOTAL_WEIGHT;
  let selected = WEIGHTED_OUTCOMES[0];

  for (const entry of WEIGHTED_OUTCOMES) {
    roll -= entry.weight;
    if (roll < 0) {
      selected = entry;
      break;
    }
  }

  return {
    batterRuns: 0,
    wideRuns: 0,
    noBallRuns: 0,
    byeRuns: 0,
    legByeRuns: 0,
    penaltyRuns: 0,
    dismissalType: null,
    ...selected.create(randomFn),
  };
}

export async function seedMatchSquad(matchId, squadsByTeam = DEMO_SQUADS) {
  const existing = await prisma.matchPlayer.count({ where: { matchId } });
  if (existing > 0) {
    return;
  }

  for (const [team, players] of Object.entries(squadsByTeam)) {
    for (let i = 0; i < players.length; i += 1) {
      const spec = players[i];
      let player = await prisma.player.findFirst({
        where: { fullName: spec.fullName, country: team },
        select: { id: true },
      });

      if (!player) {
        player = await prisma.player.create({
          data: {
            fullName: spec.fullName,
            country: team,
            role: spec.role,
          },
          select: { id: true },
        });
      }

      await prisma.matchPlayer.upsert({
        where: {
          matchId_playerId: {
            matchId,
            playerId: player.id,
          },
        },
        update: {},
        create: {
          matchId,
          playerId: player.id,
          team,
          isPlayingXI: true,
          battingOrder: i + 1,
          isCaptain: Boolean(spec.isCaptain),
          isWicketKeeper: Boolean(spec.isWicketKeeper),
        },
      });
    }
  }
}

async function selectInningsDefaults(matchId, innings, randomFn = Math.random) {
  const matchPlayers = await prisma.matchPlayer.findMany({
    where: { matchId, isPlayingXI: true },
    orderBy: [{ battingOrder: 'asc' }, { createdAt: 'asc' }],
    select: {
      id: true,
      team: true,
      battingOrder: true,
      isWicketKeeper: true,
      player: { select: { role: true } },
    },
  });

  if (matchPlayers.length === 0) {
    return { strikerId: null, nonStrikerId: null, bowlerId: null, fielderId: null };
  }

  const battingXI = matchPlayers.filter((p) => p.team === innings.battingTeam);
  const bowlingXI = matchPlayers.filter((p) => p.team === innings.bowlingTeam);

  let strikerId = innings.currentStrikerId;
  let nonStrikerId = innings.currentNonStrikerId;

  if (!strikerId || !nonStrikerId) {
    const pastEvents = await prisma.ballEvent.findMany({
      where: { inningsId: innings.id },
      select: { dismissedPlayerId: true },
    });
    const dismissed = new Set(
      pastEvents.map((e) => e.dismissedPlayerId).filter(Boolean)
    );
    const availableBatters = battingXI.filter((p) => !dismissed.has(p.id));
    if (!strikerId) {
      strikerId = availableBatters[0]?.id ?? null;
    }
    if (!nonStrikerId) {
      nonStrikerId =
        availableBatters.find((p) => p.id !== strikerId)?.id ?? null;
    }
  }

  let bowlerId = innings.currentBowlerId;
  if (!bowlerId && bowlingXI.length > 0) {
    const bowlers = bowlingXI.filter(
      (p) =>
        p.player.role === PlayerRole.BOWLER ||
        p.player.role === PlayerRole.ALL_ROUNDER
    );
    const pool = bowlers.length > 0 ? bowlers : bowlingXI;

    const lastBall = await prisma.ballEvent.findFirst({
      where: { inningsId: innings.id, bowlerId: { not: null } },
      orderBy: { seq: 'desc' },
      select: { bowlerId: true },
    });

    const eligible =
      pool.length > 1 && lastBall?.bowlerId
        ? pool.filter((p) => p.id !== lastBall.bowlerId)
        : pool;

    bowlerId = eligible[Math.floor(randomFn() * eligible.length)]?.id ?? null;
  }

  return { strikerId, nonStrikerId, bowlerId, bowlingXI };
}

export async function ensureDemoMatch() {
  const match = await prisma.match.upsert({
    where: { id: DEMO_MATCH_ID },
    update: {},
    create: {
      id: DEMO_MATCH_ID,
      title: 'India vs Australia (Demo)',
      teamA: 'India',
      teamB: 'Australia',
      status: MatchStatus.LIVE,
      currentInnings: 1,
    },
  });

  await seedMatchSquad(match.id);

  const firstInnings = await prisma.innings.upsert({
    where: {
      matchId_inningsNumber: {
        matchId: match.id,
        inningsNumber: 1,
      },
    },
    update: {},
    create: {
      matchId: match.id,
      inningsNumber: 1,
      battingTeam: match.teamA,
      bowlingTeam: match.teamB,
    },
  });

  return { match, innings: firstInnings };
}

function isInningsComplete(innings, firstInnings = null) {
  if (
    innings.wickets >= MAX_WICKETS_PER_INNINGS ||
    innings.legalBalls >= MAX_LEGAL_BALLS_PER_INNINGS
  ) {
    return true;
  }

  if (
    innings.inningsNumber === 2 &&
    firstInnings &&
    innings.totalRuns >= firstInnings.totalRuns + 1
  ) {
    return true;
  }

  return false;
}

async function advanceMatchLifecycle(match, innings, firstInnings = null) {
  if (!isInningsComplete(innings, firstInnings)) {
    return true;
  }

  if (match.currentInnings === 1) {
    await prisma.$transaction(async (tx) => {
      await tx.innings.upsert({
        where: {
          matchId_inningsNumber: {
            matchId: match.id,
            inningsNumber: 2,
          },
        },
        update: {},
        create: {
          matchId: match.id,
          inningsNumber: 2,
          battingTeam: match.teamB,
          bowlingTeam: match.teamA,
        },
      });

      await tx.match.updateMany({
        where: { id: match.id, currentInnings: 1 },
        data: { currentInnings: 2 },
      });
    });

    console.log(`[Simulator] Innings transition: match=${match.id} currentInnings=2`);
    return true;
  }

  await prisma.match.updateMany({
    where: { id: match.id, status: MatchStatus.LIVE },
    data: { status: MatchStatus.COMPLETED },
  });

  console.log(`[Simulator] Match completed: match=${match.id}`);
  return false;
}

export async function runSimulationStep(matchIdentifier, options = {}) {
  const matchId = resolveMatchId(matchIdentifier);
  const processBall = options.processBall ?? processBallEvent;
  const randomFn = options.randomFn ?? Math.random;
  const generateOutcome =
    options.generateOutcome ?? (() => generateBallOutcome(randomFn));

  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: {
      id: true,
      teamA: true,
      teamB: true,
      status: true,
      currentInnings: true,
    },
  });

  if (!match || match.status !== MatchStatus.LIVE) {
    return false;
  }

  const innings = await prisma.innings.findUnique({
    where: {
      matchId_inningsNumber: {
        matchId: match.id,
        inningsNumber: match.currentInnings,
      },
    },
    select: {
      id: true,
      inningsNumber: true,
      battingTeam: true,
      bowlingTeam: true,
      totalRuns: true,
      wickets: true,
      legalBalls: true,
      currentStrikerId: true,
      currentNonStrikerId: true,
      currentBowlerId: true,
    },
  });

  if (!innings) {
    return false;
  }

  let firstInnings = null;
  if (match.currentInnings === 2) {
    firstInnings = await prisma.innings.findUnique({
      where: {
        matchId_inningsNumber: {
          matchId: match.id,
          inningsNumber: 1,
        },
      },
      select: { totalRuns: true },
    });
  }

  if (isInningsComplete(innings, firstInnings)) {
    return advanceMatchLifecycle(match, innings, firstInnings);
  }

  const outcome = generateOutcome();
  const defaults = await selectInningsDefaults(match.id, innings, randomFn);

  let fielderId = outcome.fielderId ?? null;
  let dismissedPlayerId = outcome.dismissedPlayerId ?? null;

  if (
    !dismissedPlayerId &&
    outcome.dismissalType === DismissalType.RUN_OUT &&
    defaults.strikerId &&
    defaults.nonStrikerId
  ) {
    dismissedPlayerId =
      randomFn() < 0.3 ? defaults.nonStrikerId : defaults.strikerId;
  }

  if (
    !fielderId &&
    outcome.dismissalType &&
    FIELDER_DISMISSALS.has(outcome.dismissalType) &&
    defaults.bowlingXI?.length > 0
  ) {
    if (outcome.dismissalType === DismissalType.STUMPED) {
      const keeper = defaults.bowlingXI.find((p) => p.isWicketKeeper);
      fielderId = keeper?.id ?? defaults.bowlingXI[0].id;
    } else {
      fielderId =
        defaults.bowlingXI[Math.floor(randomFn() * defaults.bowlingXI.length)].id;
    }
  }

  const result = await processBall({
    matchId: match.id,
    inningsId: innings.id,
    outcome: {
      ...outcome,
      strikerId: outcome.strikerId ?? defaults.strikerId,
      nonStrikerId: outcome.nonStrikerId ?? defaults.nonStrikerId,
      bowlerId: outcome.bowlerId ?? defaults.bowlerId,
      dismissedPlayerId,
      fielderId,
    },
  });

  const { ballEvent, innings: updatedInnings, matchCompleted, matchResult } = result;
  console.log(
    `[Simulator] Ball processed: match=${match.id} innings=${innings.inningsNumber} seq=${ballEvent.seq} over=${ballEvent.overNumber}.${ballEvent.ballNumber} runs=${ballEvent.totalRuns} legal=${ballEvent.isLegal} dismissal=${ballEvent.dismissalType ?? 'none'}`
  );

  if (matchCompleted) {
    console.log(
      `[Simulator] Match completed: match=${match.id}${
        matchResult?.resultText ? ` result="${matchResult.resultText}"` : ''
      }`
    );
    return false;
  }

  return advanceMatchLifecycle(match, updatedInnings, firstInnings);
}

export function createMatchSimulator(matchIdentifier, options = {}) {
  const matchId = resolveMatchId(matchIdentifier);
  const intervalMs = options.intervalMs ?? 3000;
  const stepFn = options.stepFn ?? ((id) => runSimulationStep(id, options));

  let running = false;
  let stopping = false;
  let timer = null;
  let inFlightPromise = null;

  function scheduleNext() {
    if (!running || stopping) {
      return;
    }

    timer = setTimeout(async () => {
      timer = null;
      if (!running || stopping) {
        return;
      }

      await executeTick();
      scheduleNext();
    }, intervalMs);

    timer.unref?.();
  }

  async function executeTick() {
    if (!running || stopping) {
      return;
    }

    inFlightPromise = (async () => {
      try {
        const shouldContinue = await stepFn(matchId);
        if (!shouldContinue) {
          running = false;
          activeSimulators.delete(matchId);
        }
      } catch (error) {
        console.error(`[Simulator] Error for match=${matchId}: ${error.message}`);
      } finally {
        inFlightPromise = null;
      }
    })();

    await inFlightPromise;
  }

  function start() {
    if (running || activeSimulators.has(matchId)) {
      return false;
    }

    running = true;
    stopping = false;
    activeSimulators.set(matchId, controller);
    console.log(`[Simulator] Started for match=${matchId} intervalMs=${intervalMs}`);
    scheduleNext();
    return true;
  }

  async function stop() {
    if (!running && !inFlightPromise && !timer) {
      return;
    }

    stopping = true;
    running = false;

    if (timer) {
      clearTimeout(timer);
      timer = null;
    }

    if (inFlightPromise) {
      await inFlightPromise;
    }

    if (activeSimulators.get(matchId) === controller) {
      activeSimulators.delete(matchId);
    }

    console.log(`[Simulator] Stopped for match=${matchId}`);
  }

  const controller = {
    start,
    stop,
    isRunning: () => running,
  };

  return controller;
}

let demoSimulator = null;
let demoStopping = false;

export async function startDemoSimulator(intervalMs = 3000, options = {}) {
  demoStopping = false;
  const initDemo = options.ensureDemo ?? ensureDemoMatch;
  const { match } = await initDemo();

  if (demoStopping) {
    return null;
  }

  if (match.status === MatchStatus.COMPLETED) {
    console.log(
      `[Simulator] Demo match already completed: match=${match.id}; simulator not started`
    );
    return null;
  }

  if (match.status !== MatchStatus.LIVE) {
    console.log(
      `[Simulator] Demo match not live (status=${match.status}): match=${match.id}; simulator not started`
    );
    return null;
  }

  if (!demoSimulator) {
    demoSimulator = createMatchSimulator(DEMO_MATCH_KEY, { intervalMs });
  }
  demoSimulator.start();
  return demoSimulator;
}

export async function stopDemoSimulator() {
  demoStopping = true;
  if (!demoSimulator) {
    return;
  }
  await demoSimulator.stop();
  demoSimulator = null;
}

const DEMO_RESTART_LOCK_KEY = 'krikbuzz:lock:restart:demo';
const DEMO_SIMULATOR_LOCK_KEY = 'krikbuzz:lock:simulator:demo';
let restartInFlight = false;

async function stopAnyLocalSimulatorForMatch(matchId) {
  if (matchId === DEMO_MATCH_ID) {
    await stopDemoSimulator();
  }
  const existing = activeSimulators.get(matchId);
  if (existing) {
    await existing.stop();
    activeSimulators.delete(matchId);
  }
}

async function startSimulatorWithLeadership(resetMatch, options = {}) {
  const intervalMs = options.intervalMs ?? env.SIMULATOR_INTERVAL_MS;
  const startSimulatorFn = options.startSimulatorFn;

  if (typeof startSimulatorFn === 'function') {
    await startSimulatorFn(resetMatch, intervalMs);
    return true;
  }

  const lockKey =
    resetMatch.id === DEMO_MATCH_ID
      ? DEMO_SIMULATOR_LOCK_KEY
      : `krikbuzz:lock:simulator:${resetMatch.id}`;
  const simLock = await redisPubSub.acquireLock(lockKey, 120000);
  if (!simLock.acquired) {
    return false;
  }

  if (resetMatch.id === DEMO_MATCH_ID) {
    await startDemoSimulator(intervalMs, {
      ensureDemo: async () => ({
        match: resetMatch,
        innings: resetMatch.innings?.[0] ?? null,
      }),
    });
  } else {
    const sim = createMatchSimulator(resetMatch.id, { intervalMs });
    sim.start();
  }
  return true;
}

export async function restartDemoMatch(matchIdentifier, options = {}) {
  const matchId = resolveMatchId(matchIdentifier);
  const allowedMatchId = options.allowedMatchId ?? DEMO_MATCH_ID;
  if (matchId !== allowedMatchId) {
    throw new AppError('Only the demo match can be restarted', 400, 'DEMO_MATCH_ONLY');
  }

  if (restartInFlight) {
    throw new AppError(
      'Demo match restart is already in progress',
      409,
      'RESTART_IN_PROGRESS'
    );
  }

  const restartLockKey =
    matchId === DEMO_MATCH_ID
      ? DEMO_RESTART_LOCK_KEY
      : `krikbuzz:lock:restart:${matchId}`;
  const lock = await redisPubSub.acquireLock(restartLockKey, 30000);
  if (!lock.acquired) {
    throw new AppError(
      'Demo match restart is already in progress on another instance',
      409,
      'RESTART_IN_PROGRESS'
    );
  }

  restartInFlight = true;
  try {
    await stopAnyLocalSimulatorForMatch(matchId);

    const resetMatch = await prisma.$transaction(
      async (tx) => {
        const lockedRows = await tx.$queryRaw`
          SELECT "id", "status", "teamA", "teamB"
          FROM "Match"
          WHERE "id" = ${matchId}::uuid
          FOR UPDATE
        `;
        const lockedMatch = lockedRows[0];
        if (!lockedMatch) {
          throw new AppError('Demo match not found', 404, 'MATCH_NOT_FOUND');
        }

        if (lockedMatch.status === MatchStatus.LIVE) {
          throw new AppError(
            'Cannot restart a LIVE match. Wait until it completes.',
            409,
            'MATCH_ALREADY_LIVE'
          );
        }

        // Delete match-specific records in FK-safe order while preserving
        // User, Player, MatchPlayer, Session, and unrelated Match records.
        await tx.commentary.deleteMany({
          where: { ballEvent: { matchId } },
        });
        await tx.inningsSummary.deleteMany({
          where: { matchId },
        });
        await tx.prediction.deleteMany({
          where: { innings: { matchId } },
        });
        await tx.chatMessage.deleteMany({
          where: { matchId },
        });
        await tx.inAppNotification.deleteMany({
          where: { matchId },
        });
        await tx.ballEvent.deleteMany({
          where: { matchId },
        });
        await tx.innings.deleteMany({
          where: { matchId },
        });

        await tx.match.update({
          where: { id: matchId },
          data: {
            status: MatchStatus.LIVE,
            currentInnings: 1,
            lastSeq: 0,
          },
          select: { id: true },
        });

        await tx.innings.create({
          data: {
            matchId,
            inningsNumber: 1,
            battingTeam: lockedMatch.teamA,
            bowlingTeam: lockedMatch.teamB,
            totalRuns: 0,
            wickets: 0,
            legalBalls: 0,
          },
        });

        return tx.match.findUnique({
          where: { id: matchId },
          select: {
            id: true,
            title: true,
            teamA: true,
            teamB: true,
            status: true,
            currentInnings: true,
            lastSeq: true,
            innings: {
              orderBy: { inningsNumber: 'asc' },
              select: {
                id: true,
                inningsNumber: true,
                battingTeam: true,
                bowlingTeam: true,
                totalRuns: true,
                wickets: true,
                legalBalls: true,
                currentStrikerId: true,
                currentNonStrikerId: true,
                currentBowlerId: true,
              },
            },
          },
        });
      },
      { maxWait: 30000, timeout: 30000 }
    );

    publishMatchReset({
      matchId,
      match: {
        ...resetMatch,
        result: null,
      },
    });

    let simulatorStarted = false;
    let simulatorError = null;
    try {
      simulatorStarted = await startSimulatorWithLeadership(resetMatch, options);
    } catch (error) {
      simulatorError = error?.message || 'Unable to start simulator';
      console.error(`[Simulator] Failed to start after restart: ${simulatorError}`);
    }

    return {
      match: {
        ...resetMatch,
        result: null,
      },
      simulatorStarted,
      simulatorError,
    };
  } finally {
    restartInFlight = false;
    await redisPubSub.releaseLock(restartLockKey);
  }
}

export { activeSimulators };

export async function startDemoMatch(matchIdentifier, options = {}) {
  const matchId = resolveMatchId(matchIdentifier);
  if (matchId !== DEMO_MATCH_ID) {
    throw new AppError('Only the demo match can be started here', 400, 'DEMO_MATCH_ONLY');
  }

  const match = await prisma.$transaction(async (tx) => {
    const lockedRows = await tx.$queryRaw`
      SELECT "id", "status", "teamA", "teamB"
      FROM "Match"
      WHERE "id" = ${DEMO_MATCH_ID}::uuid
      FOR UPDATE
    `;
    const lockedMatch = lockedRows[0];
    if (!lockedMatch) {
      throw new AppError('Demo match not found', 404, 'MATCH_NOT_FOUND');
    }

    if (lockedMatch.status === MatchStatus.COMPLETED) {
      throw new AppError(
        'Completed match must be restarted instead of started',
        409,
        'MATCH_COMPLETED'
      );
    }

    if (lockedMatch.status === MatchStatus.UPCOMING) {
      await tx.match.update({
        where: { id: DEMO_MATCH_ID },
        data: { status: MatchStatus.LIVE, currentInnings: 1 },
        select: { id: true },
      });
      await tx.innings.upsert({
        where: {
          matchId_inningsNumber: {
            matchId: DEMO_MATCH_ID,
            inningsNumber: 1,
          },
        },
        update: {},
        create: {
          matchId: DEMO_MATCH_ID,
          inningsNumber: 1,
          battingTeam: lockedMatch.teamA,
          bowlingTeam: lockedMatch.teamB,
        },
      });
    }

    return tx.match.findUnique({
      where: { id: DEMO_MATCH_ID },
      select: {
        id: true,
        title: true,
        teamA: true,
        teamB: true,
        status: true,
        currentInnings: true,
        lastSeq: true,
        innings: {
          orderBy: { inningsNumber: 'asc' },
          select: {
            id: true,
            inningsNumber: true,
            battingTeam: true,
            bowlingTeam: true,
            totalRuns: true,
            wickets: true,
            legalBalls: true,
            currentStrikerId: true,
            currentNonStrikerId: true,
            currentBowlerId: true,
          },
        },
      },
    });
  });

  const simulatorStarted = await startSimulatorWithLeadership(match, options);
  return { match, simulatorStarted };
}
