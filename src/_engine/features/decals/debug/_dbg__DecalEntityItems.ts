// p398 D2: a placed decal's edit window's fields, over a target object the window fills from the
// decal (`DecalWindowTarget`): its target, placement, source (an atlas cell, or the material decal
// tab's text fields and effects, `fontSize` in metres per em, and the blend), look and visibility.
// Each field writes through the window's `write` (the edits in their JSON form, with the gesture's
// end); its reset value is the value it was built with.
import type { DebuggerPaneItem } from '../../../debug/DebuggerGUI';
import { getNoteItem } from '../../../debug/_dbg__DebugWindowGrid';
import type { PropertyGridItem } from '../../../ui/forms/PropertyGridItems';
import { TEXT_DECAL_BLENDS, type TextDecalBlend } from '../TextDecalSource';
import type { DecalDebugEdits } from './DecalDebugStorage';
import { createDecalCellPicker } from './_dbg__MaterialDecalCells';
import type { DecalAtlasEntry } from './_dbg__MaterialDecalEdits';
import {
  createTextDecalTarget,
  getTextDecalItems,
  type TextDecalTarget,
} from './_dbg__MaterialTextDecalItems';
import type { DecalFontEntry, TextDecalField } from './_dbg__MaterialTextDecalEdits';

type Vec3 = { x: number; y: number; z: number };

/** How a decal is sized: its source's size, a width with its aspect, or a width and height. */
export type DecalSizeMode = 'SOURCE' | 'WIDTH' | 'BOTH';

/** The window's fields' values, read from the decal before every build. */
export type DecalWindowTarget = {
  targetKey: string;
  position: Vec3;
  normal: Vec3;
  up: Vec3;
  rotation: number;
  sizeMode: DecalSizeMode;
  width: number;
  height: number;
  ownDepth: boolean;
  depth: number;
  kind: 'ATLAS' | 'TEXT';
  atlas: string;
  cell: string;
  material: string;
  blend: TextDecalBlend;
  color: string;
  opacity: number;
  visible: boolean;
  text: TextDecalTarget;
};

/** A new target, filled by the window. */
export const createDecalWindowTarget = (): DecalWindowTarget => ({
  targetKey: '',
  position: { x: 0, y: 0, z: 0 },
  normal: { x: 0, y: 0, z: 1 },
  up: { x: 0, y: 1, z: 0 },
  rotation: 0,
  sizeMode: 'SOURCE',
  width: 1,
  height: 1,
  ownDepth: false,
  depth: 1,
  kind: 'ATLAS',
  atlas: '',
  cell: '',
  material: '',
  blend: 'BLEND',
  color: '#ffffff',
  opacity: 1,
  visible: true,
  text: createTextDecalTarget(),
});

/** What the fields write: edits (their JSON form), with the gesture's end. */
export type DecalWrite = (edits: DecalDebugEdits, last: boolean) => void;

/** What the fields read and do besides their values. */
export type DecalItemsContext = {
  target: DecalWindowTarget;
  /** The value each field was built with (its reset). */
  base: DecalWindowTarget;
  write: DecalWrite;
  /** A source field's new source (`setPlacedDecalSourceField` on the decal's source now). */
  sourceWith: (field: 'atlas' | 'cell' | 'blend' | TextDecalField, value: unknown) => unknown;
  /** The entities a decal can be placed on, as select options (its target's first). */
  getTargetOptions: () => { text: string; value: string }[];
  /** The materials an atlas decal can be drawn with (the scene's). */
  getMaterialOptions: () => { text: string; value: string }[];
  atlases: DecalAtlasEntry[];
  fonts: () => DecalFontEntry[];
  /** Switches the source's kind (a button: it places the decal again). */
  setKind: (kind: 'ATLAS' | 'TEXT') => void;
};

/** The material decal tab's pane items as a window grid's: a pane folder's `content` is a grid
 * folder's `items` (its fields are the kit's already, bound by `target` and `key`) */
const toWindowItems = (items: readonly DebuggerPaneItem[]): PropertyGridItem[] =>
  items.map((item) =>
    item.type === 'folder'
      ? {
          type: 'folder',
          id: item.id,
          title: item.title,
          expanded: item.expanded,
          hidden: item.hidden,
          items: toWindowItems(item.content),
        }
      : (item as PropertyGridItem)
  );

