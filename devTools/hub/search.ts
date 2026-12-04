import zlib from 'node:zlib';
import MiniSearch from 'minisearch';
import type { HubAssetFile } from './assets';
import { ASSETS_URL_DIR } from './assets';
import type { HubDiagnostics } from './diagnostics';
import { hashContent } from './hash';
import { decodeEntities, parseAttributes } from './html';
import { getPageSection } from './pages';
import { HUB_CONFIG_FILE, HUB_PAGES_DIR } from './paths';
import {
  HUB_SEARCH_OPTIONS,
  toHubSearchFile,
  toHubSearchId,
  toHubSearchTextFile,
  type HubSearchDoc,
  type HubSearchIndexedDoc,
  type HubSearchPayload,
  type HubSearchTextPayload,
} from './searchProtocol';
import type { HubDataPage, HubHeading, HubNavItem, HubPage, HubSearchScopeConfig } from './types';

/**
 * The search index: per scope (`HubConfig.searchScopes`, p580) `_assets/hub-search-<key>.js`
 * (`HubSearchPayload`) and its text `hub-search-<key>-text.js`, loaded by the search on the scope's
 * first use. One document per section of every page but the homepage (whose sections are its layout),
 * read from the page's rendered body, so the page's own markup, its Markdown and the generated
 * sections are all in it. Code blocks give their identifiers only. The index is serialized here
 * (`MiniSearch.toJSON`), so the browser only loads it.
 */

/** An HTML tag (its attributes may hold `>` inside quotes) or a comment */
const TAG_REGEX =
  /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][\w-]*)((?:\s+[^\s=/>]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>/g;

const VOID_TAGS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'source',
  'track',
  'wbr',
]);

/** Their edges separate words: `<li>a</li><li>b</li>` is "a b" */
const BLOCK_TAGS = new Set([
  'address',
  'article',
  'aside',
  'blockquote',
  'br',
  'dd',
  'details',
  'div',
  'dl',
  'dt',
  'figcaption',
  'figure',
  'footer',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'hr',
  'li',
  'main',
  'nav',
  'ol',
  'p',
  'pre',
  'section',
  'summary',
  'table',
  'td',
  'th',
  'tr',
  'ul',
]);

const HEADING_TAG_REGEX = /^h[1-6]$/;

/** Never text: controls, icons, and the code blocks' headers (title, language, copy) */
const SKIPPED_TAGS = new Set(['button', 'script', 'style', 'svg', 'template']);
/** `hubSearchSkip`: content a section indexes its own way (the API's lists) */
const SKIPPED_CLASSES = ['hubAnchor', 'hubCodeHeader', 'hubCodeTabs', 'hubSearchSkip'];

const isSkipped = (tag: string, attrs: Record<string, string>) =>
  SKIPPED_TAGS.has(tag) ||
  attrs['aria-hidden'] === 'true' ||
  // The page's `<h1>` is its title, which the page's own section has
  (tag === 'h1' && !attrs.id) ||
  (attrs.class ?? '').split(/\s+/).some((name) => SKIPPED_CLASSES.includes(name));

/** Code identifiers worth finding: no keywords, nothing shorter than three characters */
const IDENTIFIER_REGEX = /[A-Za-z_$][\w$]{2,}/g;
const CODE_STOP_WORDS = new Set([
  'any',
  'as',
  'async',
  'await',
  'boolean',
  'break',
  'case',
  'catch',
  'class',
  'const',
  'continue',
  'default',
  'else',
  'export',
  'extends',
  'false',
  'for',
  'from',
  'function',
  'import',
  'interface',
  'let',
  'new',
  'null',
  'number',
  'return',
  'string',
  'switch',
  'this',
  'throw',
  'true',
  'try',
  'type',
  'typeof',
  'undefined',
  'unknown',
  'var',
  'void',
  'while',
]);

type Section = { anchor: string; heading: string[]; text: string[]; code: string[] };

const newSection = (anchor: string): Section => ({ anchor, heading: [], text: [], code: [] });

const collapse = (parts: string[]) => parts.join('').replace(/\s+/g, ' ').trim();

const identifiers = (code: string[]) => {
  const names = new Set<string>();
  for (const [name] of code.join('').matchAll(IDENTIFIER_REGEX)) {
    if (!CODE_STOP_WORDS.has(name)) names.add(name);
  }
  return [...names].join(' ');
};

type OpenElement = { tag: string; isSkipped: boolean; isHeading: boolean; isPre: boolean };

