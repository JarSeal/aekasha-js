// p398 D1: the material editor's Decals tab, the decals feature's own (the editor imports no
// feature code: `_registerDecalsDebug` registers it as a layer tab). It lists the selected
// material's decals with their fields (an atlas decal's here, a text decal's source and effects
// in `_dbg__MaterialTextDecalItems.ts`, Phase 2), adds, removes, moves and duplicates them, and
// hands every change to the editor as the whole list (`host.setLayerValue`): the editor writes it
// into the copy (`updateMaterialDecalUniforms`, else by making the copy again), the material's
// record and the undo history, and saves it with the material's other edits.
import * as THREE from 'three/webgpu';
import { CMP } from '../../../ui/core/CMP';
import type {
  AnyDebuggerTabDef,
  DebuggerPaneItem,
  DebuggerTabSection,
} from '../../../debug/DebuggerGUI';
import type { MaterialEditorTabHost } from '../../../debug/editors/material/_dbg__MaterialEditorLayerTabs';
import { getNoteItem } from '../../../debug/_dbg__DebugWindowGrid';
import { getCurrentSceneId } from '../../../kernel/scene/Scene';
import { lsGetItem, lsSetItem } from '../../../utils/LocalAndSessionStorage';
import { getDecalBakeItems } from './_dbg__MaterialDecalBake';
import { createDecalCellPicker } from './_dbg__MaterialDecalCells';
import { addDecalPlaceGestures, type DecalGestureField } from './_dbg__MaterialDecalGestures';
import { createDecalUvPanel } from './_dbg__MaterialDecalUvPanel';
import { isDecalMaterialType, MAX_MATERIAL_DECALS } from '../MaterialDecalRefs';
import {
  cloneDecals,
  createAtlasDecal,
  getDecalAtlases,
  MATERIAL_DECALS_LAYER_KEY,
  moveDecal,
  setDecalField,
  toDecalList,
  type DecalAtlasEntry,
  type MaterialDecalField,
  type MaterialDecalJSON,
} from './_dbg__MaterialDecalEdits';
import {
  createTextDecal,
  getDecalFonts,
  setTextDecalField,
  toHexColor,
  type DecalFontEntry,
  type TextDecalField,
} from './_dbg__MaterialTextDecalEdits';
import {
  createTextDecalTarget,
  fillTextDecalTarget,
  getTextDecalItems,
  type TextDecalEdit,
  type TextDecalTarget,
} from './_dbg__MaterialTextDecalItems';
import { getFont } from '../../text/Fonts';
import styles from './MaterialEditorDecals.module.scss';

export const MATERIAL_DECALS_TAB_ID = 'matEditorDecals';

const UI_LS_KEY = 'AEK_debugMatEditorDecalsUI';

/** The tab's own UI state (every material's), in 'AEK_debugMatEditorDecalsUI' */
type DecalsTabUI = {
  /** The decal the pick, the UV panel and its gestures act on (clamped to the list). */
  active: number;
  /** Pick on the shape: a click on the stage places the active decal. */
  pick: boolean;
  /** The UV panel shown. */
  showUvLayout: boolean;
};

let tabUI: DecalsTabUI | null = null;

const getTabUI = () => {
  if (tabUI) return tabUI;
  const saved = lsGetItem(UI_LS_KEY, {}) as Partial<DecalsTabUI> | null;
  tabUI = {
    active: Number.isInteger(saved?.active) ? (saved?.active as number) : 0,
    pick: typeof saved?.pick === 'boolean' ? saved.pick : false,
    showUvLayout: typeof saved?.showUvLayout === 'boolean' ? saved.showUvLayout : true,
  };
  return tabUI;
};

const saveTabUI = () => lsSetItem(UI_LS_KEY, getTabUI());

/** What a decal's fields bind to, read from the list before every build and refresh */
type DecalTarget = {
  atlas: string;
  cell: string;
  set: number;
  center: [number, number];
  size: [number, number];
  rotation: number;
  color: string;
  opacity: number;
  normalStrength: number;
  hasRoughness: boolean;
  roughness: number;
  hasEmissive: boolean;
  emissive: string;
  /** A text decal's source and effects */
  text: TextDecalTarget;
};

const toHex = toHexColor;

