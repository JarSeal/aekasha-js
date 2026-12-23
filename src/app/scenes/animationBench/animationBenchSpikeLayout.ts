// The animation bench's WORKER_SPIKE path (p388 Phase 6, D14): the shared memory's layout, which
// the main thread's side (`animationBenchWorkerSpike.ts`) and the worker
// (`animationBenchSpikeWorker.ts`) both read. No imports: the worker loads it too.
//
// - `control` (Int32): the main thread's request (its frame number, counted up each frame and
//   notified), the triple buffer's state (the middle slot's index | FRESH), and the requests the
//   worker found already passed when it woke (it evaluates the newest, its advance summed).
// - `clock` (Float64): the main thread's animation clock at its request (s): the worker advances by
//   the difference from its last.
// - `facts` (Float64): per character the frame's Facts (`SPIKE_FACT`), written by the main thread
//   at its request.
// - `slots` (Float64): per pose slot its header (`SPIKE_SLOT`: the request it answers, the worker's
//   time), then per character its presentation's values.
// - `poses` (Float32): per slot every character's `worldMatrices`, back to back.

/** `control`'s slots */
export const SPIKE_CONTROL = {
  /** The main thread's frame number: counted up and notified each frame */
  REQUEST: 0,
  /** The triple buffer: the middle slot's index, | FRESH when the worker published it since the
   * main thread last took it */
  STATE: 1,
  /** Requests the worker woke to find already passed (it didn't keep up) */
  SKIPPED: 2,
  /** 1 once the worker's instances are made and it waits for requests */
  READY: 3,
  LENGTH: 4,
} as const;

/** The triple buffer's "published since taken" bit */
export const SPIKE_FRESH = 4;
/** The slots' index mask */
export const SPIKE_SLOT_MASK = 3;
/** Three pose slots: the worker's back one, the middle one, the main thread's front one */
export const SPIKE_SLOTS = 3;

/** A character's Facts in `facts` (the TOOLKIT path's per-frame Facts, `writeToolkitFacts`) */
export const SPIKE_FACT = {
  VELOCITY_FORWARD: 0,
  VELOCITY_LEFT: 1,
  INTENT_FORWARD: 2,
  INTENT_LEFT: 3,
  AIM_YAW: 4,
  AIM_PITCH: 5,
  HIT_YAW: 6,
  /** `TOOLKIT_HIT_AREAS`' index */
  HIT_AREA: 7,
  /** Counted up at each hit: the worker requests the action when it moves on */
  HIT_COUNT: 8,
  LENGTH: 9,
} as const;

/** A pose slot's header in `slots` */
export const SPIKE_SLOT = {
  /** The request it answers (-1: none yet) */
  REQUEST: 0,
  /** The worker's whole frame (the Facts, the evaluation, the poses written), ms */
  WORKER_MS: 1,
  /** ...of which the animation system, ms */
  WORKER_ANIM_MS: 2,
  LENGTH: 3,
} as const;

/** The presentation's slots copied (the engine's `PRESENTATION_COUNT`: the mount, the drift and
 * the tilt) */
export const SPIKE_PRESENTATION_FLOATS = 13;

/** The buffers, made by the main thread and posted to the worker */
export type SpikeBuffers = {
  control: SharedArrayBuffer;
  clock: SharedArrayBuffer;
  facts: SharedArrayBuffer;
  slots: SharedArrayBuffer;
  poses: SharedArrayBuffer;
};

/** A pose slot's floats in `slots`: its header and every character's presentation */
export const getSpikeSlotFloats = (count: number) =>
  SPIKE_SLOT.LENGTH + count * SPIKE_PRESENTATION_FLOATS;

/** The buffers for `count` characters of `boneCount` bones */
export const createSpikeBuffers = (count: number, boneCount: number): SpikeBuffers => ({
  control: new SharedArrayBuffer(SPIKE_CONTROL.LENGTH * 4),
  clock: new SharedArrayBuffer(8),
  facts: new SharedArrayBuffer(count * SPIKE_FACT.LENGTH * 8),
  slots: new SharedArrayBuffer(SPIKE_SLOTS * getSpikeSlotFloats(count) * 8),
  poses: new SharedArrayBuffer(SPIKE_SLOTS * count * boneCount * 16 * 4),
});

/** What the main thread posts to start the worker */
export type SpikeInit = {
  buffers: SpikeBuffers;
  count: number;
  /** The model's import, and every import its clip sets name, by id: its GLB's URL */
  importUrls: Record<string, string>;
  importId: string;
  /** The gathered graph, clip sets (by slot name: `locomotion`, `pistol`) and the rig's roles */
  graph: unknown;
  locomotion: unknown;
  pistol: unknown;
  roles: unknown;
};

/** The worker's messages: ready once its instances are made, or why it failed */
export type SpikeMessage =
  | { status: 'READY'; boneCount: number }
  | { status: 'FAILED'; error: string };
