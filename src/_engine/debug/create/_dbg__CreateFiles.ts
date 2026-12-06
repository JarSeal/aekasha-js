// The Create dialog's logic without a page (p842 D2, D3): a form's first values, the id's and the
// folder's checks against the dev index, the writes the dialog sends (`toFiles` with the `$schema`
// and `expectedHash: null`), and which field a schema issue belongs to; a scene entry form's id
// check, entry and issue paths (p845 D6). Imports types only, so the forms' test (`devTools/`)
// runs a form's writes through it as the dialog does.
import type {
  CreateContext,
  CreateField,
  CreateFieldOption,
  CreateFileFormDef,
  CreateFormDef,
  CreateSceneEntryFormDef,
  CreateSceneRef,
  CreateValues,
  CreateWrite,
} from '../CreateForms';
import type { DevFileWrite } from '../DevFiles';
import type { DevIndexRow } from '../DevFilesProtocol';

/** An id's format (D3): a letter, then letters, digits, `_` and `-` */
export const CREATE_ID_PATTERN = /^[A-Za-z][A-Za-z0-9_-]*$/;

/** The roots a created file may go in (a gathered JSON is under `src/app/` or `src/toolkit/`) */
export const CREATE_ROOTS = ['src/app/', 'src/toolkit/'] as const;

const toList = (value: string | readonly string[]) =>
  typeof value === 'string' ? [value] : [...value];

/** A field's choices: its `options` (a getter's now), else a `variant`'s `variants` keys */
export const getFieldOptions = (field: CreateField): readonly CreateFieldOption[] => {
  const { options } = field;
  if (options) return typeof options === 'function' ? options() : options;
  return Object.keys(field.variants ?? {}).map((value) => ({ value, label: value }));
};

/** A `records`' new item: each item field's default, the first of a shared key deciding */
export const getRecordInitialValues = (field: CreateField): CreateValues => {
  const item: CreateValues = {};
  for (const itemField of field.itemFields ?? []) {
    if (itemField.key in item) continue;
    item[itemField.key] = structuredClone(itemField.default ?? getKindDefault(itemField));
  }
  return item;
};

/** A kind's value when the field has no `default` */
const getKindDefault = (field: CreateField): unknown => {
  switch (field.kind) {
    case 'records':
      return Array.from({ length: field.min ?? 0 }, () => getRecordInitialValues(field));
    case 'number':
      return field.min ?? 0;
    case 'select':
    case 'variant':
      return getFieldOptions(field)[0]?.value ?? '';
    case 'toggle':
      return false;
    case 'vector3':
      return { x: 0, y: 0, z: 0 };
    case 'color':
      return '#ffffff';
    case 'refList':
    case 'multiSelect':
      return [];
    default:
      return '';
  }
};

/** Every field, a variant's choices' fields after it, depth first */
export const getAllFields = (fields: readonly CreateField[]): CreateField[] =>
  fields.flatMap((field) => [
    field,
    ...Object.values(field.variants ?? {}).flatMap((choice) => getAllFields(choice)),
  ]);

/** A preset's value of a field: a copy, a `records`' items each over a new item's values (a
 * preset names only what it sets) */
const getPresetValue = (field: CreateField | undefined, value: unknown) =>
  field?.kind === 'records' && Array.isArray(value)
    ? value.map((item: unknown) => ({
        ...getRecordInitialValues(field),
        ...structuredClone(item as CreateValues),
      }))
    : structuredClone(value);

/**
 * A form's first values: each field's default (a copy: the kit's fields write objects in place),
 * the first field of a shared key deciding, then the preset's values over them (`id` and `folder`
 * are the dialog's own, not values; a `records`' items over a new item's values).
 */
export const getCreateInitialValues = (def: CreateFormDef, preset?: CreateValues): CreateValues => {
  const values: CreateValues = {};
  const fields = new Map<string, CreateField>();
  for (const field of getAllFields(def.fields)) {
    if (field.key in values) continue;
    fields.set(field.key, field);
    values[field.key] = structuredClone(field.default ?? getKindDefault(field));
  }
  for (const [key, value] of Object.entries(preset ?? {})) {
    if (key !== 'id' && key !== 'folder') values[key] = getPresetValue(fields.get(key), value);
  }
  return values;
};

/**
 * Whether a field shows with these values: its `shownWhen`, inside the variants that hold it
 * (each chosen).
 * @param parents the variant fields and choices it's under, outermost first
 */
