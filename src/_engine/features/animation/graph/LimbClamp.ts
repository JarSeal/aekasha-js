// p402 Phase 3: the `LIMB_CLAMP` pose modifier, run by `PoseModifiers.ts`' `applyPoseModifiers` in
// the graph's order: the head, the hands and the feet kept a margin over the floor, for the
// landings, rolls, tumbles and get-ups whose clips (made on flat ground) put them through it.
// - The floor, per end: a foot's a casting `FOOT_IK`'s eased plane for its side while that has one
//   (it isn't cast then); with `floor: 'CASTS'` the end's own ray straight down (`FootCasts.ts`, in
//   the feet's batch: a hand's at its wrist, the head's at its origin, a foot's at its heel, ball
//   and toe tip), its support as a plane (`writeSupportPlane`, `FOOT_IK`'s rules), an answered miss
//   no floor within `castDown` (no lift); else the plane through the character's floor ray's last
//   hit along its normal (the character source's numbers, as `FOOT_IK`'s `RAY`: until a cast's
//   first answer, across a teleport, without a physics body); else nothing. Not eased: a clamp is a
//   limit, and an eased floor would let an end through a step for a few frames.
// - A hand or a foot under its margin (a foot's ankle and toes over their rest heights, as
//   `FOOT_IK` keeps them; a hand's wrist) is lifted straight up in the world by `PoseIK.ts`' two-bone
//   solve on its limb (no pole: the limb bends in its own plane; the end keeps its rotation; a twist
//   bone between keeps its own). Past the limb's reach the target is pulled in toward the upper
//   bone at the height wanted, so the end still lands on its margin.
// - The head: the neck (the head's parent without a `NECK` role) turned toward the up by the least
//   angle that lifts the head's origin onto its margin, at most `MAX_HEAD_TURN`; the chest and the
//   arms keep their pose.
// - Its weight: the modifier's × its layer's applied weight × its `states`' share of the layer's
//   blend (every AnimState without them), so it fades in and out with them; a lift is × the weight
//   (a head's turn too).
// Works in the visual's world (`FootModifiers.ts`' `writeVisualFrame`). Nothing allocates, and no
// double crosses a call: the weight and the lifts go through the modifier's `values`, the rest
// through this module's scratch.
import type { ECSWorld } from '../../../kernel/ecs/ECS';
import type { AnimationData } from '../AnimationTypes';
import {
  ANIM_MODIFIER,
  LAYER_VALUE,
  MODIFIER_VALUE,
  type AnimGraphInstance,
  type AnimModifierInstance,
} from './AnimGraphSeam';
import { CHARACTER_FACT_NUMBER } from './CharacterFacts';
import { flushFootCastsInFrame, FootPoint, queueFootCast, setFootCastPoints } from './FootCasts';
import {
  IK_PLANE,
  isCasting,
  visualFrame,
  visualInverse,
  writeSupportPlane,
  writeVisualFrame,
} from './FootModifiers';
import { solveTwoBonePole, TWO_BONE, TWO_BONE_FLOATS } from './PoseIK';
import {
  MESH_FLOATS,
  multiplyQuat,
  writeAxisAngle,
  writeChainMesh,
  writeLocalRotation,
} from './PoseMath';
import { LIMB, LIMB_BONE, LIMB_COUNT } from './PoseModifierCompile';

/** The most the neck turns to lift the head (radians, 60°): past it the pose is the clip's own
 * problem, not a clamp's */
const MAX_HEAD_TURN = Math.PI / 3;
/** A lift under this (metres) is a rounding: none */
const MIN_LIFT = 1e-5;
/** How far a lifted limb may straighten, of its length, before its target is pulled in */
const REACH = 0.999;
/** A floor normal flatter than this (its up component) gives no height under a point */
const MIN_NORMAL_Y = 1e-3;
/** A vector shorter than this (metres) has no direction */
const EPSILON = 1e-9;

