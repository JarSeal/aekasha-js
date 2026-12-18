// p383 Phase 5 (sections 1-6)
/**
 * The animation editor's graph sandbox: the shown model on an animation graph of the project's, with
 * its clip sets in order (`_dbg__SandboxData.ts`), run on the evaluator's own advance at the
 * transport's speed (V6: a graph can't be scrubbed).
 *
 * - Its clip sets' metadata is in a registry of its own (V8), the metadata editor's drafts laid over
 *   it, so what's edited is what runs, and the suspended scene's registry stays as it was. A draft
 *   changed while it runs (an edit, an undo, a redo; a set's slots and clips too) reaches the
 *   playing clips in place (`refreshDrafts`: the runtime's `setClipSet`, each AnimState at its
 *   phase): no AnimState restarts.
 * - Its variants are drawn from a stream of its own (`anim:animationEditor`), so the scene's streams
 *   don't move.
 * - Another graph, or other clip sets, start it again from its entry AnimStates.
 * - It runs on a stub character (`_dbg__BodyMotion.ts`), the fields and keys of
 *   `_dbg__BodyControls.ts` moving its body before each evaluation, so the character's Facts fill as
 *   in a game. The model goes with the body, since the drift, the distance matches and the foot
 *   locks read where the root is: a treadmill only by the camera that follows.
 * - The Facts no character fills are the Graph tab's (`_dbg__SandboxFacts.ts`): set as the graph
 *   starts, and at each change.
 * - One AnimState can play alone in the graph's place (`_dbg__AnimationEditorSolo.ts`): a small graph
 *   of its own, without a body.
 * - The link's instance is opened at its moment (`_dbg__InstanceMoment.ts`): the graph starts there,
 *   held until it plays on, its body going as the instance's went.
 */
import { getImportedAsset } from '../../../../kernel/assets/import/ImportRegistry';
import { lwarn } from '../../../../utils/Logger';
import type { AnimationData } from '../../AnimationTypes';
import { writeClipNotifyList } from '../../AnimationNotifies';
import { setAnimationFact } from '../../graph/AnimGraphApi';
import { ANIM_MODIFIER, getAnimGraphRuntime } from '../../graph/AnimGraphSeam';
import {
  createClipMetadata,
  type PlaybackBuild,
  registerClipSetMetadata,
  resolveClipSlots,
  writePlaybackMetadata,
} from '../../graph/ClipSets';
import { type AnimationEditorData, getModelRig } from './_dbg__AnimationEditorAssets';
import type { AnimationPreview } from './_dbg__AnimationEditorPreview';
import { createSandboxSolo, type SandboxSolo } from './_dbg__AnimationEditorSolo';
import { createBodyInput, getSandboxBody, type SandboxBody } from './_dbg__BodyControls';
import {
  type BodyInput,
  type BodyMotion,
  type BodyPlace,
  createBodyMotion,
} from './_dbg__BodyMotion';
import type { AnimGraphDef, ClipSetDef } from '../../graph/AnimGraphTypes';
import type { ClipDrafts } from './_dbg__ClipDraft';
import {
  getDefaultSetup,
  getClipSetImports,
  getDraftedClipSet,
  getFittingClipSets,
  isSameSetup,
  type ResolvedSetup,
  resolveSetup,
  type SandboxSetup,
  type SandboxState,
} from './_dbg__SandboxData';
import { type FactValues, getFactValue, listGameFacts, withFactValues } from './_dbg__SandboxFacts';
import { getMomentBody, holdInstanceMoment, type InstanceMoment } from './_dbg__InstanceMoment';
import { DEFAULT_FRAME_RATE } from './_dbg__Transport';

/** The sandbox's instance, as its variants' stream names it */
const INSTANCE_ID = 'animationEditor';

