import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readOpenInEditorHref } from './devProtocol';
import { HubDiagnostics } from './diagnostics';
import {
  createHubMarkdown,
  createMarkdownEnv,
  openInEditorHref,
  resolveRepoLink,
  type HubMarkdownEnv,
  type HubRenderContext,
} from './markdown';
import { ROOT } from './paths';
import type { HubPage } from './types';

// p841 D8: a dev page's editor links hold repo-relative paths, which the dev client reads back and
// posts to the dev files' `open` route

describe('openInEditorHref', () => {
  it('is repo-relative, with the line', () => {
    expect(openInEditorHref(path.join(ROOT, 'src', 'CONFIG.ts'), 12)).toBe(
      '/__open-in-editor?file=src%2FCONFIG.ts%3A12'
    );
  });

  it('holds no absolute path of the machine', () => {
    expect(decodeURIComponent(openInEditorHref(path.join(ROOT, 'readme.md'), 1))).not.toContain(
      ROOT
    );
  });

  it('is what a `repo:` link in a dev page points to', () => {
    const env = {
      diag: new HubDiagnostics(),
      mode: 'dev',
      includes: [],
    } as unknown as HubMarkdownEnv;
    expect(resolveRepoLink('repo:package.json#L2', env, 'p.md', 1)).toEqual({
      href: '/__open-in-editor?file=package.json%3A2',
      isEditor: true,
    });
  });
});

describe('readOpenInEditorHref', () => {
  it.each([
    ['src/CONFIG.ts', 12],
    ['docs/plans/a b#c&d.md', 3],
    ['hub/pages/x:y.md', 7],
  ])('reads back %s at %i', (file, line) => {
    expect(readOpenInEditorHref(openInEditorHref(path.join(ROOT, file), line))).toEqual({
      path: file,
      line,
    });
  });

  it('reads a file without a line', () => {
    expect(readOpenInEditorHref('/__open-in-editor?file=readme.md')).toEqual({ path: 'readme.md' });
  });

  it.each([
    ['another route', '/hub/features/'],
    ['no file', '/__open-in-editor'],
    ['an empty file', '/__open-in-editor?file='],
    ['a path under the route', '/x/__open-in-editor?file=readme.md'],
  ])('is null for %s', (_name, href) => {
    expect(readOpenInEditorHref(href)).toBeNull();
  });
});

// A file name in the text was a fuzzy link to a domain: `CLAUDE.md` linked http://CLAUDE.md, which
// redirects to Claude Code's docs
describe('linkify', () => {
  const render = (markdown: string) => {
    const page = { file: 'guide.md', body: '' } as HubPage;
    const env = createMarkdownEnv(page, '../', new HubDiagnostics(), {
      mode: 'public',
    } as unknown as HubRenderContext);
    return createHubMarkdown().render(markdown, env);
  };

  it.each(['CLAUDE.md', 'blenderMcp.sh', 'verifyBlender.py', 'polyhaven.com', 'www.example.com'])(
    "doesn't link %s",
    (text) => {
      expect(render(`See ${text} first.`)).not.toContain('<a');
    }
  );

  it('links a URL with its scheme', () => {
    expect(render('See https://polyhaven.com first.')).toContain(
      '<a href="https://polyhaven.com">'
    );
  });
});
