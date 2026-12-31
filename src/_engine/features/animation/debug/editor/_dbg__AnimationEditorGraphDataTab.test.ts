import { beforeAll, beforeEach, expect, test, vi } from 'vitest';

const m = vi.hoisted(() => ({
  recorded: [] as { type: string; label: string; payload: unknown; coalesceKey?: string }[],
  handlers: new Map<string, { undo: (p: unknown) => void; redo: (p: unknown) => void }>(),
}));
vi.mock(import('../../../../debug/_dbg__UndoRedo'), async (importOriginal) => ({
  ...(await importOriginal()),
  _recordUndoRedoAction: (type: string, label: string, payload: unknown) => {
    m.recorded.push({ type, label, payload: JSON.parse(JSON.stringify(payload)) });
  },
  _recordOrCoalesceUndoRedoAction: ((
    type: string,
    label: string,
    payload: { prev: unknown; next: unknown },
    coalesceKey: string
  ) => {
    const top = m.recorded.at(-1);
    if (top?.coalesceKey === coalesceKey) {
      top.payload = { ...(top.payload as object), next: payload.next };
      return;
    }
    m.recorded.push({ type, label, payload: JSON.parse(JSON.stringify(payload)), coalesceKey });
  }) as never,
  _registerUndoRedoActionHandler: ((type: string, handler: never) => {
    m.handlers.set(type, handler);
  }) as never,
}));

import { CMP } from '../../../../ui/core/CMP';
import { createHudRoot, getHUDRootCMP } from '../../../../ui/core/HUD';
import { registerBuiltInIcons } from '../../../../ui/core/icons/SvgIcon';
import { dispatchKey, stubKitDomAsync } from '../../../../ui/testing/KitDom';
import type { AnimGraphDef } from '../../graph/AnimGraphTypes';
import type { AnimationEditorData } from './_dbg__AnimationEditorAssets';
import { getAssetJson, registerAssetEdits } from './_dbg__AnimationEditorAssetEdits';
import {
  type AnimationEditorGraphDataCtx,
  findPathElement,
  getGraphDataProblems,
  getGraphDataTab,
  getGraphDataTabGraphId,
  getPathSelections,
} from './_dbg__AnimationEditorGraphDataTab';
import type { GraphDataTabState } from './_dbg__AnimationEditorStore';
import { type AssetDrafts, createAssetDrafts } from './_dbg__AssetDraft';
import { GRAPH_PATH_ATTR } from './_dbg__GraphDataFields';
import { LAYER_LABELS } from './_dbg__GraphDataLayerItems';
import {
  DIRECTION_LABELS,
  MARGIN_LABELS,
  MODIFIER_LABELS,
  SHARE_LABELS,
  WALL_LABELS,
  WIND_LABELS,
} from './_dbg__GraphDataModifierItems';
import {
  BLEND_LABELS,
  CLIP_MOTION_LABELS,
  MATCH_LABELS,
  PHRASE_LABELS,
  PHRASE_PART_LABELS,
  POINT_LABELS,
} from './_dbg__GraphDataMotionItems';
import { STATE_LABELS } from './_dbg__GraphDataStateItems';
import {
  DRIFT_LABELS,
  FACT_LABELS,
  GRAPH_LABELS,
  LEAN_LABELS,
  SYNC_GROUP_LABELS,
  TARGET_LABELS,
  VAR_LABELS,
} from './_dbg__GraphDataValueItems';

beforeAll(async () => {
  await stubKitDomAsync();
  createHudRoot({ slot: document.getElementById('hudSlot')! });
  registerBuiltInIcons();
});

