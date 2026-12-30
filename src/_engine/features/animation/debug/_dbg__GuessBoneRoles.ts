// p387 N9
/**
 * A rig's humanoid roles guessed from its bones' names, for the rig's create form and the Skeleton
 * tab's "Find roles by name". Pure. The names it knows: the UAL library's (`pelvis`, `spine_01`,
 * `upperarm_l`, `thumb_01_l`, `thigh_l`, `calf_l`, `ball_l`), MPFB's (`root`, `spine05`-`spine01`,
 * `upperarm01.L` and its twist `upperarm02.L`, `wrist.L`, `finger1-1.L`, `upperleg01.L`), Mixamo's
 * (`mixamorig:Hips`, `LeftArm`, `LeftForeArm`, `LeftHandThumb1`, `LeftUpLeg`, `LeftToeBase`) and
 * Blender's (`upper_arm.L`, `forearm.L`, `shin.L`, `toe.L`, `f_index.01.L`); the eyes (`eye.L`,
 * `LeftEye`) and the jaw (`jaw`) by their words. A name is cut into its
 * side (`.L`, `_l`, `Left…`, `l_`) and its words and numbers; the depth (ancestors in the
 * skeleton) orders a spine and picks the neck, since MPFB numbers its spine from the top.
 */
import { BONE_ROLES, type BoneRole, type BoneRoleMap } from '../graph/AnimGraphTypes';
import type { AnimationManifest } from '../../../schemas/AnimationManifestSchema';

/** A bone as the guess reads it: its name and its depth in the skeleton (0 a top bone). */
export type GuessBone = { name: string; depth: number };

type Side = 'LEFT' | 'RIGHT' | null;

/** A bone's name taken apart */
type ParsedBone = {
  index: number;
  name: string;
  depth: number;
  side: Side;
  /** Its letter words, lower case, joined (`upperarm`, `forearm`, `handthumb`) */
  word: string;
  /** Each letter word apart */
  words: string[];
  /** Its numbers in order (`finger1-1` → [1, 1]) */
  numbers: number[];
};

const LEFT_SUFFIX = /[._\- ](l|L|left|Left)$/;
const RIGHT_SUFFIX = /[._\- ](r|R|right|Right)$/;
// `LeftArm`, `left_arm`, `l_arm`: a capital or a separator after it, so `leg` isn't `l` + `eg`
const LEFT_PREFIX = /^(Left(?=[A-Z0-9_.\- ])|left(?=[_.\- ])|LEFT(?=[_.\- ])|[lL](?=[_.\- ]))/;
const RIGHT_PREFIX = /^(Right(?=[A-Z0-9_.\- ])|right(?=[_.\- ])|RIGHT(?=[_.\- ])|[rR](?=[_.\- ]))/;
/** A rig's own prefix: `mixamorig:`, `mixamorig1:`, `Armature|`, Rigify's `DEF-` */
const RIG_PREFIX = /^(.*[:|]|DEF[-_.]|mixamorig\d*_)/;
/** Its letter words (a camel case split) and numbers */
const TOKENS = /[A-Z]+(?![a-z])|[A-Z]?[a-z]+|\d+/g;

const parseBone = ({ name, depth }: GuessBone, index: number): ParsedBone => {
  let rest = name.replace(RIG_PREFIX, '');
  let side: Side = null;
  for (const [pattern, which] of [
    [LEFT_SUFFIX, 'LEFT'],
    [RIGHT_SUFFIX, 'RIGHT'],
    [LEFT_PREFIX, 'LEFT'],
    [RIGHT_PREFIX, 'RIGHT'],
  ] as const) {
    if (pattern.test(rest)) {
      rest = rest.replace(pattern, '');
      side = which;
      break;
    }
  }
  const tokens = rest.match(TOKENS) ?? [];
  const words = tokens.filter((t) => !/^\d/.test(t)).map((t) => t.toLowerCase());
  const numbers = tokens.filter((t) => /^\d/.test(t)).map(Number);
  return { index, name, depth, side, word: words.join(''), words, numbers };
};

/** A side's role name (`LEFT_HAND`) */
const sided = (side: 'LEFT' | 'RIGHT', part: string) => `${side}_${part}` as BoneRole;

