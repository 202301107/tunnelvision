import ngeohash from 'ngeohash';
import {
  createClock,
  createEmulator,
  createTunnelvision,
  type Clock,
  type Emulator,
  type PackedEvent,
  type TrackIo,
  type Position as SdkPosition,
  type TraceSample,
  type Tunnelvision,
} from '@tunnelvision/sdk';
import { formatBytes } from '../lib/format';
import { DEMO_ZONES } from '../lib/demoTrace';
import { onFlushNudge, requestBackgroundSync } from '../lib/pwa';
import { pushToast, type Client, type ClientMode, type RiderState, type Session } from './store';

/** Empty = same origin (Vite proxies /api to the API in dev). Set VITE_API_BASE to call it directly. */
export const API_BASE: string = import.meta.env.VITE_API_BASE ?? '';

const ANALYTICS_MS = 15_000;
const STATS_MS = 1000;

export const getTv = (ses: Session): Tunnelvision | undefined => ses.client?.tv;
export const getClock = (ses: Session): Clock | undefined => ses.client?.clock;

/** Words for the toast: "next order + map", from the groups the app registered. */
function packedText(ses: Session, ids: readonly string[], bytes: number, zone: string | null): string {
  const { groups } = ses.store.getState();
  const shorts: string[] = [];
  for (const g of groups) {
    if (g.ids.some((id) => ids.includes(id)) && !shorts.includes(g.short)) shorts.push(g.short);
  }
  const what = shorts.length > 0 ? shorts.join(' + ') : 'updates';
  return `Packed ${what}${zone ? ` for ${zone}` : ''} (${formatBytes(bytes)})`;
}

/** What differs between the real app, the dev trace replay and the Lab. */
export interface ClientConfig {
  /** Which SDK mode runs. The real app is always `predictive`. */
  sdkMode: 'predictive' | 'reactive';
  /** Replay a trace (its clock drives the SDK) instead of using the real network. */
  emulator?: Emulator;
  /** Read the device GPS (real app, live mode). */
  gps: boolean;
  /** Send the periodic anonymous zone report. */
  analytics: boolean;
  /** Poll SDK stats once a second and nudge Background Sync (real app). The Lab reads stats itself. */
  poll: boolean;
  /** Suffix for cache/database names, so several clients can coexist. */
  namespace?: string;
  trackIo?: TrackIo;
  /** Seconds a failed request keeps the app serving from cache before it tries the network again. SDK default 10. */
  offlineCooldownSec?: number;
}

/** Create the Tunnelvision client for the real app: live network + GPS, or the dev trace replay. */
export function startClient(ses: Session, mode: ClientMode, speed: number, traceSamples: TraceSample[] = []): Client {
  let clock: Clock | undefined;
  let emulator: Emulator | undefined;
  if (mode === 'trace') {
    clock = createClock({ speed });
    emulator = createEmulator(traceSamples, { seed: 1, clock });
  }
  const client = buildClient(ses, { sdkMode: 'predictive', emulator, gps: mode === 'live', analytics: true, poll: true });
  if (clock) {
    const off = clock.onTick((t) => ses.store.setState({ traceT: t }));
    const dispose = client.dispose;
    client.dispose = () => {
      off();
      clock?.pause(); // this clock belongs to the app (a Lab clock is shared and belongs to the Lab)
      dispose();
    };
    ses.store.setState({ traceLength: traceSamples.length > 0 ? traceSamples[traceSamples.length - 1].t + 1 : 0, tracePlaying: true });
    clock.start();
  }
  return client;
}

/** Create one side of the Lab: the same app on an emulated network, nothing else running. */
export function startLabClient(ses: Session, cfg: Pick<ClientConfig, 'sdkMode' | 'emulator' | 'namespace' | 'trackIo' | 'offlineCooldownSec'>): Client {
  return buildClient(ses, { ...cfg, gps: false, analytics: false, poll: false });
}

