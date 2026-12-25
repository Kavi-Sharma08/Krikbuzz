import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createApiClient } from '../src/api/apiClient.js';
import { INITIAL_MATCH_STATE, matchReducer } from '../src/match/matchState.js';

describe('G2 Frontend — AI Innings Summary state and API client', () => {
  test('matchReducer hydrates completed summaries, applies WS innings_summary, and never downgrades COMPLETED', () => {
    let state = matchReducer(INITIAL_MATCH_STATE, {
      type: 'LOAD_SUCCESS',
      payload: {
        match: {
          id: 'm1',
          title: 'India vs Australia',
          teamA: 'India',
          teamB: 'Australia',
          status: 'LIVE',
          currentInnings: 2,
          lastSeq: 120,
          innings: [],
        },
        balls: [],
        inningsSummariesById: {
          inn1: {
            matchId: 'm1',
            inningsId: 'inn1',
            status: 'PENDING',
            summary: null,
          },
        },
        hasOlderBalls: false,
        scorecard: null,
      },
    });

    assert.equal(state.inningsSummariesById.inn1.status, 'PENDING');

    state = matchReducer(state, {
      type: 'UPSERT_INNINGS_SUMMARY',
      payload: {
        matchId: 'm1',
        inningsId: 'inn1',
        status: 'COMPLETED',
        summary: {
          highlights: [
            { title: 'Strong start', description: 'Opening stand set the platform.' },
            { title: 'Middle-order push', description: 'Crucial runs in overs 7-15.' },
            { title: 'Death bowling', description: 'Tight yorkers closed the innings.' },
          ],
        },
        generatedAt: '2026-12-24T12:00:00.000Z',
      },
    });

    assert.equal(state.inningsSummariesById.inn1.status, 'COMPLETED');
    assert.equal(state.inningsSummariesById.inn1.summary.highlights.length, 3);

    // Stale PENDING update must not overwrite COMPLETED summary
    state = matchReducer(state, {
      type: 'UPSERT_INNINGS_SUMMARY',
      payload: {
        matchId: 'm1',
        inningsId: 'inn1',
        status: 'PENDING',
        summary: null,
      },
    });
    assert.equal(state.inningsSummariesById.inn1.status, 'COMPLETED');
  });

  test('apiClient.getInningsSummary calls GET /matches/:matchId/innings/:inningsId/summary', async () => {
    const originalFetch = globalThis.fetch;
    const calls = [];

    globalThis.fetch = async (url, options) => {
      calls.push({ url, options });
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: {
            matchId: 'm1',
            inningsId: 'inn1',
            status: 'COMPLETED',
            summary: { highlights: [] },
          },
        }),
      };
    };

    try {
      const api = createApiClient();
      const res = await api.getInningsSummary('m1', 'inn1');
      assert.ok(calls[0].url.endsWith('/api/matches/m1/innings/inn1/summary'));
      assert.equal(res.status, 'COMPLETED');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
