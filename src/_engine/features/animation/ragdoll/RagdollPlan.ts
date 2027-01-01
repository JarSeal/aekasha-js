// A rig's ragdoll body plan (p406 Phase 2, p400 D8): a capsule per segment fitted to the vertices
// its bones carry in the rest pose (skinned on the CPU as the bounds are, `RigMatrices.ts`), the
// masses by segment fractions, and the joints as `JointParams` without their bodies.
// - R1, the reference posture: each segment's axis in the rest pose (its joint to the next) is
//   turned the shortest way onto its direction (up, down, forward), which stands the figure with
//   its arms down whatever its rest (a T-pose, an A-pose). Each body's rotation there is a fixed
//   one by its capsule, so a joint's frames in its bodies are the spike's (x along the bone, y the
//   figure's left, z x × y; `frame1` turned to the range's centre) whatever the rig.
// - R3: a segment owns its first bone and every bone below it up to the next segment's first bone;
//   a vertex goes to the segment carrying most of its weight.
// - R4: a limb's capsule runs joint to joint on its bone's line; a torso piece's, the head's and an
//   end's on its vertices' centre line, an end's length its vertices'; the radius the geometric
//   mean of its two half widths across its axis over the middle of its length.
// Made once per rig (the cache is Section 3's), so it allocates. Import-free but for the rig maths
// and types: no three.
import type { AnimationRig } from '../AnimationTypes';
import type { BoneRoleMap } from '../graph/AnimGraphTypes';
import { writeBoneLengthAxis } from '../graph/JointLimits';
import {
  computeRigWorldMatrices,
  computeSkinMatrices,
  decomposeRigidMatrix,
  skinPositions,
} from '../RigMatrices';
import type { PhysRotation, PhysVector } from '../../physics/types/PhysicsCommonTypes';
import type { JointParams } from '../../physics/types/PhysicsJointTypes';
import {
  add,
  axisAngle,
  centreRotation,
  conjugate,
  dot,
  frameFromAxis,
  frameFromBone,
  length,
  mulQuat,
  normalize,
  percentile,
  rotate,
  scale,
  shortestArc,
  sub,
  type Quat,
  type Vec3,
} from './RagdollMath';
import {
  HUMANOID_RAGDOLL_SEGMENTS,
  RAGDOLL_SEGMENT_IDS,
  type RagdollJointDefault,
  type RagdollLimbGroup,
  type RagdollSegmentDefault,
  type RagdollSegmentId,
} from './RagdollSegments';

/** A skinned mesh of the rig, as a plan reads it: its vertices, their skin and the skin's joints. */
export type RagdollPlanMesh = {
  /** Its positions, 3 floats a vertex, in its geometry's space (a quantized one's as stored: the
   * skin's inverse bind matrices hold the dequantization). */
  positions: ArrayLike<number>;
  /** Each vertex's four joints, indices into `joints`. */
  skinIndex: ArrayLike<number>;
  /** Each vertex's four weights, as floats. */
  skinWeight: ArrayLike<number>;
  /** The skin's joints, indices into the rig. */
  joints: ArrayLike<number>;
  /** 16 floats a joint (column-major): its world matrix at bind time, inverted. */
  inverseBindMatrices: ArrayLike<number>;
};

/** What a body plan is made from: the rig, its roles and its skinned meshes. */
export type RagdollPlanInput = {
  /** The rig's bones: names, parents, rest transforms. */
  rig: Pick<AnimationRig, 'names' | 'parents' | 'restTRS'>;
  /** Its bones by role (a `*.rig.json`'s `roles`). */
  roles: BoneRoleMap;
  /** Its skinned meshes (a distant mesh level's left out). */
  meshes: readonly RagdollPlanMesh[];
};

