/**
 * A scene's characters (p846 D3, `characterSchemaPart`'s `characters`): the scene pass writes each
 * entry as a `SceneCharacterDef`, the character asset (listed, with the scene's latest save entry
 * over it, or inline) with the entry's `name` and `brain` over it, where the `character()` feature
 * makes it. A mesh visual is written with its mesh asset as the scene's meshes are (`__mesh`), and
 * its geometry and material ids are appended to the scene's `geometries` and `materials` unless
 * listed, so the load registers them (and the texture closure reads an inline material); an
 * imported asset visual is marked `__imported`, its import appended to `importedAssets` and its
 * `material` to `materials`. A character's `animation` (p384 G19) appends its graph and clip sets
 * to `animGraphs` and `clipSets` (an inline one's checked as pass 1 checks an asset's). Runs before
 * the geometries, the materials and the imports.
 */
import {
  applyCharacterSaveEntry,
  CharacterAssetSchema,
  type CharacterFields,
  type SceneCharacterDef,
  type SceneCharacterMeshVisual,
} from '../../src/_engine/schemas';
import { getCharacterAnimationProblems, getCharacterRagdollProblems } from './animation';
import type { Registries } from './context';
import { getSaveEntry } from './saveEntries';
import type { SceneRun } from './sceneAssets';

type MeshAsset = Registries['meshes'][string];
/** The scene pass's resolution of a listed mesh */
type ResolveMesh = (
  meshId: string,
  mesh: MeshAsset
) => Omit<MeshAsset, '__sourcePath' | '__saveData'>;

/** The scene's list `key` with `id` appended unless it lists it already */
const appendListed = (
  scene: SceneRun['scene'],
  key: 'geometries' | 'materials' | 'importedAssets',
  id: string
) => {
  const list = (scene[key] ?? []) as unknown[];
  if (!list.includes(id)) scene[key] = [...list, id] as never;
};

/** The character a scene's entry names, its fields only: a listed one with the scene's save entry
 * over it (validated again, as a mesh's is), else the inline one */
const getCharacterFields = (
  { ctx, reg, sceneId, reportUnknownId }: SceneRun,
  ref: string | (CharacterFields & { id?: string })
): CharacterFields | undefined => {
  if (typeof ref !== 'string') {
    const { id, ...fields } = ref;
    return fields;
  }
  const asset = reg.characters[ref];
  if (!asset) {
    reportUnknownId('character', ref);
    return undefined;
  }
  const { id, __sourcePath, __saveData, ...fields } = asset;
  const entry = getSaveEntry(asset, sceneId);
  if (!entry) return fields;
  const merged = applyCharacterSaveEntry(fields, entry);
  const validation = CharacterAssetSchema.safeParse(merged);
  if (!validation.success) {
    ctx.log.validationError(
      `Scene "${sceneId}": character "${ref}" with its save entry (${__sourcePath})`,
      validation.error.issues
    );
  }
  return merged;
};

/** A `{ mesh }` visual as the scene's data holds it, what it names appended to the scene's lists:
 * a mesh's geometry and material (its save entry and production's debug data as a listed mesh's),
 * an imported asset's import and material. None (an error logged) for a mesh with a body, a merge
 * or a `material` */
