/**
 * Character assets (p846 D1): pass 1 registers each `*.character.json` in its own id space, after
 * checking the ids it names that the gather knows: a `{ mesh }` visual's mesh or imported asset
 * and its material, an engine brain's `inputMap` (its own and its save entries') and its
 * `animation` (p384 G19, `animation.ts`' `getCharacterAnimationProblems`) and `ragdoll` (p406
 * Phase 4, `getCharacterRagdollProblems`: its animation, its import's rig with the roles). A body plan, a visual factory
 * and an app's kind are registered by code at runtime, so the spawn checks those. The development
 * data has a `characters` section (each file's character with its `__sourcePath`).
 */
import {
  applyCharacterSaveEntry,
  CharacterAssetSchema,
  type CharacterAsset,
} from '../../src/_engine/schemas';
import { getCharacterAnimationProblems, getCharacterRagdollProblems } from './animation';
import {
  claimIds,
  readAssetJsons,
  type GatherContext,
  type Registries,
  type TakenIds,
} from './context';
import { getIdFromFileName } from './gatheredJson';

/** The parts of an asset or a save entry whose ids pass 1 checks */
type CharacterRefs = Pick<Partial<CharacterAsset>, 'visual' | 'brain'>;

/** What's wrong with the ids a character (or one of its save entries, `where`) names */
const getCharacterRefErrors = (reg: Registries, { visual, brain }: CharacterRefs, where = '') => {
  const errors: string[] = [];
  if (visual && 'mesh' in visual && !reg.meshes[visual.mesh] && !reg.importedAssets[visual.mesh]) {
    errors.push(
      `${where}visual.mesh: no *.mesh.json or *.importedAsset.json has the id "${visual.mesh}"`
    );
  }
  if (visual && 'mesh' in visual && visual.material && !reg.materials[visual.material]) {
    errors.push(`${where}visual.material: no *.material.json has the id "${visual.material}"`);
  }
  const inputMap = (brain?.params as { inputMap?: unknown } | undefined)?.inputMap;
  if (typeof inputMap === 'string' && !reg.inputMaps[inputMap]) {
    errors.push(`${where}brain.params.inputMap: no *.inputMap.json has the id "${inputMap}"`);
  }
  return errors;
};

/** Pass 1's characters (after the meshes, the imports, the input maps and the animation assets:
 * a character names them) */
export const readCharacters = (ctx: GatherContext, reg: Registries, taken: TakenIds) =>
  readAssetJsons(ctx, 'character', CharacterAssetSchema, (characterJSON, { file, sourcePath }) => {
    const errors = getCharacterRefErrors(reg, characterJSON);
    const animation = getCharacterAnimationProblems(reg, characterJSON);
    errors.push(...animation.errors, ...getCharacterRagdollProblems(reg, characterJSON));
    const warnings = animation.warnings;
    for (const [sceneId, entries] of Object.entries(characterJSON.__saveData ?? {})) {
      if (!entries[0]) continue;
      const where = `__saveData.${sceneId}[0].`;
      errors.push(...getCharacterRefErrors(reg, entries[0], where));
      // The character as that scene gets it, when its entry changes the animation, the ragdoll or
      // the visual
      if (!entries[0].animation && !entries[0].ragdoll && !entries[0].visual) continue;
      const savedCharacter = applyCharacterSaveEntry(characterJSON, entries[0]);
      const saved = getCharacterAnimationProblems(reg, savedCharacter, where);
      errors.push(...saved.errors, ...getCharacterRagdollProblems(reg, savedCharacter, where));
      warnings.push(...saved.warnings);
    }
    for (const warning of warnings) ctx.log.warn(`${file}: ${warning}`);
    if (errors.length) {
      for (const error of errors) ctx.log.error(`${file}: ${error}`);
      return;
    }
    const id = characterJSON.id || getIdFromFileName(file, 'character');
    if (!claimIds(ctx, taken.characters, 'character', file, id)) return;
    const { $schema, ...character } = characterJSON;
    reg.characters[id] = { ...character, id, __sourcePath: sourcePath };
  });
