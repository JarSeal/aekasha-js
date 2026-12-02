Status: implemented (Phases 1-5)
Category: Text, Hub
Epic: _DONE_p390_text-rendering-and-text-decals.md
Related: `hub/CLAUDE.md` (pages, examples, scenes, `aek:covers`), `devTools/verify/CLAUDE.md` (the scene runner's configurations and baselines), `src/_engine/ui/CLAUDE.md`'s Game UI (the HTML world anchors and the `exampleGameHud` wiring)

# The Text Showcase and the Hub — Plan

The epic's example scene finished and its Hub pages completed. Each earlier plan adds its station
to `textShowcase` as it lands (p392 creates the scene); this plan adds the HTML / CSS comparison,
ties the stations into one walk, and writes the Hub's Text and Decals pages and the example page.

## The scene (`src/app/scenes/textShowcase/`)

A gallery walk: stations in a ring around a plaza, each signposted with its own world text (the
signs are the first example), a camera preset per station in the scene's debug tab, and a player
to walk it.

| Station | Shows | From |
|---|---|---|
| 1. Sizing and orientation | The same word in `WORLD` and `SCREEN` sizing, `PLANE`, `BILLBOARD`, `BILLBOARD_Y`; wrapping, alignment, anchors | p392 |
| 2. Fonts | `plexSans`, `plexMono`, `digitsDisplay`; a missing glyph's fallback; the atlas with its channels | p391, p392 |
| 3. Effects | Each effect alone and all together; a panel of the UI kit's fields editing one text's effects live | p393 |
| 4. Fades | Texts spawned and removed on a timer with fades | p393 |
| 5. Labels | Labels on a static crate, a moving platform and a falling physics box (with offsets); occluded vs on top; plates, distance fade, leader lines | p394 |
| 6. Nameplates and damage numbers | Characters with nameplates; a dummy taking hits that spawn damage numbers from a pool | p394 |
| 7. HTML / CSS | The same labels and nameplates as UI kit world anchors (CSS outline, glow with `text-shadow`, a blur with `filter`, a pulse with a keyframe animation, a fade with a transition), beside station 5's MSDF ones, with the guide's table on a sign | p394 D5 |
| 8. Debug text | The debug overlays' toggles (debug env only; the station says so in production). **Dropped** (Phase 3's decisions) | p394 |
| 9. Projected decals | Atlas and text decals on a crate, a barrel (curved), a wall and a rock; wear, thickness, stencil, emissive at night | p396, p397 |
| 10. Material decals and the bake | A crate material with a serial number decal on several crates; its baked twin beside it | p396-p398 |
| 11. Dynamic glyphs | "Type your name" (when p395 is built) | p395 |
| Measurement | 1,000 / 10,000 world texts, 1,000 labels vs 1,000 HTML anchors, the GPU and CPU ms | p392, p394 |

**Station 11 isn't in p399** (2026-12-01, with the user): p395 (the dynamic glyph atlas) isn't
built, so its "Type your name" station comes with p395's own Phase 4 ("The showcase and the Hub"),
on p395's branch. The epic stays open after p399's PR until p395 is done or dropped.

From p394 (Phase 4, 2026-11-30): **a `SCREEN` text's world size clamp** (`minScale` /
`maxScale`, D3's nameplate sketch) wasn't built: the Hub's nameplate recipe is `SCREEN`,
`BILLBOARD_Y` and a `distanceFade` that hides the plate before it outgrows its character. Station
6's nameplates decide whether the clamp is needed (a variant bit, a row texel and the vertex
stage's `SCREEN` scale clamped to a world size range); if so it's an engine minor here, or a plan
of its own. Decided in Phase 3: not needed in p399 (the recipe stands).

