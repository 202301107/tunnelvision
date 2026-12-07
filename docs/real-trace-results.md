### Reactive PWA vs Tunnelvision: trace-20261207-141820, 5 runs (seeds 1, 2, 3, 4, 5)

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

Mean ± sample standard deviation (n−1) over 5 runs. Times are trace seconds (virtual clock). Bytes are KB = 1024 B.
Same trace, same seed and same scripted rider on both sides; seeds change which requests the emulator drops.

| Step | Scheduled at | Reactive stall | Tunnelvision stall |
| --- | --- | --- | --- |
| Open the order | 2 s | 0.4 s | 0.4 s |
| View the map | 5 s | 0.4 s | 0.4 s |
| Enter the OTP | 35 s | 4.0 s | 4.0 s |
| Upload the 300 KB proof photo | 41 s | 0.0 s | 0.0 s |
| Mark delivered | 47 s | 0.0 s | 0.0 s |
| Take the next order (and its map) | 54 s | 4.7 s | 0.0 s |
