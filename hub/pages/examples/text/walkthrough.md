## Walking it

The player starts at the start sign, facing the avenue: **W** walks east along it, **A** and
**D** turn, **Shift** runs, **Space** jumps, **Ctrl** crouches (a gamepad's left stick too). The
camera stays on the overview until the player moves, then follows it. **N** switches the sky
between 11:00 and 22:00, where the glowing decals stand out; it works in production too.

In debug mode the drawer's **Text showcase** tab flies the camera to each station and to the
close views (the Æ magnified, a line at a grazing angle, the text decals, the baked crates…);
a flight takes the camera back from the player, and the next move hands it over again. The
`textShowcaseStation` URL parameter starts the camera at one of them:

```text
http://localhost:8080/?isDebug=true&startScene=textShowcase&textShowcaseStation=labels
```

## The stations

Each station stands 13 m east of the last, facing the avenue (+z), with its title and a line of
what it shows on its sign. Its id is its `textShowcaseStation`:

| Station (id)                      | Shows                                                                              | Its code                                                           |
| --------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Sizing (`sizing`)                 | `WORLD` metres beside `SCREEN` pixels at 0 to 40 m                                 | [Sizing and orientation](hub:features/text#sizing-and-orientation) |
| Orientation (`orientation`)       | `PLANE` on a wall, on the ground and turned; `BILLBOARD`, `BILLBOARD_Y`            | [Sizing and orientation](hub:features/text#sizing-and-orientation) |
| Wrapping and alignment (`layout`) | One paragraph three ways; the anchors over a marker                                | [Layout](hub:features/text#layout)                                 |
| Attached (`attached`)             | A cart's nameplate; a counter as a text entity, rewritten every step               | [Following an entity](hub:features/text#following-an-entity)       |
| Sharpness (`sharpness`)           | A 3 m Æ, 4 and 6 px texts, a line at a grazing angle, a swinging sign              | [Sizing and orientation](hub:features/text#sizing-and-orientation) |
| Scene JSON (`json`)               | The scene JSON's `texts`, one a child of a JSON crate                              | [Texts in a scene JSON](hub:features/text#texts-in-a-scene-json)   |
| Effects (`effects`)               | Outline, softness, pulse and gradient, alone and together                          | [Effects](hub:features/text#effects)                               |
| Glow and shadow (`glow`)          | Glows on a dark wall, shadows and a dark halo on a light one, near and from 25 m   | [Effects](hub:features/text#effects)                               |
| Fades (`fades`)                   | Texts fading in and out on a cycle; a fade-in cut short                            | [Fades](hub:features/text#fades)                                   |
| Labels (`labels`)                 | A crate, a moving platform and a falling box labelled with leaders; occlusion      | [Labels](hub:features/text#labels)                                 |
| Screen text (`screenText`)        | Damage numbers, crits, heals and misses over a dummy; gold from a chest            | [Screen text](hub:features/text#screen-text)                       |
| Decals (`decals`)                 | Placed, text, material and baked decals; text decal effects by day and night       | [Decals](hub:features/decals): its sections below the table        |
| HTML / CSS (`htmlLabels`)         | The Labels station's things under HTML world anchors, CSS effects, the guide table | [Below](#the-html-css-station)                                     |
| Dynamic fonts (`dynamic`)         | Your name typed into a HUD field in a dynamic font; names in every script          | [Below](#the-dynamic-fonts-station)                                |

The Decals station's parts are the Decals page's
[Placed decals](hub:features/decals#placed-decals), [Text decals](hub:features/decals#text-decals),
[Material decals](hub:features/decals#material-decals) and
[Baking material decals](hub:features/decals#baking-material-decals).

The code is in the scene's folder,
[`src/app/scenes/textShowcase/`](repo:src/app/scenes/textShowcase/textShowcase.ts):
`textShowcaseStations.ts` the text stations, `textShowcaseLabels.ts`,
`textShowcaseScreenText.ts`, `textShowcaseDecals.ts` with `textShowcaseDecalCrates.ts`,
`textShowcaseHtmlLabels.ts`, `textShowcaseDynamic.ts`, and `textShowcaseWalk.ts` the player. The
scene JSON holds the JSON texts and the placed decals, and lists the two dynamic fonts.

## The scene file

The scene file makes the stations west to east, each a function given its place on x, then the
step system that moves them:

<<< src/app/scenes/textShowcase/textShowcase.ts#text-effect-clock

- **Everything that moves, moves on the physics step:** the cart, the swinging sign, the fades'
  cycles, the dummy's hits, the turning box under its decal, the HTML station's cart and fade.
  The step index is the same on every run, so the scene looks the same at the same step: it's
  what the scene runner's snapshots compare.
- **The effects' clock is the step too** (`setTextEffectClock`), so the pulses and fades are on
  it, not on the frame time, which counts the load's frames. The scene's exit sets it back to
  `null`, the main loop's (see [The effects' clock](hub:features/text#the-effects-clock)).
- **The order is fixed:** a new station is made after the last one (the Labels station's bodies
  came last when it was added, then Screen text, Decals, HTML / CSS and the player after them,
  and Dynamic fonts after the player), so every earlier entity and body keeps its id and the
  physics replays the same.
- **Each station returns its step work and, when it has one, its cleanup.** The scene's exit
  removes the step system, the HTML station's layer, the Dynamic fonts station's panel and the
  player; the texts, meshes and bodies go with the scene.

## The HTML / CSS station

The station repeats the Labels station's crate, moving platform and falling box, a post behind a
wall and a cart with a nameplate, each labelled by one of the UI kit's
[world anchors](hub:features/ui-kit/game#world-anchors): HTML over the canvas, moved to its
entity every frame. Walk from the Labels station to it to compare: the
[HTML or MSDF labels](hub:features/text#html-or-msdf-labels) table on its board says which to
pick when.

Its module is `import()`ed by the scene (above the step system), so the UI kit's anchors and the
toolkit's sync load with this station only. The layer, its sync and the crate's anchor:

<<< src/app/scenes/textShowcase/textShowcaseHtmlLabels.ts#html-anchor-layer

- **The layer** is an element on the HUD root, over the canvas. `cullDistance` hides an anchor
  past 30 m, where the MSDF crate label's distance fade ends.
- **The sync** ([`registerWorldAnchorSync`](api:registerWorldAnchorSync), from
  `aekasha/toolkit/ecs`) is one `LATE_MAIN` system: each entity with a `WORLD_ANCHOR` component
  moves its anchor to its drawn position, `offsetY` metres up, then the layer updates from the
  active camera.
- **`class` is a list:** each class its own string (one string with a space throws).

An anchor without an entity stays at its `position`. The post's sits behind the wall at the
height where the Labels station's `DEPTH` label is cut by the wall's top, and HTML draws it over
the wall: an anchor is always on top.

<<< src/app/scenes/textShowcase/textShowcaseHtmlLabels.ts#html-anchor-fixed

The labels' look is the scene's stylesheet, beside the module. Unlayered rules beat the kit's
layered defaults, and each anchor's text is in its `.aekWorldAnchor__body`; the plate copies the
MSDF label's defaults (14 px on black at 0.8), and the cart's nameplate takes the kit's halo:

<<< src/app/scenes/textShowcase/textShowcaseHtmlLabels.scss#html-anchor-plate

Behind the labels, a row of posts holds an anchor each with one CSS effect, its property written
under it in world text:

<<< src/app/scenes/textShowcase/textShowcaseHtmlLabels.scss#html-anchor-effects collapse

- **All of CSS:** an outline with `-webkit-text-stroke`, a glow with layered `text-shadow`s, a
  blur with `filter`, a pulse with `@keyframes`, a fade with a `transition`. The MSDF texts' own
  effects (the [Effects](hub:features/text#effects) and [Glow and shadow](#the-stations)
  stations) draw the same looks from the font's distance field.
- **On the browser's clock:** the pulse runs on CSS time, not the step, and the game's pause
  doesn't stop it. The fade's transition is started by the step, which toggles `data-faded`
  every 2 s:

<<< src/app/scenes/textShowcase/textShowcaseHtmlLabels.ts#html-anchor-step

- **Reduced motion** turns the pulse and the transition off; the MSDF fades are instant then too
  (they read the UI kit's motion factor).
- **The scene's exit** removes the sync and the layer with its anchors. The stylesheet stays
  loaded: its rules match only the station's classes.
- **What the canvas doesn't have:** the anchors aren't in a snapshot of the canvas, a PostFX pass
  or a viewport.

::: dev-only Checking it
The scene runner's snapshot is the canvas alone, so its `htmlLabels` variant takes a page shot
too: a screenshot of the whole page with the animations disabled and the debugger hidden
(`pageShot` in `devTools/verify/scenes.config.ts`, see
[the scene runner](repo:devTools/verify/CLAUDE.md)). The measurement station
(`&textMeasure=labels` or `anchors`) and its bench compare the two routes' costs: the Text page's
[Performance](hub:features/text#performance).
:::

## The Dynamic fonts station

Type a name into the HUD panel's field and it's written on the board and over the player at every
keystroke, in IBM Plex Sans JP: a dynamic font whose atlas holds ASCII only, so every other
character is made while you type and drawn a frame or two later (the Text page's
[Dynamic fonts](hub:features/text#dynamic-fonts) includes its code). Under the name, the font's
glyph counts: its atlas's and the ones made so far. The panel's buttons write a name per script,
the guest book beside the board shows them all, and the font switch sets the station's texts in
IBM Plex Sans instead, which has no kana or kanji: they draw the fallback glyph. Two names keep
fallbacks in both fonts: Vietnamese `Đặng Thị Hà` (Plex Sans JP lacks `ặ` and `ị`) and Hangul
`김민준`, which neither has.

- **The panel shows near the station:** while the camera is within 15 m of it on the ground.
- **The panel's keys are its own:** a key typed into the field (W, Space, H) would also reach the
  walk's action maps and the debug keys, which listen on the window. The panel stops `keydown`
  from going further up; keyups pass, so a key held when the field took the focus is let go.
- **Its own ground and collider:** the station stands past the end of the scene's ground. A longer
  ground collider moved the player's path in its last bits (the scene runner compares it), a
  second collider doesn't.
- **Its own module,** `import()`ed after the walk, so the UI kit's fields load for it only.
- **The Japanese subset downloads at every visit:** the board's first name has kana and kanji.

::: dev-only Checking it
The scene runner's `dynamic` variant starts at the station and takes a page shot with the panel
(the debugger's HUD children hidden), as the `htmlLabels` variant does.
:::

## Try it

- Walk from the Labels station to the HTML / CSS station: behind the Labels station's wall the
  depth-tested label is cut by the wall's top, and the HTML station's Behind anchor is drawn
  over its wall.
- Emulate `prefers-reduced-motion: reduce` (the browser's developer tools, Rendering): the CSS
  pulse and fade stop, and the Fades station's texts appear and go at once.
- Press **N** at the Decals station: at night the glowing DANGER and the panel's glowing stain
  stand out.
- At the Dynamic fonts station, type your name, paste a long one in kanji, or switch the font:
  in debug mode the **Text** tab's row for the font opens its atlas window, which shows the
  glyphs made so far on its pages.
- In debug mode, open the **Text** tab and edit a station's text: a scene JSON text keeps the
  edit over reloads, and the Æ menu's save writes it into the scene's save entry.
- Change an effect's values in `textShowcaseStations.ts`' Effects station and save: the dev
  server reloads the scene with them.
