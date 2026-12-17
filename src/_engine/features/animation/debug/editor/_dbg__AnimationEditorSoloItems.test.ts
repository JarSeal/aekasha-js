import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import type { CMPHandle } from '../../../../ui/core/CMPTypes';
import { createHudRoot, getHUDRootCMP } from '../../../../ui/core/HUD';
import { registerBuiltInIcons } from '../../../../ui/core/icons/SvgIcon';
import { createPropertyGrid } from '../../../../ui/forms/PropertyGrid';
import {
  addPropertyGridItems,
  type PropertyGridItem,
} from '../../../../ui/forms/PropertyGridItems';
import { stubKitDomAsync } from '../../../../ui/testing/KitDom';
import type { AnimGraphDef } from '../../graph/AnimGraphTypes';
import { getMaskFolder } from './_dbg__AnimationEditorMaskItems';
import { createSandboxSolo } from './_dbg__AnimationEditorSolo';
import { formatWeights, getSoloFolder } from './_dbg__AnimationEditorSoloItems';
import { getMaskColor, listMaskWeights } from './_dbg__MaskLines';

const GRAPH: AnimGraphDef = {
  facts: { left: { type: 'NUMBER' }, forward: { type: 'NUMBER' } },
  masks: { chest: [{ bone: 'spine', weight: 1 }], spare: [{ bone: 'arm', weight: 1 }] },
  layers: [
    {
      name: 'base',
      entry: 'move',
      states: [
        {
          name: 'move',
          motion: {
            blend2D: {
              x: 'left',
              y: 'forward',
              points: [
                { slot: 'idle', at: [0, 0] },
                { slot: 'walk', at: [0, 1] },
                { slot: 'side', at: [1, 0] },
                { slot: 'diagonal', at: [1, 1] },
              ],
            },
          },
        },
      ],
    },
    {
      name: 'hit',
      blend: 'ADDITIVE',
      mask: 'chest',
      reference: { slot: 'stand', time: 0 },
      entry: 'hit',
      states: [{ name: 'hit', motion: { slot: 'hit' } }],
    },
  ],
};

let root: CMPHandle | null = null;
beforeAll(async () => {
  await stubKitDomAsync();
  createHudRoot({ slot: document.getElementById('hudSlot')! });
  registerBuiltInIcons();
});
afterEach(() => root?.remove());

const show = (folder: PropertyGridItem) => {
  const grid = createPropertyGrid();
  addPropertyGridItems(grid, [folder]);
  root = getHUDRootCMP().add(grid.cmp);
  return root.elem;
};

describe('the One AnimState folder', () => {
  let solo: ReturnType<typeof createSandboxSolo>;
  const create = () =>
    getSoloFolder({
      solo,
      pick: vi.fn(),
      setAlone: vi.fn(),
      getClipName: (slot) => (slot === 'walk' ? 'Walk_Fwd' : null),
    })!;
  beforeEach(() => {
    solo = createSandboxSolo({
      getGraphDef: () => GRAPH,
      getInstance: () => null,
      writeFact: vi.fn(),
    });
  });

  test("draws a blend space's triangles and its points as large as their weights", () => {
    solo.setAlone(true);
    const { folder, refresh } = create();
    const elem = show(folder);
    const figure = elem.querySelector('.aekPad2D__pad > svg')!;
    expect(figure.querySelectorAll('polygon')).toHaveLength(2);
    const radii = () =>
      [...figure.querySelectorAll('circle')].map((dot) => Number(dot.getAttribute('r')));
    expect(radii()).toEqual([4, 1.2, 1.2, 1.2]);
    solo.setPoint({ x: 0, y: 0.5 });
    refresh();
    expect(radii()).toEqual([2.6, 2.6, 1.2, 1.2]);
    expect(figure.querySelectorAll('polygon[data-active]')).toHaveLength(1);
  });

  test("an additive one's says what it is over", () => {
    solo.pick('hit/hit');
    const elem = show(create().folder);
    expect(elem.querySelector('.aekPad2D')).toBeNull();
    expect(elem.textContent).toContain('stand at 0 s');
    // Not played alone: its weight is the graph's
    expect(elem.querySelector('.aekField[data-disabled] .aekField__label')?.textContent).toBe(
      'Weight'
    );
  });

  test('lists the weights, the heaviest first, with their clips', () => {
    const points = [
      { slot: 'idle', x: 0, y: 0 },
      { slot: 'walk', x: 0, y: 1 },
      { slot: 'run', x: 0, y: 2 },
    ];
    const getClipName = (slot: string) => (slot === 'walk' ? 'Walk_Fwd' : slot);
    expect(formatWeights({ points }, [0.251, 0.749, 0], getClipName)).toBe(
      '75 % walk · Walk_Fwd\n25 % idle'
    );
  });
});

describe('the Bone masks folder', () => {
  test("names each mask's layers and what the colours are", () => {
    let mask: string | null = 'chest';
    const ctx = {
      getMask: () => mask,
      setMask: (name: string | null) => (mask = name),
      getWeights: () => (mask ? weights : null),
      canDraw: () => true,
    };
    const weights = [0, 0.3, 1, 1];
    const elem = show(getMaskFolder(ctx, GRAPH)!);
    expect([...elem.querySelectorAll('li')].map((item) => item.textContent)).toEqual([
      '1 · 2 bones',
      '0.3 · 1 bone',
      '0 · 1 bone',
    ]);
    expect(elem.textContent).toContain('chest (hit)');
    expect(getMaskFolder(ctx, { layers: [] })).toBeNull();
  });

  test('a weight has a colour from just over 0 to 1, and 0 one of its own', () => {
    expect([0, 1].map(getMaskColor)).toEqual(['#6b7280', '#fde725']);
    // Not grey: the bone is in the mask
    expect(getMaskColor(0.001)).toBe(getMaskColor(0.05));
    expect(listMaskWeights([0.3, 0.3])).toEqual([{ weight: 0.3, count: 2 }]);
  });
});
