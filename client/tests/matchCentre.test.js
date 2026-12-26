import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  buildMatchWsUrl,
  createLiveMatchController,
} from '../src/match/useLiveMatch.js';
import { INITIAL_MATCH_STATE, matchReducer } from '../src/match/matchState.js';
import {
  computeInningsBreakdown,
  describeBallEvent,
  formatOvers,
  getDeliveryBadge,
  getRecentOvers,
  groupOversForCommentary,
  resolveOverExpanded,
  toggleOverExpansion,
} from '../src/utils/cricket.js';
import {
  parseLocation,
  resolvePostAuthTarget,
  routeToPath,
} from '../src/utils/routing.js';

function makeBall({
  seq,
  inningsId = 'inn-1',
  overNumber = 0,
  ballNumber = 1,
  batterRuns = 0,
  wideRuns = 0,
  noBallRuns = 0,
  byeRuns = 0,
  legByeRuns = 0,
  penaltyRuns = 0,
  isLegal = true,
  dismissalType = null,
}) {
  const totalRuns =
    batterRuns + wideRuns + noBallRuns + byeRuns + legByeRuns + penaltyRuns;
  return {
    id: `ball-${seq}`,
    matchId: 'match-1',
    inningsId,
    seq,
    overNumber,
    ballNumber,
    batterRuns,
    wideRuns,
    noBallRuns,
    byeRuns,
    legByeRuns,
    penaltyRuns,
    totalRuns,
    isLegal,
    dismissalType,
    createdAt: new Date().toISOString(),
  };
}

