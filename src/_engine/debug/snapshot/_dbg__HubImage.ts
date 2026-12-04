// A scene's Hub image (p105 D5): the snapshot window's Hub image destination writes
// `src/app/<sceneFile's folder>/<sceneId>.hub.png` through the dev files, which the Hub's
// `::: scene` and `aek:image` read at the same path (`devTools/hub/scenes.ts`' `getHubImageFile`:
// both tests hold the same cases, so the rules can't drift). PNG only, byte exact: an unchanged
// image isn't written, which is how a saved image proves a scene still shows the same.
import { getGeneratedSceneData } from '../../kernel/scene/Scene';
import { DevFilesError, getDevFilesStatus, writeDevFiles } from '../DevFiles';
import { getHubImageDefaults } from '../Snapshot';
import type { SnapshotSizePreset } from './_dbg__SnapshotSettings';

/**
 * The Hub image's path from the repo root, from the scene file's path under `src/app/` (`.` and
 * `..` folded, either separator).
 */
export const toHubImagePath = (sceneId: string, sceneFile: string) => {
  const parts = sceneFile.split(/[\\/]/);
  parts.pop();
  const folders: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') folders.pop();
    else folders.push(part);
  }
  return ['src/app', ...folders, `${sceneId}.hub.png`].join('/');
};

/** The scene's Hub image path from the repo root, or null for a scene the generated data hasn't
 * (no scene file: an engine scene). */
export const getHubImagePath = (sceneId: string) => {
  const sceneFile = getGeneratedSceneData(sceneId)?.sceneFile;
  return sceneFile ? toHubImagePath(sceneId, sceneFile) : null;
};

/** The size preset and background a scene's Hub image starts from (`setHubImageDefaults`, else
 * a card with the scene's background). */
export const getHubImageStart = (
  sceneId: string
): { preset: SnapshotSizePreset; transparent: boolean } => {
  const defaults = getHubImageDefaults(sceneId);
  return {
    preset: defaults?.size === 'HERO' ? 'HUB_HERO' : 'HUB_CARD',
    transparent: defaults?.transparent ?? false,
  };
};

/** What a Hub image write did. */
export type HubImageWrite =
  | { status: 'SAVED' | 'UNCHANGED' }
  /** No dev files: the caller downloads it, with the path to put it at */
  | { status: 'UNAVAILABLE'; reason: string };

/**
 * Writes the PNG at the path through the dev files. Rejects with a sentence to show: a
 * `CONFLICT` (the file changed on disk meanwhile) says to save again.
 */
export const writeHubImageAsync = async (path: string, png: Blob): Promise<HubImageWrite> => {
  const status = await getDevFilesStatus();
  if (!status.available) return { status: 'UNAVAILABLE', reason: status.message };
  try {
    const [result] = (await writeDevFiles([{ path, blob: png }])).results;
    return { status: result.status === 'unchanged' ? 'UNCHANGED' : 'SAVED' };
  } catch (err) {
    if (err instanceof DevFilesError && err.code === 'CONFLICT') {
      throw new Error('The file changed on disk while saving: save again.');
    }
    throw err;
  }
};
