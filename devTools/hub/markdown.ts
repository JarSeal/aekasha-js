import fs from 'node:fs';
import path from 'node:path';
import MarkdownIt from 'markdown-it';
import type StateBlock from 'markdown-it/lib/rules_block/state_block.mjs';
import type StateCore from 'markdown-it/lib/rules_core/state_core.mjs';
import type Token from 'markdown-it/lib/token.mjs';
import { HUB_OPEN_IN_EDITOR_ROUTE } from './devProtocol';
import type { HubDiagnostics } from './diagnostics';
import type { HubEmbedState } from './embed';
import { hashContent } from './hash';
import type { HubIcons } from './icons';
import type { HubPageTree } from './pages';
import { PAGE_IMAGES_URL_DIR, ROOT, toRepoPath } from './paths';
import { readMarkdownHeadings } from './repoFiles';
import type { HubAppScenes } from './scenes';
import { fillSbpPlaceholder, replaceSbpPlaceholders } from './sbp';
import { SBP_REPORT_FILE, type SbpReportFile } from '../sbp/report';
import type { HubBuildMode, HubHeading, HubPage } from './types';

/**
 * The Hub's Markdown: markdown-it with its plugins:
 * - heading anchors: slugged ids (unique per page, slot ids included), a `#` link, and the
 *   page's heading list (the TOC and the search's `pages`);
 * - directives `::: name args` … `:::`: the callouts `tip`, `note`, `warning` and `danger`,
 *   `dev-only` (content the `public` build leaves out unparsed: `HubDirective.devOnly`),
 *   and the build's (`createHubMarkdown`'s `extraDirectives`). Nest one in another with a
 *   longer marker on the outer one (`::::`);
 * - `hub:` links (`[physics](hub:examples/physics#setup)`), resolved relative to the page and
 *   checked after every page is rendered (`HubMarkdownEnv.links`);
 * - `api:` links (`[loadScene](api:loadScene)`), resolved against the API model as
 *   they're rendered: an unknown or ambiguous name is an error listing the candidates;
 * - `repo:` links (`[notes](repo:devTools/assetPipeline/CLAUDE.md#asset-pipeline)`): a file
 *   from the repo root, checked with its `#heading` (a Markdown file's, GitHub's anchor) or
 *   `#L<line>`; GitHub at the build's commit in `public`, the editor in `dev`;
 * - relative images, copied (PNG and JPEG to WebP) to `_assets/images/pages/<page path>`.
 */

export type HubLinkRef = {
  /** The file and line the link is written in */
  file: string;
  line: number;
  /** The site path it points to ('' the homepage) and its `#hash` without the `#` */
  targetPath: string;
  hash: string;
  /** The link as written, for messages */
  raw: string;
  /**
   * Written inside a `::: dev-only` block (or by a generator for the dev server only): it may
   * point to a dev page from a public one (p802 D2)
   */
  isInDevOnly: boolean;
};

/** A page image the build writes: copied, or converted to WebP at a width */
export type HubImageJob = {
  source: string;
  /** From the site root */
  outPath: string;
  isConverted: boolean;
  /** Converted at this width (never wider than the source), else at the source's */
  width?: number;
};

/**
 * Where an `api:` link's name points: a page of the API docs and its anchor (none: the page's
 * top), or why it can't
 */
export type HubApiLinkResult = { pagePath: string; anchor: string } | { error: string };

/** Resolves an `api:` link's name (`loadScene`, `SceneLoader.loadScene`) */
export type HubApiLinkResolver = (ref: string) => HubApiLinkResult;

/** What every page's render shares in one build */
export type HubRenderContext = {
  mode: HubBuildMode;
  icons: HubIcons;
  /** The API section's, null when the API docs didn't build */
  apiLinks: HubApiLinkResolver | null;
  /** The app's scenes (`scenes.ts`), read on the build's first use */
  getAppScenes: () => HubAppScenes;
  /** The last `yarn sbp` report (p611 D9, `sbp.ts`), read on the build's first use */
  getSbpReport: () => SbpReportFile | null;
  /** The live embeds (p611 D9, `embed.ts`) */
  embeds: HubEmbedState;
  /** The repo's files on GitHub at the build's commit, with a trailing slash (`repo:` links) */
  repoBlobUrl: string;
  /**
   * The page tree, every page's `imageFile` resolved before any page renders (`::: cards`,
   * `cards.ts`); null when there's none
   */
  tree: HubPageTree | null;
};