/** Every part of the schema at least once */
const GRAPH = {
  id: 'g',
  name: 'Test graph',
  facts: {
    speed: { type: 'NUMBER' },
    armed: { type: 'BOOL' },
    stance: { type: 'ENUM', names: ['A', 'B'] },
    fire: { type: 'TRIGGER' },
  },
  vars: { since: { type: 'TIMER' }, on: { type: 'BOOL' }, n: { type: 'NUMBER', initial: 1 } },
  masks: { upper: [{ role: 'SPINE_1' }] },
  syncGroups: { feet: { markers: ['footL', 'footR'] } },
  drift: { yawRate: 90 },
  modifiers: [
    { type: 'STRIDE_WARP' },
    { type: 'ORIENTATION_WARP', direction: { left: 'speed', forward: 'speed' } },
    { type: 'FOOT_LOCK' },
    { type: 'FOOT_IK' },
    { type: 'AIM_YAW', yaw: 'speed' },
    {
      type: 'TWO_BONE_IK',
      root: 'LEFT_UPPER_ARM',
      mid: 'LEFT_LOWER_ARM',
      end: 'LEFT_HAND',
      target: 'grip',
      pole: { direction: [0, 0, -1] },
      matchRotation: true,
    },
    { type: 'CHAIN_IK', from: 'arm1', to: 'wrist', solver: 'CCD', target: 'reach', tip: 'grip' },
    { type: 'LIMB_CLAMP', states: ['walk'], bones: ['HEAD'], margin: 0.05 },
    { type: 'LOOK_AT', target: 'reach', shares: { spine: 0.05 } },
    { type: 'AIM_IK', target: 'reach', barrel: 'grip', maxCorrection: 5 },
    { type: 'HAND_IK', side: 'RIGHT', target: 'grip', tip: 'weaponR', curve: 'handR' },
    {
      type: 'SPRING_CHAIN',
      from: 'tail_01',
      to: 'tail_05',
      stiffness: 0.2,
      wind: { x: 'speed' },
      colliders: [{ bone: 'LEFT_UPPER_LEG', end: 'LEFT_LOWER_LEG', radius: 0.08 }],
    },
    { type: 'JIGGLE', bone: 'ear_L', tip: [0, 0.1, 0], maxOffset: 0.02, maxAngle: 30 },
  ],
  targets: { grip: { type: 'TRANSFORM' }, reach: { type: 'POINT' } },
  layers: [
    {
      name: 'base',
      entry: 'idle',
      states: [
        { name: 'idle', motion: { slot: 'idle' }, match: { speed: 'speed' }, action: 'fire' },
        {
          name: 'walk',
          motion: {
            blend1D: {
              x: 'speed',
              points: [
                { slot: 'idle', at: 0 },
                { slot: 'walk', at: 1 },
              ],
            },
          },
          sync: 'feet',
        },
        {
          name: 'move',
          motion: {
            blend2D: {
              x: 'speed',
              y: 'speed',
              points: [
                { slot: 'a', at: [0, 0] },
                { slot: 'b', at: [1, 0] },
                { slot: 'c', at: [0, 1] },
              ],
            },
          },
        },
        {
          name: 'go',
          motion: {
            phrase: {
              start: [{ slot: 's', match: { distance: 'START' } }],
              loop: { slot: 'l' },
              stop: [{ slot: 't', after: 'footL', match: { distance: 'STOP' } }],
              stopWhen: 'speed < 0.1',
              then: 'idle',
            },
          },
        },
        { name: 'halt', motion: { slot: 'halt' }, match: { distance: 'STOP' } },
        { name: 'crouch', motion: { slot: 'c' }, match: { phase: 'speed' } },
      ],
      transitions: [{ from: 'idle', to: 'walk', when: 'speed > 0.1' }],
    },
    {
      name: 'hit',
      mask: 'upper',
      blend: 'ADDITIVE',
      space: 'MESH',
      reference: { slot: 'idle', time: 0 },
      entry: 'none',
      states: [
        {
          name: 'none',
          motion: { slot: 'idle' },
          reference: { slot: 'idle', time: 0 },
          turn: 0.5,
        },
      ],
    },
  ],
  __sourcePath: 'src/app/g.animGraph.json',
};

let drafts: AssetDrafts;
let tab: GraphDataTabState;
let followed: string | null;
const notify = vi.fn();
const rebuild = vi.fn();
const fileData = { animGraphs: { g: GRAPH, other: { ...GRAPH, id: 'other' } } };
const ctx: AnimationEditorGraphDataCtx = {
  getData: () =>
    ({
      animGraphs: {
        g: getAssetJson('animGraphs', 'g'),
        other: getAssetJson('animGraphs', 'other'),
      },
    }) as unknown as AnimationEditorData,
  getState: () => tab,
  persist: () => {},
  getFollowedGraphId: () => followed,
  notify,
  refresh: () => {},
  rebuild,
};

