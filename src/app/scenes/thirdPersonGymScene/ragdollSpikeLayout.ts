// p406 Phase 0 spike (docs/plans/p406_ragdoll.md S3, S4): a hand-made 13-body ragdoll and its
// measurements, as plain data and maths (no three, no engine, no imports), so the Node sweep
// (devTools/bench/ragdollSpike.ts) and the gym (_dbg__RagdollSpike.ts) build and measure the same
// one. Phase 2's createRagdollPlan replaces the layout; Phase 8 deletes the spike unless it's
// still worth a run.
//
// A 1.75 m, 70 kg figure standing on y = 0 facing +z, arms down. Every body is unrotated at rest,
// so a joint's frame on both bodies is the same rotation: its x along the bone (parent to child),
// its y the figure's lateral axis (+x), its z their cross product. Rapier's spherical limits are
// per axis of that frame: AngX the twist, AngY the swing about the lateral axis (p401's swing[0],
// about the bone's x), AngZ the other (swing[1]).

export type SpikeVec = { x: number; y: number; z: number };
export type SpikeQuat = { x: number; y: number; z: number; w: number };

export type SpikeSegment = {
  name: string;
  /** The capsule's centre at rest (the body's origin) */
  center: SpikeVec;
  /** The capsule's axis (Rapier's capsules stand on y; the collider is turned for X and Z) */
  axis: 'X' | 'Y' | 'Z';
  halfHeight: number;
  radius: number;
  /** de Leva's fraction of the total mass, % */
  massPercent: number;
};

export type SpikeJointDef = {
  name: string;
  parent: string;
  child: string;
  /** The joint's place at rest */
  anchor: SpikeVec;
} & (
  | {
      kind: 'SPHERICAL';
      /** The bone's direction at rest, parent to child */
      bone: SpikeVec;
      /** p401's swing half-angles, degrees: [about the lateral axis, about the other] */
      swing: [number, number];
      twist: [number, number];
      /**
       * The anatomical ranges (the ANATOMICAL limit sets), degrees, per axis of the frame: the
       * twist (AngX), the swing about the lateral axis (AngY: a limb hanging down swings back for
       * positive, the spine and the neck bend forward, the foot points down) and about the other
       * (AngZ: toward +x for positive, so the right side's is mirrored)
       */
      anatomy: { twist: [number, number]; y: [number, number]; z: [number, number] };
    }
  | {
      kind: 'REVOLUTE';
      /** The hinge axis, signed so that the flexion is a positive angle */
      axis: SpikeVec;
      range: [number, number];
      /** The anatomical range (the ANATOMICAL limit sets), degrees */
      anatomy: [number, number];
    }
);

// --- The layout ---
export const SPIKE_SEGMENTS: SpikeSegment[] = [
  {
    name: 'pelvis',
    center: v(0, 0.98, 0),
    axis: 'X',
    halfHeight: 0.08,
    radius: 0.11,
    massPercent: 11.17,
  },
  {
    name: 'chest',
    center: v(0, 1.28, 0),
    axis: 'Y',
    halfHeight: 0.12,
    radius: 0.15,
    massPercent: 32.29,
  },
  {
    name: 'head',
    center: v(0, 1.62, 0),
    axis: 'Y',
    halfHeight: 0.04,
    radius: 0.1,
    massPercent: 6.94,
  },
  ...(['L', 'R'] as const).flatMap((side): SpikeSegment[] => {
    const s = side === 'L' ? 1 : -1;
    return [
      {
        name: `upperArm${side}`,
        center: v(0.25 * s, 1.31, 0),
        axis: 'Y',
        halfHeight: 0.1,
        radius: 0.045,
        massPercent: 2.71,
      },
      {
        name: `lowerArm${side}`,
        center: v(0.25 * s, 0.99, 0),
        axis: 'Y',
        halfHeight: 0.13,
        radius: 0.04,
        massPercent: 2.23,
      },
      {
        name: `upperLeg${side}`,
        center: v(0.09 * s, 0.71, 0),
        axis: 'Y',
        halfHeight: 0.14,
        radius: 0.07,
        massPercent: 14.16,
      },
      {
        name: `lowerLeg${side}`,
        center: v(0.09 * s, 0.29, 0),
        axis: 'Y',
        halfHeight: 0.15,
        radius: 0.055,
        massPercent: 4.33,
      },
      {
        name: `foot${side}`,
        center: v(0.09 * s, 0.045, 0.04),
        axis: 'Z',
        halfHeight: 0.07,
        radius: 0.045,
        massPercent: 1.37,
      },
    ];
  }),
];

