// p387 Phase 3 (section 2), N5, N8
/**
 * The Graph data tab's AnimStates: the selected layer's in a list (added after the selected one,
 * duplicated, removed with the rows naming it, reordered) and the selected AnimState's fields,
 * each only where the schema allows it (no loop nor action on a Phrase; yaw, tilt and height on a
 * base layer's; a reference on an additive layer's; a turn on an ADDITIVE MESH layer's): its name
 * (a rename through its layer's entry, rows and Phrases' `then`), its motion (a slot, a blend
 * space, a Phrase: `_dbg__GraphDataMotionItems.ts`), speed, start phase, loop, `onEnter`, sync,
 * match, yaw, tilt, height, action, reference and turn.
 */
import type { DebuggerPaneItem } from '../../../../debug/DebuggerGUI';
import type { AnimLayerDef, AnimStateDef } from '../../graph/AnimGraphTypes';
import {
  getGraphListItem,
  getSpecItems,
  type FieldSpec,
  type GraphDataHost,
} from './_dbg__GraphDataFields';
import { getSelectedLayer, setLayer } from './_dbg__GraphDataLayerItems';
import {
  getClipMotionItems,
  getFirstNumberFact,
  getMatchItems,
  getMatchKind,
  getPhraseItems,
  getPhraseShape,
  YAW_OPTIONS,
} from './_dbg__GraphDataMotionItems';
import {
  convertMotion,
  createState,
  duplicateState,
  formatOnEnter,
  getFreeName,
  getMotionKind,
  getMotionSlot,
  getStateNameError,
  moveItem,
  parseOnEnter,
  removeState,
  renameState,
  setStateMotion,
  type MotionKind,
} from './_dbg__GraphEdit';

export const STATE_LABELS = {
  name: 'Name',
  motion: 'Motion',
  speed: 'Speed',
  startPhase: 'Start phase',
  loop: 'Loop',
  onEnter: 'On enter',
  sync: 'Sync group',
  match: 'Match',
  yaw: 'Yaw',
  tilt: 'Tilt',
  height: 'Height',
  action: 'Action',
  reference: 'Reference',
  turn: 'Turn',
} satisfies Record<keyof AnimStateDef, string>;

/** The selected AnimState of the selected layer and its index: the pick, else the first */
export const getSelectedState = (host: GraphDataHost) => {
  const found = getSelectedLayer(host);
  if (!found) return null;
  const { states } = found.layer;
  const name = host.getSelected('states');
  const index = Math.max(
    0,
    states.findIndex((state) => state.name === name)
  );
  return states[index] ? { ...found, stateIndex: index, state: states[index] } : null;
};

/** What decides which of the selected AnimState's fields are built */
export const getStateShape = (host: GraphDataHost) => {
  const found = getSelectedState(host);
  if (!found) return 'none';
  const { state, layer, index } = found;
  const { motion } = state;
  const reference = typeof state.reference === 'object' ? 'SLOT' : state.reference ?? '';
  return [
    index,
    layer.blend ?? '',
    layer.space ?? '',
    getMotionKind(motion),
    'phrase' in motion ? getPhraseShape(host, motion.phrase) : '',
    getMatchKind(state.match),
    reference,
  ].join('|');
};

const describeState = (state: AnimStateDef) => {
  const { motion } = state;
  if ('phrase' in motion) {
    const { phrase } = motion;
    return `Phrase: ${phrase.start?.length ?? 0} starts, a loop, ${phrase.stop?.length ?? 0} stops`;
  }
  if ('blend1D' in motion) {
    return `1D over ${motion.blend1D.x}: ${motion.blend1D.points.length} points`;
  }
  if ('blend2D' in motion) {
    return `2D over ${motion.blend2D.x}, ${motion.blend2D.y}: ${motion.blend2D.points.length} points`;
  }
  return motion.slot;
};

