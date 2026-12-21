// p387 Phase 3 (section 2), N5, N8
/**
 * The Graph data tab's layers: a list (added after the selected one, removed but the base,
 * reordered but the base, which stays first) and the selected layer's fields, each only where the
 * schema allows it (no mask nor blend on the base; a reference on an additive one): its name (a
 * rename through the modifiers naming it), mask, blend, space, weight (a value), its weight's blend
 * time, reference, entry; its AnimStates are the next folder's, its rows the Transition table
 * window's ("Edit its rows…").
 * The selected layer (`getSelectedLayer`) is the base without a pick.
 */
import type { DebuggerPaneItem } from '../../../../debug/DebuggerGUI';
import type { AnimLayerDef } from '../../graph/AnimGraphTypes';
import {
  getGraphListItem,
  getSpecItems,
  GRAPH_PATH_ATTR,
  type FieldSpec,
  type GraphDataHost,
} from './_dbg__GraphDataFields';
import {
  createLayer,
  getFreeName,
  getMotionSlot,
  getNameError,
  moveItem,
  renameLayer,
  type GraphDoc,
} from './_dbg__GraphEdit';

export const LAYER_LABELS = {
  name: 'Name',
  mask: 'Mask',
  blend: 'Blend',
  space: 'Space',
  weight: 'Weight',
  weightBlendTime: 'Weight blend time',
  reference: 'Reference',
  entry: 'Entry',
  states: 'AnimStates',
  transitions: 'Transition table',
} satisfies Record<keyof AnimLayerDef, string>;

/** The selected layer and its index: the pick when the graph has it, else the base */
export const getSelectedLayer = (host: GraphDataHost) => {
  const layers = host.getDoc()?.layers ?? [];
  const name = host.getSelected('layers');
  const found = layers.findIndex((layer) => layer.name === name);
  const index = found >= 0 ? found : layers.length ? 0 : -1;
  return index < 0 ? null : { index, layer: layers[index] };
};

/** A document with one layer replaced */
export const setLayer = (doc: GraphDoc, index: number, layer: AnimLayerDef): GraphDoc => ({
  ...doc,
  layers: doc.layers.map((l, i) => (i === index ? layer : l)),
});

/** What the layers' list says of a layer */
const describeLayer = (layer: AnimLayerDef, index: number) => {
  const blend = index === 0 ? 'base' : `${layer.blend ?? 'OVERRIDE'} ${layer.space ?? 'LOCAL'}`;
  // Its weight is its field's: an expression would take the row
  const count = layer.states.length;
  return `${blend} · ${layer.mask ?? 'every bone'} · ${count} AnimState${count === 1 ? '' : 's'}`;
};

/** What decides which of the selected layer's fields are built (the tab builds again on a change) */
export const getLayerShape = (host: GraphDataHost) => {
  const found = getSelectedLayer(host);
  if (!found) return 'none';
  const { layer, index } = found;
  const reference = typeof layer.reference === 'object' ? 'SLOT' : layer.reference ?? '';
  return [index, layer.blend ?? '', layer.space ?? '', reference].join('|');
};

const getLayerSpecs = (host: GraphDataHost, index: number, layer: AnimLayerDef): FieldSpec[] => {
  const isBase = index === 0;
  const isAdditive = layer.blend === 'ADDITIVE';
  const specs: FieldSpec[] = [
    {
      key: '__name',
      label: LAYER_LABELS.name,
      hint: 'A rename goes through the pose modifiers naming it',
      kind: 'text',
      read: () => getSelectedLayer(host)?.layer.name,
      write: (value, doc) => {
        const to = String(value);
        const found = getSelectedLayer(host);
        if (!found || to === found.layer.name) return null;
        const names = doc.layers.map((l) => l.name);
        const error = getNameError(names, to, found.layer.name, 'a layer');
        if (error) return error;
        host.select('layers', to);
        return renameLayer(doc, found.index, to);
      },
    },
  ];
  if (!isBase) {
    specs.push(
      {
        key: 'mask',
        label: LAYER_LABELS.mask,
        hint: 'Its weight per bone; without one every bone',
        kind: 'select',
        options: () => [
          { label: 'Every bone', value: '' },
          ...Object.keys(host.getDoc()?.masks ?? {}).map((name) => ({ label: name, value: name })),
        ],
      },
      {
        key: 'blend',
        label: LAYER_LABELS.blend,
        hint: 'OVERRIDE takes the pose under it toward its own; ADDITIVE adds its difference from its reference',
        kind: 'select',
        default: 'OVERRIDE',
        options: () => [
          { label: 'OVERRIDE', value: 'OVERRIDE' },
          { label: 'ADDITIVE', value: 'ADDITIVE' },
        ],
      }
    );
  }
  specs.push(
    {
      key: 'space',
      label: LAYER_LABELS.space,
      hint: 'MESH keeps a masked spine’s direction in the model’s space, whatever the bones under it do',
      kind: 'select',
      default: 'LOCAL',
      options: () => [
        { label: 'LOCAL', value: 'LOCAL' },
        { label: 'MESH', value: 'MESH' },
      ],
    },
    {
      key: 'weight',
      label: LAYER_LABELS.weight,
      hint: 'A number, a NUMBER or BOOL Fact or Var, or an expression',
      kind: 'value',
      allowBool: true,
      default: 1,
    },
    {
      key: 'weightBlendTime',
      label: LAYER_LABELS.weightBlendTime,
      hint: 'Seconds its applied weight takes to follow its value',
      kind: 'number',
      min: 0,
      unit: 's',
      default: 0,
    }
  );
  if (isAdditive) {
    specs.push({
      key: 'reference',
      label: LAYER_LABELS.reference,
      hint: 'What its difference is taken from: the rest pose, or a slot’s clip at a time',
      kind: 'select',
      options: () => [
        { label: 'The rest pose', value: '' },
        { label: 'REST', value: 'REST' },
        { label: 'A slot at a time', value: 'SLOT' },
      ],
      read: () => {
        const reference = getSelectedLayer(host)?.layer.reference;
        return typeof reference === 'object' ? 'SLOT' : reference;
      },
      write: (value, doc) => {
        const found = getSelectedLayer(host);
        if (!found) return null;
        const { reference: _, ...rest } = found.layer;
        const slot = getMotionSlot(found.layer.states[0].motion) || 'idle';
        const reference =
          value === 'REST' ? 'REST' : value === 'SLOT' ? { slot, time: 0 } : undefined;
        return setLayer(doc, found.index, { ...rest, ...(reference && { reference }) });
      },
    });
  }
  specs.push({
    key: 'entry',
    label: LAYER_LABELS.entry,
    hint: 'The AnimState it starts in (a Phrase starts in its loop)',
    kind: 'select',
    isRequired: true,
    options: () =>
      (getSelectedLayer(host)?.layer.states ?? []).map(({ name }) => ({
        label: name,
        value: name,
      })),
  });
  return specs;
};

