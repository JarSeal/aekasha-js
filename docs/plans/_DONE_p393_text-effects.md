Status: implemented (Phases 1-6)
Category: Text, Rendering
Epic: _DONE_p390_text-rendering-and-text-decals.md
Blocks: _DONE_p394_labels-screen-text-and-debug-text.md
Related: `src/_engine/features/lines/CLAUDE.md` (`LinePulse.ts`: one time uniform for every pulse), _DONE_p397_text-decals.md (reuses the outline and the field reads)

# Text Effects — Plan

Outline, glow, drop shadow, softness / blur, colour pulse and a gradient fill for p392's texts, and
the fade in / out when a text is added or removed. Each effect is a part of the graph built only
when a text asks for it (the epic's D4); its values are per text in the text table, so texts
sharing an effect set share a draw, and an effect no text uses costs nothing.

## Design

### D1. The options

```ts
createText({
  text: 'BOSS', font: 'plexSans', size: 0.8,
  effects: {
    outline: { width: 0.15, color: '#000000' },              // width: fraction of pxRange reach
    glow: { radius: 0.6, color: '#ff8800', intensity: 1.5 }, // reads the alpha SDF
    shadow: { offset: [0.04, -0.04], softness: 0.4, color: '#000000aa' },
    softness: 0.2,                                           // a blur of the fill's edge
    pulse: { color: '#ffffff', period: 1.2, mix: 0.6 },      // colour ↔ pulse colour
    gradient: { top: '#ffffff', bottom: '#88aaff' },
  },
  fadeIn: 300,                                               // ms
});
text.setEffect('glow', { intensity: 2 });  // a value: a row write
text.setEffect('glow', null);              // a set change: the text moves to another batch
removeText(text, { fade: 250 });           // deleted when the fade ends
```

- Widths, radii and offsets are in em (relative to the font size), so an effect scales with the
  text in both sizings.
- **Reach:** every distance is bounded by the atlas' `pxRange` (the epic's explainer). The setter
  clamps to the reach and warns once in debug, naming the font's `pxRange` and the larger range a
  wider effect needs.

### D2. The graph parts (`TextEffects.ts`)

In draw order inside one fragment, each a TSL function the variant adds:

- **Shadow:** a second atlas sample at the UV offset by `offset` (in atlas UV through the glyph's
  plane-to-atlas scale), the alpha SDF through `smoothstep` with `softness`; composited under the
  fill. The quad is grown by the max offset + softness (a vertex-stage margin, also a variant bit)
  so the shadow isn't cut at the glyph's box.
- **Glow:** the alpha SDF from the edge outwards over `radius`, an exponential falloff ×
  `intensity`, additive under the fill (with `BLEND`) or over it (an option). Same quad margin.
- **Outline:** the median's band between `0.5 − width` and `0.5`, its own colour; sharp (the
  median, not alpha) for widths within MSDF's clean range, the alpha beyond it.
- **Softness:** the coverage's ramp widened from one screen pixel to `softness` em: a blur of the
  edge, not of the image.
- **Pulse:** the colour mixed with the pulse colour by `0.5 + 0.5 sin(2π t / period)`, `t` the
  feature's one time uniform (as `LinePulse.ts`), a per-text phase in the table.
- **Gradient:** the fill colour by the glyph quad's vertical position in the text's box (the
  layout writes the box-relative y per glyph).

A text with any of shadow, glow, softness or fade is drawn `BLEND`; `AUTO` picks it.

### D3. Fades

