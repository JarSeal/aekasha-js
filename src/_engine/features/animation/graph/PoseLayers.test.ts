import * as THREE from 'three/webgpu';
import { describe, expect, test } from 'vitest';
import { blendLayerPose, createLayerBlendScratch, LAYER_BLEND, LAYER_INPUT } from './PoseLayers';

const quat = (axis: [number, number, number], degrees: number) =>
  new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(...axis).normalize(),
    (degrees * Math.PI) / 180
  );

/** hips → spine1 → spine2 → head, an arm off spine2 and a leg off the hips, each with a rest
 * rotation of its own (the mesh space differs from the local one everywhere) */
const BONES = ['hips', 'spine1', 'spine2', 'head', 'arm', 'leg'];
const PARENTS = Int16Array.of(-1, 0, 1, 2, 2, 0);
const [HIPS, SPINE1, SPINE2, HEAD, ARM, LEG] = BONES.keys();
const REST_ROTATIONS = [
  quat([0, 1, 0], 10),
  quat([1, 0, 0], -8),
  quat([0, 0, 1], 12),
  quat([1, 1, 0], 20),
  quat([0, 0, 1], 80),
  quat([1, 0, 0], 175),
];
const REST = new Float32Array(BONES.length * 10);
BONES.forEach((_, b) => {
  REST.set([0, b === HIPS ? 1 : 0.25, 0.02 * b, ...REST_ROTATIONS[b].toArray(), 1, 1, 1], b * 10);
});

const getRotation = (pose: Float32Array, b: number) =>
  new THREE.Quaternion().fromArray(pose, b * 10 + 3);

const setRotation = (pose: Float32Array, b: number, q: THREE.Quaternion) => {
  pose.set(q.toArray(), b * 10 + 3);
};

/** A bone's rotation in the root's space */
const meshRotation = (pose: Float32Array, b: number): THREE.Quaternion => {
  const local = getRotation(pose, b);
  return PARENTS[b] < 0 ? local : meshRotation(pose, PARENTS[b]).multiply(local);
};

/** Degrees two rotations may differ by: the poses are float32, and `angleTo`'s acos near 1 turns
 * their rounding into a few hundredths of a degree */
const ANGLE_TOLERANCE = 0.1;

/** The angle between two rotations, degrees (q and -q the same) */
const degreesBetween = (a: THREE.Quaternion, b: THREE.Quaternion) => (a.angleTo(b) * 180) / Math.PI;

const scratch = createLayerBlendScratch();

const blend = (
  base: Float32Array,
  layer: Float32Array,
  mode: number,
  {
    weight = 1,
    mask = null,
    reference = null,
  }: {
    weight?: number;
    mask?: number[] | null;
    reference?: Float32Array | null;
  } = {}
) => {
  scratch.input[LAYER_INPUT.WEIGHT] = weight;
  blendLayerPose(
    base,
    layer,
    reference,
    mask ? Float32Array.from(mask) : null,
    mode,
    PARENTS,
    scratch
  );
  return base;
};

/** The base: the hips turned 90° about y and moved, the leg bent */
const makeBase = () => {
  const base = REST.slice();
  setRotation(base, HIPS, quat([0, 1, 0], 90).multiply(REST_ROTATIONS[HIPS]));
  setRotation(base, LEG, REST_ROTATIONS[LEG].clone().multiply(quat([1, 0, 0], 30)));
  base[HIPS * 10] = 0.4;
  return base;
};

/** The layer: the spine bent 40° about x, the head turned, the arm raised, moved and scaled */
const makeLayer = () => {
  const layer = REST.slice();
  setRotation(layer, SPINE1, REST_ROTATIONS[SPINE1].clone().multiply(quat([1, 0, 0], 40)));
  setRotation(layer, HEAD, REST_ROTATIONS[HEAD].clone().multiply(quat([0, 1, 0], -25)));
  setRotation(layer, ARM, REST_ROTATIONS[ARM].clone().multiply(quat([0, 0, 1], -60)));
  layer.set([0.3, 0.1, -0.2], ARM * 10);
  layer.set([2, 2, 2], ARM * 10 + 7);
  return layer;
};

/** The upper body from spine1, the arm at half */
const UPPER = [0, 1, 1, 1, 0.5, 0];

