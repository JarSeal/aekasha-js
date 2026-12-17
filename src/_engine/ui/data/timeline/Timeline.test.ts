import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHudRoot, getHUDRootCMP } from '../../core/HUD';
import {
  countListeners,
  dispatchKey,
  dispatchPointer,
  stubKitDomAsync,
  stubResizeObserver,
} from '../../testing/KitDom';
import { createTimeline } from './Timeline';
import type { TimelineProps, TimelineRange } from './TimelineTypes';

beforeAll(async () => {
  await stubKitDomAsync();
  createHudRoot({ slot: document.getElementById('hudSlot')! });
});

let observers: ReturnType<typeof stubResizeObserver>;
const removers: (() => void)[] = [];
beforeEach(() => {
  observers = stubResizeObserver();
});
afterEach(() => {
  while (removers.length) removers.pop()!();
  observers.restore();
  vi.useRealTimers();
});

/** A 0-2 s timeline at 10 fps, its track 400 px wide unzoomed (200 px a second) from x 0 */
const makeTimeline = (props: Partial<TimelineProps> = {}) => {
  const times: [number, boolean][] = [];
  const loops: [TimelineRange, boolean][] = [];
  const views: TimelineRange[] = [];
  const timeline = createTimeline({
    label: 'Walk clip',
    range: { start: 0, end: 2 },
    frameRate: 10,
    onTimeChange: (time, { last }) => times.push([time, last]),
    onLoopChange: (loop, { last }) => loops.push([loop, last]),
    onViewChange: (view) => views.push(view),
    ...props,
  });
  getHUDRootCMP().add(timeline.cmp);
  removers.push(() => timeline.cmp.remove());
  const root = timeline.cmp.elem;
  const find = (name: string) => root.querySelector<HTMLElement>(`.aekTimeline__${name}`)!;
  const scroller = find('scroll');
  const content = find('content');
  const getZoom = () => Number(content.style.getPropertyValue('--_zoom'));
  scroller.scrollLeft = 0;
  for (const track of root.querySelectorAll<HTMLElement>('.aekTimeline__track')) {
    track.getBoundingClientRect = () =>
      ({ left: -scroller.scrollLeft, width: 400 * getZoom() }) as DOMRect;
  }
  observers.resize(find('ruler').querySelector('.aekTimeline__track')!, { width: 400, height: 24 });
  views.length = 0;
  const [start, end] = [...root.querySelectorAll<HTMLElement>('.aekTimeline__loopHandle')];
  const press = (elem: HTMLElement, key: string, init = {}) => {
    const down = dispatchKey(elem, 'keydown', key, init);
    dispatchKey(elem, 'keyup', key, init);
    return down;
  };
  const drag = (from: HTMLElement, xs: number[], init = {}) => {
    dispatchPointer(from, 'pointerdown', { clientX: xs[0], ...init });
    for (const x of xs.slice(1)) dispatchPointer(from, 'pointermove', { clientX: x, ...init });
    dispatchPointer(from, 'pointerup', { clientX: xs.at(-1), ...init });
  };
  const wheel = (clientX: number, deltaY: number, init = {}) => {
    const event = Object.assign(new window.Event('wheel', { bubbles: true, cancelable: true }), {
      clientX,
      deltaY,
      deltaMode: 0,
      ctrlKey: true,
      metaKey: false,
      ...init,
    });
    scroller.dispatchEvent(event);
    return event;
  };
  const getTicks = () =>
    [...root.querySelectorAll<HTMLElement>('.aekTimeline__tick')]
      .filter((tick) => !tick.hasAttribute('hidden'))
      .map((tick) => tick.textContent);
  return {
    timeline,
    times,
    loops,
    views,
    root,
    find,
    scroller,
    head: find('playheadHead'),
    ruler: find('ruler'),
    start,
    end,
    press,
    drag,
    wheel,
    getZoom,
    getTicks,
  };
};

