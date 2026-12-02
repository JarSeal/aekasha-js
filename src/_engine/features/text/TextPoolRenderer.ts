// p394 D2: the screen text pools' renderer, in the texts' lazy chunk (TextPool.ts `import()`s it
// with the first pool; the texts' system runs `updateTextPools` once a frame through the
// registry's hook, after its queue and fades). Each pool has its own table and one uncelled batch
// of fixed slots (`TextBatch.reserveSlot`: a row and `maxGlyphs` quads each, never moved), its
// variant the pool's with the motion bit. A marked slot is laid out (its string, or its number
// formatted into code points: no string made) and its row written: the translation, colour and
// opacity, the effects' values (one set for the pool, the gradient on the spawn's box) and the
// motion's (its start, the first frame drawing it, on the effects' clock). From then on the graph
// moves it; the CPU only hides the batch once the last spawn has ended. No allocation per frame.
// A slot holds its spawn's runtime glyphs of a dynamic font (GlyphHolds.ts) until its next spawn,
// its clearing or the batch's dispose (a new batch writes every live spawn again).
import * as THREE from 'three/webgpu';
import { getMainLoopFrame } from '../../kernel/loop/MainLoop';
import { getRootScene } from '../../kernel/scene/Scene';
import { getHUDRootCMP, hasHudRoot } from '../../ui/core/HUD';
import { getMotionFactor } from '../../ui/core/Motion';
import { TEXT_DYNAMIC_CELL, TextBatch, type TextBatchSlot } from './TextBatch';
import { TextBatchTable } from './TextBatchTable';
import { packTextEffects, type TextEffectSource } from './TextEffectLayout';
import {
  layoutText,
  layoutTextCodePoints,
  TextLayoutBuffer,
  type TextLayoutParams,
} from './TextLayout';
import { holdLayoutGlyphs, releaseGlyphHold, type GlyphHold } from './GlyphHolds';
import { formatTextNumber, type TextNumberFormat } from './TextNumber';
import { requestMissingTextGlyph } from './TextObjectLayout';
import {
  TEXT_POOL_EMPTY,
  TEXT_POOL_MOTION_FLOATS,
  TEXT_POOL_STRING,
  type TextPool,
} from './TextPool';
import { getRegisteredTextPools } from './TextRegistry';
import { TEXT_TABLE_BASE_FLOATS } from './TextTable';
import { getTextVariant, resolveTextBlend, TEXT_EFFECT_BITS } from './TextVariants';

/** The layout every marked slot is laid out into, then copied from */
const layoutBuffer = new TextLayoutBuffer(64);
/** A number spawn's code points (a pool's spawn draws 256 glyphs at most) */
const codePoints = new Uint32Array(512);
const numberFormat: TextNumberFormat = { decimals: 0, sign: 'NEGATIVE' };
const scratchMatrix = new THREE.Matrix4();
/** A row's effect and motion values, packed before their write (room for every part's) */
const scratchEffects = new Float32Array(64);

// The kit's motion factor reads a computed style (a cost and an allocation): once a second at most
const MOTION_FACTOR_FRAMES = 60;
let motionFactor = 1;
let motionFactorFrame = -Infinity;

/** The kit's motion factor (0 under reduced motion; 1 without a HUD root), read again after
 * `MOTION_FACTOR_FRAMES` main loop frames */
const getPoolMotionFactor = () => {
  const frame = getMainLoopFrame();
  if (frame - motionFactorFrame >= MOTION_FACTOR_FRAMES || frame < motionFactorFrame) {
    motionFactorFrame = frame;
    motionFactor = hasHudRoot() ? getMotionFactor(getHUDRootCMP().elem) : 1;
  }
  return motionFactor;
};

/**
 * A pool's graph variant: its orientation, sizing, blend and effects, and the motion.
 * @internal
 */
export const getTextPoolVariant = (pool: TextPool) =>
  getTextVariant(
    pool.orientation,
    pool.sizing,
    resolveTextBlend(pool.blend),
    pool.effectState.bits | TEXT_EFFECT_BITS.motion
  );

