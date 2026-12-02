// p392 D1: the text handle. It owns a text's options and transform; its setters write in place
// and only mark what changed (`dirtyFlags`) and queue the text, so a setter costs no layout and
// no allocation. The feature's per-frame system (TextSystem.ts, a lazy chunk) lays out a queued
// text once (TextObjectLayout.ts), writes its batch's row and moves it between batches.
import * as THREE from 'three/webgpu';
import { getECSWorld } from '../../kernel/ecs/ECS';
import { ComponentType } from '../../kernel/ecs/ECSCoreComponents';
import { existsOrThrow } from '../../utils/Assert';
import { lerror, lwarn } from '../../utils/Logger';
import { getFont, type FontData } from './Fonts';
import type { GlyphHold } from './GlyphHolds';
import type { TextLayoutBuffer, TextLayoutParams } from './TextLayout';
import type { TextBatchSlot } from './TextBatch';
import { TextEffectState, type TextEffectChange } from './TextEffectState';
import { releaseTextEntity, type TextEntityBinding } from './TextEntity';
import { queueTextUpdate, unregisterText } from './TextRegistry';
import type {
  TextAlign,
  TextAnchor,
  TextAttachment,
  TextBlend,
  TextDistanceFade,
  TextEffectName,
  TextEffects,
  TextFollow,
  TextLocalTransform,
  TextOrientation,
  TextPlate,
  TextProps,
  TextSizing,
} from './TextTypes';
import { TEXT_EFFECT_BITS } from './TextVariants';

/**
 * The text's glyphs need a new layout (its string, font, size or layout options changed).
 * @internal
 */
export const TEXT_DIRTY_LAYOUT = 1;
/**
 * The text's row in its batch's table needs a write (its transform, attachment, colour, opacity,
 * visibility or an effect's values changed).
 * @internal
 */
export const TEXT_DIRTY_ROW = 2;
/**
 * The text belongs in another batch (its font, sizing, orientation, blend, depth test, render
 * order, set of effects, plate or distance fade on or off changed).
 * @internal
 */
export const TEXT_DIRTY_BATCH = 4;
/**
 * A fade was asked for (`fadeIn`, `dispose({ fade })`): the system starts it.
 * @internal
 */
export const TEXT_DIRTY_FADE = 8;
const TEXT_DIRTY_ALL = TEXT_DIRTY_LAYOUT | TEXT_DIRTY_ROW | TEXT_DIRTY_BATCH;

/** The default size by sizing: a metre, 16 CSS pixels */
const DEFAULT_SIZES: Record<TextSizing, number> = { WORLD: 1, SCREEN: 16 };

/**
 * A text's attachment with its world resolved: the stored form.
 * @internal
 */
export type ResolvedTextAttachment =
  | Exclude<TextAttachment, { to: 'ENTITY' }>
  | {
      to: 'ENTITY';
      entityId: number;
      world: NonNullable<Extract<TextAttachment, { to: 'ENTITY' }>['world']>;
      follow?: TextFollow;
    };

/**
 * The loaded font `id`, or a throw naming the fix.
 * @internal
 */
export const requireLoadedFont = (id: string, caller: string) => {
  const font = getFont(id);
  if (font) return font;
  const msg = `${caller}: the font "${id}" isn't loaded. List it in the scene's \`fonts\`, or await \`loadFontAsync('${id}')\` first.`;
  lerror(msg);
  throw new Error(msg);
};

const scratchEuler = new THREE.Euler();

/**
 * The Object3D an attached text follows: its `OBJECT3D` attachment's, or its entity's Object3D
 * (looked up each call: an entity's can be swapped); null in world space or when the entity is
 * gone.
 * @internal
 */
export const getTextAttachmentTarget = (text: {
  readonly resolvedAttachment: Readonly<ResolvedTextAttachment>;
}): THREE.Object3D | null => {
  const attachment = text.resolvedAttachment;
  if (attachment.to === 'OBJECT3D') return attachment.object3D;
  if (attachment.to !== 'ENTITY') return null;
  const { world, entityId } = attachment;
  if (!world.isAlive(entityId)) return null;
  return world.getComponent(entityId, ComponentType.OBJECT3D)?.value ?? null;
};

