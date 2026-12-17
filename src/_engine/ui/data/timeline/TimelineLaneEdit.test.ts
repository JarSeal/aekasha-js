import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createHudRoot, getHUDRootCMP } from '../../core/HUD';
import {
  countListeners,
  dispatchKey,
  dispatchPointer,
  stubKitDomAsync,
} from '../../testing/KitDom';
import { createTimeline } from './Timeline';
import type {
  TimelineItem,
  TimelineItemRef,
  TimelineItemsChange,
  TimelineLane,
  TimelineProps,
} from './TimelineTypes';

beforeAll(async () => {
  await stubKitDomAsync();
  createHudRoot({ slot: document.getElementById('hudSlot')! });
});

const removers: (() => void)[] = [];
afterEach(() => {
  while (removers.length) removers.pop()!();
});

const STEPS: TimelineLane = {
  id: 'steps',
  label: 'Footsteps',
  editable: true,
  named: true,
  items: [
    { id: 'left', time: 0.5, label: 'footL' },
    { id: 'right', time: 1.5, label: 'footR' },
  ],
};
const CONTACTS: TimelineLane = {
  id: 'contacts',
  label: 'Left foot',
  editable: true,
  adds: 'span',
  wraps: true,
  items: [{ id: 'mid', time: 0.8, end: 1.2 }],
};
const CUES: TimelineLane = { id: 'cues', label: 'Cues', editable: true, items: [] };
const FIXED: TimelineLane = { id: 'fixed', label: 'Fixed', items: [{ id: 'a', time: 1 }] };

const round = (value: number) => Math.round(value * 1e6) / 1e6;
/** An item's times, float noise aside */
const getTimes = ({ time, end }: TimelineItem) =>
  end === undefined ? [round(time)] : [round(time), round(end)];

/** A 0-2 s timeline at 10 fps, 200 px a second from x 0 */
const makeTimeline = (props: Partial<TimelineProps> = {}) => {
  const changes: { items: TimelineItem[]; change: TimelineItemsChange }[] = [];
  const picks: (TimelineItemRef | null)[] = [];
  const timeline = createTimeline({
    label: 'Walk clip',
    range: { start: 0, end: 2 },
    frameRate: 10,
    time: 1,
    lanes: [STEPS, CONTACTS, CUES, FIXED],
    onChange: (items, change) => changes.push({ items, change }),
    onSelectionChange: (selected) => picks.push(selected),
    ...props,
  });
  getHUDRootCMP().add(timeline.cmp);
  removers.push(() => timeline.cmp.remove());
  const root = timeline.cmp.elem;
  for (const track of root.querySelectorAll<HTMLElement>('.aekTimeline__track')) {
    track.getBoundingClientRect = () => ({ left: 0, width: 400 }) as DOMRect;
  }
  const all = (name: string) => [...root.querySelectorAll<HTMLElement>(`.aekTimeline__${name}`)];
  const item = (name: string) =>
    all('item').find((elem) => elem.getAttribute('aria-label')!.startsWith(name))!;
  const row = (index: number) => all('lane')[index];
  const press = (key: string, init = {}) => {
    const down = dispatchKey(document.activeElement!, 'keydown', key, init);
    dispatchKey(document.activeElement!, 'keyup', key, init);
    return down;
  };
  const drag = (from: HTMLElement, xs: number[], init = {}) => {
    dispatchPointer(from, 'pointerdown', { clientX: xs[0], ...init });
    for (const x of xs.slice(1)) dispatchPointer(from, 'pointermove', { clientX: x, ...init });
    dispatchPointer(from, 'pointerup', { clientX: xs.at(-1), ...init });
  };
  const doubleClick = (target: HTMLElement, clientX: number) => {
    dispatchPointer(target, 'pointerdown', { clientX });
    dispatchPointer(target, 'pointerup', { clientX });
    target.dispatchEvent(
      Object.assign(new window.Event('dblclick', { bubbles: true }), { clientX })
    );
  };
  const getName = () => root.querySelector<HTMLInputElement>('.aekTimeline__name');
  const typeName = (text: string, key: string) => {
    getName()!.value = text;
    return press(key);
  };
  /** The reports as one line each: the action, the item, its times, whether it's the last */
  const getLog = () =>
    changes.map(({ items, change }) => {
      const found = items.find(({ id }) => id === change.item);
      return [change.action, change.item, found ? getTimes(found) : null, change.last];
    });
  return {
    timeline,
    changes,
    picks,
    root,
    all,
    item,
    row,
    press,
    drag,
    doubleClick,
    getName,
    typeName,
    getLog,
  };
};

