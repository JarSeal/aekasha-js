# Fonts for 3D text

A font in Ækasha is a `*.font.json` next to a font file: the asset pipeline encodes it into a distance field atlas (one KTX2 texture holding each glyph's shape as distances to its outline) and a layout JSON (each glyph's metrics and place in the atlas, and the kerning), with only the characters you ask for. Text drawn from it stays sharp at any size and angle, and its outlines, glows and shadows are shader maths, not extra textures. The asset type is `*.font.json`, the runtime the `text()` feature (`aekasha/text`), and the toolkit ships four fonts to start from.

The Hub's [Text page](../../hub/pages/features/text/guide.md) has the API (drawing text, its options, entities and scene texts); this page is how to choose, import and size a font, and what text costs. The [Asset optimization](asset-optimization.md) page has the pipeline every output goes through.

> **Note:** this page covers the fonts (the asset, its encode and its load) and what drawing text with them costs: effects, labels, HTML world anchors and text decals included. The texts' API (`createText`, a scene's `texts`, sizing, orientation, layout, entities, effects and fades, labels and nameplates, screen text pools, debug text) and the choice between MSDF labels and HTML world anchors are the Hub's Text page; text painted on a mesh is [Decals](decals.md#text-decals). The handbook's index has [which text for my game](README.md#which-text-for-my-game).

## What it is

```text
 source font               yarn assets (or the dev server on save)                     at runtime
 IBMPlexSans-Medium.woff ─┐                                                            getFont('plexSans')
 plexSans.font.json ──────┼─► plexSans.atlas.<hash>.ktx2    1024 × 512 RGBA, lossless  → atlas: a texture
   charset: ASCII,        │   plexSans.layout.<hash>.json   200 glyphs, 6,115 kerning    advances, rects,
   LATIN_1, "€–—…"        │                                 pairs                        kerning (em)
 (scene texts, opt-in) ───┘
```

- **The atlas** holds a tile per glyph: in `MTSDF`, the multi-channel distance (the median of RGB, which keeps corners sharp) and the true distance in alpha (smooth, for soft effects). It's stored losslessly (`R8G8B8A8_UNORM` with zstd): a GPU block format's error would move the outline. It has no mips: the text shader reads the field with its screen-space derivatives instead.
- **The layout** has each glyph's advance and quad in em (the em is 1), its tile in the atlas, the font's line metrics and its kerning between the atlas's characters.
- **The source font never ships** (a static font's). A build copies the atlas and the layout; the font file stays in `src/`. A [dynamic font](#dynamic-fonts) ships a subset of it too.
- **Only the characters you ask for** are in the atlas, from presets (`ASCII`, `LATIN_1`, …), your own strings, string files, and (opt-in) every text your scenes write with the font. A character not in the atlas draws the fallback glyph (`?`), unless the font is [dynamic](#dynamic-fonts): then its glyph is made at runtime from a subset of the font, for the scripts you name.

## Best for

Distance field fonts are for **text in the 3D world and in the canvas**: names over heads, signs, damage numbers, scores, labels on objects, debug readouts, text that scales, rotates, tilts away from the camera or glows.

|           | Good fit                                                                                                                                                                                            | Poor fit                                                                                                                                   |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Text      | Known in advance: UI strings, names you ship, numbers; a language or two in Latin, Greek or Cyrillic; typed by players in Latin, Greek, Cyrillic or Japanese, with a [dynamic font](#dynamic-fonts) | Typed by players in a script no dynamic list covers (Chinese, Korean); CJK's thousands of characters in a static atlas (it holds hundreds) |
| Scripts   | Latin, Greek, Cyrillic: one glyph per character, kerned pairs                                                                                                                                       | Arabic, Hebrew, Devanagari, Thai and other scripts that need shaping; ligatures; colour fonts and emoji                                    |
| Placement | World space, billboards, the canvas at any scale                                                                                                                                                    | Long paragraphs of body text in menus: the UI kit's HTML text (`aekasha/ui`) has the browser's shaping and selection                       |

### Which atlas type

| `type`            | Channels                         | Corners                    | Effects                                                                   | VRAM        |
| ----------------- | -------------------------------- | -------------------------- | ------------------------------------------------------------------------- | ----------- |
| `MTSDF` (default) | RGB: multi-channel, A: true SDF  | Sharp at any magnification | Outlines, glows and soft shadows from the true distance, without rounding | 4 B a texel |
| `MSDF`            | RGB: multi-channel (A is 1)      | Sharp                      | A thin outline from the median; glows and shadows round off at corners    | 4 B a texel |
| `SDF`             | One channel: the true SDF (`R8`) | Rounded when magnified     | All, soft                                                                 | 1 B a texel |

`MTSDF` costs what `MSDF` does on the GPU (both RGBA) and about 15 % more download; take it unless you know the text never has an effect. `SDF` is a quarter of the memory and a third of the download, for text that's always small on screen, or a deliberately soft look.

## Performance

- **VRAM:** the atlas, uncompressed and without mips: width × height × 4 bytes (`SDF`: × 1). A 1024 × 512 `MTSDF` atlas is 2 MiB. Fonts are few, so this is rarely what fills the GPU; the [budget](#budgets) warns past 2048² or 2,000 glyphs.
- **Download:** the KTX2 (zstd) and the layout JSON. The layout is mostly kerning, which grows with the square of the charset: Plex Sans's ASCII has 1,301 kerned pairs, its Latin-1 5,036, Latin Extended-A 20,423. `kerning: false` leaves it out (Latin-1's layout then drops to about a fifth), for a monospaced face or text where it doesn't show.
- **Load:** the layout and the atlas download at once; the parse is a few milliseconds. `plexSans` loaded in 12 ms on WebGPU, 23 ms on WebGL2 through SwiftShader.
- **Encode:** about a second for Latin-1, four for a 500-glyph atlas (on an Apple silicon Mac). Only `yarn assets`, the dev server on save and `yarn importFont` encode; everyone else uses the committed outputs.
- **Drawing:** a glyph is an instanced quad, and its vertex work is most of a text's GPU cost. Texts of one font, orientation, sizing, blend, depth test and render order share a draw: a world text in metres one per 32 m cell of the ground (x and z) it stands in, culled with its cell; texts attached to an entity or an Object3D, and `SCREEN` texts, one draw for all of them, never culled. See [the drawing cost table](#the-drawing-cost-table).

### At a glance

Every measurement of the text showcase's measurement station (`/?isDebug=true&startScene=textShowcase&textMeasure=<case>`) in one run of `npx tsx devTools/bench/textMeasure.ts --suites world,behind,setText,followers,effects,labels,decals,decalBake --label-counts 1k,2k` (Windows Chrome 157, AMD RDNA 3, 1600 × 900 at a device scale of 1, the median of 3 pages a case, the debug env on the dev server). Each figure is against its case's reference (no text, no label, the wall alone, the plain material), except the text sync, which is the frame's own; within about ±0.05 ms is noise. The tables after this one break each row down, on an Apple GPU where they say so.

| Case                                                      | Figure      |   WebGPU |   WebGL2 | Detail                                                       |
| --------------------------------------------------------- | ----------- | -------: | -------: | ------------------------------------------------------------ |
| 1,000 world texts in view (12 glyphs each)                | GPU frame   | +0.02 ms | −0.02 ms | [Drawing](#the-drawing-cost-table)                           |
|                                                           | Main thread | +0.27 ms | +0.02 ms |                                                              |
| 10,000 world texts in view                                | GPU frame   | +0.07 ms | +0.15 ms |                                                              |
|                                                           | Main thread | +2.68 ms | +0.33 ms |                                                              |
| 10,000 world texts behind the camera                      | GPU frame   | +0.01 ms | +0.01 ms |                                                              |
| `setText` on 100 of 1,000 texts a frame                   | Text sync   |  0.15 ms |  0.15 ms |                                                              |
| 1,000 texts attached to entities, all moving              | Text sync   |  0.30 ms |  0.28 ms |                                                              |
| All six effects on 10,000 texts (`plexSansDisplay`)       | GPU frame   | +0.03 ms | +0.09 ms | [Effects](#the-effects-cost-table)                           |
| 1,000 MSDF labels on moving entities (14 px, plates)      | Main thread | +0.79 ms | +0.64 ms | [Labels against anchors](#labels-against-html-world-anchors) |
|                                                           | GPU frame   | +0.04 ms | −0.02 ms |                                                              |
| 1,000 HTML world anchors on the same entities             | Main thread | +2.89 ms | +2.92 ms |                                                              |
|                                                           | GPU frame   | +0.00 ms | −0.07 ms |                                                              |
| 2,000 MSDF labels                                         | Main thread | +1.44 ms | +1.21 ms |                                                              |
| 2,000 HTML world anchors                                  | Main thread | +6.55 ms | +6.68 ms |                                                              |
| 64 text decals on a flat wall (a quad per glyph)          | GPU frame   | +0.14 ms | +2.63 ms | [Text decals](decals.md#performance)                         |
| 64 text decals on a rippled wall (the glyph grid)         | GPU frame   | +0.22 ms | +2.63 ms |                                                              |
| A crate face filling the view: eight live material decals | GPU frame   | +0.22 ms | +0.20 ms | [Baked material decals](decals.md#performance)               |
| The same eight baked into one `BAKED` decal               | GPU frame   | +0.03 ms | +0.05 ms |                                                              |

Read it as:

- **On this GPU drawing text is cheap:** 10,000 texts filling the view are about 0.2 ms of GPU time or less, all six effects included; the Apple GPU's tables below measured 35 to 65 times more for the same cases (its timer overestimates on a tile-based GPU, [`i120`](../issues/i120_gpu-timer-webgpu-frame-sum.md), and the GPU is smaller).
- **On WebGPU the CPU pays for the texts in view:** the render submit grows from 0.28 ms to 2.94 at 10,000 texts while the GPU frame stays at 0.22 ms; WebGL2's is 0.60 ms. Not explained yet: [`i135`](../issues/i135_text-webgpu-render-submit-grows-with-texts-in-view.md). Texts behind the camera cost neither.
- **HTML anchors cost the main thread about 4 times what MSDF labels do** (3.7 at 1,000, 4.5 at 2,000; 1.1 ms of the 1,000 anchors' 2.9 is the browser's style and layout), and MSDF labels cost almost no GPU time here: the choice between them is the Hub Text page's [HTML or MSDF labels](../../hub/pages/features/text/guide.md#html-or-msdf-labels), not their cost, until a thousand or so.
- **Text decals on WebGL2 cost 12 to 19 times WebGPU's** on the same GPU: [`i145`](../issues/i145_text-decals-webgl2-gpu-cost.md). A baked material's decals cost a seventh (WebGPU) to a quarter (WebGL2) of the live ones.

### The drawing cost table

Texts of 12 glyphs on a wall filling the view, measured with `npx tsx devTools/bench/textMeasure.ts` (macOS, Chrome, an Apple GPU, 1600 × 900; the GPU frame from the timer queries, so compare within a column, not across). "Behind" is the same texts with the camera turned away: their cells are culled.

| Texts  | WebGPU, GPU in view | Behind the camera | WebGL2, GPU in view | Behind the camera |
| ------ | ------------------: | ----------------: | ------------------: | ----------------: |
| 100    |            +0.11 ms |                   |            +0.28 ms |                   |
| 1,000  |            +0.17 ms |                   |            +0.90 ms |                   |
| 2,000  |            +0.84 ms |                   |            +1.94 ms |                   |
| 10,000 |            +4.56 ms |          +0.19 ms |            +5.08 ms |          −0.03 ms |

On the CPU, with the core at full clock (a page with little to do runs it slower: up to three times these on the same Mac):

| Work                                            | Per frame |
| ----------------------------------------------- | --------: |
| 10,000 static texts                             |   0.01 ms |
| `setText` on 100 texts (12 glyphs each)         |   0.11 ms |
| 1,000 texts attached to entities, moving or not |   0.28 ms |

Read it as:

- **A static text costs nothing on the CPU**, and a few thousand fit a frame's GPU budget. 10,000 is where it shows: about 5 ms.
- **A world text off screen costs nothing once its cell is out of view**, but a cell is drawn whole while any of it is in view, and a hidden text's quads still run (`visible: false` collapses them in the shader). Attached and `SCREEN` texts are drawn wherever they are: a few hundred labels are fine, thousands off screen aren't. Dispose of texts nobody will see.
- **`setText` relays out only that text:** a hundred changing counters a frame are about 0.1 ms. The call itself only marks the text; the layout runs once a frame however many times you call it.
- **An attached text follows its target every frame**, moved or not: about 0.3 µs each. A text that never moves is cheaper as a world text (`setLocalTransform` once).
- **A world text moved every frame re-uploads its whole table** (every world text of its font and key, all cells: 64 bytes a text) on each frame it moves; on WebGL2, 10,000 texts' table is about 0.9 ms of GPU time. Attached texts have a table of their own: attach a moving text to an Object3D or an entity rather than calling `setLocalTransform` every frame.

### Labels against HTML world anchors

The same strings (12 characters, 14 px on a dark plate) on entities swaying across the view every frame, as MSDF labels (`createLabel`) or as the UI kit's HTML world anchors (the toolkit's `WorldAnchorSync`), measured with `npx tsx devTools/bench/textMeasure.ts --suites labels` (macOS, Chrome, an Apple GPU, 1600 × 900, three pages a case). The main thread is the page's whole main thread a frame, from Chrome's performance metrics: the engine's frame and the browser's style, layout and paint. The GPU frame is the scene's, from the timer queries; with no label it's about 1.0 ms on WebGPU and 7.3 ms on WebGL2 (the debug env's page).

| Labels | Backend | Main thread, MSDF | Main thread, HTML | MSDF: text sync | HTML: sync, style + layout | GPU frame, MSDF | GPU frame, HTML |
| -----: | ------- | ----------------: | ----------------: | --------------: | -------------------------: | --------------: | --------------: |
|  1,000 | WebGPU  |           2.31 ms |           3.88 ms |         0.43 ms |             0.49 + 0.86 ms |         3.78 ms |         1.28 ms |
|  1,000 | WebGL2  |           3.23 ms |           3.77 ms |         0.81 ms |             0.46 + 0.84 ms |        11.61 ms |         6.93 ms |
|  2,000 | WebGPU  |           3.95 ms |           5.96 ms |         0.87 ms |             0.90 + 1.35 ms |         8.50 ms |         4.69 ms |
|  2,000 | WebGL2  |           3.58 ms |           5.85 ms |         0.99 ms |             0.87 + 1.30 ms |        21.06 ms |         7.21 ms |

Read it as:

- **HTML costs the main thread, MSDF labels the GPU.** The anchors' own work (their sync in `LATE_MAIN` and the browser's style and layout) is about 1.4 ms at 1,000 and 2.3 ms at 2,000, and the compositor's painting comes on top, outside every figure here. The MSDF labels' is the text sync (they follow their entities every frame) and their table's upload.
- **The MSDF labels' GPU cost is their area:** at 14 px on plates, 1,000 labels cover this view about 1.4 times over, so each pixel blends a plate and glyphs more than once. 1,000 labels standing still cost the same GPU time as moving ones (a separate check: 3.88 ms both). 1,000 world texts filling the view without plates or overlap cost +0.17 ms (the drawing cost table above).
- **On WebGPU the scene's GPU frame rose with 2,000 anchors** (about +3.7 ms), and on WebGL2 it didn't: most likely Chrome's compositor rasterizing the DOM on the same GPU. Not measured further.
- **At 100 the main thread's differences are in the noise** of a light page's clock (a page with little to do runs the CPU slower: one count-0 page measured 2.6 ms where its re-run measured 1.15); the anchors' style and layout is 0.3 ms there.
- **So:** a few hundred labels fit either way. Past a thousand on screen at once both cost, in different places; a distance fade (`fade`) collapses a far MSDF label's quads, and a world anchor's `maxDistance` hides its element.

### The effects cost table

The same wall of 12-glyph texts in `plexSansDisplay` (`pxRange` 16, the font for effects), every text with the effect, against the same texts without one, measured with `npx tsx devTools/bench/textMeasure.ts --suites effects` (the same Mac and GPU; an em is about 11 pixels at 1,000 texts and 3.5 at 10,000). The effects themselves, their options and their reach are the Hub's Text page's [Effects](../../hub/pages/features/text/guide.md#effects):

| Effect                                 | WebGPU, 1,000 texts |   10,000 | WebGL2, 1,000 texts |   10,000 |
| -------------------------------------- | ------------------: | -------: | ------------------: | -------: |
| Outline                                |            +0.13 ms | +0.35 ms |            +0.46 ms | +0.41 ms |
| Softness                               |            +0.04 ms | +0.27 ms |            +0.36 ms | −0.18 ms |
| Pulse                                  |            −0.18 ms | +0.00 ms |            +0.02 ms | +0.11 ms |
| Gradient                               |            −0.18 ms | −0.34 ms |            −0.09 ms | −0.56 ms |
| Glow                                   |            −0.14 ms | +0.45 ms |            +0.34 ms | +0.55 ms |
| Shadow                                 |            +0.21 ms | +0.91 ms |            +0.71 ms | +1.44 ms |
| Outline and glow                       |            −0.02 ms | +0.62 ms |            +0.52 ms | +1.02 ms |
| All six                                |            +0.73 ms | +1.70 ms |            +1.28 ms | +2.69 ms |
| No effect, in `plexSans` (`pxRange` 8) |            −0.23 ms | −1.25 ms |            −0.24 ms | −2.00 ms |

Read it as:

- **An effect alone costs little:** an outline, a softness, a pulse, a gradient or a glow is within about half a millisecond on 10,000 texts, often within the noise (a figure below 0 is the noise, and the gradient's smooth colour). The shadow costs the most: its quad grows towards the offset and it samples the atlas twice.
- **Stacked effects add up:** all six on 10,000 texts are about 1.7 ms on WebGPU and 2.7 on WebGL2. Effects are for titles and labels, not a city's worth of signs.
- **The wider range costs every text in the font:** `plexSansDisplay`'s quads are 1.5 times the area of `plexSans`'s, 1.3 to 2 ms on 10,000 texts with no effect at all. Give the wide range only to the font that wears the effects.
- **A set of effects is part of the draw's key:** texts with different effect sets don't share a draw (a value change, a colour or a width, doesn't move a text; turning an effect on or off does).
- **A fade costs no GPU time:** it's the row's opacity, a row write a frame on the CPU while it runs.

### The atlas cost table

IBM Plex Sans Medium (`MTSDF`, `pxRange` 8, `padding` 2, power-of-two sides), measured with the encoder (`size` is the em in atlas pixels). Each cell is the atlas's size, its VRAM, and its KTX2 download:

| Charset (glyphs)                     | `size` 32                   | `size` 48 (default)        | `size` 64                    | `size` 96                    |
| ------------------------------------ | --------------------------- | -------------------------- | ---------------------------- | ---------------------------- |
| `DIGITS` (18)                        | 256 × 128, 128 KiB, 25 KiB  | 256 × 128, 128 KiB, 38 KiB | 256², 256 KiB, 52 KiB        | 512 × 256, 512 KiB, 75 KiB   |
| `ASCII` (95)                         | 512 × 256, 512 KiB, 119 KiB | 512², 1 MiB, 178 KiB       | 512², 1 MiB, 241 KiB         | 1024 × 512, 2 MiB, 350 KiB   |
| `ASCII`, `LATIN_1` (191)             | 512², 1 MiB, 247 KiB        | 1024 × 512, 2 MiB, 372 KiB | 1024 × 512, 2 MiB, 508 KiB   | 1024², 4 MiB, 742 KiB        |
| … `LATIN_EXT_A`, `PUNCTUATION` (337) | 1024 × 512, 2 MiB, 431 KiB  | 1024², 4 MiB, 651 KiB      | 1024², 4 MiB, 886 KiB        | 2048 × 1024, 8 MiB, 1.24 MiB |
| … `GREEK`, `CYRILLIC` (507)          | 1024 × 512, 2 MiB, 582 KiB  | 1024², 4 MiB, 872 KiB      | 2048 × 1024, 8 MiB, 1.15 MiB | 2048², 16 MiB, 1.65 MiB      |

The layout JSON beside each (the same at every size): 1.2 KiB for `DIGITS`, 14.5 KiB for `ASCII` (4.5 gzipped), 46.6 KiB for Latin-1 (10.0), 168 KiB for Extended-A (30.0), 255 KiB with Greek and Cyrillic (47.3); the kerning is most of it. IBM Plex Mono, which has no kerning: 5.2 KiB for `ASCII`, 10.2 KiB for Latin-1.

The types at `size` 48, `ASCII` and `LATIN_1`: `MTSDF` 372 KiB, `MSDF` 323 KiB, `SDF` 98 KiB (512 KiB of VRAM).

Read it as: **about 100 glyphs fit 512² at the default size, 200 fit 1024 × 512, 500 fit 1024²**, and doubling `size` doubled the atlas in every row but one (the power-of-two sides make the steps: 64 mostly fits the atlas 48 does). A bold face needs more room: `digitsDisplay` (Plex Sans Bold, `DIGITS`) is 256² where the Medium is 256 × 128.

## Formats

**In:** a static TTF, OTF or WOFF.

- **WOFF2 is refused** (the encoder's font reader has no Brotli). Take the family's static TTF, OTF or WOFF (most families ship them; IBM's npm packages have `fonts/complete/woff/`), or unpack one: `fonttools ttLib.woff2 decompress Font.woff2` writes a TTF (Python's `fonttools` with `brotli`).
- **A variable font is refused** (one with an `fvar` table: the generator reads it at its default instance only). Take the family's static instance of the weight you want, or cut one: `fonttools varLib.instancer Font.ttf wght=500 --remove-overlaps -o Font-Medium.ttf`.
- **A font collection** (`.ttc`) is refused: extract the face.
- **Overlapping contours** (a static font cut from a variable one without `--remove-overlaps`) encode, with a warning naming the glyphs: the true distance in alpha is too small inside them near the overlap, which an effect reading inside the outline shows as a seam. Remove the overlaps and encode again.

**Out:** the atlas (`<json path>.atlas.<hash>.ktx2`, `R8G8B8A8_UNORM`, or `R8_UNORM` for `SDF`, linear, zstd 19, no mips) and the layout (`<json path>.layout.<hash>.json`) in `src/public/aek-assets/`, recorded in `assets.lock.json`. A dynamic font adds its subset (`<json path>.subset.<hash>.ttf`) and its kerning file (`<json path>.kerning.<hash>.json`, none without kerning pairs).

## Charsets

What the atlas holds is the union of:

| Source                      | What it adds                                                                                                                         |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `charset.presets`           | Named sets (below). Default `["ASCII"]` for a font without `charset`; none in a `charset` that leaves it out                         |
| `charset.chars`             | The string's characters, each once                                                                                                   |
| `charset.charsFromFiles`    | Files relative to the JSON: every character of a text file, and of every string (keys and values) of a JSON file: your strings table |
| `charset.collectFromScenes` | Every character a scene's text writes with this font ([below](#collecting-the-characters-scenes-write))                              |
| Always                      | Space and `fallbackGlyph`                                                                                                            |

Control characters (line breaks, tabs) are never glyphs. A character the font doesn't have is dropped with a warning: by name for one you named (`chars`, a file, a scene's), counted for a preset's. A fallback glyph the font lacks fails the encode.

| Preset        | Characters                                                                                | Count |
| ------------- | ----------------------------------------------------------------------------------------- | ----- |
| `DIGITS`      | `0`–`9`, space, `+ - . , : %`                                                             | 17    |
| `ASCII`       | Printable ASCII, U+0020–U+007E                                                            | 95    |
| `LATIN_1`     | Latin-1 Supplement's printable half, U+00A0–U+00FF (Western European: `é ñ ö ß Æ £ © °`) | 96    |
| `LATIN_EXT_A` | Latin Extended-A, U+0100–U+017F (Central European, Baltic, Turkish: `č ł ő ş ž`)          | 128   |
| `GREEK`       | Modern Greek: the alphabet, accented letters and tonos                                    | 72    |
| `CYRILLIC`    | Cyrillic's basic block, U+0400–U+045F, and Ukrainian `Ґ ґ`                                | 98    |
| `PUNCTUATION` | General Punctuation's common ones: `‐ – — ‘ ’ ‚ “ ” „ † ‡ • … ‰ ′ ″ ‹ ›`                  | 18    |

Typographic quotes, dashes, `…` and `€` aren't in `LATIN_1`: add `PUNCTUATION`, or name the few you use in `chars` (the toolkit's `plexSans` has `"chars": "€–—…“”‘’•°"`).

`yarn importFont` prints how much of each preset a font covers before you choose.

### Collecting the characters scenes write

With `"collectFromScenes": true`, the gather adds every character a scene's text writes with the font (texts in a scene JSON, its text decals and its materials' text decals; the scene's save entries and debug scenes included) into `src/generated/fontCharsets.json`, which the encoder reads. The gather never encodes:

- A scene that writes a new character makes the font **stale**. The gather warns, naming the font, up to 20 characters, the scenes writing them and the command: `yarn assets --only <id>`. Until then, `yarn dev` draws the fallback glyph for it.
- **`yarn build` fails** on a stale font that a shipped scene writes (a debug scene's only warns).
- It finds only what's in the data: text your code builds (a score) isn't collected. Name those characters in `chars` or a strings file. Text nobody can know at build time (a player's name, a chat line) needs a [dynamic font](#dynamic-fonts).

> **Note:** a material's text decals are read from its material JSON as written: its save entries (`__saveData`) aren't applied to the collection yet.

## Dynamic fonts

A player's name, a chat line or a language added after the build holds characters no atlas was encoded with. A dynamic font makes them at runtime: its atlas ships as any font's, and beside it a subset of its font file, from which the assets worker makes a character the atlas lacks; the text draws the fallback glyph meanwhile, a frame or two. The Hub's Text page has [how it behaves at runtime](../../hub/pages/features/text/guide.md#dynamic-fonts) (the fallback's frames, pages and eviction, what it doesn't do); this section is choosing its scripts, its source and what it costs.

```json
{
  "fileName": "./IBMPlexSansJP-Medium.woff",
  "charset": { "presets": ["ASCII"] },
  "dynamic": { "scripts": ["LATIN", "GREEK", "CYRILLIC", "KANA", "JOYO_KANJI", "JINMEIYO_KANJI"] }
}
```

| Field              | What it is                                                                                                 | Default                |
| ------------------ | ---------------------------------------------------------------------------------------------------------- | ---------------------- |
| `dynamic.scripts`  | The scripts whose characters the runtime can make (below); the atlas's own characters aren't in the subset | Required, at least one |
| `dynamic.maxPages` | The most 2048² pages its runtime glyphs fill (1–16) before glyphs no text draws are evicted                | 4                      |

| Script           | Characters                                                                                                         |
| ---------------- | ------------------------------------------------------------------------------------------------------------------ |
| `LATIN`          | ASCII, Latin-1, Latin Extended-A, -B and Additional, General Punctuation, the currency symbols                     |
| `GREEK`          | Greek and Coptic, Greek Extended                                                                                   |
| `CYRILLIC`       | Cyrillic and its supplement                                                                                        |
| `KANA`           | Hiragana, Katakana, Katakana Phonetic Extensions, CJK Symbols and Punctuation, Halfwidth and Fullwidth Forms (512) |
| `JOYO_KANJI`     | The 2,136 jōyō kanji (2,140 code points: four have an allowed second form), from Unicode's Unihan `kJoyoKanji`     |
| `JINMEIYO_KANJI` | The 864 jinmeiyō kanji, used in given names (`kJinmeiyoKanji`), none of them jōyō                                  |

The kanji are Japan's official lists, not a Unicode block: a Japanese font has 10,000 kanji or more (IBM Plex Sans JP 12,710), about 3 MB of subset. Only the characters the font has go in; the rest keep the fallback. Chinese and Korean have no list: a Hangul name draws the fallback in both of the showcase's fonts.

**Pick the scripts your players write, and keep what you know in the atlas.** An atlas glyph is there from the first frame, keeps an MTSDF's sharp corners and costs no worker time; the dynamic glyphs are for the rest. The showcase's two fonts (`src/app/scenes/textShowcase/`, both an `ASCII` atlas):

| Font                | Source                         | Scripts                | Runtime characters | Subset                                                                           | Kerning file                                    | Encode |
| ------------------- | ------------------------------ | ---------------------- | -----------------: | -------------------------------------------------------------------------------- | ----------------------------------------------- | -----: |
| `plexSansDynamic`   | IBM Plex Sans Medium (WOFF)    | Latin, Greek, Cyrillic |                730 | 52.5 kB, 28.3 gzipped                                                            | 72.8 kB, 21.8 gzipped                           |  1.1 s |
| `plexSansJpDynamic` | IBM Plex Sans JP Medium (WOFF) | All six                |              3,866 | 834 kB, 565 gzipped (Latin, Greek, Cyrillic 23; kana 28; jōyō 350; jinmeiyō 156) | 67.6 kB, 17.7 gzipped (30,816 pairs as classes) |  1.6 s |

Both files download with the font's first runtime glyph, not with the scene: a font that only ever draws its atlas's characters downloads neither. The kanji kern nothing; Latin, Greek and Cyrillic are most of the pairs.

### What the source needs

- **TrueType outlines** (`glyf`): the worker reads no CFF. An OTF with `CFF ` or `CFF2` outlines is refused with `dynamic`, naming the family's TrueType-flavoured build (a TTF, or a WOFF made from one). The rest of [Formats](#formats) applies: no WOFF2, no variable font.
- **At least one character of its scripts the atlas lacks**, else the encode fails (there's nothing to make).
- **A licence that allows shipping the font file**, not only images of its glyphs: the subset ships ([Licences](#licences)).
- The subset (HarfBuzz' subsetter, `subset-font`) keeps the outlines, the metrics and the name table's notices, and drops the hinting and the layout tables; it's renamed `AekashaDynamicSubset`. A composite glyph positioned by point matching isn't read and keeps the fallback.

### What a dynamic font costs

Measured with the text showcase's Dynamic fonts station on Windows Chrome 157 with an AMD RDNA 3 GPU (144 Hz) and an Honor MRK-NX1 phone (Adreno 6xx, Chrome 158, 60 Hz), WebGPU and WebGL2 alike, unless a figure says which.

| What                                           | Desktop                     | Phone                                                  |
| ---------------------------------------------- | --------------------------- | ------------------------------------------------------ |
| A kanji typed: frames until it's drawn         | 2                           | 2 (at most 3)                                          |
| The texts' time in its landing frame           | 0.10 ms (at most 0.16)      | 0.53 ms (at most 1.27)                                 |
| A pasted name of 31 new kanji: frames, landing | 4 frames, 0.5–0.7 ms        | 5–6 frames, 1.6–1.8 ms                                 |
| A landing that evicts (up to 48 glyphs)        | 0.68 ms (at most 1.14)      | 1.66 ms (at most 2.91)                                 |
| A page added (the font's pages full)           | 0.2 ms of work              | A dropped frame: 22–25 ms (WebGPU), up to 118 (WebGL2) |
| The font's first text (its pages and shader)   | Once a 14 ms frame (WebGL2) | 2–3 frames of 33–50 ms                                 |

- **The worker's time** (Node, IBM Plex Sans JP at 48 px): reading the subset 0.24 ms, once; a glyph 0.22 ms (Cyrillic, kana) to 0.45 (jōyō) and 0.52 (jinmeiyō). Plex Sans's Latin 0.25 ms, 0.18 at 32 px.
- **GPU memory:** pages of 2048², 16 MiB each (an `SDF` font's 4 MiB), the first made by the font's first text, holding the atlas in its corner. A kanji's tile at 48 px is about 10.5 KiB, so about 1,400 fit a page: Latin, Greek and Cyrillic fill the first page and at most one more, the jōyō kanji two, Plex Sans JP's whole subset three of its four.
- **The code:** about 5.5 kB gzipped loaded with a dynamic font, 4.1 kB in the assets worker with its first glyph; an app whose fonts are all static downloads neither (the Hub's [Text page](../../hub/pages/features/text/guide.md#what-a-dynamic-font-ships) has the build's own figures).
- **Make a dynamic font's first text early** (a loading screen, or a hidden text): on the phone it cost the frames above, which a player typing would see.

## Import into Ækasha

### `yarn importFont`

```sh
yarn importFont ~/Downloads/Inter-SemiBold.ttf --id inter --charset ASCII,LATIN_1,PUNCTUATION
```

1. It refuses a WOFF2, a collection or a variable font before writing anything, and a font without the fallback glyph.
2. It copies the font into its folder and writes `<id>.font.json` with every default filled in.
3. It writes `LICENSE.txt` beside them from the font's name table (copyright, trademark, designer, foundry, version, licence and its URL), when the font names a licence; when it doesn't, it warns.
4. It prints what the font covers of each preset (`*` marks the ones you asked for).
5. It encodes it: `yarn assets --only <id>`.

| Option                          | What it does                                                                                                    | Default                                                                        |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `--id <id>`                     | The font's id and file names (letters, digits, `_`, `-`)                                                        | The file's name in camelCase (`IBMPlexSans-Medium.woff` → `ibmPlexSansMedium`) |
| `--charset <presets>`           | The presets, comma-separated                                                                                    | `ASCII`                                                                        |
| `--chars "…"`                   | More characters                                                                                                 | None                                                                           |
| `--into app\|toolkit\|<folder>` | `src/app/fonts/<id>/`, `src/toolkit/fonts/<id>/`, or a folder under `src/` (a scene's, for a font only it uses) | `app`                                                                          |
| `--type`, `--size`              | The atlas type and the em's size in atlas pixels                                                                | `MTSDF`, 48                                                                    |
| `--force`                       | Overwrites the JSON, the font and the note                                                                      | Refuses to overwrite                                                           |
| `--no-encode`                   | Writes the files only                                                                                           | Encodes                                                                        |

An id another font already has is refused. Relative paths are from where you ran the command.

```text
src/app/fonts/inter/
  Inter-SemiBold.ttf
  inter.font.json
  LICENSE.txt                  the name table's licence fields
```

**Commit** the folder (and the licence's full text if you add it, as the toolkit's `OFL.txt`), the outputs in `src/public/aek-assets/` and `assets.lock.json`. A clone uses the committed outputs and needs no encoder.

### By hand

Write the JSON next to the font (the fields: [Set-up and parameters](#set-up-and-parameters)) and save: the dev server encodes it, or run `yarn assets --only <id>`. Run a full `yarn assets` before committing: only it prunes the outputs of an encode you changed.

### Using a font

The engine feature: list `text()` (from `aekasha/text`) in `InitEngine`'s `features`. A scene whose data names a font fails the boot without it, naming the feature.

- **In a scene:** `"fonts": ["plexSans"]` loads the font with the scene's assets, before its scene code runs. The font is the scene's: released with it once no material samples its atlas.
- **From code:** `loadFontAsync(id, { isPersistent })` loads a font no scene lists (in the calling scene's ownership unless `isPersistent`; a production build has only the fonts a scene lists), `getFont(id)` returns a loaded one: its atlas texture, metrics, glyphs as typed arrays and kerning in em. `getFontGlyphIndex(font, codePoint)` finds a glyph (or the fallback), `getFontKerningKey(first, second)` keys the kerning map.

The atlas is an ordinary texture (`font:<id>`), so the Assets and GPU memory debug tabs list it.

## Set-up and parameters

| Field           | What it is                                                                                                                            | Default                    |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| `id`            | The id scenes and code name it by                                                                                                     | The file's name            |
| `name`          | The font's name for people (debug tools)                                                                                              | None                       |
| `fileName`      | The font file, relative to the JSON: a static TTF, OTF or WOFF                                                                        | Required                   |
| `type`          | `MTSDF`, `MSDF` or `SDF` ([which](#which-atlas-type))                                                                                 | `MTSDF`                    |
| `size`          | The em's size in atlas pixels, 8–512                                                                                                  | 48                         |
| `pxRange`       | The distance range in atlas pixels, its full width (8: ±4 px around the outline), below `size`                                        | 8                          |
| `charset`       | `presets`, `chars`, `charsFromFiles`, `collectFromScenes` ([Charsets](#charsets))                                                     | `{ "presets": ["ASCII"] }` |
| `fallbackGlyph` | The character drawn for one the atlas lacks; one character, always in                                                                 | `?`                        |
| `kerning`       | Writes the font's kerning between the atlas's characters                                                                              | `true`                     |
| `atlas.maxSize` | The largest side in pixels, a power of two (64–8192): the atlas grows to it, and the encode fails past it, naming how many glyphs fit | 2048                       |
| `atlas.padding` | Empty pixels around each tile, so a bilinear tap never reads a neighbour                                                              | 2                          |
| `atlas.pot`     | Both sides powers of two                                                                                                              | `true`                     |
| `dynamic`       | Makes the characters the atlas lacks at runtime, for its `scripts` ([Dynamic fonts](#dynamic-fonts))                                  | None: a static font        |

### Choosing `size`

`size` is the detail the field keeps, not the size text draws at: a distance field magnifies without blurring, so a 48 px atlas draws a 400 px headline sharp. What it loses is detail finer than a texel or two: thin serifs, hairlines, tight ink traps round off.

- **48** (the default) suits a text face at any size.
- **64–96** for a display face with fine detail or very thin strokes, or text a camera gets very close to. 64 often fits the atlas 48 does; 96 doubles it ([the table](#the-atlas-cost-table)).
- **32** for a charset that must stay small (an atlas within 1024 × 512 for 500 glyphs), with a plain, sturdy face.

### Choosing `pxRange`

`pxRange` is how far from the outline the field reaches, in atlas pixels, both sides together. It sets two things:

- **How thick an effect can be:** an outline or a glow reaches at most 90 % of `pxRange / 2` atlas pixels past the outline (in the field's last tenth an outline comes out lumpy), so `0.45 × pxRange ÷ size` em: 0.075 em at the defaults, and a softness twice that. A thicker outline or a wider glow needs a wider range (16 at 48 reaches 0.15 em: `plexSansDisplay`); past its font's reach an effect is clamped, and a debug build's warning names the `pxRange` that would reach. The Hub's Text page has [the reach table](../../hub/pages/features/text/guide.md#how-far-an-effect-reaches).
- **How small text can draw cleanly:** the shader antialiases the edge over the range as it appears on screen, `pxRange × (screen pixels per em) / size` pixels. msdfgen's guidance keeps that at 2 or more (below it the antialiasing starts to fail, and below 1 it can't work): at the defaults, text down to about 12 px per em. A wider range helps small text.

A wider range spends the atlas's 8 bits over more distance (`pxRange / 256` atlas pixels a step), so each step is coarser. Keep `pxRange` well below `size` (the schema requires it below).

## Licences

- **The atlas carries the glyphs' shapes**, so the font's licence decides whether you may ship it in an app or a game. Read it before you ship: a desktop licence bought from a foundry often doesn't allow embedding in an app, and foundries sell app or game licences for that.
- **Open fonts** (the SIL Open Font License, OFL, of most of Google Fonts and IBM Plex; Apache 2.0) allow bundling with software, sold or not. Keep the licence with the font: `yarn importFont` writes `LICENSE.txt` from the font's own name table, and the toolkit's fonts carry the OFL's full text as `OFL.txt` too. Credit the fonts in your app's credits.
- **A Reserved Font Name** (the OFL's: "Plex" for IBM Plex) restricts the name of a modified font, not what you write with it. A dynamic font's subset is a modified font in the OFL's terms, so the encoder always renames it (`AekashaDynamicSubset`) and keeps its copyright, trademark, designer and licence notices.
- **A font with no licence in its name table** gets no note and a warning from `yarn importFont`: find out where it came from and what it allows before you ship it.
- **A static font's file never ships** (only the atlas and the layout are in a build), but it's in your repository: a font whose licence forbids sharing the file doesn't belong in a public repo.
- **A dynamic font ships a subset of its file**, which any player can save from the network: its licence must allow distributing the font with an app (the OFL and Apache 2.0 do; a foundry's app or web licence may, a desktop licence usually doesn't).

## Variations

- **Several weights:** one font asset per face (`plexSans` and `digitsDisplay` are Medium and Bold of one family). Each is an atlas of its own; give the second only the characters it draws.
- **A wider range for effects:** an effect reaching out from the edge (an outline, a glow, a shadow's softness) is bounded by the field's range: `0.45 × pxRange ÷ size` em (0.075 em at 8 px over 48). `plexSansDisplay` is encoded with `pxRange` 16 (0.15 em) for titles with glows: the same 512² atlas as at 8, but its download is about two-thirds larger and every glyph quad about 1.5× the area, so only the font that wears the effects gets it. A text past its font's reach is clamped, and a debug build's warning names the `pxRange` that reaches.
- **A small atlas for numbers:** `DIGITS` alone (`digitsDisplay`, 18 glyphs, 256², 40 KiB) for damage numbers, timers and scores.
- **Text players type:** a [dynamic font](#dynamic-fonts) with the scripts your players use, its atlas the characters you know they'll write. A static font can hold them instead (Latin with Extended-A, Greek and Cyrillic fit 1024² at 48), at its VRAM from the first frame; a script no dynamic list covers draws the fallback glyph, or shows with the UI kit's HTML text, which has the browser's fonts.
- **CJK:** thousands of characters, beyond one atlas page. Japanese typed by players: a dynamic font with `KANA` and the kanji lists. For a few known strings, `charsFromFiles` with your strings file keeps a static atlas to the characters they use.
- **Two fonts for one name:** a text has one font, and no other is tried for a character it lacks. A name mixing Latin and kanji needs a font with both: IBM Plex Sans JP has Latin, Greek and Cyrillic too (some of them: not every Vietnamese letter).

## Pitfalls and checklist

- [ ] A static TTF, OTF or WOFF, at the weight you want; no WOFF2, no variable font.
- [ ] Its licence allows embedding in an app; `LICENSE.txt` (and the licence's text) beside it.
- [ ] The charset covers every string you ship: your strings file in `charsFromFiles`, the characters code builds (digits, `+`, `%`, `:`) in `chars` or a preset.
- [ ] Typographic punctuation (`– — … “ ” ‘ ’`) and `€` added if your text uses them: `LATIN_1` hasn't got them.
- [ ] No "missing" warning you didn't expect in the encode's output (a character the font doesn't have draws the fallback).
- [ ] No overlap warning, or the font's overlaps removed.
- [ ] The atlas within 1024² for one font, and well under the 2,000-glyph budget.
- [ ] `kerning: false` on a monospaced face (its layout drops to a fraction).
- [ ] A full `yarn assets` before committing; the outputs and `assets.lock.json` committed.
- [ ] A dynamic font: TrueType outlines; a licence that allows shipping the font; only the scripts your players write (the kanji lists are most of a subset); the characters you know in the atlas; its first text made before the player types.
- **A text decal in a dynamic font** draws a runtime glyph as the fallback (warned): a decal samples the atlas, not the pages. Put a decal's characters in the atlas.
- **A dynamic font's character that stays the fallback:** its subset doesn't have it (warned once a character, debug builds), or its pages are full of glyphs texts draw (warned once): raise `maxPages`, or keep fewer characters on screen.
- **A font missing in a production build:** no shipped scene lists it in its `fonts`, so neither its data nor its outputs are in the build: list it in a scene, or `loadFontAsync` fails.
- **"Its layout names the atlas …, and its data another":** the generated data is older than the outputs: `yarn gatherAppData`.
- **"Has no asset pipeline output":** the font was never encoded, or its encode failed (the dev server's log has why): `yarn assets --only <id>`.

### Budgets

A font's encode warns (it doesn't fail) past 2048² atlas pixels or 2,000 glyphs. The texture budgets' ceilings don't apply: a 2048² `MTSDF` atlas is 16 MiB, which would fail them, and a font may need it.

## Template file and example asset ids

No template file: `yarn importFont` writes the JSON.

- **The showcase:** `textShowcase` (`/?isDebug=true&startScene=textShowcase`), a station along an avenue for each option of the text and decals features, walked by a player, with the same labels as HTML world anchors at its east end; its measurement station (`&textMeasure=<case>`) is what this page's tables measured. Its Dynamic fonts station (`&textShowcaseStation=dynamic`) writes a name typed into a HUD field in the scene's two dynamic fonts, `plexSansJpDynamic` and `plexSansDynamic` ([Dynamic fonts](#dynamic-fonts)), which no other scene uses. The Hub's [text showcase example](../../hub/pages/examples/text/intro.md) walks it.

- **The toolkit's fonts** (`src/toolkit/fonts/<id>/`; the sources and licences: `CREDITS.md`), all IBM Plex (OFL 1.1), `MTSDF` at 48, `pxRange` 8 but `plexSansDisplay`'s 16:

  | Font              | Face                             | Charset                                       | Atlas      | Download (atlas, layout)     |
  | ----------------- | -------------------------------- | --------------------------------------------- | ---------- | ---------------------------- |
  | `plexSans`        | IBM Plex Sans Medium             | `ASCII`, `LATIN_1`, `€–—…“”‘’•°` (200 glyphs) | 1024 × 512 | 381 KiB, 56 KiB (12 gzipped) |
  | `plexMono`        | IBM Plex Mono Regular            | `ASCII` (95 glyphs), no kerning in the font   | 512²       | 171 KiB, 5.2 KiB             |
  | `digitsDisplay`   | IBM Plex Sans Bold               | `DIGITS` (18 glyphs)                          | 256²       | 40 KiB, 1.2 KiB              |
  | `plexSansDisplay` | IBM Plex Sans Bold, `pxRange` 16 | `ASCII`, `Ææ€–—…“”‘’•°` (107 glyphs)          | 512²       | 328 KiB, 19.5 KiB            |

- **The encoder's tests:** `devTools/assetPipeline/fonts/`, with a golden `DIGITS` atlas of `plexSans`' font in `fixtures/`.
