import { createMeshEntity, getECSWorld, lwarn, spawnImportedAsset } from 'aekasha';
import {
  getAnimSpringOffset,
  requestAnimationAction,
  setAnimationFact,
  setAnimationGraphAsync,
  setAnimationTarget,
} from 'aekasha/animation';
import { createLabel, type TextObject } from 'aekasha/text';
import {
  CREATURE_HORSE_CLIPS,
  CREATURE_TENTACLE_CASES,
  getCopyX,
  getCopyZ,
  type ShowcaseRow,
} from './animationShowcaseRows';

// animationShowcase's creature row (p405 Phase 3), on the front stage: the toolkit's two spring
// graphs, the tentacle's (`tentacle.animGraph.json`: a SPRING_CHAIN over its twelve bones and a
// FABRIK reach over it) and the horse's (`horse.animGraph.json`: its tail a SPRING_CHAIN kept out
// of its hindquarters and gaskins, its ears a JIGGLE each). The front line five tentacles, each a
// case of the spring: still (over the idle's sway), carried (its root moved side to side), striking
// (the action every 4 s), in the wind (gusts on `windX`) and reaching (an orb on a loop as its
// `reach` target, `reaching` on 4 s and off 2 s); the back line five horses side on, so their
// tails show, each on one of its clips (a clip set over the graph's own). The main stage's tentacle
// and horse rows stay the springless references. Each label its case and how far the spring's tip
// is off the clip's (`getAnimSpringOffset`). A look on the frame clock, no bodies; at the scene
// runner's probe (2 s) the strike's lash is at its widest and the reach on.

/** The tentacle's graph and set, the horse's, by id (the scene JSON lists them) */
const TENTACLE_GRAPH = 'tentacle';
const HORSE_GRAPH = 'horse';

/** The carried tentacle's sway: out `reach` m along +x and back over `period` s, from rest (1.6
 * m/s through the middle) */
export const CARRY = { reach: 1.2, period: 2.4 } as const;
/** The strikes: the first at `first` s (its lash, 0.83 s after the request, at the probe's 2 s),
 * then one every `every` s */
export const STRIKES = { first: 1.15, every: 4 } as const;
/** The wind along +x, m/s²: `base` with a gust of up to `gust` more every `period` s */
export const WIND = { base: 4, gust: 14, period: 3 } as const;
/** The reach: on from `start` s for `on` s, off `off` s, round again; the orb on a circle of
 * `radius` m at `centre` (from the tentacle's feet: right of it, up, ahead) over `period` s */
export const REACH = {
  start: 0.5,
  on: 4,
  off: 2,
  centre: { x: 0.45, y: 0.9, z: 0.5 },
  radius: 0.2,
  period: 3,
} as const;

/** The horses' turn: side on, their heads to the left (-x), so their tails swing in profile */
const HORSE_YAW = -Math.PI / 2;

/** How high over a copy's feet its label stands, m (a horse's over its head), and the labels' size
 * (CSS px) */
const LABEL_Y = { tentacle: 2, horse: 2.2 } as const;
const LABEL_SIZE = 10;
/** The labels' distance fade (m, from the camera): whole within the row's preset (its back line
 * about 22 m away), gone from the crowd's camera (55 m and more) */
export const CREATURE_LABEL_FADE = { near: 26, far: 32 };
const FONT = 'plexSans';

/** Where the carried tentacle is at a time (s): its x off its column's */
export const getCarryX = (time: number) =>
  (CARRY.reach / 2) * (1 - Math.cos((2 * Math.PI * time) / CARRY.period));

/** The wind along +x at a time (s), m/s²: a gust rising and falling once a `WIND.period` */
export const getWindX = (time: number) => {
  const s = Math.sin((Math.PI * time) / WIND.period);
  return WIND.base + WIND.gust * s * s * s * s;
};

/** Whether the reach is on at a time (s) */
export const isReaching = (time: number) =>
  time >= REACH.start && (time - REACH.start) % (REACH.on + REACH.off) < REACH.on;

/** Where the reaching tentacle's orb is at a time (s), from its feet (x, z), into `out` */
export const writeReachOrb = (
  x: number,
  z: number,
  time: number,
  out: { x: number; y: number; z: number }
) => {
  const angle = (2 * Math.PI * time) / REACH.period;
  out.x = x + REACH.centre.x + REACH.radius * Math.cos(angle);
  out.y = REACH.centre.y + REACH.radius * Math.sin(angle);
  out.z = z + REACH.centre.z;
  return out;
};

/** What the row's owner gives it: whether the visit is still on, and where its frame updates (by
 * the frame clock's time, s) go */
export type CreatureRowOptions = {
  isCurrent: () => boolean;
  addUpdate: (update: (time: number) => void) => void;
};

