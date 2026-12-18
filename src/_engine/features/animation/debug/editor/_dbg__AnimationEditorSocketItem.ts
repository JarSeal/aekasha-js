// p383 Phase 5 (section 5)
/**
 * The animation editor's item at a socket: a test box or an import of the project's, held by a
 * named socket of the model's rig JSON (`attachToBone` in the preview's world), whatever poses the
 * model, so a grip is checked against the clips. What's picked is saved with the editor's state; the
 * socket is kept by name over the models that have it. Its folder is the Skeleton tab's.
 *
 * A socket is read from the project's data, as the skeleton's are, not from the suspended scene's,
 * which lists only its own rigs.
 */
import {
  isPlainObject,
  pickNumber,
  pickString,
} from '../../../../debug/editors/_dbg__EditorUIState';
import type { DebuggerPaneItem } from '../../../../debug/DebuggerGUI';
import type { RigSocketDef } from '../../AnimationTypes';
import {
  type AnimationEditorData,
  getModelMaterial,
  getModelRig,
} from './_dbg__AnimationEditorAssets';
import type { PreviewItem } from './_dbg__AnimationEditorPreview';

/** The test box, in an import id's place */
export const BOX_ITEM = '__box';
const BOX_NAME = 'Test box';

export type SocketItemSettings = {
  /** An import's id or the test box, null for none */
  item: string | null;
  /** The socket by name; the model's first when it has none of that name */
  socket: string | null;
  /** The test box's side in metres */
  boxSize: number;
};

export const DEFAULT_SOCKET_ITEM: Readonly<SocketItemSettings> = {
  item: null,
  socket: null,
  boxSize: 0.1,
};
const MIN_BOX_SIZE = 0.01;
const MAX_BOX_SIZE = 1;

/** The saved settings, each value checked. */
export const parseSocketItem = (value: unknown): SocketItemSettings => {
  const saved = isPlainObject(value) ? value : {};
  const size = pickNumber(saved.boxSize) ?? DEFAULT_SOCKET_ITEM.boxSize;
  return {
    item: pickString(saved.item) ?? null,
    socket: pickString(saved.socket) ?? null,
    boxSize: Math.min(MAX_BOX_SIZE, Math.max(MIN_BOX_SIZE, size)),
  };
};

/** The imports a socket can hold: those that draw something and have no skeleton or clips. */
const getItemImports = ({ importedAssets }: AnimationEditorData) =>
  Object.values(importedAssets ?? {}).filter(
    ({ __animation, __vramBytes }) => !__animation && __vramBytes?.in !== 0
  );

const getImportName = ({ id, debugData }: ReturnType<typeof getItemImports>[number]) =>
  debugData?.name || id;

/** The item's choices: none, the test box, then the project's imports by name. */
export const getItemOptions = (data: AnimationEditorData) => [
  { label: 'None', value: '' },
  { label: BOX_NAME, value: BOX_ITEM },
  ...getItemImports(data)
    .map((asset) => ({ label: getImportName(asset), value: asset.id }))
    .sort((a, b) => a.label.localeCompare(b.label)),
];

/** A model's socket with the bone it's on. */
export type ModelSocket = { name: string; bone: string; def: RigSocketDef };

/** A model's named sockets, those whose role its rig JSON doesn't map left out. */
export const getModelSockets = (
  data: AnimationEditorData,
  modelId: string | null
): ModelSocket[] => {
  const rig = modelId === null ? undefined : getModelRig(data, modelId);
  return Object.entries(rig?.sockets ?? {}).flatMap(([name, def]) => {
    const bone = def.bone ?? (def.role && rig?.roles?.[def.role]);
    return bone ? { name, bone, def } : [];
  });
};

/** The socket that holds the item on a model: the one picked, else its first. */
export const findItemSocket = (
  data: AnimationEditorData,
  modelId: string | null,
  { socket }: SocketItemSettings
): ModelSocket | null => {
  const sockets = getModelSockets(data, modelId);
  return sockets.find(({ name }) => name === socket) ?? sockets[0] ?? null;
};