const fillTarget = (target: DecalTarget, decal: MaterialDecalJSON) => {
  const { source, uv } = decal;
  target.atlas = source.kind === 'ATLAS' ? source.atlas : '';
  target.cell = source.kind === 'ATLAS' ? source.cell : '';
  target.set = uv.set ?? 0;
  target.center[0] = uv.center[0];
  target.center[1] = uv.center[1];
  target.size[0] = uv.size[0];
  target.size[1] = uv.size[1];
  target.rotation = uv.rotation ?? 0;
  target.color = toHex(decal.color, '#ffffff');
  target.opacity = decal.opacity ?? 1;
  target.normalStrength = decal.normalStrength ?? 1;
  target.hasRoughness = typeof decal.roughness === 'number';
  if (target.hasRoughness) target.roughness = decal.roughness as number;
  target.hasEmissive = decal.emissive != null;
  if (target.hasEmissive) target.emissive = toHex(decal.emissive, '#000000');
  fillTextDecalTarget(target.text, decal);
};

const createTarget = (): DecalTarget => ({
  atlas: '',
  cell: '',
  set: 0,
  center: [0.5, 0.5],
  size: [0.3, 0.3],
  rotation: 0,
  color: '#ffffff',
  opacity: 1,
  normalStrength: 1,
  hasRoughness: false,
  roughness: 0.5,
  hasEmissive: false,
  emissive: '#ff8000',
  text: createTextDecalTarget(),
});

const UV_SET_OPTIONS = [
  { text: 'uv (0)', value: 0 },
  { text: 'uv1 (1)', value: 1 },
  { text: 'uv2 (2)', value: 2 },
  { text: 'uv3 (3)', value: 3 },
];

const FIELD_LABELS: Record<MaterialDecalField, string> = {
  atlas: 'Atlas',
  cell: 'Cell',
  set: 'UV set',
  center: 'Centre',
  size: 'Size',
  rotation: 'Rotation',
  color: 'Colour',
  opacity: 'Opacity',
  normalStrength: 'Normal strength',
  roughness: 'Roughness',
  emissive: 'Emissive',
};

/** Why the selected material takes no decals here, or null when it does. */
const getUnsupportedReason = (host: MaterialEditorTabHost) => {
  const asset = host.getAsset();
  if (!asset) return 'No material selected. Pick one in the materials list.';
  if (!isDecalMaterialType(asset.type)) {
    return `A ${asset.type} material takes no decals (only the mesh and node material types do).`;
  }
  const copy = host.getCopy();
  if (copy?.userData.terrainDefine) {
    return 'A terrain material takes no decals: a decal set or a decal pool is its route.';
  }
  return null;
};

/** The tab's note above the list: why it can't edit, the editor's status, or the count. */
const getNoteText = (host: MaterialEditorTabHost) => {
  const reason = getUnsupportedReason(host);
  if (reason) return reason;
  const status = host.getStatus();
  if (status) return status;
  if (!host.getCopy()) return 'The material isn’t on the stage.';
  const count = toDecalList(host.getLayerValue(MATERIAL_DECALS_LAYER_KEY)).length;
  if (!count)
    return 'No decals. Add one: it’s placed in the shape’s UVs (the Settings tab’s Shape).';
  return `${count} of ${MAX_MATERIAL_DECALS} decals, drawn in order (a later one over an earlier one).`;
};

/** A decal's list buttons: move up and down (the draw order), duplicate, remove */
const getDecalButtons = (
  index: number,
  count: number,
  editList: (label: string, next: MaterialDecalJSON[] | null) => void,
  getDecals: () => MaterialDecalJSON[]
): DebuggerPaneItem[] => [
  {
    type: 'button',
    title: 'Move up (drawn earlier)',
    disabled: index === 0,
    onClick: () => editList(`Decal ${index + 1}: move up`, moveDecal(getDecals(), index, -1)),
  },
  {
    type: 'button',
    title: 'Move down (drawn later)',
    disabled: index === count - 1,
    onClick: () => editList(`Decal ${index + 1}: move down`, moveDecal(getDecals(), index, 1)),
  },
  {
    type: 'button',
    title: 'Duplicate',
    disabled: count >= MAX_MATERIAL_DECALS,
    onClick: () => {
      const decals = getDecals();
      const next = cloneDecals(decals);
      next.splice(index + 1, 0, cloneDecals([decals[index]])[0]);
      editList(`Decal ${index + 1}: duplicate`, next);
    },
  },
  {
    type: 'button',
    title: 'Remove',
    variant: 'danger',
    onClick: () => {
      const next = cloneDecals(getDecals());
      next.splice(index, 1);
      editList(`Decal ${index + 1}: remove`, next);
    },
  },
];

