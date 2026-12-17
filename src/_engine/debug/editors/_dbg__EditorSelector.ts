// p383 V10; lifted from the material editor's selector (p806 D10, p084 DD5, the "New" card p843 D8)
/**
 * An editor view's selector, on the UI kit: the bottom drawer with every subject of the editor (a
 * material, an animated model) as a card, a search field filtering by id and name, a collapse
 * button and, on its top edge, a height handle.
 * It is only UI: the editor hands it the entries, its words and its callbacks, and calls `refresh`
 * when the selected, loading or failed subject changes.
 *
 * - The cards are kit buttons in a toolbar (`role="toolbar"`, one tab stop): Left / Right move
 *   between the shown cards, Up / Down a row of the grid (its columns as laid out), Home / End to
 *   the ends; Enter or Space picks. The shown subject's card is `aria-current`, a loading one
 *   `aria-busy`, a failed one `data-failed` with a "Failed" mark; an unavailable one is
 *   `aria-disabled` (still focusable: its tooltip says why). With `onCreate`, a "New …" card is
 *   first, whatever the filter.
 * - The height handle is an APG window splitter's separator (`SeparatorInput.ts`, as the drawer's
 *   width handle: the selector is one fixed pane): ArrowUp heightens, Home is the lowest, End the
 *   highest (70 % of the HUD's bounds), Enter collapses and restores; a drag moves it.
 */
import { CMP } from '../../ui/core/CMP';
import type { CMPHandle } from '../../ui/core/CMPTypes';
import { getWindowSize } from '../../ui/core/Window';
import { announce } from '../../ui/components/Announcer';
import { createBadge, type BadgeProps } from '../../ui/components/Badge';
import { createButton, type Button } from '../../ui/components/Button';
import { createRovingTabStop, getMoveTarget } from '../../ui/components/RovingFocus';
import { createSeparatorInput } from '../../ui/components/SeparatorInput';
import { createTextField } from '../../ui/forms/TextField';
import { swallowNextKeyUp } from '../../ui/overlays/OverlayStack';
import { createTooltip, type Tooltip } from '../../ui/overlays/Tooltip';
import { getSvgIcon } from '../../ui/core/icons/SvgIcon';
import styles from './EditorSelector.module.scss';

/** A subject of the editor as the selector shows it. */
export type EditorSelectorEntry = {
  id: string;
  /** Its name, else its id. */
  name: string;
  /** The preview slot's text without a swatch, eg. its type's initials. */
  initials: string;
  /** The preview slot's CSS background, in place of the initials. */
  swatch?: string | null;
  /** The badges after its id. */
  badges?: Pick<BadgeProps, 'label' | 'tone'>[];
  /** The tooltip's: its file, then its description. */
  sourcePath?: string;
  description?: string;
  /** Why it can't be loaded; listed disabled. */
  unavailableReason?: string;
};

/** The editor's words for its subjects. */
export type EditorSelectorTexts = {
  /** One of them, lower case: "New material", "No material matches the filter." */
  singular: string;
  /** Several, lower case: "12 of 40 materials", and the title "Materials". */
  plural: string;
  /** Shown when there are none at all. */
  empty: string;
};

/** The selector's UI state (persisted by the editor). */
export type EditorSelectorState = {
  isOpen: boolean;
  filterText: string;
  scrollTop: number;
  /** The body's height its handle set, in px (none: the default) */
  height?: number;
};

export type EditorSelectorOpts = {
  /** The parent (the editor's HUD). */
  parent: CMPHandle;
  entries: EditorSelectorEntry[];
  texts: EditorSelectorTexts;
  /** The editor's own piece over the cards, in the same bottom drawer (the animation editor's
   * transport): it stays when the cards are collapsed. */
  top?: CMPHandle;
  initialState?: Partial<EditorSelectorState>;
  /** A card's pick (not an unavailable one's). */
  onSelect: (id: string) => void;
  /** The "New …" card's press: the card is first in the grid, shown whatever the filter,
   * when this is given */
  onCreate?: () => void;
  getSelectedId: () => string | null;
  /** The subject whose load is in progress, if any. */
  getLoadingId: () => string | null;
  /** Why a subject failed to load, if it did. */
  getFailure: (id: string) => string | undefined;
  /** After any state change (open, filter, scroll, height). */
  onStateChange?: (state: EditorSelectorState) => void;
};

