/**
 * The animation assets in the gather (p384 Phase 4, G18): pass 1 registers each `*.rig.json`,
 * `*.clipSet.json` and `*.animGraph.json` in its own id space, after the imports. A rig names an
 * import (one rig per import); a clip set's imports must be known; a graph is compiled
 * (`compileAnimGraph`, the runtime's), its problems the file's errors with their paths. With an
 * import's animation manifest (`__animation`, development data only: the pipeline's run), a rig's
 * bones and a clip set's clips, markers, notifies and contacts are checked against its skeleton and
 * clips.
 * The scene pass writes the graphs and clip sets a scene lists (its characters' appended by
 * `sceneCharacters.ts`) as their ids each once, appends the sets' imports to `importedAssets`, and
 * writes `rigs`: the ids of the rig of each import the scene then lists, when its graphs' masks or
 * pose modifiers or its sets' notifies name a role, else those of the rigs with sockets. The definitions are the data's tables by id,
 * once each however many scenes list them (`selectAnimationTables`, p385 Phase 5).
 */
import {
  type AnimGraphAsset,
  type CharacterFields,
  type ClipSetAsset,
  type RigAsset,
  type SceneAnimGraphDef,
  type SceneClipSetDef,
  AnimGraphAssetSchema,
  ClipSetAssetSchema,
  RigAssetSchema,
} from '../../src/_engine/schemas';
import { BONE_ROLES } from '../../src/_engine/features/animation/graph/AnimGraphTypes';
import { compileAnimGraph } from '../../src/_engine/features/animation/graph/AnimGraphCompile';
import { ANIM_MODIFIER_ROLES } from '../../src/_engine/features/animation/graph/PoseModifierCompile';
import type { AnimationManifest } from '../../src/_engine/schemas/AnimationManifestSchema';
import {
  claimIds,
  readAssetJsons,
  type GatherContext,
  type Registries,
  type TakenIds,
} from './context';
import { getIdFromFileName } from './gatheredJson';
import { selectAnimationTables, type AnimationTables } from './output';
import type { SceneRun } from './sceneAssets';

/** The bone roles, for a notify's `bone` that names one */
const ROLES = new Set<string>(BONE_ROLES);
/** A clip's time may pass its duration by this much (the manifest's and a tool's rounding) */
const TIME_SLACK = 1e-3;

/** An import's animation manifest, when the run gave it one (development data) */
const getAnimationManifest = (reg: Registries, importId: string) =>
  (reg.importedAssets[importId] as { __animation?: AnimationManifest } | undefined)?.__animation;

/** A clip of a clip set: a slot's (not its variants) or a variant's */
type SetClip = Exclude<ClipSetAsset['clips'][string], { variants: unknown }>;

/** A clip set's clips as `[path, clip]`: its slots' clips and their variants' */
const listSetClips = (set: Pick<ClipSetAsset, 'clips'>): (readonly [string, SetClip])[] =>
  Object.entries(set.clips).flatMap(([slot, def]) =>
    typeof def === 'object' && 'variants' in def
      ? def.variants.map(({ clip }, i) => [`clips.${slot}.variants.${i}.clip`, clip] as const)
      : [[`clips.${slot}`, def] as const]
  );

/** A clip of a set as its parts: its import (none for a bare name without the set's `importId`:
 * the instance's own), its name, and its markers', notifies' and contacts' times */
const readSetClip = (set: Pick<ClipSetAsset, 'importId'>, def: SetClip) => {
  const withMetadata = typeof def === 'object' && 'clip' in def ? def : undefined;
  const ref = typeof def === 'object' && 'clip' in def ? def.clip : def;
  const { importId, name } = typeof ref === 'string' ? { importId: set.importId, name: ref } : ref;
  const times = [
    ...(withMetadata?.markers ?? []).map((m, i) => ({ what: `markers.${i}.time`, time: m.time })),
    ...(withMetadata?.notifies ?? []).map((n, i) => ({ what: `notifies.${i}.time`, time: n.time })),
    ...(withMetadata?.contacts ?? []).flatMap((c, i) => [
      { what: `contacts.${i}.start`, time: c.start },
      { what: `contacts.${i}.end`, time: c.end },
    ]),
  ];
  return { importId, name, times, path: withMetadata ? '.clip' : '' };
};

