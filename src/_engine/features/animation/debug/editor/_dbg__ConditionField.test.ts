import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createHudRoot, getHUDRootCMP } from '../../../../ui/core/HUD';
import { countListeners, dispatchKey, stubKitDomAsync } from '../../../../ui/testing/KitDom';
import type { AnimGraphDef } from '../../graph/AnimGraphTypes';
import { createConditionContext, type ConditionContext } from './_dbg__ConditionCompletions';
import { createConditionField, type ConditionFieldProps } from './_dbg__ConditionField';

beforeAll(async () => {
  await stubKitDomAsync();
  createHudRoot({ slot: document.getElementById('hudSlot')! });
});

const removers: (() => void)[] = [];
afterEach(() => {
  while (removers.length) removers.pop()!();
});

const GRAPH: Pick<AnimGraphDef, 'facts' | 'vars'> = {
  facts: {
    speed: { type: 'NUMBER' },
    speedRatio: { type: 'NUMBER' },
    isGrounded: { type: 'BOOL' },
    locomotionState: { type: 'ENUM', names: ['IDLE', 'WALK', 'JUMP'] },
  },
  vars: { airborne: { type: 'BOOL' } },
};

/** A condition field bound to `target.when` in the HUD root, its writes counted */
const makeField = (props: Partial<ConditionFieldProps> = {}, start = 'speed > 0.2') => {
  const target = { when: start };
  const writes: string[] = [];
  let context: ConditionContext | null = createConditionContext(GRAPH);
  const field = createConditionField({
    label: 'When',
    target,
    key: 'when',
    getContext: () => context,
    onChange: (value, { last }) => {
      if (last) writes.push(value);
    },
    ...props,
  } as ConditionFieldProps);
  getHUDRootCMP().add(field.cmp);
  removers.push(() => field.cmp.remove());
  const root = field.cmp.elem;
  const input = root.querySelector<HTMLInputElement>('.aekTextField__input')!;
  const message = root.querySelector<HTMLElement>('.aekField__message')!;
  const where = root.querySelector<HTMLElement>('[data-condition-where]')!;
  const type = (text: string, caret = text.length) => {
    input.value = text;
    input.setSelectionRange(caret, caret);
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
  };
  const key = (name: string) => dispatchKey(input, 'keydown', name);
  const listbox = () => {
    const id = input.getAttribute('aria-controls');
    return id ? document.getElementById(id) : null;
  };
  const labels = () =>
    [...(listbox()?.querySelectorAll('.aekCombobox__optionLabel') ?? [])].map(
      (label) => label.textContent
    );
  const active = () => {
    const id = input.getAttribute('aria-activedescendant');
    return id
      ? document.getElementById(id)?.querySelector('.aekCombobox__optionLabel')?.textContent
      : null;
  };
  const setContext = (next: ConditionContext | null) => {
    context = next;
  };
  return {
    field,
    target,
    writes,
    root,
    input,
    message,
    where,
    type,
    key,
    listbox,
    labels,
    active,
    setContext,
  };
};

