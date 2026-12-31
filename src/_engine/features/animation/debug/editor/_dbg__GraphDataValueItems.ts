// p387 Phase 3 (section 2), N5, N8; the drift's lean p405 Phase 4
/**
 * The Graph data tab's values: the graph's name and description, its Facts (name, type, default,
 * an enum's names), Vars (name, type, initial value), sync groups (their markers in order), Bone
 * masks (their names: their entries are the Skeleton tab's) and the drift's settings (with a
 * `LEAN` AnimState's lean, each edit the whole `lean` object). Each list
 * adds, removes and reorders; a rename goes through the graph (N5: `_dbg__GraphEdit.ts`), so does
 * an enum's name changed in its place. Each type's keys have a field (`*_LABELS`, checked against
 * the types and by the test).
 */
import type { DebuggerPaneItem } from '../../../../debug/DebuggerGUI';
import type {
  AnimDriftDef,
  AnimFactDef,
  AnimGraphDef,
  AnimLeanDef,
  AnimSyncGroupDef,
  AnimTargetDef,
  AnimVarDef,
} from '../../graph/AnimGraphTypes';
import type { Json } from './_dbg__AssetDraft';
import {
  getGraphListItem,
  getSpecItems,
  type FieldSpec,
  type GraphDataHost,
} from './_dbg__GraphDataFields';
import {
  convertFact,
  createFact,
  createVar,
  FACT_TYPES,
  getFreeName,
  getNameError,
  getValueNameError,
  moveItem,
  renameEnumName,
  renameMask,
  renameSyncGroup,
  renameTarget,
  renameValue,
  VAR_TYPES,
  type GraphDoc,
} from './_dbg__GraphEdit';

/** Every key of a union's members */
export type KeysOfUnion<T> = T extends unknown ? keyof T : never;

/** The fields of a graph's own keys: the parts' folders, then the asset's name and description */
export const GRAPH_LABELS = {
  facts: 'Facts',
  vars: 'Vars',
  masks: 'Bone masks',
  syncGroups: 'Sync groups',
  layers: 'Layers',
  modifiers: 'Pose modifiers',
  targets: 'IK targets',
  drift: 'Drift',
} satisfies Record<keyof AnimGraphDef, string>;

// p401
export const TARGET_LABELS = { type: 'Target type' } satisfies Record<keyof AnimTargetDef, string>;

export const FACT_LABELS = {
  type: 'Type',
  default: 'Default',
  names: 'Names',
} satisfies Record<KeysOfUnion<AnimFactDef>, string>;

export const VAR_LABELS = {
  type: 'Type',
  initial: 'Initial',
} satisfies Record<KeysOfUnion<AnimVarDef>, string>;

export const SYNC_GROUP_LABELS = { markers: 'Markers' } satisfies Record<
  keyof AnimSyncGroupDef,
  string
>;

export const DRIFT_LABELS = {
  yawRate: 'Yaw rate',
  maxYaw: 'Max yaw',
  heightHalfLife: 'Height half-life',
  groundReach: 'Ground reach',
  ground: 'Ground',
  lean: 'Lean',
} satisfies Record<keyof AnimDriftDef, string>;

/** A `LEAN` AnimState's lean's own keys' labels */
export const LEAN_LABELS = {
  angle: 'Lean angle',
  acceleration: 'At acceleration',
  maxAngle: 'Max lean',
  halfLife: 'Lean half-life',
} satisfies Record<keyof AnimLeanDef, string>;

// p405 Phase 4
/** Each lean key's hint, unit, range and default (the compile's `LEAN_DEFAULTS`) */
const LEAN_FIELDS: Record<
  keyof AnimLeanDef,
  { hint: string; unit: string; min: number; max?: number; step: number; default: number }
> = {
  angle: {
    hint: 'How far a LEAN AnimState’s visual leans at the acceleration below',
    unit: '°',
    min: 0.1,
    max: 45,
    step: 0.5,
    default: 7,
  },
  acceleration: {
    hint: 'The sideways acceleration (the path’s turn rate × the speed) that leans it the angle above',
    unit: 'm/s²',
    min: 0.1,
    step: 0.5,
    default: 7,
  },
  maxAngle: {
    hint: 'The most it leans: a faster body leans more for the same turn, up to it',
    unit: '°',
    min: 0.1,
    max: 45,
    step: 0.5,
    default: 12,
  },
  halfLife: {
    hint: 'How fast the lean eases toward its target (0 at once)',
    unit: 's',
    min: 0,
    step: 0.01,
    default: 0.15,
  },
};

