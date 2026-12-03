import { describe, expect, it, vi } from 'vitest';
import { warnBrowserBehaviors } from './_dbg__BrowserBehaviorWarnings';

const log = vi.hoisted(() => ({ lwarn: vi.fn(), llog: vi.fn() }));
vi.mock(import('../../../utils/Logger'), () => log as never);

describe('the browser behaviour warnings', () => {
  it('warns once for an entry a page cannot prevent, and for a lock entry without the lock', () => {
    const opts = { platform: 'WINDOWS', family: 'FIREFOX', keyboardLock: false } as const;
    warnBrowserBehaviors({ ...opts, prevented: ['MOD_W', 'META', 'MOD_1', 'F5', 'MOD_LEFT'] });
    warnBrowserBehaviors({ ...opts, prevented: ['MOD_W'] });
    warnBrowserBehaviors({ ...opts, family: 'CHROMIUM', prevented: ['MOD_T', 'MOD_1'] });
    const messages = log.lwarn.mock.calls.map((c) => String(c[0]));
    expect(messages).toHaveLength(4);
    expect(messages[0]).toMatch(/"MOD_W".*can block it/);
    expect(messages[1]).toMatch(/"META".*cannot block it either/);
    expect(messages[2]).toMatch(/"MOD_T".*browserKeyboardLock/);
    expect(messages[3]).toMatch(/"MOD_1".*browserKeyboardLock/);

    warnBrowserBehaviors({ ...opts, keyboardLock: true, prevented: ['MOD_T'] });
    expect(log.llog).toHaveBeenCalledTimes(1);
    expect(String(log.llog.mock.calls[0][0])).toMatch(/Chromium only/);
  });
});
