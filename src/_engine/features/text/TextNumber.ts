// p394 D2: a screen text pool's numbers (`spawnNumber`) written as code points into a buffer the
// pool keeps, so a damage number makes no string: the layout reads the code points
// (`layoutTextCodePoints`). Pure: no three, no DOM, no ECS.

/**
 * How `formatTextNumber` writes a number.
 * @internal
 */
export type TextNumberFormat = {
  /** Digits after the point, an integer 0 or above (rounded half away from zero); 0 writes none
   * and no point. */
  decimals: number;
  /** `NEGATIVE`: a `-` before a negative number; `ALWAYS`: a `+` before a positive one too. A
   * number that rounds to 0 has none. */
  sign: 'NEGATIVE' | 'ALWAYS';
  /** Written before the sign. */
  prefix?: string;
  /** Written after the digits. */
  suffix?: string;
};

const DIGIT_0 = 0x30;
const MINUS = 0x2d;
const PLUS = 0x2b;
const POINT = 0x2e;

/**
 * Writes a string's code points into `out` from `offset` (a surrogate pair joined; a lone
 * surrogate as itself, which the layout draws as U+FFFD), stopping at `out`'s end.
 * @internal
 * @returns the offset after the last written
 */
export const writeTextCodePoints = (text: string, out: Uint32Array, offset: number) => {
  let o = offset;
  for (let i = 0; i < text.length && o < out.length; i++) {
    let codePoint = text.charCodeAt(i);
    if (codePoint >= 0xd800 && codePoint <= 0xdbff && i + 1 < text.length) {
      const low = text.charCodeAt(i + 1);
      if (low >= 0xdc00 && low <= 0xdfff) {
        codePoint = (codePoint - 0xd800) * 0x400 + (low - 0xdc00) + 0x10000;
        i++;
      }
    }
    out[o++] = codePoint;
  }
  return o;
};

/** The digits of a non-negative integer, `minDigits` at least (zeros before), from `offset` */
const writeDigits = (value: number, minDigits: number, out: Uint32Array, offset: number) => {
  let digits = 1;
  for (let rest = Math.floor(value / 10); rest >= 1; rest = Math.floor(rest / 10)) digits++;
  if (digits < minDigits) digits = minDigits;
  // Right to left, the ones past `out`'s end skipped
  let rest = value;
  for (let i = digits - 1; i >= 0; i--) {
    const o = offset + i;
    if (o < out.length) out[o] = DIGIT_0 + (rest % 10);
    rest = Math.floor(rest / 10);
  }
  return Math.min(offset + digits, out.length);
};

/**
 * Writes a finite number's code points into `out` from `offset`: the prefix, the sign, the
 * digits (a point and `decimals` digits after it) and the suffix, stopping at `out`'s end.
 * Allocates nothing. Past 2^53 (its scaled digits) the digits are a double's.
 * @internal
 * @param value a finite number (the caller checks)
 * @returns the offset after the last written
 */
export const formatTextNumber = (
  value: number,
  format: Readonly<TextNumberFormat>,
  out: Uint32Array,
  offset = 0
) => {
  let o = format.prefix ? writeTextCodePoints(format.prefix, out, offset) : offset;
  const decimals = format.decimals;
  const scale = 10 ** decimals;
  const scaled = Math.round(Math.abs(value) * scale);
  if (scaled > 0 && o < out.length) {
    if (value < 0) out[o++] = MINUS;
    else if (format.sign === 'ALWAYS') out[o++] = PLUS;
  }
  const whole = Math.floor(scaled / scale);
  o = writeDigits(whole, 1, out, o);
  if (decimals > 0 && o < out.length) {
    out[o++] = POINT;
    o = writeDigits(scaled - whole * scale, decimals, out, o);
  }
  return format.suffix ? writeTextCodePoints(format.suffix, out, o) : o;
};
