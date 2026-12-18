/**
 * The repo's layout as rules: the folders every file of `src/_engine/`, `src/toolkit/` and
 * `src/app/` belongs in (the root `CLAUDE.md`'s Three-folder split). p602 wrote them as the
 * target of p600's restructure and p608 and p609 moved the files there, so each rule now keeps
 * its files where they are. `layout.test.ts` fails on a file no rule covers.
 *
 * - A rule's `from` is a repo-relative file, or a folder ending in `/`. The longest matching
 *   `from` wins, so a file rule beats its folder's rule and the order here doesn't matter.
 * - A file outside every rule is outside the layout: a new folder gets a rule here, with the
 *   layout's docs (the root `CLAUDE.md`'s Three-folder split, the Hub).
 * - In the engine and the toolkit a `.ts` module's name is PascalCase (p602 D7), after a `_dbg__`
 *   or `_` prefix; an asset-id file (`asteroid.tsl.ts`), an entry and a declaration keep theirs.
 */

export type LayoutRule = {
  from: string;
  /** Why a file rule exists (its folder has no rule) */
  note?: string;
};

const E = 'src/_engine/';
const K = `${E}kernel/`;
const F = `${E}features/`;
const T = 'src/toolkit/';
const A = 'src/app/';

/**
 * The UI kit's groups (p803 D2): `core/` (CMP, the HUD root, the bounds, motion, icons),
 * `components/` (one module per component), `overlays/` (the windows, the toaster, the overlay
 * layer), `forms/` (p804's fields, value editors and containers, the drop-down among them, with
 * their binding and scheduler in `binding/`), `data/` (p805's data display: the table, list, tree,
 * graphs and stat tile, with their shared filter and opt-in behaviours), `game/` (p808's game UI:
 * bars, prompts, menus, items, the world anchors' layer; DOM only, their engine side in the
 * kernel or the toolkit), `styles/`, `fonts/` and `testing/` (the tests' shared helpers).
 */
const UI_KIT_FOLDERS = [
  'core',
  'components',
  'overlays',
  'forms',
  'data',
  'game',
  'styles',
  'fonts',
  'testing',
];

/**
 * The engine's layout since p608's move (D9): a file outside these folders (a new top-level
 * folder or file) has no rule.
 */
const ENGINE_RULES: LayoutRule[] = [
  { from: `${E}index.ts`, note: 'the `aekasha` entry (p606)' },
  {
    from: `${E}ModuleLoad.test.ts`,
    note: 'imports every engine module in Node (p606 Phase 5): the whole engine, so at its root',
  },
  // The kernel: what every app runs, by area (`kernel/<area>/`, its debug modules in `debug/`)
  { from: K },
  // The features: one folder each, its entry, install, worker jobs and debug modules in it
  { from: F },
  // The UI kit by group (p803 D2): a module directly in `ui/` has no rule
  { from: `${E}ui/index.ts`, note: 'the `aekasha/ui` entry (p606)' },
  { from: `${E}ui/CLAUDE.md`, note: "the kit's notes" },
  ...UI_KIT_FOLDERS.map((folder): LayoutRule => ({ from: `${E}ui/${folder}/` })),
  // The debugger framework, pure utilities, the schemas, the declarations (p602 D4-D6)
  { from: `${E}debug/` },
  { from: `${E}utils/` },
  { from: `${E}schemas/` },
  { from: `${E}types/` },
];

/**
 * Rules for the folders one level below `prefix` (`materials/<id>/`, `scenes/<sceneId>/`), or two
 * (`models/<category>/<id>/`): a file directly in `prefix`, or above that depth, has no rule.
 */
const getSubfolderRules = (prefix: string, depth: number, files: string[]): LayoutRule[] => {
  const folders = new Set<string>();
  for (const f of files) {
    if (!f.startsWith(prefix)) continue;
    const parts = f.slice(prefix.length).split('/');
    if (parts.length > depth) folders.add(`${prefix}${parts.slice(0, depth).join('/')}/`);
  }
  return [...folders].map((folder) => ({ from: folder }));
};

/**
 * The toolkit's layout since p609's move (D1, D5): code by category, each with its entry, and the
 * assets by id. Models, textures, sky boxes and fonts are asset JSONs reached by id, so no entry.
 */