describe('an override layer, local', () => {
  test('a bone at 0 keeps the base, at 1 takes the layer, at 0.5 is halfway', () => {
    const base = makeBase();
    const layer = makeLayer();
    const result = blend(base.slice(), layer, LAYER_BLEND.OVERRIDE_LOCAL, { mask: UPPER });
    for (const b of [HIPS, LEG]) {
      expect([...result.subarray(b * 10, b * 10 + 10)]).toEqual([
        ...base.subarray(b * 10, b * 10 + 10),
      ]);
    }
    for (const b of [SPINE1, SPINE2, HEAD]) {
      expect(degreesBetween(getRotation(result, b), getRotation(layer, b))).toBeLessThan(
        ANGLE_TOLERANCE
      );
    }
    const toBase = degreesBetween(getRotation(result, ARM), getRotation(base, ARM));
    const toLayer = degreesBetween(getRotation(result, ARM), getRotation(layer, ARM));
    expect(toBase).toBeCloseTo(30, 2);
    expect(toLayer).toBeCloseTo(30, 2);
    expect(result[ARM * 10]).toBeCloseTo(0.15);
    expect(result[ARM * 10 + 7]).toBeCloseTo(1.5);
  });

  test("the layer's weight scales the mask; 0 changes nothing", () => {
    const base = makeBase();
    const result = blend(base.slice(), makeLayer(), LAYER_BLEND.OVERRIDE_LOCAL, {
      weight: 0.5,
      mask: UPPER,
    });
    expect(degreesBetween(getRotation(result, SPINE1), getRotation(base, SPINE1))).toBeCloseTo(
      20,
      2
    );
    expect(result[ARM * 10 + 7]).toBeCloseTo(1.25);
    const untouched = blend(base.slice(), makeLayer(), LAYER_BLEND.OVERRIDE_LOCAL, { weight: 0 });
    expect(untouched).toEqual(base);
  });

  test("a rotation's sign doesn't matter", () => {
    const layer = makeLayer();
    const flipped = layer.slice();
    setRotation(
      flipped,
      ARM,
      getRotation(layer, ARM).set(
        -layer[ARM * 10 + 3],
        -layer[ARM * 10 + 4],
        -layer[ARM * 10 + 5],
        -layer[ARM * 10 + 6]
      )
    );
    const a = blend(makeBase(), layer, LAYER_BLEND.OVERRIDE_LOCAL, { mask: UPPER });
    const b = blend(makeBase(), flipped, LAYER_BLEND.OVERRIDE_LOCAL, { mask: UPPER });
    expect(degreesBetween(getRotation(a, ARM), getRotation(b, ARM))).toBeLessThan(ANGLE_TOLERANCE);
  });
});

describe('an override layer, mesh space', () => {
  test("a bone at 1 takes the layer's mesh rotation, whatever the hips under it do", () => {
    const base = makeBase();
    const layer = makeLayer();
    const result = blend(base.slice(), layer, LAYER_BLEND.OVERRIDE_MESH, { mask: UPPER });
    for (const b of [SPINE1, SPINE2, HEAD]) {
      expect(degreesBetween(meshRotation(result, b), meshRotation(layer, b))).toBeLessThan(
        ANGLE_TOLERANCE
      );
    }
    // Outside the mask, as the base
    expect(degreesBetween(getRotation(result, HIPS), getRotation(base, HIPS))).toBeLessThan(
      ANGLE_TOLERANCE
    );
    expect(degreesBetween(getRotation(result, LEG), getRotation(base, LEG))).toBeLessThan(
      ANGLE_TOLERANCE
    );
    // Local: the head's direction turns with the base's hips
    const local = blend(base.slice(), layer, LAYER_BLEND.OVERRIDE_LOCAL, { mask: UPPER });
    expect(degreesBetween(meshRotation(local, HEAD), meshRotation(layer, HEAD))).toBeGreaterThan(
      45
    );
  });

  test('a bone at 0.5 is halfway between the two mesh rotations; a bone at 0 follows its parent', () => {
    const base = makeBase();
    const layer = makeLayer();
    const result = blend(base.slice(), layer, LAYER_BLEND.OVERRIDE_MESH, {
      mask: [0, 0.5, 0, 0, 0, 0],
    });
    const mesh = meshRotation(result, SPINE1);
    const toBase = degreesBetween(mesh, meshRotation(base, SPINE1));
    const toLayer = degreesBetween(mesh, meshRotation(layer, SPINE1));
    expect(toBase).toBeGreaterThan(1);
    expect(toBase).toBeCloseTo(toLayer, 2);
    // spine2's local rotation kept
    expect(degreesBetween(getRotation(result, SPINE2), getRotation(base, SPINE2))).toBeLessThan(
      ANGLE_TOLERANCE
    );
  });
});

