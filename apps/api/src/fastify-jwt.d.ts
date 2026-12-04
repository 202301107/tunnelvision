import '@fastify/jwt';

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: { riderId: number; username: string };
    user: { riderId: number; username: string };
  }
}
