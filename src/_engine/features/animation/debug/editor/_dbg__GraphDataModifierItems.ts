// p387 Phase 3 (section 2), N8
/**
 * The Graph data tab's pose modifiers: the graph's ordered list (added after the selected one,
 * removed, reordered: the order they run in) and the selected modifier's fields, its type's own
 * (a type changed keeps the weight, its blend time and the layer, the rest its new type's defaults), each left
 * out at its default. Each type's keys have a field (`MODIFIER_LABELS`).
 */
import type { DebuggerPaneItem } from '../../../../debug/DebuggerGUI';
import type { AnimModifierDef, AnimModifierType } from '../../graph/AnimGraphTypes';
import {
  getGraphListItem,
  getSelectedIndex,
  getSpecItems,
  type FieldSpec,
  type GraphDataHost,
} from './_dbg__GraphDataFields';
import type { JsonPath } from './_dbg__AssetDraft';
import type { KeysOfUnion } from './_dbg__GraphDataValueItems';
import { createModifier, moveItem, MODIFIER_TYPES } from './_dbg__GraphEdit';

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
} satisfies Record<KeysOfUnion<AnimModifierDef>, string>;

// p403 Phase 1
/** A `LOOK_AT`'s shares' own keys' labels */
export const SHARE_LABELS = { spine: 'Each spine bone', neck: 'Neck' } satisfies Record<
  'spine' | 'neck',
  string
>;

/** A `LOOK_AT`'s shares' defaults (the compile's) */
const SHARE_DEFAULTS = { spine: 0.1, neck: 0.25 } as const;

// p402 Phase 3
/** A `LIMB_CLAMP`'s margin's own keys' labels */
export const MARGIN_LABELS = { head: 'Head', hands: 'Hands', feet: 'Feet' } satisfies Record<
  'head' | 'hands' | 'feet',
  string
>;

/** A `LIMB_CLAMP`'s margins' defaults (the compile's), metres */
const MARGIN_DEFAULTS = { head: 0.1, hands: 0.04, feet: 0 } as const;

/** The direction's own keys' labels */
export const DIRECTION_LABELS = { left: 'Left', forward: 'Forward' } satisfies Record<
  'left' | 'forward',
  string
>;

const MODIFIER_HINTS: Record<AnimModifierType, string> = {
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
};

/** A `FOOT_IK` on the floor ray's plane: its casts' fields hidden */
const isRayFloor = (obj: Record<string, unknown> | null) => obj?.floor !== 'CASTS';

const getModifiers = (host: GraphDataHost) =>
  (host.getDoc()?.modifiers ?? []) as readonly AnimModifierDef[];

/** The selected modifier's index, -1 for none */
const getModifierIndex = (host: GraphDataHost) =>
  getSelectedIndex(host, 'modifiers', getModifiers(host).length);

/** What decides which of the selected modifier's fields are built: its index and type */
export const getModifierShape = (host: GraphDataHost) => {
  const index = getModifierIndex(host);
  return index < 0 ? 'none' : `${index}|${getModifiers(host)[index].type}`;
};

const writeModifiers = (host: GraphDataHost, modifiers: AnimModifierDef[], label: string) =>
  host.edit(['modifiers'], modifiers.length ? modifiers : undefined, label);

// p401
/** A point or direction's text, `x, y, z`, as its three numbers; null for another text */
const parseVector3 = (text: string): [number, number, number] | null => {
  const parts = text.split(',').map((part) => Number(part.trim()));
  return parts.length === 3 && parts.every(Number.isFinite)
    ? (parts as [number, number, number])
    : null;
};

/** The IK modifiers' bone fields: a role or a bone name */
const getBoneSpecs = (keys: readonly ('root' | 'mid' | 'end' | 'from' | 'to')[]): FieldSpec[] =>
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

