// The field shell (p804 D5): the label, the control a field puts in it, the reset button and the
// message line, around the field's binding (binding/Binding.ts) and its scheduler entry
// (binding/BindingScheduler.ts). Every field is made with it; its props and handle types are
// public through the fields, `createField` isn't.
import type { CMPAttr, CMPHandle } from '../core/CMPTypes';
import { CMP, classes } from '../core/CMP';
import { createButton } from '../components/Button';
import { createTooltip } from '../overlays/Tooltip';
import {
  createBinding,
  type Binding,
  type BindingChange,
  type BindingSource,
  type BindingValueKind,
  type ReadonlyBindingSource,
} from './binding/Binding';
import {
  clearAncestorReads,
  isInDisabledFieldset,
  isInHiddenAncestor,
} from './binding/AncestorReads';
import {
  addScheduledBinding,
  createFlash,
  getPageScheduler,
  type BindingScheduler,
} from './binding/BindingScheduler';
import './Field.scss';
import '../styles/kit.scss';

/**
 * A field prop that is a value, or a function re-read on every refresh (Tweakpane's and the
 * debugger's `hidden` and `disabled`).
 * @template T the value's type
 */
export type FieldDyn<T> = T | (() => T);

/**
 * What a field's `onChange` gets with its value: the binding's event (`prev`, `last`, `source`)
 * and the field's handle.
 * @template T the value's type
 */
export type FieldChange<T> = BindingChange<T> & {
  /** The field that changed. */
  field: Field<T>;
};

// p804 D5
/**
 * The props every field takes: the binding (one of `{ target, key }`, `{ get, set }`
 * and `{ value }`, or `{ get }` alone with `readonly: true`), the label and the rest of the shell.
 * @template T the value's type
 */
export type FieldProps<T> = (BindingSource<T> | (ReadonlyBindingSource<T> & { readonly: true })) &
  FieldOptions<T>;

/**
 * What the shell takes: a field's props with any source, `{ get }` alone included (a monitor's).
 * @internal
 */
export type AnyFieldProps<T> = (BindingSource<T> | ReadonlyBindingSource<T>) & FieldOptions<T>;

/**
 * The props every field takes besides its binding: the label and the rest of the shell.
 * @template T the value's type
 */
export type FieldOptions<T> = {
  /** The field's name: shown, and its accessible name. */
  label: string;
  /** Keeps the label as the accessible name only, not shown (default false). */
  labelHidden?: boolean;
  /** A line of help under the control, which it's described by. */
  hint?: string;
  /** What the reset button and `reset()` write (default: the value at creation). */
  default?: T;
  /** Disables the field: a value, or a function re-read on every refresh (default false). */
  disabled?: FieldDyn<boolean>;
  /** Hides the field: a value, or a function re-read on every refresh (default false). A hidden
   * field isn't read; it's read once when it shows. */
  hidden?: FieldDyn<boolean>;
  /** Required in the form it's in (`createForm`): an empty value (`''` or spaces, `false`, `null`,
   * `undefined`, `NaN`, an empty array) is its error on a submit, "{label} is required" or this text. Marked after
   * the label (`*`, hidden from screen readers), with `required` or `aria-required` on the control
   * where its role takes one (default false). */
  required?: boolean | string;
  /** Checks the value in the form it's in (`createForm`), after `required`: the error to show, or
   * null. Run on a submit, and on a blur from the first submit on. */
  validate?(value: T): string | null;
  /** Shows the value as text, not a control (Tweakpane's `readonly`, default false): a monitor
   * (`createMonitor`) in the field's own text (a number's format and unit, an option's label),
   * read on the tick every `interval` ms (default 200). The field's edit props do nothing then. */
  readonly?: boolean;
  // p804 D3
  /** Every write of the value: each step of a drag or a held key with `last: false`,
   * then once with `last: true` on the release, Enter, a blur or the keyup; a click, a pick, a
   * typed value or a reset once with `last: true`. A refresh from the bound value never calls it;
   * `setValue` does with `source: 'api'`. */
  onChange?: (value: T, change: FieldChange<T>) => void;
  /** The host's scheduler (`createBindingScheduler`), whose `refresh()` reads the field. Without
   * one, a live field (a monitor, or one with an `interval`) is read on a tick the page's live
   * fields share, and any other by its own `refresh()` only. */
  scheduler?: BindingScheduler;
  /** Reads the bound value on the scheduler's tick, every this many ms (0: every frame): an edit
   * field that follows a value changing on its own (default: none, read by `refresh()` only; a
   * monitor's 200). `'refresh'`: never on the tick, only by the scheduler's `refresh()` and when
   * it shows again (a monitor of a figure its host refreshes, Tweakpane's `interval: 0`). */
  interval?: number | 'refresh';
  /** Extra classes for the field's element. */
  class?: string | string[];
  /** Extra attributes for the field's element. */
  attr?: CMPAttr;
  /** The control's element id (default: a generated one). */
  id?: string;
};

