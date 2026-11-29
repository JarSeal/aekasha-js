// p393 D1: a text's effects as the handle keeps them: the options as given (merged by
// `setEffect`, what `TextObject.effects` reads) and their values resolved (linear colours,
// checked numbers), which the renderer's packing (TextEffectLayout.ts) writes into the text's
// row. The variant bits say which effects the text uses; a set change moves the text to another
// batch, a value change is a row write.
import * as THREE from 'three/webgpu';
import { lwarn } from '../../utils/Logger';
import type {
  TextEffectName,
  TextEffects,
  TextGradient,
  TextOutline,
  TextPulse,
} from './TextTypes';
import { TEXT_EFFECT_BITS } from './TextVariants';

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
  set<K extends TextEffectName>(
    name: K,
    value: TextEffects[K] | null | undefined,
    textId: string
  ): TextEffectChange {
    const bit = TEXT_EFFECT_BITS[name];
    const isOn = (this.bits & bit) !== 0;
    if (value === null || value === undefined) {
      if (!isOn) return 'NONE';
      this.bits &= ~bit;
      delete this.options[name];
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
    const options = this.options as Record<string, object>;
    // The caller's object is never kept: a copy on, a merge into that copy after
    if (options[name]) Object.assign(options[name], values);
    else options[name] = { ...values };
    this.bits |= bit;
    // An invalid number is put back to the value kept, so `options` reads what's drawn
    if (name === 'outline') this.applyOutline(values, options[name], textId);
    else if (name === 'pulse') this.applyPulse(values, options[name], textId);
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

  /** An effect turned off goes back to its defaults: turned on again, it merges into them */
  private reset(name: TextEffectName) {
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
    }
  }
}

const warnValue = (textId: string, key: string, value: number, expected: string) => {
  lwarn(`[Text] Text "${textId}": effect value ${key} ${value} isn't ${expected}. Kept the last.`);
};
