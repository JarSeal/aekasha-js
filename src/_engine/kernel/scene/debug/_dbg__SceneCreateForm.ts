// The scene's create form (p844 D1): a scene's folder, `src/app/scenes/<id>/`, its JSON with only
// what a scene needs to load (its id, `sceneFile`, name and description) and the starter's
// entries, and its scene file from the dev file server's `sceneFile` template. The starters: empty,
// a basic stage (inline: a camera, an ambient and a shadow-casting directional light, a 20 m
// ground), or a copy of another scene's lists of ids (the dev index's `sceneLists`; never its
// inline entries or save entries). "Create and open" opens the scene file, and the reload starts
// the new scene unless its toggle is off. Pure (types and the dialog's path helpers): the forms'
// test (`devTools/gather/createForms.test.ts`) runs it against the scene schema, the layout rules
// and the template check. `_dbg__DebugTools.ts` registers it.
import type { CreateContext, CreateFileFormDef } from '../../../debug/CreateForms';
import { getTslFilePath, TEMPLATE_VAR_PATTERN } from '../../../debug/create/_dbg__CreateFiles';

/** The scene form's values */
type SceneCreateValues = {
  name: string;
  description: string;
  starter: 'EMPTY' | 'BASIC' | 'COPY_OF';
  copyOf: string;
  openAfterReload: boolean;
};

/** Where the scenes' folders are */
const SCENES_FOLDER = 'src/app/scenes/';

/** The basic starter's inline entries, their ids the scene's own (a later save that moves one
 * into a file of its own needs an id no other file has) */
const getBasicStarter = (id: string) => ({
  cameras: [
    {
      camProps: {
        type: 'PERSPECTIVE',
        active: true,
        fov: 50,
        near: 0.1,
        far: 500,
        position: { x: 0, y: 3, z: 8 },
        lookAtPoint: { x: 0, y: 0, z: 0 },
      },
      entityOpts: { appId: `${id}Camera`, debugData: { name: 'Camera' } },
    },
  ],
  lights: [
    {
      lightProps: { type: 'AMBIENT', color: '#ffffff', intensity: 0.5 },
      entityOpts: { appId: `${id}Ambient`, debugData: { name: 'Ambient light' } },
    },
    {
      lightProps: {
        type: 'DIRECTIONAL',
        color: '#ffffff',
        intensity: 2.5,
        position: { x: 8, y: 12, z: 6 },
        targetPos: { x: 0, y: 0, z: 0 },
        castShadow: true,
        // Around the ground
        shadowCameraNearFar: [1, 40],
        shadowCameraFrustum: [-12, 12, 12, -12],
      },
      entityOpts: { appId: `${id}Sun`, debugData: { name: 'Sun' } },
    },
  ],
  meshes: [
    {
      props: {
        appId: `${id}Ground`,
        geo: { type: 'BOX', params: { width: 20, height: 0.1, depth: 20 } },
        mat: { id: `${id}GroundMaterial`, type: 'LAMBERT', params: { color: '#7d8c6a' } },
        // Its top at y = 0
        position: { x: 0, y: -0.05, z: 0 },
        receiveShadow: true,
      },
      entityOpts: { debugData: { name: 'Ground' } },
    },
  ],
});

/** The copied scene's lists of ids, as the dev index has them (none for an id it hasn't) */
const getCopiedLists = (sceneId: string, ctx: CreateContext) =>
  ctx.index.find((row) => row.type === 'scene' && row.id === sceneId)?.sceneLists ?? {};

/** The Create dialog's form of a `*.scene.json` and its scene file. */
export const sceneCreateForm: CreateFileFormDef<SceneCreateValues> = {
  type: 'scene',
  label: 'Scene',
  group: 'SCENE',
  icon: 'easel',
  idSpace: 'scene',
  suffix: '.scene.json',
  schema: 'scene',
  fields: [
    {
      key: 'name',
      kind: 'text',
      label: 'Name',
      hint: 'What the scene lists show (without one, the id)',
    },
    { key: 'description', kind: 'text', label: 'Description', multiline: true },
    {
      key: 'starter',
      kind: 'variant',
      label: 'Start with',
      hint: 'More is added with "Add to scene", the debugger’s tabs, or in the JSON',
      options: [
        { value: 'EMPTY', label: 'Empty' },
        { value: 'BASIC', label: 'Basic' },
        { value: 'COPY_OF', label: 'Copy of' },
      ],
      variants: {
        EMPTY: [],
        BASIC: [],
        COPY_OF: [
          {
            key: 'copyOf',
            kind: 'ref',
            ref: 'scene',
            label: 'Scene',
            required: true,
            hint: 'Its lists of ids, not its inline entries, save data or code. The assets in its folder are then two scenes’: move them to their type’s folder.',
          },
        ],
      },
    },
    {
      key: 'openAfterReload',
      kind: 'toggle',
      label: 'Open the new scene after the reload',
      default: true,
    },
  ],
  isFolderFixed: true,
  defaultFolder: (ctx) => (ctx.id ? `${SCENES_FOLDER}${ctx.id}/` : SCENES_FOLDER),
  toFiles: (values, ctx) => {
    if (!TEMPLATE_VAR_PATTERN.test(ctx.id)) {
      throw new Error('a scene’s id has letters, digits and `_` only (no `-`): it names its code');
    }
    const codePath = `${ctx.folder}${ctx.id}.ts`;
    const starter =
      values.starter === 'BASIC'
        ? getBasicStarter(ctx.id)
        : values.starter === 'COPY_OF'
          ? getCopiedLists(values.copyOf, ctx)
          : {};
    return [
      {
        path: `${ctx.folder}${ctx.id}.scene.json`,
        json: {
          id: ctx.id,
          // Relative to src/app/, as the app's scenes write it
          sceneFile: `./${getTslFilePath(codePath)}`,
          ...(values.name.trim() ? { name: values.name.trim() } : {}),
          ...(values.description.trim() ? { description: values.description.trim() } : {}),
          ...starter,
        },
      },
      { path: codePath, template: 'sceneFile', vars: { TemplateId: ctx.id } },
    ];
  },
  openInEditor: 'CODE',
  reloadSceneId: (values, ctx) => (values.openAfterReload ? ctx.id : null),
};
