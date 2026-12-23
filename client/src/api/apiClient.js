const DEFAULT_API_BASE =
  (typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_BASE_URL) ||
  'http://localhost:5000/api';

export function createApiClient({
  baseUrl = DEFAULT_API_BASE,
  getToken = () => null,
  onUnauthorized = () => {},
  fetchImpl = fetch,
} = {}) {
  async function request(path, options = {}) {
    const token = getToken();
    const headers = {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    };

    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const response = await fetchImpl(`${baseUrl}${path}`, {
      ...options,
      headers,
    });

    const payload = await response.json().catch(() => null);

    if (response.status === 401 && token && !options.skipAuthReset) {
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
        skipAuthReset: true,
      }),
    login: (body) =>
      request('/auth/login', {
        method: 'POST',
        body: JSON.stringify(body),
        skipAuthReset: true,
      }),
    getMe: () => request('/auth/me'),
    logout: () =>
      request('/auth/logout', {
        method: 'POST',
        skipAuthReset: true,
      }),
    getMatches: () => request('/matches'),
    simulateMatchStep: (matchId) =>
      request(`/matches/${matchId}/simulate`, {
        method: 'POST',
      }),
  };
}
