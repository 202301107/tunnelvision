import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { pool } from '../db.js';
import { decodeGeohashCenter } from '../geohash.js';

interface ZoneRow {
  geohash: string;
  label: string | null;
  samples: number;
  avg_kbps: number;
  outage_rate: number;
  updated_at: string;
}

// bbox = "minLng,minLat,maxLng,maxLat"
const zonesQuerySchema = z.object({
  bbox: z
    .string()
    .optional()
    .transform((raw, ctx) => {
      if (!raw) return undefined;
      const parts = raw.split(',').map(Number);
      if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'bbox must be minLng,minLat,maxLng,maxLat' });
        return z.NEVER;
      }
      const [minLng, minLat, maxLng, maxLat] = parts;
      return { minLng, minLat, maxLng, maxLat };
    }),
});

const reportSchema = z.object({
  geohash7: z.string().min(1).max(12),
  kbps: z.number().min(0),
  success: z.boolean(),
});

export async function zoneRoutes(app: FastifyInstance): Promise<void> {
  // GET /api/zones?bbox= — public (no JWT). Returns cells with decoded centers.
  app.get('/api/zones', async (req) => {
    const { bbox } = zonesQuerySchema.parse(req.query);
    const res = await pool.query<ZoneRow>('SELECT * FROM zone_cells');

    const cells = res.rows
      .map((row) => ({ ...row, ...decodeGeohashCenter(row.geohash) }))
      .filter((c) => {
        if (!bbox) return true;
        return (
          c.lng >= bbox.minLng &&
          c.lng <= bbox.maxLng &&
          c.lat >= bbox.minLat &&
          c.lat <= bbox.maxLat
        );
      });

    return { cells };
  });

  // POST /api/zones/report — anonymous coarse sample (no user id stored).
  app.post('/api/zones/report', async (req) => {
    const { geohash7, kbps, success } = reportSchema.parse(req.body);
    const outageSample = success ? 0 : 1;

    const res = await pool.query<ZoneRow>(
      `INSERT INTO zone_cells (geohash, samples, avg_kbps, outage_rate, updated_at)
       VALUES ($1, 1, $2, $3, now())
       ON CONFLICT (geohash) DO UPDATE SET
         avg_kbps = (zone_cells.avg_kbps * zone_cells.samples + $2) / (zone_cells.samples + 1),
         outage_rate = (zone_cells.outage_rate * zone_cells.samples + $3) / (zone_cells.samples + 1),
         samples = zone_cells.samples + 1,
         updated_at = now()
       RETURNING *`,
      [geohash7, kbps, outageSample]
    );

    return { ok: true, cell: res.rows[0] };
  });
}
