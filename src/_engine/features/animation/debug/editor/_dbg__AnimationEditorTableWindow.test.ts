import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';

const m = vi.hoisted(() => ({
  recorded: [] as { type: string; label: string; payload: unknown }[],
  handlers: new Map<string, { undo: (p: unknown) => void; redo: (p: unknown) => void }>(),
}));
vi.mock(import('../../../../debug/_dbg__UndoRedo'), async (importOriginal) => ({
  ...(await importOriginal()),
  _recordUndoRedoAction: (type: string, label: string, payload: unknown) => {
    m.recorded.push({ type, label, payload: JSON.parse(JSON.stringify(payload)) });
  },
  _recordOrCoalesceUndoRedoAction: ((type: string, label: string, payload: unknown) => {
    m.recorded.push({ type, label, payload: JSON.parse(JSON.stringify(payload)) });
  }) as never,
  _registerUndoRedoActionHandler: ((type: string, handler: never) => {
    m.handlers.set(type, handler);
  }) as never,
}));

import { initEnvironment } from '../../../../kernel/config/Config';
import { DEFAULT_ECS_WORLD_ID, ECSWorld } from '../../../../kernel/ecs/ECS';
import type { CMPHandle } from '../../../../ui/core/CMPTypes';
import { createHudRoot, getHUDRootCMP } from '../../../../ui/core/HUD';
import { registerBuiltInIcons } from '../../../../ui/core/icons/SvgIcon';
import {
  countListeners,
  dispatchKey,
  dispatchPointer,
  stubKitDomAsync,
} from '../../../../ui/testing/KitDom';
import { animationSystem, getAnimationInstances, setAnimationRuntime } from '../../AnimationSystem';
import {
  getAnimStatePart,
  setAnimationFact,
  setAnimationGraphAsync,
} from '../../graph/AnimGraphApi';
import type { AnimGraphDef, AnimTransitionDef } from '../../graph/AnimGraphTypes';
import {
  createGraphTestInstance,
  GRAPH_TEST_CLIPS,
  graphTestRuntime,
} from '../../graph/AnimGraphTestRig';
import type { AnimationEditorData } from './_dbg__AnimationEditorAssets';
import { editAsset, getAssetJson, registerAssetEdits } from './_dbg__AnimationEditorAssetEdits';
import {
  getGraphDataTab,
  getPathSelections,
  type AnimationEditorGraphDataCtx,
} from './_dbg__AnimationEditorGraphDataTab';
import type { SandboxInstance } from './_dbg__AnimationEditorGraphState';
import type { GraphDataTabState } from './_dbg__AnimationEditorStore';
import {
  closeEditorGraphTable,
  createEditorTableContent,
  registerEditorGraphTable,
  showEditorGraphTableRow,
} from './_dbg__AnimationEditorTableWindow';
import { type AssetDrafts, createAssetDrafts, createDraftOverlay } from './_dbg__AssetDraft';
import { TRANSITION_LABELS } from './_dbg__TransitionRows';

// p387 Phase 3 section 3: the animation editor's Transition table window over a graph's draft:
// its rows and the Phrases' generated ones, the toolbar's and Alt + arrows' edits (one undo entry
// each, the whole array), the selected row's fields, the problems on the `#` cells, live only
// while the sandbox runs the draft shown, and a problem's link from the Graph data tab

beforeAll(async () => {
  await stubKitDomAsync();
  initEnvironment({ search: '?isDebug=true', env: { VITE_APP_ENV: 'development' } });
  createHudRoot({ slot: document.getElementById('hudSlot')! });
  registerBuiltInIcons();
});

