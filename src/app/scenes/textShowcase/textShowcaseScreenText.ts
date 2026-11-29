// The text showcase's Screen text station (p394 Phase 2): screen text pools (`createTextPool`, on
// `aekasha/text`). A target dummy hit every 0.5 s by the step system: damage numbers, crits, heals
// and misses rising, drifting, scaling and fading out from where it was hit; and a chest paying
// out gold in a WORLD-sized pool. Its own module, as the Labels station's. The hits' amounts and
// places come from a seeded stream (`getRandomStream`, restarted by every scene load) and the
// spawns start on the scene's step clock, so the scene runner's frozen step shows the same
// spawns at the same ages on every run: at step 120 a hit 1.33 s old, a crit 0.83 s old and a
// miss 0.33 s old, and the gold 0.67 s old.
import { getRandomStream } from 'aekasha';
import { createText, createTextPool, type TextPool } from 'aekasha/text';
import {
  createTextShowcaseBox,
  TEXT_SHOWCASE_COLORS as COLORS,
  TEXT_SHOWCASE_FONTS,
} from './textShowcaseStations';

/** Each thing's place across the station, metres from its centre on x */
const PLACE = { dummy: -1.4, chest: 2.2 };
/** The dummy's front face (z) and the box its hits land in, metres */
const DUMMY = { faceZ: 0.16, minY: 1.15, maxY: 1.65, halfWidth: 0.22 };
/** A hit every 30 steps (0.5 s) from step 10; what each hit is, by its index, round and round */
const HIT = { everySteps: 30, phase: 10 };
const HIT_KINDS = ['HIT', 'HIT', 'CRIT', 'MISS', 'HIT', 'HEAL', 'HIT', 'CRIT'] as const;
type HitKind = (typeof HIT_KINDS)[number];
/** The chest's pay out: every 90 steps (1.5 s) from step 80 */
const GOLD = { everySteps: 90, phase: 80, y: 0.6 };

/** The station's pools, the tab's "Hit" button's target (null off the scene) */
let station: { hit: (kind: HitKind, random: () => number) => void } | null = null;

/**
 * Screen text: a dummy taking a hit every 0.5 s (damage numbers, crits, heals and misses from two
 * pools) and a chest paying out gold in a WORLD-sized pool.
 * @returns the step system's work: the hits and the pay outs, by the step index
 */