/** The limbs' main bones by their words, each list in preference order */
const LIMB_WORDS: Record<string, readonly string[]> = {
  SHOULDER: ['clavicle', 'shoulder'],
  UPPER_ARM: ['upperarm', 'uparm', 'arm'],
  LOWER_ARM: ['lowerarm', 'forearm'],
  HAND: ['hand', 'wrist'],
  UPPER_LEG: ['thigh', 'upperleg', 'upleg'],
  LOWER_LEG: ['calf', 'lowerleg', 'shin', 'leg'],
  FOOT: ['foot'],
  TOES: ['ball', 'toe', 'toes', 'toebase'],
};

/** The limbs with a twist role */
const TWISTS = new Set(['UPPER_ARM', 'LOWER_ARM', 'UPPER_LEG', 'LOWER_LEG']);

const FINGERS = ['THUMB', 'INDEX', 'MIDDLE', 'RING', 'PINKY'] as const;
/** MPFB's `finger<n>-<segment>`: the finger by its number */
const FINGER_WORDS: Record<string, (typeof FINGERS)[number]> = {
  thumb: 'THUMB',
  index: 'INDEX',
  middle: 'MIDDLE',
  ring: 'RING',
  pinky: 'PINKY',
  little: 'PINKY',
};

/** A candidate for a role: lower ranks win, then the shallower bone, then the lower number */
type Candidate = { role: BoneRole; rank: number; bone: ParsedBone };

/** A finger bone's role: `thumb_01`, `LeftHandIndex2`, `f_ring.03`, MPFB's `finger4-2` */
const getFingerRole = (bone: ParsedBone, side: 'LEFT' | 'RIGHT'): BoneRole | null => {
  // A word before the finger's: Mixamo's `Hand`, Rigify's `f`
  const words =
    bone.words[0] === 'hand' || bone.words[0] === 'f' ? bone.words.slice(1) : bone.words;
  let finger: (typeof FINGERS)[number] | undefined;
  let segment: number | undefined;
  if (words.join('') === 'finger' && bone.numbers.length === 2) {
    finger = FINGERS[bone.numbers[0] - 1];
    segment = bone.numbers[1];
  } else if (words.length === 1 && FINGER_WORDS[words[0]] && bone.numbers.length === 1) {
    finger = FINGER_WORDS[words[0]];
    segment = bone.numbers[0];
  }
  if (!finger || segment === undefined || segment < 1 || segment > 3) return null;
  return sided(side, `${finger}_${segment}`);
};

/** A sided bone's candidates: a finger, or a limb's main bone or twist */
const getSidedCandidates = (bone: ParsedBone, side: 'LEFT' | 'RIGHT'): Candidate[] => {
  const finger = getFingerRole(bone, side);
  if (finger) return [{ role: finger, rank: 0, bone }];
  // p403: an eye (`eye.L`, `LeftEye`, `eye_l`), not a numbered part of one
  if (bone.word === 'eye' && bone.numbers.length === 0)
    return [{ role: sided(side, 'EYE'), rank: 0, bone }];
  const isTwist = bone.words.includes('twist');
  const word = isTwist ? bone.words.filter((w) => w !== 'twist').join('') : bone.word;
  const found: Candidate[] = [];
  for (const [part, words] of Object.entries(LIMB_WORDS)) {
    const rank = words.indexOf(word);
    if (rank < 0) continue;
    const [first] = bone.numbers;
    if (part === 'TOES') {
      // One bone for the toes, not one of five (MPFB's `toe1-1`)
      if (bone.numbers.length <= 1 && !isTwist) found.push({ role: sided(side, part), rank, bone });
    } else if (isTwist || (first === 2 && TWISTS.has(part))) {
      // A twist by its word, or MPFB's second bone of a limb (`upperarm02`)
      if (TWISTS.has(part)) found.push({ role: sided(side, `${part}_TWIST`), rank, bone });
    } else if (first === undefined || first <= 1) {
      found.push({ role: sided(side, part), rank, bone });
    }
  }
  return found;
};