describe('the timeline’s parts and ARIA (p383 V2)', () => {
  it('a named group; the playhead a slider saying its time and frame', () => {
    const { root, head } = makeTimeline({ time: 0.5, id: 'clip' });
    expect(root.id).toBe('clip');
    expect(root.getAttribute('role')).toBe('group');
    expect(root.getAttribute('aria-label')).toBe('Walk clip');
    expect(head.getAttribute('role')).toBe('slider');
    expect(head.getAttribute('aria-label')).toBe('Playhead');
    expect(head.getAttribute('aria-valuemin')).toBe('0');
    expect(head.getAttribute('aria-valuemax')).toBe('2');
    expect(head.getAttribute('aria-valuenow')).toBe('0.5');
    expect(head.getAttribute('aria-valuetext')).toBe('0.50 seconds, frame 5');
  });

  it('the tab order: the playhead, then the loop range’s ends', () => {
    const { root, head, start, end } = makeTimeline({ loop: true });
    expect([...root.querySelectorAll('[tabindex="0"]')]).toEqual([head, start, end]);
  });

  it('no loop bar without a loop', () => {
    const { root, timeline } = makeTimeline();
    expect(root.querySelector('.aekTimeline__loop')).toBe(null);
    expect(timeline.getLoop()).toBe(null);
    timeline.setLoop({ start: 0, end: 1 });
    expect(timeline.getLoop()).toBe(null);
  });

  it('the ruler counts in seconds or frames', () => {
    const { timeline, getTicks } = makeTimeline();
    expect(getTicks()).toEqual(['0.0', '0.5', '1.0', '1.5', '2.0']);
    timeline.setUnits('frames');
    expect(getTicks()).toEqual(['0', '5', '10', '15', '20']);
  });

  it('a range that doesn’t start at 0, and one with no length', () => {
    const { timeline, getTicks, head, find } = makeTimeline({ range: { start: 4, end: 6 } });
    expect(timeline.getTime()).toBe(4);
    expect(getTicks()).toEqual(['4.0', '4.5', '5.0', '5.5', '6.0']);
    expect(head.getAttribute('aria-valuetext')).toBe('4.00 seconds, frame 40');
    timeline.setRange({ start: 0, end: 0 });
    expect(timeline.getTime()).toBe(0);
    expect(find('playhead').style.transform).toBe('translateX(0%)');
  });
});

