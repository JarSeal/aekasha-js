import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { ENTRY_FILES } from './aliases';
import { ROOT } from './paths';

// p619 D8: how the devTools import the engine. They're tools, not app code, so they import it by
// path (the `aekasha*` aliases don't resolve in Vite's bundle of vite.config.ts, which loads the
// gatherer, the asset pipeline and the dev files), but only the modules below, and a type from any
// entry with `import type` (erased, so nothing loads). A module listed for its values is
// import-free but for zod: a feature entry would load three/webgpu and TSL into the config's
// process. Add a module here only with its reason.

const DEV_TOOLS_DIR = path.join(ROOT, 'devTools');
const SRC_DIR = path.join(ROOT, 'src');

type AllowedModule = {
  /** Only `import type` (the module loads browser code) */
  isTypeOnly?: true;
  /** The packages its value imports may load besides zod */
  packages?: string[];
  reason: string;
};

/** The engine modules the devTools may import, by path from the repo root */
const ALLOWED_MODULES: Record<string, AllowedModule> = {
  'src/_engine/schemas/index.ts': {
    reason: 'the asset JSON schemas and their helpers, for tools: `aekasha/schemas`',
  },
  'src/_engine/debug/DevFilesProtocol.ts': {
    reason:
      'the dev file server’s protocol, which its client in the engine shares, and the dev index’s row (p842 D5), which the debugger reads',
  },
  'src/_engine/debug/create/_dbg__AddToScene.ts': {
    reason:
      '"Add to scene"’s lists of ids, which the create forms’ test checks against the scene schema (p844 D3); it imports types only',
  },
  'src/_engine/debug/create/_dbg__CreateFiles.ts': {
    reason:
      'the Create dialog’s writes as it builds them (`$schema`, "Add to scene"), which the create forms’ test checks against the gathered schemas (p842 D3); it imports types only',
  },
  'src/_engine/kernel/scene/debug/_dbg__SceneCreateForm.ts': {
    reason:
      'the scene’s create form, which the create forms’ test runs against the scene schema, the layout rules and the template check (p844 D1); it imports types and the dialog’s path helpers only',
  },
  'src/_engine/features/animation/debug/editor/_dbg__FootPlants.ts': {
    reason:
      'the feet’s plants and contacts heuristic, which `findSyncMarkers.ts` runs on a GLB’s clips and the animation editor’s "Find the plants" on its model (p383 Phase 4); import-free',
  },
  'src/_engine/kernel/camera/debug/_dbg__CameraCreateForm.ts': {
    reason:
      'the camera’s create form, which the create forms’ test runs against the camera schema (p842 D10); it imports types only',
  },
  'src/_engine/kernel/light/debug/_dbg__LightCreateForm.ts': {
    reason:
      'the light’s create form, which the create forms’ test runs against the light schema (p842 D10); it imports types only',
  },
  'src/_engine/features/fog/debug/_dbg__FogCreateForm.ts': {
    reason:
      'the fog’s create form, which the create forms’ test runs against the fog schema (p842 D10); it imports the fog’s defaults (`FogDefaults.ts`) and types',
  },
  'src/_engine/features/skybox/debug/_dbg__SkyBoxCreateForm.ts': {
    reason:
      'the sky box’s create form, which the create forms’ test runs against the sky box schema (p842 D10); it imports the preset names (`Presets.ts`) and types',
  },
  'src/_engine/features/postfx/debug/_dbg__PostFxCreateForm.ts': {
    reason:
      'the PostFX pass’s create form, which the create forms’ test runs against the PostFX schema and the template check (p842 D10); it imports types and the dialog’s path helper (`_dbg__CreateFiles.ts`)',
  },
  'src/_engine/kernel/assets/debug/_dbg__TextureCreateForm.ts': {
    reason:
      'the texture’s create form, which the create forms’ test runs against the texture schema (p843 D1); it imports types and the dialog’s path helper (`_dbg__CreateFiles.ts`)',
  },
  'src/_engine/kernel/assets/debug/_dbg__TextureArrayCreateForm.ts': {
    reason:
      'the texture array’s create form, which the create forms’ test runs against the texture array schema (p843 D1); it imports types and the texture form’s options',
  },
  'src/_engine/features/texturesets/debug/_dbg__TextureSetCreateForm.ts': {
    reason:
      'the texture set’s create form, which the create forms’ test runs against the texture set schema (p843 D1); it imports the packings and categories (`schemas/TextureSetSchema.ts`, zod) and types',
  },
  'src/_engine/kernel/assets/debug/_dbg__MaterialCreateForm.ts': {
    reason:
      'the material’s create form, which the create forms’ test runs against the material schema and the template check (p843 D2); it imports types and the dialog’s path helpers (`_dbg__CreateFiles.ts`)',
  },
  'src/_engine/features/merging/debug/_dbg__MergeMaterialCreateForm.ts': {
    reason:
      'the merge material palette’s create form, which the create forms’ test runs against the palette schema (p843 D2); it imports the slots and the member cap (`MergeMaterialSchema.ts`, zod) and types',
  },
  'src/_engine/kernel/assets/debug/_dbg__GeometryCreateForm.ts': {
    reason:
      'the geometry’s create form, which the create forms’ test runs against the geometry schema (p843 D3); it imports types and the dialog’s scene refs helper (`_dbg__CreateFiles.ts`)',
  },
  'src/_engine/kernel/assets/debug/_dbg__ImportedAssetCreateForm.ts': {
    reason:
      'the imported asset’s create form, which the create forms’ test runs against the imported asset schema (p843 D3); it imports types and the texture form’s file name helper',
  },
  'src/_engine/kernel/mesh/debug/_dbg__MeshCreateForm.ts': {
    reason:
      'the mesh’s create form, which the create forms’ test runs against the mesh schema (p843 D3); it imports types and the dialog’s scene refs helper (`_dbg__CreateFiles.ts`)',
  },
  'src/_engine/features/physics/debug/_dbg__PhysicsMeshCreateForm.ts': {
    reason:
      'the physics mesh object’s create form, which the create forms’ test runs against the mesh schema (p845 D6); it imports types, the mesh form’s descriptor (`_dbg__MeshCreateForm.ts`) and the collider fields physics’ forms share (`_dbg__PhysicsColliderFields.ts`, types only)',
  },
  'src/_engine/features/physics/debug/_dbg__PhysicsBodyCreateForm.ts': {
    reason:
      'the scene physics body’s create form, which the create forms’ test runs against the scene schema (p845 D6); it imports types and the collider fields physics’ forms share (`_dbg__PhysicsColliderFields.ts`, types only)',
  },
  'src/_engine/features/physics/debug/_dbg__PhysicsJointCreateForm.ts': {
    reason:
      'the scene joint’s create form, which the create forms’ test runs against the scene schema (p845 D6); it imports the joint axes and multibody types (`PhysicsSchema.ts`, zod) and types',
  },
  'src/_engine/features/terrain/debug/_dbg__DecalSetCreateForm.ts': {
    reason:
      'the decal set’s create form, which the create forms’ test runs against the decal set schema (p843 D4); it imports the defaults (`DecalSetSchema.ts`, zod) and types',
  },
  'src/_engine/features/instancing/debug/_dbg__ScatterCreateForm.ts': {
    reason:
      'the scatter’s create form, which the create forms’ test runs against the scatter schema (p843 D5); it imports the defaults and collider types (`ScatterSchema.ts`, zod), types and the dialog’s JSON params helpers (`_dbg__CreateFiles.ts`)',
  },
  'src/_engine/features/character/debug/_dbg__CharacterCreateForm.ts': {
    reason:
      'the character’s create form, which the create forms’ test runs against the character schema (p846 D4); it imports types and the dialog’s JSON params helpers (`_dbg__CreateFiles.ts`)',
  },
  'src/_engine/features/animation/debug/_dbg__AnimationCreateSources.ts': {
    isTypeOnly: true,
    reason:
      'the animation create forms’ sources’ type (p387 N9), which the create forms’ test fills with imports of its own and the toolkit’s graph and set',
  },
  'src/_engine/features/animation/debug/_dbg__RigCreateForm.ts': {
    reason:
      'the rig’s create form, which the create forms’ test runs against the rig schema (p387 N9); it imports types and the role guess (`_dbg__GuessBoneRoles.ts`: the bone roles’ list, import-free)',
  },
  'src/_engine/features/animation/debug/_dbg__ClipSetCreateForm.ts': {
    reason:
      'the clip set’s create form, which the create forms’ test runs against the clip set schema (p387 N9); it imports types and the sources’ copy helper (`_dbg__AnimationCreateSources.ts`, import-free but the role guess)',
  },
  'src/_engine/features/animation/debug/_dbg__AnimGraphCreateForm.ts': {
    reason:
      'the animation graph’s create form, which the create forms’ test runs against the graph schema and its compile (p387 N9); it imports types, the sources’ copy helper and the clip set form’s folder',
  },
  'src/_engine/features/terrain/debug/_dbg__TerrainBlockCreateForm.ts': {
    reason:
      'the terrain block’s create form, which the create forms’ test runs against the terrain block schema (p843 D5); it imports the defaults and collider types (`TerrainBlockSchema.ts`, zod), types and the dialog’s JSON params helpers (`_dbg__CreateFiles.ts`)',
  },
  'src/_engine/features/text/debug/_dbg__FontCreateForm.ts': {
    reason:
      'the font’s create form, which the create forms’ test runs against the font schema (p843 D4); it imports the presets, the defaults and the source extensions (`FontSchema.ts`, zod), types and the dialog’s path helper (`_dbg__CreateFiles.ts`)',
  },
  'src/_engine/kernel/assets/MaterialInputRefs.ts': {
    reason:
      'the texture refs, texture array layers and atlas cells in a TSL material’s inputs, which the gather’s texture closure and streaming manifest read as the runtime’s resolvers do (p302 D6, p299 D5)',
  },
  'src/_engine/features/animation/graph/PoseIK.ts': {
    reason:
      'the IK solvers, which the IK spike bench (`devTools/bench/ikSpike.ts`) runs against three’s `CCDIKSolver` in Node and in a page (p401 Phase 0) and the IK bench (`devTools/bench/ikBench.ts`) times on the toolkit’s rigs (p401 Phase 6); it imports only `PoseMath.ts`',
  },
  'src/_engine/features/animation/graph/JointLimits.ts': {
    reason:
      'a rig’s joint limits (the humanoid defaults under its rig JSON’s) into the solvers’ records, which the joint limits report (`devTools/animation/jointLimitsReport.ts`) measures the toolkit’s clips against (p401 Phase 2) and the IK bench gives its chains (Phase 6); it imports `PoseIK.ts` and the graph’s types',
  },
  'src/_engine/features/animation/ragdoll/RagdollPlan.ts': {
    reason:
      'the ragdoll body plan, which the ragdoll sweep (`devTools/bench/ragdollSpike.ts --plan`) makes from the toolkit’s humanoids’ GLBs and steps on raw Rapier in Node (p406 Phase 2); it imports the rig maths, `JointLimits.ts`, `RagdollOverrides.ts` (import-free) and types',
  },
  'src/_engine/features/animation/ragdoll/RagdollPoses.ts': {
    reason:
      'a ragdoll plan’s reference posture, which the ragdoll sweep drops its plans from (p406 Phase 2); it imports the rig maths and types',
  },
  'src/_engine/features/animation/graph/PoseMath.ts': {
    reason:
      'the pose modifiers’ maths (the chain’s transforms in the root’s space), which the IK spike bench and the IK bench build their solves on (p401 Phases 0, 6); import-free',
  },
  'src/_engine/features/texturesets/TextureSetRefs.ts': {
    reason:
      'the texture set inputs of a TSL material and the textures they need, which the gather’s texture closure and streaming manifest read as the feature’s resolver does (p303 D1)',
  },
  'src/_engine/features/decals/MaterialDecalRefs.ts': {
    reason:
      'the atlas slots a material’s decals need, which the gather’s texture closure and streaming manifest read as the decal layer’s dependencies do (p396 D2)',
  },
  'src/_engine/features/text/FontCharsets.ts': {
    reason:
      'a font’s charset presets, which the asset pipeline’s font encoder resolves as the text debug tab shows them (p391 D2)',
  },
  'src/_engine/features/text/FontLayoutFormat.ts': {
    reason:
      'a font’s layout JSON format, which the asset pipeline’s font encoder writes and the text feature parses (p391 D3)',
  },
  'src/_engine/features/text/GlyphOutline.ts': {
    reason:
      'a glyph’s outline flattened into polygons, which the font encoder and the dynamic atlas’s worker job share (p395 D1)',
  },
  'src/_engine/features/text/GlyfReader.ts': {
    reason:
      'the dynamic atlas’s TrueType reader, which the font encoder’s tests check against fontkit on the subsets it ships (p395 D1)',
  },
  'src/_engine/features/text/GlyphTiles.ts': {
    reason:
      'a dynamic glyph’s tile, which the font encoder’s tests check against its own atlas’s (p395 D1)',
  },
  'src/_engine/features/text/GlyphTileFormat.ts': {
    reason:
      'a batch of dynamic glyph tiles’ layout, which the font encoder’s tests read the worker job’s tiles by (p395 D2)',
  },
  'src/_engine/features/text/GlyphSdf.ts': {
    reason:
      'a glyph’s true signed distance field, which the font encoder writes into an atlas and the dynamic atlas’s worker job into its tiles (p395 D1)',
  },
  'src/_engine/features/lod/LodChainOptions.ts': {
    reason: 'the LOD chain options and a GLB’s chain description, which the asset pipeline writes',
  },
  'src/_engine/kernel/assets/import/GLTFQuantization.ts': {
    reason: 'a GLB’s recorded dequantization of a quantized mesh, which the asset pipeline writes',
  },
  'src/_engine/schemas/AnimationManifestSchema.ts': {
    reason:
      'a GLB’s animation manifest (its skeletons and clips), which the asset pipeline writes into its lock entry and the development data; internal, so off `aekasha/schemas` (p382 Phase 6)',
  },
  'src/_engine/features/animation/AnimationAssetChecks.ts': {
    reason:
      'what the gather refuses in a rig, a clip set or a graph beyond its schema, which the animation editor’s saves refuse too (p384 G18, moved there by p387 Phase 2); it imports only the graph’s compile and types',
  },
  'src/_engine/features/animation/graph/AnimGraphCompile.ts': {
    reason:
      'an animation graph’s compile, which the gather runs on each `*.animGraph.json` so its problems fail the gather with their paths (p384 G18); it imports only the graph folder’s condition, blend space, Phrase and pose modifier compile modules and the seam’s constants',
  },
  'src/_engine/features/animation/graph/AnimCondition.ts': {
    reason:
      'the graph’s conditions, which the toolkit locomotion graph’s test runs as compiled on chosen values (its starts, stops, pivots and turns; p385 Phase 2); import-free',
  },
  'src/_engine/features/animation/graph/Phrases.ts': {
    reason:
      'a Phrase’s choices (`resolveChoice`), which the toolkit locomotion graph’s test resolves for its starts and stops (p385 Phase 2); imports only the conditions',
  },
  'src/_engine/features/animation/graph/PoseModifierCompile.ts': {
    reason:
      'the pose modifiers’ bone roles (`ANIM_MODIFIER_ROLES`), which the gather checks a character’s rig against and counts in whether a scene needs its rigs (p385 L12); import-free',
  },
  'src/_engine/features/animation/graph/AnimGraphTypes.ts': {
    reason:
      'the bone roles (`BONE_ROLES`), which the gather reads a clip set’s notifies’ `bone` against to know whether a scene needs its rigs (p385 L9); types and that list only',
  },
  'src/_engine/features/lod/LodSimplify.ts': {
    packages: ['three', 'meshoptimizer'],
    reason: 'a GLB’s prebuilt chain comes from the runtime’s own simplifier',
  },
  'src/_engine/features/lod/impostors/ImpostorFormat.ts': {
    reason: 'the export format and atlas slots the gather checks an impostor against',
  },
  'src/_engine/features/skybox/Presets.ts': {
    reason: 'the sky box presets the gather merges into a definition',
  },
  'src/_engine/kernel/assets/import/CustomProps.ts': {
    reason:
      'the custom props parse, which `yarn verify:blender` reads the terrain add-on’s exported GLBs through as the import does (p306 Phase 5)',
  },
  'src/_engine/features/physics/import/HeightfieldFromGeometry.ts': {
    reason:
      'the import’s HEIGHTFIELD derivation, which `yarn verify:blender` runs on the terrain add-on’s exported GLBs (p306 Phase 5)',
  },
  'src/_engine/kernel/input/BrowserBehaviors.ts': {
    reason:
      'the browser behaviours’ catalogue (pure data, `import type` only), which the Hub’s Input page shows as a table (p770 D1)',
  },
  'src/_engine/kernel/input/debug/_dbg__BrowserBehaviorNotes.ts': {
    reason:
      'the browser behaviours’ descriptions and the manual matrix’s runs (pure data), which the Hub’s Input page’s table shows (p770 D1)',
  },
  'src/_engine/ui/styles/TokenSheet.ts': {
    reason: 'tokens.css read as data and its contrast pairs, which the Hub’s design document shows',
  },
  'src/_engine/utils/CellKey.ts': {
    reason: 'the cell keys the streaming manifest is keyed by, the runtime’s own (p353 Phase 3)',
  },
  'src/_engine/utils/Constants.ts': {
    reason:
      'the material texture map keys a merge material palette’s members are checked against (p374 D1)',
  },
  'src/_engine/utils/StableStringify.ts': {
    reason: 'the asset cache keys’ JSON, the engine’s own (material variants, impostor hashes)',
  },
  'src/_engine/debug/TestBridge.ts': {
    isTypeOnly: true,
    reason: 'the test bridge’s types, for the scene runner (deprecated on `aekasha/debug`)',
  },
  // p406 Phase 0 spike: Phase 8 drops it with the spike
  'src/app/scenes/thirdPersonGymScene/ragdollSpikeLayout.ts': {
    reason:
      'the ragdoll spike’s hand-made ragdoll and its measures, which `devTools/bench/ragdollSpike.ts` runs on raw Rapier in Node and the gym in the browser (p406 Phase 0); import-free',
  },
};