const MOTION_KIND_OPTIONS = [
  { label: 'A clip slot', value: 'SLOT' },
  { label: 'A 1D blend space', value: 'BLEND_1D' },
  { label: 'A 2D blend space', value: 'BLEND_2D' },
  { label: 'A Phrase', value: 'PHRASE' },
];

/** Writes the selected layer with its AnimStates changed */
const editStates = (
  host: GraphDataHost,
  change: (layer: AnimLayerDef) => AnimLayerDef,
  label: string
) => {
  const doc = host.getDoc();
  const found = getSelectedLayer(host);
  if (!doc || !found) return false;
  return host.editDoc(setLayer(doc, found.index, change(found.layer)), label);
};

/** The selected AnimState written as `change` makes it */
const writeState = (host: GraphDataHost, change: (state: AnimStateDef) => AnimStateDef) => {
  const found = getSelectedState(host);
  const doc = host.getDoc();
  if (!found || !doc) return null;
  const states = found.layer.states.map((s, i) => (i === found.stateIndex ? change(s) : s));
  return setLayer(doc, found.index, { ...found.layer, states });
};

const getStateSpecs = (
  host: GraphDataHost,
  layerIndex: number,
  layer: AnimLayerDef,
  state: AnimStateDef
): FieldSpec[] => {
  const isPhrase = 'phrase' in state.motion;
  const isBase = layerIndex === 0;
  const isAdditive = layer.blend === 'ADDITIVE';
  const specs: FieldSpec[] = [
    {
      key: 'name',
      label: STATE_LABELS.name,
      hint: 'A rename goes through its layer’s entry, rows and Phrases',
      kind: 'text',
      write: (value, doc) => {
        const found = getSelectedState(host);
        const to = String(value);
        if (!found || to === found.state.name) return null;
        const error = getStateNameError(found.layer, to, found.state.name);
        if (error) return error;
        host.select('states', to);
        return renameState(doc, found.index, found.state.name, to);
      },
    },
    {
      key: '__motionKind',
      label: STATE_LABELS.motion,
      hint: 'What it plays: a slot’s clip, a blend space’s, or a Phrase (starts, a loop, stops)',
      kind: 'select',
      options: () => MOTION_KIND_OPTIONS,
      read: () => {
        const found = getSelectedState(host);
        return found ? getMotionKind(found.state.motion) : 'SLOT';
      },
      write: (value) =>
        writeState(host, (s) => {
          const found = getSelectedState(host)!;
          const others = found.layer.states.filter((other) => other.name !== s.name);
          const then = found.layer.entry !== s.name ? found.layer.entry : others[0]?.name ?? s.name;
          const motion = convertMotion(s.motion, value as MotionKind, {
            axis: getFirstNumberFact(host),
            then,
          });
          return setStateMotion(s, motion);
        }),
    },
    {
      key: 'speed',
      label: STATE_LABELS.speed,
      hint: 'Its clips’ playback rate: a number or a value',
      kind: 'value',
      default: 1,
    },
    {
      key: 'startPhase',
      label: STATE_LABELS.startPhase,
      hint: 'Where a fresh entry starts its clips, 0 to under 1',
      kind: 'number',
      min: 0,
      max: 0.999,
      default: 0,
    },
  ];
  if (!isPhrase) {
    specs.push({
      key: 'loop',
      label: STATE_LABELS.loop,
      kind: 'select',
      default: 'LOOP',
      options: () => ['LOOP', 'PING_PONG', 'ONCE'].map((value) => ({ label: value, value })),
    });
  }
  specs.push(
    {
      key: 'onEnter',
      label: STATE_LABELS.onEnter,
      hint: 'The Vars its entry sets: name = value, by commas',
      kind: 'text',
      read: () => formatOnEnter(getSelectedState(host)?.state.onEnter),
      write: (value) => {
        const parsed = parseOnEnter(String(value));
        if ('error' in parsed) return parsed.error;
        return writeState(host, (s) => {
          const { onEnter: _, ...rest } = s;
          return Object.keys(parsed.value).length ? { ...rest, onEnter: parsed.value } : rest;
        });
      },
    },
    {
      key: 'sync',
      label: STATE_LABELS.sync,
      hint: 'The sync group its clips keep in step with the others of',
      kind: 'select',
      options: () => [
        { label: 'None', value: '' },
        ...Object.keys(host.getDoc()?.syncGroups ?? {}).map((name) => ({
          label: name,
          value: name,
        })),
      ],
    }
  );
  if (isBase) {
    specs.push(
      {
        key: 'yaw',
        label: STATE_LABELS.yaw,
        hint: 'How the visual turns against its body',
        kind: 'select',
        default: 'BODY',
        options: () => YAW_OPTIONS,
      },
      {
        key: 'tilt',
        label: STATE_LABELS.tilt,
        hint: 'How the visual tilts against its body',
        kind: 'select',
        default: 'BODY',
        options: () =>
          ['BODY', 'UPRIGHT', 'GROUND', 'LEAN'].map((value) => ({ label: value, value })),
      },
      {
        key: 'height',
        label: STATE_LABELS.height,
        hint: 'GROUND stands the visual on the floor under its body',
        kind: 'select',
        default: 'BODY',
        options: () => ['BODY', 'GROUND'].map((value) => ({ label: value, value })),
      }
    );
  }
  if (!isPhrase) {
    specs.push({
      key: 'action',
      label: STATE_LABELS.action,
      hint: 'The TRIGGER Fact it plays as an action',
      kind: 'select',
      options: () => [
        { label: 'None', value: '' },
        ...Object.entries(host.getDoc()?.facts ?? {})
          .filter(([, fact]) => fact.type === 'TRIGGER')
          .map(([name]) => ({ label: name, value: name })),
      ],
    });
  }
  if (isAdditive) {
    specs.push({
      key: 'reference',
      label: STATE_LABELS.reference,
      hint: 'Its own reference over its layer’s: the rest, its clip’s first or last frame, a slot at a time',
      kind: 'select',
      options: () => [
        { label: 'Its layer’s', value: '' },
        ...['REST', 'START', 'END'].map((value) => ({ label: value, value })),
        { label: 'A slot at a time', value: 'SLOT' },
      ],
      read: () => {
        const reference = getSelectedState(host)?.state.reference;
        return typeof reference === 'object' ? 'SLOT' : reference;
      },
      write: (value) =>
        writeState(host, (s) => {
          const { reference: _, ...rest } = s;
          if (!value) return rest;
          const slot = getMotionSlot(s.motion) || 'idle';
          return {
            ...rest,
            reference: value === 'SLOT' ? { slot, time: 0 } : (value as 'REST' | 'START' | 'END'),
          };
        }),
    });
    if (layer.space === 'MESH') {
      specs.push({
        key: 'turn',
        label: STATE_LABELS.turn,
        hint: 'Its difference turned about the up, radians positive left: a number or a value',
        kind: 'value',
        default: 0,
      });
    }
  }
  return specs;
};

