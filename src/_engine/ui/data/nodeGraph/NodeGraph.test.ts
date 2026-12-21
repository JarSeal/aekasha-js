import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHudRoot, getHUDRootCMP } from '../../core/HUD';
import {
  countListeners,
  dispatchKey,
  dispatchPointer,
  stubKitDomAsync,
  stubResizeObserver,
  type KitKeyInit,
} from '../../testing/KitDom';
import { createNodeGraph } from './NodeGraph';
import type {
  NodeGraphConnection,
  NodeGraphEdge,
  NodeGraphItemRef,
  NodeGraphMoveChange,
  NodeGraphNode,
  NodeGraphPoint,
  NodeGraphProps,
  NodeGraphView,
} from './NodeGraphTypes';

let observers: ReturnType<typeof stubResizeObserver>;

beforeAll(async () => {
  await stubKitDomAsync();
  observers = stubResizeObserver();
  createHudRoot({ slot: document.getElementById('hudSlot')! });
});

const removers: (() => void)[] = [];
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  while (removers.length) removers.pop()!();
  vi.useRealTimers();
});

const NODES: NodeGraphNode[] = [
  { id: 'idle', label: 'idle', x: 0, y: 0 },
  { id: 'walk', label: 'walk', detail: 'blend', x: 200, y: 0 },
  { id: 'run', label: 'run', x: 400, y: 0 },
  { id: 'jump', label: 'jump', x: 200, y: 150 },
  { id: 'any', label: 'Any', kind: 'any', x: -200, y: 0 },
];
const EDGES: NodeGraphEdge[] = [
  { id: 'idle>walk', from: 'idle', to: 'walk', count: 2 },
  { id: 'walk>idle', from: 'walk', to: 'idle' },
  { id: 'walk>run', from: 'walk', to: 'run' },
  { id: 'idle>jump', from: 'idle', to: 'jump' },
  { id: 'any>jump', from: 'any', to: 'jump', label: 'fall' },
];

type Move = { id: string; at: NodeGraphPoint } & NodeGraphMoveChange;

/** A graph seen at zoom 1 with its middle at 0, 0: a canvas 600 × 360 from client 0, 0, so a
 * client point is the graph's plus 300, 180 */
const makeGraph = (props: Partial<NodeGraphProps> = {}) => {
  const selections: (NodeGraphItemRef | null)[] = [];
  const activations: NodeGraphItemRef[] = [];
  const moves: Move[] = [];
  const connections: NodeGraphConnection[] = [];
  const deletes: NodeGraphItemRef[] = [];
  const views: NodeGraphView[] = [];
  const graph = createNodeGraph({
    label: 'States',
    nodes: NODES,
    edges: EDGES,
    roots: ['idle'],
    view: { x: 0, y: 0, zoom: 1 },
    onSelectionChange: (selected) => selections.push(selected),
    onActivate: (item) => activations.push(item),
    onNodeMove: (id, at, change) => moves.push({ id, at, ...change }),
    onConnect: (connection) => connections.push(connection),
    onDelete: (item) => deletes.push(item),
    onViewChange: (view) => views.push(view),
    ...props,
  });
  getHUDRootCMP().add(graph.cmp);
  removers.push(() => graph.cmp.remove());
  const root = graph.cmp.elem;
  const canvas = root.querySelector<HTMLElement>('.aekNodeGraph__canvas')!;
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 600, height: 360 }) as DOMRect;
  const node = (label: string) =>
    [...root.querySelectorAll<HTMLElement>('.aekNodeGraph__node')].find(
      (elem) => elem.querySelector('.aekNodeGraph__nodeLabel')!.textContent === label
    )!;
  const chip = (name: string) =>
    [...root.querySelectorAll<HTMLElement>('.aekNodeGraph__edgeLabel')].find((elem) =>
      elem.getAttribute('aria-label')!.startsWith(name)
    )!;
  const press = (key: string, init: KitKeyInit = {}) => {
    const down = dispatchKey(canvas, 'keydown', key, init);
    dispatchKey(canvas, 'keyup', key, init);
    return down;
  };
  const getActive = () => {
    const id = canvas.getAttribute('aria-activedescendant');
    return id ? document.getElementById(id) : null;
  };
  const focus = () => {
    canvas.focus();
    canvas.dispatchEvent(new window.Event('focus'));
  };
  return {
    graph,
    root,
    canvas,
    node,
    chip,
    press,
    getActive,
    focus,
    selections,
    activations,
    moves,
    connections,
    deletes,
    views,
  };
};