export const isCreateFieldShown = (
  field: CreateField,
  values: CreateValues,
  parents: readonly { field: CreateField; choice: string }[] = []
) =>
  parents.every(
    (parent) =>
      values[parent.field.key] === parent.choice && (parent.field.shownWhen?.(values) ?? true)
  ) &&
  (field.shownWhen?.(values) ?? true);

/** The fields shown with these values, a variant's chosen fields after it */
export const getShownFields = (
  fields: readonly CreateField[],
  values: CreateValues
): CreateField[] =>
  fields.flatMap((field) => {
    if (!isCreateFieldShown(field, values)) return [];
    const choice = field.kind === 'variant' ? field.variants?.[String(values[field.key])] : null;
    return [field, ...(choice ? getShownFields(choice, values) : [])];
  });

/** A folder as the dialog keeps it: repo-relative, `/`-separated and `/`-terminated */
export const normalizeCreateFolder = (folder: string) => {
  const trimmed = folder
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.?\//, '');
  return !trimmed || trimmed.endsWith('/') ? trimmed : `${trimmed}/`;
};

/** Why a folder can't take a created file (outside the roots, an empty or dot segment), or null;
 * the layout rules are the server's check */
export const validateCreateFolder = (folder: string): string | null => {
  const normalized = normalizeCreateFolder(folder);
  if (!normalized) return 'Choose a folder';
  if (!CREATE_ROOTS.some((root) => normalized.startsWith(root))) {
    return `The folder must be under ${CREATE_ROOTS.join(' or ')}`;
  }
  const segments = normalized.slice(0, -1).split('/');
  if (segments.some((segment) => !segment || segment.startsWith('.'))) {
    return 'A folder name can’t be empty or start with a dot';
  }
  if (segments.some((segment) => !/^[A-Za-z0-9_-]+$/.test(segment))) {
    return 'A folder name has letters, digits, `_` and `-` only';
  }
  return null;
};

/**
 * A file's path relative to a folder, as an asset JSON names a file next to it (`./source/a.png`,
 * `../shared/a.glb`): both repo-relative, the folder `/`-terminated. A create form's `toFiles`
 * turns a `file` field's value into its JSON's `fileName` with it.
 */
export const getJsonRelativePath = (folder: string, filePath: string) => {
  const from = normalizeCreateFolder(folder).split('/').filter(Boolean);
  const to = filePath.split('/').filter(Boolean);
  let shared = 0;
  while (shared < from.length && shared < to.length - 1 && from[shared] === to[shared]) shared++;
  const up = from.length - shared;
  const rest = to.slice(shared).join('/');
  return up ? `${'../'.repeat(up)}${rest}` : `./${rest}`;
};

/**
 * A code file's path as a JSON's `tslFile` names it: relative to the first folder under `src/`
 * (`src/app/scenes/a/b.tsl.ts` → `scenes/a/b.tsl.ts`), from which the gather resolves it.
 */
export const getTslFilePath = (filePath: string) => filePath.replace(/^src\/[^/]+\//, '');

// p843 D5
/**
 * A `multiline` text field's JSON object (a generator's `params`): the object, null for an empty
 * text; throws on anything else, naming what it is.
 */
export const parseJsonObjectText = (text: string): Record<string, unknown> | null => {
  if (!text.trim()) return null;
  const value: unknown = JSON.parse(text);
  if (!isObj(value)) throw new Error('not a JSON object ({ … })');
  return value;
};

/** Why a text isn't a JSON object (or empty), or null: a params field's `validate` */
export const validateJsonObjectText = (value: unknown) => {
  try {
    parseJsonObjectText(String(value ?? ''));
    return null;
  } catch (err) {
    return `Not a JSON object: ${(err as Error).message}`;
  }
};

/** What a template var takes: an identifier (the dev file server's check) */
export const TEMPLATE_VAR_PATTERN = /^[A-Za-z][A-Za-z0-9_]*$/;

/** The dev index row that has the id in the form's id space, if any */
export const findTakenId = (
  index: readonly DevIndexRow[],
  idSpace: string | readonly string[],
  id: string
) => {
  const types = toList(idSpace);
  return index.find((row) => row.id === id && types.includes(row.type));
};

/** Why an id's text can't be one (empty, its format), or null */
const validateIdFormat = (id: string) => {
  if (!id) return 'Enter an id';
  return CREATE_ID_PATTERN.test(id)
    ? null
    : 'An id starts with a letter, then letters, digits, `_` and `-`';
};

/** Why an id can't be the new file's (empty, its format, taken in the id space), or null */
export const validateCreateId = (
  def: CreateFileFormDef,
  index: readonly DevIndexRow[],
  id: string
): string | null => {
  const formatError = validateIdFormat(id);
  if (formatError) return formatError;
  const taken = findTakenId(index, def.idSpace, id);
  return taken ? `“${id}” is taken by ${taken.sourcePath}` : null;
};

/** The JSON's path a form writes: `<folder><id><suffix>` */
export const getCreatePath = (def: CreateFileFormDef, ctx: Pick<CreateContext, 'folder' | 'id'>) =>
  `${ctx.folder}${ctx.id}${def.suffix}`;

/** A `$schema` relative to the file, as the other asset JSONs' (`../../../.schemas/fog.schema.json`) */
export const getSchemaRef = (path: string, schema: string) =>
  `${'../'.repeat(path.split('/').length - 1)}.schemas/${schema}.schema.json`;

const isObj = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A form's JSON write with its `$schema` first (a JSON that isn't an object is left as it is) */
const withSchemaRef = (def: CreateFileFormDef, write: CreateWrite): CreateWrite => {
  if (!def.schema || !('json' in write) || !isObj(write.json)) return write;
  const json: Record<string, unknown> = { $schema: getSchemaRef(write.path, def.schema) };
  for (const [key, value] of Object.entries(write.json)) {
    if (key !== '$schema') json[key] = value;
  }
  return { path: write.path, json };
};

