import * as THREE from 'three/webgpu';
import { createGeometry, createMeshEntity } from 'aekasha';
import { createPhysicsEntity } from 'aekasha/physics';
import { createMovingPlatform } from 'aekasha/toolkit/ecs';

// The character course's stations (p072 D1): a lane each, side by side along X, every station's
// obstacle North (-Z) of its character's spawn. Each reproduces one reported bug or shows one
// feature of the dynamic character, with a scripted character (`COURSE_SCRIPT`) running it. The
// characters, their spawns, scripts and configs are characterCourse.scene.json's `characters`
// (p846 Phase 5), each named `course<Id>` after its station; the comments here say what each one
// does.

/** The materials the stations use (the scene JSON's toolkit grid and checkerboard). */
export type CourseMaterials = {
  grid: THREE.Material;
  /** The grid with one projection: ramps (two blended ones show doubled lines) */
  flatSlopes: THREE.Material;
  checkerboard: THREE.Material;
};

/** One station: its id (its scripted character in the scene JSON is `course<Id>`) and what it
 * builds at its lane's x. */
export type CourseStation = {
  id: string;
  build: (x: number, materials: CourseMaterials) => Promise<void>;
};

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

export const COURSE_STATIONS: CourseStation[] = [
  {
    // Five steps rising East, 0.2 m each, approached across their side at an angle: the jump lands
    // the character half on a step's edge, then it keeps pushing North-East along them (it starts
    // West of the steps, so the drift East lands it on the 0.8 m step)
    id: 'StairSide',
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
  },
  {
    // A 0.4 m ledge, jumped onto at an angle so the character lands half on its edge
    id: 'LowLedge',
    build: (x, { grid }) =>
      createBoxAsync({
        id: 'courseLowLedge',
        size: [3, 0.4, 3],
        position: { x, y: 0.2, z: -5.5 },
        mat: grid,
      }),
  },
  {
    // A 0.15 m wide rail, its top at 1 m, jumped onto
    id: 'ThinLedge',
    build: (x, { grid }) =>
      createBoxAsync({
        id: 'courseThinLedge',
        size: [3, 1, 0.15],
        position: { x, y: 0.5, z: -4.5 },
        mat: grid,
      }),
  },
  {
    // A platform sliding 2 m East and West, its top at 0.8 m, jumped onto at its edge
    id: 'PlatformEdge',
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
  },
  {
    // A 0.8 m box in the way, run at and jumped over: its top edge passes under the character's
    // feet while it's still rising
    id: 'JumpOver',
    build: (x, { grid }) =>
      createBoxAsync({
        id: 'courseJumpOver',
        size: [2, 0.8, 0.6],
        position: { x, y: 0.4, z: -1.2 },
        mat: grid,
      }),
  },
  {
    // A 50° ramp (the walkable limit is 45°), the character starting on it a metre up, pushing
    // uphill with the jump held (pressed every 0.1 s for 6 s): no jump off the slope, only from
    // the flat ground at its foot
    id: 'Steep50',
    build: (x, { flatSlopes }) => createRampAsync('courseSteep50', x, 1, 50, flatSlopes),
  },
  {
    // A 60° ramp, pushed into from its foot and jumped at again and again
    id: 'Steep60',
    build: (x, { flatSlopes }) => createRampAsync('courseSteep60', x, 1, 60, flatSlopes),
  },
  {
    // Two dynamic boxes, stacked, jumped on with the jump held (pressed every 0.1 s) for 6 s
    id: 'BoxStack',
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
  },
  {
    // A pad whose jumps are `jumpMultiplier` times as fast: 1.41 (about √2) jumps twice as high
    id: 'Trampoline',
    build: (x, { checkerboard }) =>
      createBoxAsync({
        id: 'courseTrampoline',
        size: [2, 0.2, 2],
        position: { x, y: 0.1, z: 0 },
        mat: checkerboard,
        userData: { jumpMultiplier: 1.41 },
      }),
  },
  {
    // A 1 m ledge and a 2.4 m gap: the jump is pressed ~0.1 s after the ground is gone, which only
    // grace time (D8) lets through (0 in the state window: it falls into the gap)
    id: 'CoyoteGap',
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
  },
  {
    // A 3 m gap, jumped at its edge and steered West in the air (D4's air control)
    id: 'AirGap',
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
  },
  {
    // A 6 m tunnel under a 1.4 m ceiling, walked through crouched; crouch is let go inside
    id: 'CrouchTunnel',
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
  },
  {
    // A wall corner (North and East): walked into along the East wall, pushed into and jumped in
    // (the walls' friction used to eat the jump), then turned in crouched
    id: 'CrouchCorner',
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
  },
  {
    // A 60° ramp, jumped into from its foot at a slant (North-West): the character lands on the
    // face with its move partly along it, and slides down
    id: 'SteepSide',
    build: (x, { flatSlopes }) => createRampAsync('courseSteepSide', x, 1, 60, flatSlopes),
  },
  {
    // The jump-over's box, jumped at later: the floor sensor brushes the box's top edge while the
    // character still rises, which must neither cut the jump nor count as a landing
    id: 'JumpOverLate',
    build: (x, { grid }) =>
      createBoxAsync({
        id: 'courseJumpOverLate',
        size: [2, 0.8, 0.6],
        position: { x, y: 0.4, z: -1.2 },
        mat: grid,
      }),
  },
  {
    // A 50° ramp floating with its low end 2 m up, the character starting just above that end,
    // pushing uphill with the jump held: sliding back off the low edge, the floor sensor still
    // touches the ramp while the floor ray, past the edge, misses the ground below. A miss keeps
    // the ramp's walkability, so no jump until the ground
    id: 'SteepEdge',
    build: (x, { flatSlopes }) => createRampAsync('courseSteepEdge', x, 1, 50, flatSlopes, 2),
  },
  {
    // A wall, walked into crouched at a slant (North-East), facing the move: the leaning capsule's
    // top reaches it first, and the posed wall cast slides the character East along it and round
    // its end
    id: 'CrouchSlide',
    build: (x, { grid }) =>
      createBoxAsync({
        id: 'courseCrouchSlideWall',
        size: [6, 2, 0.3],
        position: { x: x + 1.5, y: 1, z: -1 },
        mat: grid,
      }),
  },
];
