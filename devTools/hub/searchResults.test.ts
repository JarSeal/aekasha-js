import { describe, expect, it } from 'vitest';
import { buildSearchIndex, type HubSearchFile, type HubSearchPage } from './search';
import type { HubSearchPayload, HubSearchTextPayload } from './searchProtocol';
import {
  createHubSearchResults,
  getSnippet,
  HUB_SEARCH_ALL_MAX_RESULTS,
  HUB_SEARCH_MAX_RESULTS,
} from './searchResults';
import type { HubHeading, HubPage, HubSearchScopeConfig } from './types';

// p805 Phase 7 section 2: the Hub's search as the command palette's source, run against a payload
// built as `yarn hub:build` builds it and loaded as the browser loads it; p580: per scope

const createPage = (path: string, parent: HubPage | null, fields: Partial<HubPage> = {}) => {
  const page = {
    path,
    title: path || 'Home',
    menu: path || 'Home',
    tags: [],
    description: '',
    icon: '',
    isInMenu: true,
    isSearchable: true,
    parent,
    children: [],
    ...fields,
  } as unknown as HubPage;
  parent?.children.push(page);
  return page;
};

const heading = (level: number, id: string, text: string): HubHeading => ({ level, id, text });

const home = createPage('', null);
const guides = createPage('guides/', home, { title: 'All the guides', menu: 'Guides' });
const physics = createPage('guides/physics/', guides, {
  title: 'Physics guide',
  menu: 'Physics',
  description: 'Bodies and colliders.',
});
const examples = createPage('examples/', home, { title: 'Examples', menu: 'Examples' });
const boxes = createPage('examples/boxes/', examples, { title: 'Falling boxes' });
// p103: Issues hangs under Versions & Issues in the nav (`aek:navParent`), its URLs stay issues/…
const versions = createPage('version/', home, {
  title: 'Versions & Issues',
  menu: 'Versions & Issues',
});
const issues = createPage('issues/', versions, { title: 'Issues', menu: 'Issues' });
const leak = createPage('issues/light-leak/', issues, {
  title: 'A light leak',
  menu: 'A light leak',
  isInMenu: false,
});
const documentation = createPage('documentation/', home, {
  title: 'Documentation',
  menu: 'Documentation',
});
const api = createPage('documentation/aekasha/physics/', documentation, {
  menu: 'physics',
  isSearchable: false,
});

const LONG_TEXT = `${'Words before the match go here. '.repeat(8)}The colliders are what bodies touch. ${'More words after it. '.repeat(10)}`;

const PAGES: HubSearchPage[] = [
  { page: guides, body: '<p>Every guide.</p>', headings: [] },
  {
    page: physics,
    body: `<p>Intro to the simulation.</p>
<h2 id="setup">Set up</h2><p>Make a world.</p>
<h3 id="fixed-step">Fixed step</h3><p>${LONG_TEXT}</p>`,
    headings: [heading(2, 'setup', 'Set up'), heading(3, 'fixed-step', 'Fixed step')],
  },
  { page: examples, body: '<p>Every example.</p>', headings: [] },
  { page: boxes, body: '<p>Boxes fall on colliders.</p>', headings: [] },
  { page: documentation, body: '<p>The reference for colliders.</p>', headings: [] },
  { page: api, body: '<h3 id="createPhysicsEntity">createPhysicsEntity</h3>', headings: [] },
  { page: versions, body: '<p>The versions.</p>', headings: [] },
  { page: issues, body: '<p>Known problems.</p>', headings: [] },
  {
    page: leak,
    body: '<p>Shadows go dark.</p><h2 id="workaround">Workaround</h2><p>Rebind the cache.</p>',
    headings: [heading(2, 'workaround', 'Workaround')],
  },
];

const API_DOCS = [
  { path: api.path, symbol: 'aekasha/physics', kind: 'entry' },
  {
    path: api.path,
    anchor: 'createPhysicsEntity',
    symbol: 'createPhysicsEntity',
    kind: 'function',
    summary: 'Creates a physics entity.',
  },
];

const ROOT_URL = 'https://hub.example/';

const SCOPES: HubSearchScopeConfig[] = [
  { key: 'hub', label: 'Hub', sections: ['guides/', 'examples/', 'version/'] },
  { key: 'docs', label: 'Documentation', sections: ['documentation/'] },
];
const KEYS = SCOPES.map((scope) => scope.key);

const importBuiltAsync = async <T>({ content }: HubSearchFile) => {
  const url = `data:text/javascript,${encodeURIComponent(String(content))}`;
  return ((await import(/* @vite-ignore */ url)) as { default: T }).default;
};