export type EditorSelector = {
  cmp: CMPHandle;
  elem: HTMLElement;
  /** Re-reads the selected, loading and failed subjects into the cards. */
  refresh: () => void;
  /** Shows an image in a card's preview slot (a thumbnail's URL), in place of its swatch or
   * initials; null puts those back. An id with no card does nothing. */
  setPreview: (id: string, imageUrl: string | null) => void;
  setOpen: (isOpen: boolean) => void;
  getState: () => EditorSelectorState;
  /** Puts the saved scroll position back: a hidden element (display: none, eg. the editor's HUD
   * outside its view) loses it. */
  restoreScroll: () => void;
  dispose: () => void;
};

/** The body's height until the user moves the handle (the old `15rem` at the defaults) */
export const SELECTOR_DEFAULT_HEIGHT = 150;
/** The lowest the handle takes it */
const SELECTOR_MIN_HEIGHT = 80;
/** The highest, as a share of the HUD's bounds */
const SELECTOR_MAX_SHARE = 0.7;
/** An arrow's step on the handle, in px (Shift ×10, Alt ×0.1) */
const HEIGHT_STEP = 10;
const HEIGHT_PROPERTY = '--aek-editor-selector-height';

/** What a filter matcher reads: the search field's state. */
type SelectorFilter = { text: string };
/** A button of the grid, which its keys move between */
type GridItem = { elem: HTMLButtonElement; isShown: boolean };
type Card = GridItem & {
  entry: EditorSelectorEntry;
  button: Button;
  slot: HTMLElement;
  tooltip: Tooltip;
  searchText: string;
};
/** Every matcher must accept a card for it to be shown. A later criterion (type, source folder,
 * tags) is one more matcher. */
type SelectorMatcher = (card: Card, filter: SelectorFilter) => boolean;

const MATCHERS: SelectorMatcher[] = [
  (card, filter) => !filter.text || card.searchText.includes(filter.text),
];

/** The collapse button's chevron (down while open: it collapses) */
const CHEVRON_ICON =
  '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6l4 4 4-4"/></svg>';

const getCardTooltip = (entry: EditorSelectorEntry, failure?: string) =>
  [
    entry.unavailableReason ? `Unavailable: ${entry.unavailableReason}` : '',
    failure ? `Failed to load: ${failure}` : '',
    entry.sourcePath ?? '',
    entry.description ?? '',
  ]
    .filter(Boolean)
    .join(' · ') || entry.id;

const byNameThenId = (a: EditorSelectorEntry, b: EditorSelectorEntry) =>
  a.name.localeCompare(b.name) || a.id.localeCompare(b.id);

/** The height kept between the lowest and its share of the bounds, in whole px */
const clampHeight = (height: number) => {
  const max = Math.max(
    SELECTOR_MIN_HEIGHT,
    Math.floor(getWindowSize().height * SELECTOR_MAX_SHARE)
  );
  return Math.round(Math.min(max, Math.max(SELECTOR_MIN_HEIGHT, height)));
};

/** Draws a card's preview slot: the image, else the entry's swatch, else its initials */
const drawSlot = (slot: HTMLElement, entry: EditorSelectorEntry, imageUrl: string | null) => {
  slot.style.background = imageUrl ? '' : entry.swatch ?? '';
  slot.textContent = imageUrl || entry.swatch ? '' : entry.initials;
  if (!imageUrl) return;
  const image = document.createElement('img');
  image.setAttribute('src', imageUrl);
  // The card's name says what it is
  image.setAttribute('alt', '');
  slot.append(image);
};

