const DEFAULT_API_BASE =
  (typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_BASE_URL) ||
  'http://localhost:5000/api';

export function createApiClient({
  baseUrl = DEFAULT_API_BASE,
  getToken = () => null,
  onTokenRefreshed = () => {},
  onUnauthorized = () => {},
  fetchImpl = fetch,
} = {}) {
  let inflightRefreshPromise = null;

  async function refreshAccessToken() {
    if (inflightRefreshPromise) {
      return inflightRefreshPromise;
    }

    inflightRefreshPromise = (async () => {
      const response = await fetchImpl(`${baseUrl}/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
      });

      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.data?.token) {
        const message = payload?.error?.message || `Refresh failed (${response.status})`;
        const error = new Error(message);
        error.status = response.status;
        error.code = payload?.error?.code || 'REFRESH_FAILED';
        throw error;
      }

      onTokenRefreshed(payload.data);
      return payload.data;
    })().finally(() => {
      inflightRefreshPromise = null;
    });

    return inflightRefreshPromise;
  }

  async function request(path, options = {}) {
    const {
      skipAuthRefresh = false,
      skipAuthReset = false,
      _retried = false,
      _overrideToken = null,
      headers: customHeaders,
      ...fetchOptions
    } = options;

    const token = _overrideToken ?? getToken();
    const headers = {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
      ...(customHeaders || {}),
    };

    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const response = await fetchImpl(`${baseUrl}${path}`, {
      ...fetchOptions,
      credentials: 'include',
      headers,
    });

    const payload = await response.json().catch(() => null);

    if (response.status === 401 && token && !skipAuthRefresh && !_retried) {
      try {
        const refreshed = await refreshAccessToken();
        if (refreshed?.token) {
          return request(path, {
            ...options,
            _retried: true,
            _overrideToken: refreshed.token,
          });
        }
      } catch {
        if (!skipAuthReset) {
          onUnauthorized();
        }
      }
    } else if (response.status === 401 && token && !skipAuthReset) {
      onUnauthorized();
    }

    if (!response.ok) {
      const message = payload?.error?.message || `Request failed (${response.status})`;
      const error = new Error(message);
      error.status = response.status;
      error.code = payload?.error?.code || 'REQUEST_FAILED';
      error.details = payload?.error?.details;
      throw error;
    }

    return payload?.data ?? payload;
  }

  return {
    signup: (body) =>
      request('/auth/signup', {
        method: 'POST',
        body: JSON.stringify(body),
        skipAuthRefresh: true,
        skipAuthReset: true,
      }),
    login: (body) =>
      request('/auth/login', {
        method: 'POST',
        body: JSON.stringify(body),
        skipAuthRefresh: true,
        skipAuthReset: true,
      }),
    refreshSession: () => refreshAccessToken(),
    getMe: () => request('/auth/me'),
    logout: () =>
      request('/auth/logout', {
        method: 'POST',
        skipAuthRefresh: true,
        skipAuthReset: true,
      }),
    logoutAll: () =>
      request('/auth/logout-all', {
        method: 'POST',
        skipAuthReset: true,
      }),
    getMatches: () => request('/matches'),
    getMatch: (matchId) => request(`/matches/${matchId}`),
    getMatchScorecard: (matchId) => request(`/matches/${matchId}/scorecard`),
    getInningsSummary: (matchId, inningsId) =>
      request(`/matches/${matchId}/innings/${inningsId}/summary`),
    getMyPredictions: (matchId) => request(`/matches/${matchId}/predictions`),
    submitPrediction: (matchId, body) =>
      request(`/matches/${matchId}/predictions`, {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    getMatchLeaderboard: (matchId) => request(`/matches/${matchId}/leaderboard`),
    getMatchChat: (matchId, { before = null, limit = 50 } = {}) => {
      const qs = new URLSearchParams({ limit: String(limit) });
      if (before) {
        qs.set('before', before);
      }
      return request(`/matches/${matchId}/chat?${qs.toString()}`);
    },
    sendChatMessage: (matchId, { text }) =>
      request(`/matches/${matchId}/chat`, {
        method: 'POST',
        body: JSON.stringify({ text }),
      }),
    getMatchBalls: (matchId, { since = 0, limit = 200 } = {}) =>
      request(`/matches/${matchId}/balls?since=${since}&limit=${limit}`),
    getMatchBallsBefore: (matchId, { before, limit = 30 } = {}) =>
      request(`/matches/${matchId}/balls?before=${before}&limit=${limit}`),
    getMatchCommentary: (matchId, { since, before, limit = 50 } = {}) => {
      const qs = new URLSearchParams({ limit: String(limit) });
      if (since !== undefined && since !== null) {
        qs.set('since', String(since));
      }
      if (before !== undefined && before !== null) {
        qs.set('before', String(before));
      }
      return request(`/matches/${matchId}/commentary?${qs.toString()}`);
    },
    askMatch: (matchId, { question }) =>
      request(`/matches/${matchId}/ask`, {
        method: 'POST',
        body: JSON.stringify({ question }),
      }),
    getPushVapidPublicKey: () => request('/notifications/vapid-public-key'),
    subscribePush: (subscription) =>
      request('/notifications/subscribe', {
        method: 'POST',
        body: JSON.stringify({ subscription }),
      }),
    unsubscribePush: (endpoint) =>
      request('/notifications/unsubscribe', {
        method: 'POST',
        body: JSON.stringify({ endpoint }),
      }),
    getMyPushSubscriptions: () => request('/notifications/subscriptions'),
    getInAppNotifications: ({ cursor = null, limit = 10, unreadOnly = false } = {}) => {
      const qs = new URLSearchParams({ limit: String(limit) });
      if (cursor) {
        qs.set('cursor', cursor);
      }
      if (unreadOnly) {
        qs.set('unreadOnly', 'true');
      }
      return request(`/notifications/in-app?${qs.toString()}`);
    },
    getInAppUnreadCount: () => request('/notifications/in-app/unread-count'),
    markInAppNotificationRead: (id) =>
      request(`/notifications/in-app/${id}/read`, { method: 'PATCH' }),
    markAllInAppNotificationsRead: () =>
      request('/notifications/in-app/read-all', { method: 'PATCH' }),
    deleteInAppNotification: (id) =>
      request(`/notifications/in-app/${id}`, { method: 'DELETE' }),
    async getAllMatchBallsSince(matchId, since = 0, limit = 200) {
      const collected = [];
      let cursor = since;
      let hasMore = true;

      while (hasMore) {
        const page = await request(
          `/matches/${matchId}/balls?since=${cursor}&limit=${limit}`
        );
        const batch = page.balls || [];
        collected.push(...batch);
        hasMore = Boolean(page.pagination?.hasMore);
        if (batch.length === 0) {
          break;
        }
        cursor = page.pagination?.nextSince ?? batch[batch.length - 1].seq;
      }

      return collected;
    },
    simulateMatchStep: (matchId) =>
      request(`/matches/${matchId}/simulate`, {
        method: 'POST',
      }),
    restartDemoMatch: (matchId) =>
      request(`/matches/${matchId}/restart`, {
        method: 'POST',
      }),
    startDemoMatch: (matchId) =>
      request(`/matches/${matchId}/start`, {
        method: 'POST',
      }),
  };
}