function buildClient(ses: Session, cfg: ClientConfig): Client {
  ses.client?.dispose();

  const store = ses.store;
  const cleanups: Array<() => void> = [];
  let lastGps: SdkPosition | undefined;
  const emulator = cfg.emulator;
  const clock = emulator?.clock;

  const tv = createTunnelvision({
    apiBase: API_BASE,
    mode: cfg.sdkMode,
    emulator,
    zones: DEMO_ZONES,
    namespace: cfg.namespace,
    trackIo: cfg.trackIo,
    offlineCooldownSec: cfg.offlineCooldownSec,
    getPosition: cfg.gps ? () => lastGps : undefined,
    defaultHeaders: (): Record<string, string> => {
      const token = store.getState().token;
      return token ? { Authorization: `Bearer ${token}` } : {};
    },
  });

  // ---- GPS (live)
  if (cfg.gps) {
    if (!('geolocation' in navigator)) {
      store.setState({ gpsError: 'No GPS on this device: forecasting from the network alone.' });
    } else {
      const id = navigator.geolocation.watchPosition(
        (p) => {
          lastGps = {
            lat: p.coords.latitude,
            lng: p.coords.longitude,
            speedMps: p.coords.speed ?? 0,
            headingDeg: p.coords.heading ?? 0,
          };
          store.setState({ position: lastGps, gpsError: undefined });
        },
        (e) => store.setState({ gpsError: `GPS unavailable (${e.message}): forecasting from the network alone.` }),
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
      const patch: Partial<RiderState> = {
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
      store.setState(patch);
    }),
    tv.on('plan', (plan) => store.setState({ plan })),
    tv.on('packed', (p: PackedEvent) => {
      // One toast per episode that grows as more is packed, instead of a toast per round.
      packedBytes += p.bytes;
      p.ids.forEach((id) => packedIds.add(id));
      pushToast(ses, packedText(ses, [...packedIds], packedBytes, p.zoneLabel), 'safe', 'packed');
      store.setState({ prefetched: tv.prefetchedIds() });
    }),
    tv.on('state', ({ from, to, forecast }) => {
      store.setState({ tvState: to });
      if (to === 'PREPARE') {
        packedBytes = 0;
        packedIds.clear();
        const where = forecast.zoneLabel ? ` near ${forecast.zoneLabel}` : '';
        pushToast(ses, `Signal drop expected${where}. Packing what you will need.`, 'warn', 'state');
      } else if (to === 'DARK') {
        pushToast(ses, 'You are offline. Working from what was packed; your actions are being saved.', 'warn', 'state');
      } else if (to === 'RECOVER') {
        pushToast(ses, 'Back online. Syncing your saved actions.', 'safe', 'state');
      } else if (to === 'NORMAL' && from === 'RECOVER') {
        pushToast(ses, 'All synced.', 'safe', 'state');
      }
    })
  );

  // ---- polled bits: outbox size (real app only; the Lab reads stats itself)
  if (cfg.poll) {
    let hadPending = false;
    const statsTimer = setInterval(() => {
      void tv.stats().then((stats) => {
        store.setState({ stats, pending: stats.writesPending });
        // Work just landed in the outbox: ask the browser to wake us when the link is back.
        if (stats.writesPending > 0 && !hadPending) requestBackgroundSync();
        hadPending = stats.writesPending > 0;
      });
    }, STATS_MS);
    cleanups.push(() => clearInterval(statsTimer));
    cleanups.push(onFlushNudge(() => void tv.flush().catch(() => undefined)));
  }

  // ---- background analytics: the one 'whenever' upload. Skipped while a drop is near.
  if (cfg.analytics) {
  const analyticsTimer = setInterval(() => {
    const { forecast, position } = store.getState();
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
  }

  const client: Client = {
    tv,
    clock,
    emulator,
    dispose() {
      cleanups.forEach((fn) => fn());
      tv.destroy();
      if (ses.client?.tv === tv) ses.client = undefined;
    },
  };
  ses.client = client;
  return client;
}

// ---------------------------------------------------------------------------- dev trace controls

export const traceControls = {
  play(ses: Session): void {
    getClock(ses)?.start();
    ses.store.setState({ tracePlaying: true });
  },
  pause(ses: Session): void {
    getClock(ses)?.pause();
    ses.store.setState({ tracePlaying: false });
  },
  seek(ses: Session, sec: number): void {
    getClock(ses)?.seek(sec);
  },
  setSpeed(ses: Session, multiplier: number): void {
    getClock(ses)?.setSpeed(multiplier);
    ses.store.setState({ traceSpeed: multiplier });
  },
};
