import * as THREE from 'three/webgpu';
import { createGeometry, createMeshEntity, getGeometry, registerMergedGeometry } from 'aekasha';
import type { Vector3Like } from 'aekasha';
import {
  BODY_ONLY_COLLISION_GROUPS,
  createPhysicsEntity,
  FEET_ONLY_COLLISION_GROUPS,
  packInteractionGroups,
  RESERVED_INTERACTION_GROUPS,
} from 'aekasha/physics';

/** The stairs' steps: each a 4 × 0.2 × 4 m box, 0.2 m above and 0.4 m behind the one before. */
const STEP = { count: 10, rise: 0.2, run: 0.4, width: 4, depth: 4 };

/**
 * The stairs' colliders, in the stairs' own space (step 0 centred at the origin): a ramp along the
 * steps' fronts, so a character walks up instead of stepping (the body's user data has `isStairs`:
 * the dynamic controller doesn't slide on it), and the landing on the top step. The ramp's angle
 * (-π / 6.8, about 26.5°) and its placement were fitted by hand to the steps' 0.2 / 0.4 slope
 * (26.6°); the landing's top is the top step's (y = 1.9). Kept as fitted: they shape the
 * characters' paths, which the scene runner hashes. The ramp is `BODY_ONLY` (p402 Phase 4): every
 * body meets it as before, the feet's casts don't see it, so they find the steps under it
 * (`createGymStairStepsAsync`).
 */
const createStairsColliders = () => {
  const rampRotation = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 6.8, 0, 0));
  return [
    {
      type: 'BOX' as const,
      friction: 1,
      hx: 2,
      hy: 0.1,
      hz: 2.2,
      translation: { x: 0, y: 0.83, z: -0.32 },
      rotation: { x: rampRotation.x, y: rampRotation.y, z: rampRotation.z, w: rampRotation.w },
      collisionGroups: BODY_ONLY_COLLISION_GROUPS,
    },
    {
      type: 'BOX' as const,
      friction: 1,
      hx: 2,
      hy: 0.1,
      hz: 2,
      translation: { x: 0, y: 1.8, z: 3.6 },
    },
  ];
};

/** The steps' solver groups: in `FEET_ONLY`, pushing nothing (no body gets a force from them) */
const STEP_SOLVER_GROUPS = packInteractionGroups([RESERVED_INTERACTION_GROUPS.FEET_ONLY], []);

/**
 * The stairs' steps for the feet (p402 Phase 4): the steps under the landing as the mesh has them
 * (the top one is the landing), a fixed body of their own made last in the gym's load, `FEET_ONLY`
 * in the solver group of nothing. A character's colliders leave them out, a prop on the stairs gets
 * no force from them (it rests on the ramp as before), and the feet's casts see them. Last, so
 * every collider made before keeps its handle: nine colliders on the stairs' body shifted every
 * later one's, which reordered the contact pairs and moved the props' tumbles (the probe hash).
 * @param stairsPosition step 0's centre, as `createGymStairsAndWallAsync` had it
 */
export const createGymStairStepsAsync = async (stairsPosition: Vector3Like) => {
  // #region feet-only-steps (shown in the Hub: features/physics, Reserved groups)
  await createPhysicsEntity(
    {
      colliders: Array.from({ length: STEP.count - 1 }, (_, i) => ({
        type: 'BOX' as const,
        hx: STEP.width / 2,
        hy: STEP.rise / 2,
        hz: STEP.depth / 2,
        translation: { x: 0, y: STEP.rise * i, z: STEP.run * i },
        collisionGroups: FEET_ONLY_COLLISION_GROUPS,
        solverGroups: STEP_SOLVER_GROUPS,
      })),
      body: { rigidType: 'FIXED', translation: stairsPosition },
    },
    { appId: 'stairsFeetSteps' }
  );
  // #endregion feet-only-steps
};

/**
 * The steps merged into one geometry (`stairsGeo`): one box placed ten times, without groups (the
 * stairs have one material). The registered one on a later visit.
 */
const getStairsGeometry = () => {
  const existing = getGeometry('stairsGeo');
  if (existing) return existing;
  const step = new THREE.BoxGeometry(STEP.width, STEP.rise, STEP.depth);
  const steps = Array.from({ length: STEP.count }, (_, i) => ({
    geo: step,
    matrix: new THREE.Matrix4().makeTranslation(0, STEP.rise * i, STEP.run * i),
  }));
  // Registered, so the mesh's ref count disposes it with the scene; the step is only read
  const stairs = registerMergedGeometry(steps, { id: 'stairsGeo' });
  step.dispose();
  return stairs;
};

/**
 * The gym's built stairs (a flight of ten steps with a ramp collider, `stairsMesh`) and a
 * 10 m box wall to run into (`bigBoxWallMesh`), both FIXED bodies, the stairs first.
 * @param params the material both use and where each goes
 */
export const createGymStairsAndWallAsync = async ({
  material,
  stairsPosition,
  wallPosition,
}: {
  material: THREE.Material;
  /** Step 0's centre. */
  stairsPosition: Vector3Like;
  /** The wall's centre. */
  wallPosition: Vector3Like;
}) => {
  const stairsEntityId = createMeshEntity(
    {
      geo: getStairsGeometry(),
      mat: material,
      castShadow: true,
      receiveShadow: true,
      position: stairsPosition,
    },
    { appId: 'stairsMesh' }
  );
  await createPhysicsEntity({
    colliders: createStairsColliders(),
    body: { rigidType: 'FIXED', userData: { isStairs: true } },
    target: stairsEntityId,
  });

  const wallEntityId = createMeshEntity(
    {
      geo: createGeometry({
        id: 'bigBoxWallGeo',
        type: 'BOX',
        params: { width: 10, height: 10, depth: 10 },
      }),
      mat: material,
      castShadow: true,
      receiveShadow: true,
      position: wallPosition,
    },
    { appId: 'bigBoxWallMesh' }
  );
  await createPhysicsEntity({
    colliders: { type: 'BOX', friction: 1 },
    body: { rigidType: 'FIXED' },
    target: wallEntityId,
  });
};
