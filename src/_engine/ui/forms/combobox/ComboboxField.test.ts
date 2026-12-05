import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createHudRoot, getHUDRootCMP } from '../../core/HUD';
import {
  countListeners,
  dispatchKey,
  dispatchPointer,
  stubKitDomAsync,
} from '../../testing/KitDom';
import type { FieldChange } from '../Field';
import { createForm } from '../Form';
import { createComboboxField, type ComboboxFieldProps, type ComboboxOption } from './ComboboxField';

beforeAll(async () => {
  await stubKitDomAsync();
  createHudRoot({ slot: document.getElementById('hudSlot')! });
});

const removers: (() => void)[] = [];
afterEach(() => {
  while (removers.length) removers.pop()!();
  vi.useRealTimers();
});

const CAMERAS: ComboboxOption[] = [
  { value: 'mainCam', label: 'Main camera', description: 'mainCam · cameras/', group: 'Scene' },
  { value: 'topCam', label: 'Top view', description: 'topCam · cameras/', group: 'Scene' },
  {
    value: 'orbitCam',
    label: 'Orbit',
    group: 'Shared',
    keywords: ['debug', 'cameras'],
  },
  { value: 'lockedCam', label: 'Locked camera', group: 'Shared', disabled: true },
  { value: 'chaseCam', label: 'Chase camera', group: 'Shared' },
];

type Change = { value: unknown; prev: unknown; last: boolean; source: string };

/** A combobox bound to `target.value`, in the HUD root, with its onChange calls */
const makeCombobox = <M extends boolean = false>(
  props: Partial<ComboboxFieldProps<M>> = {},
  start: unknown = 'mainCam'
) => {
  const target = { value: start };
  const calls: Change[] = [];
  const field = createComboboxField<M>({
    label: 'Camera',
    target,
    key: 'value',
    options: CAMERAS,
    onChange: (value: unknown, { prev, last, source }: FieldChange<unknown>) =>
      calls.push({ value, prev, last, source }),
    ...props,
  } as ComboboxFieldProps<M>);
  getHUDRootCMP().add(field.cmp);
  removers.push(() => field.cmp.remove());
  const root = field.cmp.elem;
  const input = root.querySelector<HTMLInputElement>('.aekCombobox__input')!;
  const toggle = root.querySelector<HTMLButtonElement>('.aekCombobox__toggle')!;
  const missing = root.querySelector<HTMLElement>('.aekCombobox__missing')!;
  // Without the Popover API (linkedom) showAnchored moves the popup to the HUD root
  const list = () => document.querySelector<HTMLElement>('#hudRoot .aekCombobox__list');
  const status = () => document.querySelector('#hudRoot .aekCombobox__status')?.textContent;
  const rows = () => [...(list()?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])];
  const labels = () =>
    rows().map((row) => row.querySelector('.aekCombobox__optionLabel')!.textContent);
  const active = () => {
    const id = input.getAttribute('aria-activedescendant');
    return id
      ? document.getElementById(id)?.querySelector('.aekCombobox__optionLabel')?.textContent
      : null;
  };
  const type = (text: string) => {
    input.value = text;
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
  };
  const key = (name: string, init = {}) => dispatchKey(input, 'keydown', name, init);
  return {
    field,
    target,
    calls,
    root,
    input,
    toggle,
    missing,
    list,
    status,
    rows,
    labels,
    active,
    type,
    key,
  };
};

const user = (value: unknown, prev: unknown) => ({ value, prev, last: true, source: 'user' });

