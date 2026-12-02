// p392 D4: the texts' per-frame work, the renderer's lazy chunk (TextRendererLoad.ts loads it and
// runs `updateTexts` from the systems it registers). It drains the update queue (TextRegistry.ts): a text whose
// batch key changed moves batches, a text whose layout is dirty is laid out into the one shared
// buffer and copied into its glyph range, a text whose row is dirty gets its row written. Then
// the fading texts get their rows' opacity (p393 D3; nothing while none fades), the screen text
// pools their spawns (p394 D2, TextPoolRenderer.ts, once a pool loaded it), the attached
// texts (the followers) their rows from their targets' final poses, the batches compact and
// flush, and a batch empty for a frame is disposed (one that empties during a scene load waits
// until the load has settled: D6).
//
// Two levels (p392 Phase 5 step 4): a table (`TextBatchTable.ts`) per font data, variant, depth
// test, render order and dynamic flag, and a batch per table and cell. A static text (a world one in
// metres) is in its position's cell's batch, frustum culled by its texts' bound; a dynamic one (a
// follower, a screen-sized text) in its table's one batch, drawn whole. A text crossing into another
// cell moves batch; one moving inside its cell only writes its row and its sphere.
//
// A dynamic font's glyphs that came (p395 D2) are added first, at most `DYNAMIC_GLYPHS_PER_FRAME`
// tiles a frame, and the texts that waited for them are queued for a layout, so they draw them in
// the same frame.
//
// Texts belong to no world, but a system is per world: every world's calls it (the queue drains
// on the first; a follower's row is written only when it changed), and an empty batch waits whole
// main loop frames. No allocation once the buffers have grown.
import * as THREE from 'three/webgpu';
import { IS_DEBUG_ENV } from '../../kernel/config/Config';
import { getElapsedTime, getMainLoopFrame } from '../../kernel/loop/MainLoop';
import { getRootScene } from '../../kernel/scene/Scene';
import { getHUDRootCMP, hasHudRoot } from '../../ui/core/HUD';
import { getMotionFactor } from '../../ui/core/Motion';
import { lerror, lwarn } from '../../utils/Logger';
import { landDynamicGlyphs, type FontData } from './Fonts';
import { releaseGlyphHold } from './GlyphHolds';
import { getTextCellKey, TEXT_DYNAMIC_CELL, TextBatch, type TextBatchSlot } from './TextBatch';
import { TextBatchTable } from './TextBatchTable';
import { packTextEffects } from './TextEffectLayout';
import { textTimeUniform } from './TextEffects';
import { TextLayoutBuffer } from './TextLayout';
import {
  composeAttachedTextMatrix,
  getTextAttachmentTarget,
  getTextFollow,
  TEXT_DIRTY_BATCH,
  TEXT_DIRTY_FADE,
  TEXT_DIRTY_LAYOUT,
  TEXT_DIRTY_ROW,
  type TextObject,
} from './TextObject';
import { layoutTextObject, takeTextsWaitingFor } from './TextObjectLayout';
import {
  clearTextUpdateQueue,
  getTextEffectClock,
  getTextFrameHook,
  getTextPoolUpdater,
  getTextUpdateQueue,
  isTextSceneLoading,
  queueTextUpdate,
} from './TextRegistry';
import { TEXT_TABLE_BASE_FLOATS, TEXT_TABLE_MAX_ROWS } from './TextTable';
import { getTextObjectVariant, TEXT_EFFECT_BITS } from './TextVariants';

/** The layout every dirty text is laid out into, then copied from */
const layoutBuffer = new TextLayoutBuffer(256);
/** The tables by font, then by key (variant, depth test, render order, dynamic) */
const tablesByFont = new Map<FontData, Map<string, TextBatchTable>>();
/** Every batch, for the per-frame pass */
const batches: TextBatch[] = [];
/** The texts attached to an entity or an Object3D: their rows follow their targets */
const followers: TextBatchSlot[] = [];
// p393 D3
/** The texts fading in or out: their row's opacity written each frame until the end */
const fading: TextObject[] = [];
/** Each fading text's start on the effects' clock (s), its duration (ms, the motion factor's
 * applied) and its opacity at the start, by its `fadeIndex` */
let fadeStarts = new Float64Array(16);
let fadeDurations = new Float64Array(16);
let fadeFroms = new Float32Array(16);

/** A typed array twice as long, its values kept */
const grow = <T extends Float64Array | Float32Array>(array: T): T => {
  const grown = new (array.constructor as new (length: number) => T)(array.length * 2);
  grown.set(array);
  return grown;
};
const scratchWorld = new THREE.Matrix4();
/** A text's effect values, packed before their row write (room for every effect's) */
const scratchEffects = new Float32Array(64);
/** `updateTexts`' calls: a follower written from the queue isn't written again in its pass */
let pass = 0;

