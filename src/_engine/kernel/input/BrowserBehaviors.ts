// The catalogue of the browser's own key and mouse behaviours the engine knows (p770 D1): each
// one's trigger, platforms, whether a page can block it and how the engine prevents it. Pure data,
// no DOM at load (the entries are built by small helpers at load, which is why nothing the boot
// imports statically imports this module). Public on `aekasha` (a desktop shell builds its blocked
// chords from it), so an app that imports none of it bundles none of it; in the engine only the
// prevention (BrowserBehavior.ts, loaded when the config prevents something) and the debug tooling
// import it; the config's resolver is BrowserBehaviorConfig.ts. The descriptions and the
// per-browser notes don't ship: they are in `debug/_dbg__BrowserBehaviorNotes.ts`. The `blockable`
// values are the check scene's manual matrix (p770 Phase 2, 2026-12-03: Chromium and Firefox on
// Windows and macOS, Safari on macOS; the tab keys in Chromium with the keyboard lock on); an entry
// the matrix didn't reach is marked `unverified` in the notes, and Linux wasn't in it.
// On macOS an Option chord's `key` is the composed character (⌥J gives ∆), so the `MOD_ALT_*`
// entries are matched by `code`.
import type { KeyChord } from './KeyboardInput';
import type { Modifiers } from './InputSharedTypes';

/**
 * A browser behaviour's id. The keys' ids name their chord, `MOD_` being Ctrl on Windows, Linux and
 * Android and ⌘ on macOS and iOS (how browsers assign their shortcuts): `MOD_R` is Ctrl+R and ⌘R.
 * A behaviour whose chord differs per platform has an id per chord (back is `ALT_LEFT` and
 * `MOD_LEFT_BRACKET`), so an app can keep one and prevent another. The mouse and touch ids name
 * the gesture.
 */
