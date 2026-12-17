// p383 Phase 5 (section 4)
/**
 * The animation editor's graph sandbox, one AnimState alone, pure: which of a graph's AnimStates say
 * something on their own (a blend space, to drag over; an additive one, to see over its reference),
 * and the small graph that plays one: the same motion with its parameters as Facts of its own, so no
 * character fills them, and without the transitions, the body's parts (matches, drift) and the pose
 * modifiers.
 */
import type {
  AnimClipMotionDef,
  AnimGraphDef,
  AnimLayerDef,
  AnimStateDef,
} from '../../graph/AnimGraphTypes';
import {
  createBlend1D,
  createBlend2D,
  writeBlend1DWeights,
  writeBlend2DWeights,
} from '../../graph/BlendSpace';

/** The Facts that drive an AnimState alone: its blend space's parameters and its layer's weight. */
export const SOLO_FACTS = { X: 'soloX', Y: 'soloY', WEIGHT: 'soloWeight' } as const;

/** What an additive AnimState's difference is taken from. */
export type SoloReference = 'REST' | 'START' | 'END' | { slot: string; time: number };

export type BlendPoint = { slot: string; x: number; y: number };

/** A blend space to draw: its points, its parameters' names (a Fact, a Var or an expression; `y`
 * null for a 1D one), and the span the points are in with some room around. */
export type SoloSpace = {
  x: string;
  y: string | null;
  points: readonly BlendPoint[];
  range: { x: SpaceRange; y: SpaceRange };
};
export type SpaceRange = { min: number; max: number };

/** An AnimState that can be played alone. */
export type SoloState = {
  /** Unique in its graph */
  key: string;
  label: string;
  layer: AnimLayerDef;
  state: AnimStateDef;
  /** What it plays: a Phrase's loop */
  motion: AnimClipMotionDef;
  space: SoloSpace | null;
  /** Null for an `OVERRIDE` layer's */
  reference: SoloReference | null;
};

/** Room around the points, of their span */
const MARGIN = 0.08;

const getRange = (values: readonly number[]): SpaceRange => {
  const min = Math.min(...values);
  const max = Math.max(...values);
  const room = (max - min || 1) * MARGIN;
  // To the hundredth: what the fields show
  return { min: Math.floor((min - room) * 100) / 100, max: Math.ceil((max + room) * 100) / 100 };
};

const getSpace = (motion: AnimClipMotionDef): SoloSpace | null => {
  if ('slot' in motion) return null;
  const is2D = 'blend2D' in motion;
  const points = is2D
    ? motion.blend2D.points.map(({ slot, at: [x, y] }) => ({ slot, x, y }))
    : motion.blend1D.points.map(({ slot, at }) => ({ slot, x: at, y: 0 }));
  return {
    x: is2D ? motion.blend2D.x : motion.blend1D.x,
    y: is2D ? motion.blend2D.y : null,
    points,
    range: { x: getRange(points.map(({ x }) => x)), y: getRange(points.map(({ y }) => y)) },
  };
};

/** A graph's AnimStates to play alone, in its order: its blend spaces and its additive ones. */
export const listSoloStates = (graph: Pick<AnimGraphDef, 'layers'>): SoloState[] =>
  graph.layers.flatMap((layer) =>
    layer.states.flatMap((state) => {
      const motion = 'phrase' in state.motion ? state.motion.phrase.loop : state.motion;
      const space = getSpace(motion);
      const isAdditive = layer.blend === 'ADDITIVE';
      if (!space && !isAdditive) return [];
      const kinds = [space && (space.y === null ? '1D' : '2D'), isAdditive && 'additive'];
      return {
        key: `${layer.name}/${state.name}`,
        label: `${layer.name} · ${state.name} (${kinds.filter(Boolean).join(', ')})`,
        layer,
        state,
        motion,
        space,
        reference: isAdditive ? state.reference ?? layer.reference ?? 'REST' : null,
      };
    })
  );

/** A clip can't start at its very end */
const LAST_PHASE = 0.9999;

const getFirstSlot = (motion: AnimClipMotionDef) => {
  if ('slot' in motion) return motion.slot;
  return ('blend1D' in motion ? motion.blend1D : motion.blend2D).points[0].slot;
};

/** The base layer holding an additive AnimState's reference pose. The rest pose is no clip's: the
 * caller takes the weight of the one named here away. */
