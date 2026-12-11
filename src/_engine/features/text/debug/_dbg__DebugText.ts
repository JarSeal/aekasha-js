// p394 D4: immediate-mode debug text (`drawDebugText`, debug/DebugText.ts, the thin entry). Each
// call is laid out at once and appended to an immediate batch (`TextBatch.appendGlyphs`): one
// table row per call (its place and colour), its glyphs after the previous call's. The batches
// are flushed last in `APP_RENDER_SYNC` (and in `MAIN` while the app loop is paused), so every
// call since the last flush is drawn in the next render, once; a flush with no call empties them.
// Two kinds: on top (no depth test) and depth-tested, each made on its first call. Each call is
// on a dark plate with an outline (the outline alone, at plexMono's reach, is under a pixel at
// 12 px: unreadable over a bright sky; the plate is 0.9 opaque for the same reason as the labels'
// 0.8, the blend before the tone mapping, `features/text/CLAUDE.md`). The font is the
// toolkit's `plexMono`, loaded persistent unless a scene already has it; when its atlas goes with
// that scene, the batches are made again once it's loaded again. The overlays (the ECS, physics
// and spatial tabs') draw from the frame callbacks, run right before each flush.
import * as THREE from 'three/webgpu';
import { markDebugHelper } from '../../../debug/Profiler';
import type { DebugTextOptions } from '../../../debug/DebugText';
import { ECSWorld, getECSWorld } from '../../../kernel/ecs/ECS';
import { isAppPlaying } from '../../../kernel/loop/MainLoop';
import { APP_RENDER_SYNC_ORDER, ECSSystemStage } from '../../../kernel/loop/SystemStages';
import { getRootScene } from '../../../kernel/scene/Scene';
import { lerror, llog, lwarn } from '../../../utils/Logger';
import { getFont, loadFontAsync, type FontData } from '../Fonts';
import { TEXT_DYNAMIC_CELL, TextBatch } from '../TextBatch';
import { TextBatchTable } from '../TextBatchTable';
import { TextEffectState } from '../TextEffectState';
import { getTextEffectReach, packTextEffects } from '../TextEffectLayout';
import {
  layoutText,
  prependTextPlate,
  TextLayoutBuffer,
  type TextLayoutParams,
} from '../TextLayout';
import { requestMissingTextGlyph } from '../TextObjectLayout';
import { writeTextLinearColor } from '../TextPool';
import { isTextFeatureInstalled } from '../TextRegistry';
import { TEXT_TABLE_BASE_FLOATS } from '../TextTable';
import { getTextVariant, TEXT_EFFECT_BITS } from '../TextVariants';

/** The debug text's font: the toolkit's */
export const DEBUG_TEXT_FONT_ID = 'plexMono';
/** Calls a kind draws a frame (its table's rows) */
export const DEBUG_TEXT_MAX_CALLS = 1024;
/** Glyphs a kind draws a frame */
export const DEBUG_TEXT_MAX_GLYPHS = 4096;
const DEFAULT_SIZE = 12;
/** After the world's transparent objects (and a screen text pool's 1) */
const RENDER_ORDER = 1000;
/** Every call's plate (em): dark and nearly opaque, tight around the text */
const PLATE = { color: 0x000000, opacity: 0.9, padding: { x: 0.3, y: 0.1 }, radius: 0.2 };
const EMPTY_BOUNDS = { min: { y: 0 }, max: { y: 0 } };

/** One kind's batch: its table, the rows (one per call) and the calls this frame */
export class DebugTextDrawing {
  /** The table and its material. */
  readonly shared: TextBatchTable;
  /** The immediate batch. */
  readonly batch: TextBatch;
  /** The rows, allocated once. */
  readonly rows = new Int32Array(DEBUG_TEXT_MAX_CALLS);
  /** Calls drawn since the frame's reset. */
  calls = 0;

  /** What a call's outline and plate values are packed from (the plate's radius is in the
   * planes' unit: per call, by its size). */
  readonly effectSource: {
    id: string;
    font: FontData;
    size: number;
    effectState: TextEffectState;
    bounds: typeof EMPTY_BOUNDS;
  };

