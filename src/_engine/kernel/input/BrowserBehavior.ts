// The prevention of the browser's own key and mouse behaviours (p770 D6): the listeners by the
// input scope, the CSS classes, the Keyboard Lock (D4) and the debug env's warnings. The boot
// `import()`s it only when the app's `defaultBrowserBehavior` prevents something in the current
// mode, so an app that doesn't set the key loads none of it.
// - The keys are prevented in the bubble phase (D6 said capture): the UI kit's game menus
//   (SpatialNavigation.ts) and its colour picker skip a key whose default is already prevented, so
//   a capture-phase prevent would take the arrows and Escape away from them. A kit control that
//   stops a key's propagation keeps it, which is the kit's own use of the key.
// - The chords are looked up by `KeyboardEvent.key` in both cases (a map with the upper and lower
//   case of each letter), and an Alt chord by `code` (macOS composes an Option chord's key: ⌥J is
//   ∆), so no string or object is made per event. KeyboardInput.ts isn't imported: an app without
//   key bindings keeps it out of this chunk.
// - It never stops propagation: the engine's bindings and action maps see every event as before.
import { onRendererCreated } from '../render/Renderer';
import { IS_DEBUG_ENV } from '../config/Config';
import { loadDebugModuleAsync } from '../config/DebugModules';
import { lwarn } from '../../utils/Logger';
import {
  BROWSER_BEHAVIORS,
  getBrowserBehaviorBlockable,
  isBrowserBehaviorOnPlatform,
  isMetaModPlatform,
  type BrowserBehaviorId,
  type BrowserFamily,
  type BrowserPlatform,
} from './BrowserBehaviors';
import { addInputListenerRemover, getInputScope, getInputScopeRoot } from './InputState';
import type { Modifiers } from './InputSharedTypes';

/** A catalogue chord, its `mod` resolved for the platform */
type CompiledBrowserChord = Required<Modifiers> & {
  id: BrowserBehaviorId;
  /** The modifier the chord's own key sets on its events (Alt's keyup has no `altKey`, its
   * keydown has): not compared */
  own: keyof Modifiers | undefined;
};

type ChordLookup = {
  byKey: Map<string, CompiledBrowserChord[]>;
  byCode: Map<string, CompiledBrowserChord[]>;
};

/**
 * The start's options (the boot's, from `AppConfig`).
 * @internal
 */
export type BrowserBehaviorStartOpts = {
  /** `AppConfig.browserKeyboardLock` */
  keyboardLock?: boolean;
};

const OWN_MODIFIER: { [key: string]: keyof Modifiers } = {
  Shift: 'shift',
  Control: 'ctrl',
  Alt: 'alt',
  Meta: 'meta',
};

const CLASS_SELECT = 'aek-bb-no-select';
const CLASS_CALLOUT = 'aek-bb-no-callout';
const CLASS_OVERSCROLL = 'aek-bb-no-overscroll';
const TOUCH_CLASSES = {
  NONE: 'aek-bb-touch-none',
  PAN: 'aek-bb-touch-pan',
  PINCH: 'aek-bb-touch-pinch',
  MANIPULATION: 'aek-bb-touch-manipulation',
} as const;
type TouchClass = keyof typeof TOUCH_CLASSES;

const STYLE_TEXT = `
.${CLASS_SELECT} { user-select: none; -webkit-user-select: none; }
.${CLASS_SELECT} :is(input, textarea, [contenteditable]:not([contenteditable="false"])) { user-select: text; -webkit-user-select: text; }
.${CLASS_CALLOUT} { -webkit-touch-callout: none; }
.${CLASS_OVERSCROLL}, .${CLASS_OVERSCROLL} body { overscroll-behavior: none; }
.${TOUCH_CLASSES.NONE} { touch-action: none; }
.${TOUCH_CLASSES.PAN} { touch-action: pan-x pan-y; }
.${TOUCH_CLASSES.PINCH} { touch-action: pinch-zoom; }
.${TOUCH_CLASSES.MANIPULATION} { touch-action: manipulation; }
`;

let prevented = new Set<BrowserBehaviorId>();
let startOpts: BrowserBehaviorStartOpts = {};
/** Removes what the current start added (null: not started) */
let removeCurrent: (() => void) | null = null;
/** Bumped by each start and removal, so a canvas callback of an older start does nothing */
let generation = 0;

/**
 * The platform the page runs on, from `navigator.userAgentData` or `navigator.platform` (an iPad
 * reporting macOS is iOS when it has touch points).
 * @internal
 */