export type BrowserBehaviorId =
  // Function keys
  | 'F1'
  | 'F3'
  | 'SHIFT_F3'
  | 'F5'
  | 'SHIFT_F5'
  | 'MOD_F5'
  | 'F6'
  | 'F7'
  | 'SHIFT_F7'
  | 'F10'
  | 'F11'
  | 'F12'
  // Reload and navigation
  | 'MOD_R'
  | 'MOD_SHIFT_R'
  | 'ALT_LEFT'
  | 'ALT_RIGHT'
  | 'MOD_LEFT_BRACKET'
  | 'MOD_RIGHT_BRACKET'
  | 'MOD_LEFT'
  | 'MOD_RIGHT'
  | 'BACKSPACE'
  | 'ALT_HOME'
  | 'ESCAPE'
  // Address bar and search
  | 'MOD_L'
  | 'ALT_D'
  | 'MOD_K'
  | 'MOD_E'
  // Page
  | 'MOD_S'
  | 'MOD_O'
  | 'MOD_P'
  | 'MOD_U'
  | 'MOD_F'
  | 'MOD_G'
  | 'MOD_SHIFT_G'
  | 'MOD_D'
  | 'MOD_PLUS'
  | 'MOD_MINUS'
  | 'MOD_0'
  | 'MOD_A'
  | 'MOD_C'
  | 'MOD_X'
  | 'MOD_V'
  | 'MOD_Z'
  | 'MOD_Y'
  | 'MOD_SHIFT_Z'
  | 'MOD_H'
  | 'MOD_J'
  | 'MOD_SHIFT_B'
  | 'MOD_SHIFT_O'
  | 'MOD_SHIFT_DELETE'
  | 'MOD_SHIFT_BACKSPACE'
  // DevTools
  | 'MOD_SHIFT_I'
  | 'MOD_SHIFT_J'
  | 'MOD_SHIFT_C'
  | 'MOD_ALT_I'
  | 'MOD_ALT_J'
  | 'MOD_ALT_C'
  | 'MOD_SHIFT_K'
  | 'MOD_SHIFT_E'
  | 'MOD_ALT_K'
  | 'MOD_ALT_E'
  // Find as you type
  | 'SLASH'
  | 'APOSTROPHE'
  // Scrolling
  | 'SPACE'
  | 'SHIFT_SPACE'
  | 'PAGE_UP'
  | 'PAGE_DOWN'
  | 'HOME'
  | 'END'
  | 'ARROW_UP'
  | 'ARROW_DOWN'
  | 'ARROW_LEFT'
  | 'ARROW_RIGHT'
  // Focus
  | 'TAB'
  | 'SHIFT_TAB'
  // Menu bar
  | 'ALT'
  // Context menu
  | 'CONTEXT_MENU_KEY'
  | 'SHIFT_F10'
  // Tabs and windows
  | 'MOD_T'
  | 'MOD_N'
  | 'MOD_SHIFT_N'
  | 'MOD_SHIFT_P'
  | 'MOD_W'
  | 'MOD_F4'
  | 'MOD_SHIFT_W'
  | 'MOD_SHIFT_T'
  | 'CTRL_TAB'
  | 'CTRL_SHIFT_TAB'
  | 'MOD_PAGE_UP'
  | 'MOD_PAGE_DOWN'
  | 'MOD_1'
  | 'MOD_2'
  | 'MOD_3'
  | 'MOD_4'
  | 'MOD_5'
  | 'MOD_6'
  | 'MOD_7'
  | 'MOD_8'
  | 'MOD_9'
  // Quit, close, minimise
  | 'ALT_F4'
  | 'MOD_Q'
  | 'MOD_SHIFT_Q'
  | 'MOD_M'
  // The OS
  | 'META'
  | 'ALT_TAB'
  | 'META_TAB'
  | 'META_SPACE'
  | 'CTRL_ALT_DELETE'
  | 'PRINT_SCREEN'
  // Mouse
  | 'RIGHT_CLICK_CANVAS'
  | 'MIDDLE_CLICK_CANVAS'
  | 'BACK_FORWARD_BUTTONS'
  | 'MOD_WHEEL_ZOOM'
  | 'WHEEL_SCROLL'
  | 'SHIFT_WHEEL'
  | 'DRAG_START'
  | 'TEXT_SELECTION'
  // Touch
  | 'TOUCH_PINCH_ZOOM'
  | 'DOUBLE_TAP_ZOOM'
  | 'TOUCH_SCROLL'
  | 'OVERSCROLL_NAVIGATION'
  | 'LONG_PRESS_CALLOUT';

/**
 * The platforms a browser behaviour's catalogue entry knows.
 */
export type BrowserPlatform = 'WINDOWS' | 'MACOS' | 'LINUX' | 'IOS' | 'ANDROID';

/**
 * The browser engines whose behaviour differs (Chrome, Edge and the others on Blink are
 * `CHROMIUM`).
 */
export type BrowserFamily = 'CHROMIUM' | 'FIREFOX' | 'SAFARI';

/**
 * Whether a page can block a browser behaviour: `YES` (preventing its event's default does), `NO`
 * (the browser or the OS keeps it), `KEYBOARD_LOCK` (only through the Keyboard Lock API, in
 * Chromium while the page is fullscreen).
 */
export type BrowserBehaviorBlockable = 'YES' | 'KEYBOARD_LOCK' | 'NO';

/**
 * How the engine prevents a browser behaviour: the event whose default it prevents (`KEYUP` is
 * Alt's menu bar, `MOUSEUP` the back and forward buttons, `WHEEL` a non-passive listener), or
 * `CSS` (a class on the canvas or the root: `touch-action`, `overscroll-behavior`,
 * `user-select`, `-webkit-touch-callout`).
 */
export type BrowserBehaviorHow =
  | 'KEYDOWN'
  | 'KEYUP'
  | 'CONTEXTMENU'
  | 'MOUSEDOWN'
  | 'MOUSEUP'
  | 'WHEEL'
  | 'DRAGSTART'
  | 'SELECTSTART'
  | 'CSS';