/** A decal's folder: its source, placement and look, then its list buttons. Each field's reset
 * value is `base`'s (the material's own decal at its index, when it has one of the same kind),
 * else the value the field was made with. A text decal's source and effects are `text`'s; it has
 * no roughness or emissive of its own (its paint's and its glow). */
/** A decal field's binding: its target, label, reset value and edit */
type DecalFieldOf = (key: MaterialDecalField) => {
  target: DecalTarget;
  label: string;
  default?: unknown;
  onChange: (value: unknown, e: { last: boolean }) => void;
};

const getDecalItems = (
  index: number,
  count: number,
  target: DecalTarget,
  base: DecalTarget | null,
  atlases: DecalAtlasEntry[],
  edit: (field: MaterialDecalField, value: unknown, last: boolean) => void,
  editList: (label: string, next: MaterialDecalJSON[] | null) => void,
  getDecals: () => MaterialDecalJSON[],
  text: ReturnType<typeof getTextDecalItems> | null
): DebuggerPaneItem => {
  const field: DecalFieldOf = (key) => ({
    target,
    label: FIELD_LABELS[key],
    ...(base ? { default: base[key] } : {}),
    onChange: (value: unknown, e: { last: boolean }) => edit(key, value, e.last),
  });
  const { source } = getDecals()[index] ?? {};
  const isAtlas = source?.kind === 'ATLAS';
  const baked = source?.kind === 'BAKED' ? source : null;
  return {
    type: 'folder',
    id: `decals/${index}`,
    title: `Decal ${index + 1}${baked ? ' (baked)' : ''}`,
    content: [
      ...(isAtlas
        ? [
            {
              ...field('atlas'),
              key: 'atlas',
              options: atlases.map((atlas) => ({ text: atlas.id, value: atlas.id })),
            },
            {
              ...field('cell'),
              key: 'cell',
              searchable: true,
              options: () =>
                Object.keys(atlases.find((atlas) => atlas.id === target.atlas)?.cells ?? {}).map(
                  (cell) => ({ text: cell, value: cell })
                ),
            },
            {
              type: 'folder' as const,
              id: `decals/${index}/cells`,
              title: 'Cell thumbnails',
              expanded: false,
              content: [
                {
                  type: 'custom' as const,
                  build: (container: { elem: HTMLElement }) => {
                    const picker = createDecalCellPicker({
                      atlas: target.atlas,
                      getCell: () => target.cell,
                      onPick: (cell) => edit('cell', cell, true),
                    });
                    container.elem.append(picker.elem);
                    return picker.refresh;
                  },
                },
              ],
            },
          ]
        : baked
          ? [getNoteItem(getBakedNote(baked))]
          : text?.source ?? []),
      { ...field('set'), key: 'set', options: UV_SET_OPTIONS },
      { ...field('center'), key: 'center', step: 0.01, precision: 3 },
      // A min on the step's grid: the kit snaps a typed value to `min + k × step`
      { ...field('size'), key: 'size', min: 0.01, step: 0.01, precision: 3, linkable: true },
      { ...field('rotation'), key: 'rotation', kind: 'angle', angleUnit: 'radians' },
      { ...field('color'), key: 'color' },
      { ...field('opacity'), key: 'opacity', min: 0, max: 1, step: 0.01 },
      {
        ...field('normalStrength'),
        key: 'normalStrength',
        min: 0,
        max: 3,
        step: 0.01,
        ...(text ? { hint: 'Scales the raised paint’s bevel (Text effects).' } : {}),
      },
      // A baked decal's roughness, metalness and emissive are its textures'
      ...(text ? [text.effects] : baked ? [] : getAtlasLookItems(target, base, field, edit)),
      ...getDecalButtons(index, count, editList, getDecals),
    ],
  };
};

/** What a baked decal draws: its textures (its decals are the material's `decalsSource`) */
const getBakedNote = (source: { albedo: string; normalRough?: string; emissive?: string }) =>
  `Baked decals: ${[source.albedo, source.normalRough, source.emissive].filter(Boolean).join(', ')}.`;

