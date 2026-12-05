// A multiple combobox's picked values (p842 D4): a row each above the input, in the value's order,
// with Move up, Move down and Remove buttons. Each change is one write the field makes, announced
// politely, and the focus stays on the moved row's button, or goes to the next row's Remove (the
// input after the last).
import { announce } from '../../components/Announcer';
import { createButton, type Button } from '../../components/Button';

/** What a field's value rows are made from */
export type ComboboxValuesProps = {
  /** The list's name: the field's label */
  label: string;
  getLabel: (value: string) => string;
  /** A value no option has (a custom one, or an id the options don't know yet) */
  isMissing: (value: string) => boolean;
  missingText: string;
  /** The new values, written as the user's change */
  onChange: (values: string[]) => void;
  /** Where the focus goes when the last row is removed: the input */
  focusInput: () => void;
};

type Action = 'up' | 'down' | 'remove';

const UP_ICON =
  '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 10l4-4 4 4"/></svg>';
const DOWN_ICON =
  '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6l4 4 4-4"/></svg>';
const REMOVE_ICON =
  '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>';

/**
 * A multiple combobox's value rows: `draw(values, isDisabled)` makes them again when they
 * changed (a disabled field's have no buttons).
 * @internal
 */
export const createComboboxValues = (props: ComboboxValuesProps) => {
  const elem = document.createElement('ul');
  elem.className = 'aekCombobox__values';
  elem.setAttribute('aria-label', props.label);
  elem.setAttribute('hidden', '');
  let values: string[] = [];
  let buttons: Button[] = [];
  /** The rows' state last drawn: a draw that would make the same rows does nothing */
  let drawn = '';
  /** The button to focus once the change is drawn */
  let pendingFocus: { value: string; action: Action } | null = null;

  const removeButtons = () => {
    for (const button of buttons) button.cmp.remove();
    buttons = [];
  };

  const act = (index: number, action: Action) => {
    const value = values[index];
    const label = props.getLabel(value);
    const next = [...values];
    if (action === 'remove') {
      next.splice(index, 1);
      const neighbour = values[index + 1] ?? values[index - 1];
      pendingFocus = neighbour === undefined ? null : { value: neighbour, action: 'remove' };
      if (neighbour === undefined) props.focusInput();
      announce(elem, `Removed ${label}`);
    } else {
      const to = action === 'up' ? index - 1 : index + 1;
      if (to < 0 || to >= values.length) return;
      next.splice(index, 1);
      next.splice(to, 0, value);
      // At an end the button is disabled: the focus goes to the row's other move
      const isAtEnd =
        (action === 'up' && to === 0) || (action === 'down' && to === next.length - 1);
      pendingFocus = { value, action: isAtEnd ? (action === 'up' ? 'down' : 'up') : action };
      announce(elem, `Moved ${label} to ${to + 1} of ${next.length}`);
    }
    props.onChange(next);
  };

  const addButton = (
    row: HTMLElement,
    index: number,
    action: Action,
    label: string,
    icon: string,
    disabled: boolean
  ) => {
    const button = createButton({
      label,
      variant: 'ghost',
      size: 'sm',
      icon,
      iconOnly: true,
      // An end's move is still a stop: the focus may be on it when it becomes one
      focusableWhenDisabled: true,
      disabled,
      class: `aekCombobox__${action}`,
      attr: { 'data-action': action },
      onClick: () => act(index, action),
    });
    buttons.push(button);
    row.append(button.cmp.elem);
  };

  const draw = (next: readonly string[], isDisabled: boolean) => {
    const state = JSON.stringify([
      isDisabled,
      next.map((value) => [value, props.getLabel(value), props.isMissing(value)]),
    ]);
    if (state === drawn) return;
    drawn = state;
    const hadFocus = elem.contains(document.activeElement);
    values = [...next];
    removeButtons();
    elem.replaceChildren();
    elem.toggleAttribute('hidden', !values.length);
    values.forEach((value, index) => {
      const label = props.getLabel(value);
      const row = document.createElement('li');
      row.className = 'aekCombobox__value';
      row.dataset.value = value;
      const text = document.createElement('span');
      text.className = 'aekCombobox__valueLabel';
      text.textContent = label;
      row.append(text);
      if (props.isMissing(value)) {
        const missing = document.createElement('span');
        missing.className = 'aekCombobox__missing';
        missing.textContent = props.missingText;
        row.append(missing);
      }
      if (!isDisabled) {
        addButton(row, index, 'up', `Move ${label} up`, UP_ICON, index === 0);
        addButton(row, index, 'down', `Move ${label} down`, DOWN_ICON, index === values.length - 1);
        addButton(row, index, 'remove', `Remove ${label}`, REMOVE_ICON, false);
      }
      elem.append(row);
    });
    const focus = pendingFocus;
    pendingFocus = null;
    if (!focus && !hadFocus) return;
    const row = focus
      ? [...elem.children].find((one) => (one as HTMLElement).dataset.value === focus.value)
      : undefined;
    const target = row?.querySelector<HTMLElement>(`[data-action="${focus?.action}"]`);
    // A row taken away under the focus (a change from outside): the input has it then
    if (target) target.focus();
    else if (hadFocus) props.focusInput();
  };

  return {
    elem,
    draw,
    dispose: removeButtons,
  };
};