const getToolkitRules = (files: string[]): LayoutRule[] => [
  ...['ecs', 'geometry', 'materials', 'terrain'].map(
    (category): LayoutRule => ({
      from: `${T}${category}/index.ts`,
      note: `the \`aekasha/toolkit/${category}\` entry (p606)`,
    })
  ),
  // A component and its system, put on an entity
  { from: `${T}ecs/effects/` },
  { from: `${T}ecs/gameplay/` },
  { from: `${T}geometry/generate/` },
  { from: `${T}geometry/scatter/` },
  { from: `${T}terrain/CLAUDE.md`, note: "the terrain material generator's notes" },
  // The terrain's TSL building blocks (p303 D7; p305's techniques)
  { from: `${T}terrain/nodes/` },
  // The terrain material generator (p305): its config, define reader, graph and routes
  { from: `${T}terrain/material/` },
  // The terrain material's debug views (p305 D10): `_dbg__` modules only, loaded by `import()`
  { from: `${T}terrain/debug/` },
  // The terrain block generators (p306 D4: `noiseTerrain`, `rulesTerrain`) and their registration
  { from: `${T}terrain/blocks/` },
  // The terrain scatter generator (p308 D4: `terrainScatter`) and its registration
  { from: `${T}terrain/scatter/` },
  // Terrain decals (p309): the decal material's graph (D2), the runtime pools (D4), and the
  // procedural decal generators (D5: `generators/`, one PascalCase module each, not gathered)
  { from: `${T}terrain/decals/` },
  // The Blender side of terrain blocks (p306 D5, D6): the add-on (`aekasha_terrain_tools.py`), the
  // `.blend` templates and the images painted for them (`splatMap_splat0.png`); not modules, so
  // the PascalCase rule doesn't reach them
  { from: `${T}terrain/blender/` },
  // The procedural surfaces (p304 D3): the generator API, and a folder per generator
  // (`<id>/<id>.generator.ts`)
  { from: `${T}terrain/procedural/` },
  // The shared generated textures' bake code (p304 D4: the macro noise, the ripple atlas); their
  // exported assets are texture folders (`textures/<id>/`)
  { from: `${T}terrain/textures/` },
  {
    from: `${T}materials/TriplanarProjection.ts`,
    note: 'the TSL helper the triplanar materials share',
  },
  // One folder per material (`<id>.material.json`, `<id>.tsl.ts`), texture or sky box; a model
  // folder per category (`brand/`, `nature/`, `characters/`, `machines/`, `creatures/`, `props/`,
  // later p450's `reference/`), a folder per model in it
  ...getSubfolderRules(`${T}materials/`, 1, files),
  ...getSubfolderRules(`${T}models/`, 2, files),
  { from: `${T}models/CREDITS.md`, note: "the third-party models' sources and licences (p381)" },
  ...getSubfolderRules(`${T}textures/`, 1, files),
  {
    from: `${T}textures/CREDITS.md`,
    note: "the texture sets' and source folders' credits, generated from their `source.json`s (p303 D5, p309 D1)",
  },
  ...getSubfolderRules(`${T}skyboxes/`, 1, files),
  // One folder per font (p391 D7: the font, its `*.font.json`, its licence note and OFL text)
  ...getSubfolderRules(`${T}fonts/`, 1, files),
  { from: `${T}fonts/CREDITS.md`, note: "the toolkit fonts' sources and licences (p391 D7)" },
  // One folder per clip library (p381 R5: `animations/<setId>/`, its downloads in a gitignored
  // `source/raw/`)
  ...getSubfolderRules(`${T}animations/`, 1, files),
  { from: `${T}animations/CREDITS.md`, note: "the clip libraries' sources and licences (p381)" },
];

/**
 * The asset type folders of the app's shared assets (p609 D2): an asset two scenes use sits in
 * its type's folder, one only a scene uses in that scene's folder.
 */
const APP_ASSET_FOLDERS = [
  // p387 N10: the animation data several scenes name (`*.animGraph.json`, `*.clipSet.json`), where
  // the Create dialog suggests a new one; a rig stays beside its import
  'animations',
  'cameras',
  // p846 D4: the characters (`*.character.json`) no one scene owns, where the Create dialog puts
  // a new one
  'characters',
  // p842 D7: the fogs several scenes name (`*.fog.json`), where the Create dialog puts a new one
  'fogs',
  // p391 D4: `yarn importFont`'s default, a folder per font (`fonts/<id>/`)
  'fonts',
  'geometries',
  'importedAssets',
  'impostors',
  // p771: the input maps several scenes name (`*.inputMap.json`)
  'inputMaps',
  'lights',
  'materials',
  'meshes',
  'postFx',
  // p843 D5: the scatters several scenes or blocks name (`*.scatter.json`), the Create dialog's
  'scatters',
  'skyboxes',
  'terrainBlocks',
  'textures',
];