describe('dragging an item on an editable lane (p383 V2)', () => {
  it('moves by whole frames and reports each step, then the gesture once', () => {
    const { item, drag, changes, getLog, picks } = makeTimeline();
    drag(item('footL'), [104, 106, 147, 168]);
    expect(getLog()).toEqual([
      ['move', 'left', [0.7], false],
      ['move', 'left', [0.8], false],
      ['move', 'left', [0.8], true],
    ]);
    expect(changes[0].change.lane).toBe('steps');
    expect(changes[1].change.prev[0].time).toBe(0.7);
    expect(changes[2].change.prev[0].time).toBe(0.5);
    expect(picks).toEqual([{ lane: 'steps', item: 'left' }]);
    expect(document.activeElement).toBe(item('footL'));
    expect(item('footL').style.left).toBe('40%');
  });

  it('a press that doesn’t move is a click: no report, an item between frames stays there', () => {
    const { item, drag, changes } = makeTimeline({
      lanes: [{ ...STEPS, items: [{ id: 'left', time: 0.53, label: 'footL' }] }],
    });
    drag(item('footL'), [106, 108]);
    expect(changes).toEqual([]);
    expect(item('footL').style.left).toBe('26.5%');
    drag(item('footL'), [106, 117], { altKey: true });
    expect(getTimes(changes.at(-1)!.items[0])).toEqual([0.585]);
  });

  it('past another item it’s in its new order, and keeps the app’s own fields', () => {
    const bone = { id: 'left', time: 0.5, label: 'footL', bone: 'foot_l' };
    const { item, drag, changes, all } = makeTimeline({
      lanes: [{ ...STEPS, items: [bone, STEPS.items[1]] }],
    });
    drag(item('footL'), [100, 360]);
    expect(changes.at(-1)!.items.map(({ id }) => id)).toEqual(['right', 'left']);
    expect(changes.at(-1)!.items[1]).toEqual({ ...bone, time: 1.8 });
    expect(all('item')).toEqual([item('footR'), item('footL')]);
    expect(bone.time).toBe(0.5);
  });

  it('a span by its middle, or either end by its grip', () => {
    const { item, drag, getLog, all } = makeTimeline();
    const span = item('Left foot');
    drag(span, [200, 240]);
    expect(getLog().at(-1)).toEqual(['move', 'mid', [1, 1.4], true]);
    const [start, end] = all('grip');
    drag(start, [201, 161]);
    expect(getLog().at(-1)).toEqual(['resize', 'mid', [0.8, 1.4], true]);
    drag(end, [279, 339]);
    expect(getLog().at(-1)).toEqual(['resize', 'mid', [0.8, 1.7], true]);
  });

  it('over the end of a range it wraps, and back', () => {
    const { item, drag, getLog, all } = makeTimeline();
    const span = item('Left foot');
    drag(span, [200, 360, 400]);
    expect(getLog().map(([, , times]) => times)).toEqual([
      [1.6, 2],
      [1.8, 0.2],
      [1.8, 0.2],
    ]);
    const [rest] = all('itemRest');
    // The end's grip went to the other part
    expect(rest.querySelector('[data-end="end"]')).not.toBe(null);
    drag(rest, [20, -60]);
    expect(getLog().at(-1)).toEqual(['move', 'mid', [1.4, 1.8], true]);
    expect(all('itemRest').length).toBe(0);
    expect(span.querySelectorAll('.aekTimeline__grip').length).toBe(2);
  });

  it('a lane that isn’t editable isn’t moved', () => {
    const { item, drag, changes, press } = makeTimeline();
    const fixed = item('Fixed');
    drag(fixed, [200, 300]);
    fixed.focus();
    expect(press('Delete').defaultPrevented).toBe(false);
    expect(press('Enter').defaultPrevented).toBe(false);
    expect(press('ArrowRight', { altKey: true }).defaultPrevented).toBe(false);
    expect(changes).toEqual([]);
    expect(fixed.querySelector('.aekTimeline__grip')).toBe(null);
  });
});