/** One page's render state, shared by its slots */
export type HubMarkdownEnv = HubRenderContext & {
  page: HubPage;
  /** The `.md` being rendered now */
  file: string;
  /** Added to its headings' levels (a generated section's `# Changelog` is the page's h2) */
  headingOffset: number;
  /** The relative path from the page to the site root (`../../`) */
  root: string;
  diag: HubDiagnostics;
  headings: HubHeading[];
  /** Every id on the page so far (slots and headings) */
  ids: Set<string>;
  links: HubLinkRef[];
  images: HubImageJob[];
  /**
   * The files outside the page it read, which the dev plugin watches: its snippet includes
   * (`<<<`, `code.ts`), and a `::: scene`'s app data and Hub image (`scenes.ts`)
   */
  includes: string[];
};

/**
 * A page's Markdown env: where its diagnostics, headings, ids, links, images and includes collect
 */
export const createMarkdownEnv = (
  page: HubPage,
  root: string,
  diag: HubDiagnostics,
  context: HubRenderContext
): HubMarkdownEnv => ({
  ...context,
  page,
  file: page.file,
  headingOffset: 0,
  root,
  diag,
  headings: [],
  // A heading's slug never takes an id the page's own markup has
  ids: new Set([...page.body.matchAll(/\sid=["']([^"']+)["']/g)].map((match) => match[1])),
  links: [],
  images: [],
  includes: [],
});

/** Adds an image to write, once per output path */
export const addImageJob = (env: HubMarkdownEnv, job: HubImageJob) => {
  if (!env.images.some(({ outPath }) => outPath === job.outPath)) env.images.push(job);
};

// --- Directives ---

/**
 * What a directive's `open` and `close` get: the page's env, the line, the Markdown and the tokens
 */
export type HubDirectiveContext = {
  env: HubMarkdownEnv;
  /** The directive's 1-based line */
  line: number;
  md: MarkdownIt;
  /** The rendered tokens and the directive's own (open or close), to look at its content */
  tokens: Token[];
  idx: number;
};

/** A `::: name args` directive: the HTML around its content */
export type HubDirective = {
  /** The HTML before the directive's content; `args` is the text after its name */
  open: (args: string, ctx: HubDirectiveContext) => string;
  /** The HTML after it */
  close: (args: string, ctx: HubDirectiveContext) => string;
  /**
   * Only in `dev`: in a `public` build its lines are skipped before they're parsed, so nothing in
   * it reaches the page (no HTML, headings, TOC entry, search text or images) and its links aren't
   * checked there (the dev server's page shows their errors)
   */
  devOnly?: boolean;
};

/** The directives by name: a build's (`createHubMarkdown`) */
export type HubDirectives = Record<string, HubDirective>;

const CALLOUT_TITLES: Record<string, string> = {
  tip: 'Tip',
  note: 'Note',
  warning: 'Warning',
  danger: 'Danger',
  // A rule's example pair (the design document, p802 D8)
  do: 'Do',
  dont: 'Don’t',
};

const createCallout = (kind: string, defaultTitle: string): HubDirective => ({
  open: (args, { md, env }) =>
    `<aside class="hubCallout hubCallout_${kind}">\n<p class="hubCalloutTitle">${md.renderInline(args || defaultTitle, env)}</p>\n`,
  close: () => '</aside>\n',
});

/**
 * `::: dev-only [title]` … `:::`: content for the people working on the repo (its test and verify
 * commands), shown by the dev server's Hub only. The title is inline Markdown.
 */
const devOnlyDirective: HubDirective = {
  devOnly: true,
  open: (args, { md, env, line }) =>
    `<aside class="hubDevOnly">\n<p class="hubDevOnlyTitle">${env.icons.render('wrench', env.file, line)}<span>${md.renderInline(args || 'Working on the repo', env)}</span><span class="hubDevOnlyBadge">Local only</span></p>\n`,
  close: () => '</aside>\n',
};

/** The Markdown's own directives: the callouts and `dev-only` */
const BUILT_IN_DIRECTIVES: HubDirectives = {
  ...Object.fromEntries(
    Object.entries(CALLOUT_TITLES).map(([kind, title]) => [kind, createCallout(kind, title)])
  ),
  'dev-only': devOnlyDirective,
};

