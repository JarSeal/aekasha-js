/**
 * The animation assets in the gather (p384 Phase 4, G18): pass 1 registers each `*.rig.json`,
 * `*.clipSet.json` and `*.animGraph.json` in its own id space, after the imports. A rig names an
 * import (one rig per import); a clip set's imports must be known; a graph is compiled
 * (`compileAnimGraph`, the runtime's), its problems the file's errors with their paths. With an
 * import's animation manifest (`__animation`, development data only: the pipeline's run), a rig's
 * bones and a clip set's clips, markers, notifies and contacts are checked against its skeleton and
 * clips (the checks are the engine's `AnimationAssetChecks.ts`, which the animation editor's saves
 * run too).
 * The scene pass writes the graphs and clip sets a scene lists (its characters' appended by
 * `sceneCharacters.ts`) as their ids each once, appends the sets' imports to `importedAssets`, and
 * writes `rigs`: the ids of the rig of each import the scene then lists, when its graphs' masks or
 * pose modifiers or its sets' notifies name a role, or a graph has an IK modifier (p401: the rig's
 * limits and sockets), else those of the rigs with sockets; and each character's with a `ragdoll`
 * (p406 Phase 4). The definitions are the data's tables
 * by id, once each however many scenes list them (`selectAnimationTables`, p385 Phase 5).
 */
import {
  type CharacterFields,
  type ClipSetAsset,
  type SceneAnimGraphDef,
  type SceneCharacterDef,
  type SceneClipSetDef,
  AnimGraphAssetSchema,
  ClipSetAssetSchema,
  RigAssetSchema,
} from '../../src/_engine/schemas';
import { BONE_ROLES } from '../../src/_engine/features/animation/graph/AnimGraphTypes';
import { compileAnimGraph } from '../../src/_engine/features/animation/graph/AnimGraphCompile';
import {
  ANIM_MODIFIER_ROLES,
  HAND_IK_ROLES,
} from '../../src/_engine/features/animation/graph/PoseModifierCompile';
import {
  getAnimGraphErrors,
  getCharacterRagdollRigErrors,
  getClipSetErrors,
  getClipSetImportIds,
  getRigErrors,
  listSetClips,
  readSetClip,
} from '../../src/_engine/features/animation/AnimationAssetChecks';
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

type AnimModifier = NonNullable<SceneAnimGraphDef['modifiers']>[number];

/** An IK modifier's bones as it names them (p401: each a role, or else a bone name; p404: a
 * `HAND_IK`'s side's arm, roles; p405: a `SPRING_CHAIN`'s from and to and its colliders' bones, a
 * `JIGGLE`'s bone); none for another type */
const getIkBones = (modifier: AnimModifier): readonly string[] =>
  modifier.type === 'TWO_BONE_IK'
    ? [modifier.root, modifier.mid, modifier.end]
    : modifier.type === 'CHAIN_IK'
      ? [modifier.from, modifier.to]
      : modifier.type === 'HAND_IK'
        ? HAND_IK_ROLES[modifier.side]
        : modifier.type === 'SPRING_CHAIN'
          ? [
              modifier.from,
              modifier.to,
              ...(modifier.colliders ?? []).flatMap(({ bone, end }) =>
                end === undefined ? [bone] : [bone, end]
              ),
            ]
          : modifier.type === 'JIGGLE'
            ? [modifier.bone]
            : [];

/** Whether a graph has an IK modifier (p401; p404's `HAND_IK`, p405's `SPRING_CHAIN` and
 * `JIGGLE`): its scene then lists its imports' rigs, whose limits and sockets the IK reads */
const hasIkModifier = (graph: SceneAnimGraphDef) =>
  (graph.modifiers ?? []).some(
    ({ type }) =>
      type === 'TWO_BONE_IK' ||
      type === 'CHAIN_IK' ||
      type === 'HAND_IK' ||
      type === 'SPRING_CHAIN' ||
      type === 'JIGGLE'
  );

/** The roles a graph's pose modifiers read (p385 L12): the ones they need (an IK modifier's
 * bones that are roles too), and the ones they use when the rig has them */
export const getAnimGraphModifierRoles = (graph: SceneAnimGraphDef) => {
  const required = new Set<string>();
  const optional = new Set<string>();
  for (const modifier of graph.modifiers ?? []) {
    const roles = ANIM_MODIFIER_ROLES[modifier.type];
    if (!roles) continue;
    for (const role of roles.required) required.add(role);
    for (const role of roles.optional) optional.add(role);
    for (const bone of getIkBones(modifier)) if (ROLES.has(bone)) required.add(bone);
  }
  return { required: [...required], optional: [...optional] };
};