export const getBrowserPlatform = (): BrowserPlatform => {
  if (typeof navigator === 'undefined') return 'WINDOWS';
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  const platform = (nav.userAgentData?.platform || nav.platform || '').toLowerCase();
  const ua = (nav.userAgent || '').toLowerCase();
  if (/iphone|ipad|ipod/.test(platform) || /iphone|ipad|ipod/.test(ua)) return 'IOS';
  if (/android/.test(platform) || /android/.test(ua)) return 'ANDROID';
  if (/mac/.test(platform)) return (nav.maxTouchPoints ?? 0) > 1 ? 'IOS' : 'MACOS';
  if (/win/.test(platform)) return 'WINDOWS';
  if (/linux|x11|cros/.test(platform)) return 'LINUX';
  return /mac/.test(ua) ? 'MACOS' : /win/.test(ua) ? 'WINDOWS' : 'LINUX';
};

/**
 * The browser engine the page runs in, from the user agent (Chromium when it can't tell; Safari
 * on iOS, where every browser is WebKit).
 * @internal
 */
export const getBrowserFamily = (): BrowserFamily => {
  if (typeof navigator === 'undefined') return 'CHROMIUM';
  const ua = navigator.userAgent || '';
  // Every iOS browser is WebKit (CriOS, FxiOS)
  if (getBrowserPlatform() === 'IOS') return 'SAFARI';
  if (/firefox/i.test(ua)) return 'FIREFOX';
  if (/chrome|chromium|edg\//i.test(ua)) return 'CHROMIUM';
  if (/safari/i.test(ua)) return 'SAFARI';
  return 'CHROMIUM';
};

/** Adds a chord under each case of its key (a letter's `key` follows Shift and Caps Lock) */
const addToLookup = (
  map: Map<string, CompiledBrowserChord[]>,
  key: string,
  c: CompiledBrowserChord
) => {
  const keys = key.length === 1 ? new Set([key.toLowerCase(), key.toUpperCase()]) : [key];
  for (const k of keys) {
    const list = map.get(k);
    if (list) list.push(c);
    else map.set(k, [c]);
  }
};

/** The prevented key behaviours' chords on the platform, by the event whose default they take */
const compileChords = (platform: BrowserPlatform) => {
  const keydown: ChordLookup = { byKey: new Map(), byCode: new Map() };
  const keyup: ChordLookup = { byKey: new Map(), byCode: new Map() };
  const isMetaMod = isMetaModPlatform(platform);
  for (const id of prevented) {
    const { chords, how } = BROWSER_BEHAVIORS[id];
    if (!chords || !isBrowserBehaviorOnPlatform(id, platform)) continue;
    for (const chord of chords) {
      const c: CompiledBrowserChord = {
        id,
        ctrl: !!chord.ctrl || (!!chord.mod && !isMetaMod),
        shift: !!chord.shift,
        alt: !!chord.alt,
        meta: !!chord.meta || (!!chord.mod && isMetaMod),
        own: OWN_MODIFIER[chord.key],
      };
      for (const lookup of [how.includes('KEYDOWN') && keydown, how.includes('KEYUP') && keyup]) {
        if (!lookup) continue;
        if (c.alt && !c.own) addToLookup(lookup.byCode, chord.code, c);
        else addToLookup(lookup.byKey, chord.key, c);
      }
    }
  }
  return { keydown, keyup };
};

const modifiersMatch = (c: CompiledBrowserChord, e: KeyboardEvent) =>
  (c.own === 'ctrl' || c.ctrl === e.ctrlKey) &&
  (c.own === 'shift' || c.shift === e.shiftKey) &&
  (c.own === 'alt' || c.alt === e.altKey) &&
  (c.own === 'meta' || c.meta === e.metaKey);

const findIn = (list: CompiledBrowserChord[] | undefined, e: KeyboardEvent) => {
  if (!list) return undefined;
  for (let i = 0; i < list.length; i++) if (modifiersMatch(list[i], e)) return list[i].id;
  return undefined;
};

const matchKeyEvent = (lookup: ChordLookup, e: KeyboardEvent): BrowserBehaviorId | undefined =>
  findIn(lookup.byKey.get(e.key), e) ?? findIn(lookup.byCode.get(e.code), e);

/** The element an event's target is, or the element a text node is in */
const getTargetElem = (e: Event): Element | null => {
  const target = e.target as (Partial<Element> & { parentElement?: Element | null }) | null;
  if (!target) return null;
  return typeof target.closest === 'function' ? (target as Element) : target.parentElement ?? null;
};

/** The inputs that take no typing: a key on one (a checkbox, a button) is no text field's */
const NON_TEXT_INPUT_TYPES = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
]);

