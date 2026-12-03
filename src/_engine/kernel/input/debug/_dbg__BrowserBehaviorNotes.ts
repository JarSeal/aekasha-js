// The browser behaviours' descriptions and per-browser notes (p770 D1): what the debug env's
// warnings, the `browserDefaults` check scene and the Hub's table show. Debug only, so none of
// it ships; the catalogue itself is `BrowserBehaviors.ts`. Its `blockable` values are the check
// scene's manual matrix (p770 Phase 2, `BROWSER_BEHAVIOR_MATRIX_RUNS`); `unverified` marks an entry
// whose value is still the plan's expectation.
import type { BrowserBehaviorId, BrowserFamily, BrowserPlatform } from '../BrowserBehaviors';

/**
 * A browser behaviour's catalogue group, for the lists.
 * @internal
 */
export type BrowserBehaviorGroup =
  | 'FUNCTION_KEYS'
  | 'NAVIGATION'
  | 'ADDRESS_BAR'
  | 'PAGE'
  | 'DEVTOOLS'
  | 'FIND_AS_YOU_TYPE'
  | 'SCROLLING'
  | 'FOCUS'
  | 'MENU_BAR'
  | 'CONTEXT_MENU'
  | 'TABS_AND_WINDOWS'
  | 'QUIT'
  | 'OS'
  | 'MOUSE'
  | 'TOUCH';

/**
 * A browser behaviour's description for the debug tooling.
 * @internal
 */
export type BrowserBehaviorNote = {
  group: BrowserBehaviorGroup;
  /** What the browser does */
  behavior: string;
  /** Per-browser and per-platform detail */
  note?: string;
  /** Its `blockable` is an expectation the manual matrix hasn't confirmed yet */
  unverified?: true;
};

/**
 * The browser behaviours' groups' titles, in list order.
 * @internal
 */
export const BROWSER_BEHAVIOR_GROUP_TITLES: { readonly [group in BrowserBehaviorGroup]: string } = {
  FUNCTION_KEYS: 'Function keys',
  NAVIGATION: 'Reload and navigation',
  ADDRESS_BAR: 'Address bar and search',
  PAGE: 'Page',
  DEVTOOLS: 'DevTools',
  FIND_AS_YOU_TYPE: 'Find as you type',
  SCROLLING: 'Scrolling',
  FOCUS: 'Focus',
  MENU_BAR: 'Menu bar',
  CONTEXT_MENU: 'Context menu',
  TABS_AND_WINDOWS: 'Tabs and windows',
  QUIT: 'Quit, close and minimise',
  OS: 'The OS',
  MOUSE: 'Mouse',
  TOUCH: 'Touch',
};

/**
 * A run of the manual matrix in the check scene (`browserDefaults`): a browser on a platform, each
 * entry tried by hand.
 * @internal
 */
export type BrowserBehaviorMatrixRun = {
  /** The day it ran, `YYYY-MM-DD` */
  date: string;
  browser: BrowserFamily;
  platform: BrowserPlatform;
  /** The browser and its version, from the user agent */
  version: string;
  /** `browserKeyboardLock` was on, the tab keys tried fullscreen */
  keyboardLock: boolean;
};

/**
 * The manual matrix's runs the catalogue's `blockable` values and these notes record.
 * @internal
 */
export const BROWSER_BEHAVIOR_MATRIX_RUNS: readonly BrowserBehaviorMatrixRun[] = [
  {
    date: '2026-12-03',
    browser: 'CHROMIUM',
    platform: 'WINDOWS',
    version: 'Chrome 157',
    keyboardLock: true,
  },
  {
    date: '2026-12-03',
    browser: 'FIREFOX',
    platform: 'WINDOWS',
    version: 'Firefox 161',
    keyboardLock: true,
  },
  {
    date: '2026-12-03',
    browser: 'CHROMIUM',
    platform: 'MACOS',
    version: 'Chrome 139',
    keyboardLock: true,
  },
  {
    date: '2026-12-03',
    browser: 'SAFARI',
    platform: 'MACOS',
    version: 'Safari 26.5',
    keyboardLock: true,
  },
  {
    date: '2026-12-03',
    browser: 'FIREFOX',
    platform: 'MACOS',
    version: 'Firefox 158',
    keyboardLock: true,
  },
];

/** A tab or window key's note: Chromium's Keyboard Lock reaches it, and what Firefox and Safari
 * (no Keyboard Lock) do */
