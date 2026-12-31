// p387 Phase 3 (section 2), N8; split out of `_dbg__GraphDataModifierItems.ts` in p404 Phase 1
/**
 * The Graph data tab's pose modifiers' fields by type: each type's own keys' specs
 * (`getTypeSpecs`, after the weight, its blend time and the layer), their labels
 * (`MODIFIER_LABELS`: every type's keys have one) and each type's hint. The list and the selected
 * modifier's folders are `_dbg__GraphDataModifierItems.ts`'.
 */
import type { AnimModifierDef, AnimModifierType } from '../../graph/AnimGraphTypes';
import { JIGGLE_DEFAULTS } from '../../graph/JiggleCompile';
import { SPRING_CHAIN_DEFAULTS } from '../../graph/SpringChainCompile';
import { getSelectedIndex, type FieldSpec, type GraphDataHost } from './_dbg__GraphDataFields';
import type { KeysOfUnion } from './_dbg__GraphDataValueItems';

/** Each modifier key's field's label: every type's keys have one, which the tab's test checks */
export const MODIFIER_LABELS = {
  type: 'Type',
  weight: 'Weight',
  weightBlendTime: 'Weight blend time',
  layer: 'Layer',
  clamp: 'Clamp',
  direction: 'Direction',
  maxAngle: 'Max angle',
  maxDistance: 'Max distance',
  blendTime: 'Blend time',
  maxDrop: 'Max drop',
  dropHalfLife: 'Drop half-life',
  floor: 'Floor',
  castUp: 'Cast up',
  castDown: 'Cast down',
  floorHalfLife: 'Floor half-life',
  yaw: 'Yaw',
  root: 'Root bone',
  mid: 'Middle bone',
  end: 'End bone',
  target: 'Target',
  pole: 'Pole',
  matchRotation: 'Match rotation',
  softReach: 'Soft reach',
  from: 'From bone',
  to: 'To bone',
  solver: 'Solver',
  tip: 'Tip',
  iterations: 'Iterations',
  tolerance: 'Tolerance',
  maxStep: 'Max step',
  states: 'AnimStates',
  bones: 'Bones',
  margin: 'Margin',
  shares: 'Shares',
  keepChest: 'Keep chest',
  behind: 'Behind',
  turnRate: 'Turn rate',
  eyes: 'Eyes',
  barrel: 'Barrel',
  maxCorrection: 'Max correction',
  side: 'Side',
  curve: 'Curve',
  wall: 'Wall',
  stiffness: 'Stiffness',
  damping: 'Damping',
  gravity: 'Gravity',
  wind: 'Wind',
  radius: 'Radius',
  colliders: 'Colliders',
  rate: 'Rate',
  bone: 'Bone',
  maxOffset: 'Max offset',
} satisfies Record<KeysOfUnion<AnimModifierDef>, string>;

/** Each modifier type's hint, the Type field's */
export const MODIFIER_HINTS: Record<AnimModifierType, string> = {
  STRIDE_WARP: 'The legs’ stride scaled where the speed match’s clamp leaves the rate',
  ORIENTATION_WARP: 'The hips turned toward the move, the chest keeping the facing',
  FOOT_LOCK: 'A planted foot held in the world through its clip’s contacts',
  FOOT_IK:
    'The feet on the floor the character’s ray or their own casts see, the pelvis lowered to reach it',
  AIM_YAW: 'The spine turned to the aim against the visual',
  TWO_BONE_IK: 'A limb of three bones bent so its end reaches a target',
  CHAIN_IK: 'A line of bones turned so its tip reaches a target, within the rig’s limits',
  LIMB_CLAMP: 'The head, the hands and the feet kept over the floor in the AnimStates it names',
  LOOK_AT: 'The spine, the neck, the head and the eyes turned toward a target, eased',
  AIM_IK: 'The spine turned by what’s left so a held item’s barrel lands on the aim point',
  HAND_IK:
    'An arm’s hand (or a socket on it) put on a grip or flat on a wall, weighted by AnimStates or clip curves',
  SPRING_CHAIN:
    'A line of bones swinging as a spring under gravity, the wind and the body’s motion, kept out of its colliders',
  JIGGLE: 'One bone on a damped spring from its pose, lagging the body’s motion and springing back',
};