/** The floor ray's plane in the world: a point on it and its normal (`floor[0..2]`, `[3..5]`) */
const floor = new Float64Array(6);
/**
 * A `LIMB_CLAMP`'s `state`: each end's floor in the last frame (by `LIMB`, `LIMB_FLOOR_FLOATS`
 * each): what it is (`LIMB_FLOOR_KIND`), then a point on it and its normal, in the world. The
 * frame's record, not memory (the draw reads it): written whole each frame.
 * @internal
 */
export const LIMB_FLOOR = { KIND: 0, X: 1, Y: 2, Z: 3, NX: 4, NY: 5, NZ: 6 } as const;

/**
 * Doubles each end takes in a `LIMB_CLAMP`'s `state`.
 * @internal
 */
export const LIMB_FLOOR_FLOATS = 7;

/**
 * An end's floor: none (not clamped), a plane, or a cast's answered miss (no floor within its
 * reach: nothing to clamp).
 * @internal
 */
export const LIMB_FLOOR_KIND = { NONE: 0, PLANE: 1, CLEAR: 2 } as const;

/** The running modifier's floors: its `state` */
let planes = new Float64Array(0);
/** An end's points in the world, for its cast */
const castAt = new FootPoint();
const castBall = new FootPoint();
/** Points in the world (x, y, z each): the end, its toes, the limb's upper bone */
const points = new Float64Array(9);
const END = 0;
const TOES = 3;
const UPPER = 6;
/** The floor's height under each of `points` */
const grounds = new Float64Array(3);
/** The two-bone solve's settings and target: zeroed, so no pole (`TWO_BONE_POLE.NONE`), no soft
 * reach, the end's rotation kept */
const twoBone = new Float64Array(TWO_BONE_FLOATS);
/** The neck's turn (an axis and its angle, then the quaternion) and its turned rotation */
const turn = new Float64Array(8);
/** The doubles the steps pass: the frame's scale (rig units to metres) and the weight */
const numbers = new Float64Array(2);
const SCALE = 0;
const WEIGHT = 1;

/** A bone of the modifier's mesh in the world into `points` at `o` */
const writeWorld = (mesh: Float64Array, bone: number, o: number) => {
  const c = bone * MESH_FLOATS + 4;
  const x = mesh[c];
  const y = mesh[c + 1];
  const z = mesh[c + 2];
  points[o] = visualFrame[0] * x + visualFrame[3] * y + visualFrame[6] * z + visualFrame[9];
  points[o + 1] = visualFrame[1] * x + visualFrame[4] * y + visualFrame[7] * z + visualFrame[10];
  points[o + 2] = visualFrame[2] * x + visualFrame[5] * y + visualFrame[8] * z + visualFrame[11];
};

/** The end's (`limb`'s) floor's height under the point at `points[o]` into `grounds` at `o / 3` */
const writeGround = (o: number, limb: number) => {
  const f = limb * LIMB_FLOOR_FLOATS + LIMB_FLOOR.X;
  const ny = planes[f + 4];
  let height = planes[f + 1];
  if (ny > MIN_NORMAL_Y) {
    height -=
      (planes[f + 3] * (points[o] - planes[f]) + planes[f + 5] * (points[o + 2] - planes[f + 2])) /
      ny;
  }
  grounds[o / 3] = height;
};

/** The first casting `FOOT_IK`'s state (its feet's eased planes at `IK_PLANE`), null for none */
const findFootIkState = (instance: AnimGraphInstance) => {
  const { modifiers } = instance;
  for (let m = 0; m < modifiers.length; m++) {
    const { modifier, casts, state } = modifiers[m];
    if (modifier.type === ANIM_MODIFIER.FOOT_IK && casts && state) return state;
  }
  return null;
};