/** What the kit's live region says after its delay */
const getSaid = () => {
  vi.advanceTimersByTime(60);
  return document.querySelector('[aria-live="polite"]')?.textContent ?? '';
};

const getDescription = (elem: HTMLElement) =>
  document.getElementById(elem.getAttribute('aria-describedby')!)!.textContent;

describe('the node graph’s ARIA', () => {
  it('is an application named and described by its keys, its nodes and edges named groups', () => {
    const { root, canvas, node, chip } = makeGraph();
    expect(canvas.getAttribute('role')).toBe('application');
    expect(canvas.getAttribute('aria-roledescription')).toBe('node graph');
    expect(canvas.getAttribute('aria-label')).toBe('States');
    expect(canvas.getAttribute('tabindex')).toBe('0');
    expect(canvas.hasAttribute('aria-activedescendant')).toBe(false);
    expect(getDescription(canvas)).toBe(
      'Arrow keys: the nearest node that way. [ and ]: its edges. Enter: open it. Space: ' +
        'select it. Alt and the arrow keys: move the node. C: draw an edge from the node. ' +
        'Delete: delete the selected item. Plus, minus and 0: zoom and show all.'
    );
    expect(root.querySelector('.aekNodeGraph__edges')!.getAttribute('aria-hidden')).toBe('true');

    expect(node('walk').getAttribute('role')).toBe('group');
    expect(node('walk').getAttribute('aria-label')).toBe('walk, blend');
    expect(getDescription(node('idle'))).toBe('Exits to walk, jump. Entries from walk.');
    expect(getDescription(node('jump'))).toBe('No exits. Entries from idle, Any.');
    // The "any" node has no entries to name
    expect(getDescription(node('Any'))).toBe('Exits to jump.');
    expect(node('Any').getAttribute('data-kind')).toBe('any');
    expect(chip('idle to walk').getAttribute('aria-label')).toBe('idle to walk, 2');
    expect(chip('Any to jump').getAttribute('aria-label')).toBe('Any to jump, fall');
    expect(chip('walk to idle').hasAttribute('data-empty')).toBe(true);
    expect(chip('idle to walk').textContent).toBe('2');
  });

  it('says a problem with a mark, a state in words, and a running node’s weight', () => {
    const { graph, node, chip } = makeGraph({
      nodes: [
        ...NODES.slice(0, 4),
        { id: 'any', label: 'Any', kind: 'any', problem: 'no exit fires' },
      ],
      edges: [...EDGES.slice(0, 4), { id: 'any>jump', from: 'any', to: 'jump', problem: 'x' }],
    });
    expect(node('Any').getAttribute('aria-label')).toBe('Any, has a problem');
    expect(getDescription(node('Any'))).toBe('Problem: no exit fires. Exits to jump.');
    expect(node('Any').hasAttribute('data-problem')).toBe(true);
    expect(chip('Any to jump').getAttribute('aria-label')).toBe('Any to jump, problem: x');
    expect(chip('Any to jump').textContent).toBe('!');

    graph.setNodeState('walk', 'active', 0.43);
    expect(node('walk').getAttribute('data-state')).toBe('active');
    expect(node('walk').getAttribute('aria-label')).toBe('walk, blend, active');
    expect(getDescription(node('walk'))).toBe('Exits to idle, run. Entries from idle. Weight 40%.');
    const bar = node('walk').querySelector<HTMLElement>('.aekNodeGraph__nodeWeight')!;
    expect(bar.style.transform).toBe('scaleX(0.43)');
    graph.setNodeState('walk', 'current');
    expect(node('walk').getAttribute('aria-label')).toBe('walk, blend, current');
    expect(bar.style.transform).toBe('scaleX(1)');
    graph.setNodeState('walk', null);
    expect(node('walk').hasAttribute('data-state')).toBe(false);
    expect(bar.style.transform).toBe('scaleX(0)');
    expect(getDescription(node('walk'))).toBe('Exits to idle, run. Entries from idle.');

    graph.setEdgeState('walk>run', 'firing');
    expect(chip('walk to run').getAttribute('aria-label')).toBe('walk to run, firing');
    expect(chip('walk to run').getAttribute('data-state')).toBe('firing');
  });
});

