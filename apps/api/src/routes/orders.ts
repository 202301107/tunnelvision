import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { pool } from '../db.js';
import { verifySecret } from '../crypto.js';
import { recordEvent } from '../events.js';

interface OrderRow {
  id: string;
  rider_id: number;
  status: string;
  customer_name: string;
  address: string;
  lat: number;
  lng: number;
  otp_hash: string;
  items: unknown;
  created_at: string;
}

const PUBLIC_ORDER_COLUMNS =
  'id, rider_id, status, customer_name, address, lat, lng, items, created_at';

const idParamSchema = z.object({ id: z.string().min(1) });
const otpSchema = z.object({ otp: z.string().min(1), idempotencyKey: z.string().min(1).optional() });
const deliverSchema = z.object({ idempotencyKey: z.string().min(1).optional() }).default({});
const proofBodySchema = z.object({
  photoBase64: z.string().min(1),
  contentType: z.string().optional(),
  idempotencyKey: z.string().min(1).optional(),
});

function riderId(req: FastifyRequest): number {
  return req.user.riderId;
}

async function getOrderForRider(id: string, rider: number): Promise<OrderRow | undefined> {
  const res = await pool.query<OrderRow>(
    `SELECT ${PUBLIC_ORDER_COLUMNS}, otp_hash FROM orders WHERE id = $1 AND rider_id = $2`,
    [id, rider]
  );
  return res.rows[0];
}

export async function orderRoutes(app: FastifyInstance): Promise<void> {
  // The rider's whole pending queue, in delivery order. The app uses it to pre-pack the order
  // after the current one before the network drops.
  app.get('/api/orders', async (req) => {
    const res = await pool.query<OrderRow>(
      `SELECT ${PUBLIC_ORDER_COLUMNS} FROM orders
       WHERE rider_id = $1 AND status <> 'delivered'
       ORDER BY created_at ASC, id ASC`,
      [riderId(req)]
    );
    return { orders: res.rows };
  });

  // Next pending order for the authenticated rider.
  app.get('/api/orders/next', async (req, reply) => {
    const res = await pool.query<OrderRow>(
      `SELECT ${PUBLIC_ORDER_COLUMNS} FROM orders
       WHERE rider_id = $1 AND status <> 'delivered'
       ORDER BY created_at ASC, id ASC LIMIT 1`,
      [riderId(req)]
    );
    if (!res.rows[0]) return reply.code(404).send({ error: 'no pending orders' });
    return res.rows[0];
  });

  app.get('/api/orders/:id', async (req, reply) => {
    const { id } = idParamSchema.parse(req.params);
    const res = await pool.query<OrderRow>(
      `SELECT ${PUBLIC_ORDER_COLUMNS} FROM orders WHERE id = $1 AND rider_id = $2`,
      [id, riderId(req)]
    );
    if (!res.rows[0]) return reply.code(404).send({ error: 'order not found' });
    return res.rows[0];
  });

  // Verify OTP (plain OTP in, verified against stored hash).
  app.post('/api/orders/:id/otp', async (req, reply) => {
    const { id } = idParamSchema.parse(req.params);
    const { otp, idempotencyKey } = otpSchema.parse(req.body);

    const order = await getOrderForRider(id, riderId(req));
    if (!order) return reply.code(404).send({ error: 'order not found' });
    if (!verifySecret(otp, order.otp_hash)) {
      return reply.code(400).send({ ok: false, error: 'invalid otp' });
    }

    const { duplicate } = await recordEvent({
      orderId: id,
      type: 'otp_verified',
      idempotencyKey,
    });
    return { ok: true, status: 'otp_verified', duplicate };
  });

  // Delivery proof: multipart file field "photo" OR JSON { photoBase64 }.
  app.post('/api/orders/:id/proof', async (req, reply) => {
    const { id } = idParamSchema.parse(req.params);
    const order = await getOrderForRider(id, riderId(req));
    if (!order) return reply.code(404).send({ error: 'order not found' });

    let bytes = 0;
    let contentType = 'application/octet-stream';
    let idempotencyKey: string | undefined;

    if (req.isMultipart()) {
      const file = await req.file();
      if (!file) return reply.code(400).send({ error: 'photo file required' });
      const buf = await file.toBuffer();
      bytes = buf.length;
      contentType = file.mimetype || contentType;
      const keyField = file.fields['idempotencyKey'];
      const single = Array.isArray(keyField) ? keyField[0] : keyField;
      if (single && single.type === 'field') {
        idempotencyKey = String(single.value);
      }
    } else {
      const body = proofBodySchema.parse(req.body);
      bytes = Buffer.from(body.photoBase64, 'base64').length;
      contentType = body.contentType ?? contentType;
      idempotencyKey = body.idempotencyKey;
    }

    const { duplicate, event } = await recordEvent({
      orderId: id,
      type: 'proof_uploaded',
      payload: { bytes, contentType },
      idempotencyKey,
    });
    return { ok: true, bytes, contentType, eventId: event.id, duplicate };
  });

  app.post('/api/orders/:id/deliver', async (req, reply) => {
    const { id } = idParamSchema.parse(req.params);
    const { idempotencyKey } = deliverSchema.parse(req.body ?? {});

    const order = await getOrderForRider(id, riderId(req));
    if (!order) return reply.code(404).send({ error: 'order not found' });

    const { duplicate } = await recordEvent({
      orderId: id,
      type: 'delivered',
      idempotencyKey,
    });
    return { ok: true, status: 'delivered', duplicate };
  });
}
