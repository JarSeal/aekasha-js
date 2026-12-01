Status: in progress | Phase 1 (spike)
Category: Text, Assets
Epic: p390_text-rendering-and-text-decals.md
Related: `src/_engine/kernel/init/CLAUDE.md` (the assets worker and its lazily imported jobs), `devTools/sbp/CLAUDE.md` (the lazy chunk's budget)

# The Dynamic Glyph Atlas — Plan

Text the build can't know (player names, chat, user content, a language added later) needs glyphs
that aren't in the static atlas. Unity's TextMeshPro and Godot both solve it with a dynamic atlas
that renders missing glyphs at runtime from the font file. This plan studies and, on a go, builds
the same: a font with `dynamic: true` ships its (subsetted) source font, and a missing glyph is
generated in a worker and added to the atlas while the text draws its fallback for a frame or two.

## Design (to confirm in Phase 1)

### D1. What ships

- The static atlas and layout (p391), plus the source font as a lazy asset
  (`<id>.source.ttf`, subset to the scripts the font's `dynamic.scripts` lists: `LATIN`,
  `GREEK`, `CYRILLIC`, `CJK`; subsetting with `subset-font` (HarfBuzz' subsetter) at encode time).
- The generator: p391's choice if it runs in a browser worker (WebAssembly or the TypeScript
  port), as a job of the assets worker `import()`ed on the first dynamic glyph (its own chunk),
  plus the font parser.
- Nothing of it in a build whose fonts are all static.

### D2. The flow

1. Layout meets a code point the font lacks: a dynamic font queues it (once), the text draws the
   fallback.
2. The worker parses the source font once, generates the queued glyphs' MTSDF tiles and metrics,
   and sends them back (transferables).
3. The main thread packs each tile into the atlas' free space (a skyline packer over the page),
   uploads the rect (`texSubImage` / `writeTexture` through three's texture update ranges), adds
   the glyph to the font's map, and marks the texts that wanted it dirty.
4. A full page adds another page: the atlas becomes a 2D array texture (a page per layer; the
   glyph's `atlasRect` gains a layer), so the graph reads with a layer index (a variant bit:
   only dynamic fonts pay it).

### D3. Limits

Pages up to `dynamic.maxPages` (default 4 × 2048²). When full, the least recently used dynamic
glyphs (never the static ones) are evicted and their texts relaid out. Kerning for dynamic glyphs
comes from the source font's `kern` / `GPOS` pairs read by the worker.

## Phases

### Phase 1: The spike (go / no-go)

1. Run p391's generator in a browser worker: the time to generate 1, 50 and 500 glyphs (Latin and
   CJK) on the dev machine and a mid-range phone, the chunk's size (minified and gzipped), the
   source font's size subset to Latin, Cyrillic and a common CJK set.
2. **Go** when a glyph costs under 2 ms in the worker, the chunk is under 300 kB gzipped, and a
   one-page update doesn't hitch the frame (measured with the profiler). **No go:** record the
   figures here, keep static atlases, and move the idea to p990 with the figures.

Spike figures (2026-12-01, the PC, WSL2, Node 22.13.0; the spike's code is in a scratchpad, none
of it in the repo):

- **The source font, subset** (`subset-font` 2.9.0, HarfBuzz; Latin and Cyrillic from `plexSans`'
  IBM Plex Sans Medium WOFF, 1,076 glyphs; CJK from IBM Plex Sans JP Medium 3.0.0's hinted WOFF,
  23,081 glyphs, 3.3 MB; both TrueType `glyf` outlines, GPOS kerning, no `kern`). "Lean" is
  `noHinting` and `noLayoutClosure`: hints mean nothing to a distance field, and a renderer without
  shaping needs no glyph reached only through GSUB (with the closure, adding ASCII to the CJK set
  added 250 kB of alternates). Sizes in kB:

  | Set | Characters | Subset as shipped (hinted) | Lean TTF | gzip | brotli | Lean WOFF | Lean WOFF2 |
  |---|---|---|---|---|---|---|---|
  | Latin (ASCII, Latin-1, Ext-A) | 319 | 69.6 | 35.5 | 19.2 | 16.6 | 19.0 | 14.1 |
  | Cyrillic (U+0400-04FF) | 192 of 256 | 53.7 | 26.2 | 14.9 | 12.9 | 14.7 | 11.1 |
  | Latin + Cyrillic | 511 | 124.1 | 63.6 | 33.7 | 28.8 | 33.6 | 25.2 |
  | CJK (kana, CJK punctuation, the 2,136 Jōyō kanji) | 2,360 of 2,386 | 1,089.2 | 545.4 | 370.2 | 328.9 | 369.4 | 289.5 |
  | CJK + ASCII | 2,455 | 1,337.0 | 558.8 | 378.0 | 335.7 | 377.0 | 295.5 |

  - A flat binary of the same outlines (fontkit's path commands, int16 deltas) is larger than the
    lean TTF (CJK 812.8 kB, 449.2 gzip): `glyf`'s own encoding is already compact, so the worker
    reads a lean TTF and no format of our own is needed.
  - WOFF2 saves 12 % on CJK against the TTF over HTTP brotli (290 against 329 kB), at the cost of a
    brotli decoder in the worker's chunk; the TTF served with the host's compression is the
    simpler route (step 2 sizes the decoder).
  - Per glyph, CJK: about 230 bytes lean, 157 gzipped. The subset takes 3-110 ms in Node (encode
    time only).
  - Open for Phase 2: a CFF-outline source (an OTF) stays CFF in HarfBuzz' subset, so the worker
    would need a CFF reader too, or the encoder refuses one for `dynamic`; and the OFL treats a
    subset as a Modified Version, so a font with a Reserved Font Name (IBM Plex reserves "Plex")
    ships its subset under another name (the encoder rewrites the name table).
- **The worker's chunk** (each candidate a module worker built by the repo's Vite 6.4.3, minified, ES
  format as the app's; the generation code complete, as step 3 times it; the true SDF is the
  encoder's own `flattenOutline` and `generateTrueSdf`). Sizes in kB:

  | Candidate | Worker JS (raw / gzip / brotli) | `.wasm` (raw / gzip / brotli) | Total gzip | Total brotli |
  |---|---|---|---|---|
  | A: p391's hybrid (msdfgen-wasm, fontkit) | 406.4 / 165.2 / 145.4 | 1,126.8 / 404.3 / 331.1 | **569.5** | 476.5 |
  | B1: Zappar's msdfgen core, fontkit | 400.7 / 165.8 / 146.0 | 296.0 / 117.1 / 94.9 | **282.9** | 240.9 |
  | B2: Zappar's msdfgen core, a minimal `glyf` reader | 27.9 / 11.8 / 10.6 | 296.0 / 117.1 / 94.9 | **128.9** | 105.5 |

  - **A fails the 300 kB limit on its `.wasm` alone**: msdfgen-wasm carries FreeType and Skia's
    path ops (its overlap preprocessing). The encoder keeps it; a browser can't afford it.
  - **`@zappar/msdf-generator` 1.2.4** (MIT, last release 2025-12; Chlumsky's msdfgen through
    embind, with its own font loader: `Font.loadFromMemory`, `getGlyphShape` (bounds only, no
    outline), `generateMSDF` / `generateMSDFWithOverlapFix`): used without its comlink worker
    wrapper (`dist/msdfgen_wasm.js`, its module factory, given `wasmBinary`). MSDF only, so the
    true SDF still writes alpha, and it needs the outline from a reader of ours.
  - **fontkit in a browser bundle is 378 kB minified**: fontkit 250.8, `brotli` 86.8 (its WOFF2
    decoder), `unicode-properties` 19.3, `restructure` 13.6. B1 passes the limit by 17 kB; only
    the kerning (GPOS) would need it, and the encoder can write the subset's kerning pairs in the
    layout format instead.
  - **The minimal `glyf` reader** (about 200 lines: `cmap` formats 4 and 12, `loca`, `glyf` simple
    and composite with their transforms, `hmtx`; point-matched composites not handled) matched
    fontkit exactly on every glyph of the three lean subsets (Latin, Cyrillic, CJK: the same glyph
    index and advance, and a byte-identical true SDF from the outline). A lean TTF (step 1) is
    all it reads.
  - Not measured, not needed: route 3 (a TypeScript port of msdfgen's core), since B2 leaves
    170 kB of room.
- **The time in a browser worker, the PC** (Windows Chrome 157 from WSL2, headless, one worker on
  a 16-thread CPU; the production build of the spike page; the lean subsets of step 1, Latin +
  Cyrillic 508 inked glyphs and the CJK set's 2,135 kanji; each count on fresh glyphs, the
  median of 5 runs, 3 for 500; `pxRange` 8; ms per glyph, everything the worker does for it):

  | Candidate | Size | Latin: 1 / 50 / 500 | CJK: 1 / 50 / 500 | Of it, the true SDF (Latin / CJK) |
  |---|---|---|---|---|
  | A: msdfgen-wasm + fontkit | 48 | 7.3 / 3.89 / 3.98 | 8.3 / 9.93 / 11.68 | 0.49-0.61 / 1.44-1.60 |
  | B1: Zappar + fontkit | 48 | 8.3 / 3.79 / 3.82 | 7.7 / 8.86 / 11.60 | 0.53-1.1 / 1.2-1.5 |
  | B2: Zappar + `glyf` reader | 48 | 10.2 / 3.95 / 3.84 | 7.2 / 9.54 / 11.41 | 0.50-2.0 / 1.3-1.5 |
  | B2, no overlap fix | 48 | 7.1 / 4.41 / 3.77 | 6.4 / 8.98 / 11.36 | |
  | B2 | 32 | 5.3 / 2.52 / 2.27 | 3.4 / 4.87 / 6.50 | 0.27-0.8 / 0.4-0.7 |
  | B2, no overlap fix | 32 | 5.1 / 2.13 / 2.42 | 4.2 / 5.32 / 6.37 | |
  | **S: `glyf` reader + true SDF only** | 48 | 2.1 / **0.61** / **0.55** | 1.3 / **1.44** / **1.57** | all of it |
  | **S** | 32 | 0.7 / **0.24** / **0.29** | 0.8 / **0.61** / **0.77** | all of it |

  - **msdfgen's MSDF is the cost:** about 3.3 ms a Latin glyph and 8-10 a CJK one at 48 px, the
    same in both WebAssembly builds (one msdfgen, its error correction included; neither exposes
    its settings). Zappar's overlap fix costs nothing measurable on this font (no overlapping
    contours). At 32 px it's about 2 and 4.5-5.8 ms. **No msdfgen route meets the 2 ms limit,
    even on the desktop.** The single glyph is slower per glyph than a batch (the first call's
    warm-up), and CJK's 500 more than its 50 (the later Jōyō slices are denser kanji).
  - **Candidate S** (found by this step, not in the plan): no msdfgen, the true SDF written into
    all four channels, so the text graph's median of RGB reads the same field as its alpha and
    the graph doesn't change. Its worker is **6.3 kB minified, 2.9 kB gzipped, no `.wasm`**. What
    it gives up: an SDF rounds sharp corners when magnified, which MSDF exists to keep; p391
    measured the true SDF's corners within 0.45 atlas px of the outline at 48 px, against 0.41 for
    msdfgen's median, so the rounding shows only on text drawn many times its atlas size.
  - **Correctness** against A (the encoder's generator), the median's side of the edge per pixel
    on a sample (60 Latin and Cyrillic glyphs, 30 kanji): B1 and B2's tiles the same sizes as A's
    (with the box from the flattened outline: Zappar's `getGlyphShape` is in em units, its box
    always holding the origin), the median within 3 of 255 (0.1 px of the range), 0.47 % of
    pixels on the other side, all at the edge; the alpha within 1. S: 0.03 % on the other side
    (24 of 84,868 at 48 px), its alpha A's own; its median differs from A's by up to 76 away from
    the edge, where an MSDF's channels disagree by design.
- **The time on a phone** (Honor MRK-NX1, Chrome 158 on Android, 8 cores; the same page over
  `https://<LAN address>:8444` from WSL2; the median of 3 runs, 2 for 500; ms per glyph):

  | Candidate | Size | Latin: 1 / 50 / 500 | CJK: 1 / 50 / 500 | Start (module, parse) |
  |---|---|---|---|---|
  | B2: Zappar + `glyf` reader | 48 | 16.0 / 8.24 / 8.61 | 20.7 / 19.39 / 24.96 | 38-61 ms, 9 / 30 ms |
  | B2 | 32 | 14.6 / 4.83 / 7.55 | 29.1 / 10.99 / 14.15 | 39-48 ms, 10 / 26 ms |
  | **S: `glyf` reader + true SDF only** | 48 | 1.7 / **1.27** / **1.28** | 3.3 / **2.78** / **3.38** | none, 0.4-1.6 ms |
  | **S** | 32 | 1.2 / **0.65** / **0.63** | 2.3 / **1.43** / **1.61** | none, 0.4-0.5 ms |

  - The phone is 2.2-2.4× the PC for S and about 2× for msdfgen. msdfgen's MSDF is 6.6-7.3 ms a
    Latin glyph and 16.6-21.5 a CJK one at 48 px: a 50-glyph chat line of kanji almost a second.
  - **S at 48 px is over the limit for CJK on the phone** (2.8-3.4 ms; Latin 1.3), and **under it at
    32 px** (CJK 1.4-1.6, Latin 0.6). The true SDF is brute force over every segment of a curve
    flattened to 1/100 px (the encoder's, built for accuracy, not speed); there's room in it: a
    coarser tolerance for runtime glyphs, segments bucketed by row so a pixel reads only those
    within the range, the winding from each row's crossings instead of every segment per pixel.
    Step 3b tried them (next item).
- **Step 3b: the fast true SDF** (candidate S2, `fastSdf.ts` in the spike, about 130 lines; its
  worker 7.9 kB minified, 3.6 kB gzipped): the sign from each row's crossings, sorted once a row
  (the encoder's half-open non-zero rule), and the distance from only the segments within half
  the range plus 1 px of the pixel (past it the byte saturates), through a grid of 8 px cells
  each listing the segments whose grown box overlaps it; typed arrays reused between glyphs.
  - **Against the encoder's `generateTrueSdf`**, every inked glyph of both subsets in Node, at 48
    and 32 px: at the encoder's 1/100 px tolerance **byte-identical** (max diff 0), and 2.3×
    (Latin) to 3.8× (CJK) faster, the flattening included. A coarser tolerance buys 10-30 % more
    for a byte or two of difference (1/50 px: max 1; 1/20 px: max 2, 0.1-0.4 % of pixels off by
    more than 1; 1/10 px: max 4, 3-8 %), so runtime glyphs keep 1/100 px: a dynamic glyph's field
    is what the static atlas would hold.
  - PC, the same run as above (ms per glyph, 1 / 50 / 500): 48 px Latin 1.3 / **0.27** / **0.21**,
    CJK 1.1 / **0.36** / **0.44**; 32 px Latin 0.9 / 0.16 / 0.16, CJK 0.5 / 0.36 / 0.33. Its tiles
    against A's: as S's (the same bytes).
  - **The phone** (Honor MRK-NX1, the same page; ms per glyph, 1 / 50 / 500): 48 px Latin
    2.4 / **0.61** / **0.43**, CJK 1.8 / **1.10** / **0.71**; 32 px Latin 3.5 / 0.52 / 0.33, CJK
    4.0 / 0.81 / 0.55. The start: the worker's round trip 26-53 ms (its script's fetch and the
    font's copy), the parse 0.5-0.8 ms, the first glyph after it 2.8-12 ms. **Every batch is
    under the 2 ms limit at 48 px, CJK included.** A lone glyph costs 1.8-4 ms (the 32 px ones
    more than the 48 px ones: the JIT's warm-up in a fresh worker, not the glyph), a few
    milliseconds of latency in a worker, against a frame's 16.7.
  - The encoder could use it too (the same output, faster encodes); not this plan's.
  - Correctness on the phone: the same comparison figures as the PC's, to the pixel.
  - **The rest:** the module's instantiation 4-7 ms (a compiled `.wasm` in the cache; 300-350 ms
    on a cold cache, the fetch and compile, in A and B), the font's parse 2-3 ms (Latin) and
    8 ms (CJK) in B2 against 0.1-0.2 ms in S (whose reader is lazy), the reply's transfer
    0.1-0.4 ms for 500 tiles.

### Phase 2: The worker job and the atlas pages

D1-D2: the job, the packer, the uploads, the array pages and their variant bit; tests on the packer
and the font map's growth.

### Phase 3: Eviction and the debug tab

D3; the Text tab shows a dynamic font's pages, its queued and evicted glyphs.

### Phase 4: The showcase and the Hub

A "type your name" station in `textShowcase` (a UI kit text field writing into a world text with
Latin, Cyrillic and a few CJK characters); the Text page's Dynamic fonts section;
`features/text/CLAUDE.md`.

### Phase 5: Versions and done

On the `p390-text` branch if it's still open, else its own branch (engine minor, app minor).
`CHANGELOG.md`; mark the plan done.

## Verification

Phase 1's figures; `yarn test`; `yarn sbp` (the chunk is lazy: nothing before the first frame);
the showcase's station on WebGPU and WebGL2.

## Non-goals

Shaping (the epic's Risks 3), colour emoji, generating static atlases in the browser.
