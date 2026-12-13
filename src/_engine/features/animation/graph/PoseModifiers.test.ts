import * as THREE from 'three/webgpu';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { DEFAULT_ECS_WORLD_ID, ECSWorld } from '../../../kernel/ecs/ECS';
import { animationSystem, getAnimationInstances, setAnimationRuntime } from '../AnimationSystem';
import { PRESENTATION, type AnimationData } from '../AnimationTypes';
import {
  defineAnimGraph,
  defineClipSet,
  setAnimationFact,
  setAnimationGraphAsync,
} from './AnimGraphApi';
import { DRIFT, MODIFIER_VALUE } from './AnimGraphSeam';
import type { AnimFootLockDef, AnimModifierDef, ClipContact } from './AnimGraphTypes';
import { clearClipSetMetadata } from './ClipSets';
import {
  createGraphTestInstance,
  graphTestRuntime,
  HUMANOID,
  HUMANOID_ROLES,
} from './AnimGraphTestRig';

// p385 L12: the pose modifiers on the test humanoid (its `walk` a held stride, 1 m/s forward),
// through the animation system as a game runs them.

const warn = vi.hoisted(() => vi.fn());
vi.mock(import('../../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lwarn: warn,
}));

const world = new ECSWorld({ id: DEFAULT_ECS_WORLD_ID, maxEntities: 8 });
let entityId = -1;
let data: AnimationData;
let root: THREE.Group;

beforeEach(() => {
  setAnimationRuntime(graphTestRuntime);
  ({ id: entityId, instance: data, root } = createGraphTestInstance(world, undefined, 'humanoid'));
  warn.mockClear();
});

afterEach(() => {
  world.deleteEntity(entityId);
  getAnimationInstances(world).entityIds.length = 0;
  getAnimationInstances(world).data.length = 0;
});

/** One AnimState walking, matched to `speed` at a rate of 1 (all the rest is stride), with
 * `modifiers`, each at the Fact `warp`'s weight */
const walking = (modifiers: readonly AnimModifierDef[]) =>
  defineAnimGraph({
    facts: {
      speed: { type: 'NUMBER' },
      left: { type: 'NUMBER' },
      forward: { type: 'NUMBER' },
      warp: { type: 'NUMBER', default: 1 },
    },
    layers: [
      {
        name: 'base',
        entry: 'walk',
        states: [
          { name: 'walk', motion: { slot: 'walk' }, match: { speed: 'speed', clamp: [1, 1] } },
        ],
      },
    ],
    modifiers: modifiers.map((modifier) => ({ ...modifier, weight: 'warp' })),
  });

const STRIDE: AnimModifierDef = { type: 'STRIDE_WARP' };
const ORIENT: AnimModifierDef = {
  type: 'ORIENTATION_WARP',
  direction: { left: 'left', forward: 'forward' },
};

const attach = async (modifiers: readonly AnimModifierDef[]) =>
  setAnimationGraphAsync(entityId, walking(modifiers), {
    clips: { walk: 'walk' },
    roles: HUMANOID_ROLES,
  });

/** The Facts set and a frame of 0.25 s run (after a settle) */
const pose = (facts: Record<string, number>) => {
  for (const [name, value] of Object.entries(facts)) setAnimationFact(entityId, name, value);
  data.graph!.needsSettle = true;
  animationSystem(world, 0.25);
  animationSystem(world, 0.25);
};

/** A bone's matrix in the root's space */
const matrixOf = (bone: number) => new THREE.Matrix4().fromArray(data.worldMatrices, bone * 16);
const positionOf = (bone: number) => new THREE.Vector3().setFromMatrixPosition(matrixOf(bone));
const rotationOf = (bone: number) => new THREE.Quaternion().setFromRotationMatrix(matrixOf(bone));
/** A bone's forward (+z) in the root's space, on the ground plane, as a yaw (degrees, left +) */
const yawOf = (bone: number) => {
  const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(rotationOf(bone));
  return (Math.atan2(forward.x, forward.z) * 180) / Math.PI;
};
const values = (m: number) => data.graph!.modifiers[m].values;

