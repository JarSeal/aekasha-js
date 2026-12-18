import { loadDebugModuleAsync } from '../kernel/config/DebugModules';
import type { BuiltInIconName } from '../ui/core/icons/SvgIcon';
import { lerror, lwarn } from '../utils/Logger';
import type { DevIndexRow } from './DevFilesProtocol';
import { updateCreateTool } from './OnScreenTools';

// p842 D1-D3
/**
 * Create forms: each asset or entity type the debugger can create a JSON of registers a
 * {@link CreateFormDef} (the kernel's from its debug install, a feature's from its `onDebug` hook,
 * an app's from its own debug module), and {@link openCreateDialog} opens the Create dialog made
 * from it. The registry is kept here, not in the dialog's module (`create/_dbg__CreateDialog.ts`),
 * so a form registered before the dialog loads counts.
 */

/** The Plus menu's group a create form is listed under, in this order. */
export type CreateFormGroup =
  | 'SCENE'
  | 'RENDERING'
  | 'TEXTURES_AND_MATERIALS'
  | 'GEOMETRY_AND_MESHES'
  | 'TEXT'
  | 'WORLD'
  | 'PHYSICS'
  /** Rigs, clip sets and animation graphs */
  | 'ANIMATION'
  /** An app's own types */
  | 'APP';

/** A Create dialog's values: each {@link CreateField}'s by its `key`, in one flat object. */
export type CreateValues = Record<string, unknown>;

/**
 * A {@link CreateField}'s control, and the type of its value:
 * - `text`: a text field, a `string`;
 * - `number`: a number field, a `number` (`min`, `max`, `step`);
 * - `select`: a select of `options`, the option's `string` value;
 * - `multiSelect`: a combobox of `options` taking several, their values in order (`string[]`);
 * - `toggle`: a checkbox, a `boolean`;
 * - `vector3`: a vector field, `{ x, y, z }`;
 * - `color`: a colour field, a `'#rrggbb'` string;
 * - `ref`: an id picker over the dev index's rows of the `ref` type(s), an id (`''` for none);
 * - `refList`: the same, several ids in order (`string[]`);
 * - `file`: a picker of the files with one of `extensions` in the dialog's folder and its `source/`
 *   folder, a repo-relative path (`''` for none);
 * - `variant`: a choice of `options` (a segmented control up to four, else a select), its value
 *   the choice's `string`, the choice's own fields (`variants[choice]`) shown under it;
 * - `records`: a list of items, each a group of `itemFields` with a Remove button, then an Add
 *   button (`min` and `max` items), its value one {@link CreateValues} per item (`CreateValues[]`).
 */
export type CreateFieldKind =
  | 'text'
  | 'number'
  | 'select'
  | 'multiSelect'
  | 'toggle'
  | 'vector3'
  | 'color'
  | 'ref'
  | 'refList'
  | 'file'
  | 'variant'
  | 'records';

/** A `select`'s or a `variant`'s choice. */
export type CreateFieldOption = {
  /** The value written (a JSON enum's value: `'PERSPECTIVE'`) */
  value: string;
  /** What the control shows */
  label: string;
};

/**
 * One field of a create form: plain data and functions, no DOM, so a test can run a form's
 * `toFiles` without a page. The dialog makes the kit field for it.
 */
