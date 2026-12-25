import { useCallback, useEffect, useReducer, useRef } from 'react';
import { useAuth } from '../auth/useAuth.js';
import {
  INITIAL_NOTIFICATION_STATE,
  notificationReducer,
} from './notificationState.js';

export function buildNotificationWsUrl(token) {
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
  return `${normalizedBase}/ws/notifications?token=${encodeURIComponent(token)}`;
}

export function useInAppNotifications() {
  const { api, isAuthenticated, token, user } = useAuth();
  const [state, dispatch] = useReducer(
    notificationReducer,
    INITIAL_NOTIFICATION_STATE
  );
  const toastTimerRef = useRef(null);

  useEffect(() => {
    if (!isAuthenticated || !token || !user?.id) {
      dispatch({ type: 'RESET' });
      return undefined;
    }

    let disposed = false;
    let socket = null;
    let reconnectTimer = null;
    let attempts = 0;

    dispatch({ type: 'RESET' });

    api
      .getInAppUnreadCount()
      .then((res) => {
        if (!disposed) {
          dispatch({ type: 'SET_UNREAD_COUNT', payload: res.unreadCount ?? 0 });
        }
      })
      .catch(() => {});

    function connectWs() {
      if (disposed) return;
      const ws = new WebSocket(buildNotificationWsUrl(token));
      socket = ws;

      ws.onopen = () => {
        attempts = 0;
      };

      ws.onmessage = (event) => {
        if (disposed) return;
        let payload;
        try {
          payload = JSON.parse(event.data);
        } catch {
          return;
        }
        if (payload?.type === 'notification:new' && payload.data) {
          dispatch({ type: 'RECEIVE_WS_NOTIFICATION', payload: payload.data });
          if (toastTimerRef.current) {
            clearTimeout(toastTimerRef.current);
          }
          toastTimerRef.current = setTimeout(() => {
            dispatch({ type: 'DISMISS_TOAST' });
          }, 5000);
        }
      };

      ws.onclose = () => {
        if (socket === ws) {
          socket = null;
        }
        if (!disposed) {
          const delay = Math.min(1000 * 2 ** attempts, 15000);
          attempts += 1;
          reconnectTimer = setTimeout(connectWs, delay);
        }
      };
    }

    connectWs();

    return () => {
      disposed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      if (socket) {
        socket.onopen = null;
        socket.onmessage = null;
        socket.onclose = null;
        socket.close();
      }
    };
  }, [api, isAuthenticated, token, user?.id]);

  const loadInitial = useCallback(async () => {
    if (!isAuthenticated || state.loadingInitial) return;
    dispatch({ type: 'LOAD_INITIAL_START' });
    try {
      const res = await api.getInAppNotifications({ limit: 10 });
      dispatch({ type: 'LOAD_INITIAL_SUCCESS', payload: res });
    } catch (err) {
      dispatch({
        type: 'LOAD_INITIAL_ERROR',
        payload: err.message || 'Unable to load notifications',
      });
    }
  }, [api, isAuthenticated, state.loadingInitial]);

  const loadMore = useCallback(async () => {
    if (
      !isAuthenticated ||
      state.loadingMore ||
      !state.hasMore ||
      !state.nextCursor
    ) {
      return;
    }
    dispatch({ type: 'LOAD_MORE_START' });
    try {
      const res = await api.getInAppNotifications({
        cursor: state.nextCursor,
        limit: 10,
      });
      dispatch({ type: 'LOAD_MORE_SUCCESS', payload: res });
    } catch (err) {
      dispatch({
        type: 'LOAD_MORE_ERROR',
        payload: err.message || 'Unable to load more notifications',
      });
    }
  }, [api, isAuthenticated, state.loadingMore, state.hasMore, state.nextCursor]);

  const markRead = useCallback(
    async (id) => {
      if (!id) return;
      dispatch({ type: 'MARK_READ', payload: { id } });
      try {
        const res = await api.markInAppNotificationRead(id);
        dispatch({
          type: 'MARK_READ',
          payload: { id, unreadCount: res.unreadCount },
        });
      } catch {
        // Ignore transient failure; optimistic state remains
      }
    },
    [api]
  );

  const markAllRead = useCallback(async () => {
    dispatch({ type: 'MARK_ALL_READ' });
    try {
      await api.markAllInAppNotificationsRead();
    } catch {
      // Reload on next open if failed
    }
  }, [api]);

  const deleteNotification = useCallback(
    async (id) => {
      if (!id) return;
      try {
        const res = await api.deleteInAppNotification(id);
        dispatch({
          type: 'DELETE_NOTIFICATION',
          payload: { id, unreadCount: res.unreadCount },
        });
      } catch {
        // Ignore
      }
    },
    [api]
  );

  const dismissToast = useCallback(() => {
    dispatch({ type: 'DISMISS_TOAST' });
  }, []);

  return {
    ...state,
    loadInitial,
    loadMore,
    markRead,
    markAllRead,
    deleteNotification,
    dismissToast,
  };
}