/** idle, walk, and a Phrase `go` (its start, loop, stop: four generated rows) */
const GRAPH = {
  id: 'g',
  facts: { speed: { type: 'NUMBER' } },
  layers: [
    {
      name: 'base',
      entry: 'idle',
      states: [
        { name: 'idle', motion: { slot: 'idle' } },
        { name: 'walk', motion: { slot: 'walk' } },
        {
          name: 'go',
          motion: {
            phrase: {
              start: [{ slot: 'jump' }],
              loop: { slot: 'run' },
              stop: [{ slot: 'wave' }],
              stopWhen: 'speed < 1',
              then: 'idle',
            },
          },
        },
      ],
      transitions: [
        { from: 'idle', to: 'walk', when: 'speed > 0.1', duration: 0.2 },
        { from: 'walk', to: 'idle', when: 'speed <= 0.1', duration: 0.25 },
        { from: '*', to: 'go', when: 'speed > 5', duration: 0.3, priority: 1 },
      ],
    },
    { name: 'upper', entry: 'off', states: [{ name: 'off', motion: { slot: 'idle' } }] },
  ],
  __sourcePath: 'src/app/g.animGraph.json',
};

let drafts: AssetDrafts;
let tab: GraphDataTabState;
let instance: SandboxInstance | null;
const showTableRow = vi.fn();
const notify = vi.fn();
const fileData = { animGraphs: { g: GRAPH } };
const overlay = createDraftOverlay();
const graphData: AnimationEditorGraphDataCtx = {
  // As the view's: one object per document, so the compile's cache and the live check hold
  getData: () => overlay(fileData, drafts) as unknown as AnimationEditorData,
  getState: () => tab,
  persist: () => {},
  getFollowedGraphId: () => 'g',
  notify,
  refresh: () => {},
  rebuild: () => {},
  showTableRow,
};
const built: CMPHandle[] = [];
const world = new ECSWorld({ id: DEFAULT_ECS_WORLD_ID, maxEntities: 32 });

beforeEach(() => {
  m.recorded.length = 0;
  drafts = createAssetDrafts();
  tab = { graphId: null, selected: {} };
  instance = null;
  showTableRow.mockClear();
  notify.mockClear();
  registerAssetEdits({
    getDrafts: () => drafts,
    persist: () => {},
    getFileData: () => fileData,
    onChange: () => {},
  });
});

afterEach(() => {
  // No edit refused
  expect(notify).not.toHaveBeenCalled();
  for (const cmp of built.splice(0)) cmp.remove();
  vi.useRealTimers();
});

const mount = (describeNotLive?: (graphId: string) => string) => {
  const root = createEditorTableContent({
    graphData,
    getInstance: () => instance,
    describeNotLive,
  });
  // Shown: linkedom lays nothing out
  Object.defineProperty(root.elem, 'offsetParent', { get: () => document.body });
  built.push(root);
  getHUDRootCMP().add(root);
  return root.elem;
};
const doc = () => getAssetJson('animGraphs', 'g') as unknown as AnimGraphDef;
const rowsOf = (layer = 0) => (doc().layers[layer].transitions ?? []) as AnimTransitionDef[];
const undo = () => {
  const last = m.recorded.pop()!;
  m.handlers.get(last.type)!.undo(last.payload);
};
const keys = (elem: HTMLElement) =>
  [...elem.querySelectorAll('tbody tr')].map((tr) => tr.getAttribute('data-key'));
const cell = (elem: HTMLElement, key: string, column: number) =>
  elem.querySelector(`tr[data-key="${key}"]`)!.children[column] as HTMLElement;
const button = (elem: HTMLElement, label: string) =>
  [...elem.querySelectorAll('button')].find((b) => b.textContent?.trim() === label)!;
/** A field of the pane by its label */
const field = (elem: HTMLElement, label: string) =>
  [...elem.querySelectorAll<HTMLElement>('.aekField')].find(
    (f) => f.querySelector('.aekField__label')?.textContent?.trim() === label
  );
const typeInto = (input: HTMLInputElement, text: string) => {
  input.focus();
  input.value = text;
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
  dispatchKey(input, 'keydown', 'Enter');
};
/** Selects a row before the window is mounted */
const select = (row: number) => {
  tab.selected.layers = 'base';
  tab.selected.transitions = `base:${row}`;
};
/** Selects a row by a click on it */
const pick = (elem: HTMLElement, row: number) => cell(elem, String(row), 1).click();
const ALL_ROWS = ['0', '1', '2', '3', '4', '5', '6', '7'];

