// p806 Phase 2 section 3
/** What Tab reaches: an enabled control, a link, or an element with a `tabindex`, none with
 * `tabindex="-1"` (a roving composite's items but its tab stop: else a window's first
 * focus could land on a tab list's unselected tab) */
const FOCUSABLE_SELECTOR = [
  'button:not([disabled])',
  'a[href]',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]',
]
  .map((selector) => `${selector}:not([tabindex="-1"])`)
  .join(', ');

// p803 Phase 0
/** A named radio: Tab reaches one of its group */
const getRadioName = (elem: HTMLElement) =>
  elem.tagName === 'INPUT' && (elem as HTMLInputElement).type === 'radio'
    ? (elem as HTMLInputElement).name
    : '';

/**
 * The rendered elements Tab reaches in `root`, in document order (not `tabindex` order: the kit
 * writes no positive `tabindex`). Found by selector, since a `<button>`'s `tabIndex` isn't
 * reliable in every DOM; an element with no box (in a collapsed folder,
 * `display: none`) is left out. A radio group (radios sharing a name) is one stop, as the
 * browser's Tab: its checked radio, else its first (a trap's edges were a group's unchecked
 * radios, and Tab from the checked one left the dialog).
 * @internal
 */
// p580 Phase 2: the radio groups
export const getFocusableElements = (root: Element) => {
  const candidates = root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
  const focusables: HTMLElement[] = [];
  /** Each radio group's stop so far, by name */
  let radioStops: Map<string, HTMLInputElement> | null = null;
  for (let i = 0; i < candidates.length; i++) {
    const elem = candidates[i];
    if (!elem.getClientRects().length) continue;
    const name = getRadioName(elem);
    if (!name) {
      focusables.push(elem);
      continue;
    }
    radioStops ??= new Map();
    const stop = radioStops.get(name);
    if (!stop) {
      radioStops.set(name, elem as HTMLInputElement);
      focusables.push(elem);
    } else if ((elem as HTMLInputElement).checked && !stop.checked) {
      radioStops.set(name, elem as HTMLInputElement);
      focusables[focusables.indexOf(stop)] = elem;
    }
  }
  return focusables;
};

/**
 * The first rendered element Tab reaches in `root`, or null.
 * @internal
 */
export const getFirstFocusable = (root?: Element) =>
  (root && getFocusableElements(root)[0]) || null;

// p803 D7
/**
 * Keeps Tab and Shift+Tab inside `elem` (a modal dialog's): Tab on its last focusable
 * element goes to its first, Shift+Tab on its first (or on `elem` itself) to its last, and with
 * none the key does nothing. Between those, the browser moves the focus as usual.
 * @internal
 * @param elem the trapping element; its keydown listener sees a Tab pressed inside it only
 * @returns what removes the trap
 */
export const trapFocus = (elem: HTMLElement) => {
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Tab' || e.ctrlKey || e.altKey || e.metaKey) return;
    const focusables = getFocusableElements(elem);
    if (!focusables.length) {
      e.preventDefault();
      return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement;
    const isAtEdge = e.shiftKey ? active === first || active === elem : active === last;
    if (!isAtEdge) return;
    e.preventDefault();
    (e.shiftKey ? last : first).focus({ preventScroll: true });
  };
  elem.addEventListener('keydown', onKeyDown);
  return () => elem.removeEventListener('keydown', onKeyDown);
};