`fadeIn` and `removeText({ fade })` animate the row's opacity on the CPU in the feature's system
(a list of fading texts, nothing per frame when it's empty). A fade isn't a variant: the text
stays in its batch. A removed text is deleted after its fade (its entity too), so a caller
re-checks its handle after it (`text.isDisposed`); scene exit deletes without fading. The fade's
curve is ease-out; `getMotionFactor() === 0` (the kit's reduced motion) makes fades instant.

### D4. The table and the variants

The text table grows from 4 texels a row to 4 + one per effect group in the batch's variant (so a
batch without effects keeps its 4). The variant key gains the effect bits. A text changing its
effect set moves to the batch with the new key: its range freed in one, written in the other.

## Phases

### Phase 1: Outline, softness, pulse and gradient — done

The median-only effects and the time uniform; the table's extra rows; tests on the variant keys
and the row layout; `textShowcase`'s effects station with each effect alone and all together.

Steps (2026-11-29):

1. The options and the row, no graph yet: the `TextEffects` types and `effects` on `TextProps`,
   `setEffect`, the `effects` getter; the effect bits in the variant key; the per-variant row
   layout and its packing with the reach clamp (`TextEffectLayout.ts`); `TextTable`'s texels per
   row; the system writing the effect texels. Tests: the variant keys, the row layout, the packing
   and its clamp, `setEffect`'s dirty bits and batch moves.
2. The graph (`TextEffects.ts`, TSL): the effect texels read in the vertex stage into flat
   varyings; outline, softness, pulse (the feature's time uniform, written by the system) and
   gradient (a smooth varying). Seen on WebGPU and WebGL2.
3. `textShowcase`'s Effects station: each effect alone and all together, its scene runner variant
   (a pulse the snapshot can't catch mid-cycle), seen on both backends.

Decisions taken in step 1 (where the design was open or the sketch disagreed with itself):

- **Units: em** (D1's bullet; the sketch's "fraction of pxRange reach" comment is dropped). The
  table holds distance units: `em × font size ÷ pxRange` (the font's: a table is per font), so the
  graph compares with the field directly.
- **The reach** is how far the field goes past the edge: `0.5 × pxRange ÷ size` em outwards (the
  toolkit's fonts, 8 px at 48 px: **0.083 em**; step 2 takes 90 % of it, 0.075 em, see its As
  built). An outline is clamped to it, a softness to twice
  it (its ramp is centred on the edge), at the packing (the font can change after `setEffect`),
  warned once per text and effect in the debug env with the `pxRange` that would reach. D1's
  sketch values (an outline of 0.15 em, a glow of 0.6) are past it with the toolkit's fonts. The
  graph keeps the outer threshold above half the ramp too, so a clamped effect never shows the
  quad's edge.
- **The outline's outer edge reads the alpha** (the true SDF) on an `MTSDF` atlas, whatever its
  width, not D2's median-then-alpha switch: the true offset of a sharp corner is round, and the
  median's offset grows spikes at corners. The fill's edge stays the median (sharp). `MSDF` (alpha
  255) reads the median, `SDF` its one channel.
- **A value of 0** (an outline's width, a softness) keeps the effect's bit, so animating it to 0
  doesn't move the text's batch; only `null` (or leaving it out) takes the effect away.
- **Gradient replaces the fill colour** (`color` is unused while it's on; the opacity stays), its
  box from the layout's (the first line's ascender to the last line's descender) written into the
  row: no per-glyph attribute.
- **Pulse** gains a `phase` (0..1 of a cycle, default 0: texts with the same period pulse
  together).
- **The row layout** is packed per variant: each colour starts a texel (xyz), the scalars fill
  the colours' `w` and then new texels. Phase 1's four effects together are 5 texels (9 a row).
- **`AUTO` stays `BLEND`** (p392 Phase 2); an explicit `ALPHA_TO_COVERAGE` with softness is
  respected.

As built (step 1, 2026-11-29; the values are written, no graph reads them yet):

- **The options** (`TextTypes.ts`): `TEXT_EFFECTS` (`outline`, `softness`, `pulse`, `gradient`;
  Phase 2 appends `glow` and `shadow`), `TextEffectName`, `TextEffects`, `TextOutline` (`width` em,
  default 0.05; `color` default black), `TextPulse` (`color` white, `period` 1 s, `mix` 0.5,
  `phase` 0), `TextGradient` (`top` white, `bottom` black), `softness` a number of em; all on
  `aekasha/text`. `TextProps.effects`.
- **The handle:** `TextObject.effects` (the options as given, each effect's object a copy merged
  by later calls), `setEffect(name, value | null)` (an effect turned on or off: `TEXT_DIRTY_BATCH |
  TEXT_DIRTY_ROW`; a value: `TEXT_DIRTY_ROW`; an equal softness nothing), `effectState`
  (`@internal`). `TextEffectState.ts` (new, the handle's lazy chunk) keeps them resolved: linear
  `THREE.Color`s and checked numbers; an invalid one (a negative width or softness, a period not
  above 0, a NaN) is warned naming the text and the last kept, and put back into the options so
  they read what's drawn; `mix` is clamped to 0..1. An effect turned off goes back to its defaults.
- **The variant** (`TextVariants.ts`): `TEXT_EFFECT_BITS` (bits 4-7 in `TEXT_EFFECTS`' order),
  `TEXT_VARIANT_EFFECTS_MASK`, `getTextVariant(…, effects = 0)`, `hasVariantEffect`,
  `getTextObjectVariant(text)` (the system's and the edit window's), `describeTextVariant` adding
  `· outline + pulse`. A text without effects has the same variant and key as before.
- **The row** (`TextEffectLayout.ts`, new, the renderer's chunk): `getTextEffectLayout(variant)`,
  cached per effect set (all four: 5 texels, a row of 9); `packTextEffects(text, layout, out)` in
  the graph's units (widths in field units, `1 ÷ period`, the gradient's box as its bottom and
  `1 ÷ height` in the planes' unit, 0 for a box without height); `getTextEffectReach(font)`; the
  clamp and its warning (once per text and effect, naming the font, its reach and the `pxRange`
  that would reach: `ceil(2 × width × size)` for an outline, `ceil(softness × size)`).
  `TextTable(texelsPerRow, lines)`: `texelsPerRow`, `rowFloats`, `width`, `writeFloats(row,
  offset, values, count)` (compared, as `writeRow`); `TEXT_TABLE_WIDTH`, `TEXT_TABLE_TEXELS`,
  `TEXT_TABLE_ROW_FLOATS` and the unused `TEXT_TABLE_COLOR_OFFSET` gave way to
  `TEXT_TABLE_BASE_TEXELS` / `TEXT_TABLE_BASE_FLOATS`. `TextBatchTable.effectLayout`, its table
  that wide.
- **The system** writes a text's effect values (`writeEffects`, a module scratch: no allocation)
  after its layout or row write, so the gradient follows a relayout; a follower's per-frame row
  write leaves them alone.
- **SBP:** `TextEffectLayout.ts` and `TextEffectState.ts` have 0 `modules` budgets beside the
  renderer's; `yarn sbp` not run in this step (no first-download module changed).
- **Tests:** `TextEffectLayout.test.ts` (new, 7: the bits and their words, a text without effects
  keeping its variant; the layouts alone and together, one per effect set, no two values sharing a
  slot for any set; the packing's units; the reach clamp and its one warning each; a box without
  height), `Texts.test.ts` (2: the props copied, `setEffect`'s bits, merge, 0 and `null`, defaults
  on again; an invalid value), `TextSystem.test.ts` (2: a table per effect set, its rows wider,
  the values written, a value change in place, a set change moving table; the gradient's box after
  a relayout). `yarn test`: 5,247 pass.

As built (step 2, 2026-11-29; macOS, Chrome, Apple GPU):

- **Files:** `TextEffects.ts` (new, the renderer's chunk): `textTimeUniform`, `TextEffectReads`
  (a row's effect values: in the vertex stage straight from the table, in the fragment stage
  through a flat varying per texel, made on first use; a value the layout lacks throws, named),
  `applyTextColorEffects`, `applyTextEdgeEffects`, `hasTextColorEffects`, `hasTextEdgeEffects`.
  `MtsdfNode.ts`' `sampleMtsdfFields(atlas, uv)` gives the median and the true distance from one
  sample (`trueDistance`: an `MTSDF`'s alpha, the median on an `MSDF`, R on an `SDF`);
  `sampleMtsdfDistance` is its `distance`. `TextMaterial.ts` builds them only for a variant with
  their bits, so a variant without effects builds the plain fill as before (`sampleMtsdf`, the
  flat colour varying). The system sets `textTimeUniform` from `getElapsedTime()` each frame.
- **Colour, vertex stage:** the gradient by the vertex's y in the text's space over the row's
  box (exact per vertex), then the pulse: **`mix × (0.5 − 0.5 cos(2π (t ÷ period + phase)))`**,
  not D2's `0.5 + 0.5 sin`: phase 0 starts at the text's colour and peaks halfway. With a
  gradient the colour varying is smooth, else flat.
- **Edge, fragment stage:** the ramp a screen pixel in field units (`1 ÷ screenPxRange`), widened
  to the softness (at most 1). **The softness moves the fill's distance from the median to the
  true distance** as the ramp outgrows the pixel (`mix(median, true, 1 − pixel ÷ ramp)`): seen at
  0.16 em, the median drew spikes past the corners of `f` and `t`; the true distance gives a clean
  blur (a blur's corners are round anyway), and a softness under a pixel stays sharp. The outline
  is the true distance's coverage at `max(0.5 − width, ramp ÷ 2)`, the fill composited over it
  (premultiplied, then back to a straight colour for three's output).
- **The reach is 90 % of the field's half range** (`REACH_SHARE`, `0.45 × pxRange ÷ size`: 0.075 em
  for the toolkit's fonts, a softness 0.15 em): an outline at 0.08 em (threshold 0.02 field
  units) came out in texel-sized lumps where the field runs out at the tile's edge; 0.06 em is
  clean, 0.075 nearly so. The warning's `pxRange` that reaches counts the share.
- **Seen** (a scratchpad harness: texts with each effect attached to the camera on
  `textShowcase`): WebGPU and WebGL2 (the real GPU, `navigator.gpu` hidden) alike; an outline
  (0.06 em, and a 0.15 one clamped with its one warning), a softness, a pulse (red, then white
  half a period later), a gradient (per line of the box: two-line texts span it), all four
  together, a 1.4 m `AV` with an outline (round outer corners, the fill's corners sharp) and a
  0.16 em soft `soft`. No console error.
- **SBP** (`yarn sbp`): every budget within; `_engine/features/text` 2.6 kB in the first download
  (unchanged); lazy, `TextSystem.js` 8.3 kB (6.9 after p392) and `TextObject.js` 3.0 kB (1.9: the
  effect state and its colours).
- **Tests:** `TextBatch.test.ts` (2: every effect set's material and table width; the edge's
  reads and a missing value's error). `yarn test`: 5,249 pass.

As built (step 3, 2026-11-29; macOS, Chrome, Apple GPU):

- **`setTextEffectClock(clock | null)`** (new, on `aekasha/text`; not in the plan): the effects'
  time in seconds, read once a frame by the system (`TextRegistry.ts` keeps it; `null`, the
  default, is the main loop's `getElapsedTime`). Why: the main loop's time counts every frame
  since the boot, the load's included, and a load runs a varying number of frames, so a pulse on
  it can't give the scene runner the same snapshot twice (under the test clock every frame is
  1/60 s, but not every run has as many). A clock of the physics step makes a pulse replay the
  same; a cutscene can run its texts on its own timeline. App-wide: a scene that sets one sets
  `null` on its exit.
- **The Effects station** (`textShowcaseStations.ts`' `createEffectsStation`, the seventh, x 52;
  `#region text-effects` for Phase 5's Hub page): a column of each effect alone (an outline of
  0.06 em, a softness of 0.04, a pulse every 2 s to the marker red (a phase of 0.25: halfway at each whole second, so the frozen snapshot shows it), a gradient accent to red) and
  all four together, and on the right a 2 m Æ with an outline and a gradient and a soft `blur`
  (0.15 em). `textShowcase.ts` sets the effects' clock to the step's seconds (`step / 60`) in its
  `APP_PHYSICS_STEP` system and `null` on its exit (`#region text-effect-clock`). The ground grew
  east to x 75 (118 m wide, its west edge kept), so the station's view has no ground corner.
  `scenes.config.ts` runs an `effects` variant; the scene's tab has its button (it lists
  `TEXT_SHOWCASE_STATIONS`).
- **Seen:** WebGPU and WebGL2 (SwiftShader, the driver's `DRIVER_WEBGL=1`) draw every effect, no
  console error or warning.
- **The scene runner** (`yarn verify:scenes --only textShowcase --config quick`, WebGPU): the
  `effects` and `json` variants are new; six older views differ from the local baselines, which
  are p392 Phase 2's (older than Phase 3's Scene JSON station, overview camera and larger ground,
  as p392 Phase 5 step 4 found): their diffs are the Scene JSON station's board and crate at the
  views' right edge and the ground's horizon, no text's edge. Recording them all (both backends)
  stays the epic's Before the PR. The `effects` view recorded, then run again: within the
  tolerance (mean 0.004, max 2 of 255), so its pulses are on the step clock.

### Phase 2: Shadow and glow — done

The alpha reads, the quad margin, the reach clamp and warning; the station's soft effects at near
and far, in both sizings.

Steps (2026-11-29):

1. The display font, the options and the row, no graph: `plexSansDisplay` (below); `TextGlow`,
   `TextShadow`, `glow` and `shadow` appended to `TEXT_EFFECTS`, their bits, state, row fields and
   packing with the reach clamps. Tests: the bits, the layouts (each alone, both, all six), the
   packing's units, the clamps and their warnings, the handle's defaults, merges, invalid values
   and off.
2. The graph: the shadow's second sample (its UV made in the vertex stage, both samples clamped to
   the glyph's tile), the quad margin, the glow from the true distance, the layers composited
   shadow → glow → outline → fill; a static text's culling sphere grown by its shadow's offset.
   Seen on WebGPU and WebGL2.
3. `textShowcase`'s soft effects (in `plexSansDisplay`) near and far, `WORLD` and `SCREEN`, a
   scene runner variant, seen on both backends.

Decisions (2026-11-29, before step 1):

- **The toolkit fonts keep `pxRange` 8; a new toolkit font, `plexSansDisplay`, has 16.** Measured
  with the encoder (a scratch run, each font at 8, 12, 16, 20, 24): up to 16 no atlas grows
  (plexSans 1024 × 512, plexMono 512², digitsDisplay 256²; plexSans doubles at 20), but the
  download grows about two-thirds (plexSans' KTX2 381 → ~640 KiB, from the committed files' zstd
  to gzip ratio) and each glyph quad about 1.5× the area (plexSans 0.53 → 0.81 em²) for every
  text in that font, effects or none. So only a font meant for effects pays: `plexSansDisplay` is
  IBM Plex Sans Bold (`digitsDisplay`'s WOFF, copied: a font per folder), `ASCII` and
  `Ææ€–—…“”‘’•°`, `MTSDF` at 48, `pxRange` 16: 107 glyphs, 512², 328 KiB + 19.5 KiB, a reach of
  0.15 em. A scene lists it only where a title wears a glow. D1's sketch (a 0.6 em glow) stays
  past any range: PostFX's (Non-goals).
- **What the field bounds:** an outline's width and a glow's radius (outwards from the edge: the
  reach), a softness and a shadow's softness (a ramp centred on the edge: twice it). **A shadow's
  offset isn't bounded** by the field: it's a second sample at a shifted UV, clamped to the
  glyph's tile (whose border is past the range: "far outside"), so only the quad margin limits
  it, and it isn't clamped.
- **Glow:** from the glyph's edge (the true distance), under the outline (an outline covers its
  inner part); the falloff `(e^(−4x) − e^(−4)) ÷ (1 − e^(−4))`, `x` the outward distance over the
  radius: 1 at the edge, exactly 0 at the radius (no tail past it: the field is flat past the
  reach). A premultiplied layer with alpha `min(1, falloff × intensity)` and colour `color ×
  falloff × intensity`: up to an intensity of 1 an ordinary layer (a dark halo for legibility as
  well as a light), past 1 a light brighter than its colour (bloom) whose alpha saturates. D2's
  "additive, or over the fill" option is dropped: a glow over the fill is a lighter fill colour.
  Defaults: radius 0.05 em, white, intensity 1. No quad margin: its radius is within the tile's
  range.
- **Shadow:** `offset` `{ x, y }` in em in the text's plane (y up; the engine's object form, not
  D1's tuple), turning with the text; `softness` em (default 0: a pixel's ramp), `color` (black)
  and `opacity` (0.5; D1's `'#000000aa'` isn't a `THREE.Color`). The glyphs' outer shape (the
  outline's included, when there is one), from the true distance. Defaults: offset
  `{ x: 0.04, y: -0.04 }`.
- **The quad margin** is the shadow's bit (no bit of its own): the quad grows towards the offset
  only, per text from its row, in the vertex stage; the room past a text's glyphs (zero-size
  quads) stays collapsed.
- **Draw order:** shadow, glow, outline, fill (the bits stay in `TEXT_EFFECTS`' order).
- **`AUTO` stays `BLEND`**, an explicit `ALPHA_TO_COVERAGE` respected (as Phase 1).

As built (step 1, 2026-11-29):

- **The font:** `yarn importFont src/toolkit/fonts/digitsDisplay/IBMPlexSans-Bold.woff --id
  plexSansDisplay --charset ASCII --chars "Ææ€–—…“”‘’•°" --into toolkit --no-encode` (it has no
  `--pxRange`), then `pxRange` 16 by hand, `OFL.txt` copied, `yarn assets --only plexSansDisplay`
  (512², 107 glyphs, 1,826 kerning pairs, 1.5 s). Listed beside the other three in the root
  `CLAUDE.md`, `readme.md`, `CREDITS.md`, the handbook's `text-fonts.md` (a "wider range for
  effects" variation) and the Hub's Text and Toolkit guides.
- **The options** (`TextTypes.ts`, on `aekasha/text`): `TextGlow` (`radius`, `color`,
  `intensity`), `TextShadow` (`offset`, `softness`, `color`, `opacity`). `TEXT_EFFECT_BITS` bits 8
  and 9. `TextEffectState`: invalid radius, intensity, softness or offset (NaN, negative; an offset
  without both finite numbers) warned and the last kept; opacity clamped to 0..1; the caller's
  `offset` object copied. The value warning shows an object as JSON.
- **The row:** glow `glowColor`, `glowRadius` (field units), `glowIntensity`; shadow
  `shadowColor`, `shadowOpacity`, `shadowOffsetX` / `Y` (em × the text's size, the glyph rects'
  unit), `shadowSoftness` (field units). Alone 2 texels each, together 3, all six 8 (a row of 12).
  The clamp's warning names `its glow's radius` (the `pxRange` that reaches: `2 × radius × size ÷
  0.9`, an outline's) and `its shadow's softness` (a softness's).
- **No graph yet:** a glow or a shadow builds the plain fill (`hasTextEdgeEffects` doesn't name
  them).
- **Tests:** `TextEffectLayout.test.ts` (4 new, 11 in all: the six bits; the layouts of a glow,
  a shadow, both, Phase 1's four and all six; the packing's units and the offset unclamped; the
  two clamps' one warning each), `Texts.test.ts` (1: the defaults, a merge, invalid values, off
  and on again). `yarn test`: 5,256 pass; `tsc` (both) and lint clean.

As built (step 2, 2026-11-29; macOS, Chrome, Apple GPU):

- **`TextEffects.ts`:** `growTextShadowQuad(reads, plane, tile, corner)` (vertex stage: each
  corner moved out by the offset on the side it points to, 0 on the other, × "is a glyph" so a
  zero-size quad stays one; the place in the tile `t = corner + grow ÷ extent` carried past 0..1,
  the shadow's `t − offset ÷ extent`, both to UV as the plain quad's), `clampToTextTile(uv, tile,
  halfTexel)`, `hasTextLayerEffects` (outline, glow, shadow: the colour is the composite's);
  `hasTextEdgeEffects` now names glow and shadow too. `applyTextEdgeEffects(variant, reads,
  fields, screenPxRange, fillRgb)` takes `TextEdgeFields` (`distance`, `trueDistance`,
  `shadowDistance?`) and composites the layers with one `over` (premultiplied, back to front;
  the first layer starts the stack, no zero layer), divided back by the coverage: Phase 1's
  outline is the same maths as before (fill over outline), now one case of it.
- **`TextMaterial.ts`:** a shadow variant's `local` and `vTextUv` are the grown quad's, plus
  `vTextShadowUv` and a flat `vTextTile`; `setupEdgeEffects` clamps both samples into the tile and
  takes the screen range from the unclamped UV (the clamped one is flat in the margin), and
  assigns the composite's colour for any layer effect.
- **The culling sphere** (`TextSystem.ts`' `updateSphere`): a shadowed static text's radius adds
  its offset's length (em × size × scale), refreshed with every row or layout change (a value
  change included).
- **Seen** (a scratchpad harness: texts attached to the camera on `textShowcase`'s Effects
  station over a grey board and the sky, `depthTest: false`): on WebGPU and WebGL2 (the real
  GPU, `navigator.gpu` hidden) alike: glows at intensity 1 and 2.5, a sharp and a soft shadow,
  outline + glow + shadow + gradient together, a dark halo over the sky, a `SCREEN` text and a far
  one with both, a `plexSans` glow of 0.15 em clamped with its one warning; a close-up `Wg` at
  about 600 px with a 0.25 em offset, a soft shadow and an outline: no cut at a quad's edge,
  nothing of a neighbouring tile. No console error.
- **The scene runner** (`--only textShowcase --config quick`, WebGPU): the `effects` view (Phase 1's
  outline, softness, pulse and gradient) within the tolerance of its step 3 recording (mean
  0.004, max 1), so the composite's rework changed nothing drawn. The six older views still
  differ from p392's baselines as step 3 of Phase 1 found (the Scene JSON station's board and the
  horizon at their right edge), `json` still unrecorded.
- **SBP** (`yarn sbp`): every budget within; `_engine/features/text` 2.6 kB in the first download
  (unchanged); lazy, `TextSystem.js` 9.0 kB gzip (8.3 after Phase 1) and `TextObject.js` 3.4 kB
  (3.0: the glow's and shadow's state).
- **Tests:** `TextBatch.test.ts` (the edge's reads for every one of the 64 effect sets, the shadow
  quad's for each with a shadow; a missing value named in either stage), `TextSystem.test.ts` (the
  sphere grown by a shadow's offset and back).

As built (step 3, 2026-11-29; macOS, Chrome, Apple GPU):

- **A station of its own, not more rows on Effects** (full already): Glow and shadow
  (`createGlowStation`, the eighth, x 65; `TEXT_SHOWCASE_FONTS.DISPLAY`, the scene JSON's `fonts`
  lists `plexSansDisplay`). A dark wall with the glows (0.12 em; intensity 2.5 on a 0.14 em
  glow; outline + glow + shadow + gradient together) and a light wall with the shadows (a sharp
  one, a 0.12 em soft one) and a dark halo (a black glow of 0.15 em at intensity 2: at 0.8, then 1,
  it read as a thin dark edge, the falloff being steep), each text 0.34 m; a `BILLBOARD` `SCREEN`
  text of 18 px over each wall (`Glow 18 px`, `Shadow 18 px`). `#region text-glow-shadow` for
  Phase 5's Hub page.
- **Near and far are two views of the same texts:** the station's own (9 m) and `glowFar`
  (`TEXT_SHOWCASE_VIEWS`, from 25 m: the walls' texts about 10 px tall, the `SCREEN` ones as near;
  first tried from 35 m, where the station was too small to judge and the ground's far corner
  showed). The ground grew east again, to x 137 (180 m wide, its west edge kept). Both views are
  in the scene's tab (it lists the stations and views) and `scenes.config.ts`' variants (`glow`,
  `glowFar`).
- **Seen:** WebGPU and WebGL2 (the real GPU, `navigator.gpu` hidden) alike, near and far; no
  console error or warning.
- **The scene runner** (`--config quick`, WebGPU): `glow` and `glowFar` recorded, then run again
  within tolerance (mean 0.004, max 2). `effects` recorded again: the new station's sign and walls
  now show at its right edge (the only difference, no text's edge), and passes again after. The
  older views stay as Phase 1 found them (recording them all is the epic's Before the PR).
- `yarn test` (5,256), `tsc` (both), lint and `yarn hub:build` pass.

### Phase 3: Fades — done

D3, the `isDisposed` flag, reduced motion; a station spawning and removing texts on a timer.

Steps (2026-11-29):

1. The API and the system, no station: `fadeIn` on `TextProps`, `dispose({ fade })` and
   `isFadingOut` on the handle, the handle's fade state; the system's fade list (a fade started
   when the system first sees it, on the effects' clock, ease-out, the row's opacity × the fade's;
   a fade-in's end leaves the list, a fade-out's disposes the text), reduced motion (the durations
   × the kit's motion factor), the scene exit disposing at once. Tests. `features/text/CLAUDE.md`'s
   Texts and Text disposal.
2. `textShowcase`'s Fades station: texts spawned and removed with fades on the step clock (one
   mid fade-in, one shown, one mid fade-out at each whole second), a text entity removed with a
   fade (its entity deleted at the end), a fade-out interrupting a fade-in; its scene runner
   variant; seen on WebGPU and WebGL2, and under reduced motion (`setKitPreferences`); `yarn sbp`.

Decisions (2026-11-29, before step 1; where the design was open or the sketch disagreed with the
code's rules):

- **No `removeText`: the handle's `dispose({ fade })`.** The naming rule pairs `create` with
  `delete`, and a text's removal is already its `dispose()` (the app's, its entity's, a scene
  exit's); a `removeText` beside it would be a second name for one thing. `dispose()` and
  `dispose({ fade: 0 })` stay immediate. `getTextForEntity(id)?.dispose({ fade })` fades a text
  entity, its entity deleted with the text at the end.
- **During a fade-out the text is live:** `isDisposed` false (it turns true when the fade ends),
  `isFadingOut` true (new), `getText` still finds it and its id stays taken until the end; its
  setters still work. `bindTextToEntity` refuses it (as a disposed one). `dispose()` during it
  disposes at once; another `dispose({ fade })` restarts it from the current opacity. The scene
  exit (`disposeNonPersistentTexts`) and an entity's deletion dispose at once, mid-fade or not
  (D3). The `isDisposed` getter D3 names exists since p392: what's new is when it turns true.
- **The clock is the effects'** (`setTextEffectClock`, else the main loop's `getElapsedTime`): a
  fade follows the play speed, stands still while the loop is paused (a fade-out then finishes
  after the pause) and replays the same on the step clock, so the scene runner's snapshot of a
  station mid-fade is the same on every run. A fade starts when the system first handles it (a
  new text's first drawn frame: the renderer's chunk may still be loading at `createText`), its
  progress `(now − start) ÷ duration`; a clock that goes back (another clock set) restarts it there
  from the opacity it had reached, one that jumps ahead ends it.
- **The curve:** ease-out, `1 − (1 − p)²`, from the opacity at the start to the end (a fade-out
  interrupting a fade-in starts where the fade-in was, over its whole duration).
- **Reduced motion:** each fade's duration × the kit's motion factor (`getMotionFactor` of the
  HUD root, read when the fade starts; 1 without a HUD root), so 0 makes it instant (D3) and an
  app's own `--aek-motion` scales it as the kit's JS timings do.
- **The row's opacity** is the text's `opacity` × its fade's (`TextObject.fadeOpacity`,
  `@internal`); `opacity` reads the app's value throughout. The graph's `opacityNode` is the row's,
  so a fade covers the effects' layers too. A fade with an explicit `ALPHA_TO_COVERAGE` dithers or
  cuts at 0.5 (its alpha is a coverage): `AUTO`'s `BLEND` is the fades' blend.
- **Not in the scene JSON:** `fadeIn` isn't in `TextEntitySchema` (the effects aren't either: a
  JSON text is made with its scene, behind its load).
- An invalid duration (negative, NaN, infinite) is warned naming the text, and that fade is
  instant.

As built (step 1, 2026-11-29; no browser run: step 2's station is the first thing that shows a
fade):

- **The handle** (`TextObject.ts`): `fadeIn` (`TextTypes.ts`' `TextProps`, so `TextEntityProps`
  too), `dispose(opts?: { fade? })` (its JSDoc's `@example` a toast), `isFadingOut`;
  `@internal`: `TEXT_DIRTY_FADE` (8, not in a new text's `TEXT_DIRTY_ALL`: only with `fadeIn`),
  `fadeOpacity` (0 from the start with `fadeIn`), `fade` (`{ to, ms }`, the fade asked for),
  `fadeIndex`. `bindTextToEntity` refuses a fading-out text ("disposed (or fading out)").
- **The system** (`TextSystem.ts`): `startFade` from the queue's drain (before the batch work, so
  a text a full table refuses still fades), `updateFades` after the drain while the list holds a
  text, `endFade` a swap-remove; the start, the duration (the motion factor applied: the handle's
  `fade.ms` isn't written) and the start opacity in typed arrays by `fadeIndex`, doubled as
  needed (no allocation per frame); `writeRow` writes `opacity × fadeOpacity`.
  `getFadeMotionFactor` imports `ui/core/HUD.ts` (`hasHudRoot`, `getHUDRootCMP`) and
  `ui/core/Motion.ts`, both in the first download already (the boot's HUD root), as `Viewports.ts`
  does. `getFadingTexts` (`@internal`) for the tests and the debugger.
- **A fade-out's end** disposes the text in the fade pass, after the queue's drain, so its glyphs
  leave the batch in the next frame's drain (its row at 0 meanwhile); its entity is deleted at
  once.
- **Tests:** `Texts.test.ts` (3 new: the fades' state, live and its id taken, `dispose()` mid-fade,
  `fade: 0`; invalid durations; the scene exit mid-fade; and the refusal in `bindTextToEntity`'s
  test), `TextSystem.test.ts` (7 new, the HUD root and the motion factor stubbed: a fade-in's first
  frame, curve and end with the opacity kept apart; a fade-out to its disposal and the glyphs freed
  after; a text entity's entity deleted; a fade-out interrupting a fade-in; a clock going back with
  two texts fading; reduced motion at 0 and 0.5; the scene exit). `yarn test`: 5,266 pass; `tsc`
  (both), lint and the docs ratchet clean.

As built (step 2, 2026-11-29; macOS, Chrome, Apple GPU):

- **The Fades station** (`textShowcaseStations.ts`' `createFadesStation(x, world)`, the ninth,
  x 78; it returns its step work, called from the scene's `APP_PHYSICS_STEP` system beside the
  others): a dark wall with a column of four slots, each made with `fadeIn: 1000` and removed with
  `dispose({ fade: 1000 })` on a 4 s cycle (240 steps: made at 0, faded out from 120), a second
  apart: a plain text, one with effects (an outline and a gradient: the layers fade with the
  fill), a text entity (made by `createTextEntity`, its entity deleted at the fade's end) and a
  `SCREEN` text (the dynamic batch); on the right "Interrupted", a 2 s fade-in cut at its half by a
  1 s fade-out, and a caption in `plexMono`. The slots' places at step 0 (`FADE_SLOT_STARTS`) are
  set so the scene runner's frozen step shows every state; the slots in their first half at the
  load are made without a fade. `#region text-fades` (the slots' props) and `text-fades-step` (the
  make and the `dispose({ fade })`) for Phase 5's Hub page. The scene's tab gets its button from
  `TEXT_SHOWCASE_STATIONS`; the ground already reached x 137.
- **Seen:** WebGPU and WebGL2 (`DRIVER_WEBGL=1`) draw the fades, no console error or warning. A
  scratchpad harness (Playwright, the dev server): at the runner's frozen step (`physicsProbe=120`
  frozen: the clock at step 119, 1.983 s) the plain text is mid fade-in (0.733), the effects text
  shown, the text entity mid fade-out (0.267), the `SCREEN` text gone and "Interrupted" mid
  fade-out (0.436); with `prefers-reduced-motion: reduce` the HUD root's `--aek-motion` is 0 and
  in 5 s of sampling no text was ever part-way or on the fade list (without it: 112 part-way
  values, up to 3 fading at once).
- **The scene runner** (`--config quick`, WebGPU): the `fades` variant is new
  (`scenes.config.ts`' station list); `glow` and `glowFar` differed only by the new station's sign
  and wall at their right edge (`glowFar` sees it from 25 m), so the three were recorded, then run
  again with `effects`: all four within the tolerance (`fades` mean 0.004, max 1), so the fades
  replay on the step clock. The older views stay as Phase 1 found them (recording them all is the
  epic's Before the PR).
- **SBP** (`yarn sbp`): every budget within; `_engine/features/text` 2.6 kB in the first download
  (unchanged); lazy, `TextSystem.js` 9.4 kB gzip (9.0 after Phase 2: the fade list) and
  `TextObject.js` 3.6 kB (3.4). `ui/core/HUD.ts` and `Motion.ts`, which the system now imports,
  were in the first download already. (The diff against the committed `bundle.json` predates the
  epic: every text chunk reads as new.)
- **Left for Phase 5:** the Hub's Text intro still says six stations (it predates Phases 1-3).
- `yarn test` (5,266), `tsc` (both) and lint pass.

### Phase 4: Measure — done

Each effect's GPU cost against the fill alone on 1,000 texts (WebGPU, WebGL2), and the cost of a
batch with every effect; the table here and in the handbook. Expectation to check: the alpha-based
effects cost one extra sample each (shadow), the rest arithmetic.

Steps (2026-11-29):

1. The station's and the bench's effects cases: `?textMeasure=world` takes `textMeasureEffect`
   (`none`, each of the six alone, `all`) and `textMeasureFont` (`plexSans`, `plexSansDisplay`);
   the bench's `effects` suite (`--effects`, `--effect-counts`), `--dpr` (the page's device scale
   factor), the tables' reference column for any reference, the probe's table size for a wider
   row. Tests (`textMeasureBench.test.ts`). Each case run once on both backends (one page, a short
   measure) and looked at.
2. The measurement: the suite on WebGPU and WebGL2, the table here (As built) and in the handbook
   (`text-fonts.md`'s Performance: an effects cost table and how to read it),
   `features/text/CLAUDE.md`'s costs line; the expectation checked. Anything the figures call
   for (an effect costing more than its parts explain) is decided with the user before Phase 5.
3. (Added after step 2's figures, with the user: option A of three.) The fragment stage reads its
   effect values from the table at the row (one flat varying, `vTextRow`) instead of a flat vec4
   varying per texel; checked on the scene runner's effects views and both backends, measured
   again; then step 2's write-ups (the handbook, `features/text/CLAUDE.md`) from the final
   figures.

Decisions (2026-11-29, before step 1):

- **The font is `plexSansDisplay`** for every effects case (`pxRange` 16: the font meant for
  effects, its reach 0.15 em, so no case is clamped), its `none` the reference. A `none` in
  `plexSans` beside it gives the wider range's own cost (Phase 2's decision: each quad about 1.5×
  the area).
- **The values are the showcase's** (each within the reach): an outline of 0.06 em, a softness of
  0.04, a pulse (2 s, `mix` 0.5), a gradient, a glow (0.12 em, intensity 1), a shadow (offset 0.06,
  −0.06 em, softness 0.08); `all` is the six together.
- **The counts:** 1,000 texts (the plan's), and 10,000: the effects' values are read in the vertex
  stage (a row of up to 12 texels, not 4), work that grows with the glyphs, not the pixels.
- **The pixels:** the grid fills the view at every count (p392's station), so the fragments are
  about the same at 1,000 and 10,000; at 1600 × 900 and a scale of 1, 1,000 texts are about 11 px
  an em. `--dpr 2` makes four times the fragments, for when a fragment effect's cost sits in the
  noise at 1 (step 2 decides on the figures).
- **Fades aren't measured:** not a variant (D3), so no GPU work of their own; on the CPU a fading
  text is a row write a frame, as `setColor`'s.

As built (step 1, 2026-11-29; macOS, Chrome, Apple GPU):

- **The station** (`textShowcaseMeasure.ts`): `TEXT_MEASURE_EFFECTS` (`none`, the six, `all`) and
  `TEXT_MEASURE_FONTS` (`plexSans`, the default, and `plexSansDisplay`) from `textMeasureEffect`
  and `textMeasureFont`, every grid text made with that effect (the `followers` case keeps p392's
  plain texts). The label is 6.5 em in `plexSans` and 6.57 in `plexSansDisplay` (the layouts'
  advances), so the grid's sizing (6.6 em) holds for both. `TEXT_MEASURE_EFFECT_TEXELS` gives the
  probe each effect set's row (`TextEffectLayout.ts`' packing: outline and softness 1 texel, the
  others 2, all six 8), so its table size counts the wider rows (1,000 texts: 64 KiB plain, 192
  KiB with all six).
- **The bench** (`textMeasureBench.ts`, `textMeasure.ts`): the `effects` suite, run only when
  `--suites` names it (the default stays p392's four); `--effects` (the station's eight and
  `plexSans`, the fill alone in `plexSans`; `none` always runs first, every other case's
  reference at its count), `--effect-counts` (1k, 10k), `--dpr` (0.5 to 4, Playwright's
  `deviceScaleFactor`: the renderer takes `window.devicePixelRatio`). The tables' "GPU vs 0"
  column is "GPU vs ref".
- **Tests:** `textMeasureBench.test.ts` (3 new, 10 in all: the defaults, the options, the refusals,
  the effects cases and their references). `yarn test`: 5,268 pass; `tsc` (both) and lint clean.
- **Run once** (`--suites effects --effect-counts 1k --repeat 1 --warmup 30 --frames 60`): all 18
  pages on both backends, no page error; one page each, so only the direction is read: shadow
  (+0.9 WebGPU, +0.6 WebGL2), outline (+0.7, +0.3) and all six (+2.1, +2.2) stand out, the rest
  within a page's noise. **Seen** (a scratchpad screenshot script, both backends alike, no console
  error or warning): the grid fills the view, about 11 px an em at 1,000; the black shadow, under a
  pixel at that size, doesn't show on the dark wall, but it's drawn.

Measured (step 2, 2026-11-29; macOS, Chrome, Apple GPU, 1600 × 900 at a scale of 1, the debug env
on a dev server; `--suites effects`, 3 pages a case, the pages of a case within ±0.2 ms of each
other; GPU frame from the timer queries, so compare within a backend). Each against the fill alone
in `plexSansDisplay` at the same count:

| Effect                           | WebGPU 1,000 | WebGPU 10,000 | WebGL2 1,000 | WebGL2 10,000 |
| -------------------------------- | -----------: | ------------: | -----------: | ------------: |
| None (`plexSansDisplay`)         |      1.77 ms |       6.31 ms |      8.39 ms |      13.90 ms |
| Outline                          |        −0.06 |         +0.26 |        +0.16 |         +0.43 |
| Softness                         |        −0.16 |         +0.09 |        +0.03 |         −0.30 |
| Pulse                            |        −0.02 |         +0.03 |        +0.06 |         −0.02 |
| Gradient                         |        −0.34 |         −0.42 |        −0.08 |         −0.50 |
| Glow                             |        −0.08 |         +0.31 |        +0.38 |         +0.52 |
| Shadow                           |        +0.61 |         +2.16 |        +0.72 |         +2.49 |
| All six                          |        +1.95 |         +6.35 |        +1.72 |         +3.01 |
| None in `plexSans` (`pxRange` 8) |        −0.48 |         −1.25 |        −0.21 |         −1.88 |

What it says:

- **The expectation holds for each effect alone:** outline, softness, pulse and glow are within
  the noise (±0.3 ms at 1,000 and 10,000), so their arithmetic is free at these sizes; the shadow,
  the one effect with a second sample and a grown quad, is the one alone that costs, and its cost
  grows with the glyphs (+0.6 → +2.2 ms on WebGPU), not the pixels (the grid's pixels are about the
  same at both counts): the grown quad and its vertex work, more than its sample.
- **The gradient is cheaper than the plain fill** on both backends (−0.3 to −0.5 ms): its colour
  varying is smooth, the plain fill's flat. (Seen, not explained.)
- **`plexSansDisplay`'s wider range costs** 0.5 / 1.3 ms on WebGPU and 0.2 / 1.9 on WebGL2 at
  1,000 / 10,000: its quads are 1.5× the area (Phase 2's decision, measured).
- **Combined edge effects cost more than their parts**, most on WebGPU: all six +6.35 ms at 10,000
  against the parts' +2.4. Subsets at 10,000 (WebGPU; WebGL2 in brackets, its pages noisier):
  outline + glow +1.82 (+2.25) against the parts' +0.57; outline + softness + glow +1.87 (+2.10);
  glow + shadow +4.06 (+3.57) against +2.47; outline + softness + glow + shadow +6.31 (+2.96), all
  six's figure; all but the shadow +1.63 (+2.07); pulse + gradient −0.40 (−0.56). Adding the
  softness (arithmetic, no new texel read in the fragment stage) changes nothing; what grows the
  cost is **the number of effect texels the fragment stage reads**, each a flat vec4 varying
  (`TextEffectReads`: one per texel holding a fragment-read value): an effect alone has one or two,
  outline + glow three, the edge four five (and the shadow's UV and tile). About 0.6 ms per extra
  varying per 160,000 glyph quads on WebGPU: on an Apple GPU (tile-based) every vertex's outputs
  are written out and read back before the fragment stage, so at these sizes (tiny quads, the
  vertex side dominating) the varyings' bytes are the cost.
- **`--dpr 2`** (1,000 texts, every effect): bimodal pages (12 or 17 ms for one WebGL2 case, 2.5 to
  9 on WebGPU), unreadable; not used. At a scale of 1 the single effects' fragment cost is already
  shown within the noise.
- **The diagnostic:** the station's `textMeasureEffect` and the bench's `--effects` take a set
  joined by `+` (`outline+glow`; `getTextMeasureEffectTexels` counts its row), kept for the next
  measure.

Decision (with the user, after step 2): option A of three (B: pack only the fragment's values
into fewer varyings, colours as 8-bit triplets; C: keep the graph and document the cost): the
fragment stage reads the table.

As built (step 3, 2026-11-29; macOS, Chrome, Apple GPU):

- **`TextEffectReads`** (`TextEffects.ts`): `fragment` and `fragmentColor` load their texel from
  the table (`TextTable.readTexel`, so a grown table re-points them too) at the row passed down as
  one flat varying, `vTextRow` (the row as a float, exact up to 2^24, then `int`), each texel loaded
  once per stage; no `vTextEffect<n>` varyings. A variant whose fragment stage reads no effect
  value (pulse, gradient) has no `vTextRow`. The shadow's `vTextShadowUv` and flat `vTextTile` stay
  (per glyph, not in the row). The why is a `//` note above the class.
- **Tests:** `TextBatch.test.ts` (1 new: the fragment's reads are texture loads, a texel's second
  read the same node). `yarn test`: 5,269 pass (`buildGuard.test.ts` failed once while `yarn sbp`
  built at the same time; alone it passes).
- **Seen:** the scene runner (`--config quick`, WebGPU): `effects` (mean 0.070, max 19: every
  changed pixel in the sky's clouds, the texts identical), `glow`, `glowFar` and `fades` within the
  tolerance of their recordings; the six older views as Phase 1 found them. WebGL2 (the real GPU,
  a scratchpad script): the Effects and Glow stations as before, no console error or warning.
- **SBP** (`yarn sbp`): every budget within; `_engine/features/text` 2.6 kB in the first download
  (unchanged); lazy, `TextSystem.js` 9.7 kB gzip (9.4 at Phase 3, not separated by change),
  `textShowcase.js` 5.2 kB (the station's effects cases).
- **Measured again** (the suite and three subsets, as step 2), each against the fill alone in
  `plexSansDisplay` at its count, step 2's first build in brackets:

| Effect                           | WebGPU 1,000 |   WebGPU 10,000 | WebGL2 1,000 |   WebGL2 10,000 |
| -------------------------------- | -----------: | --------------: | -----------: | --------------: |
| None (`plexSansDisplay`)         |      1.63 ms |         6.31 ms |      8.38 ms |        13.95 ms |
| Outline                          |        +0.13 |   +0.35 (+0.26) |        +0.46 |   +0.41 (+0.43) |
| Softness                         |        +0.04 |   +0.27 (+0.09) |        +0.36 |   −0.18 (−0.30) |
| Pulse                            |        −0.18 |   +0.00 (+0.03) |        +0.02 |   +0.11 (−0.02) |
| Gradient                         |        −0.18 |   −0.34 (−0.42) |        −0.09 |   −0.56 (−0.50) |
| Glow                             |        −0.14 |   +0.45 (+0.31) |        +0.34 |   +0.55 (+0.52) |
| Shadow                           |        +0.21 |   +0.91 (+2.16) |        +0.71 |   +1.44 (+2.49) |
| Outline + glow                   |        −0.02 |   +0.62 (+1.82) |        +0.52 |   +1.02 (+2.25) |
| Glow + shadow                    |        +0.41 |   +1.26 (+4.06) |        +1.13 |   +1.86 (+3.57) |
| Outline, softness, glow, shadow  |        +0.71 |   +1.80 (+6.31) |        +1.59 |   +2.86 (+2.96) |
| All six                          |        +0.73 |   +1.70 (+6.35) |        +1.28 |   +2.69 (+3.01) |
| None in `plexSans` (`pxRange` 8) |        −0.23 |   −1.25 (−1.25) |        −0.24 |   −2.00 (−1.88) |

  **On WebGPU the parts now add up:** all six +1.70 at 10,000 against the six alone's +1.64
  (+6.35 before); the shadow alone +0.91 (+2.16: its two texels were varyings too). On WebGL2 the
  combinations dropped by half (all six +2.69 against the parts' +1.77: a little more than its
  parts still, the shadow's UV and tile varyings and the composite's arithmetic). Each single
  effect but the shadow is within about 0.3 ms of step 2's, WebGL2's outline and softness at
  1,000 the most (+0.46 and +0.36 against +0.16 and +0.03: a table load per fragment where a
  varying was, or the pages; not measured apart). The plain fill is unchanged (6.31 ms both runs).
- **Left for Phase 5:** the handbook's note at the top of `text-fonts.md` ("effects … come with the
  text feature's next plans") and the effects' how-to are the Hub and docs phase's.

### Phase 5: The Hub and the docs — done

The Text page's Effects section with a live example (the showcase's region), the reach table;
`features/text/CLAUDE.md`'s Effects section and its `aek:covers`.

Steps (2026-11-29; Phase 4 is uncommitted on top of d651eace):

1. `features/text/CLAUDE.md`'s `## Text effects`: the effects' bullets gathered from Texts (the
   options, their state, the row, the reach), The text graph (the effects' parts) and Texts' Fades
   into one section (the bullets they leave keep a line pointing at it); the Text page's
   `aek:covers` names it, its `aek:tags` gain the effects' words. `yarn hub:build` (the coverage
   check).
2. The Hub's Text page: `## Effects` (what each of the six does, the station's regions
   `text-effects` and `text-glow-shadow`, the reach table per toolkit font with its formula and
   the clamp's warning, `setEffect` and what moves a text's batch, the cost in a few lines linking
   the handbook's table, the clock with `text-effect-clock`) and `## Fades` (`fadeIn`,
   `dispose({ fade })`, `text-fades` and `text-fades-step`, `isFadingOut`, the clock, reduced
   motion); the intro's six stations made nine; the Fonts section's `pxRange` line (the reach is
   90 % of half the range); the effects' and fades' Key APIs. `yarn hub:build`, the page looked at
   on the dev Hub.
3. The rest of the docs: the handbook's top note (effects are in; screen labels are p394's) and
   its "three fonts" (four), Choosing `pxRange`'s reach (0.075 em, not 0.083), the effects cost
   table's line to the Hub's Effects section; `readme.md`'s Text line (effects and fades); the root
   `CLAUDE.md`'s `text()` line in Bootstrap flow and the bench command's effects options
   (`--suites effects`, `--effects`, `--effect-counts`, `--dpr`). `yarn hub:build` (the `repo:`
   anchors).

Decisions (2026-11-29, before step 1):

- **One section, `Text effects`, fades included:** D3's fades are this plan's and share the
  effects' clock, so the Hub's Effects and Fades sections cover one CLAUDE.md section. The costs
  stay in Text batches' costs line (the drawing costs' neighbours), the station in Text debugging's
  verification scene line.
- **"A live example" is the `::: scene textShowcase` panel and the station's regions:** the public
  Hub runs only embed profiles, and the showcase isn't one.
- **The scene's Hub image** stays as it is unless the review asks for a new one (an overview of
  the first stations; the effects' stations are east of it).

As built (step 1, 2026-11-29):

- **`features/text/CLAUDE.md`'s `## Text effects`** (between The text graph and Text disposal):
  the options with their defaults, the handle (`setEffect`'s bits, the resolved state), the
  variant's bits, the row and the reach (now with the clamp's rules and why 90 %), the graph's
  parts (moved whole; its time uniform now said to come from the effects' clock), the clock
  (`setTextEffectClock` and why it exists), the fades (moved whole) and the tests' effect parts.
  Texts keeps a one-line "Effects and fades" pointer, The text graph an "effects' parts" one; the
  setters', the system's, the costs' and the blend's references point at the new section; the
  file's first line names p393.
- **The Text page:** `aek:covers` adds `Text effects`; `aek:tags` the effects' and fades' words
  and `plexSansDisplay`. `yarn hub:build` passes with no warning.

As built (step 2, 2026-11-29):

- **The Text page's guide** gains `## Effects` and `## Fades` before How texts are drawn.
  Effects: the six with their options and defaults (the `text-effects` region, `row` explained),
  the draw order, the `text-glow-shadow` region; `### How far an effect reaches` (the formula,
  the reach table: the toolkit's `pxRange` 8 fonts, `plexSansDisplay`, a font of your own at 12;
  the clamp and its warning, the shadow's offset unbounded, the wider range's cost, PostFX past
  it); `### Changing an effect` (a `setEffect` example, what shares a draw and what moves a
  batch, invalid values, no effects in a scene JSON, `BLEND`); `### What effects cost` (Phase 4's
  10,000-text figures in a few words, linking the handbook's table); `### The effects' clock`
  (the `text-effect-clock` region, app-wide, `null` on exit). Fades: `fadeIn` and
  `dispose({ fade })`, the `text-fades` region collapsed and `text-fades-step` with a line on
  `place`, then the opacity, a fade-out's live text, an interrupted fade-in, the clock, reduced
  motion (linking the UI kit's Motion and focus), the scene exit, `ALPHA_TO_COVERAGE`.
- **Elsewhere on the page:** the intro's paragraph names the effects and fades and its scene
  panel the nine stations; the description names them; Drawing text's setters list `setEffect`
  and `dispose({ fade })`; Debugging's Batches pane names the variant's effects; the Fonts
  section's `pxRange` line gives the reach (`0.45 × pxRange` atlas pixels, not `pxRange / 2`) and
  the toolkit fonts' paragraph links the reach section; Key APIs lists the effects' types and
  `setTextEffectClock`; Read more names the effects cost table.
- **Seen** on the dev Hub (Playwright screenshots of the new sections): the code blocks, the
  table, the TOC's new entries, no console error. `yarn hub:build` passes with no warning.
- **The Hub image** stays as it is (the step 1 review didn't ask for a new one).

As built (step 3, 2026-11-29):

- **The handbook** (`text-fonts.md`): four toolkit fonts, not three; the top note says the page
  covers what effects cost, the Hub's Text page has the effects and fades, and screen labels and
  debug text are p394's; Choosing `pxRange`'s reach is `0.45 × pxRange ÷ size` (0.075 em at the
  defaults, a softness twice it; 16 reaches 0.15), the clamp and its warning, linking the Hub's
  reach table; the effects cost table's lead links the Hub's Effects section.
- **`readme.md`'s Text line:** the six effects (from the font's field, built only for the texts
  using them) and the fades.
- **The root `CLAUDE.md`:** the `text()` line in Bootstrap flow names p393's effects and fades; the
  bench command lists the `effects` suite, `--effects`, `--effect-counts` and `--dpr`, and points
  at the handbook's two cost tables.
- `yarn hub:build` passes with no warning (the `repo:` anchors included). The plan itself isn't
  Prettier-clean (D1's aligned sketch and wrapped code spans in older As built lists, as committed):
  left as it is.

### Phase 6: Versions and done — done

On the `p390-text` branch's bump. `CHANGELOG.md`; mark the plan done.

Steps (2026-11-29; Phases 4-5 uncommitted on top of d651eace):

1. The branch's `CHANGELOG.md` entry: its heading names p393's phases and the summary gains a
   paragraph on the effects and fades; Engine's Added the effects (the six options, `setEffect`
   and what moves a batch, the reach and its clamp, how they're drawn and what they cost), the
   fades (`fadeIn`, `dispose({ fade })`, `isFadingOut`, reduced motion), `setTextEffectClock`, the
   types; the renderer bullet's chunk size as it now is; Toolkit's fonts four with
   `plexSansDisplay`; App's three stations and the measurement station's effects cases; Project's
   bench `effects` suite, the handbook's effects cost table and reach, the Hub's Effects and Fades
   sections, the `CLAUDE.md` section, `sbp.config.ts`' two budgets.
2. Mark the plan done: Phase 6's As built, `Status: implemented (Phases 1-6)`, `git mv` to
   `_DONE_p393_text-effects.md` and its references (the epic's and p392's `Blocks`, p394's
   `Blocked by` dropped (it names only this plan), p397's `Related`; a search of the `CLAUDE.md`
   files, the Hub and the code for the name), the changelog's "marked done" line;
   `yarn checkVersions` (the base check) and `yarn hub:build` (the Hub's What's new reads the
   entry, the roadmap the plans' header lines). Then whether a PR is due (the epic's section).

Decision (2026-11-29, before step 1):

- **No version bumped:** the epic's Branches and PRs bumps the engine, toolkit and app minors once,
  in the `p390-text` PR into `main` (after p394, or p395 if its spike is a go and built by then),
  as p391 and p392 left it. The entry's part headings stay unnumbered, and
  `yarn checkVersions --against main` fails on the branch until then.

As built (step 1, 2026-11-29):

- **The entry's heading:** `## 2026-11-29 — p390-text (p391 Phases 1-6, p392 Phases 1-7, p393
  Phases 1-6)`; the summary's third paragraph is the effects and fades (all six's 10,000-text
  figures, `plexSansDisplay`).
- **Engine:** five `text()` sub-bullets before its types (the effects' options and `setEffect`,
  the reach and its clamp, how they're drawn and Phase 4's figures, the fades, the clock); the
  types and `TEXT_EFFECTS` in the types' bullet; the renderer's chunk about 10 kB gzip (7 before
  p393); the Text tab's batches named by their effects.
- **Toolkit:** four fonts, `plexSansDisplay` with its reach, size and the cost of its wider quads.
- **App:** a bullet for the Effects, Glow and shadow and Fades stations (the step clock, the four
  scene runner views); the measurement station's bullet its effect and font parameters.
- **Project:** the bench's `effects` suite and `--dpr`, the handbook's reach and effects cost
  table, the Hub's Effects and Fades sections, the `CLAUDE.md` section, `sbp.config.ts`' two 0
  budgets. The "marked done" line is step 2's. `CHANGELOG.md` is Prettier-clean.

As built (step 2, 2026-11-29):

- **Marked done:** `_DONE_p393_text-effects.md`, `Status: implemented (Phases 1-6)`; the epic's
  and p392's `Blocks` and p397's `Related` name it, p394's `Blocked by` (only this plan) is gone;
  the changelog's docs bullet names p391, p392 and p393 done. No `CLAUDE.md` file, Hub page or
  code comment named the file (the bare `p393` tags in the code and docs are provenance).
- **p399** keeps its Effects station's "a panel of the UI kit's fields editing one text's effects
  live": not in this plan's scope (Phase 1 built each effect alone and all together), so it's
  p399's to build with the showcase's last pass.
- **`yarn checkVersions`:** the base check passes (engine 6.31.0, toolkit 3.8.2, app 1.38.1);
  `--against main` fails on the engine, toolkit and app, unbumped, as expected until the branch's
  PR.
- **`yarn hub:build`** passes (142 pages) with 21 warnings, none from the text pages, the plans or
  the changelog: TypeDoc links in the toolkit's terrain and `PhysicsColliderTypes.ts` (the API
  model reused from its cache), `fogShowcase`'s missing Hub image and the search index over its
  450 KiB (755). Phase 5's runs had none; not looked into here.
- **Carried to the PR** (the epic's Before the PR): the bumps; `yarn verify:baselines --update`
  (the API baseline gains the effects' names on `aekasha/text`); the scene runner's `textShowcase`
  baselines on both backends (`effects`, `glow`, `glowFar` and `fades` are recorded on WebGPU
  only, locally, beside p392's unrecorded overview and `json`).
- **The PR isn't due:** p394 is next on `p390-text`, and the one PR into `main` opens after it (or
  p395).

## Verification

`yarn test`; `yarn verify:scenes --only textShowcase` with the effects station in the baseline;
Phase 4's figures; a text with no effects draws the same graph as before this plan (its variant
key unchanged).

## Non-goals

A blur wider than the field's reach (PostFX's job), animated per-glyph effects (typewriter,
wave: a follow-up with a per-glyph attribute), textures inside the fill.
