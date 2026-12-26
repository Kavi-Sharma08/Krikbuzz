import { useCallback, useEffect, useMemo, useReducer } from 'react';
import { createApiClient } from '../api/apiClient.js';
import { authReducer, RESOLVING_AUTH_STATE } from './authState.js';
import { AuthContext } from './useAuth.js';

const AUTH_CHANNEL_NAME = 'krikbuzz-auth';

let memoryAccessToken = null;
const getMemoryAccessToken = () => memoryAccessToken;
const setMemoryAccessToken = (nextToken) => {
  memoryAccessToken = nextToken ?? null;
};

let activeChannel = null;
const postAuthChannelMessage = (message) => {
  activeChannel?.postMessage(message);
};

export function AuthProvider({ children }) {
  const [state, dispatch] = useReducer(authReducer, RESOLVING_AUTH_STATE);

  const handleTokenRefreshed = useCallback((data) => {
    setMemoryAccessToken(data?.token ?? null);
    dispatch({ type: 'LOGIN_SUCCESS', payload: data });
  }, []);

  const handleUnauthorized = useCallback(() => {
    setMemoryAccessToken(null);
    dispatch({ type: 'SESSION_EXPIRED' });
    postAuthChannelMessage({ type: 'SESSION_EXPIRED' });
  }, []);

  const api = useMemo(
    () =>
      createApiClient({
        getToken: getMemoryAccessToken,
        onTokenRefreshed: handleTokenRefreshed,
        onUnauthorized: handleUnauthorized,
      }),
    [handleTokenRefreshed, handleUnauthorized]
  );

  // Restore session from HTTP-only refresh cookie on initial mount
  useEffect(() => {
    let cancelled = false;
    api
      .refreshSession()
      .then((data) => {
        if (cancelled) return;
        setMemoryAccessToken(data.token);
        dispatch({ type: 'LOGIN_SUCCESS', payload: data });
      })
      .catch(() => {
        if (cancelled) return;
        setMemoryAccessToken(null);
        dispatch({ type: 'LOGOUT' });
      });

    return () => {
      cancelled = true;
    };
  }, [api]);

  // Synchronize logout / session changes across open browser tabs
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') {
      return undefined;
    }
    const channel = new BroadcastChannel(AUTH_CHANNEL_NAME);
    activeChannel = channel;

    channel.onmessage = (event) => {
      const msg = event?.data;
      if (!msg?.type) return;
      if (msg.type === 'LOGOUT') {
        setMemoryAccessToken(null);
        dispatch({ type: 'LOGOUT' });
      } else if (msg.type === 'SESSION_EXPIRED') {
        setMemoryAccessToken(null);
        dispatch({ type: 'SESSION_EXPIRED' });
      } else if (msg.type === 'LOGIN') {
        api
          .refreshSession()
          .then((data) => {
            setMemoryAccessToken(data.token);
            dispatch({ type: 'LOGIN_SUCCESS', payload: data });
          })
          .catch(() => {});
      }
    };

    return () => {
      channel.close();
      if (activeChannel === channel) {
        activeChannel = null;
      }
    };
  }, [api]);

  const login = useCallback(
    async (credentials) => {
      const data = await api.login(credentials);
      setMemoryAccessToken(data.token);
      dispatch({ type: 'LOGIN_SUCCESS', payload: data });
      postAuthChannelMessage({ type: 'LOGIN' });
      return data.user;
    },
    [api]
  );

  const signup = useCallback(
    async (input) => {
      const data = await api.signup(input);
      setMemoryAccessToken(data.token);
      dispatch({ type: 'LOGIN_SUCCESS', payload: data });
      postAuthChannelMessage({ type: 'LOGIN' });
      return data.user;
    },
    [api]
  );

  const refreshUser = useCallback(async () => {
    if (!getMemoryAccessToken()) {
      const refreshed = await api.refreshSession();
      setMemoryAccessToken(refreshed.token);
      dispatch({ type: 'LOGIN_SUCCESS', payload: refreshed });
      return refreshed.user;
    }
    const data = await api.getMe();
    dispatch({ type: 'USER_LOADED', payload: { user: data.user } });
    return data.user;
  }, [api]);

  const logout = useCallback(async () => {
    try {
      await api.logout();
    } catch {
      // Clear local memory state even if the token already expired server-side.
    } finally {
      setMemoryAccessToken(null);
      dispatch({ type: 'LOGOUT' });
      postAuthChannelMessage({ type: 'LOGOUT' });
    }
  }, [api]);

  const logoutAll = useCallback(async () => {
    try {
      await api.logoutAll();
    } finally {
      setMemoryAccessToken(null);
      dispatch({ type: 'LOGOUT' });
      postAuthChannelMessage({ type: 'LOGOUT' });
    }
  }, [api]);

  const value = useMemo(
    () => ({
      ...state,
      isAuthenticated: state.status === 'authenticated',
      isResolving: state.status === 'resolving',
      api,
      login,
      signup,
      logout,
      logoutAll,
      refreshUser,
    }),
    [state, api, login, signup, logout, logoutAll, refreshUser]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