type Item = Record<string, unknown> & {
  label?: string;
  title?: string;
  type?: string;
  content?: Item[];
  build?: (container: ReturnType<typeof CMP>) => (() => void) | void;
};
const build = () => {
  const content = (getGraphDataTab(ctx).content as () => unknown[])();
  return content.flatMap((part) => (part as { pane?: true; content?: Item[] }).content ?? []);
};
const find = (items: readonly Item[], name: string): Item => {
  for (const item of items) {
    if ((item.label ?? item.title) === name) return item;
    const inner = item.content && find(item.content, name);
    if (inner) return inner;
  }
  return undefined as never;
};
/** The shown one of several items of a label */
const findShown = (items: readonly Item[], name: string): Item => {
  const found: Item[] = [];
  const walk = (list: readonly Item[]) => {
    for (const item of list) {
      if ((item.label ?? item.title) === name) found.push(item);
      if (item.content) walk(item.content);
    }
  };
  walk(items);
  return found.find((item) => !(item.hidden as (() => boolean) | undefined)?.()) as Item;
};
const change = (item: Item, value: unknown) =>
  (item.onChange as (v: unknown, c: object) => void)(value, { last: true, prev: undefined });
const doc = () => getAssetJson('animGraphs', 'g') as unknown as AnimGraphDef;
const undo = () => {
  const last = m.recorded.pop()!;
  m.handlers.get(last.type)!.undo(last.payload);
};

/** Every label the items show: their labels and titles, and a custom item's built text */
const collectLabels = (items: readonly Item[], out: Set<string>) => {
  for (const item of items) {
    if (item.label) out.add(item.label);
    if (item.title) out.add(item.title);
    if (item.type === 'custom' && item.build) {
      const container = CMP();
      getHUDRootCMP().add(container);
      item.build(container);
      for (const elem of container.elem.querySelectorAll('label, [aria-label]')) {
        out.add(elem.getAttribute('aria-label') ?? elem.textContent ?? '');
      }
      container.remove();
    }
    if (item.content) collectLabels(item.content, out);
  }
};

beforeEach(() => {
  m.recorded.length = 0;
  drafts = createAssetDrafts();
  tab = { graphId: null, selected: {} };
  followed = 'g';
  notify.mockClear();
  rebuild.mockClear();
  registerAssetEdits({
    getDrafts: () => drafts,
    persist: () => {},
    getFileData: () => fileData,
    onChange: () => {},
  });
});

test('the graph: picked, else the followed one', () => {
  expect(getGraphDataTabGraphId(ctx)).toBe('g');
  tab.graphId = 'other';
  expect(getGraphDataTabGraphId(ctx)).toBe('other');
  tab.graphId = 'gone';
  expect(getGraphDataTabGraphId(ctx)).toBe('g');
  followed = null;
  expect(getGraphDataTabGraphId(ctx)).toBeNull();
  expect(find(build(), 'Layers')).toBeUndefined();
});

test('every key of the schema has a field somewhere (Risk 2)', () => {
  const labels = new Set<string>();
  const selections: Record<string, string>[] = [
    { facts: 'speed', vars: 'since', states: 'idle', modifiers: '0' },
    { facts: 'armed', vars: 'on', states: 'walk', points: '0', modifiers: '1' },
    { facts: 'stance', vars: 'n', states: 'move', points: '0', modifiers: '2' },
    { facts: 'fire', states: 'go', starts: '0', stops: '0', modifiers: '3' },
    { states: 'halt', modifiers: '4', syncGroups: 'feet', masks: 'upper' },
    { states: 'crouch', modifiers: '5', targets: 'grip' },
    { layers: 'hit', states: 'none', modifiers: '6' },
    { modifiers: '7' },
    { modifiers: '8' },
    { modifiers: '9' },
    { modifiers: '10' },
    { modifiers: '11' },
    { modifiers: '12' },
  ];
  for (const selected of selections) {
    tab.selected = { ...selected };
    collectLabels(build(), labels);
  }
  const expected = [
    GRAPH_LABELS,
    FACT_LABELS,
    VAR_LABELS,
    SYNC_GROUP_LABELS,
    DRIFT_LABELS,
    LEAN_LABELS,
    LAYER_LABELS,
    STATE_LABELS,
    CLIP_MOTION_LABELS,
    BLEND_LABELS,
    POINT_LABELS,
    PHRASE_LABELS,
    PHRASE_PART_LABELS,
    MATCH_LABELS,
    MODIFIER_LABELS,
    MARGIN_LABELS,
    SHARE_LABELS,
    WALL_LABELS,
    WIND_LABELS,
    DIRECTION_LABELS,
    TARGET_LABELS,
  ].flatMap((labelsOf) => Object.values(labelsOf));
  expect(expected.filter((label) => !labels.has(label))).toEqual([]);
});