/**
 * A browser behaviour's chord: a key with its modifiers, `mod` being the platform's (Ctrl, or ⌘ on
 * macOS and iOS; {@link getBrowserBehaviorChords} resolves it).
 */
export type BrowserChord = Modifiers & {
  /** `KeyboardEvent.key`, a letter in lower case (the engine matches it in any case) */
  key: string;
  /** `KeyboardEvent.code`, the physical key: what the Keyboard Lock API and a desktop shell take */
  code: string;
  /** Ctrl on Windows, Linux and Android, ⌘ (Meta) on macOS and iOS */
  mod?: boolean;
};

/**
 * Where a browser behaviour's `blockable` differs from the entry's: in these browsers (all when
 * left out) on these platforms (all when left out).
 */
export type BrowserBlockableException = {
  browsers?: readonly BrowserFamily[];
  platforms?: readonly BrowserPlatform[];
  blockable: BrowserBehaviorBlockable;
};

/**
 * A browser behaviour's catalogue entry (its id is its key in {@link BROWSER_BEHAVIORS}).
 */
export type BrowserBehavior = {
  /** What triggers it: a key chord (`chords`), or a mouse or touch gesture (named by the id) */
  device: 'KEYBOARD' | 'MOUSE' | 'TOUCH';
  /** A key behaviour's chords: any of them triggers it */
  chords?: readonly BrowserChord[];
  /** The platforms whose browsers have it */
  platforms: 'ALL' | readonly BrowserPlatform[];
  /** The browsers that have it (all when left out) */
  browsers?: readonly BrowserFamily[];
  /** Whether a page can block it */
  blockable: BrowserBehaviorBlockable;
  /** Where `blockable` differs, by browser and platform */
  blockableExceptions?: readonly BrowserBlockableException[];
  /** `NO`: a desktop shell (Electron) can't block it either (the OS keeps it). Left out, a shell
   * can. */
  shell?: 'NO';
  /** How the engine prevents it */
  how: readonly BrowserBehaviorHow[];
};

const DESKTOP_NOT_MAC = ['WINDOWS', 'LINUX'] as const;
const MAC = ['MACOS'] as const;

/** A key behaviour a page blocks (an entry spreads it and overrides what differs) */
const k = (chords: BrowserChord[]): BrowserBehavior => ({
  device: 'KEYBOARD',
  chords,
  platforms: 'ALL',
  blockable: 'YES',
  how: ['KEYDOWN'],
});

/** A tab or window key: Chromium keeps it, but its Keyboard Lock reaches it while fullscreen.
 * Firefox and Safari have no Keyboard Lock: whether a page prevents it there is `firefox` and
 * `safari` (`safari` left out: a key Safari doesn't have, or not on macOS) */
const tab = (
  chords: BrowserChord[],
  firefox: 'YES' | 'NO',
  safari?: 'YES' | 'NO'
): BrowserBehavior => ({
  ...k(chords),
  blockable: 'KEYBOARD_LOCK',
  blockableExceptions: [
    { browsers: ['FIREFOX'], blockable: firefox },
    ...(safari ? [{ browsers: ['SAFARI'] as const, blockable: safari }] : []),
  ],
});

/** An OS key: out of a page's and a shell's reach */
const os = (chords: BrowserChord[]): BrowserBehavior => ({
  ...k(chords),
  blockable: 'NO',
  shell: 'NO',
});

/** A mouse or touch gesture a page blocks, named by its id */
const gesture = (device: 'MOUSE' | 'TOUCH', how: BrowserBehaviorHow[]): BrowserBehavior => ({
  device,
  platforms: 'ALL',
  blockable: 'YES',
  how,
});

/**
 * Every browser behaviour the engine knows, by id: what a desktop shell or an app's own key
 * handling reads to know which chords the browser takes. Read only.
 * @example
 * // The physical keys a desktop shell blocks on Windows (it can't block the OS's)
 * const blocked = Object.values(BROWSER_BEHAVIORS)
 *   .filter((b) => b.device === 'KEYBOARD' && b.shell !== 'NO')
 *   .filter((b) => b.platforms === 'ALL' || b.platforms.includes('WINDOWS'))
 *   .flatMap((b) => b.chords ?? [])
 *   .map((c) => ({ code: c.code, control: c.ctrl || c.mod, shift: c.shift, alt: c.alt }));
 */
