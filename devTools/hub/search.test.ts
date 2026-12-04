import MiniSearch from 'minisearch';
import { describe, expect, it } from 'vitest';
import { HubDiagnostics } from './diagnostics';
import {
  buildSearchIndex,
  checkSearchIndexSize,
  checkSearchScopes,
  splitSections,
  type HubSearchFile,
  type HubSearchPage,
} from './search';
import {
  apiSearchName,
  createHubSearchReader,
  HUB_SEARCH_OPTIONS,
  type HubSearchIndexedDoc,
  type HubSearchPayload,
  type HubSearchStored,
  type HubSearchTextPayload,
} from './searchProtocol';
import type { HubHeading, HubPage, HubSearchScopeConfig } from './types';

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

const home = createPage('', null);
const guides = createPage('guides/', home, { title: 'Guides', tags: ['howto'] });
const physics = createPage('guides/physics/', guides, {
  title: 'Physics guide',
  description: 'Bodies and colliders.',
});
const documentation = createPage('documentation/', home, { title: 'Documentation' });
const api = createPage('documentation/aekasha/physics/', documentation, { isSearchable: false });

const heading = (level: number, id: string, text: string): HubHeading => ({ level, id, text });

const PAGES: HubSearchPage[] = [
  { page: home, body: '<h2 id="hero">Hero</h2><p>Not indexed</p>', headings: [] },
  { page: guides, body: '<p>Every guide.</p>', headings: [] },
  {
    page: physics,
    body: `<p>Intro to the simulation.</p>
<h2 id="setup">Set up <a class="hubAnchor" href="#setup">#</a></h2><p>It's a "quoted" \\ path.</p>
<h3 id="fixed-step">Fixed step</h3><pre><code><span class="line">stepPhysics(world)</span></code></pre>
<h2 id="markup-only">From the markup</h2><p>A heading the TOC doesn't list.</p>`,
    headings: [heading(2, 'setup', 'Set up'), heading(3, 'fixed-step', 'Fixed step')],
  },
  { page: documentation, body: '<p>The reference.</p>', headings: [] },
  { page: api, body: '<h3 id="createPhysicsEntity">createPhysicsEntity</h3>', headings: [] },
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

const SCOPES: HubSearchScopeConfig[] = [
  { key: 'hub', label: 'Hub', sections: ['guides/'] },
  { key: 'docs', label: 'Documentation', sections: ['documentation/'] },
];

/** A built file loaded as the browser does: an ES module whose default export is the payload */
const importBuiltAsync = async <T>({ content }: HubSearchFile) => {
  const url = `data:text/javascript,${encodeURIComponent(String(content))}`;
  return ((await import(/* @vite-ignore */ url)) as { default: T }).default;
};

const loadBuiltScopesAsync = async (files = buildSearchIndex(home, PAGES, SCOPES, API_DOCS)) =>
  Promise.all(
    files.map(async (file) => ({
      file,
      payload: await importBuiltAsync<HubSearchPayload>(file.index),
      text: await importBuiltAsync<HubSearchTextPayload>(file.text),
    }))
  );

const searchAsync = async (query: string) => {
  const found: HubSearchStored[] = [];
  for (const { payload, text } of await loadBuiltScopesAsync()) {
    const index = MiniSearch.loadJS<HubSearchIndexedDoc>(payload.index, HUB_SEARCH_OPTIONS);
    const read = createHubSearchReader(payload, () => text.text);
    found.push(
      ...index.search(query).map((result) => read(result as unknown as HubSearchIndexedDoc))
    );
  }
  return found;
};

describe('the search scopes (p580)', () => {
  it("write each scope's index and text files, in the config's order", () => {
    const files = buildSearchIndex(home, PAGES, SCOPES, API_DOCS);
    expect(files.map(({ scope, index, text }) => [scope, index.outPath, text.outPath])).toEqual([
      ['hub', '_assets/hub-search-hub.js', '_assets/hub-search-hub-text.js'],
      ['docs', '_assets/hub-search-docs.js', '_assets/hub-search-docs-text.js'],
    ]);
    // The guides' 1 section and the physics guide's 4; the documentation page's 1, + 2 API docs
    expect(files.map(({ docCount, pageDocCount }) => [docCount, pageDocCount])).toEqual([
      [5, 5],
      [3, 1],
    ]);
    expect(files.every(({ index, text }) => index.gzipBytes! > 0 && text.gzipBytes! > 0)).toBe(
      true
    );
  });

  it('hold their own path table, and the menu and pages trimmed to their sections', async () => {
    const [hub, docs] = await loadBuiltScopesAsync();
    expect(hub.payload).toMatchObject({ scope: 'hub', label: 'Hub' });
    expect(hub.payload.paths).toEqual(['guides/', 'guides/physics/']);
    expect(hub.payload.nav[0].children.map((item) => item.path)).toEqual(['guides/']);
    expect(hub.payload.pages.map((page) => [page.path, page.section])).toEqual([
      ['guides/', 'guides/'],
      ['guides/physics/', 'guides/'],
    ]);
    // An API name's page is unsearchable: its documents go by its section
    expect(docs.payload.paths).toEqual(['documentation/', api.path]);
    expect(docs.payload.nav[0].children.map((item) => item.path)).toEqual(['documentation/']);
    expect(docs.payload.pages.map((page) => page.path)).toEqual(['documentation/']);
  });

  it('store no path, no anchor, no text and only the headings the pages cannot give', async () => {
    const [hub] = await loadBuiltScopesAsync();
    const stored = Object.values(hub.payload.index.storedFields) as Record<string, unknown>[];
    expect(stored.some((fields) => 'path' in fields || 'anchor' in fields)).toBe(false);
    expect(stored.some((fields) => 'text' in fields)).toBe(false);
    expect(stored.filter((fields) => 'storedHeading' in fields)).toEqual([
      { storedHeading: 'From the markup' },
    ]);
  });

  it("keep the sections' text by id in the text file", async () => {
    const [hub, docs] = await loadBuiltScopesAsync();
    expect(hub.text).toEqual({
      scope: 'hub',
      text: {
        '0#': 'Every guide.',
        '1#': 'Bodies and colliders. Intro to the simulation.',
        '1#setup': 'It\'s a "quoted" \\ path.',
        '1#markup-only': "A heading the TOC doesn't list.",
      },
    });
    expect(docs.text.text).toEqual({ '0#': 'The reference.' });
  });

  it('leave out a document in no scope', () => {
    const [hub] = buildSearchIndex(home, PAGES, [SCOPES[0]], API_DOCS);
    expect(hub.docCount).toBe(5);
  });
});

describe('checkSearchScopes', () => {
  const check = (scopes: HubSearchScopeConfig[]) => {
    const diag = new HubDiagnostics();
    checkSearchScopes(
      PAGES.map(({ page }) => page),
      scopes,
      diag
    );
    return diag.errors.map((error) => error.message);
  };

  it('passes every searchable page but the homepage in one scope', () => {
    expect(check(SCOPES)).toEqual([]);
  });

  it('errs on a page in no scope, or in two', () => {
    expect(check([SCOPES[0]])).toEqual([
      expect.stringContaining('section "documentation/" is in no search scope'),
    ]);
    // Once for the section, not for each of its two pages
    const twice = [...SCOPES, { key: 'more', label: 'More', sections: ['guides/'] }];
    expect(check(twice)).toEqual([
      expect.stringContaining('"guides/" is in the search scopes "hub" and "more"'),
    ]);
  });

  it('errs on a key that is no file name part, and on a key twice', () => {
    expect(
      check([
        { key: 'Hub Pages', label: 'Hub', sections: ['guides/'] },
        { key: 'docs', label: 'Documentation', sections: ['documentation/'] },
        { key: 'docs', label: 'Again', sections: [] },
      ])
    ).toEqual([
      expect.stringContaining('"Hub Pages" isn\'t a-z'),
      expect.stringContaining('Two search scopes have the key "docs"'),
    ]);
  });
});

describe('checkSearchIndexSize', () => {
  it('warns per file over its mark, and not when unmeasured', () => {
    const [hub, docs] = buildSearchIndex(home, PAGES, SCOPES, API_DOCS);
    const diag = new HubDiagnostics();
    const big = { ...hub, index: { ...hub.index, gzipBytes: 10 * 1024 * 1024 } };
    const unmeasured = { ...docs, text: { ...docs.text, gzipBytes: null } };
    checkSearchIndexSize([big, unmeasured], diag);
    expect(diag.warnings.map((warning) => warning.message)).toEqual([
      expect.stringContaining('_assets/hub-search-hub.js is 10.00 MiB gzipped'),
    ]);
  });
});

describe('the dev rebuilds (D16)', () => {
  it("reuse a scope's files for the same documents, and rebuild only the changed scope's", () => {
    const first = buildSearchIndex(home, PAGES, SCOPES, API_DOCS);
    const again = buildSearchIndex(home, PAGES, SCOPES, API_DOCS);
    expect(again.map((scope) => scope.index.content)).toEqual(
      first.map((scope) => scope.index.content)
    );
    const edited = PAGES.map((entry) =>
      entry.page === guides ? { ...entry, body: '<p>Every guide, edited.</p>' } : entry
    );
    const [hub, docs] = buildSearchIndex(home, edited, SCOPES, API_DOCS);
    expect(hub.index.hash).not.toBe(first[0].index.hash);
    expect(String(hub.text.content)).toContain('Every guide, edited.');
    expect(docs.index.hash).toBe(first[1].index.hash);
    expect(docs.text.hash).toBe(first[1].text.hash);
  });

  it('skip the gzip measurement when not asked', () => {
    const files = buildSearchIndex(home, PAGES, SCOPES, API_DOCS, { isGzipMeasured: false });
    expect(files.flatMap(({ index, text }) => [index.gzipBytes, text.gzipBytes])).toEqual([
      null,
      null,
      null,
      null,
    ]);
  });
});

describe('a search round trip', () => {
  it('finds a page section by its title, its text from the text file', async () => {
    const [first] = await searchAsync('physics guide');
    expect(first).toEqual({
      path: 'guides/physics/',
      text: 'Bodies and colliders. Intro to the simulation.',
    });
  });

  it('finds a heading, reading its text from the page', async () => {
    const [first] = await searchAsync('set up');
    expect(first).toEqual({
      path: 'guides/physics/',
      anchor: 'setup',
      heading: 'Set up',
      text: 'It\'s a "quoted" \\ path.',
    });
  });

  it('finds a section by its text, which the index file does not store', async () => {
    const results = await searchAsync('quoted');
    expect(results.map((result) => result.anchor)).toEqual(['setup']);
  });

  it('decodes a result without its text until the text file is in', async () => {
    const [{ payload }] = await loadBuiltScopesAsync();
    const index = MiniSearch.loadJS<HubSearchIndexedDoc>(payload.index, HUB_SEARCH_OPTIONS);
    const read = createHubSearchReader(payload);
    const [first] = index.search('set up');
    expect(read(first as unknown as HubSearchIndexedDoc)).toEqual({
      path: 'guides/physics/',
      anchor: 'setup',
      heading: 'Set up',
    });
  });

  it('finds a code identifier by a camelCase part', async () => {
    const results = await searchAsync('step');
    expect(results.map((result) => result.anchor)).toContain('fixed-step');
  });

  it('finds a heading the TOC does not list, from its stored text', async () => {
    const [first] = await searchAsync('markup');
    expect(first).toMatchObject({ anchor: 'markup-only', heading: 'From the markup' });
  });

  it('finds an API name and an entry, named as the dialog shows them', async () => {
    const [name] = await searchAsync('createPhysicsEntity');
    expect(name).toEqual({
      path: api.path,
      anchor: 'createPhysicsEntity',
      kind: 'function',
      summary: 'Creates a physics entity.',
    });
    expect(apiSearchName(name)).toBe('createPhysicsEntity');
    const entry = (await searchAsync('aekasha physics')).find((result) => result.kind === 'entry');
    expect(entry && apiSearchName(entry)).toBe('aekasha/physics');
  });

  it("doesn't index the homepage or a page that leaves itself out", async () => {
    expect(await searchAsync('hero')).toEqual([]);
  });
});

describe('splitSections', () => {
  it('splits at headings with an id, skipping anchors and buttons, keeping code identifiers', () => {
    const sections = splitSections(
      '<h1>Title</h1><p>Lead <button>Copy</button>text</p><h2 id="a">A <a class="hubAnchor">#</a></h2><ul><li>one</li><li>two</li></ul><pre><span class="line">const value = loadScene(id)</span></pre>'
    );
    expect(sections).toEqual([
      { anchor: '', heading: '', text: 'Lead text', code: '' },
      { anchor: 'a', heading: 'A', text: 'one two', code: 'value loadScene' },
    ]);
  });
});