describe('the playhead', () => {
  it('setTime places it and writes the readout, kept in the range and not reported', () => {
    const { timeline, times, find } = makeTimeline();
    timeline.setTime(0.5);
    expect(find('playhead').style.transform).toBe('translateX(25%)');
    expect(find('seconds').textContent).toBe('0.50 s');
    expect(find('frames').textContent).toBe('f 5');
    timeline.setTime(9);
    expect(timeline.getTime()).toBe(2);
    expect(times).toEqual([]);
  });

  it('setTime builds nothing: the same nodes, and the same text while it doesn’t change', () => {
    const { timeline, root, find } = makeTimeline({ loop: true });
    const nodes = [...root.querySelectorAll('*')];
    const text = find('seconds').firstChild;
    for (let i = 0; i < 100; i++) timeline.setTime(i / 60);
    expect([...root.querySelectorAll('*')]).toEqual(nodes);
    expect(find('seconds').firstChild).toBe(text);
  });

  it('while code moves it, its ARIA is written at most once a second and ends exact', () => {
    vi.useFakeTimers();
    const { timeline, head } = makeTimeline();
    const now = () => head.getAttribute('aria-valuenow');
    timeline.setTime(0.1);
    expect(now()).toBe('0.1');
    timeline.setTime(0.2);
    timeline.setTime(0.3);
    expect(now()).toBe('0.1');
    vi.advanceTimersByTime(1000);
    expect(now()).toBe('0.3');
    vi.advanceTimersByTime(5000);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keys: the arrows a frame, Shift and the page keys 10, Home and End the range’s', () => {
    const { head, times, press, timeline } = makeTimeline({ time: 0.5 });
    press(head, 'ArrowRight');
    expect(times).toEqual([
      [0.6, false],
      [0.6, true],
    ]);
    press(head, 'ArrowLeft');
    expect(timeline.getTime()).toBe(0.5);
    press(head, 'ArrowUp', { shiftKey: true });
    expect(timeline.getTime()).toBe(1.5);
    press(head, 'PageDown');
    expect(timeline.getTime()).toBe(0.5);
    press(head, 'ArrowDown');
    expect(timeline.getTime()).toBe(0.4);
    press(head, 'End');
    expect(timeline.getTime()).toBe(2);
    press(head, 'Home');
    expect(timeline.getTime()).toBe(0);
    expect(head.getAttribute('aria-valuenow')).toBe('0');
  });

  it('a held key is one gesture; a key it doesn’t use goes on', () => {
    const { head, times } = makeTimeline();
    for (let i = 0; i < 3; i++) dispatchKey(head, 'keydown', 'ArrowRight', { repeat: i > 0 });
    dispatchKey(head, 'keyup', 'ArrowRight');
    expect(times.map(([, last]) => last)).toEqual([false, false, false, true]);
    const onKey = vi.fn();
    document.body.addEventListener('keydown', onKey);
    expect(dispatchKey(head, 'keydown', 'ArrowRight').defaultPrevented).toBe(true);
    dispatchKey(head, 'keyup', 'ArrowRight');
    expect(onKey).not.toHaveBeenCalled();
    for (const init of [{}, { altKey: true }, { ctrlKey: true }]) {
      const key = 'altKey' in init || 'ctrlKey' in init ? 'ArrowLeft' : ' ';
      expect(dispatchKey(head, 'keydown', key, init).defaultPrevented).toBe(false);
    }
    expect(onKey).toHaveBeenCalledTimes(3);
    document.body.removeEventListener('keydown', onKey);
  });

  it('a press on the ruler moves it there, a drag by whole frames, Alt between them', () => {
    const { ruler, times, drag, head, timeline } = makeTimeline();
    drag(ruler, [104, 151]);
    expect(times).toEqual([
      [0.5, false],
      [0.8, false],
      [0.8, true],
    ]);
    expect(document.activeElement).toBe(head);
    drag(ruler, [50], { altKey: true });
    expect(timeline.getTime()).toBe(0.25);
    drag(ruler, [50, 900]);
    expect(timeline.getTime()).toBe(2);
  });

  it('grabbed by its head it doesn’t jump, and a press that moved nothing reports nothing', () => {
    const { ruler, times, drag } = makeTimeline({ frameRate: 100, time: 0.5 });
    drag(ruler, [105]);
    expect(times).toEqual([]);
    drag(ruler, [105, 125]);
    expect(times).toEqual([
      [0.6, false],
      [0.6, true],
    ]);
  });
});

