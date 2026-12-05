import L from 'leaflet';
import type { Tunnelvision } from '@tunnelvision/sdk';
import { OSM_TILE_URL, parentTile, tileUrl } from './geo';

export const TILE_HINT_BYTES = 18 * 1024;

/**
 * OSM tile layer that loads every tile through `tv.fetch`, so tiles can be prefetched before a
 * drop, are shaped by the emulator in trace mode, and come from the cache when offline.
 *
 * When the SDK says to lower the zoom by one (PREPARE/DARK), a tile is drawn from its parent one
 * level out: one 512 px image cropped to the right quadrant. That is one request in place of four,
 * and the parents are exactly what was prefetched.
 */
export class TvTileLayer extends L.TileLayer {
  constructor(private readonly getTv: () => Tunnelvision | undefined) {
    super(`${OSM_TILE_URL}/{z}/{x}/{y}.png`, {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    });
  }

  override createTile(coords: L.Coords, done: L.DoneCallback): HTMLElement {
    const tile = document.createElement('div');
    tile.className = 'tv-tile';
    const img = document.createElement('img');
    img.alt = '';
    img.decoding = 'async';
    tile.append(img);

    const tv = this.getTv();
    const coarse = (tv?.getAdaptation().tileZoomDelta ?? 0) < 0 && coords.z > 1;
    const src = coarse ? parentTile(coords) : { ...coords, qx: 0, qy: 0 };
    if (coarse) {
      img.style.width = '512px';
      img.style.height = '512px';
      img.style.marginLeft = `${-src.qx * 256}px`;
      img.style.marginTop = `${-src.qy * 256}px`;
    }

    if (!tv) {
      done(new Error('not ready'), tile);
      return tile;
    }

    tv.fetch(tileUrl(src), { value: coarse ? 60 : 45, deadline: 'before-drop', bytesHint: TILE_HINT_BYTES })
      .then((res) => {
        if (!res.ok) throw new Error(`tile HTTP ${res.status}`);
        return res.blob();
      })
      .then((blob) => {
        const url = URL.createObjectURL(blob);
        img.onload = () => {
          URL.revokeObjectURL(url);
          done(undefined, tile);
        };
        img.onerror = () => {
          URL.revokeObjectURL(url);
          done(new Error('bad tile'), tile);
        };
        img.src = url;
      })
      .catch((err: unknown) => done(err instanceof Error ? err : new Error(String(err)), tile));

    return tile;
  }
}
