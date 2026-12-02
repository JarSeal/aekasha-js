import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import * as fontkit from 'fontkit';
import { describe, expect, it } from 'vitest';
import { ROOT } from '../../paths';
import {
  buildNameTable,
  makeLeanSubset,
  readNameRecords,
  readSfnt,
  renameNameRecords,
  writeSfnt,
  type NameRecord,
} from './sfnt';

// p395 Phase 2 step 2: a TrueType file's tables read and written back, the name table renamed
// (the OFL's Reserved Font Names), and the lean subset the dynamic atlas's worker reads.

const WOFF = path.join(ROOT, 'src/toolkit/fonts/plexSans/IBMPlexSans-Medium.woff');

/** A TrueType subset of the toolkit's plexSans (HarfBuzz' output, as the encode's) */
const makeTtfAsync = async (text: string) => {
  const subsetFont = createRequire(import.meta.url)('subset-font') as (
    buffer: Buffer,
    text: string,
    options: object
  ) => Promise<Buffer>;
  const bytes = await subsetFont(fs.readFileSync(WOFF), text, {
    targetFormat: 'sfnt',
    preserveNameIds: [0, 13],
  });
  return new Uint8Array(bytes);
};

/** The sum of a file's big-endian uint32 words */
const sumWords = (bytes: Uint8Array) => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let sum = 0;
  for (let at = 0; at < bytes.length; at += 4) sum = (sum + view.getUint32(at)) >>> 0;
  return sum;
};

describe('readSfnt / writeSfnt', () => {
  it('writes the tables back as they were, with valid checksums', async () => {
    const font = readSfnt(await makeTtfAsync('AÅ'));
    const written = writeSfnt(font);
    const again = readSfnt(written);
    expect([...again.tables.keys()].sort()).toEqual([...font.tables.keys()].sort());
    for (const [tag, data] of font.tables) {
      // head's adjustment is the writer's own
      if (tag !== 'head') expect(again.tables.get(tag)).toEqual(data);
    }
    // The whole file sums to the magic number once head's adjustment is in
    expect(written.length % 4).toBe(0);
    expect(sumWords(written)).toBe(0xb1b0afba);
    expect(() => fontkit.create(Buffer.from(written))).not.toThrow();
  });

  it('refuses a file that is not TrueType', () => {
    expect(() => readSfnt(new Uint8Array(fs.readFileSync(WOFF)))).toThrow(/not a TrueType file/);
  });
});

describe('the name table', () => {
  const records: NameRecord[] = [
    { platformId: 1, encodingId: 0, languageId: 0, nameId: 1, value: 'IBM Plex Sans' },
    { platformId: 3, encodingId: 1, languageId: 0x409, nameId: 0, value: 'Copyright IBM' },
    { platformId: 3, encodingId: 1, languageId: 0x409, nameId: 1, value: 'IBM Plex Sans' },
    { platformId: 3, encodingId: 1, languageId: 0x409, nameId: 2, value: 'Medium' },
    { platformId: 3, encodingId: 1, languageId: 0x409, nameId: 13, value: 'SIL OFL 1.1' },
    { platformId: 3, encodingId: 1, languageId: 0x409, nameId: 16, value: 'IBM Plex Sans' },
  ];

  it('reads back what it builds, both encodings', () => {
    const read = readNameRecords(buildNameTable(records));
    const byKey = (r: NameRecord) => `${r.platformId}/${r.nameId}`;
    expect(read.map(byKey).sort()).toEqual(records.map(byKey).sort());
    expect(read.find((r) => r.platformId === 1)?.value).toBe('IBM Plex Sans');
  });

  it('replaces the names in each platform that named it, keeping the copyright and licence', () => {
    const renamed = renameNameRecords(records, 'Subset');
    const names = renamed.filter((r) => [1, 3, 4, 6, 16].includes(r.nameId));
    expect(names.every((r) => r.value === 'Subset')).toBe(true);
    expect(names.map((r) => `${r.platformId}/${r.nameId}`).sort()).toEqual([
      '1/1',
      '1/4',
      '1/6',
      '3/1',
      '3/4',
      '3/6',
    ]);
    for (const nameId of [0, 2, 13]) {
      expect(renamed.find((r) => r.nameId === nameId)?.value).toBe(
        records.find((r) => r.nameId === nameId)?.value
      );
    }
    // A font whose names were only Macintosh ones gets a Windows English one too
    const macOnly = renameNameRecords([records[0]], 'Subset');
    expect(macOnly.filter((r) => r.platformId === 3).map((r) => r.languageId)).toEqual([
      0x409, 0x409, 0x409,
    ]);
  });
});

describe('makeLeanSubset', () => {
  it('keeps the tables the worker reads, renamed, post without glyph names', async () => {
    const ttf = await makeTtfAsync('AÅj');
    const lean = makeLeanSubset(ttf, 'AekashaDynamicSubset');
    const { tables } = readSfnt(lean);
    expect([...tables.keys()].sort()).toEqual(
      ['OS/2', 'cmap', 'glyf', 'head', 'hhea', 'hmtx', 'loca', 'maxp', 'name', 'post'].sort()
    );
    expect(tables.get('post')).toHaveLength(32);
    expect(lean.length).toBeLessThan(ttf.length);
    const font = fontkit.create(Buffer.from(lean)) as fontkit.Font;
    const original = fontkit.create(fs.readFileSync(WOFF)) as fontkit.Font;
    expect(font.familyName).toBe('AekashaDynamicSubset');
    expect(font.postscriptName).toBe('AekashaDynamicSubset');
    expect(font.copyright).toBe(original.copyright);
    // The outlines and advances are the source's
    for (const char of 'AÅj') {
      const a = font.glyphForCodePoint(char.codePointAt(0)!);
      const b = original.glyphForCodePoint(char.codePointAt(0)!);
      expect(a.advanceWidth).toBe(b.advanceWidth);
      expect(a.path.toSVG()).toBe(b.path.toSVG());
    }
  });
});
