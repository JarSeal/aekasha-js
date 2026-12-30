// p387 Phase 3 (section 2), N8
/**
 * The Graph data tab's pose modifiers: the graph's ordered list (added after the selected one,
 * removed, reordered: the order they run in) and the selected modifier's fields, its type's own
 * (a type changed keeps the weight, its blend time and the layer, the rest its new type's
 * defaults), each left out at its default. Each type's keys have a field (`MODIFIER_LABELS`); the
 * types' own fields are `_dbg__GraphDataModifierSpecs.ts`'.
 */
import type { DebuggerPaneItem } from '../../../../debug/DebuggerGUI';
import type {
  AnimHandWallDef,
  AnimModifierDef,
  AnimModifierType,
  AnimSpringChainDef,
} from '../../graph/AnimGraphTypes';
import { HAND_WALL_DEFAULTS } from '../../graph/HandIkCompile';
import {
  getGraphListItem,
  getSpecItems,
  type FieldSpec,
  type GraphDataHost,
} from './_dbg__GraphDataFields';
import type { JsonPath } from './_dbg__AssetDraft';
import {
  getModifierIndex,
  getModifiers,
  getTypeSpecs,
  MODIFIER_HINTS,
  MODIFIER_LABELS,
} from './_dbg__GraphDataModifierSpecs';
import { createModifier, moveItem, MODIFIER_TYPES } from './_dbg__GraphEdit';

export { MODIFIER_LABELS } from './_dbg__GraphDataModifierSpecs';

// p405 Phase 1
/** A `SPRING_CHAIN`'s wind's own keys' labels */
export const WIND_LABELS = { x: 'Wind x', y: 'Wind y', z: 'Wind z' } satisfies Record<
  keyof NonNullable<AnimSpringChainDef['wind']>,
  string
>;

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

// p404 Phase 4
/** A `HAND_IK`'s wall's own keys' labels */
export const WALL_LABELS = {
  reach: 'Reach',
  minReach: 'Least reach',
  drop: 'Drop',
  along: 'Along',
  fingers: 'Fingers',
  maxAngle: 'Max angle',
  halfLife: 'Half-life',
  castBack: 'Cast back',
} satisfies Record<keyof AnimHandWallDef, string>;

/** The direction's own keys' labels */
export const DIRECTION_LABELS = { left: 'Left', forward: 'Forward' } satisfies Record<
  'left' | 'forward',
  string
>;

/** What decides which of the selected modifier's fields are built: its index and type */
export const getModifierShape = (host: GraphDataHost) => {
  const index = getModifierIndex(host);
  return index < 0 ? 'none' : `${index}|${getModifiers(host)[index].type}`;
};

const writeModifiers = (host: GraphDataHost, modifiers: AnimModifierDef[], label: string) =>
  host.edit(['modifiers'], modifiers.length ? modifiers : undefined, label);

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
  if (type === 'HAND_IK') {
    items.push({
      type: 'folder',
      title: MODIFIER_LABELS.wall,
      content: getWallItems(host, getPath, what),
    });
  }
  if (type === 'SPRING_CHAIN') {
    items.push(
      {
        type: 'folder',
        title: MODIFIER_LABELS.wind,
        content: getSpecItems(host, getPath, getWindSpecs(host, getPath, what), what),
      },
      {
        label: MODIFIER_LABELS.colliders,
        hint: 'The spheres and capsules its points are kept out of: edited in the graph’s JSON',
        kind: 'monitor',
        readonly: true,
        interval: 'refresh',
        get: () => {
          const path = getPath();
          const modifier = path && getModifiers(host)[path[1] as number];
          const colliders = modifier?.type === 'SPRING_CHAIN' ? modifier.colliders ?? [] : [];
          return formatColliders(colliders);
        },
      }
    );
  }
  return items;
};

// p405 Phase 1
/** A `SPRING_CHAIN`'s colliders in a line: "a sphere on LEFT_UPPER_LEG · a capsule …" */
const formatColliders = (colliders: NonNullable<AnimSpringChainDef['colliders']>) =>
  colliders.length
    ? colliders
        .map(({ bone, end, radius }) =>
          end === undefined
            ? `a sphere on ${bone} (${radius} m)`
            : `a capsule ${bone} to ${end} (${radius} m)`
        )
        .join(' · ')
    : 'none';

// p405 Phase 1
/** A `SPRING_CHAIN`'s wind per axis: a number, a Fact's or Var's name or an expression, each
 * edit writing the whole `wind` object (empty or 0 leaves an axis out, none left the key out) */
