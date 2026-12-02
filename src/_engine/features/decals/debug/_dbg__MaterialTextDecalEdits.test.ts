import { describe, expect, it } from 'vitest';
import { setAppData } from '../../../kernel/scene/AppData';
import type { MaterialDecalJSON } from './_dbg__MaterialDecalEdits';
import {
  createTextDecal,
  getDecalFonts,
  getMissingCharacters,
  setTextDecalField,
  toHexColor,
  type TextDecalField,
} from './_dbg__MaterialTextDecalEdits';

// p398 Phase 2: the Decals tab's text decal edits, without its UI

const atlas: MaterialDecalJSON = {
  source: { kind: 'ATLAS', atlas: 'signs', cell: 'stripe' },
  uv: { center: [0.5, 0.5], size: [0.3, 0.1] },
};

/** The first decal's source after a field's write on a new text decal */
const write = (field: TextDecalField, value: unknown, from = [createTextDecal('plexSans')]) =>
  setTextDecalField(from, 0, field, value, 1.25)[0].source as Record<string, unknown>;

/** A list's first source, its fields readable */
const src = (list: MaterialDecalJSON[]) => list[0].source as Record<string, unknown>;

const setData = (json: Record<string, unknown>) =>
  setAppData({
    json: { scenes: {}, ...json },
    sceneFiles: {},
    tslMaterialFiles: {},
    postFxFiles: {},
  });

describe('setTextDecalField', () => {
  it('a new text decal: its text in its font, centred', () => {
    expect(createTextDecal('plexMono', 'LOT 1')).toEqual({
      source: { kind: 'TEXT', text: 'LOT 1', font: 'plexMono' },
      uv: { center: [0.5, 0.5], size: [0.4, 0.12] },
    });
  });

  it('sets the text and the font on a copy', () => {
    const list = [createTextDecal('plexSans')];
    const next = setTextDecalField(list, 0, 'text', 'BAY 07');
    expect(next[0].source).toEqual({ kind: 'TEXT', text: 'BAY 07', font: 'plexSans' });
    expect(list[0].source).toEqual({ kind: 'TEXT', text: 'TEXT', font: 'plexSans' });
    expect(write('font', 'plexMono').font).toBe('plexMono');
  });

  it('leaves a value equal to its default out of the JSON', () => {
    expect(write('align', 'LEFT').align).toBe('LEFT');
    expect('align' in write('align', 'CENTER')).toBe(false);
    expect('fit' in write('fit', 'CONTAIN')).toBe(false);
    expect('fontSize' in write('fontSize', 0.1)).toBe(false);
    expect('letterSpacing' in write('letterSpacing', 0)).toBe(false);
    expect('color' in write('textColor', '#FFFFFF')).toBe(false);
    expect(write('textColor', '#ff0000').color).toBe('#ff0000');
    // The font's line height, or null: the font's
    expect('lineHeight' in write('lineHeight', 1.25)).toBe(false);
    expect('lineHeight' in write('lineHeight', null)).toBe(false);
    expect(write('lineHeight', 1.5).lineHeight).toBe(1.5);
  });

  it('turns an effect on with its defaults, sets its values, and off without it', () => {
    const on = setTextDecalField([createTextDecal('plexSans')], 0, 'wear', true);
    expect(src(on).wear).toEqual({});
    const seeded = setTextDecalField(on, 0, 'wearSeed', 4.6);
    expect(src(seeded).wear).toEqual({ seed: 5 });
    expect('seed' in (src(setTextDecalField(seeded, 0, 'wearSeed', 0)).wear as object)).toBe(false);
    expect('wear' in setTextDecalField(seeded, 0, 'wear', false)[0].source).toBe(false);
    // A value written while it's off turns it on
    expect(write('stencilOffset', 0.3).stencil).toEqual({ offset: 0.3 });
    expect(write('outlineColor', '#0000ff').outline).toEqual({ color: '#0000ff' });
    expect(write('outlineColor', '#000000').outline).toEqual({});
    expect(write('emissive', true).emissive).toEqual({});
    expect(write('emissiveIntensity', 2.5).emissive).toEqual({ intensity: 2.5 });
  });

  it('keeps the paint only while it holds a value; a thickness of 0 is one', () => {
    expect(write('thickness', 0).paint).toEqual({ thickness: 0 });
    const thick = setTextDecalField([createTextDecal('plexSans')], 0, 'thickness', 0.6);
    const rough = setTextDecalField(thick, 0, 'paintRoughness', 0.3);
    expect(src(rough).paint).toEqual({ thickness: 0.6, roughness: 0.3 });
    const flat = setTextDecalField(rough, 0, 'thickness', null);
    expect(src(flat).paint).toEqual({ roughness: 0.3 });
    expect('paint' in setTextDecalField(flat, 0, 'paintRoughness', 0.6)[0].source).toBe(false);
  });

  it('the glow’s colour: null is the fill’s', () => {
    const glow = write('emissiveColor', '#ffaa00');
    expect(glow.emissive).toEqual({ color: '#ffaa00' });
    const list = setTextDecalField([createTextDecal('plexSans')], 0, 'emissiveColor', '#ffaa00');
    expect(src(setTextDecalField(list, 0, 'emissiveColor', null)).emissive).toEqual({});
  });

  it('changes nothing on an atlas decal or past the list', () => {
    expect(setTextDecalField([atlas], 0, 'text', 'X')).toEqual([atlas]);
    expect(setTextDecalField([atlas], 3, 'text', 'X')).toEqual([atlas]);
  });

  it('a colour as #rrggbb', () => {
    expect(toHexColor(0xff8000, '')).toBe('#ff8000');
    expect(toHexColor({ r: 0, g: 0, b: 255 }, '')).toBe('#0000ff');
    expect(toHexColor(undefined, '#123456')).toBe('#123456');
  });
});