export const BROWSER_BEHAVIORS: { readonly [id in BrowserBehaviorId]: BrowserBehavior } = {
  // Function keys
  F1: k([{ key: 'F1', code: 'F1' }]),
  F3: k([{ key: 'F3', code: 'F3' }]),
  SHIFT_F3: k([{ key: 'F3', code: 'F3', shift: true }]),
  F5: k([{ key: 'F5', code: 'F5' }]),
  SHIFT_F5: k([{ key: 'F5', code: 'F5', shift: true }]),
  MOD_F5: k([{ key: 'F5', code: 'F5', mod: true }]),
  F6: k([{ key: 'F6', code: 'F6' }]),
  F7: k([{ key: 'F7', code: 'F7' }]),
  SHIFT_F7: { ...k([{ key: 'F7', code: 'F7', shift: true }]), browsers: ['FIREFOX'] },
  F10: { ...k([{ key: 'F10', code: 'F10' }]), platforms: DESKTOP_NOT_MAC },
  F11: { ...k([{ key: 'F11', code: 'F11' }]), platforms: DESKTOP_NOT_MAC, blockable: 'NO' },
  F12: k([{ key: 'F12', code: 'F12' }]),

  // Reload and navigation
  MOD_R: k([{ key: 'r', code: 'KeyR', mod: true }]),
  MOD_SHIFT_R: k([{ key: 'r', code: 'KeyR', mod: true, shift: true }]),
  ALT_LEFT: {
    ...k([{ key: 'ArrowLeft', code: 'ArrowLeft', alt: true }]),
    platforms: DESKTOP_NOT_MAC,
  },
  ALT_RIGHT: {
    ...k([{ key: 'ArrowRight', code: 'ArrowRight', alt: true }]),
    platforms: DESKTOP_NOT_MAC,
  },
  MOD_LEFT_BRACKET: { ...k([{ key: '[', code: 'BracketLeft', mod: true }]), platforms: MAC },
  MOD_RIGHT_BRACKET: { ...k([{ key: ']', code: 'BracketRight', mod: true }]), platforms: MAC },
  MOD_LEFT: { ...k([{ key: 'ArrowLeft', code: 'ArrowLeft', mod: true }]), platforms: MAC },
  MOD_RIGHT: { ...k([{ key: 'ArrowRight', code: 'ArrowRight', mod: true }]), platforms: MAC },
  BACKSPACE: { ...k([{ key: 'Backspace', code: 'Backspace' }]), browsers: ['FIREFOX'] },
  ALT_HOME: { ...k([{ key: 'Home', code: 'Home', alt: true }]), platforms: DESKTOP_NOT_MAC },
  ESCAPE: {
    ...k([{ key: 'Escape', code: 'Escape' }]),
    blockable: 'KEYBOARD_LOCK',
    blockableExceptions: [{ browsers: ['FIREFOX', 'SAFARI'], blockable: 'NO' }],
  },

  // Address bar and search
  MOD_L: k([{ key: 'l', code: 'KeyL', mod: true }]),
  ALT_D: { ...k([{ key: 'd', code: 'KeyD', alt: true }]), platforms: DESKTOP_NOT_MAC },
  MOD_K: k([{ key: 'k', code: 'KeyK', mod: true }]),
  MOD_E: k([{ key: 'e', code: 'KeyE', mod: true }]),

  // Page
  MOD_S: k([{ key: 's', code: 'KeyS', mod: true }]),
  MOD_O: k([{ key: 'o', code: 'KeyO', mod: true }]),
  MOD_P: k([{ key: 'p', code: 'KeyP', mod: true }]),
  MOD_U: k([{ key: 'u', code: 'KeyU', mod: true }]),
  MOD_F: k([{ key: 'f', code: 'KeyF', mod: true }]),
  MOD_G: k([{ key: 'g', code: 'KeyG', mod: true }]),
  MOD_SHIFT_G: k([{ key: 'g', code: 'KeyG', mod: true, shift: true }]),
  MOD_D: k([{ key: 'd', code: 'KeyD', mod: true }]),
  MOD_PLUS: k([
    { key: '=', code: 'Equal', mod: true },
    { key: '+', code: 'Equal', mod: true, shift: true },
    { key: '+', code: 'NumpadAdd', mod: true },
  ]),
  MOD_MINUS: k([
    { key: '-', code: 'Minus', mod: true },
    { key: '-', code: 'NumpadSubtract', mod: true },
  ]),
  MOD_0: k([
    { key: '0', code: 'Digit0', mod: true },
    { key: '0', code: 'Numpad0', mod: true },
  ]),
  MOD_A: k([{ key: 'a', code: 'KeyA', mod: true }]),
  MOD_C: k([{ key: 'c', code: 'KeyC', mod: true }]),
  MOD_X: k([{ key: 'x', code: 'KeyX', mod: true }]),
  MOD_V: k([{ key: 'v', code: 'KeyV', mod: true }]),
  MOD_Z: k([{ key: 'z', code: 'KeyZ', mod: true }]),
  MOD_Y: k([{ key: 'y', code: 'KeyY', mod: true }]),
  MOD_SHIFT_Z: k([{ key: 'z', code: 'KeyZ', mod: true, shift: true }]),
  MOD_H: k([{ key: 'h', code: 'KeyH', mod: true }]),
  MOD_J: k([{ key: 'j', code: 'KeyJ', mod: true }]),
  MOD_SHIFT_B: k([{ key: 'b', code: 'KeyB', mod: true, shift: true }]),
  MOD_SHIFT_O: k([{ key: 'o', code: 'KeyO', mod: true, shift: true }]),
  MOD_SHIFT_DELETE: {
    ...k([{ key: 'Delete', code: 'Delete', mod: true, shift: true }]),
    platforms: DESKTOP_NOT_MAC,
  },
  MOD_SHIFT_BACKSPACE: {
    ...k([{ key: 'Backspace', code: 'Backspace', mod: true, shift: true }]),
    platforms: MAC,
    browsers: ['CHROMIUM', 'FIREFOX'],
  },

  // DevTools
  MOD_SHIFT_I: {
    ...k([{ key: 'i', code: 'KeyI', mod: true, shift: true }]),
    platforms: DESKTOP_NOT_MAC,
  },
  MOD_SHIFT_J: {
    ...k([{ key: 'j', code: 'KeyJ', mod: true, shift: true }]),
    platforms: DESKTOP_NOT_MAC,
  },
  MOD_SHIFT_C: k([{ key: 'c', code: 'KeyC', mod: true, shift: true }]),
  MOD_ALT_I: { ...k([{ key: 'i', code: 'KeyI', mod: true, alt: true }]), platforms: MAC },
  MOD_ALT_J: {
    ...k([{ key: 'j', code: 'KeyJ', mod: true, alt: true }]),
    platforms: MAC,
    browsers: ['CHROMIUM'],
  },
  MOD_ALT_C: { ...k([{ key: 'c', code: 'KeyC', mod: true, alt: true }]), platforms: MAC },
  MOD_SHIFT_K: {
    ...k([{ key: 'k', code: 'KeyK', mod: true, shift: true }]),
    platforms: DESKTOP_NOT_MAC,
    browsers: ['FIREFOX'],
  },
  MOD_SHIFT_E: {
    ...k([{ key: 'e', code: 'KeyE', mod: true, shift: true }]),
    platforms: DESKTOP_NOT_MAC,
    browsers: ['FIREFOX'],
  },
  MOD_ALT_K: {
    ...k([{ key: 'k', code: 'KeyK', mod: true, alt: true }]),
    platforms: MAC,
    browsers: ['FIREFOX'],
  },
  MOD_ALT_E: {
    ...k([{ key: 'e', code: 'KeyE', mod: true, alt: true }]),
    platforms: MAC,
    browsers: ['FIREFOX'],
  },

  // Find as you type
  SLASH: { ...k([{ key: '/', code: 'Slash' }]), browsers: ['FIREFOX'] },
  APOSTROPHE: { ...k([{ key: "'", code: 'Quote' }]), browsers: ['FIREFOX'] },

  // Scrolling
  SPACE: k([{ key: ' ', code: 'Space' }]),
  SHIFT_SPACE: k([{ key: ' ', code: 'Space', shift: true }]),
  PAGE_UP: k([{ key: 'PageUp', code: 'PageUp' }]),
  PAGE_DOWN: k([{ key: 'PageDown', code: 'PageDown' }]),
  HOME: k([{ key: 'Home', code: 'Home' }]),
  END: k([{ key: 'End', code: 'End' }]),
  ARROW_UP: k([{ key: 'ArrowUp', code: 'ArrowUp' }]),
  ARROW_DOWN: k([{ key: 'ArrowDown', code: 'ArrowDown' }]),
  ARROW_LEFT: k([{ key: 'ArrowLeft', code: 'ArrowLeft' }]),
  ARROW_RIGHT: k([{ key: 'ArrowRight', code: 'ArrowRight' }]),

  // Focus
  TAB: k([{ key: 'Tab', code: 'Tab' }]),
  SHIFT_TAB: k([{ key: 'Tab', code: 'Tab', shift: true }]),

  // Menu bar (on Alt's keyup)
  ALT: {
    ...k([
      { key: 'Alt', code: 'AltLeft' },
      { key: 'Alt', code: 'AltRight' },
    ]),
    platforms: ['WINDOWS'],
    browsers: ['FIREFOX', 'CHROMIUM'],
    how: ['KEYUP'],
  },

  // Context menu (the key's keydown, and the contextmenu event that follows it)
  CONTEXT_MENU_KEY: {
    ...k([{ key: 'ContextMenu', code: 'ContextMenu' }]),
    how: ['KEYDOWN', 'CONTEXTMENU'],
  },
  SHIFT_F10: { ...k([{ key: 'F10', code: 'F10', shift: true }]), how: ['KEYDOWN', 'CONTEXTMENU'] },

  // Tabs and windows
  MOD_T: tab([{ key: 't', code: 'KeyT', mod: true }], 'NO', 'YES'),
  MOD_N: tab([{ key: 'n', code: 'KeyN', mod: true }], 'NO', 'YES'),
  MOD_SHIFT_N: tab([{ key: 'n', code: 'KeyN', mod: true, shift: true }], 'YES', 'YES'),
  MOD_SHIFT_P: {
    ...k([{ key: 'p', code: 'KeyP', mod: true, shift: true }]),
    browsers: ['FIREFOX'],
    blockable: 'NO',
  },
  MOD_W: tab([{ key: 'w', code: 'KeyW', mod: true }], 'NO', 'YES'),
  MOD_F4: { ...tab([{ key: 'F4', code: 'F4', mod: true }], 'NO'), platforms: DESKTOP_NOT_MAC },
  MOD_SHIFT_W: tab([{ key: 'w', code: 'KeyW', mod: true, shift: true }], 'NO', 'YES'),
  MOD_SHIFT_T: tab([{ key: 't', code: 'KeyT', mod: true, shift: true }], 'YES', 'YES'),
  CTRL_TAB: tab([{ key: 'Tab', code: 'Tab', ctrl: true }], 'NO', 'NO'),
  CTRL_SHIFT_TAB: tab([{ key: 'Tab', code: 'Tab', ctrl: true, shift: true }], 'NO', 'NO'),
  MOD_PAGE_UP: {
    ...tab([{ key: 'PageUp', code: 'PageUp', mod: true }], 'NO'),
    platforms: DESKTOP_NOT_MAC,
  },
  MOD_PAGE_DOWN: {
    ...tab([{ key: 'PageDown', code: 'PageDown', mod: true }], 'NO'),
    platforms: DESKTOP_NOT_MAC,
  },
  MOD_1: tab([{ key: '1', code: 'Digit1', mod: true }], 'YES', 'YES'),
  MOD_2: tab([{ key: '2', code: 'Digit2', mod: true }], 'YES', 'YES'),
  MOD_3: tab([{ key: '3', code: 'Digit3', mod: true }], 'YES', 'YES'),
  MOD_4: tab([{ key: '4', code: 'Digit4', mod: true }], 'YES', 'YES'),
  MOD_5: tab([{ key: '5', code: 'Digit5', mod: true }], 'YES', 'YES'),
  MOD_6: tab([{ key: '6', code: 'Digit6', mod: true }], 'YES', 'YES'),
  MOD_7: tab([{ key: '7', code: 'Digit7', mod: true }], 'YES', 'YES'),
  MOD_8: tab([{ key: '8', code: 'Digit8', mod: true }], 'YES', 'YES'),
  MOD_9: tab([{ key: '9', code: 'Digit9', mod: true }], 'YES', 'YES'),

  // Quit, close, minimise: a shell blocks the ones a page can't (its window's close event,
  // before-input-event). On Windows a page prevents Alt+F4 and Ctrl+Shift+Q; Linux is unchecked.
  ALT_F4: {
    ...k([{ key: 'F4', code: 'F4', alt: true }]),
    platforms: DESKTOP_NOT_MAC,
    blockable: 'NO',
    blockableExceptions: [{ platforms: ['WINDOWS'], blockable: 'YES' }],
  },
  MOD_Q: {
    ...k([{ key: 'q', code: 'KeyQ', mod: true }]),
    platforms: ['MACOS', 'LINUX'],
    blockable: 'NO',
    blockableExceptions: [{ browsers: ['SAFARI'], blockable: 'YES' }],
  },
  MOD_SHIFT_Q: {
    ...k([{ key: 'q', code: 'KeyQ', mod: true, shift: true }]),
    platforms: DESKTOP_NOT_MAC,
    blockable: 'NO',
    blockableExceptions: [{ platforms: ['WINDOWS'], blockable: 'YES' }],
  },
  MOD_M: { ...k([{ key: 'm', code: 'KeyM', mod: true }]), platforms: MAC },

  // The OS: out of a shell's reach too
  META: {
    ...os([
      { key: 'Meta', code: 'MetaLeft' },
      { key: 'Meta', code: 'MetaRight' },
    ]),
    platforms: DESKTOP_NOT_MAC,
  },
  ALT_TAB: { ...os([{ key: 'Tab', code: 'Tab', alt: true }]), platforms: DESKTOP_NOT_MAC },
  META_TAB: { ...os([{ key: 'Tab', code: 'Tab', meta: true }]), platforms: MAC },
  META_SPACE: { ...os([{ key: ' ', code: 'Space', meta: true }]), platforms: MAC },
  CTRL_ALT_DELETE: {
    ...os([{ key: 'Delete', code: 'Delete', ctrl: true, alt: true }]),
    platforms: DESKTOP_NOT_MAC,
  },
  PRINT_SCREEN: {
    ...os([{ key: 'PrintScreen', code: 'PrintScreen' }]),
    platforms: DESKTOP_NOT_MAC,
  },

  // Mouse
  RIGHT_CLICK_CANVAS: gesture('MOUSE', ['CONTEXTMENU']),
  MIDDLE_CLICK_CANVAS: gesture('MOUSE', ['MOUSEDOWN', 'MOUSEUP']),
  BACK_FORWARD_BUTTONS: {
    ...gesture('MOUSE', ['MOUSEUP']),
    blockableExceptions: [{ browsers: ['FIREFOX'], blockable: 'NO' }],
  },
  MOD_WHEEL_ZOOM: gesture('MOUSE', ['WHEEL']),
  WHEEL_SCROLL: gesture('MOUSE', ['WHEEL']),
  SHIFT_WHEEL: gesture('MOUSE', ['WHEEL']),
  DRAG_START: gesture('MOUSE', ['DRAGSTART']),
  TEXT_SELECTION: gesture('MOUSE', ['SELECTSTART', 'CSS']),

  // Touch
  TOUCH_PINCH_ZOOM: gesture('TOUCH', ['CSS']),
  DOUBLE_TAP_ZOOM: gesture('TOUCH', ['CSS']),
  TOUCH_SCROLL: gesture('TOUCH', ['CSS']),
  OVERSCROLL_NAVIGATION: gesture('TOUCH', ['CSS']),
  LONG_PRESS_CALLOUT: gesture('TOUCH', ['CSS', 'CONTEXTMENU']),
};

