// p398 Phase 2: the fonts the material editor loads for a copy's text decals, handed to the
// current scene on the editor's exit, as the editor hands over the textures it loaded
// (`retagLoadedTextures`). The decal layer's load (`loadMaterialTextDecalsAsync`) loads them in
// the owner scope current then: a scene that changed meanwhile has released its assets, so the
// atlas would never be released. A preparer of the editor's (it imports no feature code), run
// before the layers' load, so it sees which fonts aren't loaded yet.
import { retagAssetOwner } from '../../../kernel/assets/AssetOwners';
import { getTexture } from '../../../kernel/assets/Texture';
import type { MaterialEditorPreparer } from '../../../debug/editors/material/_dbg__MaterialEditorPreparers';
import { getFont, getFontAtlasId } from '../../text/Fonts';

/** The fonts the editor's loads started during this visit, by id */
const loadedFonts = new Set<string>();

/** The fonts a material's text decals name */
const getDecalFontIds = (asset: object) => {
  const ids = new Set<string>();
  const { decals } = asset as { decals?: unknown };
  if (!Array.isArray(decals)) return ids;
  for (const decal of decals as { source?: { kind?: string; font?: unknown } }[]) {
    if (decal?.source?.kind === 'TEXT' && typeof decal.source.font === 'string') {
      ids.add(decal.source.font);
    }
  }
  return ids;
};

/**
 * The material editor's preparer of the decals' fonts: records the fonts a copy's text decals name
 * that aren't loaded yet (synchronously: the editor runs the preparers before the layers' load,
 * which loads them), and on the editor's exit gives their atlases the current scene as an owner.
 * @internal
 */
export const materialDecalFontsPreparer: MaterialEditorPreparer = {
  id: 'decals:fonts',
  prepareAsync: (asset) => {
    for (const id of getDecalFontIds(asset)) if (!getFont(id)) loadedFonts.add(id);
    return Promise.resolve();
  },
  onExit: () => {
    for (const id of loadedFonts) {
      const atlas = getTexture(getFontAtlasId(id));
      if (atlas) retagAssetOwner(atlas);
    }
    loadedFonts.clear();
  },
};