describe('the node graph’s keys', () => {
  it('starts at the first node, the arrows going to the nearest one that way, selecting it', () => {
    const { canvas, node, press, getActive, focus, selections } = makeGraph();
    focus();
    expect(getActive()).toBe(node('idle'));
    expect(node('idle').hasAttribute('data-active')).toBe(true);
    // Focusing selects nothing
    expect(selections).toEqual([]);
    expect(press('ArrowRight').defaultPrevented).toBe(true);
    expect(getActive()).toBe(node('walk'));
    expect(node('idle').hasAttribute('data-active')).toBe(false);
    expect(node('walk').getAttribute('aria-label')).toBe('walk, blend, selected');
    expect(node('walk').hasAttribute('data-selected')).toBe(true);
    press('ArrowDown');
    expect(getActive()).toBe(node('jump'));
    expect(node('walk').getAttribute('aria-label')).toBe('walk, blend');
    press('ArrowLeft');
    expect(getActive()).toBe(node('idle'));
    press('ArrowLeft');
    expect(getActive()).toBe(node('Any'));
    // Nothing further that way: it stays, and the key is still the graph's
    expect(press('ArrowLeft').defaultPrevented).toBe(true);
    expect(getActive()).toBe(node('Any'));
    expect(selections.map((ref) => ref?.id)).toEqual(['walk', 'jump', 'idle', 'any']);
    expect(canvas.getAttribute('aria-activedescendant')).toBe(node('Any').id);
  });

  it('[ and ] go through a node’s exits then its entries and back, an arrow to a node again', () => {
    const { node, chip, press, getActive, focus, selections } = makeGraph();
    focus();
    press(']');
    expect(getActive()).toBe(chip('idle to walk'));
    expect(chip('idle to walk').getAttribute('aria-label')).toBe('idle to walk, 2, selected');
    expect(selections.at(-1)).toEqual({ kind: 'edge', id: 'idle>walk' });
    press(']');
    expect(getActive()).toBe(chip('idle to jump'));
    press(']');
    expect(getActive()).toBe(chip('walk to idle'));
    // An empty label shows while it's the keys' place
    expect(chip('walk to idle').hasAttribute('data-active')).toBe(true);
    press(']');
    expect(getActive()).toBe(chip('idle to walk'));
    press('[');
    expect(getActive()).toBe(chip('walk to idle'));
    // From the edge's middle (100, 0, bowed up) the nearest node right is walk
    press('ArrowRight');
    expect(getActive()).toBe(node('walk'));
    press('ArrowRight');
    // run has one edge, its entry: [ and ] stay on it
    press(']');
    expect(getActive()).toBe(chip('walk to run'));
    press('[');
    expect(getActive()).toBe(chip('walk to run'));
  });

  it('says a node has no edges', () => {
    const { graph, press, focus } = makeGraph();
    graph.setGraph({ nodes: NODES, edges: [] });
    focus();
    press(']');
    expect(getSaid()).toBe('idle has no edges');
  });

  it('Enter opens, Space selects, Delete and Backspace report the selection', () => {
    const { node, press, focus, activations, deletes, selections } = makeGraph();
    focus();
    press('Enter');
    expect(activations).toEqual([{ kind: 'node', id: 'idle' }]);
    expect(press(' ').defaultPrevented).toBe(true);
    expect(selections).toEqual([{ kind: 'node', id: 'idle' }]);
    expect(node('idle').hasAttribute('data-selected')).toBe(true);
    press('Delete');
    press(']');
    press('Backspace');
    expect(deletes).toEqual([
      { kind: 'node', id: 'idle' },
      { kind: 'edge', id: 'idle>walk' },
    ]);
  });

  it('without the props, no move, no edge and no delete, and those keys go on', () => {
    const { press, focus, moves } = makeGraph({
      onNodeMove: undefined,
      onConnect: undefined,
      onDelete: undefined,
    });
    focus();
    press(' ');
    expect(press('ArrowRight', { altKey: true }).defaultPrevented).toBe(false);
    expect(press('c').defaultPrevented).toBe(false);
    expect(press('Delete').defaultPrevented).toBe(false);
    expect(moves).toEqual([]);
  });

  it('Alt + the arrows move a node a grid step, its keyup ending the gesture', () => {
    const { graph, node, chip, canvas, press, focus, moves } = makeGraph();
    focus();
    press('ArrowRight');
    const down = dispatchKey(canvas, 'keydown', 'ArrowRight', { altKey: true });
    expect(down.defaultPrevented).toBe(true);
    dispatchKey(canvas, 'keydown', 'ArrowRight', { altKey: true, repeat: true });
    expect(moves).toEqual([
      // Off the grid, its first step is to the next grid line that way
      { id: 'walk', at: { x: 208, y: 0 }, last: false, from: { x: 200, y: 0 } },
      { id: 'walk', at: { x: 224, y: 0 }, last: false, from: { x: 200, y: 0 } },
    ]);
    expect(node('walk').style.transform).toBe('translate(224px, 0px) translate(-50%, -50%)');
    expect(graph.getNodePosition('walk')).toEqual({ x: 224, y: 0 });
    // Its edges follow
    expect(chip('walk to run').style.transform).toContain('translate(312px, 0px)');
    expect(getSaid()).toBe('walk moved right');
    dispatchKey(canvas, 'keyup', 'ArrowRight', { altKey: true });
    expect(moves.at(-1)).toEqual({
      id: 'walk',
      at: { x: 224, y: 0 },
      last: true,
      from: { x: 200, y: 0 },
    });
    press('ArrowDown', { altKey: true });
    expect(moves.at(-1)).toEqual({
      id: 'walk',
      at: { x: 224, y: 16 },
      last: true,
      from: { x: 224, y: 0 },
    });
  });

  it('keeps a move until setGraph gives the node another position', () => {
    const { graph, press, focus } = makeGraph();
    focus();
    press('ArrowRight');
    press('ArrowRight', { altKey: true });
    graph.setGraph({ nodes: NODES, edges: EDGES });
    expect(graph.getNodePosition('walk')).toEqual({ x: 208, y: 0 });
    graph.setGraph({
      nodes: NODES.map((node) => (node.id === 'walk' ? { ...node, x: 100 } : node)),
      edges: EDGES,
    });
    expect(graph.getNodePosition('walk')).toEqual({ x: 100, y: 0 });
  });

  it('c draws an edge whose end the arrows pick, Enter making it', () => {
    const { canvas, node, press, focus, connections, getActive } = makeGraph();
    focus();
    press('c');
    expect(canvas.hasAttribute('data-connecting')).toBe(true);
    expect(node('idle').getAttribute('data-connect')).toBe('from');
    expect(getSaid()).toBe(
      'Drawing an edge from idle: the arrows pick its end, Enter draws it, Escape cancels'
    );
    press('ArrowRight');
    press('ArrowRight');
    expect(node('run').getAttribute('data-connect')).toBe('to');
    expect(node('walk').hasAttribute('data-connect')).toBe(false);
    expect(getSaid()).toBe('To run');
    // The keys' place stays on the source meanwhile
    expect(getActive()).toBe(node('idle'));
    const pending = canvas.querySelector('.aekNodeGraph__pending')!;
    expect(pending.hasAttribute('hidden')).toBe(false);
    press('Enter');
    expect(connections).toEqual([{ from: 'idle', to: 'run' }]);
    expect(canvas.hasAttribute('data-connecting')).toBe(false);
    expect(pending.hasAttribute('hidden')).toBe(true);
    expect(getSaid()).toBe('Edge drawn from idle to run');
  });

  it('Escape, a blur or Enter with no end cancel an edge; none from the "any" node', () => {
    const { canvas, node, press, focus, connections } = makeGraph();
    focus();
    press('c');
    // The overlay stack's entry takes it first: a window around the graph stays open
    expect(press('Escape').defaultPrevented).toBe(true);
    expect(canvas.hasAttribute('data-connecting')).toBe(false);
    expect(getSaid()).toBe('Edge cancelled');
    press('c');
    canvas.dispatchEvent(new window.Event('blur'));
    expect(canvas.hasAttribute('data-connecting')).toBe(false);
    press('c');
    press('Enter');
    expect(getSaid()).toBe('No end picked: the edge is cancelled');
    press('ArrowLeft');
    expect(node('Any').hasAttribute('data-active')).toBe(true);
    press('c');
    expect(canvas.hasAttribute('data-connecting')).toBe(false);
    expect(getSaid()).toBe('An edge from any node is drawn by the app');
    expect(connections).toEqual([]);
    // Escape with nothing to cancel isn't the graph's
    expect(press('Escape').defaultPrevented).toBe(false);
  });

  it('+ and - zoom about the active node, 0 shows all', () => {
    const { graph, press, focus, views } = makeGraph();
    focus();
    press('ArrowRight');
    press('+');
    const view = graph.getView();
    expect(view.zoom).toBe(1.25);
    // walk (200, 0) stays where it's drawn
    expect(view.x).toBeCloseTo(40);
    press('-');
    expect(graph.getView().zoom).toBe(1);
    press('=');
    press('0');
    // The nodes span -260 to 460 by -18 to 168 (120 × 36 until measured), padded 24
    expect(graph.getView()).toEqual({ x: 100, y: 75, zoom: 552 / 720 });
    expect(views.at(-1)).toEqual(graph.getView());
  });
});

