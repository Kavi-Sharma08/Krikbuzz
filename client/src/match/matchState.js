import {
  formatOvers,
  MAX_LEGAL_BALLS_PER_INNINGS,
  MAX_WICKETS_PER_INNINGS,
} from '../utils/cricket.js';

export const INITIAL_MATCH_STATE = {
  match: null,
  innings: [],
  scorecardInnings: [],
  balls: [],
  commentaryBySeq: {},
  inningsSummariesById: {},
  lastProcessedSeq: 0,
  earliestLoadedSeq: null,
  hasOlderBalls: false,
  loadingOlder: false,
  loading: true,
  error: '',
  isOfflineData: false,
  cachedAt: null,
  connectionStatus: 'connecting',
  settlementVersion: 0,
  lastSettlement: null,
  incomingChatMessages: [],
};

function mergeCommentaryItems(existingMap, items = []) {
  if (!Array.isArray(items) || items.length === 0) {
    return existingMap;
  }
  const next = { ...existingMap };
  for (const item of items) {
    if (!item || typeof item.seq !== 'number') {
      continue;
    }
    const prev = next[item.seq];
    if (prev && prev.status === 'COMPLETED' && item.status !== 'COMPLETED') {
      continue;
    }
    next[item.seq] = {
      ballEventId: item.ballEventId || prev?.ballEventId || null,
      seq: item.seq,
      text: item.text ?? null,
      status: item.status || 'PENDING',
    };
  }
  return next;
}

function updateScorecardForBall(scorecardInnings, event) {
  if (!scorecardInnings || scorecardInnings.length === 0) {
    return scorecardInnings;
  }

  return scorecardInnings.map((inn) => {
    if (inn.id !== event.inningsId) {
      return inn;
    }

    const dismissedId = event.dismissalType
      ? event.dismissedPlayerId || event.strikerId
      : null;

    const batting = (inn.batting || []).map((row) => {
      const isDismissedOnBall = Boolean(dismissedId && row.matchPlayerId === dismissedId);
      if (row.matchPlayerId !== event.strikerId && !isDismissedOnBall) {
        return row;
      }
      const isStriker = row.matchPlayerId === event.strikerId;
      const runs = row.runs + (isStriker ? event.batterRuns : 0);
      const ballsFaced =
        row.ballsFaced + (isStriker && event.wideRuns === 0 ? 1 : 0);
      const fours = row.fours + (isStriker && event.batterRuns === 4 ? 1 : 0);
      const sixes = row.sixes + (isStriker && event.batterRuns === 6 ? 1 : 0);
      const isOut = row.isOut || isDismissedOnBall;
      return {
        ...row,
        runs,
        ballsFaced,
        fours,
        sixes,
        strikeRate:
          ballsFaced > 0 ? Number(((runs * 100) / ballsFaced).toFixed(2)) : 0,
        didNotBat: false,
        isOut,
        notOut: !isOut,
      };
    });

    const bowlerConceded =
      event.batterRuns + event.wideRuns + event.noBallRuns;
    const bowling = (inn.bowling || []).map((row) => {
      if (row.matchPlayerId !== event.bowlerId) {
        return row;
      }
      const legalBalls = row.legalBalls + (event.isLegal ? 1 : 0);
      const runsConceded = row.runsConceded + bowlerConceded;
      return {
        ...row,
        legalBalls,
        overs: formatOvers(legalBalls),
        runsConceded,
        wides: row.wides + event.wideRuns,
        noBalls: row.noBalls + event.noBallRuns,
        economyRate:
          legalBalls > 0
            ? Number(((runsConceded * 6) / legalBalls).toFixed(2))
            : 0,
      };
    });

    const extras = inn.extras
      ? {
          wides: inn.extras.wides + event.wideRuns,
          noBalls: inn.extras.noBalls + event.noBallRuns,
          byes: inn.extras.byes + event.byeRuns,
          legByes: inn.extras.legByes + event.legByeRuns,
          penalties: inn.extras.penalties + event.penaltyRuns,
          total:
            inn.extras.total +
            event.wideRuns +
            event.noBallRuns +
            event.byeRuns +
            event.legByeRuns +
            event.penaltyRuns,
        }
      : inn.extras;

    return {
      ...inn,
      totalRuns: inn.totalRuns + event.totalRuns,
      wickets: inn.wickets + (event.dismissalType ? 1 : 0),
      legalBalls: inn.legalBalls + (event.isLegal ? 1 : 0),
      overs: formatOvers(inn.legalBalls + (event.isLegal ? 1 : 0)),
      batting,
      bowling,
      extras,
    };
  });
}

