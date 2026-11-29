// p394 D2: screen text pools, for text that appears and disappears many times a second (damage
// numbers, pickups). A pool is a fixed number of slots in one batch of its own: a spawn takes an
// expired slot or the oldest, records its string or number, place, colour and motion in the
// pool's typed arrays and marks the slot, allocating nothing. The renderer's side
// (TextPoolRenderer.ts, `import()`ed with the first pool into the texts' lazy chunk) lays the
// marked slots out once a frame and writes their rows; the motion (rise, drift, scale, the fade
// out) is the graph's, from the spawn's start on the effects' clock, so the CPU writes once per
// spawn. This module imports no layout and nothing of the renderer: an app that makes no pool
// downloads none of it.
import * as THREE from 'three/webgpu';
import { IS_DEBUG_ENV } from '../../kernel/config/Config';
import { lerror, lwarn } from '../../utils/Logger';
import { getFont, type FontData } from './Fonts';
import { TextEffectState } from './TextEffectState';
import {
  isTextFeatureInstalled,
  registerTextPool,
  setTextPoolUpdater,
  unregisterTextPool,
} from './TextRegistry';
import { loadTextRendererAsync } from './TextRendererLoad';
import type { TextPoolDrawing } from './TextPoolRenderer';
import type {
  TextAnchor,
  TextBlend,
  TextEffectName,
  TextEffects,
  TextOrientation,
  TextSizing,
} from './TextTypes';

/**
 * How `spawnNumber` writes a number's sign, as a list.
 */
export const TEXT_NUMBER_SIGNS = ['NEGATIVE', 'ALWAYS'] as const;
/**
 * How `spawnNumber` writes a number's sign: `NEGATIVE` a `-` before a negative number, `ALWAYS` a
 * `+` before a positive one too. A number that rounds to 0 has none.
 */
export type TextNumberSign = (typeof TEXT_NUMBER_SIGNS)[number];

/**
 * A spawn's scale over its life: from `from` at its start to `to` at its end, eased out (most of
 * the change early: a pop).
 */
export type TextSpawnScale = {
  /** At the spawn, 0 or above. */
  from?: number;
  /** At the lifetime's end, 0 or above. */
  to?: number;
};

/**
 * What a spawn sets besides its string or number; the pool's props give the defaults.
 */
export type TextSpawnOptions = {
  /** Where it appears, in world space (the anchor's point there); copied. */
  position: THREE.Vector3Like;
  /** Its fill colour. A number or a `THREE.Color` allocates nothing; a CSS string is parsed once
   * and kept (64 of them). */
  color?: THREE.ColorRepresentation;
  /** 0..1. */
  opacity?: number;
  /** How far it rises over its life, in em (× the pool's `size`), along the text's up. */
  rise?: number;
  /** How far it moves right over its life, in em along the text's right (negative: left). */
  drift?: number;
  /** Its scale over its life. */
  scale?: TextSpawnScale;
  /** Its life in ms, above 0: it's gone at the end. */
  lifetime?: number;
  /** The life's last ms over which it fades out, 0 or above (default the lesser of 300 ms and the
   * lifetime). */
  fadeOut?: number;
};

/**
 * A string's spawn (`TextPool.spawn`).
 */
export type TextSpawn = TextSpawnOptions & {
  /** The string, kept by reference until the slot is taken again (a line feed breaks a line). */
  text: string;
};

/**
 * A number's spawn (`TextPool.spawnNumber`): formatted when it's drawn, no string made.
 */
export type TextNumberSpawn = TextSpawnOptions & {
  /** Digits after the point, an integer 0-10 (rounded half away from zero). Default 0. */
  decimals?: number;
  /** Default `NEGATIVE`. */
  sign?: TextNumberSign;
  /** Before the sign (`x`). */
  prefix?: string;
  /** After the digits (` XP`). */
  suffix?: string;
};

/**
 * A screen text pool's options (`createTextPool`): its look, shared by every spawn, its size and
 * the spawns' defaults.
 */
