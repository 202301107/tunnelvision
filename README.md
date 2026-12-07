# Tunnelvision

**A web SDK that predicts a connectivity drop before it happens, works out how many bytes the network can still carry, and spends that budget on the requests that matter most.**

By Shambhavi Singh · Hackathon problem SNH-WD-04 "WebPulse: Predictive Network-Aware Application"

| | |
| --- | --- |
| Live app | https://tunnelvision-zeta.vercel.app |
| Benchmark Lab | https://tunnelvision-zeta.vercel.app/lab |
| API health | https://tunnelvision-api.onrender.com/api/health |
| Demo video | [DEMO VIDEO: youtu.be link] |
| Demo GIF | [DEMO GIF] |

> The API runs on Render's free tier, which sleeps when idle. The first visit after a break can take **up to a minute** to wake; the app shows a "Waking the server up" screen meanwhile. Opening the health link first wakes it.

![Trace Replay Lab mid-dead-zone: Tunnelvision reads DARK and has finished the rider script, while the standard PWA is still on a spinner.](docs/lab-dark.png)

*Trace Replay Lab mid-dead-zone: Tunnelvision reads DARK and has finished the rider script, while the standard PWA is still on a spinner.*

---

## The idea

Video players already pick a bitrate from *predicted* throughput. Tunnelvision does the same for **every request a web app makes**. A delivery rider walks into a basement car park, the signal dies, and a normal PWA is left with whatever it happened to load. Tunnelvision sees the drop coming, packs the things the rider will need, sends pending writes early, and shrinks what it still has to upload.

## The core idea: Connectivity Budget

How many bytes can still be moved before the link goes dark:

```
budget = Σ (t < seconds until dark)  predicted_kbps[t] × 125 bytes/s  ×  0.7 safety  ×  confidence
```

`predicted_kbps` is the forecaster's per-second series, `0.7` haircuts it because real links under-deliver their average, and `confidence` scales it down when the forecast is unsure. If no drop is predicted, the whole 30 s forecast horizon counts.

That byte budget feeds a **deadline-aware knapsack** ([`schedule.ts`](packages/sdk/src/scheduler/schedule.ts), a pure function with unit tests):

1. `critical` items go first, soonest "needed by" first, as long as each still fits in the budget.
2. A 0/1 knapsack (dynamic programming, 4 KB units) spends the remaining bytes on the highest total value.
3. The chosen set is ordered earliest-deadline-first, so the most urgent items arrive before the link dies.
4. Walking that order, each item's finish time comes from draining the per-second forecast, not one average rate.
5. An item that would finish after dark (or after its own deadline) causes the lowest value-per-byte non-critical item ahead of it to be dropped.
6. Step 5 repeats until the plan is feasible; everything not chosen is deferred.

```mermaid
flowchart LR
  subgraph Signals
    P[Probes<br/>RTT, kbps, failures]
    G[GPS<br/>position, speed, heading]
    Z[Zone map<br/>known dead cells]
  end
  P --> F[Forecaster<br/>pDrop, time to dark,<br/>per-second kbps]
  G --> F
  Z --> F
  F --> B[Connectivity Budget<br/>bytes before dark]
  B --> K[Knapsack Scheduler<br/>what to send, in what order]
  K --> PE[Policy Engine<br/>NORMAL, PREPARE, DARK, RECOVER]
  PE --> C[Prefetch cache]
  PE --> O[Outbox<br/>IndexedDB writes]
  PE --> CP[Compression<br/>gzip JSON, downscale images]
  PE --> D[Deferral<br/>low-value items wait]
  C --> API[(API + Postgres)]
  O --> API
  CP --> API
  D -.-> API
```

The policy engine is a small state machine: **NORMAL → PREPARE** (a drop is likely or close) **→ DARK** (offline: writes go to the outbox, reads come from the cache) **→ RECOVER** (flush the outbox, resume deferred work) **→ NORMAL**.

---

## Results

Both apps are the real rider app, each with its own SDK instance and network emulator, replaying the **same trace** with the **same scripted rider** and the **same seed**. The reactive side is a well-built offline PWA (retries, cache of what was already loaded, an outbox for writes) with no forecasting, no budget and no prefetch, so any difference comes from prediction.