/** The lean's fields: each edit the whole `lean` object (a default leaving its key out, none left
 * the key out), the drift made by the first */
const getLeanSpecs = (host: GraphDataHost): FieldSpec[] =>
  (Object.keys(LEAN_FIELDS) as (keyof AnimLeanDef)[]).map((key) => {
    const field = LEAN_FIELDS[key];
    return {
      key: `__lean.${key}`,
      label: LEAN_LABELS[key],
      hint: field.hint,
      kind: 'number',
      min: field.min,
      max: field.max,
      step: field.step,
      unit: field.unit,
      default: field.default,
      read: () => host.getDoc()?.drift?.lean?.[key],
      write: (value, doc) => {
        const next: AnimLeanDef = { ...(doc.drift?.lean ?? {}) };
        if (value === undefined || value === field.default) delete next[key];
        else next[key] = Number(value);
        const lean = Object.keys(next).length ? next : undefined;
        const label = `drift ${LEAN_LABELS[key].toLowerCase()}`;
        if (doc.drift) host.edit(['drift', 'lean'], lean, label, `drift.lean.${key}`);
        else if (lean) host.edit(['drift'], { lean }, label);
        return null;
      },
    };
  });

/** A record's entries as a list's rows, moved in their order */
const moveKey = (record: Readonly<Record<string, unknown>>, from: number, to: number) =>
  Object.fromEntries(moveItem(Object.entries(record), from, to));

/** The record of the graph a named list holds, `{}` without one */
/** The graph's records a list edits */
type RecordKey = 'facts' | 'vars' | 'syncGroups' | 'masks' | 'targets';

const getRecord = (doc: GraphDoc | null, key: RecordKey) =>
  (doc?.[key] ?? {}) as Readonly<Record<string, unknown>>;

/** A named list's selected entry's name when the record has it */
const getSelectedName = (host: GraphDataHost, key: RecordKey) => {
  const name = host.getSelected(key);
  return name !== null && name in getRecord(host.getDoc(), key) ? name : null;
};

/** A named list's rows, its add and remove buttons, its move: a part's frame */
const getRecordList = (
  host: GraphDataHost,
  key: RecordKey,
  props: {
    one: string;
    describe: (value: unknown) => string;
    create: (doc: GraphDoc) => { name: string; value: unknown };
  }
): DebuggerPaneItem[] => {
  const write = (record: Record<string, unknown>, label: string) =>
    host.edit([key], Object.keys(record).length || key === 'facts' ? record : undefined, label);
  return [
    getGraphListItem(host, {
      id: key,
      label: GRAPH_LABELS[key],
      path: [key],
      getRows: () =>
        Object.entries(getRecord(host.getDoc(), key)).map(([name, value]) => ({
          key: name,
          title: name,
          description: props.describe(value),
        })),
      onMove: (from, to) =>
        write(moveKey(getRecord(host.getDoc(), key), from, to), `move a ${props.one}`),
      empty: `No ${GRAPH_LABELS[key].toLowerCase()}.`,
    }),
    {
      type: 'button',
      title: `Add a ${props.one}`,
      onClick: () => {
        const doc = host.getDoc();
        if (!doc) return;
        const { name, value } = props.create(doc);
        if (write({ ...getRecord(doc, key), [name]: value }, `add ${name}`)) {
          host.select(key, name);
        }
      },
    },
    {
      type: 'button',
      title: `Remove the ${props.one}`,
      disabled: () => getSelectedName(host, key) === null,
      onClick: () => {
        const name = getSelectedName(host, key);
        if (name === null) return;
        const { [name]: _, ...rest } = getRecord(host.getDoc(), key);
        if (write(rest, `remove ${name}`)) host.select(key, null);
      },
    },
  ];
};

/** A rename's write: the check, then the rename through the graph, the selection following */
const renameWith =
  (
    host: GraphDataHost,
    list: string,
    getError: (doc: GraphDoc, to: string, from: string) => string | null,
    rename: (doc: GraphDoc, from: string, to: string) => GraphDoc
  ) =>
  (value: unknown, doc: GraphDoc) => {
    const from = host.getSelected(list);
    const to = String(value);
    if (from === null || to === from) return null;
    const error = getError(doc, to, from);
    if (error) return error;
    const next = rename(doc, from, to);
    // The selection follows the name (the tab is built again after the write)
    host.select(list, to);
    return next;
  };