describe('STRIDE_WARP', () => {
  test("scales each foot's stride about the hips, keeps its height and rotation, lowers the pelvis", async () => {
    expect(await attach([STRIDE])).toBe(true);
    pose({ speed: 1, warp: 1 });
    const footL = positionOf(HUMANOID.footL);
    const footR = positionOf(HUMANOID.footR);
    const footRotation = rotationOf(HUMANOID.footR);
    expect(values(0)[MODIFIER_VALUE.STRIDE]).toBe(1);

    // 1.4 m/s at a rate of 1: a stride 1.4 times as long
    pose({ speed: 1.4 });
    expect(values(0)[MODIFIER_VALUE.STRIDE]).toBeCloseTo(1.4);
    const hips = positionOf(HUMANOID.hips);
    for (const [foot, before] of [
      [HUMANOID.footL, footL],
      [HUMANOID.footR, footR],
    ] as const) {
      const after = positionOf(foot);
      expect(after.x).toBeCloseTo(before.x, 5);
      expect(after.y).toBeCloseTo(before.y, 5);
      expect(after.z - hips.z).toBeCloseTo(before.z * 1.4, 5);
    }
    expect(rotationOf(HUMANOID.footR).angleTo(footRotation)).toBeCloseTo(0, 3);
    // The right leg's longer stride is past its reach: the pelvis lowers for it
    const drop = values(0)[MODIFIER_VALUE.PELVIS_DROP];
    expect(drop).toBeGreaterThan(0.1);
    expect(hips.y).toBeCloseTo(1 - drop, 5);
  });

  test("past its clamp, the rate leaves the match's; at weight 0 it does nothing", async () => {
    expect(await attach([STRIDE])).toBe(true);
    // 3 m/s: the stride's 1.5, the rate 2
    pose({ speed: 3 });
    const base = data.graph!.layers[0];
    expect(base.strideRatios[0]).toBeCloseTo(1.5);
    expect(base.stateRates[0]).toBeCloseTo(2);
    expect(base.activePhases[0]).toBeCloseTo(0.5);
    const footL = positionOf(HUMANOID.footL);

    pose({ speed: 3, warp: 0 });
    expect(base.stateRates[0]).toBe(1);
    expect(base.strideRatios[0]).toBeCloseTo(3);
    expect(values(0)[MODIFIER_VALUE.WEIGHT]).toBe(0);
    expect(positionOf(HUMANOID.footL).z).toBeLessThan(footL.z);

    // Half the weight: half the stride's change
    pose({ speed: 1.4, warp: 0.5 });
    expect(values(0)[MODIFIER_VALUE.STRIDE]).toBeCloseTo(1.2);
  });
});

