import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { recordEvent } from '../events.js';

const syncItemSchema = z.object({
  idempotencyKey: z.string().min(1),
  orderId: z.string().min(1),
  type: z.string().min(1),
  payload: z.unknown().optional(),
});

const syncSchema = z.object({
  items: z.array(syncItemSchema).max(500),
});

export async function syncRoutes(app: FastifyInstance): Promise<void> {
  // Batch outbox flush. Each item is idempotent on its key; a repeated item
  // returns the ORIGINAL result rather than applying twice. (SPEC.md §api)
  app.post('/api/sync', async (req) => {
    const { items } = syncSchema.parse(req.body);

    const results = [];
    for (const item of items) {
      const { duplicate, event } = await recordEvent({
        orderId: item.orderId,
        type: item.type,
        payload: item.payload,
        idempotencyKey: item.idempotencyKey,
      });
      results.push({
        idempotencyKey: item.idempotencyKey,
        status: duplicate ? 'duplicate' : 'applied',
        eventId: event.id,
        type: event.type,
      });
    }

    return { results };
  });
}