Also from p394 Phase 4: the measurement row's "1,000 labels vs 1,000 HTML anchors" is measured
(the station's `labels` and `anchors` cases, the bench's `--suites labels`; the handbook's "Labels
against HTML world anchors"), and Phase 3's link from the UI kit's Game UI page to the guide is in
(`hub/pages/features/ui-kit/game/world-guide.md`, "Or MSDF labels"): this plan reuses both.

## Phases

### Phase 1: The walk and the HTML / CSS station — done

Station 7 (the UI kit's world anchor layer, `WorldAnchorSync` from `aekasha/toolkit/ecs`, CSS in
the scene's own stylesheet); the plaza's layout and signs; the camera presets; the player; a day /
night toggle for the emissive decals. The scene's `textShowcase.hub.png`.

Decisions (2026-12-01, with the user, at the phase's start):

- **A walk along a line, not a ring.** The stations stay where p392-p398 put them, along x
  (13 m apart, each facing +z): a ring would rewrite every station's builder to a frame of its
  own and move all 23 scene runner views. The "plaza" is the avenue they stand on, with a start
  sign west of the first station listing the stations and the keys.
- **Station 7 is a station of its own at the east end** (`htmlLabels`, x 143, after the Decals
  station's views, which reach about x 131; the ground extended east to match): station 5's crate,
  moving platform and falling box again, and a cart with a nameplate, each with a UI kit world
  anchor instead of an MSDF label, the CSS effects on them, and the guide's table on a board in
  world text. Its module and stylesheet are a dynamic `import()` (as the measurement's label
  cases), so the UI kit's anchors and the toolkit's sync stay out of the scene's chunk; its
  entities and bodies are made after the Decals station's, so every earlier entity keeps its id.
- **The player** (the `terrainShowcase` player's setup: a TANK brain on `characterVisual`) stands
  at the start sign, on a ground collider. The camera starts on the fixed overview (or a
  `?textShowcaseStation=` pose); the first move key hands it to a follow camera on the player, and
  the tab's flights take it back. The station boxes have no colliders: the player walks through
  them.
- **Day / night:** the `N` key (production too: it has no tab) and the tab's toggle switch the
  sky between 11:00 and 22:00, where the emissive decals glow.
- **The scene runner can't see station 7:** its snapshot is the canvas alone, and world anchors
  are HTML over it. Phase 2 checks the station another way (a page screenshot).

As built (2026-12-01, on `p399-text-showcase`; app code only, no engine or toolkit change):

- **The HTML / CSS station** (`textShowcaseHtmlLabels.ts` and its `textShowcaseHtmlLabels.scss`,
  imported by the scene with `import()` right after the Decals station): station `htmlLabels` at
  x 143 (`ownSign: true` on `TEXT_SHOWCASE_STATIONS`' entry: its module makes its sign through
  the new `createTextShowcaseSign`, so the ground's signs keep their ids). Station 5's crate,
  falling box (on a plinth, the same drop cycle) and moving platform again, a post behind a 1.6 m
  wall ("HTML: always on top") and a cart sliding on z on the step clock, right of the wall: each
  a world anchor (`createWorldAnchorLayer({ cullDistance: 30 })` on the HUD root,
  `registerWorldAnchorSync`), the labels in the MSDF label's look (14 px on a black plate at
  0.8), the cart's a nameplate in the kit's (no plate, a black halo). Behind them a row of five
  2.1 m posts, each anchor one effect above the labels' band: `-webkit-text-stroke`, a
  `text-shadow` glow, `filter: blur(1.5px)`, a 2 s `@keyframes` pulse and a 1 s `transition`
  fade the step clock switches every 120 steps (`data-faded`); each post's CSS name under its
  anchor in `plexMono` (dark: the sky is behind it), and `prefers-reduced-motion` turns the pulse
  and the fade off. The guide's table on a board right of the station as two lists in
  `plexSans` (`plexMono` is ASCII only: no `…`, `’` or `·`), with its close view
  `htmlLabelsGuide`. An anchor's `class` takes an array (a string with a space throws in
  `DOMTokenList.add`). The scene's exit removes the sync and the layer; the stylesheet stays
  loaded (its rules only match the station's classes). The ground reaches x 160 (203 m wide,
  centred at x 58.5).
- **The walk** (`textShowcaseWalk.ts`, made last, after the HTML / CSS station): the ground's
  fixed collider; a start station `start` (x −37, `ownSign`: "Text showcase", "WASD walk · Shift
  run · Space jump · N day / night") with a board listing the stations under it; the player (the
  `terrainShowcase` player's TANK brain and `characterVisual`, Ctrl to crouch as there) in front
  of it, facing east, so W walks the avenue. An `APP_LOGIC` system (`textShowcaseWalk`, reads the
  frame's position only) hands the scene camera to a follow camera (from the south, offset
  0 / 3.2 / 7.5) once the grounded player is 0.15 m from where it landed; the tab's `fly()`
  takes it back (`releaseTextShowcaseCamera`) and the next walk hands it over again. The debug
  env warns that S (back) also has the debug save key Ctrl+S: `terrainShowcase` does too.
- **Day / night:** `toggleTextShowcaseDayNight` (to `TEXT_SHOWCASE_NIGHT_HOUR`, 22, from an hour
  between 6 and 18, else to 11), on the scene map `textShowcaseKeys` (`N`, the gamepad's NORTH)
  and the tab's new Walk pane ("Walk (the camera on the player)", "Day / night (N)"). A tab
  flight still sets the sky to the scene's 11:00 unless its view has an hour, as before.
- **The scene runner** (both backends, against the PC's baselines from the `p396-decals` tip):
  no errors; the probe hash `061de1e3` in every configuration on both (the new bodies and the
  idle player are deterministic), so every run's hash and system order (`textShowcaseWalk`,
  `worldAnchorSync`) differ from the baselines; the debugger's `drawer.textShowcase` shot (the
  Walk pane, the Start button); and five views' snapshots: `sizing` (the start sign at its left
  edge) and `decals`, `textDecals`, `materialDecals`, `textDecalEffects` (the ground past the old
  east edge, x 137, where sky was). The other 18 views are within tolerance. Nothing recorded:
  Phase 2 records the baselines with the new views (`htmlLabels`, `htmlLabelsGuide`, `start`).
- `textShowcase.hub.png` saved again (by the user, WebGPU). The scene JSON's description and the
  `textShowcase` comment in `devTools/verify/scenes.config.ts` describe the walk and the station.
- The text effect clock's Hub region (`text-effect-clock`, the Text page's "Effects") has one
  more line, `htmlLabels.step(step)`.
- Found on the way: `docs/issues/i165_device-capabilities-test-flaky-cache-read.md` (an engine
  test failing one full `yarn test` run in four).

### Phase 2: The scene runner and the measurements — done

`devTools/verify/scenes.config.ts`: `textShowcase` with a `debugger` configuration and a camera per
station; baselines recorded on WebGPU and `--webgl`. The measurement station's figures collected
in one table for the Hub and the handbook.

From Phase 1: the variants gain `start`, `htmlLabels` and `htmlLabelsGuide`
(`?textShowcaseStation=` takes them); `--update` on both backends then records Phase 1's changes
(the hash `061de1e3`, the system order, the five views and the drawer's tab shot, all looked at
in Phase 1's runs). Station 7's anchors aren't in the canvas snapshot: a page screenshot of the
`htmlLabels` view (the anchors over the canvas, the pulse and the fade paused or masked) is the
check to add, in the runner or as a one-off.

Decisions (2026-12-01, with the user): the HTML check is a runner setting (a page shot), not a
one-off; the measurements are run again on the PC, so the summary table is one machine's.

As built (2026-12-01; devTools and docs only, no engine, toolkit or scene change):

- **The variants:** `start` (the start sign, its board and the player), `htmlLabels` (the
  station's canvas) and `htmlLabelsGuide` (the guide's board), 26 runs of `textShowcase`. The
  plain runs on both backends showed only Phase 1's differences (the hash `061de1e3` everywhere,
  `textShowcaseWalk` and `worldAnchorSync` in the system order, `drawer.textShowcase`, the five
  views); the new views' snapshots agree across the configurations, the player's on the worker
  targets too (no tolerance). Then `--update` and a plain run on each: 130 of 130 pass on WebGPU
  (Windows Chrome 157, RDNA 3) and on WebGL2 (SwiftShader). The PC's local baselines are this
  branch's now.
- **The page shot** (a runner setting, `PageShotSettings`: `pageShot` on a variant or a scene,
  `devTools/verify/CLAUDE.md`): on the debug configurations' frozen page, after the snapshot,
  Playwright's screenshot of the whole page at 1024 × 576 (`<run>.<config>.page.png`, its own
  baseline entry `pageShot`, the snapshot's tolerance), with `animations: 'disabled'` and the
  setting's `hide` selectors hidden. `textShowcase@htmlLabels` hides `#hudRoot >
  :not(.aekWorldAnchorLayer)` (the debugger's bars, drawer and stats panels): every anchor shows
  (the labels, Behind over the wall, the Cart nameplate, the five effects; the fade's anchor
  shown, since the step system's last index is 119, the pulse at its start). Repeated runs differ
  by at most 2 of 255 (WebGPU), none on WebGL2, whose canvas draws softer under the sharp HTML in
  every configuration alike. Tests in `sceneSelect.test.ts` and `sceneBaseline.test.ts`.
  Pulse, Blur and Fade read faintly in it (light text on the light sky): the station's look,
  left as Phase 1 made it.
- **The measurements:** `npx tsx devTools/bench/textMeasure.ts --suites
  world,behind,setText,followers,effects,labels,decals,decalBake --label-counts 1k,2k` on the PC
  (Windows Chrome 157, AMD RDNA 3, 1600 × 900, 3 pages a case), 47 cases on both APIs. The
  handbook's `text-fonts.md` has them as one table, "At a glance", at the head of its Performance
  tables, each row group linking its detailed table (those stay as measured, mostly on the Apple
  GPU); `decals.md`'s baked decals have RDNA 3's beside the M2's. On RDNA 3 the GPU costs are 35
  to 65 times smaller than the Apple GPU's (10,000 texts with all six effects about 0.2 ms); HTML
  anchors cost the main thread about 4 times MSDF labels (2,000 anchors +6.6 ms); i145's WebGL2
  text decal cost repeats (+2.63 ms).
- **Found:** `docs/issues/i135_text-webgpu-render-submit-grows-with-texts-in-view.md`: on
  WebGPU the render submit grows to 2.94 ms with 10,000 static texts in view while the GPU frame
  stays at 0.22 ms (WebGL2 0.60 ms); not investigated.
- For Phase 3: the Hub Text page's cost figures ("What effects cost", "HTML or MSDF labels") are
  the Apple GPU's; its Performance section takes the "At a glance" table (or links it) and says
  which machine each figure is from.

### Phase 3: The Hub — done

Decisions (2026-12-01, with the user, at the phase's start):

- **Station 8 (Debug text) is dropped:** it was never built (no `drawDebugText` in the scene),
  and the Text page's "Debug text" with the debugger's three overlays (the ECS, Physics API and
  Spatial index tabs) shows it; a station would record the baselines again on both backends.
- **The example page walks `textShowcase`,** not a new `src/app/examples/text/` scene: a tour
  linking each station to the feature page section that includes its code (the Text and Decals
  pages include every existing region already), and the HTML / CSS station in full from new
  regions in `textShowcaseHtmlLabels.ts` and its stylesheet (comments only).
- **No `SCREEN` world size clamp in p399:** the Text page's nameplate recipe (`SCREEN`,
  `BILLBOARD_Y`, a distance fade) stands, and nothing in the showcase needed the clamp (the
  Attached station's cart nameplate, the Labels station's distance-faded crate label); an issue
  reopens it if a game needs it.
- **No "dynamic fonts" on the Text page:** p395 isn't built; its own Phase 4 adds it.
- The feature pages' `aek:covers` already name every section of both notes, and step 4's links
  (the UI kit's world guide → the guide, the Terrain page → the Decals page) were in from p394
  and p396: the step adds the example page's links only.

1. The Text feature page (`hub/pages/features/text/`): overview, fonts, the API, effects, labels,
   screen text, debug text, dynamic fonts, the HTML-or-MSDF guide, performance; `aek:covers` over
   `features/text/CLAUDE.md`'s sections.
2. The Decals feature page (`hub/pages/features/decals/`): projected and material decals, text
   decals, editing and baking; `aek:covers` over `features/decals/CLAUDE.md`.
3. The example page `hub/pages/examples/text/` with the scene and the snippets from its
   `#region`s (each marker's note naming the page).
4. Links from the UI kit's Game UI page (world anchors → the guide) and the Terrain page (decals →
   the Decals page). `yarn hub:build`.

As built (2026-12-01; Hub pages and comments in the scene only, no engine, toolkit or behaviour
change):

- **The Text page:** the intro's scene panel describes the walk (the player, the keys, the
  follow camera), the Decals and the HTML / CSS stations, and links the example. The guide's new
  `## Performance` (after "How texts are drawn") has Phase 2's "At a glance" text rows with the
  machine named (Windows Chrome 157, RDNA 3), what they say (a desktop GPU 35-65 times below the
  Apple GPU's figures, linking i120; WebGPU's render submit, linking i135; anchors 4 times the
  main thread), and a `::: dev-only` with the station's URL and the bench command. "What effects
  cost", "How texts are drawn" and "HTML or MSDF labels" keep their Apple GPU figures, now named,
  with RDNA 3's beside them; "HTML or MSDF labels" adds "See both" (the station, linking the
  example). "Read more" links the example.
