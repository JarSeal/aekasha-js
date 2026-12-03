import * as THREE from 'three/webgpu';
import { createGeometry, createMeshEntity } from 'aekasha';
import { createPhysicsEntity } from 'aekasha/physics';
import { createMovingPlatform } from 'aekasha/toolkit/ecs';
import type { DynamicCharacterConfig } from 'aekasha/character';
import type { CourseScriptEntry } from './CourseScriptBrain';

// The character course's stations (p072 D1): a lane each, side by side along X, every station's
// obstacle North (-Z) of its character's spawn. Each reproduces one reported bug or shows one
// feature of the dynamic character, with a scripted character (`COURSE_SCRIPT`) running it.

/** The materials the stations use (the scene JSON's toolkit grid and checkerboard). */
export type CourseMaterials = {
  grid: THREE.Material;
  /** The grid with one projection: ramps (two blended ones show doubled lines) */
  flatSlopes: THREE.Material;
  checkerboard: THREE.Material;
};

/** One station: its id (the scripted character's id is `course<Id>`), what it builds at its
 * lane's x, where its character starts (relative to the lane) and its script. */
export type CourseStation = {
  id: string;
  name: string;
  build: (x: number, materials: CourseMaterials) => Promise<void>;
  spawn: { x: number; y: number; z: number };
  script: CourseScriptEntry[];
  /** The character's configuration over the course's (eg. a feature this station shows). */
  config?: Partial<DynamicCharacterConfig>;
};

/** The scripted characters' spawn on the ground: their centre 1 m up (the capsule is 1.6 m). */
const GROUND_SPAWN = { x: 0, y: 1, z: 4 };
const NORTH: [number, number] = [0, -1];
const NORTH_EAST: [number, number] = [0.5, -1];
const STOP: [number, number] = [0, 0];

type BoxOpts = {
  id: string;
  /** [width (X), height, depth (Z)] */
  size: [number, number, number];
  position: { x: number; y: number; z: number };
  /** Tilt about X (radians): positive rises toward North */
  pitch?: number;
  mat: THREE.Material;
  rigidType?: 'FIXED' | 'DYNAMIC';
  userData?: Record<string, unknown>;
};

const _euler = new THREE.Euler();

/** A box mesh with a body of its own: the body takes the mesh's pose, the collider its size. */
const createBoxAsync = async ({ id, size, position, pitch, mat, rigidType, userData }: BoxOpts) => {
  const [width, height, depth] = size;
  const entityId = createMeshEntity(
    {
      geo: createGeometry({ id: `${id}Geo`, type: 'BOX', params: { width, height, depth } }),
      mat,
      castShadow: true,
      receiveShadow: true,
      position,
      quaternion: new THREE.Quaternion().setFromEuler(_euler.set(pitch ?? 0, 0, 0)),
    },
    { appId: id }
  );
  await createPhysicsEntity({
    colliders: { type: 'BOX' },
    body: { rigidType: rigidType ?? 'FIXED', userData },
    target: entityId,
  });
};

/** A ramp rising toward North at `degrees`, its low end's top at `lowZ`, `lowY` up (the ground by
 * default; above it, the ramp floats). */
const createRampAsync = (
  id: string,
  x: number,
  lowZ: number,
  degrees: number,
  mat: THREE.Material,
  lowY = 0
) => {
  const length = 6;
  const thickness = 0.4;
  const pitch = THREE.MathUtils.degToRad(degrees);
  return createBoxAsync({
    id,
    size: [4, thickness, length],
    position: {
      x,
      y: lowY + (length / 2) * Math.sin(pitch) - (thickness / 2) * Math.cos(pitch),
      z: lowZ - (length / 2) * Math.cos(pitch),
    },
    pitch,
    mat,
  });
};

/** Jumps every `everyMs`, `times` times, standing. */
const jumpRepeatedly = (times: number, everyMs: number): CourseScriptEntry[] =>
  Array.from({ length: times }, () => ({ afterMs: everyMs, jump: true }));

