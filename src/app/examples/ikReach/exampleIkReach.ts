import {
  createMeshEntity,
  createSceneMainLooper,
  existsOrThrow,
  getActionMap,
  IS_DEBUG_ENV,
  getCameraByAppId,
  getECSWorld,
  registerOnSceneExit,
  spawnImportedAsset,
} from 'aekasha';
import {
  attachToBone,
  detachFromBone,
  setAnimationFact,
  setAnimationGraphAsync,
  setAnimationTarget,
} from 'aekasha/animation';
import { setPoseModifierDebugDraw } from 'aekasha/debug';
import { createExampleHud } from '../exampleHud';
import { createReachRing } from './exampleIkReachRing';

// The IK example: the toolkit's robot arm on its reach graph (`roboticArm.animGraph.json`),
// whose CHAIN_IKs point the claw straight down at the graph's targets. The code here is what an
// app writes: a grip point eased toward a goal each frame and the two targets set on it, the
// claw's Fact, and a block put on the rig's grip socket and taken off it.

const SCENE_ID = 'exampleIkReach';
/** The rig's grip socket: 0.24 m along the wrist, between the hooks (`roboticArm.rig.json`) */
const GRIP = 0.24;
/** The arm's reach on the floor round its base: past 1.1 m it's nearly straight, and its solve
 * slower to settle */
const MIN_RADIUS = 0.45;
const MAX_RADIUS = 1.1;
/** A block's middle over the floor (it's 0.12 m tall), where the claw holds it */
const BLOCK_Y = 0.06;
/** The grip point's height while it waits or carries: a held block clears the others */
const HOVER_Y = 0.32;
/** Where `Idle_Loop` holds the grip point: the eased point starts there */
const READY = { x: 0, y: 0.75, z: 0.55 };
/** The claw's close and open: the graph's crossfade between them */
const CLAW_SECONDS = 0.3;
/** The grip point's speeds, metres a second: a move over the floor, a move down or up */
const FAST = 0.9;
const SLOW = 0.35;
/** Near its goal the point slows: its speed its distance × this, down to `MIN_SPEED` */
const EASE = 6;
const MIN_SPEED = 0.05;
/** A goal is reached within this, metres */
const ARRIVED = 0.001;
/** How near the ring a block's middle must be to be picked up, or keeps one from being set down */
const PICK_RADIUS = 0.12;
const CLEARANCE = 0.08;

/** The blocks at the start: where round the arm (degrees from ahead, +z, toward +x) */
const BLOCKS = [
  { name: 'orange', mat: 'exampleIkReachBlockOrange', angle: -55, radius: 0.75 },
  { name: 'teal', mat: 'exampleIkReachBlockTeal', angle: 20, radius: 0.9 },
  { name: 'red', mat: 'exampleIkReachBlockRed', angle: 95, radius: 0.65 },
] as const;

type Point = { x: number; y: number; z: number };
type Block = { name: string; entity: number; position: Point };
/** A step of a pick-up or a set-down: what happens at its start, then the grip point's move to a
 * goal, a wait, or both */
type Step = { onStart?: () => void; goal?: Point; speed?: number; wait?: number };

/** A block stood on the floor at (x, z), its thin side across the arm's reach there: the way the
 * claw pinches (the turret's x), so it's picked up square and set down the same way */
const placeBlock = (block: Block, x: number, z: number) => {
  const half = Math.atan2(x, z) / 2;
  block.position.x = x;
  block.position.y = BLOCK_Y;
  block.position.z = z;
  getECSWorld().setTransform(block.entity, {
    pos: block.position,
    rot: { x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) },
  });
};

const createBlocks = () =>
  BLOCKS.map(({ name, mat, angle, radius }, i): Block => {
    const entity = createMeshEntity(
      { geo: 'exampleIkReachBlockGeo', mat, castShadow: true },
      { appId: `exampleIkReachBlock${i}` }
    );
    const block = { name, entity, position: { x: 0, y: 0, z: 0 } };
    const a = (angle * Math.PI) / 180;
    placeBlock(block, radius * Math.sin(a), radius * Math.cos(a));
    return block;
  });

/** Moves `point` toward `goal` for the frame; true once it's there */
const easeToward = (point: Point, goal: Point, speed: number, delta: number) => {
  const dx = goal.x - point.x;
  const dy = goal.y - point.y;
  const dz = goal.z - point.z;
  const distance = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (distance <= ARRIVED) {
    point.x = goal.x;
    point.y = goal.y;
    point.z = goal.z;
    return true;
  }
  const step = Math.min(distance, Math.max(MIN_SPEED, Math.min(speed, distance * EASE)) * delta);
  point.x += (dx / distance) * step;
  point.y += (dy / distance) * step;
  point.z += (dz / distance) * step;
  return false;
};

