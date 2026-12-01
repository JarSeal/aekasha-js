// The text showcase's measurement station (p392 Phase 5): built only with `?textMeasure=<case>`,
// in place of the other stations (the scene JSON's few texts stay: the measurement's 0 count
// holds them), so a visit without it and the scene runner's baselines are unchanged.
//
// Cases (`devTools/bench/textMeasure.ts` loads a page per case):
// - `world`: `textMeasureCount` world texts of 12 inked glyphs (one batch: `plexSans`, `PLANE`,
//   `WORLD`, the default key) in a grid on a wall facing the camera, sized so the grid fills the
//   view at every count; `textMeasureView=behind` turns the camera away from the wall (every text
//   off screen: what a culling pass would save, p392 D4). `textMeasureEffect` gives every text
//   an effect, `all` six or a set joined by `+` (`outline+glow`) with the showcase's values, `textMeasureFont` the font (`plexSans`
//   or `plexSansDisplay`, the effects' font): each effect's GPU cost against the fill alone
//   (p393 Phase 4).
// - `setText`: the same grid, `textMeasureSetText` of its texts (100 by default) given a new
//   string of 12 glyphs every frame (a per-frame system, timed by the probe).
// - `followers`: `textMeasureCount` texts each attached to a group entity of its own (the grid's
//   cells), `textMeasureMove=none|one|all` moving none, the first or every entity each frame;
//   `textMeasureStatic` adds that many world texts to the same batch (a large static table with a
//   moving follower in it: the whole-table upload, p392 Phase 2's audit item 2).
// - `labels` and `anchors` (p394 Phase 4, `textShowcaseMeasureLabels.ts`, loaded only for them):
//   `textMeasureCount` entities in the grid, each labelled with `createLabel` (`labels`) or a UI
//   kit world anchor of the same string on a plate (`anchors`, moved by the toolkit's
//   `WorldAnchorSync` in `LATE_MAIN`), `textMeasureMove` swaying none, the first or every entity
//   ±0.25 m on x each frame (whole pixels: an anchor moves only when its rounded pixel does).
// - `decals` (p397 Phase 2, `textShowcaseMeasureDecals.ts`, loaded only for it):
//   `textMeasureCount` text decals of the grid's strings on a wall, `textMeasureDecalSurface=flat`
//   (a quad per glyph) or `ripple` (3 mm: the glyph grid over the same area).
// - `decalBake` (p398 Phase 4, `textShowcaseMeasureDecalBake.ts`, loaded only for it): a cube
//   filling the view in `textMeasureDecalBake`'s material, `live` (eight material decals),
//   `baked` (the same baked: one `BAKED` decal) or `none` (the plain material, the reference).
import {
  createGroupEntity,
  createMaterial,
  createMeshEntity,
  ECSSystemStage,
  type ECSWorld,
} from 'aekasha';
import {
  createText,
  TEXT_EFFECTS,
  type TextEffectName,
  type TextEffects,
  type TextObject,
} from 'aekasha/text';

/** The cases */
export const TEXT_MEASURE_CASES = [
  'world',
  'setText',
  'followers',
  'labels',
  'anchors',
  'decals',
  'decalBake',
] as const;
export type TextMeasureCase = (typeof TEXT_MEASURE_CASES)[number];
/** What the followers' entities do each frame */
export const TEXT_MEASURE_MOVES = ['none', 'one', 'all'] as const;
export type TextMeasureMove = (typeof TEXT_MEASURE_MOVES)[number];

/** The fonts a case can draw in: p392's, and the effects' (`pxRange` 16: no effect clamped) */
export const TEXT_MEASURE_FONTS = ['plexSans', 'plexSansDisplay'] as const;
export type TextMeasureFont = (typeof TEXT_MEASURE_FONTS)[number];
/** The decals case's wall: flat (the flat path) or rippled 3 mm (the glyph grid) */
export const TEXT_MEASURE_DECAL_SURFACES = ['flat', 'ripple'] as const;
/** The decalBake case's material: the decals live, baked, or none */
export const TEXT_MEASURE_DECAL_BAKES = ['none', 'live', 'baked'] as const;
export type TextMeasureDecalBake = (typeof TEXT_MEASURE_DECAL_BAKES)[number];
export type TextMeasureDecalSurface = (typeof TEXT_MEASURE_DECAL_SURFACES)[number];

