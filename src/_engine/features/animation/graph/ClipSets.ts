// Clip sets (p384 Phase 3, G16), the graph runtime's part: a graph's clip slots resolved through an
// instance's clip sets (by name, the later over the earlier) and its plain `clips`, each slot a
// list of variants; a playback per AnimState, clip position and variant, cached per instance so a
// set swapped back finds its playbacks again; the draw of a variant from the instance's seeded
// stream; and the clips' metadata. A clip's sync markers, notifies, speed, contacts and hand IK
// curves (p404) are the clip's (p380 D5): the first set naming them registers them (the notifies
// through `registerClipNotifies`, the rest here: the markers read by the sync groups, the contacts
// by a `FOOT_LOCK`, resolved on the instance's rig when its playback is made, the curves by a
// `HAND_IK`), a later set giving the same clip others is warned and ignored.
// Per scene (p379 Phase 4): what a scene's sets registered is forgotten at its exit (the
// notifies they gave unregistered), so the next scene's sets register theirs, whichever scene
// came first.
// That registry is the page's; an attach may bring its own (`createClipMetadata`, p383 V8: the
// animation editor's sandbox, debug builds only), so its sets' metadata, edited or not, neither
// meets the current scene's nor leaks into it.
import {
  getClipNotifyList,
  unregisterClipNotifies,
  writeClipNotifyList,
  type ClipNotifyLists,
} from '../AnimationNotifies';
import { PLAYBACK } from '../AnimationPlayer';
import { getAnimationRuntime, setAnimationSceneExit } from '../AnimationSystem';
import type {
  AnimationClipRef,
  AnimationLoop,
  AnimationRig,
  ClipPlayback,
  PlaybackContacts,
  PlaybackIkCurves,
} from '../AnimationTypes';
import { readClipDuration } from '../ClipFormat';
import { getClipRootMotion } from '../RootMotion';
import { getRandomStream } from '../../../utils/RandomStreams';
import { lwarn } from '../../../utils/Logger';
import { getCurrentSceneId, getLoadingSceneId } from '../../../kernel/scene/Scene';
import type { CompiledAnimLayer, CompiledSyncGroup } from './AnimGraphCompile';
import type {
  BoneRoleMap,
  ClipContact,
  ClipIkCurve,
  ClipDef,
  ClipMarker,
  ClipSetDef,
  ClipSlotDef,
} from './AnimGraphTypes';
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
 * What an instance's playbacks are made with: its cache, whether its clips play in place, the rig
 * and role map their contacts resolve on (null: a graph without a `FOOT_LOCK` or `FOOT_IK`, no
 * contacts), the registry of their metadata, and the problems (refusing the change) and warnings
 * the clips give.
 * @internal
 */
export type PlaybackBuild = {
  readonly cache: PlaybackCache;
  readonly inPlace: boolean;
  readonly contactRig: {
    readonly rig: AnimationRig;
    readonly roles: BoneRoleMap | undefined;
  } | null;
  /** The curves' names the graph's `HAND_IK`s read (its `ikCurves`), null for none: no curves. */
  readonly ikCurves: readonly string[] | null;
  readonly metadata: ClipMetadataRegistry;
  readonly problems: Set<string>;
  readonly warnings: Set<string>;
};

/**
 * The clips' metadata the clip sets gave.
 * @internal
 */
export type ClipMetadataRegistry = {
  /** A clip's markers, notifies, speed, contacts and hand IK curves as the first set gave them, by
   * `importId\nname`: the scene they were registered in (null before any) and whether that set
   * gave notifies. */
  readonly clips: Map<
    string,
    {
      readonly signature: string;
      readonly markers: readonly ClipMarker[] | null;
      readonly speed: number | null;
      readonly contacts: readonly ClipContact[] | null;
      readonly ik: readonly ClipIkCurve[] | null;
      readonly sceneId: string | null;
      readonly hasNotifies: boolean;
    }
  >;
  /** The sets registered, with the imports their bare clip names were read in and the scene each
   * was registered in, to forget at its exit. */
  readonly sets: Map<
    ClipSetDef,
    { readonly imports: Set<string>; readonly sceneId: string | null }
  >;
  /** The clips' notify lists; undefined for the page's. */
  readonly notifies: ClipNotifyLists | undefined;
  /** Told when a set gives a clip other metadata than the first one did. */
  readonly onConflict: (message: string) => void;
};

