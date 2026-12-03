// The browser behaviours' descriptions and per-browser notes (p770 D1): what the debug env's
// warnings, the `browserDefaults` check scene and the Hub's table show. Debug only, so none of
// it ships; the catalogue itself is `BrowserBehaviors.ts`. `unverified` marks an entry whose
// `blockable` is still the plan's expectation: the check scene's manual matrix (p770 Phase 2)
// clears it with the result.
import type { BrowserBehaviorId } from '../BrowserBehaviors';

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

const TAB_LOCK_NOTE =
  'The browser keeps it. Chromium’s Keyboard Lock may reach it while the page is fullscreen.';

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
    unverified: true,
  },
  F7: { group: 'FUNCTION_KEYS', behavior: 'Asks to turn caret browsing on' },
  SHIFT_F7: {
    group: 'FUNCTION_KEYS',
    behavior: 'Opens Firefox’s Style Editor',
    note: 'The main loop’s debug key. Whether Firefox lets a page prevent it is p990’s open check.',
    unverified: true,
  },
  F10: { group: 'FUNCTION_KEYS', behavior: 'Shows the menu bar (Windows, Linux)' },
  F11: { group: 'FUNCTION_KEYS', behavior: 'Toggles the browser’s fullscreen', unverified: true },
  F12: {
    group: 'FUNCTION_KEYS',
    behavior: 'Opens the DevTools',
    note: 'Expected: Chromium lets a page prevent it, Firefox doesn’t.',
    unverified: true,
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
      'with Keyboard Lock in Chromium: then holding Esc leaves.',
  },

  // Address bar and search
  MOD_L: { group: 'ADDRESS_BAR', behavior: 'Focuses the address bar', unverified: true },
  ALT_D: {
    group: 'ADDRESS_BAR',
    behavior: 'Focuses the address bar (Windows, Linux)',
    unverified: true,
  },
  MOD_K: { group: 'ADDRESS_BAR', behavior: 'Focuses the search bar', unverified: true },
  MOD_E: { group: 'ADDRESS_BAR', behavior: 'Focuses the search bar', unverified: true },

  // Page
  MOD_S: { group: 'PAGE', behavior: 'Saves the page' },
  MOD_O: { group: 'PAGE', behavior: 'Opens a file' },
  MOD_P: { group: 'PAGE', behavior: 'Prints the page' },
  MOD_U: { group: 'PAGE', behavior: 'Shows the page’s source', unverified: true },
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
    note: 'macOS keeps ⌘H.',
  },
  MOD_J: { group: 'PAGE', behavior: 'Shows the downloads', unverified: true },
  MOD_SHIFT_B: { group: 'PAGE', behavior: 'Toggles the bookmarks bar', unverified: true },
  MOD_SHIFT_O: { group: 'PAGE', behavior: 'Opens the bookmarks manager', unverified: true },
  MOD_SHIFT_DELETE: {
    group: 'PAGE',
    behavior: 'Clears the browsing data (Windows, Linux)',
    unverified: true,
  },
  MOD_SHIFT_BACKSPACE: {
    group: 'PAGE',
    behavior: 'Clears the browsing data (macOS: ⌘⇧⌫)',
    unverified: true,
  },

  // DevTools
  MOD_SHIFT_I: {
    group: 'DEVTOOLS',
    behavior: 'Opens the DevTools (Windows, Linux)',
    note: 'Expected: Chromium lets a page prevent it, Firefox doesn’t.',
    unverified: true,
  },
  MOD_SHIFT_J: {
    group: 'DEVTOOLS',
    behavior: 'Opens the console (Chromium), the browser console (Firefox)',
    unverified: true,
  },
  MOD_SHIFT_C: { group: 'DEVTOOLS', behavior: 'Picks an element to inspect', unverified: true },
  MOD_ALT_I: { group: 'DEVTOOLS', behavior: 'Opens the DevTools (macOS)', unverified: true },
  MOD_ALT_J: { group: 'DEVTOOLS', behavior: 'Opens Chromium’s console (macOS)', unverified: true },
  MOD_ALT_C: {
    group: 'DEVTOOLS',
    behavior: 'Opens the Elements panel (Chromium), the inspector (Firefox), the console (Safari)',
    note: 'macOS only; Safari’s needs its Develop menu turned on.',
    unverified: true,
  },
  MOD_SHIFT_K: {
    group: 'DEVTOOLS',
    behavior: 'Opens Firefox’s console (Windows, Linux)',
    unverified: true,
  },
  MOD_SHIFT_E: {
    group: 'DEVTOOLS',
    behavior: 'Opens Firefox’s network panel (Windows, Linux)',
    unverified: true,
  },
  MOD_ALT_K: { group: 'DEVTOOLS', behavior: 'Opens Firefox’s console (macOS)', unverified: true },
  MOD_ALT_E: {
    group: 'DEVTOOLS',
    behavior: 'Opens Firefox’s network panel (macOS)',
    unverified: true,
  },

  // Find as you type
  SLASH: { group: 'FIND_AS_YOU_TYPE', behavior: 'Firefox’s quick find' },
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
    note: TAB_LOCK_NOTE,
    unverified: true,
  },
  MOD_N: {
    group: 'TABS_AND_WINDOWS',
    behavior: 'Opens a window',
    note: TAB_LOCK_NOTE,
    unverified: true,
  },
  MOD_SHIFT_N: {
    group: 'TABS_AND_WINDOWS',
    behavior: 'Opens a private window (Chromium)',
    note: TAB_LOCK_NOTE,
    unverified: true,
  },
  MOD_SHIFT_P: {
    group: 'TABS_AND_WINDOWS',
    behavior: 'Opens a private window (Firefox)',
    note: TAB_LOCK_NOTE,
    unverified: true,
  },
  MOD_W: {
    group: 'TABS_AND_WINDOWS',
    behavior: 'Closes the tab',
    note: TAB_LOCK_NOTE,
    unverified: true,
  },
  MOD_F4: {
    group: 'TABS_AND_WINDOWS',
    behavior: 'Closes the tab (Windows, Linux)',
    note: TAB_LOCK_NOTE,
    unverified: true,
  },
  MOD_SHIFT_W: {
    group: 'TABS_AND_WINDOWS',
    behavior: 'Closes the window',
    note: TAB_LOCK_NOTE,
    unverified: true,
  },
  MOD_SHIFT_T: {
    group: 'TABS_AND_WINDOWS',
    behavior: 'Reopens the last closed tab',
    note: TAB_LOCK_NOTE,
    unverified: true,
  },
  CTRL_TAB: {
    group: 'TABS_AND_WINDOWS',
    behavior: 'Goes to the next tab',
    note: `Ctrl on macOS too. ${TAB_LOCK_NOTE}`,
    unverified: true,
  },
  CTRL_SHIFT_TAB: {
    group: 'TABS_AND_WINDOWS',
    behavior: 'Goes to the previous tab',
    note: `Ctrl on macOS too. ${TAB_LOCK_NOTE}`,
    unverified: true,
  },
  MOD_PAGE_UP: {
    group: 'TABS_AND_WINDOWS',
    behavior: 'Goes to the previous tab (Windows, Linux)',
    note: TAB_LOCK_NOTE,
    unverified: true,
  },
  MOD_PAGE_DOWN: {
    group: 'TABS_AND_WINDOWS',
    behavior: 'Goes to the next tab (Windows, Linux)',
    note: TAB_LOCK_NOTE,
    unverified: true,
  },
  MOD_1: {
    group: 'TABS_AND_WINDOWS',
    behavior: 'Goes to tab 1',
    note: TAB_LOCK_NOTE,
    unverified: true,
  },
  MOD_2: {
    group: 'TABS_AND_WINDOWS',
    behavior: 'Goes to tab 2',
    note: TAB_LOCK_NOTE,
    unverified: true,
  },
  MOD_3: {
    group: 'TABS_AND_WINDOWS',
    behavior: 'Goes to tab 3',
    note: TAB_LOCK_NOTE,
    unverified: true,
  },
  MOD_4: {
    group: 'TABS_AND_WINDOWS',
    behavior: 'Goes to tab 4',
    note: TAB_LOCK_NOTE,
    unverified: true,
  },
  MOD_5: {
    group: 'TABS_AND_WINDOWS',
    behavior: 'Goes to tab 5',
    note: TAB_LOCK_NOTE,
    unverified: true,
  },
  MOD_6: {
    group: 'TABS_AND_WINDOWS',
    behavior: 'Goes to tab 6',
    note: TAB_LOCK_NOTE,
    unverified: true,
  },
  MOD_7: {
    group: 'TABS_AND_WINDOWS',
    behavior: 'Goes to tab 7',
    note: TAB_LOCK_NOTE,
    unverified: true,
  },
  MOD_8: {
    group: 'TABS_AND_WINDOWS',
    behavior: 'Goes to tab 8',
    note: TAB_LOCK_NOTE,
    unverified: true,
  },
  MOD_9: {
    group: 'TABS_AND_WINDOWS',
    behavior: 'Goes to the last tab',
    note: TAB_LOCK_NOTE,
    unverified: true,
  },

  // Quit, close, minimise
  ALT_F4: {
    group: 'QUIT',
    behavior: 'Closes the window (Windows, Linux)',
    note: 'A desktop shell blocks it with its window’s close event.',
  },
  MOD_Q: {
    group: 'QUIT',
    behavior: 'Quits the browser (macOS; Firefox on Linux)',
    note: 'A desktop shell blocks it with its window’s close event.',
  },
  MOD_SHIFT_Q: {
    group: 'QUIT',
    behavior: 'Quits the browser (Chrome on Linux, Firefox on Windows)',
    note: 'A desktop shell blocks it.',
  },
  MOD_M: {
    group: 'QUIT',
    behavior: 'Minimises the window (macOS)',
    note: 'A desktop shell blocks it.',
  },

  // The OS
  META: {
    group: 'OS',
    behavior: 'Opens the OS’s start menu (Windows, Linux)',
    note: 'Keyboard Lock may reach it on some systems.',
    unverified: true,
  },
  ALT_TAB: {
    group: 'OS',
    behavior: 'Switches apps (Windows, Linux)',
    note: 'Keyboard Lock may reach it on some systems.',
    unverified: true,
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
    unverified: true,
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
