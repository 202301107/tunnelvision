import Fastify from 'fastify';
import cors from '@fastify/cors';

const PORT = Number(process.env.PORT ?? 3000);
const HOST = process.env.HOST ?? '0.0.0.0';

const app = Fastify({ logger: true });

await app.register(cors, { origin: true });

app.get('/api/health', async () => ({ ok: true, service: 'tunnelvision-api' }));

/**
 * GET /api/probe?bytes=N — returns N random bytes, never cached.
 * Used by the SDK monitor to measure RTT and throughput. (SPEC.md §api)
 */
app.get('/api/probe', async (req, reply) => {
  const q = req.query as { bytes?: string };
  const bytes = Math.max(0, Math.min(Number(q.bytes ?? 1024) || 0, 5_000_000));
  const buf = Buffer.allocUnsafe(bytes);
  for (let i = 0; i < bytes; i++) buf[i] = Math.floor(Math.random() * 256);
  reply
    .header('cache-control', 'no-store, no-cache, must-revalidate')
    .header('content-type', 'application/octet-stream')
    .send(buf);
});

try {
  await app.listen({ port: PORT, host: HOST });
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