/** A key written as a text of `x, y, z` or a name (a `TWO_BONE_IK`'s pole, a `CHAIN_IK`'s tip):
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

/** The specs of a type's own keys, after the weight and the layer */
const getTypeSpecs = (host: GraphDataHost, type: AnimModifierType): FieldSpec[] => {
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
        getVectorOrNameSpec(
          host,
          {
            key: 'pole',
            hint: 'Where the middle joint points: x, y, z in the visual’s frame (+z forward), or a target’s name',
          },
          (pole) => {
            const value = pole as { direction?: readonly number[]; target?: string } | undefined;
            return value?.direction?.join(', ') ?? value?.target ?? '';
          },
          (vector, text) => (vector ? { direction: vector } : { target: text })
        ),
        {
          key: 'matchRotation',
          label: MODIFIER_LABELS.matchRotation,
          hint: 'The end takes a TRANSFORM target’s rotation',
          kind: 'switch',
          default: false,
        },
        {
          key: 'softReach',
          label: MODIFIER_LABELS.softReach,
          hint: 'The share of the limb’s length its reach eases over near full extension',
          kind: 'number',
          min: 0,
          max: 0.99,
          step: 0.01,
          default: 0,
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
        getVectorOrNameSpec(
          host,
          {
            key: 'tip',
            hint: 'What reaches the target: x, y, z in the end bone’s frame, or a rig socket’s name on it',
          },
          (tip) => (Array.isArray(tip) ? tip.join(', ') : typeof tip === 'string' ? tip : ''),
          (vector, text) => vector ?? text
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
  }
};

/** The selected modifier's fields */
const getSelectedModifierItems = (host: GraphDataHost): DebuggerPaneItem[] => {
  const index = getModifierIndex(host);
  if (index < 0) return [];
  const { type } = getModifiers(host)[index];
  const getPath = () => {
    const now = getModifierIndex(host);
    return now < 0 ? null : ['modifiers', now];
  };
  const what = () => {
    const now = getModifierIndex(host);
    return now < 0 ? 'a modifier' : `${getModifiers(host)[now].type} ${now + 1}`;
  };
  const specs: FieldSpec[] = [
    {
      key: 'type',
      label: MODIFIER_LABELS.type,
      hint: MODIFIER_HINTS[type],
      kind: 'select',
      isRequired: true,
      options: () => MODIFIER_TYPES.map((value) => ({ label: value, value })),
      write: (value) => {
        const now = getModifierIndex(host);
        const old = getModifiers(host)[now];
        if (!old || old.type === value) return null;
        const next: Record<string, unknown> = { ...createModifier(value as AnimModifierType) };
        if (old.weight !== undefined) next.weight = old.weight;
        if (old.weightBlendTime !== undefined) next.weightBlendTime = old.weightBlendTime;
        if (old.layer !== undefined) next.layer = old.layer;
        host.edit(['modifiers', now], next, `${what()} type`);
        return null;
      },
    },
    {
      key: 'weight',
      label: MODIFIER_LABELS.weight,
      hint: 'A number, or a NUMBER or BOOL Fact’s or Var’s name, or an expression; 0 skips it',
      kind: 'value',
      allowBool: true,
      default: 1,
    },
    {
      key: 'weightBlendTime',
      label: MODIFIER_LABELS.weightBlendTime,
      hint: 'Seconds its applied weight takes to follow its value (0: at once)',
      kind: 'number',
      min: 0,
      unit: 's',
      default: 0,
    },
    {
      key: 'layer',
      label: MODIFIER_LABELS.layer,
      hint: 'The layer whose AnimStates it reads',
      kind: 'select',
      options: () => [
        { label: 'The base', value: '' },
        ...(host.getDoc()?.layers ?? []).slice(1).map(({ name }) => ({ label: name, value: name })),
      ],
    },
    ...getTypeSpecs(host, type),
  ];
  const items = getSpecItems(host, getPath, specs, what);
  if (type === 'ORIENTATION_WARP') {
    items.push({
      type: 'folder',
      title: MODIFIER_LABELS.direction,
      content: getSpecItems(
        host,
        () => {
          const path = getPath();
          return path && [...path, 'direction'];
        },
        (['left', 'forward'] as const).map(
          (key): FieldSpec => ({
            key,
            label: DIRECTION_LABELS[key],
            hint: `The move’s ${key} speed against the body’s facing: a value`,
            kind: 'value',
            isRequired: true,
          })
        ),
        what
      ),
    });
  }
  if (type === 'LIMB_CLAMP') {
    items.push({
      type: 'folder',
      title: MODIFIER_LABELS.margin,
      content: getSpecItems(host, getPath, getMarginSpecs(host, getPath, what), what),
    });
  }
  if (type === 'LOOK_AT') {
    items.push({
      type: 'folder',
      title: MODIFIER_LABELS.shares,
      content: getSpecItems(host, getPath, getShareSpecs(host, getPath, what), what),
    });
  }
  return items;
};

// p403 Phase 1
/** A `LOOK_AT`'s shares (`{ spine, neck }`, the head the rest): a share's edit writes the object,
 * a default leaving its key out, none left the key out */
const getShareSpecs = (
  host: GraphDataHost,
  getPath: () => JsonPath | null,
  what: () => string
): FieldSpec[] =>
  (['spine', 'neck'] as const).map((key) => {
    const readShares = () => {
      const path = getPath();
      const modifier = path && (getModifiers(host)[path[1] as number] as { shares?: unknown });
      return modifier?.shares as Partial<Record<typeof key, number>> | undefined;
    };
    return {
      key: `__shares.${key}`,
      label: SHARE_LABELS[key],
      hint:
        key === 'spine'
          ? 'Each spine bone’s share of the turn (the head takes the rest)'
          : 'The neck’s share of the turn (the head takes the rest)',
      kind: 'number',
      min: 0,
      max: 1,
      step: 0.05,
      default: SHARE_DEFAULTS[key],
      read: () => readShares()?.[key],
      write: (value) => {
        const path = getPath();
        if (!path) return null;
        const next = { ...(readShares() ?? {}) };
        next[key] = Number(value);
        if (next[key] === SHARE_DEFAULTS[key]) delete next[key];
        const label = `${what()} ${key} share`;
        host.edit([...path, 'shares'], Object.keys(next).length ? next : undefined, label);
        return null;
      },
    };
  });

// p402 Phase 3
/** A `LIMB_CLAMP`'s margin per end: a number for all, or `{ head, hands, feet }`, each shown
 * either way; an end's edit writes the object (a number spread over the three first, one entry;
 * a value at its default left out, none left the key out) */
const getMarginSpecs = (
  host: GraphDataHost,
  getPath: () => JsonPath | null,
  what: () => string
): FieldSpec[] =>
  (['head', 'hands', 'feet'] as const).map((key) => {
    const readMargin = () => {
      const path = getPath();
      const modifier = path && (getModifiers(host)[path[1] as number] as { margin?: unknown });
      return modifier?.margin as number | Partial<Record<typeof key, number>> | undefined;
    };
    return {
      key: `__margin.${key}`,
      label: MARGIN_LABELS[key],
      hint: `The ${key === 'head' ? 'head’s, from the skull’s base' : key === 'hands' ? 'hands’, from the wrist' : 'feet’s, over their rest heights'}`,
      kind: 'number',
      min: 0,
      step: 0.01,
      unit: 'm',
      default: MARGIN_DEFAULTS[key],
      read: () => {
        const margin = readMargin();
        return typeof margin === 'number' ? margin : margin?.[key];
      },
      write: (value) => {
        const path = getPath();
        if (!path) return null;
        const margin = readMargin();
        const label = `${what()} ${key} margin`;
        const next: Partial<Record<typeof key, number>> =
          typeof margin === 'number'
            ? { head: margin, hands: margin, feet: margin }
            : { ...(margin ?? {}) };
        next[key] = Number(value);
        for (const end of ['head', 'hands', 'feet'] as const) {
          if (next[end] === MARGIN_DEFAULTS[end]) delete next[end];
        }
        const isOwnKey = typeof margin === 'object' && Object.keys(next).length > 0;
        if (isOwnKey) {
          // The end's own key, a drag one entry
          host.edit([...path, 'margin', key], next[key], label, `${path.join('.')}.margin.${key}`);
        } else host.edit([...path, 'margin'], Object.keys(next).length ? next : undefined, label);
        return null;
      },
    };
  });

/** The Pose modifiers folder's items: the list, its buttons, the selected one's fields */
export const getGraphModifierItems = (host: GraphDataHost): DebuggerPaneItem[] => [
  getGraphListItem(host, {
    id: 'modifiers',
    label: 'Pose modifiers',
    path: ['modifiers'],
    getRows: () =>
      getModifiers(host).map((modifier, i) => ({
        key: String(i),
        title: modifier.type,
        description: [
          modifier.layer ? `on ${modifier.layer}` : '',
          modifier.weight !== undefined ? `weight ${modifier.weight}` : '',
        ]
          .filter(Boolean)
          .join(' · '),
      })),
    onMove: (from, to) => {
      if (writeModifiers(host, moveItem([...getModifiers(host)], from, to), 'move a modifier')) {
        host.select('modifiers', String(to));
      }
    },
    empty: 'No pose modifiers.',
  }),
  {
    label: 'Add',
    hint: 'A modifier of this type after the selected one',
    kind: 'select',
    options: MODIFIER_TYPES.map((value) => ({ label: value, value })),
    get: () => '',
    set: () => {},
    placeholder: 'Add a modifier…',
    onChange: (value: unknown) => {
      if (!value) return;
      const modifiers = [...getModifiers(host)];
      const at = getModifierIndex(host) + 1 || modifiers.length;
      modifiers.splice(at, 0, createModifier(value as AnimModifierType));
      if (writeModifiers(host, modifiers, `add a ${String(value)}`)) {
        host.select('modifiers', String(at));
      }
    },
  },
  {
    type: 'button',
    title: 'Remove the modifier',
    disabled: () => getModifierIndex(host) < 0,
    onClick: () => {
      const index = getModifierIndex(host);
      if (index < 0) return;
      const modifiers = getModifiers(host).filter((_, i) => i !== index);
      if (writeModifiers(host, modifiers, `remove ${getModifiers(host)[index].type}`)) {
        host.select('modifiers', null);
      }
    },
  },
  { type: 'folder', title: 'Selected modifier', content: getSelectedModifierItems(host) },
];