/** Spawns a copy (one of the row's) with its label, on its graph: false when it didn't attach */
const spawnCopyAsync = async (
  row: ShowcaseRow,
  index: number,
  opts: CreatureRowOptions
): Promise<{ entityId: number; label: TextObject } | undefined> => {
  const copy = row.copies[index];
  const isHorse = copy.importId === 'horse';
  const x = getCopyX(row, index);
  const z = getCopyZ(row, index);
  const id = `animationShowcase_${row.id}_${index}`;
  const { animationEntityId: entityId } = await spawnImportedAsset(copy.importId ?? row.importId, {
    transform: { position: { x, y: 0, z }, rotation: { x: 0, y: isHorse ? HORSE_YAW : 0, z: 0 } },
    material: isHorse ? 'animationShowcaseHorse' : row.material,
    castShadow: true,
    receiveShadow: true,
    entityOpts: { appId: id },
  });
  if (!opts.isCurrent()) return undefined;
  if (entityId === undefined) {
    lwarn(`animationShowcase: "${copy.importId}" spawned no animated instance.`);
    return undefined;
  }
  const isAttached = await setAnimationGraphAsync(
    entityId,
    isHorse ? HORSE_GRAPH : TENTACLE_GRAPH,
    isHorse
      ? // The graph's set, then this copy's clip over it
        {
          clipSets: {
            horse: HORSE_GRAPH,
            copy: { importId: 'horse', clips: { clip: copy.label } },
          },
        }
      : { clipSets: { tentacle: TENTACLE_GRAPH } }
  );
  if (!opts.isCurrent()) return undefined;
  if (!isAttached) {
    lwarn(`animationShowcase: the creature copy "${id}" refused its graph.`);
    return undefined;
  }
  const label = createLabel({
    id: `${id}:label`,
    font: FONT,
    size: LABEL_SIZE,
    fade: CREATURE_LABEL_FADE,
    target: entityId,
    offset: { x: 0, y: isHorse ? LABEL_Y.horse : LABEL_Y.tentacle, z: 0 },
  });
  return { entityId, label };
};

/**
 * Spawns the row's copies one after another, each on its toolkit graph with its label (its case or
 * clip, and the spring's offset), the reaching tentacle's orb, and adds their frame updates: the
 * carried tentacle's root, the strikes, the wind, the reach and its orb, the labels.
 */
export const spawnCreatureRowAsync = async (row: ShowcaseRow, opts: CreatureRowOptions) => {
  const world = getECSWorld();
  for (let i = 0; i < row.copies.length; i++) {
    const spawned = await spawnCopyAsync(row, i, opts);
    if (!opts.isCurrent()) return;
    if (!spawned) continue;
    const { entityId, label } = spawned;
    const name = row.copies[i].label;
    const x = getCopyX(row, i);
    const z = getCopyZ(row, i);
    let update: ((time: number) => void) | undefined;
    if (name === CREATURE_TENTACLE_CASES[1]) {
      // Carried: its root moved along x (the frame clock's: a look, no body)
      const transform = { pos: { x, y: 0, z } };
      update = (time) => {
        transform.pos.x = x + getCarryX(time);
        world.setTransform(entityId, transform);
      };
    } else if (name === CREATURE_TENTACLE_CASES[2]) {
      let next: number = STRIKES.first;
      update = (time) => {
        if (time < next) return;
        next += STRIKES.every;
        requestAnimationAction(entityId, 'strike');
      };
    } else if (name === CREATURE_TENTACLE_CASES[3]) {
      update = (time) => setAnimationFact(entityId, 'windX', getWindX(time));
    } else if (name === CREATURE_TENTACLE_CASES[4]) {
      const orb = createMeshEntity(
        { geo: 'animationShowcaseLookOrbGeo', mat: 'animationShowcaseLookOrb' },
        { appId: `animationShowcase_${row.id}:reachOrb` }
      );
      const place = writeReachOrb(x, z, 0, { x: 0, y: 0, z: 0 });
      const orbTransform = { pos: place };
      // The IK target's source, made once (a call copies it)
      const source = { position: place };
      update = (time) => {
        writeReachOrb(x, z, time, place);
        world.setTransform(orb, orbTransform);
        setAnimationTarget(entityId, 'reach', source);
        setAnimationFact(entityId, 'reaching', isReaching(time));
      };
    }
    const title = `${CREATURE_HORSE_CLIPS.includes(name) ? 'horse' : 'tentacle'} · ${name}`;
    // The spring line: the tip's offset from the clip's, whole centimetres (the text set only
    // when they change)
    let shown = -1;
    opts.addUpdate((time) => {
      update?.(time);
      const centimetres = Math.round((getAnimSpringOffset(entityId) ?? 0) * 100);
      if (centimetres === shown) return;
      shown = centimetres;
      label.setText(`${title}\ntip ${centimetres} cm off the clip`);
    });
  }
};
