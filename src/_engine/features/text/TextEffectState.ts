// p393 D1: a text's effects as the handle keeps them: the options as given (merged by
// `setEffect`, what `TextObject.effects` reads) and their values resolved (linear colours,
// checked numbers), which the renderer's packing (TextEffectLayout.ts) writes into the text's
// row. The variant bits say which effects the text uses; a set change moves the text to another
// batch, a value change is a row write. p394's plate and distance fade are kept here too (parts
// with variant bits and row values, as the effects), their options apart from `options`.
import * as THREE from 'three/webgpu';
import { lwarn } from '../../utils/Logger';
import type {
  TextDistanceFade,
  TextEffects,
  TextGlow,
  TextGradient,
  TextOutline,
  TextPlate,
  TextPulse,
  TextShadow,
} from './TextTypes';
import { TEXT_EFFECT_BITS, type TextPartName } from './TextVariants';

/**
 * The plate's and the distance fade's options, as given (merged).
 * @internal
 */
export type TextPartOptions = { plate?: TextPlate; distanceFade?: TextDistanceFade };

/**
 * Every part's options: the effects' and the plate's and distance fade's.
 * @internal
 */
export type TextParts = TextEffects & TextPartOptions;

/**
 * What `TextEffectState.set` changed: nothing, an effect's values (a row write) or the set of
 * effects (another batch).
 * @internal
 */
export type TextEffectChange = 'NONE' | 'VALUE' | 'SET';

/** The defaults an effect's values start from when it's turned on */
const OUTLINE_WIDTH = 0.05;
const OUTLINE_COLOR = 0x000000;
const PULSE_COLOR = 0xffffff;
const PULSE_PERIOD = 1;
const PULSE_MIX = 0.5;
const GRADIENT_TOP = 0xffffff;
const GRADIENT_BOTTOM = 0x000000;
const GLOW_RADIUS = 0.05;
const GLOW_COLOR = 0xffffff;
const GLOW_INTENSITY = 1;
const SHADOW_OFFSET_X = 0.04;
const SHADOW_OFFSET_Y = -0.04;
const SHADOW_COLOR = 0x000000;
const SHADOW_OPACITY = 0.5;
const PLATE_COLOR = 0x000000;
const PLATE_OPACITY = 0.8;
const PLATE_PADDING_X = 0.4;
const PLATE_PADDING_Y = 0.2;
const PLATE_RADIUS = 0.25;
const FADE_NEAR = 10;
const FADE_FAR = 40;

const isFiniteAtLeast = (value: number, min: number) => Number.isFinite(value) && value >= min;

/**
 * A text's effects: the options as given and their resolved values.
 * @internal
 */
export class TextEffectState {
  /** The effects used, as `TEXT_EFFECT_BITS` or'ed: the variant's effect bits. */
  bits: number;
  /** The options as given, merged: each used effect's object (a copy, never the caller's). */
  readonly options: TextEffects = {};
  /** The plate's and the distance fade's options, likewise. */
  readonly partOptions: TextPartOptions = {};

