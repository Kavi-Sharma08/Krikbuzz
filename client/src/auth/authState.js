export const INITIAL_AUTH_STATE = {
  token: null,
  user: null,
  status: 'unauthenticated',
  sessionExpired: false,
};

export const RESOLVING_AUTH_STATE = {
  token: null,
  user: null,
  status: 'resolving',
  sessionExpired: false,
};

export function authReducer(state, action) {
  switch (action.type) {
    case 'RESOLVING':
      return {
        ...state,
        status: 'resolving',
      };
    case 'LOGIN_SUCCESS':
      return {
        token: action.payload.token,
        user: action.payload.user,
        status: 'authenticated',
        sessionExpired: false,
      };
    case 'USER_LOADED':
      return {
        ...state,
        user: action.payload.user,
        status: 'authenticated',
        sessionExpired: false,
      };
    case 'LOGOUT':
      return {
        token: null,
        user: null,
        status: 'unauthenticated',
        sessionExpired: false,
      };
    case 'SESSION_EXPIRED':
      return {
        token: null,
        user: null,
        status: 'unauthenticated',
        sessionExpired: true,
      };
    default:
      return state;
  }
}

export function evaluateRouteAccess({ route, status, user }) {
  if (status === 'resolving' && (route === 'login' || route === 'signup' || route === 'profile' || route === 'admin')) {
    return { allowed: false, waiting: true };
  }

  const publicRoutes = new Set(['matches', 'matchDetail', 'login', 'signup']);
  if (publicRoutes.has(route)) {
    if (status === 'authenticated' && (route === 'login' || route === 'signup')) {
      return { allowed: false, redirectTo: 'matches', reason: 'ALREADY_AUTHENTICATED' };
    }
    return { allowed: true };
  }

  if (status !== 'authenticated' || !user) {
    return { allowed: false, redirectTo: 'login', reason: 'UNAUTHENTICATED' };
  }

  if (route === 'admin' && user.role !== 'ADMIN') {
    return { allowed: false, redirectTo: 'matches', reason: 'FORBIDDEN' };
  }

  return { allowed: true };
}