export type EditorSandboxDeps = {
  getPreview: () => Pick<
    AnimationPreview,
    'showGraphAsync' | 'loadImportsAsync' | 'getInstance' | 'update' | 'getShownModel' | 'world'
  > | null;
  getData: () => AnimationEditorData;
  getModelId: () => string | null;
  /** The saved state, edited in place */
  getState: () => SandboxState;
  getDrafts: () => ClipDrafts;
  /** Its status changed: a load began or ended */
  onStatusChange: () => void;
  /** Writes what moves the body in this frame */
  writeInput: (input: BodyInput, body: SandboxBody) => void;
  /** Puts the model where its body is (every frame); null: no body has it any more */
  placeBody: (place: BodyPlace | null) => void;
};

export type EditorSandbox = {
  /** Whether the shown model runs a graph rather than its clip: the sandbox is on and the model has
   * a graph */
  isActive: () => boolean;
  /** Whether a graph drives the model now */
  isRunning: () => boolean;
  /** The shown model's graph and clip sets: as picked, else its default ones; null without any */
  getSetup: () => SandboxSetup | null;
  /** What the model starts with, and the character it's from */
  getDefault: () => ReturnType<typeof getDefaultSetup>;
  /** Changes the model's graph or clip sets (null: its default ones again) in the state */
  setSetup: (changes: Partial<SandboxSetup> | null) => void;
  /** The clip sets that fit the model and aren't in its setup */
  getAddableClipSets: () => string[];
  /** Runs the model's graph from its entry AnimStates (its clips' imports loaded first)
   * @returns whether it runs; false with the problem in `getProblem`, or overtaken */
  startAsync: () => Promise<boolean>;
  isLoading: () => boolean;
  /** Why the graph doesn't run, null when it does or wasn't started */
  getProblem: () => string | null;
  /** What the clip sets disagree on and the sync groups can't map */
  getWarnings: () => readonly string[];
  /** Gives the running graph a clip set as edited (its slots, their clips and its clips'
   * metadata), its drafts changed: its clips swapped in place, no AnimState restarted, a library
   * its new clips are in loaded first. */
  refreshDrafts: (setId: string) => void;
  /** Moves the paused graph on by frames at its next update */
  step: (frames: number) => void;
  /** Poses the model, its body and the graph `delta` seconds on (or the frames stepped) */
  update: (delta: number) => void;
  /** The body the model's graph runs on, or would: its size, speeds and character */
  getBody: () => SandboxBody | null;
  /** The running graph's body, null without one */
  getMotion: () => BodyMotion | null;
  /** The model's graph's definition, running or not, null without one */
  getGraphDef: () => AnimGraphDef | null;
  /** The Facts set of the model's graph, undefined with each at its default */
  getFacts: () => FactValues | undefined;
  /** Sets Facts of the model's graph in the state (null: each at its default again), and the
   * running graph's */
  setFacts: (changes: FactValues | null) => void;
  /** Sets a `TRIGGER` Fact of the running graph for its next evaluation */
  setTrigger: (name: string) => void;
  /** One AnimState in the graph's place; a pick or a switch of it starts the graph again */
  solo: SandboxSolo;
  /** Where the next start of its graph begins, held until it plays; null for its entry AnimStates */
  setStartMoment: (moment: InstanceMoment | null) => void;
  /** Whether the graph is held where an instance's was */
  isHeld: () => boolean;
  /** The clip the running graph plays a slot with (its first variant), null without it */
  getClipName: (slot: string) => string | null;
};

/** A slot's clip's length in seconds as the clip sets fill it, 0 for one they don't */
const getSlotDuration = (
  { importedAssets }: AnimationEditorData,
  modelId: string,
  clipSets: ResolvedSetup['clipSets'],
  slot: string
) => {
  const slots = resolveClipSlots([slot], undefined, clipSets, modelId);
  const clip = typeof slots === 'string' ? undefined : slots[0][0];
  const clips = clip && importedAssets?.[clip.importId]?.__animation?.clips;
  return clips?.find(({ name }) => name === clip?.name)?.duration ?? 0;
};