describe('Live Match Centre state, cricket rules, and WebSocket controller', () => {
  test('cricket rules: wides/no-balls do not advance legalBalls, legal balls & over transitions work', () => {
    let state = matchReducer(INITIAL_MATCH_STATE, {
      type: 'LOAD_SUCCESS',
      payload: {
        match: {
          id: 'match-1',
          title: 'India vs Australia',
          teamA: 'India',
          teamB: 'Australia',
          status: 'LIVE',
          currentInnings: 1,
          lastSeq: 0,
          innings: [
            {
              id: 'inn-1',
              inningsNumber: 1,
              battingTeam: 'India',
              bowlingTeam: 'Australia',
              totalRuns: 0,
              wickets: 0,
              legalBalls: 0,
            },
          ],
        },
        balls: [],
      },
    });

    // Wide -> totalRuns +1, legalBalls stays 0
    state = matchReducer(state, {
      type: 'APPLY_BALL_EVENT',
      payload: makeBall({ seq: 1, wideRuns: 1, isLegal: false }),
    });
    assert.equal(state.innings[0].totalRuns, 1);
    assert.equal(state.innings[0].legalBalls, 0);
    assert.equal(formatOvers(state.innings[0].legalBalls), '0.0');

    // No-ball + 4 -> totalRuns +5, legalBalls stays 0
    state = matchReducer(state, {
      type: 'APPLY_BALL_EVENT',
      payload: makeBall({ seq: 2, noBallRuns: 1, batterRuns: 4, isLegal: false }),
    });
    assert.equal(state.innings[0].totalRuns, 6);
    assert.equal(state.innings[0].legalBalls, 0);

    // 6 legal deliveries -> 1.0 overs
    for (let i = 1; i <= 6; i += 1) {
      state = matchReducer(state, {
        type: 'APPLY_BALL_EVENT',
        payload: makeBall({
          seq: 2 + i,
          overNumber: 0,
          ballNumber: i,
          batterRuns: i === 6 ? 6 : 1,
          dismissalType: i === 3 ? 'BOWLED' : null,
        }),
      });
    }

    assert.equal(state.innings[0].legalBalls, 6);
    assert.equal(formatOvers(state.innings[0].legalBalls), '1.0');
    assert.equal(state.innings[0].wickets, 1);
    assert.equal(state.innings[0].totalRuns, 17);

    // Duplicate and older events are ignored
    const beforeDup = state;
    state = matchReducer(state, {
      type: 'APPLY_BALL_EVENT',
      payload: makeBall({ seq: 8, batterRuns: 4 }),
    });
    state = matchReducer(state, {
      type: 'APPLY_BALL_EVENT',
      payload: makeBall({ seq: 5, batterRuns: 4 }),
    });
    assert.equal(state.balls.length, beforeDup.balls.length);
    assert.equal(state.innings[0].totalRuns, 17);

    // Innings 2 transition updates currentInnings
    state = matchReducer(state, {
      type: 'APPLY_BALL_EVENT',
      payload: makeBall({
        seq: 9,
        inningsId: 'inn-2',
        overNumber: 0,
        ballNumber: 1,
        batterRuns: 4,
      }),
    });
    assert.equal(state.innings.length, 2);
    assert.equal(state.match.currentInnings, 2);
    assert.equal(state.innings[1].battingTeam, 'Australia');
    assert.equal(state.innings[1].totalRuns, 4);

    // Deterministic badges, commentary, and breakdown
    assert.equal(getDeliveryBadge(state.balls[0]), 'WD');
    assert.match(describeBallEvent(state.balls[4]), /WICKET \(Bowled\)/);
    const breakdown = computeInningsBreakdown(
      state.balls.filter((b) => b.inningsId === 'inn-1')
    );
    assert.equal(breakdown.wides, 1);
    assert.equal(breakdown.noBalls, 1);
    assert.equal(breakdown.fours, 1);
    assert.equal(breakdown.sixes, 1);
  });

  test('WebSocket controller: gap recovery, deduplication, reconnect since, and cleanup', async () => {
    let state = INITIAL_MATCH_STATE;
    const dispatch = (action) => {
      state = matchReducer(state, action);
    };

    const sockets = [];
    const recoveredSinceCalls = [];
    let lastSeq = 0;

    const api = {
      getMatch: async () => ({
        match: {
          id: 'match-1',
          title: 'India vs Australia',
          teamA: 'India',
          teamB: 'Australia',
          status: 'LIVE',
          currentInnings: 1,
          lastSeq: 1,
          innings: [
            {
              id: 'inn-1',
              inningsNumber: 1,
              battingTeam: 'India',
              bowlingTeam: 'Australia',
              totalRuns: 1,
              wickets: 0,
              legalBalls: 1,
            },
          ],
        },
      }),
      getMatchBallsBefore: async (_id, { before }) => {
        if (before === 2) {
          return {
            balls: [makeBall({ seq: 1, batterRuns: 1 })],
            pagination: { hasMore: false, nextBefore: 1 },
          };
        }
        return { balls: [], pagination: { hasMore: false } };
      },
      getAllMatchBallsSince: async (_id, since) => {
        recoveredSinceCalls.push(since);
        if (since === 1) {
          return [
            makeBall({ seq: 2, ballNumber: 2, batterRuns: 4 }),
            makeBall({ seq: 3, ballNumber: 3, wideRuns: 1, isLegal: false }),
          ];
        }
        return [];
      },
    };

    const controller = createLiveMatchController({
      matchId: 'match-1',
      api,
      dispatch,
      getLastSeq: () => lastSeq,
      setLastSeq: (seq) => {
        lastSeq = seq;
      },
      baseReconnectMs: 20,
      maxReconnectMs: 50,
      createSocket: (url) => {
        const ws = {
          url,
          closed: false,
          close() {
            this.closed = true;
          },
        };
        sockets.push(ws);
        return ws;
      },
    });

    await controller.start();
    assert.equal(sockets.length, 1);
    assert.match(sockets[0].url, /\/ws\?matchId=match-1&since=1$/);
    sockets[0].onopen();
    assert.equal(state.connectionStatus, 'live');

    // Simulate gap: seq 4 arrives while lastSeq is 1 -> recovers seq 2 & 3 first
    sockets[0].onmessage({
      data: JSON.stringify({
        type: 'ball',
        data: makeBall({ seq: 4, ballNumber: 3, batterRuns: 6 }),
      }),
    });
    // Wait for async queue
    await new Promise((resolve) => setTimeout(resolve, 20));

    assert.deepEqual(recoveredSinceCalls, [1]);
    assert.deepEqual(
      state.balls.map((b) => b.seq),
      [1, 2, 3, 4]
    );
    assert.equal(state.innings[0].totalRuns, 12);

    // Duplicate seq 3 is ignored
    sockets[0].onmessage({
      data: JSON.stringify({
        type: 'ball',
        data: makeBall({ seq: 3, ballNumber: 3, wideRuns: 1, isLegal: false }),
      }),
    });
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(state.balls.length, 4);

    // Unexpected close triggers reconnect with since=4
    sockets[0].onclose();
    assert.equal(state.connectionStatus, 'reconnecting');
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.equal(sockets.length, 2);
    assert.match(sockets[1].url, /\/ws\?matchId=match-1&since=4$/);

    // Stop closes active socket and sets offline
    controller.stop();
    assert.equal(sockets[1].closed, true);
    assert.equal(state.connectionStatus, 'offline');
  });

  test('buildMatchWsUrl constructs valid WS URL', () => {
    const url = buildMatchWsUrl('match-abc', 45);
    assert.equal(url, 'ws://localhost:5000/ws?matchId=match-abc&since=45');
  });

  test('recent overs (current + 2 previous), commentary grouping, PREPEND_OLDER_BALLS, and post-auth redirects', () => {
    const balls = [
      // Over 0 (6 legal + 1 wide = 7 events)
      makeBall({ seq: 1, overNumber: 0, ballNumber: 1, batterRuns: 1 }),
      makeBall({ seq: 2, overNumber: 0, ballNumber: 2, wideRuns: 1, isLegal: false }),
      makeBall({ seq: 3, overNumber: 0, ballNumber: 2, batterRuns: 4 }),
      makeBall({ seq: 4, overNumber: 0, ballNumber: 3, batterRuns: 0 }),
      makeBall({ seq: 5, overNumber: 0, ballNumber: 4, batterRuns: 2 }),
      makeBall({ seq: 6, overNumber: 0, ballNumber: 5, batterRuns: 0 }),
      makeBall({ seq: 7, overNumber: 0, ballNumber: 6, batterRuns: 1 }),
      // Over 1 (6 legal)
      makeBall({ seq: 8, overNumber: 1, ballNumber: 1, batterRuns: 6 }),
      makeBall({ seq: 9, overNumber: 1, ballNumber: 2, batterRuns: 0 }),
      makeBall({ seq: 10, overNumber: 1, ballNumber: 3, batterRuns: 1 }),
      makeBall({ seq: 11, overNumber: 1, ballNumber: 4, batterRuns: 0 }),
      makeBall({ seq: 12, overNumber: 1, ballNumber: 5, batterRuns: 0 }),
      makeBall({ seq: 13, overNumber: 1, ballNumber: 6, batterRuns: 1 }),
      // Over 2 (6 legal)
      makeBall({ seq: 14, overNumber: 2, ballNumber: 1, batterRuns: 0 }),
      makeBall({ seq: 15, overNumber: 2, ballNumber: 2, batterRuns: 4 }),
      makeBall({ seq: 16, overNumber: 2, ballNumber: 3, batterRuns: 0 }),
      makeBall({ seq: 17, overNumber: 2, ballNumber: 4, batterRuns: 1 }),
      makeBall({ seq: 18, overNumber: 2, ballNumber: 5, batterRuns: 0 }),
      makeBall({ seq: 19, overNumber: 2, ballNumber: 6, batterRuns: 2 }),
      // Over 3 (in progress: 1 legal)
      makeBall({ seq: 20, overNumber: 3, ballNumber: 1, batterRuns: 4 }),
    ];

    const recent = getRecentOvers(balls, 3);
    assert.deepEqual(
      recent.map((o) => o.overNumber),
      [3, 2, 1]
    );
    assert.equal(recent[0].isCurrent, true);
    assert.equal(recent[1].isCurrent, false);
    assert.equal(recent[2].isCurrent, false);

    const grouped = groupOversForCommentary(balls);
    assert.equal(grouped[0].overNumber, 3);
    assert.deepEqual(
      grouped[3].balls.map((b) => b.seq),
      [7, 6, 5, 4, 3, 2, 1]
    );

    // PREPEND_OLDER_BALLS deduplicates and preserves ascending state.balls order
    let state = matchReducer(INITIAL_MATCH_STATE, {
      type: 'LOAD_SUCCESS',
      payload: {
        match: {
          id: 'match-1',
          title: 'Test',
          teamA: 'India',
          teamB: 'Australia',
          status: 'LIVE',
          currentInnings: 1,
          lastSeq: 20,
          innings: [],
        },
        balls: balls.slice(10),
        hasOlderBalls: true,
      },
    });
    state = matchReducer(state, {
      type: 'PREPEND_OLDER_BALLS',
      payload: { balls: balls.slice(0, 12), hasOlderBalls: false },
    });
    assert.equal(state.balls.length, 20);
    assert.equal(state.earliestLoadedSeq, 1);
    assert.equal(state.hasOlderBalls, false);

    // Routing & post-auth redirect back to match + tab
    const target = resolvePostAuthTarget({
      route: 'matchDetail',
      matchId: 'match-1',
      tab: 'predictions',
    });
    assert.equal(routeToPath(target.route, target.matchId, target.tab), '/matches/match-1?tab=predictions');
    assert.deepEqual(parseLocation('/matches/match-1', '?tab=chat'), {
      route: 'matchDetail',
      matchId: 'match-1',
      tab: 'chat',
    });
  });

  test('commentary over expand/collapse independently toggles older overs when totalOvers > 2', () => {
    const context = { latestOverNumber: 3, totalOvers: 4 };
    let overrides = {};

    // Latest over expanded by default; older overs collapsed by default
    assert.equal(resolveOverExpanded(3, { ...context, overrides }), true);
    assert.equal(resolveOverExpanded(2, { ...context, overrides }), false);
    assert.equal(resolveOverExpanded(1, { ...context, overrides }), false);
    assert.equal(resolveOverExpanded(0, { ...context, overrides }), false);

    // Expanding older over 1 only expands over 1
    overrides = toggleOverExpansion(overrides, 1, context);
    assert.equal(resolveOverExpanded(1, { ...context, overrides }), true);
    assert.equal(resolveOverExpanded(2, { ...context, overrides }), false);
    assert.equal(resolveOverExpanded(0, { ...context, overrides }), false);
    assert.equal(resolveOverExpanded(3, { ...context, overrides }), true);

    // Expanding older over 0 keeps over 1 expanded
    overrides = toggleOverExpansion(overrides, 0, context);
    assert.equal(resolveOverExpanded(0, { ...context, overrides }), true);
    assert.equal(resolveOverExpanded(1, { ...context, overrides }), true);

    // Collapsing over 1 does not affect over 0 or latest over 3
    overrides = toggleOverExpansion(overrides, 1, context);
    assert.equal(resolveOverExpanded(1, { ...context, overrides }), false);
    assert.equal(resolveOverExpanded(0, { ...context, overrides }), true);
    assert.equal(resolveOverExpanded(3, { ...context, overrides }), true);

    // Collapsing and re-expanding latest over 3 works as expected
    overrides = toggleOverExpansion(overrides, 3, context);
    assert.equal(resolveOverExpanded(3, { ...context, overrides }), false);
    overrides = toggleOverExpansion(overrides, 3, context);
    assert.equal(resolveOverExpanded(3, { ...context, overrides }), true);
  });

  test('matchReducer completes match immediately when chasing team reaches target and ignores post-completion balls', () => {
    let state = matchReducer(INITIAL_MATCH_STATE, {
      type: 'LOAD_SUCCESS',
      payload: {
        match: {
          id: 'm-chase',
          title: 'IND vs AUS',
          teamA: 'India',
          teamB: 'Australia',
          status: 'LIVE',
          currentInnings: 2,
          lastSeq: 10,
          innings: [
            { id: 'inn-1', inningsNumber: 1, battingTeam: 'India', bowlingTeam: 'Australia', totalRuns: 180, wickets: 5, legalBalls: 120 },
            { id: 'inn-2', inningsNumber: 2, battingTeam: 'Australia', bowlingTeam: 'India', totalRuns: 180, wickets: 4, legalBalls: 104 },
          ],
        },
        balls: [],
      },
    });

    state = matchReducer(state, {
      type: 'APPLY_BALL_EVENT',
      payload: {
        id: 'b-win',
        matchId: 'm-chase',
        inningsId: 'inn-2',
        seq: 11,
        overNumber: 17,
        ballNumber: 3,
        batterRuns: 1,
        wideRuns: 0,
        noBallRuns: 0,
        byeRuns: 0,
        legByeRuns: 0,
        penaltyRuns: 0,
        totalRuns: 1,
        isLegal: true,
        dismissalType: null,
      },
    });

    assert.equal(state.match.status, 'COMPLETED');
    assert.equal(state.match.result.winner, 'Australia');
    assert.equal(state.match.result.resultText, 'Australia won by 6 wickets');
    assert.equal(state.lastProcessedSeq, 11);

    // Post-completion ball is ignored
    state = matchReducer(state, {
      type: 'APPLY_BALL_EVENT',
      payload: {
        id: 'b-extra',
        matchId: 'm-chase',
        inningsId: 'inn-2',
        seq: 12,
        overNumber: 17,
        ballNumber: 4,
        batterRuns: 4,
        wideRuns: 0,
        noBallRuns: 0,
        byeRuns: 0,
        legByeRuns: 0,
        penaltyRuns: 0,
        totalRuns: 4,
        isLegal: true,
        dismissalType: null,
      },
    });
    assert.equal(state.lastProcessedSeq, 11);
    assert.equal(state.innings[1].totalRuns, 181);
  });

  test('matchReducer MATCH_RESET clears old score, balls, commentary, and resets sequence tracking', () => {
    const completedState = matchReducer(INITIAL_MATCH_STATE, {
      type: 'LOAD_SUCCESS',
      payload: {
        match: {
          id: '00000000-0000-4000-8000-000000000001',
          title: 'India vs Australia (Demo)',
          teamA: 'India',
          teamB: 'Australia',
          status: 'COMPLETED',
          currentInnings: 2,
          lastSeq: 50,
          innings: [
            { id: 'old-inn-1', inningsNumber: 1, battingTeam: 'India', bowlingTeam: 'Australia', totalRuns: 180, wickets: 5, legalBalls: 120 },
          ],
        },
        balls: [{ id: 'old-b1', seq: 50, inningsId: 'old-inn-1', overNumber: 8, ballNumber: 2, totalRuns: 4, isLegal: true }],
        commentary: [{ ballEventId: 'old-b1', seq: 50, text: 'Old four', status: 'COMPLETED' }],
      },
    });

    const resetState = matchReducer(completedState, {
      type: 'MATCH_RESET',
      payload: {
        match: {
          id: '00000000-0000-4000-8000-000000000001',
          title: 'India vs Australia (Demo)',
          teamA: 'India',
          teamB: 'Australia',
          status: 'LIVE',
          currentInnings: 1,
          lastSeq: 0,
          innings: [
            { id: 'new-inn-1', inningsNumber: 1, battingTeam: 'India', bowlingTeam: 'Australia', totalRuns: 0, wickets: 0, legalBalls: 0 },
          ],
        },
      },
    });

    assert.equal(resetState.match.status, 'LIVE');
    assert.equal(resetState.match.currentInnings, 1);
    assert.equal(resetState.match.lastSeq, 0);
    assert.equal(resetState.match.result, null);
    assert.equal(resetState.balls.length, 0);
    assert.equal(resetState.lastProcessedSeq, 0);
    assert.deepEqual(resetState.commentaryBySeq, {});
    assert.equal(resetState.innings[0].id, 'new-inn-1');
  });
});