/** The middle bones: hips, spine, neck, head and the root, before the spine's order is known */
const getMiddleCandidates = (bones: ParsedBone[]): Candidate[] => {
  const middle = bones.filter((bone) => bone.side === null);
  const found: Candidate[] = [];
  const hips = middle.filter((bone) => ['hips', 'hip', 'pelvis'].includes(bone.word));
  for (const bone of hips) found.push({ role: 'HIPS', rank: 0, bone });
  for (const bone of middle) {
    if (bone.word === 'head') found.push({ role: 'HEAD', rank: 0, bone });
    else if (bone.word === 'neck') found.push({ role: 'NECK', rank: 0, bone });
    else if (bone.word === 'jaw') found.push({ role: 'JAW', rank: 0, bone });
    else if (bone.word === 'ground') found.push({ role: 'ROOT', rank: 1, bone });
    // `root` is the root beside a hips bone; without one it's the hips (MPFB's, under `ground`)
    else if (bone.word === 'root') {
      found.push(hips.length ? { role: 'ROOT', rank: 0, bone } : { role: 'HIPS', rank: 1, bone });
    }
  }
  return found;
};

/** The spine's bones bottom up (by depth, then number), as `SPINE_1` to `SPINE_3`: up to three as
 * they are; more, the top two and the middle one of those under them (MPFB's five: 04, 02, 01) */
const pickSpine = (bones: ParsedBone[]): Candidate[] => {
  const spine = bones
    .filter((bone) => bone.side === null && bone.word === 'spine')
    .sort((a, b) => a.depth - b.depth || (a.numbers[0] ?? 0) - (b.numbers[0] ?? 0));
  let picked = spine;
  if (spine.length > 3) {
    const under = spine.slice(0, -2);
    picked = [under[Math.floor(under.length / 2)], ...spine.slice(-2)];
  }
  return picked.map((bone, i) => ({ role: `SPINE_${i + 1}` as BoneRole, rank: 0, bone }));
};

const compareCandidates = (a: Candidate, b: Candidate) =>
  a.rank - b.rank ||
  a.bone.depth - b.bone.depth ||
  (a.bone.numbers[0] ?? 0) - (b.bone.numbers[0] ?? 0) ||
  a.bone.index - b.bone.index;

/**
 * The roles found by the bones' names: each role's best bone (its word's preference, then the
 * shallowest, then the lowest number), each bone one role at most, in {@link BONE_ROLES}' order.
 * A role no name fits is left out.
 * @param bones the skeleton's bones (a skin's joints) with their depths
 */
export const guessBoneRoles = (bones: readonly GuessBone[]): BoneRoleMap => {
  const parsed = bones.map(parseBone);
  const candidates = [
    ...getMiddleCandidates(parsed),
    ...pickSpine(parsed),
    ...parsed.flatMap((bone) => (bone.side ? getSidedCandidates(bone, bone.side) : [])),
  ].sort(compareCandidates);
  const byRole = new Map<BoneRole, string>();
  const taken = new Set<number>();
  for (const { role, bone } of candidates) {
    if (byRole.has(role) || taken.has(bone.index)) continue;
    byRole.set(role, bone.name);
    taken.add(bone.index);
  }
  const roles: BoneRoleMap = {};
  for (const role of BONE_ROLES) {
    const name = byRole.get(role);
    if (name) roles[role] = name;
  }
  return roles;
};

/**
 * An import's bones as the guess reads them, from its animation manifest: its skins' joints (every
 * node without a skin), each with its depth among the manifest's nodes, in the manifest's order.
 */
export const getManifestBones = ({ nodes, skins }: AnimationManifest): GuessBone[] => {
  const joints = new Set(skins.flatMap((skin) => skin.joints));
  const depths = new Map<number, number>();
  const getDepth = (index: number): number => {
    const known = depths.get(index);
    if (known !== undefined) return known;
    const { parent } = nodes[index];
    // A cycle can't be in a manifest; the guard keeps a broken one from looping
    depths.set(index, 0);
    const depth = parent < 0 || parent >= nodes.length ? 0 : getDepth(parent) + 1;
    depths.set(index, depth);
    return depth;
  };
  return nodes.flatMap((node, index) =>
    joints.size && !joints.has(index) ? [] : [{ name: node.name, depth: getDepth(index) }]
  );
};
