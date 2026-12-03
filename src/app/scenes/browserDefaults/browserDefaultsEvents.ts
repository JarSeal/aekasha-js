import { BROWSER_BEHAVIORS, isBrowserBehaviorOnPlatform, isMetaModPlatform } from 'aekasha';
import type { BrowserBehaviorId, BrowserPlatform } from 'aekasha';

/**
 * The check scene's event log: which catalogue entries an event of the page is, and whether its
 * default was prevented once its dispatch ended. Its own matching (not the engine's), so the log
 * is a second opinion on the prevention: an event the engine should have prevented and didn't
 * shows as such.
 */

/** An event the page saw */
export type SeenEvent = {
  /** The DOM event's type */
  type: string;
  /** What it was: its chord, button or gesture */
  text: string;
  /** The catalogue entries it is (empty: none) */
  ids: BrowserBehaviorId[];
  /** Its default was prevented, read after its dispatch */
  prevented: boolean;
};

type KeyEntry = {
  id: BrowserBehaviorId;
  key: string;
  code: string;
  ctrl: boolean;
  shift: boolean;
  alt: boolean;
  meta: boolean;
  /** The modifier the key itself is (its own flag isn't compared) */
  own: string | undefined;
  /** Its default is the keyup's (Alt's menu bar) */
  onKeyUp: boolean;
};

const MODIFIER_KEYS: { [key: string]: string } = {
  Control: 'ctrl',
  Shift: 'shift',
  Alt: 'alt',
  Meta: 'meta',
};

/** The keys' entries on the platform, their `mod` resolved */
const getKeyEntries = (platform: BrowserPlatform): KeyEntry[] => {
  const isMetaMod = isMetaModPlatform(platform);
  const entries: KeyEntry[] = [];
  for (const id of Object.keys(BROWSER_BEHAVIORS) as BrowserBehaviorId[]) {
    const behavior = BROWSER_BEHAVIORS[id];
    if (!behavior.chords || !isBrowserBehaviorOnPlatform(id, platform)) continue;
    for (const chord of behavior.chords) {
      entries.push({
        id,
        key: chord.key.toLowerCase(),
        code: chord.code,
        ctrl: !!chord.ctrl || (!!chord.mod && !isMetaMod),
        shift: !!chord.shift,
        alt: !!chord.alt,
        meta: !!chord.meta || (!!chord.mod && isMetaMod),
        own: MODIFIER_KEYS[chord.key],
        onKeyUp: behavior.how.includes('KEYUP'),
      });
    }
  }
  return entries;
};

const describeKey = (e: KeyboardEvent) =>
  [
    e.ctrlKey && e.key !== 'Control' && 'Ctrl',
    e.altKey && e.key !== 'Alt' && 'Alt',
    e.shiftKey && e.key !== 'Shift' && 'Shift',
    e.metaKey && e.key !== 'Meta' && 'Meta',
    e.key === ' ' ? 'Space' : e.key,
  ]
    .filter(Boolean)
    .join('+') + (e.code ? ` (${e.code})` : '');

/**
 * Listens to the page's key, mouse and selection events (the window's bubble phase, passive) and
 * reports each once its dispatch ended, with the entries it is. Returns the remover.
 * @param platform the platform whose chords count
 * @param getCanvas the canvas (the mouse entries are on it)
 * @param onSeen called for each event, after its dispatch
 */
