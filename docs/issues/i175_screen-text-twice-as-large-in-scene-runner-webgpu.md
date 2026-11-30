**Title:** `SCREEN` texts draw twice as large in the scene runner's WebGPU snapshots

Status: open
Category: Tooling (`yarn verify:scenes`), Text
Found: 2026-11-29, p394 Phase 1 step 4 (the `textShowcase` Labels station's scene runner variant); seen again in Phase 2 step 4 (the Screen text station)
Our workaround: none. Don't record `textShowcase`'s baselines (`yarn verify:scenes --only textShowcase --update`) until this is understood: a WebGPU baseline would keep the doubled size.

## What happens

In `yarn verify:scenes --only textShowcase` (macOS, Chrome, Apple GPU), every `SCREEN`-sized
text in the WebGPU snapshots is about twice the CSS pixel size it's given: the Sizing station's
`SCREEN` texts, the Labels station's labels (14 px) and the Screen text station's pools (16 to
24 px). In the same runner's `--webgl` snapshots they're the right size, and so they are on
WebGPU in the `run-aekasha-js` skill's driver (a 1024 × 576 page screenshot), so it's neither the
text feature on WebGPU alone nor the station's code. `WORLD`-sized texts are the same on both.

Labels with longer strings overlapped in those snapshots, so the Labels station's are kept short.

## Where to look

- A `SCREEN` text's scale (`features/text/TextMaterial.ts`' `worldUnitsPerCssPixel`) is
  `clip.w × 2 ÷ (P[1][1] × viewport.w ÷ screenDPR)`: the viewport's height in device pixels over
  three's `screenDPR` (the renderer's pixel ratio, an `onRenderUpdate` uniform).
- The runner shoots through the test bridge's `snapshot`, `takeSnapshotAsync`
  (`kernel/render/Snapshot.ts`), which sets the renderer's pixel ratio to 1 and renders at the
  snapshot's size. Check what `viewport` and `screenDPR` hold during that render on each backend,
  and the page's device scale factor in the runner against the driver's. If the snapshot path is
  the cause, an app's own `takeSnapshotAsync` of a `SCREEN` text is wrong too, and this issue
  moves to the band of app-facing bugs.
