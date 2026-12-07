import { describe, expect, it } from 'vitest';
import { ENV_KEY, resolveProjectOptOut } from './switches';

describe('resolveProjectOptOut', () => {
  it('turns every side off with the whole pipeline, animation included (p381 Phase 1)', () => {
    const reason = 'assets.optimization.enabled: false in src/CONFIG.ts';
    expect(resolveProjectOptOut({ enabled: false }, {})).toEqual({
      textures: reason,
      mesh: reason,
      animation: reason,
    });
    expect(resolveProjectOptOut({}, { [ENV_KEY]: '0' })).toEqual({
      textures: `${ENV_KEY}=0`,
      mesh: `${ENV_KEY}=0`,
      animation: `${ENV_KEY}=0`,
    });
  });

  it("leaves animation on with a side's switch, and lets the env var turn the pipeline on", () => {
    expect(resolveProjectOptOut({ meshes: false, textures: false }, {})).toEqual({
      textures: 'assets.optimization.textures: false in src/CONFIG.ts',
      mesh: 'assets.optimization.meshes: false in src/CONFIG.ts',
    });
    expect(resolveProjectOptOut({ enabled: false }, { [ENV_KEY]: 'true' })).toEqual({});
  });
});
