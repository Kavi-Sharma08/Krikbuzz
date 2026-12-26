import { Router } from 'express';
import { z } from 'zod';
import {
  getCurrentUser,
  login,
  logout,
  logoutAll,
  refresh,
  signup,
} from '../controllers/auth.controller.js';
import { authenticateUser } from '../middleware/auth.js';
import { verifyCsrfOrigin } from '../middleware/csrf.js';
import { loginRateLimiter, signupRateLimiter } from '../middleware/rateLimit.js';
import { validate } from '../middleware/validate.js';
import { MAX_PASSWORD_BYTES } from '../utils/password.js';

const router = Router();

const emailSchema = z
  .string()
  .trim()
  .email('Valid email address is required')
  .max(254, 'Email is too long')
  .transform((val) => val.toLowerCase());

const signupSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Name must be at least 2 characters')
    .max(80, 'Name must not exceed 80 characters'),
  email: emailSchema,
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .refine(
      (val) => Buffer.byteLength(val, 'utf8') <= MAX_PASSWORD_BYTES,
      `Password must not exceed ${MAX_PASSWORD_BYTES} bytes`
    )
    .refine(
      (val) => /[A-Za-z]/.test(val) && /\d/.test(val),
      'Password must include at least one letter and one number'
    ),
});

const loginSchema = z.object({
  email: emailSchema,
  password: z
    .string()
    .min(1, 'Password is required')
    .refine(
      (val) => Buffer.byteLength(val, 'utf8') <= MAX_PASSWORD_BYTES,
      'Invalid email or password'
    ),
});

router.post('/signup', signupRateLimiter, validate(signupSchema), signup);
router.post('/login', loginRateLimiter, validate(loginSchema), login);
router.post('/refresh', verifyCsrfOrigin, refresh);
router.get('/me', authenticateUser, getCurrentUser);
router.post('/logout', verifyCsrfOrigin, logout);
router.post('/logout-all', verifyCsrfOrigin, authenticateUser, logoutAll);

export default router;