/** Each effect's values: the showcase stations', within `plexSansDisplay`'s reach (0.15 em) */
const EFFECT_VALUES: Required<TextEffects> = {
  outline: { width: 0.06, color: '#14161a' },
  softness: 0.04,
  pulse: { color: '#ff3d3d', period: 2, mix: 0.5 },
  gradient: { top: '#ffd23d', bottom: '#ff3d3d' },
  glow: { radius: 0.12, color: '#ff8a3d' },
  shadow: { offset: { x: 0.06, y: -0.06 }, softness: 0.08 },
};
/** Each effect's colours and scalars in a row (`TextEffectLayout.ts`' fields) */
const EFFECT_FIELD_COUNTS: Record<TextEffectName, { colors: number; scalars: number }> = {
  outline: { colors: 1, scalars: 1 },
  softness: { colors: 0, scalars: 1 },
  pulse: { colors: 1, scalars: 3 },
  gradient: { colors: 2, scalars: 2 },
  glow: { colors: 1, scalars: 2 },
  shadow: { colors: 1, scalars: 4 },
};

/**
 * The effect texels a row has past its 4, for the probe's table size: `TextEffectLayout.ts`'
 * packing (each colour a texel, the scalars in their `w` and then texels of their own).
 * @internal
 */
export const getTextMeasureEffectTexels = (effects: readonly TextEffectName[]) => {
  let colors = 0;
  let scalars = 0;
  for (const name of effects) {
    colors += EFFECT_FIELD_COUNTS[name].colors;
    scalars += EFFECT_FIELD_COUNTS[name].scalars;
  }
  return colors + Math.ceil(Math.max(0, scalars - colors) / 4);
};

/** `textMeasureEffect`: `none`, `all` (the six) or effect names joined by `+` (`outline+glow`);
 * anything else is none */
const readEffects = (value: string | null): TextEffectName[] => {
  if (value === 'all') return [...TEXT_EFFECTS];
  const names = (value ?? '').split('+');
  return names.every((n) => TEXT_EFFECTS.some((e) => e === n))
    ? TEXT_EFFECTS.filter((e) => names.includes(e))
    : [];
};

const getEffects = (names: readonly TextEffectName[]): TextEffects | undefined => {
  if (names.length === 0) return undefined;
  const effects: Record<string, unknown> = {};
  for (const name of names) effects[name] = EFFECT_VALUES[name];
  return effects as TextEffects;
};

/** The station's settings, from the URL */
export type TextMeasureParams = {
  case: TextMeasureCase;
  /** The grid's texts (`world`, `setText`) or the followers (`followers`) */
  count: number;
  /** `behind`: the camera turned away from the wall */
  view: 'front' | 'behind';
  /** `setText`: the texts rewritten each frame */
  setTextCount: number;
  /** `followers`, `labels`, `anchors`: which entities move */
  move: TextMeasureMove;
  /** `followers`: world texts added to the followers' batch */
  staticCount: number;
  /** Every text's effects (`world`, `setText`), in `TEXT_EFFECTS`' order; none: empty */
  effects: TextEffectName[];
  font: TextMeasureFont;
  /** `decals`: the wall's surface */
  decalSurface: TextMeasureDecalSurface;
  /** `decalBake`: the cube's material */
  decalBake: TextMeasureDecalBake;
};

/** The most texts a case makes (a batch holds 2^16) */
const MAX_COUNT = 60_000;
const SET_TEXT_SYSTEM_ID = 'textShowcaseMeasureSetText';
const MOVE_SYSTEM_ID = 'textShowcaseMeasureMove';