export type TextPoolProps = {
  /** Named in the warnings and the batch's name; default `textPool_<n>`. */
  id?: string;
  /** A loaded font's id (the scene's `fonts`, or `loadFontAsync` first). */
  font: string;
  /** Spawns alive at once, 1-4,096; a spawn past them takes the oldest's slot. Default 32. */
  capacity?: number;
  /** Glyphs a spawn draws at most, 1-256 (a longer one is cut, warned once). Default 8. */
  maxGlyphs?: number;
  /** The em's size, in CSS pixels (`SCREEN`) or metres (`WORLD`). Default 16 or 1. */
  size?: number;
  /** Default `SCREEN`. */
  sizing?: TextSizing;
  /** Default `BILLBOARD`. */
  orientation?: TextOrientation;
  /** The spawn's point at its position. Default `MIDDLE_CENTER`. */
  anchor?: TextAnchor;
  /** Between glyphs, in em. Default 0. */
  letterSpacing?: number;
  /** Every spawn's effects, one set of values (`setEffect` changes them). */
  effects?: TextEffects;
  /** Hidden by what's in front of it. Default false: a number at a hit point on a surface would
   * be half cut by it. */
  depthTest?: boolean;
  /** Default 1: drawn after every text and transparent object at 0 (with `depthTest` false, over
   * them). */
  renderOrder?: number;
  /** Default `AUTO` (`BLEND`). */
  blend?: TextBlend;
  /** Kept on scene switches (default: disposed with the scene). */
  persistent?: boolean;
  /** The spawns' default colour. Default white. */
  color?: THREE.ColorRepresentation;
  /** The spawns' default opacity. Default 1. */
  opacity?: number;
  /** The spawns' default rise, in em. Default 1.5. */
  rise?: number;
  /** The spawns' default drift, in em. Default 0. */
  drift?: number;
  /** The spawns' default scale. Default 1 throughout. */
  scale?: TextSpawnScale;
  /** The spawns' default lifetime, in ms. Default 1,000. */
  lifetime?: number;
  /** The spawns' default fade out, in ms. Default the lesser of 300 and the lifetime. */
  fadeOut?: number;
};

/**
 * A slot's kind: empty (or cleared).
 * @internal
 */
export const TEXT_POOL_EMPTY = 0;
/**
 * A slot's kind: a string spawn.
 * @internal
 */
export const TEXT_POOL_STRING = 1;
/**
 * A slot's kind: a number spawn.
 * @internal
 */
export const TEXT_POOL_NUMBER = 2;

/**
 * The floats a slot's motion takes in `TextPoolSlots.motions`: lifetime and fade out (seconds),
 * rise and drift (em), scale from and to.
 * @internal
 */
export const TEXT_POOL_MOTION_FLOATS = 6;

/**
 * A pool's spawns as its handle records them and the renderer reads them: a record per slot in
 * typed arrays, the slots marked since the renderer last ran, and what the renderer writes back
 * (each spawn's start and end on the effects' clock, the clock's last value).
 * @internal
 */
export class TextPoolSlots {
  /** The number of slots: the pool's spawns at once. */
  readonly capacity: number;
  /** Each slot's `TEXT_POOL_*` kind. */
  readonly kinds: Uint8Array;
  /** A string spawn's string (kept by reference). */
  readonly strings: (string | null)[];
  /** A number spawn's number. */
  readonly numbers: Float64Array;
  /** A number spawn's decimals. */
  readonly decimals: Uint8Array;
  /** A number spawn's sign: 0 `NEGATIVE`, 1 `ALWAYS`. */
  readonly signs: Uint8Array;
  /** A number spawn's prefix. */
  readonly prefixes: (string | undefined)[];
  /** A number spawn's suffix. */
  readonly suffixes: (string | undefined)[];
  /** x, y, z per slot (world space). */
  readonly positions: Float64Array;
  /** Linear r, g, b and the opacity per slot. */
  readonly colors: Float32Array;
  /** `TEXT_POOL_MOTION_FLOATS` per slot. */
  readonly motions: Float32Array;
  /** Each spawn's number in the pool's order (the oldest is the least). */
  readonly sequence: Float64Array;
  /** Each spawn's start on the effects' clock (s), NaN until the renderer draws it. */
  readonly starts: Float64Array;
  /** Each spawn's end on the effects' clock (s): Infinity until drawn, −Infinity when empty. */
  readonly ends: Float64Array;
  /** The slots marked since the renderer last ran (the first `dirtyCount`). */
  readonly dirty: Int32Array;
  /** Marked slots. */
  dirtyCount = 0;
  /** Whether a slot is in `dirty`. */
  readonly isDirty: Uint8Array;
  /** Spawns so far (the next spawn's `sequence`). */
  spawned = 0;
  /** The effects' clock when the renderer last ran (s): a spawn's end at or before it is past. */
  now = -Infinity;