/** How a body plan is made. */
export type RagdollPlanOptions = {
  /** The whole ragdoll's mass, kg. Default 70. */
  totalMass?: number;
  /** Whether the hands are bodies of their own (16 bodies) rather than in the forearms (14).
   * Default false. */
  hands?: boolean;
  /** How far the masses go from the segments' fractions toward all alike, 0-1. Default 0.25: a
   * light foot or forearm under a heavy leg or arm strains its joint at a landing, and de Leva's
   * own fractions (0) pass fewer drops at the same solver iterations. */
  massUniformity?: number;
  /** The capsules' radius over the fitted one (the geometric mean of the segment's two half
   * widths across its axis, over the middle of its length). Default 1. */
  radiusScale?: number;
  /** Each body's angular damping. Default 2. */
  angularDamping?: number;
  /** Each joint's friction: a velocity motor toward 0 on each axis, with this damping. Default
   * 0.5. */
  jointFriction?: number;
};

/** A ragdoll joint's params: a ball joint or a hinge with its settings, without its two bodies. */
export type RagdollJointParams =
  | Omit<Extract<JointParams, { type: 'SPHERICAL' }>, 'body1Id' | 'body2Id'>
  | Omit<Extract<JointParams, { type: 'REVOLUTE' }>, 'body1Id' | 'body2Id'>;

/** One body of a ragdoll: the bone it follows, where it is on it, its capsule and its mass. */
export type RagdollBodyPlan = {
  /** Its segment. */
  segment: RagdollSegmentId;
  /** The limb it's part of. */
  group: RagdollLimbGroup;
  /** The bone it follows, an index into the rig. */
  bone: number;
  /** Every bone it carries (its own first, then in the rig's order). */
  bones: readonly number[];
  /** Its parent body, an index into the plan's bodies; -1 for the pelvis. */
  parent: number;
  /** Its pose in its bone's frame (the bone's world matrix without its scale). Its capsule stands
   * along its y. */
  offset: { position: PhysVector; rotation: PhysRotation };
  /** Its rotation in the rig's space in the reference posture (the figure standing, its arms
   * down): what its joints' frames are measured in. */
  reference: PhysRotation;
  /** The capsule's radius, in the rig's units. */
  radius: number;
  /** The capsule's half height (its cylinder's; Rapier's `halfHeight`), in the rig's units. */
  halfHeight: number;
  /** Its mass, kg. */
  mass: number;
  /** Its angular damping. */
  angularDamping: number;
  /** How many vertices it was fitted to. */
  vertexCount: number;
};

/** One joint of a ragdoll: its two bodies and its params. */
export type RagdollJointPlan = {
  /** The parent body (the params' `body1Id`), an index into the plan's bodies. */
  parent: number;
  /** The child body (`body2Id`). */
  child: number;
  /** The joint's params: anchors and frames in the bodies' frames, its limits, its friction, the
   * contacts between its bodies off. */
  params: RagdollJointParams;
  /** Its ranges as the segment gives them, degrees: a ball joint's per axis, a hinge's. */
  ranges:
    | { AngX: [number, number]; AngY: [number, number]; AngZ: [number, number] }
    | [number, number];
  /** Its ranges' centre, radians: a ball joint's per axis (`AngX`, `AngY`, `AngZ`), a hinge's
   * first. What Rapier's angle on an axis is measured from. */
  centre: [number, number, number];
};

/** A rig's ragdoll: its bodies (a parent before its children) and their joints. */
export type RagdollPlan = {
  /** The bodies. */
  bodies: readonly RagdollBodyPlan[];
  /** The joints, one per body but the pelvis. */
  joints: readonly RagdollJointPlan[];
  /** The bodies' masses' sum, kg. */
  totalMass: number;
};

const TRS_FLOATS = 10;
const MATRIX_FLOATS = 16;
const DEGREES = Math.PI / 180;

const DIRECTIONS: Record<RagdollSegmentDefault['direction'], Vec3> = {
  UP: [0, 1, 0],
  DOWN: [0, -1, 0],
  FORWARD: [0, 0, 1],
};

/**
 * A body's rotation in the reference posture, by its capsule: its y (the capsule) along the
 * segment's direction, or across the body (+x); its x the figure's left where it can be.
 */
const getReferenceRotation = (segment: Readonly<RagdollSegmentDefault>): Quat => {
  if (segment.capsule === 'ACROSS') return axisAngle([0, 0, 1], -Math.PI / 2);
  if (segment.direction === 'DOWN') return axisAngle([1, 0, 0], Math.PI);
  if (segment.direction === 'FORWARD') return axisAngle([1, 0, 0], Math.PI / 2);
  return [0, 0, 0, 1];
};

