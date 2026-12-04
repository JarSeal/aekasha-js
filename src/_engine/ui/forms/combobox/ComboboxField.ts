// The combobox field (p842 D4): WAI-ARIA's editable combobox with a list popup, on a binding. One
// value (a string, '' for none) or, with `multiple`, a list of them in rows above the input. The
// input keeps the focus; its list is `ComboboxList.ts`, a multiple field's rows
// `ComboboxValues.ts`. The overlay stack takes Escape in steps: the open list first, then the
// typed text, then whatever is below (a dialog).
import { announce } from '../../components/Announcer';
import { createButton } from '../../components/Button';
import { pushOverlay, swallowNextKeyUp } from '../../overlays/OverlayStack';
import { getPrimitiveValueKind, type BindingValueKind } from '../binding/Binding';
import {
  createField,
  type Field,
  type FieldClipboard,
  type FieldProps,
  type FieldShell,
} from '../Field';
import { buildMonitor } from '../Monitor';
import { createComboboxList, type ComboboxList } from './ComboboxList';
import { createComboboxValues } from './ComboboxValues';
import './ComboboxField.scss';
import '../../styles/kit.scss';

// p842 D4
/** One of a combobox's options. */
export type ComboboxOption = {
  /** What the field's value holds (an id, a path). */
  value: string;
  /** What the list and the input show (default: the value). */
  label?: string;
  /** A muted line under the label (`id · path`). */
  description?: string;
  /** The heading it's listed under; groups keep the order they first come in. */
  group?: string;
  /** More words a query finds it by (an id's folders), not shown. */
  keywords?: readonly string[];
  /** Listed, but not picked. */
  disabled?: boolean;
  /** Its picture, drawn in a 32 px slot before the label: asked for when the option first shows,
   * kept for its value while the field lives (null: none). */
  preview?: () => Promise<HTMLElement | null>;
};

/**
 * A combobox's value: a string ('' for none), or with `multiple` the picked values in order.
 * @template M whether the field takes several values
 */
export type ComboboxValue<M extends boolean> = M extends true ? string[] : string;

/**
 * What {@link createComboboxField} makes a combobox field from.
 * @template M whether the field takes several values (`multiple`)
 */
export type ComboboxFieldProps<M extends boolean = false> = FieldProps<ComboboxValue<M>> & {
  /** The options, or a getter read on every open, query and refresh (a list that changes). */
  options: readonly ComboboxOption[] | (() => readonly ComboboxOption[]);
  /** Several values: the picked ones in rows above the input, which add more (default false). */
  multiple?: M;
  /** Keeps a typed value no option has, marked `notFoundText` (an id the options don't know yet).
   * Typing then makes no option active by itself: the arrows do (default false). */
  allowCustom?: boolean;
  /** The input's placeholder: an example, never the label. */
  placeholder?: string;
  /** The most options listed at once, the best matches first (default 100). */
  maxShown?: number;
  /** The list's line when nothing matches (default 'No matches'). */
  emptyText?: string;
  /** The mark on a value no option has (default 'not found'). */
  notFoundText?: string;
};

/**
 * A combobox field {@link createComboboxField} made: the field's handle.
 * @template M whether the field takes several values
 */
export type ComboboxField<M extends boolean = false> = Field<ComboboxValue<M>>;

const DEFAULT_MAX_SHOWN = 100;

const CARET_ICON =
  '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6l4 4 4-4"/></svg>';

/** A list of strings, compared and copied item by item (copied into the bound array in place) */
const STRING_LIST_KIND: BindingValueKind<string[]> = {
  equals: (a, b) => a.length === b.length && a.every((value, i) => value === b[i]),
  copy: (from, into) => {
    if (!into) return [...from];
    if (into !== from) into.splice(0, into.length, ...from);
    return into;
  },
};

const resolveOptions = (options: ComboboxFieldProps<boolean>['options']) =>
  typeof options === 'function' ? options() : options;

const getOptionLabel = (option: ComboboxOption) => option.label ?? option.value;

