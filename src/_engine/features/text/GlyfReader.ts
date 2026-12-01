import type { OutlineCommand } from './GlyphOutline';

// A minimal TrueType reader (p395 D1) for a dynamic font's subset, the encoder's lean TTF
// (`devTools/assetPipeline/fonts/sfnt.ts`): `cmap` formats 4 and 12, `loca`, `glyf` (simple and
// composite glyphs, their transforms), `hmtx`, `head` and `hhea`. A glyph's outline as fontkit's
// path commands (font units, y up), which `flattenOutline` reads: fontkit in a browser bundle is
// 378 kB, this about 3 (Phase 1). Lazy: a glyph's points are read when its path is asked for.
// Not read: hinting, `kern`, `GPOS` (the kerning is the encoder's file), CFF outlines (the encoder
// refuses them), a composite placed by point matching (its glyph has no path: the text keeps the
// fallback). Import-free, so the encoder's tests check it against fontkit
// (`devTools/engineImports.test.ts`).

/**
 * A TrueType font opened for its outlines and advances.
 * @internal
 */
export type GlyfFont = {
  /** The font units in an em */
  unitsPerEm: number;
  /** How many glyphs the font has */
  glyphCount: number;
  /** A code point's glyph index, 0 (`.notdef`) when the font lacks it */
  getGlyphIndex(codePoint: number): number;
  /** A glyph's advance in font units */
  getAdvance(glyph: number): number;
  /**
   * A glyph's outline in font units, y up; empty for a glyph without ink, null for one this
   * reader can't place (a composite by point matching, or one nested too deep)
   */
  getPath(glyph: number): OutlineCommand[] | null;
};

/** A composite's nesting past which a glyph is refused (a font's own is 2-3; a loop never ends) */
const MAX_COMPOSITE_DEPTH = 16;

/** A glyph's points in font units, whether each is on the curve, and its contours' last points */
type Points = { x: number[]; y: number[]; isOn: boolean[]; ends: number[] };

/** A 2×3 transform: a, b, c, d, dx, dy (x' = a x + c y + dx, y' = b x + d y + dy) */
type Transform = readonly number[];

const IDENTITY: Transform = [1, 0, 0, 1, 0, 0];

/** Glyph flags of a simple glyph and of a composite's component */
const ON_CURVE = 1;
const X_SHORT = 2;
const Y_SHORT = 4;
const REPEAT = 8;
const X_SAME_OR_POSITIVE = 16;
const Y_SAME_OR_POSITIVE = 32;
const ARG_WORDS = 1;
const ARGS_ARE_XY = 2;
const HAS_SCALE = 8;
const MORE_COMPONENTS = 0x20;
const HAS_XY_SCALE = 0x40;
const HAS_2X2 = 0x80;

/**
 * Opens a TrueType file (not WOFF, not CFF). Throws naming a missing table or a cmap of neither
 * format 4 nor 12.
 * @internal
 */