/**
 * What an attached text takes of its target (`TRANSFORM` when it's in world space).
 * @internal
 */
export const getTextFollow = (text: {
  readonly resolvedAttachment: Readonly<ResolvedTextAttachment>;
}): TextFollow =>
  (text.resolvedAttachment.to === 'WORLD' ? undefined : text.resolvedAttachment.follow) ??
  'TRANSFORM';

/**
 * An attached text's world matrix: its target's world matrix × its own (`follow` `TRANSFORM`), or
 * its own moved by the target's world position (`POSITION`). The target's world matrix must be
 * current.
 * @internal
 * @param local the text's own transform as a matrix
 * @param out written and returned
 */
export const composeAttachedTextMatrix = (
  target: THREE.Object3D,
  follow: TextFollow | undefined,
  local: THREE.Matrix4,
  out: THREE.Matrix4
) => {
  if (follow !== 'POSITION') return out.multiplyMatrices(target.matrixWorld, local);
  const t = target.matrixWorld.elements;
  const e = out.copy(local).elements;
  e[12] += t[12];
  e[13] += t[13];
  e[14] += t[14];
  return out;
};

/**
 * A text in the 3D world: a handle usable from any code, no ECS world involved. Create one with
 * `createText` (or `createTextEntity`, which gives it an entity).
 *
 * Its setters write in place and only mark the text changed: the layout runs once per changed
 * text in the feature's system, before the frame renders, however many setters ran. A colour,
 * opacity, transform or visibility change rewrites one row of its batch's table, not its glyphs.
 * @example
 * ```ts
 * import { createText } from 'aekasha/text';
 *
 * const label = createText({ text: 'Ready', font: 'plexSans', size: 0.3, orientation: 'BILLBOARD' });
 * label.setText('Go!'); // laid out again once, before the frame renders
 * label.setColor('#66ff88', 0.8); // colour and opacity: a row write, no relayout
 * label.setLocalTransform({ position: { x: 0, y: 2, z: -4 } });
 * label.setVisible(false);
 * label.dispose();
 * ```
 */
export class TextObject {
  /** The text's id: `TextProps.id`, or a generated `text_<n>` (`getText` finds it). */
  readonly id: string;
  /** A name for debugging: `TextProps.name`, or the id. */
  readonly name: string;
  /** Kept on scene switches (see `TextProps.persistent`). */
  readonly persistent: boolean;

  /**
   * What changed since the system last handled the text (`TEXT_DIRTY_*` bits).
   * @internal
   */
  dirtyFlags = TEXT_DIRTY_ALL;
  /**
   * In the registry's update queue.
   * @internal
   */
  isQueued = false;
  /**
   * Set by Texts.ts (`createTextEntity`, `bindTextToEntity`) while an entity owns this text.
   * @internal
   */
  entityBinding: TextEntityBinding | null = null;
  /**
   * Its row and glyph range in its batch, set by the feature's system (TextSystem.ts).
   * @internal
   */
  batchSlot: TextBatchSlot | null = null;
  /**
   * The runtime glyphs of a dynamic font its last layout drew (GlyphHolds.ts), given back at its
   * next layout or its disposal.
   * @internal
   */
  glyphHold: GlyphHold | null = null;
  /**
   * The fade's factor on the row's opacity (1 without a fade), written by the feature's system.
   * @internal
   */
  fadeOpacity = 1;
  /**
   * The fade asked for: its end opacity (1 in, 0 out) and duration in ms. The system starts it
   * (`TEXT_DIRTY_FADE`) from `fadeOpacity`.
   * @internal
   */
  readonly fade = { to: 1, ms: 0 };
  /**
   * Its place in the system's list of fading texts, -1 while it isn't fading (TextSystem.ts).
   * @internal
   */
  fadeIndex = -1;