describe('the node graph’s pointer', () => {
  /** A client point over a graph point (zoom 1, the middle at 0, 0) */
  const at = (x: number, y: number) => ({ clientX: x + 300, clientY: y + 180 });

  it('a press selects and focuses, a click beside everything selects nothing', () => {
    const { canvas, node, chip, getActive, selections } = makeGraph();
    dispatchPointer(node('walk'), 'pointerdown', at(200, 0));
    dispatchPointer(canvas, 'pointerup', at(200, 0));
    expect(document.activeElement).toBe(canvas);
    expect(getActive()).toBe(node('walk'));
    expect(selections).toEqual([{ kind: 'node', id: 'walk' }]);
    dispatchPointer(chip('idle to walk'), 'pointerdown', at(100, -14));
    dispatchPointer(canvas, 'pointerup', at(100, -14));
    expect(selections.at(-1)).toEqual({ kind: 'edge', id: 'idle>walk' });
    // An edge's line picks it too
    const hit = canvas.querySelectorAll('.aekNodeGraph__edgeHit')[2];
    dispatchPointer(hit, 'pointerdown', at(300, 0));
    dispatchPointer(canvas, 'pointerup', at(300, 0));
    expect(selections.at(-1)).toEqual({ kind: 'edge', id: 'walk>run' });
    dispatchPointer(canvas, 'pointerdown', at(0, 120));
    dispatchPointer(canvas, 'pointerup', at(0, 120));
    expect(selections.at(-1)).toBeNull();
    expect(node('walk').hasAttribute('data-selected')).toBe(false);
  });

  it('a drag moves a node on the grid (Alt: free), its end the last report', () => {
    const { node, canvas, moves } = makeGraph();
    dispatchPointer(node('walk'), 'pointerdown', at(200, 0));
    // Under 3 px it's still a click
    dispatchPointer(canvas, 'pointermove', at(202, 0));
    expect(moves).toEqual([]);
    dispatchPointer(canvas, 'pointermove', at(225, 9));
    dispatchPointer(canvas, 'pointermove', { ...at(237, 11), altKey: true });
    dispatchPointer(canvas, 'pointerup', at(237, 11));
    expect(moves).toEqual([
      { id: 'walk', at: { x: 224, y: 16 }, last: false, from: { x: 200, y: 0 } },
      { id: 'walk', at: { x: 237, y: 11 }, last: false, from: { x: 200, y: 0 } },
      { id: 'walk', at: { x: 237, y: 11 }, last: true, from: { x: 200, y: 0 } },
    ]);
  });

  it('a drag beside the nodes pans, the wheel too; Ctrl + the wheel zooms about the pointer', () => {
    const { graph, canvas, views } = makeGraph();
    dispatchPointer(canvas, 'pointerdown', at(0, 120));
    dispatchPointer(canvas, 'pointermove', at(50, 100));
    dispatchPointer(canvas, 'pointerup', at(50, 100));
    expect(graph.getView()).toEqual({ x: -50, y: 20, zoom: 1 });
    expect(views.at(-1)).toEqual({ x: -50, y: 20, zoom: 1 });
    const wheel = (init: Record<string, unknown>) => {
      const e = Object.assign(new window.Event('wheel', { bubbles: true, cancelable: true }), {
        deltaX: 0,
        deltaY: 0,
        deltaMode: 0,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        clientX: 300,
        clientY: 180,
        ...init,
      });
      canvas.dispatchEvent(e);
      return e;
    };
    expect(wheel({ deltaY: 40 }).defaultPrevented).toBe(true);
    expect(graph.getView()).toEqual({ x: -50, y: 60, zoom: 1 });
    wheel({ deltaY: 30, shiftKey: true });
    expect(graph.getView()).toEqual({ x: -20, y: 60, zoom: 1 });
    // Zoomed in about the pointer: its graph point stays under it
    wheel({ deltaY: -50, ctrlKey: true, clientX: 400, clientY: 180 });
    const view = graph.getView();
    expect(view.zoom).toBeCloseTo(Math.exp(0.5));
    expect(view.x + (400 - 300) / view.zoom).toBeCloseTo(80);
  });

  it('a drag from a port draws an edge to the node it’s let go on', () => {
    const { canvas, node, connections } = makeGraph();
    const port = node('idle').querySelector('.aekNodeGraph__port')!;
    expect(port.getAttribute('aria-hidden')).toBe('true');
    dispatchPointer(port, 'pointerdown', at(60, 0));
    expect(canvas.hasAttribute('data-connecting')).toBe(true);
    dispatchPointer(canvas, 'pointermove', at(120, 60));
    expect(node('walk').hasAttribute('data-connect')).toBe(false);
    dispatchPointer(canvas, 'pointermove', at(205, 150));
    expect(node('jump').getAttribute('data-connect')).toBe('to');
    dispatchPointer(canvas, 'pointerup', at(205, 150));
    expect(connections).toEqual([{ from: 'idle', to: 'jump' }]);
    // Let go beside the nodes: nothing
    dispatchPointer(port, 'pointerdown', at(60, 0));
    dispatchPointer(canvas, 'pointermove', at(100, 100));
    dispatchPointer(canvas, 'pointerup', at(100, 100));
    expect(connections.length).toBe(1);
    expect(canvas.hasAttribute('data-connecting')).toBe(false);
  });

  it('a double click opens what the last press was on', () => {
    const { canvas, node, activations } = makeGraph();
    dispatchPointer(node('run'), 'pointerdown', at(400, 0));
    dispatchPointer(canvas, 'pointerup', at(400, 0));
    canvas.dispatchEvent(new window.Event('dblclick', { bubbles: true }));
    expect(activations).toEqual([{ kind: 'node', id: 'run' }]);
  });
});

