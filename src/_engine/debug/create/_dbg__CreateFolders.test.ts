import { describe, expect, it, vi } from 'vitest';

const listing = vi.hoisted(() => ({
  calls: [] as string[],
  folders: {
    'src/app/textures/': { dirs: ['source'], files: ['rock.png'] },
    'src/app/textures/source/': { dirs: [], files: ['rock_normal.png', 'sand.jpg'] },
    'src/app/lights/': { dirs: [], files: ['lamp.png'] },
  } as Record<string, { dirs: string[]; files: string[] }>,
}));
vi.mock(import('../_dbg__DevFiles'), () => ({
  _listDevFolder: (dir: string) => {
    listing.calls.push(dir);
    const found = listing.folders[dir];
    return Promise.resolve(found ? { dir, ...found, isTruncated: false } : null);
  },
}));

import { getCreateFileOptions } from './_dbg__CreateFolders';

const IMAGES = ['.png', '.jpg'];

/** The listings asked so far have arrived */
const settleAsync = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('a file field’s options (p842 D7, p843 D1)', () => {
  it('lists the folder’s files, then its source/ folder’s, each asked once', async () => {
    expect(getCreateFileOptions('src/app/textures', IMAGES)).toEqual([]);
    await settleAsync();
    // The folder's own while its source/ folder is asked
    expect(getCreateFileOptions('src/app/textures/', IMAGES)).toEqual([
      { value: 'src/app/textures/rock.png', label: 'rock.png' },
    ]);
    await settleAsync();
    expect(getCreateFileOptions('src/app/textures/', IMAGES)).toEqual([
      { value: 'src/app/textures/rock.png', label: 'rock.png' },
      { value: 'src/app/textures/source/rock_normal.png', label: 'source/rock_normal.png' },
      { value: 'src/app/textures/source/sand.jpg', label: 'source/sand.jpg' },
    ]);
    expect(listing.calls).toEqual(['src/app/textures/', 'src/app/textures/source/']);
  });

  it('asks for no source/ folder the listing doesn’t have', async () => {
    getCreateFileOptions('src/app/lights/', IMAGES);
    await settleAsync();
    expect(getCreateFileOptions('src/app/lights/', IMAGES)).toEqual([
      { value: 'src/app/lights/lamp.png', label: 'lamp.png' },
    ]);
    expect(listing.calls.filter((dir) => dir.startsWith('src/app/lights/'))).toEqual([
      'src/app/lights/',
    ]);
  });
});