  private _text: string;
  private _font: FontData;
  private _sizing: TextSizing;
  private _orientation: TextOrientation;
  private readonly _color = new THREE.Color();
  private _opacity: number;
  private _lineHeight: number | undefined;
  private _depthTest: boolean;
  private _renderOrder: number;
  private _blend: TextBlend;
  private _visible: boolean;
  private _attachment: ResolvedTextAttachment = { to: 'WORLD' };
  private readonly _effects = new TextEffectState();
  private readonly _position = new THREE.Vector3();
  private readonly _quaternion = new THREE.Quaternion();
  private readonly _scale = new THREE.Vector3(1, 1, 1);
  /** The layout's inputs; `lineHeight` resolved from the font at each layout */
  private readonly layoutParams: TextLayoutParams;
  private _glyphCount = 0;
  private _lineCount = 0;
  private readonly _bounds = new THREE.Box3();
  private disposed = false;
  private fadingOut = false;

  /**
   * Use `createText`.
   * @internal
   */
  constructor(id: string, props: TextProps) {
    this.id = id;
    this.name = props.name ?? id;
    this.persistent = props.persistent ?? false;
    this._font = requireLoadedFont(props.font, 'createText');
    this._text = props.text ?? '';
    this._sizing = props.sizing ?? 'WORLD';
    this._orientation = props.orientation ?? 'PLANE';
    this._color.set(props.color ?? 0xffffff);
    this._opacity = clampOpacity(props.opacity ?? 1);
    this._lineHeight = props.lineHeight;
    this._depthTest = props.depthTest ?? true;
    this._renderOrder = props.renderOrder ?? 0;
    this._blend = props.blend ?? 'AUTO';
    this._visible = props.visible ?? true;
    this.layoutParams = {
      size: DEFAULT_SIZES[this._sizing],
      maxWidth: props.maxWidth ?? Infinity,
      lineHeight: this._font.metrics.lineHeight,
      letterSpacing: props.letterSpacing ?? 0,
      align: props.align ?? 'CENTER',
      anchor: props.anchor ?? 'MIDDLE_CENTER',
    };
    if (props.size !== undefined) this.writeSize(props.size);
    if (props.effects) {
      for (const name of Object.keys(props.effects) as TextEffectName[]) {
        this._effects.set(name, props.effects[name], id);
      }
    }
    if (props.plate) this._effects.set('plate', props.plate, id);
    if (props.distanceFade) this._effects.set('distanceFade', props.distanceFade, id);
    this.writeLocalTransform(props);
    if (props.attach) this.attach(props.attach);
    if (props.fadeIn !== undefined) {
      const ms = this.checkFadeMs(props.fadeIn, 'fadeIn');
      if (ms > 0) {
        this.fadeOpacity = 0;
        this.fade.to = 1;
        this.fade.ms = ms;
        this.dirtyFlags |= TEXT_DIRTY_FADE;
      }
    }
    queueTextUpdate(this);
  }

  // --------------------------------------------------------------------------
  // Reading
  // --------------------------------------------------------------------------