/** The selected layer's own folders: its fields, its additive reference's slot, its counts */
const getLayerItems = (host: GraphDataHost): DebuggerPaneItem[] => {
  const found = getSelectedLayer(host);
  if (!found) return [];
  const getPath = () => {
    const now = getSelectedLayer(host);
    return now ? ['layers', now.index] : null;
  };
  const what = () => getSelectedLayer(host)?.layer.name ?? '';
  return [
    ...getSpecItems(host, getPath, getLayerSpecs(host, found.index, found.layer), what),
    ...(typeof found.layer.reference === 'object'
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
    {
      label: LAYER_LABELS.states,
      readonly: true,
      interval: 'refresh',
      get: () => {
        const count = getSelectedLayer(host)?.layer.states.length ?? 0;
        return `${count}: the next folder`;
      },
    },
    {
      label: LAYER_LABELS.transitions,
      hint: 'Its rows, edited in the Transition table window',
      readonly: true,
      interval: 'refresh',
      attr: { [GRAPH_PATH_ATTR]: `layers[${found.index}].transitions` },
      get: () => {
        const count = getSelectedLayer(host)?.layer.transitions?.length ?? 0;
        return `${count} row${count === 1 ? '' : 's'}`;
      },
    },
    ...(host.showTableRow
      ? [
          {
            type: 'button' as const,
            title: 'Edit its rows…',
            onClick: () => host.showTableRow?.(['layers', found.index, 'transitions']),
          },
        ]
      : []),
  ];
};

/** The Layers folder's items: the list, its buttons and the selected layer's fields */
export const getGraphLayerItems = (host: GraphDataHost): DebuggerPaneItem[] => [
  getGraphListItem(host, {
    id: 'layers',
    label: 'Layers',
    path: ['layers'],
    getRows: () =>
      (host.getDoc()?.layers ?? []).map((layer, i) => ({
        key: layer.name,
        title: layer.name,
        description: describeLayer(layer, i),
      })),
    onMove: (from, to) => {
      const layers = host.getDoc()?.layers;
      if (!layers) return;
      if (from === 0 || to === 0) {
        host.notify('The base layer stays first', true);
        return;
      }
      host.edit(['layers'], moveItem(layers, from, to), `move ${layers[from].name}`);
    },
    empty: 'No layers.',
  }),
  {
    type: 'button',
    title: 'Add a layer',
    onClick: () => {
      const doc = host.getDoc();
      if (!doc) return;
      const names = new Set(doc.layers.map((layer) => layer.name));
      const name = getFreeName('layer', (n) => names.has(n));
      const at = (getSelectedLayer(host)?.index ?? doc.layers.length - 1) + 1;
      const layers = [...doc.layers];
      layers.splice(at, 0, createLayer(name));
      if (host.edit(['layers'], layers, `add ${name}`)) host.select('layers', name);
    },
  },
  {
    type: 'button',
    title: 'Remove the layer',
    disabled: () => (getSelectedLayer(host)?.index ?? 0) === 0,
    onClick: () => {
      const doc = host.getDoc();
      const found = getSelectedLayer(host);
      if (!doc || !found || found.index === 0) return;
      const layers = doc.layers.filter((_, i) => i !== found.index);
      if (host.edit(['layers'], layers, `remove ${found.layer.name}`)) host.select('layers', null);
    },
  },
  {
    type: 'folder',
    title: 'Selected layer',
    content: getLayerItems(host),
  },
];