describe('an editable lane’s keys', () => {
  it('Alt + Left and Right a frame, with Shift 10; a held key one gesture', () => {
    const { item, press, getLog, changes } = makeTimeline();
    item('footL').focus();
    const init = { altKey: true };
    for (let i = 0; i < 2; i++) {
      dispatchKey(document.activeElement!, 'keydown', 'ArrowRight', { ...init, repeat: i > 0 });
    }
    dispatchKey(document.activeElement!, 'keyup', 'ArrowRight', init);
    expect(getLog()).toEqual([
      ['move', 'left', [0.6], false],
      ['move', 'left', [0.7], false],
      ['move', 'left', [0.7], true],
    ]);
    expect(changes[2].change.prev[0].time).toBe(0.5);
    press('ArrowLeft', { altKey: true, shiftKey: true });
    expect(getLog().at(-1)).toEqual(['move', 'left', [0], true]);
    const count = changes.length;
    expect(press('ArrowLeft', init).defaultPrevented).toBe(true);
    expect(changes.length).toBe(count);
    expect(press('ArrowUp', init).defaultPrevented).toBe(false);
  });

  it('Alt + Up and Down a span’s end; losing the focus ends the gesture', () => {
    const { item, press, getLog } = makeTimeline();
    item('Left foot').focus();
    press('ArrowUp', { altKey: true });
    expect(getLog().at(-1)).toEqual(['resize', 'mid', [0.8, 1.3], true]);
    dispatchKey(document.activeElement!, 'keydown', 'ArrowDown', { altKey: true });
    expect(getLog().at(-1)).toEqual(['resize', 'mid', [0.8, 1.2], false]);
    item('footL').focus();
    item('Left foot').dispatchEvent(new window.Event('focusout', { bubbles: true }));
    expect(getLog().at(-1)).toEqual(['resize', 'mid', [0.8, 1.2], true]);
  });

  it('Delete takes it away, the focus to the nearest, then to the empty lane', () => {
    const { item, press, getLog, picks, changes, row } = makeTimeline({
      selected: { lane: 'steps', item: 'left' },
    });
    item('footL').focus();
    press('Delete');
    expect(getLog()).toEqual([['delete', 'left', null, true]]);
    expect(changes[0].change.prev.length).toBe(2);
    expect(picks).toEqual([null]);
    expect(document.activeElement).toBe(item('footR'));
    press('Backspace');
    expect(changes[1].items).toEqual([]);
    const track = row(0).firstElementChild!;
    expect(document.activeElement).toBe(track);
    expect(track.getAttribute('role')).toBe('listbox');
    expect(track.getAttribute('tabindex')).toBe('0');
  });
});