/** The two axes square to a capsule's (unit, along the rig's axes) */
const crossAxes = (axis: Readonly<Vec3>): [Vec3, Vec3] =>
  Math.abs(axis[0]) > 0.9
    ? [
        [0, 1, 0],
        [0, 0, 1],
      ]
    : Math.abs(axis[1]) > 0.9
      ? [
          [1, 0, 0],
          [0, 0, 1],
        ]
      : [
          [1, 0, 0],
          [0, 1, 0],
        ];

const toVector = (v: Readonly<Vec3>): PhysVector => ({ x: v[0], y: v[1], z: v[2] });
const toRotation = (q: Readonly<Quat>): PhysRotation => ({ x: q[0], y: q[1], z: q[2], w: q[3] });

/** A segment as the plan resolves it on the rig */
type Resolved = {
  id: RagdollSegmentId;
  def: Readonly<RagdollSegmentDefault>;
  bone: number;
  parent: number;
  toward: number;
  isOnLastParent: boolean;
};

/**
 * The segments the rig has, a parent before its children: each enabled one whose bone it maps; a
 * segment whose bone another has is left out. Null with the roles a required one lacks.
 */
const resolveSegments = (
  input: RagdollPlanInput,
  hands: boolean
): { segments: Resolved[]; missing?: undefined } | { segments?: undefined; missing: string[] } => {
  const indexOf = new Map(input.rig.names.map((name, i) => [name, i]));
  const boneOf = (def: Readonly<RagdollSegmentDefault>) => {
    for (const role of def.bone) {
      const name = input.roles[role];
      const bone = name === undefined ? undefined : indexOf.get(name);
      if (bone !== undefined) return bone;
    }
    return -1;
  };
  const bones = new Map<RagdollSegmentId, number>();
  const missing: string[] = [];
  for (const id of RAGDOLL_SEGMENT_IDS) {
    const def = HUMANOID_RAGDOLL_SEGMENTS[id];
    const isEnabled = def.enabled || (hands && (id === 'LEFT_HAND' || id === 'RIGHT_HAND'));
    const bone = boneOf(def);
    if (bone < 0) {
      if (def.required) missing.push(def.bone.join(' or '));
      continue;
    }
    if (isEnabled) bones.set(id, bone);
  }
  if (missing.length) return { missing };
  // A segment whose bone a required one has goes (one spine bone: the chest, no abdomen)
  for (const [id, bone] of bones) {
    if (HUMANOID_RAGDOLL_SEGMENTS[id].required) continue;
    for (const [other, otherBone] of bones) {
      if (other !== id && otherBone === bone && HUMANOID_RAGDOLL_SEGMENTS[other].required) {
        bones.delete(id);
        break;
      }
    }
  }
  const segments: Resolved[] = [];
  const order = new Map<RagdollSegmentId, number>();
  const first = (ids: readonly RagdollSegmentId[] | undefined) => {
    for (const id of ids ?? []) if (order.has(id)) return id;
    return undefined;
  };
  for (const id of RAGDOLL_SEGMENT_IDS) {
    const bone = bones.get(id);
    if (bone === undefined) continue;
    const def = HUMANOID_RAGDOLL_SEGMENTS[id];
    const parentId = first(def.parent);
    if (def.parent && parentId === undefined) {
      missing.push(`${id}'s parent (${def.parent.join(' or ')})`);
      continue;
    }
    order.set(id, segments.length);
    segments.push({
      id,
      def,
      bone,
      parent: parentId === undefined ? -1 : order.get(parentId)!,
      toward: -1,
      isOnLastParent:
        parentId !== undefined && def.parent!.length > 1 && parentId === def.parent!.at(-1),
    });
  }
  if (missing.length) return { missing };
  // Toward a segment after it too (the pelvis toward the abdomen)
  for (const segment of segments) {
    for (const id of segment.def.toward ?? []) {
      const i = segments.findIndex((s) => s.id === id);
      if (i >= 0) {
        segment.toward = i;
        break;
      }
    }
  }
  return { segments };
};