/** Whether a foot (`limb`) takes a casting `FOOT_IK`'s plane: it has one for that side now */
const hasFootIkPlane = (footIk: Float64Array | null, limb: number) =>
  footIk !== null &&
  limb >= LIMB.LEFT_FOOT &&
  footIk[(limb === LIMB.LEFT_FOOT ? IK_PLANE.LEFT : IK_PLANE.RIGHT) + IK_PLANE.HAS] !== 0;

/** Whether an end's bones are mapped: the head and its neck (or parent), a limb's three */
const isMapped = (modifier: AnimModifierInstance, parents: Int16Array, limb: number) => {
  const { bones } = modifier;
  if (limb === LIMB.HEAD) {
    const head = bones[LIMB_BONE.HEAD];
    return head >= 0 && (bones[LIMB_BONE.NECK] >= 0 || parents[head] >= 0);
  }
  const u = LIMB_BONE.LIMB_UPPER + (limb - 1) * 3;
  return bones[u] >= 0 && bones[u + 1] >= 0 && bones[u + 2] >= 0;
};

/** The end bone of `limb` (the head, a hand, a foot) */
const getEnd = (modifier: AnimModifierInstance, limb: number) =>
  modifier.bones[limb === LIMB.HEAD ? LIMB_BONE.HEAD : LIMB_BONE.LIMB_UPPER + (limb - 1) * 3 + 2];

/** Each clamped end's cast queued from where the pose has it (a foot at its heel, ball and toe
 * tip when the rig has toes), but a foot taking a `FOOT_IK`'s plane; cast at once on MAIN_THREAD */
const castEnds = (
  modifier: AnimModifierInstance,
  mesh: Float64Array,
  parents: Int16Array,
  footIk: Float64Array | null
) => {
  const casts = modifier.casts!;
  const limbs = modifier.modifier.limbs;
  for (let limb = 0; limb < LIMB_COUNT; limb++) {
    if ((limbs & (1 << limb)) === 0 || !isMapped(modifier, parents, limb)) continue;
    if (hasFootIkPlane(footIk, limb)) continue;
    writeWorld(mesh, getEnd(modifier, limb), END);
    castAt.x = points[END];
    castAt.y = points[END + 1];
    castAt.z = points[END + 2];
    const toes =
      limb >= LIMB.LEFT_FOOT ? modifier.bones[LIMB_BONE.LEFT_TOES + limb - LIMB.LEFT_FOOT] : -1;
    if (toes >= 0) {
      writeWorld(mesh, toes, TOES);
      castBall.x = points[TOES];
      castBall.y = points[TOES + 1];
      castBall.z = points[TOES + 2];
    }
    setFootCastPoints(casts[limb], castAt, toes >= 0 ? castBall : null);
    queueFootCast(casts[limb]);
  }
  flushFootCastsInFrame();
};

/** Each end's floor into the modifier's `state`: a foot's `FOOT_IK` plane, else its cast's support
 * or answered miss, else the floor ray's plane, else none */
const writePlanes = (
  modifier: AnimModifierInstance,
  footIk: Float64Array | null,
  isCast: boolean,
  hasRay: boolean
) => {
  const casts = modifier.casts;
  for (let limb = 0; limb < LIMB_COUNT; limb++) {
    const k = limb * LIMB_FLOOR_FLOATS;
    const f = k + LIMB_FLOOR.X;
    planes[k] = LIMB_FLOOR_KIND.NONE;
    if (hasFootIkPlane(footIk, limb)) {
      const o = limb === LIMB.LEFT_FOOT ? IK_PLANE.LEFT : IK_PLANE.RIGHT;
      planes[f] = footIk![o + IK_PLANE.X];
      planes[f + 1] = footIk![o + IK_PLANE.Y];
      planes[f + 2] = footIk![o + IK_PLANE.Z];
      planes[f + 3] = footIk![o + IK_PLANE.NX];
      planes[f + 4] = footIk![o + IK_PLANE.NY];
      planes[f + 5] = footIk![o + IK_PLANE.NZ];
      planes[k] = LIMB_FLOOR_KIND.PLANE;
      continue;
    }
    if (isCast) {
      const cast = casts![limb];
      if (writeSupportPlane(cast, planes, f)) {
        planes[k] = LIMB_FLOOR_KIND.PLANE;
        continue;
      }
      // Answered with a miss: no floor within its reach
      if (cast.resultBatch >= 0 && !cast.isHit) {
        planes[k] = LIMB_FLOOR_KIND.CLEAR;
        continue;
      }
    }
    if (hasRay) {
      for (let c = 0; c < 6; c++) planes[f + c] = floor[c];
      planes[k] = LIMB_FLOOR_KIND.PLANE;
    }
  }
};

