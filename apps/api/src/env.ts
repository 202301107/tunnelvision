import 'dotenv/config';
import { z } from 'zod';

const schema = z.object({
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  JWT_SECRET: z.string().min(1).default('dev-secret-change-me'),
  PORT: z.coerce.number().int().positive().default(3000),
  HOST: z.string().default('0.0.0.0'),
  WEB_ORIGIN: z.string().default('http://localhost:5173'),
  /** The /lab benchmark helpers (src/routes/lab.ts). On by default except in production. */
  LAB_ENABLED: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => (v ? v === 'true' : process.env.NODE_ENV !== 'production')),
});

export const env = schema.parse(process.env);