const isFactType = (types: readonly string[]) => (obj: Json) => !types.includes(String(obj.type));

const getFactItems = (host: GraphDataHost): DebuggerPaneItem[] => {
  const getPath = () => {
    const name = getSelectedName(host, 'facts');
    return name === null ? null : ['facts', name];
  };
  const specs: FieldSpec[] = [
    {
      key: '__name',
      label: 'Name',
      hint: 'What conditions read it by: a rename goes through the graph',
      kind: 'text',
      read: () => getSelectedName(host, 'facts'),
      write: renameWith(
        host,
        'facts',
        (doc, to, from) => getValueNameError(doc, to, from),
        (doc, from, to) => renameValue(doc, 'facts', from, to)
      ),
    },
    {
      key: 'type',
      label: FACT_LABELS.type,
      hint: 'NUMBER, BOOL, an ENUM of names, or a TRIGGER (true for one evaluation)',
      kind: 'select',
      isRequired: true,
      options: () => FACT_TYPES.map((type) => ({ label: type, value: type })),
      write: (value, doc) => {
        const name = getSelectedName(host, 'facts');
        const fact = name === null ? undefined : doc.facts[name];
        if (!fact || !name) return null;
        const next = convertFact(fact, value as AnimFactDef['type']);
        return { ...doc, facts: { ...doc.facts, [name]: next } };
      },
    },
    {
      key: 'default',
      label: FACT_LABELS.default,
      kind: 'number',
      default: 0,
      hidden: isFactType(['NUMBER']),
    },
    {
      key: 'default',
      label: FACT_LABELS.default,
      kind: 'switch',
      default: false,
      hidden: isFactType(['BOOL']),
    },
    {
      key: 'default',
      label: FACT_LABELS.default,
      hint: 'Its first name without one',
      kind: 'select',
      hidden: isFactType(['ENUM']),
      options: () => {
        const name = getSelectedName(host, 'facts');
        const fact = name === null ? undefined : host.getDoc()?.facts[name];
        const names = fact?.type === 'ENUM' ? fact.names : [];
        return [{ label: 'The first', value: '' }, ...names.map((n) => ({ label: n, value: n }))];
      },
    },
    {
      key: 'names',
      label: FACT_LABELS.names,
      hint: 'By commas, in order. One renamed in its place is renamed in the conditions comparing it',
      kind: 'names',
      isRequired: true,
      hidden: isFactType(['ENUM']),
      write: (value, doc) => {
        const name = getSelectedName(host, 'facts');
        const fact = name === null ? undefined : doc.facts[name];
        if (!fact || fact.type !== 'ENUM' || !name) return null;
        const names = value as string[];
        if (!names.length) return 'An enum Fact needs a name';
        const changed = fact.names.flatMap((n, i) => (names[i] !== n ? [i] : []));
        if (names.length === fact.names.length && changed.length === 1) {
          const i = changed[0];
          if (fact.names.includes(names[i])) return `'${names[i]}' is one of its names already`;
          return renameEnumName(doc, name, fact.names[i], names[i]);
        }
        const { default: def, ...rest } = fact;
        const kept = def !== undefined && names.includes(def) ? { default: def } : {};
        return { ...doc, facts: { ...doc.facts, [name]: { ...rest, names, ...kept } } };
      },
    },
  ];
  return [
    ...getRecordList(host, 'facts', {
      one: 'Fact',
      describe: (value) => {
        const fact = value as AnimFactDef;
        if (fact.type === 'ENUM') return `ENUM: ${fact.names.join(', ')}`;
        return 'default' in fact && fact.default !== undefined
          ? `${fact.type} = ${fact.default}`
          : fact.type;
      },
      create: (doc) => ({
        name: getFreeName('fact', (n) => getValueNameError(doc, n, null) !== null),
        value: createFact('NUMBER'),
      }),
    }),
    {
      type: 'folder',
      title: 'Selected Fact',
      content: getSpecItems(host, getPath, specs, () => getSelectedName(host, 'facts') ?? ''),
    },
  ];
};

