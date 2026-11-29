import { beforeEach, describe, expect, test, vi } from 'vitest';
import * as THREE from 'three/webgpu';

const m = vi.hoisted(() => ({ lwarn: vi.fn() }));
vi.mock(import('../../kernel/config/Config'), async (importOriginal) => {
  const original = await importOriginal();
  return Object.defineProperties({ ...original }, { IS_DEBUG_ENV: { get: () => true } });
});
vi.mock(import('../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lwarn: m.lwarn,
}));

import type { FontData } from './Fonts';
import { getTextEffectLayout, getTextEffectReach, packTextEffects } from './TextEffectLayout';
import { TextEffectState } from './TextEffectState';
import type { TextObject } from './TextObject';
import type { TextEffects } from './TextTypes';
import {
  describeTextVariant,
  getTextVariant,
  hasVariantEffect,
  TEXT_EFFECT_BITS,
  TEXT_VARIANT_BLEND,
  TEXT_VARIANT_EFFECTS_MASK,
} from './TextVariants';

/** 48 px glyphs, an 8 px range: the reach 4 ÷ 48 em, 6 field units an em */
const font = { id: 'sans', size: 48, pxRange: 8 } as FontData;

/** A text of `effects` over `font`, its box y from -0.25 to 0.75 */
const textOf = (effects: TextEffects) => {
  const state = new TextEffectState();
  for (const [name, value] of Object.entries(effects)) {
    state.set(name as keyof TextEffects, value, 't');
  }
  const bounds = new THREE.Box3(new THREE.Vector3(-1, -0.25, 0), new THREE.Vector3(1, 0.75, 0));
  return { id: 't', font, bounds, effectState: state } as unknown as TextObject;
};

const { outline, softness, pulse, gradient } = TEXT_EFFECT_BITS;

describe('the effect variants', () => {
  test('a text without effects keeps its variant; each effect a bit of its own', () => {
    expect(getTextVariant('PLANE', 'WORLD', 'BLEND')).toBe(TEXT_VARIANT_BLEND);
    expect(getTextVariant('PLANE', 'WORLD', 'BLEND', 0)).toBe(TEXT_VARIANT_BLEND);
    const bits = [outline, softness, pulse, gradient];
    expect(new Set(bits).size).toBe(4);
    for (const bit of bits) expect(bit & 0b1111).toBe(0);
    expect(TEXT_VARIANT_EFFECTS_MASK).toBe(outline | softness | pulse | gradient);
    const variant = getTextVariant('BILLBOARD', 'WORLD', 'BLEND', outline | pulse);
    expect([hasVariantEffect(variant, 'outline'), hasVariantEffect(variant, 'softness')]).toEqual([
      true,
      false,
    ]);
    expect(describeTextVariant(variant)).toBe('BILLBOARD · WORLD · BLEND · outline + pulse');
    // Bits past the mask are dropped
    expect(getTextVariant('PLANE', 'WORLD', 'BLEND', 1 << 20)).toBe(TEXT_VARIANT_BLEND);
  });
});

describe('the row layout', () => {
  test('none without effects; one texel for an outline or a softness alone', () => {
    expect(getTextEffectLayout(TEXT_VARIANT_BLEND)).toMatchObject({ texels: 0, floats: 0 });
    expect(getTextEffectLayout(outline)).toEqual({
      bits: outline,
      texels: 1,
      floats: 4,
      offsets: { outlineColor: 0, outlineWidth: 3 },
    });
    expect(getTextEffectLayout(softness).offsets).toEqual({ softness: 0 });
    expect(getTextEffectLayout(pulse)).toMatchObject({
      texels: 2,
      offsets: { pulseColor: 0, pulseMix: 3, pulseFrequency: 4, pulsePhase: 5 },
    });
  });

  test('every effect: the colours a texel each, the scalars in their w and then packed', () => {
    const layout = getTextEffectLayout(TEXT_VARIANT_BLEND | TEXT_VARIANT_EFFECTS_MASK);
    expect(layout.texels).toBe(5);
    expect(layout.offsets).toEqual({
      outlineColor: 0,
      pulseColor: 4,
      gradientTop: 8,
      gradientBottom: 12,
      outlineWidth: 3,
      softness: 7,
      pulseMix: 11,
      pulseFrequency: 15,
      pulsePhase: 16,
      gradientMinY: 17,
      gradientInvHeight: 18,
    });
    // One layout per effect set, whatever the variant's other bits
    expect(getTextEffectLayout(TEXT_VARIANT_EFFECTS_MASK)).toBe(layout);
  });

  test('no two values share a slot, for any effect set', () => {
    for (let bits = 0; bits <= TEXT_VARIANT_EFFECTS_MASK; bits += TEXT_EFFECT_BITS.outline) {
      const { offsets, floats } = getTextEffectLayout(bits);
      const slots: number[] = [];
      for (const [field, offset] of Object.entries(offsets)) {
        const width = /Color|Top|Bottom/.test(field) ? 3 : 1;
        for (let i = 0; i < width; i++) slots.push(offset + i);
      }
      expect(new Set(slots).size).toBe(slots.length);
      expect(Math.max(-1, ...slots)).toBeLessThan(floats);
    }
  });
});

