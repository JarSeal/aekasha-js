// The humanoid ragdoll's segments (p406 Phase 2 R2, R7): which roles' bones each body carries, its
// direction in the reference posture, its capsule, its share of the mass (de Leva's 1996 male
// fractions, %) and its joint to its parent. The ranges are p406 Phase 0's `ANATOMICAL_CENTRED`
// (the spike's sweep and gym runs held them at 10 solver iterations; p401's cones, about the rest
// pose, pumped energy in on Rapier's per-axis limits), the one spine joint's split between the two.
// Import-free but for types.
import type { BoneRole } from '../graph/AnimGraphTypes';

/**
 * The ragdoll's segments, in the order a plan makes its bodies (a parent before its children).
 */
export const RAGDOLL_SEGMENT_IDS = [
  'PELVIS',
  'ABDOMEN',
  'CHEST',
  'HEAD',
  'LEFT_UPPER_ARM',
  'LEFT_LOWER_ARM',
  'LEFT_HAND',
  'RIGHT_UPPER_ARM',
  'RIGHT_LOWER_ARM',
  'RIGHT_HAND',
  'LEFT_UPPER_LEG',
  'LEFT_LOWER_LEG',
  'LEFT_FOOT',
  'RIGHT_UPPER_LEG',
  'RIGHT_LOWER_LEG',
  'RIGHT_FOOT',
] as const;

/** One of {@link RAGDOLL_SEGMENT_IDS}. */
export type RagdollSegmentId = (typeof RAGDOLL_SEGMENT_IDS)[number];

/** The limb a ragdoll's segment is part of: what a powered ragdoll's strength is set by. */
export type RagdollLimbGroup =
  | 'SPINE'
  | 'HEAD'
  | 'LEFT_ARM'
  | 'RIGHT_ARM'
  | 'LEFT_LEG'
  | 'RIGHT_LEG';

/**
 * A segment's joint to its parent, degrees, in the reference posture (the figure standing, facing
 * +z, its arms hanging down): a ball joint's range per axis of its frame, whose x is the bone (the
 * parent's joint to this segment's next one), y the figure's left (+x) and z x × y; or a hinge's
 * about its axis.
 */
export type RagdollJointDefault =
  | {
      /** A ball joint (Rapier's spherical impulse joint). */
      type: 'SPHERICAL';
      /**
       * Each axis's range: `AngX` the twist about the bone, `AngY` the swing about the figure's
       * left (a limb hanging down swings back for positive, the spine and the neck bend forward,
       * the foot points down), `AngZ` the other swing (toward the figure's left for positive).
       */
      limits: {
        /** The twist's range, degrees. */
        AngX: readonly [number, number];
        /** The swing about the figure's left, degrees. */
        AngY: readonly [number, number];
        /** The swing toward the figure's left, degrees. */
        AngZ: readonly [number, number];
      };
    }
  | {
      /** A hinge (Rapier's revolute impulse joint). */
      type: 'REVOLUTE';
      /** The hinge's axis in the reference posture, signed so that its flexion is positive. */
      axis: readonly [number, number, number];
      /** The range about it, degrees. */
      limits: readonly [number, number];
    };

/**
 * A ragdoll segment's defaults: which bone it starts at, where its body points and how it's shaped,
 * its mass and its joint.
 */
export type RagdollSegmentDefault = {
  /** Its first bone (its body follows it; its joint is at it): the first of these roles the rig
   * maps. The bones below it belong to it until another segment's first bone. */
  bone: readonly BoneRole[];
  /** Its parent: the first of these the plan has. None for the pelvis. */
  parent?: readonly RagdollSegmentId[];
  /** Where its axis runs to: the first bone of the first of these the plan has. None (or none
   * there): it ends the chain, its axis along its bone and its length its vertices'. */
  toward?: readonly RagdollSegmentId[];
  /** Its axis's direction in the reference posture: the rest pose is turned onto it. */
  direction: 'UP' | 'DOWN' | 'FORWARD';
  /** Its capsule along its axis, or across the body (the figure's left to right). */
  capsule: 'ALONG' | 'ACROSS';
  /** Its share of the total mass, %. A segment the plan leaves out gives its share to the one that
   * carries its bones. */
  massPercent: number;
  /** The limb it's part of. */
  group: RagdollLimbGroup;
  /** Its joint to its parent. */
  joint?: RagdollJointDefault;
  /** Its joint when its parent is its last candidate (the chest on the pelvis, with no abdomen:
   * the whole spine's range in one joint). */
  jointOnLastParent?: RagdollJointDefault;
  /** Whether a plan has it unless asked otherwise (the hands: off, in the forearms). */
  enabled: boolean;
  /** Whether a rig without its bone gets no plan. */
  required: boolean;
};