/** The weight: the modifier's (in `values`) × its layer's applied weight × its states' share of
 * the layer's blend, into `values` and `numbers[WEIGHT]` */
const writeWeight = (instance: AnimGraphInstance, modifier: AnimModifierInstance) => {
  const { values } = modifier;
  const compiled = modifier.modifier;
  const layer = instance.layers[compiled.layer];
  const layerWeight = layer.values[LAYER_VALUE.WEIGHT];
  let weight =
    values[MODIFIER_VALUE.WEIGHT] * (layerWeight > 1 ? 1 : layerWeight > 0 ? layerWeight : 0);
  const mask = compiled.stateMask;
  if (mask) {
    let share = 0;
    for (let k = 0; k < layer.activeCount; k++) {
      if (mask[layer.activeStates[k]] === 1) share += layer.activeWeights[k];
    }
    weight *= share > 1 ? 1 : share;
  }
  values[MODIFIER_VALUE.WEIGHT] = weight;
  numbers[WEIGHT] = weight;
};

/** A hand or a foot (`limb`) lifted onto its margin by its limb's two-bone solve; its lift into
 * `values` (0 over its margin, NaN not mapped) */
const clampLimb = (
  data: AnimationData,
  modifier: AnimModifierInstance,
  mesh: Float64Array,
  limb: number
) => {
  const { bones, values } = modifier;
  const u = LIMB_BONE.LIMB_UPPER + (limb - 1) * 3;
  const upper = bones[u];
  const lower = bones[u + 1];
  const end = bones[u + 2];
  const kind = planes[limb * LIMB_FLOOR_FLOATS];
  if (upper < 0 || lower < 0 || end < 0 || kind === LIMB_FLOOR_KIND.NONE) return;
  const v = MODIFIER_VALUE.LIMB_LIFT + limb;
  if (kind === LIMB_FLOOR_KIND.CLEAR) {
    values[v] = 0;
    return;
  }
  const scale = numbers[SCALE];
  const margin = modifier.modifier.margins[limb];
  writeWorld(mesh, end, END);
  writeGround(END, limb);
  let need = grounds[0] + margin - points[END + 1];
  if (limb >= LIMB.LEFT_FOOT) {
    // A foot: its ankle over its rest height, and its toes over theirs
    const side = limb - LIMB.LEFT_FOOT;
    const rest = modifier.rest!;
    need += rest[side] * scale;
    const toes = bones[LIMB_BONE.LEFT_TOES + side];
    if (toes >= 0) {
      writeWorld(mesh, toes, TOES);
      writeGround(TOES, limb);
      const toesNeed = grounds[1] + rest[2 + side] * scale + margin - points[TOES + 1];
      if (toesNeed > need) need = toesNeed;
    }
  }
  if (!(need > MIN_LIFT)) {
    values[v] = 0;
    return;
  }
  const lift = need * numbers[WEIGHT];
  values[v] = lift;
  // The end lifted straight up, from its upper bone; past the limb's reach pulled in on the ground
  // toward the upper bone at the height wanted
  writeWorld(mesh, upper, UPPER);
  const ux = points[UPPER];
  const uy = points[UPPER + 1];
  const uz = points[UPPER + 2];
  let dx = points[END] - ux;
  const dy = points[END + 1] + lift - uy;
  let dz = points[END + 2] - uz;
  const ua = upper * MESH_FLOATS + 4;
  const la = lower * MESH_FLOATS + 4;
  const ea = end * MESH_FLOATS + 4;
  const ax = mesh[la] - mesh[ua];
  const ay = mesh[la + 1] - mesh[ua + 1];
  const az = mesh[la + 2] - mesh[ua + 2];
  const bx = mesh[ea] - mesh[la];
  const by = mesh[ea + 1] - mesh[la + 1];
  const bz = mesh[ea + 2] - mesh[la + 2];
  const length =
    (Math.sqrt(ax * ax + ay * ay + az * az) + Math.sqrt(bx * bx + by * by + bz * bz)) * scale;
  const reach = length * REACH;
  const flat = dx * dx + dz * dz;
  if (flat + dy * dy > reach * reach && dy * dy < reach * reach && flat > EPSILON) {
    const k = Math.sqrt((reach * reach - dy * dy) / flat);
    dx *= k;
    dz *= k;
  }
  const tx = ux + dx;
  const ty = uy + dy;
  const tz = uz + dz;
  twoBone[TWO_BONE.TARGET_X] =
    visualInverse[0] * tx + visualInverse[3] * ty + visualInverse[6] * tz + visualInverse[9];
  twoBone[TWO_BONE.TARGET_Y] =
    visualInverse[1] * tx + visualInverse[4] * ty + visualInverse[7] * tz + visualInverse[10];
  twoBone[TWO_BONE.TARGET_Z] =
    visualInverse[2] * tx + visualInverse[5] * ty + visualInverse[8] * tz + visualInverse[11];
  solveTwoBonePole(data.pose, data.rig.parents, mesh, upper, lower, end, twoBone);
};

