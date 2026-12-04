# CLAUDE.md

**Read `SPEC.md` before any task.** It is the single source of truth for the design.

## What this is
Tunnelvision — a predictive, network-aware web SDK + delivery-rider demo app.
Hackathon project (SNH-WD-04 "WebPulse"). Favour a working demo over completeness.

## Stack
- **Monorepo:** npm workspaces (`packages/*`, `apps/*`).
- **SDK** (`packages/sdk`, `@tunnelvision/sdk`): pure TypeScript, framework-agnostic, Vitest.
- **API** (`apps/api`): Node 20 + Fastify + TypeScript + pg + zod + @fastify/jwt + @fastify/cors.
- **Web** (`apps/web`): React 18 + Vite + TS + Tailwind + React Router + Zustand + Leaflet +
  Recharts + vite-plugin-pwa.

## Commands (run from repo root)
- `npm run dev` — runs API + web together (concurrently).
- `npm run build` — builds all workspaces.
- `npm run test` — runs all workspace tests (SDK unit tests via Vitest).
- `npm run lint` — ESLint across the repo.
- `npm run dev -w apps/api` / `-w apps/web` — run one workspace.

## Folder map
```
packages/sdk   SDK: emulator, monitor, forecaster, budget, scheduler, outbox, policy, tv.ts
apps/api       Fastify API + Postgres
apps/web       React PWA: / rider, /lab replay, /record recorder, /about
traces/        Trace JSON (per-second network samples)
SPEC.md        Full design — read first
```

## Conventions
- **TypeScript strict** everywhere (`strict: true`, no implicit any).
- **Small files**, one responsibility each. Keep SDK modules independent and pure where possible.
- The `scheduler/` and `budget/` are **pure functions** with unit tests.
- SDK must stay framework-agnostic — no React/DOM assumptions beyond `fetch` / Web APIs it wraps.
- `.env` is never committed; copy from `.env.example`.