describe('the condition field', () => {
  it('is a combobox with autocomplete list, closed at first, the bound text checked', () => {
    const { input, message, where, field } = makeField();
    expect(input.getAttribute('role')).toBe('combobox');
    expect(input.getAttribute('aria-autocomplete')).toBe('list');
    expect(input.getAttribute('aria-expanded')).toBe('false');
    expect(input.hasAttribute('aria-controls')).toBe(false);
    expect(input.value).toBe('speed > 0.2');
    expect(message.hasAttribute('hidden')).toBe(true);
    expect(where.hasAttribute('hidden')).toBe(true);
    expect(field.getCheck()).toBeNull();
  });

  it('checks as typed: the error under it with its column, the text with the column marked', () => {
    const { input, message, where, type, field } = makeField();
    type('speed > 0.2 && sped');
    expect(message.textContent).toBe("At 16: no Fact, Var or built-in 'sped'");
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('aria-describedby')).toBe(message.id);
    expect(where.hasAttribute('hidden')).toBe(false);
    expect(where.querySelector('mark')?.textContent).toBe('s');
    expect(where.textContent).toBe('speed > 0.2 && sped');
    expect(field.getCheck()).toEqual({ column: 16, reason: "no Fact, Var or built-in 'sped'" });
    // Past the end: a space marks it
    type('speed >');
    expect(message.textContent).toBe('At 8: unexpected the end');
    expect(where.querySelector('mark')?.textContent).toBe(' ');
    type('speed > 1');
    expect(message.hasAttribute('hidden')).toBe(true);
    expect(input.hasAttribute('aria-invalid')).toBe(false);
    expect(where.hasAttribute('hidden')).toBe(true);
  });

  it('a long text is cut to the reach around the column', () => {
    const { where, type } = makeField();
    type(`${'speed > 1 && '.repeat(6)}sped${' && speed > 1'.repeat(6)}`);
    const text = where.textContent!;
    expect(text.startsWith('…')).toBe(true);
    expect(text.endsWith('…')).toBe(true);
    expect(where.querySelector('mark')?.textContent).toBe('s');
    expect(text.length).toBe(1 + 32 + 1 + 32 + 1);
  });

  it('an empty text: an error unless optional', () => {
    const required = makeField({}, '');
    expect(required.message.textContent).toBe('At 1: a condition is needed');
    const optional = makeField({ isOptional: true }, '');
    expect(optional.message.hasAttribute('hidden')).toBe(true);
  });

  it('checks again on a refresh when the graph changed (no context: no check)', () => {
    const { field, message, setContext } = makeField({}, 'airborne && speed > 1');
    expect(message.hasAttribute('hidden')).toBe(true);
    setContext(createConditionContext({ facts: GRAPH.facts }));
    field.refresh();
    expect(message.textContent).toBe("At 1: no Fact, Var or built-in 'airborne'");
    setContext(null);
    field.refresh();
    expect(message.hasAttribute('hidden')).toBe(true);
  });

  it('opens as a word is typed, the first active; Down and Up move; Enter takes it', () => {
    const { input, type, key, labels, active, listbox, target, writes } = makeField({}, '');
    type('spe');
    expect(input.getAttribute('aria-expanded')).toBe('true');
    expect(listbox()?.getAttribute('role')).toBe('listbox');
    expect(labels()).toEqual(['speed', 'speedRatio']);
    expect(active()).toBe('speed');
    key('ArrowDown');
    expect(active()).toBe('speedRatio');
    key('ArrowUp');
    expect(active()).toBe('speed');
    key('ArrowDown');
    key('Enter');
    expect(input.value).toBe('speedRatio');
    expect(input.selectionStart).toBe(10);
    expect(input.getAttribute('aria-expanded')).toBe('false');
    expect(input.hasAttribute('aria-controls')).toBe(false);
    expect(input.hasAttribute('aria-activedescendant')).toBe(false);
    expect(listbox()).toBeNull();
    // Taking it is typing: Enter then writes, once
    expect(writes).toEqual([]);
    key('Enter');
    expect(target.when).toBe('speedRatio');
    expect(writes).toEqual(['speedRatio']);
  });

  it("doesn't open on a whole name, after a name or a number; Down opens it where one goes", () => {
    const { type, key, labels, input } = makeField({}, '');
    type('speed');
    expect(input.getAttribute('aria-expanded')).toBe('false');
    type('speed > 1');
    expect(input.getAttribute('aria-expanded')).toBe('false');
    key('ArrowDown');
    expect(input.getAttribute('aria-expanded')).toBe('false');
    type('speed > ');
    key('ArrowDown');
    expect(input.getAttribute('aria-expanded')).toBe('true');
    expect(labels()).toHaveLength(4 + 1 + 4 + 5 + 2);
  });

  it("Tab takes the active one; a function's caret goes in its parentheses", () => {
    const { type, key, input } = makeField({}, '');
    type('speed > 1 && cl');
    key('Tab');
    expect(input.value).toBe('speed > 1 && clamp(');
    expect(input.selectionStart).toBe(19);
    expect(input.getAttribute('aria-expanded')).toBe('false');
  });

  it("an enum Fact's names after == and in the quote", () => {
    const { type, key, labels, input } = makeField({}, '');
    type('locomotionState == ');
    expect(labels()).toEqual(["'IDLE'", "'WALK'", "'JUMP'"]);
    type("locomotionState == 'W");
    expect(labels()).toEqual(["'WALK'"]);
    key('Enter');
    expect(input.value).toBe("locomotionState == 'WALK'");
  });

  it('Escape closes the list and keeps the text; a second puts the bound text back', () => {
    const { type, key, input, target } = makeField();
    type('speed > 0.2 && is');
    expect(input.getAttribute('aria-expanded')).toBe('true');
    key('Escape');
    expect(input.getAttribute('aria-expanded')).toBe('false');
    expect(input.value).toBe('speed > 0.2 && is');
    key('Escape');
    expect(input.value).toBe('speed > 0.2');
    expect(target.when).toBe('speed > 0.2');
  });

  it('a caret moved by the arrows, a click or a blur closes it', () => {
    const { type, key, input } = makeField({}, '');
    type('spe');
    key('ArrowLeft');
    expect(input.getAttribute('aria-expanded')).toBe('false');
    type('spe');
    input.dispatchEvent(new window.Event('click', { bubbles: true }));
    expect(input.getAttribute('aria-expanded')).toBe('false');
    type('spe');
    input.dispatchEvent(new window.Event('blur'));
    expect(input.getAttribute('aria-expanded')).toBe('false');
  });

  it('a click on an option takes it', () => {
    const { type, listbox, input } = makeField({}, '');
    type('is');
    const option = listbox()!.querySelector<HTMLElement>('.aekCombobox__option')!;
    option.dispatchEvent(new window.Event('click', { bubbles: true }));
    expect(input.value).toBe('isGrounded');
  });

  it('removed while open: its listbox, listeners and overlay entry gone', () => {
    const { field, type, root, input, listbox } = makeField({}, '');
    const box = root.querySelector('.aekField__box')!;
    const before = countListeners(box, 'keydown');
    type('spe');
    const list = listbox()!;
    field.cmp.remove();
    removers.pop();
    expect(list.isConnected).toBe(false);
    expect(countListeners(box, 'keydown')).toBe(before - 1);
    expect(countListeners(input, 'click')).toBe(0);
    // No entry left on the stack: Escape elsewhere goes on
    const other = makeField();
    other.type('speed > 0.2 && sp');
    other.key('Escape');
    expect(other.input.getAttribute('aria-expanded')).toBe('false');
  });
});
