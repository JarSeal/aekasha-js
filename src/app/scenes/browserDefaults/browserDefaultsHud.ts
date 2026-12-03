import {
  BROWSER_BEHAVIORS,
  getBrowserBehaviorBlockable,
  getBrowserBehaviorChords,
  getBrowserFamily,
  getBrowserPlatform,
  getKeyChordLabel,
  getPreventedBrowserBehaviors,
  getRenderer,
  isBrowserBehaviorOnPlatform,
  isActionContextEnabled,
  isBrowserKeyboardLockOn,
  isFullscreen,
  isFullscreenAvailable,
  loadBrowserBehaviorNotesAsync,
  onFullscreenChange,
  setActionContextEnabled,
  setPreventedBrowserBehaviors,
  toggleFullscreenAsync,
} from 'aekasha';
import type { BrowserBehaviorBlockable, BrowserBehaviorId } from 'aekasha';
import { addToast, createButton, createSwitch, createTable, getHUDRootCMP } from 'aekasha/ui';
import type { CMPHandle, TableGroup } from 'aekasha/ui';
import { observeBrowserEvents, type SeenEvent } from './browserDefaultsEvents';

/**
 * The check scene's HUD: a row per catalogue entry (what the browser does, its trigger here,
 * whether a page is expected to block it in this browser, a switch that prevents it now, what the
 * page saw of it last, and the tester's result: did the browser still act), the live log, and the
 * results saved per browser and copied as a Markdown table for the plan's matrix.
 */

const LS_KEY = 'AEK_browserDefaultsCheck';
const LOG_LENGTH = 14;

/** The tester's result for an entry: prevented, did the browser still act? */
type Result = 'BLOCKED' | 'ACTED';
const RESULT_LABELS: { [result in Result | 'NONE']: string } = {
  NONE: 'Not tried',
  BLOCKED: 'Blocked',
  ACTED: 'Browser acted',
};
const NEXT_RESULT: { [result in Result | 'NONE']: Result | null } = {
  NONE: 'BLOCKED',
  BLOCKED: 'ACTED',
  ACTED: null,
};

type Saved = {
  prevented?: BrowserBehaviorId[];
  keyboardLock?: boolean;
  /** By `<browser>/<platform>` */
  results?: { [browserPlatform: string]: { [id: string]: Result } };
};

type Row = {
  key: BrowserBehaviorId;
  behavior: string;
  trigger: string;
  blockable: BrowserBehaviorBlockable;
  unverified: boolean;
  isHere: boolean;
};

const readSaved = (): Saved => {
  try {
    return JSON.parse(localStorage.getItem(LS_KEY) ?? '{}') as Saved;
  } catch {
    return {};
  }
};

const writeSaved = (saved: Saved) => {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(saved));
  } catch {
    // Storage blocked: the results live until the reload
  }
};

const BLOCKABLE_LABELS: { [b in BrowserBehaviorBlockable]: string } = {
  YES: 'Yes',
  KEYBOARD_LOCK: 'Keyboard lock',
  NO: 'No',
};

/**
 * Builds the HUD and starts the log. Returns its remover, which also puts back the prevention the
 * scene started with.
 */
