import ngeohash from 'ngeohash';
import {
  createClock,
  createEmulator,
  createTunnelvision,
  type Clock,
  type Emulator,
  type PackedEvent,
  type Position as SdkPosition,
  type Tunnelvision,
} from '@tunnelvision/sdk';
import { formatBytes } from '../lib/format';
import { buildDemoTrace, DEMO_ZONES } from '../lib/demoTrace';
import { onFlushNudge, requestBackgroundSync } from '../lib/pwa';
import { pushToast, useRider, type ClientMode } from './store';

/** Empty = same origin (Vite proxies /api to the API in dev). Set VITE_API_BASE to call it directly. */
export const API_BASE: string = import.meta.env.VITE_API_BASE ?? '';

const ANALYTICS_MS = 15_000;
const STATS_MS = 1000;

interface Client {
  tv: Tunnelvision;
  clock?: Clock;
  emulator?: Emulator;
  dispose(): void;
}

let client: Client | undefined;

export const getTv = (): Tunnelvision | undefined => client?.tv;
export const getClock = (): Clock | undefined => client?.clock;

/** Words for the toast: "next order + map", from the groups the app registered. */
function packedText(ids: readonly string[], bytes: number, zone: string | null): string {
  const { groups } = useRider.getState();
  const shorts: string[] = [];
  for (const g of groups) {
    if (g.ids.some((id) => ids.includes(id)) && !shorts.includes(g.short)) shorts.push(g.short);
  }
  const what = shorts.length > 0 ? shorts.join(' + ') : 'updates';
  return `Packed ${what}${zone ? ` for ${zone}` : ''} (${formatBytes(bytes)})`;
}

/** Create the Tunnelvision client for a mode. Live = real network + real GPS. Trace = emulator + demo trace. */
export function startClient(mode: ClientMode, speed: number): Client {
  client?.dispose();

  const cleanups: Array<() => void> = [];
  let lastGps: SdkPosition | undefined;
  let clock: Clock | undefined;
  let emulator: Emulator | undefined;
  let trace: ReturnType<typeof buildDemoTrace> = [];

  if (mode === 'trace') {
    trace = buildDemoTrace();
    clock = createClock({ speed });
    emulator = createEmulator(trace, { seed: 1, clock });
  }

  const tv = createTunnelvision({
    apiBase: API_BASE,
    mode: 'predictive',
    emulator,
    zones: DEMO_ZONES,
    getPosition: mode === 'live' ? () => lastGps : undefined,
    defaultHeaders: (): Record<string, string> => {
      const token = useRider.getState().token;
      return token ? { Authorization: `Bearer ${token}` } : {};
    },
  });

  // ---- GPS (live) / trace position
  if (mode === 'live') {
    if (!('geolocation' in navigator)) {
      useRider.setState({ gpsError: 'No GPS on this device: forecasting from the network alone.' });
    } else {
      const id = navigator.geolocation.watchPosition(
        (p) => {
          lastGps = {
            lat: p.coords.latitude,
            lng: p.coords.longitude,
            speedMps: p.coords.speed ?? 0,
            headingDeg: p.coords.heading ?? 0,
          };
          useRider.setState({ position: lastGps, gpsError: undefined });
        },
        (e) => useRider.setState({ gpsError: `GPS unavailable (${e.message}): forecasting from the network alone.` }),
        { enableHighAccuracy: true, maximumAge: 1000 }
      );
      cleanups.push(() => navigator.geolocation.clearWatch(id));
    }
  }

  // ---- SDK -> store
  let packedBytes = 0;
  const packedIds = new Set<string>();

  cleanups.push(
    tv.on('forecast', (forecast) => {
      const patch: Partial<ReturnType<typeof useRider.getState>> = {
        forecast,
        tvState: tv.getState(),
        prefetched: tv.prefetchedIds(),
        plan: tv.getPlan(),
      };
      if (emulator && clock) {
        const s = emulator.currentSample();
        patch.position = { lat: s.lat, lng: s.lng, speedMps: s.speed, headingDeg: s.heading };
        patch.traceLabel = s.label;
        patch.simDownKbps = s.downKbps;
      }
      useRider.setState(patch);
    }),
    tv.on('plan', (plan) => useRider.setState({ plan })),
    tv.on('packed', (p: PackedEvent) => {
      // One toast per episode that grows as more is packed, instead of a toast per round.
      packedBytes += p.bytes;
      p.ids.forEach((id) => packedIds.add(id));
      pushToast(packedText([...packedIds], packedBytes, p.zoneLabel), 'safe', 'packed');
      useRider.setState({ prefetched: tv.prefetchedIds() });
    }),
    tv.on('state', ({ from, to, forecast }) => {
      useRider.setState({ tvState: to });
      if (to === 'PREPARE') {
        packedBytes = 0;
        packedIds.clear();
        const where = forecast.zoneLabel ? ` near ${forecast.zoneLabel}` : '';
        pushToast(`Signal drop expected${where}. Packing what you will need.`, 'warn', 'state');
      } else if (to === 'DARK') {
        pushToast('You are offline. Working from what was packed; your actions are being saved.', 'warn', 'state');
      } else if (to === 'RECOVER') {
        pushToast('Back online. Syncing your saved actions.', 'safe', 'state');
      } else if (to === 'NORMAL' && from === 'RECOVER') {
        pushToast('All synced.', 'safe', 'state');
      }
    })
  );

  // ---- polled bits: outbox size, trace clock
  let hadPending = false;
  const statsTimer = setInterval(() => {
    void tv.stats().then((stats) => {
      useRider.setState({ stats, pending: stats.writesPending });
      // Work just landed in the outbox: ask the browser to wake us when the link is back.
      if (stats.writesPending > 0 && !hadPending) requestBackgroundSync();
      hadPending = stats.writesPending > 0;
    });
  }, STATS_MS);
  cleanups.push(() => clearInterval(statsTimer));
  cleanups.push(onFlushNudge(() => void tv.flush().catch(() => undefined)));

  if (clock) {
    cleanups.push(clock.onTick((t) => useRider.setState({ traceT: t })));
    useRider.setState({ traceLength: trace.length, tracePlaying: true });
    clock.start();
  }

  // ---- background analytics: the one 'whenever' upload. Skipped while a drop is near.
  const analyticsTimer = setInterval(() => {
    const { forecast, position } = useRider.getState();
    if (!forecast || !position || tv.getAdaptation().deferWhenever) return;
    const key = crypto.randomUUID();
    void tv
      .upload(
        '/api/zones/report',
        { geohash7: ngeohash.encode(position.lat, position.lng, 7), kbps: Math.round(forecast.kbpsNow), success: forecast.kbpsNow > 0, idempotencyKey: key },
        { idempotencyKey: key, deadline: 'whenever', value: 5 }
      )
      .catch(() => undefined);
  }, ANALYTICS_MS);
  cleanups.push(() => clearInterval(analyticsTimer));

  client = {
    tv,
    clock,
    emulator,
    dispose() {
      cleanups.forEach((fn) => fn());
      tv.destroy();
      clock?.pause();
      if (client?.tv === tv) client = undefined;
    },
  };
  return client;
}

// ---------------------------------------------------------------------------- dev trace controls

export const traceControls = {
  play(): void {
    getClock()?.start();
    useRider.setState({ tracePlaying: true });
  },
  pause(): void {
    getClock()?.pause();
    useRider.setState({ tracePlaying: false });
  },
  seek(sec: number): void {
    getClock()?.seek(sec);
  },
  setSpeed(multiplier: number): void {
    getClock()?.setSpeed(multiplier);
    useRider.setState({ traceSpeed: multiplier });
  },
};
