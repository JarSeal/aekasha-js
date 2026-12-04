import { describe, expect, it, vi } from 'vitest';
import { initEnvironment } from '../kernel/config/Config';

// The window's implementation: open or not, as the test says
const impl = vi.hoisted(() => ({ isOpen: false, open: vi.fn(), take: vi.fn() }));
vi.mock(import('./snapshot/_dbg__SnapshotWindow'), () => ({
  _openSnapshotWindow: impl.open,
  _isSnapshotWindowOpen: () => impl.isOpen,
  _takeSnapshotAsync: impl.take,
}));

import { isInSnapshotWindow, runSnapshotKey, SNAPSHOT_WINDOW_ID } from './Snapshot';

describe('the snapshot key', () => {
  it('opens the window (loading it first), then takes the snapshot while it’s open', async () => {
    initEnvironment({ search: '?isDebug=true', env: { VITE_APP_ENV: 'development' } });
    runSnapshotKey();
    await vi.waitFor(() => expect(impl.open).toHaveBeenCalledTimes(1));
    expect(impl.take).not.toHaveBeenCalled();

    impl.isOpen = true;
    // Loaded: the take runs in the key's own call (its user activation)
    runSnapshotKey();
    expect(impl.take).toHaveBeenCalledTimes(1);
    expect(impl.open).toHaveBeenCalledTimes(1);

    impl.isOpen = false;
    runSnapshotKey();
    await vi.waitFor(() => expect(impl.open).toHaveBeenCalledTimes(2));
  });

  it('knows an element in the window by the window’s id', () => {
    const inside = {
      closest: (selector: string) => (selector === `#${SNAPSHOT_WINDOW_ID}` ? {} : null),
    };
    const outside = { closest: () => null };
    expect(isInSnapshotWindow(inside as unknown as Element)).toBe(true);
    expect(isInSnapshotWindow(outside as unknown as Element)).toBe(false);
    expect(isInSnapshotWindow(null)).toBe(false);
  });
});