/** `readonly`: a monitor of the value's label (the labels, comma separated) */
const buildComboboxMonitor = (props: ComboboxFieldProps<boolean>) => {
  const labelOf = (value: string) => {
    const option = resolveOptions(props.options).find((one) => one.value === value);
    return option ? getOptionLabel(option) : value;
  };
  const isGetter = typeof props.options === 'function';
  if (props.multiple) {
    return buildMonitor(props as ComboboxFieldProps<true>, {
      valueKind: STRING_LIST_KIND,
      getText: (values) => values.map(labelOf).join(', '),
      redrawOnRefresh: isGetter,
    }).shell.field;
  }
  return buildMonitor(props as ComboboxFieldProps<false>, {
    valueKind: getPrimitiveValueKind<string>(),
    getText: labelOf,
    redrawOnRefresh: isGetter,
  }).shell.field;
};

// p842 D4
/**
 * Creates a combobox field: a text input that filters a list of options as you type, on a
 * binding (`{ target, key }`, `{ get, set }` or `{ value }`). Its value is an option's value
 * (`''` for none), or with `multiple: true` the picked values in order, each a row above the
 * input with Move up, Move down and Remove buttons. The list matches each word of the query in an
 * option's label, value or keywords, whole or as its letters in order (`mcam` finds "Main
 * camera"), the best first within each group, and draws an option's `preview` in a 32 px slot.
 * With `allowCustom` a typed value no option has is kept, marked "not found".
 * - Typing: the text filters the list. Enter (or a blur) writes a typed text that is an option's
 *   label or value (case ignored), else with `allowCustom` the text itself, else shows "No option
 *   “…”" and keeps the text; an empty text writes `''`. A multiple field adds on Enter and clears
 *   the input; a pick keeps the list open for the next one.
 * - Keys (on the input): Down / Up open the list on the value's option (else the first / the
 *   last) and move through it, wrapping; Alt+Down opens it without moving, Alt+Up closes it; Enter
 *   picks the active option (the first match is active as you type, unless `allowCustom`), Tab
 *   picks it too and moves on (a single field); Escape closes the list, then puts the value's
 *   text back, each going no further. Home and End are the input's. The button after the input
 *   opens and closes the list (a pointer's; no tab stop).
 * - Parts: `.aekField` (`data-kind="combobox"`) with the shell's parts, its control
 *   `.aekCombobox` (`data-multiple`) holding `.aekCombobox__values` (multiple: `li.aekCombobox__value`s
 *   with `__valueLabel`, `__missing` and the buttons `__up`, `__down`, `__remove`), the box
 *   `.aekField__box.aekCombobox__box` (`data-flash`) with `.aekField__input.aekCombobox__input`,
 *   `.aekCombobox__missing` and `.aekCombobox__toggle`; open, `.aekCombobox__popup` with
 *   `.aekCombobox__list` (`__groupLabel`s and `__option`s: `data-current`, `__preview`,
 *   `__optionText` with `__optionLabel` (its matches `mark.aekMark`) and `__optionDescription`)
 *   and `.aekCombobox__status`.
 * - Custom properties: the fields' `--aek-field-control-bg`, `--aek-field-control-border-color`,
 *   `--aek-field-radius`, `--aek-field-flash-color`; `--aek-combobox-list-max-width` (the list's
 *   widest, default 48ch) and `--aek-combobox-preview-size` (32px).
 * - ARIA: the input is `role="combobox"` (`aria-autocomplete="list"`, `aria-expanded`, and while
 *   open `aria-controls` the listbox and `aria-activedescendant` its active option, which is
 *   `aria-selected`), labelled by the `<label>`; the listbox is named by the label, its groups by
 *   their headings; the status line (`role="status"`) says how many match; a multiple field's
 *   rows are a list named by the label, their buttons named "Move {label} up", …, and each
 *   change is announced. An error sets `aria-invalid` and is the input's description. A value no
 *   option has is marked with text, never colour alone.
 * - `readonly`: a monitor (`createMonitor`) of the value's label (the labels, comma separated).
 * @template M whether the field takes several values
 * @example
 * ```ts
 * type MaterialRow = { id: string; name?: string; path: string };
 * const materials: MaterialRow[] = listMaterials();
 * const material = createComboboxField({
 *   label: 'Material',
 *   target: meshData,
 *   key: 'materialId',
 *   options: () =>
 *     materials.map(({ id, name, path }) => ({
 *       value: id,
 *       label: name ?? id,
 *       description: `${id} · ${path}`,
 *       keywords: path.split('/'),
 *     })),
 *   allowCustom: true,
 * });
 * const layers = createComboboxField({
 *   label: 'Layers',
 *   value: ['sand01', 'grass02'],
 *   multiple: true,
 *   options: [
 *     { value: 'sand01', label: 'Sand' },
 *     { value: 'grass02', label: 'Grass' },
 *     { value: 'rock03', label: 'Rock' },
 *   ],
 *   onChange: (ids) => setTerrainLayers(ids),
 * });
 * settingsPanel.add(material.cmp);
 * settingsPanel.add(layers.cmp);
 * ```
 */
