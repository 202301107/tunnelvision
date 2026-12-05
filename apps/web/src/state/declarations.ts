import type { DeclaredItem } from '@tunnelvision/sdk';
import { tileGrid, tileUrl } from '../lib/geo';
import type { Order, PlanGroup } from './store';

/** Rough size of one OSM tile, for budgeting (the real size replaces it once fetched). */
export const TILE_BYTES = 18 * 1024;
const ORDER_BYTES = 2 * 1024;
const MAP_ZOOM = 16;

export interface Declarations {
  items: DeclaredItem[];
  groups: PlanGroup[];
}

function orderItems(order: Order, role: 'current' | 'next'): Declarations {
  const label = role === 'current' ? `Order ${order.id} details` : `Next order · ${order.customer_name}`;
  const mapLabel = role === 'current' ? 'Map · delivery area' : `Map · ${order.address.split(',')[0]}`;
  const detail: DeclaredItem = {
    id: `order:${order.id}`,
    kind: 'fetch',
    url: `/api/orders/${order.id}`,
    bytes: ORDER_BYTES,
    value: role === 'current' ? 100 : 90,
    deadline: 'critical', // the app is useless without order details
  };

  // Tiles at the zoom the map shows, plus their parents one level out: when a drop is near the map
  // drops a zoom level (4x fewer tiles), and those parents must already be on the device.
  const here = { lat: order.lat, lng: order.lng };
  const parents = tileGrid(here, MAP_ZOOM - 1, 1);
  const children = role === 'current' ? tileGrid(here, MAP_ZOOM, 1) : [];
  const tiles: DeclaredItem[] = [...parents, ...children].map((t) => ({
    id: `tile:${t.z}:${t.x}:${t.y}:${order.id}`,
    kind: 'fetch',
    url: tileUrl(t),
    bytes: TILE_BYTES,
    value: t.z === MAP_ZOOM - 1 ? 60 : 45,
    deadline: 'before-drop',
  }));

  return {
    items: [detail, ...tiles],
    groups: [
      { id: `order:${order.id}`, label, short: role === 'current' ? 'order details' : 'next order', ids: [detail.id] },
      { id: `map:${order.id}`, label: mapLabel, short: 'map', ids: tiles.map((t) => t.id) },
    ],
  };
}

/**
 * What the scheduler may pack: the current order, the one after it, and a background refresh of
 * the zone map (deferred: nobody is waiting for it). Order details are critical, map tiles are
 * before-drop, the refresh is whenever.
 */
export function buildDeclarations(current?: Order, next?: Order): Declarations {
  const parts = [current && orderItems(current, 'current'), next && orderItems(next, 'next')].filter(
    (p): p is Declarations => !!p
  );
  const zones: DeclaredItem = {
    id: 'zones',
    kind: 'fetch',
    url: '/api/zones',
    bytes: 3 * 1024,
    value: 15,
    deadline: 'whenever',
  };
  return {
    items: [...parts.flatMap((p) => p.items), zones],
    groups: [...parts.flatMap((p) => p.groups), { id: 'zones', label: 'Zone map refresh', short: 'zone map', ids: [zones.id] }],
  };
}