describe('the rows', () => {
  test("the draft's rows in order, then a compiling draft's Phrase rows, read-only", () => {
    const elem = mount();
    // The Phrase's five: start and loop to its stop, start to loop, stop back or to Then
    expect(keys(elem)).toEqual(ALL_ROWS);
    expect(cell(elem, '2', 1).textContent).toBe('*');
    expect(cell(elem, '3', 1).textContent).toContain('(generated)');
    expect(elem.querySelector('caption')?.textContent).toBe('Transition table: g · base');
    // A generated row: a note in the pane, the row's tools off
    select(4);
    const root = built[0];
    root.remove();
    built.length = 0;
    const again = mount();
    expect(again.textContent).toContain('is made from a Phrase (go');
    expect(button(again, 'Delete').getAttribute('aria-disabled')).toBe('true');
    expect(button(again, 'Add').getAttribute('aria-disabled')).toBeNull();
  });

  test("the layer's switch is the Graph data tab's layer", () => {
    const elem = mount();
    const radios = [
      ...elem.querySelectorAll<HTMLInputElement>('[class*="graphTableLayers"] input[type="radio"]'),
    ];
    expect(radios).toHaveLength(2);
    radios[1].click();
    expect(tab.selected.layers).toBe('upper');
    expect(elem.querySelector('caption')?.textContent).toBe('Transition table: g · upper');
    expect(elem.textContent).toContain('The layer has no rows');
  });
});

describe('the edits', () => {
  test('Add puts a new row after the selected one, from its AnimState; one entry, undone', () => {
    const elem = mount();
    pick(elem, 1);
    button(elem, 'Add').click();
    expect(rowsOf()[2]).toEqual({ from: 'walk', to: 'idle', when: 'false', duration: 0.2 });
    expect(rowsOf()).toHaveLength(4);
    expect(tab.selected.transitions).toBe('base:2');
    expect(m.recorded).toHaveLength(1);
    expect(m.recorded[0].label).toContain('base: add row 2');
    expect((m.recorded[0].payload as { path: unknown[] }).path).toEqual([
      'layers',
      0,
      'transitions',
    ]);
    undo();
    expect(rowsOf()).toEqual(GRAPH.layers[0].transitions);
  });

  test('Duplicate, Delete, Move up and Move down; their ends off, with why', () => {
    const elem = mount();
    pick(elem, 0);
    button(elem, 'Duplicate').click();
    expect(rowsOf().map(({ to }) => to)).toEqual(['walk', 'walk', 'idle', 'go']);
    expect(tab.selected.transitions).toBe('base:1');
    button(elem, 'Delete').click();
    expect(rowsOf()).toEqual(GRAPH.layers[0].transitions);
    expect(tab.selected.transitions).toBe('base:1');
    button(elem, 'Move up').click();
    expect(rowsOf().map(({ from }) => from)).toEqual(['walk', 'idle', '*']);
    expect(tab.selected.transitions).toBe('base:0');
    const up = button(elem, 'Move up');
    expect(up.getAttribute('aria-disabled')).toBe('true');
    button(elem, 'Move down').click();
    expect(rowsOf()).toEqual(GRAPH.layers[0].transitions);
    expect(tab.selected.transitions).toBe('base:1');
    expect(m.recorded).toHaveLength(4);
    // The last own row's down is off
    pick(elem, 2);
    expect(button(elem, 'Move down').getAttribute('aria-disabled')).toBe('true');
    expect(button(elem, 'Move up').getAttribute('aria-disabled')).toBeNull();
  });

  test("the last row deleted takes the layer's key out", () => {
    const elem = mount();
    for (let i = 0; i < 3; i++) {
      pick(elem, 0);
      button(elem, 'Delete').click();
    }
    expect('transitions' in doc().layers[0]).toBe(false);
    expect(tab.selected.transitions).toBeUndefined();
  });

  test('Alt + ArrowDown on a row moves it, the focus with it in its column', () => {
    const elem = mount();
    const from = cell(elem, '0', 3);
    from.focus();
    dispatchKey(from, 'keydown', 'ArrowDown', { altKey: true });
    expect(rowsOf().map(({ from }) => from)).toEqual(['walk', 'idle', '*']);
    expect(tab.selected.transitions).toBe('base:1');
    expect(document.activeElement).toBe(cell(elem, '1', 3));
    // A generated row doesn't move
    const generated = cell(elem, '4', 1);
    generated.focus();
    dispatchKey(generated, 'keydown', 'ArrowUp', { altKey: true });
    expect(m.recorded).toHaveLength(1);
  });
});