export const openGlyfFont = (bytes: ArrayBuffer | Uint8Array): GlyfFont => {
  const view =
    bytes instanceof Uint8Array
      ? new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
      : new DataView(bytes);
  const tables = new Map<string, number>();
  for (let i = 0, n = view.getUint16(4); i < n; i++) {
    const at = 12 + i * 16;
    let tag = '';
    for (let c = 0; c < 4; c++) tag += String.fromCharCode(view.getUint8(at + c));
    tables.set(tag, view.getUint32(at + 8));
  }
  const getTable = (tag: string) => {
    const at = tables.get(tag);
    if (at === undefined) throw new Error(`the font has no ${tag} table`);
    return at;
  };
  const head = getTable('head');
  const unitsPerEm = view.getUint16(head + 18);
  const isLongLoca = view.getInt16(head + 50) === 1;
  const hhea = getTable('hhea');
  const metricsCount = view.getUint16(hhea + 34);
  const glyphCount = view.getUint16(getTable('maxp') + 4);
  const hmtx = getTable('hmtx');
  const loca = getTable('loca');
  const glyf = getTable('glyf');
  const getGlyphIndex = createCmapReader(view, getTable('cmap'));

  const getAdvance = (glyph: number) =>
    view.getUint16(hmtx + Math.min(glyph, metricsCount - 1) * 4);

  /** A glyph's data's start and end in `glyf` (equal for a glyph without outline) */
  const getGlyphRange = (glyph: number): [number, number] =>
    isLongLoca
      ? [view.getUint32(loca + glyph * 4), view.getUint32(loca + glyph * 4 + 4)]
      : [view.getUint16(loca + glyph * 2) * 2, view.getUint16(loca + glyph * 2 + 2) * 2];

  /** Appends a glyph's points, transformed; false for a glyph this reader can't place */
  const readPoints = (glyph: number, out: Points, m: Transform, depth: number): boolean => {
    if (glyph >= glyphCount || depth > MAX_COMPOSITE_DEPTH) return false;
    const [start, end] = getGlyphRange(glyph);
    if (start === end) return true;
    const at = glyf + start;
    const contours = view.getInt16(at);
    if (contours >= 0) {
      readSimplePoints(view, at + 10, contours, out, m);
      return true;
    }
    return readComposite(at + 10, out, m, depth);
  };

  /** A composite's components, each a glyph placed by its offset and transform */
  const readComposite = (start: number, out: Points, m: Transform, depth: number) => {
    let at = start;
    let flags = MORE_COMPONENTS;
    while (flags & MORE_COMPONENTS) {
      flags = view.getUint16(at);
      const component = view.getUint16(at + 2);
      at += 4;
      let dx: number;
      let dy: number;
      if (flags & ARG_WORDS) {
        dx = view.getInt16(at);
        dy = view.getInt16(at + 2);
        at += 4;
      } else {
        dx = view.getInt8(at);
        dy = view.getInt8(at + 1);
        at += 2;
      }
      // Point matching places a component by two points' indices: not read
      if (!(flags & ARGS_ARE_XY)) return false;
      let a = 1;
      let b = 0;
      let c = 0;
      let d = 1;
      const f2dot14 = (offset: number) => view.getInt16(offset) / 16384;
      if (flags & HAS_SCALE) {
        a = d = f2dot14(at);
        at += 2;
      } else if (flags & HAS_XY_SCALE) {
        a = f2dot14(at);
        d = f2dot14(at + 2);
        at += 4;
      } else if (flags & HAS_2X2) {
        a = f2dot14(at);
        b = f2dot14(at + 2);
        c = f2dot14(at + 4);
        d = f2dot14(at + 6);
        at += 8;
      }
      const child = [
        m[0] * a + m[2] * b,
        m[1] * a + m[3] * b,
        m[0] * c + m[2] * d,
        m[1] * c + m[3] * d,
        m[0] * dx + m[2] * dy + m[4],
        m[1] * dx + m[3] * dy + m[5],
      ];
      if (!readPoints(component, out, child, depth + 1)) return false;
    }
    return true;
  };

  const getPath = (glyph: number): OutlineCommand[] | null => {
    const points: Points = { x: [], y: [], isOn: [], ends: [] };
    if (!readPoints(glyph, points, IDENTITY, 0)) return null;
    return toPathCommands(points);
  };

  return { unitsPerEm, glyphCount, getGlyphIndex, getAdvance, getPath };
};

/** A simple glyph's points (its data from `endPtsOfContours`), transformed, into `out` */
const readSimplePoints = (
  view: DataView,
  start: number,
  contours: number,
  out: Points,
  m: Transform
) => {
  let at = start;
  const base = out.x.length;
  const ends: number[] = [];
  for (let i = 0; i < contours; i++) ends.push(view.getUint16(at + i * 2));
  at += contours * 2;
  // The instructions: skipped
  at += 2 + view.getUint16(at);
  const count = contours ? ends[contours - 1] + 1 : 0;
  const flags = new Uint8Array(count);
  for (let i = 0; i < count; ) {
    const flag = view.getUint8(at++);
    flags[i++] = flag;
    if (flag & REPEAT) {
      for (let r = view.getUint8(at++); r > 0 && i < count; r--) flags[i++] = flag;
    }
  }
  const xs = new Int32Array(count);
  const ys = new Int32Array(count);
  for (let i = 0, value = 0; i < count; i++) {
    const flag = flags[i];
    if (flag & X_SHORT) {
      value += flag & X_SAME_OR_POSITIVE ? view.getUint8(at) : -view.getUint8(at);
      at++;
    } else if (!(flag & X_SAME_OR_POSITIVE)) {
      value += view.getInt16(at);
      at += 2;
    }
    xs[i] = value;
  }
  for (let i = 0, value = 0; i < count; i++) {
    const flag = flags[i];
    if (flag & Y_SHORT) {
      value += flag & Y_SAME_OR_POSITIVE ? view.getUint8(at) : -view.getUint8(at);
      at++;
    } else if (!(flag & Y_SAME_OR_POSITIVE)) {
      value += view.getInt16(at);
      at += 2;
    }
    ys[i] = value;
  }
  for (let i = 0; i < count; i++) {
    out.x.push(m[0] * xs[i] + m[2] * ys[i] + m[4]);
    out.y.push(m[1] * xs[i] + m[3] * ys[i] + m[5]);
    out.isOn.push((flags[i] & ON_CURVE) === ON_CURVE);
  }
  for (const end of ends) out.ends.push(base + end);
};