/** The head lifted onto its margin by turning the neck (the head's parent without one) toward the
 * up; its lift into `values` (0 over its margin, NaN not mapped); whether the neck turned */
const clampHead = (data: AnimationData, modifier: AnimModifierInstance, mesh: Float64Array) => {
  const { bones, values } = modifier;
  const { parents } = data.rig;
  const head = bones[LIMB_BONE.HEAD];
  if (head < 0) return false;
  const neck = bones[LIMB_BONE.NECK] >= 0 ? bones[LIMB_BONE.NECK] : parents[head];
  const kind = planes[LIMB.HEAD * LIMB_FLOOR_FLOATS];
  if (neck < 0 || kind === LIMB_FLOOR_KIND.NONE) return false;
  const v = MODIFIER_VALUE.LIMB_LIFT + LIMB.HEAD;
  values[v] = 0;
  if (kind === LIMB_FLOOR_KIND.CLEAR) return false;
  writeWorld(mesh, head, END);
  writeGround(END, LIMB.HEAD);
  const need = grounds[0] + modifier.modifier.margins[LIMB.HEAD] - points[END + 1];
  if (!(need > MIN_LIFT)) return false;
  // The neck → head vector, its elevation now and the one that puts the head on its margin
  writeWorld(mesh, neck, UPPER);
  const vx = points[END] - points[UPPER];
  const vy = points[END + 1] - points[UPPER + 1];
  const vz = points[END + 2] - points[UPPER + 2];
  const length = Math.sqrt(vx * vx + vy * vy + vz * vz);
  if (length < EPSILON) return false;
  const sinNow = vy / length;
  const now = Math.asin(sinNow < -1 ? -1 : sinNow > 1 ? 1 : sinNow);
  const sinWanted = (vy + need) / length;
  const wanted = Math.asin(sinWanted > 1 ? 1 : sinWanted);
  let angle = wanted - now;
  if (angle > MAX_HEAD_TURN) angle = MAX_HEAD_TURN;
  angle *= numbers[WEIGHT];
  if (!(angle > 0)) return false;
  values[v] = length * (Math.sin(now + angle) - sinNow);
  // About v × up (turning v toward the up), or the visual's left for a head straight under the neck
  let kx = -vz;
  let ky = 0;
  let kz = vx;
  if (kx * kx + kz * kz < EPSILON * length * length) {
    kx = visualFrame[0];
    ky = visualFrame[1];
    kz = visualFrame[2];
  }
  // The axis into the rig's space (the frame is a rotation and a uniform scale)
  const ax = visualInverse[0] * kx + visualInverse[3] * ky + visualInverse[6] * kz;
  const ay = visualInverse[1] * kx + visualInverse[4] * ky + visualInverse[7] * kz;
  const az = visualInverse[2] * kx + visualInverse[5] * ky + visualInverse[8] * kz;
  const a = Math.sqrt(ax * ax + ay * ay + az * az);
  turn[0] = ax / a;
  turn[1] = ay / a;
  turn[2] = az / a;
  turn[3] = angle;
  writeAxisAngle(turn, 0);
  multiplyQuat(turn, 0, mesh, neck * MESH_FLOATS, turn, 4);
  writeLocalRotation(data.pose, neck, parents, mesh, turn, 4);
  return true;
};