describe('the node graph’s data', () => {
  it('lays out the nodes without a position, keeping the given ones', () => {
    const { graph } = makeGraph({
      nodes: [
        { id: 'idle', label: 'idle' },
        { id: 'walk', label: 'walk' },
        { id: 'fixed', label: 'fixed', x: 999, y: 9 },
      ],
      edges: [{ id: 'a', from: 'idle', to: 'walk' }],
    });
    expect(graph.getNodePosition('idle')).toEqual({ x: 60, y: -32 });
    // Its column's second: 120 wide and 72 between
    expect(graph.getNodePosition('walk')).toEqual({ x: 252, y: 0 });
    expect(graph.getNodePosition('fixed')).toEqual({ x: 999, y: 9 });
  });

  it('keeps elements by id; an item gone takes its selection, an edge’s place goes to its source', () => {
    const { graph, node, press, focus, getActive, selections } = makeGraph();
    const walk = node('walk');
    graph.setGraph({ nodes: NODES.map((n) => ({ ...n, label: `${n.label}!` })), edges: EDGES });
    expect(node('walk!')).toBe(walk);
    focus();
    press(']');
    expect(selections.at(-1)).toEqual({ kind: 'edge', id: 'idle>walk' });
    graph.setGraph({ nodes: NODES, edges: EDGES.slice(1) });
    expect(selections.at(-1)).toBeNull();
    expect(getActive()).toBe(node('idle'));
    expect(getDescription(node('idle'))).toBe('Exits to jump. Entries from walk.');
    // An edge to a node that's gone isn't drawn, nor said
    graph.setGraph({ nodes: NODES.filter((n) => n.id !== 'run'), edges: EDGES });
    const toRun = [...graph.cmp.elem.querySelectorAll('.aekNodeGraph__edge')][2];
    expect(toRun.hasAttribute('hidden')).toBe(true);
    expect(getDescription(node('walk'))).toBe('Exits to idle. Entries from idle.');
  });

  it('setSelected marks, names and brings an item into view, unreported', () => {
    const { graph, chip, getActive, selections } = makeGraph();
    graph.setSelected({ kind: 'edge', id: 'walk>run' });
    expect(graph.getSelected()).toEqual({ kind: 'edge', id: 'walk>run' });
    expect(chip('walk to run').getAttribute('aria-label')).toBe('walk to run, selected');
    expect(getActive()).toBe(chip('walk to run'));
    graph.setSelected({ kind: 'node', id: 'nobody' });
    expect(graph.getSelected()).toBeNull();
    expect(selections).toEqual([]);
    graph.setView({ x: 2000, y: 0, zoom: 1 });
    graph.setSelected({ kind: 'node', id: 'run' });
    // The least pan that shows it, its left 16 px from the view's: 400 - 60 - 16 + 300
    expect(graph.getView().x).toBe(624);
  });

  it('reveal brings an item into view unselected, not while a node moves', () => {
    const { graph, canvas, focus, press, selections } = makeGraph();
    graph.setView({ x: 2000, y: 0, zoom: 1 });
    graph.reveal({ kind: 'node', id: 'run' });
    expect(graph.getView().x).toBe(624);
    expect(graph.getSelected()).toBeNull();
    expect(selections).toEqual([]);
    graph.reveal({ kind: 'node', id: 'nobody' });
    expect(graph.getView().x).toBe(624);
    // Mid-move (an Alt + arrow held) it waits: the view would move under the gesture
    focus();
    press('ArrowRight');
    dispatchKey(canvas, 'keydown', 'ArrowRight', { altKey: true });
    graph.setView({ x: 2000, y: 0, zoom: 1 });
    graph.reveal({ kind: 'node', id: 'run' });
    expect(graph.getView().x).toBe(2000);
    dispatchKey(canvas, 'keyup', 'ArrowRight', { altKey: true });
    graph.reveal({ kind: 'node', id: 'run' });
    expect(graph.getView().x).toBe(624);
  });

  it('a flash lights an item up for a moment', () => {
    const { graph, root, chip, node } = makeGraph();
    graph.flash({ kind: 'edge', id: 'walk>run' });
    graph.flash({ kind: 'node', id: 'run' });
    const group = [...root.querySelectorAll('.aekNodeGraph__edge')][2];
    expect(group.hasAttribute('data-flash')).toBe(true);
    expect(chip('walk to run').hasAttribute('data-flash')).toBe(true);
    expect(node('run').hasAttribute('data-flash')).toBe(true);
    vi.advanceTimersByTime(200);
    expect(group.hasAttribute('data-flash')).toBe(false);
    expect(node('run').hasAttribute('data-flash')).toBe(false);
  });

  it('measures the nodes, lays them out again and fits while nothing moved the view', () => {
    const { graph, root, canvas } = makeGraph({
      nodes: [
        { id: 'idle', label: 'idle' },
        { id: 'walk', label: 'walk' },
      ],
      edges: [{ id: 'a', from: 'idle', to: 'walk' }],
      view: undefined,
    });
    expect(graph.getView()).toEqual({ x: 156, y: 0, zoom: 1 });
    const [idle] = root.querySelectorAll('.aekNodeGraph__node');
    observers.resize(idle, { width: 200, height: 36 });
    expect(graph.getNodePosition('walk')).toEqual({ x: 332, y: 0 });
    expect(graph.getView().x).toBe(196);
    observers.resize(canvas, { width: 300, height: 200 });
    expect(graph.getView().zoom).toBeCloseTo(252 / 392);
    // Panned, a resize keeps the middle
    graph.setView({ x: 10, y: 10, zoom: 1 });
    observers.resize(canvas, { width: 800, height: 400 });
    expect(graph.getView()).toEqual({ x: 10, y: 10, zoom: 1 });
  });
});