const UP = v(0, 1, 0);
const DOWN = v(0, -1, 0);

export const SPIKE_JOINTS: SpikeJointDef[] = [
  {
    name: 'spine',
    parent: 'pelvis',
    child: 'chest',
    anchor: v(0, 1.08, 0),
    kind: 'SPHERICAL',
    bone: UP,
    swing: [60, 35],
    twist: [-40, 40],
    anatomy: { twist: [-30, 30], y: [-30, 50], z: [-30, 30] },
  },
  {
    name: 'neck',
    parent: 'chest',
    child: 'head',
    anchor: v(0, 1.52, 0),
    kind: 'SPHERICAL',
    bone: UP,
    swing: [60, 35],
    twist: [-50, 50],
    anatomy: { twist: [-60, 60], y: [-45, 50], z: [-35, 35] },
  },
  ...(['L', 'R'] as const).flatMap((side): SpikeJointDef[] => {
    const s = side === 'L' ? 1 : -1;
    // AngZ turns toward +x: outward on the left, inward on the right
    const mirror = ([a, b]: [number, number]): [number, number] => (s > 0 ? [a, b] : [-b, -a]);
    return [
      {
        name: `shoulder${side}`,
        parent: 'chest',
        child: `upperArm${side}`,
        anchor: v(0.25 * s, 1.45, 0),
        kind: 'SPHERICAL',
        bone: DOWN,
        swing: [120, 120],
        twist: [-90, 90],
        // Forward 120°, back 45°; out 90°, in 20°
        anatomy: { twist: [-60, 60], y: [-120, 45], z: mirror([-20, 90]) },
      },
      // The forearm bends forward (+z): about -x
      {
        name: `elbow${side}`,
        parent: `upperArm${side}`,
        child: `lowerArm${side}`,
        anchor: v(0.25 * s, 1.17, 0),
        kind: 'REVOLUTE',
        axis: v(-1, 0, 0),
        range: [-15, 155],
        anatomy: [0, 145],
      },
      {
        name: `hip${side}`,
        parent: 'pelvis',
        child: `upperLeg${side}`,
        anchor: v(0.09 * s, 0.92, 0),
        kind: 'SPHERICAL',
        bone: DOWN,
        swing: [130, 90],
        twist: [-45, 45],
        // Forward 120°, back 20°; out 45°, in 25°
        anatomy: { twist: [-40, 40], y: [-120, 20], z: mirror([-25, 45]) },
      },
      // The shin bends back (-z): about +x
      {
        name: `knee${side}`,
        parent: `upperLeg${side}`,
        child: `lowerLeg${side}`,
        anchor: v(0.09 * s, 0.5, 0),
        kind: 'REVOLUTE',
        axis: v(1, 0, 0),
        range: [-10, 160],
        anatomy: [0, 145],
      },
      {
        name: `ankle${side}`,
        parent: `lowerLeg${side}`,
        child: `foot${side}`,
        anchor: v(0.09 * s, 0.09, 0),
        kind: 'SPHERICAL',
        bone: v(0, 0, 1),
        swing: [95, 55],
        twist: [-50, 50],
        // Down 50°, up 20°; toes out or in 25°, rolled 25°
        anatomy: { twist: [-25, 25], y: [-20, 50], z: [-25, 25] },
      },
    ];
  }),
];

export type SpikeMassCase = 'DELEVA' | 'UNIFORM' | 'LIGHT_LIMBS';

