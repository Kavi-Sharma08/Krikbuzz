import { env } from '../config/env.js';
import {
  loginUser,
  logoutAllSessions,
  logoutSession,
  refreshSession,
  signupUser,
} from '../services/auth.service.js';
import { parseCookies, clearRefreshCookie, setRefreshCookie } from '../utils/cookies.js';
import { verifyAccessToken } from '../utils/jwt.js';
import { sendSuccess } from '../utils/response.js';

export async function signup(req, res) {
  const { token, refreshToken, user } = await signupUser({
    ...req.body,
    userAgent: req.get('user-agent') || null,
  });
  setRefreshCookie(res, refreshToken);
  return sendSuccess(res, { token, user }, 201);
}

export async function login(req, res) {
  const { token, refreshToken, user } = await loginUser({
    ...req.body,
    userAgent: req.get('user-agent') || null,
  });
  setRefreshCookie(res, refreshToken);
  return sendSuccess(res, { token, user }, 200);
}

export async function refresh(req, res) {
  const cookies = parseCookies(req.headers.cookie);
  const currentRefreshToken = cookies[env.REFRESH_COOKIE_NAME] || null;

  try {
    const { token, refreshToken, user } = await refreshSession({
      refreshToken: currentRefreshToken,
      userAgent: req.get('user-agent') || null,
    });
    setRefreshCookie(res, refreshToken);
    return sendSuccess(res, { token, user }, 200);
  } catch (error) {
    clearRefreshCookie(res);
    throw error;
  }
}

export async function getCurrentUser(req, res) {
  return sendSuccess(res, { user: req.user }, 200);
}

export async function logout(req, res) {
  const cookies = parseCookies(req.headers.cookie);
  const refreshToken = cookies[env.REFRESH_COOKIE_NAME] || null;

  let sessionId = req.sessionId || null;
  if (!sessionId) {
    const header = req.headers.authorization;
    if (header && header.startsWith('Bearer ')) {
      try {
        const payload = verifyAccessToken(header.slice(7).trim());
        if (typeof payload?.sid === 'string') {
          sessionId = payload.sid;
        }
      } catch {
        // Ignore expired/invalid access token on logout; cookie still revokes session.
      }
    }
  }

  await logoutSession({ sessionId, refreshToken });
  clearRefreshCookie(res);
  return sendSuccess(res, { message: 'Logged out successfully' }, 200);
}

export async function logoutAll(req, res) {
  await logoutAllSessions(req.user.id);
  clearRefreshCookie(res);
  return sendSuccess(res, { message: 'Logged out from all devices' }, 200);
}