/** Each bone's segment (an index into `segments`; -1 above the pelvis): its own when it's a
 * segment's first bone, else its parent's. The rig lists parents first. */
const getBoneSegments = (rig: RagdollPlanInput['rig'], segments: readonly Resolved[]) => {
  const bySegmentBone = new Map(segments.map((s, i) => [s.bone, i]));
  const boneSegments = new Int16Array(rig.parents.length).fill(-1);
  for (let bone = 0; bone < rig.parents.length; bone++) {
    const own = bySegmentBone.get(bone);
    const parent = rig.parents[bone];
    boneSegments[bone] = own ?? (parent < 0 ? -1 : boneSegments[parent]);
  }
  return boneSegments;
};

/** Every mesh's vertices skinned by the rest pose, by the segment carrying most of each one's
 * weight (3 numbers a vertex, the rig's space) */
const collectSegmentVertices = (
  input: RagdollPlanInput,
  worldMatrices: Float32Array,
  boneSegments: Int16Array,
  count: number
) => {
  const vertices: number[][] = Array.from({ length: count }, () => []);
  const shares = new Float64Array(count);
  for (const mesh of input.meshes) {
    const skinMatrices = new Float32Array(mesh.joints.length * MATRIX_FLOATS);
    computeSkinMatrices(worldMatrices, mesh.joints, mesh.inverseBindMatrices, skinMatrices);
    const skinned = new Float32Array(mesh.positions.length);
    skinPositions(mesh.positions, mesh.skinIndex, mesh.skinWeight, skinMatrices, skinned);
    for (let v = 0; v < skinned.length / 3; v++) {
      shares.fill(0);
      for (let k = 0; k < 4; k++) {
        const weight = mesh.skinWeight[v * 4 + k];
        if (weight <= 0) continue;
        const segment = boneSegments[mesh.joints[mesh.skinIndex[v * 4 + k]]];
        if (segment >= 0) shares[segment] += weight;
      }
      let best = -1;
      for (let s = 0; s < count; s++)
        if (shares[s] > 0 && (best < 0 || shares[s] > shares[best])) best = s;
      if (best >= 0) vertices[best].push(skinned[v * 3], skinned[v * 3 + 1], skinned[v * 3 + 2]);
    }
  }
  return vertices;
};

/** A capsule fitted to a segment's vertices in the reference posture (relative to its first
 * bone's place there) */
type Fit = { centre: Vec3; radius: number; halfHeight: number };

/**
 * The capsule round a segment's vertices (`points`, the reference posture, relative to its joint):
 * along `axis`, from `span` (a limb's joint to joint) or the vertices' extent, through the joint's
 * line (`isOnBone`) or their centre, its radius the geometric mean of their two half widths across
 * it (5th to 95th percentile) over the middle three fifths of its length, × `radiusScale`: a
 * circle's radius, an ellipse's mean, and unlike a percentile of their distances not moved by how
 * the mesh's vertices are spread (a low-poly chest's few).
 */
const fitCapsule = (
  points: readonly Vec3[],
  axis: Readonly<Vec3>,
  span: readonly [number, number] | undefined,
  isOnBone: boolean,
  radiusScale: number
): Fit => {
  const [u, w] = crossAxes(axis);
  const along = Float64Array.from(points, (p) => dot(p, axis));
  let low = span?.[0] ?? percentile(along.slice(), 0.02);
  let high = span?.[1] ?? percentile(along.slice(), 0.98);
  if (!points.length) {
    // Nothing to fit: a thin capsule on the joint's line
    const radius = Math.max(0.02, (high - low) / 4);
    return {
      centre: scale(axis, (low + high) / 2),
      radius,
      halfHeight: Math.max(0, (high - low) / 2 - radius),
    };
  }
  if (high <= low) high = low + 1e-3;
  const margin = (high - low) / 5;
  const middle = points.filter((p) => {
    const t = dot(p, axis);
    return t >= low + margin && t <= high - margin;
  });
  const band = middle.length ? middle : points;
  const us = Float64Array.from(band, (p) => dot(p, u));
  const ws = Float64Array.from(band, (p) => dot(p, w));
  const u0 = percentile(us, 0.05);
  const u1 = percentile(us, 0.95);
  const w0 = percentile(ws, 0.05);
  const w1 = percentile(ws, 0.95);
  const cu = isOnBone ? 0 : (u0 + u1) / 2;
  const cw = isOnBone ? 0 : (w0 + w1) / 2;
  const radius = Math.max(0.005, radiusScale * Math.sqrt(((u1 - u0) / 2) * ((w1 - w0) / 2)));
  if (span === undefined) {
    low = Math.min(low, high - 2 * radius);
  }
  const centre = add(add(scale(axis, (low + high) / 2), scale(u, cu)), scale(w, cw));
  return { centre, radius, halfHeight: Math.max(0, (high - low) / 2 - radius) };
};