// The spike's one spine joint, pelvis to chest: ±30 / -30..50 / ±30
const SPINE_WHOLE: RagdollJointDefault = {
  type: 'SPHERICAL',
  limits: { AngX: [-30, 30], AngY: [-30, 50], AngZ: [-30, 30] },
};
const SPINE_HALF: RagdollJointDefault = {
  type: 'SPHERICAL',
  limits: { AngX: [-15, 15], AngY: [-15, 25], AngZ: [-15, 15] },
};
// The forearm bends forward (+z): about -x; the shin back: about +x
const ELBOW: RagdollJointDefault = { type: 'REVOLUTE', axis: [-1, 0, 0], limits: [0, 145] };
const KNEE: RagdollJointDefault = { type: 'REVOLUTE', axis: [1, 0, 0], limits: [0, 145] };
// Down 50°, up 20°; the toes out or in 25°, rolled 25°
const ANKLE: RagdollJointDefault = {
  type: 'SPHERICAL',
  limits: { AngX: [-25, 25], AngY: [-20, 50], AngZ: [-25, 25] },
};

/**
 * The engine's ragdoll segments for a humanoid rig (its roles as the toolkit's rigs map them), what
 * a body plan is made from: 14 bodies (the hands in the forearms), or 16 with the hands.
 * @remarks Each joint's ranges are about the reference posture, not the rig's rest pose, so a
 * T-pose and an A-pose rig get the same joints. A ball joint's frame is turned to its ranges'
 * centre (Rapier's per-axis limits are a box, which holds best about 0). The right side's twist and
 * `AngZ` are the left's mirrored. The masses are de Leva's (1996) fractions for a man.
 */
export const HUMANOID_RAGDOLL_SEGMENTS: Readonly<
  Record<RagdollSegmentId, Readonly<RagdollSegmentDefault>>