  /** Empty slots. */
  constructor(capacity: number) {
    this.capacity = capacity;
    this.kinds = new Uint8Array(capacity);
    this.strings = new Array<string | null>(capacity).fill(null);
    this.numbers = new Float64Array(capacity);
    this.decimals = new Uint8Array(capacity);
    this.signs = new Uint8Array(capacity);
    this.prefixes = new Array<string | undefined>(capacity).fill(undefined);
    this.suffixes = new Array<string | undefined>(capacity).fill(undefined);
    this.positions = new Float64Array(capacity * 3);
    this.colors = new Float32Array(capacity * 4);
    this.motions = new Float32Array(capacity * TEXT_POOL_MOTION_FLOATS);
    this.sequence = new Float64Array(capacity);
    this.starts = new Float64Array(capacity).fill(NaN);
    this.ends = new Float64Array(capacity).fill(-Infinity);
    this.dirty = new Int32Array(capacity);
    this.isDirty = new Uint8Array(capacity);
  }

  /** Whether a slot holds a spawn not yet past its end (one not drawn yet included). */
  isLive(slot: number) {
    return this.kinds[slot] !== TEXT_POOL_EMPTY && this.ends[slot] > this.now;
  }

  /** Marks a slot for the renderer (once until it runs). */
  mark(slot: number) {
    if (this.isDirty[slot]) return;
    this.isDirty[slot] = 1;
    this.dirty[this.dirtyCount++] = slot;
  }

  /** Marks every live slot (a new drawing, the effects' values changed). */
  markLive() {
    for (let i = 0; i < this.capacity; i++) if (this.isLive(i)) this.mark(i);
  }

  /** Empties a slot (its row's opacity written 0 when the renderer runs). */
  clear(slot: number) {
    if (this.kinds[slot] === TEXT_POOL_EMPTY) return;
    this.kinds[slot] = TEXT_POOL_EMPTY;
    this.strings[slot] = null;
    this.prefixes[slot] = undefined;
    this.suffixes[slot] = undefined;
    this.starts[slot] = NaN;
    this.ends[slot] = -Infinity;
    this.mark(slot);
  }
}

/** The pool options a value is checked against: past them, warned once per pool and option */
type CheckedOption = 'lifetime' | 'fadeOut' | 'rise' | 'drift' | 'scale' | 'opacity' | 'decimals';

const DEFAULT_SIZES: Record<TextSizing, number> = { WORLD: 1, SCREEN: 16 };
const DEFAULT_CAPACITY = 32;
const MAX_CAPACITY = 4096;
const DEFAULT_MAX_GLYPHS = 8;
const MAX_GLYPHS = 256;
const DEFAULT_RISE = 1.5;
const DEFAULT_LIFETIME_MS = 1000;
const DEFAULT_FADE_OUT_MS = 300;
const MAX_DECIMALS = 10;
const COLOR_CACHE_SIZE = 64;

/** CSS colours parsed once: linear r, g, b */
const colorCache = new Map<string, Float32Array>();
const scratchColor = new THREE.Color();

/**
 * A colour's linear r, g, b into `out` at `o`, allocating nothing for a number or a Color (a CSS
 * string the first time it's seen: kept, 64 of them). The pools' and the debug text's.
 * @internal
 */
export const writeTextLinearColor = (
  color: THREE.ColorRepresentation,
  out: Float32Array,
  o: number
) => {
  if (typeof color === 'string') {
    const cached = colorCache.get(color);
    if (cached) {
      out[o] = cached[0];
      out[o + 1] = cached[1];
      out[o + 2] = cached[2];
      return;
    }
    // Parsed (three's parser allocates); kept while the cache has room
    scratchColor.set(color);
    if (colorCache.size < COLOR_CACHE_SIZE) {
      colorCache.set(color, new Float32Array([scratchColor.r, scratchColor.g, scratchColor.b]));
    }
  } else {
    scratchColor.set(color);
  }
  out[o] = scratchColor.r;
  out[o + 1] = scratchColor.g;
  out[o + 2] = scratchColor.b;
};

