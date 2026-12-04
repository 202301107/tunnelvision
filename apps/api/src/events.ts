import { pool } from './db.js';

export interface OrderEvent {
  id: number;
  order_id: string;
  type: string;
  payload: unknown;
  idempotency_key: string | null;
  created_at: string;
}

export interface EventInput {
  orderId: string;
  type: string;
  payload?: unknown;
  idempotencyKey?: string | null;
}

export interface EventResult {
  duplicate: boolean;
  event: OrderEvent;
}

// Event type -> order status transition it causes.
const STATUS_BY_TYPE: Record<string, string> = {
  otp_verified: 'otp_verified',
  proof_uploaded: 'proof_captured',
  delivered: 'delivered',
};

async function applyStatus(orderId: string, type: string): Promise<void> {
  const status = STATUS_BY_TYPE[type];
  if (status) {
    await pool.query('UPDATE orders SET status = $1 WHERE id = $2', [status, orderId]);
  }
}

/**
 * Record an order event. If an idempotency key is supplied and already exists,
 * the ORIGINAL stored event is returned and no new side effect is applied.
 */
export async function recordEvent(input: EventInput): Promise<EventResult> {
  const payload = JSON.stringify(input.payload ?? {});

  if (input.idempotencyKey) {
    const inserted = await pool.query<OrderEvent>(
      `INSERT INTO order_events (order_id, type, payload, idempotency_key)
       VALUES ($1, $2, $3::jsonb, $4)
       ON CONFLICT (idempotency_key) DO NOTHING
       RETURNING *`,
      [input.orderId, input.type, payload, input.idempotencyKey]
    );

    if (inserted.rowCount && inserted.rows[0]) {
      await applyStatus(input.orderId, input.type);
      return { duplicate: false, event: inserted.rows[0] };
    }

    const existing = await pool.query<OrderEvent>(
      'SELECT * FROM order_events WHERE idempotency_key = $1',
      [input.idempotencyKey]
    );
    return { duplicate: true, event: existing.rows[0] };
  }

  const inserted = await pool.query<OrderEvent>(
    `INSERT INTO order_events (order_id, type, payload)
     VALUES ($1, $2, $3::jsonb)
     RETURNING *`,
    [input.orderId, input.type, payload]
  );
  await applyStatus(input.orderId, input.type);
  return { duplicate: false, event: inserted.rows[0] };
}