/**
 * The writes a Create sends: the form's `toFiles`, the form's JSON with its `$schema`, each file
 * created (`expectedHash: null`).
 */
export const buildCreateWrites = (
  def: CreateFileFormDef,
  values: CreateValues,
  ctx: CreateContext
): DevFileWrite[] =>
  def.toFiles(values, ctx).map((write) => ({
    ...withSchemaRef(def, write),
    expectedHash: null,
  }));

// p844 D2
/** The file "Create and open" opens: the JSON, or with `openInEditor: 'CODE'` the first template
 * write's file (the JSON when there's none) */
export const getCreateOpenPath = (
  def: CreateFileFormDef,
  writes: readonly (CreateWrite | DevFileWrite)[]
) => {
  const code = def.openInEditor === 'CODE' ? writes.find((write) => 'template' in write) : null;
  return (code ?? writes[0]).path;
};

// p842 D8, p843 D3, p846 D4
/**
 * What "Add to scene" appends by id: the new id to the form's `sceneList`, then its `sceneRefs`,
 * an empty id and one given twice left out. A `sceneEntry` form's are its `sceneRefs` alone (its
 * entry is `sceneEntry`'s); none without either.
 */
export const getSceneAdditions = (
  def: CreateFileFormDef,
  values: CreateValues,
  ctx: CreateContext
): CreateSceneRef[] => {
  if (!def.sceneList && !def.sceneEntry) return [];
  const own = def.sceneList ? [{ list: def.sceneList, id: ctx.id }] : [];
  const refs = [...own, ...(def.sceneRefs?.(values, ctx) ?? [])];
  return refs.filter(
    (ref, index) =>
      ref.id && refs.findIndex((one) => one.list === ref.list && one.id === ref.id) === index
  );
};

// p843 D3, D5
/**
 * The scene list entries a geometry id needs ("Add to scene"): a geometry JSON's id to
 * `geometries`, an imported piece's (`<importId>/<node>`) import to `importedAssets`; none for an
 * id the dev index doesn't have (one code registers: the scene list would fail the gather).
 */
export const getGeometrySceneRefs = (
  geo: string,
  index: readonly DevIndexRow[]
): CreateSceneRef[] => {
  const hasRow = (type: string, id: string) =>
    index.some((row) => row.type === type && row.id === id);
  if (hasRow('geometry', geo)) return [{ list: 'geometries', id: geo }];
  const slash = geo.indexOf('/');
  const importId = slash > 0 ? geo.slice(0, slash) : '';
  return importId && hasRow('importedAsset', importId)
    ? [{ list: 'importedAssets', id: importId }]
    : [];
};

/** Whether a scene list's item is the id: the id, or an inline item with it as its `id` */
const isListedAs = (item: unknown, id: string) => item === id || (isObj(item) && item.id === id);

/**
 * A scene JSON with each addition appended to its list ("Add to scene"), a list made when it has
 * none, an id the list has already left out; the rest as it was read (its `__saveData` too).
 * Throws when the JSON isn't an object or a key isn't a list.
 */