let poolCounter = 0;

type PoolRenderer = typeof import('./TextPoolRenderer');
let poolRendererLoading: Promise<PoolRenderer> | null = null;

/** Loads the pools' renderer (once; a failed load is tried again by the next pool) and the texts'
 * renderer it runs in */
const loadTextPoolRendererAsync = () => {
  poolRendererLoading ??= import('./TextPoolRenderer').then(
    (module) => {
      setTextPoolUpdater(module.updateTextPools);
      return module;
    },
    (error: unknown) => {
      poolRendererLoading = null;
      lerror(`[Text] The screen text pools' code didn't load (${String(error)}).`);
      throw error;
    }
  );
  // A failed load is logged by each
  Promise.all([poolRendererLoading, loadTextRendererAsync()]).catch(() => {});
};

/**
 * A screen text pool: spawns that appear, move and fade out by themselves, many a second, in one
 * draw (damage numbers, pickups, "+1"s). Create one with `createTextPool`; each `spawn` or
 * `spawnNumber` takes an expired slot or the oldest spawn's, allocating nothing.
 *
 * The motion (`rise`, `drift`, `scale`, the fade out) runs on the GPU from the spawn's first
 * drawn frame, on the texts' effects clock (`setTextEffectClock`): it follows the play speed,
 * stands still while the loop is paused, and under the UI kit's reduced motion keeps the spawn
 * still for its lifetime.
 * @example
 * ```ts
 * import { createTextPool } from 'aekasha/text';
 *
 * const damage = createTextPool({
 *   font: 'digitsDisplay',
 *   capacity: 64,
 *   size: 22,
 *   effects: { outline: { width: 0.06, color: '#000000' } },
 * });
 * damage.spawnNumber(-42, { position: hitPoint, color: 0xff4040, rise: 2 });
 * damage.spawn({ text: 'MISS', position: hitPoint, scale: { from: 1.6, to: 1 } });
 * ```
 */
export class TextPool {
  /** `TextPoolProps.id`, or a generated `textPool_<n>`. */
  readonly id: string;
  /** Kept on scene switches. */
  readonly persistent: boolean;
  /** Spawns alive at once. */
  readonly capacity: number;
  /** Glyphs a spawn draws at most. */
  readonly maxGlyphs: number;
  /** The em's size (CSS pixels or metres). */
  readonly size: number;
  /** The spawns' sizing. */
  readonly sizing: TextSizing;
  /** The spawns' orientation. */
  readonly orientation: TextOrientation;
  /** The spawn's point at its position. */
  readonly anchor: TextAnchor;
  /** Between glyphs, in em. */
  readonly letterSpacing: number;
  /** Hidden by what's in front of it. */
  readonly depthTest: boolean;
  /** The batch's render order. */
  readonly renderOrder: number;
  /** The blend mode asked for. */
  readonly blend: TextBlend;

  /**
   * The spawns' records, read by the renderer.
   * @internal
   */
  readonly slots: TextPoolSlots;
  /**
   * The effects, resolved (every spawn's row gets the same values).
   * @internal
   */
  readonly effectState = new TextEffectState();
  /**
   * The set of effects changed: the renderer makes the pool's batch again for the new variant.
   * @internal
   */
  isVariantDirty = false;
  /**
   * The pool's batch, made by the renderer (TextPoolRenderer.ts), null until it runs.
   * @internal
   */
  drawing: TextPoolDrawing | null = null;
  /**
   * The spawns' defaults: linear colour and opacity, lifetime and fade out (s, the fade out NaN
   * for the lifetime's default), rise and drift (em), scale from and to.
   * @internal
   */
  readonly defaults = new Float32Array(10);

  private readonly _font: FontData;
  private disposed = false;
  /** The options warned about (`CheckedOption`s), and the cut and the non-finite number */
  private readonly warned = new Set<string>();

