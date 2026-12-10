import type { ECSWorld } from 'aekasha';
import {
  defineAnimGraph,
  setAnimationFact,
  setAnimationGraphAsync,
  type AnimationClipRef,
} from 'aekasha/animation';
import {
  startEngineBrackets,
  type EngineCharacter,
  type EngineFrame,
} from './animationBenchEngine';
import {
  BENCH_CLIP_NAMES,
  computeBenchFacts,
  createBenchFacts,
  IDLE_CLIP,
  JOG_RING,
  LAYER_CLIP,
  LAYER_TOP_BONE_NAME,
  RING_SIZE,
  WALK_RING,
  type BenchWorkload,
} from './animationBenchWorkload';

// The animation bench's GRAPH path (p384 Phase 3): the workload as an animation graph on the
// ENGINE path's characters, driven by Facts in place of `setClipWeight`. `FULL`: the walk and the
// jog rings as 2D blend spaces (Idle at the centre), a 0.5 s crossfade between them on the
// workload's cycle (`isJog`), and `Pistol_Idle_Loop` on an upper-body layer masked from
// `spine_01` down; `BLEND` the walk space alone; `SINGLE` `Walk_Fwd_Loop` alone, no Facts. Every
// character's AnimStates start at phase 0 (a graph has no start offset), its blend point and its
// crossfades spread by its index as on the other paths. No pose check: the layer is masked and the
// 2D blend triangulated, so the pose isn't the other paths'.

const LIBRARY_ID = 'ualHumanoid';

/** A clip slot per bench clip: its name in `BENCH_CLIP_NAMES` */
const CLIPS: Readonly<Record<string, AnimationClipRef>> = Object.fromEntries(
  BENCH_CLIP_NAMES.map((name) => [name, { importId: LIBRARY_ID, name }])
);

/** A ring's blend space points: its directions at their angles (as the workload's), Idle at the
 * centre */
const ringPoints = (ring: number) => [
  { slot: BENCH_CLIP_NAMES[IDLE_CLIP], at: [0, 0] as const },
  ...Array.from({ length: RING_SIZE }, (_, k) => {
    const angle = (k * Math.PI * 2) / RING_SIZE;
    return {
      slot: BENCH_CLIP_NAMES[ring + k],
      at: [Math.cos(angle), Math.sin(angle)] as const,
    };
  }),
];

const FACTS = { x: { type: 'NUMBER' }, y: { type: 'NUMBER' } } as const;

const GRAPHS: Record<BenchWorkload, Parameters<typeof setAnimationGraphAsync>[1]> = {
  SINGLE: defineAnimGraph({
    facts: {},
    layers: [
      {
        name: 'base',
        entry: 'walk',
        states: [{ name: 'walk', motion: { slot: BENCH_CLIP_NAMES[WALK_RING] } }],
      },
    ],
  }),
  BLEND: defineAnimGraph({
    facts: FACTS,
    layers: [
      {
        name: 'base',
        entry: 'walk',
        states: [
          { name: 'walk', motion: { blend2D: { x: 'x', y: 'y', points: ringPoints(WALK_RING) } } },
        ],
      },
    ],
  }),
  FULL: defineAnimGraph({
    facts: { ...FACTS, isJog: { type: 'BOOL' } },
    masks: { upper: [{ bone: LAYER_TOP_BONE_NAME, weight: 1 }] },
    layers: [
      {
        name: 'base',
        entry: 'walk',
        states: [
          { name: 'walk', motion: { blend2D: { x: 'x', y: 'y', points: ringPoints(WALK_RING) } } },
          { name: 'jog', motion: { blend2D: { x: 'x', y: 'y', points: ringPoints(JOG_RING) } } },
        ],
        transitions: [
          { from: 'walk', to: 'jog', when: 'isJog', duration: 0.5 },
          { from: 'jog', to: 'walk', when: '!isJog', duration: 0.5 },
        ],
      },
      {
        name: 'upper',
        mask: 'upper',
        entry: 'aim',
        states: [{ name: 'aim', motion: { slot: BENCH_CLIP_NAMES[LAYER_CLIP] } }],
      },
    ],
  }),
};

/**
 * Puts every character on the workload's graph.
 * @returns whether each took it (a refusal is warned by the engine)
 */
export const attachBenchGraphsAsync = async (
  characters: EngineCharacter[],
  workload: BenchWorkload,
  world: ECSWorld
) => {
  const attached = await Promise.all(
    characters.map(({ entityId }) =>
      setAnimationGraphAsync(entityId, GRAPHS[workload], { clips: CLIPS, world })
    )
  );
  return attached.every(Boolean);
};

/**
 * Starts the frame's Facts (`setAnimationFact`) in the engine path's brackets.
 * @returns the remover of its systems
 */
export const startGraphAnimating = (
  world: ECSWorld,
  characters: EngineCharacter[],
  workload: BenchWorkload,
  frame: EngineFrame
) => {
  const facts = createBenchFacts();
  return startEngineBrackets(world, frame, (clock) => {
    if (workload === 'SINGLE') return;
    facts.time = clock[0];
    for (let i = 0; i < characters.length; i++) {
      const { index, entityId } = characters[i];
      computeBenchFacts(index, facts);
      setAnimationFact(entityId, 'x', facts.x, world);
      setAnimationFact(entityId, 'y', facts.y, world);
      if (workload === 'FULL') setAnimationFact(entityId, 'isJog', facts.isJog, world);
    }
  });
};
