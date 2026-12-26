import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createApiClient } from '../src/api/apiClient.js';
import {
  authReducer,
  evaluateRouteAccess,
  INITIAL_AUTH_STATE,
} from '../src/auth/authState.js';

describe('Frontend authentication state and route guards', () => {
  test('Test 38: unauthenticated users cannot access protected routes', () => {
    const profileAccess = evaluateRouteAccess({
      route: 'profile',
      status: INITIAL_AUTH_STATE.status,
      user: INITIAL_AUTH_STATE.user,
    });
    assert.deepEqual(profileAccess, {
      allowed: false,
      redirectTo: 'login',
      reason: 'UNAUTHENTICATED',
    });

    const matchesAccess = evaluateRouteAccess({
      route: 'matches',
      status: 'unauthenticated',
      user: null,
    });
    assert.deepEqual(matchesAccess, { allowed: true });
  });

  test('Test 39: FAN users cannot access admin-only frontend routes', () => {
    const fanAccess = evaluateRouteAccess({
      route: 'admin',
      status: 'authenticated',
      user: { id: 'u1', role: 'FAN' },
    });
    assert.deepEqual(fanAccess, {
      allowed: false,
      redirectTo: 'matches',
      reason: 'FORBIDDEN',
    });

    const adminAccess = evaluateRouteAccess({
      route: 'admin',
      status: 'authenticated',
      user: { id: 'u2', role: 'ADMIN' },
    });
    assert.deepEqual(adminAccess, { allowed: true });
  });

  test('Test 40: expired authentication clears session and flags sessionExpired', async () => {
    let state = authReducer(INITIAL_AUTH_STATE, {
      type: 'LOGIN_SUCCESS',
      payload: { token: 'expired-jwt', user: { id: 'u1', role: 'FAN' } },
    });

    const api = createApiClient({
      baseUrl: 'http://localhost:5000/api',
      getToken: () => state.token,
      onUnauthorized: () => {
        state = authReducer(state, { type: 'SESSION_EXPIRED' });
      },
      fetchImpl: async () =>
        new Response(
          JSON.stringify({ success: false, error: { code: 'UNAUTHORIZED', message: 'Expired' } }),
          { status: 401, headers: { 'Content-Type': 'application/json' } }
        ),
    });

    await assert.rejects(() => api.getMe(), /Expired/);
    assert.equal(state.token, null);
    assert.equal(state.user, null);
    assert.equal(state.status, 'unauthenticated');
    assert.equal(state.sessionExpired, true);
  });

  test('Test 41: logout clears in-memory authentication state', () => {
    const loggedIn = authReducer(INITIAL_AUTH_STATE, {
      type: 'LOGIN_SUCCESS',
      payload: { token: 'valid-jwt', user: { id: 'u1', role: 'FAN' } },
    });
    assert.equal(loggedIn.status, 'authenticated');

    const loggedOut = authReducer(loggedIn, { type: 'LOGOUT' });
    assert.deepEqual(loggedOut, {
      token: null,
      user: null,
      status: 'unauthenticated',
      sessionExpired: false,
    });
  });

  test('Test 42: concurrent 401s share a single refresh call and retry requests', async () => {
    let currentToken = 'expired-jwt';
    let refreshCalls = 0;

    const api = createApiClient({
      baseUrl: 'http://localhost:5000/api',
      getToken: () => currentToken,
      onTokenRefreshed: (data) => {
        currentToken = data.token;
      },
      fetchImpl: async (url, options) => {
        if (url.endsWith('/auth/refresh')) {
          refreshCalls += 1;
          return new Response(
            JSON.stringify({
              success: true,
              data: { token: 'fresh-jwt', user: { id: 'u1', role: 'FAN' } },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }

        if (options.headers.Authorization === 'Bearer expired-jwt') {
          return new Response(
            JSON.stringify({ success: false, error: { message: 'Token expired' } }),
            { status: 401, headers: { 'Content-Type': 'application/json' } }
          );
        }

        return new Response(
          JSON.stringify({ success: true, data: { user: { id: 'u1', role: 'FAN' } } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      },
    });

    const [r1, r2, r3] = await Promise.all([api.getMe(), api.getMe(), api.getMe()]);
    assert.equal(refreshCalls, 1);
    assert.equal(r1.user.id, 'u1');
    assert.equal(r2.user.id, 'u1');
    assert.equal(r3.user.id, 'u1');
    assert.equal(currentToken, 'fresh-jwt');
  });

  test('Test 43: resolving status waits on login and protected routes', () => {
    assert.deepEqual(
      evaluateRouteAccess({ route: 'profile', status: 'resolving', user: null }),
      { allowed: false, waiting: true }
    );
    assert.deepEqual(
      evaluateRouteAccess({ route: 'login', status: 'resolving', user: null }),
      { allowed: false, waiting: true }
    );
  });
});