/**
 * The imports a clip set names: its `importId` and each `{ importId, name }` clip's, each once.
 * @internal
 */
export const getClipSetImportIds = (set: Pick<ClipSetAsset, 'importId' | 'clips'>) => [
  ...new Set(
    [set.importId, ...listSetClips(set).map(([, def]) => readSetClip(set, def).importId)].filter(
      (id): id is string => id !== undefined
    )
  ),
];

/**
 * What's wrong with a clip set's imports and, where the run gave an import's manifest, its clips
 * (a clip the import lacks, a marker, notify or contact past its end).
 * @internal
 */
export const getClipSetErrors = (
  reg: Pick<Registries, 'importedAssets'>,
  set: Pick<ClipSetAsset, 'importId' | 'clips'>
) => {
  const errors: string[] = [];
  if (set.importId !== undefined && !reg.importedAssets[set.importId]) {
    errors.push(`importId: no *.importedAsset.json has the id "${set.importId}"`);
  }
  for (const [where, def] of listSetClips(set)) {
    const { importId, name, times, path } = readSetClip(set, def);
    if (importId === undefined) continue;
    if (!reg.importedAssets[importId]) {
      if (importId !== set.importId) {
        errors.push(`${where}${path}: no *.importedAsset.json has the id "${importId}"`);
      }
      continue;
    }
    const manifest = getAnimationManifest(reg as Registries, importId);
    if (!manifest) continue;
    const clip = manifest.clips.find((candidate) => candidate.name === name);
    if (!clip) {
      errors.push(`${where}${path}: the import "${importId}" has no clip "${name}"`);
      continue;
    }
    for (const { what, time } of times) {
      if (time <= clip.duration + TIME_SLACK) continue;
      errors.push(
        `${where}.${what}: ${time} s is past the end of "${name}" (${clip.duration.toFixed(3)} s)`
      );
    }
  }
  return errors;
};

/**
 * What's wrong with a rig: an import no JSON has, or, with the import's manifest, a role's bone
 * that isn't one of its nodes.
 * @internal
 */
export const getRigErrors = (
  reg: Pick<Registries, 'importedAssets'>,
  rig: Pick<RigAsset, 'importedAsset' | 'roles' | 'sockets'>
) => {
  if (!reg.importedAssets[rig.importedAsset]) {
    return [`importedAsset: no *.importedAsset.json has the id "${rig.importedAsset}"`];
  }
  // p386 U11: a socket's role must be the rig's
  const errors = Object.entries(rig.sockets ?? {})
    .filter(([, socket]) => socket.bone === undefined && !(socket.role! in rig.roles))
    .map(([name, socket]) => `sockets.${name}.role: the rig has no role ${socket.role}`);
  const manifest = getAnimationManifest(reg as Registries, rig.importedAsset);
  if (!manifest) return errors;
  const names = new Set(manifest.nodes.map((node) => node.name));
  const missing = (bone: string) => `the import "${rig.importedAsset}" has no bone "${bone}"`;
  for (const [role, bone] of Object.entries(rig.roles)) {
    if (!names.has(bone)) errors.push(`roles.${role}: ${missing(bone)}`);
  }
  for (const [name, { bone }] of Object.entries(rig.sockets ?? {})) {
    if (bone !== undefined && !names.has(bone))
      errors.push(`sockets.${name}.bone: ${missing(bone)}`);
  }
  return errors;
};

/**
 * A graph's compile problems (each `path: problem`), none when it compiles.
 * @internal
 */
export const getAnimGraphErrors = (graph: AnimGraphAsset) => {
  try {
    compileAnimGraph(graph);
    return [];
  } catch (err) {
    return (err as Error).message
      .split('\n')
      .slice(1)
      .map((line) => line.replace(/^- /, ''));
  }
};

