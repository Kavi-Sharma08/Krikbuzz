import { useEffect, useReducer, useRef, useState } from 'react';
import { useAuth } from '../auth/useAuth.js';
import {
  loadOfflineScorecard,
  saveOfflineScorecard,
} from '../pwa/offlineScorecardCache.js';
import { useConnectivity } from '../pwa/useConnectivity.js';
import { MAX_LEGAL_BALLS_PER_INNINGS, MAX_WICKETS_PER_INNINGS } from '../utils/cricket.js';
import { INITIAL_MATCH_STATE, matchReducer } from './matchState.js';

const INITIAL_HISTORY_PAGE_SIZE = 30;
const OLDER_HISTORY_PAGE_SIZE = 30;

export function buildMatchWsUrl(matchId, since) {
  const explicitWs =
    typeof import.meta !== 'undefined' ? import.meta.env?.VITE_WS_BASE_URL : undefined;
  let wsBase = explicitWs;

  if (!wsBase) {
    const apiBase =
      (typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_BASE_URL) ||
      'http://localhost:5000/api';
    const origin = apiBase.replace(/\/api\/?$/, '');
    wsBase = origin.replace(/^http/, 'ws');
  }

  const normalizedBase = wsBase.replace(/\/$/, '');
  return `${normalizedBase}/ws?matchId=${encodeURIComponent(matchId)}&since=${since}`;
}

