// The Events drawer tab (p379 Phase 3): every event channel made so far (its domain, its own and
// its entities' listeners, events a second, the listeners' time a frame; the stats held only while
// the tab shows), a chosen row's listeners with where each was added, and the recorder: the last
// 256 events of the checked channels as plain copies, filtered by channel, entity or text, paused,
// cleared or copied as JSON. The recorder lives with the module, so it keeps across scenes and
// records with the tab closed; its channels and its pause are saved in `AEK_debugEvents`.
import { CMP } from '../../../ui/core/CMP';
import type { CMPHandle } from '../../../ui/core/CMPTypes';
import { createButton, type Button } from '../../../ui/components/Button';
import { createTable } from '../../../ui/data/Table';
import type { Table } from '../../../ui/data/TableTypes';
import {
  addDebugToast,
  createDebuggerTab,
  persistDebuggerTabValue,
} from '../../../debug/DebuggerGUI';
import { getDebugTextOffReason } from '../../../debug/DebugText';
import { getNoteItem } from '../../../debug/_dbg__DebugWindowGrid';
import { createOpenInEditorLink } from '../../../debug/_dbg__OpenInEditor';
import { readStatsClock } from '../../../utils/StatsClock';
import { getMainLoopFrame } from '../../loop/MainLoop';
import {
  acquireEventStats,
  getEventChannels,
  getEventListenerSites,
  releaseEventStats,
  type EventListenerSite,
} from '../EventChannel';
import type { EventChannel } from '../EventTypes';
import { getMarkOffReason, setEventChannelsMarked } from './_dbg__EventMarks';
import { createEventRecorder, type EventRecord } from './_dbg__EventRecorder';
import {
  createEventChannelRow,
  filterEventRecords,
  formatListenerSite,
  parseListenerSite,
  updateEventChannelRow,
  type EventChannelRow,
  type EventRecordFilter,
  type ListenerSiteFrame,
} from './_dbg__EventsTabData';
import styles from './EventsTab.module.scss';

/**
 * The tab's id (`DEFAULT_DEBUG_DRAWER_TAB_ORDER`).
 * @internal
 */
export const EVENTS_TAB_ID = 'eventsControls';
const LS_KEY = 'AEK_debugEvents';
const REFRESH_MS = 500;
/** The events the tab's recorder keeps */
const RECORDER_CAPACITY = 256;

/** The tab's state: the recorder's (saved) and its filter (not) */
const eventsTabState: {
  recording: boolean;
  recordChannels: string[];
  markChannels: string[];
} & EventRecordFilter = {
  recording: true,
  recordChannels: [],
  markChannels: [],
  channel: '',
  entity: '',
  text: '',
};

let recorder: ReturnType<typeof createEventRecorder> | null = null;

/** The channels' rows by name, kept so a row's cells (its checkbox) stay */
const channelRows = new Map<string, EventChannelRow>();
/** Each channel's stats at the last refresh, while the tab holds them */
const prevStats = new Map<EventChannel, Float64Array>();
let prevTimeMs = 0;
let prevFrame = 0;
/** Each row's Record toggle, put back in step at each refresh (a clear of the saved state) */
const recordButtons = new Map<string, Button>();
/** Each row's Mark toggle, its pressed and disabled states put back at each refresh */
const markButtons = new Map<string, Button>();
/** The reason each Mark toggle was last given (null: on) */
const markReasons = new WeakMap<Button, string | null>();
/** The channel whose listeners show */
let shownChannel: string | null = null;

/** A listener's row: its site (its throws read live) and its frames, parsed once */
type ListenerRow = {
  id: string;
  scope: string;
  site: EventListenerSite;
  frames: ListenerSiteFrame[];
};
const listenerRows = new WeakMap<EventListenerSite, ListenerRow>();
let listenerRowCount = 0;

/** Reads every channel's figures into its row (each refresh while the tab shows) */
const sampleChannels = () => {
  const now = readStatsClock();
  const frame = getMainLoopFrame();
  const elapsedMs = now - prevTimeMs;
  const frames = frame - prevFrame;
  for (const channel of getEventChannels()) {
    let row = channelRows.get(channel.name);
    if (!row) channelRows.set(channel.name, (row = createEventChannelRow(channel)));
    const prev = prevStats.get(channel) ?? null;
    updateEventChannelRow(row, channel, prev, elapsedMs, frames);
    if (!prev) prevStats.set(channel, Float64Array.from(channel.stats));
  }
  prevTimeMs = now;
  prevFrame = frame;
};

