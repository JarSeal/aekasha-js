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
import type { TextParts } from './TextEffectState';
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
const textOf = (effects: TextParts) => {
  const state = new TextEffectState();
  for (const [name, value] of Object.entries(effects)) {
    state.set(name as keyof TextParts, value, 't');
  }
  const bounds = new THREE.Box3(new THREE.Vector3(-1, -0.25, 0), new THREE.Vector3(1, 0.75, 0));
  return { id: 't', font, size: 1, bounds, effectState: state } as unknown as TextObject;
};

const { outline, softness, pulse, gradient, glow, shadow, plate, distanceFade, motion } =
  TEXT_EFFECT_BITS;
/** Phase 1's four, the median-only effects */
const PHASE_1 = outline | softness | pulse | gradient;
/** The six effects */
const EFFECTS = PHASE_1 | glow | shadow;

describe('the effect variants', () => {
  test('a text without effects keeps its variant; each effect a bit of its own', () => {
    expect(getTextVariant('PLANE', 'WORLD', 'BLEND')).toBe(TEXT_VARIANT_BLEND);
    expect(getTextVariant('PLANE', 'WORLD', 'BLEND', 0)).toBe(TEXT_VARIANT_BLEND);
    const bits = [outline, softness, pulse, gradient, glow, shadow, plate, distanceFade, motion];
    expect(new Set(bits).size).toBe(9);
    for (const bit of bits) expect(bit & 0b1111).toBe(0);
    expect(TEXT_VARIANT_EFFECTS_MASK).toBe(EFFECTS | plate | distanceFade | motion);
    const variant = getTextVariant('BILLBOARD', 'WORLD', 'BLEND', outline | pulse);
    expect([hasVariantEffect(variant, 'outline'), hasVariantEffect(variant, 'softness')]).toEqual([
      true,
      false,
    ]);
    expect(describeTextVariant(variant)).toBe('BILLBOARD · WORLD · BLEND · outline + pulse');
    expect(describeTextVariant(getTextVariant('PLANE', 'SCREEN', 'BLEND', glow | shadow))).toBe(
      'PLANE · SCREEN · BLEND · glow + shadow'
    );
    expect(
      describeTextVariant(getTextVariant('BILLBOARD', 'SCREEN', 'BLEND', plate | distanceFade))
    ).toBe('BILLBOARD · SCREEN · BLEND · plate + distanceFade');
    expect(
      describeTextVariant(getTextVariant('BILLBOARD', 'SCREEN', 'BLEND', outline | motion))
    ).toBe('BILLBOARD · SCREEN · BLEND · outline + motion');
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

  test('a glow or a shadow alone, and both: a texel for each colour, the scalars after', () => {
    expect(getTextEffectLayout(glow)).toEqual({
      bits: glow,
      texels: 2,
      floats: 8,
      offsets: { glowColor: 0, glowRadius: 3, glowIntensity: 4 },
    });
    expect(getTextEffectLayout(shadow)).toMatchObject({
      texels: 2,
      offsets: {
        shadowColor: 0,
        shadowOpacity: 3,
        shadowOffsetX: 4,
        shadowOffsetY: 5,
        shadowSoftness: 6,
      },
    });
    expect(getTextEffectLayout(glow | shadow)).toMatchObject({
      texels: 3,
      offsets: {
        glowColor: 0,
        shadowColor: 4,
        glowRadius: 3,
        glowIntensity: 7,
        shadowOpacity: 8,
        shadowOffsetX: 9,
        shadowOffsetY: 10,
        shadowSoftness: 11,
      },
    });
  });

  test("Phase 1's four: the colours a texel each, the scalars in their w and then packed", () => {
    const layout = getTextEffectLayout(TEXT_VARIANT_BLEND | PHASE_1);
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
    expect(getTextEffectLayout(PHASE_1)).toBe(layout);
  });

  test('all six: 8 texels, a row of 12', () => {
    const layout = getTextEffectLayout(EFFECTS);
    expect([layout.texels, layout.floats]).toEqual([8, 32]);
    expect(layout.offsets).toEqual({
      outlineColor: 0,
      pulseColor: 4,
      gradientTop: 8,
      gradientBottom: 12,
      glowColor: 16,
      shadowColor: 20,
      outlineWidth: 3,
      softness: 7,
      pulseMix: 11,
      pulseFrequency: 15,
      pulsePhase: 19,
      gradientMinY: 23,
      gradientInvHeight: 24,
      glowRadius: 25,
      glowIntensity: 26,
      shadowOpacity: 27,
      shadowOffsetX: 28,
      shadowOffsetY: 29,
      shadowSoftness: 30,
    });
  });

  test('the plate and the distance fade: alone, together and after all six', () => {
    expect(getTextEffectLayout(plate)).toEqual({
      bits: plate,
      texels: 2,
      floats: 8,
      offsets: { plateColor: 0, plateOpacity: 3, plateRadius: 4 },
    });
    expect(getTextEffectLayout(distanceFade)).toEqual({
      bits: distanceFade,
      texels: 1,
      floats: 4,
      offsets: { fadeNear: 0, fadeFar: 1 },
    });
    expect(getTextEffectLayout(plate | distanceFade)).toMatchObject({
      texels: 2,
      offsets: { plateColor: 0, plateOpacity: 3, plateRadius: 4, fadeNear: 5, fadeFar: 6 },
    });
    // Every text's part: 7 colours, 17 scalars (7 in their w): 10 texels
    const text = getTextEffectLayout(EFFECTS | plate | distanceFade);
    expect([text.texels, text.offsets.plateColor, text.offsets.fadeFar]).toEqual([10, 24, 37]);
  });

  test('a pool’s motion: alone, and after all six effects (the most a pool has)', () => {
    expect(getTextEffectLayout(motion)).toEqual({
      bits: motion,
      texels: 2,
      floats: 8,
      offsets: {
        motionStart: 0,
        motionLifetime: 1,
        motionFadeOut: 2,
        motionRise: 3,
        motionDrift: 4,
        motionScaleFrom: 5,
        motionScaleTo: 6,
      },
    });
    // 6 colours, 20 scalars (6 in their w): 10 texels
    const pool = getTextEffectLayout(EFFECTS | motion);
    expect([pool.texels, pool.offsets.motionStart, pool.offsets.motionScaleTo]).toEqual([
      10, 31, 37,
    ]);
    // Every part: 7 colours, 24 scalars: 12 texels, a row of 16 (the system's scratch holds 64
    // floats)
    expect(getTextEffectLayout(TEXT_VARIANT_EFFECTS_MASK).texels).toBe(12);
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
    const layout = getTextEffectLayout(PHASE_1);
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

  test('a glow and a shadow: field units, the offset in the planes’ unit (em × size)', () => {
    const text = textOf({
      glow: { radius: 0.05, color: '#00ff00', intensity: 2 },
      shadow: { offset: { x: 0.1, y: -0.05 }, softness: 0.1, color: '#ff0000', opacity: 0.25 },
    });
    (text as { size: number }).size = 2;
    const layout = getTextEffectLayout(glow | shadow);
    const out = new Float32Array(layout.floats).fill(9);
    packTextEffects(text, layout, out);
    const { offsets: o } = layout;
    expect(Array.from(out.subarray(o.glowColor!, o.glowColor! + 3))).toEqual([0, 1, 0]);
    expect(out[o.glowRadius!]).toBeCloseTo(0.3);
    expect(out[o.glowIntensity!]).toBe(2);
    expect(Array.from(out.subarray(o.shadowColor!, o.shadowColor! + 3))).toEqual([1, 0, 0]);
    expect(out[o.shadowOpacity!]).toBe(0.25);
    // Not the field's: the glyph rects' unit, and no clamp (a second sample, not a distance)
    expect(out[o.shadowOffsetX!]).toBeCloseTo(0.2);
    expect(out[o.shadowOffsetY!]).toBeCloseTo(-0.1);
    expect(out[o.shadowSoftness!]).toBeCloseTo(0.6);
    expect(m.lwarn).not.toHaveBeenCalled();
  });

  test("a glow's radius and a shadow's softness past the reach: clamped, warned", () => {
    const text = textOf({
      glow: { radius: 0.25 },
      shadow: { softness: 0.5, offset: { x: 2, y: 2 } },
    });
    const layout = getTextEffectLayout(glow | shadow);
    const out = new Float32Array(layout.floats);
    packTextEffects(text, layout, out);
    packTextEffects(text, layout, out);
    // A glow's reach is an outline's, a shadow's softness twice it (a softness's)
    expect(out[layout.offsets.glowRadius!]).toBeCloseTo(0.45);
    expect(out[layout.offsets.shadowSoftness!]).toBeCloseTo(0.9);
    expect(out[layout.offsets.shadowOffsetX!]).toBe(2);
    expect(m.lwarn).toHaveBeenCalledTimes(2);
    expect(m.lwarn.mock.calls[0][0]).toMatch(
      /glow's radius 0\.25 em .*0\.075 em.*pxRange 27 or more/
    );
    expect(m.lwarn.mock.calls[1][0]).toMatch(/shadow's softness 0\.5 em.*pxRange 27 or more/);
  });

  test('a plate and a distance fade: the radius in the planes’ unit, metres', () => {
    const text = textOf({
      plate: { color: '#ff0000', opacity: 0.5, radius: 0.3, padding: 1 },
      distanceFade: { near: 4, far: 12 },
    });
    (text as { size: number }).size = 14;
    const layout = getTextEffectLayout(plate | distanceFade);
    const out = new Float32Array(layout.floats).fill(9);
    packTextEffects(text, layout, out);
    const { offsets: o } = layout;
    expect(Array.from(out.subarray(o.plateColor!, o.plateColor! + 3))).toEqual([1, 0, 0]);
    expect(out[o.plateOpacity!]).toBe(0.5);
    expect(out[o.plateRadius!]).toBeCloseTo(4.2);
    expect([out[o.fadeNear!], out[o.fadeFar!]]).toEqual([4, 12]);
    expect(out[7]).toBe(0);
    expect(m.lwarn).not.toHaveBeenCalled();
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