export type CreateField = {
  /** Its value's key in the dialog's {@link CreateValues}; two variants' fields may share one
   * (`near` in both camera types), and then share the value */
  key: string;
  /** Where the server's schema issues for it point in the JSON (`camProps.fov`): an issue at this
   * path or under it is shown on the field (default: `key`) */
  jsonPath?: string;
  /** Its control and the type of its value */
  kind: CreateFieldKind;
  /** Its label */
  label: string;
  /** A line of help under it */
  hint?: string;
  /** Checked on Create: an empty text, `''` id or empty list is an error */
  required?: boolean;
  /** Its first value (default by kind: `''`, `min` or 0, the first option, false, the origin,
   * white, `[]` for a list, `min` items of the `itemFields`' defaults for `records`); a preset's
   * value wins */
  default?: unknown;
  /** A `select`'s, a `multiSelect`'s or a `variant`'s choices (a `variant` without them lists its
   * `variants`' keys), or a getter read when the dialog opens and on every open of the list (a
   * registry that grows: the registered generators) */
  options?: readonly CreateFieldOption[] | (() => readonly CreateFieldOption[]);
  /** A `select` takes a typed value no option has too (a combobox): an id registered by code that
   * hasn't run yet */
  allowCustom?: boolean;
  /** A `text` field is a text area of a few lines (a JSON object's params) */
  multiline?: boolean;
  /** A `number`'s lowest value; a `records`' fewest items (default 0) */
  min?: number;
  /** A `number`'s highest value; a `records`' most items (default none) */
  max?: number;
  /** A `number`'s step */
  step?: number;
  /** A `records`' fields of each item, their keys the item's: an item's `shownWhen` and
   * `validate` get its own values. Not `records` or `variant` themselves. */
  itemFields?: readonly CreateField[];
  /** A `records`' name of one item (`'Item'`: "Item 1", "Add item"; default the label) */
  itemLabel?: string;
  /** A `ref`'s or `refList`'s dev index type(s) (`texture`, or `['texture', 'textureArray']`) */
  ref?: string | readonly string[];
  /** A `ref`'s or `refList`'s picker offers the source-only textures too (a texture array's
   * layers, an atlas cell's sources), which a scene or a material can't name */
  includeSourceOnly?: boolean;
  /** A `file`'s extensions, with the dot (`['.png', '.jpg']`) */
  extensions?: readonly string[];
  /** A `variant`'s fields per choice, shown while it's chosen */
  variants?: Readonly<Record<string, readonly CreateField[]>>;
  /** Shows the field only while it returns true (read on every change) */
  shownWhen?: (values: CreateValues) => boolean;
  /** Its own check on Create: the error, or null */
  validate?: (value: unknown, values: CreateValues) => string | null;
};

/** What a create form's functions know: the scene, the dev index, and once chosen the id and the
 * folder. */
export type CreateContext = {
  /** The current scene's id, null before the first scene */
  sceneId: string | null;
  /** The current scene JSON's folder (repo-relative, `/`-terminated), null when it has no file
   * (a scene made in code) */
  sceneFolder: string | null;
  /** The dev index: a row per gathered file's id (the development data's) */
  index: readonly DevIndexRow[];
  /** The folder chosen (repo-relative, `/`-terminated), `''` before one is */
  folder: string;
  /** The id typed, `''` before one is */
  id: string;
  // p846 D4
  /** Where a new object placed in the scene goes: the debug camera's orbit target (where it last
   * looked, kept while it's off), null when the scene has none saved */
  viewTarget?: { x: number; y: number; z: number } | null;
};

// p846 D4
/** The entry "Add to scene" appends for a file form's `sceneEntry`: the list and the entry, its
 * `id` unique in the list */
export type CreateSceneEntry = {
  list: string;
  entry: Record<string, unknown> & { id: string };
};

/**
 * One file a create form writes: a JSON value (validated against its gathered schema by the dev
 * server), or a code file from one of the dev server's templates (`writeDevFiles`' template write).
 * The dialog writes each with `expectedHash: null`: none may exist.
 */
export type CreateWrite =
  | {
      /** Repo-relative, `/`-separated */
      path: string;
      /** The file's JSON value, without `$schema` (the dialog adds the form's `schema`) */
      json: unknown;
    }
  | {
      /** Repo-relative, `/`-separated, with the template's suffix (`.tsl.ts`) */
      path: string;
      /** The template's id (`postFx`) */
      template: string;
      /** Its placeholders' values, each an identifier */
      vars: Record<string, string>;
    };

// p843 D3
/**
 * An id "Add to scene" appends to one of the scene JSON's lists besides the new one: an asset the
 * new file names that the scene must list too (a mesh's geometry and material).
 */
export type CreateSceneRef = {
  /** The scene JSON's list (`'geometries'`) */
  list: string;
  /** The id; `''` adds nothing */
  id: string;
};

