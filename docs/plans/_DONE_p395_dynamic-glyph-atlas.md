Status: implemented (Phases 1-5)
Category: Text, Assets
Epic: _DONE_p390_text-rendering-and-text-decals.md
Related: `src/_engine/kernel/init/CLAUDE.md` (the assets worker and its lazily imported jobs), `devTools/sbp/CLAUDE.md` (the lazy chunk's budget)

# The Dynamic Glyph Atlas — Plan

Text the build can't know (player names, chat, user content, a language added later) needs glyphs
that aren't in the static atlas. Unity's TextMeshPro and Godot both solve it with a dynamic atlas
that renders missing glyphs at runtime from the font file. This plan studies and, on a go, builds
the same: a font with `dynamic: true` ships its (subsetted) source font, and a missing glyph is
generated in a worker and added to the atlas while the text draws its fallback for a frame or two.

## Design (D1 and D2's uploads decided by Phase 1, 2026-12-02, with the user)

### D1. What ships

- The static atlas and layout (p391), plus the source font as a lazy asset: a **lean TrueType
  subset** (`<id>.source.<hash>.ttf`, HarfBuzz' subsetter through `subset-font` at encode time,
  `noHinting` and `noLayoutClosure`) of the scripts the font's `dynamic.scripts` lists (`LATIN`,
  `GREEK`, `CYRILLIC`, `CJK`, …). Phase 1: Latin + Cyrillic about 34 kB gzipped, kana and the
  Jōyō kanji about 370 kB. Served as a TTF with the host's compression, not WOFF2 (12 % smaller
  on CJK, but a brotli decoder in the worker).
  - **Refused for `dynamic`:** a font with CFF outlines (`CFF ` / `CFF2`: HarfBuzz keeps them CFF,
    and the worker reads `glyf` only), with a message naming a TrueType-flavoured build.
  - **A Reserved Font Name** (the OFL counts a subset as a Modified Version; IBM Plex reserves
    "Plex"): the encoder renames the subset's name table.
  - **The subset's kerning** is the encoder's, not the worker's: the pairs with at least one
    subset character (the GPOS `kern` feature's pair adjustments, read as fontkit's layout applies
    them: per covered pair, where p391's layout of each pair is quadratic in the characters), **as
    classes**, a lazy file beside the subset (Phase 2 step 2: written pair by pair, Plex Sans'
    Latin, Greek and Cyrillic past an ASCII atlas were 73,160 pairs, 583 kB, 91 gzipped, three
    times the subset; as 240 × 203 classes 73 kB, 22 gzipped, lossless. Keeping only same-script
    pairs saved nothing: the font's classes already keep scripts apart).
- **The generator: no msdfgen.** A dynamic glyph is **the true SDF written into all four
  channels**: the encoder's own field (byte-identical, by a faster algorithm), so the text graph's
  median of RGB reads the same field as its alpha and the graph doesn't change, nor do the
  effects (they read alpha). The price: an SDF rounds sharp corners when magnified far past its
  atlas size, which MSDF exists to keep (p391: the corners within 0.45 atlas px at 48 px, the
  median's 0.41). msdfgen in a browser is 3-4 ms a Latin glyph on the PC, 7-25 ms on a phone, and
  its smallest build 117 kB of `.wasm` (Phase 1).
- **The code:** a minimal `glyf` reader (about 200 lines: `cmap` 4 and 12, `loca`, `glyf` simple
  and composite, `hmtx`), the encoder's `flattenOutline` and the fast true SDF (about 130 lines:
  each row's crossings for the sign, a grid of the segments within reach for the distance). The
  fast SDF and the flattening move into the engine (`features/text/`, import-free, on
  `devTools/engineImports.test.ts`' list), and the encoder imports them: one definition, and
  faster encodes (2.3-3.8× on the true SDF). Phase 1's worker was 3.6 kB gzipped.
- Where it runs: a job of the assets worker `import()`ed on the first dynamic glyph (its own
  chunk, `src/_engine/kernel/init/CLAUDE.md`'s lazily imported jobs). Nothing of it in a build
  whose fonts are all static (`yarn sbp`).

### D2. The flow

1. Layout meets a code point the font lacks: a dynamic font queues it (once), the text draws the
   fallback.
2. The worker parses the source font once (0.5-0.8 ms on a phone), generates the queued glyphs'
   tiles (the fast true SDF in RGBA) and their advances and plane rects (`hmtx`, the tile's
   projection as the encoder's), and sends them back (transferables).
3. The main thread packs each tile into the page's free space (a skyline packer), adds the glyph
   to the font's map, and marks the texts that wanted it dirty. **One upload a batch:** the
   bounding rect of the batch's tiles (the band), from the page's CPU copy, in one sub-rect call
   (`queue.writeTexture` with the page's `bytesPerRow` and an offset; `texSubImage2D` /
   `texSubImage3D` with `UNPACK_ROW_LENGTH` and a source offset).
   - **Never `needsUpdate` on a page:** three r187 ignores a texture's `updateRanges` and uploads
     the whole page, 16 MB, which dropped 1-2 frames on a phone for one glyph (Phase 1 step 4).
   - **Not one call a tile:** on the phone a call costs 0.1-0.2 ms whatever its size, so 50
     tiles one by one were 3.5-4.8 ms of work, the band 1.6-2.3 (step 4b).
   - r187 has no public sub-rect upload, so the band goes through the backend's internals
     (`backend.get(texture).texture` and `device.queue`; `.textureGPU`, `backend.state.bindTexture`
     and `gl`): one module, with a test that fails on a three upgrade that renames them.
   - **Decided (Phase 2 step 4): no CPU copy.** A shelf packer (rows of 8 px height classes, filled
     left to right) puts a batch's tiles on a shelf edge to edge: one upload a run from a buffer
     of its own (a batch of 50 glyphs touches about 6 shelves). On the PC it costs less than the
     band (fewer bytes) and holds 3.5 % fewer tiles a page than a skyline packer. A context loss
     isn't handled (Phase 3: three r187 doesn't recover from one, so there's nothing to
     regenerate into). **A cap of glyphs a frame** is needed: placing and writing 522 tiles
     was 3.8-5.6 ms of main-thread work on the PC (step 5).
4. A full page adds another page: the atlas becomes a 2D array texture (a page per layer; the
   glyph's `atlasRect` gains a layer), so the graph reads with a layer index (a variant bit:
   only dynamic fonts pay it). **Open (Phase 2):** growing an array texture reallocates it and
   copies its layers (`copyTextureToTexture` takes a layer in `dstPosition.z`), measured there,
   against a texture a page and a batch key per page (no variant bit).
   - **Decided (Phase 2 step 4): the array texture**, grown a layer at a time on the GPU (0.2 ms of
     work on the PC). Page 0 is the static atlas copied into its corner (a static font's draw path
     doesn't change). A glyph's page goes in its `u` as `u + 2 × (page + 1)` (Phase 2 step 5: an
     atlas glyph keeps its atlas UV, `u` below 1, so the text decals, which sample the atlas, read
     the same rects), so no attribute and no variant bit: a dynamic font's material (a table is
     per font) decodes it.

### D3. Limits

Pages up to `dynamic.maxPages` (default 4 × 2048²). When full, the least recently used dynamic
glyphs (never the static ones) are evicted and their texts relaid out. Kerning for dynamic glyphs
is the encoder's pairs between the subset's glyphs (D1), read with the subset; the worker reads no
`kern` or `GPOS`.

## Phases

### Phase 1: The spike (go / no-go) — done

1. Run p391's generator in a browser worker: the time to generate 1, 50 and 500 glyphs (Latin and
   CJK) on the dev machine and a mid-range phone, the chunk's size (minified and gzipped), the
   source font's size subset to Latin, Cyrillic and a common CJK set.
2. **Go** when a glyph costs under 2 ms in the worker, the chunk is under 300 kB gzipped, and a
   one-page update doesn't hitch the frame (measured with the profiler). **No go:** record the
   figures here, keep static atlases, and move the idea to p990 with the figures.

**Decided: go** (2026-12-02, with the user), **with another generator than the plan's and an
upload rule** (D1, D2 rewritten):

| Criterion | p391's generator (msdfgen in a worker) | **The true SDF in four channels (S2)** |
|---|---|---|
| Under 2 ms a glyph in the worker | No: 3.8-11.7 ms on the PC, 8.2-25 on the phone | **Yes:** a batch's glyphs 0.21-0.44 ms on the PC, 0.43-1.10 on the phone, at 48 px, CJK included; a fresh worker's lone glyph 1.8-4 ms on the phone (the JIT's warm-up) |
| Chunk under 300 kB gzipped | No: 569.5 kB (msdfgen-wasm and fontkit); 128.9 with Zappar's build and our reader | **Yes:** 3.6 kB, no `.wasm` |
| No hitch from a one-page update | — | **Yes, with one band upload a batch** (no dropped frame on the phone, WebGL2 or WebGPU); no with three's own upload (the whole page: 1-2 frames dropped on the phone) |

As built (the spike, none of it in the repo): its code was in a session scratchpad, with the
reusable parts copied to the gitignored `.cache/p395-spike/` for Phase 2 (`glyf.ts`,
`fastSdf.ts`, `protocol.ts` (the tile projection, as msdfgen-wasm's `computeGlpyhMsdfData`), the
workers, the pages, the hitch probe `hitchPage.js` / `hitch.mts`, the results' JSON): read them
there, then delete the folder. The dependencies it installed (`subset-font` 2.9.0,
`@ibm/plex-sans-jp` 3.0.0, `@zappar/msdf-generator` 1.2.4, `joyo-kanji` 0.2.1) are in no
`package.json`; Phase 2 adds `subset-font` (the encoder's).

Spike figures (2026-12-01 to 12-02, the PC, WSL2, Node 22.13.0, and the phone):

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
  - **The rest:** the module's instantiation 4-7 ms (a compiled `.wasm` in the cache; 300-350 ms
    on a cold cache, the fetch and compile, in A and B), the font's parse 2-3 ms (Latin) and
    8 ms (CJK) in B2 against 0.1-0.2 ms in S (whose reader is lazy), the reply's transfer
    0.1-0.4 ms for 500 tiles.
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
  - Correctness on the phone: the same comparison figures as the PC's, to the pixel.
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
- **Step 4: a page update's frame hitch, the PC** (the app on the scene runner's dev server,
  `textShowcase` in the debug env with the test bridge, on WebGPU and on WebGL2 (the Renderer tab's
  `forceWebGL`) in the Windows Chrome on the AMD RDNA 3 GPU, a 144 Hz display; the probe a page
  script through `page.evaluate`, nothing in the repo: a 2048² RGBA page on a quad in front of
  the camera, an update every 10 frames, 30 of them per case, 56 × 56 px tiles (a 48 px glyph's
  with its range); the CPU frame from `MAIN`'s first system to `LATE_MAIN`'s first, the update
  in `APP_RENDER_SYNC` last, the GPU from `onGpuFrameTime`; median / p90 in ms):

  | Case | WebGPU: CPU frame, update frames | WebGL2: CPU frame, update frames | The update's own work (WebGPU / WebGL2) |
  |---|---|---|---|
  | Quiet (no update) | 0.90-1.04 / 1.11-1.26 | 0.80-0.92 / 0.97-1.09 | |
  | Whole page (three's `needsUpdate`: 16 MB, r187 ignores `updateRanges`), 1 tile | 1.79 / 1.94 | 2.78 / 3.08 | 0.01 (the upload is in the render) |
  | Whole page, 50 tiles | 1.82 / 1.97 | 3.04 / 3.42 | 0.13 |
  | Direct sub-rect (`queue.writeTexture` / `texSubImage2D` through the backend's texture), 1 tile | 1.00 / 1.28 | 1.04 / 1.46 | 0.03 |
  | Direct sub-rect, 50 tiles | 1.25 / 1.55 | 1.21 / 1.44 | 0.46 / 0.28 |
  | Staging 512² texture (`needsUpdate`, 1 MB) + `copyTextureToTexture` per tile, 1 tile | 1.41 / 1.77 | 1.09 / 1.32 | 0.38 / 0.10 |
  | Staging + copies, 50 tiles | 1.99 / 2.49 | 1.50 / 1.76 | 1.09 / 0.57 |

  - **No case dropped a frame:** the interval between frames after an update stayed 6.92-6.97 ms
    (the display's 6.95) in every case on both backends; the GPU frame time didn't move on WebGPU
    (0.22-0.25 ms: a texture write isn't in the render pass' timestamps), and on WebGL2 its p90
    rose with the whole page (0.9 ms) within the quiet run's own outliers (max 3-4 ms).
  - **The whole page costs the most CPU** (+0.8 ms WebGPU, +2 ms WebGL2: 16 MB through the driver
    every update), the direct sub-rect the least (+0.03 ms a tile, +0.3-0.5 ms for 50). The
    staging route (`copyTextureToTexture`, three's public API, which takes a `Box2` and a layer in
    `dstPosition.z`) costs about 20 µs a copy on WebGPU (each a command encoder and a submit of its
    own) and its staging texture's whole upload.
  - The spike page's own hitch test (a bare three `WebGPURenderer`, `?hitch=1`, for the phone) in
    the same Windows Chrome: the same picture (whole page 1.0-1.1 ms, direct 50 0.7 ms, copy 50
    1.4 ms, no interval over 7.1 ms).
- **Step 4 on the phone** (Honor MRK-NX1, Chrome 158; the spike page's hitch test: a bare three
  `WebGPURenderer` drawing the page on a quad full screen at DPR 2, the same cases; the CPU from
  the update through the render call and the copies; median / p90 / max in ms):

  | Case | WebGL2: CPU, update frames | WebGL2: interval after an update | WebGPU: CPU, update frames | WebGPU: interval after an update |
  |---|---|---|---|---|
  | Quiet | 1.0-1.2 / 1.6-1.9 | 16.6-16.7 / 16.7-16.8 | 1.2-2.4 / 2.2-4.1 | 22-33 / 33-50 |
  | Whole page, 1 tile | **34.6 / 44.5 / 61** | **33.3 / 44.5 / 55.7** | 7.1 / 13 / 17 | 33.3 / 33.4 / 50 |
  | Whole page, 50 tiles | **43.5 / 50.5 / 54.9** | **33.3 / 50 / 50.1** | 11.0 / 16.9 / 17.3 | 33.3 / 50 / 55.5 |
  | Direct sub-rect, 1 tile | 1.7 / 2.5 / 4.1 | 16.7 / 16.7 / 16.8 | 2.9 / 4.2 / 4.5 | 33.3 / 50 / 50 |
  | Direct sub-rect, 50 tiles | 6.4 / 9.4 / 11.5 | 16.7 / 16.7 / 16.8 | 11.4 / 17.7 / 19.7 | 33.3 / 50 / 66.6 |
  | Staging + copies, 1 tile | 2.3 / 3.2 / 23.4 | 16.7 / 16.8 / 16.8 | 6.2 / 9.7 / 12.6 | 33.3 / 33.4 / 50 |
  | Staging + copies, 50 tiles | 7.8 / 15 / 16.6 | 16.7 / 16.7 / 16.7 | 11.9 / 31.5 / 35.1 | 33.3 / 33.4 / 50 |

  - **The whole page hitches on WebGL2:** a 35-60 ms frame, one or two frames dropped at 60 Hz,
    for one glyph. Three's own update path (r187 uploads the whole texture) is out.
  - **A direct sub-rect doesn't drop a frame on WebGL2:** 1.7 ms for a tile, 6.4 / 9.4 / 11.5 ms
    for 50 (texSubImage2D about 0.1-0.2 ms each), every interval 16.7-16.8.
  - **WebGPU on this phone runs the spike at 30 fps when quiet** (intervals 22-33 ms, p90 33-50;
    WebGL2 holds 60 on the same page; why wasn't looked into), so its intervals can't show a hitch under 33 ms; its CPU
    figures can: `queue.writeTexture` costs about 0.18 ms a call here (50 tiles 8.9 ms of work,
    11.4 ms with the frame), the whole page's 16 MB 7-11 ms, the staging route's copies the most
    (50 of them 12-31 ms, each copy a command encoder and a submit).
  - So the cost is per call on the phone, not per byte: 50 tiles want one upload, not 50.
- **Step 4b: the band upload** (the batch's tiles into the page's CPU copy, then one sub-rect
  upload of their bounding rect from it: `writeTexture` with the page's `bytesPerRow` and an
  offset, `texSubImage2D` with `UNPACK_ROW_LENGTH` and a source offset; a lone tile its 56 × 56,
  50 tiles the full rows they span, 2048 × 112-168 px, 0.9-1.4 MB). The app again, every case,
  PC (CPU frame of the update frames, median / p90 ms; the update's work):

  | Case | WebGPU | WebGL2 |
  |---|---|---|
  | Quiet | 0.74-0.87 / 0.88-1.1 | 0.67-0.78 / 0.81-0.95 |
  | Whole page, 1 tile | 1.51 / 1.85 | 2.68 / 2.84 |
  | Direct, 50 tiles (50 calls) | 1.15 / 1.49 (work 0.41) | 0.82 / 1.05 (work 0.20) |
  | **Band, 1 tile** | 0.91 / 1.07 (work 0.16) | 0.73 / 0.88 (work 0.02) |
  | **Band, 50 tiles** (one call) | 1.20 / 1.74 (work 0.43) | 0.87 / 1.15 (work 0.18) |
  | Staging + copies, 50 tiles | 1.52 / 2.06 (work 0.80) | 1.08 / 1.25 (work 0.40) |

  On the PC a band costs what the tiles one by one do (the bytes, not the calls, at this speed);
  no interval after an update over 8.4 ms.
- **Step 4b on the phone** (the spike page again, every case; this time WebGPU held 60 fps when
  quiet, where step 4's run held 30: the phone's state between runs, which also moves the
  figures run to run; median / p90 / max ms):

  | Case | WebGL2: CPU, update frames | WebGL2: interval after | WebGPU: CPU, update frames | WebGPU: interval after |
  |---|---|---|---|---|
  | Quiet | 0.9-1.6 / 1.8-3.7 | 16.7 / 16.7 / 16.8 | 1.5-1.9 / 3.1-3.6 | 16.7 / 16.7 / 16.8-33.4 |
  | Whole page, 1 tile | 15.7 / 20.5 / 37.6 | 16.7 / 16.8 / **33.4** | 5.7 / 8.0 / 10.6 | 16.7 / **33.4** / 33.4 |
  | Whole page, 50 tiles | 19.2 / 49.4 / 52.3 | 16.7 / **50** / 50.1 | 7.5 / 15.8 / 20.8 | 16.7 / **33.4** / 33.4 |
  | Direct, 50 tiles (50 calls) | 4.7 / 7.5 / 9.6 (work 3.5 / 6.1 / 8.2) | 16.7 / 16.7 / 16.8 | 6.2 / 11.5 / 17.4 (work 4.8 / 9.6 / 16) | 16.7 / 16.7 / 16.8 |
  | **Band, 1 tile** | 1.5 / 2.4 / 2.6 (work 0.3 / 0.6 / 1.3) | 16.7 / 16.8 / 16.8 | 2.3 / 2.7 / 6.0 (work 0.8 / 1.1 / 2.2) | 16.7 / 16.7 / 16.8 |
  | **Band, 50 tiles** | 2.6 / 7.2 / 14.3 (work **1.6** / 4.9 / 13.1) | 16.7 / 16.7 / 16.8 | 3.8 / 10.1 / 11.2 (work **2.3** / 6.8 / 7.4) | 16.6 / 16.7 / 16.8 |
  | Staging + copies, 50 tiles | 5.5 / 13.4 / 15.5 | 16.7 / 16.7 / 16.8 | 10.6 / 28.9 / 31.4 | 16.7 / **33.3** / 33.4 |

  - **The band upload drops no frame on either backend**, 1 tile or 50: a lone glyph's upload
    0.3-0.8 ms of work, a 50-glyph batch's 1.6-2.3 (p90 4.9-6.8), half to a third of the per-tile
    route's. The whole page drops frames on both (p90 33-50 ms intervals), and so do the staging
    copies on WebGPU.
  - The p90s and maxima are the phone's noise as much as the upload's (the quiet frames' own max
    3.4-7.5 ms CPU, an occasional 33 ms interval when quiet).

### Phase 2: The worker job and the atlas pages — done

D1-D2, in this order:

1. **The fast true SDF into the engine:** `flattenOutline` and the fast SDF (`.cache/p395-spike/`'s
   `fastSdf.ts`) as import-free modules in `features/text/`, on `devTools/engineImports.test.ts`'
   list; the encoder's `trueSdf.ts` replaced by them (its tests kept, plus one that the two
   agree byte for byte; the golden `DIGITS` atlas unchanged, so no `FONT_ENCODER_VERSION` bump
   unless it moves).
2. **The schema and the encoder:** `dynamic: { scripts, maxPages }` on `FontSchema.ts`; the lean
   subset, its renamed name table, the CFF refusal, the subset's kerning file; their outputs in
   `assets.lock.json`, the generated data's URLs (`__sourceUrl`-like keys in `OUTPUT_URL_KEYS`, so a
   build copies them); `subset-font` pinned. Measure the kerning file's size (Latin + Cyrillic,
   CJK).
   - As built: `FONT_DYNAMIC_SCRIPTS` `LATIN` (ASCII, Latin-1, Extended-A, -B and Additional,
     General Punctuation, Currency), `GREEK` (and Greek Extended), `CYRILLIC` (and its
     Supplement), as whole blocks (the font decides what it has); `CJK` waits for Phase 4's font.
     `FONT_DYNAMIC_DEFAULTS` (`maxPages` 4) apart from `FONT_DEFAULTS`, which spreads into a valid
     JSON. The generated entry's `dynamic: { maxPages, __subsetUrl?, __kerningUrl? }` (not
     `__sourceUrl`: the development data's source fallback has that name). The subset is always
     renamed `AekashaDynamicSubset` and keeps only `cmap`, `glyf`, `loca`, `head`, `hhea`, `hmtx`,
     `maxp`, `name`, `post` (v3) and `OS/2` (no GSUB, GPOS, GDEF, hinting); HarfBuzz drops the
     licence name record by default, so the encode preserves it with the copyright, trademark,
     maker, designer and URLs. A static font's cache key is unchanged (the resolved font has
     `dynamic` only when set). The app's `plexSansDynamic` (`textShowcase`'s folder, the toolkit's
     Plex Sans Medium WOFF, an ASCII atlas, the three scripts): 730 characters, the subset 52.5 kB
     (28.3 gzipped), the kerning file 72.8 kB (21.8 gzipped), encoded in 1.1 s. CJK's kerning
     file is measured with Phase 4's font.
3. **The worker job:** the `glyf` reader and the generation as an assets worker job, `import()`ed
   on the first dynamic glyph; tests against fontkit on the toolkit's fonts (the spike's check:
   every glyph's index, advance and field).
   - As built: `GlyfReader.ts`, `GlyphTiles.ts` (both on `devTools/engineImports.test.ts`' list
     for the encoder's tests), the job `features/text/worker/AssetsSwitchGlyphs.ts`
     (`GENERATE_GLYPHS`, kind `GLYPHS`: always the worker, no `AppConfig` key; the subset fetched
     by the worker, once per URL) and `DynamicGlyphTiles.ts`' `generateGlyphTilesAsync` (lazy;
     the kernel's `requestAssetsWorker` exported `@internal` instead of a request function in
     `AssetsAPI.ts`, which every build would ship). **A dynamic tile is the static atlas's tile
     exactly** (every ASCII and Latin-1 glyph of `plexSans`: size, plane, advance, every byte of
     the true SDF): the box is the outline's exact one (the quadratics' extrema, msdfgen's
     `bound()`), as 32-bit floats (msdfgen-wasm keeps a glyph's bounds so; with the flattened box,
     or in doubles, Å's ring was a byte off). The reader matches fontkit on every glyph of the
     three toolkit fonts' Latin, Greek and Cyrillic subsets; no toolkit glyph uses point
     matching. Node: 0.25 ms a glyph at 48 px, 0.18 at 32, the parse 0.2 ms.
4. **The page and the uploads:** the skyline packer over a page, the band upload module (both
   backends, its three-internals test), D2's open choices decided by measuring (the CPU copy or
   batch-owned rows; the array texture or a texture a page).
   - As built: `GlyphShelfPacker.ts`, `GlyphPageGpu.ts`, `GlyphPages.ts` (the text notes' Dynamic
     pages). Packing, offline on the real tiles (Latin, Greek, Cyrillic, 2048² pages, padding 2):
     a skyline packer 2,335 tiles on a page at 48 px and 4,176 at 32, shelves of 8 px classes
     2,254 and 4,085 (16 px classes 2,191 for 4 runs a 50-glyph batch instead of 6), alike on
     CJK-like squares. The upload probe (`.cache/p395/pagesProbe.js` in the app on the scene
     runner's Windows Chrome, the RDNA 3 GPU; work per update, median / p90 ms, WebGPU and
     WebGL2): a tile's run 0.03 / 0.04 and 0.02 / 0.03 against the band's 0.20 / 0.29 and
     0.03 / 0.05; 50 tiles in 6 runs 0.38 / 0.45 and 0.21 / 0.27 against the band's 0.68 / 1.10
     and 0.36 / 0.58; the static atlas's copy 0.03; a growth (2 to 5 pages copied) 0.20 / 0.61
     and 0.19 / 0.84 (WebGL2's GPU frame p90 2.9 ms in it); no interval past the display's 6.95
     ms. The real modules on both backends (`.cache/p395/pagesCheck.js`): `plexSansDynamic`'s
     ASCII atlas on page 0, 16, 522 and 522 (at 96 px) glyphs from the worker, page 1 opened by
     the last; the tiles 150 ms in the worker for 522 at 48 px, placing and writing 3.8-5.6 ms
     on the main thread (13 at 96 px). A texture without data is allocated with `needsUpdate`
     and `source.dataReady = false` (without the flag it stays a 1 × 1 placeholder on WebGPU).
     **The phone** (Honor MRK-NX1, Adreno 6xx, Chrome 158, a 60 Hz display; the same probe in the
     app through `.cache/p395/phone/`, step 6's as built; work per update, median / p90 ms,
     WebGPU and WebGL2): a tile's run 0.11 / 0.14 and 0.09 / 0.19 against the band's 0.41 / 0.97
     and 0.12 / 0.30; 50 tiles in 6 runs 0.88 / 1.13 and 0.69 / 0.92 against the band's 1.64 /
     2.05 and 1.56 / 2.30; the static atlas's copy 0.26 and 0.16; a growth (2 to 5 pages
     copied) 0.95 / 2.07 and 1.05 / 1.44. The runs dropped no frame (the next frame 16.5-16.8 ms
     after, p90 17.4-18.8, as the quiet ones); **a growth did on both**: on WebGPU its next frame
     22-25 ms after (3 growths), on WebGL2 one of 3 was 118 ms (the others 16), a page being 16 MB
     of RGBA (Phase 3 weighs it, with the eviction).
5. **The font map's growth:** `FontData` taking glyphs after the parse (it's "never written after
   the parse" today: the readers' assumptions checked), the texts that wanted them relaid out;
   tests on the packer and the map.
   - As built, in four sub-steps (the text notes' Dynamic fonts at runtime, Text layout, The text
     graph, Text batches' system):
     - **5a, the map:** `FontData.staticGlyphCount` (public) and `kerningClasses` (internal);
       `FontGrowth.ts`' `addFontGlyphs` (the arrays replaced by longer ones, so readers read them
       through the font each call) and `setFontKerningClasses`; the layout's `getKerning` reads
       the map, then the classes; `staticGlyphsOnly` for the text decals, which draw a runtime
       glyph as the fallback (their material samples the atlas; dynamic glyphs in decals would
       need paged decal materials: not this plan's). The readers checked: the layout (through the
       font each call), the materials (`font.atlas`: the paged path below), the text decals (the
       atlas: static glyphs only), the material editor's missing characters, the debug tab (the
       atlas's figures, still right).
     - **5b, the paged graph:** a table of a font with pages builds `TextAtlas` with
       `atlasSize`: the vertex stage decodes the page and the tile (an atlas glyph's scaled into
       page 0's corner), the layer a flat varying, every sample through one base texture node a
       growth re-points (no rebuild). A static font's WGSL is byte for byte the same (six
       variants); `textShowcase` passes its 130 scene runner cases on its baselines. Trap: an
       array texture filtered nearest both ways builds `textureLoad` (the pages are linear).
     - **5c, the runtime side:** `DynamicFonts.ts`, a lazy chunk the font's load `import()`s; a
       handle per font on `Fonts.ts` (`getPages`, `requestGlyph`, `dispose`) and the lander. The
       pages are made by the font's **first text table** (decided with the user: 16 MB of GPU
       memory from its first text, against a material rebuild and a pipeline compile mid-play at
       its first runtime glyph). A request of 64 code points at most, one in flight a font; the
       kerning file with the first request, the first tiles waiting for it. Freed with the atlas;
       **the worker keeps a subset it parsed** (by URL: a scene coming back reuses it; dropping it
       needs a worker message of its own).
     - **5d, the wiring:** a text's layout asks its dynamic font for a character it lacks and
       waits by font; the texts' system adds the glyphs that came first in its frame (once a
       frame, 64 inked tiles) and queues the waiting texts, so they draw their glyphs that frame.
       Pools and debug text ask without waiting. A static font's missing character warns as
       before; a dynamic font warns about what it can't make itself, **one warning a batch** (8
       characters named, the rest counted): a warning a character was 1,290 lines for a page of
       Latin to Cyrillic, and the first run's landing frames took a median of 2.5 ms with them against
       0.4 without (the check below).
   - **Checked in the app** (`.cache/p395/textCheck.js` / `.mts`: the scene runner's Windows Chrome
     157, the RDNA 3 GPU, `textShowcase` in the debug env; `plexSansDynamic`, an ASCII atlas of 95
     glyphs, through the public API): three texts in Latin-1, Cyrillic and Greek (one with an
     outline and a shadow, one `SCREEN`) drew the fallback, then their 41 runtime glyphs within
     21 frames, on WebGPU and WebGL2 alike (WebGL2's `sampler2DArray` path compiles and draws);
     `一`, outside the subset, kept the fallback. Kerning laid out to the kerning file's amount for
     an atlas + runtime, a runtime + atlas and a runtime + runtime pair (−0.05, −0.05, −0.068 em).
     **The text system's frame** (two systems around `TEXT_SYNC`; median / p90 / max ms, WebGPU
     and WebGL2): every Latin-1 to Cyrillic code point asked at once (484 runtime glyphs more in 11
     frames, 64 a frame at most; the subset has 525 of them) 0.43 / 0.70 / 0.70 and 0.39 / 0.60 / 1.05 in the frames that
     added glyphs, 0.035 in the others; a 900-character text laid out again alone 0.26 / 0.33 /
     0.40 and 0.25 / 0.37 / 0.40. **On the phone** (step 4's): the landing frames 2.27 / 3.80 /
     4.73 and 1.37 / 1.82 / 2.07 (484 glyphs in 12 frames), the others 0.26 and 0.24; the
     900-character relayout 0.78 / 0.93 / 2.22 and 0.78 / 1.27 / 1.71; the first texts' 41
     glyphs within 21 frames, the kerning as on the PC. At 64 tiles a frame the landing is about
     a quarter of a 60 Hz frame at its p90 on WebGPU: kept (a burst of a whole script is rare;
     a lower cap would spread it over more frames of fallback).
   - **Still open:** a context loss (D2: the
     glyphs regenerated) isn't handled yet (Phase 3, with the eviction); and a public
     `unloadFont(id)` for a font loaded `isPersistent` (a font a scene loads already goes with that
     scene's release; a persistent one only when its atlas `font:<id>` is deleted by hand), refusing
     while a live text uses it: a text feature follow-up, not this plan's (raised 2026-12-02).
6. `yarn sbp`: nothing of it in the app's first download, nor in a build without a dynamic font.
   - As built (`yarn sbp --profile all`, then the app's again after each fix): **the app's first
     download** (427.7 kB gzipped, unchanged by the fixes) holds the hook alone: `Fonts.ts`'
     `import()` of `DynamicFonts.ts` with its error, the handle registry and the lander, 0.16 kB
     gzipped (the registry's 0.08 of it could move onto `FontData`, about 0.05 saved for four
     test files' churn: left). The text group 3.0 → 3.2 kB against the committed baseline, within
     its 4 KiB. **Two fixes:** `DynamicFonts.js` was 7.9 kB gzipped, more than half of it the
     generator (the reader, the field, the flattening, the tiles), downloaded with every dynamic
     font for the main-thread fallback only: (1) the fallback `import()`s the job module
     (`generateSubsetGlyphTilesAsync`, which the job uses too), and (2) the batch's format
     (`GLYPH_TILE_STRIDE`, `GlyphTiles`, `GlyphTileOptions`) moved into the import-free
     `GlyphTileFormat.ts` (on `devTools/engineImports.test.ts`' list for the encoder's tests):
     the pages, the map and the lander read the stride from `GlyphTiles.ts`, which kept the
     generator in their chunk. Now `DynamicFonts.js` 4.2 kB, the worker's `AssetsSwitchGlyphs.js`
     4.1 kB (key `assets/AssetsSwitchGlyphs.js@AssetsWorker`), the fallback's own chunk 4.2 kB.
     **A build without a dynamic font** downloads none of it; the chunks are emitted (an
     `import()` names them: `DynamicFonts.js` in any build with `text()`, the worker's job in
     every build, the banner's and the UI kit embed's included), as every assets worker job is.
     A define folding them out of such a build (from the gathered fonts) wasn't built.
     `sbp.config.ts`: a 0 `modules` budget per dynamic module (`worker/` as a folder), so a
     static import of one fails `yarn sbp` by name. The baselines recorded after the phone's run
     (`yarn verify:baselines --update`: `bundle.json`'s three new chunks, `TextObjectLayout.js`
     +0.4 kB, `TextLayout.js` and `TextSystem.js` +0.1; the embeds' the worker's job alone;
     `api.json` the plan's exports so far; no debug code in the production build or the embeds).
     The phone's run: `.cache/p395/phone/` (`phoneServe.mts`, the app's dev server over HTTPS on
     8444 with `runner.js` injected, `?p395=start` running the pages probe and the text check on
     WebGPU then WebGL2 and posting each result; `dryRun.mts` the same in the Windows Chrome).

### Phase 3: Eviction and the debug tab — done

D3; the Text tab shows a dynamic font's pages, its queued and evicted glyphs.

**Decided (2026-12-02, with the user):**

- **Only idle glyphs are evicted.** A live text holds copies of its glyphs' atlas rects (its
  glyph range), so evicting a glyph it draws would draw another glyph in its tile; relaying such
  texts out (D3 as written) asks for the glyphs again and evicts others, a loop whenever the
  glyphs in use outgrow the pages. So a runtime glyph counts its users (texts by their last
  layout, pool slots by their spawn), a glyph at 0 is idle, and the oldest idle glyphs make room;
  with none idle the pages are full of glyphs in use, and the fallback is drawn as before.
- **Grow first, evict at `maxPages`** (the phone's growth hitch, Phase 2 step 4: 22-25 ms on
  WebGPU, one of three 118 ms on WebGL2): a font grows once or twice a session (Latin, Greek and
  Cyrillic fit on page 0 and at most one more; the Jōyō set on two), and evicting first would
  flash a returning name's fallback while its glyphs come back. Documented, not changed; no
  `initialPages`.
- **Context loss isn't handled:** three r187 doesn't recover from one (`Renderer._onDeviceLost`
  logs and sets `_isDeviceLost`; neither backend restores, and the engine has no handler), so
  there are no pages to regenerate into. D2's line amended; when the engine gets a restore path,
  the pages' part is "evict every runtime glyph and ask again", step 2's path.
- **The debug tab:** figures and character lists, no per-tile overlay on the page view.

Steps:

1. **Room on the pages** (`GlyphShelfPacker.ts`, `GlyphPages.ts`): `free(place)` leaves a gap on
   its shelf (adjacent gaps merged); a tile of the shelf's height class takes the first gap it
   fits; a shelf emptied whole takes any class up to its height. A tile placed in freed space
   clears its whole slot, padding included (a run's write covers neither its last tile's right
   padding nor the rows below its tallest: zeros on a fresh page, an old tile's pixels after an
   eviction, which a bilinear tap at the new tile's edge would read). Tests: the packer, the
   runs' bytes.
2. **Glyph use and eviction** (`DynamicFonts.ts`, `FontGrowth.ts`, `TextObjectLayout.ts`,
   `TextPoolRenderer.ts`, `TextObject.ts`): a use count per runtime glyph (the layout writes the
   runtime glyphs' indices, a dynamic font only), taken by a text's layout and given back at its
   next, a font change or its disposal, by a pool slot's spawn and given back at the slot's
   next; idle glyphs in a `Set` in the order they went idle. A tile that doesn't fit evicts the
   oldest idle glyphs, its height class's first, then whole shelves; an evicted glyph leaves
   `glyphIndices` and `asked`, its index reused by the next glyph added (the arrays stop growing;
   the kerning classes rewritten on reuse). "No room" lasts only while nothing is idle; the full
   warning means full of glyphs in use. Debug text takes no counts (`plexMono`, static). Tests.
3. **The debug tab** (`_dbg__TextTab.ts`, `_dbg__TextAtlasWindow.ts`): a dynamic font's row
   (`dynamic`, atlas + runtime glyphs); the atlas window's page picker (the pages read back,
   `renderTexturePreviewAsync`'s layers), the figures (pages of `maxPages`, runtime, in use,
   idle, queued, in flight, waiting to land, failed, evicted, the kerning file), the queued and
   evicted characters, "Evict idle glyphs"; a debug-info getter on the handle (`@internal`).
   Tests in `_dbg__Text.test.ts`; the `textShowcase` debugger shot's baseline if the tab's font
   list shows `plexSansDynamic`.
4. **The check in the app:** an `@internal` override of the page size and `maxPages` (256² × 2,
   say) for the check script, eviction under churn on the PC and the phone on both backends (the
   landing frame, no wrong glyph drawn); `yarn sbp`, the baselines, the text notes, As built.

As built (the text notes' Dynamic pages, Dynamic fonts at runtime and Text debugging):

- **Step 1:** `GlyphShelfPacker`'s `free(place, tileWidth)` (a gap merged with its neighbours, or
  the shelf's free space moved back when the slot ends at it; a wrong place throws) and a place's
  order: a shelf of the class with room at its end, a gap of the class, a new shelf, an emptied
  shelf taken by a lower class, a new page. **Every run's write covers its padding** right and
  below (not only a tile in freed space: one rule, a few bytes a run), so a reused slot is
  cleared. `GlyphPages`' `freeTile`, `getHeightClass`, `getShelf`, and `addTiles`' `makeRoom`
  callback.
- **Step 2:** `GlyphHolds.ts` (the renderer's chunk): `holdLayoutGlyphs` (the layout's decoded
  glyphs, `TextLayoutBuffer.codePointCount`; the new taken before the old given back) on
  `TextObject.glyphHold` and `TextPoolDrawing.holds` (a pool's batch made again gives back and
  writes every live spawn again); the handle's `useGlyphs`. `DynamicFonts.ts`: users by glyph
  index, `idle` (a `Set`, oldest first), `fresh` (a landing's glyphs idle only from the next
  landing: the texts that waited lay out after it), `makeRoom` (the oldest idle of the class at
  least as wide, else the oldest of the class, else a shelf whose glyphs are all idle),
  `noRoom` (false while nothing is idle). `FontGrowth.ts`' `removeFontGlyph` and `addFontGlyphs`'
  `freeGlyphs`; `FontData.glyphCount`'s JSDoc says an evicted index stays in it, code point 0.
- **Step 3:** a dynamic font's row (`MTSDF · dynamic`, atlas + runtime glyphs, pages of
  `maxPages`) and the atlas window's live figures, character lists, "Evict idle glyphs" (which
  also lets what had no room be asked again), "Show" (the atlas or a page) and "Read back". **Not
  a getter on the handle:** `debug/_dbg__DynamicFontInfo.ts` reads `DynamicFonts.ts`'
  `getDynamicFontState`, since the font's load `import()`s `DynamicFonts.ts` and a lazy
  module's namespace keeps every export in its chunk (the first `yarn sbp` found the readers in
  production, +0.4 kB). **Found and fixed: the atlas window showed every atlas upside down since
  p392** (`renderTexturePreviewAsync` takes a texture's v as up, a font's atlas has v from the
  top: `flipImageRows`). The `textShowcase` debugger shot unchanged (its scene doesn't load
  `plexSansDynamic`).
- **Step 4:** `setDynamicFontPagesOverride` (debug env only; `maxPages` read at the load, the page
  size by the first text table). The check (`.cache/p395/evictionCheck.js` / `.mts`, the phone's
  `phone/runner.js` `&p395steps=evict-webgpu,evict-webgl`): `plexSansDynamic` (a 512² ASCII atlas)
  on a forced 1024² × 1 page (418 tiles at 48 px), a "chat" text through the subset's 522 inked
  Latin-1 to Cyrillic glyphs 48 at a time, a kept text throughout; at each settled step the drawn
  rects against a fresh layout, every third step page 0 read back and each runtime tile against
  its tile made again.
  - **The PC** (Windows Chrome 157, the RDNA 3 GPU; WebGPU and WebGL2 alike): 205 glyphs evicted
    in 14 steps, 0 rects off a fresh layout, 0 fallbacks left, 277 tiles read back byte for byte
    their own (max diff 0), no padding left dirty, the kept text's glyphs never moved; each step
    settled in 6-8 frames. The text system's frame (median / p90 / max ms, WebGPU and WebGL2): a
    landing with evictions (up to 48 in a frame) 0.68 / 1.14 / 1.14 and 0.63 / 1.07 / 1.07,
    one without 0.67 / 0.81 / 0.81 and 0.49 / 0.74 / 0.74, the others 0.055 and 0.045.
  - **The phone** (Honor MRK-NX1, Adreno 6xx, Chrome 158; WebGPU and WebGL2 alike): the same
    205 evictions, 0 rects off, 0 fallbacks, 277 tiles byte for byte, no dirty padding, the kept
    text intact; each step settled in 6-12 frames. The text system's frame (median / p90 / max
    ms, WebGPU and WebGL2): a landing with evictions (up to 48 in a frame) 1.66 / 2.91 / 2.91 and
    1.37 / 2.77 / 2.77, one without 1.94 / 4.42 / 4.42 and 1.65 / 4.91 / 4.91, the others 0.26
    and 0.27: an eviction costs no more than the landing it makes room for.
  - `yarn sbp --profile all`: every budget within; the first download unchanged (the text group
    3.2 kB); `DynamicFonts.js` 4.2 → 5.5 kB gzipped (the eviction, the debug hooks it keeps),
    `TextObjectLayout.js` 5.9 → 6.1 (the holds). `yarn verify:baselines --update`: those two
    chunks, the plan's internal exports in `api.json`, the docs at 100 %, no debug code in the
    production build or the embeds.

### Phase 4: The showcase and the Hub — done

A "type your name" station in `textShowcase` (a UI kit text field writing into a world text with
Latin, Cyrillic and a few CJK characters); the Text page's Dynamic fonts section;
`features/text/CLAUDE.md`.

**Decided (2026-12-02, with the user):**

- **The CJK source is IBM Plex Sans JP Medium** (`@ibm/plex-sans-jp` 3.0.0's hinted WOFF, OFL,
  `glyf` outlines, 23,081 glyphs, 3.3 MB), committed unmodified beside its JSON with its
  `LICENSE.txt` and `OFL.txt`, as the toolkit's fonts are. A text has one font and the engine no
  font fallback, so the station's font is this one: ASCII and Latin-1 whole, Extended-A 120 of
  128, Greek 75 of 144 and Cyrillic 92 of 256 (the JIS sets: Russian names), kana whole, 12,710
  kanji, no Hangul (a Korean name draws the fallback).
- **Japanese scripts as lists, not blocks:** the font decides what a block gives, and all its
  kanji would be about 3 MB of subset. `KANA` (Hiragana, Katakana, Katakana Phonetic Extensions,
  CJK Symbols and Punctuation, Halfwidth and Fullwidth Forms), `JOYO_KANJI` (2,136) and
  `JINMEIYO_KANJI` (863: given names use them), the lists from Unicode's Unihan `kJoyoKanji` and
  `kJinmeiyoKanji`.
- **A new font, `plexSansJpDynamic`** (`textShowcase`'s folder, an ASCII atlas, every script);
  `plexSansDynamic` stays (the checks' font, and the station's other choice: the HUD switches
  the name between the two, which also gives a font change's glyphs back).
- **The HUD shows near the station** (the player or the camera within about 15 m); its field's
  focus turns the `GAMEPLAY` context off (a text field's keys still reach the action maps).
- **Japanese at load:** the station's names include kana and kanji, so every visit downloads
  the Japanese subset (lazily) and the scene runner checks it on every run.

Steps:

1. **The Japanese scripts and the font** (engine, app asset): `KANA`, `JOYO_KANJI`,
   `JINMEIYO_KANJI` in `FONT_DYNAMIC_SCRIPTS` and `FontCharsets.ts` (tests: the counts);
   `plexSansJpDynamic`; the subset's and the kerning file's sizes and the encode time measured;
   the reader against fontkit on a sample of the Japanese subset.
   - As built: `FontCharsets.ts`' `KANA` blocks (512 code points) and `SCRIPT_LISTS` (the kanji
     as lines of 50, in code point order, from Unihan 18.0's `Unihan_OtherMappings.txt`):
     `JOYO_KANJI` 2,140 (`kJoyoKanji`: the 2,136 and the 4 forms the list allows beside 4 of them,
     𠮟 / 叱, 剝 / 剥, 塡 / 填, 頰 / 頬; 𠮟 is past the BMP), `JINMEIYO_KANJI` 864
     (`kJinmeiyoKanji`, its traditional forms of jōyō kanji included, some of them CJK
     Compatibility Ideographs), none in both. The font (`textShowcase/plexSansJpDynamic/`: the
     WOFF, `yarn importFont`'s `LICENSE.txt`, the package's `OFL.txt`, a `CREDITS.md`) has every
     listed kanji and 409 of `KANA`'s 512. Its encode (1.6 s): a 512² ASCII atlas (191 kB
     KTX2), 3,866 runtime characters; **the subset 833.8 kB, 565 gzipped, 505 brotli** (by script,
     gzipped: Latin, Greek and Cyrillic 23.2, kana 28.3, jōyō 350.4, jinmeiyō 155.8), **the
     kerning file 30,816 pairs as 358 × 320 classes, 67.6 kB, 17.7 gzipped** (the kanji kern
     nothing). The reader matches fontkit on all 3,862 inked glyphs (index, advance, the field
     byte for byte; `.cache/p395/jpReaderCheck.mts`: an app asset, so not in the toolkit fonts'
     test). Node (`.cache/p395/jpTileTime.mts`): the parse 0.24 ms, a glyph at 48 px 0.22 ms
     (Cyrillic, kana) to 0.45 (jōyō) and 0.52 (jinmeiyō), a kanji's tile about 10.5 KiB (about
     1,400 a 2048² page: the whole subset fits on 3 of the 4 pages).
2. **The station** (app; changes the `textShowcase` test scene, its JSON's `fonts`, a new
   `scenes.config.ts` variant and baselines, and the `text-effect-clock` region the Text example
   page includes): `textShowcaseDynamic.ts`, `import()`ed and made after the walk (every earlier
   entity keeps its id), east of the HTML / CSS station's board (the ground extended); a board
   with the name in world text and its font's atlas + runtime glyph counts, the load's names
   (Latin-1, Greek, Cyrillic, kana, kanji and a Hangul one drawing the fallback), the player's
   nameplate, the HUD (a live text field, a preset per script, the font switch), the scene tab's
   flight and presets.
   - As built: `textShowcaseDynamic.ts` (with `textShowcaseDynamic.scss`), the station `dynamic`
     at x 166, `ownSign`. **Its own ground** (x 160-177) **and fixed collider**, made after the
     walk: extending the scene's ground collider east moved the walk's player in the last bits
     (the scene runner's character path hash on `MAIN_THREAD`), a second collider doesn't. The
     name's board (`plexSansJpDynamic`, the load's name `Zoë 山田さくら`, the font's `atlas +
     runtime glyphs` under it from `FontData`'s public counts, rewritten when they change), a
     guest book (one text: Latin, Greek, Cyrillic, kana, kanji, and two the font can't make
     whole: Vietnamese `Đặng Thị Hà`, whose ặ and ị Plex Sans JP lacks and Plex Sans has, and
     Hangul `김민준`, in neither) and a label over the player (`createLabel`, the walk's capsule as
     its target, faded 12-25 m; the walk now returns `{ player, remove }`). The HUD panel (the
     kit's text field, `live`, 32 characters; a segmented control between `plexSansJpDynamic`
     and `plexSansDynamic`, `setFont` on the station's four texts; a button per sample name)
     shows while the scene camera is within 15 m of the station on the ground. **Its keys stop
     at the panel** (`keydown`'s `stopPropagation`, keyups pass so a key held before is let go):
     the window's listeners are the action maps' and the debug keys' (a debugger field's key
     still fires the debug keys, `h` among them), so no context switch was needed. Both fonts in
     the scene JSON's `fonts` (so a production build ships them; `plexSansDynamic`'s subset
     downloads only with its first runtime glyph). The scene tab's Dynamic fonts pane writes the
     sample names. `scenes.config.ts`' `dynamic` variant with a page shot (the panel, the
     debugger's HUD children hidden). The first run against the old baselines: every variant's
     system order (`textShowcaseDynamic@0` in `APP_LOGIC`), the scene tab's shot (its new pane),
     and the snapshots of `start` (the player's label, the start board's list), `htmlLabels` and
     `htmlLabelsGuide` (the station's ground past the old edge); the probe hash (061de1e3) and
     the character path hash unchanged. 26 runtime glyphs landed before the frozen step.
     Also changed: `glyphTiles.test.ts`' four slow cases got a 15 s timeout (about 2 s alone;
     5.5 s under the scene runner's load timed out the Stop hook's run).
3. **The checks:** the station on the PC on both backends and on the phone (the glyphs land, the
   landing frames while typing kanji, no dropped frame), `yarn sbp`, `yarn verify:scenes --only
   textShowcase`.
   - As built: `.cache/p395/stationCheck.js` (a page script: the PC's driver
     `stationCheck.mts`, the phone's runner `phone/runner.js` with `station-webgpu`,
     `station-webgl`, the default steps now) at `?textShowcaseStation=dynamic`. **The PC**
     (Windows Chrome 157, the RDNA 3 GPU, a 144 Hz display; WebGPU and WebGL2 alike):
     - The load's names: 30 runtime glyphs, one page, the kerning file loaded, every character
       drawn as itself but `ặị김민준` (one warning naming them).
     - Real typing (Playwright's keyboard into the field: `wasd hhh `, `w` held 0.8 s, `Жук
       東京`): the player didn't move (0 m), the drawer stayed closed, the name and the label
       took the text; outside the field `h` opened the drawer.
     - Typing 52 fresh kanji, one every 6 frames: **each drawn 2 frames after it was written**
       (median, p90 and max); the text system's frame 0.10 / 0.12 / 0.16 ms (median / p90 / max)
       in a landing frame, 0.03 otherwise; no frame interval past 1.5 × the median (6.96 ms).
     - A pasted name of 31 fresh kanji: drawn in 4 frames, its landing frame 0.5-0.7 ms.
     - The font switch: Plex Sans's 21 runtime glyphs landed (its landing frame 0.5-0.8 ms) and
       Plex Sans JP's were all given back (0 in use, 71 idle), the kana and kanji its fallback;
       back to Plex Sans JP, nothing asked again. One run's first switch on WebGL2 had one
       13.9 ms interval (the second font's pages and graph made by its first text), the next
       run's none.
     - The panel hidden at the overview, shown again at the station.
     - `yarn sbp --profile all`: the station's chunks lazy (`textShowcaseDynamic.js` 2.0 kB
       gzipped); the UI kit's modules the station shares with the other lazy chunks split out
       (`Button.js`, `RadioGroup.js`, `TypedText.js`, `QuaternionField.js`, …, all lazy); **the
       first download 428.0 KiB, over its 428 by a rounding, and the `app` group 30.1 over its
       30**: the two fonts' entries in the production data (the description isn't shipped).
       `sbp.config.ts`: initial 428 → 429, `app` 30 → 31 KiB, each with its note. `yarn
       verify:baselines --update`: `bundle.json` alone (the API and docs unchanged, 100 %; no
       debug code in the production build or the embeds).

     **The phone** (Honor MRK-NX1, Adreno 6xx, Chrome 158, 60 Hz; the debug env's canvas
     180 × 351 at DPR 2, as Phases 2 and 3's runs; WebGPU / WebGL2):
     - The load's names: 26 runtime glyphs on one page (30 on the PC: the page script started
       later there, after the typing test's `東京` and `Жук`), the same fallbacks.
     - Typing 53 fresh kanji, one every 6 frames: each drawn 2 frames after it was written
       (median; p90 3 / 2, max 3); the text system's frame 0.53 / 0.56 ms in a landing frame
       (p90 0.68 / 0.70, max 1.27 / 1.25), 0.26 / 0.30 otherwise. Of 317 frame intervals (16.67
       ms), 1 / 3 ran long (33.4 ms; 66.7 the longest on WebGL2): the phone's own (Phase 1's
       quiet runs had an occasional 33 ms interval; the text system's frame never passed
       1.3 ms; the per-frame correlation wasn't recorded).
     - A pasted name of 31 fresh kanji: drawn in 6 / 5 frames, its landing frame 1.6 / 1.8 ms,
       no long interval.
     - The font switch: Plex Sans's glyphs landed (1.8 / 1.7 ms), Plex Sans JP's all given back,
       nothing asked again on the way back; 2 / 3 long intervals in the switch (33-50 ms, its
       quiet frames up to 2.7 ms: the second font's pages, 16 MB, and its graph made by its
       first text, the cost Phase 2 step 5c chose to pay at a font's first text, not at its
       first runtime glyph), 1 / 1 on the way back.
     - The panel hidden away from the station, shown again at it.
4. **The Hub and the notes:** the Text page's Dynamic fonts section (when, the JSON, what ships
   with `{{sbp:…}}` sizes, the fallback's frames, eviction and `maxPages`, 16 MB a page, SDF not
   MSDF, the CFF refusal, the renamed subset, text decals' fallback, no shaping), its intro, tags
   and Key APIs; `docs/techniques/text-fonts.md`; `features/text/CLAUDE.md`,
   `devTools/assetPipeline/CLAUDE.md`, `readme.md`; `yarn hub:build`.
   - As built: **the Text page** (`hub/pages/features/text/`): `## Dynamic fonts` between Fonts
     and `yarn importFont` (`plexSansDynamic.font.json` whole, its `dynamic` lines highlighted,
     and the station's `text-dynamic-name` and `text-dynamic-field` regions; `scripts`,
     `maxPages`, the atlas for what you know), its `### What a dynamic font ships` (the subsets'
     and kerning files' sizes by hand: assets, not in the SBP report; the code's with
     `{{sbp:app.chunk:assets/DynamicFonts.js}}` and `…AssetsSwitchGlyphs.js@AssetsWorker}}`;
     16 MiB a page), `### When a character comes` (step 3's frames and landing costs, the font's
     first text early, pools, no font fallback), `### Pages and eviction` and `### What a
     dynamic font doesn't do` (SDF corners, CFF, text decals, shaping, `yarn importFont` writes a
     static font, the renamed subset). Also: Collecting points a player's name at it, Licences
     (a static font's file never ships; a dynamic font's subset does), Debugging (the dynamic
     row and atlas window), Performance, Key APIs (`FontDynamicScript`), the intro, the scene
     panel's station, the tags and description. **The example page** (`hub/pages/examples/text/`,
     not in the step's list): fourteen stations, the stations table's `dynamic` row, the file
     list, the build order, a `## The Dynamic fonts station` section (the panel's keys in prose:
     no region for the `keydown` stop) with a dev-only note on the `dynamic` variant, Try it.
     **The handbook:** `text-fonts.md`'s `## Dynamic fonts` after Charsets (the fields, the
     scripts table, the showcase's two fonts, `### What the source needs`, `### What a dynamic
     font costs`: a desktop / phone table from step 3 and Phase 3 step 4) and its static-only
     lines (What it is, Best for, Formats' Out, the set-up table, Licences, Variations' Text
     players type and CJK, a new Two fonts for one name, the checklist, the example ids);
     `docs/techniques/README.md`'s Which text for my game (typed names and chat a row of their
     own). **The notes:** `features/text/CLAUDE.md` (the six scripts, `FontCharsets.ts`' lists,
     `DynamicFonts.js` 5.5 kB, the verification scene's fourteen stations with Dynamic fonts;
     its `FONT_DYNAMIC_SCRIPTS` still listed three until now), `devTools/assetPipeline/CLAUDE.md`
     (the kanji lists, `plexSansJpDynamic`'s encode), `readme.md` (the Text feature, the
     examples' fourteen stations; the Roadmap's item removed). `yarn hub:build`: 151 pages, no
     new warning (the search index 817 KiB gzipped against its 450, as before). The Text page's
     `guide.md` wasn't Prettier-clean before the step (code blocks and tables elsewhere): only
     the step's lines were kept to 100 columns, the rest left as it was.

### Phase 5: Versions and done — done

On its own branch, `p395_dynamic-glyph-atlas` (the epic's Branches and PRs): engine minor (the
dynamic atlas), toolkit minor only if a toolkit font turns dynamic, app minor (the station).
`CHANGELOG.md`; mark the plan done, and the epic `implemented` with it (p395 is its last child).

As built (2026-12-02):

- Engine 6.33.0 → 6.34.0 (and the project version), app 1.41.0 → 1.42.0, no codename change;
  the toolkit stays 3.10.0 (no toolkit file changed: both dynamic fonts are app assets).
  `CHANGELOG.md`'s entry `2026-12-02 — p395_dynamic-glyph-atlas (p395 Phases 1-5)`, its chunk
  sizes from the committed `bundle.json` (`DynamicFonts.js` 5.6 kB gzipped, the worker's job
  4.2). `yarn checkVersions --against main` passes (`main` still at `8cda55ab`).
- The plan and the epic marked done (`_DONE_p395_…`, `_DONE_p390_…`, the references to both
  updated); the root `CLAUDE.md`'s `text()` line and the data pipeline's font line name dynamic
  fonts.

## Follow-ups

Open after the plan (to `p990_follow-ups-from-done-plans.md` when this file is removed):

- **`unloadFont(id)`** for a font loaded `isPersistent` (a scene's font goes with the scene's
  release; a persistent one only when its atlas `font:<id>` is deleted by hand), refusing while a
  live text uses it: a text feature follow-up (Phase 2 step 5).
- **The worker keeps every subset it parsed** (by URL, so a scene coming back reuses it): dropping
  one needs a worker message of its own (Phase 2 step 5c).
- **A context loss:** three r187 doesn't recover from one, so nothing is regenerated. When the
  engine gets a restore path, the pages' part is "evict every runtime glyph and ask again"
  (Phase 3).
- **`initialPages`:** a page's growth is a long frame on a phone (22-25 ms on WebGPU, one of three
  118 ms on WebGL2; Phase 2 step 4). Grown at the first text instead, if a game needs it.
- **Folding the dynamic chunks out of a build without a dynamic font:** they're emitted (an
  `import()` names them) but never downloaded; a define from the gathered fonts would drop them
  (Phase 2 step 6).
- **Dynamic glyphs in text decals:** they draw a runtime glyph as the fallback, since their
  material samples the static atlas; paged decal materials would take them (Phase 2 step 5a).
- **A font fallback:** a text has one font, so a character no script of its font covers (Hangul
  in both of the showcase's fonts, Vietnamese `ặ` in Plex Sans JP) draws the fallback. A second
  font to ask, or more scripts (`HANGUL`, Chinese lists), when a game needs them (Phase 4).

## Verification

Phase 1's figures; `yarn test` (the fast SDF byte-identical to the encoder's, the reader against
fontkit, the packer, the map's growth); `yarn sbp` (the chunk is lazy: nothing before the first
frame); the showcase's station on WebGPU and WebGL2, and on a phone (a band upload drops no frame,
the spike's hitch probe).

## Non-goals

Shaping (the epic's Risks 3), colour emoji, generating static atlases in the browser.
