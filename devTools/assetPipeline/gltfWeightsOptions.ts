/**
 * A skinned GLB's weights step (p381 Phase 1) as the pipeline keys and reports it: its version,
 * its tolerance and its warning. Apart from `gltfWeights.ts`, which loads gltf-transform: the
 * pipeline computes a key without loading it.
 */

/**
 * Bump when what the step writes changes for the same file and settings: the cache key has it
 * (only for a skinned file whose geometry is quantized).
 */
export const GLTF_WEIGHTS_VERSION = 1;

/**
 * The most a vertex's influence may change, as a share of its weights (1: the whole vertex): 1 %
 * moves a vertex half a metre from a bone turned 90° by about 7 mm. The step's own rounding keeps
 * each weight within one step (8 bits: 1/255, 0.39 %), so only something after it (gltf-transform
 * 4.5.1's renormalization wrapping a weight, `WeightQuantizationCheck.unnormalized`) gets past it.
 * Before the step, gltf-transform's rounding alone measured at most 0.58 % with 4 influences and
 * 0.68 % with 5 on 20,000 random vertices, and wrapped 2 of 1,000 vertices with 8.
 */
export const WEIGHT_TOLERANCE = 0.01;

/**
 * One mesh's result: its skinned vertices, how many moved past the tolerance, how many of those
 * no longer sum to 1, and the largest change
 */
export type WeightQuantizationCheck = {
  mesh: string;
  vertices: number;
  over: number;
  /**
   * gltf-transform 4.5.1's renormalization adds the rounding's leftover to the smallest weight,
   * which wraps in its integer array when it goes below 0 (a 1-step weight and a leftover of −2
   * become 255): the vertex's weights then sum to about 2.
   */
  unnormalized: number;
  max: number;
};

/** The warning for a mesh past the tolerance, naming the fix */
export const describeWeightQuantization = (check: WeightQuantizationCheck, bits: number) => {
  const unnormalized = check.unnormalized
    ? `, ${check.unnormalized} of them no longer summing to 1 (gltf-transform's renormalization wraps a small weight below 0)`
    : '';
  return `mesh "${check.mesh}": ${bits}-bit skin weights move ${check.over} of ${check.vertices} vertices' influences by more than ${WEIGHT_TOLERANCE} (at most ${check.max.toFixed(3)}${unnormalized}): give its importedAsset JSON "optimize": { "mesh": { "weightBits": 16 } }, or "quantize": false`;
};
