import * as THREE from 'three/webgpu';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { DEFAULT_ECS_WORLD_ID, ECSWorld } from '../../../kernel/ecs/ECS';
import type { CharacterObject } from '../../character/CharacterTypes';
import { animationSystem, getAnimationInstances, setAnimationRuntime } from '../AnimationSystem';
import { PRESENTATION, type AnimationData } from '../AnimationTypes';
import {
  defineAnimGraph,
  defineClipSet,
  getAnimFootLock,
  setAnimationFact,
  setAnimationGraphAsync,
} from './AnimGraphApi';
import { MODIFIER_VALUE } from './AnimGraphSeam';
import type { AnimFootIkDef, AnimFootLockDef, ClipContact } from './AnimGraphTypes';
import {
  createGraphTestInstance,
  graphTestRuntime,
  HUMANOID,
  HUMANOID_ROLES,
} from './AnimGraphTestRig';
import { clearClipSetMetadata } from './ClipSets';

// p385 L33, L34: the foot modifiers on the test humanoid (its `walk` a held stride, its `sink` the
// same 0.2 m down), through the animation system as a game runs them; `FOOT_IK` on a stub
// character whose floor ray the tests set.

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
  clearClipSetMetadata();
  ({ id: entityId, instance: data, root } = createGraphTestInstance(world, undefined, 'humanoid'));
  warn.mockClear();
});

afterEach(() => {
  world.deleteEntity(entityId);
  getAnimationInstances(world).entityIds.length = 0;
  getAnimationInstances(world).data.length = 0;
});

/** A bone's matrix in the root's space */
const matrixOf = (bone: number) => new THREE.Matrix4().fromArray(data.worldMatrices, bone * 16);
const positionOf = (bone: number) => new THREE.Vector3().setFromMatrixPosition(matrixOf(bone));
const rotationOf = (bone: number) => new THREE.Quaternion().setFromRotationMatrix(matrixOf(bone));
const values = (m: number) => data.graph!.modifiers[m].values;
/** A bone's place in the world: the root's world matrix × the presentation × its own */
const worldOf = (bone: number) => {
  root.updateMatrixWorld();
  const p = data.presentation?.values;
  const presentation = p
    ? new THREE.Matrix4().compose(
        new THREE.Vector3(
          p[PRESENTATION.X] + p[PRESENTATION.DRIFT_X],
          p[PRESENTATION.Y] + p[PRESENTATION.DRIFT_Y],
          p[PRESENTATION.Z] + p[PRESENTATION.DRIFT_Z]
        ),
        new THREE.Quaternion().setFromAxisAngle(
          new THREE.Vector3(0, 1, 0),
          p[PRESENTATION.YAW] + p[PRESENTATION.DRIFT_YAW]
        ),
        new THREE.Vector3().setScalar(p[PRESENTATION.SCALE])
      )
    : new THREE.Matrix4();
  return positionOf(bone).applyMatrix4(presentation).applyMatrix4(root.matrixWorld);
};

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
    // The entry's reader: each foot's lock weight
    expect(getAnimFootLock(entityId, 'LEFT')).toBe(1);
    expect(getAnimFootLock(entityId, 'RIGHT')).toBe(0);
    expect(worldOf(HUMANOID.footL).distanceTo(footL)).toBeCloseTo(0, 4);
    const poseR = footR.clone().setZ(footR.z + 0.1);
    expect(worldOf(HUMANOID.footR).distanceTo(poseR)).toBeCloseTo(0, 4);
    // At 0.55 s the left's is over: two thirds of the blend back in 0.1 s
    frame(0.15);
    expect(foot(0).lock).toBe(1);
    frame(0.1);
    expect(foot(0).share).toBe(0);
    expect(foot(0).lock).toBeCloseTo(1 / 3, 5);
    expect(getAnimFootLock(entityId, 'LEFT')).toBeCloseTo(1 / 3, 5);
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
    // One spread by the interpolation over a 144 Hz page's frames: 0.35 m a frame, 50 m/s
    frame(0.05, 0.05);
    expect(foot(0).stretch).toBeCloseTo(0.05, 4);
    frame(1 / 144, 0.35);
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
    const striding = defineAnimGraph({
      facts: {},
      layers: [
        { name: 'base', entry: 'walk', states: [{ name: 'walk', motion: { slot: 'walk' } }] },
      ],
      modifiers: [{ type: 'STRIDE_WARP' }],
    });
    expect(
      await setAnimationGraphAsync(entityId, striding, {
        clipSets: {
          base: defineClipSet({ clips: { walk: { clip: 'walk', contacts: CONTACTS } } }),
        },
        roles: HUMANOID_ROLES,
      })
    ).toBe(true);
    expect(data.graph!.layers[0].playbacks[0][0].contacts).toBeNull();
    expect(getAnimFootLock(entityId, 'LEFT')).toBeUndefined();
  });
});