// p395 D2
/** A dynamic font's tiles placed and written a frame at most: 522 at once were 3.8-5.6 ms of
 * main-thread work on the PC */
const DYNAMIC_GLYPHS_PER_FRAME = 64;
/** The frame the dynamic glyphs were last added in: once a frame, whatever the worlds */
let landedFrame = -1;

/** Adds the dynamic fonts' glyphs that came, and queues the texts that waited for them */
const landGlyphs = (frame: number) => {
  if (frame === landedFrame) return;
  landedFrame = frame;
  const grown = landDynamicGlyphs(DYNAMIC_GLYPHS_PER_FRAME);
  for (let i = 0; i < grown.length; i++) {
    const font = grown[i];
    const waiting = takeTextsWaitingFor(font);
    if (!waiting) continue;
    for (const text of waiting) {
      if (text.isDisposed || text.font !== font) continue;
      text.dirtyFlags |= TEXT_DIRTY_LAYOUT;
      queueTextUpdate(text);
    }
  }
};

/** A text whose bound isn't fixed: it follows a target, or its world size grows with its
 * distance (`SCREEN`). Drawn by its table's uncelled batch. */
const isTextDynamic = (text: TextObject) =>
  text.resolvedAttachment.to !== 'WORLD' || text.sizing === 'SCREEN';

/** The table of a text's key, made on first use (its batches are made by `getBatchIn`) */
const getTableFor = (text: TextObject, isDynamic: boolean) => {
  const font = text.font;
  const variant = getTextObjectVariant(text);
  const key = `${variant}|${text.depthTest ? 1 : 0}|${text.renderOrder}|${isDynamic ? 'd' : 's'}`;
  let byKey = tablesByFont.get(font);
  if (!byKey) {
    byKey = new Map();
    tablesByFont.set(font, byKey);
  }
  let table = byKey.get(key);
  if (!table) {
    table = new TextBatchTable(font, {
      key,
      variant,
      depthTest: text.depthTest,
      renderOrder: text.renderOrder,
      isDynamic,
    });
    byKey.set(key, table);
  }
  return table;
};

/** A table's batch for a cell, made (and added to the root scene) on first use */
const getBatchIn = (table: TextBatchTable, cellKey: number) => {
  let batch = table.batches.get(cellKey);
  if (!batch) {
    batch = new TextBatch(table, cellKey);
    batches.push(batch);
    getRootScene()?.add(batch.mesh);
  }
  return batch;
};

/** The batch a text belongs in now: its table looked up again only when its key may have changed
 * (a batch flag, a new slot, dynamic or not), its cell from its position (no allocation while it
 * stays in its table) */
const getBatchFor = (text: TextObject, slot: TextBatchSlot | null, flags: number) => {
  const isDynamic = isTextDynamic(text);
  const cellKey = isDynamic ? TEXT_DYNAMIC_CELL : getTextCellKey(text.position.x, text.position.z);
  let table = slot?.batch.shared;
  if (!table || flags & TEXT_DIRTY_BATCH || table.isDynamic !== isDynamic) {
    table = getTableFor(text, isDynamic);
  }
  return getBatchIn(table, cellKey);
};

/** A quad's reach past the text's box (its tile's distance range and padding), in em */
const SPHERE_MARGIN_EM = 0.25;

/** A static text's world sphere: its row's translation, and its box's farthest corner from its
 * origin (any orientation) and the quads' margin (with a shadow's offset: its quads grow by it;
 * with a plate, its padding) × its largest scale */
const updateSphere = (slot: TextBatchSlot, text: TextObject) => {
  const { min, max } = text.bounds;
  const x = Math.max(Math.abs(min.x), Math.abs(max.x));
  const y = Math.max(Math.abs(min.y), Math.abs(max.y));
  const effects = text.effectState;
  const shadowEm =
    effects.bits & TEXT_EFFECT_BITS.shadow
      ? Math.hypot(effects.shadowOffsetX, effects.shadowOffsetY)
      : 0;
  const plateEm =
    effects.bits & TEXT_EFFECT_BITS.plate
      ? Math.hypot(effects.platePaddingX, effects.platePaddingY)
      : 0;
  const local = slot.local;
  const radius =
    (Math.sqrt(x * x + y * y) + (SPHERE_MARGIN_EM + shadowEm + plateEm) * text.size) *
    local.getMaxScaleOnAxis();
  const e = local.elements;
  slot.batch.setSphere(slot, e[12], e[13], e[14], radius);
};

const setFollowing = (slot: TextBatchSlot, isFollowing: boolean) => {
  if (isFollowing === slot.followerIndex >= 0) return;
  if (isFollowing) {
    slot.followerIndex = followers.length;
    followers.push(slot);
    return;
  }
  // Swap-remove
  const last = followers.pop() as TextBatchSlot;
  if (last !== slot) {
    followers[slot.followerIndex] = last;
    last.followerIndex = slot.followerIndex;
  }
  slot.followerIndex = -1;
};

