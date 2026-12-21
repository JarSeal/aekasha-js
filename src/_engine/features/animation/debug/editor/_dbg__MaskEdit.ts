// p387 Phase 3 (section 4)
/**
 * A Bone mask's editing on the bone tree, pure: which entry gives each bone of a rig its weight
 * (the runtime's rule, `getBoneMaskWeights`: each entry in order sets its bone's weight and, with
 * `children`, every bone below it, so a later one overrides an earlier one's subtree), and the
 * edits, each the mask's whole new array (an entry added, moved or removed moves the indices).
 */
import type { BoneMaskDef, BoneMaskEntry, BoneRole, BoneRoleMap } from '../../graph/AnimGraphTypes';

/** A rig's bones as the mask reads them: names, and each one's parent (-1 a top one), parents first */
export type MaskRig = { names: readonly string[]; parents: ArrayLike<number> };

/** A mask resolved on a rig */
export type ResolvedMask = {
  /** Each bone's weight (0 where no entry reaches) */
  weights: Float32Array;
  /** Each bone's entry: the one its weight is from, -1 for none */
  sources: Int32Array;
  /** Each entry's bone, -1 where the rig (or its role map) has none */
  entryBones: Int32Array;
};

/** Each entry's bone on a rig: by role through the role map, else by name; -1 for none */
const getEntryBone = (entry: BoneMaskEntry, rig: MaskRig, roles: BoneRoleMap | undefined) => {
  const name = entry.role !== undefined ? roles?.[entry.role] : entry.bone;
  return name === undefined ? -1 : rig.names.indexOf(name);
};

/** A mask resolved on a rig: its weights as the runtime's, and where each one is from. */
export const resolveMask = (
  mask: BoneMaskDef,
  rig: MaskRig,
  roles: BoneRoleMap | undefined
): ResolvedMask => {
  const count = rig.names.length;
  const weights = new Float32Array(count);
  const sources = new Int32Array(count).fill(-1);
  const entryBones = new Int32Array(mask.length);
  const isUnder = new Uint8Array(count);
  mask.forEach((entry, index) => {
    const bone = (entryBones[index] = getEntryBone(entry, rig, roles));
    if (bone < 0) return;
    weights[bone] = entry.weight;
    sources[bone] = index;
    if (entry.children === false) return;
    isUnder.fill(0);
    isUnder[bone] = 1;
    for (let i = bone + 1; i < count; i++) {
      const parent = rig.parents[i];
      if (parent >= 0 && isUnder[parent]) {
        isUnder[i] = 1;
        weights[i] = entry.weight;
        sources[i] = index;
      }
    }
  });
  return { weights, sources, entryBones };
};

/** A bone's own entry: the last one naming it (by role or name), -1 for none. */
export const getOwnEntryIndex = (resolved: ResolvedMask, bone: number): number => {
  for (let i = resolved.entryBones.length - 1; i >= 0; i--) {
    if (resolved.entryBones[i] === bone) return i;
  }
  return -1;
};

/** A weight as the fields show it: to the hundredth */
const formatWeight = (weight: number) => String(Math.round(weight * 100) / 100);

/**
 * Where a bone's weight in a mask is from, as a line: "0.6: its own entry", "0.6 from spine_02",
 * "0: no entry reaches it".
 */
export const describeBoneWeight = (resolved: ResolvedMask, rig: MaskRig, bone: number): string => {
  const weight = formatWeight(resolved.weights[bone]);
  const source = resolved.sources[bone];
  if (source < 0) return `${weight}: no entry reaches it`;
  const from = resolved.entryBones[source];
  return from === bone ? `${weight}: its own entry` : `${weight} from ${rig.names[from]}`;
};

/**
 * The mask with a bone's weight set: its own entry's, else a new entry for it (by its role when
 * it has one, else by name, with its children), put right after the entry its weight was from,
 * or first when none reached it. So the bones that change are it and those below it that took
 * their weight from the same entry (or none): an entry already on one of them still wins.
 */
export const setBoneWeight = (
  mask: BoneMaskDef,
  resolved: ResolvedMask,
  bone: { index: number; name: string; role: BoneRole | null },
  weight: number
): BoneMaskEntry[] => {
  const own = getOwnEntryIndex(resolved, bone.index);
  if (own >= 0) return mask.map((entry, i) => (i === own ? { ...entry, weight } : entry));
  const entry: BoneMaskEntry = bone.role
    ? { role: bone.role, weight }
    : { bone: bone.name, weight };
  const at = resolved.sources[bone.index] + 1;
  return [...mask.slice(0, at), entry, ...mask.slice(at)];
};

/** The mask with an entry's `children` set (true, the default, leaves the key out). */
export const setEntryChildren = (
  mask: BoneMaskDef,
  index: number,
  children: boolean
): BoneMaskEntry[] =>
  mask.map((entry, i) => {
    if (i !== index) return entry;
    const { children: _, ...rest } = entry;
    return children ? rest : { ...rest, children: false };
  });

/** The mask with an entry naming its bone by role or by name (its weight and children kept). */
export const setEntryTarget = (
  mask: BoneMaskDef,
  index: number,
  target: { role: BoneRole } | { bone: string }
): BoneMaskEntry[] =>
  mask.map((entry, i) => {
    if (i !== index) return entry;
    const { role: _role, bone: _bone, ...rest } = entry;
    return { ...target, ...rest };
  });

/** The mask without an entry. */
export const removeEntry = (mask: BoneMaskDef, index: number): BoneMaskEntry[] =>
  mask.filter((_, i) => i !== index);

/** An entry as a row of the mask's list: what it names and the bone it found */
export const describeEntry = (
  entry: BoneMaskEntry,
  rig: MaskRig | null,
  bone: number
): { title: string; description: string } => {
  const target = entry.role ?? entry.bone ?? '';
  const found = bone >= 0 && rig ? rig.names[bone] : null;
  const title = entry.role !== undefined && found ? `${target} · ${found}` : target;
  const reach = entry.children === false ? 'alone' : 'and below';
  return {
    title,
    description:
      rig && !found
        ? `${formatWeight(entry.weight)} · the rig has no bone for it`
        : `${formatWeight(entry.weight)} ${reach}`,
  };
};
