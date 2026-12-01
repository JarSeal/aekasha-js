/**
 * A TrueType file's tables (p395 D1): read, the name table renamed, the tables the dynamic atlas's
 * worker and a font tool don't need dropped, and written back with valid checksums. HarfBuzz'
 * subsetter (`subset-font`) can't rename a font, and the OFL counts a subset as a Modified
 * Version, which may not carry a Reserved Font Name (IBM Plex reserves "Plex"): the subset gets a
 * name of its own. No fontkit: a plain read of the table directory.
 */

/** A TrueType file's flavour (`0x00010000`) and its tables by tag */
export type SfntFont = { flavor: number; tables: Map<string, Uint8Array> };

/** The tag of the table directory's entry at `at` */
const readTag = (view: DataView, at: number) =>
  String.fromCharCode(
    view.getUint8(at),
    view.getUint8(at + 1),
    view.getUint8(at + 2),
    view.getUint8(at + 3)
  );

/** Reads a TrueType file's (not WOFF's) tables, each a copy. Throws for another signature. */
export const readSfnt = (bytes: Uint8Array): SfntFont => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const flavor = view.getUint32(0);
  if (flavor !== 0x00010000 && flavor !== 0x74727565) {
    throw new Error(`not a TrueType file (its signature is 0x${flavor.toString(16)})`);
  }
  const tables = new Map<string, Uint8Array>();
  for (let i = 0, n = view.getUint16(4); i < n; i++) {
    const at = 12 + i * 16;
    const offset = view.getUint32(at + 8);
    const length = view.getUint32(at + 12);
    tables.set(readTag(view, at), bytes.slice(offset, offset + length));
  }
  return { flavor, tables };
};

/** A table's checksum: its big-endian uint32 words summed, the last one zero-padded */
const getChecksum = (data: Uint8Array) => {
  const padded = new Uint8Array((data.length + 3) & ~3);
  padded.set(data);
  const view = new DataView(padded.buffer);
  let sum = 0;
  for (let at = 0; at < padded.length; at += 4) sum = (sum + view.getUint32(at)) >>> 0;
  return sum;
};

/**
 * Writes the tables as a TrueType file: sorted by tag, each 4-byte aligned, the directory's
 * search fields and checksums, and `head`'s `checkSumAdjustment`.
 */
export const writeSfnt = ({ flavor, tables }: SfntFont): Uint8Array => {
  const tags = [...tables.keys()].sort();
  const headerBytes = 12 + tags.length * 16;
  let size = headerBytes;
  for (const tag of tags) size += ((tables.get(tag) as Uint8Array).length + 3) & ~3;
  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  const n = tags.length;
  const entrySelector = Math.floor(Math.log2(n));
  view.setUint32(0, flavor);
  view.setUint16(4, n);
  view.setUint16(6, 2 ** entrySelector * 16);
  view.setUint16(8, entrySelector);
  view.setUint16(10, n * 16 - 2 ** entrySelector * 16);
  let offset = headerBytes;
  let headOffset = -1;
  tags.forEach((tag, i) => {
    const data = tables.get(tag) as Uint8Array;
    const at = 12 + i * 16;
    for (let c = 0; c < 4; c++) view.setUint8(at + c, tag.charCodeAt(c));
    out.set(data, offset);
    // head's checksum is taken with its adjustment 0
    if (tag === 'head') {
      headOffset = offset;
      view.setUint32(offset + 8, 0);
    }
    view.setUint32(at + 4, getChecksum(out.subarray(offset, offset + data.length)));
    view.setUint32(at + 8, offset);
    view.setUint32(at + 12, data.length);
    offset += (data.length + 3) & ~3;
  });
  if (headOffset >= 0) view.setUint32(headOffset + 8, (0xb1b0afba - getChecksum(out)) >>> 0);
  return out;
};

/** A name table record, its string decoded */
export type NameRecord = {
  platformId: number;
  encodingId: number;
  languageId: number;
  nameId: number;
  value: string;
};

/** Whether a record's string is UTF-16BE (Unicode and Windows platforms), else one byte a
 * character (Macintosh Roman: the names written here are ASCII) */
const isUtf16 = (platformId: number) => platformId === 0 || platformId === 3;

/** The name table's records (format 0 or 1; a format 1's language tags left out) */
export const readNameRecords = (table: Uint8Array): NameRecord[] => {
  const view = new DataView(table.buffer, table.byteOffset, table.byteLength);
  const count = view.getUint16(2);
  const strings = view.getUint16(4);
  const records: NameRecord[] = [];
  for (let i = 0; i < count; i++) {
    const at = 6 + i * 12;
    const platformId = view.getUint16(at);
    const length = view.getUint16(at + 8);
    const offset = strings + view.getUint16(at + 10);
    let value = '';
    if (isUtf16(platformId)) {
      for (let c = 0; c + 1 < length; c += 2)
        value += String.fromCharCode(view.getUint16(offset + c));
    } else {
      for (let c = 0; c < length; c++) value += String.fromCharCode(view.getUint8(offset + c));
    }
    records.push({
      platformId,
      encodingId: view.getUint16(at + 2),
      languageId: view.getUint16(at + 4),
      nameId: view.getUint16(at + 6),
      value,
    });
  }
  return records;
};