const getChannelRows = () =>
  getEventChannels()
    .map((c) => channelRows.get(c.name))
    .filter(Boolean) as EventChannelRow[];

/** Marks a channel's events in the world, or no more (its row's toggle), and saves the list */
const setChannelMarked = (name: string, isMarked: boolean) => {
  const names = eventsTabState.markChannels.filter((n) => n !== name);
  if (isMarked) names.push(name);
  eventsTabState.markChannels = names;
  setEventChannelsMarked(names);
  persistDebuggerTabValue(EVENTS_TAB_ID, 'markChannels');
};

/** Puts a Mark toggle in step with the state: pressed, or off with its reason */
const syncMarkButton = (name: string, button: Button) => {
  const isMarked = eventsTabState.markChannels.includes(name);
  if (button.isPressed() !== isMarked) button.setPressed(isMarked);
  const reason = getMarkOffReason(name, isMarked, getDebugTextOffReason());
  if (markReasons.get(button) === reason) return;
  markReasons.set(button, reason);
  button.setDisabled(reason !== null, reason ?? undefined);
};

/** Records a channel, or no more (its row's toggle), and saves the list */
const setChannelRecorded = (name: string, isRecorded: boolean) => {
  const names = eventsTabState.recordChannels.filter((n) => n !== name);
  if (isRecorded) names.push(name);
  eventsTabState.recordChannels = names;
  recorder?.setChannels(names);
  persistDebuggerTabValue(EVENTS_TAB_ID, 'recordChannels');
};

const formatRate = (value: unknown) => (typeof value === 'number' ? value.toFixed(1) : '–');
const formatMs = (value: unknown) => (typeof value === 'number' ? value.toFixed(3) : '–');

/** The channels' table: a row's checkbox records it, its selection shows its listeners */
const buildChannelsTable = (container: CMPHandle, onShow: () => void) => {
  const table: Table<EventChannelRow> = createTable<EventChannelRow>({
    caption: 'Event channels',
    captionHidden: true,
    class: styles.table,
    sticky: { header: true, firstColumn: true },
    columns: [
      {
        key: 'id',
        label: 'Channel',
        rowHeader: true,
        sortable: true,
        format: (_, row) => (row.throws ? `${row.id} (${row.throws} threw)` : row.id),
        // A listener threw: logged once in the console, counted on its row below
        tone: (row) => (row.throws ? 'danger' : null),
      },
      { key: 'domain', label: 'Domain' },
      {
        key: 'listeners',
        label: 'Listeners',
        align: 'end',
        headerTooltip: "The channel's own listeners (a recorder and the world marks count)",
      },
      {
        key: 'entityListeners',
        label: 'Per entity',
        align: 'end',
        headerTooltip: "The entities' own listeners, and on how many entities",
        format: (_, row) => (row.entities ? `${row.entityListeners} on ${row.entities}` : '0'),
      },
      {
        key: 'perSecond',
        label: 'Events/s',
        align: 'end',
        sortable: true,
        format: formatRate,
        headerTooltip: 'Events emitted a second, since the last refresh',
      },
      {
        key: 'msPerFrame',
        label: 'ms / frame',
        align: 'end',
        sortable: true,
        format: formatMs,
        headerTooltip:
          "The listeners' time a frame (a listener's own emit is counted in its channel too)",
      },
      {
        key: 'record',
        label: 'Record',
        value: (row) => eventsTabState.recordChannels.includes(row.id),
        // A toggle, not a checkbox field: a field's reset button would show in every row
        cell: (row) => {
          const button = createButton({
            label: 'Record',
            size: 'sm',
            pressed: eventsTabState.recordChannels.includes(row.id),
            onPressedChange: (isRecorded) => setChannelRecorded(row.id, isRecorded),
            attr: { 'aria-label': `Record ${row.id}` },
          });
          recordButtons.set(row.id, button);
          return button.cmp;
        },
      },
      {
        key: 'mark',
        label: 'Mark',
        value: (row) => eventsTabState.markChannels.includes(row.id),
        headerTooltip: 'Draws each event where it happened for half a second (debug text)',
        cell: (row) => {
          const button = createButton({
            label: 'Mark',
            size: 'sm',
            pressed: eventsTabState.markChannels.includes(row.id),
            focusableWhenDisabled: true,
            onPressedChange: (isMarked) => setChannelMarked(row.id, isMarked),
            attr: { 'aria-label': `Mark ${row.id} in the world` },
          });
          markButtons.set(row.id, button);
          syncMarkButton(row.id, button);
          return button.cmp;
        },
      },
    ],
    rows: getChannelRows,
    selection: 'single',
    selected: shownChannel ? [shownChannel] : [],
    onSelectionChange: (keys) => {
      shownChannel = keys[0] ?? null;
      onShow();
    },
    empty: 'No event channel yet: one is made on its first use.',
  });
  container.add(table.cmp);
  return {
    table,
    refresh: () => {
      table.refresh();
      for (const [name, button] of recordButtons) {
        const isRecorded = eventsTabState.recordChannels.includes(name);
        if (button.isPressed() !== isRecorded) button.setPressed(isRecorded);
      }
      for (const [name, button] of markButtons) syncMarkButton(name, button);
    },
  };
};