/**
 * The points as fontkit's path commands: each contour from an on-curve point (or, with none, the
 * midpoint of its last and first), two off-curve points in a row joined at their midpoint, closed
 */
const toPathCommands = (points: Points): OutlineCommand[] => {
  const commands: OutlineCommand[] = [];
  let first = 0;
  for (const last of points.ends) {
    const n = last - first + 1;
    if (n < 2) {
      first = last + 1;
      continue;
    }
    const X = (i: number) => points.x[first + ((i + n) % n)];
    const Y = (i: number) => points.y[first + ((i + n) % n)];
    const isOn = (i: number) => points.isOn[first + ((i + n) % n)];
    // Start at an on-curve point (then walk the n − 1 others), or at the midpoint of the last and
    // first points (then walk all n)
    let s = 0;
    while (s < n && !isOn(s)) s++;
    let startX: number;
    let startY: number;
    let walk: number;
    if (s === n) {
      s = -1;
      startX = (X(-1) + X(0)) / 2;
      startY = (Y(-1) + Y(0)) / 2;
      walk = n;
    } else {
      startX = X(s);
      startY = Y(s);
      walk = n - 1;
    }
    commands.push({ command: 'moveTo', args: [startX, startY] });
    let controlX = NaN;
    let controlY = NaN;
    for (let k = 1; k <= walk; k++) {
      const x = X(s + k);
      const y = Y(s + k);
      if (isOn(s + k)) {
        if (Number.isNaN(controlX)) {
          commands.push({ command: 'lineTo', args: [x, y] });
        } else {
          commands.push({ command: 'quadraticCurveTo', args: [controlX, controlY, x, y] });
          controlX = NaN;
        }
      } else if (Number.isNaN(controlX)) {
        controlX = x;
        controlY = y;
      } else {
        const midX = (controlX + x) / 2;
        const midY = (controlY + y) / 2;
        commands.push({ command: 'quadraticCurveTo', args: [controlX, controlY, midX, midY] });
        controlX = x;
        controlY = y;
      }
    }
    if (Number.isNaN(controlX)) commands.push({ command: 'lineTo', args: [startX, startY] });
    else commands.push({ command: 'quadraticCurveTo', args: [controlX, controlY, startX, startY] });
    commands.push({ command: 'closePath', args: [] });
    first = last + 1;
  }
  return commands;
};

/**
 * A code point → glyph index reader over the `cmap` table: a format 12 subtable (any platform,
 * past the Basic Multilingual Plane) first, else format 4. Throws for a cmap with neither.
 */
const createCmapReader = (view: DataView, cmap: number) => {
  let format12 = -1;
  let format4 = -1;
  for (let i = 0, n = view.getUint16(cmap + 2); i < n; i++) {
    const offset = cmap + view.getUint32(cmap + 4 + i * 8 + 4);
    const format = view.getUint16(offset);
    if (format === 12) format12 = offset;
    else if (format === 4) format4 = offset;
  }
  if (format12 >= 0) {
    const groups = view.getUint32(format12 + 12);
    return (codePoint: number) => {
      let lo = 0;
      let hi = groups - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const at = format12 + 16 + mid * 12;
        const start = view.getUint32(at);
        if (codePoint < start) hi = mid - 1;
        else if (codePoint > view.getUint32(at + 4)) lo = mid + 1;
        else return view.getUint32(at + 8) + codePoint - start;
      }
      return 0;
    };
  }
  if (format4 < 0) throw new Error('the font has no cmap of format 4 or 12');
  const segmentsX2 = view.getUint16(format4 + 6);
  const ends = format4 + 14;
  const starts = ends + segmentsX2 + 2;
  const deltas = starts + segmentsX2;
  const rangeOffsets = deltas + segmentsX2;
  return (codePoint: number) => {
    if (codePoint > 0xffff) return 0;
    for (let i = 0; i < segmentsX2; i += 2) {
      if (codePoint > view.getUint16(ends + i)) continue;
      const start = view.getUint16(starts + i);
      if (codePoint < start) return 0;
      const rangeOffset = view.getUint16(rangeOffsets + i);
      const delta = view.getInt16(deltas + i);
      if (!rangeOffset) return (codePoint + delta) & 0xffff;
      const glyph = view.getUint16(rangeOffsets + i + rangeOffset + (codePoint - start) * 2);
      return glyph ? (glyph + delta) & 0xffff : 0;
    }
    return 0;
  };
};