const getVarItems = (host: GraphDataHost): DebuggerPaneItem[] => {
  const getPath = () => {
    const name = getSelectedName(host, 'vars');
    return name === null ? null : ['vars', name];
  };
  const specs: FieldSpec[] = [
    {
      key: '__name',
      label: 'Name',
      hint: 'A rename goes through the graph (its conditions and onEnter writes)',
      kind: 'text',
      read: () => getSelectedName(host, 'vars'),
      write: renameWith(
        host,
        'vars',
        (doc, to, from) => getValueNameError(doc, to, from),
        (doc, from, to) => renameValue(doc, 'vars', from, to)
      ),
    },
    {
      key: 'type',
      label: VAR_LABELS.type,
      hint: 'NUMBER, BOOL, or a TIMER (seconds since an onEnter set it)',
      kind: 'select',
      isRequired: true,
      options: () => VAR_TYPES.map((type) => ({ label: type, value: type })),
      write: (value, doc) => {
        const name = getSelectedName(host, 'vars');
        if (!name || !doc.vars?.[name]) return null;
        const type = value as AnimVarDef['type'];
        if (doc.vars[name].type === type) return null;
        return { ...doc, vars: { ...doc.vars, [name]: createVar(type) } };
      },
    },
    {
      key: 'initial',
      label: VAR_LABELS.initial,
      kind: 'number',
      default: 0,
      hidden: isFactType(['NUMBER']),
    },
    {
      key: 'initial',
      label: VAR_LABELS.initial,
      kind: 'switch',
      default: false,
      hidden: isFactType(['BOOL']),
    },
  ];
  return [
    ...getRecordList(host, 'vars', {
      one: 'Var',
      describe: (value) => {
        const v = value as AnimVarDef;
        return 'initial' in v && v.initial !== undefined ? `${v.type} = ${v.initial}` : v.type;
      },
      create: (doc) => ({
        name: getFreeName('var', (n) => getValueNameError(doc, n, null) !== null),
        value: createVar('NUMBER'),
      }),
    }),
    {
      type: 'folder',
      title: 'Selected Var',
      content: getSpecItems(host, getPath, specs, () => getSelectedName(host, 'vars') ?? ''),
    },
  ];
};

const getSyncGroupItems = (host: GraphDataHost): DebuggerPaneItem[] => {
  const getPath = () => {
    const name = getSelectedName(host, 'syncGroups');
    return name === null ? null : ['syncGroups', name];
  };
  const specs: FieldSpec[] = [
    {
      key: '__name',
      label: 'Name',
      hint: 'A rename goes through the AnimStates synced on it',
      kind: 'text',
      read: () => getSelectedName(host, 'syncGroups'),
      write: renameWith(
        host,
        'syncGroups',
        (doc, to, from) => getNameError(Object.keys(doc.syncGroups ?? {}), to, from, 'a group'),
        renameSyncGroup
      ),
    },
    {
      key: 'markers',
      label: SYNC_GROUP_LABELS.markers,
      hint: 'By commas, in their order in a cycle: the first starts it',
      kind: 'names',
      isRequired: true,
    },
  ];
  return [
    ...getRecordList(host, 'syncGroups', {
      one: 'sync group',
      describe: (value) => (value as AnimSyncGroupDef).markers.join(' → '),
      create: (doc) => ({
        name: getFreeName('feet', (n) => n in (doc.syncGroups ?? {})),
        value: { markers: ['footL', 'footR'] },
      }),
    }),
    {
      type: 'folder',
      title: 'Selected sync group',
      content: getSpecItems(host, getPath, specs, () => getSelectedName(host, 'syncGroups') ?? ''),
    },
  ];
};

// p401
const getTargetItems = (host: GraphDataHost): DebuggerPaneItem[] => {
  const getPath = () => {
    const name = getSelectedName(host, 'targets');
    return name === null ? null : ['targets', name];
  };
  const specs: FieldSpec[] = [
    {
      key: '__name',
      label: 'Name',
      hint: 'A rename goes through the IK modifiers reaching for it',
      kind: 'text',
      read: () => getSelectedName(host, 'targets'),
      write: renameWith(
        host,
        'targets',
        (doc, to, from) => getNameError(Object.keys(doc.targets ?? {}), to, from, 'a target'),
        renameTarget
      ),
    },
    {
      key: 'type',
      label: TARGET_LABELS.type,
      hint: 'POINT: a position; TRANSFORM: a position and a rotation (matchRotation reads it)',
      kind: 'select',
      isRequired: true,
      options: () => ['POINT', 'TRANSFORM'].map((value) => ({ label: value, value })),
    },
  ];
  return [
    ...getRecordList(host, 'targets', {
      one: 'target',
      describe: (value) => (value as AnimTargetDef).type,
      create: (doc) => ({
        name: getFreeName('target', (n) => n in (doc.targets ?? {})),
        value: { type: 'POINT' },
      }),
    }),
    {
      type: 'folder',
      title: 'Selected target',
      content: getSpecItems(host, getPath, specs, () => getSelectedName(host, 'targets') ?? ''),
    },
  ];
};

