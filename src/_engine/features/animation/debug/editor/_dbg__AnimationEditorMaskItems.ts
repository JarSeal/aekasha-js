// p383 Phase 5 (section 4); p387 Phase 3 section 4 (the legend shared)
/**
 * The animation editor's Graph tab, its Bone masks folder: which of the graph's masks the stage's
 * skeleton is coloured by, and what each colour is.
 */
import type {
  PropertyGridCustomItem,
  PropertyGridFolderItem,
} from '../../../../ui/forms/PropertyGridItems';
import type { AnimGraphDef } from '../../graph/AnimGraphTypes';
import { getMaskColor, listMaskWeights } from './_dbg__MaskLines';
import styles from './AnimationEditor.module.scss';

export type AnimationEditorMaskCtx = {
  /** The mask shown, null for none */
  getMask: () => string | null;
  setMask: (name: string | null) => void;
  /** Its weight per bone of the model, null without one shown */
  getWeights: () => ArrayLike<number> | null;
  /** Whether the stage can draw it (the lines feature) */
  canDraw: () => boolean;
};

/** A mask's colours: each weight it gives with its colour and its bones' count, read at each
 * refresh (built again when the weights are another array). */
export const getMaskLegendItem = (
  getWeights: () => ArrayLike<number> | null
): PropertyGridCustomItem => ({
  type: 'custom',
  build: (container) => {
    const legend = container.add({ tag: 'ul', class: styles.maskLegend });
    let shown: ArrayLike<number> | null = null;
    const refresh = () => {
      const weights = getWeights();
      if (weights === shown) return;
      shown = weights;
      legend.removeChildren();
      for (const { weight, count } of weights ? listMaskWeights(weights) : []) {
        legend.add({
          tag: 'li',
          style: { '--_mask': getMaskColor(weight) },
          text: `${weight} · ${count} ${count === 1 ? 'bone' : 'bones'}`,
        });
      }
    };
    refresh();
    return refresh;
  },
});

/** A mask's name with the layers it masks, as a select's option: "upperBody (upper, aim)" */
export const getMaskOptionLabel = (graph: Pick<AnimGraphDef, 'layers'>, name: string) => {
  const layers = graph.layers.filter(({ mask }) => mask === name).map((layer) => layer.name);
  return `${name} (${layers.join(', ') || 'no layer'})`;
};

/** The folder, null for a graph without masks. */
export const getMaskFolder = (
  ctx: AnimationEditorMaskCtx,
  graph: Pick<AnimGraphDef, 'masks' | 'layers'> | null
): PropertyGridFolderItem | null => {
  const names = Object.keys(graph?.masks ?? {});
  if (!graph || !names.length) return null;
  const getLabel = (name: string) => getMaskOptionLabel(graph, name);
  return {
    type: 'folder',
    id: 'boneMasks',
    title: 'Bone masks',
    items: [
      {
        label: 'On the skeleton',
        hint: ctx.canDraw()
          ? 'A mask’s weight per bone, by its colour; a bone’s name on the stage has the number'
          : 'The skeleton needs lines()',
        kind: 'select',
        options: [
          { label: 'None', value: '' },
          ...names.map((name) => ({ label: getLabel(name), value: name })),
        ],
        default: '',
        disabled: () => !ctx.canDraw(),
        get: () => ctx.getMask() ?? '',
        set: () => {},
        onChange: (value) => ctx.setMask(value ? String(value) : null),
      },
      getMaskLegendItem(ctx.getWeights),
    ],
  };
};