/** An atlas decal's own roughness and emissive, each a switch and its value */
const getAtlasLookItems = (
  target: DecalTarget,
  base: DecalTarget | null,
  field: DecalFieldOf,
  edit: (field: MaterialDecalField, value: unknown, last: boolean) => void
): DebuggerPaneItem[] => [
  {
    target,
    key: 'hasRoughness',
    label: 'Own roughness',
    ...(base ? { default: base.hasRoughness } : {}),
    onChange: (value: unknown) => edit('roughness', value ? target.roughness : null, true),
  },
  {
    ...field('roughness'),
    key: 'roughness',
    min: 0,
    max: 1,
    step: 0.01,
    hidden: () => !target.hasRoughness,
  },
  {
    target,
    key: 'hasEmissive',
    label: 'Emissive',
    ...(base ? { default: base.hasEmissive } : {}),
    onChange: (value: unknown) => edit('emissive', value ? target.emissive : null, true),
  },
  {
    ...field('emissive'),
    key: 'emissive',
    label: 'Emissive colour',
    hidden: () => !target.hasEmissive,
  },
];

/** A counter for the list's actions' undo keys: two quick moves are two entries */
let listActionCount = 0;

/** What the tab's parts share: the host, the UI state and the list's reads and writes */
type DecalsTabCtx = {
  host: MaterialEditorTabHost;
  ui: DecalsTabUI;
  getDecals: () => MaterialDecalJSON[];
  getActiveIndex: () => number;
  getActive: () => MaterialDecalJSON | null;
  setDecals: (next: MaterialDecalJSON[], label: string, coalesceKey: string, last: boolean) => void;
  /** A list action (add, move, duplicate, remove): one undo entry each */
  editList: (label: string, next: MaterialDecalJSON[] | null) => void;
  /** A gesture's write to the active decal, the fields and the UV panel read back */
  editActive: (field: DecalGestureField, value: unknown, last: boolean) => void;
  /** The stage's cursor for the pick's state, while the tab is mounted */
  syncCursor: (() => void) | null;
};

/** The stage's pick while the tab is mounted: the active decal's UV set at the ray's first hit on
 * the shape (a plain drag still orbits). Returns its cleanup. */
const openStagePick = (ctx: DecalsTabCtx) => {
  const { host, ui, getActive } = ctx;
  const canvas = host.getCanvas();
  if (!canvas) return undefined;
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const getUvAt = (e: PointerEvent): [number, number] | null => {
    const mesh = host.getPreviewMesh();
    const camera = host.getCamera();
    if (!mesh?.visible || !camera) return null;
    const rect = canvas.getBoundingClientRect();
    ndc.set(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1
    );
    raycaster.setFromCamera(ndc, camera);
    const [hit] = raycaster.intersectObject(mesh, false);
    const set = getActive()?.uv.set ?? 0;
    const uv = set === 0 ? hit?.uv : set === 1 ? hit?.uv1 : undefined;
    return uv ? [uv.x, uv.y] : null;
  };
  const cursor = canvas.style.cursor;
  ctx.syncCursor = () => {
    canvas.style.cursor = ui.pick ? 'crosshair' : cursor;
  };
  ctx.syncCursor();
  const removeGestures = addDecalPlaceGestures({
    elem: canvas,
    getUvAt,
    // Sets 2 and 3: the shapes have none, so nothing to pick
    getDecal: () => (ui.pick && (getActive()?.uv.set ?? 0) < 2 ? getActive() : null),
    edit: ctx.editActive,
    placeOnPress: false,
  });
  return () => {
    removeGestures();
    canvas.style.cursor = cursor;
    ctx.syncCursor = null;
  };
};