/** A `FOOT_IK` on the floor ray's plane: its casts' fields hidden */
const isRayFloor = (obj: Record<string, unknown> | null) => obj?.floor !== 'CASTS';

/** The Graph data tab's graph's modifiers, none without a graph */
export const getModifiers = (host: GraphDataHost) =>
  (host.getDoc()?.modifiers ?? []) as readonly AnimModifierDef[];

/** The selected modifier's index, -1 for none */
export const getModifierIndex = (host: GraphDataHost) =>
  getSelectedIndex(host, 'modifiers', getModifiers(host).length);

// p401
/** A point or direction's text, `x, y, z`, as its three numbers; null for another text */
const parseVector3 = (text: string): [number, number, number] | null => {
  const parts = text.split(',').map((part) => Number(part.trim()));
  return parts.length === 3 && parts.every(Number.isFinite)
    ? (parts as [number, number, number])
    : null;
};

/** The IK modifiers' bone fields: a role or a bone name */
const getBoneSpecs = (
  keys: readonly ('root' | 'mid' | 'end' | 'from' | 'to' | 'bone')[]
): FieldSpec[] =>
  keys.map((key) => ({
    key,
    label: MODIFIER_LABELS[key],
    hint: 'A role (LEFT_UPPER_ARM, …), else a bone’s name in the import',
    kind: 'text',
    isRequired: true,
  }));

/** An IK modifier's target: a select of the graph's targets */
const getTargetSpec = (host: GraphDataHost): FieldSpec => ({
  key: 'target',
  label: MODIFIER_LABELS.target,
  hint: 'One of the graph’s IK targets (its IK targets folder)',
  kind: 'select',
  isRequired: true,
  options: () =>
    Object.keys(host.getDoc()?.targets ?? {}).map((name) => ({ label: name, value: name })),
});

/** A key written as a text of `x, y, z` or a name (a `TWO_BONE_IK`'s or a `HAND_IK`'s pole, a
 * `CHAIN_IK`'s or a `SPRING_CHAIN`'s tip):
 * read as that text, written by `toValue` (undefined takes the key out) at the selected
 * modifier */
const getVectorOrNameSpec = (
  host: GraphDataHost,
  spec: { key: 'pole' | 'tip'; hint: string },
  read: (value: unknown) => string,
  toValue: (vector: [number, number, number] | null, text: string) => unknown
): FieldSpec => ({
  key: spec.key,
  label: MODIFIER_LABELS[spec.key],
  hint: spec.hint,
  kind: 'text',
  read: () => {
    const index = getModifierIndex(host);
    const modifier = getModifiers(host)[index] as Record<string, unknown> | undefined;
    return modifier ? read(modifier[spec.key]) : '';
  },
  write: (value) => {
    const index = getModifierIndex(host);
    if (index < 0) return null;
    const text = String(value).trim();
    const next = text ? toValue(parseVector3(text), text) : undefined;
    host.edit(['modifiers', index, spec.key], next, `modifier ${index + 1} ${spec.key}`);
    return null;
  },
});

/** A two-bone limb's pole: a direction's `x, y, z` in the visual's frame or a target's name */
const getPoleSpec = (host: GraphDataHost, what: string) =>
  getVectorOrNameSpec(
    host,
    {
      key: 'pole',
      hint: `${what}: x, y, z in the visual’s frame (+z forward), or a target’s name`,
    },
    (pole) => {
      const value = pole as { direction?: readonly number[]; target?: string } | undefined;
      return value?.direction?.join(', ') ?? value?.target ?? '';
    },
    (vector, text) => (vector ? { direction: vector } : { target: text })
  );

