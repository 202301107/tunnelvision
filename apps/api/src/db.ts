import pg from 'pg';
import { env } from './env.js';

// Neon (and most managed Postgres) require TLS. `sslmode=require` in the URL
// means "encrypt, don't verify the chain", so we disable chain verification.
const needsSsl = /sslmode=require|sslmode=verify|\.neon\.tech/.test(env.DATABASE_URL);

export const pool = new pg.Pool({
  connectionString: env.DATABASE_URL,
  ssl: needsSsl ? { rejectUnauthorized: false } : undefined,
});
