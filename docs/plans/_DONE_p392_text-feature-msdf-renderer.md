Status: implemented (Phases 1-7)
Category: Text, Rendering
Epic: _DONE_p390_text-rendering-and-text-decals.md
Blocks: _DONE_p393_text-effects.md, _DONE_p394_labels-screen-text-and-debug-text.md, _DONE_p397_text-decals.md
Related: `src/_engine/features/lines/CLAUDE.md` (the pattern: handle, registry, entity binding, attach, scene exit, lazy chunk), `src/_engine/kernel/init/CLAUDE.md` (the feature contract), `src/_engine/features/merging/CLAUDE.md` (`packMergeMaterialTable`: a per-object table texture read by a shared graph), `src/_engine/features/instancing/CLAUDE.md` (instanced draws, the GPU and CPU backends), `devTools/sbp/CLAUDE.md` (the feature's group and budget)

# The Text Feature and the MTSDF Renderer — Plan

The `text()` engine feature (`features/text/`, `aekasha/text`): texts as handles or entities
(the epic's D1), laid out from p391's fonts, drawn as batched instanced glyph quads by an MTSDF
TSL graph (D2), sized in metres or screen pixels and oriented as a plane or a billboard (D3).
Effects are p393's; this plan builds the fill and the variant mechanism they plug into.

## Design

### D1. The API (`aekasha/text`)

```ts
const title = createText({
  text: 'Ækasha',
  font: 'plexSans',
  size: 0.5,                  // metres (WORLD) or CSS px (SCREEN)
  sizing: 'WORLD',            // 'WORLD' | 'SCREEN'
  orientation: 'BILLBOARD',   // 'PLANE' | 'BILLBOARD' | 'BILLBOARD_Y'
  color: '#ffffff',
  opacity: 1,
  align: 'CENTER',            // 'LEFT' | 'CENTER' | 'RIGHT'
  anchor: 'MIDDLE_CENTER',    // the text box's point at the text's origin
  maxWidth: 4,                // wraps at word boundaries; Infinity for none
  lineHeight: 1.2,
  letterSpacing: 0,
  depthTest: true,
  renderOrder: 20,
  blend: 'AUTO',              // 'AUTO' | 'ALPHA_TO_COVERAGE' | 'BLEND'
  position: [0, 2, 0],
  persistent: false,
});
title.setText('Ækasha 6');      // relayout only this text's glyphs
title.setColor('#ffcc00');      // a table row write
title.attach({ to: 'ENTITY', entityId: crate, offset: [0, 1.2, 0] });
title.dispose();

const signId = createTextEntity({ text: 'EXIT', font: 'plexSans', orientation: 'PLANE' }, { appId: 'exitSign' });
bindTextToEntity(text, entityId);
getText(id); getTextForEntity(entityId);
```

- `createText` throws naming the feature when `text()` isn't installed, and names the font when it
  isn't loaded (`loadFontAsync` first, or the scene's `fonts`).
- The setters write in place: no allocation, and a change only marks the text dirty. Layout runs
  once per dirty text in the feature's system, not in the setter.
- Options objects per the coding standards; the `world` in `entityOpts`.

### D2. The scene JSON

A scene's `texts` entries (`TextEntitySchema`, the feature's, gathered into `SceneData.texts`,
the kernel naming the type only): the same options plus `entityOpts` (`appId`, `parent`,
`persistent`), spawned in the scene load's entity step. The fonts they name are appended to the
scene's `fonts` (p391 D6). No `*.text.json` asset: a text is scene content, not a reusable asset.
A text entity's edit window (debug) edits its options and saves through `__saveData` like other
entities.

### D3. Layout (`TextLayout.ts`, pure)

Code points (surrogate pairs joined) → glyphs through the font's map, the fallback for a missing
one (warned once per character in debug); advances, kerning pairs, `letterSpacing`; line breaks at
`\n` and, with `maxWidth`, at the last space or after a hyphen (a word longer than the line breaks
by glyph); `align` per line; the box's size and the `anchor` offset. Writes into the text's glyph
range of the batch: per glyph `planeRect` (x, y, w, h in em × size), `atlasRect` (UV), and the
text's row index. Tests cover kerning, wrapping, alignment, anchors, surrogate pairs, an empty
string, `\n\n`.

### D4. The batches and the text table

- A **batch** per (font, effect variant, blend mode, `depthTest`, `renderOrder`): one `Mesh` of an
  instanced quad (`InstancedBufferGeometry`, a glyph per instance: `planeRect` vec4, `atlasRect`
  vec4, `row` float), its material the variant's graph. Its glyph buffer grows by doubling; a text's
  glyphs are a contiguous range; a removed text's range is freed and compacted on the next frame
  that has dirty texts (moving the tail ranges down, one upload of the moved span).
