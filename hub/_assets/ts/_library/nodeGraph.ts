/**
 * The component library's node graph (the Hub's `features/ui-kit/data/` page, p387 Phase 4). A
 * state machine laid out from its entry, with its live states fixed so the screenshots hold:
 * running it is a switch in the box, off at the start. The second box edits one.
 */
import { createNodeGraph } from 'aekasha/ui';
import type { NodeGraphEdge, NodeGraphItemRef, NodeGraphNode } from 'aekasha/ui';
import { addLiveSwitch } from './graphs';
import { ID_PREFIX, addButton, addGroup, addKitRoot } from './page';
import type { Demo } from './page';

const GRAPH_ID = (name: string) => `${ID_PREFIX}NodeGraph${name}`;

/** A character's moves: the nodes without a position, laid out from `idle` */
const MOVE_NODES: NodeGraphNode[] = [
  { id: 'idle', label: 'idle', state: 'current', weight: 0.7 },
  { id: 'walk', label: 'walk', detail: 'blend', state: 'active', weight: 0.3 },
  { id: 'run', label: 'run', detail: 'blend' },
  { id: 'crouch', label: 'crouch', state: 'disabled' },
  { id: 'jump', label: 'jump', detail: 'start · loop · land' },
  { id: 'fall', label: 'fall' },
  { id: 'land', label: 'land' },
  { id: 'any', label: 'Any', kind: 'any' },
];

const edge = (from: string, to: string, extra: Partial<NodeGraphEdge> = {}): NodeGraphEdge => ({
  id: `${from}>${to}`,
  from,
  to,
  ...extra,
});

const MOVE_EDGES: NodeGraphEdge[] = [
  edge('idle', 'walk', { count: 2, state: 'firing' }),
  edge('walk', 'idle'),
  edge('walk', 'run'),
  edge('run', 'walk'),
  edge('idle', 'crouch'),
  edge('crouch', 'idle', { state: 'muted' }),
  edge('walk', 'jump'),
  edge('run', 'jump', { count: 3 }),
  edge('run', 'run', { label: 'restart' }),
  edge('jump', 'fall'),
  edge('fall', 'land'),
  edge('land', 'idle'),
  edge('any', 'fall', { label: 'no ground' }),
];

/** The way the Run switch goes round, an edge at a time */
const LOOP = ['idle', 'walk', 'run', 'jump', 'fall', 'land', 'idle'];
/** A step's length and its crossfade's, ms */
const STEP_MS = 1400;
const FADE_MS = 500;

/** A labelled row on the surface the graph sits on */
const addPanel = (root: HTMLElement, label: string) => {
  const group = addGroup(root, label);
  group.classList.add('hubDemoGraphs');
  return group;
};

