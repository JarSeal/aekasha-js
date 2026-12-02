Status: implemented (Phases 1-5)
Category: Text, Debugger
Epic: _DONE_p390_text-rendering-and-text-decals.md
Blocks: _DONE_p399_text-showcase-scene-and-hub.md
Related: `src/_engine/ui/CLAUDE.md`'s Game UI (the world anchors: `ui/game/anchors/WorldAnchorLayer.ts`, `AnchorProjection.ts`; `toolkit/ecs/effects/WorldAnchorSync.ts`), `src/_engine/features/lines/CLAUDE.md` (leader lines, the per-frame refill pattern debug text copies), `src/_engine/debug/CLAUDE.md` (the debug overlays that get labels)

# Labels, Screen Text and Debug Text — Plan

Three uses of p392's texts that each need a little more than a text: **labels** over things in the
world, **screen text** that spawns and dies fast (damage numbers, pickups, nameplates), and
**debug text** drawn every frame by debug code. Plus the guide for when HTML world anchors are the
better label (the epic's D7).

## Design

### D1. Labels (`createLabel`, `createLabelEntity`)

A label is a text with preset defaults and two extras:

```ts
const label = createLabel({
  text: 'Supply crate',
  font: 'plexSans',
  target: crateId,                 // follows an entity (attach), or `position`
  offset: [0, 1.1, 0],             // metres, in world space above the target
  size: 14,                        // CSS px: labels default to SCREEN sizing, BILLBOARD
  plate: { color: '#000000aa', padding: [6, 3], radius: 4 }, // optional background
  occlusion: 'DEPTH',              // 'NONE' (always on top) | 'DEPTH'
  fade: { near: 2, far: 40 },      // opacity by distance (metres)
  leader: true,                    // a line from the plate to the target (needs lines())
});
```

- **The plate** is an SDF rounded rectangle in the same batch's graph (a variant bit: one extra
  quad per label, its distance computed analytically, no atlas), so a label is one draw with its
  text.
- **Distance fade** is in the vertex stage from the camera distance (a variant bit; the near / far
  in the row).