export function createLiveMatchController({
  matchId,
  api,
  dispatch,
  createSocket = (url) => new WebSocket(url),
  getLastSeq,
  setLastSeq,
  baseReconnectMs = 1000,
  maxReconnectMs = 15000,
}) {
  let disposed = false;
  let socket = null;
  let reconnectTimer = null;
  let reconnectAttempts = 0;
  let processingChain = Promise.resolve();
  let knownInningsIds = new Set();

  async function refreshScorecard() {
    if (!api.getMatchScorecard) {
      return;
    }
    try {
      const scorecard = await api.getMatchScorecard(matchId);
      if (!disposed) {
        dispatch({ type: 'SET_SCORECARD', payload: scorecard });
      }
    } catch {
      // Keep existing scorecard if background refresh fails; live score still updates.
    }
  }

  async function syncSnapshot() {
    const { match } = await api.getMatch(matchId);
    if (disposed) {
      return;
    }
    knownInningsIds = new Set((match.innings || []).map((inn) => inn.id));
    dispatch({ type: 'SYNC_MATCH_SNAPSHOT', payload: { match } });
  }

  async function applyIncomingEvent(event) {
    if (disposed || !event || typeof event.seq !== 'number') {
      return;
    }

    const currentSeq = getLastSeq();
    if (event.seq <= currentSeq) {
      return;
    }

    let hadGap = false;
    if (event.seq > currentSeq + 1) {
      hadGap = true;
      const [recovered, commentaryRes] = await Promise.all([
        api.getAllMatchBallsSince(matchId, currentSeq),
        api.getMatchCommentary
          ? api
              .getMatchCommentary(matchId, { since: currentSeq, limit: 100 })
              .catch(() => ({ items: [] }))
          : Promise.resolve({ items: [] }),
      ]);
      if (disposed) {
        return;
      }
      if (recovered.length > 0) {
        dispatch({ type: 'APPLY_BALL_BATCH', payload: recovered });
        const maxRecovered = recovered[recovered.length - 1].seq;
        if (maxRecovered > getLastSeq()) {
          setLastSeq(maxRecovered);
        }
      }
      if (commentaryRes?.items?.length > 0) {
        dispatch({ type: 'UPSERT_COMMENTARY_BATCH', payload: commentaryRes.items });
      }
    }

    if (event.seq > getLastSeq()) {
      dispatch({ type: 'APPLY_BALL_EVENT', payload: event });
      setLastSeq(event.seq);
    }

    const isNewInnings = !knownInningsIds.has(event.inningsId);
    const isOverComplete = event.isLegal && event.ballNumber === 6;
    const isWicket = Boolean(event.dismissalType);

    if (
      isNewInnings ||
      (event.isLegal &&
        event.overNumber * 6 + event.ballNumber >= MAX_LEGAL_BALLS_PER_INNINGS) ||
      (isWicket && MAX_WICKETS_PER_INNINGS > 0)
    ) {
      await syncSnapshot();
    }

    // Refresh full scorecard only on structural changes rather than every ball.
    if (hadGap || isNewInnings || isWicket || isOverComplete) {
      await refreshScorecard();
    }
  }

  function scheduleReconnect() {
    if (disposed || reconnectTimer) {
      return;
    }

    const delay = Math.min(baseReconnectMs * 2 ** reconnectAttempts, maxReconnectMs);
    reconnectAttempts += 1;
    dispatch({ type: 'SET_CONNECTION_STATUS', payload: 'reconnecting' });

    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (!disposed) {
        connectSocket();
      }
    }, delay);
  }

  function connectSocket() {
    if (disposed) {
      return;
    }

    dispatch({
      type: 'SET_CONNECTION_STATUS',
      payload: reconnectAttempts > 0 ? 'reconnecting' : 'connecting',
    });

    const url = buildMatchWsUrl(matchId, getLastSeq());
    const ws = createSocket(url);
    socket = ws;

    ws.onopen = () => {
      if (disposed) {
        ws.close();
        return;
      }
      reconnectAttempts = 0;
      dispatch({ type: 'SET_CONNECTION_STATUS', payload: 'live' });
    };

    ws.onmessage = (messageEvent) => {
      if (disposed) {
        return;
      }
      let payload;
      try {
        payload = JSON.parse(messageEvent.data);
      } catch {
        return;
      }

      if (payload?.type === 'connected') {
        dispatch({ type: 'SET_CONNECTION_STATUS', payload: 'live' });
        return;
      }

      if (payload?.type === 'over_settled' || payload?.type === 'leaderboard_updated') {
        dispatch({ type: 'OVER_SETTLED', payload: payload.data });
        return;
      }

      if (payload?.type === 'chat_message' && payload.data) {
        dispatch({ type: 'RECEIVE_CHAT_MESSAGE', payload: payload.data });
        return;
      }

      if (payload?.type === 'commentary' && payload.data) {
        dispatch({ type: 'UPSERT_COMMENTARY', payload: payload.data });
        return;
      }

      if (payload?.type === 'match_reset' && payload.data) {
        dispatch({
          type: 'MATCH_RESET',
          payload: payload.data,
        });
        return;
      }

      if (payload?.type === 'match_completed' && payload.data) {
        dispatch({
          type: 'MATCH_COMPLETED',
          payload: payload.data,
        });
        return;
      }

      if (payload?.type === 'innings_summary' && payload.inningsId) {
        dispatch({
          type: 'UPSERT_INNINGS_SUMMARY',
          payload: {
            matchId: payload.matchId,
            inningsId: payload.inningsId,
            status: 'COMPLETED',
            summary: payload.summary,
            generatedAt: payload.generatedAt,
          },
        });
        return;
      }

      if (payload?.type === 'ball' && payload.data) {
        processingChain = processingChain
          .then(() => applyIncomingEvent(payload.data))
          .catch(() => {
            if (!disposed) {
              dispatch({ type: 'SET_CONNECTION_STATUS', payload: 'reconnecting' });
            }
          });
      }
    };

    ws.onerror = () => {
      if (!disposed) {
        dispatch({ type: 'SET_CONNECTION_STATUS', payload: 'reconnecting' });
      }
    };

    ws.onclose = () => {
      if (socket === ws) {
        socket = null;
      }
      if (!disposed) {
        scheduleReconnect();
      }
    };
  }

  async function start() {
    dispatch({ type: 'LOAD_START' });
    try {
      const [{ match }, scorecard] = await Promise.all([
        api.getMatch(matchId),
        api.getMatchScorecard ? api.getMatchScorecard(matchId).catch(() => null) : Promise.resolve(null),
      ]);
      if (disposed) {
        return;
      }

      const initialBefore = (match.lastSeq || 0) + 1;
      const [page, commentaryPage] = await Promise.all([
        api.getMatchBallsBefore(matchId, {
          before: initialBefore,
          limit: INITIAL_HISTORY_PAGE_SIZE,
        }),
        api.getMatchCommentary
          ? api
              .getMatchCommentary(matchId, {
                before: initialBefore,
                limit: INITIAL_HISTORY_PAGE_SIZE,
              })
              .catch(() => ({ items: [] }))
          : Promise.resolve({ items: [] }),
      ]);

      if (disposed) {
        return;
      }

      const balls = page.balls || [];
      const commentary = commentaryPage?.items || [];
      const hasOlderBalls = Boolean(page.pagination?.hasMore);

      knownInningsIds = new Set((match.innings || []).map((inn) => inn.id));
      const latestSeq =
        balls.length > 0 ? balls[balls.length - 1].seq : match.lastSeq || 0;
      setLastSeq(latestSeq);

      const completedInnings = (match.innings || []).filter(
        (inn) =>
          inn.wickets >= MAX_WICKETS_PER_INNINGS ||
          inn.legalBalls >= MAX_LEGAL_BALLS_PER_INNINGS
      );

      let inningsSummariesById = {};
      if (api.getInningsSummary && completedInnings.length > 0) {
        const fetched = await Promise.all(
          completedInnings.map((inn) =>
            api.getInningsSummary(matchId, inn.id).catch(() => null)
          )
        );
        for (const item of fetched) {
          if (item?.inningsId) {
            inningsSummariesById[item.inningsId] = item;
          }
        }
      }

      if (disposed) {
        return;
      }

      dispatch({
        type: 'LOAD_SUCCESS',
        payload: {
          match,
          balls,
          commentary,
          inningsSummariesById,
          hasOlderBalls,
          scorecard,
        },
      });

      saveOfflineScorecard(matchId, { match, scorecard, balls });

      connectSocket();
    } catch (error) {
      if (!disposed) {
        const cached = loadOfflineScorecard(matchId);
        if (cached) {
          dispatch({
            type: 'LOAD_OFFLINE_CACHE',
            payload: cached,
          });
        } else {
          dispatch({
            type: 'LOAD_ERROR',
            payload: error.message || 'Failed to load match details',
          });
        }
      }
    }
  }

  function stop() {
    disposed = true;
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (socket) {
      socket.onopen = null;
      socket.onmessage = null;
      socket.onerror = null;
      socket.onclose = null;
      socket.close();
      socket = null;
    }
    dispatch({ type: 'SET_CONNECTION_STATUS', payload: 'offline' });
  }

  return { start, stop, applyIncomingEvent };
}

