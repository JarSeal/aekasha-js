**Title:** On WebGPU the render submit grows with the world texts in view while the GPU frame doesn't

Status: open | measured in p399 Phase 2, not investigated
Category: Text, Performance
Found: 2026-12-01, p399 Phase 2 (the text showcase's measurements on the PC)

## What happens

The text measurement bench's `world` suite (`npx tsx devTools/bench/textMeasure.ts`: static
12-glyph world texts in a grid filling a 1600 × 900 view, one batch, 11 draws in every case;
Windows Chrome 157, AMD RDNA 3, 3 pages a case) on WebGPU:

| World texts in view | GPU frame | Render submit | Main thread |
| ------------------: | --------: | ------------: | ----------: |
|                   0 |   0.15 ms |       0.28 ms |     0.66 ms |
|               1,000 |   0.17 ms |       0.53 ms |     0.94 ms |
|               2,000 |   0.18 ms |       1.34 ms |     2.02 ms |
|              10,000 |   0.22 ms |       2.94 ms |     3.34 ms |

The same 10,000 texts behind the camera (their cells culled) submit in 0.25 ms, and on WebGL2 on
the same GPU the in-view 10,000 submit in 0.60 ms (0.24 with none). Nothing moves, so the batch's
table isn't uploaded; the draw count doesn't change. The `effects` suite (10,000 texts in
`plexSansDisplay`, 2.89 ms) and the `followers` suite's 10,000 static texts (2.90 ms) show the
same.

p392 Phase 5 measured the render submit growing on an Apple GPU too (0.88 to 2.18 ms at 10,000
static texts) and read it as the CPU waiting on the GPU, whose frame was 5.75 ms there. On RDNA 3
the GPU frame is 0.22 ms, so that isn't it here, or the timer queries miss the work the CPU waits
for (the compositor, a queue the timestamps don't bracket).

## Where to look

- A CPU profile of `world 10,000` against `world 0` on WebGPU: where the 2.6 ms goes inside the
  render call (three's WebGPU backend, the bind groups, the instanced draws' per-frame work).
- Whether the time is a wait (`getCurrentTexture`, the queue's backpressure) or work.
- 10,000 texts is 160,000 glyph instances; a 1,000-text scene pays about 0.25 ms of it.