export const scene = async () => {
  const camera = existsOrThrow(getCameraByAppId('exampleIkReachCamera'), 'No example camera');
  const actions = existsOrThrow(getActionMap(SCENE_ID), 'No exampleIkReach input map');

  // #region ik-reach-arm (shown in the Hub: hub/pages/examples/ik-reach/)
  // The arm and its graph: the scene JSON lists the import, the graph and its clip set, and the
  // gather adds the arm's rig JSON (its limits and its grip socket) for the graph's CHAIN_IKs
  const { animationEntityId } = await spawnImportedAsset('roboticArm', {
    material: 'exampleIkReachArm',
    castShadow: true,
  });
  const arm = existsOrThrow(animationEntityId, 'The arm is no animated instance');
  if (!(await setAnimationGraphAsync(arm, 'roboticArm', { clipSets: { arm: 'roboticArm' } }))) {
    throw new Error('The arm’s graph was refused (see the warning)');
  }
  // #endregion ik-reach-arm

  const blocks = createBlocks();
  const ring = createReachRing({
    camera,
    actions,
    minRadius: MIN_RADIUS,
    maxRadius: MAX_RADIUS,
    start: { x: 0, z: 0.7 },
  });

  const KEYS =
    'Move the ring: the pointer, W A S D or the arrows\nClick or Space: pick up or set down' +
    (IS_DEBUG_ENV ? '\nG: the IK debug draw (the debug env’s)' : '');
  const hud = createExampleHud(KEYS);
  let status = '';
  const setStatus = (text: string) => {
    if (text === status) return;
    status = text;
    hud.updateText(text ? `${KEYS}\n${text}` : KEYS);
  };

  // #region ik-reach-targets (shown in the Hub: hub/pages/examples/ik-reach/)
  // The grip point, eased toward its goal each frame: the claw's target, and the wrist's pivot
  // straight over it, so the claw points down. Kept objects, so a frame allocates nothing.
  const point = { ...READY };
  const gripTarget = { position: point };
  const wristTarget = { position: { x: 0, y: 0, z: 0 } };
  const writeTargets = () => {
    wristTarget.position.x = point.x;
    wristTarget.position.y = point.y + GRIP;
    wristTarget.position.z = point.z;
    setAnimationTarget(arm, 'wrist', wristTarget);
    setAnimationTarget(arm, 'grip', gripTarget);
  };
  // #endregion ik-reach-targets

  // #region ik-reach-grab (shown in the Hub: hub/pages/examples/ik-reach/)
  let held: Block | null = null;
  const steps: Step[] = [];

  /** Over the block, down, the claw closed, the block on the grip socket, up */
  const pickUp = (block: Block) => {
    const { x, z } = block.position;
    setStatus(`Picking up the ${block.name} block`);
    steps.push(
      { goal: { x, y: HOVER_Y, z }, speed: FAST },
      { goal: { x, y: BLOCK_Y, z }, speed: SLOW },
      { onStart: () => setAnimationFact(arm, 'isGripping', true), wait: CLAW_SECONDS },
      {
        onStart: () => {
          attachToBone(block.entity, { instance: arm, socket: 'grip' });
          held = block;
          setStatus(`Holding the ${block.name} block`);
        },
        goal: { x, y: HOVER_Y, z },
        speed: SLOW,
      }
    );
  };

  /** Over the place, down, the block off the socket and stood there, the claw open, up */
  const setDown = (block: Block, x: number, z: number) => {
    setStatus(`Setting the ${block.name} block down`);
    steps.push(
      { goal: { x, y: HOVER_Y, z }, speed: FAST },
      { goal: { x, y: BLOCK_Y, z }, speed: SLOW },
      {
        onStart: () => {
          detachFromBone(block.entity);
          // Where the claw left it (within a millimetre), stood level
          placeBlock(block, x, z);
          held = null;
          setAnimationFact(arm, 'isGripping', false);
        },
        wait: CLAW_SECONDS,
      },
      { onStart: () => setStatus(''), goal: { x, y: HOVER_Y, z }, speed: SLOW }
    );
  };

  /** The nearest block to the ring within `radius`, but `except` */
  const findBlock = (radius: number, except: Block | null) => {
    let found: Block | null = null;
    let best = radius;
    for (const block of blocks) {
      const d = Math.hypot(block.position.x - ring.position.x, block.position.z - ring.position.z);
      if (block !== except && d < best) {
        best = d;
        found = block;
      }
    }
    return found;
  };

  actions.onPressed('grab', () => {
    // A pick-up or a set-down plays out first
    if (steps.length) return;
    if (held) {
      if (findBlock(CLEARANCE, held)) setStatus('Another block is in the way');
      else setDown(held, ring.position.x, ring.position.z);
      return;
    }
    const block = findBlock(PICK_RADIUS, null);
    if (block) pickUp(block);
    else setStatus('Move the ring onto a block to pick it up');
  });

  /** Each frame: the steps in turn, the first one's start once, or with none the ring followed */
  const follow = { x: 0, y: HOVER_Y, z: 0 };
  let isStarted = false;
  let waited = 0;
  createSceneMainLooper((delta) => {
    ring.update(delta);
    const step = steps[0];
    if (!step) {
      follow.x = ring.position.x;
      follow.z = ring.position.z;
      easeToward(point, follow, FAST, delta);
    } else {
      if (!isStarted) {
        isStarted = true;
        waited = 0;
        step.onStart?.();
      }
      waited += delta;
      const isThere = !step.goal || easeToward(point, step.goal, step.speed ?? FAST, delta);
      if (isThere && waited >= (step.wait ?? 0)) {
        steps.shift();
        isStarted = false;
      }
    }
    writeTargets();
  }, SCENE_ID);
  // #endregion ik-reach-grab

  // The debug draw of the graph's three CHAIN_IKs: what the Animation section's Draw toggles show
  // (a no-op outside the debug env, and not in a production build)
  let isDrawn = false;
  actions.onPressed('draw', () => {
    isDrawn = !isDrawn;
    setPoseModifierDebugDraw(arm, isDrawn);
  });

  // ?exampleIkReachHeld=true starts with the orange block in the closed claw (the scene runner's
  // held variant): the steps' pick-up, done at once
  if (new URLSearchParams(window.location.search).get('exampleIkReachHeld') === 'true') {
    held = blocks[0];
    setAnimationFact(arm, 'isGripping', true);
    attachToBone(held.entity, { instance: arm, socket: 'grip' });
    setStatus(`Holding the ${held.name} block`);
  }

  registerOnSceneExit(SCENE_ID, ring.dispose);
};
