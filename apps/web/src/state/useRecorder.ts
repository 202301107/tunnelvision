import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createMonitor } from '@tunnelvision/sdk';
import { createRecorder, type Fix, type Row } from '../lib/recorder';
import { API_BASE } from './tvClient';

export type GeoStatus = 'idle' | 'waiting' | 'ok' | 'denied' | 'unavailable';
export type WakeStatus = 'unsupported' | 'off' | 'on';
export type Permission = 'granted' | 'denied' | 'prompt' | 'unknown';

const STORAGE_KEY = 'tv.recording';
const STALE_FIX_MS = 5000;

/** Is this page allowed to use location at all? Needs HTTPS (localhost counts) and a geolocation API. */
export function locationSupport(): { secure: boolean; hasGeo: boolean } {
  return { secure: window.isSecureContext, hasGeo: 'geolocation' in navigator };
}

function loadSaved(): Row[] {
  try {
    const rows = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]') as Row[];
    return rows.filter((r) => r.probe); // a probe that never answered is not worth keeping
  } catch {
    return [];
  }
}

export function useRecorder() {
  const fixRef = useRef<{ fix: Fix; at: number }>();
  const watchRef = useRef<number>();
  const lockRef = useRef<WakeLockSentinel | null>(null);
  const runningRef = useRef(false);

  const recorder = useMemo(() => {
    const monitor = createMonitor({
      fetch: (input, init) => window.fetch(input, init),
      apiBase: API_BASE,
      probeBytes: 8192,
      timeoutMs: 2500,
    });
    return createRecorder({
      getFix: () => (fixRef.current && Date.now() - fixRef.current.at < STALE_FIX_MS ? fixRef.current.fix : undefined),
      probe: async () => {
        const s = await monitor.probeOnce();
        return { ok: s.ok, rttMs: s.rttMs, kbps: s.kbps };
      },
    });
  }, []);

  const rows = useSyncExternalStore(recorder.subscribe, recorder.rows);
  const [running, setRunning] = useState(false);
  const [geo, setGeo] = useState<GeoStatus>('idle');
  const [permission, setPermission] = useState<Permission>('unknown');
  const [wake, setWake] = useState<WakeStatus>('wakeLock' in navigator ? 'off' : 'unsupported');
  const [label, setLabelState] = useState<string>();
  const [restored, setRestored] = useState(false);

  // ---- location permission, so a denial is visible before the first tap
  useEffect(() => {
    let status: PermissionStatus | undefined;
    const sync = (): void => setPermission(status?.state ?? 'unknown');
    navigator.permissions
      ?.query({ name: 'geolocation' })
      .then((s) => {
        status = s;
        s.addEventListener('change', sync);
        sync();
      })
      .catch(() => undefined);
    return () => status?.removeEventListener('change', sync);
  }, []);

  // ---- bring back an unsaved recording after a reload, and keep saving while it grows
  useEffect(() => {
    const saved = loadSaved();
    if (saved.length > 0) {
      recorder.load(saved);
      setRestored(true);
    }
  }, [recorder]);

  useEffect(() => {
    try {
      if (rows.length > 0) localStorage.setItem(STORAGE_KEY, JSON.stringify(rows));
    } catch {
      /* storage full: the recording stays in memory and can still be exported */
    }
  }, [rows]);

  // ---- wake lock: keep the screen on while recording, and take it back after a tab switch
  const acquireWake = useCallback(async () => {
    if (!('wakeLock' in navigator)) return;
    try {
      const lock = await navigator.wakeLock.request('screen');
      lockRef.current = lock;
      setWake('on');
      lock.addEventListener('release', () => setWake('off'));
    } catch {
      setWake('off'); // refused (low battery, background tab)
    }
  }, []);

  const releaseWake = useCallback(async () => {
    await lockRef.current?.release().catch(() => undefined);
    lockRef.current = null;
    setWake('wakeLock' in navigator ? 'off' : 'unsupported');
  }, []);

  useEffect(() => {
    const onVisible = (): void => {
      if (document.visibilityState === 'visible' && runningRef.current) void acquireWake();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [acquireWake]);

  const stopWatch = useCallback(() => {
    if (watchRef.current !== undefined) navigator.geolocation.clearWatch(watchRef.current);
    watchRef.current = undefined;
  }, []);

  const stop = useCallback(async () => {
    runningRef.current = false;
    stopWatch();
    await recorder.stop();
    await releaseWake();
    setRunning(false);
    setGeo('idle');
  }, [recorder, releaseWake, stopWatch]);

  const start = useCallback(() => {
    const { secure, hasGeo } = locationSupport();
    if (!secure || !hasGeo || recorder.isRunning()) return;
    setRestored(false);
    fixRef.current = undefined;
    setGeo('waiting');
    watchRef.current = navigator.geolocation.watchPosition(
      (p) => {
        fixRef.current = {
          at: Date.now(),
          fix: {
            lat: p.coords.latitude,
            lng: p.coords.longitude,
            speed: p.coords.speed,
            heading: p.coords.heading,
          },
        };
        setGeo('ok');
      },
      (e) => {
        if (e.code === e.PERMISSION_DENIED) {
          setGeo('denied');
          void stop(); // a trace with no positions is useless: stop instead of recording nothing
        } else {
          setGeo('unavailable'); // no signal right now (a tunnel is a fine place to lose GPS): keep going
        }
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 10_000 }
    );
    runningRef.current = true;
    recorder.start();
    setRunning(true);
    void acquireWake();
  }, [acquireWake, recorder, stop]);

  const setLabel = useCallback(
    (next: string | undefined) => {
      recorder.setLabel(next);
      setLabelState(next);
    },
    [recorder]
  );

  const discard = useCallback(() => {
    recorder.clear();
    localStorage.removeItem(STORAGE_KEY);
    setLabelState(undefined);
    setRestored(false);
  }, [recorder]);

  useEffect(
    () => () => {
      runningRef.current = false;
      stopWatch();
      void recorder.stop();
      void lockRef.current?.release().catch(() => undefined);
    },
    [recorder, stopWatch]
  );

  return { rows, running, geo, permission, wake, label, restored, start, stop, setLabel, discard };
}