const tabNote = (firefox: 'YES' | 'NO', safari?: 'YES' | 'NO') =>
  [
    'Chromium keeps it unless the page is fullscreen with the keyboard lock.',
    firefox === 'YES' ? 'Firefox lets a page prevent it.' : 'Firefox keeps it.',
    safari && (safari === 'YES' ? 'Safari lets a page prevent it.' : 'Safari keeps it.'),
  ]
    .filter(Boolean)
    .join(' ');

/**
 * Every browser behaviour's description, by id.
 * @internal
 */
export const BROWSER_BEHAVIOR_NOTES: { readonly [id in BrowserBehaviorId]: BrowserBehaviorNote } = {
  // Function keys
  F1: { group: 'FUNCTION_KEYS', behavior: 'Opens the browser’s help page (Chrome, Edge)' },
  F3: { group: 'FUNCTION_KEYS', behavior: 'Find next' },
  SHIFT_F3: { group: 'FUNCTION_KEYS', behavior: 'Find previous' },
  F5: { group: 'FUNCTION_KEYS', behavior: 'Reloads the page' },
  SHIFT_F5: { group: 'FUNCTION_KEYS', behavior: 'Reloads the page without the cache' },
  MOD_F5: { group: 'FUNCTION_KEYS', behavior: 'Reloads the page without the cache' },
  F6: {
    group: 'FUNCTION_KEYS',
    behavior: 'Moves the focus to the address bar',
    note: 'Also the UI kit’s window cycle key, which takes it while a window is open.',
  },
  F7: { group: 'FUNCTION_KEYS', behavior: 'Asks to turn caret browsing on' },
  SHIFT_F7: {
    group: 'FUNCTION_KEYS',
    behavior: 'Opens Firefox’s Style Editor',
    note: 'The main loop’s debug key. Firefox lets a page prevent it.',
  },
  F10: { group: 'FUNCTION_KEYS', behavior: 'Shows the menu bar (Windows, Linux)' },
  F11: {
    group: 'FUNCTION_KEYS',
    behavior: 'Toggles the browser’s fullscreen (Windows, Linux)',
    note: 'macOS’s is ⌃⌘F, and F11 is the OS’s there.',
  },
  F12: {
    group: 'FUNCTION_KEYS',
    behavior: 'Opens the DevTools',
    note: 'The browser’s menu still opens them.',
  },

  // Reload and navigation
  MOD_R: { group: 'NAVIGATION', behavior: 'Reloads the page' },
  MOD_SHIFT_R: { group: 'NAVIGATION', behavior: 'Reloads the page without the cache' },
  ALT_LEFT: { group: 'NAVIGATION', behavior: 'Goes back (Windows, Linux)' },
  ALT_RIGHT: { group: 'NAVIGATION', behavior: 'Goes forward (Windows, Linux)' },
  MOD_LEFT_BRACKET: { group: 'NAVIGATION', behavior: 'Goes back (macOS)' },
  MOD_RIGHT_BRACKET: { group: 'NAVIGATION', behavior: 'Goes forward (macOS)' },
  MOD_LEFT: { group: 'NAVIGATION', behavior: 'Goes back (macOS)' },
  MOD_RIGHT: { group: 'NAVIGATION', behavior: 'Goes forward (macOS)' },
  BACKSPACE: {
    group: 'NAVIGATION',
    behavior: 'Goes back (Firefox)',
    note: 'Firefox’s `browser.backspace_action`, off by default.',
  },
  ALT_HOME: { group: 'NAVIGATION', behavior: 'Opens the home page (Windows, Linux)' },
  ESCAPE: {
    group: 'NAVIGATION',
    behavior: 'Stops loading; leaves fullscreen and pointer lock',
    note:
      'A page prevents the stop. Leaving fullscreen or pointer lock stays the browser’s, except ' +
      'with Keyboard Lock in Chromium: then holding Esc leaves. Firefox and Safari leave on the ' +
      'press, and the page never sees it.',
  },

  // Address bar and search
  MOD_L: { group: 'ADDRESS_BAR', behavior: 'Focuses the address bar' },
  ALT_D: {
    group: 'ADDRESS_BAR',
    behavior: 'Focuses the address bar (Windows, Linux)',
  },
  MOD_K: { group: 'ADDRESS_BAR', behavior: 'Focuses the search bar' },
  MOD_E: { group: 'ADDRESS_BAR', behavior: 'Focuses the search bar' },

  // Page
  MOD_S: { group: 'PAGE', behavior: 'Saves the page' },
  MOD_O: { group: 'PAGE', behavior: 'Opens a file' },
  MOD_P: { group: 'PAGE', behavior: 'Prints the page' },
  MOD_U: { group: 'PAGE', behavior: 'Shows the page’s source' },
  MOD_F: { group: 'PAGE', behavior: 'Find' },
  MOD_G: { group: 'PAGE', behavior: 'Find next' },
  MOD_SHIFT_G: { group: 'PAGE', behavior: 'Find previous' },
  MOD_D: { group: 'PAGE', behavior: 'Bookmarks the page' },
  MOD_PLUS: { group: 'PAGE', behavior: 'Zooms the page in' },
  MOD_MINUS: { group: 'PAGE', behavior: 'Zooms the page out' },
  MOD_0: { group: 'PAGE', behavior: 'Resets the page zoom' },
  MOD_A: { group: 'PAGE', behavior: 'Selects all', note: 'Never prevented in a text field.' },
  MOD_C: { group: 'PAGE', behavior: 'Copies', note: 'Never prevented in a text field.' },
  MOD_X: { group: 'PAGE', behavior: 'Cuts', note: 'Never prevented in a text field.' },
  MOD_V: { group: 'PAGE', behavior: 'Pastes', note: 'Never prevented in a text field.' },
  MOD_Z: { group: 'PAGE', behavior: 'Undo', note: 'Never prevented in a text field.' },
  MOD_Y: {
    group: 'PAGE',
    behavior: 'Redo; the history in Chrome on macOS',
    note: 'Never prevented in a text field.',
  },
  MOD_SHIFT_Z: { group: 'PAGE', behavior: 'Redo', note: 'Never prevented in a text field.' },
  MOD_H: {
    group: 'PAGE',
    behavior: 'Shows the history (Windows, Linux); hides the browser (macOS)',
    note: 'A page prevents ⌘H on macOS too.',
  },
  MOD_J: { group: 'PAGE', behavior: 'Shows the downloads' },
  MOD_SHIFT_B: { group: 'PAGE', behavior: 'Toggles the bookmarks bar' },
  MOD_SHIFT_O: { group: 'PAGE', behavior: 'Opens the bookmarks manager' },
  MOD_SHIFT_DELETE: {
    group: 'PAGE',
    behavior: 'Clears the browsing data (Windows, Linux)',
  },
  MOD_SHIFT_BACKSPACE: {
    group: 'PAGE',
    behavior: 'Clears the browsing data (macOS: ⌘⇧⌫)',
  },

  // DevTools
  MOD_SHIFT_I: { group: 'DEVTOOLS', behavior: 'Opens the DevTools (Windows, Linux)' },
  MOD_SHIFT_J: {
    group: 'DEVTOOLS',
    behavior: 'Opens the console (Chromium), the browser console (Firefox)',
  },
  MOD_SHIFT_C: { group: 'DEVTOOLS', behavior: 'Picks an element to inspect' },
  MOD_ALT_I: { group: 'DEVTOOLS', behavior: 'Opens the DevTools (macOS)' },
  MOD_ALT_J: { group: 'DEVTOOLS', behavior: 'Opens Chromium’s console (macOS)' },
  MOD_ALT_C: {
    group: 'DEVTOOLS',
    behavior: 'Opens the Elements panel (Chromium), the inspector (Firefox), the console (Safari)',
    note: 'macOS only; Safari’s needs its Develop menu turned on.',
  },
  MOD_SHIFT_K: {
    group: 'DEVTOOLS',
    behavior: 'Opens Firefox’s console (Windows, Linux)',
  },
  MOD_SHIFT_E: {
    group: 'DEVTOOLS',
    behavior: 'Opens Firefox’s network panel (Windows, Linux)',
  },
  MOD_ALT_K: { group: 'DEVTOOLS', behavior: 'Opens Firefox’s console (macOS)' },
  MOD_ALT_E: {
    group: 'DEVTOOLS',
    behavior: 'Opens Firefox’s network panel (macOS)',
  },

  // Find as you type
  SLASH: {
    group: 'FIND_AS_YOU_TYPE',
    behavior: 'Firefox’s quick find',
    note: 'Matched without Shift: on a layout whose / needs Shift (Nordic, German) it isn’t prevented.',
    unverified: true,
  },
  APOSTROPHE: { group: 'FIND_AS_YOU_TYPE', behavior: 'Firefox’s quick find in links' },

  // Scrolling
  SPACE: { group: 'SCROLLING', behavior: 'Scrolls the page down', note: 'Matters in an embed.' },
  SHIFT_SPACE: { group: 'SCROLLING', behavior: 'Scrolls the page up' },
  PAGE_UP: { group: 'SCROLLING', behavior: 'Scrolls the page up' },
  PAGE_DOWN: { group: 'SCROLLING', behavior: 'Scrolls the page down' },
  HOME: { group: 'SCROLLING', behavior: 'Scrolls to the page’s top' },
  END: { group: 'SCROLLING', behavior: 'Scrolls to the page’s bottom' },
  ARROW_UP: { group: 'SCROLLING', behavior: 'Scrolls the page up' },
  ARROW_DOWN: { group: 'SCROLLING', behavior: 'Scrolls the page down' },
  ARROW_LEFT: { group: 'SCROLLING', behavior: 'Scrolls the page left' },
  ARROW_RIGHT: { group: 'SCROLLING', behavior: 'Scrolls the page right' },

  // Focus
  TAB: {
    group: 'FOCUS',
    behavior: 'Moves the focus forward',
    note: 'Preventing it takes keyboard navigation away from the page.',
  },
  SHIFT_TAB: {
    group: 'FOCUS',
    behavior: 'Moves the focus back',
    note: 'Preventing it takes keyboard navigation away from the page.',
  },

  // Menu bar
  ALT: {
    group: 'MENU_BAR',
    behavior: 'Shows the menu bar (Firefox, Edge on Windows)',
    note: 'On the keyup.',
  },

  // Context menu
  CONTEXT_MENU_KEY: { group: 'CONTEXT_MENU', behavior: 'Opens the context menu' },
  SHIFT_F10: { group: 'CONTEXT_MENU', behavior: 'Opens the context menu' },

  // Tabs and windows
  MOD_T: {
    group: 'TABS_AND_WINDOWS',
    behavior: 'Opens a tab',
    note: tabNote('NO', 'YES'),
  },
  MOD_N: {
    group: 'TABS_AND_WINDOWS',
    behavior: 'Opens a window',
    note: tabNote('NO', 'YES'),
  },
  MOD_SHIFT_N: {
    group: 'TABS_AND_WINDOWS',
    behavior: 'Opens a private window (Chromium, Safari); reopens the last closed window (Firefox)',
    note: tabNote('YES', 'YES'),
  },
  MOD_SHIFT_P: {
    group: 'TABS_AND_WINDOWS',
    behavior: 'Opens a private window (Firefox)',
    note: 'Firefox keeps it.',
  },
  MOD_W: {
    group: 'TABS_AND_WINDOWS',
    behavior: 'Closes the tab',
    note: tabNote('NO', 'YES'),
  },
  MOD_F4: {
    group: 'TABS_AND_WINDOWS',
    behavior: 'Closes the tab (Windows, Linux)',
    note: tabNote('NO'),
  },
  MOD_SHIFT_W: {
    group: 'TABS_AND_WINDOWS',
    behavior: 'Closes the window',
    note: tabNote('NO', 'YES'),
  },
  MOD_SHIFT_T: {
    group: 'TABS_AND_WINDOWS',
    behavior: 'Reopens the last closed tab',
    note: tabNote('YES', 'YES'),
  },
  CTRL_TAB: {
    group: 'TABS_AND_WINDOWS',
    behavior: 'Goes to the next tab',
    note: `Ctrl on macOS too. ${tabNote('NO', 'NO')}`,
  },
  CTRL_SHIFT_TAB: {
    group: 'TABS_AND_WINDOWS',
    behavior: 'Goes to the previous tab',
    note: `Ctrl on macOS too. ${tabNote('NO', 'NO')}`,
  },
  MOD_PAGE_UP: {
    group: 'TABS_AND_WINDOWS',
    behavior: 'Goes to the previous tab (Windows, Linux)',
    note: tabNote('NO'),
  },
  MOD_PAGE_DOWN: {
    group: 'TABS_AND_WINDOWS',
    behavior: 'Goes to the next tab (Windows, Linux)',
    note: tabNote('NO'),
  },
  MOD_1: {
    group: 'TABS_AND_WINDOWS',
    behavior: 'Goes to tab 1',
    note: tabNote('YES', 'YES'),
  },
  MOD_2: {
    group: 'TABS_AND_WINDOWS',
    behavior: 'Goes to tab 2',
    note: tabNote('YES', 'YES'),
  },
  MOD_3: {
    group: 'TABS_AND_WINDOWS',
    behavior: 'Goes to tab 3',
    note: tabNote('YES', 'YES'),
  },
  MOD_4: {
    group: 'TABS_AND_WINDOWS',
    behavior: 'Goes to tab 4',
    note: tabNote('YES', 'YES'),
  },
  MOD_5: {
    group: 'TABS_AND_WINDOWS',
    behavior: 'Goes to tab 5',
    note: tabNote('YES', 'YES'),
  },
  MOD_6: {
    group: 'TABS_AND_WINDOWS',
    behavior: 'Goes to tab 6',
    note: tabNote('YES', 'YES'),
  },
  MOD_7: {
    group: 'TABS_AND_WINDOWS',
    behavior: 'Goes to tab 7',
    note: tabNote('YES', 'YES'),
  },
  MOD_8: {
    group: 'TABS_AND_WINDOWS',
    behavior: 'Goes to tab 8',
    note: tabNote('YES', 'YES'),
  },
  MOD_9: {
    group: 'TABS_AND_WINDOWS',
    behavior: 'Goes to the last tab',
    note: tabNote('YES', 'YES'),
  },

  // Quit, close, minimise
  ALT_F4: {
    group: 'QUIT',
    behavior: 'Closes the window (Windows, Linux)',
    note:
      'A page prevents it on Windows (Chromium, Firefox); Linux’s window manager is unchecked. ' +
      'A desktop shell blocks it with its window’s close event.',
  },
  MOD_Q: {
    group: 'QUIT',
    behavior: 'Quits the browser (macOS; Firefox on Linux)',
    note:
      'Safari lets a page prevent it; Chromium keeps it. A desktop shell blocks it with its ' +
      'window’s close event.',
  },
  MOD_SHIFT_Q: {
    group: 'QUIT',
    behavior: 'Quits the browser (Chrome on Linux, Firefox on Windows)',
    note: 'A page prevents it on Windows; Linux is unchecked. A desktop shell blocks it.',
  },
  MOD_M: {
    group: 'QUIT',
    behavior: 'Minimises the window (macOS)',
    note: 'Chromium, Firefox and Safari let a page prevent it.',
  },

  // The OS
  META: {
    group: 'OS',
    behavior: 'Opens the OS’s start menu (Windows, Linux)',
    note: 'Chromium’s Keyboard Lock doesn’t reach it on Windows.',
  },
  ALT_TAB: {
    group: 'OS',
    behavior: 'Switches apps (Windows, Linux)',
    note: 'Chromium’s Keyboard Lock doesn’t reach it on Windows.',
  },
  META_TAB: { group: 'OS', behavior: 'Switches apps (macOS)' },
  META_SPACE: { group: 'OS', behavior: 'Opens Spotlight (macOS)' },
  CTRL_ALT_DELETE: { group: 'OS', behavior: 'The OS’s security screen (Windows)' },
  PRINT_SCREEN: { group: 'OS', behavior: 'Takes a screenshot' },

  // Mouse
  RIGHT_CLICK_CANVAS: {
    group: 'MOUSE',
    behavior: 'Opens the canvas’s context menu (“Save image as…”)',
  },
  MIDDLE_CLICK_CANVAS: {
    group: 'MOUSE',
    behavior: 'Starts autoscroll (Windows); pastes the primary selection (Linux)',
  },
  BACK_FORWARD_BUTTONS: {
    group: 'MOUSE',
    behavior: 'The mouse’s back and forward buttons (4, 5) navigate',
    note: 'Firefox navigates without a mouseup the page could prevent. Safari is unchecked.',
  },
  MOD_WHEEL_ZOOM: {
    group: 'MOUSE',
    behavior: 'Ctrl+wheel and the trackpad pinch zoom the page',
    note: 'Safari’s trackpad pinch is its gesture events, not a wheel.',
  },
  WHEEL_SCROLL: {
    group: 'MOUSE',
    behavior: 'The wheel scrolls the page',
    note: 'Matters in an embed.',
  },
  SHIFT_WHEEL: { group: 'MOUSE', behavior: 'Shift+wheel scrolls the page sideways' },
  DRAG_START: { group: 'MOUSE', behavior: 'Drags an image or a selection out of the page' },
  TEXT_SELECTION: { group: 'MOUSE', behavior: 'Click-drag and double-click select the HUD’s text' },

  // Touch
  TOUCH_PINCH_ZOOM: { group: 'TOUCH', behavior: 'A pinch zooms the page' },
  DOUBLE_TAP_ZOOM: { group: 'TOUCH', behavior: 'A double tap zooms the page' },
  TOUCH_SCROLL: { group: 'TOUCH', behavior: 'A drag scrolls the page' },
  OVERSCROLL_NAVIGATION: { group: 'TOUCH', behavior: 'Pull to refresh, swipe back and forward' },
  LONG_PRESS_CALLOUT: {
    group: 'TOUCH',
    behavior: 'A long press opens iOS’s callout, Android’s context menu',
  },
};