describe('the combobox field (p842 D4)', () => {
  it('is a labelled combobox input showing the value’s label', () => {
    const { root, input, toggle, list } = makeCombobox({ placeholder: 'Pick a camera' });
    expect(root.getAttribute('data-kind')).toBe('combobox');
    expect(input.getAttribute('role')).toBe('combobox');
    expect(input.getAttribute('aria-autocomplete')).toBe('list');
    expect(input.getAttribute('aria-expanded')).toBe('false');
    // Only while the listbox is in the document
    expect(input.hasAttribute('aria-controls')).toBe(false);
    expect(root.querySelector('label')!.getAttribute('for')).toBe(input.id);
    expect(input.value).toBe('Main camera');
    expect(input.getAttribute('placeholder')).toBe('Pick a camera');
    expect(toggle.getAttribute('tabindex')).toBe('-1');
    expect(toggle.getAttribute('aria-label')).toBe('Camera options');
    expect(list()).toBeNull();
  });

  it('typing filters and marks; the first match is active and Enter picks it', () => {
    const { input, target, calls, type, key, list, labels, active, status } = makeCombobox();
    input.focus();
    type('cha');
    expect(input.getAttribute('aria-expanded')).toBe('true');
    expect(input.getAttribute('aria-controls')).toBe(list()!.id);
    expect(list()!.getAttribute('aria-label')).toBe('Camera');
    expect(labels()).toEqual(['Chase camera']);
    expect(list()!.querySelector('mark.aekMark')!.textContent).toBe('Cha');
    expect(active()).toBe('Chase camera');
    expect(status()).toBe('1 match');
    const enter = key('Enter');
    expect(enter.defaultPrevented).toBe(true);
    expect(target.value).toBe('chaseCam');
    expect(input.value).toBe('Chase camera');
    expect(calls).toEqual([user('chaseCam', 'mainCam')]);
    expect(list()).toBeNull();
    expect(input.getAttribute('aria-expanded')).toBe('false');
    expect(input.hasAttribute('aria-activedescendant')).toBe(false);
  });

  it('matches the letters in order, the value and the keywords; the best first in each group', () => {
    const { input, type, labels } = makeCombobox();
    input.focus();
    // "camera" in three labels (an earlier match first) and Orbit's keywords, the groups in their
    // first order
    type('camera');
    expect(labels()).toEqual(['Main camera', 'Chase camera', 'Locked camera', 'Orbit']);
    type('topcam');
    // The value `topCam`
    expect(labels()).toEqual(['Top view']);
    type('debug');
    expect(labels()).toEqual(['Orbit']);
    type('zzz');
    expect(labels()).toEqual([]);
    expect(document.querySelector('#hudRoot .aekCombobox__status')!.textContent).toBe('No matches');
  });

  it('draws the groups as named groups, the current value dotted', () => {
    const { input, key, list, rows } = makeCombobox();
    input.focus();
    key('ArrowDown');
    const groups = [...list()!.querySelectorAll('[role="group"]')];
    expect(
      groups.map(
        (group) => document.getElementById(group.getAttribute('aria-labelledby')!)!.textContent
      )
    ).toEqual(['Scene', 'Shared']);
    expect(rows()[0].hasAttribute('data-current')).toBe(true);
    expect(rows()[3].getAttribute('aria-disabled')).toBe('true');
  });

  it('Down opens on the value and moves, wrapping over disabled options; Up opens on the last', () => {
    const { input, key, active, list } = makeCombobox({}, 'topCam');
    input.focus();
    key('ArrowDown');
    expect(active()).toBe('Top view');
    key('ArrowDown');
    expect(active()).toBe('Orbit');
    key('ArrowDown');
    // Locked camera is disabled
    expect(active()).toBe('Chase camera');
    key('ArrowDown');
    expect(active()).toBe('Main camera');
    key('ArrowUp', { altKey: true });
    expect(list()).toBeNull();
    const { input: other, key: otherKey, active: otherActive } = makeCombobox({}, '');
    other.focus();
    otherKey('ArrowUp');
    expect(otherActive()).toBe('Chase camera');
  });

  it('Alt+Down opens without an active option; the arrows’ keyups go no further', () => {
    const { input, key, active, list } = makeCombobox();
    input.focus();
    const down = key('ArrowDown', { altKey: true });
    expect(down.defaultPrevented).toBe(true);
    expect(list()).not.toBeNull();
    expect(active()).toBeNull();
    expect(dispatchKey(input, 'keyup', 'ArrowDown').defaultPrevented).toBe(false);
  });

  it('Escape closes the list, then puts the value’s text back, then goes on', () => {
    const { input, target, type, list, calls } = makeCombobox();
    input.focus();
    type('orb');
    const hud = getHUDRootCMP().elem;
    expect(dispatchKey(input, 'keydown', 'Escape').defaultPrevented).toBe(true);
    expect(list()).toBeNull();
    expect(input.value).toBe('orb');
    expect(dispatchKey(input, 'keydown', 'Escape').defaultPrevented).toBe(true);
    expect(input.value).toBe('Main camera');
    expect(target.value).toBe('mainCam');
    expect(calls).toEqual([]);
    // Nothing left: a dialog's Escape would close it
    expect(dispatchKey(hud, 'keydown', 'Escape').defaultPrevented).toBe(false);
  });

  it('a pointer: the toggle opens and closes, a hover makes an option active, a click picks', () => {
    const { input, toggle, target, list, rows, active } = makeCombobox();
    dispatchPointer(toggle, 'click');
    expect(document.activeElement).toBe(input);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(rows()).toHaveLength(5);
    dispatchPointer(rows()[2], 'pointermove');
    expect(active()).toBe('Orbit');
    // A disabled option isn't picked
    dispatchPointer(rows()[3], 'click');
    expect(list()).not.toBeNull();
    dispatchPointer(rows()[2], 'click');
    expect(target.value).toBe('orbitCam');
    expect(list()).toBeNull();
    dispatchPointer(toggle, 'click');
    dispatchPointer(toggle, 'click');
    expect(list()).toBeNull();
  });

  it('typed text: an option’s label or value is written on Enter or a blur, case ignored', () => {
    const { input, target, type, key, calls } = makeCombobox({ allowCustom: false });
    input.focus();
    type('top view');
    // The first match is active: Enter picks it
    key('Enter');
    expect(target.value).toBe('topCam');
    input.focus();
    type('ORBITCAM');
    input.blur();
    expect(target.value).toBe('orbitCam');
    expect(input.value).toBe('Orbit');
    input.focus();
    type('');
    key('Enter');
    expect(target.value).toBe('');
    expect(calls.map(({ value }) => value)).toEqual(['topCam', 'orbitCam', '']);
  });

  it('a text no option has: its error and the text kept on Enter, put back on a blur', () => {
    const { root, input, target, type, key } = makeCombobox();
    input.focus();
    type('zzz');
    key('Enter');
    expect(target.value).toBe('mainCam');
    expect(input.value).toBe('zzz');
    expect(root.querySelector('.aekField__message')!.textContent).toBe('No option “zzz”');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    input.blur();
    expect(input.value).toBe('Main camera');
    expect(input.hasAttribute('aria-invalid')).toBe(false);
  });

  it('allowCustom: keeps a typed value, marked not found; typing makes no option active', () => {
    vi.useFakeTimers();
    const { input, target, type, key, active, missing } = makeCombobox({ allowCustom: true });
    expect(missing.hasAttribute('hidden')).toBe(true);
    input.focus();
    type('cam');
    expect(active()).toBeNull();
    type('newCam');
    key('Enter');
    expect(target.value).toBe('newCam');
    expect(input.value).toBe('newCam');
    expect(missing.hasAttribute('hidden')).toBe(false);
    expect(missing.textContent).toBe('not found');
    vi.advanceTimersByTime(50);
    const region = getHUDRootCMP().elem.querySelector(':scope > [role="status"]');
    expect(region!.textContent).toBe('newCam: not found');
  });

  it('lists at most maxShown, the best ones, and says how many matched', () => {
    const { input, type, labels, status } = makeCombobox({ maxShown: 2 });
    input.focus();
    type('cam');
    expect(labels()).toHaveLength(2);
    expect(status()).toBe('2 of 5 — type to narrow');
  });

  it('asks for a preview when its option first shows, and keeps it', async () => {
    const preview = vi.fn(async () => {
      const img = document.createElement('img');
      img.setAttribute('alt', '');
      return img as HTMLElement;
    });
    const never = vi.fn(async () => null);
    const { input, type, key, rows } = makeCombobox({
      options: [
        { value: 'a', label: 'Alpha', preview },
        { value: 'b', label: 'Beta', preview: never },
      ],
    });
    input.focus();
    type('alp');
    expect(preview).toHaveBeenCalledTimes(1);
    expect(never).not.toHaveBeenCalled();
    await Promise.resolve();
    await Promise.resolve();
    const slot = rows()[0].querySelector('.aekCombobox__preview')!;
    expect(slot.getAttribute('aria-hidden')).toBe('true');
    expect(slot.querySelector('img')).not.toBeNull();
    key('Escape');
    type('alph');
    expect(preview).toHaveBeenCalledTimes(1);
    expect(rows()[0].querySelector('.aekCombobox__preview img')).not.toBeNull();
  });

  it('a getter’s options are read again: a refresh redraws the label', () => {
    const options = [{ value: 'x', label: 'Old' }];
    const { field, input } = makeCombobox({ options: () => options }, 'x');
    expect(input.value).toBe('Old');
    options[0] = { value: 'x', label: 'New' };
    field.refresh();
    expect(input.value).toBe('New');
  });

  it('readonly: a monitor of the label', () => {
    const field = createComboboxField({
      label: 'Camera',
      get: () => 'topCam',
      readonly: true,
      options: CAMERAS,
    });
    removers.push(() => field.cmp.remove());
    expect(field.cmp.elem.querySelector('.aekMonitor')!.textContent).toBe('Top view');
  });

  it('disabled: the input and the toggle; disabling closes the list and settles the text', () => {
    const { field, input, toggle, type, list, target } = makeCombobox();
    input.focus();
    type('orbit');
    field.setDisabled(true);
    expect(list()).toBeNull();
    expect(target.value).toBe('orbitCam');
    expect(input.hasAttribute('disabled')).toBe(true);
    expect(toggle.hasAttribute('disabled')).toBe(true);
  });

  it('removed mid-typing: no listener, overlay entry or popup left', () => {
    const { field, input, toggle, type } = makeCombobox();
    input.focus();
    type('cam');
    field.cmp.remove();
    expect(countListeners(input)).toBe(0);
    expect(countListeners(toggle)).toBe(0);
    expect(document.querySelector('.aekCombobox__popup')).toBeNull();
    expect(dispatchKey(getHUDRootCMP().elem, 'keydown', 'Escape').defaultPrevented).toBe(false);
  });
});