describe('getDecalFonts', () => {
  it('the development data’s fonts, the current scene’s first, then by id', () => {
    setData({
      fonts: {
        plexSans: { id: 'plexSans', __url: 'a.json', __atlasUrl: 'a.ktx2' },
        digits: { id: 'digits' },
        plexMono: { id: 'plexMono', __url: 'b.json', __atlasUrl: 'b.ktx2' },
      },
      scenes: { s: { fonts: [{ id: 'plexMono' }] } },
    });
    expect(getDecalFonts('s')).toEqual([
      { id: 'plexMono', hasOutput: true, isInScene: true },
      { id: 'digits', hasOutput: false, isInScene: false },
      { id: 'plexSans', hasOutput: true, isInScene: false },
    ]);
    expect(getDecalFonts(null).map((font) => font.isInScene)).toEqual([false, false, false]);
  });

  it('a production-gathered build’s: the scenes’ fonts, each once', () => {
    setData({
      scenes: {
        a: { fonts: [{ id: 'plexSans', __url: 'a.json', __atlasUrl: 'a.ktx2' }] },
        b: { fonts: [{ id: 'plexSans', __url: 'a.json', __atlasUrl: 'a.ktx2' }, 'odd'] },
      },
    });
    expect(getDecalFonts('a')).toEqual([
      { id: 'plexSans', hasOutput: true, isInScene: true },
      { id: 'odd', hasOutput: false, isInScene: false },
    ]);
  });
});

describe('getMissingCharacters', () => {
  const font = {
    glyphIndices: new Map([0x20, 0x41, 0x42, 0xe9].map((cp, i) => [cp, i])),
    // é is a dynamic font's runtime glyph: a decal can't draw it
    staticGlyphCount: 3,
  };

  it('each character the atlas lacks once, in order; line breaks aren’t glyphs', () => {
    expect(getMissingCharacters('AB A', font)).toEqual([]);
    expect(getMissingCharacters('AéBé\nZ', font)).toEqual(['é', 'Z']);
    // Past the BMP: one character, not two halves
    expect(getMissingCharacters('A😀', font)).toEqual(['😀']);
  });
});
