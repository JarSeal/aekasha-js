import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { createHudRoot, getHUDRootCMP } from '../../../../ui/core/HUD';
import { registerBuiltInIcons } from '../../../../ui/core/icons/SvgIcon';
import {
  dispatchKey,
  dispatchPointer,
  stubKitDomAsync,
  stubResizeObserver,
} from '../../../../ui/testing/KitDom';
import { createTransport, DEFAULT_TRANSPORT, type Transport } from './_dbg__Transport';
import { createTransportBar, type TransportBar } from './_dbg__TransportBar';
import type { CurveRow } from './_dbg__ClipCurvesChart';

beforeAll(async () => {
  await stubKitDomAsync();
  createHudRoot({ slot: document.getElementById('hudSlot')! });
  registerBuiltInIcons();
});

let observers: ReturnType<typeof stubResizeObserver>;
let transport: Transport;
let bar: TransportBar;
const onSettingsChange = vi.fn();
const onTravelChange = vi.fn();
const onTravelReset = vi.fn();
const onClipSetChange = vi.fn();
const onKeyDown = (e: Event) => bar.handleKey(e as KeyboardEvent);

beforeEach(() => {
  observers = stubResizeObserver();
  onSettingsChange.mockClear();
  onTravelChange.mockClear();
  onTravelReset.mockClear();
  onClipSetChange.mockClear();
  transport = createTransport();
  bar = createTransportBar({
    transport,
    onSettingsChange,
    onTravelChange,
    onTravelReset,
    onClipSetChange,
  });
  getHUDRootCMP().add(bar.cmp);
  window.addEventListener('keydown', onKeyDown);
});
afterEach(() => {
  window.removeEventListener('keydown', onKeyDown);
  bar.cmp.remove();
  observers.restore();
});

/** Shows a 2 s clip at 10 fps */
const show = (settings = {}, range?: { start: number; end: number }) => {
  transport.setClip({ duration: 2, frameRate: 10 }, { ...DEFAULT_TRANSPORT, ...settings }, range);
  bar.showClip('Walk');
};
const button = (label: string) =>
  bar.cmp.elem.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
const slider = (label: string) =>
  bar.cmp.elem.querySelector<HTMLElement>(`[role="slider"][aria-label="${label}"]`)!;
const press = (key: string, init = {}, elem: HTMLElement = document.body) => {
  const event = dispatchKey(elem, 'keydown', key, init);
  dispatchKey(elem, 'keyup', key, init);
  return event;
};
const isPressed = (label: string) => button(label).getAttribute('aria-pressed') === 'true';

describe('the bar', () => {
  test('is empty without a clip, whose keys do nothing', () => {
    expect(bar.cmp.elem.hasAttribute('data-empty')).toBe(true);
    press(' ');
    expect(transport.isPlaying()).toBe(true);
    show();
    expect(bar.cmp.elem.hasAttribute('data-empty')).toBe(false);
    expect(bar.cmp.elem.textContent).toContain('Walk');
    bar.showClip(null);
    expect(bar.cmp.elem.hasAttribute('data-empty')).toBe(true);
  });

  test("shows a clip's settings and the part that plays", () => {
    show({ mode: 'ONCE', isReversed: true, speed: 0.5 }, { start: 0.5, end: 1.5 });
    expect([isPressed('Loop'), isPressed('Once'), isPressed('Reverse')]).toEqual([
      false,
      true,
      true,
    ]);
    expect(bar.cmp.elem.querySelector('input')!.value).toBe('0.50');
    expect(slider('Loop start').getAttribute('aria-valuenow')).toBe('0.5');
    expect(slider('Loop end').getAttribute('aria-valuenow')).toBe('1.5');
    show();
    expect(isPressed('Loop')).toBe(true);
    expect(slider('Loop end').getAttribute('aria-valuenow')).toBe('2');
    expect(onSettingsChange).not.toHaveBeenCalled();
  });

  test('its buttons play, pause, step and go to the ends', () => {
    show();
    button('Pause').click();
    bar.update();
    expect(transport.isPlaying()).toBe(false);
    button('A frame on').click();
    expect(transport.getTime()).toBeCloseTo(0.1);
    button("To the clip's end").click();
    expect(transport.getTime()).toBe(2);
    button('A frame back').click();
    expect(transport.getTime()).toBeCloseTo(1.9);
    button("To the clip's start").click();
    expect(transport.getTime()).toBe(0);
    button('Play').click();
    expect(transport.isPlaying()).toBe(true);
  });

  test('its mode, direction and speed are reported once each', () => {
    show();
    button('Ping-pong').click();
    button('Reverse').click();
    expect(onSettingsChange).toHaveBeenCalledTimes(2);
    const input = bar.cmp.elem.querySelector('input')!;
    press('ArrowUp', {}, input);
    expect(onSettingsChange).toHaveBeenCalledTimes(3);
    expect(transport.getSettings()).toEqual({ mode: 'PING_PONG', isReversed: true, speed: 1.05 });
  });
});