The headline result uses a trace I recorded myself; two generated traces follow it as extra scenarios.

### Recorded on a real phone

**Reactive PWA vs Tunnelvision: trace-20261207-141820, 5 runs (seeds 1, 2, 3, 4, 5)**

| Metric | Reactive (standard PWA) | Tunnelvision (predictive) | Change |
| --- | --- | --- | --- |
| Actions completed (of 6) | 6 ± 0 | 6 ± 0 | no change in actions completed (same) |
| Failed attempts | 0 ± 0 | 0 ± 0 | no change in failed attempts (same) |
| Total stall time | 9.5 s ± 0.6 s | 4.8 s ± 0.0 s | −49% stall time (better) |
| Task completion time | 56.7 s ± 0.6 s | 52.0 s ± 0.0 s | −8% completion time (better) |
| Bytes used | 708.7 KB ± 0.0 KB | 1.10 MB ± 155.8 KB | +59% bytes used (worse) |
| Bytes wasted | 0.0 KB ± 0.0 KB | 310.4 KB ± 32.2 KB | +310.4 KB bytes wasted (baseline 0) (worse) |
| Writes lost | 0 ± 0 | 0 ± 0 | no change in writes lost (same) |
| of which probes | 0.0 KB ± 0.0 KB | 444.8 KB ± 136.4 KB | +444.8 KB probe bytes (baseline 0) (worse) |
| Server has all writes at | 80.6 s ± 29.0 s | 88.6 s ± 23.6 s | +10% time to sync (worse) |

Mean ± sample standard deviation (n−1) over 5 runs. Times are trace seconds (virtual clock). Bytes are KB = 1024 B. Seeds change which requests the emulator drops.

**Where the stall time goes, per scripted step**

| Step | Scheduled at | Reactive stall | Tunnelvision stall |
| --- | --- | --- | --- |
| Open the order | 2 s | 0.4 s | 0.4 s |
| View the map | 5 s | 0.4 s | 0.4 s |
| Enter the OTP | 35 s | 4.0 s | 4.0 s |
| Upload the 300 KB proof photo | 41 s | 0.0 s | 0.0 s |
| Mark delivered | 47 s | 0.0 s | 0.0 s |
| Take the next order (and its map) | 54 s | 4.7 s | 0.0 s |

**What this shows**

- **Both apps finished 6/6 actions with 0 lost writes.** Tunnelvision does not make the rider's work succeed where the baseline fails; the baseline's outbox and retries already protect the data. **The win is speed:** stall time −49% and task completion time −8%.
- **It costs data.** Tunnelvision used **+59% more** (1.10 MB vs 708.7 KB), including **444.8 KB of probes** and **310.4 KB of prefetch that turned out not to be needed**.
- **Time to sync did not improve.** The server had every write 10% *later* with Tunnelvision (88.6 s vs 80.6 s), but the run-to-run spread (± 23.6 s and ± 29.0 s) is larger than that gap, so it is a tie, not a loss.
- **Only one step differs:** "Take the next order" stalls 4.7 s on the reactive side and 0.0 s on Tunnelvision, because the next order and its map were already packed before the dead zone. The other five steps stall the same on both sides, including the OTP step (4.0 s each).
- **This is a trace-replay simulation on a trace I recorded myself, not a field study.** It is one trace, one scripted rider and five seeds.

**The trace**

The trace lives at [`traces/live-run.json`](traces/live-run.json). I recorded it with the app's `/record` page and exported it as `trace-20261207-141820`; the file was renamed afterwards. The Lab loads every file in `traces/`, so it appears in the Lab's trace picker. Open `/lab`, pick it, and press **Run 5×** to reproduce the table, or **Export results** to get the JSON and Markdown. The Lab runs on a deterministic virtual clock (time only moves when no real I/O is in flight), so repeating a run with the same trace and seeds gives the same numbers. A full Run 5× takes about a minute.

### Synthetic scenarios (generated traces, not real recordings)

Two traces in `traces/` are generated by `npm run gen:traces` from a written spec of where the rider is and what the network does. They exist to test harder situations than my one recording: a long outage and a repeated one. Same setup as above: 5 seeded runs, mean ± sample standard deviation.