/**
 * Which limits the joints get: p401's (all, all but the spherical joints' twists, swings or the
 * hinges' ranges, or none; the measures keep every limit), or the anatomical ranges, as they are
 * or centred (the parent's frame turned to the ranges' centre, so each axis's range is ± its half
 * about 0: the largest angle Rapier's limits meet is the half range, not its far end)
 */
export type SpikeLimitSet =
  | 'ALL'
  | 'NO_TWIST'
  | 'NO_SWING'
  | 'NO_HINGE'
  | 'NONE'
  | 'ANATOMICAL'
  | 'ANATOMICAL_CENTRED';
export const SPIKE_LIMIT_SETS: SpikeLimitSet[] = [
  'ALL',
  'NO_TWIST',
  'NO_SWING',
  'NO_HINGE',
  'NONE',
  'ANATOMICAL',
  'ANATOMICAL_CENTRED',
];
export const SPIKE_MASS_CASES: SpikeMassCase[] = ['DELEVA', 'UNIFORM', 'LIGHT_LIMBS'];
export const SPIKE_TOTAL_MASS = 70;

/** A body to make: its pose and its capsule, with the density that gives its mass */
export type SpikeBody = {
  name: string;
  position: SpikeVec;
  rotation: SpikeQuat;
  halfHeight: number;
  radius: number;
  /** The collider's rotation in the body (a capsule stands on y) */
  colliderRotation: SpikeQuat;
  mass: number;
  density: number;
};

/** A joint to make, in the bodies' local spaces, the angles in radians */
export type SpikeJoint = {
  name: string;
  parent: number;
  child: number;
  anchor1: SpikeVec;
  anchor2: SpikeVec;
} & (
  | {
      kind: 'SPHERICAL';
      /** The joint's frame in the parent (the child's, turned to the range's centre when centred) */
      frame1: SpikeQuat;
      /** The joint's frame in the child: x along the bone (the bodies are unrotated at rest) */
      frame2: SpikeQuat;
      /** Rapier's per-axis limits: ANG_X the twist, ANG_Y and ANG_Z the swing's halves */
      limits: { axis: 'ANG_X' | 'ANG_Y' | 'ANG_Z'; min: number; max: number }[];
      swing: [number, number];
      twist: [number, number];
    }
  | {
      kind: 'REVOLUTE';
      axis: SpikeVec;
      /** The range the measures hold it to, about the axis from the rest pose */
      range: [number, number];
      /** The limits Rapier gets (the range, less the centre when centred); null for none */
      limits: [number, number] | null;
      /** Its frames when centred (x along the axis, the parent's turned by the centre), else
       * Rapier's own from the axis */
      frames: { frame1: SpikeQuat; frame2: SpikeQuat } | null;
    }
);

export type SpikeRagdoll = { bodies: SpikeBody[]; joints: SpikeJoint[] };

const DEG = Math.PI / 180;

/** The mass of each segment for a case: de Leva's, the same for all, or de Leva's with the feet
 * and the lower arms halved and the chest given the difference (the worst ratio) */
const getSegmentMass = (segment: SpikeSegment, masses: SpikeMassCase, totalMass: number) => {
  if (masses === 'UNIFORM') return totalMass / SPIKE_SEGMENTS.length;
  const mass = (segment.massPercent / 100) * totalMass;
  if (masses === 'DELEVA') return mass;
  const isLight = segment.name.startsWith('foot') || segment.name.startsWith('lowerArm');
  if (isLight) return mass / 2;
  if (segment.name !== 'chest') return mass;
  const halved = SPIKE_SEGMENTS.filter(
    (s) => s.name.startsWith('foot') || s.name.startsWith('lowerArm')
  ).reduce((sum, s) => sum + (s.massPercent / 100) * totalMass, 0);
  return mass + halved / 2;
};

const capsuleVolume = (halfHeight: number, radius: number) =>
  Math.PI * radius * radius * (2 * halfHeight) + (4 / 3) * Math.PI * radius ** 3;

