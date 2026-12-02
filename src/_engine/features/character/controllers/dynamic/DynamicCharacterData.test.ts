import { describe, expect, it, vi } from 'vitest';

const warnings = vi.hoisted(() => [] as string[]);
vi.mock(import('../../../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lwarn: ((message: string) => {
    warnings.push(message);
  }) as never,
}));

import { createDynamicCharacterData, toCurrentConfigKey } from './DynamicCharacterData';

// p072 D4: `airControl` replaces `inTheAirDiminisher`, which writes it until engine 7.0.0

describe('the deprecated inTheAirDiminisher', () => {
  it('writes airControl, as a given key, warning once per page load', () => {
    const first = createDynamicCharacterData({ inTheAirDiminisher: 0.2 });
    const second = createDynamicCharacterData({ inTheAirDiminisher: 0.3 });
    expect(first.config.airControl).toBe(0.2);
    expect(second.config.airControl).toBe(0.3);
    expect('inTheAirDiminisher' in first.config).toBe(false);
    expect([...first.givenConfigKeys]).toEqual(['airControl']);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("'airControl'");
  });

  it('loses to airControl given with it', () => {
    const data = createDynamicCharacterData({ airControl: 1, inTheAirDiminisher: 0 });
    expect(data.config.airControl).toBe(1);
  });

  it('is the only key renamed', () => {
    expect(toCurrentConfigKey('inTheAirDiminisher')).toBe('airControl');
    expect(toCurrentConfigKey('airControl')).toBe('airControl');
    expect(toCurrentConfigKey('maxVelocity')).toBe('maxVelocity');
  });

  it('leaves an undefined value out', () => {
    const data = createDynamicCharacterData({ maxVelocity: undefined });
    expect(data.config.maxVelocity).toBe(3.7);
    expect(data.givenConfigKeys.size).toBe(0);
  });
});
