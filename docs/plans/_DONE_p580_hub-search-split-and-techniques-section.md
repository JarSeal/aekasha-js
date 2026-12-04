Status: implemented (Phases 1-5)
Category: Hub
Related: `devTools/hub/CLAUDE.md` (Search, Generated sections, Documentation), `hub/CLAUDE.md` (Pages, Markdown, Dev pages, the header's breakpoints), `src/_engine/ui/CLAUDE.md` (Command palettes), `docs/techniques/README.md` (the handbook this plan moves), p422_animation-state-graph-and-ik.md (the rigging and animation tutorials wait for it)

# Hub Search Split and the Techniques Section

## Goal

- The Hub's search downloads only the scope a reader searches. There are two scopes, each its own payload, loaded the first time that scope is used:
  - **Hub:** Features, Examples, Techniques, Versions & Issues.
  - **Documentation:** the `documentation/` section (the API entries, the A-Z index, Architecture, Coding standards, Migration).
- The search palette gets scope tabs: **All | Hub | Documentation**. All runs both searches and shows the results in two sections, Hub and Documentation. The sections stay apart because scores from two indexes can't be compared.
- A new top-level **Techniques** section in the Hub:
  - The handbook (`docs/techniques/`) moves into it as Hub pages, so it becomes public and searchable.
  - A Tutorials group starts with one tutorial, "Model a prop in Blender and bring it into a scene", which has its own example scene. More asset tutorials (textures, rigging, animation) can be added later.

## Notices and risks

- **The split alone saves little.** On 2026-12-03 the search payload is 765 KiB gzipped (2.7 MiB raw), well over the build's 450 KiB warning, as it has been since p808. Splitting it as asked gives:

  - The Documentation scope: 222 KiB.
  - The Hub scope: 578 KiB. A first Hub search downloads only about 25 % less than today.
  - The All tab: nothing saved, since it needs both.

  The largest share is the stored page text, which every section keeps whole for its snippet (about 300 KiB). So each scope's text also moves into a file of its own, loaded after the index (D2). With that, a first Hub search loads about 300 KiB of index before any result shows.

- **Moving the handbook is the largest part of the plan.** It holds 20 files and 6,248 lines (667 KB, half the size of the Hub's own page sources). The work:

  - Rewiring about 157 references in roughly 30 files, plus 105 `repo:docs/techniques/…` links in Hub pages.
  - Rewording about 53 plan references, which a public page may not carry (p104's rule for public text).
  - Remapping every heading anchor, because GitHub's heading slugs differ from the Hub's.

  Without the text split, the handbook would push the Hub index past about 800 KiB gzipped.

- **No rigging or animation tutorials yet.** The engine plays no skinned animation (p422 is a stub), so those tutorials wait for it.
- **`hub-authoring.md` doesn't go to Techniques.** It's for people developing the Hub, so it moves to the Project section as a dev page (D8). Its literal `{{sbp:…}}` example would fail the build (`sbp.ts` fills those in Markdown and code blocks too), so `sbp.ts` gets an escape for it.
- **The palette's tabs are a UI kit change.** The command palette has no scopes and can't ask its `source` again once more data has loaded. The tabs and that refresh are new `aekasha/ui` API (D4), so they need an engine minor bump, a component library demo, `yarn verify:ui` checks and the kit's docs.
- **The header gets a new nav item.** Its desktop breakpoints were measured for today's contents (`hub/CLAUDE.md`, Dev pages), so they're measured again.
- **Outside links to `docs/techniques/…` would break.** A pointer `docs/techniques/README.md` stays behind and maps each old file to its Hub page.

## Grounding (2026-12-03)

- **The payload today.** `search.ts`' `buildSearchIndex` serializes one MiniSearch index into `_assets/hub-search.js`:
  - Indexed fields: `title`, `symbol`, `heading`, `tags`, `text`, `code`. Stored: `storedHeading`, `text`, `kind`, `summary`.
  - The payload also carries `paths`, `nav` and `pages`.
  - It holds 3,493 documents (2,605 API documents, 888 page sections) and 10,126 terms.
- **The measurements.** The built `dist-hub/_assets/hub-search.js`, partitioned by document offline, gzip -9:

  | Payload                            | Size    |
  | ---------------------------------- | ------- |
  | Whole                              | 765 KiB |
  | The Documentation section          | 222 KiB |
  | The rest                           | 578 KiB |
  | Whole, no stored page text         | 463 KiB |
  | The rest, no stored page text      | 296 KiB |
  | Documentation, no stored page text | 201 KiB |

  - The stored fields are 384 KiB gzipped; the term index is 309 KiB.
  - The API symbol documents' stored summaries are 73 KiB. The UI kit's pages' stored text is 83 KiB, the largest page group.
  - Keeping the whole `nav` and `pages` in both payloads costs about 35 KiB; trimming them per scope removes most of it.

- **Snippets need the full text.** A snippet is centred on the first match (`searchResults.ts`' `getSnippet`: 40 characters before it, 180 in all), so clipping the stored text would lose it. Ranking a result and showing its breadcrumb, title and an API summary don't need the text.
- **The palette.** `CommandPalette.ts` calls `source(query)` with no scope. Nothing makes it call the source again once data has arrived (`setCommands` re-runs the query only without a `source`). It has no slot between the field and the results.
- **The handbook's links.**
  - Out: 29 to `../../hub/pages/…/*.md` (with GitHub anchors), 8 to `../issues/…`, about 250 to other handbook pages.
  - In: 105 `repo:docs/techniques/…` links in `hub/pages/`, plus code comments in the engine, toolkit and app, the CLAUDE.md files, `readme.md`, `.claude/skills/blender-assets/SKILL.md`, `devTools/` (`blender/`, `assetPipeline/`, `hub/markdown.ts`) and two plans.
  - Its only image line is an example inside `hub-authoring.md`, and the handbook has no images folder.
- **Heading ids differ.** The Hub's `slugify` (`markdown.ts`) collapses each run of other characters into one `-`; GitHub's (`repoFiles.ts`' `readMarkdownHeadings`) doesn't (`a & b` → `a--b`). Anchors are therefore remapped heading by heading, never assumed to match.
- **The tutorial's path exists.** `CustomProps.ts` reads `isPhysObj`, `rigidType`, `colliderType`, `keepMesh`, the shape sizes and `merge` from a glTF node's `extras`. The `blender-assets` skill covers the Blender side, and `yarn assets --only <id>` the encode.

## Decisions

- **D1 Scopes are config.**
  - `hub.config.ts` gets `searchScopes`: `[{ key: 'hub', label: 'Hub', sections: [every top-level section but documentation] }, { key: 'docs', label: 'Documentation', sections: ['documentation/'] }]`.
  - A page's scope comes from its top-level section (`getPageSection`, so a nav parent decides).
  - A searchable page in no scope, or in two, is a build error.
  - Adding a scope is one entry, for example Techniques on its own if Phase 3's measurement asks for it.
- **D2 Two files per scope.**
  - `hub-search-<key>.js` holds the index (page `text` indexed but not stored), `paths`, and the `nav` and `pages` trimmed to the scope.
  - `hub-search-<key>-text.js` holds the sections' text by document id, for the snippets.
  - Both load in parallel when the scope is first used. Results show as soon as the index is in (breadcrumb, title, an API result's summary). The snippets fill in when the text arrives, through the palette's new `refresh()` (D4).
  - API documents keep their stored `summary` in the index file.
  - Each page's `<meta name="aek-hub-search">` becomes one meta per scope (`aek-hub-search-<key>`). `diffBuilds` ignores their `?v=` as it does today, so a text edit still reloads only its own page.
- **D3 The size check is per file.** `checkSearchIndexSize` warns per index file and per text file. Phase 1 sets each warning mark from the measured size plus headroom and records it in `devTools/hub/CLAUDE.md`. `yarn hub:build` prints one size line per file.
- **D4 The palette gets scopes** (UI kit, `aekasha/ui`):
  - New props: `scopes?: { key, label }[]`, `scope?` and `onScopeChange?(key)`. The source is called as `source(query, { scope })`.
  - New handle methods:
    - `getScope()` and `setScope(key)`.
    - `refresh()`: asks the source again for the current query and keeps the active row when its id is still shown.
  - The scopes are a segmented control (`role="radiogroup"`, named "Search in") between the field and the results, inside the focus trap:
    - Tab reaches it from the input.
    - Alt+Left / Alt+Right in the input switch the scope without leaving the input.
    - The hints footer lists Alt+Left / Alt+Right.
  - A scope change re-runs the query. `onScopeChange` reports only the user's changes (`setScope` and the initial `scope` don't call it).
  - It's written as the kit's Writing a component says:
    - Tests in `CommandPalette.test.ts`.
    - Scopes in the palette's demo box on both component library pages.
    - A keyboard script in the checks.
    - The command palettes line in `src/_engine/ui/CLAUDE.md`.
- **D5 What each tab shows.**
  - Hub and Documentation: today's results (the best 50, grouped by top-level section).
  - All: two groups, "Hub" then "Documentation", each its scope's best 25, with "25 of N" in the group's label.
  - The palette opens on the tab last used in the session, kept in `sessionStorage` next to the query.
  - On the first open in a session it opens on Documentation from a documentation page, else on All.
  - "Did you mean" suggestions come from the scopes the tab covers.
- **D6 The Techniques section** is `hub/pages/techniques/`:
  - Top-level, with its `aek:icon`, its menu order between Examples and Documentation.
  - Its intro is the handbook README's text, including the "Which text for my game" table and the terrain decision matrix with their figures.
  - Its children carry an `aek:group` and are listed with `::: cards techniques group=<name>`:
    - **Tutorials:** the Blender tutorial (D9).
    - **Assets:** asset optimization, texture sets, procedural textures, fonts for 3D text, decals.
    - **Terrain:** the twelve `terrain-*` pages, structure materials, wet and dry surfaces.
  - Each page is `techniques/<old file name without .md>/`: an `index.html` (title, `aek:description` from its first paragraph, `aek:tags`) with one `guide` slot, `guide.md`.
  - A page gets `aek:covers` only when it covers a CLAUDE.md section as a whole.
- **D7 The move is scripted, then read through.**
  - A one-off conversion script does the mechanical part. It lives in the implementing session's scratchpad and isn't committed. Its rules:
    - Links between handbook pages and links to `../../hub/pages/…` become `hub:` links, the anchor mapped by heading text from GitHub's slug to the Hub's id.
    - Issue links become `hub:issues/<name>`.
    - Links to repo files become `repo:`.
    - A fence language the Hub doesn't know is reported, and so is any link or anchor it can't map, for fixing by hand.
  - By hand: each plan reference is reworded to the fact it stood for, since a public page carries no provenance.
  - Inbound references:
    - The Hub's `repo:docs/techniques/…` links become `hub:techniques/…#…`.
    - Code comments, the CLAUDE.md files, the skill, `readme.md` and plans name the page's source (`hub/pages/techniques/<slug>/guide.md`).
    - `CHANGELOG.md`'s history stays as it is.
- **D8 `hub-authoring.md`** moves to `hub/pages/project/aekasha/hub-authoring/`, a dev page that `project/aekasha/`'s cards list.
  - `sbp.ts` gets an escape: `\{{sbp:…}}` is written out literally, in Markdown and in code blocks, tested in `sbp.test.ts`.
  - The root CLAUDE.md's pointer to the authoring how-to changes with it.
- **D9 The tutorial: "Model a prop in Blender and bring it into a scene"** (`techniques/blender-prop/`).
  - Its steps:
    1. Model a small crate-like prop in Blender 5.1 or newer.
    2. Set its custom props for a box collider and a merge group (`isPhysObj`, `rigidType`, `colliderType`, `merge`).
    3. Export the GLB and write its `<id>.importedAsset.json`.
    4. Run `yarn assets --only <id>`.
    5. List it in a scene's `importedAssets` and spawn it with `spawnImportedAsset`.
    6. Check it in the running app.
  - It ends with what to read next: asset optimization, the physics guide's imported physics, mesh merging.
  - The asset is built through the Blender MCP server (the `blender-assets` skill). Its `.blend` and GLB are committed in the example's folder.
  - The example scene is `src/app/examples/blenderProp/`, "Example: Blender prop": a few props falling onto a floor. It has regions the page includes, a Hub image saved from the snapshot window (p105), and a `::: scene` panel on the page.
  - The page says rigging and animation come with p422.

## Phases

Each phase is non-breaking and committed on its own.

### Phase 1: The search split (generator) — done

1. Add `searchScopes` to `hub.config.ts`, and its check that every searchable page is in exactly one scope (D1).
2. Make `buildSearchIndex` build per scope: one MiniSearch index each (`text` indexed, not stored), the text files, and `nav` and `pages` trimmed. Keep the per-body section cache, and make the payload cache per scope (`lastPayload` becomes a map).
3. Write the scoped metas in `shellPages.ts`, and update `diffBuilds`' ignore and `writeOutput.ts`.
4. In `searchProtocol.ts`, add `scope` to the payload type, a `HubSearchTextPayload`, and a reader that uses the text when it's loaded.
5. In `searchResults.ts`, `createHubSearchResults` takes the scope payloads it has and their texts when loaded, and returns `searchScope(key, query)` and `searchAll(query)` (D5's groups). A result whose text isn't loaded yet has an empty snippet.
6. Make `_search.ts` load the index and text files per scope. It stays one tab, All, until Phase 2.
7. Make the size checks per file (D3). Extend `search.test.ts` and `searchResults.test.ts` for both scopes, the text files and the round trip.
8. Measure each file in a `yarn hub:build`, and record the sizes and marks under As built.

As built:

- **Sizes** (`yarn hub:build`, 2026-12-04, gzip -9 / raw). The one payload had grown to 799 KiB / 2.79 MiB since the plan's 765 KiB.

  | File                      | Gzipped | Raw      | Documents                        |
  | ------------------------- | ------- | -------- | -------------------------------- |
  | `hub-search-hub.js`       | 307 KiB | 1.22 MiB | 865 page sections                |
  | `hub-search-hub-text.js`  | 301 KiB | 887 KiB  |                                  |
  | `hub-search-docs.js`      | 177 KiB | 711 KiB  | 63 page sections, 2,684 API docs |
  | `hub-search-docs-text.js` | 22 KiB  | 61 KiB   |                                  |

  A first Hub search loads 307 KiB before its results show, against 799 KiB (-62 %), a first Documentation search 177 KiB (-78 %). The four files total 807 KiB, 8 KiB over the one payload (the text file's ids as keys, and `scope` / `label`).

- **The marks (D3):** one per kind, not per scope, so a new scope gets them too: 400 KiB for any index file and 400 KiB for any text file (`search.ts`' `SEARCH_INDEX_WARN_GZIP_BYTES`, `SEARCH_TEXT_WARN_GZIP_BYTES`), about 30 % over the Hub scope's files. Phase 3 measures Techniques against the index mark.
- **The config:** `searchScopes` lists `project/` in the Hub scope (a dev section: absent from a public build, searched in the dev server's Hub). `HubSearchScopeConfig` is in `types.ts`.
- **The check:** `checkSearchScopes` (`search.ts`, called in `build.ts` after the coverage check) errs once per section, at the section's page, not per page; it also errs on a key outside `a-z0-9-` and on a key twice. A document in no scope is left out of the files. An API document's scope is its page's section (the API pages aren't searchable, but they are in the page list).
- **The meta (D2):** one per scope as planned, `<meta name="aek-hub-search-<key>" content="<index URL>" data-text="<text URL>" data-label="<label>">`, written by the shell's `{{searchMetas}}` (it replaced `{{searchJs}}`), so Phase 2's tabs have their labels before any file loads. `HUB_SEARCH_META_PREFIX`, `toHubSearchFile(key)` and `toHubSearchTextFile(key)` replaced `HUB_SEARCH_META` and `HUB_SEARCH_FILE` in `searchProtocol.ts`. `diffBuilds` ignores `_assets/hub-search-*.js?v=`.
- **The payloads:** `HubSearchPayload` gained `scope` and `label`; `HubSearchTextPayload` is `{ scope, text: Record<id, string> }`. `HUB_SEARCH_OPTIONS.storeFields` dropped `text`. `createHubSearchReader(payload, getText?)` reads a result's text through `getText` (none until it's set).
- **The results:** `createHubSearchResults({ rootUrl })` starts empty and takes scopes as they load: `addScope(payload)`, `addText(textPayload)` (a text that comes in before its index is kept for it), `hasScope(key)`, `hasText(key)`, `searchScope(key, query)` (today's answer), `searchAll(query, keys)` and `suggest(query, keys)` (the closest titles across the scopes, by score). `HUB_SEARCH_ALL_MAX_RESULTS` is 25.
  - All's group label is `Hub · 25 of 456`, or `Hub · 24` when nothing is cut.
  - In All, the section's label leads a result's crumbs when its scope's nav has more than one top-level section (`Features › UI kit › Data display`), since the group is the scope and no longer the section; Documentation's results keep today's crumbs.
- **The browser (`_search.ts`):** reads the scopes from the metas, loads each scope's index and text in parallel (`loadScope`, once; a failed load is forgotten and tried again on the next query). Until Phase 2's `refresh()`, the one All tab waits for every scope's index and text before its first answer, so no snippet shows empty.
- **The check script:** `paletteChecks.ts`' Hub search script no longer reads the first group's label (its count moves with every page edit): it counts two groups, and the crumbs it expects start with `Features`.
- **Noticed:** All puts the Hub group first, so a query for an API name (`createMeshEntity`) shows the Hub's 25 sections that mention it before the name's own result in the Documentation group. D5's first-open rule (Documentation on a documentation page) softens it; Phase 2 could also order All's groups by which scope has the best match of the query's exact symbol, if that's wanted.
- `devTools/hub/CLAUDE.md`'s Search and Output bullets describe the scopes and the marks now (D3); Phase 5 adds the tabs. `docs/techniques/hub-authoring.md`'s diagram names `hub-search-<scope>.js`.

### Phase 2: Scope tabs (UI kit and Hub) — done

1. Add the palette's D4 API with its tests and styles (`CommandPalette.scss`: the segmented row, on the tokens).
2. In the component library, give the palette's demo scopes on both pages, add a keyboard script for the scope keys to the checks, and update the UI kit overlays page's text and reference table.
3. In `_search.ts`, add the tabs, D5's opening scope, and `refresh()` when a text file lands.
4. Run `yarn verify:ui --only <the palette's demo key>` and `yarn verify:baselines --update` for the new names on `aekasha/ui`.

As built:

- **The API (D4):** the props `scopes` (`PaletteScope[]`, fixed at creation), `scope` (default the first), `scopesLabel` (the row's name, default "Search in") and `onScopeChange`; the handle's `getScope()` (none without scopes), `setScope(key)` (a key no scope has is ignored; asked again while open, not reported) and `refresh()` (nothing while closed; keeps the active row and the box's scroll when its command's id is still shown, else the first row). The source is always called `source(query, { scope })` (`PaletteSourceContext`; `scope` undefined without scopes). Scopes without a `source` change only the report. A scope change and `refresh()` ask at once, without the 150 ms typing pause. New names on `aekasha/ui`: `PaletteScope`, `PaletteSourceContext`.
- **The row:** native radios (`__scopes`, `role="radiogroup"`, a `__scope` label per scope with its `__scopeInput` laid over it and its `__scopeLabel`) with the segmented control's look in `CommandPalette.scss`, not `createSegmentedControl` (it would bring the field shell and the binding into the palette). A press on a tab keeps the focus in the input; the arrows on a focused radio are the browser's. The active row's ring selector is `__field:focus-within ~ __results` (was `+`: the row sits between them).
- **Tab order:** input → Close → the selected scope (reading order), so Tab reaches the scopes one stop after Close, and Shift+Tab from the input reaches them at once (D4 said "Tab reaches it from the input").
- **The focus trap:** `getFocusableElements` (`FocusTrap.ts`) counts a radio group (radios sharing a name) as one stop, its checked radio else its first, as the browser's Tab: the trap's edge was the group's last radio, so Tab from a checked first one left the dialog. Every trap and a window's first focus get it.
- **Keys:** Alt + Left / Right in the input (no other modifier) wrap through the scopes, stopped with their keyup swallowed. On macOS that takes Option + arrows' word move in the input. The hints footer shows "Alt + ← →" (`hints.scope`, default 'to change the scope'), only with scopes.
- **The demo** (`palette.ts`, both library pages): the search's scopes All, Core, Data, Overlays (`onScopeChange` says "Search in: …" in the box's line), a "Search in Data" state button, and its texts a second after its index, filled in by `refresh()`. A keyboard script for the scope keys and the late texts (`paletteChecks.ts`); the Hub search's script checks the opening tab (All), Alt + → to Hub (section groups again) and the tab kept after Escape. Each state button sets its scope, so the screenshots don't depend on the order.
- **The screenshots:** the palette's baselines were from 2026-10-28, before the themed scrollbars (the page's 10 px scrollbar: 1430 against 1440 px wide), and were recorded again with the box's new button.
- **The Hub (`_search.ts`, D5):** tabs All plus one per scope from the metas (`ALL_TAB` `'all'`); a tab loads only its scopes (`loadTabAsync`: on its first search, the button's preload, and the source's empty query, so opening with ⌘K starts the load). A scope tab answers `searchScope`, All `searchAll`; "Did you mean" from the tab's scopes. A text file's arrival calls `refresh()` when the open tab covers its scope. A failed text is logged and leaves the snippets out (the next query loads it again); a loaded file is never added twice. The tab is stored (`sessionStorage` `aekHubSearchScope`) on every change and on close, so the first open's tab is the session's too; with none stored, `FIRST_TAB_BY_SECTION` (`{ documentation: 'docs' }`, on the body's `hubPage_<section>` class, so a nav parent's section) else All.
- **Docs so far:** `devTools/hub/CLAUDE.md`'s Search says how the tabs load (the "until Phase 2" sentence went); the UI kit overlays page has a Scopes section and its reference table's rows; both library pages' texts and the dev page's note. Phase 5 still writes `src/_engine/ui/CLAUDE.md`'s command palettes line (the scopes, `refresh`) and its focus trap bullet (the radio groups).

### Phase 3: The Techniques section and the move — done

1. Create the section: its `index.html`, `intro.md` (from the README) and cards. Measure the header's breakpoints again.
2. Run the conversion script (D7). Then read each page through: anchors, tables, fences, callouts where the handbook used bold "Note:" lines, and the plan references reworded.
3. Move `hub-authoring.md` (D8), with the `sbp.ts` escape and its test.
4. Rewire the inbound references (D7). Afterwards, `grep -r "docs/techniques"` finds only `CHANGELOG.md` and the pointer README.
5. Replace `docs/techniques/` with the pointer README.
6. Run `yarn hub:build` with no dead links, and measure the Hub scope's files. If its index file is over its mark, make Techniques a scope of its own (D1) and record that.

As built:

- **Section 1, the section and the conversion.** The script (`convertHandbook.ts`, in the session's scratchpad, not committed) wrote the 18 pages, `hub/pages/techniques/<slug>/` (`index.html`: title from the h1, `aek:order`, `aek:group`, hand-written `aek:tags` and `aek:description` from the first paragraph; `guide.md`: the file without its h1). Every link and anchor mapped (anchors by heading text: GitHub's slug to the Hub's `slugify`, with the page's `guide` slot id reserved); `> **Note:**` lines became `::: note`. The Markdown keeps the handbook's long lines (Prettier's `proseWrap` is `preserve`); Prettier re-aligned the tables. The plan references are left for the read-through.
  - The section page: `index.html` (`aek:order` 25, between Features and Documentation; icon `graduation-cap`, added from Lucide) with three slots: `intro` (written anew), `all-techniques` (`## Assets` and `## Terrain`, a `::: cards techniques group=…` each; Tutorials comes with Phase 4's page) and `guide` (the README from "Which text for my game" on, its plan references reworded; "The pages" table is gone: the cards replace it, and its Status column was plan provenance). The link to `hub-authoring.md` went with the list it was in.
  - Group orders: Assets in the README's order of use (asset optimization, texture sets, procedural textures, fonts, decals); Terrain in its "Start here" order (single layer, vertex colour, splat map, rules, cliffs, colour map, structures, Blender blocks, generated meshes, modular kits (`aek:menu` "Modular kits"), scatter, terrain decals, wet and dry).
- **Section 2, the read-through of the section page and the Assets pages** (asset optimization, texture sets, procedural textures, fonts, decals). Fewer fixes than the plan's count: the plan references there were six (a decision tag, a phase and a "Before p306" history note; dropped, the facts kept). Also fixed: "the Hub's [X page]" (odd inside the Hub) became "the [X feature page]"; "the handbook's index" and "the text handbook's" name the Techniques page and Fonts for 3D text; a CLAUDE.md trap quoted as a source kept only its fact; an issue's file name as link text became its title; `docs/analysis/ambient-occlusion-options.md` is a `repo:` link; "this repo's test assets" is "the project's". Texture sets' step 4 had bold text Prettier had broken (its closing marker escaped after a code span holding a glob's double asterisk): reworded with the bold on a label before the code. Wide ASCII diagrams need nothing: a Hub code block scrolls sideways (`overflow-x: auto`). Asset ids with a plan number in them (`p371MergeKit`, `p304ProcRipples`) are ids and stay.
- **Section 3, the read-through of the Terrain pages** (the twelve `terrain-*`, structure materials, wet and dry). About 40 fixes, most of the section's plan references: the measurements' provenance ("p305 Phase 3, 2026-11-16: …") kept their date and setup without the tag; "p301 §6's formula" links the Techniques page's formula; p306 / p372 / p374 mentions became the fact or a link to its page (Procedural terrain meshes, Modular kits, the `mergeMaterials` verification scene); "p240's quality settings" is the device capability check; "a p990 follow-up" and "a follow-up" are "yet". Corrected while reading: modular kits said a merge group has no LOD "before p376" and pointed moving pieces at `BatchedMesh` (p375): both landed, so a `BATCHED` group keeps a member's LOD and a baked group refuses it (the Best-for row and the checklist say so); Terrain blocks from Blender's "a future world streamer" went (streaming exists). Its loose "the Hub page's …" references are anchored links (`features/mesh-merging#palettes-several-materials-in-one-draw`, `#streaming`, `features/physics#from-imported-models`, `features/scenes-and-assets#merged-geometries`, `examples/merging`).
- **Section 4, `hub-authoring.md` moved (D8)** to `hub/pages/project/aekasha/hub-authoring/` (`index.html`: menu "Writing Hub pages", `aek:order` 80, before Code blocks; `guide.md`, its anchors mapped like the handbook's), a dev page by its parent; `project/aekasha/`'s cards list it with no edit. The escape is `sbp.ts`' `replaceSbpPlaceholders(lineText, fill)`, which `markdown.ts`' `fillSbpPlaceholders` calls (the one regex now matches an optional backslash in front: escaped, the placeholder is written out without it; `\\{{sbp:…}}` shows the escape itself); markup isn't escaped (D8 named Markdown and code blocks), tested in `sbp.test.ts`. Read through as it moved, it was stale since Phases 1-2 and earlier, now fixed: the Search section (scoped files, the 400 KiB marks; its errors table row), Version (the changelog is its own page since p103), the design document's eight generated slots, the issue files (`docsApp/issues/`, the name prefixes), the Project table (the roadmaps, this page), `embed` among the directives, `--no-embed`, the Techniques groups under `aek:group`, the library's module list, a `repo:` example that pointed into `docs/techniques/`; and the `{{sbp:…}}` helper documented with its escape (under Markup helpers). Its live references follow: the conventions page (`hub:`), the debug suite page (a public page: `repo:` to the source's `#hub-images`, as a public page can't link a dev page outside `::: dev-only`), `readme.md` and the root `CLAUDE.md`'s pointer; the plans' and the old README's line are section 5's, with the rest.
- **Section 5, the inbound references and the pointer.** The Hub pages' 103 `repo:docs/techniques/…` links became checked `hub:techniques/…#…` links (a scratchpad script, the anchors mapped from the old files' headings as in section 1; none failed), and their "the handbook's [X]" wording "Techniques' [X]" (or the technique page's name). Everything else names the page's source (`hub/pages/techniques/<slug>/guide.md`, the README's matrices `hub/pages/techniques/guide.md`): the root and nested CLAUDE.md files, the skill, `readme.md` (its lines name the Hub's Techniques section: Phase 5's readme step is done), the plans (`_DONE_p105`, p427, p990), the Blender scripts and the add-on, two material JSONs' descriptions (and `generatedAppData.json`, gathered again), code comments. The word "handbook" stays where it still names these pages; what named the old README or `.md` file names was reworded. `hub/CLAUDE.md`'s and `markdown.ts`' `repo:` examples link `devTools/assetPipeline/CLAUDE.md#asset-pipeline`. `docs/techniques/` is only the pointer `README.md`: a table of each old file, its page, its source and its Hub URL. `grep -r docs/techniques` finds `CHANGELOG.md` and this plan only.
  - **Not done here:** the committed Blender templates' README text blocks (`src/toolkit/terrain/blender/*.blend`, zstd-compressed: not checked) were written from `buildTerrainTemplates.py`'s old text, so they still name `docs/techniques/…` until the script runs again in Blender (Phase 4's step 0).
  - **Prettier caution:** the repo's Markdown isn't all Prettier-clean (the UI kit's game pages, several CLAUDE.md files, the text page), and Prettier on a CLAUDE.md escapes `*` and drops spaces around code spans. Format only files that were clean before, or not at all.
- **The final sizes** (`yarn hub:build`, 2026-12-04, gzip -9 / raw): `hub-search-hub.js` 308 KiB / 1.22 MiB and its text 301 KiB / 888 KiB (866 sections); `hub-search-techniques.js` 107 KiB / 479 KiB and its text 147 KiB / 414 KiB (298 sections); `hub-search-docs.js` 177 KiB / 711 KiB and its text 22 KiB / 61 KiB. Every file under its 400 KiB mark; a first Techniques search loads 107 KiB.
- **Techniques is a search scope of its own (D1, step 6 decided early):** in the Hub scope, the first build gave `hub-search-hub.js` 420 KiB and its text 448 KiB gzipped, both over their 400 KiB marks. With `{ key: 'techniques', label: 'Techniques', sections: ['techniques/'] }` between Hub and Documentation: Hub 308 / 301 KiB, Techniques 107 / 148 KiB (298 sections), Documentation 177 / 22 KiB. The tabs are All, Hub, Techniques, Documentation; `FIRST_TAB_BY_SECTION` is unchanged (a techniques page opens on All). `paletteChecks.ts`' Hub search script counts 3 All groups; the UI kit overlays page lists the four tabs.
- **The header (step 1's measurement):** the Techniques item (about 150 px with its icon) overflowed the header at every desktop width, 100 px short at 960 and 68 px (public) / 78 px (dev) at its max width, where no breakpoint helps. Decided with the user: the nav's labels are shorter (`aek:menu` "Docs" on `documentation/`, "Versions" on `version/`; the titles stay, the breadcrumbs and the search's section labels follow the menu label), the footer gets a theme toggle beside its GitHub link (`hubFooterThemeToggle`, `data-hub-theme-toggle`: `hub.ts` wires every toggle, the sun / moon swap is on the attribute), and the header's GitHub link and theme toggle are the first to go when it's short of room. Measured again at every 5 px from 960 to 1800 in both headers (Playwright on `yarn hub:preview` and the dev server): the full header from 1480 px, without the GitHub link and the toggle below it, the search box its icon below 1375, the nav without icons below 1125; the version-pill step and the dev header's own GitHub step are gone (the pill fits at 960 with 19 px to spare). The tightest width is 1125 (17.6 px, public). `_header.scss` keeps the widths as `$header-tools-from`, `$header-search-box-from`, `$header-nav-icons-from`. `hub/CLAUDE.md`'s Dev pages bullet and the nav labels in its text are Phase 5's.

### Phase 4: The tutorial and its example — done

0. Run `devTools/blender/buildTerrainTemplates.py` in a background Blender (its header has the command), so the templates' README text blocks name `hub/pages/techniques/…` (Phase 3 changed the script, not the `.blend` files); `yarn verify:blender` after.
1. Build the prop in Blender through the MCP server (D9), then write its import JSON and run `yarn assets --only <id>`.
2. Make the example scene `src/app/examples/blenderProp/` with its regions, and save its Hub image.
3. Write the tutorial page `techniques/blender-prop/`, including the scene's regions and the JSON, with a `::: scene` panel.
4. Add the example to the Examples page's cards if it belongs there too (`all-examples.md`).

As built:

- **Section 1, the templates and the prop.**
  - Step 0: `buildTerrainTemplates.py` ran in a background Blender 5.3 (the header's command, renders into the session's scratchpad), and all nine templates saved; their README text blocks name `hub/pages/techniques/…` (checked in `terrain_splatMap.blend`). The builder's two "has no primitives and will be omitted" warnings are its scatter export check's point cloud. `yarn verify:blender` passes.
  - Ids follow the other examples' (`example<Name>…`), the folder D9's: the scene is `exampleBlenderProp` (not `blenderProp`: Verification's `--only` and `startScene` use that id), the import `exampleBlenderPropCrate` (its geometry `exampleBlenderPropCrate/crate`), the merge group `exampleBlenderPropCrates`.
  - The prop: Blender wasn't open, so it was built through the MCP server's background tool (`execute_blender_code_for_cli`, on an empty .blend in the scratchpad), never touching a user's file. A 0.8 m crate, centred: a bevelled box (12 mm), a frame inset 85 mm on each face, the panel sunk 22 mm, three planks per panel (upright on the sides, across on top and bottom) with 6 mm grooves; 332 triangles. Its colours are a face-corner colour attribute (`Col`, exported as `COLOR_0` with `export_vertex_color='ACTIVE'`), since the engine discards glTF materials: the scene's material sets `vertexColors`. No UVs, no material (`export_materials='NONE'`).
  - Its custom props: `isPhysObj` 1, `keepMesh` 1, `rigidType` `DYNAMIC`, `colliderType` `BOX` (sized from the geometry), `friction` 0.6, `restitution` 0.1, `merge` `exampleBlenderPropCrates` (a moving body joins only a `BATCHED` group: the scene JSON declares it).
  - Committed in `src/app/examples/blenderProp/`: `exampleBlenderPropCrate.blend` (compressed), `.glb` (17 KB) and `.importedAsset.json` (no `optimize`: the defaults). `yarn assets --only exampleBlenderPropCrate`: meshopt, 17.0 → 5.0 KB, its output keeps `COLOR_0` and the extras (with `aekQuantization`).
- **Section 2, the example scene** (`src/app/examples/blenderProp/`): `exampleBlenderProp.scene.json` ("Example: Blender prop"; `importedAssets`, the crate's inline material `STANDARD` with `vertexColors` and roughness 0.8, `mergeGroups` `exampleBlenderPropCrates` as `BATCHED` casting and receiving shadows, the input map), its camera, sun, ambient light and input map (`drop`: Space, a pad's bottom button), and `exampleBlenderProp.ts`: a 14 m floor with a `FIXED` body, a heap of 14 crates (3 × 3, 2 × 2, 1, each a little off its place and turned, from the stream `exampleBlenderProp:crates`) that falls and settles, and Space dropping one more (60 at most, the oldest deleted: the body is on the kept mesh's entity, `meshEntityIds[0]`). Each spawn passes its own `entityOpts.appId` (`exampleBlenderPropCrate<n>`), or the second spawn warns about the taken prefix. Regions: `blender-prop-spawn` (the import's id and `spawnCrate`) and `blender-prop-scene`.
  - **The crates spawn one after another, not with `Promise.all`:** spawned in parallel, the probe hash differed per physics target and from run to run in one target (`MAIN_THREAD` `5b3aa497`, then `cb87566d`); one after another, all three targets give `a2a3a5e5`. `examplePhysics`' parallel `createPhysicsEntity` calls are fine, so the likely cause is the import's physics chunk (`spawnPhysics`' `await import('./import/ImportPhysics')`) resuming the parallel spawns out of call order. Filed as `docs/issues/i040_parallel-imported-physics-spawns-not-deterministic.md` (an engine fix, not this plan's); the scene's comment names it, and the tutorial should say to spawn one after another.
  - The sun is at the camera's left front (-5, 11, 7): at its first place, behind the camera's right shoulder, every shadow fell behind the heap.
  - `yarn verify:scenes --only exampleBlenderProp --update`: all four configurations pass, every physics target `a2a3a5e5`, the baselines recorded (in `.cache/`).
  - The Hub image (`exampleBlenderProp.hub.png`, `CARD` 1600 × 1000) was taken by a scratchpad script on the scene runner's helpers (its dev server, the Windows Chrome on WebGPU, `?isDebug=true&aekTest=true`): `whenSceneReady`, 6 s for the heap to settle, the bridge's `freeze()` and `snapshot({ width: 1600, height: 1000 })`, the snapshot window's `takeSnapshotAsync` of what the canvas shows. Save it again from the snapshot window when the scene changes.
- **Section 3, the tutorial page** (`hub/pages/techniques/blender-prop/`: `index.html`, menu "Blender prop", `aek:order` 5, `aek:group` Tutorials, `aek:image` `scene:exampleBlenderProp`; `guide.md`): the `::: scene` panel, then D9's six steps as `## 1.` … `## 6.` (the modelling as Blender UI steps matching how the crate was built, its colours as a Face Corner Byte Color attribute; the custom props as a table; the exporter's options by their Blender 5 labels, checked in the manual the MCP server bundles; the import JSON, the scene JSON and both regions included; a `::: warning` on spawning physics props one after another, linking the issue's page), "When it doesn't look right", a `::: dev-only` note on the `blender-assets` skill, and "Read next" (asset optimization, the physics guide's From imported models, mesh merging), ending with rigging and animation coming once the engine plays skinned animation (no plan reference: a public page). Formatted with Prettier (a new file).
  - The Techniques page: `## Tutorials` first in `all-techniques.md` (`::: cards techniques group=Tutorials`), and a sentence on the tutorials in `intro.md`.
  - Step 4: no card on the Examples page. Its cards are `examples/`' child pages, and a page there would repeat the tutorial; `all-examples.md` has a line linking the tutorials and the crates' page instead.
  - `yarn hub:build`: 152 pages, no dead link, no new warning (fogShowcase's missing Hub image was there before). Search: `hub-search-techniques.js` 111 KiB / 495 KiB and its text 150 KiB / 422 KiB (107 / 148 KiB before), the others unchanged; all under their 400 KiB marks.

### Phase 5: Docs, versions, done — done

1. Update the docs:
   - `devTools/hub/CLAUDE.md`: Search's scopes, files and sizes.
   - `hub/CLAUDE.md`: the Techniques section and the `sbp` escape.
   - `src/_engine/ui/CLAUDE.md`: the palette's scopes and `refresh()` (the command palettes line, its test list), and the focus trap's radio groups (The overlay layer).
   - The root `CLAUDE.md`: the handbook's paths are done (Phase 3); its Ækasha Hub section gains the Techniques section and the search's three scopes, and `hub/CLAUDE.md`'s Dev pages bullet the header's new steps and the nav's short labels.
   - `readme.md`: its handbook links are done (Phase 3); the Hub line can name the Techniques section.
   - `src/_engine/features/physics/CLAUDE.md`'s Imported physics: a line on `docs/issues/i040_parallel-imported-physics-spawns-not-deterministic.md` (parallel spawns with physics aren't deterministic yet: spawn one after another), since its Deterministic scene loads says loads are deterministic in both targets. `hub/CLAUDE.md`'s Scenes and examples: a tutorial's example scene lives in `src/app/examples/<name>/` and its page is the tutorial (`techniques/<slug>/`), not an `examples/` page.
   - Verification's `blenderProp` is the scene `exampleBlenderProp` (Phase 4's ids).
2. Bump the versions:
   - Engine: minor (the palette's API).
   - Toolkit: unchanged.
   - App: minor (the example scene).
   - The Hub and the move are the changelog's Project section; the changelog also names the issue `i040` filed in Phase 4.
3. Add the `CHANGELOG.md` entry with the measured search sizes, run `yarn checkVersions --against main`, and mark the plan done.

As built:

- **Section 1, the docs.** `devTools/hub/CLAUDE.md`'s Search: the three scopes (and why Techniques is its own), Phase 4's sizes, the marks' names and the split rule, the issues' crumbs `Versions › …`. `hub/CLAUDE.md`: the `\{{sbp:…}}` escape (Markdown bullet), the header's steps and the nav's short labels (Dev pages), Writing Hub pages among `project/aekasha/`'s cards, a tutorial's example scene (Scenes and examples), and a new Techniques bullet (its slots, groups, page shape, public-text rule, how code names a page, the pointer README). `src/_engine/ui/CLAUDE.md`: the palette's scopes and `refresh()` (its signature, parts, hints, trap, test list) and the focus trap's radio groups (with `FocusTrap.test.ts`' note). The root `CLAUDE.md`'s Ækasha Hub: two bullets, the sections and the search's scopes. `readme.md`: the Hub line (Techniques, the scoped search), the UI kit's palette tabs, the tree's `docs/techniques/` (now the pointer), a sentence on the tutorial and its scene. Physics: `CLAUDE.md`'s Imported physics bullet on i040 (and Deterministic scene loads' exception), and the physics feature page's Deterministic scene loads bullet linking the issue and the tutorial (not in the plan: the feature page states loads are deterministic). The plan's Verification names `exampleBlenderProp`. `yarn hub:build`: no dead link, search Hub 309 / 302 KiB, Techniques 111 / 150, Documentation 177 / 22.
- **Section 2, versions, changelog, done.** Engine 6.39.0 (the palette's scopes and `refresh()`; the focus trap's radio groups as a fix), app 1.47.0 (`exampleBlenderProp`, and `fogShowcase.hub.png`, saved in Phase 4's last commit), and the toolkit 3.10.1, not unchanged as step 2 said: Phases 3-4 changed `src/toolkit/` (the add-on's text, the nine templates' README text blocks, `terrain/CLAUDE.md`), so `checkVersions --against main` asks for a bump. The `CHANGELOG.md` entry has the section 1 build's sizes. Renamed `_DONE_p580_…`: no other file names the plan by its file name (only `p580` tags, which stay as provenance). Phase 1's noticed idea (ordering All's groups by which scope has the query's exact symbol) stays an idea here, not a follow-up.

## Branches and PRs

One branch, `p580_hub-search-split-and-techniques-section`, merged into `main`. The PR opens after Phase 5.

## Verification

- `yarn test` (the search, search results, SBP, command palette, layout and aliases tests), `yarn lint`, `tsc` and `tsc -p hub`.
- `yarn hub:build`:
  - No errors, and no size warning for any file.
  - The printed sizes are recorded, the Hub and Documentation index files each well under today's 765 KiB.
- `yarn hub:preview`, checked by hand:
  - A first search downloads only the scope it opens on, and that scope's text file loads after.
  - All shows its two groups.
  - Alt+arrows and Tab switch the scope.
  - The Techniques pages' anchors resolve.
  - The search finds handbook text ("triplanar").
- `yarn verify:ui --only <the palette's demo key>`: axe-core, screenshots, the keyboard script.
- `yarn verify:baselines`: the new palette names.
- `yarn verify:scenes --only exampleBlenderProp`: a baseline for the new scene (Phase 4's id; its folder is `blenderProp/`). The example also opens in debug (`/?isDebug=true&startScene=exampleBlenderProp`), where the props fall and merge.

## Open questions

None left from the review. Whether Techniques becomes a scope of its own is decided by Phase 3's measurement (D1).