describe('adding and naming', () => {
  it('Enter adds at the playhead, in an empty lane too, and selects it', () => {
    const { row, press, getLog, picks, item } = makeTimeline();
    const track = row(2).firstElementChild as HTMLElement;
    expect(track.getAttribute('tabindex')).toBe('0');
    track.focus();
    press('Enter');
    expect(getLog()).toEqual([['add', 'item-1', [1], true]]);
    expect(picks).toEqual([{ lane: 'cues', item: 'item-1' }]);
    expect(document.activeElement).toBe(item('Cues'));
    expect(track.hasAttribute('tabindex')).toBe(false);
  });

  it('a double click adds where it is: a span of five frames that fits', () => {
    const { row, doubleClick, getLog } = makeTimeline();
    doubleClick(row(1), 42);
    expect(getLog()).toEqual([['add', 'item-2', [0.2, 0.7], true]]);
    doubleClick(row(1), 400);
    expect(getLog().at(-1)).toEqual(['add', 'item-3', [1.9, 2], true]);
    doubleClick(row(3), 100);
    expect(getLog().length).toBe(2);
  });

  it('on a named lane the name comes first: one report, with it', () => {
    const { row, doubleClick, getName, typeName, changes, item } = makeTimeline();
    doubleClick(row(0), 200);
    expect(document.activeElement).toBe(getName());
    expect(changes).toEqual([]);
    typeName('clap', 'Enter');
    expect(getName()).toBe(null);
    expect(changes.length).toBe(1);
    expect(changes[0].change.action).toBe('add');
    expect(changes[0].change.prev.length).toBe(2);
    expect(changes[0].items[1]).toEqual({ id: 'item-3', time: 1, label: 'clap' });
    expect(document.activeElement).toBe(item('clap'));
  });

  it('Escape, or no name, takes the new one away, and nothing is reported', () => {
    const { row, doubleClick, getName, typeName, changes, all, picks } = makeTimeline();
    for (const [text, key] of [
      ['clap', 'Escape'],
      [' ', 'Enter'],
    ]) {
      doubleClick(row(0), 200);
      typeName(text, key);
      expect(getName()).toBe(null);
    }
    expect(all('item').length).toBe(4);
    expect(changes).toEqual([]);
    expect(picks).toEqual([]);
  });

  it('F2 or a double click renames; Escape and an empty text keep the old one', () => {
    const { item, press, getName, typeName, doubleClick, changes } = makeTimeline();
    item('footL').focus();
    press('F2');
    expect(getName()!.value).toBe('footL');
    typeName('heelL', 'Enter');
    expect(changes.length).toBe(1);
    expect(changes[0].change.action).toBe('rename');
    expect(changes[0].items[0]).toEqual({ id: 'left', time: 0.5, label: 'heelL' });
    expect(document.activeElement).toBe(item('heelL'));
    doubleClick(item('heelL'), 100);
    typeName('toeL', 'Escape');
    press('F2');
    typeName('', 'Enter');
    press('F2');
    typeName('heelL', 'Enter');
    expect(changes.length).toBe(1);
    expect(item('heelL')).toBeTruthy();
  });

  it('a blur keeps the typed name', () => {
    const { item, press, getName, changes } = makeTimeline();
    item('footL').focus();
    press('F2');
    const name = getName()!;
    name.value = 'heelL';
    name.dispatchEvent(new window.Event('blur'));
    expect(changes.at(-1)!.items[0].label).toBe('heelL');
  });
});

describe('editing and new data', () => {
  it('an app that sets its lanes on each change keeps the drag', () => {
    const { timeline, item, drag, changes } = makeTimeline({
      onChange: (items) => {
        changes.push({ items, change: null! });
        timeline.setLanes([{ ...STEPS, items }, CONTACTS]);
      },
    });
    const left = item('footL');
    drag(left, [100, 120, 140]);
    expect(changes.length).toBe(3);
    expect(getTimes(changes.at(-1)!.items[0])).toEqual([0.7]);
    expect(item('footL')).toBe(left);
  });

  it('what new data took away ends its edit without a report', () => {
    const { timeline, item, press, getName, changes } = makeTimeline();
    dispatchPointer(item('footL'), 'pointerdown', { clientX: 100 });
    dispatchPointer(item('footL'), 'pointermove', { clientX: 140 });
    timeline.setLanes([{ ...STEPS, items: [STEPS.items[1]] }]);
    dispatchPointer(item('footR'), 'pointermove', { clientX: 200 });
    dispatchPointer(item('footR'), 'pointerup', { clientX: 200 });
    expect(changes.length).toBe(1);
    item('footR').focus();
    press('F2');
    timeline.setLanes([]);
    expect(getName()).toBe(null);
    expect(changes.length).toBe(1);
  });

  it('the disposal leaves no listener, mid-drag and mid-name', () => {
    vi.useFakeTimers();
    for (const start of ['drag', 'name']) {
      const { timeline, item, press, root, changes } = makeTimeline();
      item('footL').focus();
      if (start === 'name') press('F2');
      else dispatchPointer(item('footL'), 'pointerdown', { clientX: 100 });
      const elems = [root, ...root.querySelectorAll('*')];
      timeline.cmp.remove();
      for (const elem of elems) expect(countListeners(elem)).toBe(0);
      expect(changes).toEqual([]);
    }
    vi.useRealTimers();
  });
});