/** A ball joint's or a hinge's ranges on a side, in radians, with its centre */
const getJointRanges = (joint: RagdollJointDefault) => {
  if (joint.type === 'REVOLUTE') {
    const [min, max] = joint.limits;
    return { centre: [((min + max) / 2) * DEGREES, 0, 0] as [number, number, number] };
  }
  const mid = ([min, max]: readonly [number, number]) => ((min + max) / 2) * DEGREES;
  return {
    centre: [mid(joint.limits.AngX), mid(joint.limits.AngY), mid(joint.limits.AngZ)] as [
      number,
      number,
      number,
    ],
  };
};

/**
 * A joint's params from its default: anchors at the child's first bone, the frames from the
 * bodies' reference rotations (x along the child's direction or the hinge's axis, `frame1` turned
 * to the centre), the limits about the centre, friction on every axis, no contacts between its
 * bodies.
 */
const makeJoint = (
  joint: RagdollJointDefault,
  direction: Readonly<Vec3>,
  anchor1: Readonly<Vec3>,
  anchor2: Readonly<Vec3>,
  parentReference: Readonly<Quat>,
  childReference: Readonly<Quat>,
  friction: number
): Pick<RagdollJointPlan, 'params' | 'ranges' | 'centre'> => {
  const { centre } = getJointRanges(joint);
  const motor = { targetVel: 0, damping: friction };
  if (joint.type === 'REVOLUTE') {
    const hinge = normalize(joint.axis as Vec3);
    const frame = frameFromAxis(hinge);
    return {
      params: {
        type: 'REVOLUTE',
        anchor1: toVector(anchor1),
        anchor2: toVector(anchor2),
        axis: toVector(rotate(conjugate(parentReference), hinge)),
        frame1: toRotation(
          mulQuat(mulQuat(conjugate(parentReference), frame), axisAngle([1, 0, 0], centre[0]))
        ),
        frame2: toRotation(mulQuat(conjugate(childReference), frame)),
        limits: {
          min: joint.limits[0] * DEGREES - centre[0],
          max: joint.limits[1] * DEGREES - centre[0],
        },
        motor,
        contactsEnabled: false,
      },
      ranges: [joint.limits[0], joint.limits[1]],
      centre,
    };
  }
  const frame = frameFromBone(direction);
  const { AngX, AngY, AngZ } = joint.limits;
  const about = (range: readonly [number, number], mid: number) => ({
    min: range[0] * DEGREES - mid,
    max: range[1] * DEGREES - mid,
  });
  return {
    params: {
      type: 'SPHERICAL',
      anchor1: toVector(anchor1),
      anchor2: toVector(anchor2),
      frame1: toRotation(
        mulQuat(
          mulQuat(conjugate(parentReference), frame),
          centreRotation(centre[0], centre[1], centre[2])
        )
      ),
      frame2: toRotation(mulQuat(conjugate(childReference), frame)),
      limits: {
        AngX: about(AngX, centre[0]),
        AngY: about(AngY, centre[1]),
        AngZ: about(AngZ, centre[2]),
      },
      motors: { AngX: motor, AngY: motor, AngZ: motor },
      contactsEnabled: false,
    },
    ranges: { AngX: [AngX[0], AngX[1]], AngY: [AngY[0], AngY[1]], AngZ: [AngZ[0], AngZ[1]] },
    centre,
  };
};

/** A bone's rest pose in the rig's space, its scale left out */
type BonePose = (bone: number) => { position: Vec3; rotation: Quat };