const MARKER = 0x3a; // ':'
const MIN_MARKERS = 3;

/** `::: name args` … `:::`: the content is parsed as blocks; the closing marker is as long or longer */
const createDirectiveRule =
  (directives: Map<string, HubDirective>) =>
  (state: StateBlock, startLine: number, endLine: number, silent: boolean) => {
    let pos = state.bMarks[startLine] + state.tShift[startLine];
    const max = state.eMarks[startLine];
    if (state.src.charCodeAt(pos) !== MARKER) return false;
    const markerStart = pos;
    while (pos < max && state.src.charCodeAt(pos) === MARKER) pos++;
    const markerCount = pos - markerStart;
    if (markerCount < MIN_MARKERS) return false;
    const info = state.src.slice(pos, max).trim();
    const nameMatch = /^([\w-]+)\s*(.*)$/.exec(info);
    if (!nameMatch) return false; // A bare marker closes a directive; it opens none
    if (silent) return true;

    let nextLine = startLine;
    let isClosed = false;
    while (++nextLine < endLine) {
      const start = state.bMarks[nextLine] + state.tShift[nextLine];
      const end = state.eMarks[nextLine];
      if (state.sCount[nextLine] < state.blkIndent && start < end) break; // Its list item ended
      if (state.sCount[nextLine] - state.blkIndent >= 4) continue; // Indented code
      let p = start;
      while (p < end && state.src.charCodeAt(p) === MARKER) p++;
      if (p - start >= markerCount && state.src.slice(p, end).trim() === '') {
        isClosed = true;
        break;
      }
    }

    const [, name, args] = nameMatch;
    const env = state.env as HubMarkdownEnv;
    if (!isClosed) {
      env.diag.error(env.file, startLine + 1, `":::${name}" has no closing ":::"`);
    }
    if (!directives.has(name)) {
      env.diag.error(
        env.file,
        startLine + 1,
        `Unknown directive "${name}" (known: ${[...directives.keys()].join(', ')})`
      );
    }

    if (directives.get(name)?.devOnly && env.mode !== 'dev') {
      state.line = nextLine + (isClosed ? 1 : 0);
      return true;
    }

    const oldParent = state.parentType;
    const oldLineMax = state.lineMax;
    state.parentType = 'container' as typeof state.parentType;
    state.lineMax = nextLine;

    const open = state.push('hub_directive_open', 'div', 1);
    open.block = true;
    open.info = name;
    open.meta = { args };
    open.map = [startLine, nextLine];
    // linksRule counts the dev-only blocks a link is in (p802 D2)
    open.meta.isDevOnly = !!directives.get(name)?.devOnly;
    state.md.block.tokenize(state, startLine + 1, nextLine);
    const close = state.push('hub_directive_close', 'div', -1);
    close.block = true;
    close.info = name;
    close.meta = { args, isDevOnly: open.meta.isDevOnly };

    state.parentType = oldParent;
    state.lineMax = oldLineMax;
    state.line = nextLine + (isClosed ? 1 : 0);
    return true;
  };

// --- Headings ---

/** `Physics & joints` → `physics-joints` */
export const slugify = (text: string) =>
  text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'section';

/** `base`, or `base-2`, … when the page has it: reserves the id on the page */
export const uniqueId = (env: HubMarkdownEnv, base: string) => {
  let id = base;
  for (let n = 2; env.ids.has(id); n++) id = `${base}-${n}`;
  env.ids.add(id);
  return id;
};

const inlineText = (token: Token) =>
  (token.children ?? [])
    .filter((child) => child.type === 'text' || child.type === 'code_inline')
    .map((child) => child.content)
    .join('');

const headingsRule = (state: StateCore) => {
  const env = state.env as HubMarkdownEnv;
  const { tokens } = state;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.type !== 'heading_open') continue;
    const inline = tokens[i + 1];
    const level = Math.min(6, Number(token.tag.slice(1)) + env.headingOffset);
    token.tag = `h${level}`;
    tokens[i + 2].tag = token.tag; // Its heading_close
    const text = inlineText(inline).trim();
    const id = uniqueId(env, token.attrGet('id') || slugify(text));
    token.attrSet('id', id);
    env.headings.push({ level, id, text });
    const anchor = new state.Token('html_inline', '', 0);
    anchor.content = ` <a class="hubAnchor" href="#${id}" aria-label="Link to this section">#</a>`;
    inline.children?.push(anchor);
  }
};