describe('FOOT_IK', () => {
  const { FOOT_SHARE, FOOT_LIFT, FOOT_TILT, FOOT_SIDE, IK_DROP } = MODIFIER_VALUE;
  /** The stub character's floor ray and state: the root at 0.8 m, its visual's ground at 0 */
  const floorRay = {
    resolvedAtStep: 0,
    isHit: true,
    distance: 0.8,
    maxDistance: 2,
    point: { x: 0, y: 0, z: 0 },
  };
  const state = {
    isGrounded: true,
    groundNormal: { x: 0, y: 1, z: 0 },
    relVelocity: { x: 0, y: 0, z: 0 },
    charRotation: 0,
  };
  /** The floor: through (0, `height`, 0), rising `degrees` along +x (the visual's forward) */
  const setFloor = (height: number, degrees = 0) => {
    const angle = (degrees * Math.PI) / 180;
    floorRay.point = { x: 0, y: height, z: 0 };
    floorRay.distance = 0.8 - height;
    state.groundNormal = { x: -Math.sin(angle), y: Math.cos(angle), z: 0 };
  };
  /** The floor's height under a point */
  const groundAt = (x: number, z: number) => {
    const { x: nx, y: ny, z: nz } = state.groundNormal;
    return floorRay.point.y - (nx * (x - floorRay.point.x) + nz * (z - floorRay.point.z)) / ny;
  };
  /** `walk` or `sink` by the Fact `sink`, the left foot down throughout, at the Fact `ik`'s weight */
  const graph = (ik: Partial<AnimFootIkDef> = {}) =>
    defineAnimGraph({
      facts: { ik: { type: 'NUMBER', default: 1 }, sink: { type: 'BOOL' } },
      layers: [
        {
          name: 'base',
          entry: 'walk',
          states: [
            { name: 'walk', motion: { slot: 'walk' } },
            { name: 'sink', motion: { slot: 'sink' } },
          ],
          transitions: [
            { from: 'walk', to: 'sink', when: 'sink', duration: 0 },
            { from: 'sink', to: 'walk', when: '!sink', duration: 0 },
          ],
        },
      ],
      modifiers: [{ type: 'FOOT_IK', weight: 'ik', ...ik }],
    });
  const attachIk = async (ik: Partial<AnimFootIkDef> = {}) => {
    const character = {
      id: 'hero',
      controller: {
        kind: 'DYNAMIC_CHARACTER',
        tick: () => {},
        state,
        probes: { floorRay },
        config: { values: { height: 1.6, radius: 0.5 } },
      },
    } as unknown as CharacterObject;
    const contacts = [{ foot: 'LEFT_FOOT', start: 0, end: 1 }];
    return setAnimationGraphAsync(entityId, graph(ik), {
      clipSets: {
        base: defineClipSet({ clips: { walk: { clip: 'walk', contacts }, sink: 'sink' } }),
      },
      roles: HUMANOID_ROLES,
      character,
    });
  };
  /** A settled frame (the drop at once) */
  const settle = () => {
    data.graph!.needsSettle = true;
    animationSystem(world, 0.05);
  };
  const foot = (side: number) => {
    const v = values(0);
    const o = side * FOOT_SIDE;
    return { share: v[FOOT_SHARE + o], lift: v[FOOT_LIFT + o], tilt: v[FOOT_TILT + o] };
  };

  beforeEach(() => {
    root.position.set(0, 0.8, 0);
    floorRay.isHit = true;
    setFloor(0);
  });

  test("on the visual's ground the feet stay; a floor 10 cm up lifts them, their x and z kept", async () => {
    expect(await attachIk()).toBe(true);
    settle();
    expect(foot(0).lift).toBeCloseTo(0, 6);
    expect(foot(1).lift).toBeCloseTo(0, 6);
    expect(values(0)[IK_DROP]).toBe(0);
    const before = [worldOf(HUMANOID.footL), worldOf(HUMANOID.footR)];
    setFloor(0.1);
    settle();
    [HUMANOID.footL, HUMANOID.footR].forEach((bone, side) => {
      const after = worldOf(bone);
      expect(after.y - before[side].y).toBeCloseTo(0.1, 4);
      expect(after.x).toBeCloseTo(before[side].x, 4);
      expect(after.z).toBeCloseTo(before[side].z, 4);
    });
  });

  test('on a 25° slope: each foot over the floor under it, the pelvis lowered, the planted foot tilted', async () => {
    expect(await attachIk()).toBe(true);
    settle();
    // The pose's feet over the visual's ground, and their rotations
    const heights = [positionOf(HUMANOID.footL).y, positionOf(HUMANOID.footR).y];
    const rotations = [rotationOf(HUMANOID.footL), rotationOf(HUMANOID.footR)];
    setFloor(0, 25);
    settle();
    [HUMANOID.footL, HUMANOID.footR].forEach((bone, side) => {
      const at = worldOf(bone);
      expect(at.y).toBeCloseTo(groundAt(at.x, at.z) + heights[side], 3);
    });
    // The rear foot (the right, behind) needs the pelvis lower: within maxDrop
    const drop = values(0)[IK_DROP];
    expect(drop).toBeGreaterThan(0.05);
    expect(drop).toBeLessThanOrEqual(0.25);
    expect(positionOf(HUMANOID.hips).y).toBeCloseTo(1 - drop, 5);
    // The left foot (planted) turned 25° toward the floor, the right (in the air) not
    expect(foot(0).share).toBe(1);
    expect((foot(0).tilt * 180) / Math.PI).toBeCloseTo(25, 3);
    expect((rotationOf(HUMANOID.footL).angleTo(rotations[0]) * 180) / Math.PI).toBeCloseTo(25, 2);
    expect(foot(1).tilt).toBe(0);
    expect(rotationOf(HUMANOID.footR).angleTo(rotations[1])).toBeCloseTo(0, 3);
  });

  test('never under the floor: a pose sinking the feet has them lifted to their rest height', async () => {
    expect(await attachIk()).toBe(true);
    setAnimationFact(entityId, 'sink', true);
    settle();
    // The test humanoid's feet rest 5 cm over its ground
    expect(worldOf(HUMANOID.footL).y).toBeCloseTo(0.05, 4);
    expect(worldOf(HUMANOID.footR).y).toBeCloseTo(0.05, 4);
    expect(foot(0).lift).toBeGreaterThan(0.14);
    // At half the weight, half the lift
    const lift = foot(0).lift;
    setAnimationFact(entityId, 'ik', 0.5);
    settle();
    expect(foot(0).lift).toBeCloseTo(lift / 2, 5);
  });

  test('the drop eases to where the legs need it; no floor, no lift; weight 0, nothing', async () => {
    expect(await attachIk({ dropHalfLife: 0.08 })).toBe(true);
    setFloor(0, 25);
    settle();
    const drop = values(0)[IK_DROP];
    setFloor(0);
    settle();
    expect(values(0)[IK_DROP]).toBe(0);
    // An edge: half the way in its half-life
    setFloor(0, 25);
    animationSystem(world, 0.08);
    expect(values(0)[IK_DROP]).toBeCloseTo(drop / 2, 4);
    // The ray misses: the feet the pose's, the drop easing back
    floorRay.isHit = false;
    animationSystem(world, 0.08);
    expect(foot(0).lift).toBeNaN();
    expect(values(0)[IK_DROP]).toBeCloseTo(drop / 4, 4);
    const footL = positionOf(HUMANOID.footL);
    settle();
    expect(values(0)[IK_DROP]).toBe(0);
    expect(positionOf(HUMANOID.footL).distanceTo(footL)).toBeCloseTo(0, 4);
    // Weight 0: skipped
    floorRay.isHit = true;
    setAnimationFact(entityId, 'ik', 0);
    settle();
    expect(values(0)[MODIFIER_VALUE.WEIGHT]).toBe(0);
    expect(positionOf(HUMANOID.hips).y).toBeCloseTo(1, 6);
  });
});
