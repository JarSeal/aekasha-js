// p387 Phase 3 (section 2), N8
/**
 * The Graph data tab's fields, from specs: each a field of an object of the graph's document at a
 * path (read at every refresh, written through the tab's host into the draft: one undo entry, a
 * drag's ticks merged), its value left out where it's the default or emptied, a condition or value
 * expression in the condition field (`_dbg__ConditionField.ts`), a list of names as text, a pair
 * as a vector; and the lists (a kit list whose selection is the tab's, reordered by Alt + the
 * arrows or a drag). Each field and list carries `data-graph-data-path`, the path a problem names,
 * so a problem's link finds it. Its parts' modules build on it.
 */
import type { DebuggerPaneItem } from '../../../../debug/DebuggerGUI';
import { CMP } from '../../../../ui/core/CMP';
import { createList } from '../../../../ui/data/List';
import { createListReorder } from '../../../../ui/data/Reorder';
import { formatAnimGraphPath, type AnimGraphPath } from '../../graph/AnimGraphCompile';
import { isSameJson, readJsonPath, type Json, type JsonPath } from './_dbg__AssetDraft';
import type { ConditionContext, ConditionMode } from './_dbg__ConditionCompletions';
import { createConditionField } from './_dbg__ConditionField';
import type { GraphDoc } from './_dbg__GraphEdit';
import styles from './AnimationEditor.module.scss';

/** What the parts read and do through the tab */
export type GraphDataHost = {
  /** The graph's document as edited, null without one */
  getDoc: () => GraphDoc | null;
  /** Writes a value at a path (undefined takes the key out); false when it wasn't (told) */
  edit: (path: JsonPath, value: unknown, label: string, coalesceKey?: string) => boolean;
  /** Writes a whole new document, recorded as the smallest subtree it changed */
  editDoc: (next: GraphDoc, label: string) => boolean;
  /** What a condition or value may name in the graph, null without one */
  getContext: (mode: ConditionMode, allowBool: boolean) => ConditionContext | null;
  /** A list's selected key (a name, or an index as text), null for none */
  getSelected: (list: string) => string | null;
  /** Selects a list's row (saved), the tab built again */
  select: (list: string, key: string | null) => void;
  /** Tells the user: an edit refused */
  notify: (message: string, isError: boolean) => void;
  /** Opens the Transition table window at a path's layer (and row), when the editor has it */
  showTableRow?: (path: AnimGraphPath) => void;
};

/** The attribute a field or list's element carries: the path a problem names */
export const GRAPH_PATH_ATTR = 'data-graph-data-path';

/** What a field edits and how */
export type FieldSpec = {
  /** Its key in the object */
  key: string;
  label: string;
  hint?: string;
  kind:
    | 'text'
    | 'multiline'
    | 'number'
    | 'select'
    | 'switch'
    | 'condition'
    | 'value'
    | 'names'
    | 'pair';
  /** A select's options: '' is none, the key left out */
  options?: () => { label: string; value: string }[];
  /** The value the key's absence means: written, the key is left out */
  default?: unknown;
  /** Never left out: an empty text or condition refused (a required key) */
  isRequired?: boolean;
  /** A value's bare name may be a `BOOL` */
  allowBool?: boolean;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  /** Hides it, read at each refresh with the object (null: none selected) */
  hidden?: (obj: Json) => boolean;
  /** Reads it its own way (a name: the selection's); a key starting `__` is no key of the object,
   * its field carries the object's path */
  read?: () => unknown;
  /** Writes it its own way (a rename): the next document, an error to tell, or null for nothing */
  write?: (value: unknown, doc: GraphDoc) => GraphDoc | string | null;
};

const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null;

/** A field's text read as its value: a number when it is one, else the text */
const parseValueText = (text: string): number | string => {
  const trimmed = text.trim();
  const number = Number(trimmed);
  return trimmed && Number.isFinite(number) ? number : trimmed;
};