export const createComboboxField = <M extends boolean = false>(
  props: ComboboxFieldProps<M>
): ComboboxField<M> => {
  const anyProps = props as ComboboxFieldProps<boolean>;
  // Either kind by `multiple`, which `M` follows: TypeScript can't narrow `M` from it
  const field = props.readonly ? buildComboboxMonitor(anyProps) : buildCombobox(anyProps);
  return field as unknown as ComboboxField<M>;
};

/** The edit field, either kind: its value is `string` or `string[]` by `props.multiple` */
const buildCombobox = (props: ComboboxFieldProps<boolean>) => {
  const isMultiple = Boolean(props.multiple);
  const notFoundText = props.notFoundText ?? 'not found';
  /** Typed text not written yet (a single field's), or a multiple field's query */
  let isDirty = false;
  let isDisabled = false;
  let shell: FieldShell<string> | FieldShell<string[]> | null = null;
  let list: ComboboxList | null = null;
  /** The overlay stack's entry while the list is open or there's typed text */
  let removeEntry: ((returnFocus?: boolean) => void) | null = null;

  const getOptions = () => resolveOptions(props.options);
  const findOption = (value: string) => getOptions().find((option) => option.value === value);
  const labelOf = (value: string) => {
    const option = findOption(value);
    return option ? getOptionLabel(option) : value;
  };
  /** The enabled option whose label or value is the text (case ignored) */
  const findExact = (text: string) => {
    const lower = text.toLowerCase();
    return getOptions().find(
      (option) =>
        !option.disabled &&
        (getOptionLabel(option).toLowerCase() === lower || option.value.toLowerCase() === lower)
    );
  };
  /** A typed text as a value: an option's, else with `allowCustom` the text, else an error */
  const parse = (
    text: string
  ): { value: string; error?: undefined } | { value?: undefined; error: string } => {
    const trimmed = text.trim();
    if (!trimmed) return { value: '' };
    const option = findExact(trimmed);
    if (option) return { value: option.value };
    if (props.allowCustom) return { value: trimmed };
    return { error: `No option “${trimmed}”` };
  };

  const peekSingle = () => (shell as FieldShell<string> | null)?.binding.peek() ?? '';
  const peekList = () => (shell as FieldShell<string[]> | null)?.binding.peek() ?? [];

  // --- The elements ---

  const wrapper = document.createElement('div');
  wrapper.className = 'aekCombobox';
  if (isMultiple) wrapper.setAttribute('data-multiple', '');
  const box = document.createElement('span');
  box.className = 'aekField__box aekCombobox__box';
  const input = document.createElement('input');
  input.className = 'aekField__input aekCombobox__input';
  input.setAttribute('type', 'text');
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-expanded', 'false');
  input.setAttribute('autocomplete', 'off');
  input.setAttribute('spellcheck', 'false');
  if (props.placeholder !== undefined) input.setAttribute('placeholder', props.placeholder);
  const missing = document.createElement('span');
  missing.className = 'aekCombobox__missing';
  missing.textContent = notFoundText;
  missing.setAttribute('hidden', '');
  box.append(input, missing);

  const toggle = createButton({
    label: `${props.label} options`,
    variant: 'ghost',
    size: 'sm',
    icon: CARET_ICON,
    iconOnly: true,
    class: 'aekCombobox__toggle',
    attr: { tabindex: '-1', 'aria-expanded': 'false' },
    onClick: () => {
      if (isListOpen()) closeList();
      else openList({ activeValue: isMultiple ? null : peekSingle() });
      input.focus();
    },
  });
  // The input keeps the focus (a press doesn't move it, so no blur closes the list first)
  const onToggleMouseDown = (e: MouseEvent) => e.preventDefault();
  toggle.cmp.elem.addEventListener('mousedown', onToggleMouseDown);
  box.append(toggle.cmp.elem);

  const values = isMultiple
    ? createComboboxValues({
        label: props.label,
        getLabel: labelOf,
        isMissing: (value) => !findOption(value),
        missingText: notFoundText,
        onChange: (next) => (shell as FieldShell<string[]>).binding.change(next),
        focusInput: () => input.focus(),
      })
    : null;
  if (values) wrapper.append(values.elem);
  wrapper.append(box);

  // --- The list ---

  const isListOpen = () => list?.isOpen() ?? false;

  /** Made on the first open: its id comes from the input's, which the shell gives */
  const getList = () =>
    (list ??= createComboboxList({
      id: `${input.id}__list`,
      label: props.label,
      parent: wrapper,
      anchor: box,
      getOptions,
      getCurrent: () => (isMultiple ? null : peekSingle() || null),
      isExcluded: (value) => isMultiple && peekList().includes(value),
      maxShown: props.maxShown ?? DEFAULT_MAX_SHOWN,
      emptyText: props.emptyText ?? 'No matches',
      autoSelect: !props.allowCustom,
      onPick: (option) => pick(option),
      onActiveChange: (id) => {
        if (id) input.setAttribute('aria-activedescendant', id);
        else input.removeAttribute('aria-activedescendant');
      },
    }));

  /** Escape: the list first, then the typed text; the entry goes once there's neither */
  const onEscape = () => {
    if (isListOpen()) closeList();
    else if (isDirty) revert();
    dropEntry();
  };

  const ensureEntry = () => {
    removeEntry ??= pushOverlay({ elem: wrapper, close: onEscape });
  };

  const dropEntry = () => {
    if (isListOpen() || isDirty) return;
    removeEntry?.(false);
    removeEntry = null;
  };

  const setExpanded = (isOpen: boolean) => {
    const value = String(isOpen);
    input.setAttribute('aria-expanded', value);
    toggle.cmp.elem.setAttribute('aria-expanded', value);
    for (const elem of [input, toggle.cmp.elem]) {
      // Only while the listbox is in the document
      if (isOpen) elem.setAttribute('aria-controls', getList().list.id);
      else elem.removeAttribute('aria-controls');
    }
  };

  /** Opens the list for the typed text (all the options before any typing) */
  const openList = (options: { activeValue?: string | null; activeEdge?: 1 | -1 } = {}) => {
    if (isDisabled) return;
    const text = isDirty ? input.value : '';
    getList().open(text, options);
    setExpanded(true);
    ensureEntry();
  };

  const closeList = () => {
    if (!isListOpen()) return;
    list?.close();
    setExpanded(false);
    dropEntry();
  };

  // --- One value ---

  /** The value's text in the input, and its mark when no option has it */
  const drawText = (value: string) => {
    const text = value ? labelOf(value) : '';
    if (input.value !== text) input.value = text;
    missing.toggleAttribute('hidden', !value || Boolean(findOption(value)));
  };

  const writeSingle = (value: string) => {
    const single = shell as FieldShell<string>;
    isDirty = false;
    single.setOwnError(null);
    single.binding.change(value);
    drawText(single.binding.peek());
    if (value && !findOption(value)) announce(wrapper, `${value}: ${notFoundText}`);
  };

  /** Writes the typed text; false (its error shown, the text kept) when it isn't a value */
  const commit = () => {
    if (!isDirty || !shell) return true;
    const result = parse(input.value);
    if (result.error !== undefined) {
      shell.setOwnError(result.error);
      return false;
    }
    writeSingle(result.value);
    dropEntry();
    return true;
  };

  /** Puts the value's text back (a multiple field's query emptied) */
  const revert = () => {
    isDirty = false;
    shell?.setOwnError(null);
    if (isMultiple) input.value = '';
    else drawText(peekSingle());
  };

  // --- Several values ---

  const addValue = (value: string) => {
    const current = peekList();
    input.value = '';
    isDirty = false;
    shell?.setOwnError(null);
    if (current.includes(value)) return;
    (shell as FieldShell<string[]>).binding.change([...current, value]);
    announce(wrapper, `Added ${labelOf(value)}`);
  };

  /** Enter with no active option: adds the typed text's option (or the text, `allowCustom`) */
  const addTyped = () => {
    const result = parse(input.value);
    if (result.error !== undefined) {
      shell?.setOwnError(result.error);
      return;
    }
    if (result.value) addValue(result.value);
    if (isListOpen()) getList().open('');
  };

  // --- Both ---

  const pick = (option: ComboboxOption) => {
    if (option.disabled) return;
    if (isMultiple) {
      addValue(option.value);
      // The list stays for the next pick, without the one picked
      if (isListOpen()) getList().open('');
      return;
    }
    closeList();
    writeSingle(option.value);
    dropEntry();
  };

  /** Settles what's typed: written, or put back when it isn't a value (a blur's, disabling's) */
  const settle = () => {
    if (isMultiple || !isDirty) return;
    if (!commit()) revert();
    dropEntry();
  };

  /** A key the field used: no default, no further, its keyup swallowed */
  const stopKey = (e: KeyboardEvent) => {
    e.preventDefault();
    e.stopPropagation();
    swallowNextKeyUp(e.key);
  };

  const onArrow = (e: KeyboardEvent) => {
    const isDown = e.key === 'ArrowDown';
    if (e.altKey) {
      if (isDown) openList();
      else closeList();
    } else if (!isListOpen()) {
      openList({ activeValue: isMultiple ? null : peekSingle(), activeEdge: isDown ? 1 : -1 });
    } else {
      getList().move(e.key);
    }
    stopKey(e);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (isDisabled || e.ctrlKey || e.metaKey) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      onArrow(e);
      return;
    }
    if (e.altKey) return;
    const active = isListOpen() ? getList().getActive() : null;
    if (e.key === 'Enter' && !e.isComposing) {
      if (active) {
        stopKey(e);
        pick(active);
      } else if (isMultiple) {
        // Not a submit while there's text to add
        if (!input.value.trim()) return;
        stopKey(e);
        addTyped();
      } else {
        // Not stopped: in a form, Enter submits after the value is written
        commit();
      }
    } else if (e.key === 'Escape') {
      // Outside a HUD root (the overlay stack takes it first under one)
      if (!isListOpen() && !isDirty) return;
      stopKey(e);
      onEscape();
    } else if (e.key === 'Tab') {
      if (active && !isMultiple) pick(active);
      else closeList();
    }
  };

  const onInput = () => {
    isDirty = isMultiple ? input.value !== '' : true;
    shell?.setOwnError(null);
    openList();
  };

  const onBlur = () => {
    closeList();
    settle();
  };

  input.addEventListener('keydown', onKeyDown);
  input.addEventListener('input', onInput);
  input.addEventListener('blur', onBlur);

  // --- The shell ---

  const applyDisabled = (on: boolean) => {
    isDisabled = on;
    input.toggleAttribute('disabled', on);
    toggle.setDisabled(on);
    if (on) {
      closeList();
      settle();
    }
    values?.draw(peekList(), on);
  };

  const onRemove = () => {
    input.removeEventListener('keydown', onKeyDown);
    input.removeEventListener('input', onInput);
    input.removeEventListener('blur', onBlur);
    toggle.cmp.elem.removeEventListener('mousedown', onToggleMouseDown);
    list?.dispose();
    removeEntry?.(false);
    removeEntry = null;
    toggle.cmp.remove();
    values?.dispose();
  };

  const common = {
    control: wrapper,
    labelFor: input,
    flashElem: box,
    applyDisabled,
    onRemove,
  };

  if (isMultiple) {
    const drawValues = () => values?.draw(peekList(), isDisabled);
    const clipboard: FieldClipboard<string[]> = {
      getText: (list) => list.join(', '),
      parse: (text) => {
        const picked: string[] = [];
        for (const part of text.split(',')) {
          if (!part.trim()) continue;
          const result = parse(part);
          if (result.error !== undefined) return { error: result.error };
          if (!picked.includes(result.value)) picked.push(result.value);
        }
        return { value: picked };
      },
    };
    const multiple = createField<string[]>(props as ComboboxFieldProps<true>, {
      ...common,
      kind: 'combobox',
      valueKind: STRING_LIST_KIND,
      draw: (next) => values?.draw(next, isDisabled),
      // A getter's labels may change while the value doesn't
      onRefresh: typeof props.options === 'function' ? drawValues : undefined,
      clipboard,
    });
    shell = multiple;
    // The first draw ran before `shell` was set
    drawValues();
    return multiple.field;
  }
  const drawSingle = () => {
    if (!isDirty) drawText(peekSingle());
  };
  const single = createField<string>(props as ComboboxFieldProps<false>, {
    ...common,
    kind: 'combobox',
    valueKind: getPrimitiveValueKind<string>(),
    draw: (value) => {
      // Typed text stays until it's written or put back
      if (!isDirty) drawText(value);
    },
    onRefresh: typeof props.options === 'function' ? drawSingle : undefined,
    clipboard: {
      getText: (value) => value,
      parse: (text) => parse(text),
    },
  });
  shell = single;
  return single.field;
};
