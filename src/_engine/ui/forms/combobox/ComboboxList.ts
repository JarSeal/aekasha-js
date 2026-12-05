// The combobox's list (p842 D4): the popup under the field's box with the options the query
// matches, scored by the palette's `scoreText` over each option's label, value and keywords, the
// best first within a group, at most `maxShown` of them. The field keeps the focus in its input
// (`aria-activedescendant`), so the list only draws, moves its active option and says which one
// a key or a click picked. An option's preview is asked for when it first shows, kept per value
// and moved into the row each draw makes.
import {
  appendRanges,
  getQueryWords,
  prepareScoredText,
  scoreText,
  type ScoredText,
} from '../../data/Filter';
import { getMoveTarget } from '../../components/RovingFocus';
import { showAnchored } from '../../overlays/Anchor';
import type { ComboboxOption } from './ComboboxField';

/** What the field's list is made from: the field's props and what it reads of the field */
export type ComboboxListProps = {
  /** The listbox's id (the input's `aria-controls`) */
  id: string;
  /** The listbox's name: the field's label */
  label: string;
  /** Where the popup goes in the DOM (its place: a top-layer overlay keeps it) */
  parent: HTMLElement;
  /** What it's anchored to, and as wide as: the field's box */
  anchor: HTMLElement;
  getOptions: () => readonly ComboboxOption[];
  /** The value marked current (a single field's), or null */
  getCurrent: () => string | null;
  /** An option not to show (a multiple field's picked values) */
  isExcluded: (value: string) => boolean;
  maxShown: number;
  emptyText: string;
  /** Makes the first match active on each query (no `allowCustom`) */
  autoSelect: boolean;
  /** A click on an enabled option */
  onPick: (option: ComboboxOption) => void;
  /** The active row's id, or null: the input's `aria-activedescendant` */
  onActiveChange: (id: string | null) => void;
};

/** An option's folded texts: kept while its label and keywords are the same */
type Prepared = {
  label: string;
  keywords: string;
  labelText: ScoredText;
  valueText: ScoredText | null;
  keywordsText: ScoredText | null;
};

/** A shown option: its marks in the label, and its score (0 without a query) */
type Shown = { option: ComboboxOption; ranges: [number, number][]; score: number; index: number };

const getLabel = (option: ComboboxOption) => option.label ?? option.value;

/**
 * The combobox's list popup: open, re-query, move and pick by the field's keys.
 * @internal
 */