// p383 Phase 5
describe('a running graph', () => {
  test('has play, the speed and a frame on alone; a clip brings the rest back', () => {
    const onGraphStep = vi.fn();
    bar.cmp.remove();
    bar = createTransportBar({
      transport,
      onSettingsChange,
      onTravelChange,
      onTravelReset,
      onClipSetChange,
      onGraphStep,
    });
    getHUDRootCMP().add(bar.cmp);
    transport.setClip({ duration: 0, frameRate: null }, { ...DEFAULT_TRANSPORT, speed: 0.5 });
    bar.showGraph('locomotion');
    expect(bar.cmp.elem.hasAttribute('data-empty')).toBe(false);
    expect(bar.cmp.elem.hasAttribute('data-graph')).toBe(true);
    expect(bar.cmp.elem.textContent).toContain('locomotion');
    expect(bar.cmp.elem.querySelector('input')!.value).toBe('0.50');
    expect(button('A frame back').disabled).toBe(true);
    press('ArrowRight', { shiftKey: true });
    button('A frame on').click();
    expect(onGraphStep.mock.calls).toEqual([[10], [1]]);
    expect(transport.isPlaying()).toBe(false);
    // A clip's keys are nobody's
    expect(press('l').defaultPrevented).toBe(false);
    expect(press('ArrowLeft').defaultPrevented).toBe(false);
    press(' ');
    bar.update();
    expect(transport.isPlaying()).toBe(true);
    expect(button('Pause')).not.toBeNull();
    show();
    expect(bar.cmp.elem.hasAttribute('data-graph')).toBe(false);
    expect(button('A frame back').disabled).toBe(false);
    button('A frame on').click();
    expect(transport.getTime()).toBeCloseTo(0.1);
    expect(onGraphStep).toHaveBeenCalledTimes(2);
  });
});

describe('the timeline', () => {
  test('follows the transport, and holds it while the user moves the playhead', () => {
    show();
    transport.advance(0.5);
    bar.update();
    expect(bar.cmp.elem.querySelector('.aekTimeline__seconds')!.textContent).toBe('0.50 s');
    const playhead = slider('Playhead');
    dispatchKey(playhead, 'keydown', 'ArrowRight');
    expect(transport.getTime()).toBeCloseTo(0.6);
    transport.advance(0.5);
    expect(transport.getTime()).toBeCloseTo(0.6);
    dispatchKey(playhead, 'keyup', 'ArrowRight');
    transport.advance(0.5);
    expect(transport.getTime()).toBeCloseTo(1.1);
    expect(transport.isPlaying()).toBe(true);
  });

  test("the loop's ends set the part that plays, reported at the gesture's end", () => {
    show();
    const start = slider('Loop start');
    dispatchKey(start, 'keydown', 'ArrowRight', { shiftKey: true });
    expect(transport.getRange()).toEqual({ start: 1, end: 2 });
    expect(onSettingsChange).not.toHaveBeenCalled();
    dispatchKey(start, 'keyup', 'ArrowRight', { shiftKey: true });
    expect(onSettingsChange).toHaveBeenCalledTimes(1);
  });
});

