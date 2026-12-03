import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getBrowserFamily,
  getBrowserPlatform,
  getPreventedBrowserBehaviors,
  setPreventedBrowserBehaviors,
  startBrowserBehavior,
} from './BrowserBehavior';
import { removeAllInputListeners, setInputScope } from './InputState';

/** An element stub: an event target with a class list, attributes and `closest` */
const createElem = (tagName = 'DIV', attrs: Record<string, string> = {}) => {
  const classes = new Set<string>();
  return Object.assign(new EventTarget(), {
    tagName,
    tabIndex: -1,
    isContentEditable: false,
    classList: {
      add: (...c: string[]) => c.forEach((x) => classes.add(x)),
      remove: (...c: string[]) => c.forEach((x) => classes.delete(x)),
      contains: (c: string) => classes.has(c),
    },
    classes,
    hasAttribute: (name: string) => name in attrs,
    closest: (selector: string) =>
      selector === '[draggable="true"]' && attrs.draggable === 'true' ? {} : null,
  });
};
type Elem = ReturnType<typeof createElem>;

const dom = vi.hoisted(() => {
  const win = new EventTarget();
  const styles: { remove: () => void }[] = [];
  const doc = Object.assign(new EventTarget(), {
    documentElement: null as unknown,
    fullscreenElement: null as unknown,
    head: {
      appendChild: (style: { remove: () => void }) => {
        styles.push(style);
        style.remove = () => styles.splice(styles.indexOf(style), 1);
      },
    },
    createElement: () => ({ setAttribute: () => {}, textContent: '', remove: () => {} }),
  });
  const keyboard = { lock: vi.fn(() => Promise.resolve()), unlock: vi.fn() };
  const nav = { userAgent: 'Chrome', platform: 'Win32', maxTouchPoints: 0, keyboard };
  vi.stubGlobal('window', win);
  vi.stubGlobal('document', doc);
  vi.stubGlobal('navigator', nav);
  return { win, doc, styles, nav, keyboard, canvas: null as unknown };
});
dom.canvas = createElem('CANVAS');
dom.doc.documentElement = createElem('HTML');
const canvas = dom.canvas as Elem;
const htmlElem = dom.doc.documentElement as Elem;

vi.mock(import('../render/Renderer'), () => ({
  onRendererCreated: (fn: (renderer: never) => void) => fn({ domElement: dom.canvas } as never),
}));

const body = createElem('DIV');
const input = createElem('INPUT');

type Mods = { ctrl?: boolean; shift?: boolean; alt?: boolean; meta?: boolean };

/** Dispatches a cancelable event with `props` on `on`, its target `target`; whether it was
 * prevented */
const fire = (on: EventTarget, type: string, target: unknown, props: object = {}) => {
  const e = Object.assign(new Event(type, { cancelable: true }), props);
  Object.defineProperty(e, 'target', { value: target });
  on.dispatchEvent(e);
  return e.defaultPrevented;
};

const key = (
  type: 'keydown' | 'keyup',
  k: string,
  { ctrl, shift, alt, meta }: Mods = {},
  { on = dom.win as EventTarget, target = body as unknown, code = '' } = {}
) =>
  fire(on, type, target, {
    key: k,
    code,
    ctrlKey: !!ctrl,
    shiftKey: !!shift,
    altKey: !!alt,
    metaKey: !!meta,
  });

const setPlatform = (platform: string, userAgent = 'Chrome') => {
  dom.nav.platform = platform;
  dom.nav.userAgent = userAgent;
};

afterEach(() => {
  removeAllInputListeners();
  setInputScope('WINDOW');
  setPlatform('Win32');
  dom.doc.fullscreenElement = null;
  dom.keyboard.lock.mockClear();
  dom.keyboard.unlock.mockClear();
  canvas.tabIndex = -1;
});