describe('ORIENTATION_WARP', () => {
  test('turns the hips toward the move, the spine back in steps, the chest keeps the facing', async () => {
    expect(await attach([ORIENT])).toBe(true);
    pose({ speed: 1, left: 1, forward: 1 });
    expect(values(0)[MODIFIER_VALUE.MOVE_YAW]).toBeCloseTo(Math.PI / 4);
    expect(values(0)[MODIFIER_VALUE.CLIPS_YAW]).toBeCloseTo(0);
    expect(yawOf(HUMANOID.hips)).toBeCloseTo(45, 4);
    expect(yawOf(HUMANOID.footL)).toBeCloseTo(45, 4);
    expect(yawOf(HUMANOID.spine1)).toBeCloseTo(30, 4);
    expect(yawOf(HUMANOID.spine2)).toBeCloseTo(15, 4);
    expect(yawOf(HUMANOID.chest)).toBeCloseTo(0, 4);
    expect(rotationOf(HUMANOID.chest).angleTo(new THREE.Quaternion())).toBeCloseTo(0, 3);

    // Straight left: past its largest turn (45°)
    pose({ left: 1, forward: 0 });
    expect(yawOf(HUMANOID.hips)).toBeCloseTo(45, 4);
    // To the right, at half the weight
    pose({ left: -1, forward: 3 ** 0.5, warp: 0.5 });
    expect(yawOf(HUMANOID.hips)).toBeCloseTo(-15, 4);
    // No move: no turn
    pose({ left: 0, forward: 0, warp: 1 });
    expect(values(0)[MODIFIER_VALUE.YAW]).toBe(0);
    expect(values(0)[MODIFIER_VALUE.MOVE_YAW]).toBeNaN();
    expect(yawOf(HUMANOID.hips)).toBeCloseTo(0, 5);
  });

  test("leaves out a CLIP AnimState's turning clip: its travel turns with it", async () => {
    const sidestepping = (yaw: 'BODY' | 'CLIP') =>
      defineAnimGraph({
        facts: { left: { type: 'NUMBER' }, forward: { type: 'NUMBER' } },
        layers: [
          {
            name: 'base',
            entry: 'step',
            states: [{ name: 'step', motion: { slot: 'sidestep' }, yaw }],
          },
        ],
        modifiers: [ORIENT],
      });
    const attachStep = async (yaw: 'BODY' | 'CLIP') =>
      setAnimationGraphAsync(entityId, sidestepping(yaw), {
        clips: { sidestep: 'sidestep' },
        roles: HUMANOID_ROLES,
      });
    // Moving forward: against its clip's travel (left), the hips turned its largest, right
    expect(await attachStep('BODY')).toBe(true);
    pose({ left: 0, forward: 1 });
    expect(values(0)[MODIFIER_VALUE.CLIPS_YAW]).toBeCloseTo(Math.PI / 2);
    expect(values(0)[MODIFIER_VALUE.YAW]).toBeCloseTo(-Math.PI / 4);
    // Its turn the drift's: no travelling clip, no turn
    expect(await attachStep('CLIP')).toBe(true);
    pose({ left: 0, forward: 1 });
    expect(values(0)[MODIFIER_VALUE.MOVE_YAW]).toBeNaN();
    expect(values(0)[MODIFIER_VALUE.YAW]).toBe(0);
  });

  test("takes the move from the visual's facing: the drift out of the body's", async () => {
    const holding = defineAnimGraph({
      facts: { left: { type: 'NUMBER' }, forward: { type: 'NUMBER' } },
      drift: { maxYaw: 90 },
      layers: [
        {
          name: 'base',
          entry: 'walk',
          states: [{ name: 'walk', motion: { slot: 'walk' }, yaw: 'HOLD' }],
        },
      ],
      modifiers: [ORIENT],
    });
    expect(
      await setAnimationGraphAsync(entityId, holding, {
        clips: { walk: 'walk' },
        roles: HUMANOID_ROLES,
      })
    ).toBe(true);
    pose({ left: 0, forward: 1 });
    expect(values(0)[MODIFIER_VALUE.YAW]).toBeCloseTo(0);
    // The body (the root) turns 30° right; the visual holds its yaw, 30° left of it
    root.rotation.y = -Math.PI / 6;
    animationSystem(world, 0.25);
    expect(data.graph!.drift[DRIFT.YAW]).toBeCloseTo(Math.PI / 6);
    // Straight ahead of the body is 30° right of the visual
    expect(values(0)[MODIFIER_VALUE.MOVE_YAW]).toBeCloseTo(-Math.PI / 6);
    expect(yawOf(HUMANOID.hips)).toBeCloseTo(-30, 4);
  });

  test('with a STRIDE_WARP, either order strides along the turned legs', async () => {
    const feet = async (modifiers: readonly AnimModifierDef[]) => {
      expect(await attach(modifiers)).toBe(true);
      pose({ speed: 1.4, left: 1, forward: 1, warp: 1 });
      return [positionOf(HUMANOID.footL), positionOf(HUMANOID.footR)];
    };
    const strideFirst = await feet([STRIDE, ORIENT]);
    const turnFirst = await feet([ORIENT, STRIDE]);
    strideFirst.forEach((foot, i) => expect(foot.distanceTo(turnFirst[i])).toBeCloseTo(0, 5));
    // The left foot 1.4 times its stride ahead, along the move (45° left)
    const hips = positionOf(HUMANOID.hips);
    const along = new THREE.Vector3(Math.SQRT1_2, 0, Math.SQRT1_2);
    const ahead = strideFirst[0].clone().sub(hips).dot(along);
    expect(ahead).toBeGreaterThan(0.3);
  });
});