/**
 * A pool's batch: its own table and material (one key, `pool:<id>`) and one uncelled batch with a
 * fixed slot per spawn. Made by the renderer, again when the pool's set of effects changes.
 * @internal
 */
export class TextPoolDrawing {
  /** The graph's variant bits. */
  readonly variant: number;
  /** The table and material. */
  readonly shared: TextBatchTable;
  /** The one batch: `capacity × maxGlyphs` quads. */
  readonly batch: TextBatch;
  /** Each pool slot's row and glyph range. */
  readonly slots: TextBatchSlot[] = [];
  /** Each pool slot's runtime glyphs of a dynamic font (null: none). */
  readonly holds: (GlyphHold | null)[] = [];
  /** The latest end of a drawn spawn on the effects' clock (s): drawn while it's ahead. */
  lastEnd = -Infinity;
  /** The layout's inputs, the pool's. */
  readonly params: TextLayoutParams;
  /** What the effects' packing reads, the box the slot's (also the reach warnings' key: once
   * per pool). */
  readonly source: TextEffectSource & { bounds: { min: { y: number }; max: { y: number } } };

  /** The batch of `pool`'s slots, in `variant`'s graph (add its mesh to a scene). */
  constructor(pool: TextPool, variant: number) {
    this.variant = variant;
    const { font } = pool;
    this.shared = new TextBatchTable(font, {
      key: `pool:${pool.id}`,
      variant,
      depthTest: pool.depthTest,
      renderOrder: pool.renderOrder,
      isDynamic: true,
    });
    this.batch = new TextBatch(this.shared, TEXT_DYNAMIC_CELL);
    this.batch.mesh.name = `text pool: ${pool.id} (${font.id})`;
    // A pool holds at most 4,096 spawns: its table has room
    for (let i = 0; i < pool.capacity; i++) {
      this.slots.push(this.batch.reserveSlot(pool.maxGlyphs) as TextBatchSlot);
      this.holds.push(null);
    }
    this.params = {
      size: pool.size,
      maxWidth: Infinity,
      lineHeight: font.metrics.lineHeight,
      letterSpacing: pool.letterSpacing,
      align: 'CENTER',
      anchor: pool.anchor,
    };
    this.source = {
      id: pool.id,
      font,
      size: pool.size,
      effectState: pool.effectState,
      bounds: { min: { y: 0 }, max: { y: 0 } },
    };
  }

  /** Frees the batch, its table and material (the font's atlas is the font's), and gives back
   * its slots' glyphs. */
  dispose() {
    for (let i = 0; i < this.holds.length; i++) releaseGlyphHold(this.holds[i]);
    this.holds.fill(null);
    this.batch.dispose();
  }
}

/**
 * The pools' frame: each live pool's batch made (again for a new set of effects), its marked
 * slots laid out and written, its batch uploaded, and hidden once its last spawn has ended.
 * @internal
 * @param now the effects' clock (s): a new spawn's start
 */
export const updateTextPools = (now: number) => {
  const pools = getRegisteredTextPools();
  for (let i = 0; i < pools.length; i++) updatePool(pools[i], now);
};

const updatePool = (pool: TextPool, now: number) => {
  const s = pool.slots;
  let drawing = pool.drawing;
  // A clock that went back (another one set, a scene's step clock from 0 again): the spawns drawn
  // on the old one go (they'd come back when it got there again)
  if (now < s.now) {
    for (let i = 0; i < pool.capacity; i++) if (!Number.isNaN(s.starts[i])) s.clear(i);
    if (drawing) drawing.lastEnd = -Infinity;
  }
  s.now = now;
  if (drawing && pool.isVariantDirty) {
    drawing.dispose();
    drawing = null;
  }
  pool.isVariantDirty = false;
  if (!drawing) {
    drawing = pool.drawing = new TextPoolDrawing(pool, getTextPoolVariant(pool));
    // A new batch: every live spawn written into it (its start kept)
    s.markLive();
  }
  const { mesh } = drawing.batch;
  const root = getRootScene();
  if (root && mesh.parent !== root) root.add(mesh);
  if (s.dirtyCount > 0) {
    const factor = getPoolMotionFactor();
    for (let i = 0; i < s.dirtyCount; i++) {
      const slot = s.dirty[i];
      s.isDirty[slot] = 0;
      writeSlot(pool, drawing, slot, now, factor);
    }
    s.dirtyCount = 0;
  }
  drawing.batch.flush();
  // Nothing alive: no draw (its quads would collapse, but their vertices would still run)
  mesh.visible = drawing.lastEnd > now;
};