- **Leader lines** come from `lines()` when installed (one shared `FAT` line, refilled when a
  leader's ends move); without it `leader` is ignored with one log line.
- **Decluttering** (moving overlapping labels apart) is a non-goal (the epic's).

### D2. Screen text pools (`createTextPool`)

For text that appears and disappears many times a second:

```ts
const damage = createTextPool({ font: 'digitsDisplay', capacity: 64, size: 22, effects: { outline: { width: 0.2, color: '#000' } } });
damage.spawn({ text: '-42', position: hit, color: '#ff4040', rise: 1.2, lifetime: 900 });
```

- A pool is one batch with a fixed capacity: a spawn takes a free slot or the oldest (FIFO), writes
  its glyphs and row, and never allocates (the string's glyphs written straight from the code
  points; numbers formatted into a reused buffer by `spawnNumber(value, opts)`).
- The motion (`rise`, `drift`, `scale` over its life, the fade out) is in the vertex stage from the
  spawn time and the feature's time uniform: the CPU writes once per spawn.
- A pool is not an entity; it's disposed with its scene unless `persistent`.

### D3. Nameplates

A recipe, not an API: a label on a character with `orientation: 'BILLBOARD_Y'`, `SCREEN` sizing
with a `maxScale`, the distance fade, and a resource bar from the UI kit's world anchors when it
needs to be interactive. The Hub's guide shows it; the showcase has one per character.

### D4. Debug text (`drawDebugText`)

Immediate mode, for debug code only:

```ts
// in a _dbg__ module, every frame
drawDebugText(position, `v=${speed.toFixed(1)}`, { color: '#0f0', size: 12, onTop: true });
```

- `debug/_dbg__DebugText.ts` keeps one pool-like batch per frame (`FIXED` growth, capacity 4,096
  glyphs, the overflow dropped with one warning), cleared at `MAIN`'s start and drawn after
  `LATE_MAIN`, `plexMono`, `SCREEN` sizing, on top, an outline for contrast.
- Loaded through the debug loader like every `_dbg__` module, so a production build has none of
  it (`yarn verify:baselines`' debug check). Without `text()` installed it's a no-op with one log
  line, like the lines-based overlays.
- **First users:** an "Entity names" overlay toggle in the debugger (each entity's `APP_ID` or id
  at its position, the visible ones within a radius), the physics bodies' names and sleep states,
  the spatial cells' counts. Each a checkbox in its own tab, off by default.

### D5. HTML or MSDF: the guide

| Pick HTML world anchors when… | Pick MSDF labels when… |
|---|---|
| It's interactive (buttons, focus, hover) | It's only read |
| Screen readers must read it | It must hide behind walls (`occlusion: 'DEPTH'`) |
| It needs rich layout (icons, bars, mixed styles) | It must be in snapshots, PostFX or a viewport |
| A handful at a time | Dozens to thousands at once |
| It's a HUD element | It lives in the world (signs, damage numbers) |

Written on the Text page and in `ui/CLAUDE.md`'s world anchors note (a line pointing at it).

## Phases

### Phase 1: Labels — done

D1: `Label.ts`, the plate and fade variant bits, leaders; tests; the showcase's labels station
(labels on a static crate, a moving platform and a falling physics box, with offsets; occluded and
on-top side by side).

Steps (2026-11-29):

1. The plate and the distance fade on any text, no label yet: `TextPlate` and `TextDistanceFade`
   (`TextTypes.ts`), `plate` and `distanceFade` in `TextProps`, `setPlate` and `setDistanceFade` on
   the handle, their state beside the effects' (`TextEffectState.ts`), their variant bits and row
   values (`TextVariants.ts`, `TextEffectLayout.ts`); the layout's anchor on the plated box and the
   plate as the text's first instance (`TextObjectLayout.ts`); the graph: the plate's rounded
   rectangle in the fragment stage, the distance fade in the vertex stage; the culling sphere grown
   by the padding. Tests. Seen on WebGPU and WebGL2 (a scratchpad harness).
2. Labels: `Label.ts`, `createLabel` and `createLabelEntity` (the label's defaults, `target` or
   `position`, `offset`, `occlusion`, `fade`, `plate`), and the attachment that follows a target's
   position only (`TextAttachment`'s `follow`). Tests.
3. Leader lines: one shared `FAT` line from `lines()`, loaded with the first leader, refilled when
   an end moved; without `lines()` ignored with one log line. Tests.
4. `textShowcase`'s Labels station: a static crate, a moving platform and a falling physics box,
   occluded and on-top side by side, with leaders; its scene runner variant; seen on both
   backends; `yarn sbp`.

Decisions (2026-11-29, before step 1; where the design was open or the sketch disagreed with the
code's rules):

- **The plate and the distance fade are a text's parts, not a label's**: `plate` and
  `distanceFade` in `TextProps` (any text can have a plate or fade with distance; a label is a
  preset that sets them), each a variant bit (bits 10 and 11, after the effects') with its values
  in the row, as p393's effects: zero cost when off, texts with the same set share a draw, a value
  is a row write, turning one on or off moves the text's batch. Not in `TEXT_EFFECTS` (its six are
  the effects the Hub, the bench's `all` and `setEffect` name): their own setters, `setPlate(value
  | null)` and `setDistanceFade(value | null)`. Internally the effects' machinery is shared (the
  state, the layout, the packing iterate the effects and the two parts).
- **The plate's units are em** (the effects' rule: it scales with the text in both sizings), not
  the sketch's pixels: `padding` `{ x, y }` (default `{ x: 0.4, y: 0.2 }`: the sketch's `[6, 3]` px
  at 14 px) or one number for both, `radius` (default 0.25, at most half the plate's shorter side),
  `color` (default `'#000000'`) and `opacity` (default 0.8, see step 1's As built; a `THREE.Color`
  has no alpha, as the shadow's). The plate is the text's box (its lines' advances, ascender to descender) grown by the
  padding.
- **The anchor is the plate's box** when a text has one, so `BOTTOM_CENTER` puts the plate's
  bottom edge at the origin (where a leader ends, step 3) and `MIDDLE_CENTER` is unchanged. The
  text's `bounds` stay its own box (shifted by the padding); a padding change is a relayout, the
  colour, opacity and radius a row write.
- **The plate is the text's first instance in its glyph range**, written before its glyphs, so
  it's one draw with its text and its glyphs (and their effects' layers) blend over it in
  instance order. Its quad's atlas tile is a marker (`u` −1: no glyph's); the fragment stage
  computes the rounded rectangle's distance analytically in the planes' unit (from the quad's
  place, a flat varying with its half size and radius), its edge a screen pixel wide (`fwidth`, out
  of any branch). A glyph quad of a plated variant samples the atlas as before; the plate quad's
  sample is discarded by a `select`.
- **The distance fade:** opacity 1 up to `near` metres from the camera, 0 at `far` (smoothstep), by
  the text's origin (the row's translation), in the vertex stage into the colour varying's
  opacity; a text faded to 0 collapses its quads like a hidden one. `near` ≥ 0 and `far` > `near`,
  else warned and the last kept (defaults: `near` 10, `far` 40).
- **`minScale` / `maxScale` (D3's nameplates) aren't Phase 1's:** a `SCREEN` text's world size
  clamp is the nameplate recipe's (Phase 4), and nothing in D1 needs it. Phase 2 or 4 adds it
  (recorded there when it's planned).
- **Step 2's API (proposed, reviewed after step 1):** `createLabel(props)` returns the
  `TextObject` (a label is a text: every setter works; no `LabelObject`), its props `TextProps`
  without `attach` plus `target` (an entity id) or `position`, `offset` (metres, world space),
  `occlusion` (`'DEPTH'` the default: `depthTest`; `'NONE'`: none), `fade` (`distanceFade`) and
  `leader`; its defaults `SCREEN`, `BILLBOARD`, `size` 14, `anchor` `BOTTOM_CENTER`, a plate. The
  offset stays in world space on a target that turns (a tumbling box): a new attachment option,
  `follow: 'TRANSFORM' | 'POSITION'` (default `'TRANSFORM'`, as now) on `ENTITY` and `OBJECT3D`,
  `POSITION` taking the target's world position only. `createLabelEntity(props, opts)` is a text
  entity with the label's defaults whose text follows its own Object3D's position with the
  offset: the entity is the point labelled (parent it to what it labels, or move it), the leader
  from it to the plate.

As built (step 1, 2026-11-29; macOS, Chrome, Apple GPU):

- **The types** (`TextTypes.ts`, on `aekasha/text`): `TextPlate`, `TextDistanceFade`;
  `TextProps.plate`, `TextProps.distanceFade`. **The handle:** `setPlate(value | null)` (its
  `@example`), `setDistanceFade(value | null)`, the getters `plate` and `distanceFade` (the options
  as given, merged; `effects` doesn't list them). On or off: `TEXT_DIRTY_BATCH | TEXT_DIRTY_ROW` (the
  batch move lays the text out again); a value: `TEXT_DIRTY_ROW`, with a padding change
  `| TEXT_DIRTY_LAYOUT`.
- **The parts** (`TextVariants.ts`): `TextPartName` (`TextEffectName | 'plate' | 'distanceFade'`),
  `TEXT_PARTS`, `TEXT_EFFECT_BITS` keyed by it (plate `1 << 10`, distance fade `1 << 11`),
  `TEXT_VARIANT_EFFECTS_MASK` all eight, `describeTextVariant`'s `· plate + distanceFade`.
  `TextEffectState`: `partOptions`, `TextParts`, the plate's and fade's values, checks and defaults.
- **The row** (`TextEffectLayout.ts`): `plateColor`, `plateOpacity`, `plateRadius` (em × size),
  `fadeNear`, `fadeFar` (metres); a plate alone 2 texels, a fade alone 1, both 2, all eight 10 (a
  row of 14; the system's scratch has room for 16).
- **The layout** (`TextLayout.ts`): `TextLayoutParams`' `padX`, `padY` (em) move the anchor to the
  plated box's point (`TOP` and `BOTTOM` rows and the columns; `MIDDLE` and `BASELINE` unchanged);
  `prependTextPlate(out, padX, padY)` and `TEXT_PLATE_TILE_U` (−1); `layoutTextObject` calls it
  for a plated text (none without inked glyphs: `''` or spaces draw no plate).
- **The graph:** `TextEffects.ts`' `getTextDistanceFade(reads, origin)` and
  `getTextPlateCoverage(position, shape)`; `TextMaterial.ts` as the decisions say, the quads'
  collapse now on the faded (and plated) opacity, `setupEdgeEffects` returning the composite colour
  instead of assigning it, so the plate's `select` can keep its own.
- **The plate's default opacity is 0.8, not 0.6:** the renderer blends in linear HDR before its
  tone mapping (ACES), so over `textShowcase`'s bright sky a black plate at 0.6 came out paler than
  the sky's grey, the white text on it faint; a plain black text at 0.5 (no plate, as before p394)
  is just as faint there, so it's the renderer's, not the plate's. At 0.8 it's still pale over that
  sky; over the walls and at 1 it's right. Recorded in `features/text/CLAUDE.md` as a trap. The
  label's preset (step 2) is where to choose more (open: see the step's review).
- **Seen** (a scratchpad harness on `textShowcase`'s Glow and shadow view: `SCREEN` billboards at
  5, 15, 25 and 35 m fading from 10 to 30 m, a `BOTTOM_CENTER` plate on a marker, radius 0, a pill
  (radius past half the height), two lines, an outline and a shadow over a plate, a `PLANE` world
  sign, a depth-tested and an on-top label): WebGPU and WebGL2 (the real GPU, `navigator.gpu`
  hidden) alike; the plate's bottom edge on its marker, the corners smooth, the 25 and 35 m labels
  gone, the 15 m one part-way; no console error or warning.
- **Tests:** `TextLayout.test.ts` (2: the anchor on the plated box; `prependTextPlate`, its growth
  and none without glyphs), `Texts.test.ts` (2: the props, setters' bits, padding as one number,
  invalid values, off and the defaults again; `layoutTextObject` with a plate),
  `TextSystem.test.ts` (1 new, 1 extended: the plate's table, its quad first and values in the row,
  a padding relayout, an empty string without a plate; the sphere grown by the padding),
  `TextBatch.test.ts` (1: the plate's coverage and the fade build from their reads; the 256 sets'
  materials), `TextEffectLayout.test.ts` (the eight bits, the parts' layouts, their packing).
  `yarn test`: 5,277 pass; `tsc` (both), lint and the docs ratchet clean. `yarn sbp` not run
  (step 4's).

As built (step 2, 2026-11-29; macOS, Chrome, Apple GPU; the API as proposed, approved):

- **`follow`** (`TextTypes.ts`' `TextFollow`, `'TRANSFORM' | 'POSITION'`, on the `ENTITY` and
  `OBJECT3D` attachments, kept in `ResolvedTextAttachment`): `composeAttachedTextMatrix(target,
  follow, local, out)` (`TextObject.ts`, `@internal`), used by the system's `writeRow` and the box
  overlay (`_dbg__TextBoxes.ts`), so both draw a `POSITION` follower where its batch does.
- **`Label.ts`** (on `aekasha/text`): `createLabel`, `createLabelEntity`, `LABEL_OCCLUSIONS`,
  `LabelOcclusion`, `LabelProps`, `LabelEntityProps` (and `TextFollow`). `createLabel` returns the
  `TextObject`; `target` is an entity id (with `world`) or any Object3D (not in the sketch: a bone,
  a camera); a target ignores `position` with a warning; without one the text sits at `position +
  offset` in world space. Defaults: `SCREEN`, 14 px (a `WORLD` label keeps a text's 1 m), `BILLBOARD`,
  `BOTTOM_CENTER`, `plate: {}` (the plate's defaults: black at 0.8; `null` none), `occlusion`
  `'DEPTH'`, no fade; `renderOrder` stays 0 (an on-top label can need a higher one to draw after
  other transparent objects: the app's).
- **A label doesn't live with its target:** binding it would put a `TEXT` component on the target
  (one text an entity: a crate couldn't carry a label and a text entity of its own), so it follows
  only; when the entity goes it hides, warned in debug (the existing gone-target warning, naming
  `bindTextToEntity`). Its JSDoc says so.
- **`createLabelEntity`:** `Texts.ts`' `createTextEntity` body became `createTextEntityWith(props,
  opts, caller, place?)` (`@internal`; `place` the text's own position on the object and its
  `follow`), `createTextEntity` its one-line caller.
- **Seen** (a scratchpad harness on `textShowcase`: a label on a turned, 1.5× scaled box beside a
  `TRANSFORM` text on another, and a label entity over a marker): WebGPU and WebGL2 alike; the
  `POSITION` label upright above its box at 14 px, the `TRANSFORM` one 1.5× and its offset turned,
  the entity's 1.5 m over its marker; no console error or warning.
- **Tests:** `Label.test.ts` (new, 5: the defaults, the options, a target entity and its world-axes
  offset on a tumbling target, a target Object3D, `createLabelEntity`), `TextSystem.test.ts` (1:
  `follow: 'POSITION'` against `TRANSFORM` on a turned, scaled parent). `yarn test`: 5,283 pass;
  `tsc` (both), lint and the docs ratchet clean.

As built (step 3, 2026-11-29; macOS, Chrome, Apple GPU):

- **`LabelLeaders.ts`** (on `aekasha/text`): `setLabelLeader(label, enabled)`, `hasLabelLeader`,
  `setLabelLeaderStyle` (`LabelLeaderStyle`: `color` white, `opacity` 0.85, `width` 1.5 px,
  `depthTest` true: one line, so one style for every leader; not in the plan), and `leader` in
  `LabelProps` / `LabelEntityProps`. `setLabelLeader` takes any attached text (its leader starts
  at its target) or a world label (`createLabel` keeps its point); a world text that isn't a label
  is warned and gets none.
- **The line:** one persistent `FAT` line, `TEXT_LABEL_LEADERS`, not frustum culled (its leaders
  are anywhere), made after `import('../lines/Lines')` with the first leader: with `lines()`
  installed that module is in the first download already, so the `import()` costs nothing; without
  it `isLinesInstalledFor('label leaders')` logs once, the leaders are off and none is kept.
- **The refill:** the texts' system got a frame hook (`TextRegistry.ts`' `setTextFrameHook`, run
  after the followers' rows, so the targets' world matrices are this frame's; once per world a
  frame, the compare making the second a no-op). Each leader's ends go through `Math.fround`
  before the compare (a `Float32Array` against doubles would see a change every frame); the line is
  refilled only when an end changed or a leader came or went, and hidden when empty. A leader
  isn't drawn while its label is hidden, empty or its target gone, or **past its distance fade's
  midpoint** (one line, one opacity: it can't fade with its label).
- **The shared target lookup:** `TextObject.ts`' `getTextAttachmentTarget` and `getTextFollow`
  (`@internal`) replaced the system's and the box overlay's copies.
- **Seen** (the harness: a label with a leader on a tumbling, moving box, a label entity's leader
  to its marker, an on-top label's, the style set to 2 px yellow): WebGPU and WebGL2 alike, each
  leader from its point to the plate's bottom edge, following the box; no console error or warning.
- **Tests:** `LabelLeaders.test.ts` (new, 5: a target's leader and its refills only on a move, a
  hidden label, a disposed one; a world label's point, off, a world text refused; the fade's
  midpoint and an empty label; without `lines()`; the style before and after the line). `yarn
  test`: 5,288 pass; `tsc` (both), lint and the docs ratchet clean.

As built (step 4, 2026-11-29; macOS, Chrome, Apple GPU):

- **The station** (`textShowcaseLabels.ts`, its own module: `textShowcaseStations.ts` is at 659
  lines; `createLabelsStationAsync`, sharing the stations' `createTextShowcaseBox` and
  `TEXT_SHOWCASE_COLORS`, now exported): `labels` at x 91, the tenth station. A crate (`Crate`, a
  distance fade from 15 to 30 m), the toolkit's moving platform (`createMovingPlatform`, a
  kinematic body running toward the camera and away, 3 s a leg: its label keeps its 14 px as it
  goes) and a dynamic box on a plinth, dropped again every 4 s by the step system
  (`setTranslation`, `setRotation`, `setLinvel`, `setAngvel` at the cycle's start, in
  `APP_PHYSICS_STEP`), each labelled with a leader. Behind a wall, two posts labelled `Behind` at
  the same height, `occlusion` `DEPTH` beside `NONE`, the wall's face naming each: from the
  station's camera the wall's top cuts the depth-tested label, the other is drawn over it. The
  occlusion pair are world labels (`position`, no target), so the station shows both forms. The
  labels' texts are short: the scene runner's WebGPU snapshots draw `SCREEN` sizes twice as large
  (below), where the longer ones overlapped.
- **The scene's first physics bodies** (the plinth, the box and the platform), made last, so the
  other stations' order is unchanged; the scene function awaits them. The probe hash, the empty
  one (`811c9dc5`) before, is now `50e01f81`, the same on WebGPU and WebGL2 and from run to run.
- **The frozen step** (120) is 35 steps into a drop from 2.8 m (`DROP.startSteps`): the box
  tumbling, its label and leader above it, the label below the horizon. Higher, over the bright
  sky, the plate read pale (step 1's trap: the blend is before the tone mapping).
- **The scene runner:** the `labels` variant in `scenes.config.ts`. Its other variants' snapshot
  diffs are against baselines older than p393 (`f7ec77c3`), or (Fades) the Labels board now at
  the frame's edge; `json` has no baseline at all. Record them all (`--update`) when the branch's
  text work is reviewed.
- **Found, not fixed:** in the scene runner's WebGPU runs `SCREEN` texts are drawn twice as large
  as in its WebGL2 runs (the Sizing station's too, so not this step's; the driver's 1024 × 576
  WebGPU shot has them at the right size). To look into before the baselines are recorded (an
  issue file, or Phase 4).
- **Seen** (the skill's driver on WebGPU; the scene runner on both backends, quick config): no
  console error or warning. `yarn test`: 5,288 pass; `tsc`, lint clean. `yarn sbp`: every budget
  within (the text group 2.6 KiB of its 4; the station is in the scene's lazy chunk).

### Phase 2: Screen text pools — done

D2: `TextPool.ts`, `spawnNumber`; an allocation check with the `perf-auditor` agent; the showcase's
damage numbers on a target dummy (a click or a timer hits it).

Steps (2026-11-29):

1. The graph's motion part and the layout from code points: a `motion` part (variant bit 12,
   after the distance fade; in `TEXT_PARTS` and the row layout: its start, lifetime, rise, drift,
   scale from and to, fade out: 7 scalars, 2 texels), its vertex stage (`TextEffects.ts`: the
   life's progress, the offset and scale eased out, the fade out's factor; quads before the start
   or past the lifetime collapsed, as a hidden text's); `layoutTextCodePoints` (the layout from a
   code point buffer, `decode` split so `layoutText` stays as it is); `formatTextNumber`, pure (a
   number's code points into a buffer). Tests.
2. The pool: `TextPool.ts` (on `aekasha/text`: `createTextPool`, the `TextPool` handle, `spawn`,
   `spawnNumber`, `setEffect`, `dispose`, `liveCount`, its types) and `TextPoolRenderer.ts` (the
   renderer's chunk: its table and one batch of fixed slots, the drain laying out the spawned
   slots); `TextBatch`'s fixed slots; the system's call; the scene exit's disposal and the atlas
   retag of the pools' fonts. Tests. Seen on WebGPU and WebGL2 (a scratchpad harness).
3. The allocation check (the `perf-auditor` agent) over the spawn and the drain; its fixes.
4. `textShowcase`'s Screen text station: a target dummy hit on a timer from the step system, a
   "Hit" button in the scene's tab, its scene runner variant; seen on both backends; `yarn sbp`.

Decisions (2026-11-29, before step 1; approved):

- **A pool is its own table and one uncelled batch of fixed slots:** `capacity` spawns of
  `maxGlyphs` quads each (default 8; a longer spawn cut, warned once in the debug env), slot *i*
  row *i*, ranges that never move or compact, no `TextObject` per spawn. No table shared with
  texts (its variant has the motion bit; its rows' values are per spawn).
- **A spawn records, the renderer lays out:** `spawn` writes the slot's record into the handle's
  typed arrays (and the string's reference) and marks the slot; the texts' system lays the marked
  slots out once a frame. So `TextPool.ts` imports no layout, nothing of the lazy chunk (a 0
  `modules` budget for `TextPoolRenderer.ts` in `sbp.config.ts`). `createTextPool` starts the
  renderer's load; spawns before it's in are kept and drawn once it is (the newest `capacity`).
  It throws as `createText` does without `text()` or with a font not loaded.
- **The slot:** an expired one, else the oldest spawn (one scan of `capacity`).
- **The timing is the fades':** a spawn starts at the system's first frame drawing it, on the
  effects' clock (`textTimeUniform`): it follows the play speed and a pause, and replays the same
  on a step clock. The expiry is the GPU's (no CPU work per spawn per frame); the CPU's one compare
  hides the mesh once the last spawn has ended.
- **Motion in em in the text's plane** (the effects' rule, not the sketch's metres): `rise` up,
  `drift` right (signed; a random spread is the caller's), eased out as the fades; `scale: { from,
  to }` over the whole life, eased out (1.6 → 1 pops); `fadeOut` the life's last part in ms
  (default `min(300, lifetime)`); `lifetime` 1000 ms by default. **Reduced motion:** the kit's
  motion factor scales `rise`, `drift`, the scale's change and `fadeOut`; the lifetime stays.
- **A spawn's own:** `text` (or the number), `position` (a world point: following a target is a
  label's), `color`, `opacity`, `rise`, `drift`, `scale`, `lifetime`, `fadeOut`. **The pool's:**
  `font`, `size`, `sizing` (default `SCREEN`, 16 px), `orientation` (`BILLBOARD`), `anchor`
  (`MIDDLE_CENTER`), `letterSpacing`, `effects` (one set of values for every spawn; all six, the
  gradient on each spawn's box), `depthTest` (default **false**: a number spawned at a hit point
  on a surface would be half cut by it), `renderOrder`, `blend`, `persistent`, `capacity`,
  `maxGlyphs`, and the spawns' defaults (`color`, `rise`, `drift`, `scale`, `lifetime`,
  `fadeOut`), so `spawnNumber(-42, { position })` is the call. No plate and no distance fade (a
  label's).
- **No allocation in a spawn:** a colour as a number or a `THREE.Color`; a CSS string parsed once
  and cached (64 entries).
- **`spawnNumber(value, opts)`:** `decimals` (0, rounded), `sign` (`'NEGATIVE'` default,
  `'ALWAYS'` adds `+`; 0 has none), `prefix` and `suffix` (strings, their code points copied),
  formatted into the pool's code point buffer when the slot is laid out (in `digitsDisplay`'s
  `DIGITS`); NaN or an infinity isn't spawned, warned once.
- **`minScale` / `maxScale` aren't Phase 2's:** nothing in a pool needs them; Phase 4's nameplate
  recipe.
- **The scene runner's WebGPU `SCREEN` size** (Phase 1 step 4's found, not fixed) stays open: not
  this phase's.
- **The station:** Screen text at x 104, the eleventh: a dummy hit every 0.5 s by the step, the
  damage from `getRandomStream('textShowcase:hits')`, every fourth a crit (yellow, a bigger pop and
  rise), some heals (green, `sign: 'ALWAYS'`), some misses (`MISS` from a second pool in
  `plexSansDisplay`); its frozen step shows several spawns at different ages.

As built (step 1, 2026-11-29):

- **The part** (`TextVariants.ts`): `TextGraphPartName` (`TextPartName | 'motion'`: a text's
  parts stay `TextPartName`, which `TextEffectState` keys by), `TEXT_EFFECT_BITS.motion`
  (`1 << 12`), in `TEXT_PARTS` and `TEXT_VARIANT_EFFECTS_MASK` (now nine bits);
  `describeTextVariant`'s `· motion`.
- **The row** (`TextEffectLayout.ts`): `motionStart`, `motionLifetime`, `motionFadeOut` (seconds
  on the effects' clock), `motionRise`, `motionDrift` (the planes' unit), `motionScaleFrom`,
  `motionScaleTo`: alone 2 texels; with all six effects 10 (a pool's most, a row of 14); every bit
  12 (16: the system's 64-float scratch holds it). `packTextEffects` doesn't write them (zeroes
  them: the pool writes after it), and takes a `TextEffectSource` (`id`, `font`, `size`,
  `effectState`, `bounds`), so a pool's spawn packs its effects through it.
- **The graph** (`TextEffects.ts`' `applyTextMotion(reads, local)`): the age on `textTimeUniform`
  over the lifetime, eased out `1 − (1 − p)²`; the place `local × mix(from, to, e) + (drift, rise)
  × e`, scaled about the text's origin; the opacity's factor `clamp((lifetime − age) ÷ fadeOut)`
  (a fade out of 0 is 1 to the end), 0 before the start and from the lifetime on (the quads
  collapse). `TextMaterial.ts` moves the quad with it (after the shadow's growth; the gradient
  and the plate read the unmoved place) and multiplies the colour varying's opacity, after the
  distance fade.
- **The layout** (`TextLayout.ts`): `layoutTextCodePoints(font, codePoints, length, params, out,
  onMissingGlyph?)`; `decode`'s rules per code point are `pushCodePoint`, shared with the string's
  decode; the layout after it `layoutDecoded`. The input may be `out.codePoints` itself.
- **`TextNumber.ts`** (new, pure): `formatTextNumber(value, { decimals, sign, prefix?, suffix? },
  out, offset)` and `writeTextCodePoints(text, out, offset)` (a surrogate pair joined), both
  stopping at the buffer's end; rounding half away from zero, no sign on what rounds to 0.
- **Tests:** `TextNumber.test.ts` (new, 6), `TextLayout.test.ts` (2: the same layout as the
  string's for five strings, the missing glyphs too; `length`, in place),
  `TextEffectLayout.test.ts` (the nine bits, `· motion`, the motion's layouts), `TextBatch.test.ts`
  (1: the motion from its reads, every bit's material; the 512 sets' loops). `yarn test`: 5,298
  pass; `tsc` (both), lint and the docs ratchet clean. Not seen yet: nothing draws the motion
  before the pool (step 2).

As built (step 2, 2026-11-29; macOS, Chrome, Apple GPU):

- **`TextPool.ts`** (on `aekasha/text`): `createTextPool`, `TEXT_NUMBER_SIGNS`, and the types
  `TextPool` (the class, type-only on the entry, as `TextObject`), `TextPoolProps`, `TextSpawn`,
  `TextNumberSpawn`, `TextSpawnOptions`, `TextSpawnScale`, `TextNumberSign`. The handle: `spawn`,
  `spawnNumber` (each `false` when refused), `setEffect`, `clear()` (not in the decisions: every
  spawn gone now, the pool kept), `dispose()`, `liveCount`, `effects`, `isDisposed` and its
  options as getters. The records are `TextPoolSlots` (`@internal`: typed arrays per slot, the
  marked slots, and what the renderer writes back, each spawn's start and end and the clock's last
  value, which a spawn's slot choice reads). The pool's defaults: colour white, opacity 1, `rise`
  **1.5 em** (not in the decisions), `drift` 0, scale 1, lifetime 1,000 ms, the fade out the lesser
  of 300 ms and the lifetime; an invalid option (a spawn's or the pool's) is warned once per pool
  and option, the previous value kept; a capacity or `maxGlyphs` that isn't an integer in range,
  or a size not above 0, warned at the creation and the default kept. The font is checked by the
  pool itself (`requireLoadedFont` is `TextObject.ts`', which a pool doesn't load).
- **`TextPoolRenderer.ts`** (`import()`ed by the first pool, which also starts the texts'
  renderer; it sets the registry's `setTextPoolUpdater`, which `updateTexts` runs after the fades):
  `TextPoolDrawing` (the pool's `TextBatchTable` and its one `TextBatch` of `reserveSlot`s),
  `getTextPoolVariant`, `updateTextPools`. Per pool a frame: a clock that went back drops the drawn
  spawns; a new set of effects makes the drawing again (every live spawn marked, its start kept);
  the mesh added to the root scene when it isn't there; the marked slots written; the batch
  flushed; the mesh shown while `lastEnd` is ahead. The motion factor read at most every 60 main
  loop frames (`getMotionFactor` reads a computed style).
- **Elsewhere:** `TextBatch.reserveSlot(capacity)` (a row and a fixed range, no text: a
  `TextBatchSlot`'s `text` may be null from the start); `TextRegistry.ts`' pools
  (`registerTextPool`, `unregisterTextPool`, `getRegisteredTextPools`) and the updater;
  `TextObjectLayout.ts`' `warnMissingTextGlyph` (exported: the pools' layout warns too);
  `TextInstall.ts`' scene exit disposes the pools that aren't persistent and
  `retagLiveTextAtlases` retags their fonts' atlases; `sbp.config.ts`: 0 budgets for
  `TextPool.ts`, `TextPoolRenderer.ts` and `TextNumber.ts`; `features/text/CLAUDE.md`'s Screen text
  pools, A pool's motion and From code points.
- **Seen** (a scratchpad harness on `textShowcase`'s Glow and shadow view: three pools,
  `digitsDisplay` numbers with an outline, `plexSansDisplay` words with a glow and a gradient, a
  `WORLD` one in `plexSans`, spawned in three waves 0.5 s apart over markers): WebGPU and WebGL2
  alike; each wave risen by its age, the newest still scaled up, the drift to the left, `+12.5`
  (`ALWAYS`, `decimals: 1`), the gradient on each spawn's box; after the lifetime every batch
  hidden and `liveCount` 0; no console error or warning. **Found:** with `depthTest: false` a pool
  isn't hidden by anything, but at `renderOrder` 0 it sorts among the other transparent texts, so
  a station's text drawn after it covers it (the oldest `-17` under "Intensity 2.5"). **Decided
  after the step's review: a pool's `renderOrder` defaults to 1**, so it draws after every
  `renderOrder` 0 transparent object (screen text is over the world).
- **Tests:** `TextPool.test.ts` (new, 10: the defaults and refusals; a spawn's glyphs, row and
  motion, its start at its first frame, hidden past its lifetime; `spawnNumber`'s formats and a
  non-finite one; the slot choice; the cut and a missing glyph; the options and their defaults,
  invalid ones; reduced motion; `setEffect`'s value and set; a clock gone back and `clear()`;
  `dispose` and the scene exit), `TextBatch.test.ts` (1: `reserveSlot`). `yarn test`: 5,309 pass;
  `tsc` (both), lint and the docs ratchet clean.

As built (step 3, 2026-11-29; the `perf-auditor` agent over the spawn, the drain and the helpers
they call):

- **Fixed:** `TextBatch.writeGlyphs` copied the layout with `set(subarray(…))`, two typed-array
  views per call: an allocation per spawn, and per relayout of any text (a `setText` every frame:
  p392's "no allocation" didn't hold there); now a loop. The pool's warnings built their message
  before checking the debug env and the once-per-pool set, so a spawn past `maxGlyphs`, a
  non-finite number or an invalid option made a string per spawn in production; now
  `shouldWarn(key)` first, the message only then. A CSS colour missing the full cache allocated its
  `Float32Array` and dropped it; now only a cached one is made (three's parser still allocates on
  a miss: pass a number or a `THREE.Color` for none).
- **Clean:** the spawn's record (`take`, `writeSpawn`, `writeOptions`, `mark`, `isLive`), the
  drain (`updateTextPools`, `writeSlot`'s module scratch), the code point layout and the number
  formatting once the buffers have grown, `packTextEffects`, the table's writes. Idle frames do no
  GPU work: the batch requests no range, the table isn't marked (its writes compare), the mesh is
  added only when it isn't in the root scene, `visible` follows `lastEnd`.
- **Kept, noted:** a batch uploads one span a frame (min to max written), so spawns in a pool's
  first and last slots upload every slot between (`capacity × maxGlyphs` quads, three attributes),
  bounded by the pool's size and only on frames with spawns; `take` scans `capacity` slots
  (4,096 at most). Worth changing only if a large pool shows in a profile.
- `yarn test`: 5,309 pass; `tsc`, lint clean.

As built (step 4, 2026-11-30; macOS, Chrome, Apple GPU):

- **The station** (`textShowcaseScreenText.ts`, its own module as the Labels station's:
  `createScreenTextStation`, `hitTextShowcaseDummy`, `TEXT_SHOWCASE_HIT_KINDS`,
  `clearScreenTextStation`): `screenText` at x 104, the eleventh, "createTextPool · spawnNumber ·
  rise · scale · fade out". A target dummy (base, post, body, head: boxes) hit every 30 steps from
  step 10 by the scene's step system, the kind by the hit's index (`HIT`, `HIT`, `CRIT`, `MISS`,
  `HIT`, `HEAL`, `HIT`, `CRIT`), its place on the dummy's front, its drift and amount from
  `getRandomStream('textShowcase:hits')`. Three pools: damage (`digitsDisplay`, 24 px, outlined,
  1.5× → 1, rise 3.5 em, 1.6 s; a crit yellow, 2.2× → 1.2, rise 5 em, 2 s; a heal green with
  `sign: 'ALWAYS'`), words (`plexSansDisplay`, `MISS` drifting 3.5 em left) and gold (`WORLD`
  0.3 m with a glow, `+25 gold` from `suffix`, over a chest every 90 steps from step 80). Ground
  labels name the two sizings. The pools' code is in two `#region`s (`text-pools`,
  `text-pool-spawns`) for Phase 4's Hub page, which doesn't include them yet.
- **Made after the Labels station's bodies**, so the entities before them keep their ids: the
  probe hash stays `50e01f81` (WebGPU, WebGL2 and the scene runner alike).
- **The frozen step (120)** shows a hit 1.33 s old fading out, a crit 0.83 s old above the
  dummy's head, a miss 0.33 s old to its left and the gold 0.67 s old: the same on WebGPU and
  WebGL2 (a scratchpad harness freezing as the runner does: `?physicsProbe=120`,
  `whenProbeDone({ freeze: true })`). The first try's motion (rise 2.5 em, drift ±0.8 em, the miss
  1 em left) piled the three up on the dummy; widened.
- **The scene's tab:** a Screen text pane, "Hit the dummy: hit / crit / heal / miss", each a hit
  now from a stream of its own (`textShowcase:clicks`), so the step system's draws stay as they
  were; checked through the test bridge (`openDebuggerTab({ host: 'DRAWER' })`,
  `focusDebuggerControl`, Enter).
- **The scene runner:** the `screenText` variant in `scenes.config.ts` (new, no baseline); the
  others fail on the baselines older than p393 and the probe hash as Phase 1 step 4 recorded (no
  console error). Its WebGPU shot draws the `SCREEN` spawns twice as large, Phase 1 step 4's
  found, not fixed (still open, before the baselines are recorded).
- **`yarn sbp`:** every budget within; the text group's first download 2.8 KiB of its 4 (2.6
  after Phase 1: the registry's pools and the install's), `TextPoolRenderer` a lazy chunk of its
  own (2.0 kB gzip), the station in the scene's chunk.
- `yarn test`: 5,309 pass; `tsc` (both), lint clean; `features/text/CLAUDE.md`'s verification
  scene has the station.

### Phase 3: Debug text and its first overlays — done

D4: `drawDebugText`, the three overlays; their checkboxes; the debug-only proof in
`yarn verify:baselines`.

Steps (2026-11-30):

1. `drawDebugText` and its batch: the thin `debug/DebugText.ts` (on `aekasha/debug`) and
   `features/text/debug/_dbg__DebugText.ts`; `TextBatch`'s immediate path (`resetGlyphs`,
   `appendGlyphs`); `APP_RENDER_SYNC_ORDER.DEBUG_DRAW`. Tests. Seen on WebGPU and WebGL2 (a
   scratchpad harness).
2. The three overlays and their checkboxes: Entity names (the ECS tab), the bodies' names and
   sleep states (the Physics API tab), the spatial cells' counts (the Spatial index tab, per
   domain). Tests. Seen on both backends.
