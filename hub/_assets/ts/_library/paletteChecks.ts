/**
 * The command palette's checks (`yarn verify:ui`), next to its demo (`palette.ts`): plain data.
 * Its five Hub buttons are its states; the scripts type, move, choose, switch the search's scopes
 * (p580 Phase 2) and close, and one drives the Hub's header search, which is this palette (p805
 * Phase 7 section 2).
 */
import type { UiDemoChecks } from '../_componentChecks';

const PALETTE = '#hudRoot .aekCommandPalette';
const INPUT = `${PALETTE} .aekCommandPalette__input`;
const STATUS = `${PALETTE} .aekCommandPalette__status`;
const ACTIVE = `${PALETTE} .aekCommandPalette__option[aria-selected='true']`;
/** The selected scope's tab text, and its radio */
const SCOPE = `${PALETTE} .aekCommandPalette__scope:has(:checked) .aekCommandPalette__scopeLabel`;
const SCOPE_INPUT = `${PALETTE} .aekCommandPalette__scopeInput:checked`;
/** The Hub's header search (`_search.ts`: the palette with the id `hubSearch`) */
const HUB_SEARCH = '#hudRoot #hubSearch';
const HUB_INPUT = `${HUB_SEARCH} .aekCommandPalette__input`;
const HUB_STATUS = `${HUB_SEARCH} .aekCommandPalette__status`;
const HUB_ACTIVE = `${HUB_SEARCH} .aekCommandPalette__option[aria-selected='true']`;
const HUB_SCOPE = `${HUB_SEARCH} .aekCommandPalette__scope:has(:checked) .aekCommandPalette__scopeLabel`;
/** The demo box's own status line, under its buttons */
const DEMO_STATUS = '[data-hub-demo="commandPalette"] .hubDemoLine';