/**
 * What every create form has: its type, its name and place in the menus, and its fields. A form
 * writes a new file ({@link CreateFileFormDef}) or an entry of the current scene's JSON
 * ({@link CreateSceneEntryFormDef}).
 */
export type CreateFormBase = {
  /** Unique among the forms: registering it again replaces the form (`'camera'`) */
  type: string;
  /** The type's name for people (`'Camera'`) */
  label: string;
  /** The Plus menu's group (an app's own types: `'APP'`) */
  group: CreateFormGroup;
  /** The Plus menu's icon */
  icon?: BuiltInIconName;
  /** The drawer tabs whose Create button offers it */
  tabIds?: readonly string[];
  /** The type's fields, in order, after the id (and a file's folder) */
  fields: readonly CreateField[];
};

/**
 * A create form of a new asset JSON (and its code files): the id, the folder, its fields and "Add
 * to scene".
 * @template V the dialog's values, as the form's `toFiles` reads them
 */
export type CreateFileFormDef<V extends CreateValues = CreateValues> = CreateFormBase & {
  /** A file form (the default) */
  kind?: 'FILE';
  /** The dev index type(s) its id must not collide with (`['texture', 'textureArray',
   * 'textureAtlas']`: one id space) */
  idSpace: string | readonly string[];
  /** Its JSON's suffix (`'.camera.json'`): the file is `<folder><id><suffix>` */
  suffix: string;
  /** Its JSON Schema's name in `.schemas/` (`'skyBox'` for `skyBox.schema.json`): the dialog
   * writes the `$schema` relative to the file. None: no `$schema`. */
  schema?: string;
  /** The folder field's first value (repo-relative, `/`-terminated: the scene's folder, the app's
   * type folder) */
  defaultFolder(ctx: CreateContext): string;
  /** More folders the folder field suggests after the default one and the scene's
   * (`src/toolkit/skyboxes/<id>/` where the toolkit wants a folder per asset) */
  suggestedFolders?(ctx: CreateContext): string[];
  /** The writes, the JSON first (its path `<ctx.folder><ctx.id><suffix>`), then any template
   * file. Pure: called on every change for the dialog's "Will create" list, and by the forms'
   * test. */
  toFiles(values: V, ctx: CreateContext): CreateWrite[];
  /** The scene JSON's list "Add to scene" appends the new id to (`'cameras'`) */
  sceneList?: string;
  /** With `sceneList`: the other ids "Add to scene" appends, each to its list unless the list
   * has it already (a mesh's geometry and material, which the scene must list too). Pure, as
   * `toFiles`. */
  sceneRefs?(values: V, ctx: CreateContext): CreateSceneRef[];
  // p846 D4
  /** In place of `sceneList`, for an asset a scene places as an entry, not by id (a character:
   * `characters`' `{ id, character, position }`): the entry "Add to scene" appends (the list made
   * when missing), its `id` not taken in the list. `sceneRefs` are appended with it. Pure, as
   * `toFiles`. */
  sceneEntry?(values: V, ctx: CreateContext): CreateSceneEntry;
  // p844 D1, D2
  /** The folder is `defaultFolder` with the id typed, shown read only (a scene's
   * `src/app/scenes/<id>/`, which the layout rules and its `sceneFile` fix) */
  isFolderFixed?: boolean;
  /** The file "Create and open" opens: the JSON (the default), or the code file of the first
   * template write (a scene's file) */
  openInEditor?: 'JSON' | 'CODE';
  /** The scene the page loads after the gather's reload: an id (a new scene's, to start it), or
   * null for the scene it was on (also the default without it). Pure, as `toFiles`. */
  reloadSceneId?(values: V, ctx: CreateContext): string | null;
};

// p845 D6
/**
 * A create form of an entry in the current scene JSON's list (a physics body without a mesh, a
 * joint): the id and its fields, the entry appended to `entryList` in one write of the scene JSON
 * (against the file as read), and the reload back to the scene. Its fields' `jsonPath`s are
 * relative to the entry (`colliders.0.hx`). The scene needs a JSON file.
 * @template V the dialog's values, as the form's `toEntry` reads them
 */
