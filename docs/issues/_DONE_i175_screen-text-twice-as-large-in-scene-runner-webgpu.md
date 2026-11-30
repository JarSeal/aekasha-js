**Title:** `SCREEN` texts draw twice as large in the scene runner's WebGPU snapshots

Status: fixed | 2026-11-30, p394 Phase 5 step 1: a snapshot measures CSS-pixel sizes against the canvas
Category: Rendering (snapshots), Text, Lines
Found: 2026-11-29, p394 Phase 1 step 4 (the `textShowcase` Labels station's scene runner variant); seen again in Phase 2 step 4 (the Screen text station)
Our workaround: none needed since the fix (below); the `textShowcase` baselines were recorded after it.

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

## The cause (2026-11-30)

The snapshot path, not the runner: an app's own `takeSnapshotAsync` had it too. A scratchpad
harness logged the renderer during the bridge's snapshots of the Labels station (canvas 1024 × 576
CSS px):

- Inside a render target three's `viewport` is the **target's** size, while `screenDPR` stays the
  renderer's pixel ratio. A 512 × 288 snapshot at a pixel ratio of 1 (WebGPU) measured a `SCREEN`
  size against 288 px instead of the canvas's 576: twice its share of the frame.
- The runner's WebGL2 page (SwiftShader) runs at a pixel ratio of **0.5**, so 288 ÷ 0.5 = 576 and
  its 512 × 288 shots were right by coincidence; its 1024 × 576 snapshot drew the labels at half
  size.
- The PostFX path (pixel ratio 1, the renderer sized to the snapshot) measured the same way.
- `FAT` lines (`LineBackendFat.ts`, the label leaders among them) size their width in CSS pixels
  the same way, so they were off by the same factor.

## The fix

`kernel/render/ViewPixelRatio.ts`: `getViewPixelRatioNode()`, a shared `renderGroup` uniform that
is the renderer's pixel ratio, and during a snapshot's render (`setSnapshotPixelRatio`, set and
cleared by `takeSnapshotAsync` on both paths) the snapshot's height over the canvas's CSS height.
The text graph's `worldUnitsPerCssPixel` and the `FAT` lines divide `viewport` by it in place of
`screenDPR`, so a CSS-pixel size keeps the share of the frame the canvas gives it at any snapshot
size and pixel ratio. Seen in the harness: the 512 × 288 and 1024 × 576 snapshots match the page on
WebGPU and WebGL2. `ViewPixelRatio.test.ts` covers the node.

Not changed: other renders into a target (a texture bake, an env bake) still measure against the
target with the renderer's pixel ratio; none draws `SCREEN` texts or `FAT` lines on purpose.
