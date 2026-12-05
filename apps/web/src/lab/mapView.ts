import { parentTile, tileGrid, tileUrl } from '../lib/geo';
import { TILE_HINT_BYTES } from '../lib/tiles';
import { getTv } from '../state/tvClient';
import type { Order, Session } from '../state/store';

/** The map is 3 x 3 tiles at zoom 16, the same grid the app declares for prefetching. */
export const MAP_ZOOM = 16;

export interface TileRequest {
  url: string;
  value: number;
}

/**
 * The tiles the map asks for. Mirrors TvTileLayer: normally the 9 tiles at zoom 16; when the SDK
 * says to drop a zoom level (PREPARE / DARK) each tile comes from its parent, so the 9 become at
 * most 4 requests, and those parents are what was prefetched.
 */
export function mapTileRequests(order: Pick<Order, 'lat' | 'lng'>, coarse: boolean): TileRequest[] {
  const here = { lat: order.lat, lng: order.lng };
  const grid = tileGrid(here, MAP_ZOOM, 1);
  if (!coarse) return grid.map((t) => ({ url: tileUrl(t), value: 45 }));
  const urls = new Set(grid.map((t) => tileUrl(parentTile(t))));
  return [...urls].map((url) => ({ url, value: 60 }));
}

/**
 * Load the map for an order through the SDK, like the Leaflet layer would. `loaded` remembers the
 * tiles already on screen, so a retry only asks for the ones still missing. Throws when any tile
 * is still missing afterwards (the rider would see a grey map and try again).
 */
export async function viewMap(ses: Session, order: Order, loaded: Set<string>): Promise<void> {
  const tv = getTv(ses);
  if (!tv) throw new Error('Not ready');
  const coarse = tv.getAdaptation().tileZoomDelta < 0;
  const wanted = mapTileRequests(order, coarse);
  const publish = (): void =>
    ses.store.setState({ mapTiles: { loaded: wanted.filter((w) => loaded.has(w.url)).length, total: wanted.length } });
  publish();

  await Promise.all(
    wanted
      .filter((w) => !loaded.has(w.url))
      .map(async (w) => {
        try {
          const res = await tv.fetch(w.url, { value: w.value, deadline: 'before-drop', bytesHint: TILE_HINT_BYTES });
          if (!res.ok) throw new Error(`tile HTTP ${res.status}`);
          await ses.track(res.arrayBuffer());
          loaded.add(w.url);
        } catch {
          /* counted below */
        } finally {
          publish();
        }
      })
  );
  const missing = wanted.filter((w) => !loaded.has(w.url)).length;
  if (missing > 0) throw new Error(`${missing} of ${wanted.length} map tiles did not load`);
}
