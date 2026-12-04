import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { pool } from '../db.js';
import { verifySecret } from '../crypto.js';

const loginSchema = z.object({
  username: z.string().min(1),
  password: z.string().min(1),
});

interface RiderRow {
  id: number;
  username: string;
  name: string;
  password_hash: string;
}

export async function authRoutes(app: FastifyInstance): Promise<void> {
  app.post('/api/auth/login', async (req, reply) => {
    const { username, password } = loginSchema.parse(req.body);

    const res = await pool.query<RiderRow>(
      'SELECT id, username, name, password_hash FROM riders WHERE username = $1',
      [username]
    );
    const rider = res.rows[0];
    if (!rider || !verifySecret(password, rider.password_hash)) {
      return reply.code(401).send({ error: 'invalid credentials' });
    }

    const token = app.jwt.sign({ riderId: rider.id, username: rider.username });
    return { token, rider: { id: rider.id, username: rider.username, name: rider.name } };
  });
}
