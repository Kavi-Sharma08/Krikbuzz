import { env } from '../config/env.js';
import { AppError } from '../utils/errors.js';

function extractOrigin(urlValue) {
  try {
    return new URL(urlValue).origin;
  } catch {
    return null;
  }
}

/**
 * Validate Origin / Referer / Sec-Fetch-Site on cookie-authenticated endpoints
 * so cross-site requests from untrusted origins are rejected.
 */
export function verifyCsrfOrigin(req, res, next) {
  const originHeader = req.get('origin');
  if (originHeader) {
    if (!env.corsOrigins.includes(originHeader)) {
      return next(new AppError('Invalid request origin', 403, 'CSRF_FORBIDDEN'));
    }
    return next();
  }

  const refererHeader = req.get('referer');
  if (refererHeader) {
    const refererOrigin = extractOrigin(refererHeader);
    if (!refererOrigin || !env.corsOrigins.includes(refererOrigin)) {
      return next(new AppError('Invalid request referer', 403, 'CSRF_FORBIDDEN'));
    }
    return next();
  }

  const fetchSite = req.get('sec-fetch-site');
  if (fetchSite === 'cross-site') {
    return next(new AppError('Cross-site request blocked', 403, 'CSRF_FORBIDDEN'));
  }

  return next();
}
