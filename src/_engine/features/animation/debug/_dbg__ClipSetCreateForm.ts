// p387 N9
/**
 * The clip set's create form (`*.clipSet.json`): its name, the import its bare clip names are in
 * (optional: without one, the instance's own), and a starter: empty, every clip of the import (a
 * slot each, named by the clip in camel case) or a copy of a set. "Add to scene" lists it in the
 * scene's `clipSets` (the gather appends its imports). The scene's folder by default,
 * `src/app/animations/` and the toolkit's `animations/<id>/` suggested. Pure: the forms' test
 * (`devTools/gather/createForms.test.ts`) runs it against the clip set schema with sources of its
 * own. `_dbg__AnimationDebug.ts` registers it with the development data's.
 */
import type { CreateFileFormDef } from '../../../debug/CreateForms';
import { copyAnimationJson, type AnimationCreateFormSources } from './_dbg__AnimationCreateSources';

type ClipSetCreateValues = {
  name: string;
  /** `''` for none: the instance's own clips */
  importId: string;
  starter: 'EMPTY' | 'EVERY_CLIP' | 'COPY';
  copyOf: string;
};

/** The app's folder for the animation data several scenes name */
export const APP_ANIMATIONS_FOLDER = 'src/app/animations/';

/**
 * A clip's name as a slot's (`Walk_Fwd_Loop` → `walkFwdLoop`), `clip` before one that wouldn't
 * start with a letter (`1H_Idle` → `clip1HIdle`), `clip` for a name of no letter or digit.
 */
export const toSlotName = (name: string | undefined) => {
  const words = (name ?? '').split(/[^A-Za-z0-9]+/).filter(Boolean);
  const slot = words
    .map((word, i) =>
      i ? word[0].toUpperCase() + word.slice(1) : word[0].toLowerCase() + word.slice(1)
    )
    .join('');
  if (!slot) return 'clip';
  return /^[A-Za-z]/.test(slot) ? slot : `clip${slot[0].toUpperCase()}${slot.slice(1)}`;
};

/** A slot per clip, its name the clip's in camel case, a number after a name given twice */
const getEveryClipSlots = (clips: readonly string[]) => {
  const slots: Record<string, string> = {};
  for (const clip of clips) {
    const base = toSlotName(clip);
    let slot = base;
    for (let n = 2; slot in slots; n++) slot = `${base}${n}`;
    slots[slot] = clip;
  }
  return slots;
};

/**
 * The Create dialog's form of a `*.clipSet.json`.
 * @param sources the development data's imports and clip sets
 */
export const createClipSetCreateForm = (
  sources: AnimationCreateFormSources
): CreateFileFormDef<ClipSetCreateValues> => ({
  type: 'clipSet',
  label: 'Clip set',
  group: 'ANIMATION',
  icon: 'cameraReels',
  idSpace: 'clipSet',
  suffix: '.clipSet.json',
  schema: 'clipSet',
  fields: [
    { key: 'name', kind: 'text', label: 'Name', hint: 'Shown in the debugger', default: '' },
    {
      key: 'importId',
      kind: 'select',
      label: 'Clips of',
      hint: 'The import its clips named by a bare name are in (a clip library)',
      options: () => [
        { value: '', label: 'None: the instance’s own clips' },
        ...sources
          .getImports()
          .filter(({ clips }) => clips.length)
          .map(({ id, name, clips }) => ({
            value: id,
            label: `${name === id ? id : `${name} (${id})`} · ${clips.length} clips`,
          })),
      ],
      default: '',
      shownWhen: (values) => values.starter !== 'COPY',
    },
    {
      key: 'starter',
      kind: 'variant',
      label: 'Start from',
      options: [
        { value: 'EMPTY', label: 'Empty' },
        { value: 'EVERY_CLIP', label: 'Every clip' },
        { value: 'COPY', label: 'Copy of a set' },
      ],
      default: 'EMPTY',
      validate: (value, values) =>
        value === 'EVERY_CLIP' && !values.importId
          ? 'Every clip of an import: pick the import in “Clips of”'
          : null,
      variants: {
        EMPTY: [],
        EVERY_CLIP: [],
        COPY: [
          {
            key: 'copyOf',
            jsonPath: 'clips',
            kind: 'select',
            label: 'Set',
            hint: 'Its import and slots, with their clips’ metadata',
            options: () =>
              Object.keys(sources.getClipSets()).map((id) => ({ value: id, label: id })),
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
    const head = { id: ctx.id, ...(name ? { name } : {}) };
    let body: Record<string, unknown>;
    if (values.starter === 'COPY') {
      body = copyAnimationJson(sources.getClipSets()[values.copyOf]);
      if (!body.clips) body.clips = {};
    } else {
      const clips = sources.getImports().find(({ id }) => id === values.importId)?.clips ?? [];
      body = {
        ...(values.importId ? { importId: values.importId } : {}),
        clips: values.starter === 'EVERY_CLIP' ? getEveryClipSlots(clips) : {},
      };
    }
    return [{ path: `${ctx.folder}${ctx.id}.clipSet.json`, json: { ...head, ...body } }];
  },
  sceneList: 'clipSets',
});
