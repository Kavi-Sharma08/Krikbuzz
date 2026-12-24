import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { INITIAL_MATCH_STATE, matchReducer } from '../src/match/matchState.js';
import { parseLocation, routeToPath } from '../src/utils/routing.js';

describe('M7 Product Quality — connection states, error preservation, and tab routing', () => {
  test('connectionStatus transitions preserve last known scoreboard and balls without duplication', () => {
    let state = matchReducer(INITIAL_MATCH_STATE, {
      type: 'LOAD_SUCCESS',
      payload: {
        match: {
          id: 'm1',
          title: 'India vs Australia (Demo)',
          teamA: 'India',
          teamB: 'Australia',
          status: 'LIVE',
          currentInnings: 1,
          lastSeq: 2,
          innings: [
            {
              id: 'inn1',
              inningsNumber: 1,
              battingTeam: 'India',
              bowlingTeam: 'Australia',
              totalRuns: 10,
              wickets: 0,
              legalBalls: 2,
            },
          ],
        },
        balls: [
          { id: 'b1', seq: 1, inningsId: 'inn1', overNumber: 0, ballNumber: 1, batterRuns: 4, wideRuns: 0, noBallRuns: 0, byeRuns: 0, legByeRuns: 0, penaltyRuns: 0, totalRuns: 4, isLegal: true, dismissalType: null },
          { id: 'b2', seq: 2, inningsId: 'inn1', overNumber: 0, ballNumber: 2, batterRuns: 6, wideRuns: 0, noBallRuns: 0, byeRuns: 0, legByeRuns: 0, penaltyRuns: 0, totalRuns: 6, isLegal: true, dismissalType: null },
        ],
        commentary: [
          { ballEventId: 'b1', seq: 1, text: 'Four through covers.', status: 'COMPLETED' },
        ],
        hasOlderBalls: false,
        scorecard: null,
      },
    });

    assert.equal(state.loading, false);
    assert.equal(state.innings[0].totalRuns, 10);

    // Simulate network drop: reconnecting -> offline -> live
    state = matchReducer(state, { type: 'SET_CONNECTION_STATUS', payload: 'reconnecting' });
    assert.equal(state.connectionStatus, 'reconnecting');
    assert.equal(state.innings[0].totalRuns, 10);
    assert.equal(state.balls.length, 2);

    state = matchReducer(state, { type: 'SET_CONNECTION_STATUS', payload: 'offline' });
    assert.equal(state.connectionStatus, 'offline');
    assert.equal(state.innings[0].totalRuns, 10);

    // Reconnect and replay seq 2 (duplicate) + seq 3 (new)
    state = matchReducer(state, { type: 'SET_CONNECTION_STATUS', payload: 'live' });
    state = matchReducer(state, {
      type: 'APPLY_BALL_BATCH',
      payload: [
        { id: 'b2', seq: 2, inningsId: 'inn1', overNumber: 0, ballNumber: 2, batterRuns: 6, wideRuns: 0, noBallRuns: 0, byeRuns: 0, legByeRuns: 0, penaltyRuns: 0, totalRuns: 6, isLegal: true, dismissalType: null },
        { id: 'b3', seq: 3, inningsId: 'inn1', overNumber: 0, ballNumber: 3, batterRuns: 1, wideRuns: 0, noBallRuns: 0, byeRuns: 0, legByeRuns: 0, penaltyRuns: 0, totalRuns: 1, isLegal: true, dismissalType: null },
      ],
    });

    assert.equal(state.balls.length, 3);
    assert.equal(state.innings[0].totalRuns, 11);
    assert.equal(state.commentaryBySeq[1].text, 'Four through covers.');
  });

  test('LOAD_ERROR sets error state and offline connection status', () => {
    const state = matchReducer(INITIAL_MATCH_STATE, {
      type: 'LOAD_ERROR',
      payload: 'Network failure',
    });
    assert.equal(state.loading, false);
    assert.equal(state.error, 'Network failure');
    assert.equal(state.connectionStatus, 'offline');
  });

  test('routing supports all match tabs including ask', () => {
    const tabs = ['commentary', 'scorecard', 'predictions', 'leaderboard', 'chat', 'ask'];
    for (const tab of tabs) {
      const path = routeToPath('matchDetail', 'm-1', tab);
      const [pathname, search = ''] = path.split('?');
      const parsed = parseLocation(pathname, search ? `?${search}` : '');
      assert.equal(parsed.route, 'matchDetail');
      assert.equal(parsed.matchId, 'm-1');
      assert.equal(parsed.tab, tab);
    }
  });
});