describe('FOOT_LOCK', () => {
  const { FOOT_SHARE, FOOT_LOCK, FOOT_STRETCH, FOOT_SIDE, LOCK_DROP } = MODIFIER_VALUE;
  /** A foot's planted share, lock weight and stretch (0 the left, 1 the right) */
  const foot = (side: number) => {
    const v = values(0);
    const o = side * FOOT_SIDE;
    return { share: v[FOOT_SHARE + o], lock: v[FOOT_LOCK + o], stretch: v[FOOT_STRETCH + o] };
  };
  /** The left foot down for the clip's first half (by role), the right (by bone name) from 0.7 s
   * across the loop's end to 0.2 s */
  const CONTACTS: ClipContact[] = [
    { foot: 'LEFT_FOOT', start: 0, end: 0.5 },
    { foot: 'footR', start: 0.7, end: 0.2 },
  ];
  const locking = (lock: Partial<AnimFootLockDef> = {}, motion: 'walk' | 'blend' = 'walk') =>
    defineAnimGraph({
      facts: { warp: { type: 'NUMBER', default: 1 }, x: { type: 'NUMBER' } },
      layers: [
        {
          name: 'base',
          entry: 'walk',
          states: [
            {
              name: 'walk',
              motion:
                motion === 'walk'
                  ? { slot: 'walk' }
                  : {
                      blend1D: {
                        x: 'x',
                        points: [
                          { slot: 'walk', at: 0 },
                          { slot: 'sidestep', at: 1 },
                        ],
                      },
                    },
            },
          ],
        },
      ],
      modifiers: [{ type: 'FOOT_LOCK', weight: 'warp', ...lock }],
    });
  const attachLock = async (
    graph = locking(),
    contacts: readonly ClipContact[] = CONTACTS,
    extra: { mount?: Parameters<typeof setAnimationGraphAsync>[2]['mount'] } = {}
  ) =>
    setAnimationGraphAsync(entityId, graph, {
      clipSets: {
        base: defineClipSet({
          clips: { walk: { clip: 'walk', contacts }, sidestep: 'sidestep' },
        }),
      },
      roles: HUMANOID_ROLES,
      ...extra,
    });
  /** A bone's place in the world: the root's world matrix × the presentation × its own */
  const worldOf = (bone: number) => {
    root.updateMatrixWorld();
    const p = data.presentation?.values;
    const presentation = p
      ? new THREE.Matrix4().compose(
          new THREE.Vector3(p[PRESENTATION.X], p[PRESENTATION.Y], p[PRESENTATION.Z]),
          new THREE.Quaternion().setFromAxisAngle(
            new THREE.Vector3(0, 1, 0),
            p[PRESENTATION.YAW] + p[PRESENTATION.DRIFT_YAW]
          ),
          new THREE.Vector3().setScalar(p[PRESENTATION.SCALE])
        )
      : new THREE.Matrix4();
    return positionOf(bone).applyMatrix4(presentation).applyMatrix4(root.matrixWorld);
  };
  /** A frame of `dt` seconds, the root moved `dz` forward first */
  const frame = (dt: number, dz = 0) => {
    root.position.z += dz;
    animationSystem(world, dt);
  };

  beforeEach(() => {
    clearClipSetMetadata();
    root.position.set(0, 0, 0);
    root.rotation.set(0, 0, 0);
  });

  test('holds a planted foot in the world while the root moves; lets go as the clip lifts it, blending back', async () => {
    expect(await attachLock(locking({ blendTime: 0.15 }))).toBe(true);
    frame(0);
    // At 0 s both feet are down: held where the pose had them
    expect(foot(0)).toEqual({ share: 1, lock: 1, stretch: 0 });
    expect(foot(1).lock).toBe(1);
    const footL = worldOf(HUMANOID.footL);
    const footR = worldOf(HUMANOID.footR);
    const footRotation = rotationOf(HUMANOID.footL);

    // The body 5 cm on: both feet stay, the legs bent to them, the feet's rotations kept
    frame(0.1, 0.05);
    expect(worldOf(HUMANOID.footL).distanceTo(footL)).toBeCloseTo(0, 4);
    expect(worldOf(HUMANOID.footR).distanceTo(footR)).toBeCloseTo(0, 4);
    expect(foot(0).stretch).toBeCloseTo(0.05, 4);
    expect(rotationOf(HUMANOID.footL).angleTo(footRotation)).toBeCloseTo(0, 3);

    // At 0.3 s the right foot's contact is over: it lets go, back on the pose over 0.15 s
    frame(0.2, 0.05);
    expect(foot(1).share).toBe(0);
    expect(foot(1).lock).toBe(0);
    expect(worldOf(HUMANOID.footL).distanceTo(footL)).toBeCloseTo(0, 4);
    const poseR = footR.clone().setZ(footR.z + 0.1);
    expect(worldOf(HUMANOID.footR).distanceTo(poseR)).toBeCloseTo(0, 4);
    // At 0.55 s the left's is over: two thirds of the blend back in 0.1 s
    frame(0.15);
    expect(foot(0).lock).toBe(1);
    frame(0.1);
    expect(foot(0).share).toBe(0);
    expect(foot(0).lock).toBeCloseTo(1 / 3, 5);
  });

  test('lets go past maxDistance and waits for the clip to lift the foot before it locks again', async () => {
    expect(await attachLock(locking({ maxDistance: 0.3, blendTime: 0.15 }))).toBe(true);
    frame(0);
    const footL = worldOf(HUMANOID.footL);
    frame(0.1, 0.25);
    expect(foot(0).lock).toBe(1);
    expect(worldOf(HUMANOID.footL).distanceTo(footL)).toBeCloseTo(0, 4);
    // 35 cm from its lock: let go, a third of the way back after 0.05 s
    frame(0.05, 0.1);
    expect(foot(0).share).toBe(1);
    expect(foot(0).lock).toBeCloseTo(2 / 3, 5);
    expect(foot(0).stretch).toBe(0);
    // Still down in the clip, it doesn't lock again
    frame(0.2);
    expect(foot(0)).toEqual({ share: 1, lock: 0, stretch: 0 });
    // Lifted (0.5-1 s), then down again at the loop's start: locked where the pose has it
    frame(0.3);
    expect(foot(0).share).toBe(0);
    frame(0.4);
    expect(foot(0)).toEqual({ share: 1, lock: 1, stretch: 0 });
  });

  test('a held leg out of reach lowers the pelvis; the free leg keeps its foot', async () => {
    // The right foot down throughout, the left never
    const contacts = [{ foot: 'RIGHT_FOOT', start: 0, end: 1 }];
    expect(await attachLock(locking(), contacts)).toBe(true);
    frame(0);
    const footR = worldOf(HUMANOID.footR);
    frame(0.1, 0.1);
    // The right foot, behind, held 10 cm farther back: past the leg's reach
    expect(values(0)[LOCK_DROP]).toBeGreaterThan(0.03);
    expect(positionOf(HUMANOID.hips).y).toBeCloseTo(1 - values(0)[LOCK_DROP], 5);
    expect(worldOf(HUMANOID.footR).distanceTo(footR)).toBeCloseTo(0, 4);
    // The left foot where its pose has it, in the root's space
    const free = positionOf(HUMANOID.footL);
    expect(foot(0).lock).toBe(0);
    setAnimationFact(entityId, 'warp', 0);
    frame(0);
    expect(positionOf(HUMANOID.footL).distanceTo(free)).toBeCloseTo(0, 4);
  });

  test("works in the visual's world: the mount, a turned root; a teleport, a settle and weight 0 drop the locks", async () => {
    const mount = { offset: { x: 0, y: -0.5, z: 0.1 }, yaw: Math.PI / 2, scale: 0.9 };
    expect(await attachLock(locking(), CONTACTS, { mount })).toBe(true);
    root.position.set(3, 1, -2);
    frame(0);
    const footL = worldOf(HUMANOID.footL);
    // The root turned 20° and moved 5 cm: the foot stays in the world
    root.rotation.y = (20 * Math.PI) / 180;
    frame(0.05, 0.05);
    expect(worldOf(HUMANOID.footL).distanceTo(footL)).toBeCloseTo(0, 4);
    expect(foot(0).stretch).toBeGreaterThan(0.02);
    // A teleport (2 m): the locks start again where the pose has the feet
    frame(0.05, 2);
    expect(foot(0)).toEqual({ share: 1, lock: 1, stretch: 0 });
    // Weight 0: dropped, and nothing done
    setAnimationFact(entityId, 'warp', 0);
    frame(0.05, 0.05);
    expect(foot(0)).toEqual({ share: 0, lock: 0, stretch: 0 });
    expect(data.graph!.modifiers[0].state!.every((value) => value === 0)).toBe(true);
    // Back at 1, then a settle: locked afresh
    setAnimationFact(entityId, 'warp', 1);
    frame(0.05, 0.05);
    frame(0.05, 0.05);
    expect(foot(0).stretch).toBeCloseTo(0.05, 4);
    data.graph!.needsSettle = true;
    frame(0.05, 0.05);
    expect(foot(0).stretch).toBe(0);
  });

  test("a blend's planted share is its clips' with contacts; under 0.5 nothing locks", async () => {
    expect(await attachLock(locking({}, 'blend'))).toBe(true);
    setAnimationFact(entityId, 'x', 0.6);
    frame(0);
    expect(foot(0).share).toBeCloseTo(0.4, 5);
    expect(foot(0).lock).toBe(0);
    setAnimationFact(entityId, 'x', 0.4);
    frame(0.05);
    expect(foot(0).share).toBeCloseTo(0.6, 5);
    expect(foot(0).lock).toBe(1);
  });

  test("a contact's foot is a bone or a role (else warned); a graph without a FOOT_LOCK reads none", async () => {
    expect(await attachLock(locking(), [...CONTACTS, { foot: 'TOES', start: 0, end: 1 }])).toBe(
      true
    );
    const playback = data.graph!.layers[0].playbacks[0][0];
    expect(playback.contacts!.bones).toEqual(Int16Array.of(HUMANOID.footL, HUMANOID.footR, -1));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('a contact of the foot "TOES"'));
    clearClipSetMetadata();
    expect(await attach([STRIDE])).toBe(true);
    expect(data.graph!.layers[0].playbacks[0][0].contacts).toBeNull();
  });
});

