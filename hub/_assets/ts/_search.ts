import { CMP, createCommandPalette, createLink } from 'aekasha/ui';
import type { CommandPalette } from 'aekasha/ui';
import {
  HUB_SEARCH_META_PREFIX,
  type HubSearchPayload,
  type HubSearchTextPayload,
} from '../../../devTools/hub/searchProtocol';
import {
  createHubSearchResults,
  type HubSearchCommand,
  type HubSearchResults,
} from '../../../devTools/hub/searchResults';
import { getKitRoot } from './_kitRoot';

/**
 * The Hub's search: the UI kit's command palette (p805 D12, Phase 7 section 2) over the Hub's
 * index, a chunk `hub.ts` imports on first use (the first focus or hover of the search button,
 * a click, ⌘K / Ctrl+K or `/`), which then loads the search scopes' files (p580 D2: per scope
 * `hub-search-<key>.js` and `hub-search-<key>-text.js`, their URLs in the page's
 * `<meta name="aek-hub-search-<key>">`): the index with the menu and pages for the results' groups
 * and breadcrumbs, and the sections' text for the snippets. They're cached by the browser from
 * then on: the chunk's name has its hash, and the files' URLs their `?v=`.
 *
 * The palette's tabs (p580 D4, D5) are All and a tab per scope; a tab loads only its scopes' files,
 * on its first search (or the preload, or opening on it). Its `source` answers each query with the
 * tab's results as commands (`devTools/hub/searchResults.ts`: a scope's `searchScope`, grouped by
 * top-level section, or All's `searchAll`, a group per scope; the count of all), a promise of them
 * until the tab's indexes are in (its loading status), a rejection when one fails (tried again on
 * the next query). The texts come after the indexes: their results show without snippets until
 * one lands and `refresh()` fills them in. A row is a link (the palette's `href`): its breadcrumb,
 * its title (an API result's kind badge and name as code) and a snippet, marked with MiniSearch's
 * matched terms. The page around the HUD root is the Hub's: made inert and kept from scrolling
 * while the palette is open. The last query and tab are kept for the session; the session's first
 * open is on Documentation from a documentation page, else on All.
 */

/** The last query, kept for the session */
const QUERY_STORAGE_KEY = 'aekHubSearch';
/** The last tab, kept for the session */
const SCOPE_STORAGE_KEY = 'aekHubSearchScope';
/** Set on `<html>` while the palette is open: the page doesn't scroll (`_search.scss`) */
const OPEN_CLASS = 'hubSearchOpen';
/** The tab that searches every scope */
const ALL_TAB = 'all';
/** The tab a page of a top-level section opens on at the session's first open (else All): the
 * section is the body's `hubPage_<section>` class (`shellPages.ts`) */
const FIRST_TAB_BY_SECTION: Readonly<Record<string, string>> = { documentation: 'docs' };

const readStored = (key: string) => {
  try {
    return sessionStorage.getItem(key) ?? '';
  } catch {
    return ''; // Storage off (a private window)
  }
};

const store = (key: string, value: string) => {
  try {
    sessionStorage.setItem(key, value);
  } catch {
    // Storage off: it lasts while the page is open
  }
};

// --- The scopes' files ---

/** A search scope as the page names it: its `<meta>` (`HUB_SEARCH_META_PREFIX`) */
type SearchScope = { key: string; label: string; indexUrl: string; textUrl: string };

let scopes: SearchScope[] | null = null;

/** The page's scopes in the config's order, their URLs resolved (the 404 page's against its `<base>`) */
const getScopes = () =>
  (scopes ??= [
    ...document.querySelectorAll<HTMLMetaElement>(`meta[name^="${HUB_SEARCH_META_PREFIX}"]`),
  ].map((meta) => {
    const key = meta.name.slice(HUB_SEARCH_META_PREFIX.length);
    return {
      key,
      label: meta.dataset.label ?? key,
      indexUrl: new URL(meta.content, document.baseURI).href,
      textUrl: new URL(meta.dataset.text ?? '', document.baseURI).href,
    };
  }));

const getScopeKeys = () => getScopes().map((scope) => scope.key);

