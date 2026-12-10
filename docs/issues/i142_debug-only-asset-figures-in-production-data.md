**Title:** The production data ships the asset figures only debug code reads

Status: open
Category: Smallest build, Assets
Found: 2026-12-10, p382 Phase 5 (the SBP step: the `app` group over its budget)
Our workaround: none needed for correctness; it costs about 2.2 KiB gzip of the app's first download

## What happens

The gatherer writes an import's and a texture's figures into every build's data:
`__fileSize` (the source file's size, `devTools/gather/registries.ts` and `textures.ts`),
`__bytes` and `__vramBytes` (the download and the VRAM estimate before and after the asset
pipeline, `devTools/assetPipeline/generated.ts`) and `__codec` (the encoder's codec, the same
file). A production build's data keeps them, while it drops `debugData` (`ctx.isProduction` in
`devTools/gather/sceneAssets.ts`).

Nothing in a production build reads them. Their readers are the debugger's (`_dbg__AssetsData.ts`,
`_dbg__TextureInfoItems.ts`, `_dbg__GeometryInfoItems.ts`) and the dev tools (the asset
pipeline's budgets, the streaming manifest's gather, which reads `__vramBytes.out` when it cuts the
cells, before the data is written). The production build of 2026-12-10 holds 35 `__fileSize`, 110
`__bytes`, 110 `__vramBytes` and 80 `__codec` keys.

p382 Phase 5 measured the first three at 2.2 KiB of the data's 35.8 KiB gzip (`yarn sbp`'s `app`
group), 0.3 KiB of it `animationShowcase`'s 11 imports. `__codec` is on top of that. The `app`
budget was raised 37 → 40 KiB in that step, partly for these.

## A way out

Drop them where the production data drops `debugData`: a scene's imports, textures, texture
arrays, atlas slots and fonts, in `sceneAssets.ts` (and wherever a profile's or a streaming cell's
data is written; the streaming manifest's own `vramBytes` figure is computed before and stays).
Checks:

- The debugger's readers already treat each field as optional (a code-made asset has none). Prod
  test mode runs on the same data (`build:test` gathers with `NODE_ENV=production` too, so it
  already has no `debugData`): check what of its tools shows these figures, and that each shows
  "—" without them.
- A test next to the gather's production path: no `__fileSize`, `__bytes`, `__vramBytes` or
  `__codec` in a production scene's data.
- `yarn sbp`: the `app` group's figure, and its budget lowered again if it frees a KiB.
- `__averageColor` has no runtime reader either; it isn't in the production data today (0 keys),
  so nothing to drop, but check it stays so.
