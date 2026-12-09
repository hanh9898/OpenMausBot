# M5: Performance and token efficiency

## Goal

Keep frequent functional test checkpoints inexpensive as case count grows.

## Design

Batch assertions in the native verifier. Return structured text rather than screenshots to the model; persist at most one original PNG per checkpoint when explicitly enabled. Keep video encoding independent of model image tokens and release capture on the turn boundary. Use the existing store's limits and bounded UI pagination. Do not introduce a separate database or vector index.

## Fixture measurement

Measured on an isolated temporary filesystem with 100 synthetic 1280x720 form PNGs (mean 40,598 bytes). The 1,000-case test cycles through those 100 different frames; it does not simulate actual browser actions, model inference or video encoding.

| Cases | Stored cases | Write time | Read all 100-row pages |
| ---: | ---: | ---: | ---: |
| 100 | 100 | 52 ms | 4 ms |
| 1,000 | 1,000 | 480 ms | 39 ms |

Adjacent identical frames can be deduplicated; this fixture did not produce any adjacent repeats. The approximate source PNG payload at 1,000 checkpoints is 40.6 MB before metadata. Actual production page images, disk pressure and device encoding costs may differ substantially. The store's 200 MB conversation quota is a hard practical limit, not a guarantee that every case has an image.

## Remaining acceptance gate

Compare 100 and 1,000 authorized functional UI cases with the V4 path on a real browser. Measure model/tool tokens, tool-call count, latency distributions, CPU/memory, PNG and video bytes, failed evidence writes, and replay availability. Use the same fixture, conditions and assertions. Do not claim 100× improvement or an end-to-end throughput number from the storage fixture. Record a result even if it contradicts the proposed design.