describe('the loop range', () => {
  it('starts over the whole range, or where it’s given', () => {
    const whole = makeTimeline({ loop: true });
    expect(whole.timeline.getLoop()).toEqual({ start: 0, end: 2 });
    expect(whole.find('loop').hasAttribute('data-whole')).toBe(true);
    const part = makeTimeline({ loop: { start: 0.5, end: 1 } });
    expect(part.timeline.getLoop()).toEqual({ start: 0.5, end: 1 });
    expect(part.find('loopBand').style.left).toBe('25%');
    expect(part.find('loopBand').style.width).toBe('25%');
    expect(part.find('loop').hasAttribute('data-whole')).toBe(false);
  });

  it('each end a slider whose own ends keep a frame between them', () => {
    const { start, end, press, loops } = makeTimeline({ loop: { start: 0.5, end: 1 } });
    expect(start.getAttribute('aria-label')).toBe('Loop start');
    expect(end.getAttribute('aria-label')).toBe('Loop end');
    expect(start.getAttribute('aria-valuemax')).toBe('0.9');
    expect(end.getAttribute('aria-valuemin')).toBe('0.6');
    press(start, 'End');
    expect(loops).toEqual([
      [{ start: 0.9, end: 1 }, false],
      [{ start: 0.9, end: 1 }, true],
    ]);
    expect(end.getAttribute('aria-valuemin')).toBe('1');
    press(start, 'ArrowRight');
    expect(loops.length).toBe(2);
    press(end, 'End');
    press(start, 'Home');
    expect(loops.at(-1)).toEqual([{ start: 0, end: 2 }, true]);
  });

  it('drags: an end from where it was grabbed, the band both, beside it the nearer end', () => {
    const { find, start, end, drag, timeline } = makeTimeline({ loop: { start: 0.5, end: 1 } });
    drag(end, [210, 250]);
    expect(timeline.getLoop()).toEqual({ start: 0.5, end: 1.2 });
    expect(document.activeElement).toBe(end);
    drag(start, [90, 900]);
    expect(timeline.getLoop()!.start).toBeCloseTo(1.1);
    timeline.setLoop({ start: 0.5, end: 1 });
    drag(find('loopBand'), [150, 190]);
    expect(timeline.getLoop()!.start).toBeCloseTo(0.7);
    expect(timeline.getLoop()!.end).toBeCloseTo(1.2);
    drag(find('loopBand'), [150, 900]);
    expect(timeline.getLoop()!.end).toBeCloseTo(2);
    expect(timeline.getLoop()!.start).toBeCloseTo(1.5);
    drag(find('loop'), [40]);
    expect(timeline.getLoop()!.start).toBeCloseTo(0.2);
  });

  it('a double click on the band loops everything again', () => {
    const { find, loops, timeline } = makeTimeline({ loop: { start: 0.5, end: 1 } });
    find('loopBand').dispatchEvent(new window.Event('dblclick', { bubbles: true }));
    expect(timeline.getLoop()).toEqual({ start: 0, end: 2 });
    expect(loops.at(-1)).toEqual([{ start: 0, end: 2 }, true]);
  });

  it('setLoop is kept in the range, a frame long, and not reported', () => {
    const { timeline, loops } = makeTimeline({ loop: true });
    timeline.setLoop({ start: -1, end: 1 });
    expect(timeline.getLoop()).toEqual({ start: 0, end: 1 });
    timeline.setLoop({ start: 1, end: 1 });
    expect(timeline.getLoop()).toEqual({ start: 1, end: 1.1 });
    timeline.setLoop({ start: 5, end: 6 });
    expect(timeline.getLoop()).toEqual({ start: 1.9, end: 2 });
    timeline.setLoop(true);
    expect(timeline.getLoop()).toEqual({ start: 0, end: 2 });
    expect(loops).toEqual([]);
  });

  it('another range: a whole loop stays whole, one that fits is kept, one that doesn’t is let go', () => {
    const { timeline } = makeTimeline({ loop: true, time: 1.5 });
    timeline.setRange({ start: 0, end: 1, frameRate: 60 });
    expect(timeline.getLoop()).toEqual({ start: 0, end: 1 });
    expect(timeline.getTime()).toBe(1);
    timeline.setLoop({ start: 0.5, end: 0.8 });
    timeline.setRange({ start: 0, end: 3 });
    expect(timeline.getLoop()).toEqual({ start: 0.5, end: 0.8 });
    timeline.setRange({ start: 0, end: 0.4 });
    expect(timeline.getLoop()).toEqual({ start: 0, end: 0.4 });
  });
});