describe('the attach', () => {
  test('a rig without a role refuses the graph, warned', async () => {
    const { LEFT_FOOT, ...withoutFoot } = HUMANOID_ROLES;
    expect(LEFT_FOOT).toBe('footL');
    const graph = walking([STRIDE, ORIENT]);
    expect(
      await setAnimationGraphAsync(entityId, graph, { clips: { walk: 'walk' }, roles: withoutFoot })
    ).toBe(false);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('modifiers[0] (STRIDE_WARP) needs the bone role(s) LEFT_FOOT')
    );
    // Without SPINE_2 and SPINE_3 the one spine bone turns back alone
    const { SPINE_2, SPINE_3, ...oneSpine } = HUMANOID_ROLES;
    expect([SPINE_2, SPINE_3]).toEqual(['spine2', 'chest']);
    expect(
      await setAnimationGraphAsync(entityId, walking([ORIENT]), {
        clips: { walk: 'walk' },
        roles: oneSpine,
      })
    ).toBe(true);
    pose({ speed: 1, left: 1, forward: 1 });
    expect(yawOf(HUMANOID.spine1)).toBeCloseTo(0, 4);
    expect(data.graph!.modifiers[0].bones).toEqual(
      Int16Array.of(HUMANOID.hips, HUMANOID.spine1, -1, -1)
    );
  });
});