  /** In em. */
  outlineWidth = OUTLINE_WIDTH;
  /** Linear. */
  readonly outlineColor = new THREE.Color(OUTLINE_COLOR);
  /** In em. */
  softness = 0;
  /** Linear. */
  readonly pulseColor = new THREE.Color(PULSE_COLOR);
  /** Seconds, above 0. */
  pulsePeriod = PULSE_PERIOD;
  /** 0..1. */
  pulseMix = PULSE_MIX;
  /** 0..1 of a cycle. */
  pulsePhase = 0;
  /** Linear. */
  readonly gradientTop = new THREE.Color(GRADIENT_TOP);
  /** Linear. */
  readonly gradientBottom = new THREE.Color(GRADIENT_BOTTOM);
  /** In em. */
  glowRadius = GLOW_RADIUS;
  /** Linear. */
  readonly glowColor = new THREE.Color(GLOW_COLOR);
  /** 0 or above. */
  glowIntensity = GLOW_INTENSITY;
  /** In em, the text's plane's x (right). */
  shadowOffsetX = SHADOW_OFFSET_X;
  /** In em, the text's plane's y (up). */
  shadowOffsetY = SHADOW_OFFSET_Y;
  /** In em. */
  shadowSoftness = 0;
  /** Linear. */
  readonly shadowColor = new THREE.Color(SHADOW_COLOR);
  /** 0..1. */
  shadowOpacity = SHADOW_OPACITY;
  /** Linear. */
  readonly plateColor = new THREE.Color(PLATE_COLOR);
  /** 0..1. */
  plateOpacity = PLATE_OPACITY;
  /** In em, each side. */
  platePaddingX = PLATE_PADDING_X;
  /** In em, top and bottom. */
  platePaddingY = PLATE_PADDING_Y;
  /** In em. */
  plateRadius = PLATE_RADIUS;
  /** Metres. */
  fadeNear = FADE_NEAR;
  /** Metres, above `fadeNear`. */
  fadeFar = FADE_FAR;

  /** No effect on, every value its default. */
  constructor() {
    this.bits = 0;
  }

  /**
   * Turns an effect on with its values (over its defaults), merges values into one that's on
   * (the keys given replace), or turns it off (`null` or `undefined`). An invalid value is
   * ignored with a warning naming the text; the rest of the call applies.
   * @param textId the text's id, for the warnings
   */
  set<K extends TextPartName>(
    name: K,
    value: TextParts[K] | null | undefined,
    textId: string
  ): TextEffectChange {
    const bit = TEXT_EFFECT_BITS[name];
    const isOn = (this.bits & bit) !== 0;
    const isPart = name === 'plate' || name === 'distanceFade';
    if (value === null || value === undefined) {
      if (!isOn) return 'NONE';
      this.bits &= ~bit;
      delete ((isPart ? this.partOptions : this.options) as Record<string, unknown>)[name];
      this.reset(name);
      return 'SET';
    }
    if (name === 'softness') {
      const softness = value as number;
      if (!isFiniteAtLeast(softness, 0)) {
        warnValue(textId, 'softness', softness, 'a number of em, 0 or above');
        return 'NONE';
      }
      this.options.softness = softness;
      this.bits |= bit;
      if (!isOn) {
        this.softness = softness;
        return 'SET';
      }
      if (softness === this.softness) return 'NONE';
      this.softness = softness;
      return 'VALUE';
    }
    const values = value as object;
    const options = (isPart ? this.partOptions : this.options) as Record<string, object>;
    // The caller's object is never kept: a copy on, a merge into that copy after
    if (options[name]) Object.assign(options[name], values);
    else options[name] = { ...values };
    this.bits |= bit;
    // An invalid number is put back to the value kept, so `options` reads what's drawn
    if (name === 'outline') this.applyOutline(values, options[name], textId);
    else if (name === 'pulse') this.applyPulse(values, options[name], textId);
    else if (name === 'glow') this.applyGlow(values, options[name], textId);
    else if (name === 'shadow') this.applyShadow(values, options[name], textId);
    else if (name === 'plate') this.applyPlate(values, options[name], textId);
    else if (name === 'distanceFade') this.applyDistanceFade(values, options[name], textId);
    else this.applyGradient(values);
    return isOn ? 'VALUE' : 'SET';
  }

  private applyOutline(outline: TextOutline, kept: TextOutline, textId: string) {
    if (outline.width !== undefined) {
      if (isFiniteAtLeast(outline.width, 0)) {
        this.outlineWidth = outline.width;
      } else {
        warnValue(textId, 'outline.width', outline.width, 'a number of em, 0 or above');
        kept.width = this.outlineWidth;
      }
    }
    if (outline.color !== undefined) this.outlineColor.set(outline.color);
  }

