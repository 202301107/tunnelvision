import type { FastifyInstance } from 'fastify';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';

const MAX_BYTES = 256 * 1024; // 256KB cap (SPEC.md §api)

const querySchema = z.object({
  bytes: z.coerce.number().int().min(0).max(MAX_BYTES).default(1024),
});

export async function probeRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/probe', async (req, reply) => {
    const { bytes } = querySchema.parse(req.query);
    const buf = randomBytes(bytes);
    reply
      .header('Cache-Control', 'no-store')
      .header('Content-Type', 'application/octet-stream')
      .send(buf);
  });
}
