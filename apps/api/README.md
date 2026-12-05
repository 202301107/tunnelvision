# @tunnelvision/api

Fastify + Postgres backend for Tunnelvision. See [`../../SPEC.md`](../../SPEC.md) for the full design.

## Setup

```bash
# from repo root
npm install

# configure apps/api/.env (copy from .env.example)
#   DATABASE_URL, JWT_SECRET, PORT, HOST, CORS_ORIGIN

npm run migrate -w apps/api   # create tables
npm run seed    -w apps/api   # demo rider + 6 orders + 3 zone cells (prints OTPs)
npm run dev     -w apps/api   # start API on :3000
```

The seed prints the 4-digit OTP for each order and the geohash of each dead-zone cell.

## Auth

JWT is required on every route **except** `GET /api/health`, `GET /api/probe`,
`POST /api/auth/login`, and `GET /api/zones`. Send `Authorization: Bearer <token>`.

Demo credentials: `rider1` / `demo123`.

## curl examples

```bash
BASE=http://localhost:3000

# health (public)
curl -s $BASE/api/health

# probe — N random bytes, capped at 256KB, Cache-Control: no-store (public)
curl -s "$BASE/api/probe?bytes=2048" -o /dev/null -w "%{http_code} %{size_download}B\n"

# login -> JWT (public)
TOKEN=$(curl -s $BASE/api/auth/login \
  -H 'content-type: application/json' \
  -d '{"username":"rider1","password":"demo123"}' | jq -r .token)

# next pending order (auth)
curl -s $BASE/api/orders/next -H "Authorization: Bearer $TOKEN"

# one order (auth)
curl -s $BASE/api/orders/ord_001 -H "Authorization: Bearer $TOKEN"

# verify OTP (auth) — use the OTP printed by the seed
curl -s $BASE/api/orders/ord_001/otp -H "Authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' -d '{"otp":"1234"}'

# delivery proof via base64 JSON (auth)
curl -s $BASE/api/orders/ord_001/proof -H "Authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' -d '{"photoBase64":"aGVsbG8=","contentType":"image/jpeg"}'

# delivery proof via multipart (auth)
curl -s $BASE/api/orders/ord_001/proof -H "Authorization: Bearer $TOKEN" \
  -F photo=@photo.jpg

# deliver (auth)
curl -s $BASE/api/orders/ord_001/deliver -H "Authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' -d '{"idempotencyKey":"deliver-ord_001"}'

# batch sync (auth) — idempotent on idempotencyKey; repeats return the original
curl -s $BASE/api/sync -H "Authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' \
  -d '{"items":[{"idempotencyKey":"evt-1","orderId":"ord_002","type":"delivered"}]}'

# zones in a bbox: minLng,minLat,maxLng,maxLat (public GET)
curl -s "$BASE/api/zones?bbox=77.61,12.93,77.63,12.94"

# anonymous zone sample report (auth)
curl -s $BASE/api/zones/report -H "Authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' \
  -d '{"geohash7":"tdr1yts","kbps":120,"success":true}'
```

## Database

Plain SQL migrations live in [`migrations/`](migrations/) and are applied in filename order by
`scripts/migrate.ts`, tracked in a `schema_migrations` table (safe to re-run). `scripts/seed.ts`
clears and re-inserts demo data (safe to re-run).

Tables: `riders`, `orders`, `order_events` (unique `idempotency_key`), `zone_cells`.