/** A chain's tip: a point's `x, y, z` in its end's frame or a rig socket's name */
const getTipSpec = (host: GraphDataHost, hint: string) =>
  getVectorOrNameSpec(
    host,
    { key: 'tip', hint },
    (tip) => (Array.isArray(tip) ? tip.join(', ') : typeof tip === 'string' ? tip : ''),
    (vector, text) => vector ?? text
  );

// p405 Phase 1
/** A `SPRING_CHAIN`'s (a `JIGGLE`'s: `defaults`) share of a 1/60 s step: its stiffness or its
 * damping */
const getSpringShareSpec = (
  key: 'stiffness' | 'damping',
  hint: string,
  defaults: { stiffness: number; damping: number } = SPRING_CHAIN_DEFAULTS
): FieldSpec => ({
  key,
  label: MODIFIER_LABELS[key],
  hint,
  kind: 'number',
  min: 0,
  max: 1,
  step: 0.01,
  default: defaults[key],
});

/** A two-bone limb's soft reach */
const SOFT_REACH_SPEC: FieldSpec = {
  key: 'softReach',
  label: MODIFIER_LABELS.softReach,
  hint: 'The share of the limb’s length its reach eases over near full extension',
  kind: 'number',
  min: 0,
  max: 0.99,
  step: 0.01,
  default: 0,
};

