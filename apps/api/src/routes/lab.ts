import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { pool } from '../db.js';
import { hashSecret, verifySecret } from '../crypto.js';
import { readSeededOtps } from '../labOtps.js';
import { env } from '../env.js';

/** The Lab's two clients. Each gets its own rider and its own copies of the scenario's orders. */
const SIDES = ['reactive', 'predictive'] as const;
type Side = (typeof SIDES)[number];

/** The seeded orders the scenario uses: the first two, in delivery order. */
const SOURCE_ORDERS = ['ord_001', 'ord_002'] as const;

const riderName = (side: Side): string => `lab-${side}`;
const orderId = (side: Side, source: string): string => `lab-${side}-${source}`;

const verifySchema = z.object({ side: z.enum(SIDES) });

/**
 * Dev-only helpers for the /lab benchmark (registered only when LAB_ENABLED, which defaults to on
 * outside production). They never touch the seeded orders or riders:
 *
 *  - POST /api/lab/reset  throws away the Lab riders' orders and events and recreates them as
 *    copies of ord_001 / ord_002 (same OTP hash, so the OTPs in DEMO_CREDENTIALS.local.md work),
 *    then returns a token per side plus the plain OTPs.
 *  - GET  /api/lab/events?side=  lists what the server recorded for a side's orders.
 */
export async function labRoutes(app: FastifyInstance): Promise<void> {
  app.post('/api/lab/reset', async (_req, reply) => {
    const otps = readSeededOtps(undefined, env.JWT_SECRET);
    const source = await pool.query<{
      id: string;
      customer_name: string;
      address: string;
      lat: number;
      lng: number;
      otp_hash: string;
      items: unknown;
    }>('SELECT id, customer_name, address, lat, lng, otp_hash, items FROM orders WHERE id = ANY($1) ORDER BY id', [[...SOURCE_ORDERS]]);

    if (source.rows.length !== SOURCE_ORDERS.length) {
      return reply.code(409).send({ error: `seeded orders ${SOURCE_ORDERS.join(', ')} not found: run "npm run seed -w apps/api"` });
    }
    for (const row of source.rows) {
      const otp = otps.get(row.id);
      if (!otp || !verifySecret(otp, row.otp_hash)) {
        return reply.code(409).send({
          error: `the OTP for ${row.id} (DEMO_CREDENTIALS.local.md, or derived from JWT_SECRET on a hosted deploy) does not match the database: re-run "npm run seed -w apps/api" with the same JWT_SECRET`,
        });
      }
    }

    const sides: Record<string, unknown> = {};
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // Two resets at once (two tabs, a double mount) must take turns, not collide on the rider names.
      await client.query('SELECT pg_advisory_xact_lock(727401)');
      for (const side of SIDES) {
        const username = riderName(side);
        // Dropping the rider cascades to its orders and their events: a completely clean slate.
        await client.query('DELETE FROM riders WHERE username = $1', [username]);
        const rider = await client.query<{ id: number }>(
          'INSERT INTO riders (username, name, password_hash) VALUES ($1, $2, $3) RETURNING id',
          [username, `Lab ${side}`, hashSecret(crypto.randomUUID())]
        );
        const riderId = rider.rows[0].id;
        const orders: Array<{ id: string; otp: string }> = [];
        for (const [i, row] of source.rows.entries()) {
          const id = orderId(side, row.id);
          await client.query(
            `INSERT INTO orders (id, rider_id, status, customer_name, address, lat, lng, otp_hash, items, created_at)
             VALUES ($1, $2, 'pending', $3, $4, $5, $6, $7, $8::jsonb, now() + $9 * interval '1 second')`,
            [id, riderId, row.customer_name, row.address, row.lat, row.lng, row.otp_hash, JSON.stringify(row.items), i]
          );
          orders.push({ id, otp: otps.get(row.id) as string });
        }
        sides[side] = { token: app.jwt.sign({ riderId, username }), orders };
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
    return { sides };
  });

  app.get('/api/lab/events', async (req) => {
    const { side } = verifySchema.parse(req.query);
    const res = await pool.query<{ order_id: string; type: string; n: string }>(
      `SELECT e.order_id, e.type, count(*) AS n
         FROM order_events e JOIN orders o ON o.id = e.order_id JOIN riders r ON r.id = o.rider_id
        WHERE r.username = $1
        GROUP BY e.order_id, e.type ORDER BY e.order_id, e.type`,
      [riderName(side)]
    );
    return { events: res.rows.map((r) => ({ orderId: r.order_id, type: r.type, count: Number(r.n) })) };
  });
}