/** The selected AnimState's fields, its motion's and its match's */
const getSelectedStateItems = (host: GraphDataHost): DebuggerPaneItem[] => {
  const found = getSelectedState(host);
  if (!found) return [];
  const { index, layer, state } = found;
  const getPath = () => {
    const now = getSelectedState(host);
    return now ? ['layers', now.index, 'states', now.stateIndex] : null;
  };
  const getMotionPath = () => {
    const path = getPath();
    return path && [...path, 'motion'];
  };
  const what = () => getSelectedState(host)?.state.name ?? '';
  const kind = getMotionKind(state.motion);
  const syncMarkers = state.sync ? host.getDoc()?.syncGroups?.[state.sync]?.markers ?? [] : [];
  const motionItems =
    kind === 'PHRASE'
      ? getPhraseItems(
          host,
          () => {
            const path = getMotionPath();
            return path && [...path, 'phrase'];
          },
          {
            isBase: index === 0,
            markers: syncMarkers,
            stateNames: () => (getSelectedLayer(host)?.layer.states ?? []).map((s) => s.name),
            what,
          }
        )
      : getClipMotionItems(host, getMotionPath, kind, what);
  const specs = getStateSpecs(host, index, layer, state);
  return [
    ...getSpecItems(host, getPath, specs.slice(0, 2), what),
    ...motionItems,
    ...getSpecItems(host, getPath, specs.slice(2), what),
    ...(kind === 'PHRASE'
      ? []
      : getMatchItems(host, getPath, what, ['SPEED', 'DISTANCE', 'PHASE'])),
    ...(kind === 'PHRASE' ? getMatchItems(host, getPath, what, ['SPEED', 'DISTANCE']) : []),
    ...(typeof state.reference === 'object'
      ? getSpecItems(
          host,
          () => {
            const path = getPath();
            return path && [...path, 'reference'];
          },
          [
            { key: 'slot', label: 'Reference slot', kind: 'text', isRequired: true },
            { key: 'time', label: 'Reference time', kind: 'number', min: 0, unit: 's' },
          ],
          what
        )
      : []),
  ];
};