describe('the zoom and the scroll', () => {
  it('Ctrl + the wheel zooms about the pointer; without it the wheel is the page’s', () => {
    const { wheel, getZoom, scroller, timeline, views } = makeTimeline();
    expect(wheel(300, -50, { ctrlKey: false }).defaultPrevented).toBe(false);
    expect(getZoom()).toBe(1);
    expect(wheel(300, -50).defaultPrevented).toBe(true);
    const zoom = getZoom();
    expect(zoom).toBeCloseTo(Math.exp(0.25));
    // 1.5 s was under the pointer and still is
    expect(((300 + scroller.scrollLeft) / (400 * zoom)) * 2).toBeCloseTo(1.5);
    expect(views.at(-1)).toEqual(timeline.getView());
    for (let i = 0; i < 10; i++) wheel(300, 50);
    expect(getZoom()).toBe(1);
    expect(timeline.getView()).toEqual({ start: 0, end: 2 });
    for (let i = 0; i < 30; i++) wheel(0, -50);
    // 20 frames of 40 px in 400 px
    expect(getZoom()).toBe(2);
  });

  it('the playhead’s + and - zoom about it, 0 shows everything', () => {
    const { head, press, getZoom, timeline } = makeTimeline({ time: 1, frameRate: 60 });
    expect(press(head, '+').defaultPrevented).toBe(true);
    expect(getZoom()).toBe(1.5);
    expect(timeline.getView().start).toBeCloseTo(1 / 3);
    press(head, '+');
    press(head, '-');
    expect(getZoom()).toBe(1.5);
    press(head, '0');
    expect(timeline.getView()).toEqual({ start: 0, end: 2 });
  });

  it('setView shows a part, its labels alone; a scroll moves it', () => {
    const { timeline, getZoom, scroller, getTicks, views } = makeTimeline({ frameRate: 60 });
    timeline.setView({ start: 1, end: 1.5 });
    expect(getZoom()).toBe(4);
    expect(scroller.scrollLeft).toBe(800);
    expect(timeline.getView()).toEqual({ start: 1, end: 1.5 });
    expect(getTicks()).toEqual(['0.9', '1.0', '1.1', '1.2', '1.3', '1.4', '1.5', '1.6']);
    scroller.scrollLeft = 400;
    scroller.dispatchEvent(new window.Event('scroll'));
    expect(views.at(-1)).toEqual({ start: 0.5, end: 1 });
    expect(getTicks()[0]).toBe('0.4');
    timeline.setView(true);
    expect(timeline.getView()).toEqual({ start: 0, end: 2 });
  });

  it('a resize keeps the part in view; hidden, nothing is lost', () => {
    const { timeline, scroller, ruler } = makeTimeline({ frameRate: 60 });
    timeline.setView({ start: 1, end: 1.5 });
    const track = ruler.querySelector('.aekTimeline__track')!;
    observers.resize(track, { width: 0, height: 0 });
    expect(timeline.getView()).toEqual({ start: 1, end: 1.5 });
    observers.resize(track, { width: 800 * 4, height: 24 });
    expect(scroller.scrollLeft).toBe(1600);
    expect(timeline.getView()).toEqual({ start: 1, end: 1.5 });
  });

  it('a user’s move past the view scrolls to it', () => {
    const { timeline, head, press } = makeTimeline({ frameRate: 60 });
    timeline.setView({ start: 0, end: 0.5 });
    press(head, 'End');
    expect(timeline.getView()).toEqual({ start: 1.5, end: 2 });
    press(head, 'Home');
    expect(timeline.getView()).toEqual({ start: 0, end: 0.5 });
  });

  it('a playing playhead turns the page, unless the user scrolled away from it', () => {
    const { timeline } = makeTimeline({ frameRate: 60 });
    timeline.setView({ start: 0, end: 0.5 });
    timeline.setTime(0.49);
    expect(timeline.getView().start).toBe(0);
    timeline.setTime(0.51);
    expect(timeline.getView().start).toBeCloseTo(0.485);
    // Reversed, the page turns the other way
    timeline.setTime(0.48);
    expect(timeline.getView().end).toBeCloseTo(0.505);
    timeline.setView({ start: 1.5, end: 2 });
    timeline.setTime(0.5);
    expect(timeline.getView().start).toBe(1.5);
  });
});

describe('the timeline’s disposal', () => {
  it('leaves no listener, timer or observer, mid-drag too', () => {
    vi.useFakeTimers();
    const { timeline, root, ruler, times } = makeTimeline({ loop: true });
    timeline.setTime(1);
    dispatchPointer(ruler, 'pointerdown', { clientX: 20 });
    const elems = [root, ...root.querySelectorAll('*')];
    const reports = times.length;
    timeline.cmp.remove();
    for (const elem of elems) expect(countListeners(elem)).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    expect(observers.observerCount()).toBe(0);
    expect(times.length).toBe(reports);
  });
});
