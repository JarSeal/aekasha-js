// Clip sets (p384 Phase 3, G16), the graph runtime's part: a graph's clip slots resolved through an
// instance's clip sets (by name, the later over the earlier) and its plain `clips`, each slot a
// list of variants; a playback per AnimState, clip position and variant, cached per instance so a
// set swapped back finds its playbacks again; the draw of a variant from the instance's seeded
// stream; and the clips' metadata. A clip's sync markers, notifies and speed are the clip's (p380 D5): the
// first set naming them registers them (the notifies through `registerClipNotifies`, the markers
// here, read by the sync groups), a later set giving the same clip others is warned and ignored.
// Per scene (p379 Phase 4): what a scene's sets registered is forgotten at its exit (the
// notifies they gave unregistered), so the next scene's sets register theirs, whichever scene
// came first.
import {
  getClipNotifyList,
  registerClipNotifies,
  unregisterClipNotifies,
} from '../AnimationNotifies';
import { PLAYBACK } from '../AnimationPlayer';
import { getAnimationRuntime, setAnimationSceneExit } from '../AnimationSystem';
import type { AnimationClipRef, AnimationLoop, ClipPlayback } from '../AnimationTypes';
import { readClipDuration } from '../ClipFormat';
import { getClipRootMotion } from '../RootMotion';
import { getRandomStream } from '../../../utils/RandomStreams';
import { lwarn } from '../../../utils/Logger';
import { getCurrentSceneId, getLoadingSceneId } from '../../../kernel/scene/Scene';
import type { CompiledAnimLayer, CompiledSyncGroup } from './AnimGraphCompile';
import type { ClipDef, ClipMarker, ClipSetDef, ClipSlotDef } from './AnimGraphTypes';
import { createSyncMap } from './SyncMarkers';

const PLAYBACK_SLOTS = PLAYBACK.DURATION + 1;

/**
 * A clip set of an instance, by its name there.
 * @internal
 */
export type NamedClipSet = { readonly name: string; readonly set: ClipSetDef };

/**
 * A slot's clip as resolved: its import, name and weight among the slot's variants.
 * @internal
 */
export type ResolvedClip = {
  readonly importId: string;
  readonly name: string;
  readonly weight: number;
};

/**
 * A slot's variants as resolved (one for a slot without variants).
 * @internal
 */
export type ResolvedSlot = readonly ResolvedClip[];

/**
 * An instance's playbacks by AnimState position and clip (a swap back finds them again).
 * @internal
 */
export type PlaybackCache = Map<string, ClipPlayback>;

/**
 * What an instance's playbacks are made with: its cache, whether its clips play in place, and
 * the problems (refusing the change) and warnings the clips give.
 * @internal
 */
export type PlaybackBuild = {
  readonly cache: PlaybackCache;
  readonly inPlace: boolean;
  readonly problems: Set<string>;
  readonly warnings: Set<string>;
};

/** A clip's markers, notifies and speed as the first set gave them, by `importId\nname`: the
 * scene they were registered in (null before any) and whether that set gave notifies */
const clipMetadata = new Map<
  string,
  {
    readonly signature: string;
    readonly markers: readonly ClipMarker[] | null;
    readonly speed: number | null;
    readonly sceneId: string | null;
    readonly hasNotifies: boolean;
  }
>();
/** The sets whose metadata is registered, with the imports their bare clip names were read in */
let registeredSets = new WeakMap<ClipSetDef, Set<string>>();
/** The sets registered, with the scene each was registered in, to forget at its exit */
const sceneSets: { readonly set: ClipSetDef; readonly sceneId: string | null }[] = [];

/** Forgets what the exiting scene's sets registered (a failed load's too): its clips' markers and
 * metadata, the notifies its sets gave unregistered */
const forgetSceneClipSetMetadata = (prevSceneId: string | undefined) => {
  const sceneId = prevSceneId ?? null;
  for (const [key, known] of clipMetadata) {
    if (known.sceneId !== sceneId) continue;
    clipMetadata.delete(key);
    if (!known.hasNotifies) continue;
    const at = key.indexOf('\n');
    unregisterClipNotifies({ importId: key.slice(0, at), name: key.slice(at + 1) });
  }
  for (let k = sceneSets.length - 1; k >= 0; k--) {
    if (sceneSets[k].sceneId !== sceneId) continue;
    registeredSets.delete(sceneSets[k].set);
    sceneSets.splice(k, 1);
  }
};

const clipKey = (importId: string, name: string) => `${importId}\n${name}`;

const isClipObject = (def: ClipDef): def is Exclude<ClipDef, AnimationClipRef> =>
  typeof def === 'object' && 'clip' in def;