/**
 * What a graph's IK modifiers name on the rig beyond roles (p401): the bones they name by name,
 * the sockets their `CHAIN_IK`s', `SPRING_CHAIN`s' and `JIGGLE`s' tips name (a rig without one is refused) and those their
 * `HAND_IK`s' tips name (p404 Phase 2: a rig without one leaves that hand off, warned).
 * @internal
 */
export const getAnimGraphModifierBones = (graph: SceneAnimGraphDef) => {
  const bones = new Set<string>();
  const sockets = new Set<string>();
  const handSockets = new Set<string>();
  for (const modifier of graph.modifiers ?? []) {
    for (const bone of getIkBones(modifier)) if (!ROLES.has(bone)) bones.add(bone);
    const isChain =
      modifier.type === 'CHAIN_IK' ||
      modifier.type === 'SPRING_CHAIN' ||
      modifier.type === 'JIGGLE';
    if (isChain && typeof modifier.tip === 'string') sockets.add(modifier.tip);
    if (modifier.type === 'HAND_IK' && modifier.tip) handSockets.add(modifier.tip);
  }
  return { bones: [...bones], sockets: [...sockets], handSockets: [...handSockets] };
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
 * or no rig at all then, a bone an IK modifier names that the import's manifest lacks, or a tip's
 * socket the rig lacks (p401) (errors: the attach refuses the graph); a Bone mask role the rig
 * lacks, or no rig (warnings: the mask leaves the bone out).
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
  if (importId !== undefined) {
    const ik = getIkBoneProblems(reg, graph, importId, where);
    errors.push(...ik.errors);
    warnings.push(...ik.warnings);
  }
  return { errors, warnings };
};

/** A death's defaults (startRagdollDeathAsync's) */
const DEATH_SLOT = 'death';
const DEATH_NOTIFY = 'ragdoll';

// p406 Phase 5 (T8)
/** A character's `ragdoll.onDeath` against its graph and clip sets: its slot one the graph plays,
 * one clip for a `SIMULATED` ragdoll (its steps are counted from it), and its clip's notify named
 * by one of its sets. Nothing for what the animation's check reports (an unknown graph or set, an
 * unfilled slot, a graph with problems). */
const getRagdollDeathProblems = (
  reg: Pick<Registries, 'animGraphs' | 'clipSets'>,
  ragdoll: NonNullable<CharacterFields['ragdoll']>,
  animation: NonNullable<CharacterFields['animation']>,
  where: string
): string[] => {
  const { onDeath, mode } = ragdoll;
  const graph = reg.animGraphs[animation.graph];
  const slots = onDeath && graph ? getAnimGraphSlots(graph) : null;
  if (!onDeath || !slots) return [];
  const slot = onDeath.slot ?? DEATH_SLOT;
  const notify = onDeath.notify ?? DEATH_NOTIFY;
  if (!slots.includes(slot)) {
    return [
      `${where}ragdoll.onDeath.slot: the graph "${animation.graph}" plays no clip slot "${slot}" (its death AnimState's)`,
    ];
  }
  const sets = (animation.clipSets ?? []).flatMap((id) =>
    reg.clipSets[id] ? [[id, reg.clipSets[id]] as const] : []
  );
  // The slot as the attach resolves it: from the last set to the first
  const filling = [...sets].reverse().find(([, set]) => set.clips[slot] !== undefined);
  if (!filling) return [];
  const [setId, set] = filling;
  const def = set.clips[slot];
  const errors: string[] = [];
  const isVariants = typeof def === 'object' && 'variants' in def;
  if (isVariants && mode === 'SIMULATED') {
    errors.push(
      `${where}ragdoll.onDeath.slot: the clip set "${setId}"'s slot "${slot}" has variants, and a SIMULATED death needs one clip (its steps are counted from the clip's notify)`
    );
  }
  const clip = readSetClip(set, isVariants ? def.variants[0].clip : def);
  // A clip's notifies are the clip's, whichever set gives them
  const isNamed = sets.some(([, other]) =>
    listSetClips(other).some(([, otherDef]) => {
      const { importId, name } = readSetClip(other, otherDef);
      return (
        importId === clip.importId &&
        name === clip.name &&
        typeof otherDef === 'object' &&
        'clip' in otherDef &&
        !!otherDef.notifies?.some((n) => n.name === notify)
      );
    })
  );
  if (!isNamed) {
    errors.push(
      `${where}ragdoll.onDeath.notify: no clip set of the character gives the slot "${slot}"'s clip "${clip.name}" the notify "${notify}" (where its ragdoll starts)`
    );
  }
  return errors;
};

// p406 Phase 4 (H9)
/**
 * A character's `ragdoll` against its animation and its visual's import: it needs the
 * `animation` (its visual's instance gets the ragdoll) and the import's rig JSON with the roles a
 * ragdoll needs (the body plan is made from them); p406 Phase 5: its `onDeath`'s slot one its graph
 * plays, its notify one its clip sets give that slot's clip, and one clip for a `SIMULATED`
 * ragdoll. Errors only.
 * @internal
 */
