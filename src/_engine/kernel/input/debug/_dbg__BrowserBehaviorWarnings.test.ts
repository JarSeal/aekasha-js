import { describe, expect, it, vi } from 'vitest';
import { warnBrowserBehaviors } from './_dbg__BrowserBehaviorWarnings';

const log = vi.hoisted(() => ({ lwarn: vi.fn(), llog: vi.fn() }));
vi.mock(import('../../../utils/Logger'), () => log as never);

describe('the browser behaviour warnings', () => {
  it('warns once for an entry a page cannot prevent, and for a lock entry without the lock', () => {
    const opts = { platform: 'WINDOWS', family: 'FIREFOX', keyboardLock: false } as const;
    warnBrowserBehaviors({ ...opts, prevented: ['F12', 'META', 'MOD_W', 'F5', 'MOD_LEFT'] });
    warnBrowserBehaviors({ ...opts, prevented: ['F12'] });
    const messages = log.lwarn.mock.calls.map((c) => String(c[0]));
    expect(messages).toHaveLength(3);
    expect(messages[0]).toMatch(/"F12".*can block it/);
    expect(messages[1]).toMatch(/"META".*cannot block it either/);
    expect(messages[2]).toMatch(/"MOD_W".*browserKeyboardLock/);

    warnBrowserBehaviors({ ...opts, keyboardLock: true, prevented: ['MOD_T'] });
    expect(log.llog).toHaveBeenCalledTimes(1);
    expect(String(log.llog.mock.calls[0][0])).toMatch(/Chromium only/);
  });
});
