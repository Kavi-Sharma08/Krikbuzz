import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';

const JWT_ALGORITHM = 'HS256';

export function signAccessToken({ userId, tokenVersion, sessionId }, options = {}) {
  const claims = { tv: tokenVersion };
  if (sessionId) {
    claims.sid = sessionId;
  }

  return jwt.sign(claims, env.JWT_SECRET, {
    algorithm: JWT_ALGORITHM,
    subject: userId,
    issuer: env.JWT_ISSUER,
    audience: env.JWT_AUDIENCE,
    expiresIn: options.expiresIn ?? env.JWT_ACCESS_TOKEN_EXPIRES_IN,
  });
}

export function verifyAccessToken(token) {
  const payload = jwt.verify(token, env.JWT_SECRET, {
    algorithms: [JWT_ALGORITHM],
    issuer: env.JWT_ISSUER,
    audience: env.JWT_AUDIENCE,
  });

  if (typeof payload?.sub !== 'string' || typeof payload?.tv !== 'number') {
    throw new jwt.JsonWebTokenError('Invalid token claims');
  }

  return payload;
}