/** The specs of a type's own keys, after the weight, its blend time and the layer */
export const getTypeSpecs = (host: GraphDataHost, type: AnimModifierType): FieldSpec[] => {
  switch (type) {
    case 'STRIDE_WARP':
      return [
        {
          key: 'clamp',
          label: MODIFIER_LABELS.clamp,
          hint: 'The stride’s scale’s range: min ≤ 1 ≤ max',
          kind: 'pair',
          default: [0.5, 1.5],
        },
      ];
    case 'ORIENTATION_WARP':
      return [
        {
          key: 'maxAngle',
          label: MODIFIER_LABELS.maxAngle,
          kind: 'number',
          min: 0,
          max: 180,
          unit: '°',
          default: 45,
        },
      ];
    case 'FOOT_LOCK':
      return [
        {
          key: 'maxDistance',
          label: MODIFIER_LABELS.maxDistance,
          hint: 'How far the pose’s foot may get from its lock before it lets go',
          kind: 'number',
          min: 0,
          step: 0.01,
          unit: 'm',
          default: 0.15,
        },
        {
          key: 'blendTime',
          label: MODIFIER_LABELS.blendTime,
          hint: 'A let-go foot’s way back to the pose',
          kind: 'number',
          min: 0,
          step: 0.01,
          unit: 's',
          default: 0.15,
        },
      ];
    case 'FOOT_IK':
      return [
        {
          key: 'maxDrop',
          label: MODIFIER_LABELS.maxDrop,
          hint: 'How far the pelvis may lower for a foot to reach',
          kind: 'number',
          min: 0,
          step: 0.01,
          unit: 'm',
          default: 0.25,
        },
        {
          key: 'dropHalfLife',
          label: MODIFIER_LABELS.dropHalfLife,
          hint: 'How the pelvis’ drop eases',
          kind: 'number',
          min: 0,
          step: 0.01,
          unit: 's',
          default: 0.08,
        },
        {
          key: 'floor',
          label: MODIFIER_LABELS.floor,
          hint: 'RAY: the plane the character’s floor ray sees; CASTS: each foot’s own rays',
          kind: 'select',
          default: 'RAY',
          options: () => ['RAY', 'CASTS'].map((value) => ({ label: value, value })),
        },
        {
          key: 'castUp',
          label: MODIFIER_LABELS.castUp,
          hint: 'How far over each point a foot’s ray starts: the highest step it finds',
          kind: 'number',
          min: 0,
          step: 0.01,
          unit: 'm',
          default: 0.5,
          hidden: isRayFloor,
        },
        {
          key: 'castDown',
          label: MODIFIER_LABELS.castDown,
          hint: 'How far under each point a foot’s ray reaches (left out: the leg’s length)',
          kind: 'number',
          min: 0,
          step: 0.01,
          unit: 'm',
          hidden: isRayFloor,
        },
        {
          key: 'floorHalfLife',
          label: MODIFIER_LABELS.floorHalfLife,
          hint: 'How a foot’s floor eases to a new one (a step’s edge)',
          kind: 'number',
          min: 0,
          step: 0.01,
          unit: 's',
          default: 0.05,
          hidden: isRayFloor,
        },
      ];
    case 'AIM_YAW':
      return [
        {
          key: 'yaw',
          label: MODIFIER_LABELS.yaw,
          hint: 'The aim against the body’s facing, radians positive left: a value',
          kind: 'value',
          isRequired: true,
        },
        {
          key: 'maxAngle',
          label: MODIFIER_LABELS.maxAngle,
          kind: 'number',
          min: 0,
          max: 180,
          unit: '°',
          default: 90,
        },
      ];
    case 'TWO_BONE_IK':
      return [
        ...getBoneSpecs(['root', 'mid', 'end']),
        getTargetSpec(host),
        getPoleSpec(host, 'Where the middle joint points'),
        {
          key: 'matchRotation',
          label: MODIFIER_LABELS.matchRotation,
          hint: 'The end takes a TRANSFORM target’s rotation',
          kind: 'switch',
          default: false,
        },
        SOFT_REACH_SPEC,
      ];
    // p404 Phase 1
    case 'HAND_IK':
      return [
        {
          key: 'side',
          label: MODIFIER_LABELS.side,
          hint: 'The arm: the side’s UPPER_ARM, LOWER_ARM and HAND',
          kind: 'select',
          isRequired: true,
          options: () => ['LEFT', 'RIGHT'].map((value) => ({ label: value, value })),
        },
        {
          ...getTargetSpec(host),
          hint: 'One of the graph’s targets, a TRANSFORM one: where the hand (or its tip) goes',
          // p404 Phase 4: a hand on a wall has none (its Wall folder)
          isRequired: false,
          hidden: (obj) => obj?.wall !== undefined,
        },
        {
          key: 'tip',
          label: MODIFIER_LABELS.tip,
          hint: 'A rig socket on the hand that lands on the target (none: the hand bone itself)',
          kind: 'text',
        },
        getPoleSpec(host, 'Where the elbow points'),
        {
          key: 'matchRotation',
          label: MODIFIER_LABELS.matchRotation,
          hint: 'The hand takes the target’s rotation (off: it keeps its own; a POINT target then)',
          kind: 'switch',
          default: true,
        },
        SOFT_REACH_SPEC,
        {
          key: 'states',
          label: MODIFIER_LABELS.states,
          hint: 'The AnimStates of its layer it applies in, by commas: it fades with their share of the blend (none: every one)',
          kind: 'names',
        },
        {
          key: 'curve',
          label: MODIFIER_LABELS.curve,
          hint: 'A name of its layer’s clips’ ik curves (their clip sets’): its weight follows them (none: not read)',
          kind: 'text',
        },
      ];
    case 'CHAIN_IK':
      return [
        ...getBoneSpecs(['from', 'to']),
        {
          key: 'solver',
          label: MODIFIER_LABELS.solver,
          hint: 'FABRIK for free chains, CCD for hinged ones',
          kind: 'select',
          isRequired: true,
          options: () => ['FABRIK', 'CCD'].map((value) => ({ label: value, value })),
        },
        getTargetSpec(host),
        getTipSpec(
          host,
          'What reaches the target: x, y, z in the end bone’s frame, or a rig socket’s name on it'
        ),
        {
          key: 'iterations',
          label: MODIFIER_LABELS.iterations,
          kind: 'number',
          min: 1,
          max: 100,
          step: 1,
          default: 10,
        },
        {
          key: 'tolerance',
          label: MODIFIER_LABELS.tolerance,
          hint: 'Done when the tip is this near the target',
          kind: 'number',
          min: 0,
          step: 0.001,
          unit: 'm',
          default: 0.001,
        },
        {
          key: 'maxStep',
          label: MODIFIER_LABELS.maxStep,
          hint: 'The largest turn a joint takes a step: CCD’s damping (0 any)',
          kind: 'number',
          min: 0,
          max: 180,
          unit: '°',
          default: 0,
        },
      ];
    case 'LIMB_CLAMP':
      return [
        {
          key: 'states',
          label: MODIFIER_LABELS.states,
          hint: 'The AnimStates of its layer it applies in, by commas: it fades with their share of the blend (none: every one)',
          kind: 'names',
        },
        {
          key: 'bones',
          label: MODIFIER_LABELS.bones,
          hint: 'The ends it keeps over the floor, by commas: HEAD, LEFT_HAND, RIGHT_HAND, LEFT_FOOT, RIGHT_FOOT (none: all five)',
          kind: 'names',
        },
        {
          key: 'floor',
          label: MODIFIER_LABELS.floor,
          hint: 'RAY: the plane the character’s floor ray sees; CASTS: each end’s own ray (a foot takes a casting FOOT_IK’s floor either way)',
          kind: 'select',
          default: 'RAY',
          options: () => ['RAY', 'CASTS'].map((value) => ({ label: value, value })),
        },
        {
          key: 'castUp',
          label: MODIFIER_LABELS.castUp,
          hint: 'How far over each end its ray starts: the deepest an end may be through the floor',
          kind: 'number',
          min: 0,
          step: 0.01,
          unit: 'm',
          default: 0.5,
          hidden: isRayFloor,
        },
        {
          key: 'castDown',
          label: MODIFIER_LABELS.castDown,
          hint: 'How far under each end its ray reaches: an end higher over any floor isn’t clamped',
          kind: 'number',
          min: 0,
          step: 0.01,
          unit: 'm',
          default: 1,
          hidden: isRayFloor,
        },
      ];
    case 'LOOK_AT':
      return [
        { ...getTargetSpec(host), hint: 'One of the graph’s targets: its position is looked at' },
        {
          key: 'keepChest',
          label: MODIFIER_LABELS.keepChest,
          hint: 'A layer (an aim’s) whose weight keeps the chest: the spine’s shares × (1 − its weight)',
          kind: 'select',
          options: () => [
            { label: 'None', value: '' },
            ...(host.getDoc()?.layers ?? []).map(({ name }) => ({ label: name, value: name })),
          ],
        },
        {
          key: 'maxAngle',
          label: MODIFIER_LABELS.maxAngle,
          hint: 'The widest the look turns from the visual’s forward',
          kind: 'number',
          min: 0,
          max: 180,
          unit: '°',
          default: 100,
        },
        {
          key: 'behind',
          label: MODIFIER_LABELS.behind,
          hint: 'A target past the max angle: HOLD looks at the edge, RELEASE eases the look out',
          kind: 'select',
          default: 'RELEASE',
          options: () => ['RELEASE', 'HOLD'].map((value) => ({ label: value, value })),
        },
        {
          key: 'blendTime',
          label: MODIFIER_LABELS.blendTime,
          hint: 'How long its weight takes to ease in or out as the target is set or cleared',
          kind: 'number',
          min: 0,
          step: 0.05,
          unit: 's',
          default: 0.3,
        },
        {
          key: 'turnRate',
          label: MODIFIER_LABELS.turnRate,
          hint: 'The fastest the look’s direction turns',
          kind: 'number',
          min: 1,
          step: 10,
          unit: '°/s',
          default: 360,
        },
        {
          key: 'eyes',
          label: MODIFIER_LABELS.eyes,
          hint: 'The eyes take the rest of the turn when the rig maps LEFT_EYE and RIGHT_EYE',
          kind: 'switch',
          default: true,
        },
      ];
    // p403 Phase 2
    case 'AIM_IK':
      return [
        { ...getTargetSpec(host), hint: 'One of the graph’s targets: the aim point' },
        {
          ...getTargetSpec(host),
          key: 'barrel',
          label: MODIFIER_LABELS.barrel,
          hint: 'A TRANSFORM target the game sets to the held item: its position the muzzle, its +z the barrel',
        },
        {
          key: 'maxCorrection',
          label: MODIFIER_LABELS.maxCorrection,
          hint: 'The largest correction past what the coarse aim did',
          kind: 'number',
          min: 0,
          max: 180,
          unit: '°',
          default: 10,
        },
      ];
    // p405 Phase 1: its wind and colliders are the items module's
    case 'SPRING_CHAIN':
      return [
        ...getBoneSpecs(['from', 'to']),
        getTipSpec(
          host,
          'The chain’s last point: x, y, z in the end bone’s frame, or a rig socket’s name on it (none: its child, else its segment continued)'
        ),
        getSpringShareSpec(
          'stiffness',
          'How much it keeps the clip’s shape, a 1/60 s step’s share (0.1 about 2.2 Hz on a 1.25 m chain): 0 hangs, 1 at 60 steps a second is the clip'
        ),
        getSpringShareSpec('damping', 'The share of its points’ velocity lost a 1/60 s step'),
        {
          key: 'gravity',
          label: MODIFIER_LABELS.gravity,
          hint: 'The gravity on its points, × the app’s',
          kind: 'number',
          step: 0.1,
          default: SPRING_CHAIN_DEFAULTS.gravity,
        },
        {
          key: 'radius',
          label: MODIFIER_LABELS.radius,
          hint: 'The chain’s thickness against its colliders',
          kind: 'number',
          min: 0,
          step: 0.01,
          unit: 'm',
          default: SPRING_CHAIN_DEFAULTS.radius,
        },
        {
          key: 'rate',
          label: MODIFIER_LABELS.rate,
          hint: 'Its steps a second: the same steps at any frame rate, about the same swing at any rate',
          kind: 'number',
          min: 10,
          max: 240,
          step: 1,
          unit: '/s',
          default: SPRING_CHAIN_DEFAULTS.rate,
        },
      ];
    // p405 Phase 2
    case 'JIGGLE':
      return [
        ...getBoneSpecs(['bone']),
        getTipSpec(
          host,
          'The point whose lag turns it: x, y, z in the bone’s frame, or a rig socket’s name on it (none: its child, else its segment continued)'
        ),
        getSpringShareSpec(
          'stiffness',
          'How stiff its spring is: 0.1 swings at about 3 Hz, 1 at about 10',
          JIGGLE_DEFAULTS
        ),
        getSpringShareSpec(
          'damping',
          'The share of its points’ velocity lost a 1/60 s step',
          JIGGLE_DEFAULTS
        ),
        {
          key: 'maxOffset',
          label: MODIFIER_LABELS.maxOffset,
          hint: 'How far its origin may move from the pose’s (0: it only turns)',
          kind: 'number',
          min: 0,
          step: 0.01,
          unit: 'm',
          default: JIGGLE_DEFAULTS.maxOffset,
        },
        {
          key: 'maxAngle',
          label: MODIFIER_LABELS.maxAngle,
          hint: 'How far it may turn from the pose’s direction',
          kind: 'number',
          min: 0,
          max: 180,
          unit: '°',
          default: JIGGLE_DEFAULTS.maxAngle,
        },
        {
          key: 'rate',
          label: MODIFIER_LABELS.rate,
          hint: 'Its steps a second: the same steps at any frame rate',
          kind: 'number',
          min: 10,
          max: 240,
          step: 1,
          unit: '/s',
          default: JIGGLE_DEFAULTS.rate,
        },
      ];
  }
};