describe('platform and browser', () => {
  it('reads the platform and the browser family', () => {
    setPlatform('MacIntel', 'Mozilla/5.0 (Macintosh) Firefox/140.0');
    expect(getBrowserPlatform()).toBe('MACOS');
    expect(getBrowserFamily()).toBe('FIREFOX');
    setPlatform('Linux x86_64', 'Mozilla/5.0 (X11; Linux) Chrome/140.0 Safari/537.36');
    expect(getBrowserPlatform()).toBe('LINUX');
    expect(getBrowserFamily()).toBe('CHROMIUM');
    setPlatform('MacIntel', 'Mozilla/5.0 (Macintosh) Version/18.0 Safari/605.1.15');
    expect(getBrowserFamily()).toBe('SAFARI');
    setPlatform('iPhone', 'Mozilla/5.0 (iPhone) CriOS/140.0 Safari/604.1');
    expect(getBrowserPlatform()).toBe('IOS');
    expect(getBrowserFamily()).toBe('SAFARI');
  });
});

describe('keys', () => {
  it('prevents a MOD_ chord with Ctrl on Windows and ⌘ on macOS, in either case', () => {
    startBrowserBehavior(['MOD_R', 'MOD_SHIFT_R']);
    expect(key('keydown', 'r', { ctrl: true })).toBe(true);
    expect(key('keydown', 'R', { ctrl: true, shift: true })).toBe(true);
    expect(key('keydown', 'r', { meta: true })).toBe(false);
    expect(key('keydown', 'r')).toBe(false);

    setPlatform('MacIntel');
    setPreventedBrowserBehaviors(['MOD_R']);
    expect(key('keydown', 'r', { meta: true })).toBe(true);
    expect(key('keydown', 'r', { ctrl: true })).toBe(false);
    expect(key('keydown', 'R', { meta: true, shift: true })).toBe(false);
  });

  it('leaves the keys it was not given alone', () => {
    startBrowserBehavior(['F5']);
    expect(key('keydown', 'F5')).toBe(true);
    expect(key('keydown', 'F5', { shift: true })).toBe(false);
    expect(key('keydown', 'F1')).toBe(false);
  });

  it('never prevents a key in a text field', () => {
    startBrowserBehavior(['MOD_A', 'MOD_V']);
    expect(key('keydown', 'a', { ctrl: true }, { target: input })).toBe(false);
    const editable = Object.assign(createElem('DIV'), { isContentEditable: true });
    expect(key('keydown', 'v', { ctrl: true }, { target: editable })).toBe(false);
    expect(key('keydown', 'v', { ctrl: true })).toBe(true);
    // A checkbox or a button takes no typing: its keys are prevented
    const checkbox = Object.assign(createElem('INPUT'), { type: 'checkbox' });
    expect(key('keydown', 'v', { ctrl: true }, { target: checkbox })).toBe(true);
    const textInput = Object.assign(createElem('INPUT'), { type: 'text' });
    expect(key('keydown', 'v', { ctrl: true }, { target: textInput })).toBe(false);
  });

  it("prevents Alt's keyup (the menu bar), not its keydown", () => {
    startBrowserBehavior(['ALT']);
    expect(key('keydown', 'Alt', { alt: true })).toBe(false);
    expect(key('keyup', 'Alt')).toBe(true);
  });

  it('matches an Alt chord by its code (macOS composes the key)', () => {
    setPlatform('MacIntel');
    startBrowserBehavior(['MOD_ALT_I']);
    expect(key('keydown', 'ˆ', { meta: true, alt: true }, { code: 'KeyI' })).toBe(true);
    expect(key('keydown', 'ˆ', { meta: true, alt: true }, { code: 'KeyU' })).toBe(false);
  });

  it("skips a platform's chords that the platform doesn't have", () => {
    startBrowserBehavior(['MOD_LEFT_BRACKET', 'ALT_LEFT']);
    expect(key('keydown', '[', { ctrl: true })).toBe(false);
    expect(key('keydown', 'ArrowLeft', { alt: true }, { code: 'ArrowLeft' })).toBe(true);
  });
});