- **The Decals page:** the baked table has the M2's and RDNA 3's columns, with the ratios and
  i120; the pools' measurement names its machine; the scene panel adds the N key and links the
  example; "Read more" links it.
- **The example page** `hub/pages/examples/text/` ("Example: Text showcase", order 45,
  `aek:image` `scene:textShowcase`): walking it (the keys, the camera's hand-off, the tab,
  `textShowcaseStation`), a table of the 13 stations linking the feature page sections that
  include their code, the scene file (`text-effect-clock`: the step clock, the order, the exit)
  and the HTML / CSS station in full from new regions: `html-anchor-layer`, `html-anchor-fixed`
  and `html-anchor-step` in `textShowcaseHtmlLabels.ts`, `html-anchor-plate` and
  `html-anchor-effects` in its stylesheet (`text-effect-clock`'s note names the example too);
  the page shot and the measurement in `::: dev-only`; "Try it".
- **Links:** the UI kit's world guide's "Or MSDF labels" also links the example's station.
- `yarn hub:build` (full, with the API: 150 pages, 100 % documented) passes with no warning.
- Left for later: the scene's Hub image alt reads the scene JSON's `name`, "Text showcase
  (p392)", a plan number in public text.

### Phase 4: The docs and the readme — done

`readme.md`'s Features (text, decals), its asset types (`*.font.json`) and commands
(`yarn importFont`); the root `CLAUDE.md` where the earlier plans left anything; the handbook
README's matrix row for text.

Found at the phase's start (2026-12-01): p391-p398 had written the readme's Text, Decals and
toolkit Fonts entries, `*.font.json` in its asset types and `yarn importFont` in its commands, and
the root `CLAUDE.md`'s feature list, data pipeline, `importFont`, the text bench and the toolkit
fonts; the phase filled the gaps, in five steps reviewed one at a time.

As built (2026-12-01; docs, one Hub page and the scene JSON's strings, no code change):

- **`readme.md`:** the debug drawer's tabs gain `decals` and the edit windows placed decals (both
  p398's, never listed); a Technical highlights row "Text" (a glyph an instanced quad from the
  atlas, a font's texts a few draws, world texts one per 32 m cell culled with it, effects built
  only for the texts using them; RDNA 3: 10,000 texts with all six effects 0.2 ms of GPU or less,
  HTML anchors 4 times MSDF labels' main thread), narrower than the table's widest cell so it
  isn't re-padded; the Examples paragraph's count is fourteen, ending with the text showcase's
  tour (`textShowcase`, in `src/app/scenes/`, its stations named); the Roadmap gains "Text typed
  by players" (p395). No new command or URL flag (`?textShowcaseStation=` is the scene's own).
- **The handbook:** the matrix's columns are terrain's, so text got its own table,
  `docs/techniques/README.md`'s "Which text for my game" (after the general pages): a row per need
  (world signs, labels, nameplates, screen text pools, effects, text decals and the bake, the UI
  kit's HTML for interactive or accessible text, for typed text and shaping, `drawDebugText`),
  each with its API, its "At a glance" cost (RDNA 3, WebGPU; i135 linked; the pools not measured)
  and the Hub and handbook sections; the pages table gains `text-fonts.md`, and the general list's
  line names its cost tables. `text-fonts.md`: the note that said labels and debug text "come with
  the next plan (p394)" names what the Hub's Text page has now and links the new table; its
  Template section names the showcase and its measurement station, linking the example.
- **The root `CLAUDE.md`:** the `verify:scenes` line points at the page shots too; the text
  bench's "what it measured" adds Phase 2's RDNA 3 run.
- **The Hub:** `hub/pages/examples/intro.md` said every example scene is in `src/app/examples/`
  (stale since Phase 3): the text example walks `textShowcase`.
- **The scene JSON** (a test and example scene): `name` "Text showcase" (was "Text showcase
  (p392)", the Hub image's alt; Phase 3's left-for-later), and the plan numbers out of its
  `description`. `yarn verify:scenes --only textShowcase` on WebGPU, `quick` and `debugger`: 26 of
  26 each against the existing baselines (the hash `061de1e3`, the drawer and the `htmlLabels`
  page shot within tolerance), nothing recorded; `--webgl` not run (only strings changed).
- `yarn hub:build` (150 pages, the API 100 % documented) passes with two warnings already on the
  branch before Phase 4: `fogShowcase` has no Hub image (the Fog page's panel), and the search
  index is 809 KiB gzipped, over its 450 KiB warning. `yarn test` passes.

### Phase 5: Versions and done — done

App minor (the scene), engine patch only if engine docs or JSDoc changed. `CHANGELOG.md`;
`yarn checkVersions --against main`; mark the plan done, and the epic: every child done (p395
dropped or done) moves the epic to `implemented`; while p395 is open (it isn't built, 2026-12-01),
the epic stays open. Time for the `p399-text-showcase` PR into
`main`.

Decisions (2026-12-01, with the user): the bundle baseline's three changes are recorded; the Hub's
API warnings get an issue; the WebGL2 scene run is skipped (Phase 4 changed only the scene JSON's
strings, and Phase 2 recorded both backends); the epic's status line stays as it is until p395 is
done or dropped.

As built (2026-12-01; versions, the changelog, a baseline, an issue and the plans):

- **The checks:** `yarn build` passes (both type-checks, the build, `yarn sbp --profile all` and
  the Hub): every SBP budget within on the three profiles, the app's first download 427.4 kB gzip
  (its budget 428 KiB), so the branch adds nothing before the first frame. `yarn test` (566 files,
  5,619 tests) and `yarn lint` (no errors) pass; one run of `yarn test` alongside `yarn build`
  failed a Hub build test reading an output folder the build was writing, and passed alone.
- **`yarn verify:baselines`:** three bundle changes, all the scene's lazy chunks, recorded with
  `--update`: `textShowcase.js` 12.8 → 14.1 kB gzip (the walk), and the HTML / CSS station's
  `textShowcaseHtmlLabels.js` (2.5 kB) and `.css` (0.4 kB). The API, the docs (100 %) and both
  embeds unchanged, no debug code in a production build.
- **The Hub:** `yarn hub:build` (151 pages) warns 17 times, not Phase 4's two: also 15 API
  Documentation warnings in engine physics and toolkit terrain files this branch doesn't change,
  so `main` has them too. Filed as `docs/issues/i195_hub-api-unresolved-links-terrain-and-physics.md`.
- **Versions:** app 1.40.0 → 1.41.0 (Preschooler); engine 6.33.0 and toolkit 3.10.0 unchanged (no
  `src/_engine/` or `src/toolkit/` file changed; the Hub, the handbook and the scene runner are the
  changelog's Project). `CHANGELOG.md`'s entry `2026-12-01 — p399-text-showcase (p399 Phases
  1-5)`. `yarn checkVersions --against main` passes.
- The plan is `_DONE_p399_text-showcase-scene-and-hub.md`; the epic's, p394's and p398's `Blocks`
  lines name it, and the epic's Branches and PRs says the PR is due.

## Verification

`yarn verify:scenes --only textShowcase` (both backends), `yarn hub:build` (no dead links, the
`aek:covers` complete), `yarn verify:ui` unaffected, `yarn sbp` (the scene's features in the app
profile's budget).
