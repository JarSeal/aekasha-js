import type { ECSWorld } from 'aekasha';
import { requestAnimationAction, setAnimationFact } from 'aekasha/animation';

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
// the exertion, the aim and the hits), the groups the same.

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
const HIT_AREAS = ['CHEST', 'HEAD', 'STOMACH', 'LEFT_SHOULDER', 'RIGHT_SHOULDER'] as const;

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

/** The script's state: the clock (s, set by the driver), each character's last hit cycle, and
 * whether bodies move them (their fact source writes the locomotion Facts) */
export type ToolkitScript = {
  time: Float64Array;
  hasBodies: boolean;
  hitCycles: Int32Array;
  world: ECSWorld;
  hitOptions: { world: ECSWorld };
};

/** A script for `count` characters */
export const createToolkitScript = (
  count: number,
  world: ECSWorld,
  hasBodies: boolean
): ToolkitScript => ({
  time: new Float64Array(1),
  hasBodies,
  hitCycles: new Int32Array(count).fill(-1),
  world,
  hitOptions: { world },
});

/** A character's frame: its velocity and intent, its aim, and its hit when one is due */
export const writeToolkitFacts = (script: ToolkitScript, entityId: number, index: number) => {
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
  const cycle = Math.floor((time + ((index * 0.37) % HIT_PERIOD)) / HIT_PERIOD);
  if (cycle !== script.hitCycles[index]) {
    const isFirst = script.hitCycles[index] < 0;
    script.hitCycles[index] = cycle;
    // Not at the start: the first frame isn't a hit
    if (isFirst) return;
    const side = (cycle * 3 + index) % 8;
    setAnimationFact(entityId, 'hitYaw', (side * Math.PI) / 4 - Math.PI, world);
    setAnimationFact(entityId, 'hitArea', HIT_AREAS[(cycle + index) % HIT_AREAS.length], world);
    requestAnimationAction(entityId, 'hit', script.hitOptions);
  }
};