/**
 * Whether a platform's modifier key is ⌘ (Meta): macOS and iOS. Elsewhere it's Ctrl.
 */
export const isMetaModPlatform = (platform: BrowserPlatform): boolean =>
  platform === 'MACOS' || platform === 'IOS';

/**
 * Whether a browser behaviour exists on a platform.
 * @example
 * isBrowserBehaviorOnPlatform('MOD_LEFT_BRACKET', 'WINDOWS'); // false: back is Alt+← there
 */
export const isBrowserBehaviorOnPlatform = (
  id: BrowserBehaviorId,
  platform: BrowserPlatform
): boolean => {
  const { platforms } = BROWSER_BEHAVIORS[id];
  return platforms === 'ALL' || platforms.includes(platform);
};

/**
 * A key behaviour's chords on a platform, its `mod` resolved (Ctrl, or Meta on macOS and iOS), as
 * the key bindings take them: empty for a gesture, or when the platform doesn't have it.
 * @remarks A `KeyChord` has no `code`: a desktop shell, which takes physical keys, reads the
 * entry's `chords` in {@link BROWSER_BEHAVIORS} (and resolves `mod` with
 * {@link isMetaModPlatform}).
 * @example
 * getBrowserBehaviorChords('MOD_R', 'MACOS'); // [{ key: 'r', meta: true }]
 * getBrowserBehaviorChords('MOD_R', 'WINDOWS'); // [{ key: 'r', ctrl: true }]
 */
