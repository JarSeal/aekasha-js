// No Node imports: the Hub's search (`hub/_assets/ts/_search.ts`) imports this, as it does
// `searchProtocol.ts`. The payload's results as the command palette's commands (p805 Phase 7
// section 2: the search moved onto `createCommandPalette`), kept apart from the palette so the
// Node test runs them against a built payload.
import MiniSearch from 'minisearch';
import type { PaletteCommand } from 'aekasha/ui';
import {
  apiSearchName,
  createHubSearchReader,
  HUB_SEARCH_OPTIONS,
  type HubSearchIndexedDoc,
  type HubSearchPayload,
  type HubSearchStored,
  type HubSearchTextPayload,
} from './searchProtocol';
import type { HubDataPage, HubNavItem } from './types';

/** The most results a scope tab shows (the status counts them all: "50 of 214 results") */
export const HUB_SEARCH_MAX_RESULTS = 50;
const MAX_SUGGESTIONS = 3;
/** The snippet: this much text before the first match, and this long in all */
const SNIPPET_BEFORE = 40;
const SNIPPET_LENGTH = 180;

/** A search result as a palette command: its row's parts besides the palette's own */
export type HubSearchCommand = PaletteCommand & {
  /** Its page and anchor, as a URL */
  href: string;
  /** The pages and headings above it, outermost first (the group's section left out) */
  crumbs: string[];
  /** An API result's kind (`function`, `type`, `entry`, …): its row shows the kind's badge and
   * the label as code */
  kind?: string;
  /** A window of its text around the first match, cut at word edges */
  snippet: string;
};

/** A page a query without results may have meant */
export type HubSearchSuggestion = { title: string; href: string };

/** `examples/physics/` → `examples/`, `examples/physics/` */
const pagePathTrail = (pagePath: string) => {
  const parts = pagePath.split('/').filter(Boolean);
  return parts.map((_part, i) => `${parts.slice(0, i + 1).join('/')}/`);
};

/** The headings above the result's heading on its page, outermost first */
const parentHeadings = (page: HubDataPage, anchor: string) => {
  const at = page.headings.findIndex((heading) => heading.id === anchor);
  if (at < 0) return [];
  const parents: string[] = [];
  let level = page.headings[at].level;
  for (let i = at - 1; i >= 0 && level > 2; i--) {
    const heading = page.headings[i];
    if (heading.level < level) {
      parents.unshift(heading.text);
      level = heading.level;
    }
  }
  return parents;
};

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The matched index terms worth marking: two letters or more, once each */
const getMarkedTerms = (terms: string[]) => [...new Set(terms)].filter((term) => term.length > 1);

/**
 * A window of the text around its first match (`terms`, case ignored), cut at word edges, with
 * `…` where it's cut
 * @internal
 */
export const getSnippet = (text: string, terms: readonly string[]) => {
  if (text.length <= SNIPPET_LENGTH) return text;
  const regex = terms.length
    ? new RegExp(
        [...terms]
          .sort((a, b) => b.length - a.length)
          .map(escapeRegExp)
          .join('|'),
        'i'
      )
    : null;
  // -1 without a match in the text (it matched the heading or the code): the text's start
  const first = regex ? text.search(regex) : -1;
  let start = Math.max(0, first - SNIPPET_BEFORE);
  if (start > 0) start = text.indexOf(' ', start) + 1 || start;
  let end = Math.min(text.length, start + SNIPPET_LENGTH);
  const lastSpace = text.lastIndexOf(' ', end);
  if (end < text.length && lastSpace > start) end = lastSpace;
  return `${start > 0 ? '… ' : ''}${text.slice(start, end)}${end < text.length ? ' …' : ''}`;
};

/** The All tab's results per scope (p580 D5) */
export const HUB_SEARCH_ALL_MAX_RESULTS = 25;

/** A query's results: the commands shown, and how many there are in all */
export type HubSearchAnswer = { commands: HubSearchCommand[]; total: number };

const NO_ANSWER: HubSearchAnswer = { commands: [], total: 0 };

