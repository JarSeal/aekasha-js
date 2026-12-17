// p383 Phase 5 (section 4)
/**
 * The animation editor's Graph tab, its One AnimState folder: a blend space of the model's graph on
 * the 2D pad (a 1D one: a slider) with its clips' weights, at the running graph's values, or played
 * alone, dragged; an additive AnimState alone over its reference, at a weight.
 */
import type { Field } from '../../../../ui/forms/Field';
import type {
  PropertyGridFolderItem,
  PropertyGridItem,
} from '../../../../ui/forms/PropertyGridItems';
import { createBlendSpaceFigure } from './_dbg__BlendSpaceFigure';
import type { SandboxSolo } from './_dbg__AnimationEditorSolo';
import {
  createSpaceWeights,
  formatReference,
  type SoloSpace,
  type SoloState,
  type SpaceRange,
} from './_dbg__SandboxSolo';
import styles from './AnimationEditor.module.scss';

export type AnimationEditorSoloCtx = {
  solo: Pick<
    SandboxSolo,
    'getStates' | 'getPicked' | 'isAlone' | 'readPoint' | 'setPoint' | 'getWeight' | 'setWeight'
  >;
  /** Picks an AnimState; the one before it alone, it plays in its place. */
  pick: (key: string) => void;
  /** Plays the picked one alone, or the whole graph again. */
  setAlone: (isAlone: boolean) => void;
  /** The clip a slot plays in the running graph, null without one */
  getClipName: (slot: string) => string | null;
};

export type SoloFolder = {
  folder: PropertyGridFolderItem;
  /** Draws the weights as they're now. */
  refresh: () => void;
};

/** A weight under this isn't listed */
const MIN_SHOWN = 0.005;

/** "62 % jogFwd · Jog_Fwd_Loop", a line per clip with a weight, the heaviest first. */
export const formatWeights = (
  { points }: Pick<SoloSpace, 'points'>,
  weights: ArrayLike<number>,
  getClipName: AnimationEditorSoloCtx['getClipName']
) =>
  points
    .map(({ slot }, i) => ({ slot, weight: weights[i] }))
    .filter(({ weight }) => weight >= MIN_SHOWN)
    .sort((a, b) => b.weight - a.weight)
    .map(({ slot, weight }) => {
      const clip = getClipName(slot);
      return `${Math.round(weight * 100)} % ${slot}${clip && clip !== slot ? ` · ${clip}` : ''}`;
    })
    .join('\n');

/** A step fine enough for the range: 0.05 for metres a second, 0.01 for radians */
const getStep = ({ min, max }: SpaceRange) => (max - min > 4 ? 0.05 : 0.01);

/** The space's field: the pad with its figure, or the slider; and the weights under it */
const getSpaceItems = (ctx: AnimationEditorSoloCtx, space: SoloSpace) => {
  const { solo } = ctx;
  const weights = createSpaceWeights(space);
  const is2D = space.y !== null;
  const { range } = space;
  let figure: ReturnType<typeof createBlendSpaceFigure> | null = null;
  const read = () => {
    const { x, y } = solo.readPoint();
    return weights?.read(x, y) ?? [];
  };
  const common = {
    class: [styles.wideField, styles.blendSpace],
    disabled: () => !solo.isAlone(),
    set: () => {},
  };
  const field: PropertyGridItem = is2D
    ? {
        ...common,
        label: 'Blend space',
        hint: `Right: ${space.x}. Up: ${space.y}. Dragged while it plays alone.`,
        kind: 'pad2d',
        axes: {
          x: { ...range.x, step: getStep(range.x) },
          y: { ...range.y, step: getStep(range.y) },
        },
        get: solo.readPoint,
        onChange: (value) => {
          const { x, y } = value as { x: number; y: number };
          solo.setPoint({ x, y });
        },
        onCreate: ({ cmp }: Field<unknown>) => {
          if (!weights) return;
          figure = createBlendSpaceFigure(space, weights);
          figure.setWeights(read());
          cmp.elem.querySelector('.aekPad2D__pad')?.prepend(figure.elem);
        },
      }
    : {
        ...common,
        label: 'Blend space',
        hint: `${space.x}, its ticks the clips. Dragged while it plays alone.`,
        kind: 'slider',
        ...range.x,
        step: getStep(range.x),
        ticks: space.points.map(({ x }) => x),
        get: () => solo.readPoint().x,
        onChange: (value) => solo.setPoint({ x: Number(value), y: 0 }),
      };
  const items: PropertyGridItem[] = [
    field,
    {
      label: 'Weights',
      class: styles.wideField,
      kind: 'monitor',
      readonly: true,
      interval: 'refresh',
      multiline: true,
      rows: is2D ? 3 : 2,
      get: () => formatWeights(space, read(), ctx.getClipName),
    },
  ];
  return { items, refresh: () => figure?.setWeights(read()) };
};

const getAdditiveItems = (
  { solo }: AnimationEditorSoloCtx,
  { reference, layer, state }: SoloState
): PropertyGridItem[] => [
  {
    label: 'Over',
    kind: 'monitor',
    readonly: true,
    interval: 'refresh',
    get: () => formatReference(reference!),
    hint: `The pose its difference is taken from, the base while it plays alone${layer.mask ? `; through the mask ${layer.mask}` : ''}${state.turn === undefined ? '' : '; its turn reads the Facts above, as it’s entered'}`,
  },
  {
    label: 'Weight',
    hint: 'At 0 the reference alone',
    kind: 'slider',
    min: 0,
    max: 1,
    step: 0.05,
    default: 1,
    disabled: () => !solo.isAlone(),
    get: solo.getWeight,
    set: () => {},
    onChange: (value) => solo.setWeight(Number(value)),
  },
];

/** The folder, null for a graph without a blend space or an additive AnimState. */
export const getSoloFolder = (ctx: AnimationEditorSoloCtx): SoloFolder | null => {
  const { solo } = ctx;
  const picked = solo.getPicked();
  if (!picked) return null;
  const space = picked.space && getSpaceItems(ctx, picked.space);
  return {
    folder: {
      type: 'folder',
      id: 'oneAnimState',
      title: 'One AnimState',
      items: [
        {
          label: 'AnimState',
          hint: 'The graph’s blend spaces and additive AnimStates',
          kind: 'select',
          searchable: true,
          options: solo.getStates().map(({ key, label }) => ({ label, value: key })),
          get: () => solo.getPicked()?.key ?? '',
          set: () => {},
          onChange: (value) => ctx.pick(String(value)),
        },
        {
          label: 'Play it alone',
          hint: picked.reference
            ? 'Over its reference, looped, in the graph’s place'
            : 'In the graph’s place, without the body: its parameters are yours',
          kind: 'switch',
          default: false,
          get: solo.isAlone,
          set: () => {},
          onChange: (value) => ctx.setAlone(value === true),
        },
        ...(picked.reference ? getAdditiveItems(ctx, picked) : []),
        ...(space?.items ?? []),
      ],
    },
    refresh: () => space?.refresh(),
  };
};