  private applyPulse(pulse: TextPulse, kept: TextPulse, textId: string) {
    if (pulse.period !== undefined) {
      if (Number.isFinite(pulse.period) && pulse.period > 0) {
        this.pulsePeriod = pulse.period;
      } else {
        warnValue(textId, 'pulse.period', pulse.period, 'seconds, above 0');
        kept.period = this.pulsePeriod;
      }
    }
    if (pulse.mix !== undefined) {
      if (Number.isFinite(pulse.mix)) {
        this.pulseMix = Math.min(1, Math.max(0, pulse.mix));
      } else {
        warnValue(textId, 'pulse.mix', pulse.mix, '0..1');
      }
      kept.mix = this.pulseMix;
    }
    if (pulse.phase !== undefined) {
      if (Number.isFinite(pulse.phase)) {
        this.pulsePhase = pulse.phase;
      } else {
        warnValue(textId, 'pulse.phase', pulse.phase, '0..1 of a cycle');
        kept.phase = this.pulsePhase;
      }
    }
    if (pulse.color !== undefined) this.pulseColor.set(pulse.color);
  }

  private applyGradient(gradient: TextGradient) {
    if (gradient.top !== undefined) this.gradientTop.set(gradient.top);
    if (gradient.bottom !== undefined) this.gradientBottom.set(gradient.bottom);
  }

  private applyGlow(glow: TextGlow, kept: TextGlow, textId: string) {
    if (glow.radius !== undefined) {
      if (isFiniteAtLeast(glow.radius, 0)) {
        this.glowRadius = glow.radius;
      } else {
        warnValue(textId, 'glow.radius', glow.radius, 'a number of em, 0 or above');
        kept.radius = this.glowRadius;
      }
    }
    if (glow.intensity !== undefined) {
      if (isFiniteAtLeast(glow.intensity, 0)) {
        this.glowIntensity = glow.intensity;
      } else {
        warnValue(textId, 'glow.intensity', glow.intensity, 'a number, 0 or above');
        kept.intensity = this.glowIntensity;
      }
    }
    if (glow.color !== undefined) this.glowColor.set(glow.color);
  }

  private applyShadow(shadow: TextShadow, kept: TextShadow, textId: string) {
    const { offset } = shadow;
    if (offset !== undefined) {
      if (offset && Number.isFinite(offset.x) && Number.isFinite(offset.y)) {
        this.shadowOffsetX = offset.x;
        this.shadowOffsetY = offset.y;
        // A copy: the caller's object is never kept
        kept.offset = { x: offset.x, y: offset.y };
      } else {
        warnValue(textId, 'shadow.offset', offset, '{ x, y } in em');
        kept.offset = { x: this.shadowOffsetX, y: this.shadowOffsetY };
      }
    }
    if (shadow.softness !== undefined) {
      if (isFiniteAtLeast(shadow.softness, 0)) {
        this.shadowSoftness = shadow.softness;
      } else {
        warnValue(textId, 'shadow.softness', shadow.softness, 'a number of em, 0 or above');
        kept.softness = this.shadowSoftness;
      }
    }
    if (shadow.opacity !== undefined) {
      if (Number.isFinite(shadow.opacity)) {
        this.shadowOpacity = Math.min(1, Math.max(0, shadow.opacity));
      } else {
        warnValue(textId, 'shadow.opacity', shadow.opacity, '0..1');
      }
      kept.opacity = this.shadowOpacity;
    }
    if (shadow.color !== undefined) this.shadowColor.set(shadow.color);
  }