describe('the keys', () => {
  test('work while nothing has the focus', () => {
    show();
    expect(press(' ').defaultPrevented).toBe(true);
    expect(transport.isPlaying()).toBe(false);
    dispatchKey(document.body, 'keydown', ' ', { repeat: true });
    expect(transport.isPlaying()).toBe(false);
    press('ArrowRight');
    expect(transport.getTime()).toBeCloseTo(0.1);
    press('ArrowRight', { shiftKey: true });
    expect(transport.getTime()).toBeCloseTo(1.1);
    press('ArrowLeft');
    expect(transport.getTime()).toBeCloseTo(1);
    press('End');
    expect(transport.getTime()).toBe(2);
    press('Home');
    expect(transport.getTime()).toBe(0);
    press('l');
    press('L', { shiftKey: true });
    expect(transport.getSettings().mode).toBe('ONCE');
    expect(isPressed('Once')).toBe(true);
    press('l');
    expect(transport.getSettings().mode).toBe('LOOP');
    expect(onSettingsChange).toHaveBeenCalledTimes(3);
  });

  test("are a focused control's, and a chord's the browser's", () => {
    show();
    const isLeft = (elem: HTMLElement, key: string, init = {}) =>
      !press(key, init, elem).defaultPrevented && transport.isPlaying();
    expect(isLeft(button('Reverse'), ' ')).toBe(true);
    expect(isLeft(bar.cmp.elem.querySelector('input')!, 'l')).toBe(true);
    expect(isLeft(document.body, 'ArrowLeft', { altKey: true })).toBe(true);
    // Space is free on the playhead and the loop's ends
    press(' ', {}, slider('Playhead'));
    expect(transport.isPlaying()).toBe(false);
    press(' ', {}, slider('Loop end'));
    expect(transport.isPlaying()).toBe(true);
  });
});

describe('the root motion', () => {
  test('without any, it plays in place', () => {
    show();
    bar.showRootMotion({
      canTravel: false,
      isTravelling: false,
      reason: 'No root motion in this clip',
    });
    expect(button('Travel').getAttribute('aria-disabled')).toBe('true');
    press('t');
    expect(onTravelChange).not.toHaveBeenCalled();
  });

  test('travels by its button and its key, with a reset while it travels', () => {
    show();
    bar.showRootMotion({ canTravel: true, isTravelling: false, reason: '' });
    expect(button('Back to the start').getAttribute('aria-disabled')).toBe('true');
    button('Travel').click();
    expect(onTravelChange).toHaveBeenLastCalledWith(true);
    expect(isPressed('Travel')).toBe(true);
    button('Back to the start').click();
    expect(onTravelReset).toHaveBeenCalledTimes(1);
    press('t');
    expect(onTravelChange).toHaveBeenLastCalledWith(false);
    expect(isPressed('Travel')).toBe(false);
    expect(button('Back to the start').getAttribute('aria-disabled')).toBe('true');
  });
});

