import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { createHudRoot, getHUDRootCMP } from '../../../../ui/core/HUD';
import { registerBuiltInIcons } from '../../../../ui/core/icons/SvgIcon';
import { dispatchKey, stubKitDomAsync, stubResizeObserver } from '../../../../ui/testing/KitDom';
import { createTransport, DEFAULT_TRANSPORT, type Transport } from './_dbg__Transport';
import { createTransportBar, type TransportBar } from './_dbg__TransportBar';

beforeAll(async () => {
  await stubKitDomAsync();
  createHudRoot({ slot: document.getElementById('hudSlot')! });
  registerBuiltInIcons();
});

let observers: ReturnType<typeof stubResizeObserver>;
let transport: Transport;
let bar: TransportBar;
const onSettingsChange = vi.fn();
const onKeyDown = (e: Event) => bar.handleKey(e as KeyboardEvent);

beforeEach(() => {
  observers = stubResizeObserver();
  onSettingsChange.mockClear();
  transport = createTransport();
  bar = createTransportBar({ transport, onSettingsChange });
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
