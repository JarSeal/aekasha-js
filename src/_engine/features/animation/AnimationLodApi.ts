// Animation LOD's API (p388 D8-D12): the preset, the def's check and `setAnimationLod`. Opt-in:
// without `AppConfig.animation.lod` and with no instance given one, every instance is evaluated
// every frame. Small and three-free (it comes with a scene that calls it); the significance, the
// def's resolve and the gate are the evaluator's lazy chunk's (`AnimationLod.ts`).
import { getECSWorld, type ECSWorld } from '../../kernel/ecs/ECS';
import { ComponentType } from '../../kernel/ecs/ECSCoreComponents';
import { lwarn } from '../../utils/Logger';
import type { AnimationLodDef, AnimationLodDropEntry } from './AnimationTypes';

/** Whether a value is a whole number, 1 or more */
const isRate = (rate: unknown) => typeof rate === 'number' && Number.isInteger(rate) && rate >= 1;

/** What's wrong with a level's `drop`, null for nothing (its roles are checked at the resolve) */
const getDropProblem = (drop: unknown): string | null => {
  if (!Array.isArray(drop)) return "isn't a list";
  for (let i = 0; i < drop.length; i++) {
    const entry = drop[i] as Partial<AnimationLodDropEntry> | null;
    if (typeof entry !== 'object' || entry === null) return `entry ${i} isn't an object`;
    const { role, bone, children, weight } = entry;
    const isRole = typeof role === 'string' && role.length > 0;
    const isBone = typeof bone === 'string' && bone.length > 0;
    if (isRole === isBone || (role !== undefined && !isRole) || (bone !== undefined && !isBone)) {
      return `entry ${i} doesn't name one role or bone`;
    }
    if (children !== undefined && typeof children !== 'boolean') {
      return `entry ${i}'s children isn't a boolean`;
    }
    if (weight !== undefined && !(typeof weight === 'number' && weight >= 0 && weight <= 1)) {
      return `entry ${i}'s weight isn't in [0, 1]`;
    }
  }
  return null;
};

/**
 * What's wrong with an animation LOD def, null for nothing: levels, each a finite `screenSize` 0
 * or more, strictly descending, a whole-number `rate`, 1 or more, and a `drop` of entries each
 * naming one role or bone (a `children` boolean, a `weight` in [0, 1]); `offScreen.rate` the same;
 * `hysteresis` in [0, 1).
 * @internal
 */
export const getAnimationLodProblem = (def: AnimationLodDef): string | null => {
  const { levels, offScreen, hysteresis } = def;
  if (!Array.isArray(levels) || levels.length === 0) return 'it has no levels';
  for (let i = 0; i < levels.length; i++) {
    const level: Partial<AnimationLodDef['levels'][number]> = levels[i] ?? {};
    const { screenSize, rate } = level;
    if (typeof screenSize !== 'number' || !(screenSize >= 0) || screenSize === Infinity) {
      return `level ${i}'s screenSize isn't a finite number, 0 or more`;
    }
    if (i > 0 && !(screenSize < levels[i - 1].screenSize)) {
      return `level ${i}'s screenSize isn't below level ${i - 1}'s`;
    }
    if (!isRate(rate)) return `level ${i}'s rate isn't a whole number, 1 or more`;
    const dropProblem = level.drop === undefined ? null : getDropProblem(level.drop);
    if (dropProblem) return `level ${i}'s drop ${dropProblem}`;
  }
  if (offScreen !== undefined && !isRate(offScreen?.rate)) {
    return "offScreen's rate isn't a whole number, 1 or more";
  }
  if (hysteresis !== undefined && !(hysteresis >= 0 && hysteresis < 1)) {
    return "its hysteresis isn't in [0, 1)";
  }
  return null;
};

