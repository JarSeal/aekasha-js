import * as THREE from 'three/webgpu';
import { createGeometry, createMaterial, createMeshEntity } from 'aekasha';
import { createPhysicsEntity } from 'aekasha/physics';
import type { ColliderParams } from 'aekasha/physics';

// p402 Phase 0's spike course (debug env only, built with `?footCastSpike=true`): a lane North
// (-Z) at the gym's edge with what per-foot casts must handle. The body walks on what a dynamic
// character can (ramps over the stairs, as the gym's stairs), the feet's casts see the steps:
// - `FEET_ONLY` colliders (the steps): in a group the player's colliders' filters leave out (the
//   spike sets them), so nothing simulated touches them; the foot casts see them.
// - `BODY_ONLY` colliders (the ramps over the steps): in a group the foot casts' filter leaves out.
// - the rest (the landing, the kerb, the slopes, the rubble) in every group: both see them.
// Not shipped (a `_dbg__` module), not in the scene runner's runs (no `footCastSpike` there).

/** The groups (bits 13 and 14 of the 16): the spike's own, p402 Phase 1 names the engine's */
export const SPIKE_GROUP = { BODY_ONLY: 13, FEET_ONLY: 14 } as const;
const ALL = 0xffff;
/** Packed groups: `memberships` in the high 16 bits, `filter` in the low 16 */
const pack = (memberships: number, filter: number) => ((memberships << 16) | filter) >>> 0;
const BODY_ONLY_GROUPS = pack(1 << SPIKE_GROUP.BODY_ONLY, ALL);
const FEET_ONLY_GROUPS = pack(1 << SPIKE_GROUP.FEET_ONLY, ALL);
/** The player's colliders: every group but the feet's own floor */
export const SPIKE_PLAYER_GROUPS = pack(ALL, ALL & ~(1 << SPIKE_GROUP.FEET_ONLY));
/** The foot casts: every collider but the body's own floor */
export const SPIKE_FOOT_CAST_GROUPS = pack(ALL, ALL & ~(1 << SPIKE_GROUP.BODY_ONLY));

/** The lane: its centre line's x, the z of its start (s = 0; s grows North, z = Z0 - s), the
 * gym's ground top */
export const LANE = { x: -80, z0: 12, ground: -1.9, halfWidth: 1 } as const;
/** Where the driver turns: s at the South and the North end */
export const LANE_ENDS = { south: 1, north: 26.5 } as const;

/** The sections along the lane (s from, to), for the tables */
export const SECTIONS: { name: string; from: number; to: number }[] = [
  { name: 'stairs 0.15/0.30', from: 2.7, to: 5.1 },
  { name: 'landing', from: 5.1, to: 7.4 },
  { name: 'stairs 0.20/0.35', from: 7.4, to: 9.5 },
  { name: 'kerb 0.12', from: 11.1, to: 12.9 },
  { name: 'slopes 15°/25°', from: 14, to: 19.8 },
  { name: 'rubble', from: 21, to: 24 },
];

/** A section's name at s (`flat` between them) */
export const getSectionAt = (s: number) => {
  for (const section of SECTIONS) if (s >= section.from && s < section.to) return section.name;
  return 'flat';
};

type Piece = {
  /** s at its South and North end */
  from: number;
  to: number;
  /** Its top over the ground (m) */
  height: number;
  groups?: number;
};

/** The flight up: eight 0.15 m steps of 0.3 m (the eighth runs on as the landing), its ramp
 * through the nosings (0.5, 26.6°); the flight down: five 0.2 m steps of 0.35 m, its ramp through
 * their North edges (29.7°) */
const STEPS: Piece[] = [
  ...Array.from({ length: 7 }, (_, i) => ({
    from: 3 + 0.3 * i,
    to: 3 + 0.3 * (i + 1),
    height: 0.15 * (i + 1),
    groups: FEET_ONLY_GROUPS,
  })),
  { from: 5.1, to: 7.4, height: 1.2 },
  ...Array.from({ length: 5 }, (_, j) => ({
    from: 7.4 + 0.35 * j,
    to: 7.4 + 0.35 * (j + 1),
    height: 1.0 - 0.2 * j,
    groups: FEET_ONLY_GROUPS,
  })),
  // The kerb, and the slopes' plateau
  { from: 11.5, to: 12.5, height: 0.12 },
  { from: 17, to: 18, height: 3 * Math.tan(THREE.MathUtils.degToRad(15)) },
];

type Ramp = { from: number; fromHeight: number; to: number; toHeight: number; groups?: number };
const SLOPE_TOP = 3 * Math.tan(THREE.MathUtils.degToRad(15));
const RAMPS: Ramp[] = [
  { from: 2.7, fromHeight: 0, to: 5.1, toHeight: 1.2, groups: BODY_ONLY_GROUPS },
  { from: 7.4, fromHeight: 1.2, to: 9.5, toHeight: 0, groups: BODY_ONLY_GROUPS },
  { from: 11.1, fromHeight: 0, to: 11.5, toHeight: 0.12, groups: BODY_ONLY_GROUPS },
  { from: 12.5, fromHeight: 0.12, to: 12.9, toHeight: 0, groups: BODY_ONLY_GROUPS },
  // The slopes: both see them
  { from: 14, fromHeight: 0, to: 17, toHeight: SLOPE_TOP },
  {
    from: 18,
    fromHeight: SLOPE_TOP,
    to: 18 + SLOPE_TOP / Math.tan(THREE.MathUtils.degToRad(25)),
    toHeight: 0,
  },
];