/** The wall the grid is on: centred at x 0, facing +z, 16:9 like the bench's viewport */
export const TEXT_MEASURE_WALL = { width: 32, height: 18, y: 9, z: -12 };
/** The camera: the wall fills its view (fov 50°, 16:9) */
export const TEXT_MEASURE_POSE = {
  front: {
    pos: { x: 0, y: TEXT_MEASURE_WALL.y, z: 8 },
    look: { x: 0, y: TEXT_MEASURE_WALL.y, z: TEXT_MEASURE_WALL.z },
  },
  behind: {
    pos: { x: 0, y: TEXT_MEASURE_WALL.y, z: 8 },
    look: { x: 0, y: TEXT_MEASURE_WALL.y, z: 28 },
  },
};
/** A 12-glyph text's width in em ("Label-" and six digits: 6.5 in `plexSans`, 6.57 in
 * `plexSansDisplay`, without kerning) and a cell's aspect */
const TEXT_EM_WIDTH = 6.6;
const CELL_ASPECT = 6;

const toInt = (value: string | null, fallback: number) => {
  const n = value === null ? NaN : Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.min(Math.floor(n), MAX_COUNT) : fallback;
};

/** `?textMeasure=<case>` and its parameters, or null without it (or with an unknown case) */
export const readTextMeasureParams = (
  search = window.location.search
): TextMeasureParams | null => {
  const query = new URLSearchParams(search);
  const wanted = query.get('textMeasure');
  const measureCase = TEXT_MEASURE_CASES.find((c) => c === wanted);
  if (!measureCase) return null;
  const move = query.get('textMeasureMove');
  const effect = query.get('textMeasureEffect');
  const font = query.get('textMeasureFont');
  const decalSurface = query.get('textMeasureDecalSurface');
  const decalBake = query.get('textMeasureDecalBake');
  return {
    case: measureCase,
    count: toInt(query.get('textMeasureCount'), 1_000),
    view: query.get('textMeasureView') === 'behind' ? 'behind' : 'front',
    setTextCount: toInt(query.get('textMeasureSetText'), 100),
    move: TEXT_MEASURE_MOVES.find((m) => m === move) ?? 'none',
    staticCount: toInt(query.get('textMeasureStatic'), 0),
    effects: readEffects(effect),
    font: TEXT_MEASURE_FONTS.find((f) => f === font) ?? 'plexSans',
    decalSurface: TEXT_MEASURE_DECAL_SURFACES.find((s) => s === decalSurface) ?? 'flat',
    decalBake: TEXT_MEASURE_DECAL_BAKES.find((b) => b === decalBake) ?? 'none',
  };
};

/** The grid's cell `i` of `count`: its centre on the wall and the text size that fits it */
export const getTextMeasureGrid = (count: number) => {
  // Cells of CELL_ASPECT filling the wall: cols × rows ≥ count
  const cols = Math.max(
    1,
    Math.ceil(
      Math.sqrt((count * TEXT_MEASURE_WALL.width) / (TEXT_MEASURE_WALL.height * CELL_ASPECT))
    )
  );
  const rows = Math.max(1, Math.ceil(count / cols));
  const cellW = TEXT_MEASURE_WALL.width / cols;
  const cellH = TEXT_MEASURE_WALL.height / rows;
  const size = Math.min((cellW * 0.9) / TEXT_EM_WIDTH, cellH * 0.7);
  return {
    size,
    x: (i: number) => -TEXT_MEASURE_WALL.width / 2 + ((i % cols) + 0.5) * cellW,
    y: (i: number) =>
      TEXT_MEASURE_WALL.y + TEXT_MEASURE_WALL.height / 2 - (Math.floor(i / cols) + 0.5) * cellH,
  };
};

/** A 12-glyph string: "Label-" and six digits (every glyph inked: no space) */
export const getTextMeasureString = (n: number) =>
  `Label-${String(n % 1_000_000).padStart(6, '0')}`;