  /** A kind's batch in `font`. */
  constructor(font: FontData, isOnTop: boolean) {
    const bits = TEXT_EFFECT_BITS.outline | TEXT_EFFECT_BITS.plate;
    const variant = getTextVariant('BILLBOARD', 'SCREEN', 'BLEND', bits);
    this.shared = new TextBatchTable(font, {
      key: isOnTop ? 'debug:onTop' : 'debug:depth',
      variant,
      depthTest: !isOnTop,
      renderOrder: RENDER_ORDER,
      isDynamic: true,
    });
    this.batch = new TextBatch(this.shared, TEXT_DYNAMIC_CELL);
    this.batch.mesh.name = `debug text (${isOnTop ? 'on top' : 'depth tested'})`;
    markDebugHelper(this.batch.mesh);

    // The outline at the font's reach: the most its field gives
    const effectState = new TextEffectState();
    effectState.set('outline', { width: getTextEffectReach(font), color: 0x000000 }, 'debugText');
    effectState.set('plate', PLATE, 'debugText');
    this.effectSource = {
      id: 'debugText',
      font,
      size: DEFAULT_SIZE,
      effectState,
      bounds: EMPTY_BOUNDS,
    };
    const { table } = this.shared;
    for (let i = 0; i < DEBUG_TEXT_MAX_CALLS; i++) this.rows[i] = table.allocateRow();
  }

  /** Frees the batch, its table and material (the atlas is the font's). */
  dispose() {
    this.batch.dispose();
  }
}

/** A call's outline and plate values, packed before their write */
const scratchEffects = new Float32Array(64);

const layoutBuffer = new TextLayoutBuffer(64);
const params: TextLayoutParams = {
  size: DEFAULT_SIZE,
  maxWidth: Infinity,
  lineHeight: 1.2,
  letterSpacing: 0,
  align: 'LEFT',
  anchor: 'MIDDLE_CENTER',
  // The anchor is on the plate's box
  padX: PLATE.padding.x,
  padY: PLATE.padding.y,
};
const scratchMatrix = new THREE.Matrix4();
const scratchColor = new Float32Array(3);

let font: FontData | null = null;
let onTop: DebugTextDrawing | null = null;
let depthTested: DebugTextDrawing | null = null;
let isFontLoading = false;
let hasFontFailed = false;
/** The last flush drew the frame's calls: the next call (or flush) starts a new frame */
let isFrameDone = true;
let hasWarnedOverflow = false;
let hasLoggedNoText = false;
let areSystemsRegistered = false;
const frameCallbacks: (() => void)[] = [];
/** The frame callbacks that threw, logged once each */
const failedCallbacks = new WeakSet<() => void>();

const disposeDrawings = () => {
  onTop?.dispose();
  depthTested?.dispose();
  onTop = null;
  depthTested = null;
  isFrameDone = true;
};

/** The font when it's loaded (its load started when it isn't); the batches made again when the
 * loaded one isn't theirs (its atlas went with a scene, and it was loaded again) */
const getDebugTextFont = (): FontData | null => {
  const loaded = getFont(DEBUG_TEXT_FONT_ID) ?? null;
  if (loaded !== font) {
    disposeDrawings();
    font = loaded;
  }
  if (font || isFontLoading || hasFontFailed) return font;
  isFontLoading = true;
  loadFontAsync(DEBUG_TEXT_FONT_ID, { isPersistent: true }).then(
    () => {
      isFontLoading = false;
    },
    (error: unknown) => {
      isFontLoading = false;
      hasFontFailed = true;
      lerror(
        `[Text] The debug text is off: its font "${DEBUG_TEXT_FONT_ID}" didn't load (${String(error)}).`
      );
    }
  );
  return null;
};

/** Empties both kinds for a new frame's calls */
const startFrame = () => {
  isFrameDone = false;
  for (const drawing of [onTop, depthTested]) {
    if (!drawing) continue;
    drawing.batch.resetGlyphs();
    drawing.calls = 0;
  }
};

const warnOverflow = () => {
  if (hasWarnedOverflow) return;
  hasWarnedOverflow = true;
  lwarn(
    `[Text] drawDebugText: a frame drew past ${DEBUG_TEXT_MAX_CALLS} calls or ${DEBUG_TEXT_MAX_GLYPHS} glyphs of one kind (on top, or depth-tested); the rest was dropped (warned once).`
  );
};

/** The kernel's systems, registered with the first call or frame callback */
const registerSystems = () => {
  if (areSystemsRegistered) return;
  areSystemsRegistered = true;
  ECSWorld.registerPlugin((world) => {
    world.addSystem(
      ECSSystemStage.APP_RENDER_SYNC,
      'debugTextSystem',
      debugTextSystem,
      APP_RENDER_SYNC_ORDER.DEBUG_DRAW
    );
    world.addSystem(ECSSystemStage.MAIN, 'debugTextPausedSystem', debugTextPausedSystem);
  });
};

/**
 * Whether the debug text can draw: `text()` is installed (`getDebugTextOffReason`'s, see
 * debug/DebugText.ts).
 * @internal
 */