test('fields only where the schema allows them', () => {
  const labelsAt = (selected: Record<string, string>) => {
    tab.selected = selected;
    const labels = new Set<string>();
    collectLabels(find(build(), 'Selected AnimState').content!, labels);
    return labels;
  };
  // A Phrase: no loop mode of its own (its Loop folder is its motion's) nor an action
  let labels = labelsAt({ states: 'go' });
  expect(labels.has('Action')).toBe(false);
  expect(labels.has('Yaw')).toBe(true);
  expect(labels.has('Turn')).toBe(false);
  expect(labels.has('Reference')).toBe(false);
  // An additive MESH layer's: a reference and a turn, no yaw, tilt or height
  labels = labelsAt({ layers: 'hit', states: 'none' });
  expect(labels.has('Yaw')).toBe(false);
  expect(labels.has('Height')).toBe(false);
  expect(labels.has('Turn')).toBe(true);
  expect(labels.has('Reference')).toBe(true);
  expect(labels.has('Action')).toBe(true);
});

// p405 Phase 4
test("the drift's lean: each edit the whole lean object, a default leaving its key out", () => {
  const field = findShown(build(), 'Lean angle');
  change(field, 9);
  expect(doc().drift).toEqual({ yawRate: 90, lean: { angle: 9 } });
  change(findShown(build(), 'Lean half-life'), 0.3);
  expect(doc().drift?.lean).toEqual({ angle: 9, halfLife: 0.3 });
  // The defaults take the keys out, then the lean
  change(findShown(build(), 'Lean angle'), 7);
  change(findShown(build(), 'Lean half-life'), 0.15);
  expect(doc().drift).toEqual({ yawRate: 90 });
});

test('an edit is one undo entry, its default leaves the key out, and undoes', () => {
  tab.selected = { facts: 'speed' };
  const field = findShown(build(), 'Default');
  change(field, 2);
  expect(doc().facts?.speed).toEqual({ type: 'NUMBER', default: 2 });
  expect(m.recorded).toHaveLength(1);
  // Another gesture (the history's coalescing window passed)
  delete m.recorded[0].coalesceKey;
  // The default (0) takes the key out
  change(field, 0);
  expect(doc().facts?.speed).toEqual({ type: 'NUMBER' });
  expect(m.recorded).toHaveLength(2);
  undo();
  expect(doc().facts?.speed).toEqual({ type: 'NUMBER', default: 2 });
  undo();
  expect(doc().facts?.speed).toEqual({ type: 'NUMBER' });
});

test('a rename goes through the graph and the selection follows', async () => {
  tab.selected = { facts: 'speed' };
  const facts = find(build(), GRAPH_LABELS.facts);
  change(find(facts.content!, 'Name'), 'pace');
  const after = doc();
  expect(Object.keys(after.facts ?? {})).toEqual(['pace', 'armed', 'stance', 'fire']);
  expect(after.layers[0].transitions?.[0].when).toBe('pace > 0.1');
  expect(after.modifiers?.[4]).toEqual({ type: 'AIM_YAW', yaw: 'pace' });
  expect(tab.selected.facts).toBe('pace');
  expect(m.recorded).toHaveLength(1);
  await Promise.resolve();
  expect(rebuild).toHaveBeenCalledOnce();
  // A name taken is refused, nothing written
  change(find(find(build(), GRAPH_LABELS.facts).content!, 'Name'), 'armed');
  expect(notify).toHaveBeenCalledWith(expect.stringContaining('armed'), true);
  expect(m.recorded).toHaveLength(1);
});