export function computeMatchResultFromInnings(innings = []) {
  const firstInnings = innings.find((inn) => inn.inningsNumber === 1);
  const secondInnings = innings.find((inn) => inn.inningsNumber === 2);
  if (!firstInnings || !secondInnings) {
    return null;
  }

  const target = firstInnings.totalRuns + 1;
  if (secondInnings.totalRuns >= target) {
    const wicketsRemaining = Math.max(0, MAX_WICKETS_PER_INNINGS - secondInnings.wickets);
    return {
      winner: secondInnings.battingTeam,
      isTie: false,
      marginType: 'wickets',
      marginValue: wicketsRemaining,
      target,
      resultText: `${secondInnings.battingTeam} won by ${wicketsRemaining} wicket${
        wicketsRemaining === 1 ? '' : 's'
      }`,
    };
  }

  if (secondInnings.totalRuns === firstInnings.totalRuns) {
    return {
      winner: null,
      isTie: true,
      marginType: 'tie',
      marginValue: 0,
      target,
      resultText: 'Match tied',
    };
  }

  const runsMargin = firstInnings.totalRuns - secondInnings.totalRuns;
  return {
    winner: firstInnings.battingTeam,
    isTie: false,
    marginType: 'runs',
    marginValue: runsMargin,
    target,
    resultText: `${firstInnings.battingTeam} won by ${runsMargin} run${
      runsMargin === 1 ? '' : 's'
    }`,
  };
}

function applySingleBall(state, event) {
  if (!event || typeof event.seq !== 'number') {
    return state;
  }
  if (state.match?.status === 'COMPLETED') {
    return state;
  }
  if (event.seq <= state.lastProcessedSeq) {
    return state;
  }

  const balls = [...state.balls, event];
  let inningsUpdated = false;

  const innings = state.innings.map((inn) => {
    if (inn.id !== event.inningsId) {
      return inn;
    }
    inningsUpdated = true;
    return {
      ...inn,
      totalRuns: inn.totalRuns + event.totalRuns,
      wickets: inn.wickets + (event.dismissalType ? 1 : 0),
      legalBalls: inn.legalBalls + (event.isLegal ? 1 : 0),
    };
  });

  if (!inningsUpdated && state.match) {
    const nextInningsNumber = state.innings.length + 1;
    const battingTeam =
      nextInningsNumber === 1 ? state.match.teamA : state.match.teamB;
    const bowlingTeam =
      nextInningsNumber === 1 ? state.match.teamB : state.match.teamA;

    innings.push({
      id: event.inningsId,
      inningsNumber: nextInningsNumber,
      battingTeam,
      bowlingTeam,
      totalRuns: event.totalRuns,
      wickets: event.dismissalType ? 1 : 0,
      legalBalls: event.isLegal ? 1 : 0,
    });
  }

  let match = state.match ? { ...state.match, lastSeq: event.seq } : null;
  if (match) {
    const activeInnings = innings.find((inn) => inn.id === event.inningsId);
    if (activeInnings) {
      match.currentInnings = activeInnings.inningsNumber;
      const firstInnings = innings.find((inn) => inn.inningsNumber === 1);
      const isTargetReached =
        activeInnings.inningsNumber === 2 &&
        Boolean(firstInnings) &&
        activeInnings.totalRuns >= firstInnings.totalRuns + 1;
      const isComplete =
        activeInnings.wickets >= MAX_WICKETS_PER_INNINGS ||
        activeInnings.legalBalls >= MAX_LEGAL_BALLS_PER_INNINGS ||
        isTargetReached;
      if (isComplete && activeInnings.inningsNumber === 2) {
        match.status = 'COMPLETED';
        match.result = computeMatchResultFromInnings(innings);
      }
    }
  }

  return {
    ...state,
    match,
    innings,
    scorecardInnings: updateScorecardForBall(state.scorecardInnings, event),
    balls,
    lastProcessedSeq: event.seq,
  };
}

