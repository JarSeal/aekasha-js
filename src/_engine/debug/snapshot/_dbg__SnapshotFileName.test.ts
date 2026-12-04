import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SNAPSHOT_FILE_NAME,
  resolveSnapshotFileName,
  sanitizeSnapshotFileName,
} from './_dbg__SnapshotFileName';

const values = {
  scene: 'gym',
  view: 'runtime',
  // Local time: 2026-12-04 09:05:07
  date: new Date(2026, 11, 4, 9, 5, 7),
  width: 1920,
  height: 1080,
  n: 3,
};

describe('the snapshot file name', () => {
  it('fills in every token, the date and time in local time and zero-padded', () => {
    expect(resolveSnapshotFileName(DEFAULT_SNAPSHOT_FILE_NAME, values)).toBe(
      'gym_2026-12-04-09-05-07_1920x1080'
    );
    expect(resolveSnapshotFileName('{view}-{n}-{w}-{h}', values)).toBe('runtime-3-1920-1080');
  });

  it('leaves an unknown token as it is, an inherited name too', () => {
    expect(resolveSnapshotFileName('{scene}_{camera}_{constructor}', values)).toBe(
      'gym_{camera}_{constructor}'
    );
  });

  it('takes the default template for an empty one', () => {
    expect(resolveSnapshotFileName('  ', values)).toBe('gym_2026-12-04-09-05-07_1920x1080');
  });

  it('replaces the characters a file system refuses, in a token’s value too', () => {
    expect(resolveSnapshotFileName('{scene}', { ...values, scene: 'a/b\\c:d*e?"f<g>h|i' })).toBe(
      'a_b_c_d_e__f_g_h_i'
    );
    expect(sanitizeSnapshotFileName('tab\there\nnew')).toBe('tab_here_new');
  });

  it('drops a trailing dot or space, and is never empty', () => {
    expect(sanitizeSnapshotFileName(' shot. . ')).toBe('shot');
    expect(sanitizeSnapshotFileName('...')).toBe('snapshot');
    expect(sanitizeSnapshotFileName('')).toBe('snapshot');
  });
});