/**
 * A segment's body at the rest pose: its axis (to the segment it runs toward, else along its
 * bone), the turn onto its direction that gives the reference posture, its capsule fitted there,
 * and its pose at rest and in its bone's frame.
 */
const placeBody = (
  input: RagdollPlanInput,
  segments: readonly Resolved[],
  segment: Resolved,
  list: readonly number[],
  bonePose: BonePose,
  radiusScale: number
) => {
  const { position: start, rotation: boneRotation } = bonePose(segment.bone);
  const direction = DIRECTIONS[segment.def.direction];
  let restAxis: Vec3;
  let span: [number, number] | undefined;
  if (segment.toward >= 0) {
    const end = bonePose(segments[segment.toward].bone).position;
    restAxis = normalize(sub(end, start), direction);
    span = [0, length(sub(end, start))];
  } else {
    const lengthAxis: [number, number, number] = [0, 1, 0];
    writeBoneLengthAxis(input.rig, input.roles, segment.bone, lengthAxis);
    restAxis = normalize(rotate(boneRotation, lengthAxis), direction);
  }
  // The reference posture: the rest turned the shortest way onto the direction
  const turn = shortestArc(restAxis, direction);
  const points: Vec3[] = [];
  for (let i = 0; i < list.length; i += 3) {
    points.push(rotate(turn, [list[i] - start[0], list[i + 1] - start[1], list[i + 2] - start[2]]));
  }
  const isAcross = segment.def.capsule === 'ACROSS';
  const isLimb = segment.def.group !== 'SPINE' && segment.def.group !== 'HEAD';
  const fit = fitCapsule(
    points,
    isAcross ? [1, 0, 0] : direction,
    isAcross ? undefined : span,
    isLimb && span !== undefined,
    radiusScale
  );
  const reference = getReferenceRotation(segment.def);
  const unturn = conjugate(turn);
  const restPosition = add(start, rotate(unturn, fit.centre));
  const restRotation = mulQuat(unturn, reference);
  const toBone = conjugate(boneRotation);
  return {
    segment,
    start,
    direction,
    reference,
    restPosition,
    restRotation,
    fit,
    offsetPosition: rotate(toBone, sub(restPosition, start)),
    offsetRotation: mulQuat(toBone, restRotation),
    vertexCount: list.length / 3,
  };
};

/**
 * Each body's mass: its segment's share, a segment left out giving its share to the one carrying
 * its bone (else its parent), the shares over their sum × the total, then toward all alike.
 */
const getSegmentMasses = (
  input: RagdollPlanInput,
  segments: readonly Resolved[],
  boneSegments: Int16Array,
  totalMass: number,
  uniformity: number
) => {
  const shares = segments.map((s) => s.def.massPercent);
  const indexOf = new Map(input.rig.names.map((name, i) => [name, i]));
  for (const id of RAGDOLL_SEGMENT_IDS) {
    if (segments.some((s) => s.id === id)) continue;
    const def = HUMANOID_RAGDOLL_SEGMENTS[id];
    let receiver = -1;
    for (const role of def.bone) {
      const name = input.roles[role];
      const bone = name === undefined ? undefined : indexOf.get(name);
      if (bone !== undefined) {
        receiver = boneSegments[bone];
        break;
      }
    }
    for (const parentId of receiver < 0 ? def.parent ?? [] : []) {
      receiver = segments.findIndex((s) => s.id === parentId);
      if (receiver >= 0) break;
    }
    if (receiver >= 0) shares[receiver] += def.massPercent;
  }
  const shareSum = shares.reduce((sum, share) => sum + share, 0);
  return shares.map(
    (share) => totalMass * ((1 - uniformity) * (share / shareSum) + uniformity / segments.length)
  );
};

