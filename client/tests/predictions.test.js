import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createApiClient } from '../src/api/apiClient.js';
import { formatPredictionState } from '../src/utils/predictions.js';
import { INITIAL_MATCH_STATE, matchReducer } from '../src/match/matchState.js';
import {
  parseLocation,
  resolvePostAuthTarget,
  routeToPath,
} from '../src/utils/routing.js';

describe('Frontend predictions and leaderboard state', () => {
  test('formats prediction states (PENDING, LOCKED, SETTLED) accurately', () => {
    assert.deepEqual(
      formatPredictionState(
        { inningsId: 'inn-1', overNumber: 1, status: 'PENDING', points: 0 },
        1,
        'inn-1'
      ),
      { label: 'PENDING', tone: 'pending' }
    );

    assert.deepEqual(
      formatPredictionState(
        { inningsId: 'inn-1', overNumber: 0, status: 'PENDING', points: 0 },
        1,
        'inn-1'
      ),
      { label: 'LOCKED (IN PLAY)', tone: 'locked' }
    );

    assert.deepEqual(
      formatPredictionState(
        { inningsId: 'inn-1', overNumber: 0, status: 'SETTLED', points: 10 },
        1,
        'inn-1'
      ),
      { label: 'SETTLED · +10 pts', tone: 'settled' }
    );
  });

  test('matchReducer increments settlementVersion on OVER_SETTLED', () => {
    const next = matchReducer(INITIAL_MATCH_STATE, {
      type: 'OVER_SETTLED',
      payload: { matchId: 'm1', overNumber: 0, actualRuns: 8 },
    });
    assert.equal(next.settlementVersion, 1);
    assert.equal(next.lastSettlement.actualRuns, 8);
  });

  test('apiClient submits predictions and fetches leaderboard with Bearer token', async () => {
    const calls = [];
    const api = createApiClient({
      baseUrl: 'http://localhost:5000/api',
      getToken: () => 'fan-jwt-token',
      fetchImpl: async (url, opts) => {
        calls.push({ url, opts });
        return new Response(
          JSON.stringify({ success: true, data: { rankings: [{ rank: 1, totalPoints: 10 }] } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      },
    });

    await api.submitPrediction('m1', {
      inningsId: 'inn-1',
      overNumber: 2,
      bucket: 'SIX_TO_TEN',
    });
    const lb = await api.getMatchLeaderboard('m1');

    assert.equal(calls[0].url, 'http://localhost:5000/api/matches/m1/predictions');
    assert.equal(calls[0].opts.method, 'POST');
    assert.equal(calls[0].opts.headers.Authorization, 'Bearer fan-jwt-token');
    assert.equal(calls[1].url, 'http://localhost:5000/api/matches/m1/leaderboard');
    assert.equal(lb.rankings[0].totalPoints, 10);
  });

  test('guest login redirect preserves matchId and predictions/leaderboard tab', () => {
    for (const tab of ['predictions', 'leaderboard']) {
      const target = resolvePostAuthTarget({
        route: 'matchDetail',
        matchId: 'match-99',
        tab,
      });
      const path = routeToPath(target.route, target.matchId, target.tab);
      assert.equal(path, `/matches/match-99?tab=${tab}`);
      assert.deepEqual(parseLocation(`/matches/match-99`, `?tab=${tab}`), {
        route: 'matchDetail',
        matchId: 'match-99',
        tab,
      });
    }
  });
});
