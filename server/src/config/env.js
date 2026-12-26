import 'dotenv/config';
import { z } from 'zod';

const postgresUrl = z
  .string()
  .min(1, 'PostgreSQL connection string is required')
  .refine(
    (val) => val.startsWith('postgresql://') || val.startsWith('postgres://'),
    'Must be a valid PostgreSQL connection string'
  );

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(5000),
  DATABASE_URL: postgresUrl,
  DIRECT_URL: postgresUrl,
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  JWT_ISSUER: z.string().min(1).default('krikbuzz-live'),
  JWT_AUDIENCE: z.string().min(1).default('krikbuzz-client'),
  JWT_ACCESS_TOKEN_EXPIRES_IN: z.string().min(1).default('15m'),
  REFRESH_TOKEN_EXPIRES_DAYS: z.coerce.number().int().min(1).max(90).default(30),
  REFRESH_COOKIE_NAME: z.string().min(1).default('kb_refresh_token'),
  CORS_ORIGIN: z
    .string()
    .min(1)
    .default('http://localhost:5173,http://localhost:4173'),
  AUTH_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(15 * 60 * 1000),
  LOGIN_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(10),
  SIGNUP_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(20),
  SIMULATOR_ENABLED: z
    .enum(['true', 'false'])
    .optional()
    .transform((val) => {
      if (val !== undefined) {
        return val === 'true';
      }
      return (process.env.NODE_ENV || 'development') === 'development';
    }),
  SIMULATOR_INTERVAL_MS: z.coerce
    .number()
    .int('SIMULATOR_INTERVAL_MS must be an integer')
    .positive('SIMULATOR_INTERVAL_MS must be a positive integer')
    .default(3000),
  AI_MODERATION_PROVIDER: z
    .enum(['none', 'openai', 'gemini', 'groq'])
    .default('none'),
  AI_MODERATION_API_KEY: z.string().optional().default(''),
  AI_MODERATION_MODEL: z.string().optional().default(''),
  AI_MODERATION_TIMEOUT_MS: z.coerce.number().int().positive().default(5000),
  CHAT_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(5),
  CHAT_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(10000),
  COMMENTARY_ENABLED: z
    .enum(['true', 'false'])
    .optional()
    .transform((val) => (val !== undefined ? val === 'true' : true)),
  COMMENTARY_CONCURRENCY: z.coerce.number().int().min(1).max(10).default(2),
  COMMENTARY_QUEUE_CAPACITY: z.coerce.number().int().min(10).max(2000).default(200),
  COMMENTARY_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(3),
  COMMENTARY_RETRY_BASE_MS: z.coerce.number().int().min(100).default(2000),
  ASK_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(15),
  ASK_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60000),
  REDIS_URL: z
    .string()
    .optional()
    .default('')
    .refine(
      (val) => !val || val.startsWith('redis://') || val.startsWith('rediss://'),
      'REDIS_URL must start with redis:// or rediss://'
    ),
  REDIS_REQUIRED: z
    .enum(['true', 'false'])
    .optional()
    .transform((val) => val === 'true'),
  VAPID_PUBLIC_KEY: z.string().optional().default(''),
  VAPID_PRIVATE_KEY: z.string().optional().default(''),
  VAPID_SUBJECT: z
    .string()
    .optional()
    .default('mailto:admin@krikbuzz.live')
    .refine(
      (val) =>
        !val || val.startsWith('mailto:') || val.startsWith('https://') || val.startsWith('http://'),
      'VAPID_SUBJECT must start with mailto:, https://, or http://'
    ),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('Invalid environment configuration:');
  for (const issue of parsed.error.issues) {
    const key = issue.path.join('.') || 'env';
    console.error(`  - ${key}: ${issue.message}`);
  }
  process.exit(1);
}

const corsOrigins = parsed.data.CORS_ORIGIN.split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

export const env = Object.freeze({
  ...parsed.data,
  corsOrigins,
  isProduction: parsed.data.NODE_ENV === 'production',
});
