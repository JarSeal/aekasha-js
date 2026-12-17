import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createHudRoot, getHUDRootCMP } from '../../core/HUD';
import {
  countListeners,
  dispatchKey,
  dispatchPointer,
  stubKitDomAsync,
} from '../../testing/KitDom';
import { createTimeline } from './Timeline';
import type { TimelineItemRef, TimelineLane, TimelineProps } from './TimelineTypes';

beforeAll(async () => {
  await stubKitDomAsync();
  createHudRoot({ slot: document.getElementById('hudSlot')! });
});

const removers: (() => void)[] = [];
afterEach(() => {
  while (removers.length) removers.pop()!();
  vi.useRealTimers();
});

const STEPS: TimelineLane = {
  id: 'steps',
  label: 'Footsteps',
  items: [
    { id: 'right', time: 1.5, label: 'footR' },
    { id: 'left', time: 0.5, label: 'footL' },
    { id: 'land', time: 2 },
  ],
};
const EMPTY: TimelineLane = { id: 'empty', label: 'Cues', items: [] };
const CONTACTS: TimelineLane = {
  id: 'contacts',
  label: 'Left foot',
  items: [
    { id: 'loop', time: 1.8, end: 0.4 },
    { id: 'mid', time: 0.8, end: 1.2 },
  ],
};

/** A 0-2 s timeline at 10 fps with three lanes */
const makeTimeline = (props: Partial<TimelineProps> = {}) => {
  const picks: (TimelineItemRef | null)[] = [];
  const timeline = createTimeline({
    label: 'Walk clip',
    range: { start: 0, end: 2 },
    frameRate: 10,
    lanes: [STEPS, EMPTY, CONTACTS],
    onSelectionChange: (selected) => picks.push(selected),
    ...props,
  });
  getHUDRootCMP().add(timeline.cmp);
  removers.push(() => timeline.cmp.remove());
  const root = timeline.cmp.elem;
  const all = (name: string) => [...root.querySelectorAll<HTMLElement>(`.aekTimeline__${name}`)];
  /** The item whose name starts with `name` */
  const item = (name: string) =>
    all('item').find((elem) => elem.getAttribute('aria-label')!.startsWith(name))!;
  const press = (key: string, init = {}) =>
    dispatchKey(document.activeElement!, 'keydown', key, init);
  return { timeline, picks, root, all, item, press };
};

describe('the timeline’s lanes (p383 V2)', () => {
  it('a row per lane in order, its label beside it; a listbox when it has items', () => {
    const { all } = makeTimeline();
    expect(all('laneName').map((elem) => elem.textContent)).toEqual([
      'Footsteps',
      'Cues',
      'Left foot',
    ]);
    const tracks = all('lane').map((row) => row.firstElementChild!);
    expect(tracks.map((track) => track.getAttribute('role'))).toEqual(['listbox', null, 'listbox']);
    expect(tracks[0].getAttribute('aria-labelledby')).toBe(all('laneLabel')[0].id);
  });

  it('a colour and a mark per lane by its place, or its own', () => {
    const { all } = makeTimeline({
      lanes: [STEPS, { ...EMPTY, color: 'tomato', shape: 'triangle' }, CONTACTS],
    });
    const rows = all('lane');
    expect(rows.map((row) => row.getAttribute('data-shape'))).toEqual([
      'diamond',
      'triangle',
      'square',
    ]);
    expect(rows[0].style.getPropertyValue('--_lane')).toBe('var(--aek-chart-1)');
    expect(rows[1].style.getPropertyValue('--_lane')).toBe('tomato');
    expect(all('laneLabel')[1].style.getPropertyValue('--_lane')).toBe('tomato');
  });

  it('items in time order, placed and named by their time', () => {
    const { all, item } = makeTimeline();
    const names = all('item').map((elem) => elem.getAttribute('aria-label'));
    expect(names).toEqual([
      'footL, 0.50 seconds, frame 5',
      'footR, 1.50 seconds, frame 15',
      'Footsteps, 2.00 seconds, frame 20',
      'Left foot, 0.80 to 1.20 seconds, frames 8 to 12',
      'Left foot, 1.80 to 0.40 seconds, frames 18 to 4, across the end',
    ]);
    expect(item('footL').style.left).toBe('25%');
    // Its label has the room up to the next point
    expect(item('footL').style.maxWidth).toBe('50%');
    expect(item('Footsteps').style.maxWidth).toBe('none');
    expect(item('Left foot, 0.80').style.left).toBe('40%');
    expect(parseFloat(item('Left foot, 0.80').style.width)).toBeCloseTo(20);
  });

  it('a span across the range’s end is its two parts, one option', () => {
    const { all, item } = makeTimeline();
    const across = item('Left foot, 1.80');
    expect(across.style.left).toBe('90%');
    expect(parseFloat(across.style.width)).toBeCloseTo(10);
    expect(across.hasAttribute('data-across')).toBe(true);
    const [rest] = all('itemRest');
    expect(all('itemRest').length).toBe(1);
    expect(across.nextElementSibling).toBe(rest);
    expect(rest.style.width).toBe('20%');
    expect(rest.getAttribute('aria-hidden')).toBe('true');
  });

  it('what’s outside the range is hidden, and placed again when the range changes', () => {
    const { timeline, item } = makeTimeline();
    timeline.setRange({ start: 0, end: 1 });
    expect(item('footR').hasAttribute('hidden')).toBe(true);
    expect(item('footL').style.left).toBe('50%');
    expect(item('Left foot, 0.80').style.left).toBe('80%');
    timeline.setRange({ start: 0, end: 2, frameRate: 20 });
    expect(item('footR').hasAttribute('hidden')).toBe(false);
    expect(item('footL').getAttribute('aria-label')).toBe('footL, 0.50 seconds, frame 10');
  });
});