// p804 D5
/**
 * A field's handle, which each field's own extends.
 * @template T the value's type
 */
export type Field<T> = {
  /** The field's element: add it where it goes. `cmp.remove()` disposes of it (its scheduler
   * entry, listeners, timers and tooltip). */
  cmp: CMPHandle;
  /** The bound value, read now (a copy for an object). */
  getValue: () => T;
  /** Writes the value: `onChange` gets `source: 'api'`, or nothing with `silent` (an undo's). A
   * value equal to the bound one writes nothing. */
  setValue: (value: T, options?: { silent?: boolean }) => void;
  /** Reads the bound value and the `hidden` and `disabled` functions; a value changed from
   * outside flashes. Never calls `onChange`. */
  refresh: () => void;
  /** Writes the default as the user's change (`source: 'user'`, so an undo records it). */
  reset: () => void;
  /** Disables or enables the field (in place of a `disabled` function). */
  setDisabled: (disabled: boolean) => void;
  /** Hides or shows the field (in place of a `hidden` function). */
  setHidden: (hidden: boolean) => void;
  /** Shows an error under the control (`aria-invalid`, the danger colour and its mark), or with
   * `null` takes it away. */
  setError: (text: string | null) => void;
  /** Focuses the control. */
  focus: () => void;
};

// p805 D11
/**
 * A field's value as text, for the fields' context menu: Copy, Paste and "Copy as".
 * @template T the value's type
 * @internal
 */
export type FieldClipboard<T> = {
  /** The value's text, what Copy puts on the clipboard */
  getText: (value: T) => string;
  /** A pasted text as a value, or why it isn't one (the field's message); none: no Paste */
  parse?: (text: string) => { value: T; error?: undefined } | { value?: undefined; error: string };
  /** More forms Copy as offers (a colour's `rgb()`, a vector's array) */
  copyAs?: { label: string; getText: (value: T) => string }[];
};

/**
 * What a field gives the shell: its control and how it draws.
 * @internal
 */
export type FieldSpec<T> = {
  /** `data-kind` on the field's element (`number`, `text`, `checkbox`) */
  kind: string;
  /** How the value is compared and copied */
  valueKind: BindingValueKind<T>;
  /** The control, added after the label row: one labelled element (`<label for>` its focusable
   * part, `labelFor`), or with `isGroup` a group named by the label (`aria-labelledby`) */
  control: HTMLElement;
  /** The focusable part the label is for and the message describes (default `control`) */
  labelFor?: HTMLElement;
  /** A group of parts (a vector's axes): the label is a `<span>` naming the control */
  isGroup?: boolean;
  /** The group's role (default `group`; a radio group's `radiogroup`) */
  groupRole?: string;
  /** The focusable part isn't labelable (a `role="slider"` thumb): the label is a `<span>` it's
   * `aria-labelledby`, and a click on it focuses the part */
  isLabelledBy?: boolean;
  /** The parts the message line describes and an error marks `aria-invalid` (default
   * `labelFor`): every stop of a group of them (a range's thumbs, or its two spin buttons) */
  messageFor?: readonly HTMLElement[];
  /** The element an outside change flashes (default `control`) */
  flashElem?: HTMLElement;
  /** Draws the value into the control: after every write and every read that changed it */
  draw: (value: T) => void;
  /** Sets the control's own disabled state */
  applyDisabled: (disabled: boolean) => void;
  /** Runs on every refresh, the value changed or not (a getter's options read again) */
  onRefresh?: () => void;
  /** Runs on every read of the bound value (a refresh's, the tick's, a show's), before it: a part
   * with a binding of its own reads it too (a colour's intensity) */
  onRead?: (fromRefresh: boolean) => void;
  /** Runs after every read of the bound value, changed or not, with it: a graph monitor's sample
   * (Tweakpane's graph takes one per read, a refresh's too) */
  onSample?: (value: T) => void;
  /** A monitor: never flashes, and has no reset button (nothing the user writes) */
  isMonitor?: boolean;
  /** The control is text with no part to label (a monitor's single line): the label is a
   * `<span>` before it, read in order, naming nothing (a name on a generic `<span>` is ARIA's
   * prohibited attribute) */
  isTextOnly?: boolean;
  /** Runs when the field is removed: the control's own listeners, timers, overlay entries */
  onRemove?: () => void;
  /** The value as text for the fields' context menu (default: by the value's type, `null` none) */
  clipboard?: FieldClipboard<T> | null;
};