const initNodeGraphDemo: Demo = (box) => {
  const root = addKitRoot(box);
  const panel = addPanel(root, 'A state machine laid out from its entry, with its live states');
  let nodes = MOVE_NODES;
  const graph = createNodeGraph({
    id: GRAPH_ID('Moves'),
    label: 'Movement states',
    nodes,
    edges: MOVE_EDGES,
    roots: ['idle'],
  });
  panel.append(graph.cmp.elem);
  addButton(panel, 'Select an edge', () => graph.setSelected({ kind: 'edge', id: 'run>jump' }));
  addButton(panel, 'Show a problem', () => {
    nodes = nodes.map((node) =>
      node.id === 'jump' ? { ...node, problem: 'its slot jumpLand has no clip' } : node
    );
    graph.setGraph({ nodes, edges: MOVE_EDGES, roots: ['idle'] });
  });

  // --- Running: round the loop, each step a crossfade on its edge ---

  let timer: ReturnType<typeof setInterval> | null = null;
  let frame: number | null = null;
  let step = 0;
  let fadeStart = 0;
  const fade = () => {
    const from = LOOP[step];
    const to = LOOP[step + 1];
    const t = Math.min(1, (performance.now() - fadeStart) / FADE_MS);
    graph.setNodeState(from, t < 1 ? 'active' : null, 1 - t);
    graph.setNodeState(to, 'current', t);
    graph.setEdgeState(`${from}>${to}`, t < 1 ? 'firing' : null);
    frame = t < 1 ? requestAnimationFrame(fade) : null;
  };
  const next = () => {
    step = (step + 1) % (LOOP.length - 1);
    const from = LOOP[step];
    const to = LOOP[step + 1];
    graph.flash({ kind: 'edge', id: `${from}>${to}` });
    fadeStart = performance.now();
    if (frame === null) frame = requestAnimationFrame(fade);
  };
  addLiveSwitch(panel, 'Run', (on) => {
    if (on && timer === null) {
      // Only the loop runs: the disabled node stays as it is
      for (const id of LOOP) graph.setNodeState(id, null);
      graph.setEdgeState('idle>walk', null);
      step = LOOP.length - 2;
      next();
      timer = setInterval(next, STEP_MS);
    } else if (!on && timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  });
};

const initNodeGraphEditDemo: Demo = (box) => {
  const root = addKitRoot(box);
  const panel = addPanel(root, 'A graph to edit: move, connect, delete');
  type Data = { nodes: NodeGraphNode[]; edges: NodeGraphEdge[] };
  let data: Data = {
    nodes: [
      { id: 'idle', label: 'idle' },
      { id: 'walk', label: 'walk' },
      { id: 'run', label: 'run' },
      { id: 'jump', label: 'jump' },
    ],
    edges: [edge('idle', 'walk'), edge('walk', 'run'), edge('run', 'idle')],
  };
  const undos: Data[] = [];
  const status = document.createElement('p');
  status.className = 'hubDemoLine';
  status.textContent = 'No edit yet';
  const commit = (next: Data, text: string) => {
    undos.push(data);
    data = next;
    graph.setGraph({ ...data, roots: ['idle'] });
    status.textContent = text;
  };
  const describe = (ref: NodeGraphItemRef) => `${ref.kind} ${ref.id}`;
  const graph = createNodeGraph({
    id: GRAPH_ID('Edited'),
    label: 'Edited states',
    ...data,
    roots: ['idle'],
    onNodeMove: (id, at, { last }) => {
      if (!last) {
        status.textContent = `move ${id} …`;
        return;
      }
      // Every node keeps where it's drawn, so a new edge doesn't lay the others out again
      const nodes = data.nodes.map((node) => {
        const placed = node.id === id ? at : graph.getNodePosition(node.id);
        return placed ? { ...node, x: placed.x, y: placed.y } : node;
      });
      commit({ ...data, nodes }, `moved ${id}`);
    },
    onConnect: ({ from, to }) => {
      const id = `${from}>${to}`;
      const edges = data.edges.some((one) => one.id === id)
        ? data.edges.map((one) => (one.id === id ? { ...one, count: (one.count ?? 1) + 1 } : one))
        : [...data.edges, edge(from, to)];
      commit({ ...data, edges }, `connect ${from} to ${to}`);
    },
    onDelete: (ref) => {
      const next =
        ref.kind === 'edge'
          ? { ...data, edges: data.edges.filter((one) => one.id !== ref.id) }
          : {
              nodes: data.nodes.filter((node) => node.id !== ref.id),
              edges: data.edges.filter((one) => one.from !== ref.id && one.to !== ref.id),
            };
      commit(next, `delete ${describe(ref)}`);
    },
  });
  panel.append(graph.cmp.elem, status);
  addButton(panel, 'Undo', () => {
    data = undos.pop() ?? data;
    graph.setGraph({ ...data, roots: ['idle'] });
    status.textContent = `${undos.length} to undo`;
  });
};

/** The node graph's demos by their box's key (`data-hub-demo`): editing in a box of its own */
export const NODE_GRAPH_DEMOS: Record<string, Demo> = {
  nodeGraph: initNodeGraphDemo,
  nodeGraphEdit: initNodeGraphEditDemo,
};
