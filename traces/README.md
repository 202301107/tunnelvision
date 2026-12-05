# Traces

Per-second network + GPS samples that the emulator replays (Lab, and the Rider app's **Trace replay**).
Each file is an array of:

```ts
{ t, lat, lng, speed, heading, downKbps, upKbps, rttMs, loss, label? }
```

`downKbps: 0` means a full outage. Every `*.json` in this folder shows up in the Rider app's
Developer tools → **Trace replay** picker (rebuild or restart `npm run dev` after adding one).

| File | Length | What happens |
| --- | --- | --- |
| `blr-basement-run.json` | 180 s | Good 4G, a ramp down into the car park (RTT to 600 ms, 10% loss), **35 s outage in Basement P2**, recovery, then a short weak stretch in the Metro underpass. |
| `blr-metro-commute.json` | 240 s | **Two outages** (Metro underpass 25 s, Basement P2 30 s), a long good stretch between them, and a weak patch in the Lift lobby. |
| `demo-bengaluru-p2.json` | 5 s | Hand-written 5-sample stub from the scaffold. |

The two `blr-*` files are **synthetic**. They are generated, not recorded:

```
npm run gen:traces        # runs scripts/gen-trace.ts
```

`scripts/gen-trace.ts` takes time-stamped waypoints (where the rider is) and segments (what the
network does: good, degrade, outage, recover, weak). It is seeded, so the same spec always writes the
same bytes, and it checks that the rider really is inside the named dead-zone cell for the whole
of each zone segment.

**Replace with your own recorded trace from /record for the final demo.** Record a real run on a
phone at `/record` (needs HTTPS), tap **Export trace JSON**, and drop the file in this folder.
Samples from the recorder use the same shape; `upKbps` is estimated (the recorder has no upload probe).