const readRef = (ref: AnimationClipRef, ownImportId: string) =>
  typeof ref === 'string'
    ? { importId: ownImportId, name: ref }
    : { importId: ref.importId, name: ref.name };

const readClip = (def: ClipDef, ownImportId: string) =>
  readRef(isClipObject(def) ? def.clip : def, ownImportId);

/** Where a set's bare clip names are: its `importId`, else the instance's own import */
const getSetImportId = (set: ClipSetDef, ownImportId: string) => set.importId ?? ownImportId;

const listClips = (def: ClipSlotDef): readonly { clip: ClipDef; weight?: number }[] =>
  typeof def === 'object' && 'variants' in def ? def.variants : [{ clip: def }];

/**
 * Each of a graph's clip slots resolved: through the sets from the last to the first, then
 * `clips`.
 * @internal
 * @returns the slots' variants by the graph's slot index, or what's wrong (a slot no set or clip
 * fills, a slot with no variant or one weighted 0 or less)
 */
export const resolveClipSlots = (
  slots: readonly string[],
  clips: Readonly<Record<string, AnimationClipRef>> | undefined,
  sets: readonly NamedClipSet[],
  ownImportId: string
): ResolvedSlot[] | string => {
  const missing: string[] = [];
  const problems: string[] = [];
  const resolved = slots.map((slot): ResolvedSlot => {
    let def: ClipSlotDef | undefined;
    let importId = ownImportId;
    for (let k = sets.length - 1; k >= 0 && def === undefined; k--) {
      def = sets[k].set.clips[slot];
      if (def !== undefined) importId = getSetImportId(sets[k].set, ownImportId);
    }
    def ??= clips?.[slot];
    if (def === undefined) {
      missing.push(slot);
      return [];
    }
    const variants = listClips(def);
    if (!variants.length) problems.push(`the slot ${slot} has no variant`);
    return variants.map(({ clip, weight = 1 }) => {
      if (!(weight > 0)) problems.push(`a variant of the slot ${slot} is weighted ${weight}`);
      return { ...readClip(clip, importId), weight };
    });
  });
  if (missing.length) problems.unshift(`no clip for the slot(s) ${missing.join(', ')}`);
  return problems.length ? problems.join('; ') : resolved;
};

/**
 * Whether two resolutions of a slot are the same clips and weights.
 * @internal
 */
export const isSameSlot = (a: ResolvedSlot, b: ResolvedSlot) =>
  a.length === b.length &&
  a.every(
    (clip, i) =>
      clip.importId === b[i].importId && clip.name === b[i].name && clip.weight === b[i].weight
  );

/**
 * Registers the markers and notifies of the sets' clips, each set once: a clip's first, a
 * different later one warned and ignored. Kept until the exit of the scene they were registered
 * in (the loading scene's while one loads, else the current one's), which unregisters the
 * notifies they gave.
 * @internal
 */
export const registerClipSetMetadata = (sets: readonly NamedClipSet[], ownImportId: string) => {
  setAnimationSceneExit(forgetSceneClipSetMetadata);
  const sceneId = getLoadingSceneId() ?? getCurrentSceneId();
  for (const { name: setName, set } of sets) {
    const setImportId = getSetImportId(set, ownImportId);
    let imports = registeredSets.get(set);
    if (imports?.has(setImportId)) continue;
    if (!imports) {
      registeredSets.set(set, (imports = new Set()));
      sceneSets.push({ set, sceneId });
    }
    imports.add(setImportId);
    for (const slotDef of Object.values(set.clips)) {
      for (const { clip } of listClips(slotDef)) {
        if (!isClipObject(clip) || (!clip.markers && !clip.notifies && clip.speed === undefined)) {
          continue;
        }
        const { importId, name } = readClip(clip, setImportId);
        const key = clipKey(importId, name);
        const signature = JSON.stringify([
          clip.markers ?? null,
          clip.notifies ?? null,
          clip.speed ?? null,
        ]);
        const known = clipMetadata.get(key);
        if (known) {
          if (known.signature !== signature) {
            lwarn(
              `clip set "${setName}": the clip "${name}" of "${importId}" has other markers, notifies or speed in another set of this scene; the first set's are kept (a clip's are the clip's).`
            );
          }
          continue;
        }
        const markers = clip.markers ? [...clip.markers].sort((a, b) => a.time - b.time) : null;
        clipMetadata.set(key, {
          signature,
          markers,
          speed: clip.speed ?? null,
          sceneId,
          hasNotifies: !!clip.notifies,
        });
        if (clip.notifies) registerClipNotifies({ importId, name }, clip.notifies);
      }
    }
  }
};

/**
 * A clip's sync markers by time, from the first clip set that named them; null for none.
 * @internal
 */
