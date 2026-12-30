import type { ECSWorld } from 'aekasha';
import { requestAnimationAction, setAnimationFact, setAnimationTarget } from 'aekasha/animation';
import { SPIKE_FACT } from './animationBenchSpikeLayout';

// The TOOLKIT path's script (p388 Phase 1): what each character does, by its index (a group of
// six, `TOOLKIT_GROUPS`), on the bench's frame clock, the same on every run, so a count's mix is
// the same whatever the model. A game's crowd, roughly: a sixth standing, walking, jogging, aiming
// the pistol standing, aiming it walking, and jogging out of breath (the `breath` layer). The moving
// ones turn their velocity round the blend space (about a turn in 25 s, each from its own angle),
// so the 2D blend's triangles change; everyone takes a hit every 3 s, each at its own offset (the
// `hit` layer plays about a sixth of the time), from a side and an area that change each time.
//
// Facts that don't change are written once (`writeToolkitStartFacts`); a frame writes the
// velocity, the intent and the aim (`writeToolkitFacts`): what a game's fact source would. No
// double crosses a call into it: the clock comes in `script.time`. With bodies (the CHARACTERS
// path, `hasBodies`) the character's fact source writes the locomotion Facts, and the bodies
// move by `animationBenchBodiesScript.ts`' intents: this writes only the app's Facts (the stance,
// the exertion, the aim and the hits), the groups the same. The WORKER_SPIKE path (p388 Phase 6)
// writes the same frame as values into shared memory (`writeToolkitFactValues`), which its worker
// sets: keep the two alike. With `ik` (`?animBenchIk=true`, TOOLKIT only; p403 Phase 3) the graph's
// `AIM_IK` and `LOOK_AT` run too: the aimers' `aim` target follows their Facts' sweep 5 m out
// (their pistol's muzzle the `barrel`, set once by the toolkit path), and everyone's `lookAt` is
// a point ahead that wanders, so each character turns its head every frame.

/** The six groups, `index % 6` */
export const TOOLKIT_GROUPS = ['IDLE', 'WALK', 'JOG', 'AIM', 'AIM_WALK', 'JOG_TIRED'] as const;

type ToolkitGroup = (typeof TOOLKIT_GROUPS)[number];

const WALK_SPEED = 1.4;
const JOG_SPEED = 4;
/** How fast a mover's velocity turns (rad/s) */
const TURN_RATE = 0.25;
/** The aim's sweep: yaw and pitch amplitude (rad) and rate */
const AIM_YAW = 0.8;
const AIM_PITCH = 0.4;
const AIM_RATE = 0.7;
const HIT_PERIOD = 3;
/** The IK targets (`ik`): the aim's distance and height over the root, and the look's point
 * ahead, its sweep and height (m) */
const AIM_DISTANCE = 5;
const AIM_HEIGHT = 1.35;
const LOOK_AHEAD = 3;
const LOOK_SWEEP = 2;
const LOOK_HEIGHT = 1.6;
/** The hits' areas, in turn */
export const TOOLKIT_HIT_AREAS = [
  'CHEST',
  'HEAD',
  'STOMACH',
  'LEFT_SHOULDER',
  'RIGHT_SHOULDER',
] as const;

/** A character's group (`TOOLKIT_GROUPS`) */
export const groupOf = (index: number): ToolkitGroup =>
  TOOLKIT_GROUPS[index % TOOLKIT_GROUPS.length];

/** A group's speed (m/s) */
export const speedOf = (group: ToolkitGroup) =>
  group === 'WALK' || group === 'AIM_WALK'
    ? WALK_SPEED
    : group === 'JOG' || group === 'JOG_TIRED'
      ? JOG_SPEED
      : 0;

/**
 * The Facts a character's group keeps: its speed and gait, grounded (without bodies), its stance
 * and its exertion.
 */
