// The text showcase's measurement station (p392 Phase 5): built only with `?textMeasure=<case>`,
// in place of the other stations (the scene JSON's few texts stay: the measurement's 0 count
// holds them), so a visit without it and the scene runner's baselines are unchanged.
//
// Cases (`devTools/bench/textMeasure.ts` loads a page per case):
// - `world`: `textMeasureCount` world texts of 12 inked glyphs (one batch: `plexSans`, `PLANE`,
//   `WORLD`, the default key) in a grid on a wall facing the camera, sized so the grid fills the
//   view at every count; `textMeasureView=behind` turns the camera away from the wall (every text
//   off screen: what a culling pass would save, p392 D4).
// - `setText`: the same grid, `textMeasureSetText` of its texts (100 by default) given a new
//   string of 12 glyphs every frame (a per-frame system, timed by the probe).
// - `followers`: `textMeasureCount` texts each attached to a group entity of its own (the grid's
//   cells), `textMeasureMove=none|one|all` moving none, the first or every entity each frame;
//   `textMeasureStatic` adds that many world texts to the same batch (a large static table with a
//   moving follower in it: the whole-table upload, p392 Phase 2's audit item 2).
import {
  createGroupEntity,
  createMaterial,
  createMeshEntity,
  ECSSystemStage,
  type ECSWorld,
} from 'aekasha';
import { createText, type TextObject } from 'aekasha/text';

/** The cases */
export const TEXT_MEASURE_CASES = ['world', 'setText', 'followers'] as const;
export type TextMeasureCase = (typeof TEXT_MEASURE_CASES)[number];
/** What the followers' entities do each frame */
export const TEXT_MEASURE_MOVES = ['none', 'one', 'all'] as const;
export type TextMeasureMove = (typeof TEXT_MEASURE_MOVES)[number];

/** The station's settings, from the URL */
export type TextMeasureParams = {
  case: TextMeasureCase;
  /** The grid's texts (`world`, `setText`) or the followers (`followers`) */
  count: number;
  /** `behind`: the camera turned away from the wall */
  view: 'front' | 'behind';
  /** `setText`: the texts rewritten each frame */
  setTextCount: number;
  /** `followers`: which entities move */
  move: TextMeasureMove;
  /** `followers`: world texts added to the followers' batch */
  staticCount: number;
};

/** The most texts a case makes (a batch holds 2^16) */
const MAX_COUNT = 60_000;
const SET_TEXT_SYSTEM_ID = 'textShowcaseMeasureSetText';
const MOVE_SYSTEM_ID = 'textShowcaseMeasureMove';

/** The wall the grid is on: centred at x 0, facing +z, 16:9 like the bench's viewport */
const WALL = { width: 32, height: 18, y: 9, z: -12 };
/** The camera: the wall fills its view (fov 50°, 16:9) */
export const TEXT_MEASURE_POSE = {
  front: { pos: { x: 0, y: WALL.y, z: 8 }, look: { x: 0, y: WALL.y, z: WALL.z } },
  behind: { pos: { x: 0, y: WALL.y, z: 8 }, look: { x: 0, y: WALL.y, z: 28 } },
};
/** A 12-glyph text's width in em (`plexSans`: "Label-" and six digits) and a cell's aspect */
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
  return {
    case: measureCase,
    count: toInt(query.get('textMeasureCount'), 1_000),
    view: query.get('textMeasureView') === 'behind' ? 'behind' : 'front',
    setTextCount: toInt(query.get('textMeasureSetText'), 100),
    move: TEXT_MEASURE_MOVES.find((m) => m === move) ?? 'none',
    staticCount: toInt(query.get('textMeasureStatic'), 0),
  };
};

/** The grid's cell `i` of `count`: its centre on the wall and the text size that fits it */
const getGrid = (count: number) => {
  // Cells of CELL_ASPECT filling the wall: cols × rows ≥ count
  const cols = Math.max(
    1,
    Math.ceil(Math.sqrt((count * WALL.width) / (WALL.height * CELL_ASPECT)))
  );
  const rows = Math.max(1, Math.ceil(count / cols));
  const cellW = WALL.width / cols;
  const cellH = WALL.height / rows;
  const size = Math.min((cellW * 0.9) / TEXT_EM_WIDTH, cellH * 0.7);
  return {
    size,
    x: (i: number) => -WALL.width / 2 + ((i % cols) + 0.5) * cellW,
    y: (i: number) => WALL.y + WALL.height / 2 - (Math.floor(i / cols) + 0.5) * cellH,
  };
};

/** A 12-glyph string: "Label-" and six digits (every glyph inked: no space) */
const label = (n: number) => `Label-${String(n % 1_000_000).padStart(6, '0')}`;

/** What the probe reads of the station each frame */
export type TextMeasureState = {
  params: TextMeasureParams;
  /** Texts made */
  texts: number;
  /** The setText calls' time this frame, ms (`setText` only) */
  setTextMs: number;
};

/**
 * Builds the measurement station for `params`: the wall, the texts, and the per-frame systems
 * (`setText`'s rewrites, `followers`' moves).
 * @returns the state the probe reads, and the systems' removal (the scene's exit)
 */
export const createTextMeasureStation = (params: TextMeasureParams, world: ECSWorld) => {
  createMeshEntity(
    {
      geo: { type: 'BOX', params: { width: WALL.width + 1, height: WALL.height + 1, depth: 0.2 } },
      mat: createMaterial({
        id: 'textShowcase_measureWall',
        type: 'BASIC',
        params: { color: '#1d2228' },
      }),
      position: { x: 0, y: WALL.y, z: WALL.z - 0.15 },
    },
    { appId: 'textShowcaseMeasureWall', debugData: { name: 'Text showcase: measurement wall' } }
  );
  const state: TextMeasureState = { params, texts: 0, setTextMs: 0 };
  const isFollowers = params.case === 'followers';
  const gridCount = isFollowers ? params.count + params.staticCount : params.count;
  const grid = getGrid(gridCount);
  const texts: TextObject[] = [];
  const entities: number[] = [];

  for (let i = 0; i < gridCount; i++) {
    const position = { x: grid.x(i), y: grid.y(i), z: WALL.z };
    const text = createText({
      id: `textMeasure_${i}`,
      text: label(i),
      font: 'plexSans',
      size: grid.size,
      color: '#f4efe6',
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
      for (let i = 0; i < n; i++) texts[i].setText(label(frame * 7 + i));
      state.setTextMs = performance.now() - start;
    });
  }
  const moved = params.move === 'all' ? entities.length : params.move === 'one' ? 1 : 0;
  const pos = { x: 0, y: 0, z: WALL.z };
  if (isFollowers && moved > 0) {
    world.addSystem(ECSSystemStage.APP_LOGIC, MOVE_SYSTEM_ID, () => {
      frame++;
      // A small sway in place, a new pose every frame
      const dz = 0.05 * Math.sin(frame * 0.2);
      for (let i = 0; i < moved && i < entities.length; i++) {
        pos.x = grid.x(i);
        pos.y = grid.y(i);
        pos.z = WALL.z + dz;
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