const ENTRY_NAMES = new Set<string>(Object.keys(ENTRY_FILES));

type ImportRef = { specifier: string; isTypeOnly: boolean; line: number };

/**
 * A module's imports, re-exports and `import()`s. Only `import type` and `export type` are type
 * only: under `verbatimModuleSyntax`, `import { type X }` stays as `import {}` (and an export the
 * same), which loads the module.
 */
const listImports = (file: string, text = fs.readFileSync(file, 'utf8')): ImportRef[] => {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest);
  const refs: ImportRef[] = [];
  const add = (node: ts.Node, specifier: ts.Expression | undefined, isTypeOnly: boolean) => {
    if (!specifier || !ts.isStringLiteralLike(specifier)) return;
    const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
    refs.push({ specifier: specifier.text, isTypeOnly, line: line + 1 });
  };
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node)) {
      add(node, node.moduleSpecifier, !!node.importClause?.isTypeOnly);
    } else if (ts.isExportDeclaration(node)) {
      add(node, node.moduleSpecifier, node.isTypeOnly);
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      add(node, node.arguments[0], false);
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      add(node, node.argument.literal, true);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return refs;
};

/** A relative specifier's file, or null when it doesn't resolve to one */
const resolveRelative = (from: string, specifier: string) => {
  const base = path.resolve(path.dirname(from), specifier);
  return (
    [base, `${base}.ts`, path.join(base, 'index.ts')].find(
      (candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile()
    ) ?? null
  );
};

const toRepoPath = (file: string) => path.relative(ROOT, file).split(path.sep).join('/');

/** The dev file server's templates (p842 D6): app code it writes into `src/` (read as text, never
 * loaded by a tool), so they import the entries as the app does (p843's `tslSurfaceMaterial`) */
const TEMPLATES_DIR = path.join('devFiles', 'templates') + path.sep;

const listDevToolsFiles = () =>
  (fs.readdirSync(DEV_TOOLS_DIR, { recursive: true }) as string[])
    .filter(
      (file) =>
        file.endsWith('.ts') &&
        !file.split(path.sep).includes('node_modules') &&
        !file.startsWith(TEMPLATES_DIR)
    )
    .map((file) => path.join(DEV_TOOLS_DIR, file));

/** Every devTools import that reaches into `src/` or names an entry, with its target */
const listEngineImports = () =>
  listDevToolsFiles().flatMap((file) =>
    listImports(file).flatMap((ref) => {
      const at = `${toRepoPath(file)}:${ref.line}`;
      if (ENTRY_NAMES.has(ref.specifier)) return [{ ...ref, at, target: ref.specifier }];
      if (!ref.specifier.startsWith('.')) return [];
      const target = resolveRelative(file, ref.specifier);
      if (!target?.startsWith(SRC_DIR + path.sep)) return [];
      return [{ ...ref, at, target: toRepoPath(target) }];
    })
  );

/** The packages a module loads through its value imports, transitively, by the module */
const listLoadedPackages = (file: string, seen = new Set<string>()): Map<string, string> => {
  const packages = new Map<string, string>();
  if (seen.has(file)) return packages;
  seen.add(file);
  for (const ref of listImports(file)) {
    if (ref.isTypeOnly) continue;
    if (!ref.specifier.startsWith('.')) {
      const parts = ref.specifier.split('/');
      const name = ref.specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
      packages.set(name, toRepoPath(file));
      continue;
    }
    const target = resolveRelative(file, ref.specifier);
    if (!target) continue;
    for (const [name, by] of listLoadedPackages(target, seen)) packages.set(name, by);
  }
  return packages;
};

describe('the devTools’ imports from the engine (p619 D8)', () => {
  const imports = listEngineImports();

  it('finds the imports it checks', () => {
    expect(imports.some((ref) => ref.target === 'src/_engine/schemas/index.ts')).toBe(true);
  });

  it('import only the listed modules, or a type from an entry', () => {
    const refused = imports.flatMap(({ at, target, isTypeOnly }) => {
      if (ENTRY_NAMES.has(target)) {
        return isTypeOnly ? [] : [`${at}: ${target} only with \`import type\``];
      }
      const allowed = ALLOWED_MODULES[target];
      if (!allowed) return [`${at}: ${target} isn't on the list (the schemas entry, or a type)`];
      if (allowed.isTypeOnly && !isTypeOnly) return [`${at}: ${target} only with \`import type\``];
      return [];
    });
    expect(refused).toEqual([]);
  });

  it('every listed module is imported, so the list stays current', () => {
    const targets = new Set(imports.map((ref) => ref.target));
    expect(Object.keys(ALLOWED_MODULES).filter((file) => !targets.has(file))).toEqual([]);
  });

  it('a module listed for its values loads no package but zod and its own', () => {
    const loads = Object.entries(ALLOWED_MODULES)
      .filter(([, allowed]) => !allowed.isTypeOnly)
      .flatMap(([file, allowed]) => {
        const packages = listLoadedPackages(path.join(ROOT, file));
        const permitted = new Set(['zod', ...(allowed.packages ?? [])]);
        return [...packages]
          .filter(([name]) => !permitted.has(name))
          .map(([name, by]) => `${file} loads ${name} (in ${by})`);
      });
    expect(loads).toEqual([]);
  });

  it('reads `import { type X }` as a value import, as verbatimModuleSyntax emits it', () => {
    const text =
      "import { type A } from 'aekasha';\nimport type { B } from 'aekasha';\n" +
      "export type { C } from 'aekasha/lod';\nexport { type D } from 'aekasha/lod';\n";
    expect(listImports('fixture.ts', text).map((ref) => ref.isTypeOnly)).toEqual([
      false,
      true,
      true,
      false,
    ]);
  });
});