export const addToSceneLists = (json: unknown, additions: readonly CreateSceneRef[]) => {
  if (!isObj(json)) throw new Error('the scene JSON isn’t an object');
  const next: Record<string, unknown> = { ...json };
  for (const { list, id } of additions) {
    const items = next[list];
    if (items !== undefined && !Array.isArray(items)) {
      throw new Error(`the scene JSON’s "${list}" isn’t a list`);
    }
    if (items?.some((item) => isListedAs(item, id))) continue;
    next[list] = [...(items ?? []), id];
  }
  return next;
};

// p843 D5
/**
 * A schema issue's text on a `records` field: the item it's in by its label and number, and the
 * key in it (`Item 2, geometry: Required`); the message alone when the issue is the list's.
 */
export const getRecordIssueText = (field: CreateField, issuePath: string, message: string) => {
  const path = field.jsonPath ?? field.key;
  const [index, ...rest] = issuePath.slice(path.length + 1).split('.');
  if (!/^\d+$/.test(index ?? '')) return message;
  const item = `${field.itemLabel ?? field.label} ${Number(index) + 1}`;
  return `${item}${rest.length ? `, ${rest.join('.')}` : ''}: ${message}`;
};

/**
 * The shown field a schema issue at `issuePath` belongs to: the one whose `jsonPath` (else `key`)
 * is the path or the longest prefix of it; null when none is (the form's own error).
 */
export const findIssueField = (
  fields: readonly CreateField[],
  issuePath: string
): CreateField | null => {
  let found: CreateField | null = null;
  let foundLength = -1;
  for (const field of fields) {
    const path = field.jsonPath ?? field.key;
    const isMatch = issuePath === path || issuePath.startsWith(`${path}.`);
    if (isMatch && path.length > foundLength) {
      found = field;
      foundLength = path.length;
    }
  }
  return found;
};

// p845 D6
/** Whether a form writes an entry of the scene JSON, not a file */
export const isSceneEntryForm = (def: CreateFormDef): def is CreateSceneEntryFormDef =>
  def.kind === 'SCENE_ENTRY';

/** The ids a scene's list's entries have (their `id`), in a scene's data or its JSON */
export const getSceneEntryIds = (scene: unknown, list: string): string[] => {
  const items = isObj(scene) ? scene[list] : undefined;
  return Array.isArray(items)
    ? items.flatMap((item) => (isObj(item) && typeof item.id === 'string' ? [item.id] : []))
    : [];
};

/**
 * Why an id can't be a new scene entry's (empty, its format, an entry of the list has it, or the
 * form's `takenIds`), or null. `scene` is the scene's data (the development data's), undefined
 * when it isn't there.
 */
export const validateSceneEntryId = (
  def: CreateSceneEntryFormDef,
  scene: Record<string, unknown> | undefined,
  id: string
): string | null => {
  const formatError = validateIdFormat(id);
  if (formatError || !scene) return formatError;
  if (getSceneEntryIds(scene, def.entryList).includes(id)) {
    return `“${id}” is taken by another of the scene’s ${def.entryList}`;
  }
  return def.takenIds?.(scene).includes(id) ? `“${id}” is taken by an entity of the scene` : null;
};

/**
 * A scene JSON with the entry appended to its list (made when missing), and the entry's index;
 * the rest as it was read (its `__saveData` too). Throws when the JSON isn't an object, the key
 * isn't a list, or the scene's latest save entry replaces the list (the new entry wouldn't show).
 */
export const addSceneEntry = (
  json: unknown,
  sceneId: string,
  list: string,
  entry: Record<string, unknown>
): { json: Record<string, unknown>; index: number } => {
  if (!isObj(json)) throw new Error('the scene JSON isn’t an object');
  const items = json[list];
  if (items !== undefined && !Array.isArray(items)) {
    throw new Error(`the scene JSON’s "${list}" isn’t a list`);
  }
  const saveData = isObj(json.__saveData) ? json.__saveData[sceneId] : undefined;
  const latest: unknown = Array.isArray(saveData) ? saveData[0] : undefined;
  if (isObj(latest) && list in latest) {
    throw new Error(`the scene’s latest save entry replaces its "${list}": edit the JSON`);
  }
  const next = [...(items ?? []), entry];
  return { json: { ...json, [list]: next }, index: next.length - 1 };
};

/**
 * A scene JSON schema issue's path inside the new entry (`physicsBodies.2.colliders.0.hx` →
 * `colliders.0.hx`, the entry itself `''`), or null for an issue elsewhere in the scene JSON.
 */
export const getSceneEntryIssuePath = (list: string, index: number, issuePath: string) => {
  const prefix = `${list}.${index}`;
  if (issuePath === prefix) return '';
  return issuePath.startsWith(`${prefix}.`) ? issuePath.slice(prefix.length + 1) : null;
};
