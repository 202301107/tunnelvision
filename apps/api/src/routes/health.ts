import type { FastifyInstance } from 'fastify';
import { pool } from '../db.js';

/**
 * GET /api/health is the wake-up call for a sleeping host: any request to it starts the service.
 * The plain form is cheap (Render's health check uses it). `?db=1` also touches the database, which
 * wakes a suspended Neon compute too; the web app's loading screen uses that form and keeps retrying
 * until it gets a 200.
 */
export async function healthRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Querystring: { db?: string } }>('/api/health', async (req, reply) => {
    const base = { ok: true, service: 'tunnelvision-api' };
    if (!req.query.db) return base;
    try {
      await pool.query('SELECT 1');
      return { ...base, db: true };
    } catch (err) {
      req.log.warn(err, 'health: database not reachable');
      return reply.code(503).send({ ok: false, service: base.service, db: false });
    }
  });
}
