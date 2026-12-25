const SCORECARD_KEY_PREFIX = 'kb_offline_scorecard_v1:';
const MATCHES_LIST_KEY = 'kb_offline_matches_v1';
const MAX_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_CACHED_MATCHES = 10;

function getDefaultStorage() {
  try {
    return typeof globalThis !== 'undefined' && globalThis.localStorage
      ? globalThis.localStorage
      : null;
  } catch {
    return null;
  }
}

function sanitizeMatchForCache(match) {
  if (!match || !match.id) return null;
  return {
    id: match.id,
    title: match.title,
    teamA: match.teamA,
    teamB: match.teamB,
    status: match.status,
    currentInnings: match.currentInnings,
    lastSeq: match.lastSeq || 0,
    innings: Array.isArray(match.innings) ? match.innings : [],
  };
}

function pruneOldScorecards(storage) {
  try {
    const entries = [];
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (key && key.startsWith(SCORECARD_KEY_PREFIX)) {
        try {
          const parsed = JSON.parse(storage.getItem(key));
          entries.push({ key, cachedAt: Number(parsed?.cachedAt || 0) });
        } catch {
          storage.removeItem(key);
        }
      }
    }
    if (entries.length <= MAX_CACHED_MATCHES) {
      return;
    }
    entries.sort((a, b) => a.cachedAt - b.cachedAt);
    const excess = entries.length - MAX_CACHED_MATCHES;
    for (let i = 0; i < excess; i += 1) {
      storage.removeItem(entries[i].key);
    }
  } catch {
    // Ignore storage quota or access errors
  }
}

export function saveOfflineScorecard(
  matchId,
  { match, scorecard, balls = [] },
  { storage = getDefaultStorage(), now = Date.now() } = {}
) {
  if (!storage || !matchId || !match || match.id !== matchId) {
    return false;
  }

  const safeMatch = sanitizeMatchForCache(match);
  if (!safeMatch) {
    return false;
  }

  const payload = {
    version: 1,
    matchId,
    cachedAt: now,
    match: safeMatch,
    scorecard: scorecard?.innings ? { innings: scorecard.innings } : null,
    balls: Array.isArray(balls) ? balls.slice(-30) : [],
  };

  try {
    storage.setItem(`${SCORECARD_KEY_PREFIX}${matchId}`, JSON.stringify(payload));
    pruneOldScorecards(storage);
    return true;
  } catch {
    return false;
  }
}

export function loadOfflineScorecard(
  matchId,
  { storage = getDefaultStorage(), now = Date.now() } = {}
) {
  if (!storage || !matchId) {
    return null;
  }

  const key = `${SCORECARD_KEY_PREFIX}${matchId}`;
  try {
    const raw = storage.getItem(key);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw);
    if (
      !parsed ||
      parsed.matchId !== matchId ||
      !parsed.match ||
      parsed.match.id !== matchId ||
      typeof parsed.cachedAt !== 'number'
    ) {
      storage.removeItem(key);
      return null;
    }

    if (now - parsed.cachedAt > MAX_AGE_MS) {
      storage.removeItem(key);
      return null;
    }

    return parsed;
  } catch {
    try {
      storage.removeItem(key);
    } catch {
      // Ignore
    }
    return null;
  }
}

export function saveOfflineMatchesList(
  matches,
  { storage = getDefaultStorage(), now = Date.now() } = {}
) {
  if (!storage || !Array.isArray(matches)) {
    return false;
  }
  const safeMatches = matches.map(sanitizeMatchForCache).filter(Boolean);
  try {
    storage.setItem(
      MATCHES_LIST_KEY,
      JSON.stringify({ version: 1, cachedAt: now, matches: safeMatches })
    );
    return true;
  } catch {
    return false;
  }
}

export function loadOfflineMatchesList({
  storage = getDefaultStorage(),
  now = Date.now(),
} = {}) {
  if (!storage) {
    return null;
  }
  try {
    const raw = storage.getItem(MATCHES_LIST_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
      !parsed ||
      !Array.isArray(parsed.matches) ||
      typeof parsed.cachedAt !== 'number' ||
      now - parsed.cachedAt > MAX_AGE_MS
    ) {
      storage.removeItem(MATCHES_LIST_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}