/** The active decal, the pick and the UV panel (hidden without decals) */
const getPlacingItems = (ctx: DecalsTabCtx): DebuggerPaneItem[] => {
  const { host, ui, getDecals } = ctx;
  const hasNone = () => !getDecals().length;
  return [
    {
      target: ui,
      key: 'active',
      label: 'Active decal',
      hidden: hasNone,
      options: () => getDecals().map((_d, index) => ({ text: `Decal ${index + 1}`, value: index })),
      onChange: () => {
        saveTabUI();
        host.refresh();
      },
    },
    {
      target: ui,
      key: 'pick',
      kind: 'switch',
      label: 'Pick on the shape',
      hint: 'A click on the shape places the active decal; Shift + drag scales it, Alt + drag turns it. A plain drag still orbits.',
      hidden: hasNone,
      onChange: () => {
        saveTabUI();
        ctx.syncCursor?.();
      },
    },
    {
      target: ui,
      key: 'showUvLayout',
      label: 'UV layout',
      hidden: hasNone,
      onChange: () => {
        saveTabUI();
        host.refresh();
      },
    },
    {
      type: 'custom',
      build: (container) => {
        const panel = createDecalUvPanel({
          getMesh: host.getPreviewMesh,
          getDecals,
          getActiveIndex: ctx.getActiveIndex,
          edit: ctx.editActive,
        });
        container.elem.append(panel.elem);
        const draw = () => {
          panel.elem.hidden = !ui.showUvLayout || hasNone();
          if (!panel.elem.hidden) panel.draw();
        };
        // Laid out once the tab's DOM is in the drawer
        requestAnimationFrame(draw);
        return draw;
      },
    },
  ];
};

const TEXT_FIELD_LABELS: Record<TextDecalField, string> = {
  text: 'text',
  font: 'font',
  align: 'align',
  fit: 'fit',
  fontSize: 'font size',
  lineHeight: 'line height',
  letterSpacing: 'letter spacing',
  textColor: 'text colour',
  outline: 'outline',
  outlineWidth: 'outline width',
  outlineColor: 'outline colour',
  wear: 'wear',
  wearAmount: 'wear amount',
  wearScale: 'wear scale',
  wearEdge: 'wear edge',
  wearSeed: 'wear seed',
  thickness: 'thickness',
  paintRoughness: 'paint roughness',
  paintMetalness: 'paint metalness',
  stencil: 'stencil',
  stencilWidth: 'stencil gap',
  stencilSpacing: 'stencil spacing',
  stencilOffset: 'stencil offset',
  emissive: 'glow',
  emissiveIntensity: 'glow intensity',
  emissiveColor: 'glow colour',
};

/** A text decal's font id ('' for an atlas decal) */
const getTextFont = ({ source }: MaterialDecalJSON) =>
  source.kind === 'TEXT' ? String(source.font) : '';

/** A new text decal's font: the last text decal's, else the scene's first with an output, else
 * any with one */
const getNewTextFont = (decals: readonly MaterialDecalJSON[], fonts: DecalFontEntry[]) => {
  const last = [...decals].reverse().find((decal) => decal.source.kind === 'TEXT');
  if (last) return getTextFont(last);
  return (fonts.find((font) => font.hasOutput && font.isInScene) ?? fonts.find((f) => f.hasOutput))
    ?.id;
};

/** A text decal's edit: its source's field, the undo entry per field (a text cleared while typing
 * waits for a glyph or the field's blur: a text without one makes the copy again, which would
 * rebuild the tab under the cursor) */
const getTextEdit =
  (ctx: DecalsTabCtx, index: number): TextDecalEdit =>
  (field, value, last) => {
    if (field === 'text' && !last && !String(value).trim()) return;
    const decals = ctx.getDecals();
    const font = decals[index] && getTextFont(decals[index]);
    const lineHeight = font ? getFont(font)?.metrics.lineHeight : undefined;
    const next = setTextDecalField(decals, index, field, value, lineHeight);
    const label = `Decal ${index + 1}: ${TEXT_FIELD_LABELS[field]}`;
    ctx.setDecals(next, label, `${index}.text.${field}`, last);
    // A switch or the fit shows other fields; the text its note
    ctx.host.refresh();
  };

