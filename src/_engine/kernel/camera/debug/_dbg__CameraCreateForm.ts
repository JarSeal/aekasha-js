// The camera's create form (p842 D10): a perspective or orthographic camera, its clipping planes,
// where it is and what it looks at, its id written as `entityOpts.appId` as the app's cameras
// have it. Pure and types only: the forms' test (`devTools/gather/createForms.test.ts`) runs it
// against the camera schema. `_dbg__CameraGUI.ts` registers it with the Cameras tab's id.
import type { CreateField, CreateFormDef } from '../../../debug/CreateForms';

type Vec3 = { x: number; y: number; z: number };

/** The camera form's values */
type CameraCreateValues = {
  type: 'PERSPECTIVE' | 'ORTHOGRAPHIC';
  fov: number;
  frustumSize: number;
  near: number;
  far: number;
  position: Vec3;
  lookAt: Vec3;
};

/** The clipping planes, each camera type's own fields on the shared values */
const getClipFields = (): CreateField[] => [
  {
    key: 'near',
    jsonPath: 'camProps.near',
    kind: 'number',
    label: 'Near',
    default: 0.1,
    min: 0.001,
    step: 0.01,
  },
  {
    key: 'far',
    jsonPath: 'camProps.far',
    kind: 'number',
    label: 'Far',
    default: 2000,
    min: 0.001,
    step: 1,
    validate: (value, values) =>
      Number(value) > Number(values.near) ? null : 'The far plane must be past the near one',
  },
];

/** The Create dialog's form of a `*.camera.json`. */
export const cameraCreateForm: CreateFormDef<CameraCreateValues> = {
  type: 'camera',
  label: 'Camera',
  group: 'SCENE',
  icon: 'camera',
  idSpace: 'camera',
  suffix: '.camera.json',
  schema: 'camera',
  fields: [
    {
      key: 'type',
      jsonPath: 'camProps.type',
      kind: 'variant',
      label: 'Type',
      options: [
        { value: 'PERSPECTIVE', label: 'Perspective' },
        { value: 'ORTHOGRAPHIC', label: 'Orthographic' },
      ],
      variants: {
        PERSPECTIVE: [
          {
            key: 'fov',
            jsonPath: 'camProps.fov',
            kind: 'number',
            label: 'FOV (°)',
            hint: 'The vertical field of view',
            default: 45,
            min: 1,
            max: 179,
            step: 1,
          },
          ...getClipFields(),
        ],
        ORTHOGRAPHIC: [
          {
            key: 'frustumSize',
            jsonPath: 'camProps.frustumSize',
            kind: 'number',
            label: 'Frustum size',
            hint: 'The view’s height in world units (its width follows the aspect)',
            default: 10,
            min: 0.01,
            step: 0.1,
          },
          ...getClipFields(),
        ],
      },
    },
    {
      key: 'position',
      jsonPath: 'camProps.position',
      kind: 'vector3',
      label: 'Position',
      default: { x: 0, y: 5, z: 10 },
    },
    {
      key: 'lookAt',
      jsonPath: 'camProps.lookAtPoint',
      kind: 'vector3',
      label: 'Look at',
      default: { x: 0, y: 0, z: 0 },
    },
  ],
  defaultFolder: (ctx) => ctx.sceneFolder ?? 'src/app/cameras/',
  suggestedFolders: () => ['src/app/cameras/'],
  toFiles: (values, ctx) => [
    {
      path: `${ctx.folder}${ctx.id}.camera.json`,
      json: {
        camProps: {
          type: values.type,
          ...(values.type === 'ORTHOGRAPHIC'
            ? { frustumSize: values.frustumSize }
            : { fov: values.fov }),
          near: values.near,
          far: values.far,
          position: values.position,
          lookAtPoint: values.lookAt,
        },
        entityOpts: { appId: ctx.id },
      },
    },
  ],
  sceneList: 'cameras',
};
