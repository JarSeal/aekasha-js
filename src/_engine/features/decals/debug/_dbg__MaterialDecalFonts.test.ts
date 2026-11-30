import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three/webgpu';
import { getAssetOwners, setAssetOwnerScene } from '../../../kernel/assets/AssetOwners';
import type { MatProps } from '../../../kernel/assets/Material';
import { registerMaterialLayer } from '../../../kernel/assets/MaterialLayers';
import { deleteTexture, getTexture, saveTexture } from '../../../kernel/assets/Texture';
import {
  loadMissingTextures,
  retagLoadedTextures,
} from '../../../debug/editors/material/_dbg__MaterialEditorAssets';
import { registerMaterialEditorPreparer } from '../../../debug/editors/material/_dbg__MaterialEditorPreparers';
import { getFontAtlasId } from '../../text/Fonts';
import { materialDecalFontsPreparer } from './_dbg__MaterialDecalFonts';

// p398 Phase 2: the fonts the material editor's load loads for a copy's text decals, handed to the
// current scene on its exit. The decal layer is a stand-in whose load "loads" the fonts (as
// `loadMaterialTextDecalsAsync` does, in the scene current then), so the editor's order is checked
// too: the preparers run before the layers' load.

const fonts = vi.hoisted(() => new Set<string>());
vi.mock(import('../../text/Fonts'), async (importOriginal) => ({
  ...(await importOriginal()),
  getFont: ((id: string) => (fonts.has(id) ? { id } : undefined)) as never,
}));

/** A font's load: its atlas registered in the owner scene current then */
const loadFont = (id: string) => {
  saveTexture(new THREE.DataTexture(new Uint8Array(4), 1, 1), getFontAtlasId(id));
  fonts.add(id);
};

const textDecal = (font: string) => ({
  source: { kind: 'TEXT', text: 'LOT', font },
  uv: { center: [0.5, 0.5], size: [0.4, 0.1] },
});
const props = (...decalFonts: string[]) =>
  ({ id: 'crate', type: 'STANDARD', decals: decalFonts.map(textDecal) }) as unknown as MatProps;

/** A font atlas's owners, in order */
const ownersOf = (id: string) => {
  const atlas = getTexture(getFontAtlasId(id));
  return atlas ? [...getAssetOwners(atlas)] : [];
};

beforeAll(() => {
  registerMaterialLayer({
    key: 'decals',
    apply: () => {},
    loadAsync: (decals: { source: { kind: string; font?: string } }[]) => {
      for (const { source } of decals) {
        if (source.kind === 'TEXT' && source.font && !fonts.has(source.font)) {
          loadFont(source.font);
        }
      }
      return Promise.resolve();
    },
  });
  registerMaterialEditorPreparer(materialDecalFontsPreparer);
});

afterEach(() => {
  for (const id of fonts) deleteTexture(getFontAtlasId(id));
  fonts.clear();
  retagLoadedTextures();
  setAssetOwnerScene(null);
});

describe('the decals’ fonts preparer (p398 Phase 2)', () => {
  it('hands the fonts the editor’s load loaded to the current scene on the exit', async () => {
    setAssetOwnerScene('sceneA');
    await loadMissingTextures(props('plexMono', 'plexSans'));
    expect(ownersOf('plexMono')).toEqual(['sceneA']);
    // A scene switched to meanwhile
    setAssetOwnerScene('sceneB');
    retagLoadedTextures();
    expect(ownersOf('plexMono')).toEqual(['sceneA', 'sceneB']);
    expect(ownersOf('plexSans')).toEqual(['sceneA', 'sceneB']);
  });

  it('leaves a font that was loaded before the editor’s load to its scene', async () => {
    setAssetOwnerScene('sceneA');
    loadFont('plexMono');
    await loadMissingTextures(props('plexMono', 'plexSans'));
    setAssetOwnerScene('sceneB');
    retagLoadedTextures();
    expect(ownersOf('plexMono')).toEqual(['sceneA']);
    expect(ownersOf('plexSans')).toEqual(['sceneA', 'sceneB']);
  });

  it('forgets the fonts on the exit, and passes over atlas decals and a font that never loaded', async () => {
    setAssetOwnerScene('sceneA');
    await loadMissingTextures(props('plexMono'));
    retagLoadedTextures();
    setAssetOwnerScene('sceneB');
    retagLoadedTextures();
    expect(ownersOf('plexMono')).toEqual(['sceneA']);
    await materialDecalFontsPreparer.prepareAsync({
      id: 'sign',
      type: 'STANDARD',
      decals: [{ source: { kind: 'ATLAS', atlas: 'signs', cell: 'a' } }, textDecal('gone')],
    } as never);
    expect(() => retagLoadedTextures()).not.toThrow();
  });
});