/** A text field's events are never prevented (D3): typing, its clipboard and its undo stay */
const isTextField = (elem: Element | null) => {
  if (!elem) return false;
  const tag = elem.tagName;
  if (tag === 'INPUT') return !NON_TEXT_INPUT_TYPES.has((elem as HTMLInputElement).type);
  return !!(elem as HTMLElement).isContentEditable || tag === 'TEXTAREA' || tag === 'SELECT';
};

const getTouchClass = (scroll: boolean, pinch: boolean, doubleTap: boolean): TouchClass | null => {
  if (scroll) return pinch ? 'NONE' : 'PINCH';
  if (pinch) return 'PAN';
  return doubleTap ? 'MANIPULATION' : null;
};

/** Adds the listeners and classes for the current set by the input scope; returns their remover */
const addPrevention = (): (() => void) | null => {
  const scope = getInputScope();
  if (scope === 'NONE' || !prevented.size) return null;
  const isWindowScope = scope === 'WINDOW';
  const platform = getBrowserPlatform();
  const { keydown, keyup } = compileChords(platform);
  const has = (id: BrowserBehaviorId) => prevented.has(id);
  const removers: (() => void)[] = [];
  const listen = (
    target: EventTarget,
    type: string,
    fn: EventListener,
    opts?: AddEventListenerOptions
  ) => {
    target.addEventListener(type, fn, opts);
    removers.push(() => target.removeEventListener(type, fn, opts));
  };

  let canvas: HTMLElement | null = null;
  let isKeyboardContextMenuPending = false;

  const onKeyDown = (e: KeyboardEvent) => {
    isKeyboardContextMenuPending = false;
    if (isTextField(getTargetElem(e))) return;
    const id = matchKeyEvent(keydown, e);
    if (!id) return;
    e.preventDefault();
    // The context menu key's and Shift+F10's menu comes as a contextmenu event after the key
    if (id === 'CONTEXT_MENU_KEY' || id === 'SHIFT_F10') isKeyboardContextMenuPending = true;
  };
  const onKeyUp = (e: KeyboardEvent) => {
    if (!isTextField(getTargetElem(e)) && matchKeyEvent(keyup, e)) e.preventDefault();
  };

  const onContextMenu = (e: MouseEvent) => {
    const elem = getTargetElem(e);
    if (isTextField(elem)) return;
    if (isKeyboardContextMenuPending) {
      isKeyboardContextMenuPending = false;
      e.preventDefault();
    } else if ((e as PointerEvent).pointerType === 'touch') {
      if (has('LONG_PRESS_CALLOUT')) e.preventDefault();
    } else if (has('RIGHT_CLICK_CANVAS') && e.target === canvas) {
      e.preventDefault();
    }
  };
  // The middle button's autoscroll (its press) and Linux's primary paste (its release), the back
  // and forward buttons' navigation (Chromium on the release, Firefox on the auxclick)
  const onButton = (e: MouseEvent) => {
    if (e.type === 'mousedown') isKeyboardContextMenuPending = false;
    const isMiddle = e.button === 1 && e.target === canvas && has('MIDDLE_CLICK_CANVAS');
    const isBackForward = (e.button === 3 || e.button === 4) && has('BACK_FORWARD_BUTTONS');
    if (isMiddle || isBackForward) e.preventDefault();
  };
  const onWheel = (e: WheelEvent) => {
    if (e.ctrlKey) {
      if (has('MOD_WHEEL_ZOOM')) e.preventDefault();
    } else if (e.target === canvas && has(e.shiftKey ? 'SHIFT_WHEEL' : 'WHEEL_SCROLL')) {
      e.preventDefault();
    }
  };
  const onDragStart = (e: DragEvent) => {
    const elem = getTargetElem(e);
    // An element made draggable on purpose (`draggable="true"`) keeps its drag
    if (isTextField(elem) || elem?.closest('[draggable="true"]')) return;
    e.preventDefault();
  };
  const onSelectStart = (e: Event) => {
    if (!isTextField(getTargetElem(e))) e.preventDefault();
  };

  const hasKeys = keydown.byKey.size + keydown.byCode.size > 0;
  const hasKeyUps = keyup.byKey.size + keyup.byCode.size > 0;
  const hasContextMenu =
    has('RIGHT_CLICK_CANVAS') ||
    has('LONG_PRESS_CALLOUT') ||
    has('CONTEXT_MENU_KEY') ||
    has('SHIFT_F10');
  const hasButtons = has('MIDDLE_CLICK_CANVAS') || has('BACK_FORWARD_BUTTONS');
  const hasCanvasWheel = has('WHEEL_SCROLL') || has('SHIFT_WHEEL');

  // The page-wide parts: on the window in the WINDOW scope (the canvas ones test the target)
  if (isWindowScope) {
    if (hasKeys) listen(window, 'keydown', onKeyDown as EventListener);
    if (hasKeyUps) listen(window, 'keyup', onKeyUp as EventListener);
    if (hasContextMenu) listen(window, 'contextmenu', onContextMenu as EventListener);
    if (hasButtons) {
      for (const type of ['mousedown', 'mouseup', 'auxclick']) {
        listen(window, type, onButton as EventListener);
      }
    }
    // Non-passive on the window only for the page zoom: elsewhere the HUD's scrolling stays on
    // the compositor
    if (has('MOD_WHEEL_ZOOM')) {
      listen(window, 'wheel', onWheel as EventListener, { passive: false });
    }
    if (has('DRAG_START')) listen(window, 'dragstart', onDragStart as EventListener);
    if (has('TEXT_SELECTION')) listen(document, 'selectstart', onSelectStart);
  }

  // The classes: on the page's root (WINDOW) or the scope's root, the mount's container (CANVAS)
  const touchRootClass = getTouchClass(false, has('TOUCH_PINCH_ZOOM'), has('DOUBLE_TAP_ZOOM'));
  const touchCanvasClass = getTouchClass(
    has('TOUCH_SCROLL'),
    has('TOUCH_PINCH_ZOOM'),
    has('DOUBLE_TAP_ZOOM')
  );
  const addClasses = (elem: Element, classes: (string | false | null)[]) => {
    const added = classes.filter((c): c is string => !!c && !elem.classList.contains(c));
    if (!added.length) return;
    elem.classList.add(...added);
    removers.push(() => elem.classList.remove(...added));
  };
  const rootClasses = [
    has('TEXT_SELECTION') && CLASS_SELECT,
    has('LONG_PRESS_CALLOUT') && CLASS_CALLOUT,
    // The host page's overscroll stays the host's
    isWindowScope && has('OVERSCROLL_NAVIGATION') && CLASS_OVERSCROLL,
  ];
  const needsStyle = rootClasses.some(Boolean) || !!touchCanvasClass;
  if (needsStyle) {
    const style = document.createElement('style');
    style.setAttribute('data-aek-browser-behavior', '');
    style.textContent = STYLE_TEXT;
    document.head.appendChild(style);
    removers.push(() => style.remove());
  }
  const startGeneration = generation;

  // The canvas parts, once it exists (createRenderer runs this right away when it does)
  onRendererCreated((renderer) => {
    if (startGeneration !== generation) return;
    canvas = renderer.domElement;
    const root = isWindowScope ? document.documentElement : getInputScopeRoot() ?? canvas;
    addClasses(root, [
      ...rootClasses,
      root !== canvas && touchRootClass && TOUCH_CLASSES[touchRootClass],
    ]);
    addClasses(canvas, [touchCanvasClass && TOUCH_CLASSES[touchCanvasClass]]);
    if (isWindowScope) {
      if (hasCanvasWheel && !has('MOD_WHEEL_ZOOM')) {
        listen(canvas, 'wheel', onWheel as EventListener, { passive: false });
      }
      return;
    }
    // CANVAS: everything on the canvas, the keys while it has focus (it takes a tabindex)
    if (hasKeys || hasKeyUps) {
      if (!canvas.hasAttribute('tabindex')) canvas.tabIndex = 0;
      if (hasKeys) listen(canvas, 'keydown', onKeyDown as EventListener);
      if (hasKeyUps) listen(canvas, 'keyup', onKeyUp as EventListener);
    }
    if (hasContextMenu) listen(canvas, 'contextmenu', onContextMenu as EventListener);
    if (hasButtons) {
      for (const type of ['mousedown', 'mouseup', 'auxclick']) {
        listen(canvas, type, onButton as EventListener);
      }
    }
    if (hasCanvasWheel || has('MOD_WHEEL_ZOOM')) {
      listen(canvas, 'wheel', onWheel as EventListener, { passive: false });
    }
    if (has('DRAG_START')) listen(canvas, 'dragstart', onDragStart as EventListener);
    if (has('TEXT_SELECTION')) listen(root, 'selectstart', onSelectStart);
  });

  if (startOpts.keyboardLock) addKeyboardLock(platform, removers);

  return () => {
    for (let i = removers.length - 1; i >= 0; i--) removers[i]();
  };
};

