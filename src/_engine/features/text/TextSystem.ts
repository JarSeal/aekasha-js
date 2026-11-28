// p392 D4: the texts' per-frame work, the renderer's lazy chunk (TextRendererLoad.ts loads it and
// runs `updateTexts` from the systems it registers). It drains the update queue (TextRegistry.ts): a text whose
// batch key changed moves batches, a text whose layout is dirty is laid out into the one shared
// buffer and copied into its glyph range, a text whose row is dirty gets its row written. Then
// the attached texts (the followers) get their rows written from their targets' final poses when
// those changed, the batches compact and flush, and a batch empty for a frame is disposed (one
// that empties during a scene load waits until the load has settled: D6).
//
// Texts belong to no world, but a system is per world: every world's calls it (the queue drains
// on the first; a follower's row is written only when it changed), and an empty batch waits whole
// main loop frames. No allocation once the buffers have grown.
import * as THREE from 'three/webgpu';
import { IS_DEBUG_ENV } from '../../kernel/config/Config';
import { ComponentType } from '../../kernel/ecs/ECSCoreComponents';
import { getMainLoopFrame } from '../../kernel/loop/MainLoop';
import { getRootScene } from '../../kernel/scene/Scene';
import { lerror, lwarn } from '../../utils/Logger';
import type { FontData } from './Fonts';
import { TextBatch, type TextBatchSlot } from './TextBatch';
import { TextLayoutBuffer } from './TextLayout';
import { TEXT_DIRTY_BATCH, TEXT_DIRTY_LAYOUT, TEXT_DIRTY_ROW, type TextObject } from './TextObject';
import { layoutTextObject } from './TextObjectLayout';
import { clearTextUpdateQueue, getTextUpdateQueue, isTextSceneLoading } from './TextRegistry';
import { TEXT_TABLE_MAX_ROWS } from './TextTable';
import { getTextVariant, resolveTextBlend } from './TextVariants';

/** The layout every dirty text is laid out into, then copied from */
const layoutBuffer = new TextLayoutBuffer(256);
/** The batches by font, then by key (variant, depth test, render order) */
const batchesByFont = new Map<FontData, Map<string, TextBatch>>();
/** Every batch, for the per-frame pass */
const batches: TextBatch[] = [];
/** The texts attached to an entity or an Object3D: their rows follow their targets */
const followers: TextBatchSlot[] = [];
const scratchWorld = new THREE.Matrix4();
/** `updateTexts`' calls: a follower written from the queue isn't written again in its pass */
let pass = 0;

/** The batch a text belongs in now, made (and added to the root scene) on first use */
const getBatchFor = (text: TextObject) => {
  const font = text.font;
  const blend = resolveTextBlend(text.blend);
  const variant = getTextVariant(text.orientation, text.sizing, blend);
  const key = `${variant}|${text.depthTest ? 1 : 0}|${text.renderOrder}`;
  let byKey = batchesByFont.get(font);
  if (!byKey) {
    byKey = new Map();
    batchesByFont.set(font, byKey);
  }
  let batch = byKey.get(key);
  if (!batch) {
    batch = new TextBatch(font, {
      key,
      variant,
      depthTest: text.depthTest,
      renderOrder: text.renderOrder,
    });
    byKey.set(key, batch);
    batches.push(batch);
    getRootScene()?.add(batch.mesh);
  }
  return batch;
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

/** The Object3D an attached text follows, or null when its entity is gone */
const getTarget = (text: TextObject): THREE.Object3D | null => {
  const attachment = text.resolvedAttachment;
  if (attachment.to === 'OBJECT3D') return attachment.object3D;
  if (attachment.to !== 'ENTITY') return null;
  const { world, entityId } = attachment;
  if (!world.isAlive(entityId)) return null;
  return world.getComponent(entityId, ComponentType.OBJECT3D)?.value ?? null;
};

/** Writes a text's row: its world matrix (its target's × its own), colour and opacity, 0 when
 * hidden (the graph collapses its quads) */
const writeRow = (slot: TextBatchSlot) => {
  const text = slot.text as TextObject;
  let matrix = slot.local;
  let isShown = text.visible;
  if (text.resolvedAttachment.to !== 'WORLD') {
    const target = getTarget(text);
    if (target) {
      // Its parents' and its own final pose this frame (the render updates them only later)
      target.updateWorldMatrix(true, false);
      matrix = scratchWorld.multiplyMatrices(target.matrixWorld, slot.local);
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
  slot.batch.table.writeRow(slot.row, matrix, r, g, b, isShown ? text.opacity : 0);
};

/** The texts a full table refused, warned once each */
const refusedTexts = new WeakSet<TextObject>();

/** Handles one queued text */
const updateQueuedText = (text: TextObject) => {
  let slot = text.batchSlot;
  if (text.isDisposed) {
    if (slot) releaseSlot(slot);
    text.batchSlot = null;
    return;
  }
  let flags = text.dirtyFlags;
  if (flags & TEXT_DIRTY_BATCH || !slot) {
    const batch = getBatchFor(text);
    if (slot?.batch !== batch) {
      if (slot) releaseSlot(slot);
      slot = batch.addText(text);
      text.batchSlot = slot;
      if (!slot) {
        if (!refusedTexts.has(text)) {
          refusedTexts.add(text);
          lerror(
            `[Text] Text "${text.id}" isn't drawn: its batch (font "${text.font.id}") holds ${TEXT_TABLE_MAX_ROWS} texts already. Give some another render order or font.`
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
  const queue = getTextUpdateQueue();
  for (let i = 0; i < queue.length; i++) updateQueuedText(queue[i]);
  clearTextUpdateQueue();

  for (let i = 0; i < followers.length; i++) {
    const slot = followers[i];
    if (slot.writtenPass !== pass) writeRow(slot);
  }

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

const disposeBatch = (batch: TextBatch, index: number) => {
  const byKey = batchesByFont.get(batch.font);
  byKey?.delete(batch.key);
  if (byKey?.size === 0) batchesByFont.delete(batch.font);
  const last = batches.pop() as TextBatch;
  if (last !== batch) batches[index] = last;
  batch.dispose();
};

/**
 * The live batches, for the debugger and the tests (the system's own list: don't change it).
 * @internal
 */
export const getTextBatches = (): readonly TextBatch[] => batches;
