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
  JWT_SECRET: z.string().min(16, 'JWT_SECRET must be at least 16 characters'),
  JWT_EXPIRES_IN: z.string().min(1).default('7d'),
  CORS_ORIGIN: z.string().default('*'),
  SIMULATOR_ENABLED: z
    .enum(['true', 'false'])
    .optional()
    .transform((val) => {
      if (val !== undefined) {
        return val === 'true';
      }
      return (process.env.NODE_ENV || 'development') === 'development';
    }),
  SIMULATOR_INTERVAL_MS: z.coerce.number().int().min(50).default(3000),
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

export const env = Object.freeze({
  ...parsed.data,
  isProduction: parsed.data.NODE_ENV === 'production',
});
