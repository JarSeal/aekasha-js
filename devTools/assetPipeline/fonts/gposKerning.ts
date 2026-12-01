import type { Font } from 'fontkit';

/**
 * A font's kerning pairs read from its GPOS pair adjustments (p395 D1): the dynamic font's
 * kerning file covers every pair with a character of its subset, which `fontFile.ts`'
 * `getFontKerning` (a layout of each pair) can't afford for thousands of characters. Read as
 * fontkit's layout applies them, so a pair's amount is the static atlas's: the `kern` feature's
 * lookups in lookup list order, in each the first subtable that applies (format 1: the second
 * glyph is in the first's pair set; format 2: the first glyph is covered, any class), a mark
 * skipped by a lookup that ignores marks, the first glyph's advance change (`value1.xAdvance`)
 * summed over the lookups. Lookup type 2 and its extension (type 9) only; a font without a GPOS
 * `kern` feature has none here (`gposKerning.test.ts` checks it against `getFontKerning`).
 */

/** fontkit's parsed tables as read here (its types leave GPOS and GDEF out) */
type Coverage =
  | { version: 1; glyphs: readonly number[] }
  | {
      version: 2;
      rangeRecords: readonly { start: number; end: number; startCoverageIndex: number }[];
    };
type ClassDef =
  | { version: 1; startGlyph: number; classValueArray: readonly number[] }
  | { version: 2; classRangeRecord: readonly { start: number; end: number; class: number }[] };
type ValueRecord = { xAdvance?: number };
/** fontkit's lazy arrays (`get`) or plain ones */
type ListOf<T> = { get(index: number): T } | readonly T[];
type PairSubtable =
  | {
      version: 1;
      coverage: Coverage;
      pairSets: ListOf<readonly { secondGlyph: number; value1: ValueRecord }[]>;
    }
  | {
      version: 2;
      coverage: Coverage;
      classDef1: ClassDef;
      classDef2: ClassDef;
      classRecords: ListOf<ListOf<{ value1: ValueRecord }>>;
    };
type Lookup = {
  lookupType: number;
  flags: { flags: { ignoreMarks: boolean } };
  subTables: ListOf<PairSubtable | { lookupType: number; extension: PairSubtable }>;
};
type Gpos = {
  featureList: readonly { tag: string; feature: { lookupListIndexes: readonly number[] } }[];
  lookupList: ListOf<Lookup>;
};
type FontTables = { GPOS?: Gpos; GDEF?: { glyphClassDef?: ClassDef } };

const getAt = <T>(list: ListOf<T>, index: number): T =>
  'get' in list ? list.get(index) : list[index];

const toArray = <T>(list: ListOf<T> | { toArray(): T[] }): readonly T[] =>
  'toArray' in list ? list.toArray() : Array.isArray(list) ? list : [];

/** A glyph's index in a coverage table, or -1 */
const getCoverageIndex = (coverage: Coverage, glyph: number) => {
  if (coverage.version === 1) {
    let lo = 0;
    let hi = coverage.glyphs.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const value = coverage.glyphs[mid];
      if (value === glyph) return mid;
      if (value < glyph) lo = mid + 1;
      else hi = mid - 1;
    }
    return -1;
  }
  for (const range of coverage.rangeRecords) {
    if (glyph >= range.start && glyph <= range.end) {
      return range.startCoverageIndex + glyph - range.start;
    }
  }
  return -1;
};

/** A glyph's class (0 when the class definition doesn't list it) */
const getClass = (classDef: ClassDef | undefined, glyph: number) => {
  if (!classDef) return 0;
  if (classDef.version === 1) {
    const i = glyph - classDef.startGlyph;
    return i >= 0 && i < classDef.classValueArray.length ? classDef.classValueArray[i] : 0;
  }
  for (const range of classDef.classRangeRecord) {
    if (glyph >= range.start && glyph <= range.end) return range.class;
  }
  return 0;
};

/** GDEF's mark class */
const MARK_CLASS = 3;

/** One subtable, prepared for the characters: the first's coverage and class, the second's class,
 * a format 1 pair set's amounts by second glyph */
type PreparedSubtable = {
  table: PairSubtable;
  coverage: Int32Array;
  class1: Int32Array;
  class2: Int32Array;
  pairSets: Map<number, Map<number, number>>;
};