/** A card: a kit button with the preview slot before its name, and the id and the badges after */
const createCard = (entry: EditorSelectorEntry, onPick: (id: string) => void): Card => {
  const button = createButton({
    label: entry.name,
    class: styles.card,
    attr: {
      'data-id': entry.id,
      tabindex: '-1',
      ...(entry.unavailableReason ? { 'aria-disabled': 'true' } : {}),
    },
    onClick: () => {
      if (!entry.unavailableReason) onPick(entry.id);
    },
  });
  const elem = button.cmp.elem as HTMLButtonElement;
  const slot = document.createElement('span');
  slot.className = styles.previewSlot;
  slot.setAttribute('aria-hidden', 'true');
  drawSlot(slot, entry, null);
  elem.prepend(slot);

  const meta = button.cmp.add({ tag: 'span', class: styles.cardMeta });
  meta.add({ tag: 'span', class: styles.cardId, text: entry.id });
  const badges = meta.add({ tag: 'span', class: styles.cardBadges });
  for (const badge of entry.badges ?? []) badges.add(createBadge(badge).cmp);
  // Shown only while the card is `data-failed` (the tooltip says why)
  const failed = createBadge({ label: 'Failed', tone: 'danger' });
  failed.cmp.updateClass(styles.cardFailed, 'add');
  badges.add(failed.cmp);

  const tooltip = createTooltip({ anchor: elem, text: getCardTooltip(entry) });
  return {
    entry,
    button,
    elem,
    slot,
    tooltip,
    searchText: `${entry.id}\n${entry.name}`.toLowerCase(),
    isShown: true,
  };
};

// p843 D8
/** The "New …" card: a kit button like a card, a plus in its preview slot */
const createNewCard = (singular: string, onCreate: () => void): Button => {
  const button = createButton({
    label: `New ${singular}`,
    class: [styles.card, styles.newCard],
    attr: { tabindex: '-1', 'data-new-card': '' },
    onClick: onCreate,
  });
  const elem = button.cmp.elem as HTMLButtonElement;
  const slot = document.createElement('span');
  slot.className = styles.previewSlot;
  slot.setAttribute('aria-hidden', 'true');
  slot.innerHTML = getSvgIcon('plus');
  elem.prepend(slot);
  button.cmp.add({ tag: 'span', class: styles.cardId, text: 'Create dialog' });
  return button;
};

/** The items in a row of the grid as it's laid out: those at the first shown item's top */
const countColumns = (shown: GridItem[]) => {
  if (!shown.length) return 1;
  const top = shown[0].elem.offsetTop;
  let count = 0;
  while (count < shown.length && shown[count].elem.offsetTop === top) count++;
  return Math.max(1, count);
};

/**
 * Creates an editor's selector (its bottom drawer) in `opts.parent` (see the file
 * comment).
 * @param opts ({@link EditorSelectorOpts})
 * @returns ({@link EditorSelector})
 */