describe("the selected row's fields", () => {
  test('a field for every key of a row, each edit one entry at its path', () => {
    select(1);
    const elem = mount();
    for (const label of Object.values(TRANSITION_LABELS)) expect(field(elem, label)).toBeTruthy();
    const duration = field(elem, TRANSITION_LABELS.duration)!.querySelector('input')!;
    typeInto(duration, '0.5');
    expect(rowsOf()[1].duration).toBe(0.5);
    expect((m.recorded[0].payload as { path: unknown[] }).path).toEqual([
      'layers',
      0,
      'transitions',
      1,
      'duration',
    ]);
    // A default leaves the key out
    const priority = field(elem, TRANSITION_LABELS.priority)!.querySelector('input')!;
    typeInto(priority, '3');
    expect(rowsOf()[1].priority).toBe(3);
    typeInto(priority, '0');
    expect('priority' in rowsOf()[1]).toBe(false);
  });

  test("a problem marks its row's # cell, says it, and lists it in the pane", () => {
    select(0);
    const elem = mount();
    const when = field(elem, TRANSITION_LABELS.when)!.querySelector('input')!;
    typeInto(when, 'sped > 0.1');
    expect(rowsOf()[0].when).toBe('sped > 0.1');
    const index = cell(elem, '0', 0);
    expect(index.getAttribute('data-tone')).toBe('danger');
    expect(index.textContent).toBe('0, 1 problem');
    expect(cell(elem, '1', 0).getAttribute('data-tone')).toBeNull();
    expect(elem.textContent).toContain(
      "Problem: 'sped > 0.1' at 1: no Fact, Var or built-in 'sped'"
    );
    // A draft that doesn't compile has no generated rows
    expect(keys(elem)).toEqual(['0', '1', '2']);
    expect(elem.querySelector('tr[data-key="0"]')?.getAttribute('aria-selected')).toBe('true');
  });
});