/** The size's edit from the target's mode and values */
const toSize = (t: DecalWindowTarget) =>
  t.sizeMode === 'SOURCE'
    ? null
    : t.sizeMode === 'WIDTH'
      ? t.width
      : ([t.width, t.height] as [number, number]);

/** A field bound to the target's key, its reset the base's, writing `toEdits(value)` */
const bind = <K extends keyof DecalWindowTarget>(
  ctx: DecalItemsContext,
  key: K,
  label: string,
  toEdits: (value: DecalWindowTarget[K]) => DecalDebugEdits,
  extra: Record<string, unknown> = {}
): PropertyGridItem =>
  ({
    target: ctx.target,
    key,
    label,
    default: ctx.base[key],
    onChange: (value: DecalWindowTarget[K], e: { last: boolean }) =>
      ctx.write(toEdits(value), e.last),
    ...extra,
  }) as unknown as PropertyGridItem;

/** The target and the placement: position, normal, up, rotation, size and depth */
export const getPlacementItems = (ctx: DecalItemsContext): PropertyGridItem[] => {
  const t = ctx.target;
  return [
    bind(ctx, 'targetKey', 'Target', (target) => ({ target }), {
      searchable: true,
      options: ctx.getTargetOptions,
      hint: "The entity it's placed on; its placement is in that entity's space.",
    }),
    bind(ctx, 'position', 'Position', (position) => ({ position }), {
      step: 0.01,
      precision: 3,
      hint: "Its centre, in the target's space.",
    }),
    bind(ctx, 'normal', 'Normal', (normal) => ({ normal }), {
      step: 0.01,
      precision: 3,
      hint: "Its plane's normal (the surface's at its centre), in the target's space.",
    }),
    bind(ctx, 'up', 'Up', (up) => ({ up }), {
      step: 0.01,
      precision: 3,
      hint: "Where its top points, projected onto its plane (the target's +y by default).",
    }),
    bind(ctx, 'rotation', 'Rotation', (rotation) => ({ rotation }), {
      kind: 'angle',
      angleUnit: 'radians',
    }),
    bind(ctx, 'sizeMode', 'Size', (sizeMode) => ({ size: toSize({ ...t, sizeMode }) }), {
      kind: 'segmented',
      options: [
        { label: "source's", value: 'SOURCE' },
        { label: 'width', value: 'WIDTH' },
        { label: 'w × h', value: 'BOTH' },
      ],
      hint: "The source's own size, a width with its aspect, or a width and height (metres).",
    }),
    // Each min on its step's grid: the kit snaps a typed value to `min + k × step`
    bind(ctx, 'width', 'Width', (width) => ({ size: toSize({ ...t, width }) }), {
      unit: 'm',
      min: 0.01,
      step: 0.01,
      precision: 3,
      disabled: () => t.sizeMode === 'SOURCE',
    }),
    bind(ctx, 'height', 'Height', (height) => ({ size: toSize({ ...t, height }) }), {
      unit: 'm',
      min: 0.01,
      step: 0.01,
      precision: 3,
      hidden: () => t.sizeMode !== 'BOTH',
    }),
    bind(ctx, 'ownDepth', 'Own depth', (on) => ({ depth: on ? t.depth : null }), {
      kind: 'switch',
      hint: "How far a mesh's projection reaches along the normal (default its larger side).",
    }),
    bind(ctx, 'depth', 'Depth', (depth) => ({ depth }), {
      unit: 'm',
      min: 0.01,
      step: 0.01,
      precision: 3,
      hidden: () => !t.ownDepth,
    }),
  ];
};

