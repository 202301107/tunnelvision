# Tunnelvision — SPEC

**Hackathon:** Web Dev track, problem SNH-WD-04 "WebPulse: Predictive Network-Aware Application".
**Team:** Solo dev, 2 days. **Priority:** a working, demoable product over completeness.

## One-line pitch

A web SDK + demo app that predicts a connectivity drop **before** it happens, works out how
many bytes of network are left before "dark", and uses a **deadline-aware knapsack scheduler**
to spend that budget on the requests that matter most. Video players already pick a bitrate from
predicted throughput; Tunnelvision does this for **every request a web app makes**.

---

## Architecture

Monorepo (npm workspaces).

### `packages/sdk` → `@tunnelvision/sdk`

Pure TypeScript, framework-agnostic. Modules:

#### 1. `emulator/`
Deterministic network emulator that replays a TRACE (only used in Lab/demo mode; disabled in
live mode). Wraps `fetch`:
- applies RTT delay,
- bandwidth (`delay = bytes / kbps`),
- packet loss (random fail by loss rate, **seeded RNG**),
- full outage (reject with `NetworkError`).

Exposes a shared clock (`start` / `pause` / `seek` / `speed`).

#### 2. `monitor/`
Active probes every 2s (`GET /api/probe?bytes=N` through the same fetch path): records
`rttMs`, `kbps`, `success`. Also reads `navigator.connection` when available (progressive
enhancement only).

#### 3. `forecaster/`
Outputs `Forecast`:
```ts
Forecast {
  pDrop15s: number;        // 0..1
  etaDarkSec: number | null;
  kbpsNow: number;
  kbpsSeries: number[];    // [30] per-second forecast
  confidence: number;
  reasons: string[];
}
```

**a) Spatial lookahead:** project current position along heading for 30s using speed; sample
dead-zone cells (geohash precision 7) along the path from the zone map; if a cell has
`outageRate > 0.5` or `avgKbps < 64`, `etaDarkSec = distance / speed`.

**b) Temporal trend:** EWMA of RTT, RTT slope over last 10s, probe-failure ratio over last 10s,
throughput ratio (now vs 30s avg). Combine with a logistic function with hand-set weights in
one config file (weights documented).

**c) Final pDrop** = `max(spatial, temporal)` when both agree within 10s, else weighted blend.
Always return human-readable reasons, e.g. `"Weak zone 'Basement P2' in 14s"`.

#### 4. `budget/`
`ConnectivityBudget = sum over t < etaDarkSec of kbpsSeries[t] * 1000 / 8 * safety(0.7) * confidence`.
Returns **bytes**.

#### 5. `scheduler/`
Deadline-aware 0/1 knapsack.
```ts
Item {
  id: string;
  kind: 'fetch' | 'upload';
  bytes: number;
  value: number;        // 1..100
  deadline: 'critical' | 'before-drop' | 'whenever';
  neededBySec?: number;
}
```
- DP over capacity in **4KB units**.
- `'critical'` items always first if they fit.
- Chosen items are then ordered by earliest deadline (EDF) and must also finish in time
  (cumulative bytes / forecast kbps < `etaDarkSec`); drop the lowest value-density items until
  feasible.
- Returns:
```ts
Plan {
  chosen: Item[];
  deferred: Item[];
  budgetBytes: number;
  usedBytes: number;
  expectedFinishSec: number;
}
```
Pure function + full unit tests (Vitest).

#### 6. `outbox/`
IndexedDB (Dexie) queue of writes with idempotency keys, priority and `createdAt`. Flushed by
priority on reconnect, with exponential backoff. Survives reloads.

#### 7. `policy/`
State machine:
```
NORMAL -> PREPARE (pDrop15s > 0.5 or etaDarkSec < 30) -> DARK (offline) -> RECOVER -> NORMAL
```
- **On PREPARE:** run scheduler, prefetch chosen items into cache, flush outbox before dark,
  compress JSON uploads (`CompressionStream` gzip), downscale images (canvas, quality 0.6),
  lower map tile zoom by 1, defer `'whenever'` items.
- **On DARK:** all writes go to outbox, all reads from cache.
- **On RECOVER:** flush outbox, then resume deferred items.

#### 8. `tv.ts` — Public API
```ts
createTunnelvision({ apiBase, mode: 'predictive' | 'reactive', emulator? })
// returns:
{
  fetch(url, { value, deadline, bytesHint }),
  upload(...),
  declare(items[]),
  on('forecast' | 'plan' | 'state', cb),
  getState(),
}
```
`mode: 'reactive'` = **BASELINE**: a normal, well-built offline-capable PWA (on-demand fetch,
retries with timeout, cache of whatever was already loaded, outbox for writes) but **NO**
forecasting, **NO** budget, **NO** prefetch. The baseline must be fair: our win must come from
**prediction**, not from having an outbox.

### `apps/api`
Node 20 + Fastify + TypeScript + `pg` + `zod` + `@fastify/jwt` + `@fastify/cors`.

**Tables:**
- `riders`
- `orders(id, rider_id, status, customer_name, address, lat, lng, otp_hash, items json)`
- `order_events(id, order_id, type, payload, idempotency_key UNIQUE, created_at)`
- `zone_cells(geohash PK, label, samples, avg_kbps, outage_rate, updated_at)`

**Endpoints:**
- `POST /api/auth/login` (demo rider → JWT)
- `GET /api/orders/next`
- `GET /api/orders/:id`
- `POST /api/orders/:id/otp`
- `POST /api/orders/:id/proof` (photo, multipart or base64)
- `POST /api/orders/:id/deliver`
- `POST /api/sync` (batch outbox, idempotent)
- `GET /api/zones?bbox=`
- `POST /api/zones/report` (anonymous coarse samples: geohash7 + kbps + success, no user id)
- `GET /api/probe?bytes=N` (returns N random bytes, no-cache)
- `GET /api/health`

### `apps/web`
React 18 + Vite + TypeScript + Tailwind + React Router + Zustand + Leaflet (OSM tiles) +
Recharts + `vite-plugin-pwa` (injectManifest).

**Routes:**
- `/` Rider app
- `/lab` Trace Replay Lab
- `/record` Trace Recorder
- `/about` architecture page

### `traces/`
Trace JSON files: array of per-second samples:
```ts
{ t, lat, lng, speed, heading, downKbps, upKbps, rttMs, loss, label? }
```

---

## Demo story
A delivery rider in Bengaluru heading into a basement car park (P2) and then a metro underpass.
Seed 3 dead-zone cells along the route.

## Lab scoreboard metrics (per client)
- actions completed
- actions failed
- total stall time (ms the user waited on a spinner)
- task completion time
- bytes used
- bytes wasted (prefetched but unused)
- writes lost (**must be 0**)
