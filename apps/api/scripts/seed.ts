import { randomInt } from 'node:crypto';
import { pool } from '../src/db.js';
import { hashSecret } from '../src/crypto.js';
import { encodeGeohash } from '../src/geohash.js';

interface SeedOrder {
  id: string;
  customer_name: string;
  address: string;
  lat: number;
  lng: number;
  items: Array<{ name: string; qty: number }>;
}

// 6 orders around Koramangala, Bengaluru.
const ORDERS: SeedOrder[] = [
  {
    id: 'ord_001',
    customer_name: 'Ananya Rao',
    address: '3rd Block, Koramangala, 80 Feet Road, Bengaluru 560034',
    lat: 12.9352,
    lng: 77.6245,
    items: [{ name: 'Masala Dosa', qty: 2 }, { name: 'Filter Coffee', qty: 1 }],
  },
  {
    id: 'ord_002',
    customer_name: 'Rohit Menon',
    address: '5th Block, Koramangala, Jyoti Nivas College Rd, Bengaluru 560095',
    lat: 12.9345,
    lng: 77.6205,
    items: [{ name: 'Veg Biryani', qty: 1 }, { name: 'Raita', qty: 1 }],
  },
  {
    id: 'ord_003',
    customer_name: 'Priya Nair',
    address: '6th Block, Koramangala, 100 Feet Road, Bengaluru 560095',
    lat: 12.9338,
    lng: 77.6268,
    items: [{ name: 'Paneer Butter Masala', qty: 1 }, { name: 'Butter Naan', qty: 3 }],
  },
  {
    id: 'ord_004',
    customer_name: 'Karthik Iyer',
    address: '1st Block, Koramangala, ST Bed Layout, Bengaluru 560034',
    lat: 12.9376,
    lng: 77.6228,
    items: [{ name: 'Chicken Shawarma', qty: 2 }],
  },
  {
    id: 'ord_005',
    customer_name: 'Sneha Gupta',
    address: '4th Block, Koramangala, Sony World Signal, Bengaluru 560034',
    lat: 12.9361,
    lng: 77.6256,
    items: [{ name: 'Margherita Pizza', qty: 1 }, { name: 'Garlic Bread', qty: 1 }],
  },
  {
    id: 'ord_006',
    customer_name: 'Aditya Shetty',
    address: '7th Block, Koramangala, Wipro Park Road, Bengaluru 560095',
    lat: 12.9322,
    lng: 77.6281,
    items: [{ name: 'Idli Vada Combo', qty: 2 }, { name: 'Sambar', qty: 2 }],
  },
];

// 3 dead-zone cells along the demo route (SPEC.md §demo story).
const ZONES = [
  { label: 'Basement P2', lat: 12.9348, lng: 77.6262, outage_rate: 0.9, avg_kbps: 18 },
  { label: 'Metro underpass', lat: 12.9360, lng: 77.6232, outage_rate: 0.8, avg_kbps: 42 },
  { label: 'Lift lobby', lat: 12.9332, lng: 77.6278, outage_rate: 0.6, avg_kbps: 85 },
];

function fourDigitOtp(): string {
  return String(randomInt(1000, 10000));
}

async function main(): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Idempotent re-seed: clear demo data (FKs cascade).
    await client.query('DELETE FROM order_events');
    await client.query('DELETE FROM orders');
    await client.query('DELETE FROM zone_cells');
    await client.query('DELETE FROM riders');

    const rider = await client.query<{ id: number }>(
      `INSERT INTO riders (username, name, password_hash)
       VALUES ($1, $2, $3) RETURNING id`,
      ['rider1', 'Demo Rider', hashSecret('demo123')]
    );
    const riderId = rider.rows[0].id;

    const otps: Array<{ id: string; customer: string; otp: string }> = [];
    for (const o of ORDERS) {
      const otp = fourDigitOtp();
      otps.push({ id: o.id, customer: o.customer_name, otp });
      await client.query(
        `INSERT INTO orders (id, rider_id, status, customer_name, address, lat, lng, otp_hash, items)
         VALUES ($1, $2, 'pending', $3, $4, $5, $6, $7, $8::jsonb)`,
        [o.id, riderId, o.customer_name, o.address, o.lat, o.lng, hashSecret(otp), JSON.stringify(o.items)]
      );
    }

    const zoneRows: Array<{ label: string; geohash: string }> = [];
    for (const z of ZONES) {
      const geohash = encodeGeohash(z.lat, z.lng, 7);
      zoneRows.push({ label: z.label, geohash });
      await client.query(
        `INSERT INTO zone_cells (geohash, label, samples, avg_kbps, outage_rate, updated_at)
         VALUES ($1, $2, $3, $4, $5, now())`,
        [geohash, z.label, 50, z.avg_kbps, z.outage_rate]
      );
    }

    await client.query('COMMIT');

    console.log('\n=== Tunnelvision seed complete ===');
    console.log('Rider login:  username "rider1"  password "demo123"\n');
    console.log('Order OTPs (4-digit, for POST /api/orders/:id/otp):');
    for (const row of otps) {
      console.log(`  ${row.id}  ${row.customer.padEnd(16)} OTP ${row.otp}`);
    }
    console.log('\nDead-zone cells (geohash7):');
    for (const row of zoneRows) {
      console.log(`  ${row.geohash}  ${row.label}`);
    }
    console.log('');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
