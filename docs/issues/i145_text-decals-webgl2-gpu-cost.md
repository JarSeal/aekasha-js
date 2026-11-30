**Title:** On WebGL2 a text decal costs ~0.04 ms of GPU time, about 18× WebGPU's on the same GPU

Status: open | measured in p397 Phase 2, not investigated
Category: Decals, Text, Performance
Found: 2026-11-30, p397 Phase 2 (the glyph grid's measurement)
Our workaround: none; WebGPU, the default, doesn't have it

## What happens

64 text decals (`plexSans`, `BLEND`, a 12-glyph string each, in one scene pool) on a wall filling
the view cost 2.6 ms of GPU time on WebGL2, against 0.14-0.21 ms on WebGPU on the same GPU. It
isn't the glyph grid: the flat path (a quad per glyph) and the grid path (the surface's patch, the
fragment's grid lookup) cost the same within noise. It grows with the decals, not a fixed cost per
frame: one decal is +0.2 ms.

`npx tsx devTools/bench/textMeasure.ts --suites decals` (the text showcase's measurement station,
`?textMeasure=decals`; 3 pages a case, 300 frames, 1600 × 900 at a device scale of 1, AMD RDNA 3,
Windows Chrome 157; each figure the GPU time over the wall alone; the single decal's one page,
`--apis webgl --decal-count 1 --repeat 1`):

| Case | WebGPU | WebGL2 |
| --- | ---: | ---: |
| 1 decal, flat wall | — | +0.23 ms |
| 1 decal, rippled wall (the grid) | — | +0.14 ms |
| 64 decals, flat wall | +0.14 ms | +2.58 ms |
| 64 decals, rippled wall (the grid) | +0.21 ms | +2.63 ms |

WebGL2 draws the pool in 13 draws (the `BATCHED` merge group's multi-draw), WebGPU in 139 (a draw
per decal, r187). p392's texts don't show it: 10,000 12-glyph world texts were +4.6 ms on WebGPU
and +5.1 on WebGL2 (an Apple GPU, p392 Phase 5).

## Suspects

What the two paths share, in the order to check them:

- **The pool's batched draw on WebGL2.** A text decal pool is a `BATCHED` merge group
  (`features/merging/`) of a `MeshStandardNodeMaterial`; on WebGL2 three's `BatchedMesh` reads
  each draw's matrix and colour from data textures in the vertex stage, and a transparent batch
  sorts and rewrites its draw list. The same bench with `ATLAS` decals (p396's pools) would tell
  whether it's every decal pool's or the text decal material's.
- **The lit fragment.** The text decal material is lit (`MeshStandardNodeMaterial`: the scene's sun
  and its shadow map, the environment), the text's own quads unlit (`MeshBasicNodeMaterial`). An
  unlit copy of the material in the bench would tell.
- **The row reads.** Four `textureLoad`s of the pool's RGBA32F table per fragment, from a flat
  varying (`TextDecalMaterial.ts`); p392's text graph reads its table in the fragment too and
  doesn't pay this.

## A way out

Not known until the suspect is. Measure each with the bench's `decals` suite (`--apis webgl`),
changing one thing at a time; WebGL2's GPU figure needs `EXT_disjoint_timer_query_webgl2`.