export const _isDebugTextAvailable = () => isTextFeatureInstalled();

/**
 * `drawDebugText`'s implementation (see debug/DebugText.ts).
 * @internal
 */
export const _drawDebugText = (
  position: THREE.Vector3Like,
  text: string,
  opts?: DebugTextOptions
) => {
  if (!isTextFeatureInstalled()) {
    if (!hasLoggedNoText) {
      hasLoggedNoText = true;
      llog('The debug text is off: it needs the text() feature (aekasha/text).');
    }
    return;
  }
  registerSystems();
  const loaded = getDebugTextFont();
  if (!loaded) return;
  if (isFrameDone) startFrame();
  const isOnTop = opts?.onTop !== false;
  let drawing = isOnTop ? onTop : depthTested;
  if (!drawing) {
    drawing = new DebugTextDrawing(loaded, isOnTop);
    if (isOnTop) onTop = drawing;
    else depthTested = drawing;
  }
  if (drawing.calls >= DEBUG_TEXT_MAX_CALLS) {
    warnOverflow();
    return;
  }
  const size = opts?.size;
  params.size = size !== undefined && Number.isFinite(size) && size > 0 ? size : DEFAULT_SIZE;
  params.anchor = opts?.anchor ?? 'MIDDLE_CENTER';
  params.lineHeight = loaded.metrics.lineHeight;
  layoutText(loaded, text, params, layoutBuffer, requestMissingTextGlyph);
  if (layoutBuffer.glyphCount === 0) return;
  prependTextPlate(layoutBuffer, PLATE.padding.x * params.size, PLATE.padding.y * params.size);
  const row = drawing.rows[drawing.calls];
  if (drawing.batch.appendGlyphs(row, layoutBuffer, DEBUG_TEXT_MAX_GLYPHS) === 0) {
    warnOverflow();
    return;
  }
  drawing.calls++;
  const { effectSource, shared } = drawing;
  effectSource.size = params.size;
  packTextEffects(effectSource, shared.effectLayout, scratchEffects);
  shared.table.writeFloats(row, TEXT_TABLE_BASE_FLOATS, scratchEffects, shared.effectLayout.floats);
  writeTextLinearColor(opts?.color ?? 0xffffff, scratchColor, 0);
  scratchMatrix.makeTranslation(position.x, position.y, position.z);
  drawing.shared.table.writeRow(
    row,
    scratchMatrix,
    scratchColor[0],
    scratchColor[1],
    scratchColor[2],
    1
  );
};

/**
 * Adds a callback run right before each flush of the debug text (the frame's final poses; while
 * the app loop is paused too): an overlay's draw. Registers the debug text's systems.
 * @internal
 * @returns its remover
 */
export const _onDebugTextFrame = (callback: () => void) => {
  registerSystems();
  frameCallbacks.push(callback);
  return () => {
    const index = frameCallbacks.indexOf(callback);
    if (index >= 0) frameCallbacks.splice(index, 1);
  };
};

/**
 * The frame's flush: the frame callbacks, then both kinds' batches uploaded and added to the root
 * scene (empty when nothing was drawn since the last flush).
 * @internal
 */
export const _flushDebugText = () => {
  for (let i = 0; i < frameCallbacks.length; i++) {
    const callback = frameCallbacks[i];
    try {
      callback();
    } catch (error) {
      if (!failedCallbacks.has(callback)) {
        failedCallbacks.add(callback);
        lerror(`[Text] A debug text overlay failed (logged once): ${String(error)}`);
      }
    }
  }
  // The font's atlas went (with the scene that loaded it): nothing draws with it
  if (font && getFont(DEBUG_TEXT_FONT_ID) !== font) {
    disposeDrawings();
    font = null;
  }
  if (isFrameDone) startFrame();
  const root = getRootScene();
  for (const drawing of [onTop, depthTested]) {
    if (!drawing) continue;
    const { mesh } = drawing.batch;
    if (root && mesh.parent !== root) root.add(mesh);
    drawing.batch.flush();
  }
  isFrameDone = true;
};

const debugTextSystem = (world: ECSWorld) => {
  if (world === getECSWorld()) _flushDebugText();
};

/** While the app loop is paused, `APP_RENDER_SYNC` doesn't run */
const debugTextPausedSystem = (world: ECSWorld) => {
  if (!isAppPlaying() && world === getECSWorld()) _flushDebugText();
};

/**
 * The two kinds' batches, for the tests.
 * @internal
 */
export const _getDebugTextDrawings = () => ({ onTop, depthTested });