// --- Links and images ---

const HUB_LINK_PREFIX = 'hub:';

/** `hub:examples/physics#setup` → its site path and hash */
const parseHubLink = (href: string) => {
  const [target, hash = ''] = href.slice(HUB_LINK_PREFIX.length).split('#');
  const clean = target.replace(/^\/+|\/+$/g, '');
  return { targetPath: clean ? `${clean}/` : '', hash };
};

/**
 * Resolves a `hub:` href and records it for the link check (`checkLinks`)
 * @param isInDevOnly the link is in a `::: dev-only` block, or a generator writes it in `dev`
 * only: it may point to a dev page from a public one
 */
export const resolveHubLink = (
  href: string,
  env: HubMarkdownEnv,
  file: string,
  line: number,
  isInDevOnly = false
) => {
  const { targetPath, hash } = parseHubLink(href);
  env.links.push({ file, line, targetPath, hash, raw: href, isInDevOnly });
  return `${targetPath ? env.root + targetPath : env.root}${hash ? `#${hash}` : ''}`;
};

const isHubLink = (href: string) => href.startsWith(HUB_LINK_PREFIX);

/** `decodeURI`, or null for a malformed escape (a stray `%`), which threw out of the whole build */
const tryDecodeURI = (text: string) => {
  try {
    return decodeURI(text);
  } catch {
    return null;
  }
};

const reportBadEscape = (env: HubMarkdownEnv, file: string, line: number, url: string) =>
  env.diag.error(file, line, `${url}: a "%" not followed by two hex digits (write %25 for a "%")`);

const API_LINK_PREFIX = 'api:';

/** Whether an href is an `api:` link */
export const isApiLink = (href: string) => href.startsWith(API_LINK_PREFIX);

/**
 * Resolves an `api:` href to the symbol's page and anchor; an unknown or ambiguous name is an
 * error (with its candidates), and the link points nowhere (`#`)
 */
export const resolveApiLink = (href: string, env: HubMarkdownEnv, file: string, line: number) => {
  const decoded = tryDecodeURI(href.slice(API_LINK_PREFIX.length));
  if (decoded === null) {
    reportBadEscape(env, file, line, href);
    return '#';
  }
  const ref = decoded.trim();
  if (!env.apiLinks) {
    env.diag.warn(file, undefined, `api: links are unchecked here: the API docs didn't build`);
    return '#';
  }
  const result = env.apiLinks(ref);
  if ('error' in result) {
    env.diag.error(file, line, result.error);
    return '#';
  }
  return `${env.root}${result.pagePath}${result.anchor ? `#${result.anchor}` : ''}`;
};

const REPO_LINK_PREFIX = 'repo:';

const isRepoLink = (href: string) => href.startsWith(REPO_LINK_PREFIX);

/**
 * A dev page's editor link (`data-hub-open-in-editor`), for an absolute `file`: the Hub's dev
 * client posts its file and line to the dev files' `open` route (`readOpenInEditorHref`), and a
 * modified click follows it to Vite's `/__open-in-editor`, which the dev files plugin answers. The
 * path is repo-relative, so a page holds no path of the machine that built it.
 */
export const openInEditorHref = (file: string, line: number) =>
  `${HUB_OPEN_IN_EDITOR_ROUTE}?file=${encodeURIComponent(`${toRepoPath(file)}:${line}`)}`;

/**
 * Resolves a `repo:` href: GitHub at the build's commit (`public`), or the editor at the
 * heading's line (`dev`). A missing file, heading or line is an error, and the link points
 * nowhere (`#`).
 * @returns the href, and whether it opens the editor
 */