/**
 * A registry of its own for an attach's clip sets: nothing is forgotten at a scene's exit, and its
 * clips tell the notifies its sets gave, not the page's.
 * @internal
 */
export const createClipMetadata = (
  onConflict: ClipMetadataRegistry['onConflict']
): ClipMetadataRegistry => ({
  clips: new Map(),
  sets: new Map(),
  notifies: new Map(),
  onConflict,
});

/**
 * The page's registry: every attach's, but one that brings its own.
 * @internal
 */
export const pageClipMetadata: ClipMetadataRegistry = {
  clips: new Map(),
  sets: new Map(),
  notifies: undefined,
  onConflict: (message) => lwarn(message),
};

/** Forgets what the exiting scene's sets registered (a failed load's too): its clips' markers and
 * metadata, the notifies its sets gave unregistered */
const forgetSceneClipSetMetadata = (prevSceneId: string | undefined) => {
  const sceneId = prevSceneId ?? null;
  const { clips, sets } = pageClipMetadata;
  for (const [key, known] of clips) {
    if (known.sceneId !== sceneId) continue;
    clips.delete(key);
    if (!known.hasNotifies) continue;
    const at = key.indexOf('\n');
    unregisterClipNotifies({ importId: key.slice(0, at), name: key.slice(at + 1) });
  }
  for (const [set, known] of sets) if (known.sceneId === sceneId) sets.delete(set);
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
 * notifies they gave; in a registry of an attach's own, until that registry is dropped.
 * @internal
 */
export const registerClipSetMetadata = (
  sets: readonly NamedClipSet[],
  ownImportId: string,
  registry: ClipMetadataRegistry = pageClipMetadata
) => {
  setAnimationSceneExit(forgetSceneClipSetMetadata);
  const sceneId = getLoadingSceneId() ?? getCurrentSceneId();
  for (const { name: setName, set } of sets) {
    const setImportId = getSetImportId(set, ownImportId);
    let registered = registry.sets.get(set);
    if (registered?.imports.has(setImportId)) continue;
    if (!registered) registry.sets.set(set, (registered = { imports: new Set(), sceneId }));
    registered.imports.add(setImportId);
    for (const slotDef of Object.values(set.clips)) {
      for (const { clip } of listClips(slotDef)) {
        if (
          !isClipObject(clip) ||
          (!clip.markers &&
            !clip.notifies &&
            clip.speed === undefined &&
            !clip.contacts &&
            !clip.ik)
        ) {
          continue;
        }
        const { importId, name } = readClip(clip, setImportId);
        const key = clipKey(importId, name);
        const signature = JSON.stringify([
          clip.markers ?? null,
          clip.notifies ?? null,
          clip.speed ?? null,
          clip.contacts ?? null,
          clip.ik ?? null,
        ]);
        const known = registry.clips.get(key);
        if (known) {
          if (known.signature !== signature) {
            registry.onConflict(
              `clip set "${setName}": the clip "${name}" of "${importId}" has other markers, notifies, speed, contacts or hand IK curves in another set of this scene; the first set's are kept (a clip's are the clip's).`
            );
          }
          continue;
        }
        const markers = clip.markers ? [...clip.markers].sort((a, b) => a.time - b.time) : null;
        registry.clips.set(key, {
          signature,
          markers,
          speed: clip.speed ?? null,
          contacts: clip.contacts ?? null,
          ik: clip.ik ?? null,
          sceneId,
          hasNotifies: !!clip.notifies,
        });
        if (clip.notifies) {
          writeClipNotifyList(getClipNotifyList(importId, name, registry.notifies), clip.notifies);
        }
      }
    }
  }
};

/**
 * A clip's sync markers by time, from the first clip set that named them; null for none.
 * @internal
 */
export const getClipMarkers = (importId: string, name: string, registry = pageClipMetadata) =>
  registry.clips.get(clipKey(importId, name))?.markers ?? null;

/**
 * A clip's speed (metres a second) from the first clip set that gave one; null for none.
 * @internal
 */
export const getClipSpeed = (importId: string, name: string, registry = pageClipMetadata) =>
  registry.clips.get(clipKey(importId, name))?.speed ?? null;

/**
 * A clip's feet's contacts from the first clip set that gave them; null for none.
 * @internal
 */
export const getClipContacts = (importId: string, name: string, registry = pageClipMetadata) =>
  registry.clips.get(clipKey(importId, name))?.contacts ?? null;

// p404 Phase 1
/**
 * A clip's hand IK curves from the first clip set that gave them; null for none.
 * @internal
 */
export const getClipIkCurves = (importId: string, name: string, registry = pageClipMetadata) =>
  registry.clips.get(clipKey(importId, name))?.ik ?? null;

/** A clip's contacts on the instance's rig: each foot a bone name, else a role of its role map
 * (as a notify's `bone`); a foot found in neither warned and left at -1 */
const resolveContacts = (
  contacts: readonly ClipContact[],
  { rig, roles }: NonNullable<PlaybackBuild['contactRig']>,
  name: string,
  warnings: Set<string>
): PlaybackContacts => {
  const bones = new Int16Array(contacts.length);
  const starts = new Float64Array(contacts.length);
  const ends = new Float64Array(contacts.length);
  contacts.forEach(({ foot, start, end }, c) => {
    let bone = rig.names.indexOf(foot);
    const role = roles?.[foot as keyof BoneRoleMap];
    if (bone < 0 && role !== undefined) bone = rig.names.indexOf(role);
    if (bone < 0) {
      warnings.add(
        `the clip "${name}" has a contact of the foot "${foot}", which is neither a bone of the rig nor a role of its role map: it locks nothing`
      );
    }
    bones[c] = bone;
    starts[c] = start;
    ends[c] = end;
  });
  return { bones, starts, ends, lands: null };
};

/**
 * Forgets every clip's markers and which sets were registered (the tests').
 * @internal
 */
export const clearClipSetMetadata = () => {
  pageClipMetadata.clips.clear();
  pageClipMetadata.sets.clear();
};

// p404 Phase 1
/** A clip's hand IK curves the graph reads (those named in `names`, each by its index there);
 * null for none */
const resolveIkCurves = (
  curves: readonly ClipIkCurve[],
  names: readonly string[]
): PlaybackIkCurves | null => {
  const read = curves.filter(({ name }) => names.includes(name));
  if (!read.length) return null;
  return {
    curves: Int16Array.from(read, ({ name }) => names.indexOf(name)),
    froms: Float64Array.from(read, ({ from }) => from),
    peaks: Float64Array.from(read, ({ peak }) => peak),
    tos: Float64Array.from(read, ({ to }) => to),
  };
};

/**
 * Gives a playback its clip's metadata: its speed, contacts and hand IK curves, and its map for
 * its sync group.
 * @internal
 */
export const writePlaybackMetadata = (
  playback: ClipPlayback,
  build: PlaybackBuild,
  group: CompiledSyncGroup | null
) => {
  const { importId, rootMotion } = playback;
  const { name } = playback.clip;
  const contacts = build.contactRig && getClipContacts(importId, name, build.metadata);
  playback.rootSpeed = getClipSpeed(importId, name, build.metadata) ?? rootMotion!.speed;
  playback.contacts = contacts
    ? resolveContacts(contacts, build.contactRig!, name, build.warnings)
    : null;
  const curves = build.ikCurves && getClipIkCurves(importId, name, build.metadata);
  playback.ik = curves ? resolveIkCurves(curves, build.ikCurves!) : null;
  if (group) playback.syncMap = getSyncMap(playback, group, name, build);
};

/** A playback of a clip for an AnimState (not on the player), or why there's none */
const createGraphPlayback = (
  build: PlaybackBuild,
  importId: string,
  name: string,
  loop: AnimationLoop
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
    notifies: getClipNotifyList(importId, name, build.metadata.notifies),
    bound: null,
    loop,
    inPlace: build.inPlace,
    stopping: false,
    ended: false,
    values,
    notifyBones: null,
    notifyBonesOf: null,
    rootMotion,
    rootSpeed: rootMotion.speed,
    contacts: null,
    ik: null,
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
      const made = createGraphPlayback(build, importId, name, loop);
      if (typeof made === 'string') {
        build.problems.add(made);
        continue;
      }
      writePlaybackMetadata(made, build, group);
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
  { metadata, warnings }: PlaybackBuild
) => {
  const markers = getClipMarkers(playback.importId, name, metadata);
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