const COLLIDER_ROTATIONS: Record<SpikeSegment['axis'], SpikeQuat> = {
  // y onto x: -90° about z; y onto z: 90° about x
  X: { x: 0, y: 0, z: -Math.SQRT1_2, w: Math.SQRT1_2 },
  Y: { x: 0, y: 0, z: 0, w: 1 },
  Z: { x: Math.SQRT1_2, y: 0, z: 0, w: Math.SQRT1_2 },
};

/**
 * The ragdoll at `origin` (its feet's centre on the floor at rest), turned by `rotation` about that
 * point, with the masses of `masses`.
 */
export const buildSpikeRagdoll = (opts: {
  origin: SpikeVec;
  rotation?: SpikeQuat;
  masses?: SpikeMassCase;
  totalMass?: number;
  /** The largest swing Rapier's limits allow on either axis, degrees (p401's cone, which the
   * measures keep, is left as it is) */
  swingCap?: number;
  limitSet?: SpikeLimitSet;
}): SpikeRagdoll => {
  const limitSet = opts.limitSet ?? 'ALL';
  const swingCap = (opts.swingCap ?? 180) * DEG;
  const rotation = opts.rotation ?? { x: 0, y: 0, z: 0, w: 1 };
  const masses = opts.masses ?? 'DELEVA';
  const totalMass = opts.totalMass ?? SPIKE_TOTAL_MASS;
  const bodies = SPIKE_SEGMENTS.map((segment): SpikeBody => {
    const mass = getSegmentMass(segment, masses, totalMass);
    return {
      name: segment.name,
      position: add(opts.origin, rotate(rotation, segment.center)),
      rotation,
      halfHeight: segment.halfHeight,
      radius: segment.radius,
      colliderRotation: COLLIDER_ROTATIONS[segment.axis],
      mass,
      density: mass / capsuleVolume(segment.halfHeight, segment.radius),
    };
  });
  const indexOf = (name: string) => SPIKE_SEGMENTS.findIndex((s) => s.name === name);
  const joints = SPIKE_JOINTS.map((def): SpikeJoint => {
    const parent = indexOf(def.parent);
    const child = indexOf(def.child);
    const base = {
      name: def.name,
      parent,
      child,
      anchor1: sub(def.anchor, SPIKE_SEGMENTS[parent].center),
      anchor2: sub(def.anchor, SPIKE_SEGMENTS[child].center),
    };
    const isAnatomical = limitSet === 'ANATOMICAL' || limitSet === 'ANATOMICAL_CENTRED';
    const isCentred = limitSet === 'ANATOMICAL_CENTRED';
    if (def.kind === 'REVOLUTE') {
      const range: [number, number] = isAnatomical
        ? [def.anatomy[0] * DEG, def.anatomy[1] * DEG]
        : [def.range[0] * DEG, def.range[1] * DEG];
      const centre = isCentred ? (range[0] + range[1]) / 2 : 0;
      const isLimited = limitSet !== 'NO_HINGE' && limitSet !== 'NONE';
      const axisFrame = frameFromAxis(def.axis);
      return {
        ...base,
        kind: 'REVOLUTE',
        axis: def.axis,
        range,
        limits: isLimited ? [range[0] - centre, range[1] - centre] : null,
        frames: isCentred
          ? { frame1: mul(axisFrame, axisAngle(v(1, 0, 0), centre)), frame2: axisFrame }
          : null,
      };
    }
    const swing: [number, number] = [def.swing[0] * DEG, def.swing[1] * DEG];
    const twist: [number, number] = [def.twist[0] * DEG, def.twist[1] * DEG];
    const frame = frameFromBone(def.bone);
    if (isAnatomical) {
      const rad = ([a, b]: [number, number]): [number, number] => [a * DEG, b * DEG];
      const ranges = {
        ANG_X: rad(def.anatomy.twist),
        ANG_Y: rad(def.anatomy.y),
        ANG_Z: rad(def.anatomy.z),
      };
      const centreOf = ([a, b]: [number, number]) => (isCentred ? (a + b) / 2 : 0);
      const centres = {
        ANG_X: centreOf(ranges.ANG_X),
        ANG_Y: centreOf(ranges.ANG_Y),
        ANG_Z: centreOf(ranges.ANG_Z),
      };
      const centre = mul(
        mul(axisAngle(v(0, 1, 0), centres.ANG_Y), axisAngle(v(0, 0, 1), centres.ANG_Z)),
        axisAngle(v(1, 0, 0), centres.ANG_X)
      );
      return {
        ...base,
        kind: 'SPHERICAL',
        frame1: mul(frame, centre),
        frame2: frame,
        swing,
        twist,
        limits: (['ANG_X', 'ANG_Y', 'ANG_Z'] as const).map((axis) => ({
          axis,
          min: ranges[axis][0] - centres[axis],
          max: ranges[axis][1] - centres[axis],
        })),
      };
    }
    return {
      ...base,
      kind: 'SPHERICAL',
      frame1: frame,
      frame2: frame,
      swing,
      twist,
      limits: [
        { axis: 'ANG_X' as const, min: twist[0], max: twist[1] },
        {
          axis: 'ANG_Y' as const,
          min: -Math.min(swing[0], swingCap),
          max: Math.min(swing[0], swingCap),
        },
        {
          axis: 'ANG_Z' as const,
          min: -Math.min(swing[1], swingCap),
          max: Math.min(swing[1], swingCap),
        },
      ].filter(({ axis }) =>
        limitSet === 'NONE'
          ? false
          : limitSet === 'NO_TWIST'
            ? axis !== 'ANG_X'
            : limitSet === 'NO_SWING'
              ? axis === 'ANG_X'
              : true
      ),
    };
  });
  return { bodies, joints };
};