test("a state's motion kind changes its fields, and an undo builds the tab again", () => {
  tab.selected = { states: 'idle' };
  const tabDef = getGraphDataTab(ctx);
  const items = (tabDef.content as unknown as () => { content?: Item[] }[])().flatMap(
    (part) => part.content ?? []
  );
  expect(find(items, '1D blend space')).toBeUndefined();
  change(find(items, 'Motion'), 'BLEND_1D');
  const { motion } = doc().layers[0].states[0];
  expect(motion).toEqual({ blend1D: { x: 'speed', points: [{ slot: 'idle', at: 0 }] } });
  // The tab's refresh sees the shape changed
  tabDef.onRefresh?.();
  expect(rebuild).toHaveBeenCalledOnce();
  expect(find(build(), '1D blend space')).toBeDefined();
  undo();
  expect(doc().layers[0].states[0].motion).toEqual({ slot: 'idle' });
});

test('an AnimState added after the selected one, duplicated and removed with its rows', () => {
  tab.selected = { states: 'idle' };
  (find(build(), 'Add an AnimState').onClick as () => void)();
  expect(doc().layers[0].states.map((s) => s.name)).toEqual([
    'idle',
    'state',
    'walk',
    'move',
    'go',
    'halt',
    'crouch',
  ]);
  expect(tab.selected.states).toBe('state');
  tab.selected = { states: 'walk' };
  (find(build(), 'Remove the AnimState').onClick as () => void)();
  expect(doc().layers[0].states.map((s) => s.name)).not.toContain('walk');
  // Its row from idle went with it
  expect(doc().layers[0].transitions ?? []).toEqual([]);
  expect(m.recorded).toHaveLength(2);
});

test('a modifier of another type keeps its weight and layer, the rest its defaults', () => {
  tab.selected = { modifiers: '1' };
  const fields = () => find(build(), 'Selected modifier').content!;
  change(find(fields(), 'Layer'), 'hit');
  change(find(fields(), 'Type'), 'FOOT_IK');
  expect(doc().modifiers?.[1]).toEqual({ type: 'FOOT_IK', layer: 'hit' });
  change(find(fields(), 'Type'), 'AIM_YAW');
  expect(doc().modifiers?.[1]).toEqual({ type: 'AIM_YAW', layer: 'hit', yaw: 'aimYaw' });
  expect(m.recorded).toHaveLength(3);
});

// p402 Phase 3
test("a LIMB_CLAMP's margin: one number spread over the ends at an end's edit, a default left out", () => {
  tab.selected = { modifiers: '7' };
  const margin = () => find(find(build(), 'Selected modifier').content!, 'Margin').content!;
  const clamp = () => doc().modifiers?.[7];
  // Each end shows the one number
  expect((findShown(margin(), 'Hands') as { get: () => unknown }).get()).toBe(0.05);
  change(find(margin(), 'Head'), 0.2);
  expect(clamp()).toMatchObject({ margin: { head: 0.2, hands: 0.05, feet: 0.05 } });
  delete m.recorded[0].coalesceKey;
  // The defaults (0.04, 0) leave their keys out
  change(find(margin(), 'Hands'), 0.04);
  change(find(margin(), 'Feet'), 0);
  expect(clamp()).toMatchObject({ margin: { head: 0.2 } });
  change(find(margin(), 'Head'), 0.1);
  expect(clamp()).not.toHaveProperty('margin');
  // The lists by commas
  change(find(find(build(), 'Selected modifier').content!, 'Bones'), 'HEAD, LEFT_HAND');
  expect(clamp()).toMatchObject({ bones: ['HEAD', 'LEFT_HAND'] });
});

// p403 Phase 1
test("a LOOK_AT's shares: each written into the object, a default left out", () => {
  tab.selected = { modifiers: '8' };
  const shares = () => find(find(build(), 'Selected modifier').content!, 'Shares').content!;
  const look = () => doc().modifiers?.[8];
  expect((findShown(shares(), 'Each spine bone') as { get: () => unknown }).get()).toBe(0.05);
  change(find(shares(), 'Neck'), 0.3);
  expect(look()).toMatchObject({ shares: { spine: 0.05, neck: 0.3 } });
  // The defaults (0.1, 0.25) leave their keys out, and none left the key
  change(find(shares(), 'Neck'), 0.25);
  change(find(shares(), 'Each spine bone'), 0.1);
  expect(look()).not.toHaveProperty('shares');
  change(find(find(build(), 'Selected modifier').content!, 'Behind'), 'HOLD');
  expect(look()).toMatchObject({ behind: 'HOLD' });
});