  private applyPlate(plate: TextPlate, kept: TextPlate, textId: string) {
    const { padding } = plate;
    if (padding !== undefined) {
      const x = typeof padding === 'number' ? padding : padding?.x;
      const y = typeof padding === 'number' ? padding : padding?.y;
      if (x !== undefined && y !== undefined && isFiniteAtLeast(x, 0) && isFiniteAtLeast(y, 0)) {
        this.platePaddingX = x;
        this.platePaddingY = y;
        // A copy: the caller's object is never kept
        kept.padding = typeof padding === 'number' ? padding : { x, y };
      } else {
        warnValue(textId, 'plate.padding', padding, 'em, 0 or above, or { x, y } of them');
        kept.padding = { x: this.platePaddingX, y: this.platePaddingY };
      }
    }
    if (plate.radius !== undefined) {
      if (isFiniteAtLeast(plate.radius, 0)) {
        this.plateRadius = plate.radius;
      } else {
        warnValue(textId, 'plate.radius', plate.radius, 'a number of em, 0 or above');
        kept.radius = this.plateRadius;
      }
    }
    if (plate.opacity !== undefined) {
      if (Number.isFinite(plate.opacity)) {
        this.plateOpacity = Math.min(1, Math.max(0, plate.opacity));
      } else {
        warnValue(textId, 'plate.opacity', plate.opacity, '0..1');
      }
      kept.opacity = this.plateOpacity;
    }
    if (plate.color !== undefined) this.plateColor.set(plate.color);
  }

  /** `near` and `far` checked together (a `far` alone can fall under the kept `near`) */
  private applyDistanceFade(fade: TextDistanceFade, kept: TextDistanceFade, textId: string) {
    const near = fade.near ?? this.fadeNear;
    const far = fade.far ?? this.fadeFar;
    if (isFiniteAtLeast(near, 0) && Number.isFinite(far) && far > near) {
      this.fadeNear = near;
      this.fadeFar = far;
      return;
    }
    warnValue(textId, 'distanceFade', { near, far }, 'metres with 0 ≤ near < far');
    if (kept.near !== undefined) kept.near = this.fadeNear;
    if (kept.far !== undefined) kept.far = this.fadeFar;
  }

  /** An effect turned off goes back to its defaults: turned on again, it merges into them */
  private reset(name: TextPartName) {
    switch (name) {
      case 'outline':
        this.outlineWidth = OUTLINE_WIDTH;
        this.outlineColor.set(OUTLINE_COLOR);
        return;
      case 'softness':
        this.softness = 0;
        return;
      case 'pulse':
        this.pulseColor.set(PULSE_COLOR);
        this.pulsePeriod = PULSE_PERIOD;
        this.pulseMix = PULSE_MIX;
        this.pulsePhase = 0;
        return;
      case 'gradient':
        this.gradientTop.set(GRADIENT_TOP);
        this.gradientBottom.set(GRADIENT_BOTTOM);
        return;
      case 'glow':
        this.glowRadius = GLOW_RADIUS;
        this.glowColor.set(GLOW_COLOR);
        this.glowIntensity = GLOW_INTENSITY;
        return;
      case 'shadow':
        this.shadowOffsetX = SHADOW_OFFSET_X;
        this.shadowOffsetY = SHADOW_OFFSET_Y;
        this.shadowSoftness = 0;
        this.shadowColor.set(SHADOW_COLOR);
        this.shadowOpacity = SHADOW_OPACITY;
        return;
      case 'plate':
        this.plateColor.set(PLATE_COLOR);
        this.plateOpacity = PLATE_OPACITY;
        this.platePaddingX = PLATE_PADDING_X;
        this.platePaddingY = PLATE_PADDING_Y;
        this.plateRadius = PLATE_RADIUS;
        return;
      case 'distanceFade':
        this.fadeNear = FADE_NEAR;
        this.fadeFar = FADE_FAR;
    }
  }
}

const warnValue = (textId: string, key: string, value: unknown, expected: string) => {
  const shown = typeof value === 'object' && value !== null ? JSON.stringify(value) : String(value);
  lwarn(`[Text] Text "${textId}": effect value ${key} ${shown} isn't ${expected}. Kept the last.`);
};