/** What the probe reads of the station each frame */
export type TextMeasureState = {
  params: TextMeasureParams;
  /** Texts made */
  texts: number;
  /** The setText calls' time this frame, ms (`setText` only) */
  setTextMs: number;
};

/** The wall behind the grid, every case's */
export const createTextMeasureWall = () =>
  createMeshEntity(
    {
      geo: {
        type: 'BOX',
        params: {
          width: TEXT_MEASURE_WALL.width + 1,
          height: TEXT_MEASURE_WALL.height + 1,
          depth: 0.2,
        },
      },
      mat: createMaterial({
        id: 'textShowcase_measureWall',
        type: 'BASIC',
        params: { color: '#1d2228' },
      }),
      position: { x: 0, y: TEXT_MEASURE_WALL.y, z: TEXT_MEASURE_WALL.z - 0.15 },
    },
    { appId: 'textShowcaseMeasureWall', debugData: { name: 'Text showcase: measurement wall' } }
  );

/**
 * Builds the measurement station for `params`: the wall, the texts, and the per-frame systems
 * (`setText`'s rewrites, `followers`' moves).
 * @returns the state the probe reads, and the systems' removal (the scene's exit)
 */
export const createTextMeasureStation = (params: TextMeasureParams, world: ECSWorld) => {
  createTextMeasureWall();
  const state: TextMeasureState = { params, texts: 0, setTextMs: 0 };
  const isFollowers = params.case === 'followers';
  const gridCount = isFollowers ? params.count + params.staticCount : params.count;
  const grid = getTextMeasureGrid(gridCount);
  const texts: TextObject[] = [];
  const entities: number[] = [];
  // The followers keep p392's plain texts: an effect is a fragment's work, not a follower's
  const effects = isFollowers ? undefined : getEffects(params.effects);

  for (let i = 0; i < gridCount; i++) {
    const position = { x: grid.x(i), y: grid.y(i), z: TEXT_MEASURE_WALL.z };
    const text = createText({
      id: `textMeasure_${i}`,
      text: getTextMeasureString(i),
      font: params.font,
      size: grid.size,
      color: '#f4efe6',
      ...(effects ? { effects } : {}),
    });
    if (isFollowers && i < params.count) {
      // The follower's own transform is the identity: its entity stands in its cell
      const entityId = createGroupEntity({ position }, { world });
      text.attach({ to: 'ENTITY', entityId, world });
      entities.push(entityId);
    } else {
      text.setLocalTransform({ position });
    }
    texts.push(text);
  }
  state.texts = texts.length;

  let frame = 0;
  if (params.case === 'setText') {
    const n = Math.min(params.setTextCount, texts.length);
    world.addSystem(ECSSystemStage.APP_LOGIC, SET_TEXT_SYSTEM_ID, () => {
      frame++;
      const start = performance.now();
      // A new string each frame: the same length, other digits
      for (let i = 0; i < n; i++) texts[i].setText(getTextMeasureString(frame * 7 + i));
      state.setTextMs = performance.now() - start;
    });
  }
  const moved = params.move === 'all' ? entities.length : params.move === 'one' ? 1 : 0;
  const pos = { x: 0, y: 0, z: TEXT_MEASURE_WALL.z };
  if (isFollowers && moved > 0) {
    world.addSystem(ECSSystemStage.APP_LOGIC, MOVE_SYSTEM_ID, () => {
      frame++;
      // A small sway in place, a new pose every frame
      const dz = 0.05 * Math.sin(frame * 0.2);
      for (let i = 0; i < moved && i < entities.length; i++) {
        pos.x = grid.x(i);
        pos.y = grid.y(i);
        pos.z = TEXT_MEASURE_WALL.z + dz;
        world.setTransform(entities[i], { pos });
      }
    });
  }

  const remove = () => {
    world.removeSystem(SET_TEXT_SYSTEM_ID);
    world.removeSystem(MOVE_SYSTEM_ID);
  };
  return { state, remove };
};