type KeyboardLockApi = { lock: (codes?: string[]) => Promise<void>; unlock: () => void };

/** D4: the prevented `KEYBOARD_LOCK` entries' physical keys, locked while the page is fullscreen */
const addKeyboardLock = (platform: BrowserPlatform, removers: (() => void)[]) => {
  const family = getBrowserFamily();
  const codes = new Set<string>();
  for (const id of prevented) {
    if (!isBrowserBehaviorOnPlatform(id, platform)) continue;
    if (getBrowserBehaviorBlockable(id, family, platform) !== 'KEYBOARD_LOCK') continue;
    for (const chord of BROWSER_BEHAVIORS[id].chords ?? []) codes.add(chord.code);
  }
  const keyboard = (navigator as Navigator & { keyboard?: Partial<KeyboardLockApi> }).keyboard;
  if (!codes.size || typeof keyboard?.lock !== 'function') return;
  const api = keyboard as KeyboardLockApi;
  const codeList = [...codes];
  let isLocked = false;
  const apply = () => {
    if (document.fullscreenElement) {
      isLocked = true;
      api.lock(codeList).catch((err: unknown) => lwarn('The keyboard lock failed.', err));
    } else if (isLocked) {
      isLocked = false;
      api.unlock();
    }
  };
  document.addEventListener('fullscreenchange', apply);
  removers.push(() => {
    document.removeEventListener('fullscreenchange', apply);
    if (isLocked) api.unlock();
    isLocked = false;
  });
  apply();
};

