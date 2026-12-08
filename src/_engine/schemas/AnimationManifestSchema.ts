import { z } from 'zod';

// The animation manifest (p380 D5, p381 Phase 1): what an imported GLB's skeletons and clips are,
// written by the asset pipeline (devTools/assetPipeline/gltfAnimationManifest.ts) with the
// output's lock entry and into the development data, so tools read a file's bones and clips
// without parsing it. Import-free but zod: the pipeline builds it in Node. Version 2 (p382 Phase
// 2): a rest TRS the writer leaves out (within 1e-5 of its default) is the default.

/**
 * Bump on a change to {@link AnimationManifestSchema} or to how it's computed: in the asset
 * pipeline's cache key of a GLB with skins or animations, so those are built again.
 * @internal
 */
export const ANIMATION_MANIFEST_FORMAT_VERSION = 2;

const Vec3Schema = z.tuple([z.number(), z.number(), z.number()]);

const IndexSchema = z.number().int().min(-1);

const AnimationManifestNodeSchema = z.object({
  /** The node's name in the file (three's GLTFLoader may rename it: map by `index`). */
  name: z.string().describe("The node's name in the file (GLTFLoader may rename it)."),
  /** The node's index in the file's `nodes`. */
  index: z.number().int().min(0).describe("The node's index in the file's nodes."),
  /** Its parent's index in the manifest's `nodes`, -1 for a scene root. */
  parent: IndexSchema.describe("Its parent's index in the manifest's nodes, -1 for a scene root."),
  /** The rest translation (its node's). */
  translation: Vec3Schema.describe('The rest translation.'),
  /** The rest rotation, a quaternion (x, y, z, w). */
  rotation: z
    .tuple([z.number(), z.number(), z.number(), z.number()])
    .describe('The rest rotation, a quaternion (x, y, z, w).'),
  /** The rest scale. */
  scale: Vec3Schema.describe('The rest scale.'),
});

const AnimationManifestSkinSchema = z.object({
  /** The skin's name in the file. */
  name: z.string().describe("The skin's name in the file."),
  /** Its joints in the skin's order (what `JOINTS_n` index), as indices into the manifest's
   * `nodes`. */
  joints: z
    .array(z.number().int().min(0))
    .describe("Its joints in the skin's order, as indices into the manifest's nodes."),
  /** Its root joint (the first joint whose parent isn't one), an index into `nodes`. */
  root: z.number().int().min(0).describe("Its root joint, an index into the manifest's nodes."),
});

const AnimationManifestRootMotionSchema = z.object({
  /** The root node's translation at the clip's end less its start, in its parent's space. */
  delta: Vec3Schema.describe(
    "The root's translation at the end less the start, in its parent's space."
  ),
  /** The root's path length on the ground plane (x, z) over the clip, in metres. */
  distance: z.number().describe("The root's path length on the ground plane (x, z), in metres."),
  /** `distance` over the clip's duration, in metres per second. */
  speed: z.number().describe('distance over the duration, in metres per second.'),
  /** The root's yaw (its rotation's twist about its parent's y) at the end less the start,
   * unwrapped, in radians: positive turns +z towards +x, the character's left. */
  turn: z
    .number()
    .describe(
      "The root's yaw at the end less the start, unwrapped, in radians: positive turns +z towards +x (left)."
    ),
});

const AnimationManifestClipSchema = z.object({
  /** The clip's (glTF animation's) name. */
  name: z.string().describe("The clip's name."),
  /** Its last key's time less its first's, in seconds. */
  duration: z.number().describe("Its last key's time less its first's, in seconds."),
  /** Its first key's time when it isn't 0. */
  start: z.number().optional().describe("Its first key's time, when it isn't 0."),
  /** The source's keys per second (its most common key interval's), null for single keys. */
  frameRate: z
    .number()
    .nullable()
    .describe(
      "The source's keys per second (its most common key interval's), null for single keys."
    ),
  /** `duration` × `frameRate`, rounded: 30 for a one-second clip at 30 fps. */
  frames: z.number().int().describe('duration × frameRate, rounded.'),
  /** Its channels in the file (after the pipeline's cleanup). */
  tracks: z.number().int().describe('Its channels in the file.'),
  /** What the root node does over the clip (a missing track: nothing); absent without a root. */
  rootMotion: AnimationManifestRootMotionSchema.optional().describe(
    'What the root node does over the clip; absent without a root.'
  ),
});

/**
 * An imported GLB's animation manifest: its nodes that a skin joins or a clip animates and their
 * ancestors (in the file's order), its skins, its root node and its clips.
 * @internal
 */
export const AnimationManifestSchema = z
  .object({
    /** {@link ANIMATION_MANIFEST_FORMAT_VERSION} when written. */
    version: z.number().int().describe('The format version.'),
    /** The skin joints, the animated nodes and their ancestors, in the file's order. */
    nodes: z
      .array(AnimationManifestNodeSchema)
      .describe('The skin joints, the animated nodes and their ancestors, in the file order.'),
    /** The file's skins. */
    skins: z.array(AnimationManifestSkinSchema).describe("The file's skins."),
    /** The node root motion is read from, an index into `nodes`, -1 for none: the first skin's
     * root joint, else the shallowest animated node. */
    root: IndexSchema.describe(
      "The root motion node, an index into nodes (-1: none): the first skin's root joint, else the shallowest animated node."
    ),
    /** The file's clips, in its order. */
    clips: z.array(AnimationManifestClipSchema).describe("The file's clips, in its order."),
  })
  .describe("Set by the gatherer (development data): the GLB's skeletons and clips.");

/**
 * An imported GLB's skeletons and clips, as the asset pipeline describes them.
 * @internal
 */
export type AnimationManifest = z.infer<typeof AnimationManifestSchema>;

/**
 * A clip in an {@link AnimationManifest}.
 * @internal
 */
export type AnimationManifestClip = z.infer<typeof AnimationManifestClipSchema>;
