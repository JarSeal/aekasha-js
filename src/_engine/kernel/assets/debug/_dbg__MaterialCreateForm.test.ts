import { describe, expect, it } from 'vitest';
import { getMaterialCreatePreset } from './_dbg__MaterialCreateForm';

describe('the material form’s preset from a type (p843 D8)', () => {
  it('picks the family and the type the form offers', () => {
    expect(getMaterialCreatePreset('STANDARDNODEMATERIAL')).toEqual({
      family: 'TSL',
      nodeType: 'STANDARDNODEMATERIAL',
    });
    expect(getMaterialCreatePreset('LAMBERT')).toEqual({ family: 'PLAIN', plainType: 'LAMBERT' });
  });

  it('gives nothing for a type the form doesn’t offer', () => {
    expect(getMaterialCreatePreset('LINEBASIC')).toEqual({});
    expect(getMaterialCreatePreset('MATCAPNODEMATERIAL')).toEqual({});
  });
});