describe('an additive layer', () => {
  /** The reference: the rest pose with the arm raised (a pose of its own, not the rest) */
  const makeReference = () => {
    const reference = REST.slice();
    setRotation(reference, ARM, REST_ROTATIONS[ARM].clone().multiply(quat([0, 1, 0], 15)));
    return reference;
  };

  test('a layer equal to its reference adds nothing', () => {
    const base = makeBase();
    const reference = makeReference();
    for (const mode of [LAYER_BLEND.ADDITIVE_LOCAL, LAYER_BLEND.ADDITIVE_MESH]) {
      const result = blend(base.slice(), reference, mode, { reference });
      for (let i = 0; i < base.length; i++) expect(result[i]).toBeCloseTo(base[i], 5);
    }
  });

  test('local: the difference added in each bone, by weight', () => {
    const reference = makeReference();
    const layer = reference.slice();
    setRotation(layer, SPINE1, getRotation(reference, SPINE1).multiply(quat([1, 0, 0], 30)));
    layer[HIPS * 10 + 1] += 0.1;
    layer.set([2, 2, 2], HEAD * 10 + 7);
    const base = makeBase();
    const full = blend(base.slice(), layer, LAYER_BLEND.ADDITIVE_LOCAL, { reference });
    const expected = getRotation(base, SPINE1).multiply(quat([1, 0, 0], 30));
    expect(degreesBetween(getRotation(full, SPINE1), expected)).toBeLessThan(ANGLE_TOLERANCE);
    expect(full[HIPS * 10 + 1]).toBeCloseTo(base[HIPS * 10 + 1] + 0.1);
    expect(full[HEAD * 10 + 8]).toBeCloseTo(2);
    // The untouched bones as the base
    expect(degreesBetween(getRotation(full, ARM), getRotation(base, ARM))).toBeLessThan(
      ANGLE_TOLERANCE
    );

    const half = blend(base.slice(), layer, LAYER_BLEND.ADDITIVE_LOCAL, {
      reference,
      weight: 0.5,
    });
    expect(degreesBetween(getRotation(half, SPINE1), getRotation(base, SPINE1))).toBeCloseTo(15, 2);
    expect(half[HIPS * 10 + 1]).toBeCloseTo(base[HIPS * 10 + 1] + 0.05);
    expect(half[HEAD * 10 + 8]).toBeCloseTo(1.5);
  });

  test("mesh: the difference's rotation about the root's axes, applied once down the chain", () => {
    const reference = REST.slice();
    const layer = makeLayer();
    const base = makeBase();
    const result = blend(base.slice(), layer, LAYER_BLEND.ADDITIVE_MESH, {
      reference,
      mask: UPPER,
    });
    for (const b of [SPINE1, SPINE2, HEAD]) {
      // Each bone's mesh difference holds its parents': applied to the base's own mesh rotation
      const difference = meshRotation(layer, b).multiply(meshRotation(reference, b).invert());
      const expected = difference.multiply(meshRotation(base, b));
      expect(degreesBetween(meshRotation(result, b), expected)).toBeLessThan(ANGLE_TOLERANCE);
    }
    const local = blend(base.slice(), layer, LAYER_BLEND.ADDITIVE_LOCAL, {
      reference,
      mask: UPPER,
    });
    expect(
      degreesBetween(meshRotation(local, SPINE1), meshRotation(result, SPINE1))
    ).toBeGreaterThan(10);
  });

  test('without a reference, an additive layer adds nothing', () => {
    const base = makeBase();
    expect(blend(base.slice(), makeLayer(), LAYER_BLEND.ADDITIVE_LOCAL)).toEqual(base);
  });
});
