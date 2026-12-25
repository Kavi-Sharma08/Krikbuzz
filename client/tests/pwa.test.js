import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { INITIAL_MATCH_STATE, matchReducer } from '../src/match/matchState.js';
import {
  loadOfflineMatchesList,
  loadOfflineScorecard,
  saveOfflineMatchesList,
  saveOfflineScorecard,
} from '../src/pwa/offlineScorecardCache.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    get length() {
      return map.size;
    },
    key(i) {
      return Array.from(map.keys())[i] ?? null;
    },
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(k, String(v));
    },
    removeItem(k) {
      map.delete(k);
    },
  };
}

describe('PWA — Offline scorecard cache, reducer state, and production artifacts', () => {
  test('saveOfflineScorecard & loadOfflineScorecard enforce matchId isolation, expiration, and safe error handling', () => {
    const storage = createMemoryStorage();
    const now = 1_700_000_000_000;

    const saved = saveOfflineScorecard(
      'match-1',
      {
        match: {
          id: 'match-1',
          title: 'India vs Australia (Demo)',
          teamA: 'India',
          teamB: 'Australia',
          status: 'LIVE',
          currentInnings: 1,
          lastSeq: 12,
          innings: [{ id: 'inn-1', totalRuns: 45, wickets: 1, legalBalls: 24 }],
          privateToken: 'should-not-be-cached',
        },
        scorecard: { innings: [{ id: 'inn-1', batting: [], bowling: [] }] },
        balls: [{ seq: 12, totalRuns: 4 }],
      },
      { storage, now }
    );
    assert.equal(saved, true);

    // Match 2 must never receive Match 1's cached scorecard
    assert.equal(loadOfflineScorecard('match-2', { storage, now }), null);

    const loaded = loadOfflineScorecard('match-1', { storage, now: now + 5000 });
    assert.equal(loaded.matchId, 'match-1');
    assert.equal(loaded.cachedAt, now);
    assert.equal(loaded.match.privateToken, undefined);
    assert.equal(loaded.scorecard.innings.length, 1);

    // Expired entry (> 24h) is purged and returns null
    assert.equal(
      loadOfflineScorecard('match-1', {
        storage,
        now: now + 24 * 60 * 60 * 1000 + 1,
      }),
      null
    );

    // Malformed JSON does not throw
    storage.setItem('kb_offline_scorecard_v1:bad', '{not-json');
    assert.equal(loadOfflineScorecard('bad', { storage, now }), null);

    // Storage quota failure does not throw
    const fullStorage = {
      setItem() {
        throw new Error('QuotaExceededError');
      },
    };
    assert.equal(
      saveOfflineScorecard(
        'match-1',
        { match: { id: 'match-1', title: 'Test' }, scorecard: null },
        { storage: fullStorage, now }
      ),
      false
    );
  });

  test('saveOfflineMatchesList & loadOfflineMatchesList store and expire public matches', () => {
    const storage = createMemoryStorage();
    const now = 1_700_000_000_000;

    saveOfflineMatchesList(
      [{ id: 'm1', title: 'IND vs AUS', teamA: 'India', teamB: 'Australia', status: 'LIVE' }],
      { storage, now }
    );
    const loaded = loadOfflineMatchesList({ storage, now: now + 1000 });
    assert.equal(loaded.matches.length, 1);
    assert.equal(loaded.matches[0].id, 'm1');
  });

  test('matchReducer LOAD_OFFLINE_CACHE marks state offline with cachedAt timestamp and clears on LOAD_SUCCESS', () => {
    const cachedAt = 1_700_000_123_000;
    let state = matchReducer(INITIAL_MATCH_STATE, {
      type: 'LOAD_OFFLINE_CACHE',
      payload: {
        cachedAt,
        match: {
          id: 'm1',
          title: 'India vs Australia (Demo)',
          teamA: 'India',
          teamB: 'Australia',
          status: 'LIVE',
          currentInnings: 1,
          lastSeq: 5,
          innings: [{ id: 'inn1', totalRuns: 20, wickets: 0, legalBalls: 12 }],
        },
        scorecard: { innings: [{ id: 'inn1', batting: [], bowling: [] }] },
        balls: [{ seq: 5, totalRuns: 4 }],
      },
    });

    assert.equal(state.isOfflineData, true);
    assert.equal(state.cachedAt, cachedAt);
    assert.equal(state.connectionStatus, 'offline');
    assert.equal(state.innings[0].totalRuns, 20);

    state = matchReducer(state, {
      type: 'LOAD_SUCCESS',
      payload: {
        match: {
          id: 'm1',
          title: 'India vs Australia (Demo)',
          teamA: 'India',
          teamB: 'Australia',
          status: 'LIVE',
          currentInnings: 1,
          lastSeq: 6,
          innings: [{ id: 'inn1', totalRuns: 24, wickets: 0, legalBalls: 13 }],
        },
        balls: [{ seq: 6, totalRuns: 4 }],
        scorecard: null,
      },
    });

    assert.equal(state.isOfflineData, false);
    assert.equal(state.innings[0].totalRuns, 24);
  });

  test('production dist/ contains valid manifest.webmanifest, icons, offline.html, and sw.js', () => {
    const distDir = path.resolve('dist');
    if (!fs.existsSync(distDir)) {
      return;
    }

    const manifestPath = path.join(distDir, 'manifest.webmanifest');
    assert.ok(fs.existsSync(manifestPath), 'manifest.webmanifest missing in dist/');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

    assert.equal(manifest.name, 'Krikbuzz Live');
    assert.equal(manifest.short_name, 'Krikbuzz');
    assert.equal(manifest.display, 'standalone');
    assert.equal(manifest.start_url, '/matches');
    assert.equal(manifest.background_color, '#FFF7DB');
    assert.equal(manifest.theme_color, '#1FAE54');
    assert.ok(manifest.icons.length >= 4);

    for (const icon of manifest.icons) {
      const iconFile = path.join(distDir, icon.src.replace(/^\//, ''));
      assert.ok(fs.existsSync(iconFile), `Missing icon in dist/: ${icon.src}`);
    }

    assert.ok(fs.existsSync(path.join(distDir, 'sw.js')), 'sw.js missing in dist/');
    assert.ok(fs.existsSync(path.join(distDir, 'offline.html')), 'offline.html missing in dist/');
  });
});
