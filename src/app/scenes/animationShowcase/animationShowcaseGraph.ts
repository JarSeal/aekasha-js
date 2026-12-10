import { getGeneratedSceneData } from 'aekasha';
import {
  getAnimState,
  setAnimationClipSet,
  setAnimationFact,
  setAnimationGraphAsync,
  type AnimGraphDef,
  type AnimTransitionKind,
} from 'aekasha/animation';
import type { TextObject } from 'aekasha/text';
import { GRAPH_ROW_LABELS } from './animationShowcaseRows';

// animationShowcase's graph row (p384 Phases 3-4): `aekashaMannequin` copies on p385's first graph,
// `animationShowcaseWalkRun.animGraph.json` with its clips in `animationShowcaseBase.clipSet.json`
// (by id: the scene lists them), all driven by one scripted `speed` (idle → walk → run → sprint →
// walk → stop, on the frame clock): idle with its variants, a walk Phrase (a start from idle, the
// loop, a stop by the planted foot), and a run AnimState blending the walk, jog and sprint loops
// over the speed at their root speeds, the walk and the run in one sync group. Side by side: the
// switches as `CROSSFADE`, `INERTIALIZE` (the JSON's own) and `FROZEN`, a crossfade without sync
// (each derived in code from the JSON's definition), a clip set swap (the tired set over the base
// every few seconds, blended), and the scene JSON's character on the graph by its `animation`, its
// speed its own (`animationShowcaseRunner.ts`). Each label shows its copy's AnimState.

/** The graph and the clip sets, by id in the scene's data */
const GRAPH_ID = 'animationShowcaseWalkRun';
const BASE_SET_ID = 'animationShowcaseBase';
const TIRED_SET_ID = 'animationShowcaseTired';

/** The clips' root speeds, m/s (their root's travel over a cycle, measured on the GLB) */
const ROOT_SPEED = { walk: 1.01, jog: 5.36, sprint: 8.25 };

/** A copy's graph: the JSON's switches' kind (`INERTIALIZE`) and its sync, or others in their
 * place */
type GraphVariant = { kind: AnimTransitionKind; isSynced: boolean };

/** The row's scripted copies' graphs and whether one swaps the tired set, `GRAPH_ROW_LABELS`'
 * order (the JSON character after them) */
const GRAPH_COPIES: (GraphVariant & { swapsSet?: boolean })[] = [
  { kind: 'CROSSFADE', isSynced: true },
  { kind: 'INERTIALIZE', isSynced: true },
  { kind: 'FROZEN', isSynced: true },
  { kind: 'CROSSFADE', isSynced: false },
  { kind: 'INERTIALIZE', isSynced: true, swapsSet: true },
];

/** The derived graphs by the JSON's definition (the same object on every visit, so each is made,
 * and compiled, once) */
const derivedGraphs = new WeakMap<AnimGraphDef, Map<string, AnimGraphDef>>();

/**
 * The JSON graph with its switches of another kind, or without its sync (its AnimStates in no
 * group, its stops for any foot: the first one).
 */
export const deriveShowcaseGraph = (
  graph: AnimGraphDef,
  { kind, isSynced }: GraphVariant
): AnimGraphDef => ({
  ...graph,
  layers: graph.layers.map((layer) => ({
    ...layer,
    transitions: layer.transitions?.map((row) => ({ ...row, kind })),
    states: layer.states.map(({ sync, ...state }) => {
      const motion =
        'phrase' in state.motion
          ? {
              phrase: {
                ...state.motion.phrase,
                kind,
                stop: state.motion.phrase.stop?.map(({ after, ...stop }) =>
                  isSynced && after !== undefined ? { ...stop, after } : stop
                ),
              },
            }
          : state.motion;
      return { ...state, motion, ...(isSynced && sync !== undefined ? { sync } : {}) };
    }),
  })),
});

/** A copy's graph: the JSON's id for its own variant, else one derived from its definition */
const getCopyGraph = (sceneId: string, variant: GraphVariant): AnimGraphDef | string => {
  if (variant.kind === 'INERTIALIZE' && variant.isSynced) return GRAPH_ID;
  const graph = getGeneratedSceneData(sceneId)?.animGraphs?.find(({ id }) => id === GRAPH_ID);
  if (!graph) return GRAPH_ID; // setAnimationGraphAsync warns, naming the scene's list
  let byVariant = derivedGraphs.get(graph);
  if (!byVariant) derivedGraphs.set(graph, (byVariant = new Map()));
  const key = `${variant.kind}:${variant.isSynced}`;
  let derived = byVariant.get(key);
  if (!derived) byVariant.set(key, (derived = deriveShowcaseGraph(graph, variant)));
  return derived;
};