describe('mouse', () => {
  it("prevents the canvas's context menu only, and a touch's long press anywhere", () => {
    startBrowserBehavior(['RIGHT_CLICK_CANVAS']);
    expect(fire(dom.win, 'contextmenu', canvas)).toBe(true);
    expect(fire(dom.win, 'contextmenu', body)).toBe(false);
    expect(fire(dom.win, 'contextmenu', canvas, { pointerType: 'touch' })).toBe(false);

    setPreventedBrowserBehaviors(['LONG_PRESS_CALLOUT']);
    expect(fire(dom.win, 'contextmenu', body, { pointerType: 'touch' })).toBe(true);
    expect(fire(dom.win, 'contextmenu', input, { pointerType: 'touch' })).toBe(false);
    expect(fire(dom.win, 'contextmenu', canvas)).toBe(false);
  });

  it("prevents the context menu key's menu, which follows its keydown", () => {
    startBrowserBehavior(['CONTEXT_MENU_KEY']);
    expect(key('keydown', 'ContextMenu')).toBe(true);
    expect(fire(dom.win, 'contextmenu', body)).toBe(true);
    // Once: a right click afterwards keeps its menu
    fire(dom.win, 'mousedown', body, { button: 2 });
    expect(fire(dom.win, 'contextmenu', body)).toBe(false);
  });

  it('prevents the middle button on the canvas and the back and forward buttons anywhere', () => {
    startBrowserBehavior(['MIDDLE_CLICK_CANVAS', 'BACK_FORWARD_BUTTONS']);
    expect(fire(dom.win, 'mousedown', canvas, { button: 1 })).toBe(true);
    expect(fire(dom.win, 'mousedown', body, { button: 1 })).toBe(false);
    expect(fire(dom.win, 'mouseup', body, { button: 3 })).toBe(true);
    expect(fire(dom.win, 'auxclick', body, { button: 4 })).toBe(true);
    expect(fire(dom.win, 'mouseup', canvas, { button: 0 })).toBe(false);
  });

  it('prevents the page zoom anywhere and the scroll on the canvas', () => {
    startBrowserBehavior(['MOD_WHEEL_ZOOM', 'WHEEL_SCROLL']);
    expect(fire(dom.win, 'wheel', body, { ctrlKey: true })).toBe(true);
    expect(fire(dom.win, 'wheel', canvas, { ctrlKey: false })).toBe(true);
    expect(fire(dom.win, 'wheel', body, { ctrlKey: false })).toBe(false);
    expect(fire(dom.win, 'wheel', canvas, { ctrlKey: false, shiftKey: true })).toBe(false);
  });

  it('keeps the wheel listener on the canvas when the page zoom stays', () => {
    startBrowserBehavior(['SHIFT_WHEEL']);
    expect(fire(dom.win, 'wheel', canvas, { shiftKey: true })).toBe(false);
    expect(fire(canvas, 'wheel', canvas, { shiftKey: true })).toBe(true);
    expect(fire(canvas, 'wheel', canvas, { shiftKey: false })).toBe(false);
  });

  it('prevents a drag unless the element is draggable on purpose', () => {
    startBrowserBehavior(['DRAG_START']);
    expect(fire(dom.win, 'dragstart', body)).toBe(true);
    expect(fire(dom.win, 'dragstart', createElem('LI', { draggable: 'true' }))).toBe(false);
    expect(fire(dom.win, 'dragstart', input)).toBe(false);
  });

  it("prevents the text selection outside text fields (a text node's parent)", () => {
    startBrowserBehavior(['TEXT_SELECTION']);
    expect(fire(dom.doc, 'selectstart', { parentElement: body })).toBe(true);
    expect(fire(dom.doc, 'selectstart', input)).toBe(false);
  });
});