export const COURSE_STATIONS: CourseStation[] = [
  {
    // Five steps rising East, 0.2 m each, approached across their side at an angle: the jump lands
    // the character half on a step's edge, then it keeps pushing North-East along them
    id: 'StairSide',
    name: 'Stair side',
    build: async (x, { grid }) => {
      for (let i = 0; i < 5; i++) {
        const rise = 0.2 * (i + 1);
        await createBoxAsync({
          id: `courseStairSideStep${i}`,
          size: [0.8, rise, 3],
          position: { x: x + (i - 2) * 0.8, y: rise / 2, z: -5.5 },
          mat: grid,
          userData: { isStairs: true },
        });
      }
    },
    // West of the steps, so the drift East lands it on the 0.8 m step
    spawn: { x: -3, y: 1, z: 4 },
    script: [{ move: NORTH_EAST }, { atZ: 0, jump: true }, { afterMs: 3000, move: STOP }],
  },
  {
    // A 0.4 m ledge, jumped onto at an angle so the character lands half on its edge
    id: 'LowLedge',
    name: 'Low ledge',
    build: (x, { grid }) =>
      createBoxAsync({
        id: 'courseLowLedge',
        size: [3, 0.4, 3],
        position: { x, y: 0.2, z: -5.5 },
        mat: grid,
      }),
    spawn: { x: -3.5, y: 1, z: 4 },
    script: [{ move: NORTH_EAST }, { atZ: 0, jump: true }, { afterMs: 3000, move: STOP }],
  },
  {
    // A 0.15 m wide rail, its top at 1 m, jumped onto
    id: 'ThinLedge',
    name: 'Thin ledge',
    build: (x, { grid }) =>
      createBoxAsync({
        id: 'courseThinLedge',
        size: [3, 1, 0.15],
        position: { x, y: 0.5, z: -4.5 },
        mat: grid,
      }),
    spawn: GROUND_SPAWN,
    script: [{ move: NORTH }, { atZ: -1, jump: true }, { afterMs: 3000, move: STOP }],
  },
  {
    // A platform sliding 2 m East and West, its top at 0.8 m, jumped onto at its edge
    id: 'PlatformEdge',
    name: 'Moving platform edge',
    build: async (x, { checkerboard }) => {
      await createMovingPlatform({
        id: 'coursePlatformEdge',
        shape: {
          geo: createGeometry({
            id: 'coursePlatformEdgeGeo',
            type: 'BOX',
            params: { width: 3, height: 0.2, depth: 3 },
          }),
          mat: checkerboard,
          castShadow: true,
          receiveShadow: true,
        },
        physicsParams: [
          { collider: { type: 'BOX', friction: 0 }, rigidBody: { rigidType: 'POS_BASED' } },
        ],
        points: [
          { pos: { x: x - 2, y: 0.7, z: -5.5 }, dur: 3000 },
          { pos: { x: x + 2, y: 0.7, z: -5.5 }, dur: 3000 },
        ],
      });
    },
    spawn: GROUND_SPAWN,
    script: [{ move: NORTH }, { atZ: 0, jump: true }, { afterMs: 3000, move: STOP }],
  },
  {
    // A 0.8 m box in the way, run at and jumped over: its top edge passes under the character's
    // feet while it's still rising
    id: 'JumpOver',
    name: 'Jump over a box',
    build: (x, { grid }) =>
      createBoxAsync({
        id: 'courseJumpOver',
        size: [2, 0.8, 0.6],
        position: { x, y: 0.4, z: -1.2 },
        mat: grid,
      }),
    spawn: GROUND_SPAWN,
    script: [
      { move: NORTH, run: true },
      { atZ: 0.75, jump: true },
      { afterMs: 3000, move: STOP },
    ],
  },
  {
    // A 50° ramp (the walkable limit is 45°), the character starting on it a metre up, pushing
    // uphill with the jump held (pressed every 0.1 s for 6 s): no jump off the slope, only from
    // the flat ground at its foot
    id: 'Steep50',
    name: 'Steep slope 50°',
    build: (x, { flatSlopes }) => createRampAsync('courseSteep50', x, 1, 50, flatSlopes),
    spawn: { x: 0, y: 2.4, z: 0 },
    script: [{ move: NORTH }, ...jumpRepeatedly(60, 100)],
  },
  {
    // A 60° ramp, pushed into from its foot and jumped at again and again
    id: 'Steep60',
    name: 'Steep slope 60°',
    build: (x, { flatSlopes }) => createRampAsync('courseSteep60', x, 1, 60, flatSlopes),
    spawn: GROUND_SPAWN,
    script: [{ move: NORTH }, ...jumpRepeatedly(10, 600)],
  },
  {
    // Two dynamic boxes, stacked, jumped on with the jump held (pressed every 0.1 s) for 6 s
    id: 'BoxStack',
    name: 'Dynamic box stack',
    build: async (x, { checkerboard }) => {
      for (let i = 0; i < 2; i++) {
        await createBoxAsync({
          id: `courseBoxStack${i}`,
          size: [2, 0.5, 2],
          // A hair apart, so nothing starts in contact
          position: { x, y: 0.26 + i * 0.51, z: 0 },
          mat: checkerboard,
          rigidType: 'DYNAMIC',
        });
      }
    },
    spawn: { x: 0, y: 1.9, z: 0 },
    script: jumpRepeatedly(60, 100),
  },
  {
    // A pad whose jumps are `jumpMultiplier` times as fast: 1.41 (about √2) jumps twice as high
    id: 'Trampoline',
    name: 'Trampoline pad',
    build: (x, { checkerboard }) =>
      createBoxAsync({
        id: 'courseTrampoline',
        size: [2, 0.2, 2],
        position: { x, y: 0.1, z: 0 },
        mat: checkerboard,
        userData: { jumpMultiplier: 1.41 },
      }),
    spawn: { x: 0, y: 1.1, z: 0 },
    script: jumpRepeatedly(6, 1200),
  },
  {
    // A 1 m ledge and a 2.4 m gap: the jump is pressed ~0.1 s after the ground is gone, which only
    // grace time (D8) lets through (0 in the state window: it falls into the gap)
    id: 'CoyoteGap',
    name: 'Coyote gap',
    build: async (x, { grid }) => {
      await createBoxAsync({
        id: 'courseCoyoteFrom',
        size: [3, 1, 4],
        position: { x, y: 0.5, z: 0 },
        mat: grid,
      });
      await createBoxAsync({
        id: 'courseCoyoteTo',
        size: [3, 1, 4],
        position: { x, y: 0.5, z: -6.4 },
        mat: grid,
      });
    },
    spawn: { x: 0, y: 2, z: 1.5 },
    script: [{ move: NORTH }, { atZ: -2.8, jump: true }, { afterMs: 3000, move: STOP }],
    config: { jumpGraceTime: 150 },
  },
  {
    // A 3 m gap, jumped at its edge and steered West in the air (D4's air control)
    id: 'AirGap',
    name: 'Air gap',
    build: async (x, { grid }) => {
      await createBoxAsync({
        id: 'courseAirFrom',
        size: [6, 1, 4],
        position: { x, y: 0.5, z: 0 },
        mat: grid,
      });
      await createBoxAsync({
        id: 'courseAirTo',
        size: [6, 1, 4],
        position: { x, y: 0.5, z: -7 },
        mat: grid,
      });
    },
    spawn: { x: 0, y: 2, z: 1.5 },
    script: [
      { move: NORTH },
      { atZ: -1.6, jump: true },
      { afterMs: 300, move: [-1, 0] },
      { afterMs: 1500, move: STOP },
    ],
  },
  {
    // A 6 m tunnel under a 1.4 m ceiling, walked through crouched; crouch is let go inside
    id: 'CrouchTunnel',
    name: 'Crouch tunnel',
    build: async (x, { grid }) => {
      for (const side of [-1, 1]) {
        await createBoxAsync({
          id: `courseTunnelWall${side < 0 ? 'W' : 'E'}`,
          size: [0.3, 1.4, 6],
          position: { x: x + side * 1.35, y: 0.7, z: -6 },
          mat: grid,
        });
      }
      await createBoxAsync({
        id: 'courseTunnelRoof',
        size: [3, 0.3, 6],
        position: { x, y: 1.55, z: -6 },
        mat: grid,
      });
    },
    spawn: GROUND_SPAWN,
    script: [
      { move: NORTH },
      { atZ: 0, crouch: true },
      { atZ: -6, crouch: false },
      { afterMs: 3000, move: STOP },
    ],
  },
  {
    // A wall corner (North and East): walked into along the East wall, pushed into and jumped in
    // (the walls' friction used to eat the jump), then turned in crouched
    id: 'CrouchCorner',
    name: 'Crouch corner',
    build: async (x, { grid }) => {
      await createBoxAsync({
        id: 'courseCornerNorth',
        size: [4, 2, 0.3],
        position: { x, y: 1, z: -3 },
        mat: grid,
      });
      await createBoxAsync({
        id: 'courseCornerEast',
        size: [0.3, 2, 4],
        position: { x: x + 1.2, y: 1, z: -1 },
        mat: grid,
      });
    },
    spawn: GROUND_SPAWN,
    script: [
      { move: [0.1, -1] },
      { afterMs: 2500, move: [0.5, -1], jump: true },
      { afterMs: 1200, jump: true },
      { afterMs: 1200, move: STOP, crouch: true },
      { afterMs: 500, turn: 1 },
      { afterMs: 3000, turn: 0, crouch: false },
    ],
  },
  {
    // A 60° ramp, jumped into from its foot at a slant (North-West): the character lands on the
    // face with its move partly along it, and slides down
    id: 'SteepSide',
    name: 'Steep slope from the side',
    build: (x, { flatSlopes }) => createRampAsync('courseSteepSide', x, 1, 60, flatSlopes),
    spawn: { x: 2.5, y: 1, z: 4 },
    script: [{ move: [-0.6, -1] }, { atZ: 2.4, jump: true }, { afterMs: 3000, move: STOP }],
  },
  {
    // The jump-over's box, jumped at later: the floor sensor brushes the box's top edge while the
    // character still rises, which must neither cut the jump nor count as a landing
    id: 'JumpOverLate',
    name: 'Jump over a box, late',
    build: (x, { grid }) =>
      createBoxAsync({
        id: 'courseJumpOverLate',
        size: [2, 0.8, 0.6],
        position: { x, y: 0.4, z: -1.2 },
        mat: grid,
      }),
    spawn: GROUND_SPAWN,
    script: [
      { move: NORTH, run: true },
      { atZ: 0.6, jump: true },
      { afterMs: 3000, move: STOP },
    ],
  },
  {
    // A 50° ramp floating with its low end 2 m up, the character starting just above that end,
    // pushing uphill with the jump held: sliding back off the low edge, the floor sensor still
    // touches the ramp while the floor ray, past the edge, misses the ground below. A miss keeps
    // the ramp's walkability, so no jump until the ground
    id: 'SteepEdge',
    name: 'Steep slope over a drop',
    build: (x, { flatSlopes }) => createRampAsync('courseSteepEdge', x, 1, 50, flatSlopes, 2),
    spawn: { x: 0, y: 3.8, z: 0.5 },
    script: [{ move: NORTH }, ...jumpRepeatedly(30, 100), { move: STOP }],
  },
  {
    // A wall, walked into crouched at a slant (North-East), facing the move: the leaning capsule's
    // top reaches it first, and the posed wall cast slides the character East along it and round
    // its end
    id: 'CrouchSlide',
    name: 'Crouch slide along a wall',
    build: (x, { grid }) =>
      createBoxAsync({
        id: 'courseCrouchSlideWall',
        size: [6, 2, 0.3],
        position: { x: x + 1.5, y: 1, z: -1 },
        mat: grid,
      }),
    spawn: { x: -2, y: 1, z: 4 },
    config: { turnToMoveDirection: true },
    script: [
      { move: NORTH_EAST, crouch: true },
      { afterMs: 7000, move: STOP, crouch: false },
    ],
  },
];
