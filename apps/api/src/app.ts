import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import jwt from '@fastify/jwt';
import multipart from '@fastify/multipart';
import { createGunzip } from 'node:zlib';
import { ZodError } from 'zod';
import { env } from './env.js';
import { healthRoutes } from './routes/health.js';
import { probeRoutes } from './routes/probe.js';
import { authRoutes } from './routes/auth.js';
import { orderRoutes } from './routes/orders.js';
import { syncRoutes } from './routes/sync.js';
import { zoneRoutes } from './routes/zones.js';
import { labRoutes } from './routes/lab.js';

// Routes reachable without a JWT (method + registered route pattern).
const PUBLIC_ROUTES: ReadonlyArray<readonly [string, string]> = [
  ['GET', '/api/health'],
  ['GET', '/api/probe'],
  ['POST', '/api/auth/login'],
  ['GET', '/api/zones'],
];

export async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({ logger: true, bodyLimit: 8 * 1024 * 1024 });

  // The web app lives on another origin (Vercel), so every call is cross-origin. content-length is
  // exposed because the SDK's emulator reads it to size responses.
  await app.register(cors, {
    origin: env.CORS_ORIGINS,
    credentials: true,
    exposedHeaders: ['content-length'],
    maxAge: 86400,
  });
  await app.register(jwt, { secret: env.JWT_SECRET });
  await app.register(multipart, { limits: { fileSize: 5 * 1024 * 1024, files: 1 } });

  // The SDK gzips JSON uploads while a drop is near (Content-Encoding: gzip). Fastify does not
  // decompress request bodies on its own, so do it before the body parser sees them.
  app.addHook('preParsing', async (req, _reply, payload) => {
    if (String(req.headers['content-encoding'] ?? '').toLowerCase() !== 'gzip') return payload;
    delete req.headers['content-encoding'];
    delete req.headers['content-length']; // the compressed length no longer describes the stream
    const gunzip = createGunzip();
    gunzip.on('error', (err: Error & { statusCode?: number }) => {
      err.statusCode = 400; // a corrupt body is the client's fault, not a 500
      err.message = 'invalid gzip body';
    });
    return payload.pipe(gunzip);
  });

  // JWT guard on everything except the public allowlist.
  app.addHook('onRequest', async (req, reply) => {
    const pattern = req.routeOptions?.url ?? req.url;
    const isPublic = PUBLIC_ROUTES.some(([m, u]) => m === req.method && u === pattern);
    if (isPublic) return;
    try {
      await req.jwtVerify();
    } catch {
      return reply.code(401).send({ error: 'unauthorized' });
    }
  });

  app.setErrorHandler((err: FastifyError, _req, reply) => {
    if (err instanceof ZodError) {
      return reply.code(400).send({ error: 'validation_error', issues: err.issues });
    }
    reply.log.error(err);
    const status = err.statusCode ?? 500;
    return reply.code(status).send({ error: err.message || 'internal_error' });
  });

  await app.register(healthRoutes);
  await app.register(probeRoutes);
  await app.register(authRoutes);
  await app.register(orderRoutes);
  await app.register(syncRoutes);
  await app.register(zoneRoutes);
  if (env.LAB_ENABLED) await app.register(labRoutes);

  return app;
}