3. The proofs: `yarn verify:baselines` (no debug text in a production build), `yarn sbp`;
   `features/text/CLAUDE.md`'s lines (the Hub and `debug/CLAUDE.md`'s overlays are Phase 4's).

Decisions (2026-11-30, before step 1; approved):

- **The API is on `aekasha/debug`, the code the text feature's:** `drawDebugText(position, text,
  opts?)` and `DebugTextOptions` in the thin `debug/DebugText.ts` (D4's `debug/`); the
  implementation, which is text batches and layout, in `features/text/debug/_dbg__DebugText.ts`
  (the debugger's `_dbg__` modules import features already). The thin function returns at once
  outside the debug env (`__AEK_DEBUG__`, then `IS_DEBUG_ENV`); its first call starts the debug
  loader's `import()` and is dropped, as every call until the module is in (immediate mode: the
  next frame's draw). Without `text()` a no-op with one log line.
- **An immediate batch:** one `TextBatchTable` and one uncelled `TextBatch` per kind, with 1,024
  rows allocated once (one per call: its translation and colour; the outline's values written once,
  the same for every row) and up to 4,096 glyph quads written one after another, each pointing at
  its call's row (`TextBatch.resetGlyphs()`, `appendGlyphs(row, layout, limit)`, `@internal`: a
  batch slot is one row with a fixed range, which doesn't fit a varying number of calls). A call is
  laid out at once (its `size` is the layout's); a call past either limit is dropped whole, warned
  once. Every frame's rows upload the whole table (three r187, `TextTable.ts`): fine for debug.
- **When it's drawn (not D4's "cleared at `MAIN`'s start, drawn after `LATE_MAIN`":** `LATE_MAIN`
  runs after the render, so that would drop `LATE_MAIN`'s calls or draw every text a frame behind
  what it labels): flushed last in `APP_RENDER_SYNC` (a new `APP_RENDER_SYNC_ORDER.DEBUG_DRAW`, −3,
  after the light culling), and in `MAIN` while the app loop is paused (as the texts' system).
  Each call is drawn in the next render, once (a `LATE_MAIN` call in the next frame's); a flush with
  no call since the last draws nothing. Default world only, as the box overlay.
- **The overlays draw from frame callbacks** run right before each flush (`onDebugTextFrame`,
  `@internal`), so they read the frame's final poses and keep drawing while the app loop is paused;
  an app's own calls from `APP_*` systems stop then (those don't run).
- **Two kinds:** `onTop` (the default: no depth test, `renderOrder` 1000) and `onTop: false`
  (depth-tested), each made on first use, `markDebugHelper`ed. `SCREEN`, `BILLBOARD`; options
  `color` (white), `size` (12 CSS px), `onTop`, `anchor` (`MIDDLE_CENTER`; not in D4's sketch).
- **The font is `plexMono`:** reused when a scene has loaded it, else loaded `isPersistent`; when
  its atlas goes (with the scene that loaded it) the batches are made again once it's loaded again.
  No data with it: one log line, nothing drawn.
- **The outline** (D4's contrast) is at `plexMono`'s reach (`pxRange` 8: 0.075 em, under a pixel
  at 12 px): to be judged in the harness; a dark plate per call is the fallback (taken in step 1,
  see its As built).
- **The overlays** (each off by default, saved in its tab's state): Entity names (each entity
  with an Object3D in the default world at its world position, `APP_ID` else `#<id>`, in view and
  within a radius of the camera, 30 m by default, 512 at most), the bodies' names and sleep states
  (in the physics debug draw's colours, its classifier), each occupied spatial cell's member count
  per domain beside its "Show cells".

As built (step 1, 2026-11-30; macOS, Chrome, Apple GPU):

- **The entry** (`debug/DebugText.ts`, on `aekasha/debug`): `drawDebugText(position, text,
  opts?)` (its `@example`, the timing in its `@remarks`) and `DebugTextOptions` (`color`, `size`,
  `onTop`, `anchor`). Its first call starts `loadDebugModuleAsync`; a failed load lets the next
  call try again.
- **The implementation** (`features/text/debug/_dbg__DebugText.ts`): `_drawDebugText`,
  `_onDebugTextFrame` (returns its remover; a callback that throws is logged once), `_flushDebugText`,
  `DebugTextDrawing` (a kind's `TextBatchTable` and `TextBatch`, its 1,024 rows allocated once),
  `DEBUG_TEXT_FONT_ID`, `DEBUG_TEXT_MAX_CALLS`, `DEBUG_TEXT_MAX_GLYPHS`. The systems
  (`debugTextSystem` at `DEBUG_DRAW`, `debugTextPausedSystem` in `MAIN`) are registered with the
  first call or frame callback (`ECSWorld.registerPlugin`), the default world's only. Lines are
  `LEFT`-aligned. The colour goes through the pools' cache, now `TextPool.ts`' exported
  `writeTextLinearColor` (`@internal`).
- **`TextBatch`:** `resetGlyphs()` and `appendGlyphs(row, layout, limit)` (all of a layout or
  none; the buffers grow as before). **`SystemStages.ts`:** `APP_RENDER_SYNC_ORDER.DEBUG_DRAW`
  (−3).
- **A plate on every call (the decisions' fallback, taken):** in the harness the outline alone
  (0.075 em, about 0.9 px at 12 px) left white 10-12 px text hard to read over the bright sky and the
  light ground at a device scale of 1. Each call now has a plate, its first quad: black, opacity
  **0.9** (0.75 read pale blue over the sky, the labels' trap), padding 0.3 × 0.1 em, radius 0.2
  em, the anchor on the plated box. The plate's radius is in the planes' unit, so the outline and
  plate values are packed per call (`packTextEffects` with the call's size) rather than once per
  row. The outline stays (it helps where the plate is pale). A call's glyph count includes its
  plate.
- **Seen** (a scratchpad harness on `textShowcase`'s Labels station, `?isDebug=true`: 10, 12 and
  16 px texts over the ground, the board and the sky, two lines, `BOTTOM_LEFT` and `TOP_LEFT`, on top
  and depth-tested behind the wall and in front, from a frame callback and from an `APP_LOGIC`
  system; then F7): WebGPU and WebGL2 alike; the depth-tested text behind the wall hidden, the on
  top one drawn; paused, the frame callback's texts stay and the system's goes. A `·` drew the
  fallback glyph with the missing-glyph warning: `plexMono` is ASCII. No other console error or
  warning.
- **Tests:** `_dbg__DebugText.test.ts` (new, 8: without `text()`; the font's load, reuse and a
  failure; a frame's rows, glyphs, plates, anchors and sizes, the next frame, an empty frame, an
  empty string; the two kinds, the outline and plate values per call; both limits; the frame
  callbacks; the font's atlas gone; the systems), `DebugText.test.ts` (new, 2: the load and the
  forwarding; nothing outside the debug env), `TextBatch.test.ts` (1: the immediate path). `yarn
  test`: 5,320 pass; `tsc` (both), lint and the docs ratchet clean.

As built (step 2, 2026-11-30; macOS, Chrome, Apple GPU):

- **What the overlays share:** `debug/DebugText.ts`' `addDebugTextOverlay(draw)` (`@internal`:
  loads the debug text and adds `draw` as a frame callback; its remover works before the load),
  and `debug/_dbg__DebugTextView.ts` (`updateDebugTextView`, the active camera's frustum and
  position once a frame; `isInDebugTextView(point, radius)`; `toDebugTextColor`, a colour 40 % of
  the way to white: the wireframes' dark red and blue, and a domain's red, were dim on the dark
  plate). Each overlay module imports only the thin entry, so a tab's chunk has no text code until
  its overlay is turned on.
- **A name is a fixed app id** (`APP_ID.isFixed`), else the Object3D's name, else `#<id>` (not
  D4's "`APP_ID` or id": every entity gets a generated `APP_ID`, a UUID). A fixed one white, the
  others grey.
- **Entity names** (`kernel/ecs/debug/_dbg__EntityNames.ts`; the ECS tab's first pane, "Entity
  names (default world)" and "Entity names radius (m)", 1-500, default 30): each visible entity
  with an Object3D, a debug helper's left out (`isDebugHelperObject`), 512 at most, above its
  point (`BOTTOM_CENTER`). The view test reads the last render's world matrix (no matrix update
  per entity a frame), the drawn ones this frame's: a new entity is labelled from the frame after
  its first render. **The ECS tab got its own `lsKey`** (`AEK_debugECS`, `persistKeys` the two;
  `AEK_ecs` stays the storage modes' list): its clear button now clears the overlay's settings.
- **The bodies' names and states** (`features/physics/debug/_dbg__PhysicsBodyNames.ts`; the
  Physics API tab's "Bodies (live)" folder's first row, "Names and states (debug text)", saved as
  `bodyNamesShown` in `PHYSICS_UI_LS_KEY` and turned on again at the tab's registration, as the
  world bounds' box): each entity with colliders in the world, its name and its state (`tier:
  disabled`, `tier: static`, `disabled`, `sleeping`, `kinematic`, `fixed` (colliders without a
  body too), `awake`; `?` not yet known) in its wireframe colour, lightened, below its point
  (`TOP_CENTER`: under the Entity names label), within 50 m, 512 at most; its place the Object3D's,
  else the `TRANSFORM`'s. On `WORKER_THREAD` the state is the debug-state buffer's: **the
  wireframes' tracking takes extra bodies** (`_dbg__PhysicsDebugDraw.ts`' `_setExtraTrackedBodies`,
  `_getTrackedBodyFlags`: one tracking set, so neither replaces the other's), sent again only when
  the bodies change (a count and a hash, no list a frame). Without `lines()` the wireframes'
  system, which sends the tracking, isn't installed: the states read `?` there.
- **The cell counts** (`features/spatial/debug/_dbg__SpatialGridCounts.ts`; the Spatial index
  tab's Visualizer folder, "Show cell counts (debug text)", per domain: `showCounts` in its saved
  settings, optional so older entries read off): each occupied cell's count **at the centre of its
  floor** (not its centre: a 20 m cell's floats 10 m up, above a camera standing in it, which the
  harness showed as no count at all), in the domain's cell colour, lightened, within 150 m, 4,096
  cells a domain at most; `SpatialGrid.getOccupiedCellCountsInto(out)` (new, debug: the counts at
  the cells' dense indices, as `getOccupiedCellBoundsInto` writes their bounds, no allocation).
- **Seen** (a scratchpad harness on `textShowcase`'s Labels station: each overlay turned on
  through its checkbox with the test bridge, `openDebuggerTab` and `focusDebuggerControl`, on
  `WORKER_THREAD`; then the drawer closed; then a reload): WebGPU and WebGL2 alike; the entity
  names above their points and the bodies' states below (the box awake or sleeping by the
  moment, the platform kinematic, the plinth fixed), the station's cell's count on its floor;
  after the reload all three back on. No console error or warning.
- **Tests:** `_dbg__EntityNames.test.ts` (new, 4), `_dbg__PhysicsBodyNames.test.ts` (new, 4: the
  getters, the tiers, the worker's flags and the tracking, on and off), `_dbg__SpatialGridCounts.test.ts`
  (new, 2), `_dbg__DebugTextView.test.ts` (new, 1: the colour), `SpatialGrid.test.ts` (1: the
  counts). `yarn test`: 5,332 pass; `tsc` (both), lint and the docs ratchet clean.
- **Step 3 also updates** the nested `CLAUDE.md` lines of the three tabs (`kernel/ecs/`,
  `features/physics/`, `features/spatial/`) beside `features/text/CLAUDE.md`'s.

As built (step 3, 2026-11-30):

- **`yarn verify:baselines`:** "production build: debug code — none", and none in the `banner`
  and `uiKit` embeds: the proof D4 asks for (nothing of `drawDebugText`'s chunk, the overlays or
  their strings in `dist/`, checked by name too). It exits 1 on 243 changes against `main`'s
  recorded baselines: the branch's text work (the `aekasha/text` entry, its chunks, the API and
  docs figures), of which Phase 3's are `aekasha/debug`'s two exports (`drawDebugText`,
  `DebugTextOptions`); recorded with `--update` when the branch's text work is reviewed, with
  the scene runner's baselines (Phase 1 step 4's note).
- **`yarn sbp`:** every budget within (52); the text group's first download 2.8 KiB of its 4,
  unchanged by this phase (the debug text is debug-only).
- **The notes:** `features/text/CLAUDE.md`'s Text debugging has a Debug text item (the API, the
  batches, the flush, the plate, the overlays and what they share); `kernel/ecs/CLAUDE.md`,
  `features/physics/CLAUDE.md` and `features/spatial/CLAUDE.md` each a line on their overlay.
  All bullets in existing sections: no Hub coverage change. `debug/CLAUDE.md`'s overlays and the
  Hub's Debug text section stay Phase 4's.

### Phase 4: The Hub and the docs — done

The Text page's Labels, Screen text and Debug text sections, D5's guide, the nameplate recipe;
`features/text/CLAUDE.md`'s sections and `aek:covers`; `debug/CLAUDE.md` (the overlays).

Steps (2026-11-30):

1. The notes: `features/text/CLAUDE.md`'s `## Labels` (labels, leaders), `## Screen text pools`
   (the pool, its motion moved in from Text effects) and `## Debug text` (out of Text debugging),
   the header line, the root map line, the Text page's `aek:covers`; `debug/CLAUDE.md` (the public
   API bullet, a Debug text bullet: the thin entry, the overlay pattern, the three overlays);
   `ui/CLAUDE.md`'s world anchors line pointing at the guide; the issue file for the scene runner's
   WebGPU `SCREEN` size.
2. The Text page's Labels: `## Labels` after Fades (regions `text-labels` and
   `text-label-occlusion` in `textShowcaseLabels.ts`; plates and distance fades on any text,
   leaders, `createLabelEntity`, `### Nameplates`, `### HTML or MSDF labels`: D5's table); the UI
   kit's game page's World anchors section links the guide.
3. The Text page's Screen text and Debug text: `## Screen text` before How texts are drawn (the
   pool regions, their notes reworded), `### Debug text` under Debugging, a paragraph in the Debug
   suite page's Debug helpers; the intro, tags, description and Key APIs; the readme's Text line.
   `yarn hub:build`.
4. The measurement: `labels` and `anchors` cases on the `textShowcase` measurement station (1,000
   of each, all moving), a `labels` suite in `devTools/bench/textMeasure.ts`, run on WebGPU and
   WebGL2; the figures into D5's guide and the handbook's drawing cost table.

Decisions (2026-11-30, before step 1; approved):

- **No `minScale` / `maxScale` in p394:** a `SCREEN` text's world size clamp is engine work (a
  variant bit, a row texel, the vertex stage), not this docs phase's. The nameplate recipe is
  `SCREEN`, `BILLBOARD_Y` and a `distanceFade` that hides the plate before it outgrows its
  character; the clamp is a follow-up in p399 (its station 6's nameplates, the one open plan that
  would use it: p990 holds done plans' items). The recipe is a hand-written code block: the
  showcase's nameplates per character are p399's.
- **The 1,000-label figure is this phase's** (step 4), so D5's "dozens to thousands" row is
  measured; p399 still shows the two side by side.
- **Debug text's Hub section is the Text page's** (`### Debug text` under Debugging), the Debug
  suite page linking it; its `aek:covers` unchanged.
- **The scene runner's WebGPU `SCREEN` size** (Phase 1 step 4's found, not fixed) gets an issue
  file now, looked into before Phase 5 records the baselines.
- Not this phase's: `textShowcase.hub.png` (kept), the scene runner's and `verify:baselines`'
  baselines (Phase 5's).

As built (step 1, 2026-11-30):

- **`features/text/CLAUDE.md`:** `## Labels` (the labels and leaders bullets, and a line pointing
  at the plate and the distance fade in Text effects), `## Screen text pools` (the one long bullet
  split into The API, A spawn, The renderer, The timing, then A pool's motion moved in from Text
  effects, Lifetimes and cost, Tests) and `## Debug text` (the last section; the long bullet split
  into The API, The batches, The font and the plate, The flush, The overlays, Tests); Texts keeps
  a line pointing at the first two. The header line already named them. The ECS, physics and
  spatial notes' pointers ("`features/text/CLAUDE.md`'s Debug text") now name a section.
- **The root map line** names text effects (it didn't), labels, screen text pools and debug text;
  **the Text page's `aek:covers`** the three new sections.
- **`debug/CLAUDE.md`:** `drawDebugText` in the public API bullet, and a Debug text bullet before
  Character debugging (the thin entry, the overlay pattern: a tab checkbox, `addDebugTextOverlay`,
  `_dbg__DebugTextView.ts`, the three overlays and their notes). **`ui/CLAUDE.md`'s** world
  anchors bullet names the MSDF labels and the Hub's "HTML or MSDF labels" table (step 2's
  heading).
- **The issue:** `docs/issues/_DONE_i175_screen-text-twice-as-large-in-scene-runner-webgpu.md` (the
  dev tooling band; what's known, and where to look: `worldUnitsPerCssPixel`'s `viewport.w ÷
  screenDPR` during `takeSnapshotAsync`, which sets the pixel ratio to 1; it moves to the app-facing
  band if the snapshot path is the cause).
- **`maxScale`:** recorded in p399 (above its phases), not p990.
- `yarn hub:build --no-api --no-embed`: no coverage warning. Its search index warning (616 KiB
  gzipped, over 450) is the branch's already: 614 KiB at HEAD without this step.

As built (step 2, 2026-11-30):

- **The regions** (`textShowcaseLabels.ts`): `text-labels` (the crate's label: target, offset,
  fade, leader) and `text-label-occlusion` (the wall pair's `createLabel`, its `occlusion` from the
  loop).
- **The Text page's `## Labels`** (after Fades): the crate's include, `target` / `offset` /
  `position`, a label is a text (its defaults), it follows but doesn't live with its target,
  `occlusion` with the wall pair's include and the `renderOrder` note; `### Plates and distance
  fades` (any text's: a `createText` example with `setPlate` / `setDistanceFade`, the plate's
  options and anchor, the fade's, the batch and row rules, a `::: warning` for the plate over a
  bright sky); `### Leader lines` (one `lines()` line, the style, when one isn't drawn); `### A
  label as an entity` (`createLabelEntity`'s JSDoc example); `### Nameplates` (D3's recipe:
  `createLabel` on an NPC, `BILLBOARD_Y`, 13 px, a fade from 12 to 25 m, `bindTextToEntity`; screen
  pixels or metres; a health bar as a world anchor's `createResourceBar`); `### HTML or MSDF
  labels` (D5's table, then what an MSDF label can't do, how the two costs grow, with the UI kit
  page's 200-anchor figure until step 4's, and that they mix).
- **The UI kit's game page** (`world-guide.md`): an "Or MSDF labels" bullet after "Many anchors",
  linking `features/text#html-or-msdf-labels`.
- **Fixed, found by the build:** `LabelOptions` (`Label.ts`, the label's own options, which the
  public `LabelProps` and `LabelEntityProps` name) was on no entry, a leaked type warning: now
  exported and on `aekasha/text` (its JSDoc names the two). Not in the earlier As built lists.
- `yarn hub:build` (API included): no warning of this branch's left (the terrain and physics
  `{@link}`s, `fogShowcase`'s missing image and the search index size are older). `tsc`, lint,
  `yarn test` (5,332 pass) and the docs ratchet clean.

As built (step 3, 2026-11-30):

- **The Text page's `## Screen text`** (after Labels, before How texts are drawn): the two pool
  regions (their markers now "shown in the Hub: features/text, "Screen text""), a spawn and
  `spawnNumber` (no allocation, the formats, `false` when refused), the motion, the pool's options,
  over the world by default (`depthTest`, `renderOrder`), the effects' clock and reduced motion,
  its life (`clear`, `dispose`, the scene exit, the throws), the cost (the chunk's size from
  `{{sbp:app.chunk:assets/TextPoolRenderer.js}}`, 2.0 KiB; the upload span; hidden once the last
  spawn ended).
- **`### Debug text`** at the end of Debugging: `drawDebugText`'s JSDoc example, immediate mode and
  its look, debug builds only (the load drops the first calls; `text()`, `plexMono` ASCII), keep
  the calls in debug code (the string is still built in production), when a call shows (the
  stages, the pause, the limits), and the three overlays by their checkboxes' labels, ranges and
  what each draws.
- **The rest of the page:** the intro's first paragraph names labels, pools and `drawDebugText`,
  the scene panel eleven stations with Labels and Screen text; `aek:tags` and `aek:description`;
  Key APIs' four new bullets (plates and fades with `TextFollow`, labels and leaders with
  `LabelOptions`, screen text, debug text on `aekasha/debug`).
- **The Debug suite page:** a paragraph in Debug helpers linking `features/text#debug-text`, and
  `debug text, drawDebugText` in its tags.
- **`readme.md`:** the Text feature's line names labels and screen text pools; a Debug text bullet
  in the debug tooling list after the physics visualizers.
- `yarn hub:build` (API included): no warning from these pages; lint clean.

As built (step 4, 2026-11-30; macOS, Chrome, Apple GPU):

- **The station's cases** `labels` and `anchors` (`textShowcaseMeasureLabels.ts`, its own module,
  `import()`ed by `textShowcase.ts` for them only, so the UI kit's anchors and the toolkit's sync
  stay out of the scene's chunk): `textMeasureCount` group entities in the grid
  (`getTextMeasureGrid`, `getTextMeasureString`, `createTextMeasureWall`, `TEXT_MEASURE_WALL`, now
  exported by `textShowcaseMeasure.ts`), each with a `createLabel` (its defaults) or a world anchor
  of the same string (class `textMeasureAnchor`, a `<style>` the station adds and removes: the
  plate on `.aekWorldAnchor__body`, no halo; **an anchor's `attr: { style }` didn't show**, the
  kit's default haloed text drawn instead, which would have flattered HTML; not looked into),
  `textMeasureMove` swaying them ±0.25 m on x (whole pixels each frame on the bench's view).
- **The probe** (`_dbg__textShowcaseMeasure.ts`): `lateMs`, `LATE_MAIN` from its first system to
  its last (the anchors' sync runs there, after the CPU frame's end); the summary's table size for
  `labels` (a plate's 2 texels) and none for `anchors`.
- **The bench** (`textMeasureBench.ts`, `textMeasure.ts`): the `labels` suite (by name, as
  `effects`), `--label-counts` (0, 100, 1k), each kind against its own count 0, moving all; every
  page's main thread from Chrome's `Performance.getMetrics` around the measured frames
  (`BROWSER_METRICS`, `getBrowserFigures`: tasks, script, style and layout per frame, the
  summary's `browser`); the tables' new columns Late main, Main thread, Main vs ref, Style +
  layout. Tests: 4 new (`--label-counts`, the cases, the browser figures, the columns).
- **The run** (`--suites labels --label-counts 0,100,1k,2k`, three pages a case, both backends,
  1600 × 900): at 1,000 the page's main thread 2.31 / 3.23 ms (WebGPU / WebGL2) with MSDF labels
  against 3.88 / 3.77 with anchors, at 2,000 3.95 / 3.58 against 5.96 / 5.85; the anchors' sync
  0.49 and style and layout 0.86 ms at 1,000 (0.90 + 1.35 at 2,000); the MSDF labels' text sync
  0.43 / 0.81 ms; the GPU frame with MSDF labels +2.7 / +4.4 ms at 1,000 and +7.5 / +13.8 at
  2,000, with anchors about +0.3 / none at 1,000 and +3.7 / none at 2,000 (WebGPU's likely the
  compositor sharing the GPU).
- **Found while reading it:** the full run's WebGPU `anchors 0` (and probably `anchors 100`)
  measured a main thread of 2.6 ms and a render submit of 1.14 ms on all three pages; a re-run of
  the two count-0 cases (five pages each) gave 1.10 and 1.15 ms, equal. A light page's clock (the
  handbook's CPU note): the guide uses the 1,000 and 2,000 figures, where both pages are busy, and
  the per-part figures. **The MSDF labels' GPU cost is their area:** 1,000 labels still and moving
  measured the same (3.88 ms both, a scratchpad check): 14 px plated labels cover the view about
  1.4 times over.
- **Written:** the Text page's HTML or MSDF bullet (a table at 1,000, the 2,000 figures, the
  advice: a distance fade or a `maxDistance` keeps the count drawn small), the handbook's
  `### Labels against HTML world anchors` (after the drawing cost table: the table at 1,000 and
  2,000 on both backends, how to read it), `features/text/CLAUDE.md`'s costs bullet, the root's
  bench command and what it measured. D5's table rows unchanged (the CPU's side holds; the GPU's
  is the bullet's).
- `yarn test` (5,336 pass), `tsc` (both), lint, the docs ratchet and `yarn hub:build` clean.

### Phase 5: Versions and done — done

On the `p390-text` branch's bump. `CHANGELOG.md`; mark the plan done. If p395 isn't built on the
branch, this is the time for the `p390-text` PR into `main` (the epic's Branches and PRs).

Steps (2026-11-30):

1. i175: confirm the cause in a harness and fix it; the issue closed.
2. The baselines: `yarn verify:scenes --only textShowcase --update` on WebGPU and with `--webgl`
   (every variant looked at first); `yarn verify:baselines --update`, its changes checked by kind;
   p391's D5 end-to-end check (a temporary character in a shipped scene's `texts`: `yarn build`
   fails, passes after `yarn assets`; reverted).
3. Versions and the changelog: engine and project 6.31.0 → 6.32.0, toolkit 3.8.2 → 3.9.0, app
   1.38.1 → 1.39.0 (no codename changes); the branch's entry dated, `p394 Phases 1-5` in its
   heading, its part headings numbered, p394's paragraph and items; `yarn checkVersions --against
   main`.
4. Mark the plan done: `_DONE_`, the references (p390's `Blocks`, p399's `Blocked by`, the done
   plans' mentions), the epic's Branches and PRs, the root `CLAUDE.md`'s `text()` sentence.
5. The final checks (`yarn test`, `yarn build`, `yarn hub:build`, `yarn verify:baselines`,
   `yarn checkVersions --against main`) and the PR's contents; no PR opened, nothing committed.

Decisions (2026-11-30, before step 1; approved):

- **i175 is fixed in this phase**, before the baselines, in the branch's engine minor (not
  recorded with the doubled size, not WebGL2 only).
- **A `SCREEN` size in a snapshot keeps its share of the frame**, as the canvas shows it (not N
  pixels of the snapshot).
- **The epic's Status line stays** (`docs/plans/CLAUDE.md` has no rule for an epic's); its
  Branches and PRs records p394 done.

As built (step 1, 2026-11-30; macOS, Chrome, Apple GPU):

- **The cause** (a scratchpad harness: the bridge's snapshots of the Labels station at 512 × 288
  and 1024 × 576 beside a page shot, the renderer's state logged on each render): the snapshot
  path, so an app's `takeSnapshotAsync` had it too. Inside a render target three's `viewport` is
  the target's size while `screenDPR` stays the renderer's pixel ratio. WebGPU (ratio 1) drew a 512
  × 288 snapshot's `SCREEN` texts against 288 px, twice their share of the frame; the runner's
  WebGL2 page (SwiftShader) runs at a ratio of **0.5**, so its 512 × 288 shots were right by
  coincidence and its 1024 × 576 one drew them at half size. `FAT` lines (the leaders) size their
  width the same way.
- **The fix:** `kernel/render/ViewPixelRatio.ts` (`@internal`): `getViewPixelRatioNode()`, a
  shared `renderGroup` uniform made on first use, the renderer's pixel ratio or, while a snapshot
  renders, the snapshot's (`setSnapshotPixelRatio(height ÷ the canvas's CSS height)`, set and
  cleared by `takeSnapshotAsync` around the render on both paths). `TextMaterial.ts`'
  `worldUnitsPerCssPixel` and `LineBackendFat.ts` divide `viewport` by it in place of
  `screenDPR`. Other renders into a target (bakes) keep the renderer's ratio.
- **Seen** (the harness again): both snapshot sizes match the page on WebGPU and WebGL2. The PostFX
  path isn't exercised there (`textShowcase` has no PostFX); it sets the same ratio.
- **The issue:** `docs/issues/_DONE_i175_screen-text-twice-as-large-in-scene-runner-webgpu.md`
  (Status fixed, its cause and fix). **The notes:** `kernel/render/CLAUDE.md`'s Snapshots (a
  CSS-pixel sizes bullet), `features/text/CLAUDE.md`'s `TextNodeMaterial`, `features/lines/CLAUDE.md`'s
  backends; `Snapshot.ts`' header.
- **Tests:** `ViewPixelRatio.test.ts` (new, 3). `yarn test`: 5,339 pass; `tsc` (both), lint and the
  docs ratchet clean.

As built (step 2, 2026-11-30; macOS, Chrome, Apple GPU):

- **The scene runner's baselines** (local, `.cache/verify/scenes/<backend>/baseline/`):
  `textShowcase`'s 15 views × 5 configurations recorded on WebGPU (459 s) and WebGL2 (SwiftShader,
  1,556 s), 75 each, hash `50e01f81` throughout. Looked at first: every view's `SCREEN` texts,
  labels and spawns at their CSS size, the two backends alike view for view, a view's three
  snapshot configurations at most 5 levels apart per channel.
- **Found by `yarn verify:baselines`, fixed: the leaders' `import('../lines/Lines')` put all of
  `Lines.ts` in every app's first download** (992 → 2,450 bytes minified: the lines group +0.5 kB
  gzip, `Lines.ts`' source unchanged; a scratchpad build of `main` compared). Vite wraps a dynamic
  import in its preload helper, and Rollup can't follow a destructuring through it (a scratchpad
  Rollup case: tree-shaken without the wrapper, the whole namespace with it), so destructuring the
  two names didn't help. Now `LabelLeaders.ts` `import()`s **`LabelLeaderLine.ts`**
  (`createLabelLeaderLine(props)`, `@internal`: the line, or null without `lines()`; a 69-byte
  chunk), whose static imports are tree-shaken: `Lines.ts` 1,109 bytes (its newly used
  `createLines`). The trap is in `devTools/sbp/CLAUDE.md` (a bullet) and the Leaders bullet of
  `features/text/CLAUDE.md`.
- **`yarn verify:baselines --update`:** recorded after the fix (250 changes before it). Main's
  baselines were last recorded at p106, so this also records p105's (the themed scrollbars: +0.5 kB
  in each CSS file, `CONTRAST_SCROLLBAR`, `exampleGameHud` 1.8 kB smaller). The branch's: the
  first download +3.7 kB gzip (the text group 2.8, the app's data 0.9), the text chunks,
  `ViewPixelRatio.js` (0.2 kB) and `LabelLeaderLine.js`, the `aekasha/text` entry (65 exports),
  `aekasha/debug`'s two, `aekasha/schemas`' font names; the docs at 100 %. No debug code in the
  app or either embed.
- **p391's D5 end to end:** with `plexMono`'s `collectFromScenes` on and an `é` in `textShowcase`'s
  `plexMono` JSON text, the production gather (`yarn build`'s first step) failed: "The font
  "plexMono" is stale: its atlas lacks 1 character(s) … ("é" U+00E9; textShowcase). Encode it: yarn
  assets --only plexMono". After that command (96 glyphs, 95 before) `AEK_SBP=false AEK_HUB=false
  yarn build` passed. Reverted (the two JSONs, `assets.lock.json`, the generated data, the
  collection file and the two new outputs); the gather then reported every asset up to date and the
  generated data unchanged.
- `yarn test`: 5,339 pass; `tsc` (both) and lint clean.

As built (step 3, 2026-11-30):

- **`package.json`:** engine and project 6.31.0 → 6.32.0, toolkit 3.8.2 → 3.9.0, app 1.38.1 →
  1.39.0; codenames unchanged (Sunset, Gibbous, Preschooler).
- **`CHANGELOG.md`:** the branch's entry `## 2026-11-30 — p390-text (… p394 Phases 1-5)`, its part
  headings numbered; a p394 paragraph (the guide's figures at 1,000: 0.5-1.6 ms less main thread,
  2.7-4.4 ms more GPU); the Engine's p394 items under Added (plates and fades, labels, `follow`,
  leaders, pools, `drawDebugText`, the three overlays, `DEBUG_DRAW` and
  `getOccupiedCellCountsInto`), Changed (the ECS tab's key) and Fixed (the snapshots' CSS-pixel
  sizes: `FAT` lines were wrong on `main` too); the App's three items (the Labels and Screen text
  stations, the measurement cases); the Project's (the Hub, the bench's `labels` suite, the scene
  runner's views, the SBP budgets, the baselines with p105's, the notes, i175). p394's done line is
  step 4's.