describe('the packing', () => {
  beforeEach(() => m.lwarn.mockClear());

  test('the values in the graph’s units: field units, a frequency, the box', () => {
    const text = textOf({
      outline: { width: 0.05, color: '#ff0000' },
      softness: 0.1,
      pulse: { color: '#0000ff', period: 4, mix: 0.25, phase: 0.5 },
      gradient: { top: '#ffffff', bottom: '#000000' },
    });
    const layout = getTextEffectLayout(TEXT_VARIANT_EFFECTS_MASK);
    const out = new Float32Array(layout.floats).fill(9);
    packTextEffects(text, layout, out);
    const { offsets: o } = layout;
    expect(Array.from(out.subarray(o.outlineColor!, o.outlineColor! + 3))).toEqual([1, 0, 0]);
    // em × size ÷ pxRange
    expect(out[o.outlineWidth!]).toBeCloseTo(0.3);
    expect(out[o.softness!]).toBeCloseTo(0.6);
    expect(Array.from(out.subarray(o.pulseColor!, o.pulseColor! + 3))).toEqual([0, 0, 1]);
    expect([out[o.pulseMix!], out[o.pulseFrequency!], out[o.pulsePhase!]]).toEqual([
      0.25, 0.25, 0.5,
    ]);
    expect(Array.from(out.subarray(o.gradientTop!, o.gradientTop! + 3))).toEqual([1, 1, 1]);
    expect([out[o.gradientMinY!], out[o.gradientInvHeight!]]).toEqual([-0.25, 1]);
    // The unused slot
    expect(out[19]).toBe(0);
    expect(m.lwarn).not.toHaveBeenCalled();
  });

  test('past the reach: clamped, warned once per text and effect with the range that reaches', () => {
    expect(getTextEffectReach(font)).toBeCloseTo(0.9 / 12);
    const text = textOf({ outline: { width: 0.15 }, softness: 0.5 });
    const layout = getTextEffectLayout(outline | softness);
    const out = new Float32Array(layout.floats);
    packTextEffects(text, layout, out);
    packTextEffects(text, layout, out);
    // The outline's reach is 90 % of half the range (0.45 field units), a softness's twice it
    expect(out[layout.offsets.outlineWidth!]).toBeCloseTo(0.45);
    expect(out[layout.offsets.softness!]).toBeCloseTo(0.9);
    expect(m.lwarn).toHaveBeenCalledTimes(2);
    expect(m.lwarn.mock.calls[0][0]).toMatch(/0\.15 em .*"sans".*0\.075 em.*pxRange 16 or more/);
    expect(m.lwarn.mock.calls[1][0]).toMatch(/softness 0\.5 em.*pxRange 27 or more/);
  });

  test('a box without height: no gradient span (one colour)', () => {
    const text = textOf({ gradient: {} });
    (text.bounds as THREE.Box3).makeEmpty().expandByPoint(new THREE.Vector3());
    const layout = getTextEffectLayout(gradient);
    const out = new Float32Array(layout.floats);
    packTextEffects(text, layout, out);
    expect(out[layout.offsets.gradientInvHeight!]).toBe(0);
  });
});