/** One scope's search over its loaded payload, its text set once loaded */
const createScopeSearch = (payload: HubSearchPayload, rootUrl: string) => {
  const index = MiniSearch.loadJS<HubSearchIndexedDoc>(payload.index, HUB_SEARCH_OPTIONS);
  let text: HubSearchTextPayload['text'] | null = null;
  const read = createHubSearchReader(payload, () => text);

  const menuLabels = new Map<string, string>();
  const walk = (items: HubNavItem[]) => {
    for (const item of items) {
      menuLabels.set(item.path, item.title);
      walk(item.children);
    }
  };
  walk(payload.nav);
  /** Every page by path, labelled by its menu entry where it has one (else its title) */
  const pageInfos = new Map(
    payload.pages.map((page) => [
      page.path,
      { page, label: menuLabels.get(page.path) ?? page.title },
    ])
  );
  /** A scope of several top-level sections names the section in the All tab's crumbs */
  const isSectionCrumbed = (payload.nav[0]?.children.length ?? 0) > 1;

  /**
   * A page's breadcrumb label: its menu entry or title, else its folder's name (an API page:
   * `documentation/aekasha/physics/` → `physics`)
   */
  const pathLabel = (pagePath: string) => {
    const parts = pagePath.split('/').filter(Boolean);
    return (
      pageInfos.get(pagePath)?.label ??
      menuLabels.get(pagePath) ??
      parts[parts.length - 1] ??
      pagePath
    );
  };

  /** The page's top-level section: its folder's, or its nav parent's (`aek:navParent`) */
  const sectionOf = (pagePath: string) =>
    pageInfos.get(pagePath)?.page.section ?? pagePathTrail(pagePath)[0] ?? '';

  /** The top-level section's label: the group a result goes in ('Home' for none) */
  const sectionLabel = (pagePath: string) => pageInfos.get(sectionOf(pagePath))?.label ?? 'Home';

  const toHref = (path: string, anchor = '') =>
    new URL(`${path}${anchor ? `#${anchor}` : ''}`, rootUrl).href;

  /** `group`: the All tab's (the scope's), else the section's */
  const toCommand = (result: HubSearchStored, terms: string[], group?: string) => {
    const info = pageInfos.get(result.path);
    const trail = pagePathTrail(result.path);
    const crumbs = [
      // The All tab's group is the scope: the section leads the crumbs where the scope has several
      ...(group !== undefined && isSectionCrumbed ? [sectionLabel(result.path)] : []),
      // The section is the group's label, so its folder is left out (a nav parent's page keeps its
      // own: Versions & Issues › Issues); an API name's page is in the breadcrumb, an entry's is
      // itself
      ...trail
        .slice(trail[0] === sectionOf(result.path) ? 1 : 0, result.anchor ? undefined : -1)
        .map(pathLabel),
      ...(info && result.anchor && !result.kind ? parentHeadings(info.page, result.anchor) : []),
    ];
    const label = result.kind
      ? apiSearchName(result)
      : result.anchor
        ? result.heading ?? ''
        : info?.page.title ?? result.path;
    const matchTerms = getMarkedTerms(terms);
    const command: HubSearchCommand = {
      id: `${result.path}#${result.anchor ?? ''}`,
      label,
      group: group ?? sectionLabel(result.path),
      href: toHref(result.path, result.anchor),
      matchTerms,
      crumbs,
      ...(result.kind !== undefined && { kind: result.kind }),
      // Empty for a page section until the scope's text file is in
      snippet: getSnippet(result.text || result.summary || '', matchTerms),
    };
    return command;
  };

  return {
    label: payload.label,
    hasText: () => text !== null,
    setText: (payloadText: HubSearchTextPayload['text']) => {
      text = payloadText;
    },
    /** The best `max` results; `group` names them all (the All tab's) with the count of all */
    find: (query: string, max: number, groupLabel?: string): HubSearchAnswer => {
      const results = index.search(query);
      const shown = Math.min(max, results.length);
      const group =
        groupLabel === undefined
          ? undefined
          : shown < results.length
            ? `${groupLabel} · ${shown} of ${results.length}`
            : `${groupLabel} · ${results.length}`;
      return {
        total: results.length,
        commands: results
          .slice(0, max)
          .map((result) =>
            toCommand(read(result as unknown as HubSearchIndexedDoc), result.terms, group)
          ),
      };
    },
    /** The closest page titles with their scores */
    suggest: (query: string) =>
      index
        .search(query, { fields: ['title'], fuzzy: 0.4, prefix: true, combineWith: 'OR' })
        .flatMap((result) => {
          const { path } = read(result as unknown as HubSearchIndexedDoc);
          const info = pageInfos.get(path);
          return info ? [{ title: info.page.title, href: toHref(path), score: result.score }] : [];
        }),
  };
};

/**
 * The Hub's search over the scopes loaded so far (p580 D2, D5): each scope's payload is added once
 * it's in (`addScope`), its text when that is (`addText`: until then its page results have no
 * snippet). `searchScope(key, query)` is a scope tab's answer to the palette's `source` (the best
 * results as commands, MiniSearch's order, grouped by top-level section through `group`, with the
 * count of every result), `searchAll(query, keys)` the All tab's (a group per scope in `keys`'
 * order, each its best `HUB_SEARCH_ALL_MAX_RESULTS`, the section leading the crumbs: the scores of
 * two indexes don't compare), `suggest(query, keys)` the closest page titles for a query with
 * none. A scope not added yet answers nothing.
 * @internal
 * @param props the site's root URL the payloads' paths resolve against
 */
export const createHubSearchResults = ({ rootUrl }: { rootUrl: string }) => {
  const scopes = new Map<string, ReturnType<typeof createScopeSearch>>();
  /** A text file that came in before its index */
  const pendingTexts = new Map<string, HubSearchTextPayload['text']>();

  return {
    addScope: (payload: HubSearchPayload) => {
      const scope = createScopeSearch(payload, rootUrl);
      const text = pendingTexts.get(payload.scope);
      if (text) scope.setText(text);
      pendingTexts.delete(payload.scope);
      scopes.set(payload.scope, scope);
    },
    addText: ({ scope, text }: HubSearchTextPayload) => {
      const search = scopes.get(scope);
      if (search) search.setText(text);
      else pendingTexts.set(scope, text);
    },
    hasScope: (key: string) => scopes.has(key),
    /** Whether the scope's text file is in (its results have their snippets) */
    hasText: (key: string) => !!scopes.get(key)?.hasText(),
    /** A scope's best results for the query (none for an empty one), and how many there are */
    searchScope: (key: string, query: string): HubSearchAnswer => {
      const scope = scopes.get(key);
      return scope && query.trim() ? scope.find(query.trim(), HUB_SEARCH_MAX_RESULTS) : NO_ANSWER;
    },
    /** Each scope's best results for the query in a group of its own, and how many in all */
    searchAll: (query: string, keys: readonly string[]): HubSearchAnswer => {
      if (!query.trim()) return NO_ANSWER;
      const answers = keys.flatMap((key) => {
        const scope = scopes.get(key);
        return scope ? [scope.find(query.trim(), HUB_SEARCH_ALL_MAX_RESULTS, scope.label)] : [];
      });
      return {
        commands: answers.flatMap((answer) => answer.commands),
        total: answers.reduce((sum, answer) => sum + answer.total, 0),
      };
    },
    /** The closest page titles in the scopes, once each, for a query without results */
    suggest: (query: string, keys: readonly string[]): HubSearchSuggestion[] => {
      const seen = new Set<string>();
      const suggestions: HubSearchSuggestion[] = [];
      const found = keys
        .flatMap((key) => scopes.get(key)?.suggest(query.trim()) ?? [])
        .sort((a, b) => b.score - a.score);
      for (const { title, href } of found) {
        if (seen.has(href)) continue;
        seen.add(href);
        suggestions.push({ title, href });
        if (suggestions.length === MAX_SUGGESTIONS) break;
      }
      return suggestions;
    },
  };
};

/** What `createHubSearchResults` returns */
export type HubSearchResults = ReturnType<typeof createHubSearchResults>;
