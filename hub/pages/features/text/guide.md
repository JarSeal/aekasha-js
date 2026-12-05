## Installing it

List [`text()`](api:text), from `aekasha/text`, in `InitEngine`'s `features` (see
[How the app starts](hub:examples/quick-start#how-the-app-starts)). Without it,
[`createText`](api:createText) throws, naming the feature, and a scene whose data names a font or
has texts fails the boot (see
[the feature manifest](hub:features/scenes-and-assets#the-feature-manifest)).
[`getFont`](api:getFont) and [`loadFontAsync`](api:loadFontAsync) work without it.

## Drawing text

```ts
import { createText } from 'aekasha/text';

// A sign 2 m up, its first line's baseline centred there
const sign = createText({
  text: 'North gate',
  font: 'plexSans',
  size: 0.4,
  anchor: 'BASELINE_CENTER',
  position: { x: 0, y: 2, z: -5 },
});
sign.setText('North gate (closed)');
sign.setColor('#ff6644');
```

- **The font must be loaded**: listed in the scene's `fonts` (it then loads before the scene code
  runs), or awaited with `loadFontAsync` first. `createText` throws naming the font otherwise.
- [`createText`](api:createText) returns a [`TextObject`](api:TextObject): a plain handle, in no
  ECS world, found again by its `id` with [`getText`](api:getText) (an id left out is
  `text_<n>`). `setText`, `setFont`, `setSize`, `setColor`, `setOpacity`, `setAlign`,
  `setAnchor`, `setMaxWidth`, `setVisible`, `setLocalTransform`, `attach`, `setEffect` and the
  rest change it, and `dispose()` removes it (`dispose({ fade })` fades it out first).
- **A setter only marks the text changed.** The layout runs once a frame for each changed text,
  however many setters ran, and only for that text: a hundred counters rewritten every frame cost
  about 0.1 ms. A colour, opacity, visibility or transform change doesn't lay it out again at all:
  it rewrites the text's row in a small table the GPU reads.
- **The renderer loads with the first text.** It's a chunk of its own
  ({{sbp:app.chunk:assets/TextSystem.js}}), so an app that never draws text doesn't download it,
  and the feature's part of the first download is {{sbp:app.group:_engine/features/text}}. A
  scene that lists `fonts` loads it with its assets, so its texts draw on their first frame; a text
  made from code outside such a scene draws a frame or two later, unless you await
  [`preloadTextRendererAsync`](api:preloadTextRendererAsync) first.

## Sizing and orientation

The showcase's Sizing station puts a text in metres beside one in screen pixels at each distance
(`text` is the scene's `createText` with `font: 'plexSans'` filled in):

<<< src/app/scenes/textShowcase/textShowcaseStations.ts#text-sizing

- **`sizing`**: `WORLD` (the default) makes `size` the em in metres, so the text shrinks with
  distance like any object; `SCREEN` makes it CSS pixels, the same on screen at any distance (a
  label, a marker). `size` defaults to 1 m, or 16 px.
- **`orientation`**: `PLANE` (the default) lies in the text's own XY plane, facing +z: a sign on
  a wall, a marking on the floor (rotated with `rotation` or `quaternion`). Its back draws nothing.
  `BILLBOARD` always faces the camera; `BILLBOARD_Y` turns about the world's up only, staying
  upright: nameplates and signs on posts.
- **The transform** is the engine's: `position`, `rotation` (Euler angles in radians) or
  `quaternion`, and `scale`, each as `{ x, y, z }`. `setLocalTransform` changes the parts it's
  given.

Text stays sharp from a few pixels to filling the screen and at grazing angles: the shader works
out, per pixel, how many screen pixels the distance field's range covers, and draws the edge as a
one-pixel ramp. 6 px is about the smallest readable size.

## Layout

<<< src/app/scenes/textShowcase/textShowcaseStations.ts#text-wrapping

- **`maxWidth`** (in `size`'s unit) wraps a line at its last space, or after a hyphen; a word
  longer than the line breaks between letters. `\n` breaks a line anywhere. Without `maxWidth` a
  text never wraps.
- **`align`** places each line in the text's box: `LEFT`, `CENTER` (the default) or `RIGHT`.
- **`anchor`** is the box's point at the text's position: a row (`TOP`, `MIDDLE`, `BASELINE`,
  `BOTTOM`) and a column (`LEFT`, `CENTER`, `RIGHT`), `MIDDLE_CENTER` by default. `BASELINE_*`
  puts the first line's baseline there: a sign's text sits on its line whatever its letters'
  descenders.
- **`lineHeight`** is baseline to baseline in em (the font's own by default), **`letterSpacing`**
  em added between a line's letters (negative tightens), and kerning is the font's.
- A character the font's atlas lacks draws its fallback glyph (`?`), with a warning in the debug
  env naming the font and `yarn assets --only <id>`. Code points outside the Basic Multilingual
  Plane work; shaping (Arabic, Indic scripts), right-to-left text and ligatures don't.

## Following an entity

The showcase's Attached station gives a cart a nameplate:

<<< src/app/scenes/textShowcase/textShowcaseStations.ts#text-attached

- **`attach({ to: 'ENTITY', entityId })`** makes the text follow the entity's object every frame;
  the text's own transform is then relative to it, so `setLocalTransform` lifts it above. `to:
'OBJECT3D'` follows any Object3D (a camera, a bone). Attaching is placement only.
- **[`bindTextToEntity`](api:bindTextToEntity)** ties the text's life to the entity: deleting the
  entity disposes the text, disposing the text removes the entity's `TEXT` component. Use both for
  a label that follows its entity and goes with it. An attached text whose entity is deleted
  without that is hidden, with a warning in the debug env.
- A text isn't hidden with what it follows: a mesh culled out of view keeps its label.

A text can also be an entity of its own, which the ECS transform places. The counter circling the
cart is one, rewritten every physics step:

<<< src/app/scenes/textShowcase/textShowcaseStations.ts#text-entity-counter

- **[`createTextEntity`](api:createTextEntity)** returns the entity id; its object is an empty
  Object3D that the text follows, so `setTransform`, parenting and `DISABLED` move and hide it like
  any entity. Deleting the entity disposes the text, and disposing the text deletes the entity.
- **[`getTextForEntity`](api:getTextForEntity)** gives the handle for `setText` and the rest. Its
  transform is the entity's: change it with `setTransform`, not `setLocalTransform`.

## Texts in a scene JSON

A scene's `texts` lists text entities, made by the scene load. The showcase's crate label:

```json
{
  "fonts": ["plexSans"],
  "texts": [
    {
      "id": "crateLabel",
      "text": "Crate",
      "font": "plexSans",
      "size": 0.28,
      "orientation": "BILLBOARD_Y",
      "anchor": "BOTTOM_CENTER",
      "color": "#f4efe6",
      "position": { "x": 0, "y": 0.65, "z": 0 },
      "entityOpts": { "parent": "crate" }
    }
  ]
}
```

- Each text has `createTextEntity`'s options, with an **`id`** (its text id and its entity's app
  id, unique in the scene) and a **`font`**. The gather adds the font to the scene's `fonts` when
  it isn't listed. `color` takes a CSS string or `{ "r": 255, "g": 204, "b": 77 }`.
- **`entityOpts`**: `parent` (the app id of a mesh, light or entity whose object holds the text,
  its transform then local to it), `persistent`, `disabled`, `userData` and `debugData`.
- They're made **after the scene code**, right after the scene's JSON lights and meshes, so a
  `parent` can name those or an entity the scene code made, but the scene code can't find the
  texts: look one up with `getText` in an enter listener, or later.
- A text whose font didn't load, whose id is taken or whose parent isn't there is skipped with an
  error naming the scene; the load goes on.
- The debug drawer's Text tab edits a JSON text, keeps the edits over reloads, and the Æ menu's
  save writes them into the scene's save entry (`__saveData`), as the other JSON entities' edits.

## Effects

A text can wear six effects, each drawn by its glyphs' own shader from the distance field it
already reads: no extra texture and no post pass. The showcase's Effects station has each alone
and four together (`row` is the station's `createText` with the size, colour, a left anchor and
the position filled in):

<<< src/app/scenes/textShowcase/textShowcaseStations.ts#text-effects

- **`outline`** `{ width, color }`: a band outside the glyphs' edge, `width` em wide (0.05 by
  default, black). Its outer corners are round, the fill's stay sharp.
- **`softness`** (em): the edge's ramp widened from one screen pixel to that width, so the edge
  blurs. It blurs the edge, not the image: it can't reach further than the field does (below).
- **`pulse`** `{ color, period, mix, phase }`: the colour moves towards `color` (white) and back
  every `period` seconds (1), `mix` of the way at its peak (0.5). Texts with the same period pulse
  together; `phase` (0 to 1, a share of a cycle) puts one text's pulse elsewhere in it.
- **`gradient`** `{ top, bottom }`: the fill from `top` at the first line's ascender to `bottom`
  at the last line's descender, in place of `color` (the opacity stays the text's).
- **`glow`** `{ radius, color, intensity }`: a halo from the edge outwards, fading to nothing at
  `radius` em (0.05). Up to an intensity of 1 (the default) it's an ordinary layer, so a dark glow
  is a halo that keeps a light text legible on a light ground; past 1 it's brighter than its
  colour, for bloom.
- **`shadow`** `{ offset, softness, color, opacity }`: the glyphs' shape, their outline's
  included, moved by `offset` em in the text's own plane (`{ x: 0.04, y: -0.04 }`, y up: it turns
  with the text), sharp or blurred by `softness` em, black at an opacity of 0.5 by default.

They stack, drawn back to front: shadow, glow, outline, then the fill. Every distance is in em,
so an effect keeps its look at any size, in metres or in screen pixels. The Glow and shadow
station draws them in `plexSansDisplay`, the toolkit's font for wide effects:

<<< src/app/scenes/textShowcase/textShowcaseStations.ts#text-glow-shadow

### How far an effect reaches

The atlas stores each glyph's distance field only near its edge, `pxRange` atlas pixels across,
so an effect reaching out from the edge stops where the field does. The reach is
`0.45 × pxRange ÷ size` em (90 % of the field's half range: in its last tenth an outline comes out
lumpy):

| Font (`size` 48)                        | `pxRange` | Outline width, glow radius | Softness, a shadow's softness |
| --------------------------------------- | --------: | -------------------------: | ----------------------------: |
| `plexSans`, `plexMono`, `digitsDisplay` |         8 |                   0.075 em |                       0.15 em |
| `plexSansDisplay`                       |        16 |                    0.15 em |                        0.3 em |
| A font of your own                      |        12 |                   0.113 em |                      0.225 em |

- **A wider value is clamped to the reach**, and the debug env warns once per text and effect,
  naming the font and the `pxRange` that would reach. A softness is a ramp centred on the edge, so
  it gets twice the reach.
- **A shadow's offset has no limit:** the shadow reads the field a second time at the moved
  place, and the glyph's quad grows towards the offset.
- **A wider range costs every text in its font**, effects or not: each glyph's quad grows with it
  (1.5 times the area at 16), and so does the atlas's download. Give it only to the font that
  wears the effects, as the toolkit does with `plexSansDisplay` (see
  [Choosing `pxRange`](hub:techniques/text-fonts#choosing-pxrange)). A glow wider than
  any range, a bloom across a title, is a PostFX's job.

### Changing an effect

```ts
import { createText } from 'aekasha/text';

const title = createText({
  text: 'BOSS',
  font: 'plexSansDisplay',
  size: 0.8,
  effects: { glow: { radius: 0.1, color: '#ff8800' } },
});
title.setEffect('glow', { intensity: 2 }); // a value: merged into the glow's options
title.setEffect('outline', { width: 0.04 }); // turned on: the text moves to another batch
title.setEffect('glow', null); // turned off
```

- **Texts with the same set of effects share a draw**, whatever their values. A value change (a
  colour, a width, 0 included) rewrites the text's row in the table its batch reads; turning an
  effect on or off moves the text to the batch of its new set, whose shader is built the first
  time a set is drawn. Animate a value, not the set: an outline going to a width of 0 keeps its
  batch.
- [`effects`](api:TextObject) reads the options as given. An invalid value (negative, NaN, a
  period of 0) is refused with a warning naming the text, and the last one stays.
- Effects are set from code: a scene JSON's texts take none.
- A text with effects draws with `BLEND`, the default `AUTO`'s blend (see
  [How texts are drawn](#how-texts-are-drawn)).

### What effects cost

The shader parts of an effect are built only into the batches whose texts use it, so an effect
no text wears costs nothing. Measured on an Apple GPU with 10,000 texts of 12 glyphs filling the
view, each with the effect, in `plexSansDisplay`: an outline, a softness, a pulse, a gradient or
a glow alone is within about half a millisecond of the plain fill, the shadow (a second sample
and a larger quad) +0.9 ms on WebGPU and +1.4 on WebGL2, all six together +1.7 and +2.7. On a
desktop GPU (AMD RDNA 3) all six were +0.03 ms and +0.09 (see [Performance](#performance)).
Effects are for titles, labels and numbers, not a city's worth of signs. Techniques'
[effects cost table](hub:techniques/text-fonts#the-effects-cost-table) has each effect
at 1,000 and 10,000 texts on both backends.

### The effects' clock

Pulses and fades run on the effects' clock: the main loop's time by default, so they follow the
play speed and stand still while the game is paused.
[`setTextEffectClock`](api:setTextEffectClock) gives them another, in seconds. The showcase runs
them on the physics step, so the scene runner sees the same pulse on every run:

<<< src/app/scenes/textShowcase/textShowcase.ts#text-effect-clock

The clock is app-wide: a scene that sets one sets `null` (the main loop's again) on its exit, as
the showcase does. A cutscene can run its texts on its own timeline the same way.

## Fades

A text fades in when it's made with `fadeIn` (ms), and out with `dispose({ fade })` (ms). The
showcase's Fades station makes and removes four texts on a cycle, a plain one, one with effects,
a text entity and a `SCREEN` one:

<<< src/app/scenes/textShowcase/textShowcaseStations.ts#text-fades collapse

Each physics step, a slot at the start of its 4 s cycle (`place` is its step in the cycle) is made
with a fade-in, and one halfway through is faded out:

<<< src/app/scenes/textShowcase/textShowcaseStations.ts#text-fades-step

- **A fade is the text's opacity**, eased out, times its own `opacity` (which still reads what
  you set): the effects fade with the fill. It isn't part of the draw's key, so a fading text
  keeps its batch and costs a row write a frame while it runs, and no GPU time.
- **While it fades out the text is still live:** `isFadingOut` is true and `isDisposed` false
  until the fade ends, `getText` finds it, its id stays taken and its setters work. Then it's
  disposed, and a text entity's entity deleted with it (fade one out with
  `getTextForEntity(id)?.dispose({ fade })`). A plain `dispose()` meanwhile disposes it at once.
- **A fade-out during a fade-in** starts where the fade-in had reached, over its own duration.
- **Fades run on the effects' clock** (above), from the text's first drawn frame: they follow the
  play speed and wait while the game is paused.
- **Reduced motion:** a fade's duration is multiplied by the UI kit's motion factor
  ([`getMotionFactor`](api:getMotionFactor)), so when the player's system asks for reduced
  motion, or the game's own setting does (`setKitPreferences({ reducedMotion: true })`), a fade
  is instant (see [Motion and focus](hub:features/ui-kit/styling#motion-and-focus)).
- A scene exit disposes its texts at once, fading or not. A scene JSON's texts don't fade in.
- An explicit `ALPHA_TO_COVERAGE` blend can't show a fade's partial opacity: it dithers or cuts
  it. Keep fading texts on `AUTO`.

## Labels

A label names a thing in the world: a crate, a door, a waypoint. [`createLabel`](api:createLabel)
makes a text with a label's defaults: 14 screen pixels, facing the camera, on a dark plate whose
bottom edge sits `offset` metres from what it labels. The showcase's Labels station labels a
crate:

<<< src/app/scenes/textShowcase/textShowcaseLabels.ts#text-labels

- **`target`** is an entity id (another world's with `world`) or any Object3D (a bone, a
  camera). The label follows its position, not its turn or scale, so the `offset` (metres along
  the world's axes) stays above a box that tumbles. Without a target, `position` is a fixed point
  and the label sits at `position` + `offset`.
- **A label is a text:** `createLabel` returns its [`TextObject`](api:TextObject), so `setText`,
  `setColor`, `setEffect`, `setVisible` and `dispose()` work on it, and it takes a text's props
  (`size`, `sizing`, `orientation`, `anchor`, `effects`…) with other defaults: `SCREEN`, 14 px,
  `BILLBOARD`, `BOTTOM_CENTER` and a plate. A `WORLD` label keeps a text's 1 m.
- **A label follows its target but doesn't live with it.** When the entity is deleted the label
  hides, with a warning in the debug env. Dispose of it with whatever deletes the target, or tie
  them with [`bindTextToEntity`](api:bindTextToEntity) (an entity holds one text).
- **`occlusion`**: `DEPTH` (the default) hides the label behind what's in front of it, `NONE`
  draws it over everything. The station labels two posts behind a wall at the same height, one
  each way:

<<< src/app/scenes/textShowcase/textShowcaseLabels.ts#text-label-occlusion

From the station's camera the wall's top cuts the `DEPTH` label, and the `NONE` one is drawn over
the wall. Labels sort with the other transparent objects: give an on-top label a higher
`renderOrder` when one drawn after it covers it.

### Plates and distance fades

Any text can have a plate and a distance fade, not only a label: `plate` and `distanceFade` in
[`createText`](api:createText)'s props, `setPlate` and `setDistanceFade` on the handle. A label's
are its `plate` (on by default, `null` for none) and its `fade`.

```ts
import { createText } from 'aekasha/text';

const sign = createText({ text: 'Workshop', font: 'plexSans', size: 0.3, orientation: 'BILLBOARD_Y' });
sign.setPlate({ color: '#102030', padding: { x: 0.5, y: 0.25 }, radius: 0.3 });
sign.setDistanceFade({ near: 20, far: 35 });
sign.setPlate({ opacity: 0.9 }); // a value: the colour and padding stay
sign.setDistanceFade(null); // off
```

- **The plate** ([`TextPlate`](api:TextPlate)) is a rounded rectangle behind the text's box (its
  lines' widths, ascender to descender), grown by `padding` em (`{ x: 0.4, y: 0.2 }`, or one
  number for both), its corners `radius` em (0.25), `color` black at an `opacity` of 0.8. It's
  drawn in the text's own draw, computed by the shader with no texture, its edge a pixel's ramp
  at any size. With a plate the `anchor` is the plate's box: `BOTTOM_CENTER` puts the plate's
  bottom edge at the text's position.
- **The distance fade** ([`TextDistanceFade`](api:TextDistanceFade)) keeps the text whole up to
  `near` metres from the camera (10) and fades it smoothly to nothing at `far` (40), from the
  text's position. It runs on the GPU: no CPU work a frame, and a text faded out draws nothing.
- As with an effect, turning either on or off moves the text to another batch; a value (a colour,
  a distance, the radius) rewrites its row, and a padding lays it out again.

::: warning A plate over a bright sky
Texts blend before the tone mapping, so a partly transparent plate over a bright HDR sky reads
paler than its opacity: at 0.6, a black plate came out lighter than the sky's grey in the
showcase. Keep a plate that may be seen against the sky at 0.8 or more.
:::

### Leader lines

`leader: true` in a label's props, or [`setLabelLeader`](api:setLabelLeader)`(label, true)`, draws
a line from the labelled point (the target's position, or a fixed label's `position`) to the
label's anchor, the plate's bottom edge. The station's crate, platform and falling box each have
one.

- **Every leader is one line** of the [`lines()`](hub:features/lines) feature, one draw, refilled
  only on a frame when an end moved. Without `lines()` installed the leaders are off, logged once.
- [`setLabelLeaderStyle`](api:setLabelLeaderStyle) styles them all: `color` (white), `opacity`
  (0.85), `width` in CSS pixels (1.5) and `depthTest` (on).
- A leader isn't drawn while its label is hidden, or faded past the middle of its distance fade:
  the line has one opacity, so it can't fade with its label.

### A label as an entity

[`createLabelEntity`](api:createLabelEntity) makes the labelled point an entity: its transform
places it, parenting moves it (make it a child of what it labels), and the label floats `offset`
metres from it along the world's axes. Deleting the entity disposes the label, and disposing the
label deletes the entity.

```ts
import { createLabelEntity } from 'aekasha/text';

// A waypoint: the entity at the spot, its label 2 m above it
const waypointId = createLabelEntity(
  { text: 'Camp', font: 'plexSans', position: { x: 12, y: 0, z: -30 }, offset: { x: 0, y: 2, z: 0 } },
  { appId: 'waypointCamp' }
);
```

### Nameplates

A nameplate is a label over a character, upright and fading with distance: a recipe, not an API.

```ts
import { bindTextToEntity, createLabel } from 'aekasha/text';

const nameplate = createLabel({
  text: 'Mira',
  font: 'plexSans',
  target: npcId,
  offset: { x: 0, y: 2.1, z: 0 }, // above the head
  orientation: 'BILLBOARD_Y', // upright when the camera looks down
  size: 13,
  fade: { near: 12, far: 25 }, // gone before it outgrows the character
});
bindTextToEntity(nameplate, npcId); // goes when the NPC is deleted
```

- **`BILLBOARD_Y`** turns it about the world's up only, so it stays upright when the camera looks
  down on the character; a `BILLBOARD` one would tilt back with the camera.
- **Screen pixels or metres:** in screen pixels it stays readable at any distance, so far away
  it's larger than the character it names, and the distance fade takes it away first. In metres
  (`sizing: 'WORLD'`, `size: 0.25`) it shrinks with its character instead, and the fade is where
  it gets too small to read.
- **A health bar** under it, or anything the player points at or clicks, is the UI kit's: a
  [`createResourceBar`](api:createResourceBar) in a
  [world anchor](hub:features/ui-kit/game#world-anchors) on the same entity.

### HTML or MSDF labels

The UI kit's [world anchors](hub:features/ui-kit/game#world-anchors) are the other way to put a
label in the world: HTML over the canvas, moved to its entity every frame. Pick by what the label
has to do:

| Pick HTML world anchors when…                    | Pick MSDF labels when…                                     |
| ------------------------------------------------ | ---------------------------------------------------------- |
| It's interactive (buttons, focus, hover)         | It's only read                                             |
| Screen readers must read it                      | It must hide behind walls (`occlusion: 'DEPTH'`)           |
| It needs rich layout (icons, bars, mixed styles) | It must be in snapshots, PostFX or a viewport              |
| A handful at a time                              | Dozens to thousands at once                                |
| It's a HUD element                               | It lives in the world (signs, damage numbers)              |

- **An MSDF label is pixels in the 3D picture:** assistive tech doesn't read it, nothing focuses
  or selects it, and its look is the text's options, not CSS. A world anchor is the DOM's: all of
  CSS, but on top of the canvas, never behind a wall, and out of the canvas's snapshots.
- **The cost lands in different places.** HTML anchors cost the main thread: each is an element
  the browser restyles and lays out when it moves. MSDF labels cost the GPU: one draw per font
  and style, paying for the pixels their plates and glyphs cover. With 1,000 labels of 12
  characters moving across the view (14 px, on plates; macOS, Chrome, an Apple GPU):

  |                                         | MSDF labels      | HTML world anchors                 |
  | --------------------------------------- | ---------------- | ---------------------------------- |
  | The page's main thread a frame          | 2.3 ms (WebGL2: 3.2) | 3.9 ms (WebGL2: 3.8)           |
  | Of it, the labels' own work             | 0.4 ms (0.8)     | 1.4 ms: the sync and style, layout |
  | The scene's GPU frame, against no label | +2.7 ms (+4.4)   | +0.3 ms (none)                     |

  At 2,000 the anchors' main thread is 6 ms against the MSDF labels' 3.6 to 4, and the MSDF
  labels' GPU cost +7.5 ms (WebGL2: +13.8): 1,000 labels at 14 px already cover the view about
  1.4 times over, still or moving alike. The browser's compositing of the anchors is in neither
  figure. Thousands of labels on screen at once cost either way: a distance fade (MSDF) or a
  `maxDistance` (HTML) keeps the count drawn small. Techniques'
  [labels against world anchors](hub:techniques/text-fonts#labels-against-html-world-anchors)
  has the figures at 1,000 and 2,000 on both backends.
- **On a desktop GPU the main thread decides.** On AMD RDNA 3 (Windows, Chrome) the same 1,000
  labels cost the main thread +0.8 ms as MSDF labels and +2.9 ms as anchors, over no label, and
  the MSDF labels' GPU time was within the noise; at 2,000, +1.4 ms and +6.6 ms (see
  [Performance](#performance)).
- **See both:** the showcase's HTML / CSS station gives the Labels station's crate, moving
  platform and falling box world anchors in place of MSDF labels, a cart a nameplate and a post
  behind a wall an anchor that stays on top of it, with CSS effects beside them (an outline with
  `-webkit-text-stroke`, a glow with `text-shadow`, a blur with `filter`, a pulse with
  `@keyframes`, a fade with a `transition`), and this table on a board; the example's
  [HTML / CSS station](hub:examples/text#the-html-css-station) has its code.
- They mix: a nameplate's name as an MSDF label, its health bar as a world anchor.

## Screen text

Damage numbers, pickups, "+25 gold": text that appears and goes many times a second. A pool
([`createTextPool`](api:createTextPool)) draws it: a fixed number of slots in one batch of its
own, a spawn written into a slot, its motion and fade run by the shader. The showcase's Screen
text station has three pools:

<<< src/app/scenes/textShowcase/textShowcaseScreenText.ts#text-pools

A target dummy is hit every half second, each hit a number, a crit bigger and higher, a heal with
its sign or a miss as a word:

<<< src/app/scenes/textShowcase/textShowcaseScreenText.ts#text-pool-spawns

- **A spawn** (`spawn({ text, position, … })`, or `spawnNumber(value, { position, … })`) takes a
  free slot, else the oldest spawn's, and writes into it without allocating: pass a colour as a
  number or a `THREE.Color` (a CSS string is parsed once and kept). `spawnNumber` formats the
  number itself, with `decimals`, `sign` (`'NEGATIVE'`, the default, or `'ALWAYS'` for `+18`),
  `prefix` and `suffix` (`+25 gold`), so a hit makes no string. Each returns `false` when it's
  refused (a number that isn't finite, a disposed pool).
- **The motion** is each spawn's, its defaults the pool's: `rise` and `drift` (em up and right
  over its life, eased out; a negative drift goes left), `scale` (`{ from, to }`: 1.5 to 1 pops),
  `lifetime` (ms, 1,000) and `fadeOut` (its last ms: the lesser of 300 and the lifetime). The CPU
  writes a spawn once; the shader moves, scales and fades it from its start, and it's gone at the
  end of its lifetime. The distances are in em, so they grow with the pool's `size`.
- **The pool's options** are the spawns' look: `font`, `size` (16 CSS pixels, or metres with
  `sizing: 'WORLD'`, as the station's gold), `orientation` (`BILLBOARD`), `anchor`
  (`MIDDLE_CENTER`), `letterSpacing` and `effects` (any of the six, one set of values for every
  spawn, which `setEffect` changes). `capacity` is the spawns alive at once (32, up to 4,096) and
  `maxGlyphs` a spawn's glyphs at most (8, up to 256: a longer one is cut, with a warning). A pool
  has no plate or distance fade.
- **Over the world by default:** `depthTest` is off (a number spawned at a hit point on a wall
  would be half hidden by it) and `renderOrder` is 1, so the spawns draw after the world's texts
  and other transparent objects.
- **On the effects' clock:** a spawn starts at its first drawn frame, follows the play speed and
  waits while the game is paused (see [The effects' clock](#the-effects-clock)). Reduced motion
  scales the rise, drift, change of scale and fade out by the UI kit's motion factor, not the
  lifetime.
- **Its life:** `clear()` removes every spawn at once and `dispose()` the pool; a scene exit
  disposes the pools that aren't `persistent`. A pool is no entity and its spawns aren't texts
  (`getText` doesn't find them). It throws, as `createText` does, without `text()` or with a font
  that isn't loaded.
- **What it costs:** the pool's renderer is a chunk of its own
  ({{sbp:app.chunk:assets/TextPoolRenderer.js}}), downloaded with the first pool. A frame with
  spawns uploads the slots from its first spawned one to its last; once the last spawn has ended
  the batch isn't drawn at all.

## Text on meshes

A text painted onto a surface (FRAGILE on a crate, a number round a barrel, a serial number on
every crate of a material) is a decal, not a text: a `TEXT` source of the
[`decals()`](api:decals) feature, drawn from the same font atlas, with an outline, worn paint, a
raised paint edge, stencil gaps and a glow from the distance field. It needs `text()` listed
before `decals()`. See the Decals page's [Text decals](hub:features/decals#text-decals).

## How texts are drawn

- **A batch** draws many texts as one instanced draw, a quad per glyph: texts of one font,
  orientation, sizing, blend, depth test and render order share it. Texts in metres placed in the
  world are batched by the 32 m cell of the ground (x and z) they stand in, and a cell out of view
  isn't drawn. Texts attached to an entity or an Object3D, and `SCREEN` texts, have a batch of
  their own per key, drawn wherever they are.
- **The cost is mostly the glyphs' quads.** Measured on an Apple GPU with texts of 12 glyphs
  filling the view: 1,000 texts +0.17 ms of GPU time on WebGPU, 10,000 about +4.6 ms (on AMD
  RDNA 3 +0.07 ms: see [Performance](#performance)); the same 10,000 behind the camera about
  nothing. A static text costs nothing on the CPU; an attached one about 0.3 µs a frame, moved or
  not. Techniques'
  [drawing cost table](hub:techniques/text-fonts#the-drawing-cost-table) has every case
  on both backends.
- **A text moved every frame** with `setLocalTransform` re-uploads its batch's whole table (64
  bytes a text, every world text of its key): attach a moving text to an entity or an Object3D
  instead, whose texts have a table of their own.
- **`blend`**: `AUTO` (the default) is `BLEND`: the edge is blended over what's behind it and
  doesn't write depth, so texts sort with the transparent objects (`renderOrder` orders them).
  `ALPHA_TO_COVERAGE` writes depth and needs no sorting, but draws a dark rim over a bright
  background: use it over dark surroundings only.
- **`depthTest: false`** draws a text over whatever would hide it: a marker seen through walls.
- `visible: false` and an opacity of 0 draw nothing, but the text's quads still run: dispose of
  texts nobody will see again.

## Performance

What texts cost on a desktop GPU: the showcase's measurement station, every case in one run of
its bench (Windows, Chrome 157, AMD RDNA 3, a 1600 × 900 view at a device scale of 1, the median
of 3 pages a case, the debug env on the dev server). Each figure is against the same scene without
the texts or labels, except the text sync, the texts' system's own time a frame; within about
±0.05 ms is noise.

| Case                                                 | Figure      |   WebGPU |   WebGL2 |
| ---------------------------------------------------- | ----------- | -------: | -------: |
| 1,000 world texts in view (12 glyphs each)           | GPU frame   | +0.02 ms | −0.02 ms |
|                                                      | Main thread | +0.27 ms | +0.02 ms |
| 10,000 world texts in view                           | GPU frame   | +0.07 ms | +0.15 ms |
|                                                      | Main thread | +2.68 ms | +0.33 ms |
| 10,000 world texts behind the camera                 | GPU frame   | +0.01 ms | +0.01 ms |
| `setText` on 100 of 1,000 texts a frame              | Text sync   |  0.15 ms |  0.15 ms |
| 1,000 texts attached to entities, all moving         | Text sync   |  0.30 ms |  0.28 ms |
| All six effects on 10,000 texts (`plexSansDisplay`)  | GPU frame   | +0.03 ms | +0.09 ms |
| 1,000 MSDF labels on moving entities (14 px, plates) | Main thread | +0.79 ms | +0.64 ms |
|                                                      | GPU frame   | +0.04 ms | −0.02 ms |
| 1,000 HTML world anchors on the same entities        | Main thread | +2.89 ms | +2.92 ms |
| 2,000 MSDF labels                                    | Main thread | +1.44 ms | +1.21 ms |
| 2,000 HTML world anchors                             | Main thread | +6.55 ms | +6.68 ms |

- **On a desktop GPU text is cheap:** 10,000 texts filling the view are about 0.2 ms of GPU time
  or less, all six effects included. The other figures on this page are an Apple GPU's (a MacBook,
  Chrome), 35 to 65 times these for the same cases: a smaller, tile-based GPU, whose WebGPU timer
  also overestimates ([GPU timer on WebGPU](hub:issues/gpu-timer-webgpu-frame-sum)). Plan for the
  smallest GPU you ship to.
- **On WebGPU the CPU pays for the texts in view:** the render's submit grows from 0.28 ms to
  2.94 with 10,000 texts in view while their GPU frame stays at 0.22 ms; WebGL2's is 0.60 ms. It
  isn't explained yet:
  [the render submit grows with texts in view](hub:issues/text-webgpu-render-submit-grows-with-texts-in-view).
  Texts behind the camera cost neither.
- **HTML anchors cost the main thread about 4 times what MSDF labels do**, and the MSDF labels
  almost no GPU time here: pick by what the label does ([HTML or MSDF labels](#html-or-msdf-labels)),
  not by its cost, until a thousand or so.
- Fonts cost their atlas's VRAM and download ([What a font costs](#what-a-font-costs)), a
  dynamic font its pages and subset too
  ([What a dynamic font ships](#what-a-dynamic-font-ships)), text decals their samples where they
  lie (the Decals page's
  [What text decals cost](hub:features/decals#what-text-decals-cost)).

Techniques' [at a glance](hub:techniques/text-fonts#at-a-glance) table has these with
the text decals and the decal bake, and its detailed tables each case on the Apple GPU.

::: dev-only Measuring it again
The measurement station is the showcase built for one case
(`/?isDebug=true&startScene=textShowcase&textMeasure=<case>`); the bench runs every case on both
backends and prints the tables: `npx tsx devTools/bench/textMeasure.ts --suites
world,behind,setText,followers,effects,labels,decals,decalBake --label-counts 1k,2k` (its options:
[its header](repo:devTools/bench/textMeasure.ts)).
:::

## Scene changes

A scene exit disposes every text that isn't `persistent` or tied to an entity, which goes with its
entity: a text made by scene code needs no cleanup of its own. A persistent text keeps its font's
atlas while it lives, whichever scene loaded the font. A batch emptied by the exit is kept through
the next load, so a reload, or a scene drawing the same font, doesn't build its shader again.

## Debugging

The debug drawer's **Text** tab lists every text (a search by id, name or string; its glyphs, font
and size; a visibility toggle) and opens a text's edit window: every option, its position and
rotation, its box and batch. "Show text boxes" outlines each text where it's drawn. The Batches
pane shows each batch's font, variant (its effects included), cell and fill, and a font's row
opens its atlas at 1:1 with a channel picker (the RGB median, each channel, the true distance in
alpha). A dynamic font's row shows its atlas and runtime glyphs and its pages, and its window
adds them live: the glyphs in use and idle, the requests, the evictions, the characters queued,
evicted, without room or not in its subset, any page to show, and "Evict idle glyphs".

### Debug text

Debug code can write at a point in the world, from `aekasha/debug`:

```ts
import { drawDebugText } from 'aekasha/debug';

// In a _dbg__ module's system, every frame
drawDebugText(body.position, `v=${speed.toFixed(1)}`, { color: '#00ff00', size: 12 });
```

- **Immediate mode:** [`drawDebugText`](api:drawDebugText) draws its text in this frame's render
  only, so call it every frame it should show. It's 12 screen pixels, faces the camera, is set in
  `plexMono` on a dark plate (an outline alone didn't read over a bright sky) and draws over
  everything unless `onTop` is false; `color`, `size` and `anchor` are its other options
  ([`DebugTextOptions`](api:DebugTextOptions)).
- **Debug builds only:** outside the debug env it returns at once, and a production build has
  none of it (`yarn verify:baselines` checks). Its first call loads it, so that call and the ones
  until it's in draw nothing. It needs `text()` (without it, one log line) and the toolkit's
  `plexMono`, which has ASCII only.
- **Keep the calls in debug code** (see
  [Load it only in debug builds](hub:features/debug-suite#load-it-only-in-debug-builds)): the call
  costs nothing in production, but the string you build for it still is.
- **When it shows:** a call from a system up to `APP_RENDER_SYNC` draws in its own frame, one from
  `LATE_MAIN` (after the render) in the next. While the app loop is paused the `APP_*` stages don't
  run, so text drawn from them stops; draw from `MAIN` or `LATE_MAIN` to keep it. A frame draws
  1,024 calls and 4,096 glyphs at most; past them a call is dropped, with a warning.

The debugger's own overlays draw with it, each a checkbox off by default and saved with its tab:

- the ECS tab's **Entity names (default world)**: each entity in view that has an object, named
  by its fixed app id, else its object's name, else `#<id>`, within **Entity names radius (m)**
  (30) of the camera;
- the Physics API tab's **Names and states (debug text)**, in Bodies (live): each body's name and
  state (`awake`, `sleeping`, `kinematic`, `fixed`, `disabled` or a simulation tier's) in its
  wireframe colour, within 50 m;
- the Spatial index tab's **Show cell counts (debug text)**, per domain in Visualizer: each
  occupied cell's member count on its floor, within 150 m.

## Fonts

A font is a `*.font.json` next to its font file. The toolkit's `plexSans`:

<<< src/toolkit/fonts/plexSans/plexSans.font.json

- **`fileName`** is a static TTF, OTF or WOFF, relative to the JSON. A WOFF2 and a variable font
  are refused, with a message naming what to use instead (the family's static files, or a cut
  with `fonttools`: [Formats](hub:techniques/text-fonts#formats)).
- **`type`** is the atlas: `MTSDF` (the default: sharp corners from three channels, and the true
  distance in alpha for soft outlines, glows and shadows), `MSDF` (the sharp corners only) or
  `SDF` (one channel, a quarter of the memory, rounder corners).
- **`charset`** is what the atlas holds: `presets` (`DIGITS`, `ASCII`, `LATIN_1`,
  `LATIN_EXT_A`, `GREEK`, `CYRILLIC`, `PUNCTUATION`), `chars`, `charsFromFiles` (a strings file:
  every character of a text file, every string of a JSON file) and `collectFromScenes`. Space and
  `fallbackGlyph` (`?`, drawn for a character the atlas lacks) are always in. A character the font
  doesn't have is dropped with a warning.
- **`size`** is the em in atlas pixels: the detail the field keeps, not the size text draws at (a
  48 px atlas draws a 400 px headline sharp). **`pxRange`** is how far the field reaches past the
  outline, both sides together: an effect reaching out from the edge (an outline, a glow) can be
  `0.45 × pxRange` atlas pixels wide (see [How far an effect reaches](#how-far-an-effect-reaches)).
- **`kerning`** writes the font's kerning between the atlas's characters (most of the layout's
  size). **`atlas`** limits the page (`maxSize`, a power of two up to 8192) and pads each glyph.

Each has a description in the JSON Schema, so an editor completes and checks the file from its
`$schema` line.

### What a font costs

The atlas is lossless (`R8G8B8A8_UNORM`, or `R8_UNORM` for `SDF`, with zstd) and has no mips:
a GPU block format's error, or a blurred mip, would move the outline. So its VRAM is width ×
height × 4 bytes. Measured on IBM Plex Sans Medium at the default size: `ASCII` (95 glyphs) is a
512² atlas, 1 MiB on the GPU and 178 KiB to download; `ASCII` and `LATIN_1` (191) 1024 × 512,
2 MiB, 372 KiB, plus a 47 KiB layout (10 KiB gzipped); with Latin Extended-A, Greek and Cyrillic
(507 glyphs) 1024², 4 MiB, 872 KiB. The encode warns past a 2048² atlas or 2,000 glyphs. The
technique page's [atlas cost table](hub:techniques/text-fonts#the-atlas-cost-table) has every
charset at 32, 48, 64 and 96 px.

### Collecting the characters scenes write

With `"collectFromScenes": true`, the gather adds every character a scene's texts write with the
font (its JSON `texts`, its [text decals](hub:features/decals#text-decals) and its materials'
text decals; the save entries of its texts and decals and the debug scenes' included) to
`src/generated/fontCharsets.json`,
which the encode reads. The gather never encodes: a new character makes the font stale, and the
gather warns, naming the font, the characters, the scenes and `yarn assets --only <id>`. Until
then the text draws the fallback glyph, and `yarn build` fails on a stale font a shipped scene
writes. Text your code builds (a score) isn't in the data: name its characters in `chars` or a
strings file. Text nobody can know at build time (a player's name) needs a
[dynamic font](#dynamic-fonts).

::: note
A material's text decals are collected from its JSON as written: a material's save entries
(`__saveData`) aren't applied to the collection yet.
:::

## Dynamic fonts

A player's name, a chat line or a language added later holds characters no atlas was made with.
A dynamic font makes them while the app runs: it ships its atlas like any font, plus a subset of
its font file, and a character the atlas lacks is drawn as the fallback glyph for a frame or two,
then as itself, once the assets worker has made it from the subset. `dynamic` in the font's JSON
is all it takes (the showcase's Plex Sans: an ASCII atlas, the rest of Latin, Greek and Cyrillic
at runtime):

<<< src/app/scenes/textShowcase/plexSansDynamic.font.json {14-16}

A text in it is any text, from code or a scene JSON. The showcase's name board is set in Plex Sans
JP, whose `dynamic` adds kana and kanji, and a UI kit text field writes into it at every
keystroke:

<<< src/app/scenes/textShowcase/textShowcaseDynamic.ts#text-dynamic-name

<<< src/app/scenes/textShowcase/textShowcaseDynamic.ts#text-dynamic-field

- **`scripts`** ([`FontDynamicScript`](api:FontDynamicScript)) is what the runtime can add:
  `LATIN` (ASCII, Latin-1, Latin Extended-A, -B and Additional, punctuation and currency),
  `GREEK`, `CYRILLIC`, `KANA` (hiragana, katakana, CJK punctuation and the fullwidth forms),
  `JOYO_KANJI` (the 2,136 jōyō kanji) and `JINMEIYO_KANJI` (the 864 kanji of given names). The
  kanji are Japan's official lists, not a Unicode block: Plex Sans JP's kanji would be about 3 MB
  of subset. A character the font doesn't have isn't in the subset, and keeps the fallback.
- **`maxPages`** (1 to 16, default 4) is how many pages its glyphs may fill (see
  [Pages and eviction](#pages-and-eviction)).
- **Put what you know in the atlas** (`charset`): an atlas glyph is there from the first frame, an
  MTSDF with sharp corners, and costs no worker time. The dynamic glyphs are for the rest.

### What a dynamic font ships

- **Two more files**, which the encoder writes beside the atlas and its layout and the app
  downloads with the font's first runtime glyph, not before: the font's subset (a TrueType file of
  the scripts' characters the atlas lacks, without hinting or layout tables) and its kerning pairs
  with a subset character. Measured, gzipped: Plex Sans with Latin, Greek and Cyrillic past an
  ASCII atlas (730 characters) a 28.3 kB subset and a 21.8 kB kerning file; Plex Sans JP with
  every script (3,866 characters) a 565 kB subset (Latin, Greek and Cyrillic 23 kB, kana 28, the
  jōyō kanji 350, the jinmeiyō kanji 156) and 17.7 kB of kerning. Pick the scripts your players
  write: the kanji are most of it.
- **The code**, loaded the same way: the runtime side ({{sbp:app.chunk:assets/DynamicFonts.js}})
  with a dynamic font's load, the glyph maker
  ({{sbp:app.chunk:assets/AssetsSwitchGlyphs.js@AssetsWorker}}) in the assets worker with the
  first glyph. An app whose fonts are all static downloads none of it.
- **GPU memory:** a dynamic font draws from pages of 2048² pixels, 16 MiB each (4 MiB for an `SDF`
  font), the first one made by the font's first text, with the atlas copied into its corner.

### When a character comes

- **The fallback first:** a text meeting a character its font's atlas lacks asks the font for it
  (once per character) and draws the fallback glyph meanwhile. The worker reads the subset once,
  makes the characters asked for (up to 64 a request), and the glyphs land on the font's pages at
  the start of a frame (up to 64 a frame), where the texts that waited for them are laid out again:
  they draw their glyphs in the frame they land, kerned.
- **Measured in the showcase** (a desktop with an RDNA 3 GPU, and a phone with an Adreno 6xx, on
  WebGPU and WebGL2 alike): a kanji typed into the field drew 2 frames after it was written (on
  the phone at most 3), a pasted name of 31 new kanji in 4 frames (5 or 6). The texts' own time in
  a frame where glyphs landed was 0.1 ms for a typed character and 0.5 to 0.7 for the 31 (on the
  phone 0.5 and 1.6 to 1.8). The desktop dropped no frame; the phone's few long frames while
  typing were its own (the texts' time never passed 1.3 ms).
- **Make a dynamic font's first text early:** it makes the font's pages (16 MiB) and its shader,
  which cost a phone 2 or 3 frames. A loading screen's text, or a hidden one, does it before the
  player starts typing.
- **Screen text pools ask without waiting:** a spawn draws the fallback, and a later spawn the
  glyph.
- **A character the subset doesn't have** keeps the fallback, named in a warning (debug builds).
  A text has one font, and the engine falls back to no other: a name in two scripts needs a font
  with both. The showcase's Plex Sans JP has Latin and kana, but not every Vietnamese letter
  (`Đặng` keeps two fallbacks), and neither font has Hangul.

### Pages and eviction

- **A full page adds a page**, a layer of one texture, so a text whose glyphs are on two pages is
  still one draw. Adding one cost a phone a frame (22 to 25 ms on WebGPU, up to 118 on WebGL2), so
  it happens rarely: Latin, Greek and Cyrillic fit the first page and at most one more, the jōyō
  kanji two.
- **At `maxPages`, glyphs no text draws make room**, the least recently used first. A glyph a text
  draws is never evicted. A text gives its glyphs back when it changes its string or font, or is
  disposed, so a chat that scrolls on frees what it no longer shows.
- **Full of glyphs in use**, a new character keeps the fallback (warned once) until a text lets
  one go. Raise `maxPages`, or keep fewer characters on screen at once.

### What a dynamic font doesn't do

- **Sharp corners at any size:** a runtime glyph is a single-channel distance field (written into
  every channel, so the effects work on it as on any glyph), not an MTSDF: magnified far past the
  atlas's `size`, its corners round. An atlas glyph keeps them.
- **CFF fonts:** a font whose outlines are CFF (most OTFs) is refused with `dynamic`, with a
  message naming its TrueType-flavoured build (a TTF, or a WOFF made from one).
- **Text decals:** a decal draws from the atlas, not the pages, so a runtime glyph is the fallback
  in a [text decal](hub:features/decals#text-decals) (warned). Put a decal's characters in the
  atlas.
- **Shaping:** a character is a glyph, as in every font here: scripts whose letters join or
  reorder (Arabic, the Indic scripts, Thai) don't draw right.
- **`yarn importFont`** writes a static font: add `dynamic` to its JSON, and the dev server
  encodes it again.
- **The subset is renamed** `AekashaDynamicSubset`, its licence and copyright notices kept: the
  SIL Open Font License counts a subset as a modified font, which may not use the family's
  Reserved Font Name (IBM Plex reserves "Plex"). The subset ships, so the font's licence must allow
  shipping the font itself, not only an atlas (see [Licences](#licences)).

## `yarn importFont`

```sh
yarn importFont ~/Downloads/IBMPlexSans-Bold.woff --charset ASCII,LATIN_1,PUNCTUATION
```

It refuses a WOFF2, a collection, a variable font or a font without the fallback glyph before
writing anything. Then it copies the font into `src/app/fonts/<id>/` (`--into toolkit` for
`src/toolkit/fonts/<id>/`, or a folder under `src/`, a scene's), writes the `*.font.json` with
every default filled in, writes a `LICENSE.txt` from the font's name table when the font names a
licence (it warns when it doesn't), prints how much of each preset the font covers, and encodes
it with `yarn assets --only <id>`:

```text
✓ [importFont] ibmPlexSansBold (src/app/fonts/ibmPlexSansBold/)
  src/app/fonts/ibmPlexSansBold/ibmPlexSansBold.font.json
  src/app/fonts/ibmPlexSansBold/IBMPlexSans-Bold.woff
  src/app/fonts/ibmPlexSansBold/LICENSE.txt
  Covers (* asked for):
    DIGITS         17 / 17
  * ASCII          95 / 95
  * LATIN_1        96 / 96
    LATIN_EXT_A   128 / 128
    GREEK          72 / 72
    CYRILLIC       98 / 98
  * PUNCTUATION    18 / 18
```

The other options: `--id`, `--chars "…"`, `--type`, `--size`, `--force` (overwrite) and
`--no-encode` (the files only). The id defaults to the file's name in camelCase, as above.
Commit the folder, the outputs in `src/public/aek-assets/` and `assets.lock.json`: a clone uses
the committed outputs and needs no encoder.

A font JSON written by hand, or by the debugger's
[Create dialog](hub:features/debug-suite#fonts) (a second JSON over a font file already in the
repo), works the same: save it and the dev server encodes it, or run `yarn assets --only <id>`. Like every asset, run a full `yarn assets` before committing (only it
prunes the outputs it replaced; see [Asset optimization](hub:features/asset-optimization)).

## Loading a font

A scene lists the fonts its code draws with (its JSON texts' fonts are added for it), and they
load with its assets, before its scene code runs:

```json
{
  "id": "myScene",
  "fonts": ["plexSans", "digitsDisplay"]
}
```

The font is the scene's: it's released with the scene once nothing samples its atlas. A font no
scene lists loads from code, in the calling scene's ownership, or kept for the whole app with
`isPersistent`:

```ts
import { getFont, getFontGlyphIndex, getFontKerningKey, loadFontAsync } from 'aekasha/text';

const mono = await loadFontAsync('plexMono', { isPersistent: true });

// A scene's font, once its scene has loaded
const font = getFont('plexSans');
if (font) {
  const a = getFontGlyphIndex(font, 'A'.codePointAt(0)!);
  const advance = font.advances[a]; // in em
  const kerning = font.kerning.get(getFontKerningKey(0x41, 0x56)) ?? 0; // "AV", in em
}
```

- [`FontData`](api:FontData) is the layout in typed arrays by glyph index, in code point order:
  `advances`, `planeRects` (each glyph's quad in em from the pen on the baseline) and
  `atlasRects` (its tile in the atlas's UV, `v` from the top), the line `metrics`
  ([`FontMetrics`](api:FontMetrics)), the kerning in em and the `atlas` texture. Read it, never
  write it: every reader shares it.
- [`getFontGlyphIndex`](api:getFontGlyphIndex) falls back to the fallback glyph for a code point
  the atlas lacks. Pass code points (`codePointAt`), not UTF-16 units.
- The atlas is an ordinary registered texture, `font:<id>`, so the Assets and GPU memory debug
  tabs list it. A second load returns the loaded font, and two at once share one load.
- A production build has only the fonts its shipped scenes list: `loadFontAsync` of another one
  rejects. Re-check your scene after the await: a scene switch meanwhile releases what the left
  scene loaded.

## The toolkit's fonts

Four fonts of IBM Plex (SIL Open Font License 1.1), each in `src/toolkit/fonts/<id>/` with its
`LICENSE.txt` and the licence's text, `OFL.txt`:

| Font              | Face                             | Characters                                                        | Atlas      |
| ----------------- | -------------------------------- | ----------------------------------------------------------------- | ---------- |
| `plexSans`        | IBM Plex Sans Medium             | `ASCII`, `LATIN_1` and `€–—…“”‘’•°`: 200 glyphs                   | 1024 × 512 |
| `plexMono`        | IBM Plex Mono Regular            | `ASCII`: 95 glyphs                                                | 512²       |
| `digitsDisplay`   | IBM Plex Sans Bold               | `DIGITS`: 18 glyphs, for damage numbers and timers                | 256²       |
| `plexSansDisplay` | IBM Plex Sans Bold, `pxRange` 16 | `ASCII`, `Ææ` and `€–—…“”‘’•°`: 107 glyphs, for titles with glows | 512²       |

They're `MTSDF` at 48 px, `plexSansDisplay` with twice the others' distance range: an effect
reaching out from the glyphs' edge (an outline, a glow) goes 0.15 em with it, 0.075 with the
others (see [How far an effect reaches](#how-far-an-effect-reaches)). A scene names one by id like
its own.

## Licences

A static font's file never ships: a build copies only the atlas and the layout. But the atlas
holds the glyphs' shapes, so the font's licence decides whether you may ship it in an app: open
licences (the OFL of most of Google Fonts and IBM Plex) allow it, a foundry's desktop licence
often doesn't. A dynamic font ships a subset of its file too, renamed (see
[What a dynamic font doesn't do](#what-a-dynamic-font-doesnt-do)): its licence must allow
embedding the font itself. Fonts for 3D text has the
[checklist](hub:techniques/text-fonts#licences).

## Key APIs

- [`text`](api:text): the feature.
- [`createText`](api:createText), [`getText`](api:getText) and [`TextObject`](api:TextObject),
  with [`TextProps`](api:TextProps), [`TextAttachment`](api:TextAttachment) and
  [`TextLocalTransform`](api:TextLocalTransform); the options' types
  [`TextSizing`](api:TextSizing), [`TextOrientation`](api:TextOrientation),
  [`TextAlign`](api:TextAlign), [`TextAnchor`](api:TextAnchor) and [`TextBlend`](api:TextBlend).
- [`createTextEntity`](api:createTextEntity) with [`TextEntityProps`](api:TextEntityProps),
  [`bindTextToEntity`](api:bindTextToEntity) and [`getTextForEntity`](api:getTextForEntity);
  a scene's texts are [`TextEntityDef`](api:TextEntityDef)s.
- The effects: [`TextEffects`](api:TextEffects) with [`TextOutline`](api:TextOutline),
  [`TextPulse`](api:TextPulse), [`TextGradient`](api:TextGradient), [`TextGlow`](api:TextGlow)
  and [`TextShadow`](api:TextShadow); [`TextEffectName`](api:TextEffectName) for `setEffect`;
  [`setTextEffectClock`](api:setTextEffectClock) for the pulses' and fades' time.
- Plates and distance fades: [`TextPlate`](api:TextPlate) and
  [`TextDistanceFade`](api:TextDistanceFade); a target's position only:
  [`TextFollow`](api:TextFollow).
- Labels: [`createLabel`](api:createLabel) and [`createLabelEntity`](api:createLabelEntity), with
  [`LabelProps`](api:LabelProps), [`LabelEntityProps`](api:LabelEntityProps),
  [`LabelOptions`](api:LabelOptions) and [`LabelOcclusion`](api:LabelOcclusion); leaders:
  [`setLabelLeader`](api:setLabelLeader), [`hasLabelLeader`](api:hasLabelLeader) and
  [`setLabelLeaderStyle`](api:setLabelLeaderStyle) with [`LabelLeaderStyle`](api:LabelLeaderStyle).
- Screen text: [`createTextPool`](api:createTextPool) and [`TextPool`](api:TextPool), with
  [`TextPoolProps`](api:TextPoolProps), [`TextSpawn`](api:TextSpawn),
  [`TextNumberSpawn`](api:TextNumberSpawn), [`TextSpawnOptions`](api:TextSpawnOptions),
  [`TextSpawnScale`](api:TextSpawnScale) and [`TextNumberSign`](api:TextNumberSign).
- Debug text, on `aekasha/debug`: [`drawDebugText`](api:drawDebugText) and
  [`DebugTextOptions`](api:DebugTextOptions).
- [`preloadTextRendererAsync`](api:preloadTextRendererAsync).
- [`loadFontAsync`](api:loadFontAsync) and [`getFont`](api:getFont), with
  [`FontData`](api:FontData) and [`FontMetrics`](api:FontMetrics).
- [`getFontGlyphIndex`](api:getFontGlyphIndex) and [`getFontKerningKey`](api:getFontKerningKey).
- The asset's types: [`FontAsset`](api:FontAsset), [`FontType`](api:FontType),
  [`FontCharsetPreset`](api:FontCharsetPreset), [`FontDynamicScript`](api:FontDynamicScript)
  (a dynamic font's `scripts`) and [`SceneFontDef`](api:SceneFontDef).

## Read more

- Techniques: [Fonts for 3D text](hub:techniques/text-fonts): the atlas types, the
  drawing, effects and atlas cost tables, charsets, choosing `size` and `pxRange`, licences and
  the checklist.
- Text painted on meshes: the Decals page's [Text decals](hub:features/decals#text-decals).
- The example: the [text showcase](hub:examples/text), a station for each part of this page.
- The API reference: [`aekasha/text`](hub:documentation/aekasha/text).

::: claude-md
:::