export const resolveRepoLink = (href: string, env: HubMarkdownEnv, file: string, line: number) => {
  const decoded = tryDecodeURI(href.slice(REPO_LINK_PREFIX.length));
  if (decoded === null) {
    reportBadEscape(env, file, line, href);
    return { href: '#', isEditor: false };
  }
  const [target, hash = ''] = decoded.split('#');
  const source = path.resolve(ROOT, target.replace(/^\/+/, ''));
  if (
    !source.startsWith(ROOT + path.sep) ||
    !fs.statSync(source, { throwIfNoEntry: false })?.isFile()
  ) {
    env.diag.error(file, line, `Dead link ${href}: no such file from the repo root`);
    return { href: '#', isEditor: false };
  }
  env.includes.push(source);
  let targetLine = 1;
  const lineMatch = /^L(\d+)$/.exec(hash);
  if (lineMatch) {
    targetLine = Number(lineMatch[1]);
    const lineCount = fs.readFileSync(source, 'utf-8').split('\n').length;
    if (targetLine < 1 || targetLine > lineCount) {
      env.diag.error(file, line, `Dead link ${href}: ${toRepoPath(source)} has ${lineCount} lines`);
    }
  } else if (hash) {
    if (!/\.md$/i.test(source)) {
      env.diag.error(file, line, `${href}: only a Markdown file has #headings (use #L<line>)`);
    } else {
      const headings = readMarkdownHeadings(fs.readFileSync(source, 'utf-8'));
      const heading = headings.find(({ slug }) => slug === hash);
      if (heading) targetLine = heading.line;
      else {
        env.diag.error(
          file,
          line,
          `Dead link ${href}: no heading #${hash} in ${toRepoPath(source)} (it has ${headings.map(({ slug }) => `#${slug}`).join(', ')})`
        );
      }
    }
  }
  if (env.mode === 'dev') return { href: openInEditorHref(source, targetLine), isEditor: true };
  return {
    href: `${env.repoBlobUrl}${encodeURI(toRepoPath(source))}${hash ? `#${hash}` : ''}`,
    isEditor: false,
  };
};