const resolveMeshVisual = (
  run: SceneRun,
  resolveMesh: ResolveMesh,
  characterId: string,
  { mesh: meshId, material }: { mesh: string; material?: string }
): SceneCharacterDef['visual'] | undefined => {
  const { ctx, reg, sceneId, scene } = run;
  const label = `Scene "${sceneId}": the character "${characterId}"'s visual "${meshId}"`;
  const mesh = reg.meshes[meshId];
  if (!mesh) {
    // Pass 1 checked the id: an imported asset's, spawned in one group
    appendListed(scene, 'importedAssets', meshId);
    if (material) appendListed(scene, 'materials', material);
    return { mesh: meshId, ...(material ? { material } : {}), __imported: true };
  }
  if (material) {
    ctx.log.error(
      `${label} is a mesh, which has its own material: leave the visual's material out (it's an imported asset's).`
    );
    return undefined;
  }
  const meshData = resolveMesh(meshId, mesh);
  const props = meshData.props as Record<string, unknown>;
  for (const field of ['physics', 'merge'] as const) {
    if (props[field] === undefined) continue;
    ctx.log.error(
      `${label} has ${field === 'physics' ? 'a body (physics)' : 'a merge'}: a character's visual is moved by the character's own body. Leave its ${field} out.`
    );
    return undefined;
  }
  const { geo, mat } = meshData.props;
  if (typeof geo === 'string') appendListed(scene, 'geometries', geo);
  if (typeof mat === 'string') appendListed(scene, 'materials', mat);
  // The scene's meshes' shape (`resolveMeshes`), typed as the runtime reads it
  return { mesh: meshId, __mesh: meshData as unknown as SceneCharacterMeshVisual['__mesh'] };
};

/** An inline character's `animation` and `ragdoll` checked as pass 1 checks an asset's (p384 G19,
 * p406 Phase 4): its errors
 * fail the gather and leave it out, its warnings are logged */
const checkInlineAnimation = (
  { ctx, reg, sceneId }: SceneRun,
  characterId: string,
  fields: CharacterFields
) => {
  const { errors, warnings } = getCharacterAnimationProblems(reg, fields);
  errors.push(...getCharacterRagdollProblems(reg, fields));
  const label = `Scene "${sceneId}": the character "${characterId}"`;
  for (const warning of warnings) ctx.log.warn(`${label}: ${warning}`);
  for (const error of errors) ctx.log.error(`${label}: ${error}`);
  return !errors.length;
};

/** A character's graph and clip sets appended to the scene's `animGraphs` and `clipSets` unless
 * listed (`resolveSceneAnimation` writes them) */
const appendAnimation = (scene: SceneRun['scene'], animation: CharacterFields['animation']) => {
  if (!animation) return;
  if (!scene.animGraphs?.includes(animation.graph)) {
    scene.animGraphs = [...(scene.animGraphs ?? []), animation.graph];
  }
  for (const setId of animation.clipSets ?? []) {
    if (!scene.clipSets?.includes(setId)) scene.clipSets = [...(scene.clipSets ?? []), setId];
  }
};

/**
 * Writes a scene's `characters` as the `character()` feature reads them (`SceneCharacterDef`),
 * in their order. An unknown character id fails the gather; an entry whose visual can't be made
 * is left out, failing it too.
 */
export const resolveSceneCharacters = (run: SceneRun, resolveMesh: ResolveMesh) => {
  const { scene } = run;
  if (!Array.isArray(scene.characters)) return;
  const defs: SceneCharacterDef[] = [];
  for (const entry of scene.characters) {
    const { id, name, character: ref, position, rotation, brain } = entry;
    const fields = getCharacterFields(run, ref);
    if (!fields) continue;
    if (typeof ref !== 'string' && !checkInlineAnimation(run, id, fields)) continue;
    appendAnimation(run.scene, fields.animation);
    const visual =
      'mesh' in fields.visual
        ? resolveMeshVisual(run, resolveMesh, id, fields.visual)
        : fields.visual;
    if (!visual) continue;
    const def: SceneCharacterDef = {
      ...fields,
      id,
      visual,
      ...(typeof ref === 'string' ? { character: ref } : {}),
      ...(name !== undefined ? { name } : {}),
      ...(position ? { position } : {}),
      ...(rotation ? { rotation } : {}),
    };
    // The entry's brain replaces the asset's whole; null makes none
    if (brain === null) delete def.brain;
    else if (brain) def.brain = brain;
    defs.push(def);
  }
  // The generated data's shape: the definitions in place of the entries
  scene.characters = defs as unknown as typeof scene.characters;
};
