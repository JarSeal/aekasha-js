// A `HAND_IK`'s own keys compiled (p404), for `PoseModifierCompile.ts`' `compileAnimModifiers`:
// its tip socket, its clip curve's index and (p404 Phase 4) its wall, each problem told with its
// path. Its target, pole, soft reach and states are the shared keys' there. Imports types only.
import type { AnimGraphPath } from './AnimGraphCompile';
import type { AnimHandIkDef } from './AnimGraphTypes';

/**
 * A `HAND_IK`'s wall compiled (its definition's `AnimHandWallDef`, defaults filled): the reach's
 * shares of the arm's length, the place's distances (metres), the angles (radians), the plane's
 * half-life (seconds) and how far behind the shoulder the rays start (metres).
 * @internal
 */
export type CompiledHandWall = {
  readonly reach: number;
  readonly minReach: number;
  readonly drop: number;
  readonly along: number;
  readonly fingers: number;
  /** The cosine of the most the wall's normal may be from the ray back to the shoulder. */
  readonly minFacing: number;
  readonly halfLife: number;
  readonly castBack: number;
  /** The hand's side in the visual's frame: 1 the left (its +x), -1 the right. */
  readonly side: number;
};

/**
 * A wall's defaults: the reach 0.9 and 0.35 of the arm, 0.1 m down and along, the fingers 30°,
 * a wall within 60° of facing the shoulder, its plane eased with a 0.08 s half-life, the rays from
 * 0.1 m behind the shoulder.
 * @internal
 */
export const HAND_WALL_DEFAULTS = {
  reach: 0.9,
  minReach: 0.35,
  drop: 0.1,
  along: 0.1,
  fingers: 30,
  maxAngle: 60,
  halfLife: 0.08,
  castBack: 0.1,
} as const;

const DEGREES = Math.PI / 180;

/** A wall's keys over the defaults, checked: their problems told to `problem` */
const compileHandWall = (
  wall: NonNullable<AnimHandIkDef['wall']>,
  side: AnimHandIkDef['side'],
  path: AnimGraphPath,
  problem: (path: AnimGraphPath, message: string) => void
): CompiledHandWall => {
  const at = [...path, 'wall'];
  const reach = wall.reach ?? HAND_WALL_DEFAULTS.reach;
  if (!(reach > 0 && reach <= 1)) problem([...at, 'reach'], 'a reach is over 0, up to 1');
  const minReach = wall.minReach ?? HAND_WALL_DEFAULTS.minReach;
  if (!(minReach >= 0 && minReach < reach)) {
    problem([...at, 'minReach'], 'a least reach is 0 or more and under the reach');
  }
  const drop = wall.drop ?? HAND_WALL_DEFAULTS.drop;
  if (!Number.isFinite(drop)) problem([...at, 'drop'], 'a distance is a number');
  const along = wall.along ?? HAND_WALL_DEFAULTS.along;
  if (!Number.isFinite(along)) problem([...at, 'along'], 'a distance is a number');
  const fingers = wall.fingers ?? HAND_WALL_DEFAULTS.fingers;
  if (!(fingers >= -90 && fingers <= 90)) problem([...at, 'fingers'], 'an angle is -90-90°');
  const maxAngle = wall.maxAngle ?? HAND_WALL_DEFAULTS.maxAngle;
  if (!(maxAngle > 0 && maxAngle <= 90))
    problem([...at, 'maxAngle'], 'an angle is over 0, up to 90°');
  const halfLife = wall.halfLife ?? HAND_WALL_DEFAULTS.halfLife;
  if (!(halfLife >= 0)) problem([...at, 'halfLife'], 'a time is 0 or more');
  const castBack = wall.castBack ?? HAND_WALL_DEFAULTS.castBack;
  if (!(castBack >= 0)) problem([...at, 'castBack'], 'a distance is 0 or more');
  return {
    reach,
    minReach,
    drop,
    along,
    fingers: fingers * DEGREES,
    minFacing: Math.cos(maxAngle * DEGREES),
    halfLife,
    castBack,
    side: side === 'RIGHT' ? -1 : 1,
  };
};

/**
 * A `HAND_IK`'s tip socket, curve (an index into `curveIndex`, its name added there at its first
 * use) and wall (null without one; exactly one of it and `target`), its problems told to
 * `problem`.
 * @internal
 */
export const compileHandIk = (
  modifier: AnimHandIkDef,
  curveIndex: Map<string, number>,
  path: AnimGraphPath,
  problem: (path: AnimGraphPath, message: string) => void
) => {
  const tipSocket = modifier.tip ?? null;
  if (tipSocket === '') problem([...path, 'tip'], "a tip is a socket's name");
  let curve = -1;
  if (modifier.curve !== undefined) {
    if (!modifier.curve) problem([...path, 'curve'], "a curve is its clips' curves' name");
    else {
      curve = curveIndex.get(modifier.curve) ?? curveIndex.size;
      curveIndex.set(modifier.curve, curve);
    }
  }
  const hasTarget = modifier.target !== undefined;
  const hasWall = modifier.wall !== undefined;
  if (hasTarget === hasWall) {
    problem(
      hasTarget ? [...path, 'wall'] : path,
      hasTarget
        ? 'a hand reaches for its target or a wall, not both'
        : 'a hand reaches for a target or a wall: give one'
    );
  }
  const wall = hasWall ? compileHandWall(modifier.wall!, modifier.side, path, problem) : null;
  return { tipSocket, curve, wall };
};
