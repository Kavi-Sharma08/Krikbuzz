import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createApiClient } from '../src/api/apiClient.js';
import { INITIAL_MATCH_STATE, matchReducer } from '../src/match/matchState.js';

describe('Frontend AI commentary state and Ask the Match API client', () => {
  test('matchReducer merges initial, older, and live WebSocket commentary without downgrading completed entries', () => {
    let state = matchReducer(INITIAL_MATCH_STATE, {
      type: 'LOAD_SUCCESS',
      payload: {
        match: {
          id: 'm1',
          title: 'IND vs AUS',
          teamA: 'India',
          teamB: 'Australia',
          status: 'LIVE',
          currentInnings: 1,
          lastSeq: 2,
          innings: [],
        },
        balls: [
          { id: 'b2', seq: 2, inningsId: 'inn1', overNumber: 0, ballNumber: 2, batterRuns: 4, totalRuns: 4, isLegal: true },
        ],
        commentary: [
          { ballEventId: 'b2', seq: 2, text: null, status: 'PENDING' },
        ],
        hasOlderBalls: true,
        scorecard: null,
      },
    });

    assert.equal(state.commentaryBySeq[2].status, 'PENDING');

    state = matchReducer(state, {
      type: 'UPSERT_COMMENTARY',
      payload: {
        ballEventId: 'b2',
        seq: 2,
        text: 'Whipped through mid-wicket for four!',
        status: 'COMPLETED',
      },
    });

    assert.equal(state.commentaryBySeq[2].status, 'COMPLETED');
    assert.equal(state.commentaryBySeq[2].text, 'Whipped through mid-wicket for four!');

    // Stale PENDING event should not overwrite COMPLETED commentary
    state = matchReducer(state, {
      type: 'UPSERT_COMMENTARY',
      payload: {
        ballEventId: 'b2',
        seq: 2,
        text: null,
        status: 'PENDING',
      },
    });
    assert.equal(state.commentaryBySeq[2].status, 'COMPLETED');

    state = matchReducer(state, {
      type: 'PREPEND_OLDER_BALLS',
      payload: {
        balls: [
          { id: 'b1', seq: 1, inningsId: 'inn1', overNumber: 0, ballNumber: 1, batterRuns: 0, totalRuns: 0, isLegal: true },
        ],
        commentary: [
          { ballEventId: 'b1', seq: 1, text: 'Solid forward defense.', status: 'COMPLETED' },
        ],
        hasOlderBalls: false,
      },
    });

    assert.equal(state.commentaryBySeq[1].text, 'Solid forward defense.');
    assert.equal(state.balls.length, 2);

    // FAILED commentary replaces PENDING so UI stops showing Generating AI commentary
    state = matchReducer(state, {
      type: 'UPSERT_COMMENTARY',
      payload: {
        ballEventId: 'b3',
        seq: 3,
        text: null,
        status: 'PENDING',
      },
    });
    assert.equal(state.commentaryBySeq[3].status, 'PENDING');
    state = matchReducer(state, {
      type: 'UPSERT_COMMENTARY',
      payload: {
        ballEventId: 'b3',
        seq: 3,
        text: null,
        status: 'FAILED',
      },
    });
    assert.equal(state.commentaryBySeq[3].status, 'FAILED');
  });

  test('apiClient calls GET /matches/:id/commentary and POST /matches/:id/ask', async () => {
    const originalFetch = globalThis.fetch;
    const calls = [];

    globalThis.fetch = async (url, options) => {
      calls.push({ url, options });
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: {
            items: [],
            answer: 'India are 4/0.',
            supported: true,
            sources: ['MATCH_SCORE'],
          },
        }),
      };
    };

    try {
      const api = createApiClient({ getToken: () => 'jwt-token-123' });

      await api.getMatchCommentary('match-1', { before: 20, limit: 30 });
      assert.ok(
        calls[0].url.endsWith(
          '/api/matches/match-1/commentary?limit=30&before=20'
        )
      );

      const askRes = await api.askMatch('match-1', {
        question: 'What is the score?',
      });
      assert.ok(calls[1].url.endsWith('/api/matches/match-1/ask'));
      assert.equal(calls[1].options.method, 'POST');
      assert.equal(calls[1].options.headers.Authorization, 'Bearer jwt-token-123');
      assert.equal(askRes.supported, true);
      assert.equal(askRes.answer, 'India are 4/0.');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