/** A place in a graph's playback cache (`AnimGraphRuntime.ts`' `getLayerVariants`: the layer, the
 * AnimState, the clip's position): its AnimState's sync group, null for a reference's or none */
const getPlaceGroup = ({ graph }: NonNullable<AnimationData['graph']>, place: string) => {
  const [layer, state, position] = place.split('/').map(Number);
  if (Number.isNaN(position ?? NaN)) return null;
  const group = graph.layers[layer].states[state].syncGroup;
  return group >= 0 ? graph.syncGroups[group] : null;
};

/**
 * Registers a running graph's clip sets in its own registry again, as they're now, and gives each
 * of its playbacks its clip's metadata where it plays.
 * @returns what the sync groups can't map
 */
export const refreshGraphMetadata = (data: AnimationData): string[] => {
  const instance = data.graph;
  if (!instance) return [];
  const { metadata, modifiers, clipSets, inPlace, roles, playbackCache } = instance;
  // In place: the playbacks hold the lists
  for (const list of metadata.notifies?.values() ?? []) writeClipNotifyList(list, []);
  metadata.clips.clear();
  metadata.sets.clear();
  registerClipSetMetadata(clipSets, data.importId, metadata);
  const usesContacts = modifiers.some(
    ({ modifier: { type } }) => type === ANIM_MODIFIER.FOOT_LOCK || type === ANIM_MODIFIER.FOOT_IK
  );
  const build: PlaybackBuild = {
    cache: playbackCache,
    inPlace,
    contactRig: usesContacts ? { rig: data.rig, roles } : null,
    metadata,
    problems: new Set(),
    warnings: new Set(),
  };
  for (const [key, playback] of playbackCache) {
    const group = getPlaceGroup(instance, key.slice(0, key.indexOf('\n')));
    writePlaybackMetadata(playback, build, group);
  }
  return [...build.warnings];
};

