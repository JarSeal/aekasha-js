// p383 Phase 5 (section 4)
/**
 * The animation editor's graph sandbox, one AnimState alone (`_dbg__SandboxSolo.ts` has its graph):
 * which is picked, whether it plays alone, and where its blend space's parameters are. While the
 * whole graph runs, the point is where the graph's own values are. Not saved: the next visit runs the
 * graph.
 */
import type { AnimationData } from '../../AnimationTypes';
import { getAnimGraphRuntime } from '../../graph/AnimGraphSeam';
import type { AnimGraphDef } from '../../graph/AnimGraphTypes';
import {
  createSoloGraph,
  listSoloStates,
  SOLO_FACTS,
  type SoloState,
  type SoloValues,
  type SpaceRange,
} from './_dbg__SandboxSolo';

export type SoloDeps = {
  /** The model's graph, null without one */
  getGraphDef: () => AnimGraphDef | null;
  getInstance: () => AnimationData | null;
  /** Sets a Fact of the running graph */
  writeFact: (name: string, value: number) => void;
};

export type SandboxSolo = {
  /** The model's graph's blend spaces and additive AnimStates */
  getStates: () => readonly SoloState[];
  /** The picked one, the first until one is; null for a graph without any */
  getPicked: () => SoloState | null;
  pick: (key: string) => void;
  /** Whether the picked one plays alone (or will, once the graph runs) */
  isAlone: () => boolean;
  setAlone: (isAlone: boolean) => void;
  /** Where its blend space's parameters are: its own alone, else the running graph's */
  readPoint: () => { x: number; y: number };
  /** Moves an AnimState that plays alone */
  setPoint: (point: { x: number; y: number }) => void;
  getWeight: () => number;
  setWeight: (weight: number) => void;
  /** The graph to run in the model's graph's place */
  createGraph: (graph: AnimGraphDef, getDuration: (slot: string) => number) => AnimGraphDef;
  /** A Fact of the graph changed: an additive AnimState's turn is read as it's entered, so it's
   * entered again once the next evaluation worked it out */
  onFactsChange: () => void;
  /** Before and after an evaluation of the graph `createGraph` made */
  beforeUpdate: () => void;
  afterUpdate: () => void;
};

const clampTo = (value: number, { min, max }: SpaceRange) => Math.max(min, Math.min(max, value));

/** The additive layer's index in an additive AnimState's graph, over its reference's */
const ADDITIVE_LAYER = 1;

/** Creates it (see the file comment). */
export const createSandboxSolo = (deps: SoloDeps): SandboxSolo => {
  let shownDef: AnimGraphDef | null = null;
  let states: SoloState[] = [];
  let pickedKey: string | null = null;
  let isOn = false;
  let shouldReenter = false;
  const values: SoloValues = { x: 0, y: 0, weight: 1 };

  const getStates = () => {
    const def = deps.getGraphDef();
    if (def !== shownDef) {
      shownDef = def;
      states = def ? listSoloStates(def) : [];
      // Another graph runs whole
      if (!states.some(({ key }) => key === pickedKey)) isOn = false;
    }
    return states;
  };
  const getPicked = () => getStates().find(({ key }) => key === pickedKey) ?? states[0] ?? null;
  const isAlone = () => Boolean(getPicked()) && isOn;
  /** The instance while it runs the solo's graph: the one before it plays on while clips load */
  const getSoloInstance = () => {
    const data = deps.getInstance();
    return isOn && data?.graph?.graph.valueSlots.has(SOLO_FACTS.X) ? data : null;
  };
  const write = (name: string, value: number) => {
    if (getSoloInstance()) deps.writeFact(name, value);
  };

  /** The running graph's values of the picked one's parameters, null without it */
  const readLivePoint = (solo: SoloState) => {
    const graph = deps.getInstance()?.graph;
    const layer = graph?.graph.layers.find(({ name }) => name === solo.layer.name);
    const state = layer?.states.find(({ name, xSlot }) => name === solo.state.name && xSlot >= 0);
    if (!graph || !state) return null;
    return { x: graph.values[state.xSlot], y: state.ySlot >= 0 ? graph.values[state.ySlot] : 0 };
  };

  const setPoint = ({ x, y }: { x: number; y: number }) => {
    values.x = x;
    values.y = y;
    write(SOLO_FACTS.X, x);
    write(SOLO_FACTS.Y, y);
  };

  /** Where the graph has the picked one now, inside its space */
  const takeLivePoint = () => {
    const solo = getPicked();
    if (!solo?.space) return;
    const { range } = solo.space;
    const live = (!isOn && readLivePoint(solo)) || { x: 0, y: 0 };
    values.x = clampTo(live.x, range.x);
    values.y = clampTo(live.y, range.y);
  };

  return {
    getStates,
    getPicked,
    pick: (key) => {
      pickedKey = key;
      takeLivePoint();
    },
    isAlone,
    setAlone: (next) => {
      if (next) takeLivePoint();
      // The one shown, when none was picked yet
      pickedKey = getPicked()?.key ?? null;
      isOn = next;
    },
    readPoint: () => {
      const solo = getPicked();
      return (!isAlone() && solo && readLivePoint(solo)) || { x: values.x, y: values.y };
    },
    setPoint,
    getWeight: () => values.weight,
    setWeight: (weight) => {
      values.weight = weight;
      write(SOLO_FACTS.WEIGHT, weight);
    },
    createGraph: (graph, getDuration) => {
      shouldReenter = false;
      return createSoloGraph(graph, getPicked()!, values, getDuration);
    },
    onFactsChange: () => {
      shouldReenter = isAlone() && getPicked()?.state.turn !== undefined;
    },
    beforeUpdate: () => {
      // No clip weighs anything: the base is the rest pose
      const layer = getPicked()?.reference === 'REST' && getSoloInstance()?.graph?.layers[0];
      if (layer && layer.activeCount) layer.activeWeights[0] = 0;
    },
    afterUpdate: () => {
      const data = shouldReenter && getSoloInstance();
      if (!data) return;
      shouldReenter = false;
      getAnimGraphRuntime()?.forceState(data, ADDITIVE_LAYER, 0, false);
    },
  };
};