/** The scopes a tab searches: All's every one, else its own */
const getTabKeys = (tab: string | undefined) => (!tab || tab === ALL_TAB ? getScopeKeys() : [tab]);

/** The results over the scopes loaded so far, made with the first scope's load */
let results: HubSearchResults | null = null;

const getResults = (indexUrl: string) =>
  // The results' links resolve against the site root: `_assets/`' parent. Not `hub.js`'
  // `import.meta.url`: the build may move its code into a chunk (it did, and every result linked
  // into `_assets/`)
  (results ??= createHubSearchResults({ rootUrl: new URL('../', indexUrl).href }));

const importPayloadAsync = async <T>(url: string) =>
  ((await import(/* @vite-ignore */ url)) as { default: T }).default;

/** A scope's two loads, in parallel: its index (rejects on a failure), and its text (the
 * snippets; a failure leaves them out) */
type ScopeLoad = { index: Promise<void>; text: Promise<void> };
const loads = new Map<string, ScopeLoad>();

/** A scope's text is in: the open palette's results get their snippets, when its tab has it */
const onTextLoaded = (key: string) => {
  if (palette?.isOpen() && results?.hasScope(key)) {
    if (getTabKeys(palette.getScope()).includes(key)) palette.refresh();
  }
};

/** Loads a scope's files once; after a failure the next query loads them again (the one that
 * loaded isn't added twice) */
const loadScope = ({ key, indexUrl, textUrl }: SearchScope): ScopeLoad => {
  let load = loads.get(key);
  if (load) return load;
  const forget = (err: unknown) => {
    if (loads.get(key) === thisLoad) loads.delete(key);
    // eslint-disable-next-line no-console -- a failed load's error, for the console (the status or the missing snippets say it failed)
    console.error(`[Hub] The search scope "${key}" failed to load:`, err);
  };
  const thisLoad: ScopeLoad = {
    index: importPayloadAsync<HubSearchPayload>(indexUrl).then(
      (payload) => {
        const searchResults = getResults(indexUrl);
        if (!searchResults.hasScope(key)) searchResults.addScope(payload);
      },
      (err: unknown) => {
        forget(err);
        throw err;
      }
    ),
    text: importPayloadAsync<HubSearchTextPayload>(textUrl).then((payload) => {
      const searchResults = getResults(indexUrl);
      if (searchResults.hasText(key)) return;
      searchResults.addText(payload);
      onTextLoaded(key);
    }, forget),
  };
  load = thisLoad;
  loads.set(key, load);
  return load;
};

/** Loads the tab's scopes (their texts start too); resolves once their indexes are in */
const loadTabAsync = async (keys: readonly string[]) => {
  if (!getScopes().length) {
    throw new Error(`The page has no <meta name="${HUB_SEARCH_META_PREFIX}…">`);
  }
  await Promise.all(
    getScopes()
      .filter((scope) => keys.includes(scope.key))
      .map((scope) => loadScope(scope).index)
  );
};

/** The tab's indexes are in: an answer while typing is synchronous */
const isTabLoaded = (keys: readonly string[]) =>
  !!results && keys.every((key) => results?.hasScope(key));

/** The tab to open on: the session's last, else the page's section's first tab, else All */
const getOpeningTab = () => {
  const tabs = [ALL_TAB, ...getScopeKeys()];
  const stored = readStored(SCOPE_STORAGE_KEY);
  if (tabs.includes(stored)) return stored;
  const sectionClass = [...document.body.classList].find((name) => name.startsWith('hubPage_'));
  const first = sectionClass && FIRST_TAB_BY_SECTION[sectionClass.slice('hubPage_'.length)];
  return first && tabs.includes(first) ? first : ALL_TAB;
};

// --- The palette ---

