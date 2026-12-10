import {
  defineAnimGraph,
  defineClipSet,
  getAnimState,
  setAnimationClipSet,
  setAnimationFact,
  setAnimationGraphAsync,
  type AnimTransitionKind,
} from 'aekasha/animation';
import type { TextObject } from 'aekasha/text';
import { GRAPH_ROW_LABELS } from './animationShowcaseRows';

// animationShowcase's graph row (p384 Phase 3): `aekashaMannequin` copies on p385's first graph in
// code, all driven by one scripted `speed` (idle → walk → run → sprint → walk → stop, on the frame
// clock): idle with its variants, a walk Phrase (a start from idle, the loop, a stop by the
// planted foot), and a run AnimState blending the walk, jog and sprint loops over the speed at
// their root speeds, the walk and the run in one sync group. Side by side: the switches as
// `CROSSFADE`, `INERTIALIZE` and `FROZEN`, a crossfade without sync, and a clip set swap (a tired
// set over the base every few seconds, blended). Each label shows its copy's AnimState.

/** The library the clips are in, and its gap clips (the start and the stops) */
const ual = (name: string) => ({ importId: 'ualHumanoid', name });
const gap = (name: string) => ({ importId: 'ualHumanoid_gapClips', name });

/** The clips' root speeds, m/s (their root's travel over a cycle, measured on the GLB) */
const ROOT_SPEED = { walk: 1.01, jog: 5.36, sprint: 8.25 };

/**
 * The base clip set: the foot markers found by `devTools/animation/findSyncMarkers.ts` (60 fps),
 * the start's last `footL` added at its end, where its walk goes on in the loop's.
 */
const BASE_SET = defineClipSet({
  clips: {
    idle: {
      variants: [{ clip: ual('Idle_Loop'), weight: 2 }, { clip: ual('Idle_LookAround_Loop') }],
    },
    walkStart: {
      clip: gap('Walk_Start_Fwd'),
      markers: [
        { name: 'footR', time: 0.867 },
        { name: 'footL', time: 1.533 },
      ],
    },
    walk: {
      clip: ual('Walk_Fwd_Loop'),
      markers: [
        { name: 'footL', time: 0 },
        { name: 'footR', time: 0.667 },
      ],
    },
    jog: {
      clip: ual('Jog_Fwd_Loop'),
      markers: [
        { name: 'footL', time: 0 },
        { name: 'footR', time: 0.467 },
      ],
    },
    sprint: {
      clip: ual('Sprint_Loop'),
      markers: [
        { name: 'footL', time: 0.033 },
        { name: 'footR', time: 0.4 },
      ],
    },
    walkStopL: {
      clip: gap('Walk_Stop_L'),
      markers: [
        { name: 'footL', time: 0 },
        { name: 'footR', time: 0.667 },
      ],
    },
    walkStopR: {
      clip: gap('Walk_Stop_R'),
      markers: [
        { name: 'footR', time: 0 },
        { name: 'footL', time: 0.667 },
      ],
    },
  },
});

/** The tired set, put over the base and taken off again by the swap copy */
const TIRED_SET = defineClipSet({
  clips: {
    idle: ual('Idle_Tired_Loop'),
    walk: {
      clip: ual('Walk_Carry_Loop'),
      markers: [
        { name: 'footL', time: 0 },
        { name: 'footR', time: 1 },
      ],
    },
  },
});

/**
 * The graph, its switches of one kind: idle → walk (a start from idle only) → run (the blend) →
 * walk again (straight into the loop, on the same foot) → a stop → idle. Without sync, the walk
 * and the run are in no group and a stop is the first one.
 */
const createShowcaseGraph = (kind: AnimTransitionKind, isSynced: boolean) => {
  const sync = isSynced ? 'feet' : undefined;
  const duration = 0.3;
  return defineAnimGraph({
    facts: { speed: { type: 'NUMBER' } },
    vars: { fromIdle: { type: 'BOOL', initial: true } },
    syncGroups: { feet: { markers: ['footL', 'footR'] } },
    layers: [
      {
        name: 'base',
        entry: 'idle',
        states: [
          { name: 'idle', motion: { slot: 'idle' }, onEnter: { fromIdle: true } },
          {
            name: 'walk',
            sync,
            motion: {
              phrase: {
                start: [{ slot: 'walkStart', when: 'fromIdle' }],
                loop: { slot: 'walk' },
                stop: [
                  { slot: 'walkStopL', after: isSynced ? 'footL' : undefined },
                  { slot: 'walkStopR', after: isSynced ? 'footR' : undefined },
                ],
                stopWhen: 'speed < 0.1',
                then: 'idle',
                duration: 0.25,
                kind,
              },
            },
          },
          {
            name: 'run',
            sync,
            onEnter: { fromIdle: false },
            motion: {
              blend1D: {
                x: 'speed',
                points: [
                  { slot: 'walk', at: ROOT_SPEED.walk },
                  { slot: 'jog', at: ROOT_SPEED.jog },
                  { slot: 'sprint', at: ROOT_SPEED.sprint },
                ],
              },
            },
          },
        ],
        transitions: [
          { from: 'idle', to: 'walk', when: 'speed > 0.2', duration, kind },
          { from: 'walk', to: 'run', when: 'speed > 1.5', duration, kind },
          { from: 'run', to: 'walk', when: 'speed < 1.2', duration, kind },
          { from: 'run', to: 'idle', when: 'speed < 0.1', duration, kind },
        ],
      },
    ],
  });
};

/** The row's copies' graphs and whether one swaps the tired set, `GRAPH_ROW_LABELS`' order */
const GRAPH_COPIES = [
  { graph: createShowcaseGraph('CROSSFADE', true) },
  { graph: createShowcaseGraph('INERTIALIZE', true) },
  { graph: createShowcaseGraph('FROZEN', true) },
  { graph: createShowcaseGraph('CROSSFADE', false) },
  { graph: createShowcaseGraph('INERTIALIZE', true), swapsSet: true },
];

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

type GraphCopy = {
  entityId: number;
  label: TextObject;
  name: string;
  swapsSet: boolean;
  shown: string;
};

/**
 * The graph row of a visit: `attachAsync` puts each copy on its graph as it spawns, `step` (the
 * frame clock) drives them all once every copy is attached.
 */
export const createGraphRow = () => {
  const copies: GraphCopy[] = [];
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
      const isAttached = await setAnimationGraphAsync(entityId, def.graph, {
        clipSets: { base: BASE_SET },
        id: `animationShowcase_graph_${index}`,
      });
      if (!isAttached) return false;
      copies.push({
        entityId,
        label,
        name: GRAPH_ROW_LABELS[index],
        swapsSet: Boolean(def.swapsSet),
        shown: '',
      });
      return true;
    },
    /** Advances the script by the frame's delta and gives every copy its speed */
    step: (dt: number) => {
      if (copies.length < GRAPH_COPIES.length) return;
      time += dt;
      const speed = getScriptedSpeed(time);
      if (time >= nextSwap) {
        nextSwap += SWAP_EVERY;
        isTired = !isTired;
        for (const copy of copies) {
          if (!copy.swapsSet) continue;
          setAnimationClipSet(copy.entityId, 'mood', isTired ? TIRED_SET : null, {
            blend: SWAP_BLEND,
          });
        }
      }
      for (const copy of copies) {
        setAnimationFact(copy.entityId, 'speed', speed);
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