/** An atlas decal's source: its atlas, cell (and thumbnails) and material */
const getAtlasItems = (ctx: DecalItemsContext): PropertyGridItem[] => {
  const t = ctx.target;
  const cells = () => Object.keys(ctx.atlases.find((atlas) => atlas.id === t.atlas)?.cells ?? {});
  return [
    bind(
      ctx,
      'atlas',
      'Atlas',
      (atlas) => {
        // Its first cell: another atlas has other cells
        const first = Object.keys(ctx.atlases.find((a) => a.id === atlas)?.cells ?? {})[0] ?? '';
        return { source: { kind: 'ATLAS', atlas, cell: first } };
      },
      { options: ctx.atlases.map((atlas) => ({ text: atlas.id, value: atlas.id })) }
    ),
    bind(ctx, 'cell', 'Cell', (cell) => ({ source: ctx.sourceWith('cell', cell) as never }), {
      searchable: true,
      options: () => cells().map((cell) => ({ text: cell, value: cell })),
    }),
    {
      type: 'folder',
      id: 'decal/cells',
      title: 'Cell thumbnails',
      expanded: false,
      items: [
        {
          type: 'custom',
          build: (container) => {
            const picker = createDecalCellPicker({
              atlas: t.atlas,
              getCell: () => t.cell,
              onPick: (cell) => ctx.write({ source: ctx.sourceWith('cell', cell) as never }, true),
            });
            container.elem.append(picker.elem);
            return picker.refresh;
          },
        },
      ],
    },
    bind(ctx, 'material', 'Material', (material) => ({ material }), {
      searchable: true,
      options: ctx.getMaterialOptions,
      hint: "The decal material its scene's pool draws it with (a material of the scene's).",
    }),
  ];
};

/** A text decal's source: the material decal tab's fields, its blend and its effects */
const getTextItems = (ctx: DecalItemsContext): PropertyGridItem[] => {
  const t = ctx.target;
  const text = getTextDecalItems(
    0,
    t.text,
    ctx.base.text,
    ctx.fonts,
    (field, value, last) => ctx.write({ source: ctx.sourceWith(field, value) as never }, last),
    { folderId: 'decal/effects', fontSizeUnit: 'm/em', loadsFont: 'placing the decal loads it' }
  );
  return [
    ...toWindowItems(text.source),
    bind(ctx, 'blend', 'Blend', (blend) => ({ source: ctx.sourceWith('blend', blend) as never }), {
      kind: 'segmented',
      options: TEXT_DECAL_BLENDS.map((blend) => ({ label: blend.toLowerCase(), value: blend })),
      hint: 'Blend: soft edges, sorted. Cutout: cut at half coverage, no sorting.',
    }),
    ...toWindowItems([text.effects]),
  ];
};

/** The source: its kind's switch, then the atlas's or the text's fields */
export const getSourceItems = (ctx: DecalItemsContext): PropertyGridItem[] => {
  const t = ctx.target;
  return [
    {
      type: 'folder',
      id: 'decal/source',
      title: 'Source',
      items: [
        {
          target: t,
          key: 'kind',
          label: 'Kind',
          kind: 'segmented',
          options: [
            { label: 'atlas cell', value: 'ATLAS' },
            { label: 'text', value: 'TEXT' },
          ],
          hint: 'Another kind places the decal again (another pool draws it).',
          onChange: (kind: 'ATLAS' | 'TEXT', e: { last: boolean }) => {
            if (e.last) ctx.setKind(kind);
          },
        } as unknown as PropertyGridItem,
        ...(t.kind === 'ATLAS' ? getAtlasItems(ctx) : getTextItems(ctx)),
      ],
    },
  ];
};

/** The look: colour, opacity, visibility */
export const getLookItems = (ctx: DecalItemsContext): PropertyGridItem[] => [
  bind(ctx, 'color', 'Colour', (color) => ({ color }), {
    hint: "Multiplied into the material's colour (a text decal's colours too).",
  }),
  bind(ctx, 'opacity', 'Opacity', (opacity) => ({ opacity }), { min: 0, max: 1, step: 0.01 }),
  bind(ctx, 'visible', 'Visible', (visible) => ({ disabled: !visible }), {
    hint: "Off: the entity is disabled (the scene JSON's entityOpts.disabled).",
  }),
];

/** A note: why the decal isn't drawn, when it isn't */
export const getDrawnNoteItem = (isDrawn: () => boolean): DebuggerPaneItem =>
  getNoteItem(() =>
    isDrawn()
      ? ''
      : "It misses its target's surface there (hidden until it hits): Snap to target puts it on the surface."
  );