// --- Measuring (S4) ---

/** A body's pose and velocities, as a reader has them */
export type SpikeBodyState = {
  position: SpikeVec;
  rotation: SpikeQuat;
  linvel: SpikeVec;
  angvel: SpikeVec;
};

/** One joint's measure: its worst limit excess (radians) and its anchor gap (m) */
export type SpikeJointMeasure = {
  /** Past p401's limit: the swing's ellipse and the twist's range */
  excess: number;
  /** Past Rapier's own limits: each axis of the frame alone, as Rapier's solver takes them
   * (the joint quaternion's component against sin(limit / 2): a box, not an ellipse) */
  axisExcess: number;
  gap: number;
};

/**
 * How far a joint is past its limits (radians, 0 inside), and how far apart its two anchors are,
 * for the bodies' states. A spherical joint's relative rotation in its frame is split into a twist
 * about the bone and a swing, the swing checked against the ellipse of its two half-angles;
 * a revolute joint's is its angle about the axis against the range, plus anything off the axis.
 */
export const measureSpikeJoint = (
  joint: SpikeJoint,
  parent: SpikeBodyState,
  child: SpikeBodyState
): SpikeJointMeasure => {
  const anchor1 = add(parent.position, rotate(parent.rotation, joint.anchor1));
  const anchor2 = add(child.position, rotate(child.rotation, joint.anchor2));
  const gap = length(sub(anchor1, anchor2));
  const relative = mul(conj(parent.rotation), child.rotation);
  if (joint.kind === 'REVOLUTE') {
    const q = positiveW(relative);
    const along = q.x * joint.axis.x + q.y * joint.axis.y + q.z * joint.axis.z;
    const angle = 2 * Math.atan2(along, q.w);
    const off = Math.hypot(
      q.x - along * joint.axis.x,
      q.y - along * joint.axis.y,
      q.z - along * joint.axis.z
    );
    const offAngle = 2 * Math.asin(Math.min(1, off));
    const excess = Math.max(outside(angle, joint.range), offAngle);
    return { excess, axisExcess: excess, gap };
  }
  // p401's cone, about the child's frame (the rest pose)
  const q = positiveW(mul(mul(conj(joint.frame2), relative), joint.frame2));
  // Twist about x, swing the rest (q = swing * twist)
  const twistNorm = Math.hypot(q.w, q.x);
  const twist =
    twistNorm < 1e-9
      ? { x: 0, y: 0, z: 0, w: 1 }
      : { x: q.x / twistNorm, y: 0, z: 0, w: q.w / twistNorm };
  const twistAngle = 2 * Math.atan2(twist.x, twist.w);
  const swing = positiveW(mul(q, conj(twist)));
  const sin = Math.hypot(swing.y, swing.z);
  let swingExcess = 0;
  if (sin > 1e-9) {
    const angle = 2 * Math.atan2(sin, swing.w);
    const ay = swing.y / sin;
    const az = swing.z / sin;
    const largest = 1 / Math.hypot(ay / joint.swing[0], az / joint.swing[1]);
    swingExcess = Math.max(0, angle - largest);
  }
  // Rapier's limits, about the joint's frames as Rapier has them
  const r = positiveW(mul(mul(conj(joint.frame1), relative), joint.frame2));
  let axisExcess = 0;
  for (const { axis, min, max } of joint.limits) {
    const part = axis === 'ANG_X' ? r.x : axis === 'ANG_Y' ? r.y : r.z;
    const angle = 2 * Math.asin(Math.max(-1, Math.min(1, part)));
    axisExcess = Math.max(axisExcess, outside(angle, [min, max]));
  }
  return { excess: Math.max(swingExcess, outside(twistAngle, joint.twist)), axisExcess, gap };
};