/** A list of names from text (by commas) */
const parseNames = (text: string) =>
  text
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);

/**
 * The pane items of an object's specs, at the path `getPath` gives (null: none, every field
 * hidden); `what` names the object in the history ("move speed"). With `isCreated` a missing
 * object reads as empty and its first write makes it (the drift's settings).
 */
export const getSpecItems = (
  host: GraphDataHost,
  getPath: () => JsonPath | null,
  specs: readonly FieldSpec[],
  what: () => string,
  isCreated = false
): DebuggerPaneItem[] => {
  const readObj = () => {
    const path = getPath();
    const doc = host.getDoc();
    const obj = path && doc ? readJsonPath(doc, path) : undefined;
    if (obj === undefined && path && doc && isCreated) return {};
    return isObject(obj) ? obj : null;
  };
  const builtPath = getPath();
  return specs.map((spec): DebuggerPaneItem => {
    const ownPath = spec.key.startsWith('__') ? builtPath : builtPath && [...builtPath, spec.key];
    const attr = ownPath ? { [GRAPH_PATH_ATTR]: formatAnimGraphPath(ownPath) } : undefined;
    const read = () => {
      const obj = readObj();
      return !obj ? undefined : spec.read ? spec.read() : obj[spec.key];
    };
    const isHidden = () => {
      const obj = readObj();
      return !obj || Boolean(spec.hidden?.(obj));
    };
    const write = (value: unknown, coalesceKey?: string) => {
      const path = getPath();
      const doc = host.getDoc();
      if (!path || !doc) return;
      const label = `${what()} ${spec.label.toLowerCase()}`;
      if (spec.write) {
        const next = spec.write(value, doc);
        if (typeof next === 'string') host.notify(next, true);
        else if (next) host.editDoc(next, label);
        return;
      }
      const isEmpty =
        value === '' || value === undefined || (Array.isArray(value) && !value.length);
      if (isEmpty && spec.isRequired) {
        host.notify(`${spec.label}: a value is needed`, true);
        return;
      }
      const isDefault = spec.default !== undefined && isSameJson(value, spec.default);
      const next = isEmpty || isDefault ? undefined : value;
      if (readJsonPath(doc, path) === undefined) {
        // A missing object (`isCreated`): made with the value
        if (next !== undefined) host.edit(path, { [spec.key]: next }, label);
        return;
      }
      host.edit([...path, spec.key], next, label, coalesceKey);
    };
    const coalesceKey = () => formatAnimGraphPath([...(getPath() ?? []), spec.key]);
    const base = { label: spec.label, hint: spec.hint, hidden: isHidden, attr };

    if (spec.kind === 'condition' || spec.kind === 'value') {
      const mode: ConditionMode = spec.kind === 'condition' ? 'CONDITION' : 'VALUE';
      return {
        type: 'custom',
        build: (container) => {
          const field = createConditionField({
            label: spec.label,
            hint: spec.hint,
            attr,
            placeholder: spec.default === undefined ? undefined : String(spec.default),
            isOptional: !spec.isRequired,
            getContext: () => host.getContext(mode, Boolean(spec.allowBool)),
            get: () => {
              const value = read();
              return value === undefined ? '' : String(value);
            },
            set: () => {},
            onChange: (text, { last }) => {
              if (!last) return;
              write(spec.kind === 'value' ? parseValueText(text) : text.trim());
            },
          });
          container.add(field.cmp);
          return () => {
            field.setHidden(isHidden());
            field.refresh();
          };
        },
      };
    }
    if (spec.kind === 'number') {
      return {
        ...base,
        kind: 'number',
        min: spec.min,
        max: spec.max,
        step: spec.step ?? 0.01,
        unit: spec.unit,
        default: spec.default as number | undefined,
        get: () => Number(read() ?? spec.default ?? 0),
        set: () => {},
        onChange: (value) => write(Number(value), coalesceKey()),
      };
    }
    if (spec.kind === 'pair') {
      return {
        ...base,
        kind: 'vector',
        step: spec.step ?? 0.01,
        default: spec.default as readonly number[] | undefined,
        get: () => (read() ?? spec.default ?? [0, 0]) as readonly number[],
        set: () => {},
        onChange: (value) => write([...(value as readonly number[])], coalesceKey()),
      };
    }
    if (spec.kind === 'select') {
      return {
        ...base,
        kind: 'select',
        searchable: true,
        options: () => spec.options?.() ?? [],
        default: spec.default as string | undefined,
        get: () => String(read() ?? spec.default ?? ''),
        set: () => {},
        onChange: (value) => write(String(value) || undefined),
      };
    }
    if (spec.kind === 'switch') {
      return {
        ...base,
        kind: 'switch',
        default: spec.default as boolean | undefined,
        get: () => Boolean(read() ?? spec.default ?? false),
        set: () => {},
        onChange: (value) => write(value === true),
      };
    }
    return {
      ...base,
      kind: 'text',
      multiline: spec.kind === 'multiline',
      get: () => {
        const value = read();
        return spec.kind === 'names' && Array.isArray(value)
          ? value.join(', ')
          : value === undefined
            ? ''
            : String(value);
      },
      set: () => {},
      onChange: (value, { last }) => {
        if (!last) return;
        const text = String(value);
        write(spec.kind === 'names' ? parseNames(text) : text.trim());
      },
    };
  });
};