/**
 * The clip slots a graph's AnimStates and additive references name, or null when it doesn't
 * compile.
 * @internal
 */
export const getAnimGraphSlots = (graph: SceneAnimGraphDef): readonly string[] | null => {
  try {
    return compileAnimGraph(graph).slots;
  } catch {
    return null;
  }
};

/** The roles a graph's Bone masks name */
export const getAnimGraphMaskRoles = (graph: SceneAnimGraphDef) => [
  ...new Set(
    Object.values(graph.masks ?? {}).flatMap((mask) =>
      mask.flatMap((entry) => (entry.role ? [entry.role] : []))
    )
  ),
];

/** The roles a graph's pose modifiers read (p385 L12): the ones they need, and the ones they use
 * when the rig has them */
export const getAnimGraphModifierRoles = (graph: SceneAnimGraphDef) => {
  const required = new Set<string>();
  const optional = new Set<string>();
  for (const { type } of graph.modifiers ?? []) {
    const roles = ANIM_MODIFIER_ROLES[type];
    if (!roles) continue;
    for (const role of roles.required) required.add(role);
    for (const role of roles.optional) optional.add(role);
  }
  return { required: [...required], optional: [...optional] };
};

/** Every role a graph names: its Bone masks' and its pose modifiers' */
export const getAnimGraphRoles = (graph: SceneAnimGraphDef) => {
  const { required, optional } = getAnimGraphModifierRoles(graph);
  return [...new Set([...getAnimGraphMaskRoles(graph), ...required, ...optional])];
};

/**
 * What's wrong with a character's `animation` (p384 G19): a graph or clip set no JSON has, a
 * visual that isn't an imported asset (its group is the animated instance), a clip slot of the
 * graph none of its sets fills, a role a pose modifier needs that its visual's import's rig lacks,
 * or no rig at all then (errors: the attach refuses the graph); a Bone mask role the rig lacks, or
 * no rig (warnings: the mask leaves the bone out).
 * @internal
 */
export const getCharacterAnimationProblems = (
  reg: Pick<Registries, 'animGraphs' | 'clipSets' | 'importedAssets' | 'rigs' | 'rigsByImport'>,
  { animation, visual }: Pick<CharacterFields, 'animation' | 'visual'>,
  where = ''
) => {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!animation) return { errors, warnings };
  const importId = 'mesh' in visual && reg.importedAssets[visual.mesh] ? visual.mesh : undefined;
  if (importId === undefined) {
    errors.push(
      `${where}animation: the visual must be an imported asset ({ mesh: <import id> }), whose group the graph poses`
    );
  }
  const graph = reg.animGraphs[animation.graph];
  if (!graph) {
    errors.push(`${where}animation.graph: no *.animGraph.json has the id "${animation.graph}"`);
  }
  const sets = (animation.clipSets ?? []).flatMap((setId, i) => {
    const set = reg.clipSets[setId];
    if (!set) {
      errors.push(`${where}animation.clipSets.${i}: no *.clipSet.json has the id "${setId}"`);
    }
    return set ? [set] : [];
  });
  if (!graph) return { errors, warnings };
  const missing = (getAnimGraphSlots(graph) ?? []).filter(
    (slot) => !sets.some((set) => set.clips[slot] !== undefined)
  );
  if (missing.length && sets.length === (animation.clipSets ?? []).length) {
    errors.push(
      `${where}animation.clipSets: no clip set fills the graph "${animation.graph}"'s slot(s) ${missing.join(', ')}`
    );
  }
  const roles = getAnimGraphMaskRoles(graph);
  const modifierRoles = getAnimGraphModifierRoles(graph).required;
  if ((roles.length || modifierRoles.length) && importId !== undefined) {
    const rigId = reg.rigsByImport[importId];
    const rigRoles = rigId ? reg.rigs[rigId].roles : {};
    const needed = modifierRoles.filter((role) => !(role in rigRoles));
    if (needed.length) {
      errors.push(
        rigId
          ? `${where}animation: the rig "${rigId}" of "${importId}" has no bone for the role(s) ${needed.join(', ')} the graph's pose modifiers need`
          : `${where}animation: "${importId}" has no *.rig.json, so the graph's pose modifiers find none of their roles (${needed.join(', ')})`
      );
    }
    const lacking = roles.filter((role) => !(role in rigRoles));
    if (lacking.length) {
      warnings.push(
        rigId
          ? `${where}animation: the rig "${rigId}" of "${importId}" has no bone for the graph's mask role(s) ${lacking.join(', ')} (left out of the masks)`
          : `${where}animation: "${importId}" has no *.rig.json, so the graph's mask roles (${lacking.join(', ')}) name no bone`
      );
    }
  }
  return { errors, warnings };
};