// p388 D10 (amended at Phase 1's stop): off screen every 4th frame, since a graph's logic is a
// third of a character's evaluation. Phase 4 section 3 tuned the bands on the bench's crowd (100
// UAL mannequins within 60 m, a third-person view at 50°): every 2nd frame down to 0.08 rather
// than 0.12 cost 1.5 evaluations a frame more (0.755 against 0.795 ms, within the page bench's
// noise), and every 4th frame then starts about 37 m out there, a human under about 55 px of 1080.
// A human's sphere is about 1.4 m round with the bounds' margin. p388 D11: the fingers, the twist
// bones and the face hold their last pose at the last level only. Phase 5 section 2 measured the
// look (the real models on the toolkit graph, a stance change every 6 s, 1080p at 50°): dropped from
// level 1 (about 12 m) a held finger was up to 10-12 px off at the switch (a pistol drawn while
// far: an open hand against the grip; p95 5-6 px), dropped from level 2 (about 37 m) up to 3 px.
const PRESET_DROP: readonly AnimationLodDropEntry[] = [
  { role: 'LEFT_THUMB_1' },
  { role: 'LEFT_INDEX_1' },
  { role: 'LEFT_MIDDLE_1' },
  { role: 'LEFT_RING_1' },
  { role: 'LEFT_PINKY_1' },
  { role: 'RIGHT_THUMB_1' },
  { role: 'RIGHT_INDEX_1' },
  { role: 'RIGHT_MIDDLE_1' },
  { role: 'RIGHT_RING_1' },
  { role: 'RIGHT_PINKY_1' },
  { role: 'LEFT_UPPER_ARM_TWIST', children: false },
  { role: 'LEFT_LOWER_ARM_TWIST', children: false },
  { role: 'LEFT_UPPER_LEG_TWIST', children: false },
  { role: 'LEFT_LOWER_LEG_TWIST', children: false },
  { role: 'RIGHT_UPPER_ARM_TWIST', children: false },
  { role: 'RIGHT_LOWER_ARM_TWIST', children: false },
  { role: 'RIGHT_UPPER_LEG_TWIST', children: false },
  { role: 'RIGHT_LOWER_LEG_TWIST', children: false },
  { role: 'HEAD' },
  { role: 'HEAD', children: false, weight: 0 },
];

/**
 * The engine's animation LOD: every frame from a screen size of 0.25 (a human about 10 m away at
 * a 60° field of view), every 2nd frame down to 0.08 (about 30 m), every 4th further away, and
 * every 4th off screen (the graph's advance alone). Below 0.08 a graph's instance also stops
 * posing the fingers, the twist bones and the head's children (its face): they hold their last
 * pose.
 * @example
 * ```ts
 * import type { AppConfig } from 'aekasha';
 * import { ANIMATION_LOD_PRESET } from 'aekasha/animation';
 *
 * const config: AppConfig = { animation: { lod: ANIMATION_LOD_PRESET } };
 * ```
 */
export const ANIMATION_LOD_PRESET: AnimationLodDef = {
  levels: [
    { screenSize: 0.25, rate: 1 },
    { screenSize: 0.08, rate: 2 },
    { screenSize: 0, rate: 4, drop: PRESET_DROP },
  ],
  offScreen: { rate: 4 },
  hysteresis: 0.1,
};

/**
 * Sets an animated instance's LOD ({@link AnimationLodDef}): a def of its own, `'NONE'` to
 * evaluate it every frame whatever the app's (a player's character), or null for the app's
 * (`AppConfig.animation.lod`, none by default). Applied at its next evaluation. A def is read once
 * per object: give a changed def as a new object.
 * @param world the instance's world (default: the default world)
 * @returns false (warned) for an entity that isn't an animated instance, a simulated one (a prop
 * whose pieces have kinematic bodies: it's posed at the physics steps) or a def with a problem
 * @example
 * ```ts
 * import { ANIMATION_LOD_PRESET, setAnimationLod } from 'aekasha/animation';
 *
 * setAnimationLod(crowdMemberId, ANIMATION_LOD_PRESET);
 * // The player's character, always at full rate
 * setAnimationLod(playerVisualId, 'NONE');
 * ```
 */
export const setAnimationLod = (
  entityId: number,
  def: AnimationLodDef | 'NONE' | null,
  world?: ECSWorld
): boolean => {
  const data = (world ?? getECSWorld()).getComponent(entityId, ComponentType.ANIMATION);
  if (!data) {
    lwarn(`setAnimationLod: entity ${entityId} isn't an animated instance (no ANIMATION).`);
    return false;
  }
  if (data.isSimulated) {
    lwarn(
      `setAnimationLod: instance ${entityId} ("${data.importId}") is simulated (posed at the physics steps): it has no animation LOD.`
    );
    return false;
  }
  const problem = def && def !== 'NONE' ? getAnimationLodProblem(def) : null;
  if (problem) {
    lwarn(`setAnimationLod: instance ${entityId}'s def wasn't set: ${problem}.`);
    return false;
  }
  data.lodSource = def;
  return true;
};
