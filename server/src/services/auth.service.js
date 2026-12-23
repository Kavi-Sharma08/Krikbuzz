import { Role } from '@prisma/client';
import { prisma } from '../config/database.js';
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

export async function signupUser({ name, email, password }) {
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

  try {
    const user = await prisma.user.create({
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

    const token = signAccessToken({
      userId: user.id,
      tokenVersion: user.tokenVersion,
    });

    return {
      token,
      user: toSafeUser(user),
    };
  } catch (error) {
    if (error?.code === 'P2002') {
      throw new AppError('An account with this email already exists', 409, 'EMAIL_EXISTS');
    }
    throw error;
  }
}

export async function loginUser({ email, password }) {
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

  const token = signAccessToken({
    userId: user.id,
    tokenVersion: user.tokenVersion,
  });

  return {
    token,
    user: toSafeUser(user),
  };
}

export async function logoutUser(userId) {
  await prisma.user.update({
    where: { id: userId },
    data: { tokenVersion: { increment: 1 } },
    select: { id: true },
  });
}