  /**
   * Use `createTextPool`.
   * @internal
   */
  constructor(id: string, props: TextPoolProps) {
    this.id = id;
    const font = getFont(props.font);
    if (!font) {
      const msg = `createTextPool: the font "${props.font}" isn't loaded. List it in the scene's \`fonts\`, or await \`loadFontAsync('${props.font}')\` first.`;
      lerror(msg);
      throw new Error(msg);
    }
    this._font = font;
    this.persistent = props.persistent ?? false;
    this.capacity = this.checkCount(props.capacity, DEFAULT_CAPACITY, MAX_CAPACITY, 'capacity');
    this.maxGlyphs = this.checkCount(props.maxGlyphs, DEFAULT_MAX_GLYPHS, MAX_GLYPHS, 'maxGlyphs');
    this.sizing = props.sizing ?? 'SCREEN';
    const size = props.size ?? DEFAULT_SIZES[this.sizing];
    if (Number.isFinite(size) && size > 0) {
      this.size = size;
    } else {
      this.size = DEFAULT_SIZES[this.sizing];
      lwarn(`[Text] createTextPool "${id}": its size ${size} isn't above 0; ${this.size} kept.`);
    }
    this.orientation = props.orientation ?? 'BILLBOARD';
    this.anchor = props.anchor ?? 'MIDDLE_CENTER';
    this.letterSpacing = props.letterSpacing ?? 0;
    this.depthTest = props.depthTest ?? false;
    this.renderOrder = props.renderOrder ?? 1;
    this.blend = props.blend ?? 'AUTO';
    this.slots = new TextPoolSlots(this.capacity);
    if (props.effects) {
      for (const name of Object.keys(props.effects) as TextEffectName[]) {
        this.effectState.set(name, props.effects[name], id);
      }
    }
    // The defaults: built in, then the props' checked over them
    const d = this.defaults;
    writeTextLinearColor(0xffffff, d, 0);
    d[3] = 1;
    d[4] = DEFAULT_LIFETIME_MS / 1000;
    d[5] = NaN;
    d[6] = DEFAULT_RISE;
    d[7] = 0;
    d[8] = 1;
    d[9] = 1;
    this.writeOptions(props, d, 0);
  }

  /** The spawns' font. */
  get font(): FontData {
    return this._font;
  }

  /** Every spawn's effects (the options as given, merged; each effect's object a copy). */
  get effects(): Readonly<TextEffects> {
    return this.effectState.options;
  }

  /** Disposed (its spawns gone, its spawns refused). */
  get isDisposed() {
    return this.disposed;
  }

  /** Spawns not yet past their lifetime (those not drawn yet included). */
  get liveCount() {
    let count = 0;
    for (let i = 0; i < this.capacity; i++) if (this.slots.isLive(i)) count++;
    return count;
  }

  /**
   * Spawns a string: it appears at `position` on the next frame, moves and fades out over its
   * lifetime. Takes an expired slot, else the oldest spawn's (which goes at once). Allocates
   * nothing (the string is kept by reference).
   * @param spawn the string and where, with any of the pool's defaults overridden
   * @returns false when the pool is disposed
   * @example
   * ```ts
   * pickups.spawn({ text: '+1 key', position: chest.position, color: 0xffd040 });
   * ```
   */
  spawn(spawn: TextSpawn): boolean {
    if (this.disposed) return false;
    const slot = this.take();
    const s = this.slots;
    s.kinds[slot] = TEXT_POOL_STRING;
    s.strings[slot] = spawn.text;
    s.prefixes[slot] = undefined;
    s.suffixes[slot] = undefined;
    this.writeSpawn(slot, spawn);
    return true;
  }

  /**
   * Spawns a number, formatted when it's drawn (no string made): `-42`, `+15` (`sign:
   * 'ALWAYS'`), `3.5` (`decimals: 1`), `x3` (`prefix`). Otherwise as `spawn`.
   * @param value a finite number (NaN or an infinity isn't spawned, warned once)
   * @param spawn where, its format, and any of the pool's defaults overridden
   * @returns false when the pool is disposed or the number isn't finite
   * @example
   * ```ts
   * damage.spawnNumber(-hit.amount, { position: hit.point, color: hit.isCrit ? 0xffd040 : 0xff4040 });
   * heals.spawnNumber(15, { position: player.position, sign: 'ALWAYS', color: 0x40ff80 });
   * ```
   */
  spawnNumber(value: number, spawn: TextNumberSpawn): boolean {
    if (this.disposed) return false;
    if (!Number.isFinite(value)) {
      if (this.shouldWarn('number')) {
        this.warn(`spawnNumber's value ${value} isn't a finite number: not spawned.`);
      }
      return false;
    }
    const slot = this.take();
    const s = this.slots;
    s.kinds[slot] = TEXT_POOL_NUMBER;
    s.strings[slot] = null;
    s.numbers[slot] = value;
    let decimals = spawn.decimals ?? 0;
    if (!(Number.isInteger(decimals) && decimals >= 0 && decimals <= MAX_DECIMALS)) {
      this.warnOption('decimals', decimals, 'an integer 0-10');
      decimals = 0;
    }
    s.decimals[slot] = decimals;
    s.signs[slot] = spawn.sign === 'ALWAYS' ? 1 : 0;
    s.prefixes[slot] = spawn.prefix;
    s.suffixes[slot] = spawn.suffix;
    this.writeSpawn(slot, spawn);
    return true;
  }