export type CreateSceneEntryFormDef<V extends CreateValues = CreateValues> = CreateFormBase & {
  /** A scene entry form */
  kind: 'SCENE_ENTRY';
  /** The scene JSON's list the entry is appended to (`'physicsBodies'`); made when missing */
  entryList: string;
  /** The entry, its id included where the list keeps it (`ctx.id`). Pure: called on every change
   * and by the forms' test. */
  toEntry(values: V, ctx: CreateContext): Record<string, unknown>;
  /** The ids the new one can't have besides the list's entries' own `id`s (an app id another
   * entity of the scene has), from the scene as the development data has it (its lists resolved,
   * its latest save entry applied). Pure. */
  takenIds?(scene: Record<string, unknown>): readonly string[];
};

/**
 * A create form: what the Create dialog, the Plus menu and the tabs' Create buttons are made from.
 * A new file ({@link CreateFileFormDef}, the default) or an entry of the scene JSON
 * ({@link CreateSceneEntryFormDef}, `kind: 'SCENE_ENTRY'`).
 * @template V the dialog's values, as the form's `toFiles` or `toEntry` reads them
 */
export type CreateFormDef<V extends CreateValues = CreateValues> =
  | CreateFileFormDef<V>
  | CreateSceneEntryFormDef<V>;

const createForms = new Map<string, CreateFormDef>();

/**
 * Registers a create form: the Plus menu lists it, the tabs it names get a Create button for it,
 * and {@link openCreateDialog} opens its dialog. Works at any time, also before the debugger loads
 * (register from a debug module or a feature's `onDebug` hook); a no-op in a production build.
 * @template V the dialog's values, as the form's `toFiles` or `toEntry` reads them
 * @returns a function that removes the form
 * @example
 * ```ts
 * import { registerCreateForm } from 'aekasha/debug';
 *
 * registerCreateForm<{ speed: number }>({
 *   type: 'myGame.platform',
 *   label: 'Platform',
 *   group: 'APP',
 *   idSpace: 'mesh',
 *   suffix: '.mesh.json',
 *   schema: 'mesh',
 *   fields: [{ key: 'speed', kind: 'number', label: 'Speed', default: 1, min: 0 }],
 *   defaultFolder: (ctx) => ctx.sceneFolder ?? 'src/app/meshes/',
 *   toFiles: (values, ctx) => [
 *     {
 *       path: `${ctx.folder}${ctx.id}.mesh.json`,
 *       json: { id: ctx.id, geo: 'platformBox', mat: 'platformMetal', userData: values },
 *     },
 *   ],
 *   sceneList: 'meshes',
 * });
 * ```
 */
export const registerCreateForm = <V extends CreateValues>(def: CreateFormDef<V>): (() => void) => {
  // Folds the map out of a production build
  if (!__AEK_DEBUG__) return () => undefined;
  // The values are the dialog's: `toFiles` or `toEntry` reads them as `V`
  const stored = def as unknown as CreateFormDef;
  createForms.set(def.type, stored);
  // The Plus tool: off while no form is registered
  updateCreateTool();
  return () => {
    if (createForms.get(def.type) !== stored) return;
    createForms.delete(def.type);
    updateCreateTool();
  };
};

/**
 * The registered create forms, in registration order. The dialog's and the Plus menu's.
 * @internal
 */
export const _getCreateForms = (): CreateFormDef[] => [...createForms.values()];

/**
 * A registered create form by its type, or undefined.
 * @internal
 */
export const _getCreateForm = (type: string): CreateFormDef | undefined => createForms.get(type);

type CreateDialogModule = typeof import('./create/_dbg__CreateDialog');
let createDialogModule: Promise<CreateDialogModule | null> | null = null;

/** Loads the dialog once; null outside the debug env */
const loadCreateDialog = () => {
  createDialogModule ??= loadDebugModuleAsync(
    () => import('./create/_dbg__CreateDialog'),
    false,
    'Create dialog'
  ).then(
    (ref) => ref?.current ?? null,
    (err: unknown) => {
      createDialogModule = null;
      throw err;
    }
  );
  return createDialogModule;
};

