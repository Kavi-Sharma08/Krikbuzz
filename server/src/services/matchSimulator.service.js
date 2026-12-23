import { DismissalType, MatchStatus } from '@prisma/client';
import { prisma } from '../config/database.js';
import { processBallEvent } from './matchEngine.service.js';

export const DEMO_MATCH_KEY = 'demo';
export const DEMO_MATCH_ID = '00000000-0000-4000-8000-000000000001';
export const MAX_LEGAL_BALLS_PER_INNINGS = 120;
export const MAX_WICKETS_PER_INNINGS = 10;

const MATCH_KEY_MAP = new Map([[DEMO_MATCH_KEY, DEMO_MATCH_ID]]);

const DISMISSAL_TYPES = [
  DismissalType.BOWLED,
  DismissalType.CAUGHT,
  DismissalType.LBW,
  DismissalType.RUN_OUT,
  DismissalType.STUMPED,
  DismissalType.HIT_WICKET,
];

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

function isInningsComplete(innings) {
  return (
    innings.wickets >= MAX_WICKETS_PER_INNINGS ||
    innings.legalBalls >= MAX_LEGAL_BALLS_PER_INNINGS
  );
}

async function advanceMatchLifecycle(match, innings) {
  if (!isInningsComplete(innings)) {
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
  const generateOutcome = options.generateOutcome ?? generateBallOutcome;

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
      wickets: true,
      legalBalls: true,
    },
  });

  if (!innings) {
    return false;
  }

  if (isInningsComplete(innings)) {
    return advanceMatchLifecycle(match, innings);
  }

  const outcome = generateOutcome();
  const result = await processBall({
    matchId: match.id,
    inningsId: innings.id,
    outcome,
  });

  const { ballEvent, innings: updatedInnings } = result;
  console.log(
    `[Simulator] Ball processed: match=${match.id} innings=${innings.inningsNumber} seq=${ballEvent.seq} over=${ballEvent.overNumber}.${ballEvent.ballNumber} runs=${ballEvent.totalRuns} legal=${ballEvent.isLegal} dismissal=${ballEvent.dismissalType ?? 'none'}`
  );

  return advanceMatchLifecycle(match, updatedInnings);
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
