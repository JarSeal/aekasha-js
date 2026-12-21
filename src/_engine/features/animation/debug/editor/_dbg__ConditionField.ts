// p387 Phase 3 (section 1, N6)
/**
 * The animation editor's condition field: the kit's text field for a graph's condition (a row's
 * `when`, a Phrase's `stopWhen`) or value expression (a weight, a speed, a blend space's axis, a
 * `turn`, `AIM_YAW`'s `yaw`), checked as typed against the graph (`checkConditionText`: the error
 * under it, "At 16: no Fact, Var or built-in 'sped'", and a line of the text with that column
 * marked) and with completions at the caret in a listbox anchored to it (the combobox pattern on
 * the kit's combobox list: the input `role="combobox"`, `aria-autocomplete="list"`,
 * `aria-expanded`, while open `aria-controls` and `aria-activedescendant`). The list opens as a
 * word is typed where an operand goes (not once the word is a whole name), after `==` / `!=` of
 * an enum Fact and in its quote; Down opens it anywhere a completion goes, Up and Down move,
 * Enter or Tab takes the active one, Escape (the overlay stack's entry) closes it, a blur or a
 * caret moved by a click or the arrows too. Taking one is typing: written on Enter or a blur as
 * the text field writes, one change. A broken text is written all the same (the draft holds it,
 * the graph's problems list it). Single line. The pure part: `_dbg__ConditionCompletions.ts`.
 */
import { pushOverlay, swallowNextKeyUp } from '../../../../ui/overlays/OverlayStack';
import type { ComboboxOption } from '../../../../ui/forms/combobox/ComboboxField';
import { createComboboxList, type ComboboxList } from '../../../../ui/forms/combobox/ComboboxList';
import {
  createTextField,
  type TextField,
  type TextFieldProps,
} from '../../../../ui/forms/TextField';
import {
  applyConditionCompletion,
  checkConditionText,
  getConditionCompletions,
  type ConditionCheck,
  type ConditionCompletions,
  type ConditionContext,
} from './_dbg__ConditionCompletions';
import styles from './AnimationEditor.module.scss';

/** What `createConditionField` makes a condition field from: a text field's props (single line;
 * its `setError` is the check's) */
export type ConditionFieldProps = TextFieldProps & {
  /** What the text may name (`createConditionContext` over the graph), read at each check and
   * completion; null: no graph, no check or completion */
  getContext: () => ConditionContext | null;
  /** An empty text is no error (a row's `when`: the row holds) */
  isOptional?: boolean;
};

/** A condition field's handle: the text field's, a refresh checking the text again */
export type ConditionField = TextField & {
  /** The text's error now, or null */
  getCheck: () => ConditionCheck | null;
};

/** The marked line's reach either side of the column, characters */
const WHERE_REACH = 32;
/** The most completions the list shows */
const MAX_SHOWN = 60;

/**
 * Creates a condition field (see the module's header): the kit's text field with the check and
 * the completions.
 */