**`blr-basement-run`** (180 s: good 4G, a ramp down into a car park, a 35 s outage, recovery)

| Metric | Reactive (standard PWA) | Tunnelvision (predictive) | Change |
| --- | --- | --- | --- |
| Actions completed (of 6) | 6 ± 0 | 6 ± 0 | no change in actions completed (same) |
| Failed attempts | 0.4 ± 0.5 | 0 ± 0 | −100% failed attempts (better) |
| Total stall time | 18.6 s ± 0.1 s | 4.3 s ± 0.0 s | −77% stall time (better) |
| Task completion time | 104.1 s ± 1.2 s | 89.0 s ± 0.0 s | −15% completion time (better) |
| Bytes used | 636.4 KB ± 0.0 KB | 1.29 MB ± 51.0 KB | +108% bytes used (worse) |
| Bytes wasted | 0.0 KB ± 0.0 KB | 324.8 KB ± 40.2 KB | +324.8 KB bytes wasted (baseline 0) (worse) |
| Writes lost | 0 ± 0 | 0 ± 0 | no change in writes lost (same) |
| of which probes | 0.0 KB ± 0.0 KB | 624.0 KB ± 16.0 KB | +624.0 KB probe bytes (baseline 0) (worse) |
| Server has all writes at | 114.8 s ± 1.6 s | 112.0 s ± 0.0 s | −2% time to sync (better) |

| Step | Scheduled at | Reactive stall | Tunnelvision stall |
| --- | --- | --- | --- |
| Open the order | 3 s | 0.1 s | 0.1 s |
| View the map | 8 s | 0.1 s | 0.1 s |
| Enter the OTP | 62 s | 0.1 s | 0.1 s |
| Upload the 300 KB proof photo | 72 s | 4.0 s | 4.0 s |
| Mark delivered | 84 s | 0.0 s | 0.0 s |
| Take the next order (and its map) | 92 s | 14.3 s | 0.0 s |

**`blr-metro-commute`** (240 s: two outages, 25 s in a metro underpass and 30 s in a basement, with a long good stretch between them)

| Metric | Reactive (standard PWA) | Tunnelvision (predictive) | Change |
| --- | --- | --- | --- |
| Actions completed (of 6) | 6 ± 0 | 6 ± 0 | no change in actions completed (same) |
| Failed attempts | 2.2 ± 0.4 | 0 ± 0 | −100% failed attempts (better) |
| Total stall time | 26.2 s ± 0.1 s | 0.3 s ± 0.0 s | −99% stall time (better) |
| Task completion time | 188.3 s ± 1.0 s | 162.0 s ± 0.0 s | −14% completion time (better) |
| Bytes used | 636.4 KB ± 0.0 KB | 1.74 MB ± 30.8 KB | +180% bytes used (worse) |
| Bytes wasted | 0.0 KB ± 0.0 KB | 321.2 KB ± 19.7 KB | +321.2 KB bytes wasted (baseline 0) (worse) |
| Writes lost | 0 ± 0 | 0 ± 0 | no change in writes lost (same) |
| of which probes | 0.0 KB ± 0.0 KB | 1.06 MB ± 11.3 KB | +1.06 MB probe bytes (baseline 0) (worse) |
| Server has all writes at | 89.0 s ± 0.0 s | 90.0 s ± 0.0 s | +1% time to sync (worse) |

| Step | Scheduled at | Reactive stall | Tunnelvision stall |
| --- | --- | --- | --- |
| Open the order | 3 s | 0.1 s | 0.1 s |
| View the map | 8 s | 0.1 s | 0.1 s |
| Enter the OTP | 48 s | 0.1 s | 0.1 s |
| Upload the 300 KB proof photo | 64 s | 4.0 s | 0.0 s |
| Mark delivered | 74 s | 0.0 s | 0.0 s |
| Take the next order (and its map) | 165 s | 21.9 s | 0.0 s |

### Across all three traces