/** Pass 1: the rigs, clip sets and graphs (after the imports: they name them; before the
 * characters, which name them) */
export const readAnimationAssets = (ctx: GatherContext, reg: Registries, taken: TakenIds) => {
  readAssetJsons(ctx, 'rig', RigAssetSchema, (data, { file, sourcePath }) => {
    const errors = getRigErrors(reg, data);
    const other = reg.rigsByImport[data.importedAsset];
    if (other) {
      errors.push(
        `importedAsset: the import "${data.importedAsset}" has a rig already ("${other}", ${reg.rigs[other].__sourcePath})`
      );
    }
    if (errors.length) {
      for (const error of errors) ctx.log.error(`${file}: ${error}`);
      return;
    }
    const id = data.id || getIdFromFileName(file, 'rig');
    if (!claimIds(ctx, taken.rigs, 'rig', file, id)) return;
    const { $schema, ...rig } = data;
    reg.rigs[id] = { ...rig, id, __sourcePath: sourcePath };
    reg.rigsByImport[data.importedAsset] = id;
  });
  readAssetJsons(ctx, 'clipSet', ClipSetAssetSchema, (data, { file, sourcePath }) => {
    const errors = getClipSetErrors(reg, data);
    if (errors.length) {
      for (const error of errors) ctx.log.error(`${file}: ${error}`);
      return;
    }
    const id = data.id || getIdFromFileName(file, 'clipSet');
    if (!claimIds(ctx, taken.clipSets, 'clip set', file, id)) return;
    const { $schema, ...set } = data;
    reg.clipSets[id] = { ...set, id, __sourcePath: sourcePath };
  });
  readAssetJsons(ctx, 'animGraph', AnimGraphAssetSchema, (data, { file, sourcePath }) => {
    const id = data.id || getIdFromFileName(file, 'animGraph');
    if (!claimIds(ctx, taken.animGraphs, 'animation graph', file, id)) return;
    const { $schema, ...graph } = data;
    // Registered even with problems (they fail the gather): a character naming it isn't told
    // the id is unknown
    reg.animGraphs[id] = { ...graph, id, __sourcePath: sourcePath };
    for (const error of getAnimGraphErrors(reg.animGraphs[id])) {
      ctx.log.error(`${file}: ${error}`);
    }
  });
};

/** An asset as the data holds it: production drops its file, name and description (the debug
 * views' and the dev index's) */
const toSceneData = <T extends { __sourcePath?: string; name?: string; description?: string }>(
  ctx: GatherContext,
  asset: T
): T => {
  if (!ctx.isProduction) return asset;
  const { __sourcePath, name, description, ...rest } = asset;
  return rest as T;
};

/** The scene's list `key` with `id` appended unless it lists it already */
const appendListed = (scene: SceneRun['scene'], key: 'importedAssets', id: string) => {
  const list = (scene[key] ?? []) as unknown[];
  if (!list.includes(id)) scene[key] = [...list, id] as never;
};