/** A page's rendered body → its sections: each heading with an id starts one */
export const splitSections = (body: string) => {
  const sections = [newSection('')];
  const stack: OpenElement[] = [];
  let skipped = 0;
  let headings = 0;
  let pres = 0;
  const current = () => sections[sections.length - 1];
  const emit = (raw: string) => {
    if (skipped || !raw) return;
    const text = decodeEntities(raw);
    const section = current();
    if (headings) section.heading.push(text);
    else if (pres) section.code.push(text);
    else section.text.push(text);
  };
  const space = () => emit(' ');
  const close = (element: OpenElement) => {
    if (element.isSkipped) skipped--;
    if (element.isHeading) headings--;
    if (element.isPre) pres--;
    if (BLOCK_TAGS.has(element.tag)) space();
  };

  let cursor = 0;
  for (const match of body.matchAll(TAG_REGEX)) {
    emit(body.slice(cursor, match.index));
    cursor = match.index + match[0].length;
    const [, slash, rawTag, rawAttrs, selfClosing] = match;
    if (!rawTag) continue; // A comment
    const tag = rawTag.toLowerCase();
    if (slash) {
      // Closes what it left open too
      let at = stack.length - 1;
      while (at >= 0 && stack[at].tag !== tag) at--;
      if (at >= 0) stack.splice(at).reverse().forEach(close);
      continue;
    }
    if (VOID_TAGS.has(tag) || selfClosing) {
      if (BLOCK_TAGS.has(tag)) space();
      continue;
    }
    const attrs = parseAttributes(rawAttrs);
    const element: OpenElement = {
      tag,
      isSkipped: isSkipped(tag, attrs),
      isHeading: false,
      isPre: tag === 'pre',
    };
    if (BLOCK_TAGS.has(tag)) space();
    if (element.isSkipped) skipped++;
    else if (HEADING_TAG_REGEX.test(tag) && attrs.id && !skipped && !pres) {
      element.isHeading = true;
      sections.push(newSection(attrs.id));
      headings++;
    }
    if (element.isPre) pres++;
    // A code line: shiki leaves no line breaks between them (`transformerRemoveLineBreak`)
    if (pres && (attrs.class ?? '').split(/\s+/).includes('line')) emit('\n');
    stack.push(element);
  }
  emit(body.slice(cursor));

  return sections.map((section) => ({
    anchor: section.anchor,
    heading: collapse(section.heading),
    text: collapse(section.text),
    code: identifiers(section.code),
  }));
};

/** A built search file, with its `gzip -9` size */
export type HubSearchFile = HubAssetFile & {
  /**
   * Its `gzip -9` size: what a reader downloads (the build warns over a limit). Measured only
   * when asked (`yarn hub:build`): about 100 ms, a dev rebuild's largest step.
   */
  gzipBytes: number | null;
};

/** A scope's two files (p580 D2), with its document counts */
export type HubSearchScopeFiles = {
  scope: string;
  label: string;
  /** `hub-search-<key>.js`: the index, the path table, the menu and pages trimmed to the scope */
  index: HubSearchFile;
  /** `hub-search-<key>-text.js`: the sections' text by document id, for the snippets */
  text: HubSearchFile;
  docCount: number;
  pageDocCount: number;
};

/** A document a generated section adds by itself (the API's names) */
export type HubSearchExtraDoc = HubSearchDoc;

/** A page as the search reads it: its rendered body and its headings (the TOC's) */
export type HubSearchPage = { page: HubPage; body: string; headings: HubHeading[] };

/**
 * The payload as `JSON.parse('…')`: parsed faster than the same object as a JS literal, and in
 * single quotes, so the JSON's own double quotes (most of its punctuation) aren't escaped
 */
const toModuleSource = (json: string) =>
  `export default JSON.parse('${json.replace(/[\\']/g, '\\$&')}');\n`;

const toNavItem = (page: HubPage): HubNavItem => ({
  path: page.path,
  title: page.menu,
  icon: page.icon,
  children: page.children.filter((child) => child.isInMenu).map(toNavItem),
});

/** The scope listing a top-level section (the first, when two do: `checkSearchScopes` errs) */
const findScope = (scopes: HubSearchScopeConfig[], section: string) =>
  scopes.find((scope) => scope.sections.includes(section));

const SCOPE_KEY_REGEX = /^[a-z0-9-]+$/;

/**
 * Checks `HubConfig.searchScopes` (p580 D1): each key a unique file name part, and every searchable
 * page but the homepage in exactly one scope (its top-level section's, `getPageSection`): an error
 * per section that isn't, at the section's page
 */