export function matchReducer(state, action) {
  switch (action.type) {
    case 'LOAD_START':
      return {
        ...INITIAL_MATCH_STATE,
        loading: true,
        connectionStatus: 'connecting',
      };
    case 'LOAD_SUCCESS': {
      const { match, balls, hasOlderBalls = false, scorecard = null } = action.payload;
      const sortedBalls = [...balls].sort((a, b) => a.seq - b.seq);
      const lastBallSeq =
        sortedBalls.length > 0 ? sortedBalls[sortedBalls.length - 1].seq : 0;
      const earliestSeq = sortedBalls.length > 0 ? sortedBalls[0].seq : null;

      return {
        ...state,
        match: {
          id: match.id,
          title: match.title,
          teamA: match.teamA,
          teamB: match.teamB,
          status: match.status,
          currentInnings: match.currentInnings,
          lastSeq: Math.max(match.lastSeq || 0, lastBallSeq),
          result:
            match.result ??
            (match.status === 'COMPLETED'
              ? computeMatchResultFromInnings(match.innings || [])
              : null),
        },
        innings: match.innings || [],
        scorecardInnings: scorecard?.innings || [],
        balls: sortedBalls,
        commentaryBySeq: mergeCommentaryItems({}, action.payload.commentary || []),
        inningsSummariesById: action.payload.inningsSummariesById || {},
        lastProcessedSeq: lastBallSeq,
        earliestLoadedSeq: earliestSeq,
        hasOlderBalls,
        loadingOlder: false,
        loading: false,
        error: '',
        isOfflineData: false,
        cachedAt: Date.now(),
      };
    }
    case 'LOAD_OFFLINE_CACHE': {
      const { match, scorecard, balls = [], cachedAt } = action.payload;
      const sortedBalls = [...balls].sort((a, b) => a.seq - b.seq);
      const lastBallSeq =
        sortedBalls.length > 0 ? sortedBalls[sortedBalls.length - 1].seq : 0;
      return {
        ...state,
        match,
        innings: match.innings || [],
        scorecardInnings: scorecard?.innings || [],
        balls: sortedBalls,
        lastProcessedSeq: lastBallSeq,
        earliestLoadedSeq: sortedBalls.length > 0 ? sortedBalls[0].seq : null,
        hasOlderBalls: false,
        loadingOlder: false,
        loading: false,
        error: '',
        isOfflineData: true,
        cachedAt: cachedAt ?? null,
        connectionStatus: 'offline',
      };
    }
    case 'SET_SCORECARD':
      return {
        ...state,
        scorecardInnings: action.payload?.innings || state.scorecardInnings,
      };
    case 'OVER_SETTLED':
      return {
        ...state,
        settlementVersion: state.settlementVersion + 1,
        lastSettlement: action.payload || state.lastSettlement,
      };
    case 'RECEIVE_CHAT_MESSAGE': {
      const msg = action.payload;
      if (!msg?.id || state.incomingChatMessages.some((m) => m.id === msg.id)) {
        return state;
      }
      return {
        ...state,
        incomingChatMessages: [...state.incomingChatMessages, msg],
      };
    }
    case 'UPSERT_COMMENTARY': {
      return {
        ...state,
        commentaryBySeq: mergeCommentaryItems(state.commentaryBySeq, [action.payload]),
      };
    }
    case 'UPSERT_COMMENTARY_BATCH': {
      return {
        ...state,
        commentaryBySeq: mergeCommentaryItems(state.commentaryBySeq, action.payload || []),
      };
    }
    case 'UPSERT_INNINGS_SUMMARY': {
      const item = action.payload;
      if (!item?.inningsId) {
        return state;
      }
      const prev = state.inningsSummariesById[item.inningsId];
      if (prev?.status === 'COMPLETED' && item.status !== 'COMPLETED') {
        return state;
      }
      return {
        ...state,
        inningsSummariesById: {
          ...state.inningsSummariesById,
          [item.inningsId]: {
            ...prev,
            ...item,
            status: item.status || (item.summary ? 'COMPLETED' : prev?.status || 'PENDING'),
          },
        },
      };
    }
    case 'LOAD_OLDER_START':
      return {
        ...state,
        loadingOlder: true,
      };
    case 'PREPEND_OLDER_BALLS': {
      const { balls: olderBalls, hasOlderBalls, commentary = [] } = action.payload;
      const existingSeqs = new Set(state.balls.map((b) => b.seq));
      const uniqueOlder = olderBalls
        .filter((b) => !existingSeqs.has(b.seq))
        .sort((a, b) => a.seq - b.seq);
      const merged = [...uniqueOlder, ...state.balls];
      return {
        ...state,
        balls: merged,
        commentaryBySeq: mergeCommentaryItems(state.commentaryBySeq, commentary),
        earliestLoadedSeq: merged.length > 0 ? merged[0].seq : state.earliestLoadedSeq,
        hasOlderBalls,
        loadingOlder: false,
      };
    }
    case 'LOAD_OLDER_ERROR':
      return {
        ...state,
        loadingOlder: false,
      };
    case 'LOAD_ERROR':
      return {
        ...state,
        loading: false,
        error: action.payload,
        connectionStatus: 'offline',
      };
    case 'SET_CONNECTION_STATUS':
      return {
        ...state,
        connectionStatus: action.payload,
      };
    case 'APPLY_BALL_EVENT':
      return applySingleBall(state, action.payload);
    case 'APPLY_BALL_BATCH': {
      const sorted = [...action.payload].sort((a, b) => a.seq - b.seq);
      let nextState = state;
      for (const event of sorted) {
        nextState = applySingleBall(nextState, event);
      }
      return nextState;
    }
    case 'SYNC_MATCH_SNAPSHOT': {
      const { match } = action.payload;
      const nextInnings = match.innings || state.innings;
      return {
        ...state,
        match: {
          id: match.id,
          title: match.title,
          teamA: match.teamA,
          teamB: match.teamB,
          status: match.status,
          currentInnings: match.currentInnings,
          lastSeq: Math.max(match.lastSeq || 0, state.lastProcessedSeq),
          result:
            match.result ??
            (match.status === 'COMPLETED'
              ? computeMatchResultFromInnings(nextInnings)
              : null),
        },
        innings: nextInnings,
      };
    }
    case 'MATCH_COMPLETED': {
      if (!state.match) {
        return state;
      }
      return {
        ...state,
        match: {
          ...state.match,
          status: 'COMPLETED',
          result:
            action.payload?.result ?? computeMatchResultFromInnings(state.innings),
        },
      };
    }
    case 'MATCH_RESET': {
      const resetMatch = action.payload?.match;
      if (!resetMatch) {
        return state;
      }
      return {
        ...INITIAL_MATCH_STATE,
        loading: false,
        connectionStatus: state.connectionStatus,
        match: {
          id: resetMatch.id,
          title: resetMatch.title,
          teamA: resetMatch.teamA,
          teamB: resetMatch.teamB,
          status: resetMatch.status,
          currentInnings: resetMatch.currentInnings,
          lastSeq: resetMatch.lastSeq ?? 0,
          result: null,
        },
        innings: resetMatch.innings || [],
        settlementVersion: state.settlementVersion + 1,
      };
    }
    default:
      return state;
  }
}
