import { describe, expect, it } from 'vitest';
import { collectUrls } from './assetOutputsBuildPlugin';

describe('collectUrls', () => {
  it('collects every output a build ships: each __url, a font’s atlas beside its layout, a dynamic font’s subset and kerning file', () => {
    const urls = new Set<string>();
    collectUrls(
      {
        scenes: {
          a: {
            textures: [{ id: 'rock', __url: '/aek-assets/rock.ktx2', __sourceUrl: '/rock.png' }],
            fonts: [
              {
                id: 'sans',
                __url: '/aek-assets/sans.layout.1.json',
                __atlasUrl: '/aek-assets/sans.atlas.2.ktx2',
                dynamic: {
                  maxPages: 4,
                  __subsetUrl: '/aek-assets/sans.subset.3.ttf',
                  __kerningUrl: '/aek-assets/sans.kerning.4.json',
                },
              },
            ],
          },
        },
        fonts: { sans: { __url: '/aek-assets/sans.layout.1.json', __atlasUrl: 7 } },
      },
      urls
    );
    expect([...urls].sort()).toEqual([
      '/aek-assets/rock.ktx2',
      '/aek-assets/sans.atlas.2.ktx2',
      '/aek-assets/sans.kerning.4.json',
      '/aek-assets/sans.layout.1.json',
      '/aek-assets/sans.subset.3.ttf',
    ]);
  });
});