export const observeBrowserEvents = (
  platform: BrowserPlatform,
  getCanvas: () => HTMLElement | null,
  onSeen: (seen: SeenEvent) => void
): (() => void) => {
  const keyEntries = getKeyEntries(platform);
  let wasContextMenuKey = false;

  const matchKey = (e: KeyboardEvent, isKeyUp: boolean) => {
    const ids: BrowserBehaviorId[] = [];
    const lowerKey = e.key.toLowerCase();
    for (const entry of keyEntries) {
      if (entry.onKeyUp !== isKeyUp || ids.includes(entry.id)) continue;
      const keyMatches = entry.alt && !entry.own ? e.code === entry.code : lowerKey === entry.key;
      if (
        keyMatches &&
        (entry.own === 'ctrl' || entry.ctrl === e.ctrlKey) &&
        (entry.own === 'shift' || entry.shift === e.shiftKey) &&
        (entry.own === 'alt' || entry.alt === e.altKey) &&
        (entry.own === 'meta' || entry.meta === e.metaKey)
      ) {
        ids.push(entry.id);
      }
    }
    return ids;
  };

  const classify = (e: Event): { text: string; ids: BrowserBehaviorId[] } => {
    const canvas = getCanvas();
    const onCanvas = !!canvas && e.target === canvas;
    if (e.type === 'keydown' || e.type === 'keyup') {
      const ke = e as KeyboardEvent;
      const ids = matchKey(ke, e.type === 'keyup');
      if (e.type === 'keydown') {
        wasContextMenuKey = ids.includes('CONTEXT_MENU_KEY') || ids.includes('SHIFT_F10');
      }
      return { text: describeKey(ke), ids };
    }
    if (e.type === 'contextmenu') {
      const isTouch = (e as PointerEvent).pointerType === 'touch';
      const fromKey = wasContextMenuKey;
      wasContextMenuKey = false;
      if (fromKey) return { text: 'from the key', ids: ['CONTEXT_MENU_KEY', 'SHIFT_F10'] };
      if (isTouch) return { text: 'long press', ids: ['LONG_PRESS_CALLOUT'] };
      return {
        text: onCanvas ? 'on the canvas' : 'off the canvas',
        ids: onCanvas ? ['RIGHT_CLICK_CANVAS'] : [],
      };
    }
    if (e.type === 'wheel') {
      const we = e as WheelEvent;
      if (we.ctrlKey) return { text: 'Ctrl+wheel (or a pinch)', ids: ['MOD_WHEEL_ZOOM'] };
      if (!onCanvas) return { text: 'off the canvas', ids: [] };
      return we.shiftKey
        ? { text: 'Shift+wheel on the canvas', ids: ['SHIFT_WHEEL'] }
        : { text: 'on the canvas', ids: ['WHEEL_SCROLL'] };
    }
    if (e.type === 'dragstart') return { text: '', ids: ['DRAG_START'] };
    if (e.type === 'selectstart') return { text: '', ids: ['TEXT_SELECTION'] };
    // mousedown, mouseup, auxclick
    const { button } = e as MouseEvent;
    const text = `button ${button}${onCanvas ? ' on the canvas' : ''}`;
    if (button === 1 && onCanvas) return { text, ids: ['MIDDLE_CLICK_CANVAS'] };
    if (button === 3 || button === 4) return { text, ids: ['BACK_FORWARD_BUTTONS'] };
    return { text, ids: [] };
  };

  const onEvent = (e: Event) => {
    // Only the buttons the catalogue knows: a left or right press is logged by its contextmenu
    if (e.type.startsWith('mouse') || e.type === 'auxclick') {
      const { button } = e as MouseEvent;
      if (button !== 1 && button !== 3 && button !== 4) return;
    }
    const { text, ids } = classify(e);
    // A keyup is logged only when it's an entry's (Alt's menu bar)
    if (e.type === 'keyup' && !ids.length) return;
    // After the dispatch: every listener (the engine's prevention included) has run
    setTimeout(() => onSeen({ type: e.type, text, ids, prevented: e.defaultPrevented }), 0);
  };

  const windowTypes = [
    'keydown',
    'keyup',
    'contextmenu',
    'mousedown',
    'mouseup',
    'auxclick',
    'wheel',
    'dragstart',
  ];
  for (const type of windowTypes) window.addEventListener(type, onEvent, { passive: true });
  document.addEventListener('selectstart', onEvent, { passive: true });
  return () => {
    for (const type of windowTypes) window.removeEventListener(type, onEvent);
    document.removeEventListener('selectstart', onEvent);
  };
};