describe('CSS classes', () => {
  it('adds the classes and its style, and removes them', () => {
    startBrowserBehavior(['TEXT_SELECTION', 'OVERSCROLL_NAVIGATION', 'TOUCH_PINCH_ZOOM']);
    expect([...htmlElem.classes].sort()).toEqual([
      'aek-bb-no-overscroll',
      'aek-bb-no-select',
      'aek-bb-touch-pan',
    ]);
    expect([...canvas.classes]).toEqual(['aek-bb-touch-pan']);
    expect(dom.styles).toHaveLength(1);

    removeAllInputListeners();
    expect(htmlElem.classes.size).toBe(0);
    expect(canvas.classes.size).toBe(0);
    expect(dom.styles).toHaveLength(0);
  });

  it("combines the touch entries into the canvas's touch-action", () => {
    startBrowserBehavior(['TOUCH_SCROLL', 'TOUCH_PINCH_ZOOM']);
    expect([...canvas.classes]).toEqual(['aek-bb-touch-none']);
    setPreventedBrowserBehaviors(['TOUCH_SCROLL']);
    expect([...canvas.classes]).toEqual(['aek-bb-touch-pinch']);
    setPreventedBrowserBehaviors(['DOUBLE_TAP_ZOOM']);
    expect([...canvas.classes]).toEqual(['aek-bb-touch-manipulation']);
    expect([...htmlElem.classes]).toEqual(['aek-bb-touch-manipulation']);
  });
});

describe('scopes and removal', () => {
  it('removes every listener with the input listeners, and forgets the set', () => {
    startBrowserBehavior(['F5', 'RIGHT_CLICK_CANVAS']);
    removeAllInputListeners();
    expect(key('keydown', 'F5')).toBe(false);
    expect(fire(dom.win, 'contextmenu', canvas)).toBe(false);
    expect(getPreventedBrowserBehaviors()).toEqual([]);
  });

  it('CANVAS: listens on the canvas only, its root takes the classes, the overscroll stays', () => {
    const root = createElem('DIV');
    setInputScope('CANVAS', root as unknown as HTMLElement);
    startBrowserBehavior(['F5', 'MOD_WHEEL_ZOOM', 'TEXT_SELECTION', 'OVERSCROLL_NAVIGATION']);
    expect(key('keydown', 'F5')).toBe(false);
    expect(key('keydown', 'F5', {}, { on: canvas, target: canvas })).toBe(true);
    expect(canvas.tabIndex).toBe(0);
    expect(fire(dom.win, 'wheel', body, { ctrlKey: true })).toBe(false);
    expect(fire(canvas, 'wheel', canvas, { ctrlKey: true })).toBe(true);
    expect([...root.classes]).toEqual(['aek-bb-no-select']);
    expect(htmlElem.classes.size).toBe(0);
    expect(fire(root, 'selectstart', body)).toBe(true);
  });

  it('NONE: adds nothing', () => {
    setInputScope('NONE');
    startBrowserBehavior(['F5', 'TEXT_SELECTION']);
    expect(key('keydown', 'F5')).toBe(false);
    expect(htmlElem.classes.size).toBe(0);
    expect(dom.styles).toHaveLength(0);
  });
});

describe('keyboard lock', () => {
  it("locks the prevented KEYBOARD_LOCK entries' keys while fullscreen", () => {
    startBrowserBehavior(['MOD_W', 'F5', 'ESCAPE'], { keyboardLock: true });
    expect(dom.keyboard.lock).not.toHaveBeenCalled();
    dom.doc.fullscreenElement = canvas;
    dom.doc.dispatchEvent(new Event('fullscreenchange'));
    expect(dom.keyboard.lock).toHaveBeenCalledWith(['KeyW', 'Escape']);
    dom.doc.fullscreenElement = null;
    dom.doc.dispatchEvent(new Event('fullscreenchange'));
    expect(dom.keyboard.unlock).toHaveBeenCalledTimes(1);
  });

  it('locks nothing without the option, or without a lock entry', () => {
    startBrowserBehavior(['MOD_W']);
    dom.doc.fullscreenElement = canvas;
    dom.doc.dispatchEvent(new Event('fullscreenchange'));
    setPreventedBrowserBehaviors(['F5']);
    dom.doc.dispatchEvent(new Event('fullscreenchange'));
    expect(dom.keyboard.lock).not.toHaveBeenCalled();
  });

  it('unlocks when removed while fullscreen', () => {
    dom.doc.fullscreenElement = canvas;
    startBrowserBehavior(['MOD_T'], { keyboardLock: true });
    expect(dom.keyboard.lock).toHaveBeenCalledWith(['KeyT']);
    removeAllInputListeners();
    expect(dom.keyboard.unlock).toHaveBeenCalledTimes(1);
  });
});