export const createEditorSelector = (opts: EditorSelectorOpts): EditorSelector => {
  const { singular, plural, empty } = opts.texts;
  const title = plural.charAt(0).toUpperCase() + plural.slice(1);
  const state: EditorSelectorState = {
    isOpen: opts.initialState?.isOpen ?? true,
    filterText: opts.initialState?.filterText ?? '',
    scrollTop: opts.initialState?.scrollTop ?? 0,
    ...(opts.initialState?.height === undefined ? {} : { height: opts.initialState.height }),
  };
  const notify = () => opts.onStateChange?.({ ...state });
  let height = clampHeight(state.height ?? SELECTOR_DEFAULT_HEIGHT);
  let disposeHandle: (() => void) | null = null;

  const cards: Card[] = [];
  /** The grid's buttons in order: the "New …" card, then the subjects' cards */
  const items: GridItem[] = [];
  const root = opts.parent.add({
    // With a piece of the editor's over them, the cards are a section of their own
    tag: opts.top ? 'div' : 'section',
    class: styles.selector,
    onRemoveCmp: () => {
      disposeHandle?.();
      disposeHandle = null;
      for (const card of cards) card.tooltip.cmp.remove();
    },
  });

  // The height handle on the top edge, over the canvas
  const handle = root.add({
    class: styles.heightHandle,
    attr: {
      role: 'separator',
      tabindex: '0',
      'aria-orientation': 'horizontal',
      'aria-label': `${title} height`,
    },
  });

  if (opts.top) root.add(opts.top);
  const section = opts.top ? root.add({ tag: 'section' }) : root;

  // Header row (always visible): title, count, search, collapse
  const header = section.add({ class: styles.selectorHeader });
  const heading = header.add({
    tag: 'h3',
    idAttr: true,
    class: styles.selectorTitle,
    text: title,
  });
  section.updateAttr({ 'aria-labelledby': heading.id });
  const count = header.add({ tag: 'span', class: styles.selectorCount, text: '' });
  const search = createTextField({
    type: 'search',
    label: `Filter ${plural} by id or name`,
    labelHidden: true,
    placeholder: 'Filter by id or name',
    live: true,
    get: () => state.filterText,
    set: (text) => setFilterText(text),
    class: styles.filterField,
  });
  header.add(search.cmp);
  const body = CMP({ idAttr: true, class: styles.selectorBody });
  const collapse = createButton({
    label: `Collapse the ${plural}`,
    icon: CHEVRON_ICON,
    iconOnly: true,
    variant: 'ghost',
    size: 'sm',
    class: styles.collapseButton,
    attr: { 'aria-expanded': String(state.isOpen), 'aria-controls': body.id },
    onClick: () => setOpen(!state.isOpen),
  });
  header.add(collapse.cmp);
  handle.updateAttr({ 'aria-controls': body.id });

  section.add(body);
  const grid = body.add({
    class: styles.grid,
    attr: { role: 'toolbar', 'aria-label': title },
  });
  const emptyNotice = body.add({ tag: 'p', class: styles.emptyNotice, text: '' });

  if (opts.onCreate) {
    const newCard = createNewCard(singular, opts.onCreate);
    items.push({ elem: newCard.cmp.elem as HTMLButtonElement, isShown: true });
    grid.add(newCard.cmp);
  }
  for (const entry of opts.entries.slice().sort(byNameThenId)) {
    const card = createCard(entry, opts.onSelect);
    cards.push(card);
    items.push(card);
    grid.add(card.button.cmp);
  }

  const isSkipped = (index: number) => !items[index].isShown;
  const tabStop = createRovingTabStop({ getElems: () => items.map((item) => item.elem) });

  /** The tab stop on a shown item: the shown subject's card, else the first */
  const resetTabStop = () => {
    const current = tabStop.getIndex();
    if (current >= 0 && items[current]?.isShown) return;
    const selectedId = opts.getSelectedId();
    const selected = cards.find((card) => card.isShown && card.entry.id === selectedId);
    tabStop.reset(selected ? items.indexOf(selected) : items.findIndex((item) => item.isShown));
  };

  const onGridKeyDown = (e: Event) => {
    const ke = e as KeyboardEvent;
    if (ke.ctrlKey || ke.metaKey || ke.altKey) return;
    const index = items.findIndex((item) => item.elem.contains(e.target as Node));
    if (index === -1) return;
    let next: number | null = null;
    if (ke.key === 'ArrowUp' || ke.key === 'ArrowDown') {
      const shown = items.filter((item) => item.isShown);
      const at = shown.indexOf(items[index]);
      const columns = countColumns(shown);
      const target = shown[at + (ke.key === 'ArrowDown' ? columns : -columns)];
      next = target ? items.indexOf(target) : -1;
    } else {
      next = getMoveTarget(ke.key, index, {
        count: items.length,
        orientation: 'horizontal',
        isSkipped,
      });
    }
    if (next === null) return;
    e.preventDefault();
    e.stopPropagation();
    swallowNextKeyUp(ke.key);
    if (next === -1) return;
    tabStop.setIndex(next);
    items[next].elem.focus();
  };
  grid.elem.addEventListener('keydown', onGridKeyDown);
  grid.elem.addEventListener('focusin', tabStop.onFocusIn);

  const applyFilter = (doAnnounce: boolean) => {
    const filter: SelectorFilter = { text: state.filterText.trim().toLowerCase() };
    let shown = 0;
    for (const card of cards) {
      card.isShown = MATCHERS.every((matcher) => matcher(card, filter));
      if (card.isShown) {
        card.elem.removeAttribute('hidden');
        shown++;
      } else {
        card.elem.setAttribute('hidden', '');
      }
    }
    count.updateText(`${shown} / ${cards.length}`);
    emptyNotice.updateText(
      !cards.length ? empty : !shown ? `No ${singular} matches the filter.` : ''
    );
    resetTabStop();
    if (doAnnounce) announce(root.elem, `${shown} of ${cards.length} ${plural}`);
  };

  const writeHeight = (next: number) => {
    height = next;
    root.elem.style.setProperty(HEIGHT_PROPERTY, `${next}px`);
    const el = handle.elem;
    el.setAttribute('aria-valuemin', '0');
    el.setAttribute('aria-valuemax', String(clampHeight(Infinity)));
    el.setAttribute('aria-valuenow', String(state.isOpen ? next : 0));
    el.setAttribute('aria-valuetext', state.isOpen ? `${next} px` : 'Collapsed');
  };

  const applyOpen = () => {
    root.updateAttr({ 'data-state': state.isOpen ? 'open' : 'collapsed' });
    if (state.isOpen) body.elem.removeAttribute('hidden');
    else body.elem.setAttribute('hidden', '');
    collapse.setLabel(`${state.isOpen ? 'Collapse' : 'Expand'} the ${plural}`);
    collapse.cmp.updateAttr({ 'aria-expanded': String(state.isOpen) });
    writeHeight(height);
  };

  const refresh = () => {
    const selectedId = opts.getSelectedId();
    const loadingId = opts.getLoadingId();
    for (const card of cards) {
      const { id } = card.entry;
      const failure = opts.getFailure(id);
      const { elem } = card;
      if (id === selectedId) elem.setAttribute('aria-current', 'true');
      else elem.removeAttribute('aria-current');
      if (id === loadingId) elem.setAttribute('aria-busy', 'true');
      else elem.removeAttribute('aria-busy');
      if (failure) elem.setAttribute('data-failed', '');
      else elem.removeAttribute('data-failed');
      card.tooltip.setText(getCardTooltip(card.entry, failure));
    }
  };

  const restoreScroll = () => {
    body.elem.scrollTop = state.scrollTop;
  };

  const setOpen = (isOpen: boolean) => {
    if (state.isOpen === isOpen) return;
    // What had the focus is going: the collapse button keeps it
    if (!isOpen && body.elem.contains(document.activeElement)) collapse.cmp.elem.focus();
    state.isOpen = isOpen;
    applyOpen();
    // The collapsed body is hidden, which loses its scroll position
    if (isOpen) restoreScroll();
    notify();
  };

  function setFilterText(text: string) {
    if (state.filterText === text) return;
    state.filterText = text;
    applyFilter(true);
    notify();
  }

  body.elem.addEventListener('scroll', () => {
    if (!state.isOpen) return;
    state.scrollTop = body.elem.scrollTop;
    notify();
  });

  /** The selector's bottom edge, read at a drag's press */
  let bottomEdge = 0;
  // The values are the height negated: the edge moves up (back) as the body heightens
  const input = createSeparatorInput(handle.elem, {
    axis: 'y',
    step: HEIGHT_STEP,
    get: () => (state.isOpen ? -height : 0),
    getMin: () => -SELECTOR_MIN_HEIGHT,
    getMax: () => -clampHeight(Infinity),
    set: (value) => {
      writeHeight(clampHeight(-value));
      // A move restores a collapsed body at the moved height
      if (!state.isOpen) setOpen(true);
    },
    getValueAt: (e) => e.clientY - bottomEdge,
    onPress: () => (bottomEdge = root.elem.getBoundingClientRect().bottom),
    onCommit: () => {
      state.height = height;
      notify();
    },
    onEnter: () => setOpen(!state.isOpen),
  });
  disposeHandle = () => {
    input.dispose();
    grid.elem.removeEventListener('keydown', onGridKeyDown);
    grid.elem.removeEventListener('focusin', tabStop.onFocusIn);
  };

  applyFilter(false);
  applyOpen();
  refresh();
  // After the cards are in the DOM, so there is something to scroll
  restoreScroll();

  return {
    cmp: root,
    elem: root.elem,
    refresh,
    setPreview: (id, imageUrl) => {
      const card = cards.find(({ entry }) => entry.id === id);
      if (card) drawSlot(card.slot, card.entry, imageUrl);
    },
    setOpen,
    getState: () => ({ ...state }),
    restoreScroll,
    dispose: () => root.remove(),
  };
};