const getWindSpecs = (
  host: GraphDataHost,
  getPath: () => JsonPath | null,
  what: () => string
): FieldSpec[] =>
  (['x', 'y', 'z'] as const).map((axis) => {
    const readWind = () => {
      const path = getPath();
      const modifier = path && getModifiers(host)[path[1] as number];
      return modifier?.type === 'SPRING_CHAIN' ? modifier.wind : undefined;
    };
    return {
      key: `__wind.${axis}`,
      label: WIND_LABELS[axis],
      hint: `The wind’s push along the world’s ${axis}, m/s²: a number or a value`,
      kind: 'value',
      read: () => {
        const value = readWind()?.[axis];
        return value === undefined ? '' : String(value);
      },
      write: (value) => {
        const path = getPath();
        if (!path) return null;
        const text = String(value ?? '').trim();
        const next = { ...(readWind() ?? {}) };
        if (!text || Number(text) === 0) delete next[axis];
        else next[axis] = Number.isFinite(Number(text)) ? Number(text) : text;
        const label = `${what()} wind ${axis}`;
        host.edit([...path, 'wind'], Object.keys(next).length ? next : undefined, label);
        return null;
      },
    };
  });

// p404 Phase 4
/** Each wall key's hint, unit and range (its default the compile's) */
const WALL_FIELDS: Record<
  keyof AnimHandWallDef,
  { hint: string; unit?: string; min?: number; max?: number; step: number }
> = {
  reach: {
    hint: 'The farthest the hand’s place may be from the shoulder, of the arm’s length',
    min: 0.05,
    max: 1,
    step: 0.01,
  },
  minReach: {
    hint: 'The nearest, of the arm’s length: nearer, the body is against the wall',
    min: 0,
    max: 0.95,
    step: 0.01,
  },
  drop: { hint: 'How far under the shoulder’s height the hand goes', unit: 'm', step: 0.01 },
  along: {
    hint: 'How far along the wall from the shoulder, toward the forward and the hand’s side',
    unit: 'm',
    step: 0.01,
  },
  fingers: {
    hint: 'The fingers’ turn from the wall’s up toward Along’s way',
    unit: '°',
    min: -90,
    max: 90,
    step: 1,
  },
  maxAngle: {
    hint: 'The most the wall may turn from facing the shoulder: a wall grazed isn’t leaned on',
    unit: '°',
    min: 1,
    max: 90,
    step: 1,
  },
  halfLife: {
    hint: 'How the wall’s plane eases to a new one (0: at once)',
    unit: 's',
    min: 0,
    step: 0.01,
  },
  castBack: { hint: 'How far behind the shoulder the rays start', unit: 'm', min: 0, step: 0.01 },
};

/** A `HAND_IK`'s Wall folder: "On a wall" (its `wall` given in its target's place, or taken out),
 * then the wall's keys, shown while it has one */
const getWallItems = (
  host: GraphDataHost,
  getPath: () => JsonPath | null,
  what: () => string
): DebuggerPaneItem[] => {
  const readModifier = () => {
    const path = getPath();
    return path && (getModifiers(host)[path[1] as number] as Record<string, unknown> | undefined);
  };
  const toggle: FieldSpec = {
    key: '__wall',
    label: 'On a wall',
    hint: 'The hand flat on a wall its casts find, in its target’s place (a palm socket its Tip)',
    kind: 'switch',
    read: () => readModifier()?.wall !== undefined,
    write: (value) => {
      const path = getPath();
      const modifier = readModifier();
      if (!path || !modifier || (modifier.wall !== undefined) === Boolean(value)) return null;
      const next = { ...modifier };
      if (value) {
        next.wall = {};
        delete next.target;
      } else {
        delete next.wall;
        // The graph's first target back, else one the Problems name until it's declared
        next.target = Object.keys(host.getDoc()?.targets ?? {})[0] ?? 'target';
      }
      host.edit(path, next, `${what()} wall`);
      return null;
    },
  };
  const keys = Object.keys(WALL_LABELS) as (keyof AnimHandWallDef)[];
  const specs = keys.map(
    (key): FieldSpec => ({
      key,
      label: WALL_LABELS[key],
      kind: 'number',
      default: HAND_WALL_DEFAULTS[key],
      ...WALL_FIELDS[key],
    })
  );
  return [
    ...getSpecItems(host, getPath, [toggle], what),
    ...getSpecItems(
      host,
      () => {
        const path = getPath();
        return path && readModifier()?.wall !== undefined ? [...path, 'wall'] : null;
      },
      specs,
      what
    ),
  ];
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