/**
 * What `createField` gives back to the field.
 * @internal
 */
export type FieldShell<T> = {
  cmp: CMPHandle;
  binding: Binding<T>;
  /** The handle the field returns (or spreads into its own) */
  field: Field<T>;
  /** The label element (a number's scrub reads its pointer) */
  labelElem: HTMLElement;
  /** Whether the field is disabled now */
  isDisabled: () => boolean;
  /** Shows the field's own error (an invalid typed expression) over `setError`'s, or clears it */
  setOwnError: (text: string | null) => void;
};

/**
 * What a folder, a fieldset or a property grid holds: a field's (or any kit piece's) handle, or a
 * CMP.
 */
export type FormChild = CMPHandle | { cmp: CMPHandle };

/**
 * Adds children to a container's content CMP, in order, and gives them `scheduler` when they have
 * none of their own (`adoptFormScheduler`).
 * @internal
 */
export const addFormChildren = (
  content: CMPHandle,
  children: readonly FormChild[],
  scheduler?: BindingScheduler
) => {
  for (const child of children) {
    const added = content.add('isCmp' in child ? child : child.cmp);
    if (scheduler) adoptFormScheduler(added.elem, scheduler);
  }
};

/** A field's or a folder's element and how it joins a container's scheduler */
const schedulerAdopters = new WeakMap<Element, (scheduler: BindingScheduler) => void>();

/**
 * Says how the piece at `elem` (a field, a folder) joins the scheduler of a container it's added
 * to, when it was given none of its own.
 * @internal
 */
export const setSchedulerAdopter = (
  elem: Element,
  adopt: (scheduler: BindingScheduler) => void
) => {
  schedulerAdopters.set(elem, adopt);
};

/**
 * Gives `scheduler` to `root` and every field and folder under it that has no scheduler of its own
 * (D4: a field without one gets the scheduler of the grid or folder it's in): what a property
 * grid and a folder call on what they add. One already in another container's moves.
 * @internal
 */
export const adoptFormScheduler = (root: Element, scheduler: BindingScheduler) => {
  schedulerAdopters.get(root)?.(scheduler);
  for (const elem of root.querySelectorAll('.aekField, .aekFolder')) {
    // A property grid added (to a form) keeps its own: its `refresh()` reads its fields
    const grid = elem.closest('.aekPropertyGrid');
    if (grid && root.contains(grid)) continue;
    schedulerAdopters.get(elem)?.(scheduler);
  }
};

/**
 * What a form (`createForm`) reads of a field in it: its handle, its checks and its error.
 * @internal
 */
export type FormFieldEntry = {
  field: Field<unknown>;
  label: string;
  required: boolean | string | undefined;
  validate: ((value: unknown) => string | null) | undefined;
  /** Shows the form's error (a check's), under the field's own and the app's `setError`, or
   * clears it */
  setFormError: (text: string | null) => void;
  /** The error shown now: the field's own, the app's or the form's */
  getError: () => string | null;
  isDisabled: () => boolean;
  /** The id of the part a summary link names: the focusable part's, or the group's */
  targetId: string;
};