/** The figures of S4 over a run, fed a frame at a time */
export type SpikeRunStats = {
  peakSpeed: number;
  peakExcess: number;
  peakExcessJoint: string;
  peakAxisExcess: number;
  peakAxisExcessJoint: string;
  peakGap: number;
  /** Over the rest window only */
  restExcess: number;
  restAxisExcess: number;
  restGap: number;
  restLinear: number;
  restAngular: number;
  /** Bodies asleep at the last sample */
  asleep: number;
  bodies: number;
};

export const createSpikeRunStats = (): SpikeRunStats => ({
  peakSpeed: 0,
  peakExcess: 0,
  peakExcessJoint: '',
  peakAxisExcess: 0,
  peakAxisExcessJoint: '',
  peakGap: 0,
  restExcess: 0,
  restAxisExcess: 0,
  restGap: 0,
  restLinear: 0,
  restAngular: 0,
  asleep: 0,
  bodies: 0,
});

/** Adds a ragdoll's states at one sample to the stats (`isRest`: in the rest window) */
export const sampleSpikeRagdoll = (
  stats: SpikeRunStats,
  ragdoll: SpikeRagdoll,
  states: SpikeBodyState[],
  isRest: boolean
) => {
  for (const state of states) {
    const speed = length(state.linvel);
    stats.peakSpeed = Math.max(stats.peakSpeed, speed);
    if (isRest) {
      stats.restLinear = Math.max(stats.restLinear, speed);
      stats.restAngular = Math.max(stats.restAngular, length(state.angvel));
    }
  }
  for (const joint of ragdoll.joints) {
    const { excess, axisExcess, gap } = measureSpikeJoint(
      joint,
      states[joint.parent],
      states[joint.child]
    );
    if (axisExcess > stats.peakAxisExcess) {
      stats.peakAxisExcess = axisExcess;
      stats.peakAxisExcessJoint = joint.name;
    }
    if (excess > stats.peakExcess) {
      stats.peakExcess = excess;
      stats.peakExcessJoint = joint.name;
    }
    stats.peakGap = Math.max(stats.peakGap, gap);
    if (isRest) {
      stats.restExcess = Math.max(stats.restExcess, excess);
      stats.restAxisExcess = Math.max(stats.restAxisExcess, axisExcess);
      stats.restGap = Math.max(stats.restGap, gap);
    }
  }
};