export const getClipMarkers = (importId: string, name: string) =>
  clipMetadata.get(clipKey(importId, name))?.markers ?? null;

/**
 * A clip's speed (metres a second) from the first clip set that gave one; null for none.
 * @internal
 */
export const getClipSpeed = (importId: string, name: string) =>
  clipMetadata.get(clipKey(importId, name))?.speed ?? null;

/**
 * Forgets every clip's markers and which sets were registered (the tests').
 * @internal
 */
export const clearClipSetMetadata = () => {
  clipMetadata.clear();
  registeredSets = new WeakMap();
  sceneSets.length = 0;
};

/** A playback of a clip for an AnimState (not on the player), or why there's none */
const createGraphPlayback = (
  importId: string,
  name: string,
  loop: AnimationLoop,
  inPlace: boolean
): ClipPlayback | string => {
  const found = getAnimationRuntime()?.findClip(importId, name);
  if (!found) return `no clip "${name}" of "${importId}" (is the import loaded?)`;
  const values = new Float64Array(PLAYBACK_SLOTS);
  values[PLAYBACK.DURATION] = readClipDuration(found.clip.buffer);
  values[PLAYBACK.DIRECTION] = 1;
  values[PLAYBACK.SPEED] = 1;
  const rootMotion = getClipRootMotion(found.clip.buffer, found.animation.rig);
  return {
    importId,
    animation: found.animation,
    clip: found.clip,
    notifies: getClipNotifyList(importId, name),
    bound: null,
    loop,
    inPlace,
    stopping: false,
    ended: false,
    values,
    notifyBones: null,
    notifyBonesOf: null,
    rootMotion,
    rootSpeed: getClipSpeed(importId, name) ?? rootMotion.speed,
  };
};

/**
 * The playbacks of a slot's variants at a place of the instance (`place`: an AnimState's clip
 * position, or a layer's reference), from the cache or made (in a sync group, with its clip's
 * map: a clip whose markers make none warned); a clip not found adds its problem.
 * @internal
 */
export const getSlotPlaybacks = (
  build: PlaybackBuild,
  place: string,
  slot: ResolvedSlot,
  loop: AnimationLoop,
  group: CompiledSyncGroup | null
) => {
  const playbacks: ClipPlayback[] = [];
  for (const { importId, name } of slot) {
    const key = `${place}\n${clipKey(importId, name)}`;
    let playback = build.cache.get(key);
    if (!playback) {
      const made = createGraphPlayback(importId, name, loop, build.inPlace);
      if (typeof made === 'string') {
        build.problems.add(made);
        continue;
      }
      if (group) made.syncMap = getSyncMap(made, group, name, build.warnings);
      build.cache.set(key, (playback = made));
    }
    playbacks.push(playback);
  }
  return playbacks;
};

/** A playback's map for its sync group, or null (warned) */
const getSyncMap = (
  playback: ClipPlayback,
  group: CompiledSyncGroup,
  name: string,
  warnings: Set<string>
) => {
  const markers = getClipMarkers(playback.importId, name);
  const map = markers
    ? createSyncMap(
        markers,
        group.markers,
        playback.values[PLAYBACK.DURATION],
        playback.loop !== 'ONCE'
      )
    : 'it has no markers (a clip set gives them)';
  if (typeof map !== 'string') return map;
  warnings.add(
    `the clip "${name}" of "${playback.importId}" in the sync group "${group.name}": ${map}; it plays on its AnimState's phase as one cycle`
  );
  return null;
};

/**
 * A layer's playbacks per AnimState and clip position: each its slot's variants'.
 * @internal
 */
export const getLayerVariants = (
  build: PlaybackBuild,
  slots: readonly ResolvedSlot[],
  layer: CompiledAnimLayer,
  l: number,
  groups: readonly CompiledSyncGroup[]
) =>
  layer.states.map((state, s) =>
    Array.from(state.slots, (slot, i) =>
      getSlotPlaybacks(
        build,
        `${l}/${s}/${i}`,
        slots[slot],
        state.loop,
        state.syncGroup >= 0 ? groups[state.syncGroup] : null
      )
    )
  );

/**
 * One of a slot's variants drawn by weight from the stream named `streamName` (looked up at each
 * draw: a scene load replaces it).
 * @internal
 */
export const drawVariant = (slot: ResolvedSlot, streamName: string) => {
  let total = 0;
  for (let k = 0; k < slot.length; k++) total += slot[k].weight;
  let r = getRandomStream(streamName)() * total;
  for (let k = 0; k < slot.length; k++) {
    r -= slot[k].weight;
    if (r < 0) return k;
  }
  return slot.length - 1;
};