/** A name table (format 0) of the records, sorted as the spec asks */
export const buildNameTable = (records: readonly NameRecord[]): Uint8Array => {
  const sorted = [...records].sort(
    (a, b) =>
      a.platformId - b.platformId ||
      a.encodingId - b.encodingId ||
      a.languageId - b.languageId ||
      a.nameId - b.nameId
  );
  const encoded = sorted.map(({ platformId, value }) => {
    if (!isUtf16(platformId)) return Uint8Array.from(value, (c) => c.charCodeAt(0) & 0xff);
    const bytes = new Uint8Array(value.length * 2);
    for (let c = 0; c < value.length; c++) {
      bytes[c * 2] = value.charCodeAt(c) >> 8;
      bytes[c * 2 + 1] = value.charCodeAt(c) & 0xff;
    }
    return bytes;
  });
  const strings = 6 + sorted.length * 12;
  const out = new Uint8Array(strings + encoded.reduce((sum, bytes) => sum + bytes.length, 0));
  const view = new DataView(out.buffer);
  view.setUint16(2, sorted.length);
  view.setUint16(4, strings);
  let offset = 0;
  sorted.forEach((record, i) => {
    const at = 6 + i * 12;
    view.setUint16(at, record.platformId);
    view.setUint16(at + 2, record.encodingId);
    view.setUint16(at + 4, record.languageId);
    view.setUint16(at + 6, record.nameId);
    view.setUint16(at + 8, encoded[i].length);
    view.setUint16(at + 10, offset);
    out.set(encoded[i], strings + offset);
    offset += encoded[i].length;
  });
  return out;
};

/**
 * The name IDs that name the font (family, unique id, full and PostScript names, the typographic,
 * Macintosh and WWS families, the variations' prefix): a subset's are replaced. The copyright,
 * the licence, the subfamily (the weight) and the rest stay, as the OFL asks.
 */
const FONT_NAME_IDS = new Set([1, 3, 4, 6, 16, 18, 21, 25]);

/**
 * The name records with the font's names replaced by `name` (ASCII, no spaces: it is the
 * PostScript name too), once per platform, encoding and language that named it (a Windows
 * English one when none did).
 */
export const renameNameRecords = (records: readonly NameRecord[], name: string): NameRecord[] => {
  const kept = records.filter((record) => !FONT_NAME_IDS.has(record.nameId));
  const keys = new Map<string, Omit<NameRecord, 'nameId' | 'value'>>();
  for (const { platformId, encodingId, languageId, nameId } of records) {
    if (FONT_NAME_IDS.has(nameId)) {
      keys.set(`${platformId}/${encodingId}/${languageId}`, { platformId, encodingId, languageId });
    }
  }
  if (![...keys.values()].some((key) => key.platformId === 3)) {
    keys.set('3/1/1033', { platformId: 3, encodingId: 1, languageId: 0x409 });
  }
  const renamed: NameRecord[] = [];
  for (const key of keys.values()) {
    for (const nameId of [1, 4, 6]) renamed.push({ ...key, nameId, value: name });
  }
  return [...kept, ...renamed];
};

/** The tables a dynamic font's subset keeps: what the worker reads (`cmap`, `loca`, `glyf`,
 * `head`, `hhea`, `hmtx`) and what a font tool needs to open it (`maxp`, `name`, `post`, `OS/2`) */
const SUBSET_TABLES = new Set([
  'cmap',
  'glyf',
  'head',
  'hhea',
  'hmtx',
  'loca',
  'maxp',
  'name',
  'post',
  'OS/2',
]);

/**
 * A TrueType subset made lean for the dynamic atlas: renamed (`renameNameRecords`), only
 * {@link SUBSET_TABLES} kept (no hinting, layout or digital signature tables), `post` cut to
 * version 3 (no glyph names). Throws for a file that isn't TrueType or lacks a table it keeps.
 */
export const makeLeanSubset = (bytes: Uint8Array, name: string): Uint8Array => {
  const { flavor, tables } = readSfnt(bytes);
  const kept = new Map<string, Uint8Array>();
  for (const tag of SUBSET_TABLES) {
    const table = tables.get(tag);
    if (!table) throw new Error(`the subset has no ${tag} table`);
    kept.set(tag, table);
  }
  kept.set('name', buildNameTable(renameNameRecords(readNameRecords(kept.get('name')!), name)));
  const post = (kept.get('post') as Uint8Array).slice(0, 32);
  new DataView(post.buffer).setUint32(0, 0x00030000);
  kept.set('post', post);
  return writeSfnt({ flavor, tables: kept });
};