export const createBrowserDefaultsHudAsync = async (): Promise<() => void> => {
  const platform = getBrowserPlatform();
  const family = getBrowserFamily();
  const browserKey = `${family}/${platform}`;
  const notes = await loadBrowserBehaviorNotesAsync();
  const initial = {
    prevented: getPreventedBrowserBehaviors(),
    keyboardLock: isBrowserKeyboardLockOn(),
    debugKeys: isActionContextEnabled('DEBUG'),
  };
  // The engine's debug keys (debug env and prod test mode: F1, F5, F7, Ctrl+S, …) would take the
  // keys under test, so they're off while the scene is open, unless its switch turns them on
  setActionContextEnabled('DEBUG', false);

  const saved = readSaved();
  const results: { [id: string]: Result } = { ...saved.results?.[browserKey] };
  const prevented = new Set<BrowserBehaviorId>(saved.prevented ?? initial.prevented);
  let keyboardLock = saved.keyboardLock ?? initial.keyboardLock;
  const lastSeen = new Map<BrowserBehaviorId, boolean>();

  const save = () =>
    writeSaved({
      prevented: [...prevented],
      keyboardLock,
      results: { ...readSaved().results, [browserKey]: results },
    });
  const apply = () => {
    setPreventedBrowserBehaviors([...prevented], { keyboardLock });
    save();
  };
  apply();

  const ids = Object.keys(BROWSER_BEHAVIORS) as BrowserBehaviorId[];
  const rows: Row[] = ids.map((id) => {
    const isHere = isBrowserBehaviorOnPlatform(id, platform);
    const chords = getBrowserBehaviorChords(id, platform);
    const { device } = BROWSER_BEHAVIORS[id];
    return {
      key: id,
      behavior: notes?.BROWSER_BEHAVIOR_NOTES[id].behavior ?? '',
      trigger: !isHere
        ? `Not on ${platform}`
        : chords.length
          ? [...new Set(chords.map((c) => getKeyChordLabel(c)))].join(' / ')
          : device === 'MOUSE'
            ? 'Mouse'
            : 'Touch',
      blockable: getBrowserBehaviorBlockable(id, family, platform),
      unverified: !!notes?.BROWSER_BEHAVIOR_NOTES[id].unverified,
      isHere,
    };
  });

  const panel = getHUDRootCMP().add({
    class: 'browserDefaultsHud',
    attr: { role: 'region', 'aria-label': 'Browser defaults check' },
  });
  panel.add({ tag: 'h2', class: 'browserDefaultsHud__title', text: 'Browser defaults' });
  panel.add({
    tag: 'p',
    class: 'browserDefaultsHud__info',
    text: `${family} on ${platform} · ${navigator.userAgent}`,
  });
  panel.add({
    tag: 'p',
    class: 'browserDefaultsHud__hint',
    text: "Click the canvas first, so the keys go to the page. Turn an entry on, try its trigger, then set its result: did the browser still act? The tab keys and Escape need the keyboard lock in fullscreen. The engine's debug keys are off here (they take F1, F5, F7, Ctrl+S…).",
  });

  // Controls
  const controls = panel.add({ class: 'browserDefaultsHud__controls' });
  controls.add(
    createSwitch({
      label: 'Keyboard lock',
      get: () => keyboardLock,
      set: (on) => {
        keyboardLock = on;
        apply();
      },
    }).cmp
  );
  controls.add(
    createSwitch({
      label: 'Debug keys',
      get: () => isActionContextEnabled('DEBUG'),
      set: (on) => setActionContextEnabled('DEBUG', on),
    }).cmp
  );
  const setAll = (next: BrowserBehaviorId[]) => {
    prevented.clear();
    for (const id of next) prevented.add(id);
    apply();
    table.refresh();
  };
  const addButton = (label: string, tooltip: string, onClick: () => void) =>
    controls.add(createButton({ label, tooltip, size: 'sm', variant: 'secondary', onClick }).cmp);
  const fullscreenButton = createButton({
    label: isFullscreen() ? 'Exit fullscreen' : 'Fullscreen',
    size: 'sm',
    variant: 'secondary',
    disabled: !isFullscreenAvailable(),
    onClick: () => void toggleFullscreenAsync(),
  });
  controls.add(fullscreenButton.cmp);
  const removeFullscreenListener = onFullscreenChange((on) =>
    fullscreenButton.setLabel(on ? 'Exit fullscreen' : 'Fullscreen')
  );
  addButton('Prevent none', 'Every entry back to the browser', () => setAll([]));
  addButton(
    'Prevent all here',
    'Every entry this platform has that a page is expected to block (with the lock): F5, Tab and the arrows too',
    () =>
      setAll(
        ids.filter(
          (id) =>
            isBrowserBehaviorOnPlatform(id, platform) &&
            getBrowserBehaviorBlockable(id, family, platform) !== 'NO'
        )
      )
  );
  addButton('Back to the config', "The app config's set (defaultBrowserBehavior)", () => {
    keyboardLock = initial.keyboardLock;
    setAll(initial.prevented);
  });
  addButton('Copy results', 'The tried entries as a Markdown table', () => {
    void navigator.clipboard.writeText(getReport()).then(
      () => addToast({ title: 'Results copied', message: browserKey }),
      () => addToast({ title: 'Copying failed', message: 'The clipboard needs a secure page' })
    );
  });
  addButton('Clear results', `The results of ${browserKey}`, () => {
    for (const id of Object.keys(results)) delete results[id];
    lastSeen.clear();
    save();
    table.refresh();
  });

  // The log
  const logList = panel.add({
    tag: 'ol',
    class: 'browserDefaultsHud__log',
    attr: { 'aria-label': 'The events the page saw, newest first', 'aria-live': 'off' },
  });
  const logLines: { text: string; count: number; prevented: boolean }[] = [];
  const renderLog = () => {
    logList.removeChildren();
    for (const line of logLines) {
      logList.add({
        tag: 'li',
        class: 'browserDefaultsHud__logLine',
        attr: { 'data-prevented': String(line.prevented) },
        text: line.count > 1 ? `${line.text} ×${line.count}` : line.text,
      });
    }
  };
  const onSeen = (seen: SeenEvent) => {
    const text = `${seen.type} ${seen.text} → ${seen.ids.join(', ') || 'no entry'}: ${seen.prevented ? 'prevented' : 'not prevented'}`;
    if (logLines[0]?.text === text) logLines[0].count++;
    else logLines.unshift({ text, count: 1, prevented: seen.prevented });
    logLines.length = Math.min(logLines.length, LOG_LENGTH);
    renderLog();
    for (const id of seen.ids) lastSeen.set(id, seen.prevented);
    if (seen.ids.length) table.refresh();
  };

  // The table
  const createResultButton = (row: Row): CMPHandle => {
    const button = createButton({
      label: RESULT_LABELS[results[row.key] ?? 'NONE'],
      size: 'sm',
      variant: 'ghost',
      onClick: () => {
        const next = NEXT_RESULT[results[row.key] ?? 'NONE'];
        if (next) results[row.key] = next;
        else delete results[row.key];
        button.setLabel(RESULT_LABELS[next ?? 'NONE']);
        save();
      },
    });
    return button.cmp;
  };
  const groups: TableGroup<Row>[] = notes
    ? Object.entries(notes.BROWSER_BEHAVIOR_GROUP_TITLES).map(([group, label]) => ({
        key: group,
        label,
        rows: rows.filter((row) => notes.BROWSER_BEHAVIOR_NOTES[row.key].group === group),
      }))
    : [{ key: 'ALL', label: 'Every entry (the descriptions load in the debug env)', rows }];
  const table = createTable<Row>({
    caption: 'The catalogue',
    captionHidden: true,
    groups,
    getKey: (row) => row.key,
    sticky: { header: true },
    columns: [
      {
        key: 'key',
        label: 'Entry',
        rowHeader: true,
        tone: (row) => (row.isHere ? null : 'muted'),
      },
      { key: 'behavior', label: 'What the browser does', minWidth: 180 },
      { key: 'trigger', label: 'Trigger here' },
      {
        key: 'blockable',
        label: 'Page can block',
        headerTooltip: "The catalogue's expectation for this browser and platform; ? is unverified",
        format: (_value, row) => `${BLOCKABLE_LABELS[row.blockable]}${row.unverified ? ' ?' : ''}`,
        tone: (row) =>
          row.blockable === 'YES' ? 'success' : row.blockable === 'NO' ? 'danger' : 'warning',
      },
      {
        key: 'prevent',
        label: 'Prevent',
        cell: (row) =>
          createSwitch({
            label: `Prevent ${row.key}`,
            labelHidden: true,
            get: () => prevented.has(row.key),
            set: (on) => {
              if (on) prevented.add(row.key);
              else prevented.delete(row.key);
              apply();
            },
          }).cmp,
      },
      {
        key: 'seen',
        label: 'Page saw',
        value: (row) => lastSeen.get(row.key),
        format: (value) => (value === undefined ? '' : value ? 'Prevented' : 'Not prevented'),
        tone: (row) => {
          const value = lastSeen.get(row.key);
          return value === undefined ? null : value ? 'success' : 'danger';
        },
      },
      { key: 'result', label: 'Result', cell: createResultButton },
    ],
  });
  panel.add(table.cmp);

  const getReport = () => {
    const lines = [
      `Browser defaults check, ${new Date().toISOString().slice(0, 10)}, ${browserKey}`,
      `User agent: ${navigator.userAgent}`,
      `Keyboard lock: ${keyboardLock ? 'on' : 'off'}`,
      '',
      '| Entry | Expected | Prevented now | Page saw | Result |',
      '| --- | --- | --- | --- | --- |',
    ];
    for (const row of rows) {
      const seen = lastSeen.get(row.key);
      if (!results[row.key] && seen === undefined) continue;
      lines.push(
        `| ${row.key} | ${row.blockable}${row.unverified ? ' (unverified)' : ''} | ${prevented.has(row.key) ? 'yes' : 'no'} | ${seen === undefined ? '' : seen ? 'prevented' : 'not prevented'} | ${RESULT_LABELS[results[row.key] ?? 'NONE']} |`
      );
    }
    return lines.join('\n');
  };

  const removeObserver = observeBrowserEvents(
    platform,
    () => getRenderer()?.domElement ?? null,
    onSeen
  );

  return () => {
    removeObserver();
    removeFullscreenListener();
    panel.remove();
    setActionContextEnabled('DEBUG', initial.debugKeys);
    setPreventedBrowserBehaviors(initial.prevented, { keyboardLock: initial.keyboardLock });
  };
};
