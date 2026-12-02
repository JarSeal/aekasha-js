import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { getFontCharsetPresetCodePoints } from '../../../src/_engine/features/text/FontCharsets';
import { ROOT } from '../../paths';
import { getFontKerning, openFont } from './fontFile';
import { getGposKerning } from './gposKerning';

// p395 Phase 2 step 2: the GPOS reader the dynamic fonts' kerning files come from, against the
// layout of each pair the static atlases' kerning comes from (`getFontKerning`): the same pairs
// and amounts, so a dynamic glyph kerns as a static one would.

const FONTS = [
  'src/toolkit/fonts/plexSans/IBMPlexSans-Medium.woff',
  'src/toolkit/fonts/plexMono/IBMPlexMono-Regular.woff',
  'src/toolkit/fonts/plexSansDisplay/IBMPlexSans-Bold.woff',
];

/** The pairs as sorted entries, comparable */
const toEntries = (pairs: Map<number, [number, number][]>) =>
  [...pairs]
    .sort((a, b) => a[0] - b[0])
    .map(([first, list]) => [first, [...list].sort((a, b) => a[0] - b[0])] as const);

describe('getGposKerning', () => {
  const codePoints = [
    ...getFontCharsetPresetCodePoints('ASCII'),
    ...getFontCharsetPresetCodePoints('LATIN_1'),
  ];

  for (const file of FONTS) {
    it(`gives the pairs and amounts of a layout of each pair: ${path.basename(file)}`, () => {
      const font = openFont(new Uint8Array(fs.readFileSync(path.join(ROOT, file))));
      const present = codePoints.filter((cp) => font.glyphForCodePoint(cp).id);
      const expected = getFontKerning(font, present);
      const pairs = getGposKerning(font, present, () => true);
      expect(toEntries(pairs)).toEqual(toEntries(expected));
    });
  }

  it('lists only the pairs isWanted accepts', () => {
    const font = openFont(new Uint8Array(fs.readFileSync(path.join(ROOT, FONTS[0]))));
    const all = getGposKerning(font, codePoints, () => true);
    // "A" with anything, either side
    const A = 0x41;
    const pairs = getGposKerning(font, codePoints, (first, second) => first === A || second === A);
    let count = 0;
    for (const [first, list] of pairs) {
      for (const [second, amount] of list) {
        expect(first === A || second === A).toBe(true);
        expect(all.get(first)?.find(([s]) => s === second)?.[1]).toBe(amount);
        count++;
      }
    }
    expect(count).toBeGreaterThan(20);
  });
});