/** What the preview shows at the model's socket, null for nothing (no item, no socket, an import
 * gone from the project). */
export const getPreviewItem = (
  data: AnimationEditorData,
  modelId: string | null,
  settings: SocketItemSettings
): PreviewItem | null => {
  const { item, boxSize } = settings;
  const socket = findItemSocket(data, modelId, settings);
  if (!item || !socket) return null;
  const { bone, def } = socket;
  const place = {
    bone,
    offset: { position: def.position, rotation: def.rotation, scale: def.scale },
  };
  if (item === BOX_ITEM) return { ...place, name: BOX_NAME, boxSize };
  const importParams = getItemImports(data).find(({ id }) => id === item);
  return importParams
    ? {
        ...place,
        name: getImportName(importParams),
        model: { importParams, material: getModelMaterial(data, item) },
      }
    : null;
};

export type SocketItemCtx = {
  getData: () => AnimationEditorData;
  getModelId: () => string | null;
  getSettings: () => SocketItemSettings;
  /** `last`: the gesture's end, which saves it. */
  setSettings: (changes: Partial<SocketItemSettings>, last: boolean) => void;
  /** Whether its import is loading */
  isLoading: () => boolean;
};

/** The folder that picks the item and its socket, off for a model without sockets. */
export const getSocketItemFolder = (ctx: SocketItemCtx): DebuggerPaneItem => {
  const getSockets = () => getModelSockets(ctx.getData(), ctx.getModelId());
  const getSocket = () => findItemSocket(ctx.getData(), ctx.getModelId(), ctx.getSettings());
  const hasNone = () => !getSockets().length;
  const getStatus = () => {
    if (hasNone()) {
      const modelId = ctx.getModelId();
      return modelId !== null && getModelRig(ctx.getData(), modelId)
        ? 'No sockets: its rig JSON names none.'
        : 'No sockets: this model has no rig JSON.';
    }
    if (!ctx.getSettings().item) return 'Nothing held.';
    if (ctx.isLoading()) return 'Loading…';
    const { name, bone } = getSocket()!;
    return `At ${name}, on ${bone}.`;
  };
  return {
    type: 'folder',
    id: 'socketItem',
    title: 'Item at a socket',
    content: [
      {
        label: 'Held',
        readonly: true,
        interval: 'refresh',
        multiline: true,
        rows: 2,
        get: getStatus,
      },
      {
        label: 'Item',
        hint: 'A test box or an import, to check a grip against the clips and the graph',
        kind: 'select',
        searchable: true,
        options: () => getItemOptions(ctx.getData()),
        default: '',
        disabled: hasNone,
        get: () => ctx.getSettings().item ?? '',
        set: () => {},
        onChange: (value) => ctx.setSettings({ item: value ? String(value) : null }, true),
      },
      {
        label: 'Socket',
        kind: 'select',
        options: () =>
          getSockets().map(({ name, def: { role, bone } }) => ({
            label: `${name} (${bone ?? role})`,
            value: name,
          })),
        disabled: hasNone,
        get: () => getSocket()?.name ?? '',
        set: () => {},
        onChange: (value) => ctx.setSettings({ socket: String(value) }, true),
      },
      {
        label: 'Box size',
        kind: 'slider',
        min: MIN_BOX_SIZE,
        max: MAX_BOX_SIZE,
        step: 0.01,
        unit: 'm',
        default: DEFAULT_SOCKET_ITEM.boxSize,
        hidden: () => ctx.getSettings().item !== BOX_ITEM,
        get: () => ctx.getSettings().boxSize,
        set: () => {},
        onChange: (value, { last }) => ctx.setSettings({ boxSize: Number(value) }, last),
      },
    ],
  };
};