const isRelativeUrl = (url: string) => !!url && !/^([a-z][\w+.-]*:|\/|#)/i.test(url);

const CONVERTED_IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg'];

const resolveImage = (src: string, env: HubMarkdownEnv, line: number) => {
  const [file] = src.split(/[?#]/);
  const decoded = tryDecodeURI(file);
  if (decoded === null) {
    reportBadEscape(env, env.file, line, src);
    return src;
  }
  const source = path.resolve(path.dirname(env.file), decoded);
  if (!fs.existsSync(source)) {
    env.diag.error(env.file, line, `Image not found: ${src}`);
    return src;
  }
  const relative = path.relative(env.page.dir, source).split(path.sep).join('/');
  if (relative.startsWith('../')) {
    env.diag.error(env.file, line, `Image outside its page's folder: ${src}`);
    return src;
  }
  const ext = path.extname(relative).toLowerCase();
  const isConverted = CONVERTED_IMAGE_EXTENSIONS.includes(ext);
  const outRelative = isConverted ? `${relative.slice(0, -ext.length)}.webp` : relative;
  const outPath = `${PAGE_IMAGES_URL_DIR}${env.page.path}${outRelative}`;
  addImageJob(env, { source, outPath, isConverted });
  return `${env.root}${outPath}?v=${hashContent(fs.readFileSync(source))}`;
};

const linksRule = (state: StateCore) => {
  const env = state.env as HubMarkdownEnv;
  /** The `::: dev-only` blocks around the token (p802 D2) */
  let devOnlyDepth = 0;
  for (const block of state.tokens) {
    if (block.meta?.isDevOnly) {
      if (block.type === 'hub_directive_open') devOnlyDepth++;
      else if (block.type === 'hub_directive_close') devOnlyDepth--;
    }
    if (block.type !== 'inline' || !block.children) continue;
    const line = (block.map?.[0] ?? 0) + 1;
    for (const token of block.children) {
      if (token.type === 'link_open') {
        const href = token.attrGet('href') ?? '';
        if (isHubLink(href)) {
          token.attrSet('href', resolveHubLink(href, env, env.file, line, devOnlyDepth > 0));
        } else if (isApiLink(href))
          token.attrSet('href', resolveApiLink(href, env, env.file, line));
        else if (isRepoLink(href)) {
          const repo = resolveRepoLink(href, env, env.file, line);
          token.attrSet('href', repo.href);
          if (repo.isEditor) token.attrSet('data-hub-open-in-editor', '');
          else token.attrSet('rel', 'noopener');
        }
      } else if (token.type === 'image') {
        const src = token.attrGet('src') ?? '';
        if (!isRelativeUrl(src)) continue;
        token.attrSet('src', resolveImage(src, env, line));
        token.attrSet('loading', 'lazy');
        token.attrSet('decoding', 'async');
      }
    }
  }
};

// --- The instance ---

/**
 * The Hub's markdown-it: its link, heading and image rules, and its directives (the callouts and
 * `dev-only`, plus `directives`: the build's, each a named export of its module, so nothing
 * registers at load)
 */
export const createHubMarkdown = (extraDirectives: HubDirectives = {}) => {
  const directives = new Map(Object.entries({ ...BUILT_IN_DIRECTIVES, ...extraDirectives }));
  const md = new MarkdownIt({ html: true, linkify: true, typographer: false });
  // Only a URL with its scheme is linked: a fuzzy link made a domain of a file name (`CLAUDE.md`,
  // `blenderMcp.sh`: two-letter TLDs), and http://CLAUDE.md is a real site
  md.linkify.set({ fuzzyLink: false });
  // markdown-it drops `hub:`, `api:` and `repo:` hrefs as unknown schemes; linksRule resolves them
  const defaultValidateLink = md.validateLink.bind(md);
  md.validateLink = (url) =>
    isHubLink(url) || isApiLink(url) || isRepoLink(url) || defaultValidateLink(url);

  md.block.ruler.before('fence', 'hub_directive', createDirectiveRule(directives), {
    alt: ['paragraph', 'reference', 'blockquote', 'list'],
  });
  md.core.ruler.push('hub_headings', headingsRule);
  md.core.ruler.push('hub_links', linksRule);

  const directiveContext = (
    tokens: Token[],
    idx: number,
    env: HubMarkdownEnv
  ): HubDirectiveContext => ({
    env,
    line: (tokens[idx].map?.[0] ?? 0) + 1,
    md,
    tokens,
    idx,
  });
  md.renderer.rules['hub_directive_open'] = (tokens, idx, _opts, env: HubMarkdownEnv) => {
    const token = tokens[idx];
    return (
      directives.get(token.info)?.open(token.meta.args, directiveContext(tokens, idx, env)) ??
      '<div>\n'
    );
  };
  md.renderer.rules['hub_directive_close'] = (tokens, idx, _opts, env: HubMarkdownEnv) => {
    const token = tokens[idx];
    return (
      directives.get(token.info)?.close(token.meta.args, directiveContext(tokens, idx, env)) ??
      '</div>\n'
    );
  };
  // Tables scroll on their own instead of the page
  md.renderer.rules['table_open'] = () => '<div class="hubTable">\n<table>\n';
  md.renderer.rules['table_close'] = () => '</table>\n</div>\n';

  return md;
};

/**
 * Renders Markdown into the page's env: `file` is where it's from (its diagnostics, relative
 * images), and `headingOffset` shifts its headings for this text only
 */
export const renderMarkdownText = (
  md: MarkdownIt,
  text: string,
  file: string,
  env: HubMarkdownEnv,
  headingOffset = 0
) => {
  env.file = file;
  env.headingOffset = headingOffset;
  try {
    return md.render(text, env);
  } finally {
    env.headingOffset = 0;
  }
};

/**
 * `{{sbp:…}}` in a slot's Markdown (p611 D9), filled before it's parsed (code blocks too; an
 * escaped `\{{sbp:…}}` is written out as it is); a line's text changes, never the line count
 */
const fillSbpPlaceholders = (text: string, file: string, env: HubMarkdownEnv) =>
  text
    .split('\n')
    .map((lineText, i) =>
      replaceSbpPlaceholders(lineText, (ref) => {
        env.includes.push(SBP_REPORT_FILE);
        return fillSbpPlaceholder(ref, {
          mode: env.mode,
          report: env.getSbpReport(),
          diag: env.diag,
          file,
          line: i + 1,
        });
      })
    )
    .join('\n');

/** Renders one slot's Markdown into the page's env */
export const renderMarkdown = (md: MarkdownIt, file: string, env: HubMarkdownEnv) =>
  renderMarkdownText(md, fillSbpPlaceholders(fs.readFileSync(file, 'utf-8'), file, env), file, env);