export const writeToolkitStartFacts = (
  entityId: number,
  index: number,
  world: ECSWorld,
  hasBodies: boolean
) => {
  const group = groupOf(index);
  const speed = speedOf(group);
  setAnimationFact(
    entityId,
    'stance',
    group === 'AIM' || group === 'AIM_WALK' ? 'PISTOL' : 'UNARMED',
    world
  );
  setAnimationFact(entityId, 'exertion', group === 'JOG_TIRED' ? 1 : 0, world);
  if (hasBodies) return;
  setAnimationFact(entityId, 'isGrounded', true, world);
  setAnimationFact(entityId, 'speed', speed, world);
  setAnimationFact(entityId, 'targetSpeed', speed, world);
  setAnimationFact(entityId, 'intentAmount', speed > 0 ? 1 : 0, world);
  setAnimationFact(
    entityId,
    'locomotionState',
    speed === 0 ? 'IDLE' : speed > WALK_SPEED ? 'RUN' : 'WALK',
    world
  );
};

/** The IK targets' point: a class of its own, since an `{ x, y, z }` literal shares its hidden
 * class with every other in the program, whose fields some code widens, and a double stored in a
 * widened field is boxed (an allocation a store; the engine's `FootPoint` is the same fix) */
class TargetPoint {
  x = 0;
  y = 0;
  z = 0;
}

/** The script's state: the clock (s, set by the driver), each character's last hit cycle, and
 * whether bodies move them (their fact source writes the locomotion Facts) */
export type ToolkitScript = {
  time: Float64Array;
  hasBodies: boolean;
  hitCycles: Int32Array;
  world: ECSWorld;
  hitOptions: { world: ECSWorld };
  /** Whether the IK targets are written (`ik`) */
  isIk: boolean;
  /** The world target the IK writes reuse */
  target: { position: TargetPoint };
};

/** A script for `count` characters, writing the IK targets with `isIk` */
export const createToolkitScript = (
  count: number,
  world: ECSWorld,
  hasBodies: boolean,
  isIk = false
): ToolkitScript => ({
  time: new Float64Array(1),
  hasBodies,
  hitCycles: new Int32Array(count).fill(-1),
  world,
  hitOptions: { world },
  isIk,
  target: { position: new TargetPoint() },
});

/**
 * A character's IK targets (`ik`): an aimer's `aim` along its Facts' sweep, `AIM_DISTANCE` out
 * from `AIM_HEIGHT` over its root (facing +z, the yaw positive left), and everyone's `lookAt`
 * `LOOK_AHEAD` in front, wandering `LOOK_SWEEP` either side. No allocation: `script.target` is
 * written in place and copied by the call.
 */
const writeToolkitIkTargets = (
  script: ToolkitScript,
  entityId: number,
  index: number,
  root: { x: number; y: number; z: number }
) => {
  const { world, target } = script;
  const time = script.time[0];
  const at = target.position;
  const group = groupOf(index);
  if (group === 'AIM' || group === 'AIM_WALK') {
    const phase = AIM_RATE * time + index;
    const yaw = AIM_YAW * Math.sin(phase);
    const pitch = AIM_PITCH * Math.sin(phase * 0.6);
    at.x = root.x + AIM_DISTANCE * Math.sin(yaw) * Math.cos(pitch);
    at.y = root.y + AIM_HEIGHT + AIM_DISTANCE * Math.sin(pitch);
    at.z = root.z + AIM_DISTANCE * Math.cos(yaw) * Math.cos(pitch);
    setAnimationTarget(entityId, 'aim', target, world);
  }
  at.x = root.x + LOOK_SWEEP * Math.sin(0.5 * time + index);
  at.y = root.y + LOOK_HEIGHT;
  at.z = root.z + LOOK_AHEAD;
  setAnimationTarget(entityId, 'lookAt', target, world);
};

/**
 * A character's frame: its velocity and intent, its aim (and with `isIk` its IK targets, from
 * `root`, its place), and its hit when one is due
 */
