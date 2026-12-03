import { describe, expect, it } from 'vitest';
import { HubDiagnostics } from './diagnostics';
import { createHubMarkdown, createMarkdownEnv, type HubRenderContext } from './markdown';
import type { HubPage } from './types';
import { BROWSER_BEHAVIORS } from '../../src/_engine/kernel/input/BrowserBehaviors';
import {
  BROWSER_BEHAVIOR_GROUP_TITLES,
  BROWSER_BEHAVIOR_MATRIX_RUNS,
} from '../../src/_engine/kernel/input/debug/_dbg__BrowserBehaviorNotes';
import { createBrowserBehaviorsSection } from './generated/browserBehaviors';

// p770 D1: the Input page's table is the catalogue's and the notes', every behaviour on the page

const renderSlot = () => {
  const diag = new HubDiagnostics();
  const section = createBrowserBehaviorsSection();
  const page = { file: 'index.html', body: '' } as HubPage;
  const env = createMarkdownEnv(page, '../../', diag, {
    mode: 'dev',
    icons: { render: () => '' },
  } as unknown as HubRenderContext);
  const md = createHubMarkdown();
  const html = Object.values(section.slots)
    .map((slot) => slot(md, env))
    .join('\n');
  return { html, diag };
};

describe('the browser behaviours table (p770 D1)', () => {
  const { html, diag } = renderSlot();

  it('renders without a diagnostic', () => {
    expect([...diag.errors, ...diag.warnings]).toEqual([]);
  });

  it('lists every behaviour by its id', () => {
    const ids = Object.keys(BROWSER_BEHAVIORS);
    expect(ids.filter((id) => !html.includes(`<code>${id}</code>`))).toEqual([]);
  });

  it('has a heading per group and names every run of the matrix', () => {
    for (const title of Object.values(BROWSER_BEHAVIOR_GROUP_TITLES)) {
      expect(html).toMatch(new RegExp(`<h4 id="[\\w-]+">${title} <a`));
    }
    for (const run of BROWSER_BEHAVIOR_MATRIX_RUNS) {
      expect(html).toContain(run.version);
      expect(html).toContain(run.date);
    }
  });

  it("shows a browser's value per platform where it differs", () => {
    // Alt+F4: a page prevents it on Windows, Linux's is the expectation
    const row = html.match(/<code>ALT_F4<\/code><\/td>[\s\S]*?<\/tr>/)?.[0];
    expect(row).toContain('<td>Yes (Windows); No (Linux)</td>');
  });
});