export const getBrowserBehaviorChords = (
  id: BrowserBehaviorId,
  platform: BrowserPlatform
): KeyChord[] => {
  const { chords } = BROWSER_BEHAVIORS[id];
  if (!chords || !isBrowserBehaviorOnPlatform(id, platform)) return [];
  const isMetaMod = isMetaModPlatform(platform);
  return chords.map(({ key, mod, ctrl, shift, alt, meta }) => {
    const chord: KeyChord = { key };
    if (ctrl || (mod && !isMetaMod)) chord.ctrl = true;
    if (shift) chord.shift = true;
    if (alt) chord.alt = true;
    if (meta || (mod && isMetaMod)) chord.meta = true;
    return chord;
  });
};

/**
 * Whether a page can block a browser behaviour in a browser on a platform: the entry's
 * `blockable`, or the first exception that matches both.
 * @example
 * getBrowserBehaviorBlockable('MOD_W', 'CHROMIUM', 'WINDOWS'); // 'KEYBOARD_LOCK'
 * getBrowserBehaviorBlockable('MOD_W', 'FIREFOX', 'WINDOWS'); // 'NO'
 */
export const getBrowserBehaviorBlockable = (
  id: BrowserBehaviorId,
  browser: BrowserFamily,
  platform: BrowserPlatform
): BrowserBehaviorBlockable => {
  const { blockable, blockableExceptions } = BROWSER_BEHAVIORS[id];
  const exception = blockableExceptions?.find(
    (e) =>
      (!e.browsers || e.browsers.includes(browser)) &&
      (!e.platforms || e.platforms.includes(platform))
  );
  return exception?.blockable ?? blockable;
};