/** The AnimStates folder's items: the selected layer's list, its buttons, the selected one's fields */
export const getGraphStateItems = (host: GraphDataHost): DebuggerPaneItem[] => {
  const found = getSelectedLayer(host);
  const path = found ? ['layers', found.index, 'states'] : null;
  return [
    getGraphListItem(host, {
      id: 'states',
      label: 'AnimStates',
      path,
      getRows: () =>
        (getSelectedLayer(host)?.layer.states ?? []).map((state) => ({
          key: state.name,
          title: state.name,
          description: describeState(state),
        })),
      onMove: (from, to) =>
        editStates(
          host,
          (layer) => ({ ...layer, states: moveItem(layer.states, from, to) }),
          `move ${getSelectedLayer(host)?.layer.states[from]?.name ?? 'an AnimState'}`
        ),
      empty: 'No AnimStates.',
    }),
    {
      type: 'button',
      title: 'Add an AnimState',
      disabled: () => !getSelectedLayer(host),
      onClick: () => {
        const selected = getSelectedState(host);
        const names = new Set(getSelectedLayer(host)?.layer.states.map((s) => s.name));
        const name = getFreeName('state', (n) => names.has(n));
        const slot = selected ? getMotionSlot(selected.state.motion) || 'idle' : 'idle';
        const at = (selected?.stateIndex ?? -1) + 1;
        const done = editStates(
          host,
          (layer) => {
            const states = [...layer.states];
            states.splice(at, 0, createState(name, slot));
            return { ...layer, states };
          },
          `add ${name}`
        );
        if (done) host.select('states', name);
      },
    },
    {
      type: 'button',
      title: 'Duplicate the AnimState',
      disabled: () => !getSelectedState(host),
      onClick: () => {
        const selected = getSelectedState(host);
        if (!selected) return;
        const next = duplicateState(selected.layer, selected.stateIndex);
        const name = next.states[selected.stateIndex + 1].name;
        if (editStates(host, () => next, `duplicate ${selected.state.name}`)) {
          host.select('states', name);
        }
      },
    },
    {
      type: 'button',
      title: 'Remove the AnimState',
      disabled: () => (getSelectedLayer(host)?.layer.states.length ?? 0) < 2,
      onClick: () => {
        const selected = getSelectedState(host);
        if (!selected || selected.layer.states.length < 2) return;
        const done = editStates(
          host,
          (layer) => removeState(layer, selected.stateIndex),
          `remove ${selected.state.name} and its rows`
        );
        if (done) host.select('states', null);
      },
    },
    {
      type: 'folder',
      title: 'Selected AnimState',
      content: getSelectedStateItems(host),
    },
  ];
};