/** The rubble: boxes across the lane, partly sunk, tilted (degrees) */
const RUBBLE = [
  { s: 21.2, x: -0.5, w: 0.45, d: 0.35, h: 0.1, yaw: 20, pitch: 8, roll: -6 },
  { s: 21.5, x: 0.3, w: 0.35, d: 0.4, h: 0.08, yaw: -35, pitch: -10, roll: 5 },
  { s: 21.9, x: -0.1, w: 0.5, d: 0.3, h: 0.12, yaw: 50, pitch: 4, roll: 12 },
  { s: 22.3, x: 0.55, w: 0.3, d: 0.3, h: 0.07, yaw: 10, pitch: -12, roll: -8 },
  { s: 22.6, x: -0.45, w: 0.4, d: 0.45, h: 0.14, yaw: -15, pitch: 10, roll: 4 },
  { s: 23.0, x: 0.1, w: 0.45, d: 0.35, h: 0.09, yaw: 70, pitch: -6, roll: -10 },
  { s: 23.4, x: -0.3, w: 0.3, d: 0.5, h: 0.11, yaw: -60, pitch: 12, roll: 6 },
  { s: 23.7, x: 0.45, w: 0.4, d: 0.3, h: 0.06, yaw: 30, pitch: 5, roll: -12 },
];

const RAMP_THICKNESS = 0.1;
const _up = new THREE.Vector3(0, 1, 0);
const _normal = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _euler = new THREE.Euler();

const toQuat = (q: THREE.Quaternion) => ({ x: q.x, y: q.y, z: q.z, w: q.w });

/** A box's collider and mesh params, in the world */
type SpikeBox = {
  size: [number, number, number];
  position: { x: number; y: number; z: number };
  rotation: { x: number; y: number; z: number; w: number };
  groups?: number;
  visible: boolean;
};

const listBoxes = (): SpikeBox[] => {
  const { x, z0, ground, halfWidth } = LANE;
  const boxes: SpikeBox[] = [];
  for (const p of STEPS) {
    boxes.push({
      size: [halfWidth * 2, p.height, p.to - p.from],
      position: { x, y: ground + p.height / 2, z: z0 - (p.from + p.to) / 2 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      groups: p.groups,
      visible: true,
    });
  }
  for (const r of RAMPS) {
    // The top face along the line from (from, fromHeight) to (to, toHeight): s runs along -z, so
    // y = c - k z, its normal along (0, 1, k)
    const k = (r.toHeight - r.fromHeight) / (r.to - r.from);
    _normal.set(0, 1, k).normalize();
    _q.setFromUnitVectors(_up, _normal);
    const length = Math.hypot(r.to - r.from, r.toHeight - r.fromHeight);
    const midS = (r.from + r.to) / 2;
    const midY = ground + (r.fromHeight + r.toHeight) / 2;
    boxes.push({
      size: [halfWidth * 2, RAMP_THICKNESS, length],
      position: {
        x,
        y: midY - _normal.y * (RAMP_THICKNESS / 2),
        z: z0 - midS - _normal.z * (RAMP_THICKNESS / 2),
      },
      rotation: toQuat(_q),
      groups: r.groups,
      // The ramps under the feet's steps are the body's alone: not drawn
      visible: r.groups === undefined,
    });
  }
  for (const rock of RUBBLE) {
    _euler.set(
      THREE.MathUtils.degToRad(rock.pitch),
      THREE.MathUtils.degToRad(rock.yaw),
      THREE.MathUtils.degToRad(rock.roll)
    );
    _q.setFromEuler(_euler);
    boxes.push({
      size: [rock.w, rock.h, rock.d],
      position: { x: x + rock.x, y: ground + rock.h / 2 - 0.02, z: z0 - rock.s },
      rotation: toQuat(_q),
      visible: true,
    });
  }
  return boxes;
};

/**
 * Builds the spike course: every collider on one fixed body (`isStairs`, as the gym's stairs, so
 * the dynamic character doesn't slide on its ramps), each visible piece a mesh of its own.
 */
export const createFootCastSpikeCourseAsync = async () => {
  const boxes = listBoxes();
  const mat = createMaterial({
    id: 'footCastSpikeMat',
    type: 'PHONG',
    params: { color: '#8aa0b8' },
  });
  boxes.forEach((box, i) => {
    if (!box.visible) return;
    const [width, height, depth] = box.size;
    createMeshEntity(
      {
        geo: createGeometry({
          id: `footCastSpikeGeo${i}`,
          type: 'BOX',
          params: { width, height, depth },
        }),
        mat,
        castShadow: true,
        receiveShadow: true,
        position: box.position,
        quaternion: new THREE.Quaternion(
          box.rotation.x,
          box.rotation.y,
          box.rotation.z,
          box.rotation.w
        ),
      },
      { appId: `footCastSpikePiece${i}` }
    );
  });
  const colliders: ColliderParams[] = boxes.map((box) => ({
    type: 'BOX',
    hx: box.size[0] / 2,
    hy: box.size[1] / 2,
    hz: box.size[2] / 2,
    friction: 1,
    translation: box.position,
    rotation: box.rotation,
    ...(box.groups !== undefined ? { collisionGroups: box.groups } : {}),
  }));
  await createPhysicsEntity(
    { colliders, body: { rigidType: 'FIXED', userData: { isStairs: true } } },
    { appId: 'footCastSpikeCourse' }
  );
};