/** The scene's graphs, their ids each once (the definitions are the data's `animGraphs`) */
const resolveGraphs = ({ reg, scene, reportUnknownId }: SceneRun) => {
  if (!Array.isArray(scene.animGraphs)) return [];
  const graphs: SceneAnimGraphDef[] = [];
  const ids = [...new Set(scene.animGraphs)];
  for (const graphId of ids) {
    const graph = reg.animGraphs[graphId];
    if (graph) graphs.push(graph);
    else reportUnknownId('animation graph', graphId);
  }
  scene.animGraphs = ids;
  return graphs;
};

/**
 * The bone roles a clip set's notifies name (a notify's `bone` that's a role, p385 L9: it
 * resolves through the instance's rig).
 * @internal
 */
export const getClipSetNotifyRoles = (set: Pick<ClipSetAsset, 'clips'>) => [
  ...new Set(
    listSetClips(set).flatMap(([, def]) =>
      typeof def === 'object' && 'clip' in def
        ? (def.notifies ?? []).flatMap(({ bone }) => (bone && ROLES.has(bone) ? [bone] : []))
        : []
    )
  ),
];

/** The scene's clip sets, their ids each once (the definitions are the data's `clipSets`), their
 * imports appended */
const resolveClipSets = ({ reg, scene, reportUnknownId }: SceneRun) => {
  if (!Array.isArray(scene.clipSets)) return [];
  const sets: SceneClipSetDef[] = [];
  const ids = [...new Set(scene.clipSets)];
  for (const setId of ids) {
    const set = reg.clipSets[setId];
    if (!set) {
      reportUnknownId('clip set', setId);
      continue;
    }
    sets.push(set);
    for (const importId of getClipSetImportIds(set))
      appendListed(scene, 'importedAssets', importId);
  }
  scene.clipSets = ids;
  return sets;
};

/** The id of the rig of each import the scene lists, once each (the rigs are the data's `rigs`):
 * every one's, or with `isSocketsOnly` those with sockets */
const resolveRigs = ({ reg, scene }: SceneRun, isSocketsOnly: boolean) => {
  const rigIds: string[] = [];
  for (const entry of scene.importedAssets ?? []) {
    const importId = typeof entry === 'string' ? entry : entry.id;
    const rigId = importId === undefined ? undefined : reg.rigsByImport[importId];
    if (!rigId || rigIds.includes(rigId)) continue;
    if (isSocketsOnly && !Object.keys(reg.rigs[rigId].sockets ?? {}).length) continue;
    rigIds.push(rigId);
  }
  if (rigIds.length) (scene as { rigs?: string[] }).rigs = rigIds;
};

/**
 * A production build's animation tables: what its scenes list, without the debug fields
 * (`toSceneData`).
 * @internal
 */
export const getProductionAnimationTables = (
  ctx: GatherContext,
  reg: Pick<Registries, 'animGraphs' | 'clipSets' | 'rigs'>,
  scenes: Record<string, unknown>
) =>
  selectAnimationTables({
    scenes,
    tables: reg as AnimationTables,
    prepare: (def) => toSceneData(ctx, def),
  });

/**
 * The scene pass (after the characters, before the imports): the ids of the graphs and clip sets
 * the scene lists, each once (an unknown id fails the gather), the sets' imports appended to
 * `importedAssets`, and, when one of its graphs names a Bone mask role or has a pose modifier or
 * one of its sets' notifies a bone by role, `rigs`: the ids of the rig of each import the scene
 * then lists; otherwise only the rigs with sockets (p386 U11: `attachToBone`'s `socket` reads
 * them), since the data is in the first download, and a graph without a role reads none (a code
 * graph's role masks in a scene without one take their `roles` from the code).
 */
export const resolveSceneAnimation = (run: SceneRun) => {
  const graphs = resolveGraphs(run);
  const sets = resolveClipSets(run);
  const needsRoles =
    graphs.some((graph) => getAnimGraphRoles(graph).length) ||
    sets.some((set) => getClipSetNotifyRoles(set).length);
  resolveRigs(run, !needsRoles);
};