/** The list: "Add atlas decal" and "Add text decal", the placing items, then a folder per decal */
const getListItems = (ctx: DecalsTabCtx, getTarget: (index: number) => DecalTarget) => {
  const { host, ui, getDecals, setDecals, editList } = ctx;
  const decals = getDecals();
  const atlases = getDecalAtlases();
  const getFonts = () => getDecalFonts(getCurrentSceneId());
  const addDecal = (decal: MaterialDecalJSON) => {
    const current = getDecals();
    // The new one is the active one
    ui.active = current.length;
    saveTabUI();
    editList(`Decal ${current.length + 1}: add`, [...cloneDecals(current), decal]);
  };
  // The material's own decals: each field's reset value
  const baseDecals = toDecalList(host.getLayerBaseValue(MATERIAL_DECALS_LAYER_KEY));
  const items: DebuggerPaneItem[] = [
    {
      type: 'button',
      title: 'Add atlas decal',
      disabled: () => getDecals().length >= MAX_MATERIAL_DECALS || !atlases.length,
      onClick: () => {
        // The last decal's atlas, else the first
        const last = getDecals()[getDecals().length - 1]?.source;
        const atlas =
          atlases.find((a) => last?.kind === 'ATLAS' && a.id === last.atlas) ?? atlases[0];
        addDecal(createAtlasDecal(atlas, Object.keys(atlas.cells)[0]));
      },
    },
    {
      type: 'button',
      title: 'Add text decal',
      disabled: () =>
        getDecals().length >= MAX_MATERIAL_DECALS || !getNewTextFont(getDecals(), getFonts()),
      onClick: () => {
        const font = getNewTextFont(getDecals(), getFonts());
        if (font) addDecal(createTextDecal(font));
      },
    },
    ...getPlacingItems(ctx),
  ];
  decals.forEach((decal, index) => {
    const target = getTarget(index);
    fillTarget(target, decal);
    const edit = (field: MaterialDecalField, value: unknown, last: boolean) => {
      const next = setDecalField(getDecals(), index, field, value, atlases);
      setDecals(next, `Decal ${index + 1}: ${FIELD_LABELS[field]}`, `${index}.${field}`, last);
      // A source or a toggle shows other fields: read them back (the copy is made again for an
      // atlas change, which rebuilds the tab)
      if (['atlas', 'cell', 'roughness', 'emissive'].includes(field)) host.refresh();
    };
    const baseDecal = baseDecals[index];
    let base: DecalTarget | null = null;
    if (baseDecal?.source.kind === decal.source.kind) {
      base = createTarget();
      fillTarget(base, baseDecal);
    }
    const text =
      decal.source.kind === 'TEXT'
        ? getTextDecalItems(
            index,
            target.text,
            base?.text ?? null,
            getFonts,
            getTextEdit(ctx, index)
          )
        : null;
    items.push(
      getDecalItems(index, decals.length, target, base, atlases, edit, editList, getDecals, text)
    );
  });
  // The bake (D3): with decals to bake, or a bake to show
  if (decals.length) items.push(getDecalBakeItems(host));
  return items;
};

/**
 * The Decals tab, made again for every material and every copy of it (the editor's tabs are).
 * @returns the tab, its bindings made from the copy's decal list
 */
export const createMaterialDecalsTab = (host: MaterialEditorTabHost): AnyDebuggerTabDef => {
  const getDecals = () => toDecalList(host.getLayerValue(MATERIAL_DECALS_LAYER_KEY));
  const ui = getTabUI();
  const getActiveIndex = () => Math.min(ui.active, getDecals().length - 1);
  const setDecals: DecalsTabCtx['setDecals'] = (next, label, coalesceKey, last) =>
    host.setLayerValue(MATERIAL_DECALS_LAYER_KEY, next, { label, coalesceKey, last });
  const ctx: DecalsTabCtx = {
    host,
    ui,
    getDecals,
    getActiveIndex,
    getActive: () => getDecals()[getActiveIndex()] ?? null,
    setDecals,
    editList: (label, next) => {
      if (next) setDecals(next, label, `list.${++listActionCount}`, true);
    },
    editActive: (field, value, last) => {
      const index = getActiveIndex();
      if (index < 0) return;
      const next = setDecalField(getDecals(), index, field, value);
      setDecals(next, `Decal ${index + 1}: ${FIELD_LABELS[field]}`, `${index}.${field}`, last);
      host.refresh();
    },
    syncCursor: null,
  };
  const targets: DecalTarget[] = [];
  const getTarget = (index: number) => (targets[index] ??= createTarget());

  return {
    id: MATERIAL_DECALS_TAB_ID,
    title: 'Decals',
    icon: 'easel',
    onRefresh: () => {
      getDecals().forEach((decal, index) => fillTarget(getTarget(index), decal));
    },
    onOpen: () => openStagePick(ctx),
    content: () => {
      // A CMP template has one root element; the note's text escaped (an asset's type is data)
      const note = CMP({
        html: () =>
          `<p class="${styles.note}">${getNoteText(host).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)}</p>`,
      });
      const sections: DebuggerTabSection<Record<string, unknown>>[] = [note];
      if (getUnsupportedReason(host) || !host.getCopy()) return sections;
      sections.push({ pane: true, content: getListItems(ctx, getTarget) });
      return sections;
    },
  };
};