  /** The string drawn. */
  get text() {
    return this._text;
  }
  /** The font, loaded (`getFont`'s). */
  get font(): FontData {
    return this._font;
  }
  /** The em's size, in `sizing`'s unit. */
  get size() {
    return this.layoutParams.size;
  }
  /** What `size` measures. */
  get sizing() {
    return this._sizing;
  }
  /** How the text faces. */
  get orientation() {
    return this._orientation;
  }
  /** The fill colour: read it, change it with `setColor`. */
  get color(): Readonly<THREE.Color> {
    return this._color;
  }
  /** 0..1. */
  get opacity() {
    return this._opacity;
  }
  /** Each line's place in the box. */
  get align() {
    return this.layoutParams.align;
  }
  /** The box's point at the origin. */
  get anchor() {
    return this.layoutParams.anchor;
  }
  /** The widest line before wrapping, in `size`'s unit (`Infinity`: none). */
  get maxWidth() {
    return this.layoutParams.maxWidth;
  }
  /** Baseline to baseline in em: the option, or the font's own when it has none. */
  get lineHeight() {
    return this._lineHeight ?? this._font.metrics.lineHeight;
  }
  /** The `lineHeight` option: undefined while the text uses its font's own. */
  get lineHeightOption() {
    return this._lineHeight;
  }
  /** Between the glyphs of a line, in em. */
  get letterSpacing() {
    return this.layoutParams.letterSpacing;
  }
  /** False draws the text over what would hide it. */
  get depthTest() {
    return this._depthTest;
  }
  /** The draw order among transparent objects. */
  get renderOrder() {
    return this._renderOrder;
  }
  /** How the edge meets what's behind it. */
  get blend() {
    return this._blend;
  }
  /** The effects drawn, as given (merged by `setEffect`): read them, change them with
   * `setEffect`. */
  get effects(): Readonly<TextEffects> {
    return this._effects.options;
  }
  /** The plate behind the text, as given (merged by `setPlate`), or undefined without one. */
  get plate(): Readonly<TextPlate> | undefined {
    return this._effects.partOptions.plate;
  }
  /** The opacity by distance, as given (merged by `setDistanceFade`), or undefined without one. */
  get distanceFade(): Readonly<TextDistanceFade> | undefined {
    return this._effects.partOptions.distanceFade;
  }
  /**
   * The effects' resolved values and bits, which the renderer writes into the text's row.
   * @internal
   */
  get effectState(): Readonly<TextEffectState> {
    return this._effects;
  }
  /** Whether the text draws. */
  get visible() {
    return this._visible;
  }
  /** What the transform is relative to. */
  get attachment(): Readonly<TextAttachment> {
    return this._attachment;
  }
  /**
   * The attachment as stored: an entity's world resolved.
   * @internal
   */
  get resolvedAttachment(): Readonly<ResolvedTextAttachment> {
    return this._attachment;
  }
  /** The position relative to the attachment: read it, change it with `setLocalTransform`. */
  get position(): Readonly<THREE.Vector3> {
    return this._position;
  }
  /** The rotation relative to the attachment: read it, change it with `setLocalTransform`. */
  get quaternion(): Readonly<THREE.Quaternion> {
    return this._quaternion;
  }
  /** The scale on top of `size`: read it, change it with `setLocalTransform`. */
  get scale(): Readonly<THREE.Vector3> {
    return this._scale;
  }
  /** The glyphs drawn (inked ones: a space draws nothing), as of the last layout. */
  get glyphCount() {
    return this._glyphCount;
  }
  /** The lines, as of the last layout. */
  get lineCount() {
    return this._lineCount;
  }
  /** The text box in its own space (`size`'s unit, before its scale; z 0), as of the last
   * layout: read it, never change it. */
  get bounds(): Readonly<THREE.Box3> {
    return this._bounds;
  }
  /** Whether the layout is behind the options (the feature's system lays it out before the
   * frame renders). */
  get isLayoutDirty() {
    return (this.dirtyFlags & TEXT_DIRTY_LAYOUT) !== 0;
  }
  /** Whether the text is gone: `dispose()` ran (by the app, its entity or a scene exit), or the
   * fade out of `dispose({ fade })` ended. It draws no more. */
  get isDisposed() {
    return this.disposed;
  }
  /** Whether `dispose({ fade })` is fading the text out: it's still live (`getText` finds it, its
   * id is taken) until `isDisposed` turns true at the fade's end. */
  get isFadingOut() {
    return this.fadingOut;
  }

  // --------------------------------------------------------------------------
  // Setters: in place, marking what changed
  // --------------------------------------------------------------------------

  /** Replaces the string; lays out only this text's glyphs again. */
  setText(text: string) {
    if (text === this._text) return;
    this._text = text;
    this.markDirty(TEXT_DIRTY_LAYOUT);
  }

  /** Switches to another loaded font (moving the text to that font's batch). Throws when the
   * font isn't loaded. */
  setFont(id: string) {
    if (id === this._font.id && getFont(id) === this._font) return;
    this._font = requireLoadedFont(id, `setFont on text "${this.id}"`);
    this.markDirty(TEXT_DIRTY_LAYOUT | TEXT_DIRTY_BATCH);
  }

