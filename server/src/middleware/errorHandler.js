import { env } from '../config/env.js';
import { AppError } from '../utils/errors.js';
import { sendError } from '../utils/response.js';

const PRISMA_ERROR_MAP = {
  P2002: { statusCode: 409, code: 'CONFLICT', message: 'Resource already exists' },
  P2025: { statusCode: 404, code: 'NOT_FOUND', message: 'Resource not found' },
};

export function notFoundHandler(req, res, next) {
  next(new AppError('Route not found', 404, 'NOT_FOUND'));
}

export function errorHandler(err, req, res, next) {
  if (res.headersSent) {
    return next(err);
  }

  if (err instanceof AppError) {
    return sendError(res, err.message, err.statusCode, err.code, err.details);
  }

  if (err.name === 'JsonWebTokenError' || err.name === 'TokenExpiredError') {
    return sendError(res, 'Invalid or expired token', 401, 'UNAUTHORIZED');
  }

  const prismaMapped = PRISMA_ERROR_MAP[err.code];
  if (prismaMapped) {
    return sendError(res, prismaMapped.message, prismaMapped.statusCode, prismaMapped.code);
  }

  if (!env.isProduction) {
    console.error(err);
  } else {
    console.error(`Unhandled error: ${err.message}`);
  }

  return sendError(res, 'Internal server error', 500, 'INTERNAL_ERROR');
}