export const writeToolkitFacts = (
  script: ToolkitScript,
  entityId: number,
  index: number,
  root?: { x: number; y: number; z: number }
) => {
  const { world } = script;
  const time = script.time[0];
  const group = groupOf(index);
  const speed = speedOf(group);
  if (speed > 0 && !script.hasBodies) {
    const angle = TURN_RATE * time + index * 0.7;
    const forward = Math.cos(angle);
    const left = Math.sin(angle);
    setAnimationFact(entityId, 'velocityForward', speed * forward, world);
    setAnimationFact(entityId, 'velocityLeft', speed * left, world);
    setAnimationFact(entityId, 'intentForward', forward, world);
    setAnimationFact(entityId, 'intentLeft', left, world);
  }
  if (group === 'AIM' || group === 'AIM_WALK') {
    const phase = AIM_RATE * time + index;
    setAnimationFact(entityId, 'aimYaw', AIM_YAW * Math.sin(phase), world);
    setAnimationFact(entityId, 'aimPitch', AIM_PITCH * Math.sin(phase * 0.6), world);
  }
  if (script.isIk && root) writeToolkitIkTargets(script, entityId, index, root);
  const cycle = Math.floor((time + ((index * 0.37) % HIT_PERIOD)) / HIT_PERIOD);
  if (cycle !== script.hitCycles[index]) {
    const isFirst = script.hitCycles[index] < 0;
    script.hitCycles[index] = cycle;
    // Not at the start: the first frame isn't a hit
    if (isFirst) return;
    const side = (cycle * 3 + index) % 8;
    setAnimationFact(entityId, 'hitYaw', (side * Math.PI) / 4 - Math.PI, world);
    setAnimationFact(
      entityId,
      'hitArea',
      TOOLKIT_HIT_AREAS[(cycle + index) % TOOLKIT_HIT_AREAS.length],
      world
    );
    requestAnimationAction(entityId, 'hit', script.hitOptions);
  }
};

/**
 * The WORKER_SPIKE path's frame (p388 Phase 6): `writeToolkitFacts`' Facts as values into a
 * character's slots of `facts` (`SPIKE_FACT`, from `base`), for the worker to set. The same
 * values on the same frames: the movers' velocity and intent, the aimers' aim, and at a hit its yaw
 * and area with the hit count moved on.
 */
export const writeToolkitFactValues = (
  script: ToolkitScript,
  index: number,
  facts: Float64Array,
  base: number
) => {
  const time = script.time[0];
  const group = groupOf(index);
  const speed = speedOf(group);
  if (speed > 0) {
    const angle = TURN_RATE * time + index * 0.7;
    const forward = Math.cos(angle);
    const left = Math.sin(angle);
    facts[base + SPIKE_FACT.VELOCITY_FORWARD] = speed * forward;
    facts[base + SPIKE_FACT.VELOCITY_LEFT] = speed * left;
    facts[base + SPIKE_FACT.INTENT_FORWARD] = forward;
    facts[base + SPIKE_FACT.INTENT_LEFT] = left;
  }
  if (group === 'AIM' || group === 'AIM_WALK') {
    const phase = AIM_RATE * time + index;
    facts[base + SPIKE_FACT.AIM_YAW] = AIM_YAW * Math.sin(phase);
    facts[base + SPIKE_FACT.AIM_PITCH] = AIM_PITCH * Math.sin(phase * 0.6);
  }
  const cycle = Math.floor((time + ((index * 0.37) % HIT_PERIOD)) / HIT_PERIOD);
  if (cycle !== script.hitCycles[index]) {
    const isFirst = script.hitCycles[index] < 0;
    script.hitCycles[index] = cycle;
    if (isFirst) return;
    const side = (cycle * 3 + index) % 8;
    facts[base + SPIKE_FACT.HIT_YAW] = (side * Math.PI) / 4 - Math.PI;
    facts[base + SPIKE_FACT.HIT_AREA] = (cycle + index) % TOOLKIT_HIT_AREAS.length;
    facts[base + SPIKE_FACT.HIT_COUNT]++;
  }
};