  /** The em's size in `sizing`'s unit; above 0 (another value is ignored with a warning). */
  setSize(size: number) {
    if (size === this.layoutParams.size) return;
    if (this.writeSize(size)) this.markDirty(TEXT_DIRTY_LAYOUT);
  }

  /** Switches between metres and CSS pixels; `size` keeps its number. */
  setSizing(sizing: TextSizing) {
    if (sizing === this._sizing) return;
    this._sizing = sizing;
    this.markDirty(TEXT_DIRTY_BATCH);
  }

  /** Turns the text to lie in its plane, face the camera or turn about Y. */
  setOrientation(orientation: TextOrientation) {
    if (orientation === this._orientation) return;
    this._orientation = orientation;
    this.markDirty(TEXT_DIRTY_BATCH);
  }

  /** The fill colour, and the opacity (0..1) when given: a row write. */
  setColor(color: THREE.ColorRepresentation, opacity?: number) {
    this._color.set(color);
    if (opacity !== undefined) {
      this.setOpacity(opacity);
    }
    this.markDirty(TEXT_DIRTY_ROW);
  }

  /** 0..1: a row write. */
  setOpacity(opacity: number) {
    const clamped = clampOpacity(opacity);
    if (clamped === this._opacity) return;
    this._opacity = clamped;
    this.markDirty(TEXT_DIRTY_ROW);
  }

  /** Each line's place in the box. */
  setAlign(align: TextAlign) {
    if (align === this.layoutParams.align) return;
    this.layoutParams.align = align;
    this.markDirty(TEXT_DIRTY_LAYOUT);
  }

  /** The box's point at the origin. */
  setAnchor(anchor: TextAnchor) {
    if (anchor === this.layoutParams.anchor) return;
    this.layoutParams.anchor = anchor;
    this.markDirty(TEXT_DIRTY_LAYOUT);
  }

  /** The widest line before wrapping, in `size`'s unit; `Infinity` for none. */
  setMaxWidth(maxWidth: number) {
    if (maxWidth === this.layoutParams.maxWidth) return;
    this.layoutParams.maxWidth = maxWidth;
    this.markDirty(TEXT_DIRTY_LAYOUT);
  }

  /** Baseline to baseline in em; `undefined` for the font's own. */
  setLineHeight(lineHeight: number | undefined) {
    if (lineHeight === this._lineHeight) return;
    this._lineHeight = lineHeight;
    this.markDirty(TEXT_DIRTY_LAYOUT);
  }

  /** Between the glyphs of a line, in em (negative tightens). */
  setLetterSpacing(letterSpacing: number) {
    if (letterSpacing === this.layoutParams.letterSpacing) return;
    this.layoutParams.letterSpacing = letterSpacing;
    this.markDirty(TEXT_DIRTY_LAYOUT);
  }

  /** False draws the text over whatever would hide it (another batch). */
  setDepthTest(depthTest: boolean) {
    if (depthTest === this._depthTest) return;
    this._depthTest = depthTest;
    this.markDirty(TEXT_DIRTY_BATCH);
  }

  /** The draw order among transparent objects (another batch). */
  setRenderOrder(renderOrder: number) {
    if (renderOrder === this._renderOrder) return;
    this._renderOrder = renderOrder;
    this.markDirty(TEXT_DIRTY_BATCH);
  }

  /** How the edge meets what's behind it (another batch). */
  setBlend(blend: TextBlend) {
    if (blend === this._blend) return;
    this._blend = blend;
    this.markDirty(TEXT_DIRTY_BATCH);
  }

  /**
   * Turns an effect on (its values over its defaults), changes the values of one that's on (the
   * keys given replace, the rest stay), or turns it off (`null`). A value is a row write; turning
   * an effect on or off moves the text to the batch drawing its new set of effects.
   * @example
   * ```ts
   * import { createText } from 'aekasha/text';
   *
   * const sign = createText({ text: 'EXIT', font: 'plexSans', effects: { outline: { width: 0.06 } } });
   * sign.setEffect('outline', { color: '#ff3300' }); // a row write: the width stays
   * sign.setEffect('softness', 0.1); // another batch: its graph draws a softness too
   * sign.setEffect('outline', null);
   * ```
   */
  setEffect<K extends TextEffectName>(name: K, value: TextEffects[K] | null) {
    const change = this._effects.set(name, value, this.id);
    if (change === 'SET') this.markDirty(TEXT_DIRTY_BATCH | TEXT_DIRTY_ROW);
    else if (change === 'VALUE') this.markDirty(TEXT_DIRTY_ROW);
  }