export const createConditionField = (props: ConditionFieldProps): ConditionField => {
  let completions: ConditionCompletions | null = null;
  let list: ComboboxList | null = null;
  let removeEntry: ((returnFocus?: boolean) => void) | null = null;
  let lastText: string | null = null;
  let lastContext: ConditionContext | null = null;
  let lastCheck: ConditionCheck | null = null;

  const field = createTextField({
    ...props,
    multiline: false,
    type: 'text',
    onInput: (text) => {
      props.onInput?.(text);
      check();
      updateList(false);
    },
  });
  const root = field.cmp.elem;
  const input = root.querySelector<HTMLInputElement>('.aekTextField__input')!;
  const box = root.querySelector<HTMLElement>('.aekField__box')!;
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-expanded', 'false');
  input.setAttribute('autocomplete', 'off');
  input.setAttribute('spellcheck', 'false');

  // The text with the error's column marked: what the message says, for the eyes
  const where = field.cmp.add({
    tag: 'div',
    class: styles.conditionWhere,
    attr: { 'aria-hidden': 'true', 'data-condition-where': '' },
    onRemoveCmp: () => dispose(),
  });
  where.elem.setAttribute('hidden', '');

  const drawWhere = (text: string, result: ConditionCheck | null) => {
    const elem = where.elem;
    elem.replaceChildren();
    if (!result) {
      elem.setAttribute('hidden', '');
      return;
    }
    elem.removeAttribute('hidden');
    const at = Math.min(result.column - 1, text.length);
    const start = Math.max(0, at - WHERE_REACH);
    const end = Math.min(text.length, at + 1 + WHERE_REACH);
    const mark = document.createElement('mark');
    // Past the end: a space marks where the text stops short
    mark.textContent = at < text.length ? text[at] : ' ';
    elem.append(
      `${start > 0 ? '…' : ''}${text.slice(start, at)}`,
      mark,
      `${text.slice(at + 1, end)}${end < text.length ? '…' : ''}`
    );
  };

  const check = () => {
    const text = input.value;
    const context = props.getContext();
    if (text === lastText && context === lastContext) return;
    lastText = text;
    lastContext = context;
    lastCheck =
      !context || (props.isOptional && !text.trim()) ? null : checkConditionText(text, context);
    field.setError(lastCheck ? `At ${lastCheck.column}: ${lastCheck.reason}` : null);
    drawWhere(text, lastCheck);
  };

  // --- The list ---

  const getList = () =>
    (list ??= createComboboxList({
      id: `${input.id}__completions`,
      label: `${props.label}: completions`,
      parent: box.parentElement ?? root,
      anchor: box,
      getOptions: (): ComboboxOption[] =>
        (completions?.items ?? []).map((item, i) => ({
          value: String(i),
          label: item.label,
          description: item.description,
          group: item.group,
        })),
      getCurrent: () => null,
      isExcluded: () => false,
      maxShown: MAX_SHOWN,
      emptyText: 'No completions',
      autoSelect: false,
      onPick: (option) => takeCompletion(Number(option.value)),
      onActiveChange: (id) => {
        if (id) input.setAttribute('aria-activedescendant', id);
        else input.removeAttribute('aria-activedescendant');
      },
    }));

  const isListOpen = () => list?.isOpen() ?? false;

  const setExpanded = (isOpen: boolean) => {
    input.setAttribute('aria-expanded', String(isOpen));
    if (isOpen) input.setAttribute('aria-controls', getList().list.id);
    else input.removeAttribute('aria-controls');
  };

  const closeList = () => {
    if (!isListOpen()) return;
    list!.close();
    setExpanded(false);
    removeEntry?.(false);
    removeEntry = null;
  };

  const openList = () => {
    getList().open('', { activeEdge: 1 });
    setExpanded(true);
    removeEntry ??= pushOverlay({ elem: root, close: closeList });
  };

  /** The completions at the caret: shown when asked (Down) or, as typed, when there's a word that
   * isn't a whole name yet, or a quoted name goes there */
  const updateList = (isAsked: boolean) => {
    const context = props.getContext();
    const caret = input.selectionStart ?? input.value.length;
    completions = context ? getConditionCompletions(input.value, caret, context) : null;
    const items = completions?.items ?? [];
    const isWhole = items.some((item) => item.insert === completions!.prefix);
    const isShown =
      items.length > 0 &&
      (isAsked || completions!.isQuoted || (completions!.prefix !== '' && !isWhole));
    if (isShown) openList();
    else closeList();
    return isShown;
  };

  const takeCompletion = (index: number) => {
    const item = completions?.items[index];
    if (!completions || !item) return;
    const { text, caret } = applyConditionCompletion(input.value, completions, item);
    closeList();
    input.value = text;
    input.setSelectionRange(caret, caret);
    // Typing: the text field's draft of it, and the check and list again
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
  };

  /** A key the field used: no default, no further, its keyup swallowed */
  const stopKey = (e: KeyboardEvent) => {
    e.preventDefault();
    e.stopPropagation();
    swallowNextKeyUp(e.key);
  };

  // On the box, in the capture phase: before the input's own (the text field's Enter writes)
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.target !== input || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
    const isOpen = isListOpen();
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (isOpen) getList().move(e.key);
      else if (e.key === 'ArrowDown') updateList(true);
      if (isOpen || e.key === 'ArrowDown') stopKey(e);
      return;
    }
    if (!isOpen) return;
    const active = getList().getActive();
    if ((e.key === 'Enter' || e.key === 'Tab') && active) {
      stopKey(e);
      takeCompletion(Number(active.value));
    } else if (e.key === 'Escape') {
      // Outside a HUD root (the overlay stack takes it first under one)
      stopKey(e);
      closeList();
    } else if (
      e.key === 'Enter' ||
      e.key === 'Tab' ||
      e.key === 'ArrowLeft' ||
      e.key === 'ArrowRight' ||
      e.key === 'Home' ||
      e.key === 'End'
    ) {
      // The caret leaves the word; Enter without an active one writes
      closeList();
    }
  };
  const onClick = () => closeList();
  const onBlur = () => closeList();
  box.addEventListener('keydown', onKeyDown, true);
  input.addEventListener('click', onClick);
  input.addEventListener('blur', onBlur);

  const dispose = () => {
    box.removeEventListener('keydown', onKeyDown, true);
    input.removeEventListener('click', onClick);
    input.removeEventListener('blur', onBlur);
    closeList();
    list?.dispose();
    list = null;
  };

  check();
  return {
    ...field,
    refresh: () => {
      field.refresh();
      check();
    },
    setValue: (value, options) => {
      field.setValue(value, options);
      check();
    },
    reset: () => {
      field.reset();
      check();
    },
    getCheck: () => lastCheck,
  };
};