export const createComboboxList = (props: ComboboxListProps) => {
  const prepared = new Map<string, Prepared>();
  /** Each value's preview: pending, the element, or null (none, or its promise failed) */
  const previews = new Map<string, Promise<HTMLElement | null> | HTMLElement | null>();
  /** The preview slots of the rows drawn now, by value (a preview that resolves later goes here) */
  const slots = new Map<string, HTMLElement>();
  let shown: Shown[] = [];
  let rows: HTMLElement[] = [];
  let active = -1;
  let hideAnchored: (() => void) | null = null;
  let isDisposed = false;

  const popup = document.createElement('div');
  popup.className = 'aekCombobox__popup';
  // A press in it keeps the focus in the input (and lands its click before any focusout)
  popup.addEventListener('mousedown', (e) => e.preventDefault());
  const list = document.createElement('div');
  list.className = 'aekCombobox__list';
  list.id = props.id;
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', props.label);
  const status = document.createElement('p');
  status.className = 'aekCombobox__status';
  status.setAttribute('role', 'status');
  popup.append(list, status);

  const getPrepared = (option: ComboboxOption) => {
    const label = getLabel(option);
    const keywords = option.keywords?.join(' ') ?? '';
    let entry = prepared.get(option.value);
    if (!entry || entry.label !== label || entry.keywords !== keywords) {
      entry = {
        label,
        keywords,
        labelText: prepareScoredText(label),
        valueText: label === option.value ? null : prepareScoredText(option.value),
        keywordsText: keywords ? prepareScoredText(keywords) : null,
      };
      prepared.set(option.value, entry);
    }
    return entry;
  };

  /** Each word in the label, else the value, else the keywords at half its worth; the label's
   * marks, or null when a word is in none of them */
  const scoreOption = (option: ComboboxOption, words: readonly string[]) => {
    const { labelText, valueText, keywordsText } = getPrepared(option);
    const inLabel = scoreText(labelText, words);
    if (inLabel) return inLabel;
    let score = 0;
    const labelWords: string[] = [];
    for (const word of words) {
      const one = [word];
      const match = scoreText(labelText, one);
      if (match) {
        score += match.score;
        labelWords.push(word);
        continue;
      }
      const valueMatch = valueText && scoreText(valueText, one);
      const keywordMatch = keywordsText && scoreText(keywordsText, one);
      if (!valueMatch && !keywordMatch) return null;
      score += Math.max(valueMatch?.score ?? -Infinity, (keywordMatch?.score ?? -Infinity) / 2);
    }
    const ranges = labelWords.length ? scoreText(labelText, labelWords)?.ranges ?? [] : [];
    return { score, ranges };
  };

  /** The options for the query: the best `maxShown` (the given order without words), arranged by
   * group in the order the groups first come, the best first within each; and how many matched */
  const query = (text: string) => {
    const words = getQueryWords(text);
    const matched: Shown[] = [];
    const options = props.getOptions();
    for (let i = 0; i < options.length; i++) {
      const option = options[i];
      if (props.isExcluded(option.value)) continue;
      if (!words.length) {
        matched.push({ option, ranges: [], score: 0, index: i });
        continue;
      }
      const match = scoreOption(option, words);
      if (match) matched.push({ option, ranges: match.ranges, score: match.score, index: i });
    }
    if (words.length) matched.sort((a, b) => b.score - a.score || a.index - b.index);
    const kept = matched.slice(0, props.maxShown);
    const groupOrder = new Map<string, number>();
    for (const option of options) {
      const group = option.group ?? '';
      if (!groupOrder.has(group)) groupOrder.set(group, groupOrder.size);
    }
    // Stable: within a group the order stays the score's (or the given one)
    kept.sort(
      (a, b) =>
        (groupOrder.get(a.option.group ?? '') ?? 0) - (groupOrder.get(b.option.group ?? '') ?? 0)
    );
    return { kept, total: matched.length, hasWords: words.length > 0 };
  };

  const scrollToRow = (row: HTMLElement) => {
    const top = row.offsetTop;
    const bottom = top + row.offsetHeight;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (bottom > list.scrollTop + list.clientHeight)
      list.scrollTop = bottom - list.clientHeight;
  };

  const setActive = (index: number, scroll = true) => {
    if (rows[active]) rows[active].setAttribute('aria-selected', 'false');
    active = index >= 0 && index < rows.length ? index : -1;
    const row = rows[active];
    props.onActiveChange(row?.id ?? null);
    if (!row) return;
    row.setAttribute('aria-selected', 'true');
    if (scroll) scrollToRow(row);
  };

  /** Puts a value's preview in its slot: asked for on its first show, kept after */
  const drawPreview = (option: ComboboxOption, slot: HTMLElement) => {
    const { value, preview } = option;
    if (!preview) return;
    slots.set(value, slot);
    const kept = previews.get(value);
    if (kept instanceof HTMLElement) {
      slot.append(kept);
      return;
    }
    if (kept !== undefined) return; // pending, or none
    const pending = preview().then(
      (elem) => elem,
      () => null
    );
    previews.set(value, pending);
    void pending.then((elem) => {
      if (isDisposed) return;
      previews.set(value, elem);
      if (elem) slots.get(value)?.append(elem);
    });
  };

  const buildRow = (item: Shown, index: number, current: string | null) => {
    const { option } = item;
    const row = document.createElement('div');
    row.className = 'aekCombobox__option';
    row.id = `${props.id}-${index}`;
    row.setAttribute('role', 'option');
    row.setAttribute('aria-selected', 'false');
    row.dataset.index = String(index);
    if (option.disabled) row.setAttribute('aria-disabled', 'true');
    if (option.value === current) row.setAttribute('data-current', '');
    if (option.preview) {
      const slot = document.createElement('span');
      slot.className = 'aekCombobox__preview';
      slot.setAttribute('aria-hidden', 'true');
      row.append(slot);
      drawPreview(option, slot);
    }
    const text = document.createElement('span');
    text.className = 'aekCombobox__optionText';
    const label = document.createElement('span');
    label.className = 'aekCombobox__optionLabel';
    // Text nodes and marks: options are app data
    appendRanges(label, getLabel(option), item.ranges);
    text.append(label);
    if (option.description) {
      const description = document.createElement('span');
      description.className = 'aekCombobox__optionDescription';
      description.textContent = option.description;
      text.append(description);
    }
    row.append(text);
    return row;
  };

  /** Draws the query's options; the active one the first (`autoSelect`), the one with `activeValue`,
   * or none */
  const draw = (text: string, activeValue: string | null) => {
    const { kept, total, hasWords } = query(text);
    shown = kept;
    slots.clear();
    const current = props.getCurrent();
    list.replaceChildren();
    rows = [];
    let group: HTMLElement | null = null;
    let groupName: string | undefined;
    for (let i = 0; i < kept.length; i++) {
      const name = kept[i].option.group;
      if (name && name !== groupName) {
        group = document.createElement('div');
        group.setAttribute('role', 'group');
        const groupLabel = document.createElement('div');
        groupLabel.className = 'aekCombobox__groupLabel';
        groupLabel.id = `${props.id}-group-${i}`;
        groupLabel.setAttribute('role', 'presentation');
        groupLabel.textContent = name;
        group.setAttribute('aria-labelledby', groupLabel.id);
        group.append(groupLabel);
        list.append(group);
      } else if (!name) {
        group = null;
      }
      groupName = name;
      const row = buildRow(kept[i], i, current);
      (group ?? list).append(row);
      rows.push(row);
    }
    list.toggleAttribute('hidden', !rows.length);
    if (!total) status.textContent = props.emptyText;
    else if (total > kept.length)
      status.textContent = `${kept.length} of ${total} — type to narrow`;
    else status.textContent = hasWords ? `${total} ${total === 1 ? 'match' : 'matches'}` : '';
    list.scrollTop = 0;
    setActive(-1);
    const byValue =
      activeValue === null ? -1 : kept.findIndex((s) => s.option.value === activeValue);
    // Scrolled to once the popup is placed at its new size
    if (byValue !== -1) setActive(byValue, false);
    else if (props.autoSelect && hasWords) setActive(firstEnabled(0, 1), false);
  };

  /** The first enabled row from `from` going `step`, or -1 */
  const firstEnabled = (from: number, step: 1 | -1) => {
    for (let i = from; i >= 0 && i < shown.length; i += step) {
      if (!shown[i].option.disabled) return i;
    }
    return -1;
  };

  const isOpen = () => hideAnchored !== null;

  const close = () => {
    if (!hideAnchored) return;
    hideAnchored();
    hideAnchored = null;
    popup.remove();
    list.replaceChildren();
    slots.clear();
    shown = [];
    rows = [];
    active = -1;
    props.onActiveChange(null);
  };

  // Its listeners stay on its elements: removing the popup leaves nothing on the document
  list.addEventListener('click', (e) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>('.aekCombobox__option');
    const item = row ? shown[Number(row.dataset.index)] : undefined;
    if (item && !item.option.disabled) props.onPick(item.option);
  });
  list.addEventListener('pointermove', (e) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>('.aekCombobox__option');
    const index = row ? Number(row.dataset.index) : -1;
    if (index !== -1 && index !== active) setActive(index, false);
  });

  return {
    /** The listbox, which the input controls */
    list,
    isOpen,
    /** Opens (or re-queries) the list for `text`, `activeValue`'s option active, or with
     * `activeEdge` the first or the last enabled one */
    open: (text: string, options: { activeValue?: string | null; activeEdge?: 1 | -1 } = {}) => {
      if (!isOpen()) props.parent.append(popup);
      draw(text, options.activeValue ?? null);
      if (active === -1 && options.activeEdge) {
        const edge = options.activeEdge === 1;
        setActive(edge ? firstEnabled(0, 1) : firstEnabled(shown.length - 1, -1), false);
      }
      // Placed (again) after the draw, at the size the rows make: showAnchored measures once and
      // follows only a scroll or a resize, so a list a query grew or shrank would keep the old
      // place (flipped above the field, it would cover the field or leave a gap)
      hideAnchored?.();
      hideAnchored = showAnchored({
        elem: popup,
        anchor: props.anchor,
        side: 'bottom',
        align: 'start',
        matchAnchorWidth: true,
      });
      if (rows[active]) scrollToRow(rows[active]);
    },
    close,
    /** Moves the active option by an arrow key (wrapping, over disabled ones); whether it was one
     * of its keys */
    move: (key: string) => {
      const target = getMoveTarget(key, active, {
        count: shown.length,
        wrap: true,
        isSkipped: (i) => Boolean(shown[i].option.disabled),
      });
      if (target === null) return false;
      if (target !== -1) setActive(target);
      return true;
    },
    /** The active option, or null */
    getActive: () => (active === -1 ? null : shown[active]?.option ?? null),
    dispose: () => {
      close();
      isDisposed = true;
      previews.clear();
      prepared.clear();
    },
  };
};

/**
 * The combobox's list's handle.
 * @internal
 */
export type ComboboxList = ReturnType<typeof createComboboxList>;
