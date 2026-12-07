### Reactive PWA vs Tunnelvision: blr-basement-run, 5 runs (seeds 1, 2, 3, 4, 5)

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

Mean ± sample standard deviation (n−1) over 5 runs. Times are trace seconds (virtual clock). Bytes are KB = 1024 B.
Same trace, same seed and same scripted rider on both sides; seeds change which requests the emulator drops.

| Step | Scheduled at | Reactive stall | Tunnelvision stall |
| --- | --- | --- | --- |
| Open the order | 3 s | 0.1 s | 0.1 s |
| View the map | 8 s | 0.1 s | 0.1 s |
| Enter the OTP | 62 s | 0.1 s | 0.1 s |
| Upload the 300 KB proof photo | 72 s | 4.0 s | 4.0 s |
| Mark delivered | 84 s | 0.0 s | 0.0 s |
| Take the next order (and its map) | 92 s | 14.3 s | 0.0 s |
