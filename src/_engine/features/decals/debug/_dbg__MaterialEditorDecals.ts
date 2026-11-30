// p398 D1: the material editor's Decals tab, the decals feature's own (the editor imports no
// feature code: `_registerDecalsDebug` registers it as a layer tab). It lists the selected
// material's decals with their fields, adds, removes, moves and duplicates them, and hands every
// change to the editor as the whole list (`host.setLayerValue`): the editor writes it into the copy
// (`updateMaterialDecalUniforms`, else by making the copy again), the material's record and the
// undo history, and saves it with the material's other edits.
import * as THREE from 'three/webgpu';
import { CMP } from '../../../ui/core/CMP';
import type {
  AnyDebuggerTabDef,
  DebuggerPaneItem,
  DebuggerTabSection,
} from '../../../debug/DebuggerGUI';
import type { MaterialEditorTabHost } from '../../../debug/editors/material/_dbg__MaterialEditorLayerTabs';
import { toThreeColor } from '../../../kernel/render/ThreeMath';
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
import styles from './MaterialEditorDecals.module.scss';

export const MATERIAL_DECALS_TAB_ID = 'matEditorDecals';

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
};

const toHex = (color: string | object | null | undefined, fallback: string) => {
  if (color == null) return fallback;
  return `#${new THREE.Color(toThreeColor(color as THREE.ColorRepresentation)).getHexString()}`;
};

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
  return `${count} of ${MAX_MATERIAL_DECALS} decals, drawn in order (a later one over an earlier one). Text decals: Phase 2.`;
};

/** A decal's folder: its source, placement and look, then its list buttons. Each field's reset
 * value is `base`'s (the material's own decal at its index, when it has one of the same kind),
 * else the value the field was made with. */
const getDecalItems = (
  index: number,
  count: number,
  target: DecalTarget,
  base: DecalTarget | null,
  atlases: DecalAtlasEntry[],
  edit: (field: MaterialDecalField, value: unknown, last: boolean) => void,
  editList: (label: string, next: MaterialDecalJSON[] | null) => void,
  getDecals: () => MaterialDecalJSON[]
): DebuggerPaneItem => {
  const field = (key: MaterialDecalField) => ({
    target,
    label: FIELD_LABELS[key],
    ...(base ? { default: base[key] } : {}),
    onChange: (value: unknown, e: { last: boolean }) => edit(key, value, e.last),
  });
  const isAtlas = getDecals()[index]?.source.kind === 'ATLAS';
  return {
    type: 'folder',
    id: `decals/${index}`,
    title: `Decal ${index + 1}`,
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
          ]
        : []),
      { ...field('set'), key: 'set', options: UV_SET_OPTIONS },
      { ...field('center'), key: 'center', step: 0.01, precision: 3 },
      { ...field('size'), key: 'size', min: 0.001, step: 0.01, precision: 3, linkable: true },
      { ...field('rotation'), key: 'rotation', kind: 'angle', angleUnit: 'radians' },
      { ...field('color'), key: 'color' },
      { ...field('opacity'), key: 'opacity', min: 0, max: 1, step: 0.01 },
      { ...field('normalStrength'), key: 'normalStrength', min: 0, max: 3, step: 0.01 },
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
    ],
  };
};

/** A counter for the list's actions' undo keys: two quick moves are two entries */
let listActionCount = 0;

/**
 * The Decals tab, made again for every material and every copy of it (the editor's tabs are).
 * @returns the tab, its bindings made from the copy's decal list
 */
export const createMaterialDecalsTab = (host: MaterialEditorTabHost): AnyDebuggerTabDef => {
  const getDecals = () => toDecalList(host.getLayerValue(MATERIAL_DECALS_LAYER_KEY));
  const targets: DecalTarget[] = [];
  const getTarget = (index: number) => (targets[index] ??= createTarget());
  const setDecals = (
    next: MaterialDecalJSON[],
    label: string,
    coalesceKey: string,
    last: boolean
  ) => host.setLayerValue(MATERIAL_DECALS_LAYER_KEY, next, { label, coalesceKey, last });
  const editList = (label: string, next: MaterialDecalJSON[] | null) => {
    if (next) setDecals(next, label, `list.${++listActionCount}`, true);
  };

  return {
    id: MATERIAL_DECALS_TAB_ID,
    title: 'Decals',
    icon: 'easel',
    onRefresh: () => {
      getDecals().forEach((decal, index) => fillTarget(getTarget(index), decal));
    },
    content: () => {
      // A CMP template has one root element; the note's text escaped (an asset's type is data)
      const note = CMP({
        html: () =>
          `<p class="${styles.note}">${getNoteText(host).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)}</p>`,
      });
      const sections: DebuggerTabSection<Record<string, unknown>>[] = [note];
      if (getUnsupportedReason(host) || !host.getCopy()) return sections;
      const decals = getDecals();
      decals.forEach((decal, index) => fillTarget(getTarget(index), decal));
      const atlases = getDecalAtlases();
      // The material's own decals: each field's reset value
      const baseDecals = toDecalList(host.getLayerBaseValue(MATERIAL_DECALS_LAYER_KEY));
      const items: DebuggerPaneItem[] = [
        {
          type: 'button',
          title: 'Add atlas decal',
          disabled: () => getDecals().length >= MAX_MATERIAL_DECALS || !atlases.length,
          onClick: () => {
            const current = getDecals();
            // The last decal's atlas, else the first
            const last = current[current.length - 1]?.source;
            const atlas =
              atlases.find((a) => last?.kind === 'ATLAS' && a.id === last.atlas) ?? atlases[0];
            const cell = Object.keys(atlas.cells)[0];
            editList(`Decal ${current.length + 1}: add`, [
              ...cloneDecals(current),
              createAtlasDecal(atlas, cell),
            ]);
          },
        },
      ];
      decals.forEach((_decal, index) => {
        const target = getTarget(index);
        const edit = (field: MaterialDecalField, value: unknown, last: boolean) => {
          const next = setDecalField(getDecals(), index, field, value, atlases);
          setDecals(next, `Decal ${index + 1}: ${FIELD_LABELS[field]}`, `${index}.${field}`, last);
          // A source or a toggle shows other fields: read them back (the copy is made again for
          // an atlas change, which rebuilds the tab)
          if (field === 'atlas' || field === 'roughness' || field === 'emissive') host.refresh();
        };
        const baseDecal = baseDecals[index];
        let base: DecalTarget | null = null;
        if (baseDecal?.source.kind === decals[index].source.kind) {
          base = createTarget();
          fillTarget(base, baseDecal);
        }
        items.push(
          getDecalItems(index, decals.length, target, base, atlases, edit, editList, getDecals)
        );
      });
      sections.push({ pane: true, content: items });
      return sections;
    },
  };
};
