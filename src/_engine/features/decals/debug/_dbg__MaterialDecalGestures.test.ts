import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { countListeners, dispatchPointer, stubKitDomAsync } from '../../../ui/testing/KitDom';
import { addDecalPlaceGestures } from './_dbg__MaterialDecalGestures';
import type { MaterialDecalJSON } from './_dbg__MaterialDecalEdits';

// p398 D1: placing the active decal with the pointer, on the stage and on the UV panel

const decal: MaterialDecalJSON = {
  source: { kind: 'ATLAS', atlas: 'a', cell: 'c' },
  uv: { center: [0.5, 0.5], size: [0.2, 0.1], rotation: 0.5 },
};

let elem: HTMLElement;
let edit: ReturnType<typeof vi.fn<(field: string, value: unknown, last: boolean) => void>>;
/** Another listener on the element, as the orbit controls' */
let orbit: ReturnType<typeof vi.fn<() => void>>;

beforeAll(async () => {
  await stubKitDomAsync();
});

beforeEach(() => {
  elem = document.createElement('div');
  document.body.append(elem);
  edit = vi.fn<(field: string, value: unknown, last: boolean) => void>();
  orbit = vi.fn<() => void>();
  elem.addEventListener('pointerdown', orbit);
});

/** The UV under the pointer: a hundredth of its px */
const add = (placeOnPress: boolean, getDecal = () => decal as MaterialDecalJSON | null) =>
  addDecalPlaceGestures({
    elem,
    getUvAt: (e) => [e.clientX / 100, e.clientY / 100],
    getDecal,
    edit,
    placeOnPress,
  });

describe('the stage (a click places)', () => {
  it('a click places the centre once, the press going on to the orbit controls', () => {
    add(false);
    dispatchPointer(elem, 'pointerdown', { clientX: 30, clientY: 40 });
    dispatchPointer(elem, 'pointerup', { clientX: 32, clientY: 41 });
    expect(orbit).toHaveBeenCalledOnce();
    expect(edit.mock.calls).toEqual([['center', [0.32, 0.41], true]]);
  });

  it('a plain drag is the orbit controls’: nothing placed', () => {
    add(false);
    dispatchPointer(elem, 'pointerdown', { clientX: 30, clientY: 40 });
    dispatchPointer(elem, 'pointermove', { clientX: 60, clientY: 40 });
    dispatchPointer(elem, 'pointerup', { clientX: 60, clientY: 40 });
    expect(orbit).toHaveBeenCalledOnce();
    expect(edit).not.toHaveBeenCalled();
  });

  it('Shift + drag scales from the size at the press, kept from the orbit controls', () => {
    add(false);
    dispatchPointer(elem, 'pointerdown', { clientX: 0, clientY: 0, shiftKey: true });
    dispatchPointer(elem, 'pointermove', { clientX: 100, clientY: 0, shiftKey: true });
    dispatchPointer(elem, 'pointerup', { clientX: 100, clientY: 0 });
    expect(orbit).not.toHaveBeenCalled();
    const size = [Math.round(0.2 * Math.E * 1e4) / 1e4, Math.round(0.1 * Math.E * 1e4) / 1e4];
    expect(edit.mock.calls).toEqual([
      ['size', size, false],
      ['size', size, true],
    ]);
  });

  it('Alt + drag turns from the rotation at the press (right: clockwise)', () => {
    add(false);
    dispatchPointer(elem, 'pointerdown', { clientX: 0, clientY: 0, altKey: true });
    dispatchPointer(elem, 'pointermove', { clientX: 50, clientY: 0 });
    dispatchPointer(elem, 'pointerup', { clientX: 50, clientY: 0 });
    expect(edit.mock.calls).toEqual([
      ['rotation', 0, false],
      ['rotation', 0, true],
    ]);
  });

  it('a Shift press without a move writes nothing', () => {
    add(false);
    dispatchPointer(elem, 'pointerdown', { shiftKey: true });
    dispatchPointer(elem, 'pointerup');
    expect(edit).not.toHaveBeenCalled();
  });

  it('without an active decal (the pick off) every press goes on', () => {
    add(false, () => null);
    dispatchPointer(elem, 'pointerdown', { shiftKey: true });
    dispatchPointer(elem, 'pointerup');
    expect(orbit).toHaveBeenCalledOnce();
    expect(edit).not.toHaveBeenCalled();
  });
});

describe('the UV panel (a press places, a drag moves)', () => {
  it('places at the press, moves with the drag and ends with the last value', () => {
    add(true);
    dispatchPointer(elem, 'pointerdown', { clientX: 10, clientY: 20 });
    dispatchPointer(elem, 'pointermove', { clientX: 30, clientY: 20 });
    dispatchPointer(elem, 'pointerup', { clientX: 30, clientY: 20 });
    expect(orbit).not.toHaveBeenCalled();
    expect(edit.mock.calls).toEqual([
      ['center', [0.1, 0.2], false],
      ['center', [0.3, 0.2], false],
      ['center', [0.3, 0.2], true],
    ]);
  });

  it('a cancel ends the drag with its last value', () => {
    add(true);
    dispatchPointer(elem, 'pointerdown', { clientX: 10, clientY: 20 });
    dispatchPointer(elem, 'pointercancel');
    expect(edit.mock.calls.at(-1)).toEqual(['center', [0.1, 0.2], true]);
  });
});

it('the remover leaves no listener', () => {
  const remove = add(true);
  remove();
  elem.removeEventListener('pointerdown', orbit);
  expect(countListeners(elem)).toBe(0);
});
