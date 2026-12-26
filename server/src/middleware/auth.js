import { prisma } from '../config/database.js';
import { AppError } from '../utils/errors.js';
import { verifyAccessToken } from '../utils/jwt.js';

export async function authenticateUser(req, res, next) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return next(new AppError('Authentication required', 401, 'UNAUTHORIZED'));
  }

  const token = header.slice(7).trim();
  if (!token) {
    return next(new AppError('Authentication required', 401, 'UNAUTHORIZED'));
  }

  let payload;
  try {
    payload = verifyAccessToken(token);
  } catch (error) {
    const message =
      error?.name === 'TokenExpiredError' ? 'Token expired' : 'Invalid or expired token';
    return next(new AppError(message, 401, 'UNAUTHORIZED'));
  }

  try {
    const user = await prisma.user.findUnique({
      where: { id: payload.sub },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        tokenVersion: true,
      },
    });

    if (!user) {
      return next(new AppError('Authentication required', 401, 'UNAUTHORIZED'));
    }

    if (payload.tv !== user.tokenVersion) {
      return next(new AppError('Token has been revoked', 401, 'TOKEN_REVOKED'));
    }

    if (typeof payload.sid === 'string') {
      const session = await prisma.session.findUnique({
        where: { id: payload.sid },
        select: {
          id: true,
          userId: true,
          revokedAt: true,
          expiresAt: true,
        },
      });

      if (
        !session ||
        session.userId !== user.id ||
        session.revokedAt !== null ||
        session.expiresAt <= new Date()
      ) {
        return next(new AppError('Session has been revoked or expired', 401, 'SESSION_REVOKED'));
      }

      req.sessionId = session.id;
    }

    req.user = {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
    };
    return next();
  } catch (error) {
    return next(error);
  }
}

export function authorizeRoles(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return next(new AppError('Authentication required', 401, 'UNAUTHORIZED'));
    }

    if (!allowedRoles.includes(req.user.role)) {
      return next(new AppError('Insufficient permissions', 403, 'FORBIDDEN'));
    }

    return next();
  };
}