describe('live', () => {
  test('only while the sandbox runs the draft shown', async () => {
    setAnimationRuntime(graphTestRuntime);
    const { id, instance: data } = createGraphTestInstance(world);
    try {
      // The draft overlay's entry, as the sandbox attaches it
      const def = graphData.getData().animGraphs!.g as unknown as AnimGraphDef;
      expect(await setAnimationGraphAsync(id, def, { clips: GRAPH_TEST_CLIPS })).toBe(true);
      animationSystem(world, 0.1);
      instance = { world, entityId: id, data };
      vi.useFakeTimers();
      const elem = mount();
      expect(elem.textContent).toContain('Live: the Graph tab runs this draft.');
      // idle tries row 0, not walk's row 1; the any-state row 2
      expect(cell(elem, '0', 9).textContent).toBe('no');
      expect(cell(elem, '1', 1).getAttribute('data-tone')).toBe('muted');
      pick(elem, 1);
      button(elem, 'Delete').click();
      expect(elem.textContent).toContain('Not live: the Graph tab runs another graph');
      expect(cell(elem, '0', 9).textContent).toBe('—');
      // The editor says why
      const said = mount((graphId) => `the Graph tab runs ${graphId} as it was: its draft`);
      expect(said.textContent).toContain('Not live: the Graph tab runs g as it was: its draft.');
    } finally {
      world.deleteEntity(id);
      getAnimationInstances(world).entityIds.length = 0;
      getAnimationInstances(world).data.length = 0;
    }
  });

  test('an undo reaches the table at its next read', () => {
    vi.useFakeTimers();
    const elem = mount();
    pick(elem, 0);
    button(elem, 'Delete').click();
    expect(keys(elem)).toEqual(ALL_ROWS.slice(0, -1));
    undo();
    expect(keys(elem)).toEqual(ALL_ROWS.slice(0, -1));
    vi.advanceTimersByTime(100);
    expect(keys(elem)).toEqual(ALL_ROWS);
  });

  test('its removal leaves no timer or listener', () => {
    vi.useFakeTimers();
    const elem = mount();
    const box = elem.querySelector<HTMLElement>('[class*="graphTableRows"]')!;
    expect(countListeners(box, 'keydown')).toBe(1);
    built.splice(0)[0].remove();
    expect(countListeners(box, 'keydown')).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('the Machine view', () => {
  /** Switches the window to its Machine view by the switch */
  const toMachine = (elem: HTMLElement) => {
    const radio = [...elem.querySelectorAll<HTMLInputElement>('input[type="radio"]')].find(
      (input) => input.closest('label')?.textContent?.trim() === 'Machine'
    )!;
    radio.click();
    return elem.querySelector<HTMLElement>('.aekNodeGraph')!;
  };
  const canvasOf = (graph: HTMLElement) =>
    graph.querySelector<HTMLElement>('.aekNodeGraph__canvas')!;
  const nodeOf = (graph: HTMLElement, label: string) =>
    [...graph.querySelectorAll<HTMLElement>('.aekNodeGraph__node')].find(
      (node) => node.querySelector('.aekNodeGraph__nodeLabel')?.textContent === label
    )!;
  const chipOf = (graph: HTMLElement, name: string) =>
    [...graph.querySelectorAll<HTMLElement>('.aekNodeGraph__edgeLabel')].find((chip) =>
      chip.getAttribute('aria-label')!.startsWith(name)
    )!;
  /** A press on an item and its release: selected, the canvas focused */
  const press = (graph: HTMLElement, item: HTMLElement) => {
    dispatchPointer(item, 'pointerdown', { clientX: 0, clientY: 0 });
    dispatchPointer(canvasOf(graph), 'pointerup', { clientX: 0, clientY: 0 });
  };
  const key = (graph: HTMLElement, name: string, init: { altKey?: boolean } = {}) => {
    dispatchKey(canvasOf(graph), 'keydown', name, init);
    dispatchKey(canvasOf(graph), 'keyup', name, init);
  };
  const machineBox = (elem: HTMLElement) => elem.querySelector('[class*="graphMachine"]')!;

  test("the switch, saved: a node per AnimState, the Any node, an edge per pair, a Phrase's way out", () => {
    const elem = mount();
    expect(machineBox(elem).hasAttribute('hidden')).toBe(true);
    const graph = toMachine(elem);
    expect(tab.isMachineView).toBe(true);
    expect(machineBox(elem).hasAttribute('hidden')).toBe(false);
    expect(elem.querySelector('[class*="graphTableRows"]')!.hasAttribute('hidden')).toBe(true);
    expect(canvasOf(graph).getAttribute('aria-label')).toBe('Machine: g · base');
    const labels = [...graph.querySelectorAll('.aekNodeGraph__nodeLabel')].map(
      (l) => l.textContent
    );
    expect(labels).toEqual(['Any', 'idle', 'walk', 'go']);
    expect(nodeOf(graph, 'idle').textContent).toContain('entry · clip idle');
    const chips = [...graph.querySelectorAll('.aekNodeGraph__edgeLabel')].map((chip) =>
      chip.getAttribute('aria-label')
    );
    expect(chips).toEqual(['idle to walk', 'walk to idle', 'Any to go', 'go to idle']);
    // Lay out again is shown with it, off without places of its own
    expect(button(elem, 'Lay out again').getAttribute('aria-disabled')).toBe('true');
    // Back to the table
    const table = [...elem.querySelectorAll<HTMLInputElement>('input[type="radio"]')].find(
      (input) => input.closest('label')?.textContent?.trim() === 'Table'
    )!;
    table.click();
    expect(tab.isMachineView).toBeUndefined();
    expect(elem.querySelector('.aekNodeGraph')).toBeNull();
    expect(button(elem, 'Lay out again').closest('[hidden]')).toBeTruthy();
  });

  test("an edge selects its row (the pane's fields), a node its AnimState (the pane's note)", () => {
    const elem = mount();
    const graph = toMachine(elem);
    press(graph, chipOf(graph, 'walk to idle'));
    expect(tab.selected.transitions).toBe('base:1');
    expect(field(elem, TRANSITION_LABELS.when)).toBeTruthy();
    press(graph, nodeOf(graph, 'walk'));
    expect(tab.selected.transitions).toBeUndefined();
    expect(elem.textContent).toContain('walk: 1 row out, 1 in.');
    button(elem, 'Pick it in the Graph data tab').click();
    expect(tab.selected.states).toBe('walk');
    // A row picked by the table's tools selects its edge
    press(graph, chipOf(graph, 'idle to walk'));
    button(elem, 'Duplicate').click();
    expect(tab.selected.transitions).toBe('base:1');
    expect(chipOf(graph, 'idle to walk').getAttribute('aria-label')).toBe(
      'idle to walk, 2, selected'
    );
    expect(chipOf(graph, 'idle to walk').hasAttribute('data-selected')).toBe(true);
    // An edge of two rows: a Row select over them before the fields
    expect(field(elem, 'Row')).toBeTruthy();
  });

  test('an edge drawn is a new row; Delete takes out an edge’s rows or an AnimState; each undone', () => {
    vi.useFakeTimers();
    const elem = mount();
    const graph = toMachine(elem);
    press(graph, nodeOf(graph, 'walk'));
    // walk is the layout's last column: its end to the left (idle or go)
    key(graph, 'c');
    key(graph, 'ArrowLeft');
    key(graph, 'Enter');
    expect(rowsOf()).toHaveLength(4);
    const added = rowsOf()[2];
    expect(added).toMatchObject({ from: 'walk', when: 'false', duration: 0.2 });
    expect(added.kind).toBeUndefined();
    expect(tab.selected.transitions).toBe('base:2');
    expect(['idle', 'go']).toContain(added.to);
    expect(m.recorded.at(-1)!.label).toBe(`g: base: add row 2 (walk to ${added.to})`);
    undo();
    expect(rowsOf()).toHaveLength(3);
    // An edge's rows
    press(graph, chipOf(graph, 'walk to idle'));
    key(graph, 'Delete');
    expect(rowsOf().map(({ from, to }) => `${from}>${to}`)).toEqual(['idle>walk', '*>go']);
    expect(m.recorded).toHaveLength(1);
    undo();
    // A Phrase's rows are its fields': told, nothing deleted (an undo shows at the next read)
    vi.advanceTimersByTime(100);
    press(graph, chipOf(graph, 'go to idle'));
    key(graph, 'Delete');
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('a Phrase’s'), false);
    notify.mockClear();
    expect(rowsOf()).toHaveLength(3);
    // An AnimState with its rows
    press(graph, nodeOf(graph, 'walk'));
    key(graph, 'Delete');
    expect(doc().layers[0].states.map(({ name }) => name)).toEqual(['idle', 'go']);
    expect(rowsOf().map(({ from }) => from)).toEqual(['*']);
    expect(m.recorded.at(-1)!.label).toBe('g: base: remove walk and its rows');
    undo();
    vi.advanceTimersByTime(100);
    expect(nodeOf(graph, 'walk')).toBeTruthy();
  });

  test("a node moved writes the layer's every place; Lay out again takes them out", () => {
    vi.useFakeTimers();
    const elem = mount();
    const graph = toMachine(elem);
    press(graph, nodeOf(graph, 'walk'));
    dispatchKey(canvasOf(graph), 'keydown', 'ArrowDown', { altKey: true });
    // Its keydown moves it, its keyup ends the gesture: one entry
    expect(m.recorded).toHaveLength(0);
    dispatchKey(canvasOf(graph), 'keyup', 'ArrowDown', { altKey: true });
    expect(m.recorded).toHaveLength(1);
    expect(m.recorded[0].label).toBe('g: base: move walk');
    const layout = (doc() as { __layout?: Record<string, Record<string, number[]>> }).__layout!;
    expect(Object.keys(layout.base)).toEqual(['*', 'idle', 'walk', 'go']);
    expect(
      Object.values(layout.base).every(([x, y]) => Number.isInteger(x) && Number.isInteger(y))
    ).toBe(true);
    vi.advanceTimersByTime(100);
    expect(button(elem, 'Lay out again').getAttribute('aria-disabled')).toBeNull();
    button(elem, 'Lay out again').click();
    expect(doc()).not.toHaveProperty('__layout');
    expect(m.recorded.at(-1)!.label).toBe('g: base: lay out again');
    undo();
    expect(Object.keys((doc() as { __layout?: object }).__layout!)).toEqual(['base']);
  });

  test('live on the test character: the current AnimState, the edges it doesn’t try muted', async () => {
    setAnimationRuntime(graphTestRuntime);
    const { id, instance: data } = createGraphTestInstance(world);
    try {
      const def = graphData.getData().animGraphs!.g as unknown as AnimGraphDef;
      expect(await setAnimationGraphAsync(id, def, { clips: GRAPH_TEST_CLIPS })).toBe(true);
      animationSystem(world, 0.1);
      instance = { world, entityId: id, data };
      const elem = mount();
      const graph = toMachine(elem);
      expect(nodeOf(graph, 'idle').getAttribute('data-state')).toBe('current');
      expect(nodeOf(graph, 'walk').hasAttribute('data-state')).toBe(false);
      const edge = (name: string) =>
        [...graph.querySelectorAll<SVGElement>('.aekNodeGraph__edge')][
          [...graph.querySelectorAll('.aekNodeGraph__edgeLabel')].findIndex((chip) =>
            chip.getAttribute('aria-label')!.startsWith(name)
          )
        ];
      expect(edge('idle to walk').hasAttribute('data-state')).toBe(false);
      expect(edge('Any to go').hasAttribute('data-state')).toBe(false);
      expect(edge('walk to idle').getAttribute('data-state')).toBe('muted');
    } finally {
      world.deleteEntity(id);
      getAnimationInstances(world).entityIds.length = 0;
      getAnimationInstances(world).data.length = 0;
    }
  });

  describe('followed', () => {
    /** The world's transform: where the view is */
    const viewOf = (graph: HTMLElement) =>
      graph.querySelector<HTMLElement>('.aekNodeGraph__world')!.style.transform;
    /** Pans the view far right by the wheel (a user's pan) */
    const panAway = (graph: HTMLElement) => {
      const wheel = Object.assign(new window.Event('wheel', { cancelable: true }), {
        deltaX: 5000,
        deltaY: 0,
        deltaMode: 0,
      });
      canvasOf(graph).dispatchEvent(wheel);
    };
    /** Whether a node's centre is in the unmeasured 600 × 360 canvas */
    const isInView = (graph: HTMLElement, label: string) => {
      const [, left, top, zoom] = /translate\(([-\d.]+)px, ([-\d.]+)px\) scale\(([\d.]+)\)/
        .exec(viewOf(graph))!
        .map(Number);
      const [, x, y] = /translate\(([-\d.]+)px, ([-\d.]+)px\)/
        .exec(nodeOf(graph, label).style.transform)!
        .map(Number);
      const at = { x: left + x * zoom, y: top + y * zoom };
      return at.x >= 0 && at.x <= 600 && at.y >= 0 && at.y <= 360;
    };
    /** The test character on the draft, the window in its Machine view, read each 100 ms */
    const runLive = async (check: (graph: HTMLElement, id: number) => void) => {
      vi.useFakeTimers();
      setAnimationRuntime(graphTestRuntime);
      const { id, instance: data } = createGraphTestInstance(world);
      try {
        const def = graphData.getData().animGraphs!.g as unknown as AnimGraphDef;
        expect(await setAnimationGraphAsync(id, def, { clips: GRAPH_TEST_CLIPS })).toBe(true);
        animationSystem(world, 0.1);
        instance = { world, entityId: id, data };
        check(toMachine(mount()), id);
      } finally {
        world.deleteEntity(id);
        getAnimationInstances(world).entityIds.length = 0;
        getAnimationInstances(world).data.length = 0;
      }
    };
    const step = (seconds: number) => {
      for (let t = 0; t < seconds; t += 0.1) animationSystem(world, 0.1);
      vi.advanceTimersByTime(100);
    };

    test('the current AnimState brought into view as it changes', async () => {
      await runLive((graph, id) => {
        expect(nodeOf(graph, 'idle').getAttribute('data-state')).toBe('current');
        panAway(graph);
        expect(isInView(graph, 'walk')).toBe(false);
        const away = viewOf(graph);
        // Read again with nothing changed: the view stays where the user put it
        step(0.1);
        expect(viewOf(graph)).toBe(away);
        setAnimationFact(id, 'speed', 1, world);
        step(0.5);
        expect(nodeOf(graph, 'walk').getAttribute('data-state')).toBe('current');
        expect(isInView(graph, 'walk')).toBe(true);
      });
    });

    test('a Phrase part’s change doesn’t bring the selection back into view', async () => {
      await runLive((graph, id) => {
        press(graph, chipOf(graph, 'walk to idle'));
        setAnimationFact(id, 'speed', 6, world);
        step(0.2);
        expect(getAnimStatePart(id, 'base', world)).toBe('start:jump');
        panAway(graph);
        const away = viewOf(graph);
        // Its start into its loop: the node's detail changes, its graph is written again
        for (let i = 0; i < 30 && getAnimStatePart(id, 'base', world) !== 'loop'; i++) step(0.1);
        expect(nodeOf(graph, 'go').textContent).toContain('Phrase · loop');
        expect(chipOf(graph, 'walk to idle').getAttribute('aria-label')).toContain('selected');
        expect(viewOf(graph)).toBe(away);
      });
    });
  });

  test('its removal leaves no listener', () => {
    vi.useFakeTimers();
    const elem = mount();
    const canvas = canvasOf(toMachine(elem));
    expect(countListeners(canvas, 'keydown')).toBeGreaterThan(0);
    built.splice(0)[0].remove();
    expect(countListeners(canvas, 'keydown')).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("the Graph data tab's link", () => {
  test("a row's problem selects its layer and row and opens the table there", () => {
    expect(getPathSelections(GRAPH as never, ['layers', 0, 'transitions', 2, 'when'])).toEqual({
      layers: 'base',
      transitions: 'base:2',
    });
    editAsset({
      type: 'animGraphs',
      id: 'g',
      path: ['layers', 0, 'transitions', 2, 'when'],
      value: 'nope',
      label: 'when',
    });
    type Item = { title?: string; content?: Item[]; build?: (c: CMPHandle) => unknown };
    const content = (
      getGraphDataTab(graphData).content as unknown as () => { content?: Item[] }[]
    )();
    const folder = content[0].content!.find((item) => item.title?.startsWith('Problems'))!;
    const box = getHUDRootCMP().add({});
    built.push(box);
    folder.content![0].build!(box);
    const option = box.elem.querySelector<HTMLElement>('[role="option"]')!;
    expect(option.textContent).toContain("no Fact, Var or built-in 'nope'");
    option.focus();
    dispatchKey(option, 'keydown', 'Enter');
    expect(tab.selected.transitions).toBe('base:2');
    expect(showTableRow).toHaveBeenCalledWith(['layers', 0, 'transitions', 2, 'when']);
  });

  test('the window opens at the row, its field focused', () => {
    registerEditorGraphTable({ graphData, getInstance: () => instance });
    select(2);
    showEditorGraphTableRow(['layers', 0, 'transitions', 2, 'when']);
    try {
      const active = document.activeElement as HTMLElement;
      expect(active.closest('.aekField')?.querySelector('.aekField__label')?.textContent).toBe(
        TRANSITION_LABELS.when
      );
      expect(active.closest('[role="dialog"]')).toBeTruthy();
    } finally {
      closeEditorGraphTable();
    }
  });
});