- The **text table** per batch: a `DataTexture` (RGBA32F, 4 texels a row: the world matrix'
  three rows, then colour + opacity; p393 adds its rows' effect values in more texels), like
  merging's `packMergeMaterialTable`, so a text's move or colour is one row's write and a
  `needsUpdate` of that row range (`addUpdateRange`). Texts are at most 2¹⁶ per batch.
- **Attached and entity texts** update their row in `APP_RENDER_SYNC` from the entity's world
  matrix only when it changed (the matrix compared to the row, or the entity's transform version
  when the ECS has one).
- **Culling:** a batch's `frustumCulled` is false (texts are spread over the world); a text
  outside the frustum still costs its glyphs' vertex work. A per-text bounding sphere and a
  `visible` flag are in the table; a CPU pass hiding off-screen texts is a measured follow-up
  (Phase 5 decides: if 2,000 world texts cost more than 0.3 ms GPU, the pass gets built).
- Bounds for the spatial index and raycasts: a text entity has a box from its layout, so a
  pick in the debugger selects it.

### D5. The graph (`TextMaterial.ts`, TSL)

- **Vertex:** the row's matrix; `PLANE` places the quad in the text's space; `BILLBOARD` builds
  the quad from the camera's right and up in world space; `BILLBOARD_Y` from the camera's
  direction projected on the XZ plane. `SCREEN` sizing scales the quad by the clip `w` × (CSS px
  ÷ the drawing buffer's height in CSS px), clamped by `minScale` / `maxScale`. Orientation and
  sizing are variant bits (no branches in the shader).
- **Fragment:** `sampleMtsdf` (`MtsdfNode.ts`, exported for p397): the atlas sample, the median
  of RGB, `screenPxRange` from `fwidth` of the atlas UV (clamped at 1 so minified text doesn't
  vanish), coverage = `clamp(screenPxRange × (median − 0.5) + 0.5)`. Colour × coverage ×
  opacity. `ALPHA_TO_COVERAGE` (no sorting, needs MSAA, falls back to `alphaTest` 0.5) or `BLEND`
  (premultiplied, depth write off).
- `blend: 'AUTO'`: alpha to coverage for a fill without soft effects, blend when p393's soft
  effects or a fade are on.
- The variant key and cache (`TextVariants.ts`): bits for orientation, sizing, blend, the effects
  (p393). A graph is built once per key per font atlas.

### D6. Disposal and scene exit

As lines: the feature's `exit` hook disposes every text neither `persistent` nor bound; an
entity's text goes with its entity; a batch with no texts is disposed after a frame (so a scene
reload doesn't rebuild its graph twice); a font's atlas is disposed with its scene unless a
persistent text uses it.

### D7. Debugging (`debug/_dbg__TextTab.ts`)

A Text tab: the batches (font, variant bits, glyph and text counts, the buffer's capacity), the
texts (search, select → its edit window; a text entity's opens the entity window), the fonts and
their atlases (shown at 1:1 with a channel picker: RGB median, R, G, B, A), a toggle drawing each
text's box with `lines()` when it's installed.

## Phases

### Phase 1: The feature, the handle and layout — done

1. `TextFeature.ts` (`text()`, after `lines()` in the template's list; the feature count 18 in the
   root `CLAUDE.md` and `kernel/init/CLAUDE.md`), `index.ts`, `TextRegistry.ts`, `TextObject.ts`
   (the handle, its options and setters), `TextLayout.ts` with its tests.
2. The `TEXT` component and `createTextEntity` / `bindTextToEntity` / `attach`, the hooks as
   `LineEntity.ts`; tests with the ECS.

As built (section 1, 2026-11-28):

- **Files:** `TextTypes.ts` (`TextProps` and the option types, each with an `as const` value list,
  `TEXT_SIZINGS`, `TEXT_ORIENTATIONS`, `TEXT_ALIGNS`, `TEXT_ANCHORS`, `TEXT_BLENDS`, for Phase 3's
  schema and D7's tab), `TextLayout.ts`, `TextRegistry.ts`, `TextObject.ts` and `Texts.ts` (the
  API and `installTexts`, as lines' `Lines.ts`; not in the plan's list). On `aekasha/text`:
  `createText`, `getText`, the types (`TextObject` as a type, as `LineObject`) and the lists.
- **Props, not D1's sketch:** `position` / `rotation` (Euler, radians) / `quaternion` (over
  `rotation`) / `scale` as `{ x, y, z }` objects, the engine's form (`ObjectTransformProps`, the
  scene JSONs), not tuples; `setLocalTransform` takes the same keys. Defaults: `size` 1 (`WORLD`) or
  16 (`SCREEN`), `sizing` `WORLD`, `orientation` `PLANE`, `align` `CENTER`, `anchor`
  `MIDDLE_CENTER`, `lineHeight` the font's `metrics.lineHeight` (an option in em; `setLineHeight
  (undefined)` goes back to the font's), `renderOrder` 0, `text` `''`. `id` and `name` as lines'.
- **Anchors:** twelve, D1's nine plus a `BASELINE` row (`BASELINE_LEFT`, `_CENTER`, `_RIGHT`: the
  first line's baseline at the origin, for signs and labels on a line). The box is the lines'
  advances (not ink), from the first line's ascender to the last line's descender.
- **`attach` has no `offset`:** the text's own transform is relative to its attachment (as a
  line's), so `attach({ to: 'ENTITY', entityId })` then `setLocalTransform({ position })` is D1's
  offset; one way to say it. Attachments: `WORLD` (default), `ENTITY` (its `OBJECT3D` required at
  the call, the world resolved and stored) and `OBJECT3D` (any Object3D: a camera, a bone). A text
  is in no scene graph; Phase 2's row write follows the target's `matrixWorld` × the local
  transform (an `ENTITY` target resolved each time, since an entity's `OBJECT3D` can be swapped).
  What a deleted target does (an attached, unbound text) is Phase 2's to decide.
- **The setters** write in place and mark `dirtyFlags`: `TEXT_DIRTY_LAYOUT` (string, font, size,
  align, anchor, maxWidth, lineHeight, letterSpacing), `TEXT_DIRTY_ROW` (colour, opacity,
  visibility, transform, attachment), `TEXT_DIRTY_BATCH` (font, sizing, orientation, blend,
  depthTest, renderOrder); a new text has all three. A changed text is queued once
  (`queueTextUpdate`, its `isQueued`; `getTextUpdateQueue` / `clearTextUpdateQueue` for Phase 2's
  system); an equal value marks nothing. `dispose()` queues the text too (its range is freed by
  the system) and leaves it inert. A size not above 0 (or NaN) is refused with a warning.
- **The layout writes a shared buffer, not the batch:** `layoutText(font, text, params, out,
  onMissingGlyph?)` fills a `TextLayoutBuffer` (growable typed arrays, doubling; its constructor
  takes a code point capacity): per inked glyph `planeRects` (x, y, w, h in the text's unit,
  em × size, y up, the anchor at the origin) and `atlasRects` (the font's UV rect), plus
  `glyphCount`, `lineCount` and the box (`minX`…`maxY`). `TextObject.updateLayout(out)` runs it
  and keeps the counts and `bounds` (a `Box3`, z 0). Phase 2's system lays a dirty text out into
  one buffer and copies its glyphs into the text's range (the row index is the batch's to write),
  so a text holds no glyph copy and a batch move only relays out.
- **Layout rules beyond D3:** a tab is a space; `\r` and other control characters are dropped; a
  lone surrogate is U+FFFD; wrapping drops the spaces at a soft break (and a wrapped line's leading
  ones), trailing spaces don't count to a line's width, a break after `-`, U+2010 or U+2013 only
  when it ends a word (not a leading minus); letter spacing goes between a line's glyphs, not after
  the last; `maxWidth` 0 puts each glyph on a line, negative or NaN wraps nothing. The missing-glyph
  warning is `TextObject.ts`' (debug env, once per character per font, naming
  `yarn assets --only <id>`), so the layout stays pure.
- **D6's scene exit now:** the feature's install adds an `exit` hook disposing every text that
  isn't `persistent` (section 2 adds "nor bound"); the rest of D6 stays Phase 4's.
- **The template** lists `text()` after `lines()`; the counts are eighteen in the root and init
  `CLAUDE.md` files and the Hub's intro, architecture, quick start and SBP pages.
- **SBP (moved forward from Phase 4):** `text()` in the template is 1.7 KiB of the app's first
  download (1.9 KiB with section 2's `TEXT` hooks: initial 421.4, `assets/index.js` 416.7 KiB;
  p391's `Fonts.ts` and `installTexts`; `createText`, the handle and the layout are
  shaken out without a caller), which with `assets/index.css`' drift since its baseline (+0.5 KiB)
  put the initial at 421.3 KiB: `sbp.config.ts`' `initial` 420 → 423 and `assets/index.js` 416 →
  418 KiB, so `yarn build` passes meanwhile. Phase 4 still adds the `_engine/features/text` group
  budget (the banner's at 0) and measures again with the renderer.
- **Tests:** `TextLayout.test.ts` (15: the pen and size, a space, kerning and letter spacing,
  `\n`, wrapping at spaces, `maxWidth` in the text's unit, after a hyphen, by glyph and a leading
  minus, alignment with trailing spaces, four anchors, surrogate pairs and a missing one, an empty
  string, `\n\n`, tab and CR, a reused buffer), `Texts.test.ts` (13: before the install, defaults,
  the transform props, an unloaded font, a duplicate id, each setter's bits and one queue entry,
  equal values, a refused size, `setFont`'s refusal, `updateLayout`, the missing-glyph warning,
  `attach`, `dispose`, the scene exit).

As built (section 2, 2026-11-28):

- **The `TEXT` component** (`ComponentType.TEXT`, `'CORE_TEXT'`, `{ textId }`, in the kernel's
  `ECSCoreComponents.ts` beside `LINE`); its hooks (`onDeleteEntity`, `onRemoveComponent`:
  `disposeEntityText`) are registered by `installTexts`. `TextEntity.ts` holds the binding
  (`TextEntityBinding`, `{ world, entityId, ownsEntity }`, on `TextObject.entityBinding`),
  `releaseTextEntity` and `detachTextEntityObject`; the creators are `Texts.ts`', as `Lines.ts`'.
- **`createTextEntity(props, opts?)`**: the entity's `OBJECT3D` is a plain `THREE.Object3D` (no
  kind tag; its name the text's, `userData.textId` and `entityId`), added to the root scene unless
  `doNotAddToScene`, which the text is attached to (`{ to: 'OBJECT3D' }`, so Phase 2's row write
  reads its `matrixWorld`; the entity's transform and parenting move it). The props' `position`,
  `rotation` / `quaternion` and `scale` go to the object at once and seed the `TRANSFORM` (lines'
  way); the text's own transform stays the identity. `TextEntityProps` is `TextProps` without
  `attach` and `persistent`: the entity's options' `persistent` is the text's too (Phase 4's
  atlas rule reads it). The text's id is `props.id`, else `opts.appId`. A missing font or a taken
  id throws before the entity or its object exists.
- **A plain Object3D entity's deletion doesn't detach its object** (a mesh's and a group's hooks
  do), so the text side does: `releaseTextEntity` (the text disposed first) and
  `disposeEntityText` (the entity first) take a text entity's object out of its parent. Removing
  the `TEXT` component from a text entity disposes the text and leaves the entity (as lines).
- **`bindTextToEntity(text, entityId, world?)`** refuses a disposed or bound text, an entity that
  has a text, and (beyond lines') a dead entity. **`getTextForEntity(entityId, world?)`**.
- **The scene exit** skips a text with an `entityBinding`: a non-persistent entity's text goes
  with the world's clear, a persistent one's stays.
- **Tests** (`Texts.test.ts`, 11 more): the entity's object, component, transform and the text's
  attachment, `persistent` and `doNotAddToScene`, the refusals before the entity, either side
  deleted first (the object detached), the component removed, `bindTextToEntity` both ways and
  its refusals, an entity of another world with the same id, `attach` to an entity, the scene
  exit; `Fonts.test.ts`' `text()` test checks the texts' hooks too. `kernel/ecs/CLAUDE.md`'s
  creators list has `createTextEntity`.

### Phase 2: The batches and the graph (the fill) — done

1. `TextBatch.ts` (D4) and `TextTable.ts`, `TextMaterial.ts` and `MtsdfNode.ts` (D5),
   `TextVariants.ts`; the per-frame system (layout of dirty texts, row writes, compaction) with no
   allocations (the `perf-auditor` agent's check).
2. The `textShowcase` scene (`src/app/scenes/textShowcase/`; signposted stations, a debug camera
   path): world text in both sizings and the three orientations, wrapping and alignment, a text
   attached to a moving entity, a code-made text and a JSON one.
3. Check both backends (`yarn verify:scenes --only textShowcase` and `--webgl`): sharp edges
   from 4 px to filling the screen, at grazing angles, no shimmer in motion.

As built (section 1, 2026-11-28; not yet seen on a GPU: section 3 checks it):

- **Files:** `TextTable.ts`, `TextBatch.ts` (`TextBatch`, `TextBatchSlot`, `TextBatchMesh`),
  `TextMaterial.ts` (`TextNodeMaterial`), `MtsdfNode.ts` (`sampleMtsdf`, `sampleMtsdfDistance`,
  `getMtsdfScreenPxRange`, `median3`; `@internal`, p397 imports them by path), `TextVariants.ts`,
  and `TextSystem.ts` (the per-frame system, not in the plan's list; `installTextSystems`, called by
  `installTexts`). Each text holds its `batchSlot` (`@internal`).
- **The table** is `TEXT_TABLE_WIDTH` (256) texels wide, 64 rows a texture line, and grows in
  height by doubling (2¹⁶ rows in 1,024 lines, under every backend's 2D limit); the graph splits
  a row index with a mask and a shift. Its four `textureLoad` nodes are re-pointed at a grown
  texture (merging's fades' way). **Not D4's `addUpdateRange`:** three r187's `WebGPURenderer`
  ignores a texture's `updateRanges` on both backends (WebGPU's `updateTexture` and the WebGL2
  fallback write the whole image), so a frame with any changed row uploads the whole table once
  (64 bytes a row in use or reserved). `writeRow` compares the 16 floats first and writes, and
  marks the table, only on a difference. Phase 5 measures it; a storage buffer on WebGPU is the
  way out if 10,000 moving texts cost too much.
- **The glyphs** are three `InstancedBufferAttribute`s (`textPlane` vec4, `textAtlas` vec4,
  `textRow` float), not one interleaved buffer: three tracks versions per attribute, so attributes
  sharing a buffer upload it twice (lines' `LineBackendFat` note). Each uploads one range a frame,
  the span written; a range the renderer hasn't uploaded yet (a frame the max FPS limiter skipped)
  is widened, not replaced. A text's range is `getGlyphCapacity(count)` (a quarter more, in fours:
  a counter grows in place), the room past its glyphs zero-size quads; a text outgrowing it moves
  to the end, and the holes are compacted **in the same frame** (not D4's next dirty frame: the
  removal is that frame's change), one upload of the moved span. A batch's mesh is hidden while it
  has no glyph instances (WebGPU warns on a 0-instance draw).
- **The graph:** an unlit `MeshBasicNodeMaterial` subclass; the batch's mesh sits untransformed
  at the root scene's origin, so `positionNode` is the world position. A quad's axes: `PLANE` the
  row matrix' columns 0 and 1, `BILLBOARD` the camera's right and up × the columns' lengths,
  `BILLBOARD_Y` the camera's right on the ground plane (world X when the camera is rolled onto its
  side) and world up. `SCREEN` scales by `clip.w × 2 ÷ (P[1][1] × the viewport's CSS height)` at
  the text's origin (an orthographic camera's w is 1); **no `minScale` / `maxScale`**, which no
  option names (p394's labels can add them). A row with opacity 0 collapses its quads (how
  `visible: false` draws nothing). The colour is a flat varying, the atlas UV a varying (v from
  the top: the quad's bottom at the tile's `v + height`). `PLANE` is `FrontSide` (a sign's back
  shows nothing), the billboards `DoubleSide`. Fog and tone mapping are the basic material's
  defaults.
- **The blend:** `BLEND` is premultiplied (three's `premultipliedAlpha`), `transparent`, no depth
  write; `ALPHA_TO_COVERAGE` writes depth and multiplies the alpha by the coverage with MSAA, and
  without samples cuts at 0.5 with an opaque alpha (decided per pipeline from
  `currentSamples`, as `LineNodeMaterial`). **`AUTO` resolves to `BLEND`** (section 2 found
  alpha to coverage drawing a dark, dithered rim over the sky on WebGPU with MSAA: see section 2's
  As built), so `AUTO` doesn't depend on opacity and `setOpacity` stays a row write.
- **Variants:** two orientation bits, `SCREEN`, `BLEND` (`TextVariants.ts`, p393 adds its bits).
  A batch is (font's `FontData`, variant, depth test, render order); its material is its own
  (the table differs per batch), and three's pipeline cache shares a variant's compiled program
  between batches: "a graph per key per atlas" is the batch map, not a separate cache.
- **The system** (`updateTexts`): drain the queue (a disposed text leaves its batch; a batch key
  change moves it, with a relayout and a row write; `TEXT_DIRTY_LAYOUT` lays it out into the one
  shared `TextLayoutBuffer` and `writeGlyphs` copies it; `TEXT_DIRTY_ROW` recomposes its local
  matrix and writes its row), then every follower's row, then each batch's compaction and flush,
  and a batch empty since an earlier frame and still empty a frame later is disposed (its mesh out
  of the root scene, its geometry, material and table freed; the font's atlas is the font's). It
  runs in `APP_RENDER_SYNC` at a new kernel order, `APP_RENDER_SYNC_ORDER.TEXT_SYNC` (-0.6: after
  `POSE_CONSUMERS`, so a text on a rig's camera follows it, before `SHADOW_FIT`), and in `MAIN`
  while the app loop is paused (`APP_RENDER_SYNC` doesn't run then; a text changed while paused
  still draws). Both are a core plugin's, so every world runs them: the queue drains on the first,
  a follower's row is written only when it changed.
- **Followers** (an `ENTITY` or `OBJECT3D` attachment, a text entity's included): their rows are
  composed every frame from the target's `updateWorldMatrix(true, false)` (this frame's final
  pose: the render updates world matrices only later) × the text's local matrix. **What a gone
  target does (Phase 1's open question):** an attached, unbound text whose entity was deleted is
  hidden (its row's opacity 0) and warned once per attachment in the debug env, naming
  `bindTextToEntity`; it shows again when attached elsewhere. A text entity is hidden with its
  Object3D (`visible`, so `DISABLED`); an attached text isn't (a culled mesh would hide its label).
- **The renderer is a lazy chunk** (with the user, after `yarn sbp` failed the budgets: the
  renderer in the first download put `_engine/features/text` at 6.8 kB, the initial at 425.5
  against 423): `TextSystem.ts` and what it imports (the batch, the table, the graph, the layout:
  `TextObjectLayout.ts`' `layoutTextObject`, which took the handle's `updateLayout` and the
  missing-glyph warning, so `createText` alone doesn't ship the layout) load behind an `import()`
  (`TextRendererLoad.ts`, the first download's part: the two systems, `loadTextRendererAsync`).
  The first queued text starts the load (drawn a frame or two later: its queue waits); the texts'
  `assetsLoaded` scene hook awaits it for a scene that lists `fonts` (its texts draw on their first
  frame; a failure is logged and the load goes on); `preloadTextRendererAsync()` (public, on
  `aekasha/text`) is for code that makes texts outside such a scene. A failed download is logged
  once and the queue is dropped from then on. Measured (`yarn sbp`): 2.3 kB in the first
  download (7 modules), `TextSystem.js` 6.1 kB lazy, the initial 421.8 kB, every budget within.
- **The `perf-auditor` check** (2026-11-28): no per-frame allocation and no upload without a
  change, in the three steady states (nothing changed, a `setText` a frame, an attached text
  moving). Fixed: a follower whose row the queue wrote was written again in the same pass
  (`TextBatchSlot.writtenPass`). For Phase 5 to measure, then decide: (1) every follower pays
  `getTarget` and `updateWorldMatrix(true, false)` up its parent chain each frame, moved or not
  (a cached target and a skip on an unchanged `matrixWorld` would cut it); (2) one moving
  follower re-uploads its batch's whole table each frame (r187), static rows included: a
  `DYNAMIC` key bit keeping followers in a batch of their own would keep the static table clean;
  (3) with several worlds `updateTexts` runs once per world (the drain is free the second time;
  the follower pass and the flushes aren't); (4) `setColor` and `setLocalTransform` with equal
  values still queue the text (no upload: `writeRow` compares).
- **Left for later:** the per-text bounding sphere in the table (Phase 5's culling decision); a
  persistent text's atlas kept past its scene (D6's `retainedTextures`, Phase 4: until then a
  persistent text in a scene-owned font loses its atlas at the scene switch; Phase 4 re-tags it
  instead, see its As built).
- **Tests:** `TextBatch.test.ts` (16: the capacity rule, a range and its empty room, the upload
  ranges and a pending one widened, a move to the end and the compaction, a removal and the row
  reused, an empty text, the buffers' growth, dispose, the material's blend state per variant;
  the table's rows, compare and upload, growth and its re-pointed nodes, its maximum; the
  variants), `TextSystem.test.ts` (10: a text's batch, glyphs and row; the batch keys; `setText`
  and `setColor` each writing only their part; a batch move and the empty batch's disposal;
  dispose and the compaction; a hidden text; a follower through a parent, written only on a
  move; a text entity moving and hiding; a gone entity; the systems' stages; the lazy load, the
  first test).

As built (section 2, 2026-11-28):

- **The scene** (`src/app/scenes/textShowcase/`): `textShowcase.scene.json` (its `fonts`: the
  toolkit's `plexSans`, `plexMono`, `digitsDisplay`; a camera; `textShowcaseSky`, `DAY_NIGHT`
  standing still at 11:00), `textShowcase.ts` (the scene file), `textShowcaseStations.ts` (the
  stations, their poses and the step work), `_dbg__textShowcase.ts` (the tab). Five stations
  along x on an 80 × 70 m ground, each signposted by a board with a title and a line, both texts:
  **Sizing** (a `WORLD` 0.35 m `BILLBOARD_Y` text beside a `SCREEN` 18 px `BILLBOARD` one at 0,
  8, 20 and 40 m), **Orientation** (`PLANE` on a wall, on the ground, turned 40°, `BILLBOARD`,
  `BILLBOARD_Y`), **Wrapping and alignment** (one paragraph at `maxWidth` 3.2 m, `LEFT`,
  `CENTER`, `RIGHT`, a hyphen break and a blank line; `TOP_LEFT`, `MIDDLE_CENTER`,
  `BASELINE_LEFT`, `BOTTOM_RIGHT` over a marker at their point), **Attached** (a cart sliding on x
  with a nameplate attached to its entity and bound to it; a `digitsDisplay` counter, a text
  entity circling the cart, `setText` every step), **Sharpness** (a 3 m Æ, 6 px `SCREEN` text, a
  26 m line lying on the ground away from the camera, a text swinging ±60°: a full turn hid it
  half the time, a `PLANE` text's back drawing nothing). Every text is made in code: **the JSON
  text is Phase 3's** (`texts` doesn't exist before its schema), a station of its own then.
- **Determinism:** what moves moves from `getPhysicsSubStepIndex()` in an `APP_PHYSICS_STEP`
  system (removed at the scene exit; one exit function, `registerOnSceneExit` keeping one per
  scene), so the scene runner's frozen snapshot is the same on every run.
- **The camera path** (the tab, `easel` icon: there's no text icon): a flight to each station,
  the overview, and a tour flying station to station with a 3 s hold until stopped.
  `?textShowcaseStation=<id>` starts the camera at a station, for a close look and for the scene
  runner: `scenes.config.ts` runs `textShowcase@overview` and a variant per station, and its
  `debugger` configuration shoots the tab.
- **Seen on WebGPU and WebGL2** (macOS, Chrome, the skill's driver, every station): every
  variant draws, `SCREEN` keeps its pixel size at 40 m while `WORLD` shrinks, the anchors sit on
  their markers, the counter and the nameplate follow the cart, no console error. Found and
  fixed: `plexMono` is ASCII only, so the signs' `·` drew its fallback `?` (the missing-glyph
  warning named it): the sign lines are `plexSans`.
- **`AUTO` is `BLEND`, not alpha to coverage.** The app's renderer has MSAA (`src/index.ts`'s
  `antialias: true`), so section 1's `AUTO` picked alpha to coverage, and `BILLBOARD` over the
  bright sky showed a dark, dithered rim where `BLEND` is clean (A/B on the same text). The
  coverage is the fragment's alpha too, which the colour attachment keeps and three r187's output
  darkens; three can't mask the alpha out of the colour write. `resolveTextBlend('AUTO')` is
  `BLEND`, an explicit `ALPHA_TO_COVERAGE` stays (its trap in `resolveTextBlend`'s JSDoc), and
  p393 decides `AUTO` again with its effects. Its consequence: every text sorts as a transparent
  object (a batch at the origin, by `renderOrder`), the price D5 wanted to avoid.

As built (section 3, 2026-11-28; macOS, Chrome, Apple GPU):

- **The scene runner:** `yarn verify:scenes --only textShowcase` on WebGPU and with `--webgl`
  (SwiftShader): 40 runs each (8 views × `workerSab`, `workerMsg`, `mainThread`, `prodTest`,
  `debugger`), no console error, no axe violation in the tab's shot, recorded as the scene's
  first local baselines (`--update`; there's none on `main` to record first). The three physics
  configurations freeze on the same frame (the snapshots identical within 8 levels: what moves
  moves by the step index). The probe hash is FNV's empty one, `811c9dc5`: no bodies.
- **Two close views** joined the stations (`TEXT_SHOWCASE_VIEWS`, the same URL parameter, the
  tab's buttons, runner variants): `closeUp` (the 3 m Æ past the screen's height) and `grazing`
  (0.35 m over the ground line, looking along it), and a 4 px `SCREEN` text beside the 6 px one.
- **Sharp from 4 px to past the screen:** the 4 and 6 px texts draw (6 px readable, 4 px a
  smudge, as any font at 4 px), the magnified Æ keeps a one-pixel edge with its corners sharp.
- **Grazing angles: `screenPxRange` isn't D5's alone.** D5's isotropic estimate (the atlas
  pixels a screen pixel covers, its two axes averaged) is too sharp where a grazing angle squeezes
  a glyph along one screen axis: the ground line's strokes came out as hard-stepped bars, which
  shimmer in motion. `getMtsdfScreenPxRange` now takes the smaller of that estimate and
  `1 ÷ |∇distance|` (the distance's own screen gradient, `dFdx` / `dFdy`, which follows its
  direction), still at least 1. Measured on the grazing view (WebGPU, 1280 × 720): vertical steps
  over 40 levels 980 → 628; the close-up unchanged (no pixel differs by more than 10 of 255). What
  remains are strokes thinner than a pixel at 5°, which no single-sample ramp resolves (a mip
  chain or supersampling would; not this plan's). `MtsdfNode.ts`' signature changed with it
  (`getMtsdfScreenPxRange(atlas, uv, distance)`), for p397.
- **Not checked by a person:** "no shimmer in motion" by eye. The cart, the counter and the
  swinging text move, and the tab's tour flies the camera, but the checks here are stills and the
  step-frozen snapshots. Look in a browser: `?isDebug=true&startScene=textShowcase`, the Text
  showcase tab's Tour or Grazing.

### Phase 3: The scene JSON and the edit window — done

1. `TextEntitySchema`, the gather's `texts`, the spawn in the scene load, `__saveData`.
2. The edit window and the Text tab (D7).

As built (section 1, 2026-11-28):

- **The schema** (`TextSchema.ts`, on `aekasha/schemas`: `TextEntitySchema`, `TextEntityDef`, the
  type on `aekasha/text` too): `textSchemaPart`'s `texts`, each `createTextEntity`'s props with
  `id` **required** (the text's id and its entity's app id: a save entry finds the text by it, and
  a persistent text needs one anyway) and `font` required; `color` a `ColorJSON` (a CSS string or
  `{ r, g, b }` 0-255, as lights'); `size` and `lineHeight` > 0, `opacity` 0..1, `maxWidth` ≥ 0
  (no `Infinity` in a JSON: left out, no wrapping); the enums from `TextTypes.ts`' lists. Each id
  once in a scene's list. **`entityOpts`** is `disabled`, `persistent`, `userData`, `debugData`
  and **`parent`** (D2's, not an engine entity option: the app id of an entity whose Object3D
  holds the text's, its transform then local to it; refused with `persistent`, since the parent's
  scene would take it down). No `appId` (the id is it), no `spatialIndex` or ECS culling (a text
  entity's Object3D is a plain one).
- **The gather** (`devTools/gather/fonts.ts`): `resolveTexts`, before `resolveFonts`, appends
  each text's font to the scene's `fonts` unless listed (D2: so `texts` alone loads its fonts and
  puts `text` in the manifest) and drops `entityOpts.debugData` in a production build;
  `listSceneFontTexts` returns the scene's texts (the collection's `TODO p392`, p397's left).
  The texts aren't cut into a streaming scene's cells: they stay in its base data.
- **`__saveData`:** `applySceneSaveEntry` merges a scene save entry's `texts` by id as
  `spatialDomains` (one `mergeById` for both): an entry's text over the scene's, field by field,
  one the scene doesn't list appended. The schema requires `font`, so an entry's text holds its
  id, its font and the fields it changes (section 2's save writes that).
- **The spawn: a new kernel scene hook, `objectsCreated(sceneData)`**, run right after
  `createNextSceneObject3Ds` (sync, install order), so a text's `parent` can name a JSON mesh or
  light, or an entity the scene code made. Not `created` (before the JSON objects). The texts are
  made after the scene code, as JSON meshes are: scene code can't find them (an enter listener
  can). `TextSceneSpawn.ts`' `spawnSceneTexts`: `createTextEntity` per entry in order, the colour
  through `toThreeColor`, `DEBUG_DATA.source` `SCENE_JSON` (as the kernel's JSON entities); a
  persistent one an earlier visit made is kept, not made again; one whose font didn't load, whose
  id is taken or whose parent isn't there is logged naming the scene and skipped (the load goes on).
- **Smallest build: the spawn is lazy, and the install moved out of `Texts.ts`.** A static spawn
  in the install would have put `createTextEntity` and the whole handle in every app's first
  download. `TextInstall.ts` now holds `installTexts`, `disposeNonPersistentTexts`, the `TEXT`
  hooks and the scene hooks, importing neither `Texts.ts` nor `TextObject.ts` (the installed flag
  moved to `TextRegistry.ts`, `isTextFeatureInstalled`); the `assetsLoaded` hook loads
  `TextSceneSpawn.ts` beside the renderer for a scene with `texts` (a failed load is logged; the
  next scene tries again), and `objectsCreated` runs it. `yarn sbp`: `_engine/features/text` 2.5
  kB in the first download (2.3 after Phase 2), `TextSceneSpawn.js` 0.6 kB, `Texts.js` 1.1 and
  `TextObject.js` 2.0 kB lazy chunks; every budget within.
- **The showcase's sixth station, Scene JSON** (x 39; the five keep their places, views and
  baselines): a crate as an inline JSON mesh, and four JSON texts: the crate's label
  (`entityOpts.parent`, `BILLBOARD_Y`), a `SCREEN` 16 px one, a wrapped `LEFT` paragraph and a
  `plexMono` line in a `{ r, g, b }` colour. Only its sign is code. The overview camera moved back
  (6.5, 10, 46 → 6.5, 1.5, -4) to hold all six, the ground grew to 96 × 100 m; `scenes.config.ts`
  runs a `json` variant. Seen on WebGPU (macOS, Chrome): every JSON text draws, the label sits on
  the crate, no console error. The overview's and the new variant's baselines need recording
  (`yarn verify:scenes --only textShowcase --update`, both backends: not run yet).
- **Tests:** `TextSceneSpawn.test.ts` (8: the schema's required fields, ids once and
  `persistent` with `parent`; its refusals; the spawn's order, props, JSON colour, user data and
  source; a parent; the three skips logged; a persistent text kept; the hooks' lazy load and
  spawn), `fonts.test.ts` (4: the fonts appended once and the manifest, an unknown font and an id
  twice, the save entry merged by id and production's debug data, the collection's list),
  `SceneLoader.test.ts` (the `objectsCreated` phase after `created`), the `text()` hooks in
  `Fonts.test.ts` and the part's fields in `engineSchemas.test.ts`.

As built (section 2, 2026-11-28):

- **Files** (`features/text/debug/`): `_dbg__TextTab.ts` (the tab, `textControls`, the built-in
  `text` icon: a new "T" glyph drawn in the Bootstrap form, `svg/type.svg`; after `mergingControls`
  in `DEFAULT_DEBUG_DRAWER_TAB_ORDER`), `_dbg__TextEditWindow.ts`, `_dbg__TextAtlasWindow.ts` (with
  `TextDebug.module.scss`), `_dbg__TextBoxes.ts`, `_dbg__TextEdits.ts` (the edits' model and undo),
  `_dbg__TextSave.ts` (the save source) and `TextDebugStorage.ts` (not `_dbg__`: the spawn reads
  it). Loaded by `TextInstall.ts`' `registerTextDebug` (`if (IS_DEBUG_ENV) ctx.onDebug(...)`),
  whose `_createTextDebugGUI` registers both window kinds, the undo handler (`text.edit`), the save
  source (`texts`) and the profiler's entity window opener (`text`: an entity with `TEXT` opens
  its text's window).
- **The tab** (`refreshIntervalMs` 500, `keepOnSceneChange`: everything through getters): a summary
  (texts with their glyphs, batches with their glyph instances, whether the renderer's chunk is
  in), "Show text boxes", a **search field** (D7's search: the debugger's lists have none, so a
  `search` field filters the rows by id, name or string), the texts (a row per text, 300 at most:
  its name, or its first line when it has none, `[id] [entity]`, an orientation badge, glyphs,
  font and size; a visibility
  toggle through the edit path; a click opens its edit window), a closed "Batches" pane (font,
  variant, depth test, render order, texts, glyphs of capacity; freed glyphs and compactions as
  the tooltip) and the fonts (type, glyphs, atlas; a click opens the atlas window).
- **One window per text, not D7's "a text entity's opens the entity window":** a text entity's
  window is the text's window, with the entity's info rows; the profiler's opener reaches it
  from an entity. Its fields: every option (the text multi-line, the font a select of the loaded
  fonts, the enums as selects, colour, opacity a slider, "Wrap lines" + Max width and "Own line
  height" + Line height for the two options that can be none), Position and Rotation (degrees; a
  text entity's are its entity's `TRANSFORM`, else the text's own), then the glyphs, box, batch,
  attachment and persistence, the entity's rows, where the values come from
  (`getValueSourceItems`) and "Clear local storage".
- **Edits and saving (D2):** a field's value is its JSON form (`#rrggbb`, Euler radians, `null`
  for none), so it goes as it is into `AEK_debugTexts` (`{ [sceneId]: { [textId]: edits } }`),
  the undo payload and a save entry. A finished edit (the field's `last: true`, with its `prev`) is
  recorded for undo for any text, and kept only for a JSON text of the current scene (in its
  data's `texts` and a text entity); an edit back to the scene's value (defaults filled in:
  `getSceneTextValue`) drops the key. The spawn applies the kept edits over the JSON in the debug
  env (`applyTextDebugEdits`; an edited rotation replaces a `quaternion`), so they survive a reload
  until saved, as lights'. The save source writes the scene JSON's own entry: an item
  `{ id, font, …changed }` pruned against the file's text, merged into the latest entry's `texts`
  by id; a file text with a `quaternion` gets the rotation as one (an entry can't remove the
  file's key). **The schema's `maxWidth` and `lineHeight` take `null`** for none and the font's
  (section 1 had them numbers only), so an entry can undo a file's value. `TextObject` gained
  `lineHeightOption` (the option, undefined while the font's).
- **The atlas window:** the atlas read back once from the GPU (`renderTexturePreviewAsync` at its
  full size: a KTX2 can't be drawn into a canvas) into a canvas at 1:1 in a scrolling box, each
  channel view made on the CPU from that copy (`toAtlasView`): RGB median (the default), R, G, B,
  A (the true SDF), RGB; an `SDF` atlas shows its red, the picker disabled. Figures: type, atlas
  size, glyph size and range, glyphs, kerning pairs, line height.
- **The box overlay** (`lines()`, one 1 px `THIN` line, `FIXED` 4,096 boxes, no depth test,
  `markDebugHelper`): each shown text's `bounds` where its batch draws it: the row's world matrix
  composed on the CPU, the quad's axes per orientation from the active camera and a `SCREEN` text's
  world units per CSS pixel (the canvas's CSS height), as `TextMaterial.ts`. At `LOD_SELECTION`'s
  order (after `TEXT_SYNC`), filled at the toggle too. No allocation per frame.
- **Checked** (macOS, Chrome, WebGPU): `yarn verify:scenes --only textShowcase --config debugger`
  shoots the tab and the window with no axe violation and passes the Opacity undo script (its
  failures are the expected ones: the drawer's order has `textControls`, the scene tab's new
  "json" button, the stations the larger ground re-shades; the baselines are recorded with
  Phase 3's commit); the box overlay, turned on through the test bridge, outlines every text of
  the JSON station where it's drawn. `yarn verify:baselines`: no debug code in the production
  build (`TextSceneSpawn.js` 0.7 kB: the edits' read folds); its bundle and API diffs are the
  branch's against `main`, recorded before the PR (the epic's Branches and PRs).
- **Tests:** `debug/_dbg__Text.test.ts` (12: every field's JSON form both ways on a text entity, a
  code text's own transform and no keeping, a kept edit, its undo payload and its drop back at
  the scene's value, the spawn with kept edits over a quaternion; the save source's change and
  item, the merge into an entry by id with a quaternion, no change and an unsaveable text; the
  atlas channels; the boxes of a `PLANE`, a `BILLBOARD` and a `SCREEN` text, none for a hidden
  or empty one; the tab's rows and search). `scenes.config.ts`' `textShowcase` debugger entry
  shoots the Text tab and the first text's window and undoes an Opacity step.

### Phase 4: Disposal, budgets and the build — done

1. D6; the SBP group `_engine/features/text` and its budget in `sbp.config.ts` (the app profile;
   the banner at 0); `yarn sbp`.
2. `moduleSideEffects.test.ts` and the layout check pass; the API baseline (`yarn
   verify:baselines --update` with the new entry).

As built (section 1, 2026-11-28):

- **D6 was mostly in already:** the exit's disposal (Phase 1), an entity's text with its entity
  (Phase 1 section 2), an empty batch disposed after a whole empty frame (Phase 2). Two parts were
  left: a text's atlas past its scene, and the batch surviving a reload.
- **The atlas: re-tagged, not `retainedTextures`** (which Phase 2's As built named). A text's
  batch material isn't registered, so a scene's release (`releaseOwnedAssets`: no registered
  material samples it) freed a persistent text's atlas, and with it the font. A `retainedTextures`
  hook would keep the atlas, but under the left scene's key only (`releaseAssetOwners` keeps a
  kept asset's owners), so once its last text went the atlas stayed until that scene was released
  again: never, if it isn't visited again (an atlas is up to 16 MB). Instead `TextInstall.ts`'
  `retagLiveTextAtlases(sceneId)` gives every live text's atlas the next scene as an owner
  (`runInAssetOwnerScope` + `retagAssetOwner`, a cache hit's rule) from two hooks: `worldCleared`
  (the persistent texts, before the teardown's release with `deletePrevScene`) and
  `objectsCreated` (also the texts the next scene's code or JSON made in a font only the previous
  scene loaded, before the load's release). So an atlas goes with the scene its last text was in.
  It covers every live text, not only D6's persistent ones; a persistent atlas has no owners and
  is unchanged.
- **A batch kept through a load:** "after a frame" alone didn't give D6's "a reload doesn't
  rebuild its graph": frames run during a load (assets, the sky box's activation), so the exit's
  empty batches were disposed before the next scene's texts existed. `TextRegistry.ts`' scene
  loading flag (`setTextSceneLoading`, from the `loadStart` and `loadSettled` hooks, merging's
  pattern) holds an empty batch (`emptySince` stays -1) while a load runs. A text of the same font
  data and key reuses it, which a reload or a scene sharing the font does (the font's load is a
  cache hit, the same `FontData`). Once the load has settled, an empty batch goes after a whole
  empty frame, as before. A held batch whose atlas the load released is hidden (no instances) and
  goes then; nothing can add to it (`getFont` no longer returns its font).
- **SBP** (`yarn sbp --profile all`): `_engine/features/text` 2.6 kB in the first download (2,680
  B, seven modules: `Fonts.ts` 1.6, `TextInstall.ts` 0.8, `TextRendererLoad.ts` 0.4,
  `TextRegistry.ts`, `TextEntity.ts`, `TextFeature.ts`, `FontLayoutFormat.ts`); lazy:
  `TextSystem.js` 6.0, `TextObject.js` 1.9, `Texts.js` 1.0, `TextSceneSpawn.js` 0.7 and
  `textShowcase.js` 2.5 kB. Three app budgets were over: the initial (423.2 kB), `assets/index.js`
  (418.5) and the `app` group (27.7 kB: `textShowcase`'s data, +0.9 kB, every scene's JSON being in
  the first download). Set: the group `_engine/features/text` 4 KiB (`suggestBudget`), the initial
  423 → 425, `assets/index.js` 418 → 420 and `app` 27 → 29 KiB, and a 0 `modules` budget for each
  lazy text module (the renderer's seven, `TextObject.ts`, `Texts.ts`, `TextSceneSpawn.ts`), so a
  static import of one fails by name. The banner's and the uiKit's feature groups were at 0
  already (`FEATURE_GROUPS`). All 46, 28 and 41 budgets within. The diffs against `bundle.json`
  (`assets/index.js` +3.3 kB, `assets/index.css` +0.5 kB, the new text chunks, the embeds' CSS
  +0.5 kB) are recorded before the PR (the epic's Branches and PRs).
- **Tests:** `TextSystem.test.ts` (an empty batch kept through a load and reused by the next
  scene's text, gone a whole empty frame after it settles), `Fonts.test.ts` (on the kernel's own
  owners and release: a persistent text's atlas taken from scene to scene and freed with the
  scene its text went in; a text the next scene's code made in a font only the previous scene
  loaded; the `text()` hooks' list). `yarn test`: 5,220 passed.

As built (section 2, 2026-11-29):

- `moduleSideEffects.test.ts`, the layout check (`layout.test.ts`), `aliases.test.ts` and
  `engineImports.test.ts` pass. **The API and bundle baselines are not recorded here** (with the
  user): `yarn verify:baselines --update` runs once before the `p390-text` PR, as the epic's
  Branches and PRs says. `yarn verify:baselines --no-build` on `yarn sbp`'s builds: no debug code
  in the production build or either embed, docs 100 % (4,778 exports, 1,365 members), and 138
  unrecorded changes, all expected: the new entry `aekasha/text` (33 exports), p391's and p392's
  names on `aekasha/schemas`, the text modules' exports, the kernel's `objectsCreated` hook and
  the `text` icon. One isn't the branch's: `CONTRAST_SCROLLBAR` (`ui/styles/TokenSheet.ts`, the
  same as `main`'s), which `main`'s API baseline lacks; the PR's `--update` records it too.

### Phase 5: Measure — done

On `textShowcase`'s measurement station: 100, 1,000 and 10,000 world texts of 12 glyphs (one
batch), GPU ms and draw calls on WebGPU and WebGL2, the CPU ms of `setText` on 100 texts a frame.
Record the table here and in the handbook; decide D4's culling pass. Also: 1,000 attached texts
static and moving (the CPU ms of the follower pass, and the whole-table upload with one of them
moving: Phase 2's audit items (1) and (2)), and decide the `DYNAMIC` batch bit.

As built (step 1, ddf35c84): **the measurement station** is `?textMeasure=<case>` on
`textShowcase` (`textShowcaseMeasure.ts`), built in place of the other stations only then (a
visit without it and the scene runner's baselines are unchanged): a wall filling the camera's view
(fov 50°, 16:9) with a grid of texts of 12 inked glyphs ("Label-" and six digits; `plexSans`,
`PLANE`, `WORLD`, the default key: one batch), sized so the grid fills the view at every count.
Cases: `world` (`textMeasureCount`, `textMeasureView=behind` turning the camera away), `setText`
(`textMeasureSetText` of the grid's texts rewritten every frame), `followers` (each text attached
to a group entity of its own, `textMeasureMove=none|one|all`, `textMeasureStatic` world texts in the
same batch). Its probe (`_dbg__textShowcaseMeasure.ts`, debug env, `window.__aekTextMeasure`)
brackets `TEXT_SYNC` with systems at ±0.05 (the text sync), the render submit (the last
`APP_RENDER_SYNC` system to the first `LATE_MAIN`) and the CPU frame, reads the draws and the GPU
frame (`onGpuFrameTime`), and computes the station batch's table size.

As built (step 2): **the bench** is `npx tsx devTools/bench/textMeasure.ts`
(`textMeasureBench.ts` its pure parts, tested): its own dev server, a fresh page per case and
`--repeat` (3) pages each, 120 + 300 frames, each figure the median of the pages; WebGL2 is the
Renderer tab's `forceWebGL` in the page's localStorage (the real GPU, not SwiftShader), checked
against the backend the page rendered on. Suites: `world` and `behind` at 0, 100, 1,000, 2,000 and
10,000 texts (each against its count 0), `setText` (100 of 1,000), `followers` (1,000: none, one,
all moving; one follower in a batch with 10,000 static texts, still and moving).

**Measured** (step 3, 2026-11-29; macOS, Chrome, Apple GPU, 1600 × 900, the debug env on a dev
server; GPU frame from the timer queries: compare within a backend, not across, see
`docs/issues/i120_gpu-timer-webgpu-frame-sum.md`):

| Case                                 | WebGPU GPU | vs 0  | WebGL2 GPU | vs 0  | Text sync (bench / full clock) |
| ------------------------------------ | ---------: | ----: | ---------: | ----: | -----------------------------: |
| 0 texts (the scene's own)            |       1.19 |       |       8.03 |       |                           0.03 |
| 100 world texts                      |       1.30 | +0.11 |       8.31 | +0.28 |                           0.03 |
| 1,000                                |       1.37 | +0.17 |       8.94 | +0.90 |                           0.04 |
| 2,000                                |       2.03 | +0.84 |       9.97 | +1.94 |                           0.03 |
| 10,000                               |       5.75 | +4.56 |      13.11 | +5.08 |                           0.01 |
| 2,000 behind the camera              |       5.39 | +1.81 |       8.55 | +0.19 |                           0.03 |
| 10,000 behind the camera             |       6.88 | +3.30 |      10.87 | +2.51 |                           0.01 |
| `setText` on 100 of 1,000 a frame    |       1.91 |       |       8.91 |       |                    0.48 / 0.11 |
| 1,000 followers, none moving         |       1.73 |       |       8.75 |       |                    1.00 / 0.28 |
| 1,000 followers, all moving          |       1.89 |       |       8.75 |       |                    0.81 / 0.24 |
| 1 follower still + 10,000 static     |       5.24 |       |      12.54 |       |                           0.01 |
| 1 follower moving + 10,000 static    |       5.26 |       |      13.47 |       |                           0.02 |

(ms; one batch, 9 draws in every case; "behind" against its own count 0, 3.58 and 8.36 ms: the sky
fills the view there.) What it says:

- **The CPU figures for light work read about 3× high**: the text sync is 0.03 ms with no text
  and 0.01 ms with 10,000 (frames with more GPU work keep the CPU's clock up), and the same
  follower case measured 1.00 ms in the bench and 0.28 ms under a CPU profile (its 50 µs sampling
  keeps the core busy). So "full clock" is the profiled figure, "bench" what a light page gets.
  The render submit grows with the GPU's load (0.88 → 2.18 ms at 10,000 static texts): the CPU
  waiting on the GPU, not an upload.
- **`setText`:** 100 relayouts of 12 glyphs a frame are 0.11 ms (the layout 0.05, line breaking
  0.02, the glyph copy 0.02); the 100 calls themselves 0.03 ms (they only mark the texts).
- **The follower pass (audit item 1):** 0.24-0.28 ms per 1,000 followers at full clock, moving
  or not (0.8-1.1 ms in the bench): the matrix work (`updateWorldMatrix(true, false)` and the two
  multiplies) about 0.12 of it, the target's lookup, the row's compare and the loop the rest. 0.075 ms of it is three's
  matrix maths alone (Node, the same calls).
- **The whole-table upload (audit item 2):** one moving follower in a 10,000-text batch uploads
  the 1 MiB table every frame: no measurable change on WebGPU (CPU or GPU), +0.9 ms GPU on WebGL2
  (13.47 against 12.54 ms, each page higher). In a 1,000-text batch (64 KiB) it's within the noise
  on both.
- **Off-screen texts cost real GPU time (D4):** 10,000 texts behind the camera cost 3.3 ms
  (WebGPU) and 2.5 ms (WebGL2), against 4.6 and 5.1 in view: the glyph quads' vertex work (a
  12-glyph text is 16 instances, its range's room four zero-size quads; each vertex reads four
  table texels) is most of a text's cost, and a frustum-culled text pays it. At 2,000 the direct
  figures are within the pages' noise (± 0.9 ms between pages of one case); the 10,000 cases'
  linear share is 0.5-0.7 ms.

**Decisions** (with the user, 2026-11-29):

- **D4's culling: spatial batches, built in step 4.** The rule is met (2,000 texts off screen cost
  more than 0.3 ms GPU), but not as D4 sketched it: a `visible` flag in the table hides a text the
  way opacity 0 does, its vertices still running (they collapse in the vertex shader), so it saves
  nothing. A saving takes the off-screen glyphs out of the draw, which three's own frustum culling
  does per mesh. Not chosen: a CPU pass compacting the visible texts' glyphs to the front of the
  buffers (one draw, but a glyph re-upload whenever the camera turns enough).
- **The `DYNAMIC` bit: part of the spatial batches**, not a bit of its own (its only measured cost,
  0.9 ms GPU on WebGL2 with a mover in a 10,000-text batch): the texts that can't keep a cell go to
  a table of their own, so the static cells' tables stay clean.
- **The follower pass: no skip now.** 0.28 ms per 1,000 is small, and no "unchanged" signal is safe
  for every target (an `OBJECT3D` attachment, a moved parent, a pose written to the Object3D
  directly; `OBJECT3D._lastVersion` counts only the transform store's copies). p394's labels, where
  hundreds of followers are normal, measure it again.
- **Audit items (3) and (4):** not measured (one world; an equal value's queue entry writes
  nothing).

**Step 4, the spatial batches (the design):**

- **Two levels.** A **table** (`TextBatchTable`, new: the `TextTable`, the `TextNodeMaterial` and
  a count of its batches) per font data, variant, depth test, render order and **dynamic** flag;
  a **batch** (`TextBatch`: the glyph buffers, the compaction, the mesh with the table's material)
  per table and **cell**. Every cell of a key shares one table and one material (one graph and its
  node build, not one per cell; three keys its pipelines by the material and the geometry's layout),
  so the 2^16 texts are per table, across its cells. A table goes with its last batch.
- **Which texts are celled:** a `WORLD` attachment with `WORLD` sizing, keyed by its position's
  cell on x and z (`TEXT_CELL_SIZE`, 32 m; y is in the sphere, not the key). **Dynamic** (one
  uncelled batch per table, `frustumCulled: false` as today): an `ENTITY` or `OBJECT3D` attachment
  (a text entity included: its row follows a target that moves) and every `SCREEN` text (its world
  size grows with its distance: no fixed bound).
- **A celled batch's bound:** each slot keeps its text's world sphere (its row's translation, and
  its box's farthest corner from the origin × its largest scale: any orientation, billboards
  included), compared on each row write; a change, a text added or removed marks the batch, and its
  flush rebuilds the union into its geometry's `boundingSphere` (the mesh is untransformed at the
  origin) with `frustumCulled: true`. O(texts in the cell) per marked cell per frame: a text moved
  every frame (the showcase's swinging one) pays its cell's count.
- **Moves:** the cell is computed when a text's row or batch is dirty (attach, `setLocalTransform`,
  a sizing change), compared as integers with its batch's (a string key is built only on a change:
  no allocation for a text moving inside its cell); a different cell or table moves the text
  (its relayout and row write, as a batch change does now).
- **Debugging:** the Text tab's Batches pane names each batch's cell (or "dynamic") and its table.
- **Measured again** with the bench's `world`, `behind` and `followers` suites: the `behind` cases
  should cost about nothing, and the moving follower beside 10,000 static texts no WebGL2 upload.

As built (step 4, 2026-11-29): **the spatial batches**, as designed above.

- **Files:** `TextBatchTable.ts` (new: `TextBatchTable`, the table, the material and its batches
  by cell key; a lazy module, its 0 `modules` budget in `sbp.config.ts` beside the renderer's);
  `TextBatch.ts` takes a table and a cell key (`new TextBatch(table, cellKey)`, which registers it
  in the table's map; `dispose()` frees the table with its last batch), its `font`, `variant`,
  `depthTest`, `renderOrder` and `table` getters reading the table's; `TEXT_CELL_SIZE` (32),
  `TEXT_DYNAMIC_CELL` (-1), `getTextCellKey(x, z)` (two 21-bit cell indices packed in a number,
  clamped at ±2^20 cells, a NaN position in cell 0) and `getTextCell(key)` there.
- **The bound:** `TextBatchSlot`'s `sphereX`…`sphereRadius` (NaN until set; a dynamic batch's
  never set), written by `setSphere` only on a change; the system's `updateSphere` after a layout
  or row write of a static text: the row's translation, and `√(x² + y²)` of the box's farthest
  corner plus 0.25 em (a quad's reach past the advances: the tile's range and padding) × the
  matrix' largest scale. The batch's flush rebuilds the union (the spheres' box, then the largest
  reach from its centre) into its geometry's `boundingSphere`, set once in the constructor (radius
  -1 while empty) so three never computes it from the template quad; a text's first range, a
  removal and a sphere change mark it.
- **The lookup:** the table again only on a batch flag, a new slot or a dynamic change (its key
  string then: `variant|depth|order|d or s`); the cell on every row or batch flag, as a number
  (`getTextCellKey(position.x, position.z)`: a colour change or a move in the cell allocates
  nothing). A text crossing into another cell moves batch (relayout and row write); the empty
  cell goes after a whole empty frame, the table with its last batch.
- **The Text tab:** a batch's row has a badge, `cell x, z` or `dynamic`, and its table's texts and
  batches in its tooltip; its id is the table's key and the cell.
- **Tests:** `TextBatch.test.ts` (the cell keys, a dispose freeing the table with the last batch,
  rows from the shared table, a cell's bound kept and emptied, none for a dynamic batch),
  `TextSystem.test.ts` (static texts in cells sharing a table and material, followers and
  `SCREEN` texts in the dynamic one; a cell's bound from positions, boxes and scale; a move inside
  a cell and across its edge, then attached; a moving follower leaving the static table
  unmarked). 5,236 tests pass.
- **Measured again** (the bench's `world`, `behind` and `followers` suites; the machine on battery
  at 15 %, so this run's CPU and in-view figures aren't comparable with the table above, only its
  cases with each other): **10,000 texts behind the camera +0.19 ms (WebGPU) and −0.03 ms
  (WebGL2)**, against +3.30 and +2.51 before, every `behind` count within the noise of its 0; the
  moving follower beside 10,000 static texts +0.18 ms on WebGL2 against +0.9 before (its row in
  the dynamic table). In view the station's grid spans two cells: 2 draws, not 1. The follower
  pass under a CPU profile: 0.33 ms per 1,000 (0.28 before: noise; its path is unchanged).
- **Seen** (WebGPU, the scene's overview and grazing views): every station draws, the ground line
  out to the horizon. `yarn verify:scenes --only textShowcase --config quick`: six of the nine
  snapshots differ from the local baselines, **at HEAD without step 4 too** (the same figures:
  the overview's mean 13.42 both runs), and step 4's snapshots against HEAD's are within 0.008
  levels, no pixel over the tolerance: the baselines are Phase 2 section 3's (2026-11-28 22:48),
  older than Phase 3's overview camera and larger ground, and still need recording (`--update`,
  both backends; the `json` variant is new).
- **SBP** (`yarn sbp`): every budget within; `_engine/features/text` 2.6 kB in the first download
  (unchanged), `TextSystem.js` 6.9 kB lazy (6.0 after Phase 4), `textShowcase.js` 3.5 kB (2.5: step
  1's station; its probe is a `_dbg__` module).

### Phase 6: The Hub and the docs — done

1. `features/text/CLAUDE.md` (its `##` sections: the API, layout, batches and the table, the
   graph, disposal, debugging) and its line in the root map.
2. The Hub's Text feature page (`hub/pages/features/text/`, `aek:covers` naming those sections),
   the API's `@example`s, the snippets from the showcase's `#region`s.
3. `readme.md` (Features: text), the root `CLAUDE.md`'s Bootstrap flow feature list.

As built (2026-11-29):

- **`features/text/CLAUDE.md`:** seven new `##` sections, `Texts`, `Scene texts`, `Text layout`,
  `Text batches`, `The text graph`, `Text disposal`, `Text debugging` (names with "text" in them:
  `aek:covers` matches a section name across every CLAUDE.md, so a bare "Layout" could collide);
  the old "The feature" bullet trimmed to the fonts' part. The root map's line lists them.
- **The Hub's Text page:** `aek:covers` names all nine sections; the intro leads with the texts
  and has a `::: scene textShowcase` panel; the guide's new sections (Drawing text, Sizing and
  orientation, Layout, Following an entity, Texts in a scene JSON, How texts are drawn, Scene
  changes, Debugging) come before the fonts' (sizes through `{{sbp:…}}`). Its Hub image,
  `textShowcase.hub.png`, is saved from the scene's Hub tab (`textShowcase` is in
  `_dbg__exampleHub.ts`' `OTHER_HUB_SCENES` now).
- **Snippets:** four `#region`s in `textShowcaseStations.ts` (`text-sizing`, `text-wrapping`,
  `text-attached`, `text-entity-counter`); the scene JSON example is written in the guide (a JSON
  file has no regions).
- **JSDoc:** `@example`s on `getText`, `getTextForEntity` and the `TextObject` class; `TEXT_BLENDS`
  / `TextBlend` corrected (`AUTO` is `BLEND`), `releaseTextEntity`'s comment names `TextInstall.ts`.
- **The handbook** (`text-fonts.md`): its two "next plans" notes updated, its opening points to
  the Hub page for the API.
- **`readme.md`:** the engine's Fonts entry became **Text** (texts and fonts), fonts in the JSON
  types, the Text tab, text edit windows and saved JSON texts in the debug suite, the fonts guide
  in Documentation. The root `CLAUDE.md`'s Bootstrap flow says what `text()` draws.

### Phase 7: Versions and done — done

Shares the `p390-text` branch's bump (engine minor, app minor). `CHANGELOG.md`; mark the plan done.

As built (2026-11-29):

- **No version bumped:** the epic's Branches and PRs bumps the engine, toolkit and app minors once,
  in the `p390-text` PR into `main` (after p394, or p395 if its spike is a go and it's built by
  then), as p391 left it. `yarn checkVersions --against main` fails on the branch until then.
- **The `CHANGELOG.md` entry is the branch's**, now `## 2026-11-29 — p390-text (p391 Phases 1-6,
  p392 Phases 1-7)`: the summary has the texts, the Engine renderer bullet the spatial batches and
  their measured effect, the App section the measurement station, the Project section the bench,
  the Hub page's texts and the CLAUDE.md sections. Its part headings stay unnumbered.
- **Marked done:** `_DONE_p392_text-feature-msdf-renderer.md`; the epic's and p391's `Blocks` name
  it, p393's and p395's `Blocked by` (only this plan) are gone, p397's names only p396 and has this
  plan in its `Related` (the MTSDF node and the layout it reuses). No `CLAUDE.md` file, Hub page
  or code comment named the file.
- **Carried to the PR** (the epic's Before the PR): `yarn verify:baselines --update`; the scene
  runner's `textShowcase` baselines on both backends (`yarn verify:scenes --only textShowcase
  --update` and `--webgl`: the overview and the `json` variant need recording, Phase 5 step 4);
  and p391's D5 end-to-end check, which scene texts now make possible (`yarn build` failing on a
  stale `collectFromScenes` font a shipped scene's `texts` write, passing after `yarn assets`).

## Verification

`yarn test`; `yarn verify:scenes --only textShowcase` (WebGPU and `--webgl`), its baseline;
`yarn sbp`; `yarn verify:baselines`; Phase 5's table.

## Non-goals

Rich text, text on a path, vertical text, RTL and shaping (the epic's Risks 3), text editing.
