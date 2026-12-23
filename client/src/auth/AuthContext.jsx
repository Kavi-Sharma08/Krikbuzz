import { useCallback, useMemo, useReducer } from 'react';
import { createApiClient } from '../api/apiClient.js';
import { authReducer, INITIAL_AUTH_STATE } from './authState.js';
import { AuthContext } from './useAuth.js';

export function AuthProvider({ children }) {
  const [state, dispatch] = useReducer(authReducer, INITIAL_AUTH_STATE);

  const handleUnauthorized = useCallback(() => {
    dispatch({ type: 'SESSION_EXPIRED' });
  }, []);

  const api = useMemo(
    () =>
      createApiClient({
        getToken: () => state.token,
        onUnauthorized: handleUnauthorized,
      }),
    [state.token, handleUnauthorized]
  );

  const login = useCallback(
    async (credentials) => {
      const data = await api.login(credentials);
      dispatch({ type: 'LOGIN_SUCCESS', payload: data });
      return data.user;
    },
    [api]
  );

  const signup = useCallback(
    async (input) => {
      const data = await api.signup(input);
      dispatch({ type: 'LOGIN_SUCCESS', payload: data });
      return data.user;
    },
    [api]
  );

  const refreshUser = useCallback(async () => {
    if (!state.token) {
      return null;
    }
    const data = await api.getMe();
    dispatch({ type: 'USER_LOADED', payload: { user: data.user } });
    return data.user;
  }, [api, state.token]);

  const logout = useCallback(async () => {
    try {
      if (state.token) {
        await api.logout();
      }
    } catch {
      // Clear local memory state even if the token already expired server-side.
    } finally {
      dispatch({ type: 'LOGOUT' });
    }
  }, [api, state.token]);

  const value = useMemo(
    () => ({
      ...state,
      isAuthenticated: state.status === 'authenticated',
      api,
      login,
      signup,
      logout,
      refreshUser,
    }),
    [state, api, login, signup, logout, refreshUser]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