  /**
   * Turns an effect on with its values, merges values into one that's on, or turns it off
   * (`null`), for every spawn, the live ones included (a value is a row write per live spawn; a
   * new set of effects makes the pool's batch again).
   * @example
   * ```ts
   * damage.setEffect('glow', { radius: 0.06, color: '#ff8040' });
   * damage.setEffect('glow', null);
   * ```
   */
  setEffect<K extends TextEffectName>(name: K, value: TextEffects[K] | null) {
    if (this.disposed) return;
    const change = this.effectState.set(name, value, this.id);
    if (change === 'NONE') return;
    if (change === 'SET') this.isVariantDirty = true;
    this.slots.markLive();
  }

  /** Removes every spawn now (the pool stays). */
  clear() {
    for (let i = 0; i < this.capacity; i++) this.slots.clear(i);
  }

  /** Removes the pool and its spawns; later spawns are refused. A scene switch disposes a pool
   * that isn't `persistent`. */
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    unregisterTextPool(this);
    this.drawing?.dispose();
    this.drawing = null;
    this.slots.strings.fill(null);
  }

  /** An expired (or empty) slot, else the oldest spawn's */
  private take() {
    const s = this.slots;
    let oldest = 0;
    for (let i = 0; i < this.capacity; i++) {
      if (s.kinds[i] === TEXT_POOL_EMPTY || s.ends[i] <= s.now) return i;
      if (s.sequence[i] < s.sequence[oldest]) oldest = i;
    }
    return oldest;
  }

  /** The spawn's place, colour and motion into its slot (the defaults under it), marked */
  private writeSpawn(slot: number, spawn: TextSpawnOptions) {
    const s = this.slots;
    const p = slot * 3;
    s.positions[p] = spawn.position.x;
    s.positions[p + 1] = spawn.position.y;
    s.positions[p + 2] = spawn.position.z;
    const c = slot * 4;
    const m = slot * TEXT_POOL_MOTION_FLOATS;
    const d = this.defaults;
    s.colors[c] = d[0];
    s.colors[c + 1] = d[1];
    s.colors[c + 2] = d[2];
    s.colors[c + 3] = d[3];
    for (let i = 0; i < TEXT_POOL_MOTION_FLOATS; i++) s.motions[m + i] = d[4 + i];
    this.writeOptions(spawn, s.colors, c, s.motions, m);
    // The fade out's default: the lesser of 300 ms and the lifetime
    if (Number.isNaN(s.motions[m + 1])) {
      s.motions[m + 1] = Math.min(DEFAULT_FADE_OUT_MS / 1000, s.motions[m]);
    }
    s.sequence[slot] = s.spawned++;
    s.starts[slot] = NaN;
    s.ends[slot] = Infinity;
    s.mark(slot);
  }

  /**
   * The options' colour and motion over `colors` at `c` (r, g, b, opacity) and `motions` at `m`
   * (`TEXT_POOL_MOTION_FLOATS`; the defaults' own layout continues the colour's when omitted),
   * each checked: an invalid one is warned once per pool and option and left as it was
   */
  private writeOptions(
    options: Omit<TextSpawnOptions, 'position'>,
    colors: Float32Array,
    c: number,
    motions = colors,
    m = c + 4
  ) {
    if (options.color !== undefined) writeTextLinearColor(options.color, colors, c);
    const { opacity, lifetime, fadeOut, rise, drift, scale } = options;
    if (opacity !== undefined) {
      if (Number.isFinite(opacity)) colors[c + 3] = Math.min(1, Math.max(0, opacity));
      else this.warnOption('opacity', opacity, 'a number 0..1');
    }
    if (lifetime !== undefined) {
      if (Number.isFinite(lifetime) && lifetime > 0) motions[m] = lifetime / 1000;
      else this.warnOption('lifetime', lifetime, 'ms above 0');
    }
    if (fadeOut !== undefined) {
      if (Number.isFinite(fadeOut) && fadeOut >= 0) motions[m + 1] = fadeOut / 1000;
      else this.warnOption('fadeOut', fadeOut, 'ms, 0 or above');
    }
    if (rise !== undefined) {
      if (Number.isFinite(rise)) motions[m + 2] = rise;
      else this.warnOption('rise', rise, 'a finite number of em');
    }
    if (drift !== undefined) {
      if (Number.isFinite(drift)) motions[m + 3] = drift;
      else this.warnOption('drift', drift, 'a finite number of em');
    }
    if (scale) {
      this.writeScale(scale.from, motions, m + 4);
      this.writeScale(scale.to, motions, m + 5);
    }
  }

  private writeScale(value: number | undefined, motions: Float32Array, offset: number) {
    if (value === undefined) return;
    if (Number.isFinite(value) && value >= 0) motions[offset] = value;
    else this.warnOption('scale', value, 'a scale, 0 or above');
  }

  /** A capacity or glyph count: an integer 1..max, else the default (warned) */
  private checkCount(value: number | undefined, fallback: number, max: number, name: string) {
    if (value === undefined) return fallback;
    if (Number.isInteger(value) && value >= 1 && value <= max) return value;
    lwarn(
      `[Text] createTextPool "${this.id}": its ${name} ${value} isn't an integer 1-${max}; ${fallback} kept.`
    );
    return fallback;
  }

  private warnOption(option: CheckedOption, value: number, expected: string) {
    if (!this.shouldWarn(option)) return;
    this.warn(`its ${option} ${value} isn't ${expected}: the previous value kept (warned once).`);
  }

  /** Whether to warn about `key` now (the debug env, the first time per pool), marking it: the
   * caller builds its message only then, so a production spawn makes no string */
  private shouldWarn(key: string) {
    if (!IS_DEBUG_ENV || this.warned.has(key)) return false;
    this.warned.add(key);
    return true;
  }

  private warn(message: string) {
    lwarn(`[Text] Text pool "${this.id}": ${message}`);
  }

  /**
   * Warns once per pool, in the debug env: a spawn cut to `maxGlyphs`. For the renderer.
   * @internal
   */
  warnCut(glyphs: number) {
    if (!this.shouldWarn('cut')) return;
    this.warn(
      `a spawn of ${glyphs} glyphs was cut to its maxGlyphs ${this.maxGlyphs} (warned once). Give the pool a larger maxGlyphs.`
    );
  }
}

