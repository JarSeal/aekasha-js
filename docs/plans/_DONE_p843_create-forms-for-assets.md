Status: implemented (Phases 1-8)
Category: Debugger, Assets
Epic: p840_create-and-save-item-or-entity.md
Related: `devTools/assetPipeline/CLAUDE.md` (the encoder, `yarn assets`), `src/_engine/features/texturesets/CLAUDE.md`, `src/_engine/features/text/CLAUDE.md` (font assets), `src/_engine/features/terrain/CLAUDE.md`, `src/_engine/features/instancing/CLAUDE.md` (scatters), `src/_engine/debug/editors/CLAUDE.md` (the material editor's selector)

# Create Forms for Assets

## Goal

Create forms (p842's registry) for the asset types:

- texture, texture array, texture set;
- material, merge material;
- geometry, mesh, imported asset;
- font, decal set, scatter, terrain block.

Previews in their id pickers where one is cheap or worth its cost. A "New material" card in the
material editor's selector. This covers the request's Assets tab, and the Text, Decals and Merging
tabs for their types.

## Notices and risks

- **An asset needs its encoded output before a scene can load it.** The dev server's gatherer
  plugin runs the asset pipeline when a `.texture.json`, `.importedAsset.json`, `.textureArray.json`,
  `.textureAtlas.json`, `.mergeMaterial.json` or `.material.json` comes or changes
  (`ASSET_JSON_SUFFIXES`, `devTools/sceneGathererPlugin.ts`), so those types encode on their own
  after a Create.
  - **Fonts don't:** `.font.json` isn't in the list, so a created font has no atlas until
    `yarn assets --only <id>`. D6 adds it.
  - **Missing tools:** an encode that needs the `ktx` tool fails when `yarn setupAssetTools` hasn't
    run. The pipeline's error then shows as it does for a hand-written file, and the form's hint
    names the command.
- **The material form covers creating a material, not editing one.** Materials have a type with
  free-form `params`, or a TSL file with `inputs` and `nodes` records. The form asks for the type,
  the common params (colour, the main maps, roughness, metalness) and the TSL file. The rest is the
  material editor's, which already edits a material's params live.
- **Font files.** `yarn importFont` refuses a WOFF2, a collection, a variable font, or one without
  the fallback glyph, and writes the licence. The Create form can only pick a font file already in
  the repo, because the dev file server doesn't take `.ttf`, `.otf` or `.woff` writes. So the form
  points at `yarn importFont` for a new font file. It creates the JSON for a font file already in
  its folder (a second font JSON over the same file, with another charset or size), and its dry run
  refuses what `importFont` would.
- **KTX2 previews cost a GPU load each.** Previews are lazy, at most two at a time and cached
  (D7). A texture the scene already loaded is drawn from its loaded texture without a new load.

## Grounding (2026-12-03)

The epic's Grounding covers the dev data and the dev file server. The schemas, with their required
fields and their refs:

- **texture** (`schemas/TextureSchema.ts`): no required field. `fileName`, `pack` or `faces` is the
  source (checked in its `superRefine`). `texOpts` has about 15 sampler and colour fields, and
  `optimize` is the encoder's. The id space is shared with arrays, atlases and atlas slots.
- **textureArray** (`TextureArraySchema.ts`): `layers[]` (texture ids or source images).
- **textureSet** (`TextureSetSchema.ts`): `category`, `physicalSize` and `heightScale`, and exactly
  one of `packings` (`FULL`, `LITE`, `MINIMAL`; each slot a texture id) or `procedural`
  (`generator`, a `<id>.generator.ts` module). The ids follow `<material><nn>`.
- **material** (`schemas/MaterialSchema.ts`): `type`. Eight `*NODEMATERIAL` types with `tslFile`
  (relative to `src/app/` or the toolkit's root, as in
  `src/app/scenes/textureSets/p303SetFullMat.material.json`), or 17 plain three types with `params`
  only. The ref shapes: a texture id, `{ texture }`, `{ textureArray, layer }`,
  `{ atlas, slot, cell }`, `{ textureSet }`, `{ textureSetArray }`.
- **mergeMaterial** (`features/merging/MergeMaterialSchema.ts`): `materials[]` (2-256 material
  ids), `slots`.
- **geometry** (`schemas/GeometrySchema.ts`): `geoProps` with `type` BOX, SPHERE, CYLINDER, CAPSULE
  or CONE (`params`), or MERGED (`parts[]`: a geometry id or `<importId>/<node>`, a transform, a
  material slot).
- **mesh** (`schemas/MeshSchema.ts`): `props.geo` and `props.mat` (an id or inline), `lod`,
  `merge`, `entityOpts`.
- **importedAsset** (`schemas/ImportedAssetSchema.ts`): `fileName` (the GLB), `importTextures`,
  `meshIndex`, `lodChain`, `optimize`, `merge`.
- **font** (`features/text/FontSchema.ts`): `fileName` (a `.ttf`, `.otf` or `.woff` next to the
  JSON), `type`, `size`, `pxRange`, `charset`, `atlas`, `dynamic`.
- **decalSet** (`features/terrain/DecalSetSchema.ts`): `importedAsset`, `material`.
- **scatter** (`features/instancing/ScatterSchema.ts`): `items[]` (`geometry`, `material`, …) and
  `source` with `type` PROCEDURAL (a generator id and params), PLACEMENTS or IMPORTED
  (`importedAsset`).
- **terrainBlock** (`features/terrain/TerrainBlockSchema.ts`): `geometry` (`{ importedAsset, node }`
  or `{ generator, params, seed }`, the generators registered by `registerTerrainGenerator`),
  `material`, `grid`, `scatter[]`, `decals[]`.

**Previews:**

- `renderTexturePreviewAsync` (`kernel/assets/debug/_dbg__TexturePreview.ts`) draws a loaded
  texture (KTX2, array, atlas) and returns `ImageData`.
- The decal cell thumbnails (`features/decals/debug/_dbg__MaterialDecalCells.ts`) cut cells out of
  one readback and cache data URLs per texture in a `WeakMap`.
- The material editor's selector (`debug/editors/material/_dbg__MaterialEditorSelector.ts`) has a
  swatch slot per card.

## Decisions

- **D1, the texture family.**

  - **texture:**

    - the image: a `file` field over the folder's PNG, JPG and WebP files, through p842's listing;
    - the colour space (`SRGB` for albedo, `NO_COLORSPACE` for data);
    - `flipY`;
    - the `optimize` codec choice (the pipeline's default, `UASTC`, `ETC1S`, none).

    Its folder suggestions are the image's folder. Its form keeps `pack` and `faces` out: a packed
    texture is a texture set's job, and a cube is the sky box's.

  - **textureArray:** `layers` as a texture `refList`.
  - **textureSet:** `category` (the schema's enum), `physicalSize`, `heightScale`, and the
    `variant` `packings` or `procedural`:
    - `packings`: the default packing, then per slot of that packing a texture ref.
    - `procedural`: the generator module's path, picked among `*.generator.ts` files in its folder
      through the listing.

- **D2, the material family.**

  - **material:** the `type` select, grouped Plain and TSL:

    - **Plain types:** `color`, `map`, `normalMap`, `roughnessMap` and `metalnessMap` (texture refs,
      shown for the types that take them), `roughness`, `metalness`, `transparent`, `side`.
    - **TSL types:** `tslFile`, either picked (an existing `*.tsl.ts` in the folder) or made from the
      `tslMaterial` template (a toggle). Also `inputs.surface` as a texture set ref, the common case
      (`p303SetFullMat`).

    It registers on the Assets tab and opens from the material editor's selector (D8). The template
    `tslMaterial.ts` is a minimal `setup` returning a `MeshStandardNodeMaterial` with a colour
    input, written next to the JSON as `<id>.tsl.ts`. The toolkit's convention is a folder per
    material.

  - **mergeMaterial:** `materials` as a material `refList` (2-256), and `slots` from the schema's
    default. It registers on the Merging and Assets tabs.

- **D3, geometry and meshes.**
  - **geometry:** the primitive variants with their `params`. MERGED is its own phase (Phase 5):
    `parts` as a list of `{ geo ref, position, rotation, scale, materialSlot }`, the ref over
    geometries and imported nodes (`<importId>/<node>`).
  - **mesh:** `geo` (a geometry ref), `mat` (a material ref), `castShadow` and `receiveShadow`, and
    the `lod` and `merge` basics (`merge: AUTO` or a group).
  - **importedAsset:** `fileName` (the folder's `.glb` and `.gltf` files), `importTextures`,
    `meshIndex`, and the `optimize` mesh codec.
  - Meshes and imported assets register `sceneList` (`meshes`, `importedAssets`).
- **D4, font and decal set.**
  - **font:** `fileName` (the folder's `.ttf`, `.otf` and `.woff` files), `type` (`MTSDF`, `MSDF`,
    `SDF`), `size`, `pxRange`, `charset` (the presets, multi-select), and `collectFromScenes`.
    - Its hint says that a new font file comes in with `yarn importFont`.
    - The dry run refuses what `importFont` refuses. The checks move into a module both share
      (`devTools/fonts/fontChecks.ts`, out of `devTools/importFont.ts`), run by the commit for a
      `.font.json` write.
    - It registers on the Text and Assets tabs, `sceneList` `fonts`.
  - **decalSet:** `importedAsset` and `material` refs, `renderOrder`, `receiveShadow`. It registers
    on the Decals tab, `sceneList` `decalSets`.
- **D5, scatter and terrain block.**
  - **scatter:** the `source` variant (PROCEDURAL: a generator id from the registered scatter
    generators, which the debug side lists, and its seed; IMPORTED: an imported asset ref;
    PLACEMENTS: left empty, filled by the tools that make them), then `items` (geometry and
    material refs, a weight), `cellSize`. `sceneList` `scatters`.
  - **terrainBlock:** the `geometry` variant (an imported asset ref and node name, or a registered
    generator with its params and seed), `material`, `grid`, and `scatter[]` and `decals[]` as
    refLists. `sceneList` `terrainBlocks`.
  - Both are on the Plus menu only, since there is no Terrain tab. Their app folders
    (`terrainBlocks/<blockId>/` already, `scatters` new) get their layout rules.
- **D6, fonts encode on the dev server.** `.font.json` joins `ASSET_JSON_SUFFIXES`, so a created or
  edited font JSON is encoded by the dev server's pipeline run, as a texture is. Phase 4 measures
  the run's time for one font (the MTSDF atlas) and records it. If it's too slow for a save, the
  form's toast says to run `yarn assets --only <id>` instead, and the suffix stays out.
- **D7, previews.** Every `preview` is lazy (p842's combobox calls it when the option first shows)
  and cached per id for the page's life:
  - **A texture with a PNG, JPG or WebP `previewUrl`** (the dev index's) is an `<img>` of 32 px.
  - **A KTX2 texture (no `previewUrl`):** if the texture registry has it loaded,
    `renderTexturePreviewAsync` on it. Otherwise it's loaded through the asset loader, drawn and
    released, unless the scene loaded it meanwhile. A queue holds at most two at a time. A
    preview's failure shows the type's icon.
  - **A texture set** shows its albedo slot's preview. **An atlas slot** shows its cell, cut from
    the atlas' preview as the decal cells are.
  - **A font** shows "Aa Ææ" in an `@font-face` of its source file's URL.
  - **A material** shows a swatch of its `color` param, or of its texture set's `averageColor`.
  - **Geometries, meshes, imported assets, scatters and terrain blocks** have no preview: their
    type's icon.
- **D8, the material editor.** Its selector grid gets a first card "New material", which opens
  the material Create dialog with the editor's current type. A created material is selected after
  the reload through the editor's saved state.

## Phases

Each phase is non-breaking and can be committed on its own.

### Phase 1: The texture family — done

1. The texture, texture array and texture set forms (D1), with their examples in the forms' test.
2. By hand: a PNG texture created and encoded by the dev server, a texture set over it.

As built:

- The forms: `kernel/assets/debug/_dbg__TextureCreateForm.ts` and `_dbg__TextureArrayCreateForm.ts`
  (registered by `_createAssetsDebugGUI`), `features/texturesets/debug/_dbg__TextureSetCreateForm.ts`
  (registered by the feature's `_registerTextureSetsDebug`), all with the Assets tab's id, none
  with a `sceneList` (a material's texture closure brings them).
- **The generator picker:** a procedural set's generator is an id (`<id>.generator.ts` anywhere
  under `src/`), not a file of the set's folder, so the dev index has a `textureSetGenerator` row
  per generator module (`TEXTURE_SET_GENERATOR_ROW`, `devTools/gather/devIndex.ts`) and the form a
  `ref` over it.
- **Source-only layers:** `CreateField.includeSourceOnly` lets a `ref` / `refList` offer the
  source-only textures (the array's `layers`, whose usual members they are).
- **The image's folder:** `suggestedFolders` gets no values, so the image is picked after the
  folder: a `file` field lists the folder's files and its `source/` folder's
  (`CREATE_SOURCE_FOLDER`, labelled `source/<name>`).
- `getJsonRelativePath(folder, file)` (`_dbg__CreateFiles.ts`) makes a `file` value a JSON's
  `fileName` (`./source/a.png`); a `src/public` URL path stays as it is (`toJsonFileName`).
- The texture form also has the encoder `slot` (`optimize.slot`; the codec written under it, as
  `macroNoise` does) and "Tiles" (REPEAT both ways, on by default: a texture set's need it); sRGB
  on a data slot and ETC1S on one are refused. The colour space values are the schema's (`'srgb'`,
  `''`). The array form has an optional square layer `size`, its slot and colour space; no codec
  (always KTX2) or `flipY` (stored flipped).
- The texture set form: category, tile width and height, height scale, then "Made from" Textures
  (one packing, a texture ref per slot; another packing added in the JSON) or Generator (its id,
  seed, bake size, packing). The surface defaults and params are the JSON's.
- The forms' test skips the schema issues of a shown `required` field left empty (the dialog
  refuses it before sending), so a form needs no made-up default id (the array's `layers`, the
  set's slots).

### Phase 2: The material family — done

1. The `tslMaterial` template and its test, and the material form (D2).
2. The merge material form.
3. The material editor's "New material" card (D8).

As built:

- **The TSL contract:** a `tslFile`'s `setup(inputs, material)` sets sockets on the material the
  engine made from `type`; it returns nothing. A `tslFile` resolves from the JSON's own root
  (`src/app/` or `src/toolkit/`), so an app material can't name the toolkit's
  `textureSetSurface.tsl.ts`.
- **Two templates** (`devTools/devFiles/templates/`, `DEV_FILES_TEMPLATES`, covered by the
  templates test): `tslMaterial` (the `color` input as `colorNode`) and `tslSurfaceMaterial` (a
  `surface` texture set sampled with `sampleTextureSet` over the mesh's UV per `physicalSize`, the
  albedo tinted by `color`, roughness, AO and the normal), so a material without a set imports
  nothing of the toolkit. `engineImports.test.ts` skips `devTools/devFiles/templates/` (app code
  written into `src/`, read as text).
- **The material form** (`kernel/assets/debug/_dbg__MaterialCreateForm.ts`, registered by
  `_createAssetsDebugGUI`): "Kind" Plain or TSL node (the kit's select has no option groups), each
  with its type select: the six mesh types (Standard, Physical, Lambert, Phong, Toon, Basic) and
  their six node types; lines, points, sprites, shaders, matcap and normal are left to the JSON.
  Plain: colour, map, normal map (the lit types), roughness, metalness and their maps (Standard
  and Physical), a field the type doesn't take hidden and not written. TSL: "New file" (from a
  template, its colour) or "Existing file" (a `.tsl.ts` of the folder), and `surface` (a texture
  set, `inputs.surface`; with a new file the surface template). Both: Transparent and Side
  (three's number), written only when not the defaults. A new file's id can't have `-` (the
  template var). `sceneList: 'materials'` (a scene lists the materials its meshes name); id space
  `material`, `mergeMaterial`. `getTslFilePath` and `TEMPLATE_VAR_PATTERN` moved into
  `_dbg__CreateFiles.ts` (the PostFX form uses them).
- **The merge material form** (`features/merging/debug/_dbg__MergeMaterialCreateForm.ts`,
  registered by the Merging tab's creation with its and the Assets tab's ids): the members (2-256,
  each once), one square layer size for every slot (256), a toggle per slot (albedo, normal map
  and ORM on, emissive off; at least one). `missing`, `from` and `optimize` are the JSON's.
  `sceneList: 'mergeMaterials'`. The members' class check is the gather's, after the write (the
  dev index rows don't carry a material's type).
- **"New material"** (D8): the selector's `onCreate` option puts a dashed "New material" card first
  in the grid (one of the toolbar's items, shown whatever the filter, not in the count), which
  opens the material dialog with the shown material's type (`getMaterialCreatePreset`: its family
  and type when the form offers them). The dialog's `onCreated` (`_openCreateDialogWith(type,
  { preset?, onCreated? })`, `@internal` in `CreateForms.ts`; the dialog's `_openCreateDialog(def,
  opts)`) runs after the writes and before the gather's reload is let go (a throw logged), and the
  editor saves the new id as its `selectedMaterialId`, so the reload shows it. The public
  `openCreateDialog(type, preset?)` is unchanged.
- Seen while testing (p842's, not this plan's): "Add to scene" writes the scene JSON formatted by
  the dev server, which expands objects the repo's Prettier keeps on one line; and a created file
  deleted by hand leaves its scene list entry, which fails the next gather.

### Phase 3: Geometry, meshes and imported assets — done

1. The geometry primitives, mesh and imported asset forms (D3), mesh and imported asset with
   "Add to scene".

As built:

- **Every form here has "Add to scene"**, the geometry too (`sceneList: 'geometries'`): the
  gather never adds a mesh's geometry or material to its scene (a scene lists them itself), as
  the material form's `materials` (Phase 2).
- **Scene refs** (p842's framework): `CreateFormDef.sceneRefs?(values, ctx)` (public, with the
  type `CreateSceneRef` `{ list, id }` on `aekasha/debug`) gives the other ids "Add to scene"
  appends, in the same scene JSON write. `getSceneAdditions` (`_dbg__CreateFiles.ts`): the new id
  to `sceneList` first, then the refs, an empty or repeated one left out; `addToSceneLists`
  (replacing `addToSceneList`) skips an id its list has, as an id or an inline item's `id` (so a
  stale entry of the new id isn't doubled either). "Will create" names them ("…; rock to
  geometries, stone to materials unless listed"), the checkbox's hint "and the assets it names to
  their lists". The forms' test validates the scene with every addition; its index has a
  geometry, a material and an import for them.
- **The geometry form** (`kernel/assets/debug/_dbg__GeometryCreateForm.ts`, the Assets tab):
  "Type" a select of the five primitives, each with its sizes and segments (whole numbers, 1 or
  more) and "Open ended" (cylinder, cone); the angles are the JSON's. Each type's fields have keys
  of their own (`boxHeight`, `sphereRadius`): three's defaults differ by type. No `id` written
  (the file's name).
- **The mesh form** (`kernel/mesh/debug/_dbg__MeshCreateForm.ts`, the Assets tab): Geometry (a
  geometry ref; an imported piece typed as `<importId>/<node>`, "not in the index": the dev index
  has no nodes, which aren't known before the import runs), Material, both shadows (on), Position,
  LOD (None, `AUTO`), Merge (None, `AUTO`, a group id: not `AUTO` or `auto:…`) and, while merging,
  Merge mode (Baked written as the id, Batched as `{ group, mode: 'BATCHED' }`; LOD in a baked
  group refused, as the engine refuses it). The id is `props.appId`. Its `sceneRefs`: the
  geometry, an imported piece's import, the material, each only when the dev index has it (an
  unknown id in a scene list fails the gather). Tests: `_dbg__MeshCreateForm.test.ts`.
- **The imported asset form** (`kernel/assets/debug/_dbg__ImportedAssetCreateForm.ts`, the
  Assets tab): File (the folder's and its `source/` folder's `.glb` / `.gltf`; the dev file server
  writes no GLB, so the file is copied there first), Import textures, Node (`meshIndex`: `2` or an
  index path `2, 0`), LOD chain (`lodChain: true`, not in D3: what the mesh form's LOD `AUTO`
  reads) and the mesh codec (the default, meshopt, Draco, none). No toolkit folder suggested (a
  model's folder needs its category).
- `yarn verify:baselines`: the API baseline records `CreateSceneRef` and what Phases 1-2 and p842
  left unrecorded (`_openCreateDialogWith`, `CreateDialogOpts`, `CreateDialogResult`,
  `updateCreateTool`); the bundles unchanged, no debug code in a production build.

### Phase 4: Font and decal set — done

1. `fontChecks.ts` shared by `importFont` and the commit. The font form (D4).
2. D6: `.font.json` in the pipeline's suffixes, the run measured, the decision recorded in "As
   built".
3. The decal set form.

As built:

- **The font checks** (`devTools/fonts/fontChecks.ts`): `openFontFile` (the encoder's refusals,
  named by the file), `getFallbackGlyphError`, `hasFontGlyph`, and `checkFontJsonAsync` (the
  commit's: the font file under `src/` beside the JSON's `fileName`, readable by the encoder, with
  the fallback glyph). `yarn importFont` uses the first three (its messages unchanged). The commit
  runs `checkFontJsonAsync` on every `.font.json` write, dry runs included, after the schema took
  it (`checkFontJsonFileAsync`, `import()`ing the module, so fontkit loads with the first font
  JSON); its issues are `INVALID_SCHEMA` on `fileName`, or on `fallbackGlyph` when the JSON names
  one, so the dialog puts them on the field. `yarn verify:devFiles` has three font cases (dry runs).
- **A new field kind, `multiSelect`** (public `CreateFieldKind`): the kit's combobox with
  `multiple` over `options`, a `string[]` starting empty. D4's charset presets.
- **The font form** (`features/text/debug/_dbg__FontCreateForm.ts`, registered by the Text tab's
  `_createTextDebugGUI` with the Text and Assets tabs' ids; group `TEXT`): Font file (the folder's
  `.ttf`, `.otf`, `.woff`, or a repo path typed: `plexSansDynamic` names the toolkit's WOFF from
  a scene folder; a `/` URL refused), Name (not in D4: `importFont` reads it from the font, the form
  can't), Atlas type, Glyph size, Distance range (below the size), Character sets (at least one
  unless collecting) and Collect from scenes. The JSON has every default filled in, as
  `importFont` writes it. Folders: the scene's, `src/app/fonts/<id>/` once an id is typed, and the
  indexed fonts' folders. `sceneList: 'fonts'`. `FONT_SOURCE_EXTENSIONS` is exported from
  `FontSchema.ts` (`@internal`) for its picker.
- **D6, measured and kept:** `.font.json` is in `ASSET_JSON_SUFFIXES`. A dev server run that
  builds nothing (every asset looked up) is 40-80 ms; one font's encode (atlas, KTX2, a dynamic
  font's subset) 0.5 s (`plexMono`, 95 glyphs), 0.8 s (`plexSansDisplay`, 107), 1.0 s
  (`plexSansJpDynamic`, its subset of 3,866 characters), 1.6 s (`plexSans`, 200); every preset
  (about 500 glyphs) about 5 s. The atlas is made synchronously in the server's process: the
  event loop got no tick for the whole encode, so the dev server answers nothing meanwhile (a
  texture's `ktx` is a child process). Kept because it only happens when a font JSON or its
  files change, the page reloads after that gather anyway, and without it a created or edited
  font has no atlas until `yarn assets --only <id>` (its load fails). The encode in a worker
  thread is a follow-up (p990).
- **The decal set form** (section 3; `features/terrain/debug/_dbg__DecalSetCreateForm.ts`, group
  `WORLD`, the `texture` icon as the Decals tab's): Imported asset and Decal material (refs,
  required), Render order (whole numbers, 10) and Receives shadows (on); the defaults left out of
  the JSON, no `id` (the file's name, as the add-on writes a set). `sceneList: 'decalSets'` with no
  `sceneRefs`: the gather adds a listed set's import and material to the scene itself. Folders:
  the scene's, `src/app/terrainBlocks/` and the indexed blocks' folders (a block's sets sit beside
  it). The `terrain()` feature got its first debug hook for it (`TerrainFeature.ts`'
  `registerTerrainDebugAsync`, gated by `IS_DEBUG_ENV`, loading `debug/_dbg__Terrain.ts`, whose
  `_registerTerrainDebug` registers the form with the Decals tab's id, `DECALS_TAB_ID`): the set is
  the terrain feature's type, so the form is there only with `terrain()` installed, and on the
  Decals tab only with `decals()` too. Phase 5's terrain block form registers there as well.

### Phase 5: Scatter, terrain block and merged geometry — done

1. The scatter and terrain block forms (D5), their layout rules.
2. The geometry's MERGED variant.

As built:

- **The framework** (public on `aekasha/debug`, `CreateField` in `debug/CreateForms.ts`):
  - A `records` field kind: a list of items, each a fieldset of `itemFields` (their keys the
    item's, their `shownWhen` and `validate` given the item's values) with an icon-only Remove
    button (off at `min`), then "Add <itemLabel>" (off at `max`); its value `CreateValues[]`.
    `_dbg__CreateFields.ts`' `buildRecords` builds the items again on an add or a removal, joins
    the fields made after the form to its scheduler (`adoptFormScheduler`) and hides the list with
    its variant through a scheduled refresh (`setSchedulerAdopter`, `addScheduledRefresh`). Its
    default is `min` items of the item fields' defaults (`getRecordInitialValues`), and a
    preset's items fill their missing keys from them. A schema issue inside an item goes to the
    form's summary, naming the item (`getRecordIssueText`: "Items: Item 2, geometry: Required"),
    since the handles are by descriptor and every item shares its fields'.
  - `options` may be a getter, read when the dialog opens and on every open of the list (the
    registered generators); `allowCustom` makes a `select` a combobox that keeps a typed value (a
    generator scene code registers, as `scatterTest`'s); `multiline` a text area.
  - `parseJsonObjectText` / `validateJsonObjectText` (`_dbg__CreateFiles.ts`): a generator's
    `params` typed as a JSON object, empty for none. `getGeometrySceneRefs` (the mesh form's
    lookup, moved there): a geometry id's scene entry, its JSON or an imported piece's import.
  - The forms' test skips an item's empty required field as it does a field's.
- **The scatter form** (`features/instancing/debug/_dbg__ScatterCreateForm.ts`, group `WORLD`, the
  Plus menu only): `createScatterCreateForm(getGeneratorIds)`, so the descriptor stays pure: the
  `instancing()` feature's first debug hook (`InstancingFeature.ts`, `debug/_dbg__Instancing.ts`)
  passes `getScatterGeneratorIds`, the test a list. "Placed by" Generator (its id, params, seed),
  Import (the import, its nodes comma separated, seed) or Placements (the seed; `placements: []`),
  the seed one value across them; Items (1-256: geometry, material, weight, casts shadows,
  collider) and the cell size. The LOD and an item's `receiveShadow` are the JSON's.
  `sceneList: 'scatters'` with no `sceneRefs` (the gather adds the items' assets and the import).
  Folders: the scene's, `src/app/scatters/` (a new layout rule) and the indexed blocks' folders.
- **The terrain block form** (`features/terrain/debug/_dbg__TerrainBlockCreateForm.ts`, registered
  by `_dbg__Terrain.ts` with `getTerrainGeneratorIds`; `WORLD`, the Plus menu only): Geometry
  Generator (its id, params, seed) or Imported node (the import, the node); Material; the grid's
  column, row, size (64) and resolution (65), `grid` always written whole; Collider; both shadows
  (`shadows` only when one is off); Scatters and Decal sets (refLists). The material inputs and the
  collider's friction and restitution are the JSON's. `sceneList: 'terrainBlocks'`, no
  `sceneRefs`. Folders: the scene's, `src/app/terrainBlocks/<id>/` once an id is typed.
- **MERGED** (`_dbg__GeometryCreateForm.ts`): "Merged parts" in the type select, Parts (a
  `records`: geometry or imported piece, position, rotation in degrees (radians in the JSON),
  scale, material slot, written only with Groups "By slot") and Groups. A part's `quaternion`
  and `key`, `attributes` and `indexed` are the JSON's. A merged geometry part is refused by the
  gather, not the picker (the index rows don't carry a geometry's type). Its `sceneRefs` are the
  parts' geometries and imports (`getGeometrySceneRefs`).

### Phase 6: Previews — done

1. D7's previews and the KTX2 queue.
2. A test for the queue's limit and the cache (a fake loader). By hand: a picker over every texture
   of the `textureSets` scene, the frame time with the queue running.

As built:

- **The thumbnails** (`kernel/assets/debug/_dbg__TextureThumbnails.ts`): `createJobQueue(max)`
  and `createTextureThumbnails(deps, max = 2)` (pure: a registry lookup, a load, a draw and a
  dispose given), `getTextureThumbnailAsync(id)` the engine's instance: a PNG data URL per id for
  the page's life, null (kept too) for no file, a failed load or draw. Every draw goes through the
  queue, a registered texture's too, and the registry is read when the job's turn comes (so one
  the scene loaded meanwhile is drawn without a load). An unregistered texture is the declaration's
  KTX2 `__url` loaded with `loadTextureFileAsync` (not registered: no owner, nothing for a scene
  to release), its `texOpts` applied, drawn, disposed; anything else has no thumbnail (an image is
  the index's `previewUrl`; a procedural set's baked textures and a palette's slots only once
  registered). The draw takes the level whose larger side is the smallest at least 64 px (a larger
  level sampled down aliases), an array's layer 0. Tests: `_dbg__TextureThumbnails.test.ts`.
- **The pickers' previews** (`debug/create/_dbg__IdPreviews.ts`, `IdPicker.module.scss`;
  `getIdPreview(row, index)` from `getIdOptions`): every row gets one. A combobox draws up to 100
  rows at once, so a thumbnail or a font load starts only when its holder is on screen (one
  `IntersectionObserver`; at once without one): opening the texture picker loads what shows, not
  every KTX2. A texture set's is its colour slot's texture (the default packing's first `albedo*`
  slot) as a texture's, else its `averageColor` as a swatch. An array is its layer 0. **An atlas
  slot** is its slot texture's thumbnail, not a cell: the index has no cell rows and no form picks
  a cell. A font's is "Aa" over "Ææ" in a `FontFace` of its file. The icons: the type's Create
  form's, `textureAtlas` `texture`, `textureSetGenerator` `fileCode`, else `assets`.
- **Fonts' `previewUrl`:** the dev index gives a font row its file's dev server URL
  (`RegisteredFont.file`, new). No form picks a font or an array yet, so their previews show only
  once one does.
- **The swatch** (`kernel/assets/debug/_dbg__MaterialSwatch.ts`, `getMaterialSwatch`): the
  material editor's `getSwatch` moved there (`params.color`, else the first `#` input) with D7's
  fallback, the first `{ textureSet }` input's `averageColor` (`getTextureSetAverageColor`: the dev
  data's sets, else a scene's). The editor's selector cards use it, so a texture set material's
  card shows its set's colour, not its type's initials. Tests: `_dbg__MaterialSwatch.test.ts`.

### Phase 7: Hub and docs — done

1. The Hub's debugger page: the asset forms, previews, fonts and `yarn importFont`. The material
   editor's page: "New material".
2. `src/_engine/debug/CLAUDE.md` (its Create forms: `sceneRefs` and `addToSceneLists`, Phase 3;
   `multiSelect`, Phase 4; `records`, getter `options`, `allowCustom` and `multiline`, Phase 5),
   `src/_engine/features/instancing/CLAUDE.md` and `src/_engine/features/terrain/CLAUDE.md` (their
   debug hooks and forms, Phases 4-5),
   `src/_engine/debug/editors/CLAUDE.md`,
   `devTools/assetPipeline/CLAUDE.md` (fonts on the dev server, if D6 keeps them). `yarn hub:build`.

As built:

- **The Hub:** the debug suite page's Creating assets (the groups, which tab offers which type,
  each type's fields, "Add to scene"'s scene refs, the dev server's encode) with two new
  sections, Pickers and previews and Fonts; "A create form of your own" (the new kinds, `options`
  getters, `allowCustom`, `multiline`, `sceneRefs`; `CreateSceneRef` in Key APIs); the material
  editor's "New material" under Editor views (the material editor has no page of its own). The
  Text feature page and the text-fonts technique page name the Create dialog beside
  `yarn importFont`.
- **The `CLAUDE.md` files**, past the list: the texture sets', merging's and text's (each
  feature's form), `devTools/devFiles/CLAUDE.md` (the commit's font check) and the root's
  Creating assets bullet (every form, the previews). `devTools/assetPipeline/CLAUDE.md` has D6's
  measurement and `fontChecks.ts`.

### Phase 8: Versions and done — done

`package.json` (an engine minor), `CHANGELOG.md` (Engine, Project), and
`yarn checkVersions --against main`. Mark the plan done.

As built: engine 6.42.0 (toolkit and app unchanged: the one app file the branch had touched,
`characterCourse.scene.json`, was "Add to scene"'s whitespace-only reformat from Phase 1's testing,
put back as `main` has it). The readme's "Creating assets from the debugger" lists every type and
the previews.

## Verification

- `yarn test`: every form's output against its schema, the `tslMaterial` template, the font
  checks, the preview queue.
- `yarn verify:devFiles`: a `.font.json` write that the font checks refuse.
- `yarn verify:baselines`: nothing of the forms or previews in a production build.
- By hand: each type created from its tab or the Plus menu, encoded where it has an encoder, added
  to a scene, and loading in it.

## Open questions

None block the plan. D6 is decided by Phase 4's measurement.
