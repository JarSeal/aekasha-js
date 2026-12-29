// p383 Phase 5 (section 1)
/**
 * The animation editor's graph sandbox, its data, pure over the development data: the graph a model
 * starts with (its character's), the clip sets that fit its rig, what a pick of both resolves to
 * (the definitions, the drafts of the metadata editor laid over the sets, the imports their clips
 * are in), and the saved picks.
 */
import type { SandboxTargets } from './_dbg__SandboxTargets';
import { isPlainObject, pickString } from '../../../../debug/editors/_dbg__EditorUIState';
import type { AnimGraphDef, ClipDef, ClipSetDef } from '../../graph/AnimGraphTypes';
import type { NamedClipSet } from '../../graph/ClipSets';
import { type AnimationEditorData, getClipGroups } from './_dbg__AnimationEditorAssets';
import type { BodyControls } from './_dbg__BodyControls';
import type { ClipDrafts } from './_dbg__ClipDraft';
import type { FactValues } from './_dbg__SandboxFacts';
import { applyClipSetDrafts } from './_dbg__ClipSetSave';

/** A model's graph and its clip sets' ids, in priority order: the last over the others. */
export type SandboxSetup = { graph: string; clipSets: string[] };

/** The sandbox's saved state. */
export type SandboxState = {
  /** The model runs its graph, else it shows its clip */
  isOn: boolean;
  /** × the animation clock's advance, as the transport's */
  speed: number;
  /** A model's graph and clip sets by its id, when they aren't its character's */
  models: Record<string, SandboxSetup>;
  /** What moves the graph's character */
  body: BodyControls;
  /** The Facts the game would set, by graph, those not at their default */
  facts: Record<string, FactValues>;
  /** The IK targets held on the stage, by graph */
  targets: SandboxTargets;
};

const listDefs = (set: ClipSetDef): ClipDef[] =>
  Object.values(set.clips).flatMap((slot) =>
    typeof slot === 'object' && 'variants' in slot ? slot.variants.map(({ clip }) => clip) : [slot]
  );

/** The imports a clip set's clips are in (a bare name in a set without an `importId`: the model's
 * own). */
export const getClipSetImports = (set: ClipSetDef, modelId: string): string[] => {
  const imports = new Set<string>();
  for (const def of listDefs(set)) {
    const ref = typeof def === 'object' && 'clip' in def ? def.clip : def;
    imports.add(typeof ref === 'string' ? set.importId ?? modelId : ref.importId);
  }
  return [...imports];
};

/** The ids of the clip sets a model can play: every clip in an import whose clips it lists. */
export const getFittingClipSets = (data: AnimationEditorData, modelId: string): string[] => {
  const imports = new Set(getClipGroups(data, modelId).map(({ importId }) => importId));
  return Object.entries(data.clipSets ?? {})
    .filter(([, set]) => getClipSetImports(set, modelId).every((id) => imports.has(id)))
    .map(([id]) => id);
};

/**
 * The graph and clip sets a model starts with: those of the first character asset it's the visual
 * of, else of the first whose clip sets fit its rig (a model no character has), null without one.
 * @returns them with the character's id
 */
export const getDefaultSetup = (
  data: AnimationEditorData,
  modelId: string
): (SandboxSetup & { characterId: string }) | null => {
  const fitting = new Set(getFittingClipSets(data, modelId));
  const candidates = Object.entries(data.characters ?? {}).flatMap(([characterId, character]) => {
    const { animation, visual } = character;
    const clipSets = animation?.clipSets ?? [];
    const isRunnable =
      animation && data.animGraphs?.[animation.graph] && clipSets.every((id) => fitting.has(id));
    return isRunnable
      ? [{ characterId, graph: animation.graph, clipSets, isOwn: visual?.mesh === modelId }]
      : [];
  });
  const found =
    candidates.find(({ isOwn }) => isOwn) ?? candidates.find(({ clipSets }) => clipSets.length);
  if (!found) return null;
  return { characterId: found.characterId, graph: found.graph, clipSets: [...found.clipSets] };
};

export const isSameSetup = (a: SandboxSetup, b: SandboxSetup | null) =>
  a.graph === b?.graph && a.clipSets.join('\n') === b.clipSets.join('\n');

/** A clip set's definition with its clips' drafted metadata laid over it, as its save would write
 * it: a new object for a drafted set, the data's for another. */
export const getDraftedClipSet = (
  set: ClipSetDef,
  drafts: ClipDrafts[string] | undefined
): ClipSetDef =>
  drafts
    ? (applyClipSetDrafts(set as Record<string, unknown>, drafts).json as unknown as ClipSetDef)
    : set;

/** What a setup runs with. */
export type ResolvedSetup = {
  graph: AnimGraphDef;
  clipSets: NamedClipSet[];
  /** The imports the sets' clips are in, to load first */
  importIds: string[];
};

/** A setup's definitions with the drafts over them, or what the project's data lacks. */
export const resolveSetup = (
  data: AnimationEditorData,
  modelId: string,
  setup: SandboxSetup,
  drafts: ClipDrafts
): ResolvedSetup | string => {
  const graph = data.animGraphs?.[setup.graph];
  if (!graph) return `no animation graph "${setup.graph}" in the project's data`;
  const missing = setup.clipSets.find((id) => !data.clipSets?.[id]);
  if (missing !== undefined) return `no clip set "${missing}" in the project's data`;
  const clipSets = setup.clipSets.map((name) => ({
    name,
    set: getDraftedClipSet(data.clipSets![name], drafts[name]),
  }));
  return {
    graph,
    clipSets,
    importIds: [...new Set(clipSets.flatMap(({ set }) => getClipSetImports(set, modelId)))],
  };
};

/** The saved setups by model, each value checked. */
export const parseSetups = (value: unknown): SandboxState['models'] => {
  const models: SandboxState['models'] = {};
  for (const [modelId, saved] of Object.entries(isPlainObject(value) ? value : {})) {
    if (!isPlainObject(saved)) continue;
    const graph = pickString(saved.graph);
    const clipSets = Array.isArray(saved.clipSets) ? saved.clipSets.map(pickString) : null;
    if (!graph || !clipSets?.every((id) => id)) continue;
    models[modelId] = { graph, clipSets: [...new Set(clipSets as string[])] };
  }
  return models;
};