/**
 * Makes a humanoid rig's ragdoll body plan: a capsule body per segment (the pelvis, the abdomen,
 * the chest, the head, the upper and lower arms, the upper and lower legs, the feet; the hands with
 * `hands`) fitted to the vertices its bones carry in the rest pose, its mass by de Leva's
 * fractions (a quarter of the way toward all alike by default), and its joint to its parent with anatomical limits about a reference posture (the
 * figure standing, its arms down), so a T-pose and an A-pose rig get the same joints.
 * @returns the plan, or an error naming the roles the rig lacks
 * @remarks Made once per rig and kept: it skins every vertex on the CPU. A body's pose follows its
 * bone (`offset` in the bone's frame); the joints' params lack only their bodies' ids.
 * @example
 * ```ts
 * const result = createRagdollPlan({ rig, roles, meshes }, { totalMass: 80 });
 * if (result.error !== undefined) console.warn(result.error);
 * else console.log(result.plan.bodies.map((b) => `${b.segment}: ${b.mass.toFixed(1)} kg`));
 * ```
 */
export const createRagdollPlan = (
  input: RagdollPlanInput,
  opts: RagdollPlanOptions = {}
): { plan: RagdollPlan; error?: undefined } | { plan?: undefined; error: string } => {
  const totalMass = opts.totalMass ?? 70;
  const uniformity = Math.min(1, Math.max(0, opts.massUniformity ?? 0.25));
  const radiusScale = opts.radiusScale ?? 1;
  const angularDamping = opts.angularDamping ?? 2;
  const friction = opts.jointFriction ?? 0.5;
  const resolved = resolveSegments(input, opts.hands ?? false);
  if (resolved.missing) {
    return { error: `the rig has no ragdoll: it lacks ${resolved.missing.join(', ')}` };
  }
  const { segments } = resolved;
  const { rig } = input;
  const worldMatrices = new Float32Array(rig.parents.length * MATRIX_FLOATS);
  computeRigWorldMatrices(rig.parents, rig.restTRS, worldMatrices);
  const rigid = new Float64Array(7);
  const bonePose = (bone: number) => {
    decomposeRigidMatrix(worldMatrices, bone * MATRIX_FLOATS, rigid);
    return {
      position: [rigid[0], rigid[1], rigid[2]] as Vec3,
      rotation: [rigid[3], rigid[4], rigid[5], rigid[6]] as Quat,
    };
  };
  const boneSegments = getBoneSegments(rig, segments);
  const vertices = collectSegmentVertices(input, worldMatrices, boneSegments, segments.length);

  const bodies = segments.map((segment, s) =>
    placeBody(input, segments, segment, vertices[s], bonePose, radiusScale)
  );
  const masses = getSegmentMasses(input, segments, boneSegments, totalMass, uniformity);

  const bonesOf = segments.map((segment, s) => {
    const list = [segment.bone];
    for (let bone = 0; bone < boneSegments.length; bone++) {
      if (boneSegments[bone] === s && bone !== segment.bone) list.push(bone);
    }
    return list;
  });

  const joints: RagdollJointPlan[] = [];
  for (let s = 0; s < segments.length; s++) {
    const segment = segments[s];
    if (segment.parent < 0) continue;
    const joint = (segment.isOnLastParent && segment.def.jointOnLastParent) || segment.def.joint;
    if (!joint) continue;
    const parent = bodies[segment.parent];
    const child = bodies[s];
    const point = child.start;
    joints.push({
      parent: segment.parent,
      child: s,
      ...makeJoint(
        joint,
        child.direction,
        rotate(conjugate(parent.restRotation), sub(point, parent.restPosition)),
        rotate(conjugate(child.restRotation), sub(point, child.restPosition)),
        parent.reference,
        child.reference,
        friction
      ),
    });
  }

  return {
    plan: {
      bodies: bodies.map(
        (body, s): RagdollBodyPlan => ({
          segment: body.segment.id,
          group: body.segment.def.group,
          bone: body.segment.bone,
          bones: bonesOf[s],
          parent: body.segment.parent,
          offset: {
            position: toVector(body.offsetPosition),
            rotation: toRotation(body.offsetRotation),
          },
          reference: toRotation(body.reference),
          radius: body.fit.radius,
          halfHeight: body.fit.halfHeight,
          mass: masses[s],
          angularDamping,
          vertexCount: body.vertexCount,
        })
      ),
      joints,
      totalMass: masses.reduce((sum, mass) => sum + mass, 0),
    },
  };
};

/**
 * A body's pose in the rig's space: its position and its rotation.
 * @internal
 */