/**
 * The app's layout since p609's move (D2, D5): one folder per scene, `scenes/<sceneId>/` (its
 * scene JSON, scene file, `_dbg__` module, Hub image, its own modules and the assets only it
 * uses), the examples (the Hub's example rule reads `examples/<name>/`), `shared/` (code several
 * scenes use, a copied toolkit piece among them), the shared assets' type folders and the SBP
 * embed profiles (p611 D7, `profiles/<id>/`: the entry module, its scene and that scene's assets).
 * A file anywhere else has no rule.
 */
const getAppRules = (files: string[]): LayoutRule[] => [
  ...getSubfolderRules(`${A}scenes/`, 1, files),
  { from: `${A}examples/` },
  { from: `${A}shared/` },
  ...getSubfolderRules(`${A}profiles/`, 1, files),
  ...APP_ASSET_FOLDERS.map((f): LayoutRule => ({ from: `${A}${f}/` })),
];

/** Every rule, the subfolder rules read from the files */
export const getLayoutRules = (files: string[]): LayoutRule[] => [
  ...ENGINE_RULES,
  ...getToolkitRules(files),
  ...getAppRules(files),
];

/** Whether a `.ts` file keeps its name: an asset-id file (`asteroid.tsl.ts`), an entry, a declaration */
const isNameExempt = (base: string) =>
  base === 'index.ts' || base.endsWith('.d.ts') || /^[^.]+\.(?!test\.)[^.]+\.ts$/.test(base);

/** p602 D7: PascalCase, after a `_dbg__` or `_` prefix; a test follows its module */
export const toModuleFileName = (base: string): string => {
  if (!base.endsWith('.ts') || isNameExempt(base)) return base;
  const prefix = base.startsWith('_dbg__') ? '_dbg__' : base.startsWith('_') ? '_' : '';
  const rest = base.slice(prefix.length);
  return prefix + rest.charAt(0).toUpperCase() + rest.slice(1);
};

/** Whether a file's name follows p602 D7 (anything but a `.ts` module does) */
export const isPascalModuleName = (base: string) =>
  !base.endsWith('.ts') || isNameExempt(base) || toModuleFileName(base) === base;

/** Whether the naming rule applies to a file: the engine's and the toolkit's modules */
export const isPascalScope = (file: string) => file.startsWith(E) || file.startsWith(T);

/** The rule that covers a file (the longest matching `from`); undefined when none does */
export const findLayoutRule = (rules: LayoutRule[], file: string): LayoutRule | undefined => {
  let best: LayoutRule | undefined;
  for (const rule of rules) {
    const matches = rule.from.endsWith('/') ? file.startsWith(rule.from) : file === rule.from;
    if (matches && (!best || rule.from.length > best.from.length)) best = rule;
  }
  return best;
};

// p842 D7: the dev file server's check of a file a write creates

/** A sample file in each folder the subfolder rules derive (`<sceneId>`, `<id>`, …), so the rules
 * list those folders as patterns */
const SUBFOLDER_PATTERN_FILES = [
  `${A}scenes/<sceneId>/x`,
  `${A}profiles/<id>/x`,
  `${T}materials/<id>/x`,
  `${T}models/<category>/<id>/x`,
  `${T}textures/<id>/x`,
  `${T}skyboxes/<id>/x`,
  `${T}fonts/<id>/x`,
  `${T}animations/<setId>/x`,
];

/** The folders a root's files may be in (`src/app/`: `scenes/<sceneId>/`, `cameras/`, …), as
 * `getLayoutRules` has them, relative to the root */
const describeLayoutFolders = (root: string) => [
  ...new Set(
    getLayoutRules(SUBFOLDER_PATTERN_FILES)
      .filter((rule) => rule.from.startsWith(root) && rule.from.endsWith('/'))
      .map((rule) => rule.from.slice(root.length))
  ),
];

/**
 * Why a file a write creates breaks the layout (`layout.test.ts` would fail on it), or null: no
 * rule covers its folder, or its name isn't a PascalCase module's (an engine or toolkit `.ts`
 * file). A folder rule derived from files (`scenes/<sceneId>/`) is derived from the file itself,
 * so a new scene's folder is in the layout. A file outside the engine, the toolkit and the app
 * (`src/public/`) has no rules.
 */
export const getCreatedFileLayoutError = (file: string): string | null => {
  const root = [E, T, A].find((prefix) => file.startsWith(prefix));
  if (!root) return null;
  if (!findLayoutRule(getLayoutRules([file]), file)) {
    return `no layout rule covers its folder (devTools/layout/layoutRules.ts); files under ${root} go in ${describeLayoutFolders(root).join(', ')}`;
  }
  const base = file.slice(file.lastIndexOf('/') + 1);
  if (isPascalScope(file) && !isPascalModuleName(base)) {
    return `an engine or toolkit module's name is PascalCase: ${toModuleFileName(base)}`;
  }
  return null;
};
