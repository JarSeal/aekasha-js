/**
 * The public entry points (p606, p602 D1, D3) and their import aliases: the one list
 * `vite.config.ts` and `vitest.config.ts` read, and `tsconfig.json`'s `paths` repeat (a JSON file
 * can't import it: `aliases.test.ts` checks the two agree). TypeDoc and `tsx` read the `paths`.
 *
 * Each alias is matched exactly: `aekasha` doesn't resolve `aekasha/physics`, and an entry missing
 * here is an unresolved import, not a deep path. An entry re-exports by name from today's paths:
 * p608 moved the code under the engine's entries and rewrote only those paths, and p609's move
 * does the same for the toolkit's.
 */
import path from 'path';

/** Entry → its file, from the repo root */
export const ENTRY_FILES = {
  aekasha: 'src/_engine/index.ts',
  'aekasha/animation': 'src/_engine/features/animation/index.ts',
  'aekasha/character': 'src/_engine/features/character/index.ts',
  'aekasha/decals': 'src/_engine/features/decals/index.ts',
  'aekasha/fog': 'src/_engine/features/fog/index.ts',
  'aekasha/instancing': 'src/_engine/features/instancing/index.ts',
  'aekasha/lines': 'src/_engine/features/lines/index.ts',
  'aekasha/lod': 'src/_engine/features/lod/index.ts',
  'aekasha/merging': 'src/_engine/features/merging/index.ts',
  'aekasha/physics': 'src/_engine/features/physics/index.ts',
  'aekasha/postfx': 'src/_engine/features/postfx/index.ts',
  'aekasha/skybox': 'src/_engine/features/skybox/index.ts',
  'aekasha/spatial': 'src/_engine/features/spatial/index.ts',
  'aekasha/streaming': 'src/_engine/features/streaming/index.ts',
  'aekasha/surface': 'src/_engine/features/surface/index.ts',
  'aekasha/terrain': 'src/_engine/features/terrain/index.ts',
  'aekasha/text': 'src/_engine/features/text/index.ts',
  'aekasha/texturesets': 'src/_engine/features/texturesets/index.ts',
  'aekasha/viewports': 'src/_engine/features/viewports/index.ts',
  'aekasha/ui': 'src/_engine/ui/index.ts',
  'aekasha/ui/fonts': 'src/_engine/ui/fonts/index.ts',
  'aekasha/debug': 'src/_engine/debug/index.ts',
  'aekasha/schemas': 'src/_engine/schemas/index.ts',
  'aekasha/toolkit/ecs': 'src/toolkit/ecs/index.ts',
  'aekasha/toolkit/geometry': 'src/toolkit/geometry/index.ts',
  'aekasha/toolkit/materials': 'src/toolkit/materials/index.ts',
  'aekasha/toolkit/terrain': 'src/toolkit/terrain/index.ts',
} as const;

export type EntryName = keyof typeof ENTRY_FILES;

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Vite's (and Vitest's) `resolve.alias`, workers included: one exact match per entry */
export const getViteAliases = (root: string) =>
  Object.entries(ENTRY_FILES).map(([entry, file]) => ({
    find: new RegExp(`^${escapeRegExp(entry)}$`),
    replacement: path.join(root, file),
  }));

/** `tsconfig.json`'s `compilerOptions.paths`, relative to the root config */
export const getTsconfigPaths = (): Record<string, string[]> =>
  Object.fromEntries(Object.entries(ENTRY_FILES).map(([entry, file]) => [entry, [`./${file}`]]));
