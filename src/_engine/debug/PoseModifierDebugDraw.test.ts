import { describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({ imports: 0, calls: [] as unknown[][] }));
vi.mock('../features/animation/debug/_dbg__ModifierDebugOverlay', () => {
  fake.imports++;
  return {
    _setPoseModifierDebugDraw: (...args: unknown[]) => fake.calls.push(args),
  };
});

/** The module's dynamic import and the calls after it. */
const flushAsync = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
};

/** A fresh thin module (its loaded implementation is module-wide) in the environment of `search` */
const load = async (search: string) => {
  vi.resetModules();
  fake.imports = 0;
  fake.calls.length = 0;
  const { initEnvironment } = await import('../kernel/config/Config');
  initEnvironment({ search, env: { VITE_APP_ENV: 'development' } });
  return (await import('./PoseModifierDebugDraw')).setPoseModifierDebugDraw;
};

describe('setPoseModifierDebugDraw, the thin entry (p401 Phase 5)', () => {
  it('loads the overlay with its first call, applies the calls made meanwhile in order, then forwards each', async () => {
    const setPoseModifierDebugDraw = await load('?isDebug=true');
    setPoseModifierDebugDraw(7, true);
    setPoseModifierDebugDraw(7, false, { modifier: 2 });
    expect(fake.calls).toEqual([]);
    await flushAsync();
    expect(fake.imports).toBe(1);
    expect(fake.calls).toEqual([
      [7, true, undefined],
      [7, false, 2],
    ]);
    setPoseModifierDebugDraw(9, true, { modifier: 0 });
    expect(fake.calls[2]).toEqual([9, true, 0]);
  });

  it('does nothing outside the debug env', async () => {
    const setPoseModifierDebugDraw = await load('');
    setPoseModifierDebugDraw(7, true);
    await flushAsync();
    expect([fake.imports, fake.calls.length]).toEqual([0, 0]);
  });
});
