-- Tunnelvision initial schema (see SPEC.md §apps/api)

CREATE TABLE IF NOT EXISTS riders (
  id            SERIAL PRIMARY KEY,
  username      TEXT UNIQUE NOT NULL,
  name          TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS orders (
  id            TEXT PRIMARY KEY,
  rider_id      INTEGER NOT NULL REFERENCES riders(id) ON DELETE CASCADE,
  status        TEXT NOT NULL DEFAULT 'pending',
  customer_name TEXT NOT NULL,
  address       TEXT NOT NULL,
  lat           DOUBLE PRECISION NOT NULL,
  lng           DOUBLE PRECISION NOT NULL,
  otp_hash      TEXT NOT NULL,
  items         JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS orders_rider_status_idx ON orders (rider_id, status);

CREATE TABLE IF NOT EXISTS order_events (
  id              SERIAL PRIMARY KEY,
  order_id        TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  type            TEXT NOT NULL,
  payload         JSONB NOT NULL DEFAULT '{}'::jsonb,
  idempotency_key TEXT UNIQUE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS order_events_order_idx ON order_events (order_id, created_at);

CREATE TABLE IF NOT EXISTS zone_cells (
  geohash     TEXT PRIMARY KEY,
  label       TEXT,
  samples     INTEGER NOT NULL DEFAULT 0,
  avg_kbps    DOUBLE PRECISION NOT NULL DEFAULT 0,
  outage_rate DOUBLE PRECISION NOT NULL DEFAULT 0,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