/** Takes a text out of its batch (and the followers) */
const releaseSlot = (slot: TextBatchSlot) => {
  setFollowing(slot, false);
  slot.batch.removeText(slot);
};

/** Writes a text's row: its world matrix (its target's × its own), colour and opacity (× its
 * fade's), 0 when hidden (the graph collapses its quads) */
const writeRow = (slot: TextBatchSlot) => {
  const text = slot.text as TextObject;
  let matrix = slot.local;
  let isShown = text.visible;
  if (text.resolvedAttachment.to !== 'WORLD') {
    const target = getTextAttachmentTarget(text);
    if (target) {
      // Its parents' and its own final pose this frame (the render updates them only later)
      target.updateWorldMatrix(true, false);
      matrix = composeAttachedTextMatrix(target, getTextFollow(text), slot.local, scratchWorld);
      // A text entity is its Object3D: hidden with it (`DISABLED`)
      if (text.entityBinding?.ownsEntity && !target.visible) isShown = false;
    } else {
      isShown = false;
      if (IS_DEBUG_ENV && slot.warnedAttachment !== text.resolvedAttachment) {
        slot.warnedAttachment = text.resolvedAttachment;
        lwarn(
          `[Text] Text "${text.id}" is attached to an entity that's gone: hidden until it's attached elsewhere. \`bindTextToEntity\` disposes a text with its entity.`
        );
      }
    }
  }
  const { r, g, b } = text.color;
  const opacity = isShown ? text.opacity * text.fadeOpacity : 0;
  slot.batch.table.writeRow(slot.row, matrix, r, g, b, opacity);
};

/** Writes a text's effect values into its row (its table's layout; nothing without effects):
 * after its layout (the gradient's box) or a value change */
const writeEffects = (slot: TextBatchSlot, text: TextObject) => {
  const layout = slot.batch.shared.effectLayout;
  if (layout.floats === 0) return;
  packTextEffects(text, layout, scratchEffects);
  slot.batch.table.writeFloats(slot.row, TEXT_TABLE_BASE_FLOATS, scratchEffects, layout.floats);
};

/** The kit's motion factor (0 under reduced motion), which scales a fade's duration: the HUD
 * root's `--aek-motion`, 1 without a HUD root */
const getFadeMotionFactor = () => (hasHudRoot() ? getMotionFactor(getHUDRootCMP().elem) : 1);

/** Starts a text's fade (`TEXT_DIRTY_FADE`) at the effects' clock's `now`, from its current fade
 * opacity: added to the fading texts, or restarted there */
const startFade = (text: TextObject, now: number) => {
  let index = text.fadeIndex;
  if (index < 0) {
    index = text.fadeIndex = fading.length;
    fading.push(text);
    if (index >= fadeStarts.length) {
      fadeStarts = grow(fadeStarts);
      fadeDurations = grow(fadeDurations);
      fadeFroms = grow(fadeFroms);
    }
  }
  fadeStarts[index] = now;
  fadeDurations[index] = text.fade.ms * getFadeMotionFactor();
  fadeFroms[index] = text.fadeOpacity;
};

/** Takes the fading text at `index` out of the list (swap-remove) */
const endFade = (index: number) => {
  const text = fading[index];
  const last = fading.length - 1;
  if (index !== last) {
    const moved = fading[last];
    fading[index] = moved;
    moved.fadeIndex = index;
    fadeStarts[index] = fadeStarts[last];
    fadeDurations[index] = fadeDurations[last];
    fadeFroms[index] = fadeFroms[last];
  }
  fading.pop();
  text.fadeIndex = -1;
};

/** Advances every fade to `now` (ease-out), writing its row; a fade in's end leaves the list, a
 * fade out's disposes the text (its glyphs go in the next frame's drain) */
const updateFades = (now: number) => {
  for (let i = fading.length - 1; i >= 0; i--) {
    const text = fading[i];
    if (text.isDisposed) {
      endFade(i);
      continue;
    }
    // A clock that went back (another one set) restarts the fade there, from where it is
    if (now < fadeStarts[i]) {
      fadeStarts[i] = now;
      fadeFroms[i] = text.fadeOpacity;
    }
    const to = text.fade.to;
    const ms = fadeDurations[i];
    const progress = ms > 0 ? Math.min(1, ((now - fadeStarts[i]) * 1000) / ms) : 1;
    const eased = 1 - (1 - progress) * (1 - progress);
    text.fadeOpacity = fadeFroms[i] + (to - fadeFroms[i]) * eased;
    const slot = text.batchSlot;
    if (slot) {
      writeRow(slot);
      slot.writtenPass = pass;
    }
    if (progress < 1) continue;
    endFade(i);
    if (to === 0) text.dispose();
  }
};

