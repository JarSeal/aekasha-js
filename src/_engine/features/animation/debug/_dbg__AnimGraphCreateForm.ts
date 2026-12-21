// p387 N9
/**
 * The animation graph's create form (`*.animGraph.json`): its name and description, and a starter:
 * Minimal (a `speed` Fact and a base layer of one `idle` AnimState on the slot `idle`), Idle and
 * move (`idle`, and `move` a 1D blend over `speed` of the slots `walk` and `run`, a row each way)
 * or a copy of a graph. "Add to scene" lists it in the scene's `animGraphs`. The scene's folder by
 * default, `src/app/animations/` and the toolkit's `animations/<id>/` suggested. Pure: the forms'
 * test (`devTools/gather/createForms.test.ts`) runs each starter against the graph schema and the
 * runtime's compile. `_dbg__AnimationDebug.ts` registers it with the development data's graphs.
 */
import type { CreateFileFormDef } from '../../../debug/CreateForms';
import type { AnimGraphDef } from '../graph/AnimGraphTypes';
import { copyAnimationJson, type AnimationCreateFormSources } from './_dbg__AnimationCreateSources';
import { APP_ANIMATIONS_FOLDER } from './_dbg__ClipSetCreateForm';

type AnimGraphCreateValues = {
  name: string;
  description: string;
  starter: 'MINIMAL' | 'IDLE_AND_MOVE' | 'COPY';
  copyOf: string;
};

/** The speed under which the starter's `move` goes back to `idle` (m/s) */
const MOVE_SPEED = 0.1;

/**
 * A starter graph: Minimal's one AnimState, or Idle and move's two with their rows.
 * @internal
 */
export const getAnimGraphStarter = (starter: 'MINIMAL' | 'IDLE_AND_MOVE'): AnimGraphDef => ({
  facts: { speed: { type: 'NUMBER' } },
  layers: [
    {
      name: 'base',
      entry: 'idle',
      states: [
        { name: 'idle', motion: { slot: 'idle' } },
        ...(starter === 'IDLE_AND_MOVE'
          ? [
              {
                name: 'move',
                motion: {
                  blend1D: {
                    x: 'speed',
                    points: [
                      { slot: 'walk', at: 1.4 },
                      { slot: 'run', at: 4 },
                    ],
                  },
                },
              },
            ]
          : []),
      ],
      transitions:
        starter === 'IDLE_AND_MOVE'
          ? [
              { from: 'idle', to: 'move', when: `speed > ${MOVE_SPEED}`, duration: 0.2 },
              { from: 'move', to: 'idle', when: `speed <= ${MOVE_SPEED}`, duration: 0.25 },
            ]
          : [],
    },
  ],
});

/**
 * The Create dialog's form of a `*.animGraph.json`.
 * @param sources the development data's graphs
 */
export const createAnimGraphCreateForm = (
  sources: AnimationCreateFormSources
): CreateFileFormDef<AnimGraphCreateValues> => ({
  type: 'animGraph',
  label: 'Animation graph',
  group: 'ANIMATION',
  icon: 'personRunning',
  idSpace: 'animGraph',
  suffix: '.animGraph.json',
  schema: 'animGraph',
  fields: [
    { key: 'name', kind: 'text', label: 'Name', hint: 'Shown in the debugger', default: '' },
    { key: 'description', kind: 'text', multiline: true, label: 'Description', default: '' },
    {
      key: 'starter',
      kind: 'variant',
      label: 'Start from',
      options: [
        { value: 'MINIMAL', label: 'Minimal' },
        { value: 'IDLE_AND_MOVE', label: 'Idle and move' },
        { value: 'COPY', label: 'Copy of a graph' },
      ],
      default: 'MINIMAL',
      variants: {
        MINIMAL: [],
        IDLE_AND_MOVE: [],
        COPY: [
          {
            key: 'copyOf',
            jsonPath: 'layers',
            kind: 'select',
            label: 'Graph',
            hint: 'Its Facts, Vars, masks, sync groups, layers and modifiers',
            options: () => Object.keys(sources.getGraphs()).map((id) => ({ value: id, label: id })),
            required: true,
          },
        ],
      },
    },
  ],
  defaultFolder: (ctx) => ctx.sceneFolder ?? APP_ANIMATIONS_FOLDER,
  suggestedFolders: (ctx) => [
    APP_ANIMATIONS_FOLDER,
    ...(ctx.id ? [`src/toolkit/animations/${ctx.id}/`] : []),
  ],
  toFiles: (values, ctx) => {
    const name = values.name.trim();
    const description = values.description.trim();
    const body =
      values.starter === 'COPY'
        ? copyAnimationJson(sources.getGraphs()[values.copyOf])
        : getAnimGraphStarter(values.starter);
    return [
      {
        path: `${ctx.folder}${ctx.id}.animGraph.json`,
        json: {
          id: ctx.id,
          ...(name ? { name } : {}),
          ...(description ? { description } : {}),
          ...body,
        },
      },
    ];
  },
  sceneList: 'animGraphs',
});