/** A listener's row, made once per site */
const getListenerRow = (site: EventListenerSite) => {
  let row = listenerRows.get(site);
  if (!row) {
    row = {
      id: String(++listenerRowCount),
      scope: site.entityId === null ? 'every event' : `entity ${site.entityId}`,
      site,
      frames: parseListenerSite(site.site.stack),
    };
    listenerRows.set(site, row);
  }
  return row;
};

/** The shown channel's listeners, in the order they're told (the channel's, then the entities') */
const getShownListenerRows = () => {
  const channel = getEventChannels().find((c) => c.name === shownChannel);
  if (!channel) return [];
  const sites = getEventListenerSites(channel);
  const own = sites.filter((s) => s.entityId === null);
  const entities = sites.filter((s) => s.entityId !== null);
  return [...own, ...entities].map(getListenerRow);
};

/** Where a listener was added: its file's link (the dev server's sources), else its line */
const buildSiteCell = (row: ListenerRow) => {
  const cell = CMP({ tag: 'span', class: styles.site });
  const frame = row.frames.find((f) => f.path);
  const text = formatListenerSite(row.frames);
  if (frame?.path) cell.add(createOpenInEditorLink({ path: frame.path, label: text }));
  else cell.add({ tag: 'span', text });
  return cell;
};

const buildListenersTable = (container: CMPHandle) => {
  const table = createTable<ListenerRow>({
    caption: 'Listeners',
    captionHidden: true,
    class: styles.table,
    columns: [
      { key: 'scope', label: 'Hears' },
      {
        key: 'throws',
        label: 'Threw',
        align: 'end',
        value: (row) => row.site.throws,
        format: (value) => (value ? `${value as number}×` : ''),
        tone: (row) => (row.site.throws ? 'danger' : null),
        headerTooltip:
          'The times it threw (its first throw is in the console, with where it was added)',
      },
      {
        key: 'site',
        label: 'Added at',
        value: (row) => formatListenerSite(row.frames),
        cell: buildSiteCell,
      },
    ],
    rows: getShownListenerRows,
    empty: 'No listener.',
  });
  container.add(table.cmp);
  return table;
};

/** The recorder's table: the filter's records, newest first */
const buildRecordsTable = (container: CMPHandle) => {
  const table = createTable<EventRecord>({
    caption: 'Recorded events',
    captionHidden: true,
    class: [styles.table, styles.records],
    sticky: { header: true },
    getKey: (record) => String(record.seq),
    columns: [
      { key: 'frame', label: 'Frame', align: 'end' },
      {
        key: 'timeMs',
        label: 'Time (s)',
        align: 'end',
        format: (value) => ((value as number) / 1000).toFixed(2),
        headerTooltip: "The page's clock",
      },
      { key: 'channel', label: 'Channel' },
      { key: 'entityId', label: 'Entity', align: 'end' },
      { key: 'line', label: 'Event' },
    ],
    rows: () => (recorder ? filterEventRecords(recorder.getRecords(), eventsTabState) : []),
    empty: "Nothing recorded: press a channel's Record, then its events show here.",
  });
  container.add(table.cmp);
  return table;
};

