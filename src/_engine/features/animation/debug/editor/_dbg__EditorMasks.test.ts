import { beforeEach, expect, test, vi } from 'vitest';
import type { AnimGraphDef } from '../../graph/AnimGraphTypes';
import { GRAPH_TEST_HUMANOID, HUMANOID, HUMANOID_ROLES } from '../../graph/AnimGraphTestRig';
import type { AnimationEditorData } from './_dbg__AnimationEditorAssets';
import { createEditorMasks } from './_dbg__EditorMasks';

const sandboxGraph = {
  masks: { upper: [{ role: 'SPINE_2', weight: 1 }] },
  layers: [],
} as unknown as AnimGraphDef;
const dataGraph = {
  masks: {
    legs: [{ role: 'LEFT_UPPER_LEG', weight: 0.5 }],
    torso: [{ role: 'SPINE_1', weight: 1 }],
  },
  layers: [],
};
let selected: Record<string, string>;
let data: AnimationEditorData;
const setSkeletonWeights = vi.fn();
const refresh = vi.fn();
const instance = { importId: 'humanoid', rig: GRAPH_TEST_HUMANOID.rig };
const create = () =>
  createEditorMasks({
    getData: () => data,
    getGraphDataGraphId: () => 'g',
    getGraphDataSelected: () => selected,
    persist: () => {},
    getSandboxGraph: () => sandboxGraph,
    getInstance: () => instance,
    getRoles: () => HUMANOID_ROLES,
    setSkeletonWeights,
    refresh,
    notify: () => {},
  });

beforeEach(() => {
  selected = {};
  data = { animGraphs: { g: dataGraph } } as unknown as AnimationEditorData;
  setSkeletonWeights.mockClear();
});

test('the Graph tab’s pick colours the skeleton, the Skeleton tab’s wins while its folder shows', () => {
  const masks = create();
  expect(masks.getWeights()).toBeNull();
  masks.graphTab.setMask('upper');
  expect(masks.graphTab.getMask()).toBe('upper');
  const upper = masks.getWeights()!;
  expect(upper[HUMANOID.chest]).toBe(1);
  expect(upper[HUMANOID.spine1]).toBe(0);
  expect(setSkeletonWeights).toHaveBeenLastCalledWith(upper);
  // Kept while nothing changed: the same array
  expect(masks.getWeights()).toBe(upper);

  // The Graph data tab's first mask without a selection, its selected one with
  expect(masks.boneMask.getWeights()).toBeNull();
  masks.boneMask.setShown(true);
  expect(masks.boneMask.getMaskName()).toBe('legs');
  expect(masks.getWeights()![HUMANOID.footL]).toBe(0.5);
  masks.boneMask.selectMask('torso');
  expect(selected.masks).toBe('torso');
  expect(setSkeletonWeights.mock.lastCall![0][HUMANOID.chest]).toBe(1);
  expect(masks.boneMask.getWeights()![HUMANOID.hips]).toBe(0);

  // An edit is another mask object: weights again
  const before = masks.getWeights();
  data = {
    animGraphs: {
      g: { ...dataGraph, masks: { ...dataGraph.masks, torso: [{ role: 'HIPS', weight: 1 }] } },
    },
  } as unknown as AnimationEditorData;
  expect(masks.getWeights()).not.toBe(before);
  expect(masks.getWeights()![HUMANOID.footR]).toBe(1);

  masks.boneMask.setShown(false);
  expect(masks.getWeights()).toEqual(upper);
  // Another graph without the Graph tab's mask: none
  masks.graphTab.setMask('gone');
  expect(masks.graphTab.getMask()).toBeNull();
  expect(masks.getWeights()).toBeNull();
});
