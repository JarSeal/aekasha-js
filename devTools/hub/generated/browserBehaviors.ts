import path from 'node:path';
import type MarkdownIt from 'markdown-it';
import {
  BROWSER_BEHAVIORS,
  getBrowserBehaviorBlockable,
  isBrowserBehaviorOnPlatform,
  type BrowserBehaviorBlockable,
  type BrowserBehaviorId,
  type BrowserChord,
  type BrowserFamily,
  type BrowserPlatform,
} from '../../../src/_engine/kernel/input/BrowserBehaviors';
import {
  BROWSER_BEHAVIOR_GROUP_TITLES,
  BROWSER_BEHAVIOR_MATRIX_RUNS,
  BROWSER_BEHAVIOR_NOTES,
  type BrowserBehaviorGroup,
} from '../../../src/_engine/kernel/input/debug/_dbg__BrowserBehaviorNotes';
import { SRC_DIR } from '../../paths';
import { renderMarkdownText, type HubMarkdownEnv } from '../markdown';
import type { HubGeneratedSection } from './section';

/**
 * The browser behaviours' table on the Input page (p770 D1, D7): the engine's catalogue
 * (`BrowserBehaviors.ts`) with its descriptions and the manual matrix's runs (the debug notes
 * module, `_dbg__BrowserBehaviorNotes.ts`), never written by hand, so the page shows what the
 * engine prevents and what each browser lets a page prevent. Both are imported, not read as text:
 * they're Vite config dependencies then (as `devTools/hub/*`), so an edit restarts the dev server.
 */

export const BROWSER_BEHAVIORS_SECTION_PATH = 'features/input/';

const SLOT = 'generated-browser-behaviors';

const INPUT_DIR = path.join(SRC_DIR, '_engine', 'kernel', 'input');
const CATALOGUE_FILE = path.join(INPUT_DIR, 'BrowserBehaviors.ts');
const NOTES_FILE = path.join(INPUT_DIR, 'debug', '_dbg__BrowserBehaviorNotes.ts');

const PLATFORM_NAMES: { [platform in BrowserPlatform]: string } = {
  WINDOWS: 'Windows',
  MACOS: 'macOS',
  LINUX: 'Linux',
  IOS: 'iOS',
  ANDROID: 'Android',
};

const FAMILY_NAMES: { [family in BrowserFamily]: string } = {
  CHROMIUM: 'Chromium',
  FIREFOX: 'Firefox',
  SAFARI: 'Safari',
};

/** The platforms each browser family's column covers (Safari is WebKit's: macOS and iOS) */
const FAMILY_PLATFORMS: { [family in BrowserFamily]: readonly BrowserPlatform[] } = {
  CHROMIUM: ['WINDOWS', 'MACOS', 'LINUX', 'ANDROID'],
  FIREFOX: ['WINDOWS', 'MACOS', 'LINUX', 'ANDROID'],
  SAFARI: ['MACOS', 'IOS'],
};

const BLOCKABLE_LABELS: { [blockable in BrowserBehaviorBlockable]: string } = {
  YES: 'Yes',
  KEYBOARD_LOCK: 'Keyboard lock',
  NO: 'No',
};

const KEY_LABELS: { [key: string]: string } = {
  ' ': 'Space',
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
  ContextMenu: 'Menu key',
  PageUp: 'Page Up',
  PageDown: 'Page Down',
  PrintScreen: 'Print Screen',
  Escape: 'Esc',
  '+': 'Plus',
  '-': 'Minus',
};

type KeyStyle = 'MAC' | 'PC' | 'BOTH';

const listPlatforms = (id: BrowserBehaviorId): readonly BrowserPlatform[] => {
  const { platforms } = BROWSER_BEHAVIORS[id];
  return platforms === 'ALL' ? (Object.keys(PLATFORM_NAMES) as BrowserPlatform[]) : platforms;
};

/** A key's chord as the platforms it's on write it: ⌘⇧R on macOS, Ctrl+Shift+R elsewhere */
const formatChord = (chord: BrowserChord, style: KeyStyle): string => {
  const { key, code, mod, ctrl, shift, alt, meta } = chord;
  let label = KEY_LABELS[key] ?? (key.length === 1 ? key.toUpperCase() : key);
  if (code.startsWith('Numpad')) label = `Numpad ${label}`;
  if (key === 'Meta') label = style === 'MAC' ? '⌘' : 'Win';
  if (key === 'Backspace' && style === 'MAC') label = '⌫';
  if (style === 'MAC') {
    // Apple's order: ⌃⌥⇧⌘
    const mods = `${ctrl ? '⌃' : ''}${alt ? '⌥' : ''}${shift ? '⇧' : ''}${mod || meta ? '⌘' : ''}`;
    return `${mods}${label}`;
  }
  const mods = [
    ctrl && 'Ctrl',
    mod && (style === 'BOTH' ? 'Ctrl/⌘' : 'Ctrl'),
    meta && 'Win',
    alt && 'Alt',
    shift && 'Shift',
  ].filter(Boolean);
  return [...mods, label].join('+');
};

const formatTrigger = (id: BrowserBehaviorId): string => {
  const { device, chords } = BROWSER_BEHAVIORS[id];
  if (device !== 'KEYBOARD' || !chords) return device === 'MOUSE' ? 'Mouse' : 'Touch';
  const platforms = listPlatforms(id);
  const hasMac = platforms.some((p) => p === 'MACOS' || p === 'IOS');
  const hasPc = platforms.some((p) => p !== 'MACOS' && p !== 'IOS');
  const style: KeyStyle = hasMac && hasPc ? 'BOTH' : hasMac ? 'MAC' : 'PC';
  const labels = [...new Set(chords.map((c) => formatChord(c, style)))];
  return labels.map((label) => `\`${label}\``).join(', ');
};