/** The scopes built as `yarn hub:build` builds them, their files loaded as the browser loads them */
const loadFilesAsync = (pages = PAGES, scopes = SCOPES) =>
  Promise.all(
    buildSearchIndex(home, pages, scopes, API_DOCS, { isGzipMeasured: false }).map(
      async (file) => ({
        payload: await importBuiltAsync<HubSearchPayload>(file.index),
        text: await importBuiltAsync<HubSearchTextPayload>(file.text),
      })
    )
  );

const loadResultsAsync = async ({ isTextLoaded = true } = {}) => {
  const results = createHubSearchResults({ rootUrl: ROOT_URL });
  for (const { payload, text } of await loadFilesAsync()) {
    results.addScope(payload);
    if (isTextLoaded) results.addText(text);
  }
  return results;
};

describe("the Hub's search as the palette's source: a scope tab", () => {
  it('answers an empty query, and a scope not loaded, with nothing', async () => {
    const results = await loadResultsAsync();
    expect(results.searchScope('hub', '  ')).toEqual({ commands: [], total: 0 });
    expect(results.searchScope('more', 'physics')).toEqual({ commands: [], total: 0 });
  });

  it('groups by top-level section (its menu label), crumbs the pages and headings below it', async () => {
    const { commands, total } = (await loadResultsAsync()).searchScope('hub', 'fixed step');
    expect(total).toBeGreaterThan(0);
    const [first] = commands;
    expect(first).toMatchObject({
      id: 'guides/physics/#fixed-step',
      label: 'Fixed step',
      group: 'Guides',
      href: `${ROOT_URL}guides/physics/#fixed-step`,
      // The section is the group: the page, then the heading above
      crumbs: ['Physics', 'Set up'],
    });
    // MiniSearch's matched terms, each once, a letter alone left out
    expect(first.matchTerms).toEqual(expect.arrayContaining(['fixed', 'step']));
  });

  it("a page's own section: its title, no crumb of itself; another section's group", async () => {
    const { commands } = (await loadResultsAsync()).searchScope('hub', 'falling boxes');
    expect(commands[0]).toMatchObject({
      id: 'examples/boxes/#',
      label: 'Falling boxes',
      group: 'Examples',
      href: `${ROOT_URL}examples/boxes/`,
      crumbs: [],
      snippet: 'Boxes fall on colliders.',
    });
  });

  it('an API name and an entry: their kind, their name as the label, the page in the crumbs', async () => {
    const results = await loadResultsAsync();
    expect(results.searchScope('hub', 'createPhysicsEntity').commands).toEqual([]);
    const [name] = results.searchScope('docs', 'createPhysicsEntity').commands;
    expect(name).toMatchObject({
      label: 'createPhysicsEntity',
      kind: 'function',
      group: 'Documentation',
      crumbs: ['aekasha', 'physics'],
      snippet: 'Creates a physics entity.',
      href: `${ROOT_URL}documentation/aekasha/physics/#createPhysicsEntity`,
    });
    const entry = results
      .searchScope('docs', 'aekasha physics')
      .commands.find((c) => c.kind === 'entry');
    expect(entry).toMatchObject({ label: 'aekasha/physics', crumbs: ['aekasha'] });
  });

  it("a nav parent's section is the group, and the page's own folder stays in the crumbs", async () => {
    const results = await loadResultsAsync();
    expect(results.searchScope('hub', 'known problems').commands[0]).toMatchObject({
      id: 'issues/#',
      label: 'Issues',
      group: 'Versions & Issues',
      crumbs: [],
    });
    expect(results.searchScope('hub', 'shadows dark').commands[0]).toMatchObject({
      id: 'issues/light-leak/#',
      group: 'Versions & Issues',
      crumbs: ['Issues'],
    });
    expect(results.searchScope('hub', 'rebind').commands[0]).toMatchObject({
      id: 'issues/light-leak/#workaround',
      label: 'Workaround',
      group: 'Versions & Issues',
      crumbs: ['Issues', 'A light leak'],
    });
  });

  it('cuts a long text to a window around the first match', async () => {
    const results = await loadResultsAsync();
    const step = results
      .searchScope('hub', 'colliders')
      .commands.find((c) => c.label === 'Fixed step');
    expect(step?.snippet.startsWith('… ')).toBe(true);
    expect(step?.snippet.endsWith(' …')).toBe(true);
    expect(step?.snippet).toContain('The colliders are what bodies touch.');
  });

  it('has no snippet for a page section until its text is in, an API summary before it', async () => {
    const results = await loadResultsAsync({ isTextLoaded: false });
    expect(results.hasText('hub')).toBe(false);
    const [boxes] = results.searchScope('hub', 'falling boxes').commands;
    expect(boxes).toMatchObject({ label: 'Falling boxes', snippet: '' });
    const [name] = results.searchScope('docs', 'createPhysicsEntity').commands;
    expect(name.snippet).toBe('Creates a physics entity.');
    const [hub] = await loadFilesAsync();
    results.addText(hub.text);
    expect(results.hasText('hub')).toBe(true);
    expect(results.searchScope('hub', 'falling boxes').commands[0].snippet).toBe(
      'Boxes fall on colliders.'
    );
  });

  it('takes a text that came in before its index', async () => {
    const [hub] = await loadFilesAsync();
    const results = createHubSearchResults({ rootUrl: ROOT_URL });
    results.addText(hub.text);
    expect(results.hasScope('hub')).toBe(false);
    results.addScope(hub.payload);
    expect(results.searchScope('hub', 'falling boxes').commands[0].snippet).toBe(
      'Boxes fall on colliders.'
    );
  });

  it(`keeps the best ${HUB_SEARCH_MAX_RESULTS} and counts them all`, async () => {
    const many = createPage('many/', home, { title: 'Many' });
    const pages: HubSearchPage[] = Array.from({ length: 60 }, (_, i) => ({
      page: createPage(`many/${i}/`, many, { title: `Widget ${i}` }),
      body: '<p>A widget.</p>',
      headings: [],
    }));
    const [{ payload }] = await loadFilesAsync(pages, [
      { key: 'hub', label: 'Hub', sections: ['many/'] },
    ]);
    const results = createHubSearchResults({ rootUrl: ROOT_URL });
    results.addScope(payload);
    const { commands, total } = results.searchScope('hub', 'widget');
    expect(commands).toHaveLength(HUB_SEARCH_MAX_RESULTS);
    expect(total).toBe(60);
    const all = results.searchAll('widget', ['hub']);
    expect(all.commands).toHaveLength(HUB_SEARCH_ALL_MAX_RESULTS);
    expect(all.total).toBe(60);
    expect(all.commands[0].group).toBe(`Hub · ${HUB_SEARCH_ALL_MAX_RESULTS} of 60`);
  });
});