/**
 * A `LIMB_CLAMP` on the instance's pose (see the header).
 * @internal
 */
export const applyLimbClamp = (
  world: ECSWorld,
  data: AnimationData,
  instance: AnimGraphInstance,
  modifier: AnimModifierInstance,
  mesh: Float64Array
) => {
  const { values, chain } = modifier;
  const compiled = modifier.modifier;
  planes = modifier.state!;
  for (let l = 0; l < LIMB_COUNT; l++) {
    values[MODIFIER_VALUE.LIMB_LIFT + l] = NaN;
    planes[l * LIMB_FLOOR_FLOATS] = LIMB_FLOOR_KIND.NONE;
  }
  writeWeight(instance, modifier);
  if (!(numbers[WEIGHT] > 0)) return;
  const source = instance.character?.numbers;
  const hasRay = !!source && source[CHARACTER_FACT_NUMBER.FLOOR_HIT] === 1;
  if (hasRay) {
    floor[0] = source[CHARACTER_FACT_NUMBER.FLOOR_X];
    floor[1] = source[CHARACTER_FACT_NUMBER.FLOOR_Y];
    floor[2] = source[CHARACTER_FACT_NUMBER.FLOOR_Z];
    floor[3] = source[CHARACTER_FACT_NUMBER.NORMAL_X];
    floor[4] = source[CHARACTER_FACT_NUMBER.NORMAL_Y];
    floor[5] = source[CHARACTER_FACT_NUMBER.NORMAL_Z];
  }
  const isCast = modifier.casts !== null && isCasting(world, instance);
  const footIk = findFootIkState(instance);
  if (!hasRay && !isCast && !footIk) return;
  const { pose } = data;
  const { parents } = data.rig;
  writeChainMesh(pose, parents, chain, mesh);
  writeVisualFrame(data);
  numbers[SCALE] = Math.sqrt(
    visualFrame[3] * visualFrame[3] +
      visualFrame[4] * visualFrame[4] +
      visualFrame[5] * visualFrame[5]
  );
  // The ends cast where the pose has them, before any is moved
  if (isCast) castEnds(modifier, mesh, parents, footIk);
  writePlanes(modifier, footIk, isCast, hasRay);
  const limbs = compiled.limbs;
  // The head first: a rig whose arms hang from the neck gets its mesh again after the turn
  if ((limbs & (1 << LIMB.HEAD)) !== 0 && clampHead(data, modifier, mesh)) {
    writeChainMesh(pose, parents, chain, mesh);
  }
  // Each limb on its own bones: a solve leaves only its own mesh stale
  for (let limb = LIMB.LEFT_HAND; limb < LIMB_COUNT; limb++) {
    if ((limbs & (1 << limb)) !== 0) clampLimb(data, modifier, mesh, limb);
  }
};
