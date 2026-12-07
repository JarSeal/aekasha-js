/**
 * A GLB's animation step (p381 Phase 1) as the pipeline keys and records it: its version and its
 * stats. Apart from `gltfAnimation.ts`, which loads gltf-transform: the pipeline computes a key
 * without loading it.
 */

/**
 * Bump when what the step writes changes for the same file and settings: the cache key has it
 * (only for a file with animations). 2: a file without primitives keeps its skin (`gltf.ts`'
 * `compressGeometry`), so it changed every clip GLB's output. 3: the error-bounded resample
 * (`gltfResample.ts`).
 */
export const GLTF_ANIMATION_VERSION = 3;

/** What the step did, as the lock records it */
export type GLTFAnimationStats = {
  /** The file's clips and the ones kept; `dropped` names the ones the keep-list removed */
  clips: { in: number; out: number; dropped: string[] };
  /** Channels before and after; `constant` counts the ones dropped as constant at rest */
  channels: { in: number; out: number; constant: number };
  /** Keyframes summed over the samplers, before and after */
  keyframes: { in: number; out: number };
  /** `CUBICSPLINE` samplers baked into `LINEAR` ones */
  cubicBaked: number;
  /** The samplers' accessors (times and values, each counted once), before and after */
  bytes: { in: number; out: number };
};

/**
 * The step's line in the run's output: `clips 120 → 40, channels 7800 → 1910, 16.0 MB → 1.2 MB`
 * @param formatBytes The run's byte format (`report.ts`' `formatBytes`)
 */
export const describeAnimation = (
  { clips, channels, bytes }: GLTFAnimationStats,
  formatBytes: (bytes: number) => string
) => {
  const clipText =
    clips.in === clips.out ? `${clips.in} clips` : `clips ${clips.in} → ${clips.out}`;
  const channelText =
    channels.in === channels.out ? '' : `, channels ${channels.in} → ${channels.out}`;
  const bytesText =
    bytes.in === bytes.out ? '' : `, ${formatBytes(bytes.in)} → ${formatBytes(bytes.out)}`;
  return `${clipText}${channelText}${bytesText}`;
};