describe('the node graph’s start', () => {
  it('starts at minStartZoom on its roots when all of it is smaller, refitting until moved', () => {
    const { graph, press, focus, canvas } = makeGraph({ view: undefined, minStartZoom: 1 });
    // The nodes span -260 to 460 by -18 to 168 (all of it at 552 / 720): the left edge 24 px in,
    // the roots' idle (0, 0) in view, y centred since the graph's height fits
    expect(graph.getView()).toEqual({ x: 16, y: 75, zoom: 1 });
    // A box wide enough shows all of it at 1
    observers.resize(canvas, { width: 1000, height: 400 });
    expect(graph.getView()).toEqual({ x: 100, y: 75, zoom: 1 });
    observers.resize(canvas, { width: 600, height: 360 });
    expect(graph.getView()).toEqual({ x: 16, y: 75, zoom: 1 });
    // 0 shows all of it, whatever the zoom
    focus();
    press('0');
    expect(graph.getView()).toEqual({ x: 100, y: 75, zoom: 552 / 720 });
  });

  it('without minStartZoom starts at all of it', () => {
    const { graph } = makeGraph({ view: undefined });
    expect(graph.getView()).toEqual({ x: 100, y: 75, zoom: 552 / 720 });
  });
});

describe('the node graph’s disposal', () => {
  it('leaves no listener, timer, observer or overlay entry, mid-drag and mid-edge too', () => {
    const { graph, root, canvas, node, press, focus, connections } = makeGraph();
    focus();
    press('c');
    graph.flash({ kind: 'node', id: 'idle' });
    dispatchPointer(node('walk'), 'pointerdown', { clientX: 500, clientY: 180 });
    dispatchPointer(canvas, 'pointermove', { clientX: 540, clientY: 180 });
    getSaid();
    const elems = [root, ...root.querySelectorAll('*')];
    graph.cmp.remove();
    for (const elem of elems) expect(countListeners(elem)).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    expect(observers.observerCount()).toBe(0);
    // The edge's overlay entry is gone: Escape in the HUD is no one's
    const escape = dispatchKey(getHUDRootCMP().elem, 'keydown', 'Escape');
    expect(escape.defaultPrevented).toBe(false);
    expect(connections).toEqual([]);
  });
});
