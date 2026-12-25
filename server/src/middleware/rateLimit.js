import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { env } from '../config/env.js';

function rateLimitHandler(req, res) {
  return res.status(429).json({
    success: false,
    error: {
      code: 'RATE_LIMITED',
      message: 'Too many requests, please try again later',
    },
  });
}

export function createLoginRateLimiter(max = env.LOGIN_RATE_LIMIT_MAX) {
  return rateLimit({
    windowMs: env.AUTH_RATE_LIMIT_WINDOW_MS,
    max,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: (req) => {
      const email =
        typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      return `${ipKeyGenerator(req.ip)}:${email}`;
    },
    handler: rateLimitHandler,
  });
}

export function createSignupRateLimiter(max = env.SIGNUP_RATE_LIMIT_MAX) {
  return rateLimit({
    windowMs: env.AUTH_RATE_LIMIT_WINDOW_MS,
    max,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: rateLimitHandler,
  });
}

export function createAskRateLimiter(max = env.ASK_RATE_LIMIT_MAX) {
  return rateLimit({
    windowMs: env.ASK_RATE_LIMIT_WINDOW_MS,
    max,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: (req) => req.user?.id || ipKeyGenerator(req.ip),
    handler: rateLimitHandler,
  });
}

export function createPushSubscribeRateLimiter(max = 20) {
  return rateLimit({
    windowMs: 60 * 1000,
    max,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: (req) => req.user?.id || ipKeyGenerator(req.ip),
    handler: rateLimitHandler,
  });
}

export const loginRateLimiter = createLoginRateLimiter();
export const signupRateLimiter = createSignupRateLimiter();
export const askRateLimiter = createAskRateLimiter();
export const pushSubscribeRateLimiter = createPushSubscribeRateLimiter();