export const checkSearchScopes = (
  pages: HubPage[],
  scopes: HubSearchScopeConfig[],
  diag: HubDiagnostics
) => {
  const keys = new Set<string>();
  for (const { key } of scopes) {
    if (!SCOPE_KEY_REGEX.test(key)) {
      diag.error(HUB_CONFIG_FILE, undefined, `The search scope key "${key}" isn't a-z, 0-9 and -`);
    } else if (keys.has(key)) {
      diag.error(HUB_CONFIG_FILE, undefined, `Two search scopes have the key "${key}"`);
    }
    keys.add(key);
  }
  // Once per section, at its own page (a section's pages share its scope)
  const reported = new Set<string>();
  for (const page of pages) {
    if (!page.path || !page.isSearchable) continue;
    const section = getPageSection(page);
    const listing = scopes.filter((scope) => scope.sections.includes(section));
    if (listing.length === 1 || reported.has(section)) continue;
    reported.add(section);
    diag.error(
      pages.find((p) => p.path === section)?.file ?? page.file,
      undefined,
      listing.length
        ? `The section "${section}" is in the search scopes ${listing.map((s) => `"${s.key}"`).join(' and ')}: list it in one (hub.config.ts' searchScopes)`
        : `The section "${section}" is in no search scope: list it in one (hub.config.ts' searchScopes)`
    );
  }
};

/**
 * Kept from the last build, for the dev server's rebuilds (p619 D16): each body's sections (an edit
 * changes one page), and each scope's serialized files by its documents' hash (a style or script
 * edit changes none)
 */
let lastSections = new Map<string, ReturnType<typeof splitSections>>();
type SerializedScope = {
  key: string;
  index: { content: string; hash: string };
  text: { content: string; hash: string };
};
let lastScopes = new Map<string, SerializedScope>();

const serialize = (payload: unknown) => {
  const content = toModuleSource(JSON.stringify(payload));
  return { content, hash: hashContent(content) };
};

/**
 * Builds each scope's `_assets/hub-search-<key>.js` (`HubSearchPayload`) and
 * `hub-search-<key>-text.js` (`HubSearchTextPayload`) from the pages' rendered bodies, the
 * documents the generated sections add (`extraDocs`), the menu from `homepage` and the searchable
 * pages with their headings. A document goes in its page's top-level section's scope (an extra
 * document's page may be unsearchable: an API page); one in no scope is left out
 * (`checkSearchScopes` reports a page in none). A document's `path` and `anchor` go into its id,
 * and its heading is stored only when its page's headings don't give it (`HubSearchIndexedDoc`).
 */