describe("the Hub's search as the palette's source: the All tab (p580 D5)", () => {
  it("groups by scope in the keys' order, each with its count, and counts them all", async () => {
    const results = await loadResultsAsync();
    const { commands, total } = results.searchAll('colliders', KEYS);
    const hub = results.searchScope('hub', 'colliders');
    const docs = results.searchScope('docs', 'colliders');
    expect(total).toBe(hub.total + docs.total);
    expect([...new Set(commands.map((command) => command.group))]).toEqual([
      `Hub · ${hub.total}`,
      `Documentation · ${docs.total}`,
    ]);
    expect(results.searchAll('colliders', ['docs', 'hub']).commands[0].group).toBe(
      `Documentation · ${docs.total}`
    );
  });

  it('leads the crumbs with the section in a scope of several, not in a scope of one', async () => {
    const results = await loadResultsAsync();
    const step = results.searchAll('fixed step', KEYS).commands[0];
    expect(step).toMatchObject({ label: 'Fixed step', crumbs: ['Guides', 'Physics', 'Set up'] });
    const leak = results.searchAll('rebind', KEYS).commands[0];
    expect(leak.crumbs).toEqual(['Versions & Issues', 'Issues', 'A light leak']);
    const name = results
      .searchAll('createPhysicsEntity', KEYS)
      .commands.find((command) => command.kind === 'function');
    expect(name?.crumbs).toEqual(['aekasha', 'physics']);
  });

  it('answers from the scopes loaded so far', async () => {
    const [hub] = await loadFilesAsync();
    const results = createHubSearchResults({ rootUrl: ROOT_URL });
    results.addScope(hub.payload);
    const { commands } = results.searchAll('colliders', KEYS);
    expect(new Set(commands.map((command) => command.group?.split(' ·')[0]))).toEqual(
      new Set(['Hub'])
    );
  });
});

describe('the suggestions', () => {
  it('suggest the closest page titles in the scopes, once each, for a query with no results', async () => {
    const results = await loadResultsAsync();
    // Two letters off: past the search's fuzziness (one in seven), within the titles' (0.4)
    expect(results.searchAll('falxinq', KEYS).commands).toEqual([]);
    expect(results.suggest('falxinq', KEYS)).toEqual([
      { title: 'Falling boxes', href: `${ROOT_URL}examples/boxes/` },
    ]);
    expect(results.suggest('falxinq', ['docs'])).toEqual([]);
    expect(results.suggest('documentatio', ['docs'])).toEqual([
      { title: 'Documentation', href: `${ROOT_URL}documentation/` },
    ]);
  });
});

describe('getSnippet', () => {
  it('keeps a short text whole and starts a long one at its text without a match', () => {
    expect(getSnippet('Short.', ['short'])).toBe('Short.');
    expect(getSnippet(LONG_TEXT, ['nowhere']).startsWith('Words before')).toBe(true);
  });
});
