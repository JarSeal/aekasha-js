import { describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({ imports: 0, calls: [] as unknown[][], hasText: true }));
vi.mock('../features/text/debug/_dbg__DebugText', () => {
  fake.imports++;
  return {
    _drawDebugText: (...args: unknown[]) => fake.calls.push(args),
    _isDebugTextAvailable: () => fake.hasText,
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
  return (await import('./DebugText')).drawDebugText;
};

describe('drawDebugText, the thin entry (p394 D4)', () => {
  it('loads the implementation with its first call, drops the calls until it’s in, then forwards each', async () => {
    const drawDebugText = await load('?isDebug=true');
    const position = { x: 1, y: 2, z: 3 };
    drawDebugText(position, 'a');
    drawDebugText(position, 'b');
    await flushAsync();
    expect(fake.imports).toBe(1);
    expect(fake.calls).toEqual([]);
    drawDebugText(position, 'c', { size: 20 });
    expect(fake.calls).toEqual([[position, 'c', { size: 20 }]]);
  });

  it('does nothing outside the debug env', async () => {
    const drawDebugText = await load('');
    drawDebugText({ x: 0, y: 0, z: 0 }, 'a');
    await flushAsync();
    expect([fake.imports, fake.calls.length]).toEqual([0, 0]);
  });

  it('says why it can’t draw: undefined while it loads, then null with text(), else the reason', async () => {
    await load('?isDebug=true');
    const { getDebugTextOffReason } = await import('./DebugText');
    expect(getDebugTextOffReason()).toBeUndefined();
    await flushAsync();
    fake.hasText = true;
    expect(getDebugTextOffReason()).toBeNull();
    fake.hasText = false;
    expect(getDebugTextOffReason()).toContain('text()');
    fake.hasText = true;

    await load('');
    const outside = await import('./DebugText');
    expect(outside.getDebugTextOffReason()).toContain('debug env');
    await flushAsync();
    expect(fake.imports).toBe(0);
  });
});
