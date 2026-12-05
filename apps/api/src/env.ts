import 'dotenv/config';
import { z } from 'zod';
import { parseCorsOrigins } from './corsOrigins.js';

const DEV_SECRET = 'dev-secret-change-me';

const schema = z.object({
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  JWT_SECRET: z.string().min(1).default(DEV_SECRET),
  PORT: z.coerce.number().int().positive().default(3000),
  HOST: z.string().default('0.0.0.0'),
  /** The web app's exact origin(s), comma-separated. WEB_ORIGIN is the older name and still works. */
  CORS_ORIGIN: z.string().optional(),
  WEB_ORIGIN: z.string().default('http://localhost:5173'),
  /** The /lab benchmark helpers (src/routes/lab.ts). On by default except in production. */
  LAB_ENABLED: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => (v ? v === 'true' : process.env.NODE_ENV !== 'production')),
});

const parsed = schema.parse(process.env);

if (process.env.NODE_ENV === 'production' && parsed.JWT_SECRET === DEV_SECRET) {
  throw new Error('JWT_SECRET must be set to a private random value in production.');
}

export const env = { ...parsed, CORS_ORIGINS: parseCorsOrigins(parsed.CORS_ORIGIN ?? parsed.WEB_ORIGIN) };