export const PALETTE_CHECKS: Record<string, UiDemoChecks> = {
  commandPalette: {
    keyboard: [
      {
        name: 'it opens on the recent command; typing ranks the commands, Enter runs the active one and closes, the focus back on the opener',
        steps: [
          { focusBox: 'Open the commands' },
          { press: 'Enter' },
          { expectCount: PALETTE, count: 1 },
          { expectFocus: INPUT },
          { expectAttr: INPUT, name: 'aria-expanded', value: 'true' },
          { expectText: `${ACTIVE} .aekCommandPalette__optionLabel`, text: 'Frame the selection' },
          { press: 'ArrowDown' },
          { expectText: `${ACTIVE} .aekCommandPalette__optionLabel`, text: 'Reset the camera' },
          { press: 'ArrowUp' },
          { press: 'ArrowUp' },
          { expectText: `${ACTIVE} .aekCommandPalette__optionLabel`, text: 'Save the scene' },
          { press: 't' },
          { press: 'o' },
          { press: 'g' },
          { expectText: STATUS, text: '1 result' },
          { expectText: `${ACTIVE} .aekCommandPalette__optionLabel`, text: 'Toggle the grid' },
          { expectText: `${ACTIVE} mark`, text: 'Tog' },
          { press: 'Enter' },
          { expectCount: PALETTE, count: 0 },
          { expectText: DEMO_STATUS, text: 'Ran: Toggle the grid (hidden)' },
          { expectFocusBox: 'Open the commands' },
        ],
      },
      {
        name: 'Tab stays between the input and Close; Escape closes, the focus back on the opener',
        steps: [
          { focusBox: 'Open with “tog”' },
          { press: 'Enter' },
          { expectFocus: INPUT },
          { expectValue: INPUT, value: 'tog' },
          { press: 'Tab' },
          { expectFocus: `${PALETTE} .aekCommandPalette__close` },
          { press: 'Tab' },
          { expectFocus: INPUT },
          { press: 'Escape' },
          { expectCount: PALETTE, count: 0 },
          { expectFocusBox: 'Open with “tog”' },
        ],
      },
      {
        name: 'a search through a source: the first query loads its index, then its results come grouped; ArrowUp wraps to the last, Enter opens it',
        steps: [
          { focusBox: 'Search the pages' },
          { press: 'Enter' },
          { expectText: STATUS, text: 'Search the UI kit’s pages.' },
          { press: 't' },
          { expectText: STATUS, text: 'Loading the index…' },
          { press: 'a' },
          { press: 'b' },
          // Lists ("selectable"), Tables and Tabs, in two groups
          { expectText: STATUS, text: '3 results' },
          { expectText: `${ACTIVE} .hubDemoPaletteTitle`, text: 'Lists' },
          { press: 'ArrowUp' },
          { expectText: `${ACTIVE} .hubDemoPaletteTitle`, text: 'Tabs' },
          { press: 'Enter' },
          { expectCount: PALETTE, count: 0 },
          { expectText: DEMO_STATUS, text: 'Opened: Tabs' },
        ],
      },
      {
        // p580 D4
        name: 'the search’s scopes: Alt + arrows in the input switch them (wrapping) and ask again at once; Shift+Tab reaches the selected one, whose arrows are the radios’; the texts fill in after the index',
        steps: [
          { focusBox: 'Search the pages' },
          { press: 'Enter' },
          { expectText: SCOPE, text: 'All' },
          {
            expectAttr: `${PALETTE} .aekCommandPalette__scopes`,
            name: 'role',
            value: 'radiogroup',
          },
          { type: 'tab' },
          { expectText: STATUS, text: '3 results' },
          // The texts come a second after the index: `refresh()` keeps the active row
          { expectText: `${ACTIVE} .hubDemoPaletteTitle`, text: 'Lists' },
          { expectText: `${ACTIVE} .hubDemoPaletteText mark`, text: 'tab' },
          { press: 'Alt+ArrowRight' },
          { expectFocus: INPUT },
          { expectText: SCOPE, text: 'Core' },
          { expectText: STATUS, text: '1 result' },
          { expectText: `${ACTIVE} .hubDemoPaletteTitle`, text: 'Tabs' },
          { expectText: DEMO_STATUS, text: 'Search in: Core' },
          { press: 'Alt+ArrowRight' },
          { expectText: SCOPE, text: 'Data' },
          { expectText: STATUS, text: '2 results' },
          { press: 'Alt+ArrowLeft' },
          { press: 'Alt+ArrowLeft' },
          { press: 'Alt+ArrowLeft' },
          { expectText: SCOPE, text: 'Overlays' },
          { expectText: STATUS, text: 'No pages for “tab”.' },
          { expectFocus: INPUT },
          { press: 'Shift+Tab' },
          { expectFocus: SCOPE_INPUT },
          { press: 'ArrowRight' },
          { expectText: SCOPE, text: 'All' },
          { expectText: STATUS, text: '3 results' },
          { press: 'Escape' },
          { expectCount: PALETTE, count: 0 },
          { expectFocusBox: 'Search the pages' },
        ],
      },
      {
        // p805 Phase 7 section 2: the Hub's own search is this palette (`_search.ts`); the
        // library page has the header like every page
        name: 'the Hub’s header search: ⌘K / Ctrl+K opens it over an inert page on All, its scopes load; Alt + → its Features tab; Escape gives the focus back, the query and the tab are kept, Enter opens the result’s section',
        steps: [
          { focusPage: '[data-hub-search]' },
          { press: 'Control+k' },
          { expectFocus: HUB_INPUT },
          { expectText: HUB_STATUS, text: 'Search the pages, their sections and code.' },
          { expectCount: 'body > .hubHeader[inert], body > .hubLayout[inert]', count: 2 },
          { expectCount: 'html.hubSearchOpen', count: 1 },
          // p580 D5: the session's first open, on a page outside the documentation
          { expectText: HUB_SCOPE, text: 'All' },
          { type: 'showing live data' },
          // p580: the All tab's groups are the scopes (Features, Hub, Techniques, Documentation),
          // their labels counting the results (which every page edit moves); the section leads a
          // result's crumbs only in a scope of several sections, and Features is one (p404)
          { expectCount: `${HUB_SEARCH} .aekCommandPalette__groupLabel`, count: 4 },
          { expectText: `${HUB_ACTIVE} .hubSearchTitle`, text: 'Showing live data' },
          { expectText: `${HUB_ACTIVE} .hubSearchCrumbs`, text: 'UI kit › Data display' },
          // The Features tab, the first after All
          { press: 'Alt+ArrowRight' },
          { expectText: HUB_SCOPE, text: 'Features' },
          { expectText: `${HUB_ACTIVE} .hubSearchCrumbs`, text: 'UI kit › Data display' },
          { expectText: `${HUB_ACTIVE} .hubSearchTitle`, text: 'Showing live data' },
          { press: 'ArrowDown' },
          { press: 'ArrowUp' },
          { expectText: `${HUB_ACTIVE} .hubSearchTitle`, text: 'Showing live data' },
          { press: 'Escape' },
          { expectCount: HUB_SEARCH, count: 0 },
          { expectFocus: '[data-hub-search]' },
          { expectCount: '[inert]', count: 0 },
          { press: 'Control+k' },
          { expectValue: HUB_INPUT, value: 'showing live data' },
          { expectText: HUB_SCOPE, text: 'Features' },
          { expectText: `${HUB_ACTIVE} .hubSearchTitle`, text: 'Showing live data' },
          { pressToNavigate: 'Enter' },
          { expectUrl: '/features/ui-kit/data/#showing-live-data' },
        ],
      },
    ],
  },
};