/**
 * Creates a screen text pool: a fixed number of spawns drawn together, each appearing at a world
 * point and rising, drifting, scaling and fading out by itself over its lifetime (damage numbers,
 * pickups, hit markers). A spawn allocates nothing and its motion costs no CPU after it. Spawns
 * made before the text renderer has loaded draw once it has (`preloadTextRendererAsync` loads it
 * early). The pool goes with its scene unless `persistent`.
 * @param props its font (loaded), look, size and the spawns' defaults
 * @returns the pool: `spawn`, `spawnNumber`
 * @example
 * ```ts
 * import { createTextPool } from 'aekasha/text';
 *
 * const damage = createTextPool({ font: 'digitsDisplay', capacity: 64, size: 22, color: '#ff4040' });
 * damage.spawnNumber(-42, { position: hitPoint, rise: 2, scale: { from: 1.6, to: 1 } });
 * ```
 */
export const createTextPool = (props: TextPoolProps): TextPool => {
  if (!isTextFeatureInstalled()) {
    const msg =
      "createTextPool: the text feature isn't installed. Add `text()` (from 'aekasha/text') to InitEngine's `features`.";
    lerror(msg);
    throw new Error(msg);
  }
  const pool = new TextPool(props.id ?? `textPool_${poolCounter++}`, props);
  registerTextPool(pool);
  loadTextPoolRendererAsync();
  return pool;
};