/** A row of a list: its key (a name, or an index as text) and what it shows */
export type GraphListRow = { key: string; title: string; description?: string };

/** What a list of the graph's shows and does */
export type GraphListSpec = {
  /** Its selection's id (`GraphDataHost.select`) */
  id: string;
  label: string;
  /** The path it shows (a problem's link finds it) */
  path: JsonPath | null;
  getRows: () => GraphListRow[];
  /** A row moved: writes the new order (a refused move tells why) */
  onMove?: (from: number, to: number) => void;
  empty: string;
};

/** The longest description a row shows: a row is one line of it (its field has the whole text) */
const DESCRIPTION_LENGTH = 44;

const clipDescription = (text: string | undefined) =>
  text && text.length > DESCRIPTION_LENGTH ? `${text.slice(0, DESCRIPTION_LENGTH - 1)}…` : text;

/** A list of the graph's as a pane item: its selection the tab's (the tab built again on a pick) */
export const getGraphListItem = (host: GraphDataHost, spec: GraphListSpec): DebuggerPaneItem => ({
  type: 'custom',
  build: (container) => {
    const box = CMP({
      class: styles.sockets,
      attr: spec.path ? { [GRAPH_PATH_ATTR]: formatAnimGraphPath(spec.path) } : {},
    });
    const getSelected = () => {
      const key = host.getSelected(spec.id);
      return key !== null && spec.getRows().some((row) => row.key === key) ? [key] : [];
    };
    const list = createList<GraphListRow>({
      items: spec.getRows,
      getKey: ({ key }) => key,
      title: ({ title }) => title,
      description: ({ description }) => clipDescription(description),
      label: spec.label,
      selection: 'single',
      selected: getSelected(),
      onSelectionChange: ([key]) => host.select(spec.id, key ?? null),
      ...(spec.onMove && {
        reorder: createListReorder({ onReorder: ({ from, to }) => spec.onMove!(from, to) }),
      }),
      empty: spec.empty,
    });
    box.add(list.cmp);
    container.add(box);
    return () => {
      list.refresh();
      const keys = getSelected();
      if (list.getSelected().join() !== keys.join()) list.setSelected(keys);
    };
  },
});

/** The index a list's selection names among `count` (an index as text), else -1 */
export const getSelectedIndex = (host: GraphDataHost, list: string, count: number) => {
  const key = host.getSelected(list);
  const index = key === null ? -1 : Number(key);
  return Number.isInteger(index) && index >= 0 && index < count ? index : -1;
};
