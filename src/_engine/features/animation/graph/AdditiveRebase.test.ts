import * as THREE from 'three/webgpu';
import { describe, expect, test } from 'vitest';
import { createRebaseScratch, rebaseAdditivePose } from './AdditiveRebase';
import { blendLayerPose, createLayerBlendScratch, LAYER_BLEND, LAYER_INPUT } from './PoseLayers';

const quat = (axis: [number, number, number], degrees: number) =>
  new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(...axis).normalize(),
    (degrees * Math.PI) / 180
  );

/** hips → spine → chest → arm: a pose from each bone's rotation, translation and scale */
const PARENTS = Int16Array.of(-1, 0, 1, 2);
const CHEST = 2;
const poseOf = (rotations: THREE.Quaternion[], lift = 0, scale = 1) =>
  Float32Array.from(
    rotations.flatMap((q, b) => [0.1 * b, 0.25 + lift, 0.02, ...q.toArray(), scale, scale, scale])
  );
const BASE = poseOf([
  quat([0, 1, 0], 40),
  quat([1, 0, 0], -8),
  quat([0, 0, 1], 12),
  quat([1, 1, 0], 70),
]);
const LAYER_REFERENCE = poseOf([
  quat([0, 1, 0], -15),
  quat([0, 0, 1], 5),
  quat([1, 0, 0], 9),
  quat([0, 0, 1], 80),
]);
const REFERENCE = poseOf(
  [quat([0, 1, 0], 10), quat([1, 0, 0], 20), quat([0, 1, 0], -12), quat([0, 1, 1], 35)],
  0.02,
  1.1
);
const POSE = poseOf(
  [quat([0, 1, 1], 22), quat([1, 0, 0], -14), quat([1, 1, 0], 25), quat([0, 1, 1], 60)],
  0.05,
  1.2
);
/** Every rotation at rest */
const FLAT = poseOf(
  PARENTS.reduce<THREE.Quaternion[]>((list) => [...list, quat([0, 1, 0], 0)], [])
);

const layerScratch = createLayerBlendScratch();
const scratch = createRebaseScratch();

const combine = (pose: Float32Array, reference: Float32Array, isMeshSpace: boolean, weight = 1) => {
  const out = BASE.slice();
  layerScratch.input[LAYER_INPUT.WEIGHT] = weight;
  const mode = isMeshSpace ? LAYER_BLEND.ADDITIVE_MESH : LAYER_BLEND.ADDITIVE_LOCAL;
  blendLayerPose(out, pose, reference, null, mode, PARENTS, layerScratch);
  return out;
};

const rebase = (
  pose: Float32Array,
  reference: Float32Array,
  layerReference: Float32Array,
  isMeshSpace: boolean,
  degrees = 0
) => {
  const out = pose.slice();
  const turns = Float64Array.of(0, (degrees * Math.PI) / 180);
  rebaseAdditivePose(out, reference, layerReference, turns, 1, isMeshSpace, PARENTS, scratch);
  return out;
};

const getRotation = (pose: Float32Array, b: number) =>
  new THREE.Quaternion().fromArray(pose, b * 10 + 3);
const meshRotation = (pose: Float32Array, b: number): THREE.Quaternion =>
  PARENTS[b] < 0
    ? getRotation(pose, b)
    : meshRotation(pose, PARENTS[b]).multiply(getRotation(pose, b));
const degreesBetween = (a: THREE.Quaternion, b: THREE.Quaternion) => (a.angleTo(b) * 180) / Math.PI;

/** Two poses the same: rotations within 0.1° (float32), the rest to 5 places */
const expectSamePose = (a: Float32Array, b: Float32Array) => {
  PARENTS.forEach((_, bone) => {
    expect(degreesBetween(getRotation(a, bone), getRotation(b, bone))).toBeLessThan(0.1);
    for (const c of [0, 1, 2, 7, 8, 9]) expect(a[bone * 10 + c]).toBeCloseTo(b[bone * 10 + c], 5);
  });
};

/** Where the chest's up points in the root's space */
const getChestUp = (pose: Float32Array) =>
  new THREE.Vector3(0, 1, 0).applyQuaternion(meshRotation(pose, CHEST));

describe.each([
  { space: 'LOCAL', isMeshSpace: false },
  { space: 'MESH', isMeshSpace: true },
])('rebaseAdditivePose in $space', ({ isMeshSpace }) => {
  test.each([1, 0.4])(
    "combines over the layer's reference as the pose over its own (weight %s)",
    (weight) => {
      const rebased = rebase(POSE, REFERENCE, LAYER_REFERENCE, isMeshSpace);
      expectSamePose(
        combine(rebased, LAYER_REFERENCE, isMeshSpace, weight),
        combine(POSE, REFERENCE, isMeshSpace, weight)
      );
    }
  );

  test("a pose at its reference becomes the layer's: it adds nothing", () => {
    expectSamePose(rebase(REFERENCE, REFERENCE, LAYER_REFERENCE, isMeshSpace), LAYER_REFERENCE);
  });
});

describe("a difference's turn", () => {
  /** A chest leaning 30° back (its up toward -z) */
  const leaning = FLAT.slice();
  leaning.set(quat([1, 0, 0], -30).toArray(), CHEST * 10 + 3);

  test.each([
    { degrees: 0, x: 0, z: -0.5 },
    // From the left (+x, facing +z): leaning to the right
    { degrees: 90, x: -0.5, z: 0 },
    { degrees: 180, x: 0, z: 0.5 },
    { degrees: -90, x: 0.5, z: 0 },
  ])('a lean back turned $degrees° leans away from there', ({ degrees, x, z }) => {
    const up = getChestUp(rebase(leaning, FLAT, FLAT, true, degrees));
    expect(up.x).toBeCloseTo(x, 5);
    expect(up.z).toBeCloseTo(z, 5);
  });

  test('a twist about the up stays itself', () => {
    const twisting = FLAT.slice();
    twisting.set(quat([0, 1, 0], 40).toArray(), CHEST * 10 + 3);
    expectSamePose(rebase(twisting, FLAT, FLAT, true, 120), twisting);
  });

  test("local space doesn't read it", () => {
    expectSamePose(rebase(leaning, FLAT, FLAT, false, 90), leaning);
  });
});