export type RagdollBodyPose = { position: Vec3; rotation: Quat };

/**
 * Each body's pose for the rig's bones' world matrices (16 floats a bone, the rig's space): its
 * bone's matrix without its scale × its offset.
 * @internal
 */
export const getRagdollBodyPoses = (
  plan: RagdollPlan,
  worldMatrices: ArrayLike<number>
): RagdollBodyPose[] => {
  const rigid = new Float64Array(7);
  return plan.bodies.map((body) => {
    decomposeRigidMatrix(worldMatrices, body.bone * MATRIX_FLOATS, rigid);
    const rotation: Quat = [rigid[3], rigid[4], rigid[5], rigid[6]];
    const { position: p, rotation: r } = body.offset;
    return {
      position: add([rigid[0], rigid[1], rigid[2]], rotate(rotation, [p.x, p.y, p.z])),
      rotation: mulQuat(rotation, [r.x, r.y, r.z, r.w]),
    };
  });
};

/**
 * Each body's pose in the reference posture (its rotation the plan's `reference`, each child placed
 * by its joint's anchors on its parent), the pelvis at `pelvis`: the figure standing with its arms
 * down.
 * @internal
 */
export const getRagdollReferencePoses = (
  plan: RagdollPlan,
  pelvis: Readonly<Vec3> = [0, 0, 0]
): RagdollBodyPose[] => {
  const poses: RagdollBodyPose[] = [];
  plan.bodies.forEach((body, b) => {
    const rotation: Quat = [body.reference.x, body.reference.y, body.reference.z, body.reference.w];
    if (body.parent < 0) {
      poses.push({ position: [...pelvis], rotation });
      return;
    }
    const joint = plan.joints.find((j) => j.child === b)!;
    const parent = poses[body.parent];
    const a1 = joint.params.anchor1;
    const a2 = joint.params.anchor2;
    const point = add(parent.position, rotate(parent.rotation, [a1.x, a1.y, a1.z]));
    poses.push({ position: sub(point, rotate(rotation, [a2.x, a2.y, a2.z])), rotation });
  });
  return poses;
};

/**
 * A joint's angles in degrees for its bodies' rotations, as Rapier's limits read them (the joint
 * frames' relative rotation, each axis `2 asin` of its quaternion part) plus its centre: a ball
 * joint's `[AngX, AngY, AngZ]`, a hinge's `[angle, 0, 0]`. Inside `ranges` is inside its limits
 * exactly; as the anatomical angle it's exact for a hinge and about one axis, a few degrees off
 * when a centre turns about several (a T-pose's arm, 90° out: 86.9°).
 * @internal
 */
export const measureRagdollJoint = (
  joint: RagdollJointPlan,
  parentRotation: Readonly<Quat>,
  childRotation: Readonly<Quat>
): [number, number, number] => {
  const { frame1: f1, frame2: f2 } = joint.params as {
    frame1: PhysRotation;
    frame2: PhysRotation;
  };
  const world1 = mulQuat(parentRotation, [f1.x, f1.y, f1.z, f1.w]);
  const world2 = mulQuat(childRotation, [f2.x, f2.y, f2.z, f2.w]);
  let r = mulQuat(conjugate(world1), world2);
  if (r[3] < 0) r = [-r[0], -r[1], -r[2], -r[3]];
  const angle = (part: number) => 2 * Math.asin(Math.max(-1, Math.min(1, part)));
  if (joint.params.type === 'REVOLUTE') {
    return [(angle(r[0]) + joint.centre[0]) / DEGREES, 0, 0];
  }
  return [
    (angle(r[0]) + joint.centre[0]) / DEGREES,
    (angle(r[1]) + joint.centre[1]) / DEGREES,
    (angle(r[2]) + joint.centre[2]) / DEGREES,
  ];
};

/**
 * The rig's bones' world matrices at its rest pose (16 floats a bone, the rig's space).
 * @internal
 */
export const getRestWorldMatrices = (rig: RagdollPlanInput['rig']) => {
  const out = new Float32Array((rig.restTRS.length / TRS_FLOATS) * MATRIX_FLOATS);
  computeRigWorldMatrices(rig.parents, rig.restTRS, out);
  return out;
};