/**
 * The kerning between the characters, each pair `isWanted` accepts (both orders asked), as the
 * font's GPOS `kern` feature positions it: the first glyph's advance change in font units, by first
 * code point; a pair with none isn't listed. A character the font lacks has none.
 * @param codePoints the characters, each once
 * @param isWanted whether a pair is listed (the dynamic font's: one side in the subset)
 */
export const getGposKerning = (
  font: Font,
  codePoints: readonly number[],
  isWanted: (first: number, second: number) => boolean
): Map<number, [number, number][]> => {
  const pairs = new Map<number, [number, number][]>();
  const { GPOS: gpos, GDEF: gdef } = font as Font & FontTables;
  if (!gpos) return pairs;
  const lookupIndices = [
    ...new Set(
      gpos.featureList
        .filter(({ tag }) => tag === 'kern')
        .flatMap(({ feature }) => feature.lookupListIndexes)
    ),
  ].sort((a, b) => a - b);
  const glyphs = Int32Array.from(codePoints, (cp) => font.glyphForCodePoint(cp)?.id ?? 0);
  const isMark = Uint8Array.from(glyphs, (g) =>
    getClass(gdef?.glyphClassDef, g) === MARK_CLASS ? 1 : 0
  );
  const n = codePoints.length;
  // The amounts summed over the lookups, by pair index (first * n + second): only the pairs some
  // subtable covers get an entry
  const amounts = new Map<number, number>();

  for (const lookupIndex of lookupIndices) {
    const lookup = getAt(gpos.lookupList, lookupIndex);
    if (lookup.lookupType !== 2 && lookup.lookupType !== 9) continue;
    // An extension lookup's subtables name their type; a pair lookup's are its own
    const subtables = toArray(lookup.subTables)
      .map((subtable) =>
        'extension' in subtable ? subtable : { lookupType: 2, extension: subtable }
      )
      .filter(({ lookupType }) => lookupType === 2)
      .map(({ extension: table }): PreparedSubtable => {
        const prepared: PreparedSubtable = {
          table,
          coverage: Int32Array.from(glyphs, (g) => (g ? getCoverageIndex(table.coverage, g) : -1)),
          class1: new Int32Array(0),
          class2: new Int32Array(0),
          pairSets: new Map(),
        };
        if (table.version === 2) {
          prepared.class1 = Int32Array.from(glyphs, (g) => getClass(table.classDef1, g));
          prepared.class2 = Int32Array.from(glyphs, (g) => getClass(table.classDef2, g));
        }
        return prepared;
      });
    const ignoreMarks = lookup.flags.flags.ignoreMarks;
    for (let first = 0; first < n; first++) {
      if (!glyphs[first] || (ignoreMarks && isMark[first])) continue;
      const covering = subtables.filter((subtable) => subtable.coverage[first] >= 0);
      if (!covering.length) continue;
      for (let second = 0; second < n; second++) {
        if (!glyphs[second] || (ignoreMarks && isMark[second])) continue;
        if (!isWanted(codePoints[first], codePoints[second])) continue;
        for (const subtable of covering) {
          const amount = getSubtableAmount(subtable, first, glyphs[second], second);
          if (amount === null) continue;
          if (amount) {
            const key = first * n + second;
            amounts.set(key, (amounts.get(key) ?? 0) + amount);
          }
          break;
        }
      }
    }
  }

  for (const [key, amount] of [...amounts].sort((a, b) => a[0] - b[0])) {
    if (!amount) continue;
    const first = codePoints[Math.floor(key / n)];
    let list = pairs.get(first);
    if (!list) pairs.set(first, (list = []));
    list.push([codePoints[key % n], amount]);
  }
  return pairs;
};

/** A covering subtable's amount for a pair, or null when it doesn't apply (format 1: the second
 * glyph isn't in the first's pair set) */
const getSubtableAmount = (
  subtable: PreparedSubtable,
  first: number,
  secondGlyph: number,
  second: number
): number | null => {
  const { table } = subtable;
  if (table.version === 2) {
    const record = getAt(
      getAt(table.classRecords, subtable.class1[first]),
      subtable.class2[second]
    );
    return record?.value1.xAdvance ?? 0;
  }
  const index = subtable.coverage[first];
  let set = subtable.pairSets.get(index);
  if (!set) {
    set = new Map();
    for (const pair of getAt(table.pairSets, index)) {
      if (!set.has(pair.secondGlyph)) set.set(pair.secondGlyph, pair.value1.xAdvance ?? 0);
    }
    subtable.pairSets.set(index, set);
  }
  return set.get(secondGlyph) ?? null;
};