/** The texts a full table refused, warned once each */
const refusedTexts = new WeakSet<TextObject>();

/** Handles one queued text */
const updateQueuedText = (text: TextObject) => {
  let slot = text.batchSlot;
  if (text.isDisposed) {
    if (slot) releaseSlot(slot);
    text.batchSlot = null;
    releaseGlyphHold(text.glyphHold);
    text.glyphHold = null;
    return;
  }
  let flags = text.dirtyFlags;
  if (flags & TEXT_DIRTY_FADE) startFade(text, textTimeUniform.value);
  if (flags & (TEXT_DIRTY_BATCH | TEXT_DIRTY_ROW) || !slot) {
    const batch = getBatchFor(text, slot, flags);
    if (slot?.batch !== batch) {
      if (slot) releaseSlot(slot);
      slot = batch.addText(text);
      text.batchSlot = slot;
      if (!slot) {
        if (!refusedTexts.has(text)) {
          refusedTexts.add(text);
          lerror(
            `[Text] Text "${text.id}" isn't drawn: its table (font "${text.font.id}") holds ${TEXT_TABLE_MAX_ROWS} texts already. Give some another render order or font.`
          );
        }
        text.dirtyFlags = 0;
        return;
      }
      // A new batch: its glyphs and row from scratch
      flags |= TEXT_DIRTY_LAYOUT | TEXT_DIRTY_ROW;
    }
  }
  if (flags & TEXT_DIRTY_LAYOUT) {
    layoutTextObject(text, layoutBuffer);
    slot.batch.writeGlyphs(slot, layoutBuffer);
  }
  if (flags & TEXT_DIRTY_ROW) {
    slot.local.compose(text.position, text.quaternion, text.scale);
    setFollowing(slot, text.resolvedAttachment.to !== 'WORLD');
    writeRow(slot);
    slot.writtenPass = pass;
  }
  if (flags & (TEXT_DIRTY_LAYOUT | TEXT_DIRTY_ROW)) {
    writeEffects(slot, text);
    if (!slot.batch.shared.isDynamic) updateSphere(slot, text);
  }
  text.dirtyFlags = 0;
};

/**
 * The texts' frame: the changed texts laid out and written, the followers' rows, the batches'
 * compaction and upload, the empty batches' disposal.
 * @internal
 * @param frame the main loop frame (an empty batch is disposed once it was empty for a whole one)
 */
export const updateTexts = (frame = getMainLoopFrame()) => {
  pass++;
  // The effects' clock (p393): the app's (`setTextEffectClock`), else the main loop's time
  const clock = getTextEffectClock();
  textTimeUniform.value = clock ? clock() : getElapsedTime();
  landGlyphs(frame);
  const queue = getTextUpdateQueue();
  for (let i = 0; i < queue.length; i++) updateQueuedText(queue[i]);
  clearTextUpdateQueue();
  if (fading.length > 0) updateFades(textTimeUniform.value);
  // The screen text pools (p394 D2), once their renderer is in
  getTextPoolUpdater()?.(textTimeUniform.value);

  for (let i = 0; i < followers.length; i++) {
    const slot = followers[i];
    if (slot.writtenPass !== pass) writeRow(slot);
  }
  // The labels' leaders (p394), on the targets' poses the rows just took
  getTextFrameHook()?.();

  for (let i = batches.length - 1; i >= 0; i--) {
    const batch = batches[i];
    if (batch.textCount === 0) {
      if (isTextSceneLoading()) {
        // Held through a scene load (D6): the next scene's texts in its font and key reuse it,
        // its graph not built again. Its mesh is hidden meanwhile (no glyph instances)
        batch.emptySince = -1;
      } else if (batch.emptySince < 0) {
        batch.emptySince = frame;
      } else if (frame > batch.emptySince + 1) {
        disposeBatch(batch, i);
        continue;
      }
    }
    batch.compact();
    batch.flush();
  }
};

/** Disposes an empty batch, and its table with its last batch */
const disposeBatch = (batch: TextBatch, index: number) => {
  const last = batches.pop() as TextBatch;
  if (last !== batch) batches[index] = last;
  batch.dispose();
  const { shared } = batch;
  if (shared.batches.size > 0) return;
  const byKey = tablesByFont.get(shared.font);
  if (byKey?.get(shared.key) === shared) byKey.delete(shared.key);
  if (byKey?.size === 0) tablesByFont.delete(shared.font);
};

/**
 * The live batches, for the debugger and the tests (the system's own list: don't change it).
 * @internal
 */
export const getTextBatches = (): readonly TextBatch[] => batches;

/**
 * The texts fading in or out, for the debugger and the tests (the system's own list: don't change
 * it).
 * @internal
 */
export const getFadingTexts = (): readonly TextObject[] => fading;
