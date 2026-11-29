// p392 D1: the live texts by id, and the queue of texts changed since the feature's system last
// ran. Texts belong to no ECS world, so both are module-wide.
import type { TextObject } from './TextObject';
import type { TextPool } from './TextPool';

const texts = new Map<string, TextObject>();
let isInstalled = false;
/** A scene load is running (`loadStart` until `loadSettled`) */
let isSceneLoading = false;
let autoIdCounter = 0;
/** The effects' clock in seconds (`setTextEffectClock`), null for the main loop's time */
let effectClock: (() => number) | null = null;
// p394: the labels' leaders
/** Run by the texts' system each call after the followers' rows */
let frameHook: (() => void) | null = null;

/** The texts changed since the last drain, each once (its `isQueued` says so) */
const queue: TextObject[] = [];
// p394 D2: the screen text pools
/** The live pools, in no order */
const pools: TextPool[] = [];
/** The pools' renderer's frame (TextPoolRenderer.ts, loaded with the first pool), given the
 * effects' clock */
let poolUpdater: ((now: number) => void) | null = null;

/**
 * Whether the `text()` feature installed the texts (`installTexts`): `createText` throws without.
 * @internal
 */
export const isTextFeatureInstalled = () => isInstalled;

/**
 * Marks the texts installed. For `installTexts`.
 * @internal
 */
export const setTextFeatureInstalled = () => {
  isInstalled = true;
};

/**
 * Sets whether a scene load is running (from the `loadStart` scene hook to `loadSettled`). For
 * `installTexts`.
 * @internal
 */
export const setTextSceneLoading = (isLoading: boolean) => {
  isSceneLoading = isLoading;
};

/**
 * Whether a scene load is running: the renderer keeps an empty batch until it has settled, so the
 * next scene's texts in that font and key reuse it.
 * @internal
 */
export const isTextSceneLoading = () => isSceneLoading;

/**
 * Sets the effects' clock. For `setTextEffectClock`.
 * @internal
 */
export const setTextEffectClockFn = (clock: (() => number) | null) => {
  effectClock = clock;
};

/**
 * Sets the work the texts' system runs after the followers' rows each call (once per world a
 * frame), on their final poses: the labels' leaders. One hook; `null` removes it.
 * @internal
 */
export const setTextFrameHook = (hook: (() => void) | null) => {
  frameHook = hook;
};

/**
 * The texts' system's frame hook, or null.
 * @internal
 */
export const getTextFrameHook = () => frameHook;

/**
 * The effects' clock set by `setTextEffectClock`, null for the main loop's time.
 * @internal
 */
export const getTextEffectClock = () => effectClock;

/**
 * A text id no live text has (`text_<n>`), for a text created without an `id`. For `createText`.
 * @internal
 */
export const nextTextId = () => {
  let id: string;
  do id = `text_${autoIdCounter++}`;
  while (texts.has(id));
  return id;
};

/**
 * Adds a created text to the registry. For `createText`.
 * @internal
 */
export const registerText = (text: TextObject) => texts.set(text.id, text);

/**
 * Takes a disposed text out of the registry. For `TextObject.dispose`.
 * @internal
 */
export const unregisterText = (id: string) => texts.delete(id);

/**
 * The live text with `id`, if any.
 * @internal
 */
export const getRegisteredText = (id: string) => texts.get(id);

/**
 * Every live text, by id (the registry's own map: don't change it while iterating it).
 * @internal
 */
export const getRegisteredTexts = (): ReadonlyMap<string, TextObject> => texts;

/**
 * Queues a changed text for the feature's system (once until the next drain). A disposed text is
 * queued too, so its glyphs leave their batch.
 * @internal
 */
export const queueTextUpdate = (text: TextObject) => {
  if (text.isQueued) return;
  text.isQueued = true;
  queue.push(text);
};

/**
 * The queued texts, in the order they were first changed. The caller handles each, then calls
 * `clearTextUpdateQueue`.
 * @internal
 */
export const getTextUpdateQueue = (): readonly TextObject[] => queue;

/**
 * Empties the queue (its texts' `isQueued` cleared), keeping the array.
 * @internal
 */
export const clearTextUpdateQueue = () => {
  for (const text of queue) text.isQueued = false;
  queue.length = 0;
};

/**
 * Adds a created pool to the live ones. For `createTextPool`.
 * @internal
 */
export const registerTextPool = (pool: TextPool) => {
  pools.push(pool);
};

/**
 * Takes a disposed pool out (swap-remove). For `TextPool.dispose`.
 * @internal
 */
export const unregisterTextPool = (pool: TextPool) => {
  const index = pools.indexOf(pool);
  if (index < 0) return;
  const last = pools.pop() as TextPool;
  if (last !== pool) pools[index] = last;
};

/**
 * The live pools (the registry's own array: don't change it while iterating it; a disposal
 * swap-removes, so walk it backwards to dispose).
 * @internal
 */
export const getRegisteredTextPools = (): readonly TextPool[] => pools;

/**
 * Sets the pools' renderer's frame, run by the texts' system after its queue and fades. For
 * TextPoolRenderer.ts' load.
 * @internal
 */
export const setTextPoolUpdater = (updater: ((now: number) => void) | null) => {
  poolUpdater = updater;
};

/**
 * The pools' renderer's frame once it's loaded, else null.
 * @internal
 */
export const getTextPoolUpdater = () => poolUpdater;