const applyPrevention = () => {
  removeCurrent?.();
  generation++;
  removeCurrent = addPrevention();
  if (IS_DEBUG_ENV) void warnInDebugEnvAsync();
};

const warnInDebugEnvAsync = async () => {
  const warnings = await loadDebugModuleAsync(
    () => import('./debug/_dbg__BrowserBehaviorWarnings')
  );
  warnings?.current?.warnBrowserBehaviors({
    prevented: [...prevented],
    platform: getBrowserPlatform(),
    family: getBrowserFamily(),
    keyboardLock: !!startOpts.keyboardLock,
  });
};

/** Forgets the prevention (the mount's unmount, through InputState.ts) */
const removeBrowserBehavior = () => {
  removeCurrent?.();
  removeCurrent = null;
  generation++;
  prevented = new Set();
};

/**
 * Starts preventing the browser behaviours `ids` (the boot's, with the ids its config resolves to
 * `false` in the current mode): the listeners by the input scope, the CSS classes and the keyboard
 * lock. A second call replaces the set.
 * @internal
 */
export const startBrowserBehavior = (
  ids: readonly BrowserBehaviorId[],
  opts: BrowserBehaviorStartOpts = {}
): void => {
  // A set: adding it again adds nothing
  addInputListenerRemover(removeBrowserBehavior);
  startOpts = opts;
  prevented = new Set(ids);
  applyPrevention();
};

/**
 * The browser behaviours the engine prevents now.
 * @internal
 */
export const getPreventedBrowserBehaviors = (): BrowserBehaviorId[] => [...prevented];

/**
 * Replaces the prevented set at runtime: the `browserDefaults` check scene's toggles (debug
 * tooling; an app sets `AppConfig.defaultBrowserBehavior`).
 * @internal
 * @param ids the behaviours to prevent
 * @param opts the options (default: the current ones, the boot's keyboard lock)
 */
export const setPreventedBrowserBehaviors = (
  ids: readonly BrowserBehaviorId[],
  opts: BrowserBehaviorStartOpts = startOpts
): void => startBrowserBehavior(ids, opts);

/**
 * Whether the keyboard lock is on (`AppConfig.browserKeyboardLock`, or the check scene's switch).
 * @internal
 */
export const isBrowserKeyboardLockOn = (): boolean => !!startOpts.keyboardLock;

/**
 * The catalogue's descriptions and per-browser notes (`_dbg__BrowserBehaviorNotes.ts`): the
 * `browserDefaults` check scene's. Null outside the debug env and prod test mode.
 * @internal
 */
export const loadBrowserBehaviorNotesAsync = async () => {
  const ref = await loadDebugModuleAsync(() => import('./debug/_dbg__BrowserBehaviorNotes'), true);
  return ref?.current ?? null;
};