/** A result's row: its breadcrumb, its title (or an API result's kind and name) and snippet */
const renderRow = (
  command: HubSearchCommand,
  { appendMarked }: { appendMarked: (parent: Node, text: string) => void }
) => {
  const row = CMP({ class: 'hubSearchRow' });
  if (command.crumbs.length) {
    row.add({ tag: 'span', class: 'hubSearchCrumbs', text: command.crumbs.join(' › ') });
  }
  const title = row.add({ tag: 'span', class: 'hubSearchTitle' });
  if (command.kind) {
    // The API pages' kind badge and colours (`_api.scss`)
    title.add({
      tag: 'span',
      class: ['hubSearchKind', 'hubApiKind', `hubApiKind_${command.kind.replace(/\W/g, '')}`],
      text: command.kind,
    });
    appendMarked(title.add({ tag: 'code' }).elem, command.label);
  } else {
    appendMarked(title.elem, command.label);
  }
  if (command.snippet) {
    appendMarked(row.add({ tag: 'span', class: 'hubSearchSnippet' }).elem, command.snippet);
  }
  return row;
};

/** No results: the closest page titles as links to try */
const renderEmpty = (query: string) => {
  const text = `No results for “${query.trim()}”.`;
  const suggestions = results?.suggest(query, getTabKeys(palette?.getScope())) ?? [];
  if (!suggestions.length) return text;
  const status = CMP({ tag: 'span', text: `${text} Did you mean ` });
  suggestions.forEach(({ title, href }, i) => {
    status.add(createLink({ href, label: title }).cmp);
    const after = i < suggestions.length - 2 ? ', ' : i === suggestions.length - 2 ? ' or ' : '?';
    status.elem.append(after);
  });
  return status;
};

/** The page's elements the open palette made inert (not one that was already) */
const madeInert: Element[] = [];

/** While open, the page around the HUD root is inert and doesn't scroll (the kit's modal makes
 * only the HUD root's other children inert: it doesn't own a host page) */
const onOpen = () => {
  const hudRoot = getKitRoot().elem;
  for (const child of document.body.children) {
    if (child === hudRoot || child.contains(hudRoot) || child.hasAttribute('inert')) continue;
    child.setAttribute('inert', '');
    madeInert.push(child);
  }
  document.documentElement.classList.add(OPEN_CLASS);
};

const onClose = () => {
  for (const elem of madeInert.splice(0)) elem.removeAttribute('inert');
  document.documentElement.classList.remove(OPEN_CLASS);
  // The tab it closes on is the session's from now on (the first open's too)
  if (palette) store(SCOPE_STORAGE_KEY, palette.getScope() ?? ALL_TAB);
};

/** Starts loading a tab's scopes; a failure is reported, and tried again, when a query asks */
const preloadTab = (tab: string) => {
  loadTabAsync(getTabKeys(tab)).catch(() => {});
};

let palette: CommandPalette<HubSearchCommand> | null = null;

const createPalette = () =>
  createCommandPalette<HubSearchCommand>({
    id: 'hubSearch',
    label: 'Search the Hub',
    hint: 'Search the pages, their sections and code.',
    loadingText: 'Loading the search…',
    errorText: 'The search could not load. Check the connection and try again.',
    emptyText: renderEmpty,
    hints: { select: 'to open' },
    scopes: [
      { key: ALL_TAB, label: 'All' },
      ...getScopes().map(({ key, label }) => ({ key, label })),
    ],
    scope: getOpeningTab(),
    onScopeChange: (tab) => store(SCOPE_STORAGE_KEY, tab),
    source: (query, { scope: tab }) => {
      const keys = getTabKeys(tab);
      if (!query.trim()) {
        // Opened, or the query cleared: the tab's files on their way for the first word
        preloadTab(tab ?? ALL_TAB);
        return [];
      }
      const search = () =>
        tab && tab !== ALL_TAB ? results!.searchScope(tab, query) : results!.searchAll(query, keys);
      return isTabLoaded(keys) ? search() : loadTabAsync(keys).then(search);
    },
    renderRow,
    onQueryChange: (query) => store(QUERY_STORAGE_KEY, query),
    onOpen,
    onClose,
  });

/** Starts loading the scopes of the tab the palette opens on (the first focus or hover of the
 * search button) */
export const preloadSearch = () => preloadTab(palette?.getScope() ?? getOpeningTab());

/** Opens the palette on the session's tab with its last query, selected */
export const openSearch = () => {
  getKitRoot();
  palette ??= createPalette();
  if (palette.isOpen()) {
    palette.open();
    return;
  }
  palette.setScope(getOpeningTab());
  palette.open({ query: readStored(QUERY_STORAGE_KEY) });
};