export const getCharacterRagdollProblems = (
  reg: Pick<Registries, 'animGraphs' | 'clipSets' | 'importedAssets' | 'rigs' | 'rigsByImport'>,
  { ragdoll, animation, visual }: Pick<CharacterFields, 'ragdoll' | 'animation' | 'visual'>,
  where = ''
): string[] => {
  if (!ragdoll) return [];
  if (!animation) {
    return [
      `${where}ragdoll: needs the character's animation (the ragdoll is its visual's animated instance's)`,
    ];
  }
  const death = getRagdollDeathProblems(reg, ragdoll, animation, where);
  // A visual that isn't an import: the animation's error says so
  const importId = 'mesh' in visual && reg.importedAssets[visual.mesh] ? visual.mesh : undefined;
  if (importId === undefined) return death;
  const rigId = reg.rigsByImport[importId];
  return [
    ...getCharacterRagdollRigErrors(importId, rigId ? reg.rigs[rigId] : undefined).map(
      (error) => `${where}${error}`
    ),
    ...death,
  ];
};

/** A character's graph's IK modifiers against its visual's import (p401): a bone by name its
 * manifest lacks (checked only with the run's manifest), a `CHAIN_IK`'s tip socket its rig lacks
 * (errors), a `HAND_IK`'s (warnings: that hand is off) */
const getIkBoneProblems = (
  reg: Pick<Registries, 'importedAssets' | 'rigs' | 'rigsByImport'>,
  graph: SceneAnimGraphDef,
  importId: string,
  where: string
) => {
  const errors: string[] = [];
  const warnings: string[] = [];
  const { bones, sockets, handSockets } = getAnimGraphModifierBones(graph);
  const manifest = reg.importedAssets[importId]?.__animation;
  if (manifest) {
    const names = new Set(manifest.nodes.map((node) => node.name));
    const missing = bones.filter((bone) => !names.has(bone));
    if (missing.length) {
      errors.push(
        `${where}animation: "${importId}" has no bone ${missing.map((bone) => `"${bone}"`).join(', ')}, which the graph's IK modifiers name`
      );
    }
  }
  const rigId = reg.rigsByImport[importId];
  const rigSockets = rigId ? reg.rigs[rigId].sockets ?? {} : {};
  const lackingOf = (names: string[]) => names.filter((socket) => !(socket in rigSockets));
  const describe = (lacking: string[]) =>
    `${where}animation: ${rigId ? `the rig "${rigId}"` : `"${importId}" has no *.rig.json, so it`} has no socket ${lacking.map((socket) => `"${socket}"`).join(', ')}`;
  const lacking = lackingOf(sockets);
  if (lacking.length) {
    errors.push(
      `${describe(lacking)}, which a CHAIN_IK's, a SPRING_CHAIN's or a JIGGLE's tip names`
    );
  }
  const handLacking = lackingOf(handSockets);
  if (handLacking.length) {
    warnings.push(`${describe(handLacking)}, which a HAND_IK's tip names (that HAND_IK is off)`);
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
const toSceneData = <
  T extends { __sourcePath?: string; name?: string; description?: string; __layout?: unknown },
>(
  ctx: GatherContext,
  asset: T
): T => {
  if (!ctx.isProduction) return asset;
  // p387 N13: a graph's `__layout` is the animation editor's machine view's
  const { __sourcePath, name, description, __layout, ...rest } = asset;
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
  // p406 Phase 4 (H9): a ragdoll's body plan is made from its import's rig, listed or not
  for (const def of (scene.characters ?? []) as unknown as SceneCharacterDef[]) {
    if (!def.ragdoll || !('mesh' in def.visual)) continue;
    const rigId = reg.rigsByImport[def.visual.mesh];
    if (rigId && !rigIds.includes(rigId)) rigIds.push(rigId);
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
 * `importedAssets`, and, when one of its graphs names a Bone mask role or has a pose modifier (an
 * IK one's rig gives its limits and tip sockets) or one of its sets' notifies a bone by role,
 * `rigs`: the ids of the rig of each import the scene
 * then lists; otherwise only the rigs with sockets (p386 U11: `attachToBone`'s `socket` reads
 * them), and either way the rig of each character with a `ragdoll` (its body plan's roles), since the data is in the first download, and a graph without a role reads none (a code
 * graph's role masks in a scene without one take their `roles` from the code).
 */
export const resolveSceneAnimation = (run: SceneRun) => {
  const graphs = resolveGraphs(run);
  const sets = resolveClipSets(run);
  const needsRigs =
    graphs.some((graph) => getAnimGraphRoles(graph).length || hasIkModifier(graph)) ||
    sets.some((set) => getClipSetNotifyRoles(set).length);
  resolveRigs(run, !needsRigs);
};
