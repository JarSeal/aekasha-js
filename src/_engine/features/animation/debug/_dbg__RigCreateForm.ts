// p387 N9
/**
 * The rig's create form (`*.rig.json`): an animated import without a rig, and its roles found by
 * its bones' names (`guessBoneRoles`, on by default), no sockets (the Skeleton tab adds them). No
 * "Add to scene": a scene lists no rigs, the gather adds them. Its folder is the import's: the
 * first import without a rig's by default, each one's suggested (the folder field doesn't follow
 * the import picked; the animation editor's "New rig…" gives both). Pure (types, the guess and the
 * sources' type): the forms' test (`devTools/gather/createForms.test.ts`) runs it against the rig
 * schema with imports of its own. `_dbg__AnimationDebug.ts` registers it with the development
 * data's.
 */
import type { CreateFileFormDef } from '../../../debug/CreateForms';
import { guessBoneRoles } from './_dbg__GuessBoneRoles';
import type {
  AnimationCreateFormSources,
  AnimationCreateImport,
} from './_dbg__AnimationCreateSources';

type RigCreateValues = {
  importedAsset: string;
  /** Whether its roles are found by its bones' names */
  findRoles: boolean;
};

/** The imports a new rig can be for: a skin, and no rig yet */
const getRiglessImports = (sources: AnimationCreateFormSources) =>
  sources.getImports().filter((asset) => asset.bones.length && !asset.rigId);

const toOption = (asset: AnimationCreateImport) => ({
  value: asset.id,
  label: asset.name === asset.id ? asset.id : `${asset.name} (${asset.id})`,
});

/** The app's folder for an import's JSON, when no import is given a folder */
const IMPORTS_FOLDER = 'src/app/importedAssets/';

/**
 * The Create dialog's form of a `*.rig.json`.
 * @param sources the development data's imports
 */
export const createRigCreateForm = (
  sources: AnimationCreateFormSources
): CreateFileFormDef<RigCreateValues> => ({
  type: 'rig',
  label: 'Rig',
  group: 'ANIMATION',
  icon: 'bone',
  idSpace: 'rig',
  suffix: '.rig.json',
  schema: 'rig',
  fields: [
    {
      key: 'importedAsset',
      kind: 'select',
      label: 'Import',
      hint: 'An animated import without a rig (one rig an import); the rig goes beside it',
      options: () => getRiglessImports(sources).map(toOption),
      required: true,
      validate: (value) => {
        const asset = sources.getImports().find(({ id }) => id === value);
        if (!asset) return null;
        if (asset.rigId) return `“${asset.id}” has a rig: ${asset.rigId}`;
        return asset.bones.length ? null : `“${asset.id}” has no skin`;
      },
    },
    {
      key: 'findRoles',
      kind: 'toggle',
      label: 'Find its roles by its bones’ names',
      hint: 'UAL, MPFB, Mixamo and Blender names (.L, _l); check them on the Skeleton tab',
      default: true,
    },
  ],
  defaultFolder: (ctx) =>
    getRiglessImports(sources)[0]?.folder || (ctx.sceneFolder ?? IMPORTS_FOLDER),
  suggestedFolders: () => [
    ...new Set(getRiglessImports(sources).flatMap(({ folder }) => (folder ? [folder] : []))),
  ],
  toFiles: (values, ctx) => {
    const asset = sources.getImports().find(({ id }) => id === values.importedAsset);
    const roles = values.findRoles && asset ? guessBoneRoles(asset.bones) : {};
    return [
      {
        path: `${ctx.folder}${ctx.id}.rig.json`,
        json: { id: ctx.id, importedAsset: values.importedAsset, roles },
      },
    ];
  },
});