  /**
   * Turns the plate behind the text on (its values over its defaults), changes the values of the
   * one it has (the keys given replace, the rest stay), or takes it away (`null`). Its colour,
   * opacity and radius are a row write, its padding a relayout (the anchor is the plate's box);
   * turning it on or off moves the text to another batch.
   * @example
   * ```ts
   * import { createText } from 'aekasha/text';
   *
   * const tag = createText({ text: 'Crate', font: 'plexSans', size: 0.2, orientation: 'BILLBOARD' });
   * tag.setPlate({ color: '#102030', opacity: 0.8, padding: { x: 0.5, y: 0.25 } });
   * tag.setPlate({ opacity: 0.4 }); // a row write: the colour and padding stay
   * tag.setPlate(null);
   * ```
   */
  setPlate(value: TextPlate | null) {
    const { platePaddingX, platePaddingY } = this._effects;
    const change = this._effects.set('plate', value, this.id);
    const layout =
      platePaddingX !== this._effects.platePaddingX || platePaddingY !== this._effects.platePaddingY
        ? TEXT_DIRTY_LAYOUT
        : 0;
    this.markPartChange(change, layout);
  }

  /**
   * Fades the text by its distance from the camera (its values over the defaults, or merged into
   * the ones it has), or stops (`null`). A value is a row write; turning it on or off moves the
   * text to another batch.
   */
  setDistanceFade(value: TextDistanceFade | null) {
    this.markPartChange(this._effects.set('distanceFade', value, this.id), 0);
  }

  /** Shows or hides the text: a row write. */
  setVisible(visible: boolean) {
    if (visible === this._visible) return;
    this._visible = visible;
    this.markDirty(TEXT_DIRTY_ROW);
  }

  // --------------------------------------------------------------------------
  // Placement
  // --------------------------------------------------------------------------

  /**
   * The text's transform relative to what it's attached to; the parts left out are kept. A row
   * write. On a text entity (`createTextEntity`) the entity's transform places it: use
   * `setTransform`.
   */
  setLocalTransform(transform: TextLocalTransform) {
    this.writeLocalTransform(transform);
    this.markDirty(TEXT_DIRTY_ROW);
  }

  /**
   * What the transform is relative to: world space, an entity's Object3D or any Object3D, whose
   * world matrix the text follows as it moves. Placement only: `bindTextToEntity` ties the
   * text's life to an entity.
   * @param attachment the target; an entity must have an Object3D
   */
  attach(attachment: TextAttachment) {
    if (attachment.to === 'ENTITY') {
      const world = attachment.world ?? getECSWorld();
      existsOrThrow(
        world.getComponent(attachment.entityId, ComponentType.OBJECT3D)?.value,
        `Entity ${attachment.entityId} has no Object3D to attach text "${this.id}" to.`
      );
      this._attachment = {
        to: 'ENTITY',
        entityId: attachment.entityId,
        world,
        follow: attachment.follow,
      };
    } else {
      this._attachment = attachment;
    }
    this.markDirty(TEXT_DIRTY_ROW);
  }

