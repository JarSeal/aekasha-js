import { describe, expect, test } from 'vitest';
import { formatTextNumber, writeTextCodePoints, type TextNumberFormat } from './TextNumber';

const format = (
  value: number,
  opts: Partial<TextNumberFormat> = {},
  out = new Uint32Array(32),
  offset = 0
) => {
  const end = formatTextNumber(value, { decimals: 0, sign: 'NEGATIVE', ...opts }, out, offset);
  return String.fromCodePoint(...out.subarray(offset, end));
};

describe('formatTextNumber', () => {
  test('integers, the minus, zero', () => {
    expect([format(0), format(7), format(42), format(-42), format(1_000_000)]).toEqual([
      '0',
      '7',
      '42',
      '-42',
      '1000000',
    ]);
  });

  test('rounding half away from zero; no sign on what rounds to 0', () => {
    expect([format(2.5), format(-2.5), format(2.4), format(-0.4), format(-0)]).toEqual([
      '3',
      '-3',
      '2',
      '0',
      '0',
    ]);
    expect(format(-0.004, { decimals: 2 })).toBe('0.00');
  });

  test('decimals: the point and zeros kept', () => {
    expect([
      format(3.14159, { decimals: 2 }),
      format(-0.5, { decimals: 1 }),
      format(12, { decimals: 3 }),
      format(0.05, { decimals: 2 }),
      format(9.999, { decimals: 2 }),
    ]).toEqual(['3.14', '-0.5', '12.000', '0.05', '10.00']);
  });

  test('`ALWAYS`: a plus on a positive number, none on 0', () => {
    expect([
      format(15, { sign: 'ALWAYS' }),
      format(-15, { sign: 'ALWAYS' }),
      format(0.2, { sign: 'ALWAYS' }),
    ]).toEqual(['+15', '-15', '0']);
  });

  test('a prefix and a suffix, a surrogate pair joined', () => {
    expect(format(3, { prefix: 'x', suffix: ' XP' })).toBe('x3 XP');
    expect(format(-1, { prefix: '\u{1F600}', sign: 'ALWAYS' })).toBe('\u{1F600}-1');
    const out = new Uint32Array(4);
    expect(writeTextCodePoints('A\u{1F600}', out, 1)).toBe(3);
    expect(Array.from(out)).toEqual([0, 0x41, 0x1f600, 0]);
  });

  test('from an offset; stops at the buffer’s end', () => {
    const out = new Uint32Array(5).fill(0x20);
    expect(formatTextNumber(-1234, { decimals: 0, sign: 'NEGATIVE' }, out, 1)).toBe(5);
    expect(String.fromCodePoint(...out)).toBe(' -123');
    const short = new Uint32Array(3);
    expect(formatTextNumber(1.25, { decimals: 2, sign: 'NEGATIVE', suffix: '%' }, short)).toBe(3);
    expect(String.fromCodePoint(...short)).toBe('1.2');
  });
});