/** The recorded copies the filter shows, oldest first, as JSON on the clipboard */
const copyRecordsAsync = async () => {
  const records = recorder ? filterEventRecords(recorder.getRecords(), eventsTabState) : [];
  records.reverse();
  try {
    await navigator.clipboard.writeText(JSON.stringify(records, null, 2));
    addDebugToast({ type: 'success', title: 'Copied', message: `${records.length} events` });
  } catch {
    addDebugToast({ type: 'alert', title: 'Not copied', message: 'The clipboard refused it' });
  }
};

/** The recorder's count line: "12 shown of 256 kept (1,024 recorded)" */
const getRecorderStatus = () => {
  if (!recorder) return '';
  const kept = recorder.getRecords();
  const shown = filterEventRecords(kept, eventsTabState).length;
  return `${shown} shown of ${kept.length} kept (${recorder.getTotal()} recorded)`;
};

/**
 * Creates the Events drawer tab and its recorder (the boot's debug step).
 * @internal
 */
export const _createEventsTab = () => {
  let channelsTable: ReturnType<typeof buildChannelsTable> | null = null;
  let listenersTable: Table<ListenerRow> | null = null;
  let recordsTable: Table<EventRecord> | null = null;
  const refreshRecords = () => recordsTable?.refresh();

  createDebuggerTab({
    id: EVENTS_TAB_ID,
    title: 'Events',
    icon: 'broadcast',
    lsKey: LS_KEY,
    state: eventsTabState,
    persistKeys: ['recording', 'recordChannels', 'markChannels'],
    onClearLS: () => {
      eventsTabState.recording = true;
      eventsTabState.recordChannels = [];
      eventsTabState.markChannels = [];
      setEventChannelsMarked([]);
      recorder?.setChannels([]);
      recorder?.setRecording(true);
    },
    refreshIntervalMs: REFRESH_MS,
    keepOnSceneChange: true,
    onOpen: () => {
      acquireEventStats();
      prevStats.clear();
      sampleChannels();
      return releaseEventStats;
    },
    onRefresh: sampleChannels,
    content: () => [
      {
        pane: true,
        content: [
          {
            type: 'folder',
            id: 'channels',
            title: 'Channels',
            content: [
              {
                type: 'custom',
                build: (container) => {
                  channelsTable = buildChannelsTable(container, () => listenersTable?.refresh());
                  return () => channelsTable?.refresh();
                },
              },
              getNoteItem(() =>
                shownChannel
                  ? `Listeners of ${shownChannel}, in the order they're told:`
                  : "Select a channel's row to list its listeners."
              ),
              {
                type: 'custom',
                build: (container) => {
                  listenersTable = buildListenersTable(container);
                  return () => listenersTable?.refresh();
                },
              },
            ],
          },
          {
            type: 'folder',
            id: 'recorder',
            title: 'Recorder',
            content: [
              {
                key: 'recording',
                label: 'Recording',
                kind: 'switch',
                hint: 'While on, the recorder listens to the channels whose Record is on (so their emitters fill their events)',
                onChange: (isRecording) => recorder?.setRecording(isRecording as boolean),
              },
              {
                key: 'channel',
                label: 'Channel',
                options: () => [
                  { text: 'Every channel', value: '' },
                  ...eventsTabState.recordChannels.map((name) => ({ text: name, value: name })),
                ],
                onChange: refreshRecords,
              },
              {
                key: 'entity',
                label: 'Entity',
                placeholder: 'Any entity id',
                onChange: refreshRecords,
              },
              {
                key: 'text',
                label: 'Text',
                kind: 'search',
                placeholder: 'In the event or channel',
                onChange: refreshRecords,
              },
              { label: 'Shown', get: getRecorderStatus, readonly: true, interval: 'refresh' },
              {
                type: 'button',
                title: 'Clear',
                onClick: () => {
                  recorder?.clear();
                  refreshRecords();
                },
              },
              { type: 'button', title: 'Copy as JSON', onClick: () => void copyRecordsAsync() },
              {
                type: 'custom',
                build: (container) => {
                  recordsTable = buildRecordsTable(container);
                  return () => recordsTable?.refresh();
                },
              },
            ],
          },
        ],
      },
    ],
  });
  // After the tab's registration, which put the saved values in the state
  recorder = createEventRecorder({
    capacity: RECORDER_CAPACITY,
    channels: eventsTabState.recordChannels,
    recording: eventsTabState.recording,
  });
  setEventChannelsMarked(eventsTabState.markChannels);
};
