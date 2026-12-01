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