/** Each edit field's element (a monitor has none) and what a form reads of it */
const formFields = new WeakMap<Element, FormFieldEntry>();

/**
 * The field at `elem` as a form reads it, or undefined (not a field, a monitor).
 * @internal
 */
export const getFormField = (elem: Element) => formFields.get(elem);

// p805 D11
/**
 * What the fields' context menu (`FieldContextMenu.ts`) reads of a field, any field's,
 * a monitor's too.
 * @internal
 */
export type FieldMenuEntry = {
  label: string;
  /** The label: a right click on it opens the menu */
  labelElem: HTMLElement;
  isMonitor: boolean;
  isDisabled: () => boolean;
  /** Whether the value is the default (Reset does nothing) */
  isDefault: () => boolean;
  reset: () => void;
  /** The value's text; none: no Copy */
  getText: (() => string) | null;
  /** Writes a pasted text as the user's change, or shows why it isn't a value (the field's
   * message); none: no Paste */
  paste: ((text: string) => void) | null;
  copyAs: { label: string; getText: () => string }[];
};

/** Each field's element and what its context menu reads */
const fieldMenuEntries = new WeakMap<Element, FieldMenuEntry>();

/**
 * The field at `elem` as the fields' context menu reads it, or undefined (not a field).
 * @internal
 */
export const getFieldMenuEntry = (elem: Element) => fieldMenuEntries.get(elem);

/** What a field's value is as text when it gives none: a string's and a boolean's both ways, a
 * number's and an object's (JSON) copied only (a field with rules, a number field, gives its own
 * parse) */
const getDefaultClipboard = <T>(value: T): FieldClipboard<T> | null => {
  if (typeof value === 'string') {
    return { getText: (v) => String(v), parse: (text) => ({ value: text as T }) };
  }
  if (typeof value === 'boolean') {
    return {
      getText: (v) => String(v),
      parse: (text) => {
        const word = text.trim().toLowerCase();
        if (word === 'true' || word === 'on' || word === '1') return { value: true as T };
        if (word === 'false' || word === 'off' || word === '0') return { value: false as T };
        return { error: `“${text}” is neither on nor off` };
      },
    };
  }
  if (typeof value === 'number') return { getText: (v) => String(v) };
  if (value !== null && typeof value === 'object') return { getText: (v) => JSON.stringify(v) };
  return null;
};

// p805 D11
/**
 * A choice field's value as text for the fields' context menu: Copy its option's label
 * (else the value), Paste an enabled option's label (case ignored) or value.
 * @internal
 */
export const getChoiceClipboard = <T>(
  getOptions: () => readonly { value: T; label: string; disabled?: boolean }[]
): FieldClipboard<T> => ({
  getText: (value) => getOptions().find((option) => option.value === value)?.label ?? String(value),
  parse: (text) => {
    const lower = text.toLowerCase();
    const option = getOptions().find(
      (one) => !one.disabled && (one.label.toLowerCase() === lower || String(one.value) === text)
    );
    return option ? { value: option.value } : { error: `No option “${text}”` };
  },
});

/** A folder's element and its open, which a form's summary link calls */
const formRevealers = new WeakMap<Element, () => void>();

/**
 * Says how the container at `elem` shows what it holds (a shut folder opens), for a form's summary
 * link to a field in it.
 * @internal
 */
export const setFormRevealer = (elem: Element, reveal: () => void) => {
  formRevealers.set(elem, reveal);
};

/**
 * Opens every container around `elem` that hides it (a shut folder), outermost last.
 * @internal
 */
export const revealFormChild = (elem: Element) => {
  for (let parent = elem.parentElement; parent; parent = parent.parentElement) {
    formRevealers.get(parent)?.();
  }
};

/** Each field's element and its re-read of a disabled `<fieldset>` around it */
const fieldsetReads = new WeakMap<Element, () => void>();

/**
 * Re-reads, for each field under `root`, whether a disabled `<fieldset>` is around it: what a
 * fieldset calls when it's disabled or enabled and when it adds children. The browser disables a
 * fieldset's native controls, not a field's own stops (a slider's thumb), its label or its state.
 * @internal
 */