/** The scripted speed's knots: [seconds, m/s], linear between them (a knot twice is a step) */
const SPEED_SCRIPT: readonly (readonly [number, number])[] = [
  [0, 0],
  [2, 0],
  [2, ROOT_SPEED.walk],
  [6, ROOT_SPEED.walk],
  [7, ROOT_SPEED.jog],
  [10, ROOT_SPEED.jog],
  [11, ROOT_SPEED.sprint],
  [13, ROOT_SPEED.sprint],
  [14.5, ROOT_SPEED.walk],
  [17, ROOT_SPEED.walk],
  [17, 0],
  [20, 0],
];
const SCRIPT_SECONDS = SPEED_SCRIPT[SPEED_SCRIPT.length - 1][0];
/** Seconds between the swap copy's set changes, and the seconds each is blended over */
const SWAP_EVERY = 4;
const SWAP_BLEND = 0.3;

/** The scripted speed at a time of its cycle */
export const getScriptedSpeed = (seconds: number) => {
  const t = seconds % SCRIPT_SECONDS;
  for (let i = SPEED_SCRIPT.length - 1; i > 0; i--) {
    const [t0, v0] = SPEED_SCRIPT[i - 1];
    const [t1, v1] = SPEED_SCRIPT[i];
    if (t < t0) continue;
    return t1 > t0 ? v0 + ((Math.min(t, t1) - t0) / (t1 - t0)) * (v1 - v0) : v1;
  }
  return SPEED_SCRIPT[0][1];
};

/** The seconds since the script's speed last stepped down to 0 (a stop), -1 while it moves or
 * before its cycle's first stop. The speed it stepped from is `getScriptedSpeed` just before it. */
export const getScriptedStopSeconds = (seconds: number) => {
  if (getScriptedSpeed(seconds) !== 0) return -1;
  const t = seconds % SCRIPT_SECONDS;
  for (let i = SPEED_SCRIPT.length - 1; i > 0; i--) {
    const [t0, v0] = SPEED_SCRIPT[i - 1];
    const [t1, v1] = SPEED_SCRIPT[i];
    if (t1 <= t && t0 === t1 && v0 > 0 && v1 === 0) return t - t1;
  }
  return -1;
};

type GraphCopy = {
  entityId: number;
  label: TextObject;
  name: string;
  swapsSet: boolean;
  /** Whether the script gives it its speed (the JSON character's is its own) */
  isScripted: boolean;
  shown: string;
};

/**
 * The graph row of a visit: `attachAsync` puts each scripted copy on its graph as it spawns,
 * `addCharacter` shows the JSON character (on its graph already), `step` (the frame clock) drives
 * the scripted ones once every one is attached.
 */
export const createGraphRow = (sceneId: string) => {
  const copies: GraphCopy[] = [];
  let scriptedCount = 0;
  let title: TextObject | null = null;
  let titleText = '';
  let time = 0;
  let isTired = false;
  let nextSwap = SWAP_EVERY;

  const show = (copy: GraphCopy) => {
    const state = getAnimState(copy.entityId, 'base') ?? '—';
    const text = `${copy.name}${copy.swapsSet && isTired ? ' (tired)' : ''}: ${state}`;
    if (text === copy.shown) return;
    copy.shown = text;
    copy.label.setText(text);
  };

  return {
    /** The row's title: it shows the speed */
    setTitle: (text: TextObject) => (title = text),
    /** Puts the row's `index`th copy on its graph; false when it didn't take it (warned) */
    attachAsync: async (index: number, entityId: number, label: TextObject) => {
      const def = GRAPH_COPIES[index];
      const isAttached = await setAnimationGraphAsync(entityId, getCopyGraph(sceneId, def), {
        clipSets: { base: BASE_SET_ID },
        id: `animationShowcase_graph_${index}`,
      });
      if (!isAttached) return false;
      scriptedCount++;
      copies.push({
        entityId,
        label,
        name: GRAPH_ROW_LABELS[index],
        swapsSet: Boolean(def.swapsSet),
        isScripted: true,
        shown: '',
      });
      return true;
    },
    /** Shows the row's JSON character (its `index`th copy) and its AnimState */
    addCharacter: (index: number, entityId: number, label: TextObject) => {
      copies.push({
        entityId,
        label,
        name: GRAPH_ROW_LABELS[index],
        swapsSet: false,
        isScripted: false,
        shown: '',
      });
    },
    /** Advances the script by the frame's delta and gives every copy its speed */
    step: (dt: number) => {
      if (scriptedCount < GRAPH_COPIES.length) return;
      time += dt;
      const speed = getScriptedSpeed(time);
      if (time >= nextSwap) {
        nextSwap += SWAP_EVERY;
        isTired = !isTired;
        for (const copy of copies) {
          if (!copy.swapsSet) continue;
          setAnimationClipSet(copy.entityId, 'mood', isTired ? TIRED_SET_ID : null, {
            blend: SWAP_BLEND,
          });
        }
      }
      for (const copy of copies) {
        if (copy.isScripted) setAnimationFact(copy.entityId, 'speed', speed);
        show(copy);
      }
      const text = `The animation graph: speed ${speed.toFixed(1)} m/s`;
      if (title && text !== titleText) {
        titleText = text;
        title.setText(text);
      }
    },
  };
};