/** Lays out a marked slot and writes its glyphs and row (an empty one: opacity 0) */
const writeSlot = (
  pool: TextPool,
  drawing: TextPoolDrawing,
  index: number,
  now: number,
  motionFactor: number
) => {
  const s = pool.slots;
  const slot = drawing.slots[index];
  const { table, effectLayout } = drawing.shared;
  const p = index * 3;
  scratchMatrix.makeTranslation(s.positions[p], s.positions[p + 1], s.positions[p + 2]);
  const kind = s.kinds[index];
  if (kind === TEXT_POOL_EMPTY) {
    table.writeRow(slot.row, scratchMatrix, 0, 0, 0, 0);
    releaseGlyphHold(drawing.holds[index]);
    return;
  }

  const { font } = pool;
  if (kind === TEXT_POOL_STRING) {
    layoutText(font, s.strings[index] ?? '', drawing.params, layoutBuffer, requestMissingTextGlyph);
  } else {
    numberFormat.decimals = s.decimals[index];
    numberFormat.sign = s.signs[index] === 1 ? 'ALWAYS' : 'NEGATIVE';
    numberFormat.prefix = s.prefixes[index];
    numberFormat.suffix = s.suffixes[index];
    const length = formatTextNumber(s.numbers[index], numberFormat, codePoints);
    layoutTextCodePoints(
      font,
      codePoints,
      length,
      drawing.params,
      layoutBuffer,
      requestMissingTextGlyph
    );
  }
  drawing.holds[index] = holdLayoutGlyphs(drawing.holds[index], font, layoutBuffer);
  if (layoutBuffer.glyphCount > pool.maxGlyphs) {
    pool.warnCut(layoutBuffer.glyphCount);
    layoutBuffer.glyphCount = pool.maxGlyphs;
  }
  drawing.batch.writeGlyphs(slot, layoutBuffer);

  const m = index * TEXT_POOL_MOTION_FLOATS;
  const lifetime = s.motions[m];
  // Its start: the first frame drawing it
  if (Number.isNaN(s.starts[index])) {
    s.starts[index] = now;
    s.ends[index] = now + lifetime;
  }
  if (s.ends[index] > drawing.lastEnd) drawing.lastEnd = s.ends[index];
  const c = index * 4;
  table.writeRow(
    slot.row,
    scratchMatrix,
    s.colors[c],
    s.colors[c + 1],
    s.colors[c + 2],
    s.colors[c + 3]
  );

  // The pool's effects (the gradient on this spawn's box), then the motion's values
  const { source } = drawing;
  source.bounds.min.y = layoutBuffer.minY;
  source.bounds.max.y = layoutBuffer.maxY;
  packTextEffects(source, effectLayout, scratchEffects);
  const o = effectLayout.offsets;
  const size = pool.size;
  const scaleTo = s.motions[m + 5];
  scratchEffects[o.motionStart as number] = s.starts[index];
  scratchEffects[o.motionLifetime as number] = lifetime;
  // Reduced motion: still for its lifetime, gone at its end
  scratchEffects[o.motionFadeOut as number] = s.motions[m + 1] * motionFactor;
  scratchEffects[o.motionRise as number] = s.motions[m + 2] * size * motionFactor;
  scratchEffects[o.motionDrift as number] = s.motions[m + 3] * size * motionFactor;
  scratchEffects[o.motionScaleFrom as number] =
    scaleTo + (s.motions[m + 4] - scaleTo) * motionFactor;
  scratchEffects[o.motionScaleTo as number] = scaleTo;
  table.writeFloats(slot.row, TEXT_TABLE_BASE_FLOATS, scratchEffects, effectLayout.floats);
};