export const readFieldsetDisabled = (root: Element) => {
  // Its `disabled` changed, or its fields did: a pass's kept answer may be stale
  clearAncestorReads();
  for (const elem of root.querySelectorAll('.aekField')) fieldsetReads.get(elem)?.();
};

const RESET_ICON =
  '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 8.5a4.5 4.5 0 1 0 1.3-3.7"/><path d="M3.5 2.5v3h3"/></svg>';

/** The roles that take `aria-required` (ARIA 1.2), of the parts a field's message describes */
const REQUIRED_ROLES = new Set(['radiogroup', 'combobox', 'listbox', 'spinbutton', 'textbox']);

const resolveDyn = <T>(value: FieldDyn<T> | undefined, fallback: T) =>
  value === undefined ? fallback : typeof value === 'function' ? (value as () => T)() : value;

const setAttrIf = (elem: Element, name: string, on: boolean, value = '') => {
  if (on) elem.setAttribute(name, value);
  else elem.removeAttribute(name);
};

// p804 D5
/**
 * Makes a field's shell around the control a field built: the label (a `<label for>`
 * its part, or a group's name), the reset button (shown while the value isn't the default), the
 * message line (the hint, or an error with `aria-invalid`), `hidden` / `disabled`, the binding
 * with the field's `onChange`, and the scheduler entry (an outside change flashes).
 * @internal
 */