const formatWhere = (id: BrowserBehaviorId): string => {
  const { platforms } = BROWSER_BEHAVIORS[id];
  return platforms === 'ALL' ? 'All' : platforms.map((p) => PLATFORM_NAMES[p]).join(', ');
};

/** A browser's column: its value, or the values per platform where they differ; `—` without it */
const formatBlockable = (id: BrowserBehaviorId, family: BrowserFamily): string => {
  const { browsers } = BROWSER_BEHAVIORS[id];
  if (browsers && !browsers.includes(family)) return '—';
  const platforms = FAMILY_PLATFORMS[family].filter((p) => isBrowserBehaviorOnPlatform(id, p));
  if (!platforms.length) return '—';
  const byValue = new Map<BrowserBehaviorBlockable, BrowserPlatform[]>();
  for (const platform of platforms) {
    const value = getBrowserBehaviorBlockable(id, family, platform);
    byValue.set(value, [...(byValue.get(value) ?? []), platform]);
  }
  if (byValue.size === 1) return BLOCKABLE_LABELS[[...byValue.keys()][0]];
  return [...byValue]
    .map(
      ([value, on]) => `${BLOCKABLE_LABELS[value]} (${on.map((p) => PLATFORM_NAMES[p]).join(', ')})`
    )
    .join('; ');
};

const formatBehavior = (id: BrowserBehaviorId): string => {
  const { behavior, note, unverified } = BROWSER_BEHAVIOR_NOTES[id];
  return [behavior + '.', note, unverified && '*Unverified.*'].filter(Boolean).join(' ');
};

/** The runs' line: each day's browsers by platform */
const formatRuns = (): string => {
  const byDate = new Map<string, Map<BrowserPlatform, string[]>>();
  for (const run of BROWSER_BEHAVIOR_MATRIX_RUNS) {
    const platforms = byDate.get(run.date) ?? new Map<BrowserPlatform, string[]>();
    platforms.set(run.platform, [...(platforms.get(run.platform) ?? []), run.version]);
    byDate.set(run.date, platforms);
  }
  const joinAnd = (items: string[]) =>
    items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
  const days = [...byDate].map(
    ([date, platforms]) =>
      `${date}: ${[...platforms].map(([p, versions]) => `${joinAnd(versions)} on ${PLATFORM_NAMES[p]}`).join('; ')}`
  );
  const tried = new Set(BROWSER_BEHAVIOR_MATRIX_RUNS.map((run) => run.platform));
  const untried = (Object.keys(PLATFORM_NAMES) as BrowserPlatform[]).filter((p) => !tried.has(p));
  const lock = BROWSER_BEHAVIOR_MATRIX_RUNS.every((run) => run.keyboardLock)
    ? ' Every run had `browserKeyboardLock` on, the tab and window keys tried fullscreen.'
    : '';
  const expected = untried.length
    ? ` ${joinAnd(untried.map((p) => PLATFORM_NAMES[p]))} weren't in it: their values are the expectation.`
    : '';
  return `Checked by hand in the \`browserDefaults\` scene, ${days.join('. ')}.${lock}${expected}`;
};

const renderTable = (ids: BrowserBehaviorId[]): string => {
  const families = Object.keys(FAMILY_NAMES) as BrowserFamily[];
  const head = `| Id | Keys | What the browser does | Where | ${families.map((f) => FAMILY_NAMES[f]).join(' | ')} |`;
  const rule = `| ${['---', '---', '---', '---', ...families.map(() => '---')].join(' | ')} |`;
  const rows = ids.map(
    (id) =>
      `| \`${id}\` | ${formatTrigger(id)} | ${formatBehavior(id)} | ${formatWhere(id)} | ${families.map((f) => formatBlockable(id, f)).join(' | ')} |`
  );
  return [head, rule, ...rows].join('\n');
};

/** The slot's Markdown: the runs, then a table per catalogue group in the notes' order */
export const getBrowserBehaviorsMarkdown = (): string => {
  const byGroup = new Map<BrowserBehaviorGroup, BrowserBehaviorId[]>();
  for (const id of Object.keys(BROWSER_BEHAVIORS) as BrowserBehaviorId[]) {
    const { group } = BROWSER_BEHAVIOR_NOTES[id];
    byGroup.set(group, [...(byGroup.get(group) ?? []), id]);
  }
  const groups = (Object.keys(BROWSER_BEHAVIOR_GROUP_TITLES) as BrowserBehaviorGroup[]).filter(
    (group) => byGroup.has(group)
  );
  const tables = groups.map(
    (group) => `#### ${BROWSER_BEHAVIOR_GROUP_TITLES[group]}\n\n${renderTable(byGroup.get(group)!)}`
  );
  return `${formatRuns()}\n\n${tables.join('\n\n')}\n`;
};

const renderBrowserBehaviors = (md: MarkdownIt, env: HubMarkdownEnv): string =>
  renderMarkdownText(md, getBrowserBehaviorsMarkdown(), NOTES_FILE, env);

/** The Input page's browser behaviours table */
export const createBrowserBehaviorsSection = (): HubGeneratedSection => ({
  path: BROWSER_BEHAVIORS_SECTION_PATH,
  slots: { [SLOT]: renderBrowserBehaviors },
  pages: [],
  files: [CATALOGUE_FILE, NOTES_FILE],
  dirs: [],
});