describe('the lanes’ selection and keys', () => {
  it('a click selects, on a span’s other part too; beside the items, none', () => {
    const { item, all, picks, timeline } = makeTimeline();
    dispatchPointer(item('footL'), 'click');
    expect(item('footL').getAttribute('aria-selected')).toBe('true');
    dispatchPointer(all('itemRest')[0], 'click');
    expect(item('footL').getAttribute('aria-selected')).toBe('false');
    expect(timeline.getSelected()).toEqual({ lane: 'contacts', item: 'loop' });
    expect(document.activeElement).toBe(item('Left foot, 1.80'));
    dispatchPointer(all('lane')[1], 'click');
    expect(picks).toEqual([
      { lane: 'steps', item: 'left' },
      { lane: 'contacts', item: 'loop' },
      null,
    ]);
    dispatchPointer(all('ruler')[0], 'click');
    expect(picks.length).toBe(3);
  });

  it('a tab stop per lane with items, on the selected one', () => {
    const { root, item, timeline, picks, all } = makeTimeline({
      selected: { lane: 'steps', item: 'right' },
    });
    const getStops = () => [...root.querySelectorAll('[tabindex="0"]')];
    const head = all('playheadHead')[0];
    expect(getStops()).toEqual([head, item('footR'), item('Left foot, 0.80')]);
    timeline.setSelected({ lane: 'contacts', item: 'loop' });
    expect(getStops()).toEqual([head, item('footR'), item('Left foot, 1.80')]);
    timeline.setSelected(null);
    expect(timeline.getSelected()).toBe(null);
    timeline.setSelected({ lane: 'steps', item: 'nobody' });
    expect(timeline.getSelected()).toBe(null);
    expect(picks).toEqual([]);
  });

  it('Left and Right in the lane, Up and Down to the nearest past an empty one', () => {
    const { item, press, picks } = makeTimeline();
    item('footL').focus();
    expect(press('ArrowRight').defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(item('footR'));
    press('ArrowDown');
    expect(document.activeElement).toBe(item('Left foot, 1.80'));
    press('ArrowDown');
    expect(document.activeElement).toBe(item('Left foot, 1.80'));
    press('ArrowLeft');
    press('ArrowUp');
    expect(document.activeElement).toBe(item('footL'));
    press('End');
    expect(document.activeElement).toBe(item('Footsteps'));
    press('Home');
    expect(picks.at(-1)).toEqual({ lane: 'steps', item: 'left' });
    expect(press('ArrowRight', { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(press('x').defaultPrevented).toBe(false);
  });

  it('Space selects the item with the focus', () => {
    const { item, press, picks } = makeTimeline();
    item('footR').focus();
    expect(picks).toEqual([]);
    press(' ');
    press(' ');
    expect(picks).toEqual([{ lane: 'steps', item: 'right' }]);
  });
});

describe('the lanes’ new data', () => {
  it('keeps the elements, the focus and the selection by id', () => {
    const { timeline, item, picks, all } = makeTimeline();
    const left = item('footL');
    left.focus();
    dispatchPointer(left, 'click');
    const rows = all('lane');
    timeline.setLanes([
      CONTACTS,
      {
        ...STEPS,
        items: [
          { id: 'new', time: 0.1 },
          { id: 'left', time: 1.9, label: 'footL' },
          { id: 'right', time: 1.5, label: 'footR' },
        ],
      },
    ]);
    expect(item('footL')).toBe(left);
    expect(left.style.left).toBe('95%');
    expect(document.activeElement).toBe(left);
    expect(all('item').slice(-3)).toEqual([item('Footsteps'), item('footR'), left]);
    expect(all('lane')).toEqual([rows[2], rows[0]]);
    expect(timeline.getSelected()).toEqual({ lane: 'steps', item: 'left' });
    expect(picks.length).toBe(1);
  });

  it('a selected item taken away is reported; its focus goes to the nearest', () => {
    const { timeline, item, picks } = makeTimeline();
    item('footR').focus();
    dispatchPointer(item('footR'), 'click');
    timeline.setLanes([
      { ...STEPS, items: STEPS.items.filter(({ id }) => id !== 'right') },
      CONTACTS,
    ]);
    expect(picks.at(-1)).toBe(null);
    expect(document.activeElement).toBe(item('Footsteps'));
  });

  it('the last item of a lane, or its lane, gone: the focus goes to the playhead', () => {
    const { timeline, item, all } = makeTimeline();
    item('footL').focus();
    timeline.setLanes([CONTACTS]);
    expect(document.activeElement).toBe(all('playheadHead')[0]);
    expect(all('laneLabel').length).toBe(1);
  });
});

describe('a lane item’s flash', () => {
  it('lights it for a moment; an unknown one is nothing', () => {
    vi.useFakeTimers();
    const { timeline, item } = makeTimeline();
    timeline.flash('steps', 'left');
    expect(item('footL').hasAttribute('data-flash')).toBe(true);
    vi.advanceTimersByTime(500);
    expect(item('footL').hasAttribute('data-flash')).toBe(false);
    timeline.flash('steps', 'nobody');
    timeline.flash('nowhere', 'left');
  });

  it('the disposal leaves no listener and no timer', () => {
    vi.useFakeTimers();
    const { timeline, root } = makeTimeline();
    timeline.flash('steps', 'left');
    const elems = [root, ...root.querySelectorAll('*')];
    timeline.cmp.remove();
    for (const elem of elems) expect(countListeners(elem)).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});