export function useLiveMatch(matchId) {
  const { api } = useAuth();
  const { isOnline } = useConnectivity();
  const [state, dispatch] = useReducer(matchReducer, INITIAL_MATCH_STATE);
  const [refreshTick, setRefreshTick] = useState(0);
  const lastSeqRef = useRef(0);
  const prevOnlineRef = useRef(isOnline);

  useEffect(() => {
    if (!prevOnlineRef.current && isOnline && state.isOfflineData) {
      setRefreshTick((t) => t + 1);
    }
    prevOnlineRef.current = isOnline;
  }, [isOnline, state.isOfflineData]);

  useEffect(() => {
    lastSeqRef.current = 0;
    if (!matchId) {
      dispatch({ type: 'LOAD_ERROR', payload: 'Match ID is missing' });
      return undefined;
    }

    const controller = createLiveMatchController({
      matchId,
      api,
      dispatch,
      getLastSeq: () => lastSeqRef.current,
      setLastSeq: (seq) => {
        lastSeqRef.current = seq;
      },
    });

    controller.start();
    return () => controller.stop();
  }, [matchId, api, refreshTick]);

  async function loadOlderBalls() {
    if (
      !matchId ||
      !state.hasOlderBalls ||
      state.loadingOlder ||
      state.earliestLoadedSeq === null
    ) {
      return false;
    }

    dispatch({ type: 'LOAD_OLDER_START' });
    try {
      const [page, commentaryPage] = await Promise.all([
        api.getMatchBallsBefore(matchId, {
          before: state.earliestLoadedSeq,
          limit: OLDER_HISTORY_PAGE_SIZE,
        }),
        api.getMatchCommentary
          ? api
              .getMatchCommentary(matchId, {
                before: state.earliestLoadedSeq,
                limit: OLDER_HISTORY_PAGE_SIZE,
              })
              .catch(() => ({ items: [] }))
          : Promise.resolve({ items: [] }),
      ]);
      dispatch({
        type: 'PREPEND_OLDER_BALLS',
        payload: {
          balls: page.balls || [],
          commentary: commentaryPage?.items || [],
          hasOlderBalls: Boolean(page.pagination?.hasMore),
        },
      });
      return true;
    } catch {
      dispatch({ type: 'LOAD_OLDER_ERROR' });
      return false;
    }
  }

  return {
    ...state,
    loadOlderBalls,
  };
}
