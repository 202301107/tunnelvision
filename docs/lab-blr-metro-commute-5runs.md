### Reactive PWA vs Tunnelvision: blr-metro-commute, 5 runs (seeds 1, 2, 3, 4, 5)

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

Mean ± sample standard deviation (n−1) over 5 runs. Times are trace seconds (virtual clock). Bytes are KB = 1024 B.
Same trace, same seed and same scripted rider on both sides; seeds change which requests the emulator drops.

| Step | Scheduled at | Reactive stall | Tunnelvision stall |
| --- | --- | --- | --- |
| Open the order | 3 s | 0.1 s | 0.1 s |
| View the map | 8 s | 0.1 s | 0.1 s |
| Enter the OTP | 48 s | 0.1 s | 0.1 s |
| Upload the 300 KB proof photo | 64 s | 4.0 s | 0.0 s |
| Mark delivered | 74 s | 0.0 s | 0.0 s |
| Take the next order (and its map) | 165 s | 21.9 s | 0.0 s |