export const buildSearchIndex = (
  homepage: HubPage,
  pages: HubSearchPage[],
  scopes: HubSearchScopeConfig[],
  extraDocs: HubSearchExtraDoc[] = [],
  { isGzipMeasured = true }: { isGzipMeasured?: boolean } = {}
): HubSearchScopeFiles[] => {
  const docs: HubSearchDoc[] = [];
  const sectionsByBody = new Map<string, ReturnType<typeof splitSections>>();
  for (const { page, body } of pages) {
    if (!page.path || !page.isSearchable) continue; // The homepage
    const sections = lastSections.get(body) ?? splitSections(body);
    sectionsByBody.set(body, sections);
    sections.forEach((section, i) => {
      const isPageSection = i === 0;
      // The description summarises the page: its own section's snippet starts with it
      const description = collapse([page.description]);
      const text =
        isPageSection && description && !section.text.includes(description)
          ? `${description} ${section.text}`.trim()
          : section.text;
      docs.push({
        path: page.path,
        anchor: section.anchor,
        title: isPageSection ? page.title : '',
        tags: isPageSection ? page.tags.join(' ') : '',
        heading: section.heading,
        text,
        code: section.code,
      });
    });
  }
  lastSections = sectionsByBody;
  const pageDocs = new Set(docs);
  docs.push(...extraDocs);

  // Every page's section by path, the unsearchable ones' too (an API name's page)
  const sectionByPath = new Map(pages.map(({ page }) => [page.path, getPageSection(page)]));
  const sectionOf = (path: string) => sectionByPath.get(path) ?? `${path.split('/')[0]}/`;
  const searchablePages: HubDataPage[] = pages
    .filter(({ page }) => page.isSearchable)
    .map(({ page, headings }) => ({
      path: page.path,
      title: page.title,
      tags: page.tags,
      description: page.description,
      section: getPageSection(page),
      headings,
    }));
  const headingTexts = new Map(
    searchablePages.map((page) => [page.path, new Map(page.headings.map((h) => [h.id, h.text]))])
  );
  const homeNav = toNavItem(homepage);

  const built = scopes.map(({ key: scope, label, sections }): HubSearchScopeFiles => {
    const scopeDocs = docs.filter((doc) => findScope(scopes, sectionOf(doc.path))?.key === scope);
    const paths: string[] = [];
    const pathIndexes = new Map<string, number>();
    const text: Record<string, string> = {};
    const indexed = scopeDocs.map(
      ({ path, anchor = '', heading, ...fields }): HubSearchIndexedDoc => {
        let pathIndex = pathIndexes.get(path);
        if (pathIndex === undefined) {
          pathIndex = paths.push(path) - 1;
          pathIndexes.set(path, pathIndex);
        }
        const id = toHubSearchId(pathIndex, anchor);
        if (fields.text) text[id] = fields.text;
        const isHeadingKnown = !anchor || headingTexts.get(path)?.get(anchor) === heading;
        return {
          id,
          ...fields,
          // Indexed always; stored only when the page's headings can't give it back
          ...(heading && { heading }),
          ...(heading && !isHeadingKnown && { storedHeading: heading }),
        };
      }
    );
    const nav = [
      { ...homeNav, children: homeNav.children.filter((item) => sections.includes(item.path)) },
    ];
    const scopePages = searchablePages.filter((page) => sections.includes(page.section));
    const key = hashContent(JSON.stringify([label, indexed, paths, nav, scopePages]));
    let serialized = lastScopes.get(scope);
    if (serialized?.key !== key) {
      const index = new MiniSearch(HUB_SEARCH_OPTIONS);
      index.addAll(indexed);
      const payload: HubSearchPayload = {
        scope,
        label,
        index: index.toJSON(),
        paths,
        nav,
        pages: scopePages,
      };
      const textPayload: HubSearchTextPayload = { scope, text };
      serialized = { key, index: serialize(payload), text: serialize(textPayload) };
    }
    lastScopes.set(scope, serialized);
    const toFile = (outPath: string, { content, hash }: { content: string; hash: string }) => ({
      outPath: `${ASSETS_URL_DIR}${outPath}`,
      content,
      hash,
      gzipBytes: isGzipMeasured ? zlib.gzipSync(content, { level: 9 }).length : null,
    });
    return {
      scope,
      label,
      index: toFile(toHubSearchFile(scope), serialized.index),
      text: toFile(toHubSearchTextFile(scope), serialized.text),
      docCount: scopeDocs.length,
      pageDocCount: scopeDocs.filter((doc) => pageDocs.has(doc)).length,
    };
  });
  // A scope no longer configured isn't kept
  lastScopes = new Map(built.map(({ scope }) => [scope, lastScopes.get(scope)!]));
  return built;
};

/**
 * Over them, the build warns (p580 D3): a scope's index file's and its text file's `gzip -9`
 * sizes, what a reader downloads on the scope's first search. The largest of each kind measured
 * 307 KiB and 301 KiB (the Hub scope's, p580 Phase 1) and the marks keep about 30 % over them;
 * the one payload before the split had 450 KiB (p619 D7) and measured 799 KiB.
 */
const SEARCH_INDEX_WARN_GZIP_BYTES = 400 * 1024;
const SEARCH_TEXT_WARN_GZIP_BYTES = 400 * 1024;

/** A size in KiB, or MiB from 1 MiB */
export const formatBytes = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${Math.round(bytes / 1024)} KiB`
    : `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;

/**
 * Warns when a scope's index file is over `SEARCH_INDEX_WARN_GZIP_BYTES` gzipped, or its text file
 * over `SEARCH_TEXT_WARN_GZIP_BYTES` (when they were measured)
 */
export const checkSearchIndexSize = (scopes: HubSearchScopeFiles[], diag: HubDiagnostics) => {
  for (const { index, text } of scopes) {
    for (const [file, limit, fix] of [
      [index, SEARCH_INDEX_WARN_GZIP_BYTES, 'index fewer fields, or split the scope'],
      [text, SEARCH_TEXT_WARN_GZIP_BYTES, 'split the scope'],
    ] as const) {
      if (file.gzipBytes === null || file.gzipBytes <= limit) continue;
      diag.warn(
        HUB_PAGES_DIR,
        undefined,
        `The search file ${file.outPath} is ${formatBytes(file.gzipBytes)} gzipped, over ${formatBytes(limit)}: ${fix} (hub.config.ts' searchScopes)`
      );
    }
  }
};
