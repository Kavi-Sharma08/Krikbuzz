import crypto from 'node:crypto';
import { Role } from '@prisma/client';
import { prisma } from '../config/database.js';
import { env } from '../config/env.js';
import { AppError } from '../utils/errors.js';
import { signAccessToken } from '../utils/jwt.js';
import { hashPassword, verifyPassword } from '../utils/password.js';

// Precomputed dummy bcrypt hash used to equalize timing when email does not exist.
const DUMMY_PASSWORD_HASH = '$2b$12$C6UzMDM.H6dfI/f/IKcEeO9B5sJ3Q5J3Q5J3Q5J3Q5J3Q5J3Q5J3W';

function toSafeUser(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
  };
}

export function generateRefreshToken() {
  return crypto.randomBytes(48).toString('base64url');
}

export function hashRefreshToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function getSessionExpiryDate() {
  return new Date(Date.now() + env.REFRESH_TOKEN_EXPIRES_DAYS * 24 * 60 * 60 * 1000);
}

function normalizeUserAgent(userAgent) {
  return userAgent ? String(userAgent).slice(0, 255) : null;
}

export async function signupUser({ name, email, password, userAgent = null }) {
  const normalizedEmail = email.trim().toLowerCase();
  const normalizedName = name.trim();

  const existing = await prisma.user.findUnique({
    where: { email: normalizedEmail },
    select: { id: true },
  });

  if (existing) {
    throw new AppError('An account with this email already exists', 409, 'EMAIL_EXISTS');
  }

  const passwordHash = await hashPassword(password);
  const refreshToken = generateRefreshToken();
  const refreshTokenHash = hashRefreshToken(refreshToken);
  const expiresAt = getSessionExpiryDate();
  const safeAgent = normalizeUserAgent(userAgent);

  try {
    const { user, session } = await prisma.$transaction(async (tx) => {
      const createdUser = await tx.user.create({
        data: {
          name: normalizedName,
          email: normalizedEmail,
          passwordHash,
          role: Role.FAN,
        },
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          tokenVersion: true,
        },
      });

      const createdSession = await tx.session.create({
        data: {
          userId: createdUser.id,
          refreshTokenHash,
          expiresAt,
          userAgent: safeAgent,
        },
        select: { id: true },
      });

      return { user: createdUser, session: createdSession };
    });

    const token = signAccessToken({
      userId: user.id,
      tokenVersion: user.tokenVersion,
      sessionId: session.id,
    });

    return {
      token,
      refreshToken,
      user: toSafeUser(user),
    };
  } catch (error) {
    if (error?.code === 'P2002') {
      throw new AppError('An account with this email already exists', 409, 'EMAIL_EXISTS');
    }
    throw error;
  }
}

export async function loginUser({ email, password, userAgent = null }) {
  const normalizedEmail = email.trim().toLowerCase();

  const user = await prisma.user.findUnique({
    where: { email: normalizedEmail },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      passwordHash: true,
      tokenVersion: true,
    },
  });

  if (!user) {
    await verifyPassword(password, DUMMY_PASSWORD_HASH);
    throw new AppError('Invalid email or password', 401, 'INVALID_CREDENTIALS');
  }

  const isPasswordValid = await verifyPassword(password, user.passwordHash);
  if (!isPasswordValid) {
    throw new AppError('Invalid email or password', 401, 'INVALID_CREDENTIALS');
  }

  const refreshToken = generateRefreshToken();
  const refreshTokenHash = hashRefreshToken(refreshToken);
  const expiresAt = getSessionExpiryDate();
  const safeAgent = normalizeUserAgent(userAgent);

  const session = await prisma.session.create({
    data: {
      userId: user.id,
      refreshTokenHash,
      expiresAt,
      userAgent: safeAgent,
    },
    select: { id: true },
  });

  const token = signAccessToken({
    userId: user.id,
    tokenVersion: user.tokenVersion,
    sessionId: session.id,
  });

  return {
    token,
    refreshToken,
    user: toSafeUser(user),
  };
}

export async function refreshSession({ refreshToken, userAgent = null }) {
  if (!refreshToken || typeof refreshToken !== 'string') {
    throw new AppError('Refresh token is required', 401, 'UNAUTHORIZED');
  }

  const refreshTokenHash = hashRefreshToken(refreshToken);
  const existing = await prisma.session.findUnique({
    where: { refreshTokenHash },
    select: {
      id: true,
      userId: true,
      expiresAt: true,
      revokedAt: true,
      user: {
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          tokenVersion: true,
        },
      },
    },
  });

  if (!existing) {
    throw new AppError('Invalid refresh token', 401, 'INVALID_REFRESH_TOKEN');
  }

  const now = new Date();

  // Detect refresh-token reuse: revoke all active sessions for the user.
  if (existing.revokedAt !== null) {
    await prisma.session.updateMany({
      where: { userId: existing.userId, revokedAt: null },
      data: { revokedAt: now },
    });
    throw new AppError('Refresh token reuse detected; session revoked', 401, 'REFRESH_TOKEN_REUSED');
  }

  if (existing.expiresAt <= now) {
    await prisma.session.updateMany({
      where: { id: existing.id, revokedAt: null },
      data: { revokedAt: now },
    });
    throw new AppError('Refresh token expired', 401, 'REFRESH_TOKEN_EXPIRED');
  }

  const nextRefreshToken = generateRefreshToken();
  const nextRefreshTokenHash = hashRefreshToken(nextRefreshToken);
  const nextExpiresAt = getSessionExpiryDate();
  const safeAgent = normalizeUserAgent(userAgent);

  const rotatedSession = await prisma.$transaction(async (tx) => {
    const revoked = await tx.session.updateMany({
      where: { id: existing.id, revokedAt: null },
      data: { revokedAt: now, lastUsedAt: now },
    });

    if (revoked.count !== 1) {
      await tx.session.updateMany({
        where: { userId: existing.userId, revokedAt: null },
        data: { revokedAt: now },
      });
      throw new AppError(
        'Refresh token reuse detected; session revoked',
        401,
        'REFRESH_TOKEN_REUSED'
      );
    }

    return tx.session.create({
      data: {
        userId: existing.userId,
        refreshTokenHash: nextRefreshTokenHash,
        expiresAt: nextExpiresAt,
        lastUsedAt: now,
        userAgent: safeAgent,
      },
      select: { id: true },
    });
  });

  const token = signAccessToken({
    userId: existing.user.id,
    tokenVersion: existing.user.tokenVersion,
    sessionId: rotatedSession.id,
  });

  return {
    token,
    refreshToken: nextRefreshToken,
    user: toSafeUser(existing.user),
  };
}

export async function logoutSession({ sessionId = null, refreshToken = null } = {}) {
  const now = new Date();
  const tasks = [];

  if (sessionId) {
    tasks.push(
      prisma.session.updateMany({
        where: { id: sessionId, revokedAt: null },
        data: { revokedAt: now },
      })
    );
  }

  if (refreshToken && typeof refreshToken === 'string') {
    const refreshTokenHash = hashRefreshToken(refreshToken);
    tasks.push(
      prisma.session.updateMany({
        where: { refreshTokenHash, revokedAt: null },
        data: { revokedAt: now },
      })
    );
  }

  if (tasks.length > 0) {
    await Promise.all(tasks);
  }
}

export async function logoutAllSessions(userId) {
  const now = new Date();
  await prisma.$transaction([
    prisma.session.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: now },
    }),
    prisma.user.update({
      where: { id: userId },
      data: { tokenVersion: { increment: 1 } },
      select: { id: true },
    }),
  ]);
}