export const createScreenTextStation = (x: number) => {
  const dummyX = x + PLACE.dummy;
  createTextShowcaseBox(
    'ScreenTextBase',
    { x: 0.8, y: 0.1, z: 0.8 },
    { x: dummyX, y: 0.05, z: 0 },
    COLORS.line
  );
  createTextShowcaseBox(
    'ScreenTextPost',
    { x: 0.14, y: 0.9, z: 0.14 },
    { x: dummyX, y: 0.55, z: 0 },
    '#6d655a'
  );
  createTextShowcaseBox(
    'ScreenTextBody',
    { x: 0.6, y: 0.8, z: 0.3 },
    { x: dummyX, y: 1.4, z: 0 },
    '#8a6a45'
  );
  createTextShowcaseBox(
    'ScreenTextHead',
    { x: 0.34, y: 0.34, z: 0.34 },
    { x: dummyX, y: 2.02, z: 0 },
    '#8a6a45'
  );
  const chestX = x + PLACE.chest;
  createTextShowcaseBox(
    'ScreenTextChest',
    { x: 0.9, y: 0.5, z: 0.55 },
    { x: chestX, y: 0.25, z: 0 },
    '#6b4a2b'
  );

  // #region text-pools (for the Hub: features/text, "Screen text", p394 Phase 4)
  // Damage numbers: 24 px, outlined, popping from 1.5× and rising 3.5 em over 1.6 s
  const damage = createTextPool({
    id: 'textShowcaseDamage',
    font: TEXT_SHOWCASE_FONTS.DIGITS,
    capacity: 24,
    size: 24,
    color: COLORS.marker,
    rise: 3.5,
    scale: { from: 1.5, to: 1 },
    lifetime: 1600,
    effects: { outline: { width: 0.06, color: '#000000' } },
  });
  // Words: MISS
  const words = createTextPool({
    id: 'textShowcaseWords',
    font: TEXT_SHOWCASE_FONTS.DISPLAY,
    capacity: 8,
    size: 20,
    color: COLORS.title,
    rise: 1.8,
    lifetime: 1400,
    effects: { outline: { width: 0.08, color: '#1d2228' } },
  });
  // Gold over the chest: 0.3 m in the world, a glow, `+25 gold`
  const gold = createTextPool({
    id: 'textShowcaseGold',
    font: TEXT_SHOWCASE_FONTS.DISPLAY,
    capacity: 8,
    sizing: 'WORLD',
    size: 0.3,
    color: COLORS.accent,
    rise: 2,
    lifetime: 1500,
    effects: { glow: { radius: 0.1, color: '#ff9a20', intensity: 1.2 } },
  });
  // #endregion text-pools

  /** A point on the dummy's front, its drift either way */
  const hitPoint = { x: 0, y: 0, z: DUMMY.faceZ };
  const hit = (kind: HitKind, random: () => number) => {
    hitPoint.x = dummyX + (random() * 2 - 1) * DUMMY.halfWidth;
    hitPoint.y = DUMMY.minY + random() * (DUMMY.maxY - DUMMY.minY);
    const drift = (random() * 2 - 1) * 1.5;
    // #region text-pool-spawns (for the Hub: features/text, "Screen text", p394 Phase 4)
    if (kind === 'MISS') {
      words.spawn({ text: 'MISS', position: hitPoint, drift: -3.5 });
    } else if (kind === 'HEAL') {
      damage.spawnNumber(10 + Math.floor(random() * 20), {
        position: hitPoint,
        sign: 'ALWAYS', // +18
        color: '#7dff9a',
        drift: 0,
      });
    } else if (kind === 'CRIT') {
      damage.spawnNumber(-(80 + Math.floor(random() * 60)), {
        position: hitPoint,
        color: COLORS.accent,
        scale: { from: 2.2, to: 1.2 },
        rise: 5,
        lifetime: 2000,
        drift,
      });
    } else {
      damage.spawnNumber(-(12 + Math.floor(random() * 30)), { position: hitPoint, drift });
    }
    // #endregion text-pool-spawns
  };
  station = { hit };

  const goldPoint = { x: chestX, y: GOLD.y, z: 0 };
  const random = getRandomStream('textShowcase:hits');
  createStationTexts(x, damage, gold);
  return (step: number) => {
    if (step % HIT.everySteps === HIT.phase) {
      const index = (step - HIT.phase) / HIT.everySteps;
      hit(HIT_KINDS[index % HIT_KINDS.length], random);
    }
    if (step % GOLD.everySteps === GOLD.phase) {
      gold.spawnNumber(25, { position: goldPoint, sign: 'ALWAYS', suffix: ' gold' });
    }
  };
};

/** The station's labels on the ground in front of each thing */
const createStationTexts = (x: number, damage: TextPool, gold: TextPool) => {
  const label = (text: string, atX: number) =>
    createText({
      text,
      font: TEXT_SHOWCASE_FONTS.MONO,
      size: 0.2,
      color: COLORS.line,
      anchor: 'TOP_CENTER',
      rotation: { x: -Math.PI / 2, y: 0, z: 0 },
      position: { x: atX, y: 0.01, z: 1 },
    });
  label(`${damage.sizing} ${damage.size} px, ${damage.capacity} spawns`, x + PLACE.dummy);
  label(`${gold.sizing} ${gold.size} m`, x + PLACE.chest);
};

/**
 * Hits the dummy now with `kind` (the scene's tab's buttons), its amount and place from a stream
 * of its own (the step system's stays as it was).
 * @internal
 */
export const hitTextShowcaseDummy = (kind: HitKind) => {
  station?.hit(kind, getRandomStream('textShowcase:clicks'));
};

/** The hit kinds, for the tab's buttons */
export const TEXT_SHOWCASE_HIT_KINDS: readonly HitKind[] = ['HIT', 'CRIT', 'HEAL', 'MISS'];

/** Forgets the station's pools (the scene's exit: they go with the scene) */
export const clearScreenTextStation = () => {
  station = null;
};