describe('the combobox field with multiple', () => {
  const makeMultiple = (props: Partial<ComboboxFieldProps<true>> = {}, start = ['topCam']) =>
    makeCombobox<true>({ multiple: true, ...props }, start);
  const valueRows = (root: HTMLElement) => [
    ...root.querySelectorAll<HTMLElement>('.aekCombobox__value'),
  ];
  const rowLabels = (root: HTMLElement) =>
    valueRows(root).map((row) => row.querySelector('.aekCombobox__valueLabel')!.textContent);
  const button = (root: HTMLElement, index: number, action: string) =>
    valueRows(root)[index].querySelector<HTMLButtonElement>(`[data-action="${action}"]`)!;

  it('draws a row per value above the input, in a list named by the label', () => {
    const { root, input } = makeMultiple({}, ['topCam', 'ghostCam']);
    const values = root.querySelector('.aekCombobox__values')!;
    expect(values.tagName).toBe('UL');
    expect(values.getAttribute('aria-label')).toBe('Camera');
    expect(rowLabels(root)).toEqual(['Top view', 'ghostCam']);
    expect(valueRows(root)[1].querySelector('.aekCombobox__missing')!.textContent).toBe(
      'not found'
    );
    expect(input.value).toBe('');
    expect(button(root, 0, 'up').getAttribute('aria-disabled')).toBe('true');
    expect(button(root, 1, 'down').getAttribute('aria-disabled')).toBe('true');
    expect(button(root, 0, 'remove').getAttribute('aria-label')).toBe('Remove Top view');
  });

  it('a pick adds the value, empties the input and keeps the list open without it', () => {
    const { root, input, target, type, key, labels, calls } = makeMultiple();
    input.focus();
    type('main');
    key('Enter');
    expect(target.value).toEqual(['topCam', 'mainCam']);
    expect(calls).toEqual([user(['topCam', 'mainCam'], ['topCam'])]);
    expect(input.value).toBe('');
    expect(rowLabels(root)).toEqual(['Top view', 'Main camera']);
    expect(labels()).toEqual(['Orbit', 'Locked camera', 'Chase camera']);
  });

  it('Enter adds a typed option or, with allowCustom, the text; an empty input’s Enter goes on', () => {
    const { input, target, type, key, root } = makeMultiple({ allowCustom: false });
    input.focus();
    type('nope');
    key('Escape');
    // The list closed: Enter with the text, no option active
    expect(key('Enter').defaultPrevented).toBe(true);
    expect(root.querySelector('.aekField__message')!.textContent).toBe('No option “nope”');
    type('chasecam');
    key('Escape');
    key('Enter');
    expect(target.value).toEqual(['topCam', 'chaseCam']);
    expect(key('Enter').defaultPrevented).toBe(false);
    const custom = makeMultiple({ allowCustom: true }, []);
    custom.input.focus();
    custom.type('extraCam');
    custom.key('Enter');
    expect(custom.target.value).toEqual(['extraCam']);
  });

  it('moves and removes rows, the focus following, each change announced', () => {
    vi.useFakeTimers();
    const { root, target, input } = makeMultiple({}, ['mainCam', 'topCam', 'orbitCam']);
    button(root, 2, 'up').focus();
    dispatchPointer(button(root, 2, 'up'), 'click');
    expect(target.value).toEqual(['mainCam', 'orbitCam', 'topCam']);
    expect(document.activeElement).toBe(button(root, 1, 'up'));
    dispatchPointer(button(root, 1, 'up'), 'click');
    expect(target.value).toEqual(['orbitCam', 'mainCam', 'topCam']);
    // At the top its Move up is disabled: the focus goes to its Move down
    expect(document.activeElement).toBe(button(root, 0, 'down'));
    vi.advanceTimersByTime(50);
    const region = getHUDRootCMP().elem.querySelector(':scope > [role="status"]');
    expect(region!.textContent).toBe('Moved Orbit to 1 of 3');
    dispatchPointer(button(root, 0, 'up'), 'click');
    expect(target.value).toEqual(['orbitCam', 'mainCam', 'topCam']);
    button(root, 1, 'remove').focus();
    dispatchPointer(button(root, 1, 'remove'), 'click');
    expect(target.value).toEqual(['orbitCam', 'topCam']);
    expect(document.activeElement).toBe(button(root, 1, 'remove'));
    dispatchPointer(button(root, 1, 'remove'), 'click');
    dispatchPointer(button(root, 0, 'remove'), 'click');
    expect(target.value).toEqual([]);
    expect(document.activeElement).toBe(input);
    expect(root.querySelector('.aekCombobox__values')!.hasAttribute('hidden')).toBe(true);
  });

  it('required in a form: no value is its error', () => {
    const { field } = makeMultiple({ required: true }, []);
    const form = createForm({ children: [field] });
    removers.push(() => form.cmp.remove());
    expect(form.validate()).toBe(false);
    expect(field.cmp.elem.querySelector('.aekField__message')!.textContent).toBe(
      'Camera is required'
    );
  });

  it('disabled: rows without buttons; removed: no buttons’ listeners left', () => {
    const { field, root } = makeMultiple({}, ['mainCam', 'topCam']);
    const remove = button(root, 0, 'remove');
    field.setDisabled(true);
    expect(root.querySelector('.aekCombobox__value button')).toBeNull();
    expect(countListeners(remove)).toBe(0);
    field.setDisabled(false);
    const again = button(root, 0, 'remove');
    field.cmp.remove();
    expect(countListeners(again)).toBe(0);
  });
});
