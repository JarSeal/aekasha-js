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
  `setAnchor`, `setMaxWidth`, `setVisible`, `setLocalTransform`, `attach` and the rest change it,
  and `dispose()` removes it.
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

## How texts are drawn

- **A batch** draws many texts as one instanced draw, a quad per glyph: texts of one font,
  orientation, sizing, blend, depth test and render order share it. Texts in metres placed in the
  world are batched by the 32 m cell of the ground (x and z) they stand in, and a cell out of view
  isn't drawn. Texts attached to an entity or an Object3D, and `SCREEN` texts, have a batch of
  their own per key, drawn wherever they are.
- **The cost is mostly the glyphs' quads.** Measured on an Apple GPU with texts of 12 glyphs
  filling the view: 1,000 texts +0.17 ms of GPU time on WebGPU, 10,000 about +4.6 ms; the same
  10,000 behind the camera about nothing. A static text costs nothing on the CPU; an attached one
  about 0.3 µs a frame, moved or not. The handbook's
  [drawing cost table](repo:docs/techniques/text-fonts.md#the-drawing-cost-table) has every case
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

## Scene changes

A scene exit disposes every text that isn't `persistent` or tied to an entity, which goes with its
entity: a text made by scene code needs no cleanup of its own. A persistent text keeps its font's
atlas while it lives, whichever scene loaded the font. A batch emptied by the exit is kept through
the next load, so a reload, or a scene drawing the same font, doesn't build its shader again.

## Debugging

The debug drawer's **Text** tab lists every text (a search by id, name or string; its glyphs, font
and size; a visibility toggle) and opens a text's edit window: every option, its position and
rotation, its box and batch. "Show text boxes" outlines each text where it's drawn. The Batches
pane shows each batch's font, variant, cell and fill, and a font's row opens its atlas at 1:1 with
a channel picker (the RGB median, each channel, the true distance in alpha).

## Fonts

A font is a `*.font.json` next to its font file. The toolkit's `plexSans`:

<<< src/toolkit/fonts/plexSans/plexSans.font.json

- **`fileName`** is a static TTF, OTF or WOFF, relative to the JSON. A WOFF2 and a variable font
  are refused, with a message naming what to use instead (the family's static files, or a cut
  with `fonttools`: [Formats](repo:docs/techniques/text-fonts.md#formats)).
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
  outline, both sides together: an outline or glow can be `pxRange / 2` atlas pixels thick.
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
handbook's [atlas cost table](repo:docs/techniques/text-fonts.md#the-atlas-cost-table) has every
charset at 32, 48, 64 and 96 px.

### Collecting the characters scenes write

With `"collectFromScenes": true`, the gather adds every character a scene's texts write with the
font (their save entries and the debug scenes' included) to `src/generated/fontCharsets.json`,
which the encode reads. The gather never encodes: a new character makes the font stale, and the
gather warns, naming the font, the characters, the scenes and `yarn assets --only <id>`. Until
then the text draws the fallback glyph, and `yarn build` fails on a stale font a shipped scene
writes. Text your code builds (a score, a player's name) isn't in the data: name its characters
in `chars` or a strings file.

::: note
The collection reads scene JSON texts now; text decals add theirs when they arrive.
:::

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

A font JSON written by hand works the same: save it and the dev server encodes it, or run
`yarn assets --only <id>`. Like every asset, run a full `yarn assets` before committing (only it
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

They're `MTSDF` at 48 px, `plexSansDisplay` with twice the others' distance range: an effect reaching out from the glyphs' edge (an outline, a glow) goes 0.15 em with it, 0.075 with the others. A scene names one by id like its own.

## Licences

The source font never ships: a build copies only the atlas and the layout. But the atlas holds the
glyphs' shapes, so the font's licence decides whether you may ship it in an app: open licences
(the OFL of most of Google Fonts and IBM Plex) allow it, a foundry's desktop licence often
doesn't. The handbook has the
[checklist](repo:docs/techniques/text-fonts.md#licences).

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
- [`preloadTextRendererAsync`](api:preloadTextRendererAsync).
- [`loadFontAsync`](api:loadFontAsync) and [`getFont`](api:getFont), with
  [`FontData`](api:FontData) and [`FontMetrics`](api:FontMetrics).
- [`getFontGlyphIndex`](api:getFontGlyphIndex) and [`getFontKerningKey`](api:getFontKerningKey).
- The asset's types: [`FontAsset`](api:FontAsset), [`FontType`](api:FontType),
  [`FontCharsetPreset`](api:FontCharsetPreset) and [`SceneFontDef`](api:SceneFontDef).

## Read more

- The handbook: [Fonts for 3D text](repo:docs/techniques/text-fonts.md): the atlas types, the
  drawing and atlas cost tables, charsets, choosing `size` and `pxRange`, licences and the
  checklist.
- The API reference: [`aekasha/text`](hub:documentation/aekasha/text).

::: claude-md
:::