  /**
   * Removes the text and frees its glyphs, at once or after a fade out. Idempotent. A text entity
   * (`createTextEntity`) is deleted with it; a bound entity (`bindTextToEntity`) loses its `TEXT`
   * component.
   * @param opts `fade`: the ms over which the text fades out first (ease-out from its current
   *   fade, on the effects' clock; instant under the kit's reduced motion). It stays live
   *   meanwhile (`isFadingOut`) and is disposed at the end: code that keeps the handle checks
   *   `isDisposed` after it. A scene exit or its entity's deletion disposes it at once.
   * @example
   * ```ts
   * import { createText } from 'aekasha/text';
   *
   * const toast = createText({ text: 'Saved', font: 'plexSans', size: 0.3, fadeIn: 200 });
   * toast.dispose({ fade: 400 }); // gone 400 ms later (toast.isFadingOut until then)
   * ```
   */
  dispose(opts?: { fade?: number }) {
    if (this.disposed) return;
    if (opts?.fade !== undefined) {
      const ms = this.checkFadeMs(opts.fade, 'dispose({ fade })');
      if (ms > 0) {
        this.fadingOut = true;
        this.fade.to = 0;
        this.fade.ms = ms;
        this.markDirty(TEXT_DIRTY_FADE);
        return;
      }
    }
    this.disposed = true;
    this.fadingOut = false;
    const binding = this.entityBinding;
    this.entityBinding = null;
    unregisterText(this.id);
    // Queued, so the system frees its glyphs' range in its batch
    queueTextUpdate(this);
    if (binding) releaseTextEntity(binding);
  }

  // --------------------------------------------------------------------------
  // Internals
  // --------------------------------------------------------------------------

  /**
   * The layout's inputs, the line height resolved (the text's own, else its font's): read by
   * `layoutTextObject` (TextObjectLayout.ts), never changed.
   * @internal
   */
  getLayoutParams(): Readonly<TextLayoutParams> {
    const params = this.layoutParams;
    params.lineHeight = this.lineHeight;
    const hasPlate = (this._effects.bits & TEXT_EFFECT_BITS.plate) !== 0;
    params.padX = hasPlate ? this._effects.platePaddingX : 0;
    params.padY = hasPlate ? this._effects.platePaddingY : 0;
    return params;
  }

  /**
   * Keeps a layout's glyph count, line count and box (`layoutTextObject`'s), clearing the layout
   * bit.
   * @internal
   */
  applyLayout(out: TextLayoutBuffer) {
    this._glyphCount = out.glyphCount;
    this._lineCount = out.lineCount;
    this._bounds.min.set(out.minX, out.minY, 0);
    this._bounds.max.set(out.maxX, out.maxY, 0);
    this.dirtyFlags &= ~TEXT_DIRTY_LAYOUT;
  }

  /** A part's change: on or off a batch move (which lays the text out again: the plate's anchor),
   * a value a row write (with `layout`, a relayout too) */
  private markPartChange(change: TextEffectChange, layout: number) {
    if (change === 'SET') this.markDirty(TEXT_DIRTY_BATCH | TEXT_DIRTY_ROW);
    else if (change === 'VALUE') this.markDirty(TEXT_DIRTY_ROW | layout);
  }

  private markDirty(flags: number) {
    if (this.disposed) return;
    this.dirtyFlags |= flags;
    queueTextUpdate(this);
  }

  /** A fade's duration in ms: 0 (instant) for one that isn't a finite number ≥ 0, warned */
  private checkFadeMs(ms: number, option: string) {
    if (ms >= 0 && Number.isFinite(ms)) return ms;
    lwarn(`[Text] Text "${this.id}": ${option} ${ms} isn't a duration in ms (≥ 0). Not faded.`);
    return 0;
  }

  /** Writes a valid size; warns and returns false for another */
  private writeSize(size: number) {
    if (size > 0 && Number.isFinite(size)) {
      this.layoutParams.size = size;
      return true;
    }
    lwarn(`[Text] Text "${this.id}": size ${size} isn't above 0. Kept ${this.layoutParams.size}.`);
    return false;
  }

  private writeLocalTransform(transform: TextLocalTransform) {
    if (transform.position) this._position.copy(transform.position);
    if (transform.quaternion) {
      this._quaternion.copy(transform.quaternion);
    } else if (transform.rotation) {
      const { x, y, z } = transform.rotation;
      this._quaternion.setFromEuler(scratchEuler.set(x, y, z));
    }
    if (transform.scale) this._scale.copy(transform.scale);
  }
}

const clampOpacity = (opacity: number) => Math.min(1, Math.max(0, opacity));