/** Creates the graph sandbox (see the file comment). */
export const createEditorSandbox = (deps: EditorSandboxDeps): EditorSandbox => {
  let startToken = 0;
  let isLoading = false;
  let problem: string | null = null;
  let conflicts: string[] = [];
  let syncWarnings: string[] = [];
  let pendingFrames = 0;
  /** Why a clip set's last edit didn't reach the running graph, null when it did */
  let swapProblem: string | null = null;
  /** The newest clip set edit's swap: one whose library load another overtook is dropped */
  let swapToken = 0;
  let body: { data: SandboxBody; motion: BodyMotion } | null = null;
  let startMoment: InstanceMoment | null = null;
  /** Lets the held graph play on */
  let release: (() => void) | null = null;
  const input = createBodyInput();

  const getInstance = () => deps.getPreview()?.getInstance() ?? null;
  const isRunning = () => Boolean(getInstance()?.graph);

  const getDefault = () => {
    const modelId = deps.getModelId();
    return modelId ? getDefaultSetup(deps.getData(), modelId) : null;
  };
  const getSetup = (): SandboxSetup | null => {
    const picked = deps.getState().models[deps.getModelId() ?? ''];
    if (picked) return picked;
    const found = getDefault();
    return found && { graph: found.graph, clipSets: found.clipSets };
  };

  const getBody = () => {
    const modelId = deps.getModelId();
    const setup = getSetup();
    if (!modelId || !setup) return null;
    const { characterId } = getDefault() ?? {};
    const restHeight = getInstance()?.restHeight ?? 0;
    return getSandboxBody(deps.getData(), modelId, setup.graph, characterId, restHeight);
  };
  const getGraphDef = () => deps.getData().animGraphs?.[getSetup()?.graph ?? ''] ?? null;
  const getFacts = (): FactValues | undefined => deps.getState().facts[getSetup()?.graph ?? ''];

  const writeFact = (name: string, value: FactValues[string]) => {
    const preview = deps.getPreview();
    const entityId = preview?.getShownModel()?.entityId;
    if (preview && entityId !== undefined && isRunning())
      setAnimationFact(entityId, name, value, preview.world);
  };
  /** Gives the running graph every Fact its character doesn't fill */
  const writeFacts = () => {
    const graph = getGraphDef();
    for (const fact of graph ? listGameFacts(graph) : [])
      if (fact.def.type !== 'TRIGGER') writeFact(fact.name, getFactValue(fact, getFacts()));
  };

  const solo = createSandboxSolo({ getGraphDef, getInstance, writeFact });

  const endBody = () => {
    body = release = null;
    deps.placeBody(null);
  };

  /** Moves the body, then evaluates the graph on it */
  const advance = (delta: number) => {
    if (body) {
      deps.writeInput(input, body.data);
      body.motion.update(delta, input);
      deps.placeBody(body.motion.place);
    }
    solo.beforeUpdate();
    deps.getPreview()?.update(delta);
    solo.afterUpdate();
  };

  const play = () => {
    release?.();
    release = null;
  };

  /** Puts the graph just started where an instance's was. The settle comes first: it makes the
   * drift, the mount and the modifiers the sandbox's own */
  const startAtMoment = (moment: InstanceMoment) => {
    const data = getInstance();
    if (!data || data.graph?.graph !== moment.graph) return;
    body?.motion.start(getMomentBody(moment));
    advance(0);
    release = holdInstanceMoment(data, moment);
  };

  // p387 Phase 2 (section 3)
  /** Puts a clip set as edited (its document draft, its clips' metadata drafts over it) on the
   * running graph under its name: the slots changed swap their clips in place, each AnimState at
   * its phase (the runtime's `setClipSet`), then every playback gets its clip's metadata again. A
   * change the graph refuses (a slot it needs gone, a clip not found) leaves it as it was, said in
   * the warnings. */
  const swapClipSet = (data: AnimationData, setId: string, set: ClipSetDef) => {
    const runtime = getAnimGraphRuntime();
    const problem = runtime ? runtime.setClipSet(data, setId, set, 0) : 'no graph runtime';
    swapProblem = problem && `${setId}'s edit doesn't reach the running graph: ${problem}`;
    if (!problem) {
      conflicts = [];
      syncWarnings = refreshGraphMetadata(data);
    }
    deps.onStatusChange();
  };

  const end = (reason: string | null) => {
    problem = reason;
    isLoading = false;
    deps.onStatusChange();
  };

  return {
    isActive: () => deps.getState().isOn && Boolean(getSetup()?.graph),
    isRunning,
    getSetup,
    getDefault,
    setSetup: (changes) => {
      const modelId = deps.getModelId();
      if (!modelId) return;
      const { models } = deps.getState();
      const next = changes && { graph: '', clipSets: [], ...getSetup(), ...changes };
      if (!next || isSameSetup(next, getDefault())) delete models[modelId];
      else models[modelId] = next;
    },
    getAddableClipSets: () => {
      const modelId = deps.getModelId();
      const used = getSetup()?.clipSets ?? [];
      const fitting = modelId ? getFittingClipSets(deps.getData(), modelId) : [];
      return fitting.filter((id) => !used.includes(id));
    },
    startAsync: async () => {
      const token = ++startToken;
      const moment = startMoment;
      const preview = deps.getPreview();
      const modelId = deps.getModelId();
      const setup = getSetup();
      pendingFrames = 0;
      conflicts = [];
      syncWarnings = [];
      swapProblem = null;
      if (!preview || !modelId || !setup) return false;
      isLoading = true;
      problem = null;
      deps.onStatusChange();
      const resolve = () => {
        const resolved = resolveSetup(deps.getData(), modelId, setup, deps.getDrafts());
        if (typeof resolved === 'string') throw new Error(resolved);
        return resolved;
      };
      try {
        const isShown = await preview.showGraphAsync({
          importIds: resolve().importIds,
          // Again once they're loaded: the drafts may have changed meanwhile
          getAttach: () => {
            const { graph, clipSets } = resolve();
            const project = deps.getData();
            const opts = {
              id: INSTANCE_ID,
              clipSets: Object.fromEntries(clipSets.map(({ name, set }) => [name, set])),
              roles: getModelRig(project, modelId)?.roles,
              metadata: createClipMetadata((message) => conflicts.push(message)),
            };
            if (solo.isAlone()) {
              const getDuration = (slot: string) =>
                getSlotDuration(project, modelId, clipSets, slot);
              return { graph: solo.createGraph(graph, getDuration), opts };
            }
            const data = getBody()!;
            const motion = createBodyMotion(INSTANCE_ID, data.config, data.jumpSpeed);
            body = { data, motion };
            return { graph, opts: { ...opts, character: motion.character, mount: data.mount } };
          },
          onEnd: endBody,
        });
        if (token !== startToken) return false;
        // Before its first evaluation, which settles it
        writeFacts();
        if (isShown && moment) startAtMoment(moment);
        end(null);
        return isShown;
      } catch (error) {
        if (!isRunning()) endBody();
        if (token !== startToken) return false;
        end(error instanceof Error ? error.message : String(error));
        lwarn(`The graph "${setup.graph}" doesn't run (the animation editor): ${problem}`);
        // At rest, whatever the failed load left
        void preview.showGraphAsync(null);
        return false;
      }
    },
    isLoading: () => isLoading,
    getProblem: () => problem,
    getWarnings: () => [...(swapProblem ? [swapProblem] : []), ...conflicts, ...syncWarnings],
    refreshDrafts: (setId) => {
      const data = getInstance();
      const set = deps.getData().clipSets?.[setId];
      if (!data?.graph?.clipSets.some(({ name }) => name === setId) || !set) return;
      const drafted = getDraftedClipSet(set, deps.getDrafts()[setId]);
      const token = ++swapToken;
      const missing = getClipSetImports(drafted, data.importId).filter(
        (importId) => importId !== data.importId && !getImportedAsset(importId)
      );
      if (!missing.length) {
        swapClipSet(data, setId, drafted);
        return;
      }
      // Its new clips' library first: the graph plays the set as it was meanwhile
      void deps
        .getPreview()
        ?.loadImportsAsync(missing)
        .then((isSame) => {
          if (isSame && token === swapToken && getInstance() === data && data.graph) {
            swapClipSet(data, setId, getDraftedClipSet(set, deps.getDrafts()[setId]));
          }
        })
        .catch((error: unknown) => {
          if (token !== swapToken) return;
          swapProblem = `${setId}: ${error instanceof Error ? error.message : String(error)}`;
          deps.onStatusChange();
        });
    },
    step: (frames) => {
      pendingFrames += Math.max(0, frames);
    },
    update: (delta) => {
      if (delta > 0 || pendingFrames > 0) play();
      // A frame each, as it would play: one long step would jump the fades
      for (; pendingFrames > 0; pendingFrames--) advance(1 / DEFAULT_FRAME_RATE);
      advance(delta);
    },
    getBody,
    getMotion: () => body?.motion ?? null,
    getGraphDef,
    getFacts,
    setFacts: (changes) => {
      const graph = getGraphDef();
      const id = getSetup()?.graph;
      if (!graph || !id) return;
      const { facts } = deps.getState();
      const next = changes && withFactValues(graph, facts[id], changes);
      if (next) facts[id] = next;
      else delete facts[id];
      writeFacts();
      solo.onFactsChange();
    },
    setTrigger: (name) => writeFact(name, true),
    solo,
    setStartMoment: (moment) => (startMoment = moment),
    isHeld: () => release !== null,
    getClipName: (slot) => {
      const instance = getInstance()?.graph;
      return instance?.slots[instance.graph.slots.indexOf(slot)]?.[0]?.name ?? null;
    },
  };
};