export const createField = <T>(props: AnyFieldProps<T>, spec: FieldSpec<T>): FieldShell<T> => {
  const { valueKind } = spec;
  const labelFor = spec.labelFor ?? spec.control;
  const messageFor = spec.messageFor ?? [labelFor];
  let hiddenProp = props.hidden;
  let disabledProp = props.disabled;
  let isHidden = false;
  /** Drawn disabled: its own `disabled`, or in a disabled fieldset */
  let isDisabled = false;
  let isOwnDisabled = false;
  let appError: string | null = null;
  let ownError: string | null = null;
  /** A form's check's (`createForm`) */
  let formError: string | null = null;
  let removeEntry: (() => void) | null = null;

  const cmp = CMP({
    class: classes('aekField', props.class),
    attr: { ...props.attr, 'data-kind': spec.kind },
    onRemoveCmp: () => {
      removeEntry?.();
      removeEntry = null;
      fieldsetReads.delete(root);
      schedulerAdopters.delete(root);
      formFields.delete(root);
      fieldMenuEntries.delete(root);
      flash.dispose();
      labelTooltip.cmp.remove();
      labelElem.removeEventListener('click', onLabelClick);
      spec.onRemove?.();
    },
  });
  const root = cmp.elem;
  const controlId = props.id ?? `${cmp.id}__control`;
  const labelId = `${cmp.id}__label`;
  const messageId = `${cmp.id}__message`;

  // The label row: the label and the reset button
  const head = cmp.add({ class: 'aekField__head' });
  const labelElem = document.createElement(
    spec.isGroup || spec.isLabelledBy || spec.isTextOnly ? 'span' : 'label'
  );
  labelElem.className = classes(
    'aekField__label',
    props.labelHidden ? 'aekVisuallyHidden' : null
  ).join(' ');
  labelElem.id = labelId;
  labelElem.textContent = props.label;
  head.elem.append(labelElem);
  const isRequired = Boolean(props.required) && !spec.isMonitor;
  if (isRequired) {
    // Said by the control's `required` / `aria-required`, where its role takes one
    const mark = document.createElement('span');
    mark.className = 'aekField__required';
    mark.setAttribute('aria-hidden', 'true');
    mark.textContent = '*';
    labelElem.append(mark);
  }
  // A `<label for>` focuses its control on a click; a span naming a part does it here
  const onLabelClick = () => {
    if (!isDisabled) labelFor.focus();
  };
  // A text-only control is read after the label, which names nothing: it only takes the id
  if (spec.isTextOnly) labelFor.id = controlId;
  if (spec.isGroup) {
    spec.control.setAttribute('role', spec.groupRole ?? 'group');
    spec.control.setAttribute('aria-labelledby', labelId);
    // What a form's summary link names
    if (!spec.control.id) spec.control.id = controlId;
  } else if (!spec.isTextOnly) {
    labelFor.id = controlId;
    if (spec.isLabelledBy) {
      labelFor.setAttribute('aria-labelledby', labelId);
      labelElem.addEventListener('click', onLabelClick);
    } else {
      labelElem.setAttribute('for', controlId);
    }
  }
  // A cut label's whole text (a long name in a narrow column)
  const labelTooltip = createTooltip({
    anchor: labelElem,
    text: props.label,
    onlyWhenTruncated: true,
  });

  // Its handle comes after the binding: `reset` reads both. A monitor has none.
  const resetButton = spec.isMonitor
    ? null
    : createButton({
        label: `Reset ${props.label}`,
        variant: 'ghost',
        size: 'sm',
        icon: RESET_ICON,
        iconOnly: true,
        class: 'aekField__reset',
        onClick: () => {
          // The value is the default again, which hides the button: the focus goes to the control
          const hadFocus = document.activeElement === resetButton?.cmp.elem;
          field.reset();
          if (hadFocus) labelFor.focus();
        },
      });
  if (resetButton) {
    resetButton.cmp.elem.setAttribute('hidden', '');
    head.add(resetButton.cmp);
  }

  const controlRow = cmp.add({ class: 'aekField__control' });
  controlRow.elem.append(spec.control);

  const message = document.createElement('p');
  message.className = 'aekField__message';
  message.id = messageId;
  message.setAttribute('hidden', '');
  root.append(message);

  const flash = createFlash(spec.flashElem ?? spec.control);

  if (isRequired) {
    for (const part of messageFor) {
      if (part.tagName === 'INPUT' || part.tagName === 'TEXTAREA') {
        part.setAttribute('required', '');
      } else if (REQUIRED_ROLES.has(part.getAttribute('role') ?? '')) {
        part.setAttribute('aria-required', 'true');
      }
    }
  }

  const getError = () => ownError ?? appError ?? formError;
  const drawMessage = () => {
    const error = getError();
    const text = error ?? props.hint ?? '';
    message.textContent = text;
    setAttrIf(message, 'hidden', !text);
    setAttrIf(message, 'data-type', Boolean(text), error ? 'error' : 'hint');
    setAttrIf(root, 'data-invalid', Boolean(error));
    for (const part of messageFor) {
      setAttrIf(part, 'aria-invalid', Boolean(error), 'true');
      setAttrIf(part, 'aria-describedby', Boolean(text), messageId);
    }
  };

  // Its onChange runs only after the creation, when `draw` and `field` exist
  const binding = createBinding<T>({
    ...(props as BindingSource<T> | ReadonlyBindingSource<T>),
    kind: valueKind,
    onChange: (value, change) => {
      draw();
      if (!props.onChange) return;
      // The binding's event object, made for this call, given its field: one object per write
      const event = change as FieldChange<T>;
      event.field = field;
      props.onChange(value, event);
    },
  });
  const defaultValue = valueKind.copy(props.default ?? binding.peek());

  /** Whether the reset button is hidden: written on a change only (a draw runs every frame for a
   * live field whose value changes, D4) */
  let isResetHidden = true;
  const draw = () => {
    spec.draw(binding.peek());
    if (!resetButton) return;
    // Shown (a tab stop) only while the value isn't the default
    const isDefault = valueKind.equals(binding.peek(), defaultValue);
    if (isDefault === isResetHidden) return;
    isResetHidden = isDefault;
    setAttrIf(resetButton.cmp.elem, 'hidden', isDefault);
  };

  const applyDisabled = (own: boolean) => {
    isOwnDisabled = own;
    const on = own || isInDisabledFieldset(root);
    if (on === isDisabled) return;
    isDisabled = on;
    setAttrIf(root, 'data-disabled', on);
    // A group too: its label's text is then an inactive control's (WCAG 1.4.3's exception, which
    // axe reads from the controls a text names with aria-labelledby)
    if (spec.isGroup) setAttrIf(spec.control, 'aria-disabled', on, 'true');
    spec.applyDisabled(on);
    resetButton?.setDisabled(on);
  };

  const applyHidden = (on: boolean) => {
    if (on === isHidden) return;
    isHidden = on;
    setAttrIf(root, 'hidden', on);
    clearAncestorReads();
    // Read once when it shows: it wasn't read while hidden
    if (!on) read(false);
  };

  const readState = () => {
    applyHidden(resolveDyn(hiddenProp, false));
    applyDisabled(resolveDyn(disabledProp, false));
    spec.onRefresh?.();
  };

  const read = (fromRefresh: boolean) => {
    spec.onRead?.(fromRefresh);
    if (binding.sync()) {
      draw();
      if (fromRefresh && !spec.isMonitor) flash.flash();
    }
    spec.onSample?.(binding.peek());
  };

  const field: Field<T> = {
    cmp,
    getValue: () => binding.getValue(),
    setValue: (value, options) => {
      binding.setValue(value, options);
      // A silent write fires nothing, so nothing drew it
      if (options?.silent) draw();
    },
    refresh: () => {
      readState();
      if (!isHidden) read(true);
    },
    reset: () => {
      // Against the bound value, as `setValue`: a field not shown (a tab never opened) was read
      // last before the app changed it, and its kept copy may be the default already
      const synced = binding.sync();
      binding.change(valueKind.copy(defaultValue));
      if (synced) draw();
    },
    setDisabled: (on) => {
      disabledProp = on;
      applyDisabled(on);
    },
    setHidden: (on) => {
      hiddenProp = on;
      applyHidden(on);
    },
    setError: (text) => {
      appError = text;
      drawMessage();
    },
    focus: () => labelFor.focus(),
  };

  fieldsetReads.set(root, () => applyDisabled(isOwnDisabled));
  if (!spec.isMonitor) {
    formFields.set(root, {
      field: field as Field<unknown>,
      label: props.label,
      required: props.required,
      validate: props.validate as FormFieldEntry['validate'],
      setFormError: (text) => {
        if (text === formError) return;
        formError = text;
        drawMessage();
      },
      getError,
      isDisabled: () => isDisabled,
      targetId: (spec.isGroup ? spec.control : labelFor).id,
    });
  }
  const clipboard =
    spec.clipboard === undefined ? getDefaultClipboard(binding.peek()) : spec.clipboard;
  fieldMenuEntries.set(root, {
    label: props.label,
    labelElem,
    isMonitor: Boolean(spec.isMonitor),
    isDisabled: () => isDisabled,
    isDefault: () => valueKind.equals(binding.peek(), defaultValue),
    reset: field.reset,
    getText: clipboard ? () => clipboard.getText(binding.peek()) : null,
    paste:
      clipboard?.parse && !spec.isMonitor
        ? (text) => {
            const result = clipboard.parse?.(text.trim());
            if (!result) return;
            if (result.error !== undefined) {
              ownError = result.error;
              drawMessage();
              return;
            }
            if (ownError !== null) {
              ownError = null;
              drawMessage();
            }
            binding.change(result.value);
          }
        : null,
    copyAs: (clipboard?.copyAs ?? []).map(({ label, getText }) => ({
      label,
      getText: () => getText(binding.peek()),
    })),
  });
  readState();
  drawMessage();
  draw();
  // 'refresh': the scheduler's refresh() and a reveal read it, the tick never does
  const tickInterval = props.interval === 'refresh' ? undefined : props.interval;
  const entry = {
    read,
    readState,
    // The pass's ancestor read: the fields of one folder share it
    isShown: () => root.isConnected && !root.hasAttribute('hidden') && !isInHiddenAncestor(root),
    interval: tickInterval,
  };
  // A live field with nothing to read it shares the page's tick; a held value has nothing to read
  const isBound = props.target !== undefined || props.get !== undefined;
  const scheduler =
    props.scheduler ?? (tickInterval !== undefined && isBound ? getPageScheduler() : undefined);
  if (scheduler) removeEntry = addScheduledBinding(scheduler, entry);
  // Without one of its own, it joins the container's it's added to (the page's it leaves)
  if (!props.scheduler) {
    setSchedulerAdopter(root, (adopted) => {
      removeEntry?.();
      removeEntry = addScheduledBinding(adopted, entry);
    });
  }

  return {
    cmp,
    binding,
    field,
    labelElem,
    isDisabled: () => isDisabled,
    setOwnError: (text) => {
      if (text === ownError) return;
      ownError = text;
      drawMessage();
    },
  };
};