> = {
  PELVIS: {
    bone: ['HIPS'],
    toward: ['ABDOMEN', 'CHEST'],
    direction: 'UP',
    capsule: 'ACROSS',
    massPercent: 11.17,
    group: 'SPINE',
    enabled: true,
    required: true,
  },
  ABDOMEN: {
    bone: ['SPINE_1', 'SPINE_2'],
    parent: ['PELVIS'],
    toward: ['CHEST'],
    direction: 'UP',
    capsule: 'ACROSS',
    massPercent: 16.33,
    group: 'SPINE',
    joint: SPINE_HALF,
    enabled: true,
    required: false,
  },
  CHEST: {
    bone: ['SPINE_3', 'SPINE_2', 'SPINE_1'],
    parent: ['ABDOMEN', 'PELVIS'],
    toward: ['HEAD'],
    direction: 'UP',
    capsule: 'ACROSS',
    massPercent: 15.96,
    group: 'SPINE',
    joint: SPINE_HALF,
    jointOnLastParent: SPINE_WHOLE,
    enabled: true,
    required: true,
  },
  HEAD: {
    bone: ['NECK', 'HEAD'],
    parent: ['CHEST'],
    direction: 'UP',
    capsule: 'ALONG',
    massPercent: 6.94,
    group: 'HEAD',
    joint: { type: 'SPHERICAL', limits: { AngX: [-60, 60], AngY: [-45, 50], AngZ: [-35, 35] } },
    enabled: true,
    required: true,
  },
  // Forward 120°, back 45°; out 90°, in 20°
  LEFT_UPPER_ARM: {
    bone: ['LEFT_UPPER_ARM'],
    parent: ['CHEST'],
    toward: ['LEFT_LOWER_ARM'],
    direction: 'DOWN',
    capsule: 'ALONG',
    massPercent: 2.71,
    group: 'LEFT_ARM',
    joint: { type: 'SPHERICAL', limits: { AngX: [-60, 60], AngY: [-120, 45], AngZ: [-20, 90] } },
    enabled: true,
    required: true,
  },
  LEFT_LOWER_ARM: {
    bone: ['LEFT_LOWER_ARM'],
    parent: ['LEFT_UPPER_ARM'],
    toward: ['LEFT_HAND'],
    direction: 'DOWN',
    capsule: 'ALONG',
    massPercent: 1.62,
    group: 'LEFT_ARM',
    joint: ELBOW,
    enabled: true,
    required: true,
  },
  // The palm toward the thigh: flexed 80° in, extended 70° out; 20° forward (the thumb's side), 35°
  // back; 45° of the forearm's turn (the elbow is a hinge)
  LEFT_HAND: {
    bone: ['LEFT_HAND'],
    parent: ['LEFT_LOWER_ARM'],
    direction: 'DOWN',
    capsule: 'ALONG',
    massPercent: 0.61,
    group: 'LEFT_ARM',
    joint: { type: 'SPHERICAL', limits: { AngX: [-45, 45], AngY: [-20, 35], AngZ: [-80, 70] } },
    enabled: false,
    required: false,
  },
  RIGHT_UPPER_ARM: {
    bone: ['RIGHT_UPPER_ARM'],
    parent: ['CHEST'],
    toward: ['RIGHT_LOWER_ARM'],
    direction: 'DOWN',
    capsule: 'ALONG',
    massPercent: 2.71,
    group: 'RIGHT_ARM',
    joint: { type: 'SPHERICAL', limits: { AngX: [-60, 60], AngY: [-120, 45], AngZ: [-90, 20] } },
    enabled: true,
    required: true,
  },
  RIGHT_LOWER_ARM: {
    bone: ['RIGHT_LOWER_ARM'],
    parent: ['RIGHT_UPPER_ARM'],
    toward: ['RIGHT_HAND'],
    direction: 'DOWN',
    capsule: 'ALONG',
    massPercent: 1.62,
    group: 'RIGHT_ARM',
    joint: ELBOW,
    enabled: true,
    required: true,
  },
  RIGHT_HAND: {
    bone: ['RIGHT_HAND'],
    parent: ['RIGHT_LOWER_ARM'],
    direction: 'DOWN',
    capsule: 'ALONG',
    massPercent: 0.61,
    group: 'RIGHT_ARM',
    joint: { type: 'SPHERICAL', limits: { AngX: [-45, 45], AngY: [-20, 35], AngZ: [-70, 80] } },
    enabled: false,
    required: false,
  },
  // Forward 120°, back 20°; out 45°, in 25°
  LEFT_UPPER_LEG: {
    bone: ['LEFT_UPPER_LEG'],
    parent: ['PELVIS'],
    toward: ['LEFT_LOWER_LEG'],
    direction: 'DOWN',
    capsule: 'ALONG',
    massPercent: 14.16,
    group: 'LEFT_LEG',
    joint: { type: 'SPHERICAL', limits: { AngX: [-40, 40], AngY: [-120, 20], AngZ: [-25, 45] } },
    enabled: true,
    required: true,
  },
  LEFT_LOWER_LEG: {
    bone: ['LEFT_LOWER_LEG'],
    parent: ['LEFT_UPPER_LEG'],
    toward: ['LEFT_FOOT'],
    direction: 'DOWN',
    capsule: 'ALONG',
    massPercent: 4.33,
    group: 'LEFT_LEG',
    joint: KNEE,
    enabled: true,
    required: true,
  },
  LEFT_FOOT: {
    bone: ['LEFT_FOOT'],
    parent: ['LEFT_LOWER_LEG'],
    direction: 'FORWARD',
    capsule: 'ALONG',
    massPercent: 1.37,
    group: 'LEFT_LEG',
    joint: ANKLE,
    enabled: true,
    required: false,
  },
  RIGHT_UPPER_LEG: {
    bone: ['RIGHT_UPPER_LEG'],
    parent: ['PELVIS'],
    toward: ['RIGHT_LOWER_LEG'],
    direction: 'DOWN',
    capsule: 'ALONG',
    massPercent: 14.16,
    group: 'RIGHT_LEG',
    joint: { type: 'SPHERICAL', limits: { AngX: [-40, 40], AngY: [-120, 20], AngZ: [-45, 25] } },
    enabled: true,
    required: true,
  },
  RIGHT_LOWER_LEG: {
    bone: ['RIGHT_LOWER_LEG'],
    parent: ['RIGHT_UPPER_LEG'],
    toward: ['RIGHT_FOOT'],
    direction: 'DOWN',
    capsule: 'ALONG',
    massPercent: 4.33,
    group: 'RIGHT_LEG',
    joint: KNEE,
    enabled: true,
    required: true,
  },
  RIGHT_FOOT: {
    bone: ['RIGHT_FOOT'],
    parent: ['RIGHT_LOWER_LEG'],
    direction: 'FORWARD',
    capsule: 'ALONG',
    massPercent: 1.37,
    group: 'RIGHT_LEG',
    joint: ANKLE,
    enabled: true,
    required: false,
  },
};
