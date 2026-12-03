import { afterEach, describe, expect, it, vi } from 'vitest';
import { removeAllInputListeners, setInputScope } from '../input/InputState';
import {
  isFullscreen,
  isFullscreenAvailable,
  onFullscreenChange,
  requestFullscreenOnFirstInput,
  setFullscreenAsync,
  toggleFullscreenAsync,
} from './Fullscreen';

const log = vi.hoisted(() => ({ lwarn: vi.fn() }));
vi.mock(import('../../utils/Logger'), () => log as never);

// The document: fullscreen goes to the element whose request runs, if `allowRequest`
const dom = vi.hoisted(() => {
  const state = { allowRequest: true };
  const doc = Object.assign(new EventTarget(), {
    fullscreenEnabled: true,
    fullscreenElement: null as unknown,
    documentElement: null as unknown,
    exitFullscreen: async () => {
      doc.fullscreenElement = null;
      doc.dispatchEvent(new Event('fullscreenchange'));
    },
  });
  const createElem = () => {
    const elem: EventTarget & { requestFullscreen: () => Promise<void> } = Object.assign(
      new EventTarget(),
      {
        requestFullscreen: async () => {
          if (!state.allowRequest) throw new TypeError('Permissions check failed');
          doc.fullscreenElement = elem;
          doc.dispatchEvent(new Event('fullscreenchange'));
        },
      }
    );
    return elem;
  };
  doc.documentElement = createElem();
  const win = new EventTarget();
  vi.stubGlobal('document', doc);
  vi.stubGlobal('window', win);
  return { doc, win, state, createElem };
});

afterEach(async () => {
  await setFullscreenAsync(false);
  dom.doc.fullscreenElement = null;
  dom.state.allowRequest = true;
  dom.doc.fullscreenEnabled = true;
  removeAllInputListeners();
  setInputScope('WINDOW');
  log.lwarn.mockClear();
});

describe('fullscreen', () => {
  it("puts the page's root fullscreen and back, and calls the change listeners", async () => {
    const onChange = vi.fn();
    const remove = onFullscreenChange(onChange);
    expect(await setFullscreenAsync(true)).toBe(true);
    expect(dom.doc.fullscreenElement).toBe(dom.doc.documentElement);
    expect(isFullscreen()).toBe(true);
    expect(await toggleFullscreenAsync()).toBe(false);
    expect(onChange.mock.calls).toEqual([[true], [false]]);
    remove();
    await toggleFullscreenAsync();
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it("puts an embed's container fullscreen, and another element's fullscreen isn't the engine's", async () => {
    const container = dom.createElem();
    setInputScope('CANVAS', container as unknown as HTMLElement);
    await setFullscreenAsync(true);
    expect(dom.doc.fullscreenElement).toBe(container);
    dom.doc.fullscreenElement = dom.createElem();
    expect(isFullscreen()).toBe(false);
  });

  it('warns when the browser refuses, and when fullscreen is not available', async () => {
    dom.state.allowRequest = false;
    expect(await setFullscreenAsync(true)).toBe(false);
    expect(log.lwarn).toHaveBeenCalledTimes(1);
    dom.doc.fullscreenEnabled = false;
    expect(isFullscreenAvailable()).toBe(false);
    expect(await setFullscreenAsync(true)).toBe(false);
    expect(log.lwarn).toHaveBeenCalledTimes(2);
  });

  it('goes fullscreen on the first click or key press only, Escape aside', async () => {
    requestFullscreenOnFirstInput();
    dom.win.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }));
    await Promise.resolve();
    expect(isFullscreen()).toBe(false);
    dom.win.dispatchEvent(Object.assign(new Event('keydown'), { key: 'a' }));
    await vi.waitFor(() => expect(isFullscreen()).toBe(true));
    await setFullscreenAsync(false);
    dom.win.dispatchEvent(new Event('pointerup'));
    await Promise.resolve();
    expect(isFullscreen()).toBe(false);
  });

  it("listens on an embed's container, and not at all in the NONE scope", async () => {
    const container = dom.createElem();
    setInputScope('CANVAS', container as unknown as HTMLElement);
    requestFullscreenOnFirstInput();
    dom.win.dispatchEvent(new Event('pointerup'));
    await Promise.resolve();
    expect(isFullscreen()).toBe(false);
    container.dispatchEvent(new Event('pointerup'));
    await vi.waitFor(() => expect(dom.doc.fullscreenElement).toBe(container));

    await setFullscreenAsync(false);
    removeAllInputListeners();
    setInputScope('NONE', container as unknown as HTMLElement);
    requestFullscreenOnFirstInput();
    container.dispatchEvent(new Event('pointerup'));
    await Promise.resolve();
    expect(isFullscreen()).toBe(false);
  });

  it('removes a waiting first-input listener with the input listeners', async () => {
    requestFullscreenOnFirstInput();
    removeAllInputListeners();
    dom.win.dispatchEvent(new Event('pointerup'));
    await Promise.resolve();
    expect(isFullscreen()).toBe(false);
  });
});