/**
 * Opens the Create dialog of a registered form (debug env only): the id, the folder, the form's
 * fields and "Add to scene", then Create (or Create and open, in the editor) writes its files
 * through the dev file server, and the page reloads after the gather. A scene entry form's dialog
 * has no folder: Create appends the entry to the current scene JSON's list. One dialog at a time: with
 * one open, it's brought back, and asked whether to drop its values when another type or a preset
 * is asked for. An unknown type is a warning.
 * @param type the form's `type`
 * @param preset values filled in at the start, over the fields' defaults (a tab's own: the sky box
 *   tab's current preset); `id` and `folder` fill those fields
 * @example
 * ```ts
 * import { openCreateDialog } from 'aekasha/debug';
 *
 * openCreateDialog('camera', { id: 'overviewCamera', type: 'ORTHOGRAPHIC' });
 * ```
 */
export const openCreateDialog = (type: string, preset?: CreateValues): void =>
  _openCreateDialogWith(type, preset ? { preset } : {});

// p843 D8
/**
 * A create, as its opener hears it: the new id and the files written (repo-relative, the JSON
 * first, a scene JSON "Add to scene" changed last; a scene entry form's, the scene JSON).
 * @internal
 */
export type CreateDialogResult = { id: string; paths: string[] };

/**
 * What `_openCreateDialogWith` opens the dialog with.
 * @internal
 */
export type CreateDialogOpts = {
  /** Values filled in at the start, as `openCreateDialog`'s `preset` */
  preset?: CreateValues;
  /** Called once the files are written, before the gather's reload (the toast shown, the editor
   * asked for "Create and open"); a throw is logged */
  onCreated?: (result: CreateDialogResult) => void;
};

/**
 * `openCreateDialog` with a listener of its create: the material editor's "New material" card
 * saves the new id as its selection, so the reload shows it.
 * @internal
 */
export const _openCreateDialogWith = (type: string, opts: CreateDialogOpts): void => {
  if (!__AEK_DEBUG__) return;
  const def = createForms.get(type);
  if (!def) {
    lwarn(`openCreateDialog: no create form "${type}" is registered`);
    return;
  }
  loadCreateDialog().then(
    (module) => module?._openCreateDialog(def, opts),
    (err: unknown) => lerror('The Create dialog failed to load', err)
  );
};

// p844 D3
/** What {@link openAddToSceneDialog} opens. */
export type AddToSceneDialogOpts = {
  /** The scene whose JSON it edits (default: the current scene) */
  sceneId?: string;
  /** Its lists to show (`['textures', 'textureSets']`; default: every list that takes ids) */
  lists?: readonly string[];
};

type AddToSceneDialogModule = typeof import('./create/_dbg__AddToSceneDialog');
let addToSceneModule: Promise<AddToSceneDialogModule | null> | null = null;

/** Loads the dialog once; null outside the debug env */
const loadAddToSceneDialog = () => {
  addToSceneModule ??= loadDebugModuleAsync(
    () => import('./create/_dbg__AddToSceneDialog'),
    false,
    'Add to scene dialog'
  ).then(
    (ref) => ref?.current ?? null,
    (err: unknown) => {
      addToSceneModule = null;
      throw err;
    }
  );
  return addToSceneModule;
};

/**
 * Opens the "Add to scene" dialog (debug env only): a scene JSON's lists of ids, each an id picker
 * over the dev index starting with the ids the JSON has, its inline entries named read only. Save
 * writes the JSON with the lists changed (ids added or removed) through the dev file server,
 * against the file as it was read, and the page reloads after the gather. A scene without a JSON
 * file (made in code) is a toast.
 * @example
 * ```ts
 * import { openAddToSceneDialog } from 'aekasha/debug';
 *
 * openAddToSceneDialog({ lists: ['textures', 'textureSets'] });
 * ```
 */
export const openAddToSceneDialog = (opts: AddToSceneDialogOpts = {}): void => {
  if (!__AEK_DEBUG__) return;
  loadAddToSceneDialog().then(
    (module) => module?._openAddToSceneDialog(opts),
    (err: unknown) => lerror('The Add to scene dialog failed to load', err)
  );
};