const getMaskItems = (host: GraphDataHost): DebuggerPaneItem[] => {
  const getPath = () => {
    const name = getSelectedName(host, 'masks');
    return name === null ? null : ['masks', name];
  };
  return [
    ...getRecordList(host, 'masks', {
      one: 'Bone mask',
      describe: (value) => {
        const count = (value as unknown[]).length;
        return `${count} entr${count === 1 ? 'y' : 'ies'}`;
      },
      create: (doc) => ({
        name: getFreeName('upperBody', (n) => n in (doc.masks ?? {})),
        value: [{ role: 'SPINE_1', weight: 1 }],
      }),
    }),
    {
      type: 'folder',
      title: 'Selected Bone mask',
      content: [
        ...getSpecItems(
          host,
          getPath,
          [
            {
              key: '__name',
              label: 'Name',
              hint: 'A rename goes through the layers masked by it. Its entries are the Skeleton tab’s',
              kind: 'text',
              read: () => getSelectedName(host, 'masks'),
              write: renameWith(
                host,
                'masks',
                (doc, to, from) => getNameError(Object.keys(doc.masks ?? {}), to, from, 'a mask'),
                renameMask
              ),
            },
          ],
          () => getSelectedName(host, 'masks') ?? ''
        ),
      ],
    },
  ];
};

const getDriftItems = (host: GraphDataHost): DebuggerPaneItem[] =>
  getSpecItems(
    host,
    () => (host.getDoc() ? ['drift'] : null),
    [
      {
        key: 'yawRate',
        label: DRIFT_LABELS.yawRate,
        hint: 'How fast a BODY AnimState’s visual turns back to its body',
        kind: 'number',
        min: 0,
        step: 1,
        unit: '°/s',
        default: 180,
      },
      {
        key: 'maxYaw',
        label: DRIFT_LABELS.maxYaw,
        hint: 'How far a HOLD AnimState’s visual may lag its body',
        kind: 'number',
        min: 0,
        max: 180,
        step: 1,
        unit: '°',
        default: 120,
      },
      {
        key: 'heightHalfLife',
        label: DRIFT_LABELS.heightHalfLife,
        hint: 'How fast a GROUND AnimState’s height eases',
        kind: 'number',
        min: 0,
        unit: 's',
        default: 0.05,
      },
      {
        key: 'groundReach',
        label: DRIFT_LABELS.groundReach,
        hint: 'How far under the capsule a floor stands a GROUND AnimState’s visual',
        kind: 'number',
        min: 0,
        unit: 'm',
        default: 0.8,
      },
      {
        key: 'ground',
        label: DRIFT_LABELS.ground,
        hint: 'RAY: the floor ray’s plane under the body; FEET: the lower foot’s floor (a FOOT_IK on casts)',
        kind: 'select',
        default: 'RAY',
        options: () => ['RAY', 'FEET'].map((value) => ({ label: value, value })),
      },
    ],
    () => 'drift',
    true
  ).concat({
    type: 'folder',
    title: DRIFT_LABELS.lean,
    expanded: false,
    content: getSpecItems(
      host,
      () => (host.getDoc() ? ['drift'] : null),
      getLeanSpecs(host),
      () => 'drift',
      true
    ),
  });

/**
 * The values' folders: the graph's name and description first (unfoldered), then Facts, Vars,
 * Sync groups, Bone masks and Drift.
 */
export const getGraphValueItems = (host: GraphDataHost): DebuggerPaneItem[] => [
  ...getSpecItems(
    host,
    () => (host.getDoc() ? [] : null),
    [
      { key: 'name', label: 'Name', hint: 'Its title in the editor and the Hub', kind: 'text' },
      { key: 'description', label: 'Description', kind: 'multiline' },
    ],
    () => 'graph'
  ),
  { type: 'folder', title: GRAPH_LABELS.facts, content: getFactItems(host) },
  { type: 'folder', title: GRAPH_LABELS.vars, content: getVarItems(host) },
  { type: 'folder', title: GRAPH_LABELS.syncGroups, content: getSyncGroupItems(host) },
  { type: 'folder', title: GRAPH_LABELS.masks, content: getMaskItems(host) },
  { type: 'folder', title: GRAPH_LABELS.targets, content: getTargetItems(host) },
  { type: 'folder', title: GRAPH_LABELS.drift, expanded: false, content: getDriftItems(host) },
];