- **Consistent:** every trace finished 6/6 actions with 0 lost writes on both sides, and Tunnelvision stalled less on every trace (real trace −49%, basement −77%, metro −99%). On the real and basement traces the whole saving comes from the "next order" step, whose data was prefetched before the outage; on metro the photo upload also contributes (4.0 s vs 0.0 s).
- **Failed attempts:** the standard PWA had 0 on the real trace, 0.4 on basement and 2.2 on metro, versus 0 for Tunnelvision every time. They appear only on the generated traces.
- **The cost is data:** +59% on the real trace, +108% on basement and +180% on metro. Most of the extra is connectivity probes (up to 1.06 MB on metro), plus 310.4 to 324.8 KB of prefetch per trace that was never used.
- **Sync time barely moves:** +10% on the real trace (within its run-to-run spread), −2% on basement and +1% on metro.

All three are trace-replay simulations with one scripted rider. **The real trace is the strongest evidence because I recorded it myself;** the generated traces show how the result changes in other conditions, but they were written to contain outages, so treat them as scenarios, not measurements.

---

## Run it locally

Needs Node 20+ and a Postgres database (a local one, or a free [Neon](https://neon.tech) project).

```bash
npm install

# API: copy the example env, then set DATABASE_URL (and JWT_SECRET)
cp apps/api/.env.example apps/api/.env
npm run migrate -w apps/api     # create tables
npm run seed    -w apps/api     # demo rider, 6 orders, 3 dead-zone cells; prints the order OTPs

npm run dev                     # API on :3000 and web on :5173
```

- Rider app: http://localhost:5173 (sign-in is automatic: demo rider `rider1` / `demo123`)
- Lab: http://localhost:5173/lab · Recorder: http://localhost:5173/record
- The seed prints each order's 4-digit OTP and also writes them to `DEMO_CREDENTIALS.local.md` (git-ignored). The Lab reads them itself.
- `npm run test` runs all unit tests, `npm run lint` lints, `npm run build` builds everything.
- Deploy: [`render.yaml`](render.yaml) (API) and [`apps/web/vercel.json`](apps/web/vercel.json) (web, with `VITE_API_BASE` set to the API URL).

## What's where

```
packages/sdk   @tunnelvision/sdk: emulator, monitor, forecaster, budget, scheduler, outbox, policy, tv.ts
apps/api       Fastify + Postgres API (orders, OTP, proof upload, sync, zone map, probe, Lab helpers)
apps/web       React PWA: / rider app, /lab benchmark, /record trace recorder, /about
traces/        Per-second network + GPS traces (live-run.json is the recorded one)
docs/          Lab screenshot and the real-trace results
SPEC.md        Full design
```

**Tech stack:** TypeScript (strict) everywhere · SDK: pure, framework-agnostic, Dexie (IndexedDB), Vitest · API: Node 20, Fastify, Postgres (`pg`), zod, JWT · Web: React 18, Vite, Tailwind, React Router, Zustand, Leaflet, Recharts, vite-plugin-pwa · Hosting: Vercel (web), Render (API), Neon (database).

## Limitations

- **Simulation, one real trace.** The headline numbers come from replaying a single self-recorded trace through a network emulator with a scripted six-step rider; the other two traces are generated. They show the mechanism works; they are not field results and say nothing yet about other routes, phones or carriers.
- **It spends data to save time.** Probing and speculative prefetch cost +59% bytes in this run, and some prefetch was wasted. On a metered plan that is a real trade-off.
- **The forecaster is hand-tuned.** Its weights are set by hand in one config file, and the zone map is a small seeded demo set, not real coverage data.
- **The Lab uses stand-ins for repeatability.** Map tiles are fixed 18 KiB fixtures and the proof photo is a generated ~300 KB JPEG, identical on both sides.
- **Browser coverage.** Developed and automated-tested in Chromium (Edge). Background Sync is Chromium-only; other browsers fall back to the page's `online` event.- **Free hosting.** The API sleeps when idle (see the note at the top).

## Roadmap

- **Learned forecaster:** replace the hand-set weights with a model trained on crowd-recorded traces.
- **Real crowdsourced zone map:** the recorder already sends anonymous per-cell reports (a ~150 m geohash, a speed and success or failure); aggregate them into a live dead-zone map.
- **WebTransport:** move probes and uploads onto a connection that tolerates path changes and gives finer-grained throughput signals.
