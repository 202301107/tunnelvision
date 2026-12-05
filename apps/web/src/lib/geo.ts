export interface LatLng {
  lat: number;
  lng: number;
}

export interface TileCoord {
  z: number;
  x: number;
  y: number;
}

/** Slippy-map tile containing a point at zoom `z` (the scheme OSM tiles use). */
export function pointToTile(p: LatLng, z: number): TileCoord {
  const n = 2 ** z;
  const x = Math.floor(((p.lng + 180) / 360) * n);
  const latRad = (p.lat * Math.PI) / 180;
  const y = Math.floor(((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n);
  return { z, x, y };
}

export const OSM_TILE_URL = 'https://tile.openstreetmap.org';

export function tileUrl(t: TileCoord): string {
  return `${OSM_TILE_URL}/${t.z}/${t.x}/${t.y}.png`;
}

/** The (2r+1)^2 tiles around the tile containing `p`. */
export function tileGrid(p: LatLng, z: number, radius = 1): TileCoord[] {
  const c = pointToTile(p, z);
  const tiles: TileCoord[] = [];
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) tiles.push({ z, x: c.x + dx, y: c.y + dy });
  }
  return tiles;
}

/** The parent tile one zoom out (what the map shows in place of four children to save bytes). */
export function parentTile(t: TileCoord): TileCoord & { qx: number; qy: number } {
  return { z: t.z - 1, x: t.x >> 1, y: t.y >> 1, qx: t.x & 1, qy: t.y & 1 };
}

/** Great-circle distance in metres. */
export function distanceM(a: LatLng, b: LatLng): number {
  const R = 6_371_008.8;
  const rad = (d: number): number => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Initial compass bearing from a to b, degrees 0..360. */
export function bearingDeg(a: LatLng, b: LatLng): number {
  const rad = (d: number): number => (d * Math.PI) / 180;
  const y = Math.sin(rad(b.lng - a.lng)) * Math.cos(rad(b.lat));
  const x =
    Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) -
    Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lng - a.lng));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}