// p404 Phase 4
test("a HAND_IK's Wall folder: a wall in its target's place, its keys written into it", () => {
  tab.selected = { modifiers: '10' };
  const wall = () => find(find(build(), 'Selected modifier').content!, 'Wall').content!;
  const hand = () => doc().modifiers?.[10] as unknown as Record<string, unknown>;
  const isOn = () => (find(wall(), 'On a wall') as { get: () => unknown }).get();
  expect(isOn()).toBe(false);
  const entries = m.recorded.length;
  change(find(wall(), 'On a wall'), true);
  expect(m.recorded).toHaveLength(entries + 1);
  expect(hand()).toMatchObject({ side: 'RIGHT', tip: 'weaponR', wall: {} });
  expect(hand()).not.toHaveProperty('target');
  expect(isOn()).toBe(true);
  // A key into the wall, its default leaving it out (the wall kept)
  change(findShown(wall(), 'Reach'), 0.8);
  change(findShown(wall(), 'Fingers'), -20);
  expect(hand().wall).toEqual({ reach: 0.8, fingers: -20 });
  change(findShown(wall(), 'Reach'), 0.9);
  expect(hand().wall).toEqual({ fingers: -20 });
  // Off: the graph's first target back
  change(find(wall(), 'On a wall'), false);
  expect(hand()).toMatchObject({ target: 'grip' });
  expect(hand()).not.toHaveProperty('wall');
  undo();
  expect(hand()).toMatchObject({ wall: { fingers: -20 } });
  expect(hand()).not.toHaveProperty('target');
});

test('problems by path, each a link to its field', () => {
  const path = ['layers', 0, 'states', 3, 'motion', 'phrase', 'stopWhen'];
  const isAt = (problem: { path: readonly (string | number)[] }) =>
    problem.path.join() === path.join();
  expect(getGraphDataProblems(ctx).some(isAt)).toBe(false);
  tab.selected = { states: 'go' };
  // The fields of the selected AnimState, built
  const container = CMP();
  getHUDRootCMP().add(container);
  for (const item of find(build(), 'Selected AnimState').content!) {
    if (item.type === 'custom') item.build!(container);
  }
  const field = findPathElement(container.elem, path);
  expect(field?.getAttribute(GRAPH_PATH_ATTR)).toBe('layers[0].states[3].motion.phrase.stopWhen');
  // A broken condition is written all the same, and listed at its column
  const input = field!.querySelector('input')!;
  input.value = 'sped < 0.1';
  input.dispatchEvent(new window.Event('input'));
  dispatchKey(input, 'keydown', 'Enter');
  expect(doc().layers[0].states[3].motion).toMatchObject({ phrase: { stopWhen: 'sped < 0.1' } });
  const found = getGraphDataProblems(ctx).find(isAt);
  expect(found?.column).toBe(1);
  // Its link selects what holds it, then finds the nearest field
  expect(getPathSelections(doc() as never, found!.path)).toEqual({ layers: 'base', states: 'go' });
  expect(findPathElement(container.elem, [...path, 'deeper'])).toBe(field);
  container.remove();
});

test("a link's selections: a Phrase part's, a point's, a modifier's, a record's", () => {
  const def = doc() as never;
  expect(getPathSelections(def, ['layers', 0, 'states', 3, 'motion', 'phrase', 'stop', 0])).toEqual(
    {
      layers: 'base',
      states: 'go',
      stops: '0',
    }
  );
  expect(
    getPathSelections(def, ['layers', 0, 'states', 2, 'motion', 'blend2D', 'points', 1, 'at'])
  ).toEqual({
    layers: 'base',
    states: 'move',
    points: '1',
  });
  expect(getPathSelections(def, ['modifiers', 3, 'maxDrop'])).toEqual({ modifiers: '3' });
  expect(getPathSelections(def, ['facts', 'stance', 'names'])).toEqual({ facts: 'stance' });
});
