import { OSM_TILE_URL } from '../lib/geo';
import type { IoTracker } from './ioTracker';

/** Size of every fixture map tile. A real OSM tile at zoom 15-16 is typically 15-25 KB. */
export const TILE_FIXTURE_BYTES = 18 * 1024;

const NULL_BODY = new Set([101, 204, 205, 304]);

/** Deterministic filler for a tile, different per URL (so a cache mixing two tiles would show). */
function tileBytes(url: string): ArrayBuffer {
  let h = 2166136261;
  for (let i = 0; i < url.length; i++) h = Math.imul(h ^ url.charCodeAt(i), 16777619);
  const buffer = new ArrayBuffer(TILE_FIXTURE_BYTES);
  const out = new Uint8Array(buffer);
  for (let i = 0; i < out.length; i++) {
    h = Math.imul(h ^ (h >>> 15), 2246822507) + 1;
    out[i] = h >>> 24;
  }
  return buffer;
}

const urlOf = (input: RequestInfo | URL): string =>
  typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;

/**
 * The "real network" underneath the Lab's emulator.
 *  - API calls are real: they hit the running server (and its database) and are read fully inside
 *    the tracked section, so by the time the emulator paces the body nothing real is outstanding.
 *  - Map tiles are fixtures (18 KiB each). The benchmark must not depend on tile.openstreetmap.org
 *    being reachable, nor load it, and both sides then see byte-identical tiles.
 */
export function createLabFetch(io: IoTracker): typeof fetch {
  return (input, init) => {
    const url = urlOf(input);
    if (url.startsWith(OSM_TILE_URL)) {
      return Promise.resolve(
        new Response(tileBytes(url), {
          status: 200,
          headers: { 'content-type': 'image/png', 'content-length': String(TILE_FIXTURE_BYTES) },
        })
      );
    }
    return io.track(
      (async () => {
        const res = await fetch(input, init);
        const body = NULL_BODY.has(res.status) ? null : await res.arrayBuffer();
        const headers = new Headers(res.headers);
        headers.delete('content-encoding');
        if (body) headers.set('content-length', String(body.byteLength));
        return new Response(body, { status: res.status, statusText: res.statusText, headers });
      })()
    );
  };
}