- `yarn checkVersions --against main`: passes.

As built (step 4, 2026-11-30):

- **The plan done:** this file `git mv`ed to `_DONE_p394_labels-screen-text-and-debug-text.md`; the
  references updated: p399's `Blocked by` (now p398 only), p390's `Blocks`, `_DONE_p392`'s and
  `_DONE_p393`'s `Blocks`. No `CLAUDE.md` file or Hub page named the file.
- **The epic's Branches and PRs:** p394 done; p395 not built (its spike not started), so the
  `p390-text` PR into `main` is due now and p395 lands on a later branch of its own; the "Before
  the PR" items' state.
- **The root `CLAUDE.md`:** the Bootstrap flow's `text()` sentence names p394's labels, screen text
  pools and debug text.
- **`CHANGELOG.md`:** the Project's done line names `_DONE_p394_…`.

As built (step 5, 2026-11-30; macOS):

- `yarn test`: 5,339 pass. `yarn build`: `tsc` (both), the production gather, the build, `yarn sbp
  --profile all` (every budget within: 52 for the app, 28 and 41 for the embeds) and the Hub (143
  pages). `yarn verify:baselines --no-build`: all unchanged, no debug code in the app or either
  embed. `yarn checkVersions --against main`: passes.
- **Fixed, found by the Hub build:** the closed i175's Status read `fixed (…)`; the Hub's issue
  list takes the word before a `|` (`fixed | 2026-11-30, …`), as the other closed issues do.
- The Hub's other warnings are older than this phase: the terrain and physics `{@link}`s,
  `fogShowcase`'s missing image and the search index's size.
- **Time for the PR:** `p390-text` into `main` (the epic's Branches and PRs), with p391-p394.

## Verification

`yarn test`; `yarn verify:scenes --only textShowcase` (the stations); a 1,000-label figure on the
showcase's measurement station against 1,000 HTML world anchors (frame ms, both moving), recorded
for D5's guide; `yarn verify:baselines` (no debug text in production).

## Non-goals

Decluttering, clickable MSDF labels (raycast picking of a label works through its entity, but no
hover states), localization (an app passes the translated string).