const getReferenceLayer = (
  { layer, motion, reference }: SoloState,
  getDuration: (slot: string) => number
): AnimLayerDef => {
  let slot = getFirstSlot(motion);
  let startPhase = reference === 'END' ? LAST_PHASE : 0;
  if (reference && typeof reference === 'object') {
    ({ slot } = reference);
    const duration = getDuration(slot);
    startPhase = duration > 0 ? Math.min(reference.time / duration, LAST_PHASE) : 0;
  }
  const name = `${layer.name} reference`;
  return {
    name,
    entry: name,
    states: [{ name, motion: { slot }, speed: 0, startPhase, loop: 'ONCE' }],
  };
};

/** The motion with the solo's Facts as its parameters */
const getSoloMotion = (motion: AnimClipMotionDef): AnimClipMotionDef => {
  if ('slot' in motion) return motion;
  if ('blend1D' in motion) return { blend1D: { ...motion.blend1D, x: SOLO_FACTS.X } };
  return { blend2D: { ...motion.blend2D, x: SOLO_FACTS.X, y: SOLO_FACTS.Y } };
};

/** Where the parameters are, and an additive AnimState's weight. */
export type SoloValues = { x: number; y: number; weight: number };

/**
 * The graph that plays one AnimState of another alone, looping: a blend space's as the base layer,
 * an additive one over its reference pose, by its layer's mask at the solo's weight.
 * @param getDuration a slot's clip's length in seconds, for a reference at a time
 */
export const createSoloGraph = (
  graph: AnimGraphDef & { id?: string; name?: string },
  solo: SoloState,
  values: SoloValues,
  getDuration: (slot: string) => number
): AnimGraphDef & { name: string } => {
  const { layer, state } = solo;
  const { name, speed, startPhase, sync, turn, reference } = state;
  const soloState: AnimStateDef = {
    name,
    motion: getSoloMotion(solo.motion),
    loop: 'LOOP',
    ...(speed !== undefined && { speed }),
    ...(startPhase !== undefined && { startPhase }),
    ...(sync !== undefined && { sync }),
    ...(turn !== undefined && { turn }),
    ...(reference !== undefined && { reference }),
  };
  const states = [soloState];
  const number = (value: number) => ({ type: 'NUMBER', default: value }) as const;
  return {
    name: `${graph.name ?? graph.id ?? 'graph'}: ${name} alone`,
    facts: {
      ...graph.facts,
      [SOLO_FACTS.X]: number(values.x),
      [SOLO_FACTS.Y]: number(values.y),
      [SOLO_FACTS.WEIGHT]: number(values.weight),
    },
    ...(graph.vars && { vars: graph.vars }),
    ...(graph.masks && { masks: graph.masks }),
    ...(graph.syncGroups && { syncGroups: graph.syncGroups }),
    layers: solo.reference
      ? [
          getReferenceLayer(solo, getDuration),
          {
            name: layer.name,
            blend: 'ADDITIVE',
            ...(layer.space && { space: layer.space }),
            ...(layer.mask && { mask: layer.mask }),
            ...(layer.reference && { reference: layer.reference }),
            weight: SOLO_FACTS.WEIGHT,
            entry: name,
            states,
          },
        ]
      : [{ name: layer.name, entry: name, states }],
  };
};

/** "its own last frame": the pose an additive AnimState is shown over. */
export const formatReference = (reference: SoloReference) => {
  switch (reference) {
    case 'REST':
      return 'the rest pose';
    case 'START':
      return 'its own first frame';
    case 'END':
      return 'its own last frame';
    default:
      return `${reference.slot} at ${reference.time} s`;
  }
};

/** A blend space's triangles and its weights at a point, as the graph's evaluation has them. */
export type SpaceWeights = {
  /** Three of the points' indices each, none for a 1D space or points on one line */
  triangles: ArrayLike<number>;
  /** The points' weights at a point of the space, the same array each time */
  read: (x: number, y: number) => Float32Array;
};

/** Makes a space's weights, null for one the graph's compile refuses (two points at one place). */
export const createSpaceWeights = ({ points, y }: SoloSpace): SpaceWeights | null => {
  const at = new Float64Array(2);
  const weights = new Float32Array(points.length);
  if (y === null) {
    const space = createBlend1D(points.map((point) => point.x));
    if (typeof space === 'number') return null;
    return {
      triangles: [],
      read: (x) => {
        at[0] = x;
        writeBlend1DWeights(space, at, 0, weights);
        return weights;
      },
    };
  }
  const space = createBlend2D(points.map((point) => [point.x, point.y] as const));
  if (typeof space === 'number') return null;
  return {
    triangles: space.triangles,
    read: (atX, atY) => {
      at[0] = atX;
      at[1] = atY;
      writeBlend2DWeights(space, at, 0, 1, weights);
      return weights;
    },
  };
};