describe("the clip's metadata", () => {
  const LANES = [
    { id: 'markers', label: 'Markers', items: [{ id: '0', time: 0.5, label: 'footL' }] },
    {
      id: 'contacts:LEFT_FOOT',
      label: 'Contacts: Left foot',
      items: [{ id: '0', time: 1.5, end: 0.25 }],
    },
  ];
  const items = () => [...bar.cmp.elem.querySelectorAll<HTMLElement>('.aekTimeline__item')];
  const clipSet = () => bar.cmp.elem.querySelector<HTMLElement>('[data-kind="select"]')!;

  test('lanes and a clip set to pick, hidden without sets', () => {
    show();
    bar.showMetadata([], null, []);
    expect(clipSet().hidden).toBe(true);
    expect(items()).toHaveLength(0);
    bar.showMetadata(['base', 'tired'], 'base', LANES);
    expect(clipSet().hidden).toBe(false);
    expect(clipSet().querySelector('.aekDropDownLabel')!.textContent).toBe('base');
    expect(items()).toHaveLength(2);
    dispatchPointer(clipSet().querySelector('.aekDropDownTrigger')!, 'click');
    const list = document.querySelector<HTMLElement>('#hudRoot .aekDropDownList')!;
    dispatchKey(list, 'keydown', 'ArrowDown');
    dispatchKey(list, 'keydown', 'Enter');
    expect(onClipSetChange).toHaveBeenCalledExactlyOnceWith('tired');
  });

  test('an item flashes as the playhead passes it', () => {
    vi.useFakeTimers();
    show();
    bar.showMetadata(['base'], 'base', LANES);
    bar.flash('markers', '0');
    expect(items()[0].hasAttribute('data-flash')).toBe(true);
    expect(items()[1].hasAttribute('data-flash')).toBe(false);
    vi.advanceTimersByTime(500);
    expect(items()[0].hasAttribute('data-flash')).toBe(false);
    vi.useRealTimers();
  });
});

describe('the curves', () => {
  const chart = () =>
    bar.cmp.elem.querySelector<HTMLElement>('[aria-label="Clip curves"][role="group"]')!;
  const times = Float32Array.from([0, 1, 2]);
  const ROWS: CurveRow[] = [
    {
      id: 'root',
      label: 'Root',
      series: [
        {
          label: 'Speed',
          times,
          values: Float32Array.from([1, 1, 1]),
          min: 0,
          max: 1,
          color: 'red',
          format: (v) => `${v.toFixed(2)} m/s`,
          step: 0.01,
        },
        {
          label: 'Turn',
          times,
          values: Float32Array.from([0, 45, 90]),
          min: -90,
          max: 90,
          color: 'blue',
          format: (v) => `${v}°/s`,
          step: 1,
        },
      ],
      zero: { series: 1, value: 0 },
    },
    {
      id: 'foot:LEFT_FOOT',
      label: 'Left foot · foot_l',
      series: [
        {
          label: 'Height',
          times,
          values: Float32Array.from([0, 0.1, 0]),
          min: 0,
          max: 0.1,
          color: 'green',
          format: (v) => `${(v * 100).toFixed(1)} cm`,
          step: 0.001,
        },
      ],
      bands: [{ start: 1.5, end: 0.5 }],
      duration: 2,
    },
  ];

  test('without rows the chart says so; hidden when not shown', () => {
    show();
    bar.showCurves([], true);
    expect(chart().hidden).toBe(false);
    expect(chart().textContent).toContain('No root motion');
    bar.showCurves(ROWS, false);
    expect(chart().hidden).toBe(true);
  });

  test('a row per thing followed, its curves, bands and values at the playhead', () => {
    show();
    bar.showCurves(ROWS, true);
    expect(chart().textContent).toContain('Root');
    expect(chart().textContent).toContain('Left foot · foot_l');
    const svgs = chart().querySelectorAll('svg');
    expect(svgs).toHaveLength(2);
    // The turn's 0 halfway up; the speed a line at the top
    expect(svgs[0].querySelector('line')!.getAttribute('y1')).toBe('50.00');
    expect(svgs[0].querySelector('polyline')!.getAttribute('points')).toBe(
      '0.0,10.00 500.0,10.00 1000.0,10.00'
    );
    // A contact across the clip's end: from 1.5 s to the end, and from the start to 0.5 s
    const bands = [...svgs[1].querySelectorAll('rect')].map((band) => [
      band.getAttribute('x'),
      band.getAttribute('width'),
    ]);
    expect(bands).toEqual([
      ['0.0', '250.0'],
      ['750.0', '250.0'],
    ]);
    transport.seek(1);
    bar.update();
    expect(chart().textContent).toContain('1.00 m/s');
    expect(chart().textContent).toContain('45°/s');
    expect(chart().textContent).toContain('10.0 cm');
  });
});
