// The PostFX pass's create form (p842 D10): its JSON and its TS file from the dev file server's
// `postFx` template (`<id>.tsl.ts` beside it), the template's `intensity` param with a slider in
// the PostFX tab. Pure (types and the dialog's path helper): the forms' test (`devTools/gather/createForms.test.ts`)
// runs it against the PostFX schema and the template check. `_dbg__PostFX.ts` registers it with
// the PostFX tab's id.
import type { CreateFormDef } from '../../../debug/CreateForms';
import { getTslFilePath, TEMPLATE_VAR_PATTERN } from '../../../debug/create/_dbg__CreateFiles';

/** The PostFX form's values */
type PostFxCreateValues = { enabled: boolean };

/** The Create dialog's form of a `*.postFx.json` and its `<id>.tsl.ts`. */
export const postFxCreateForm: CreateFormDef<PostFxCreateValues> = {
  type: 'postFx',
  label: 'PostFX pass',
  group: 'RENDERING',
  icon: 'postFx',
  idSpace: 'postFx',
  suffix: '.postFx.json',
  schema: 'postFx',
  fields: [
    {
      key: 'enabled',
      jsonPath: 'enabled',
      kind: 'toggle',
      label: 'Enabled',
      hint: 'Part of the scene’s chain (the TS file scales the colour by its intensity)',
      default: true,
    },
  ],
  defaultFolder: (ctx) => ctx.sceneFolder ?? 'src/app/postFx/',
  suggestedFolders: () => ['src/app/postFx/'],
  toFiles: (values, ctx) => {
    if (!TEMPLATE_VAR_PATTERN.test(ctx.id)) {
      throw new Error('a PostFX pass’s id has letters, digits and `_` only (no `-`)');
    }
    const tslPath = `${ctx.folder}${ctx.id}.tsl.ts`;
    return [
      {
        path: `${ctx.folder}${ctx.id}.postFx.json`,
        json: {
          id: ctx.id,
          tslFile: getTslFilePath(tslPath),
          enabled: values.enabled,
          params: { intensity: 1 },
          paramsMeta: { intensity: { label: 'Intensity', min: 0, max: 2, step: 0.01 } },
        },
      },
      { path: tslPath, template: 'postFx', vars: { TemplateId: ctx.id } },
    ];
  },
  sceneList: 'postFx',
};
