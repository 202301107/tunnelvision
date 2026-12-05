import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { distanceM } from '../lib/geo';
import { TvTileLayer } from '../lib/tiles';
import { useRider, useSession, type Order } from '../state/store';
import { getTv } from '../state/tvClient';

const dot = (cls: string) =>
  L.divIcon({ className: '', html: `<div class="${cls}"></div>`, iconSize: [18, 18], iconAnchor: [9, 9] });
const DEST_ICON = dot('h-[18px] w-[18px] rounded-full border-[3px] border-ink bg-amber');
const RIDER_ICON = dot('h-[18px] w-[18px] rounded-full border-[3px] border-paper bg-teal');

/** Static map (zoom 16) on the destination. Tiles come through tv.fetch, so they can be packed. */
export function OrderMap({ order }: { order: Order }) {
  const ses = useSession();
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map>();
  const layer = useRef<TvTileLayer>();
  const rider = useRef<L.Marker>();
  const position = useRider((s) => s.position);
  const state = useRider((s) => s.tvState);

  useEffect(() => {
    if (!el.current) return;
    const m = L.map(el.current, {
      center: [order.lat, order.lng],
      zoom: 16,
      zoomControl: false,
      dragging: false,
      scrollWheelZoom: false,
      doubleClickZoom: false,
      touchZoom: false,
      boxZoom: false,
      keyboard: false,
      attributionControl: true,
    });
    if (!ses.scriptedMap) {
      const l = new TvTileLayer(() => getTv(ses));
      l.addTo(m);
      layer.current = l;
    }
    L.marker([order.lat, order.lng], { icon: DEST_ICON, keyboard: false }).addTo(m);
    map.current = m;
    return () => {
      m.remove();
      map.current = undefined;
      layer.current = undefined;
      rider.current = undefined;
    };
  }, [ses, order.id, order.lat, order.lng]);

  // Tiles pick coarse vs fine when created, so redraw when the policy state changes.
  useEffect(() => {
    if (state === 'PREPARE' || state === 'DARK') layer.current?.redraw();
  }, [state]);

  useEffect(() => {
    const m = map.current;
    if (!m || !position) return;
    if (!rider.current) rider.current = L.marker(position, { icon: RIDER_ICON, keyboard: false }).addTo(m);
    else rider.current.setLatLng(position);
  }, [position, order.id]);

  const dist = position ? Math.round(distanceM(position, order) / 10) * 10 : undefined;

  return (
    <div>
      <div
        ref={el}
        role="img"
        aria-label={`Map of ${order.address}`}
        className="h-48 w-full overflow-hidden rounded-2xl border border-ink-600 bg-ink-700"
      />
      <p className="mt-1 text-sm text-paper/70">
        {dist !== undefined ? (
          <>
            <span className="num font-semibold text-paper">{dist >= 1000 ? `${(dist / 1000).toFixed(1)} km` : `${dist} m`}</span> to
            the drop-off
          </>
        ) : (
          'Waiting for your position'
        )}
      </p>
    </div>
  );
}