// --- Maths ---
function v(x: number, y: number, z: number): SpikeVec {
  return { x, y, z };
}

const add = (a: SpikeVec, b: SpikeVec) => v(a.x + b.x, a.y + b.y, a.z + b.z);
const sub = (a: SpikeVec, b: SpikeVec) => v(a.x - b.x, a.y - b.y, a.z - b.z);
const cross = (a: SpikeVec, b: SpikeVec) =>
  v(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
const length = (a: SpikeVec) => Math.hypot(a.x, a.y, a.z);

const outside = (angle: number, [min, max]: [number, number]) =>
  angle < min ? min - angle : angle > max ? angle - max : 0;

export const mul = (a: SpikeQuat, b: SpikeQuat): SpikeQuat => ({
  x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
  y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
  z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
  w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
});

const conj = (q: SpikeQuat): SpikeQuat => ({ x: -q.x, y: -q.y, z: -q.z, w: q.w });
const positiveW = (q: SpikeQuat): SpikeQuat =>
  q.w < 0 ? { x: -q.x, y: -q.y, z: -q.z, w: -q.w } : q;

export const rotate = (q: SpikeQuat, p: SpikeVec): SpikeVec => {
  const r = mul(mul(q, { x: p.x, y: p.y, z: p.z, w: 0 }), conj(q));
  return v(r.x, r.y, r.z);
};

/** A unit quaternion from an angle about an axis (unit) */
export const axisAngle = (axis: SpikeVec, angle: number): SpikeQuat => {
  const s = Math.sin(angle / 2);
  return { x: axis.x * s, y: axis.y * s, z: axis.z * s, w: Math.cos(angle / 2) };
};

/** The frame whose x is the bone, y the lateral axis (+x, or +y for a bone along x), z x × y */
const frameFromBone = (bone: SpikeVec): SpikeQuat => {
  const xAxis = bone;
  const lateral = Math.abs(bone.x) > 0.9 ? v(0, 1, 0) : v(1, 0, 0);
  const zAxis = cross(xAxis, lateral);
  const yAxis = cross(zAxis, xAxis);
  return fromBasis(xAxis, yAxis, zAxis);
};

/** A frame whose x is the (unit) axis, as a revolute joint's: any y square to it */
const frameFromAxis = (axis: SpikeVec): SpikeQuat => {
  const other = Math.abs(axis.y) > 0.9 ? v(1, 0, 0) : v(0, 1, 0);
  const zAxis = normalize(cross(axis, other));
  const yAxis = cross(zAxis, axis);
  return fromBasis(axis, yAxis, zAxis);
};

const normalize = (a: SpikeVec) => {
  const l = length(a);
  return v(a.x / l, a.y / l, a.z / l);
};

/** The rotation whose columns are the three axes (orthonormal, right-handed) */
const fromBasis = (x: SpikeVec, y: SpikeVec, z: SpikeVec): SpikeQuat => {
  const [m00, m11, m22] = [x.x, y.y, z.z];
  const trace = m00 + m11 + m22;
  if (trace > 0) {
    const s = 0.5 / Math.sqrt(trace + 1);
    return { w: 0.25 / s, x: (y.z - z.y) * s, y: (z.x - x.z) * s, z: (x.y - y.x) * s };
  }
  if (m00 > m11 && m00 > m22) {
    const s = 2 * Math.sqrt(1 + m00 - m11 - m22);
    return { w: (y.z - z.y) / s, x: 0.25 * s, y: (y.x + x.y) / s, z: (z.x + x.z) / s };
  }
  if (m11 > m22) {
    const s = 2 * Math.sqrt(1 + m11 - m00 - m22);
    return { w: (z.x - x.z) / s, x: (y.x + x.y) / s, y: 0.25 * s, z: (z.y + y.z) / s };
  }
  const s = 2 * Math.sqrt(1 + m22 - m00 - m11);
  return { w: (x.y - y.x) / s, x: (z.x + x.z) / s, y: (z.y + y.z) / s, z: 0.25 * s };
};
