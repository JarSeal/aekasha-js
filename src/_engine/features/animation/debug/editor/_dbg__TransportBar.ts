// p383 Phase 3
/**
 * The animation editor's transport bar, over the selector's cards: the clip's buttons (its ends, a
 * frame back and on, play, reverse, the loop mode), its speed, its root motion (in place or
 * travelling, and the travel's reset), the clip set whose metadata shows, the timeline with its
 * playhead, the part that plays and the metadata's lanes (flashed as the playhead passes them), and
 * under it the clip's curves (`_dbg__ClipCurvesChart.ts`) on its time axis. It shows the transport
 * (`_dbg__Transport.ts`), which the view moves on: `update` every frame, the rest when the clip
 * changed. While an animation graph runs in the clip's place (`showGraph`) it has play, a frame on
 * and the speed: a graph has no time to scrub.
 *
 * Its keys (`handleKey`, from the view's listener) aren't debug key bindings: those prevent their
 * key's default wherever the focus is, so a focused button wouldn't take Space, nor a radio the
 * arrows. Here a focused control keeps its keys, the timeline's sliders aside (they stop the ones
 * they use).
 */
import { CMP } from '../../../../ui/core/CMP';
import type { CMPHandle } from '../../../../ui/core/CMPTypes';
import { createButton, type Button } from '../../../../ui/components/Button';
import { createButtonGroup } from '../../../../ui/components/ButtonGroup';
import { createTimeline } from '../../../../ui/data/timeline/Timeline';
import { createSelectField } from '../../../../ui/forms/SelectField';
import { createSlider } from '../../../../ui/forms/Slider';
import type {
  TimelineItem,
  TimelineItemRef,
  TimelineItemsChange,
  TimelineLane,
} from '../../../../ui/data/timeline/TimelineTypes';
import { getSvgIcon } from '../../../../ui/core/icons/SvgIcon';
import type { DebugKeyListEntry } from '../../../../debug/DefaultDebugKeyBindings';
import {
  DEFAULT_TRANSPORT,
  MAX_TRANSPORT_SPEED,
  MIN_TRANSPORT_SPEED,
  type Transport,
  type TransportMode,
  TRANSPORT_MODES,
} from './_dbg__Transport';
import { createClipCurvesChart, type CurveRow } from './_dbg__ClipCurvesChart';
import styles from './AnimationEditor.module.scss';

const icon = (paths: string) =>
  `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
const ICONS = {
  toStart: icon('<path d="M3.5 3v10"/><path fill="currentColor" d="M12.5 3.5v9L6 8z"/>'),
  toEnd: icon('<path d="M12.5 3v10"/><path fill="currentColor" d="M3.5 3.5v9L10 8z"/>'),
  back: icon('<path d="M12.5 3v10M8.5 4l-4 4 4 4"/>'),
  on: icon('<path d="M3.5 3v10M7.5 4l4 4-4 4"/>'),
  reverse: icon('<path d="M13 8H3.5M7 4.5 3.5 8 7 11.5"/>'),
  LOOP: icon(
    '<path d="M2.5 8a4 4 0 0 1 4-4h7M11 1.5 13.5 4 11 6.5M13.5 8a4 4 0 0 1-4 4h-7M5 9.5 2.5 12 5 14.5"/>'
  ),
  PING_PONG: icon('<path d="M2 8h12M4.5 5 2 8l2.5 3M11.5 5 14 8l-2.5 3"/>'),
  ONCE: icon('<path d="M2 8h8.5M7.5 5l3 3-3 3M13.5 3.5v9"/>'),
  travel: icon('<path d="M2.5 11h8.5M8 8l3 3-3 3"/><path d="M3 4.5h1.5M7 4.5h1.5M11 4.5h1.5"/>'),
  resetTravel: icon('<path d="M3.2 9.5A5 5 0 1 0 4.5 4.3"/><path d="M4.5 1.5v3h3"/>'),
} as const;

const MODE_LABELS: Record<TransportMode, string> = {
  LOOP: 'Loop',
  PING_PONG: 'Ping-pong',
  ONCE: 'Once',
};

/** A clip's frames a key with Shift moves by */
const LONG_STEP = 10;

/** The keys a running graph takes */
const GRAPH_KEYS = new Set([' ', 'arrowright']);

const GROUP_ID = 'aek:transport';
const CONTEXT = 'No field or control focused';
/** The transport's keys as the key shortcuts dialog lists them (see the file comment). */
export const TRANSPORT_KEY_HINTS: readonly DebugKeyListEntry[] = [
  { type: 'GROUP', id: GROUP_ID, title: 'Transport', orderNr: 5 },
  ...(
    [
      ['play', { keys: { key: ' ' } }, 'Play or pause the clip'],
      [
        'step',
        { keys: [{ key: 'ArrowLeft' }, { key: 'ArrowRight' }] },
        'A frame back or on (Shift: ten)',
      ],
      ['ends', { keys: [{ key: 'Home' }, { key: 'End' }] }, "To the clip's start or end"],
      ['mode', { keys: { key: 'l' } }, 'The next loop mode: loop, ping-pong, once'],
      ['travel', { keys: { key: 't' } }, 'Root motion: in place or travelling'],
    ] as const
  ).map(
    ([id, input, name]): DebugKeyListEntry => ({
      type: 'HINT',
      id: `aek-hint-transport-${id}`,
      groupId: GROUP_ID,
      input: input as Extract<DebugKeyListEntry, { type: 'HINT' }>['input'],
      name,
      context: CONTEXT,
    })
  ),
];

/** Whether a key is the view's: nothing has the focus, or one of the timeline's sliders does */
export const isViewKey = ({ target }: KeyboardEvent) => {
  const elem = target as Partial<HTMLElement> | null;
  if (typeof elem?.closest !== 'function') return true;
  return (
    elem === document.body ||
    elem === document.documentElement ||
    elem.tagName === 'CANVAS' ||
    elem.closest('.aekTimeline [role="slider"]') !== null
  );
};

export type TransportBarOpts = {
  transport: Transport;
  /** The user changed how the clip plays (a gesture's end): keep it. */
  onSettingsChange: () => void;
  /** The user put the clip's root motion in place, or travelling. */
  onTravelChange: (isTravelling: boolean) => void;
  /** The user put the travelling model back where it started. */
  onTravelReset: () => void;
  /** The user picked the clip set whose metadata shows. */
  onClipSetChange: (setId: string) => void;
  /** A clip set's name in its select (one with edits not yet saved marked), default its id. */
  getClipSetLabel?: (setId: string) => string;
  /** The user edited an editable lane's items (the timeline's `onChange`). */
  onLanesChange?: (items: TimelineItem[], change: TimelineItemsChange) => void;
  /** The user selected a lane's item, or none. */
  onSelectionChange?: (selected: TimelineItemRef | null) => void;
  /** The user stepped a running graph on by frames (paused by it). */
  onGraphStep?: (frames: number) => void;
};

/** The shown clip's root motion, as the bar shows it. */
export type TransportRootMotion = {
  /** Whether it can travel: it has root motion, on a skinned model (a prop's nodes play where its
   * clip puts them), and plays alone (a crossfade plays in place) */
  canTravel: boolean;
  /** Whether it travels (it can) */
  isTravelling: boolean;
  /** Why it can't travel: the button's tooltip */
  reason: string;
};

export type TransportBar = {
  cmp: CMPHandle;
  /** Shows the transport's clip under its name; null for none. */
  showClip: (name: string | null) => void;
  /** Shows a running animation graph by its name in the clip's place, at the transport's speed. */
  showGraph: (name: string) => void;
  /** Shows the clip's root motion (after `showClip`). */
  showRootMotion: (rootMotion: TransportRootMotion) => void;
  /** Shows the clip sets naming the clip and the one picked (none hides the select),
   * and its lanes. */
  showMetadata: (sets: readonly string[], setId: string | null, lanes: TimelineLane[]) => void;
  /** Shows the clip's curves, or hides them (after `showClip`). */
  showCurves: (rows: readonly CurveRow[], isShown: boolean) => void;
  /** Lights a lane's item up: the playhead passed it. */
  flash: (lane: string, item: string) => void;
  /** The lanes' item selected, or none. */
  getSelected: () => TimelineItemRef | null;
  /** Selects a lane's item, or none (no `onSelectionChange`). */
  setSelected: (selected: TimelineItemRef | null) => void;
  /** Writes the clip set select's names again (a set's edits saved or made). */
  refreshClipSets: () => void;
  /** Shows the transport's time and whether it plays (every frame: it writes what changed). */
  update: () => void;
  /** Takes a keydown when it's one of the transport's. */
  handleKey: (e: KeyboardEvent) => void;
};

/** Creates the transport bar (see the file comment). */
export const createTransportBar = ({
  transport,
  onSettingsChange,
  onTravelChange,
  onTravelReset,
  onClipSetChange,
  getClipSetLabel = (id) => id,
  onLanesChange,
  onSelectionChange,
  onGraphStep,
}: TransportBarOpts): TransportBar => {
  let hasClip = false;
  let isGraph = false;
  let canTravel = false;
  let clipSets: readonly string[] = [];
  let clipSet: string | null = null;

  const toggle = () => {
    if (transport.isPlaying()) transport.pause();
    else transport.play();
  };
  const stepOn = (frames: number) => {
    if (!isGraph) {
      transport.step(frames);
      return;
    }
    transport.pause();
    onGraphStep?.(frames);
  };
  /** To a time of the clip, to look at it there */
  const goTo = (time: number) => {
    transport.pause();
    transport.seek(time);
  };

  const makeButton = (
    label: string,
    key: string | null,
    iconHtml: string,
    onClick: () => void,
    ariaKey = key
  ) =>
    createButton({
      label,
      tooltip: key ? `${label} (${key})` : label,
      icon: iconHtml,
      iconOnly: true,
      variant: 'ghost',
      attr: ariaKey ? { 'aria-keyshortcuts': ariaKey } : undefined,
      onClick,
    });

  // Both icons, one shown by `data-playing`
  const play = createButton({
    label: 'Play',
    tooltip: 'Play or pause (Space)',
    icon: `<span class="${styles.playIcon}">${getSvgIcon('playFill')}</span><span class="${styles.pauseIcon}">${getSvgIcon('pause')}</span>`,
    iconOnly: true,
    variant: 'ghost',
    class: styles.play,
    attr: { 'aria-keyshortcuts': 'Space' },
    onClick: toggle,
  });
  const reverse = createButton({
    label: 'Reverse',
    icon: ICONS.reverse,
    iconOnly: true,
    variant: 'ghost',
    pressed: false,
    onPressedChange: (isReversed) => {
      transport.setSettings({ isReversed });
      onSettingsChange();
    },
  });
  /** A clip's alone: a graph has no way back and no end */
  const clipButtons = [
    makeButton("To the clip's start", 'Home', ICONS.toStart, () => goTo(0)),
    makeButton('A frame back', '←', ICONS.back, () => stepOn(-1), 'ArrowLeft'),
    makeButton("To the clip's end", 'End', ICONS.toEnd, () => goTo(transport.getDuration())),
    reverse,
  ];
  const controls = createButtonGroup({
    label: 'Transport',
    toolbar: true,
    buttons: [
      ...clipButtons.slice(0, 2),
      play,
      makeButton('A frame on', '→', ICONS.on, () => stepOn(1), 'ArrowRight'),
      ...clipButtons.slice(2),
    ],
  });

  const setMode = (mode: TransportMode) => {
    transport.setSettings({ mode });
    onSettingsChange();
  };
  const modes = createButtonGroup<Button>({
    label: 'Loop mode (L: the next one)',
    exclusive: true,
    buttons: TRANSPORT_MODES.map((mode) =>
      createButton({
        label: MODE_LABELS[mode],
        icon: ICONS[mode],
        iconOnly: true,
        variant: 'ghost',
        pressed: mode === DEFAULT_TRANSPORT.mode,
      })
    ),
    onChange: (index) => setMode(TRANSPORT_MODES[index]),
  });

  const travel = createButton({
    label: 'Travel',
    tooltip: 'Travel by the root motion, else in place (T)',
    icon: ICONS.travel,
    iconOnly: true,
    variant: 'ghost',
    pressed: false,
    focusableWhenDisabled: true,
    attr: { 'aria-keyshortcuts': 't' },
    onPressedChange: (isTravelling) => changeTravel(isTravelling),
  });
  const resetTravel = createButton({
    label: 'Back to the start',
    icon: ICONS.resetTravel,
    iconOnly: true,
    variant: 'ghost',
    focusableWhenDisabled: true,
    onClick: onTravelReset,
  });
  /** The user's change: the reset goes with it */
  const changeTravel = (isTravelling: boolean) => {
    resetTravel.setDisabled(!isTravelling, 'Plays in place');
    onTravelChange(isTravelling);
  };
  const rootMotion = createButtonGroup({
    label: 'Root motion',
    toolbar: true,
    buttons: [travel, resetTravel],
  });
  const chart = createClipCurvesChart();
  const clipSetField = createSelectField<string>({
    label: 'Clip set',
    options: () => clipSets.map((id) => ({ label: getClipSetLabel(id), value: id })),
    get: () => clipSet ?? '',
    set: (id) => (clipSet = id),
    onChange: (id) => onClipSetChange(id),
    placement: 'top',
    class: styles.clipSet,
  });

  const speed = createSlider({
    label: 'Speed',
    min: MIN_TRANSPORT_SPEED,
    max: MAX_TRANSPORT_SPEED,
    step: 0.05,
    unit: '×',
    default: DEFAULT_TRANSPORT.speed,
    get: () => transport.getSettings().speed,
    set: (value) => transport.setSettings({ speed: value }),
    onChange: (_, { last }) => {
      if (last) onSettingsChange();
    },
    class: styles.speed,
  });

  const timeline = createTimeline({
    label: 'Clip',
    range: { start: 0, end: 0 },
    loop: true,
    onTimeChange: (time, { last }) => {
      transport.setHeld(!last);
      transport.seek(time);
    },
    onLoopChange: (range, { last }) => {
      transport.setRange(range);
      if (last) onSettingsChange();
    },
    onViewChange: chart.setView,
    ...(onLanesChange && { onChange: onLanesChange }),
    ...(onSelectionChange && { onSelectionChange }),
    class: styles.timeline,
  });

  const cmp = CMP({
    tag: 'section',
    class: styles.transport,
    attr: { 'aria-label': 'Clip transport', 'data-empty': '' },
  });
  const bar = cmp.add({
    class: styles.transportBar,
    // A press on a button leaves the focus where it was, so the keys go on working
    listeners: [
      {
        type: 'mousedown',
        fn: (e: Event) => {
          if ((e.target as Element).closest('button')) e.preventDefault();
        },
      },
    ],
  });
  bar.add(controls.cmp);
  for (const group of [modes, rootMotion]) {
    group.cmp.elem.classList.add(styles.clipOnly);
    bar.add(group.cmp);
  }
  bar.add(speed.cmp);
  bar.add(clipSetField.cmp);
  const clipName = bar.add({ tag: 'span', class: styles.transportClip, text: '' });
  cmp.add(timeline.cmp);
  cmp.add(chart.cmp);
  cmp.add({
    tag: 'p',
    class: styles.transportEmpty,
    text: 'No clip is shown: pick one in the Clips tab.',
  });

  let isShownPlaying = false;
  const update = () => {
    if (!hasClip) return;
    if (!isGraph) {
      timeline.setTime(transport.getTime());
      chart.setTime(transport.getTime());
    }
    const isPlaying = transport.isPlaying();
    if (isPlaying === isShownPlaying) return;
    isShownPlaying = isPlaying;
    play.setLabel(isPlaying ? 'Pause' : 'Play');
    play.cmp.updateAttr({ 'data-playing': String(isPlaying) });
  };

  const keys: Record<string, (e: KeyboardEvent) => void> = {
    ' ': (e) => !e.repeat && toggle(),
    arrowleft: (e) => stepOn(e.shiftKey ? -LONG_STEP : -1),
    arrowright: (e) => stepOn(e.shiftKey ? LONG_STEP : 1),
    home: () => goTo(0),
    end: () => goTo(transport.getDuration()),
    l: (e) => {
      if (e.repeat) return;
      const next = (modes.getPressedIndex() + 1) % TRANSPORT_MODES.length;
      modes.setPressedIndex(next);
      setMode(TRANSPORT_MODES[next]);
    },
    t: (e) => {
      if (e.repeat || !canTravel) return;
      const isTravelling = !travel.isPressed();
      travel.setPressed(isTravelling);
      changeTravel(isTravelling);
    },
  };

  /** What shows: a clip, a graph, or nothing */
  const setShown = (name: string | null, isNextGraph: boolean) => {
    hasClip = name !== null;
    isGraph = isNextGraph;
    cmp.elem.toggleAttribute('data-empty', !hasClip);
    cmp.elem.toggleAttribute('data-graph', isGraph);
    for (const button of clipButtons) button.setDisabled(isGraph, 'A graph only plays on');
  };

  return {
    cmp,
    showGraph: (name) => {
      setShown(name, true);
      clipName.updateText(name);
      speed.setValue(transport.getSettings().speed, { silent: true });
      update();
    },
    showClip: (name) => {
      setShown(name, false);
      if (name === null) return;
      clipName.updateText(name);
      const settings = transport.getSettings();
      reverse.setPressed(settings.isReversed);
      modes.setPressedIndex(TRANSPORT_MODES.indexOf(settings.mode));
      speed.setValue(settings.speed, { silent: true });
      timeline.setRange({
        start: 0,
        end: transport.getDuration(),
        frameRate: transport.getFrameRate(),
      });
      timeline.setLoop(transport.getRange() ?? true);
      chart.setView(timeline.getView());
      update();
    },
    showRootMotion: (next) => {
      canTravel = next.canTravel;
      travel.setPressed(next.isTravelling && canTravel);
      travel.setDisabled(!canTravel, next.reason);
      resetTravel.setDisabled(!(next.isTravelling && canTravel), 'Plays in place');
    },
    showMetadata: (sets, setId, lanes) => {
      clipSets = sets;
      clipSet = setId;
      clipSetField.setHidden(!sets.length);
      clipSetField.refresh();
      timeline.setLanes(lanes);
    },
    showCurves: (rows, isShown) => {
      chart.setRows(rows, isShown);
      chart.setView(timeline.getView());
      chart.setTime(transport.getTime());
    },
    flash: (lane, item) => timeline.flash(lane, item),
    getSelected: () => timeline.getSelected(),
    setSelected: (selected) => timeline.setSelected(selected),
    refreshClipSets: () => clipSetField.refresh(),
    update,
    handleKey: (e) => {
      if (!hasClip || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      const key = e.key.toLowerCase();
      const act = keys[key];
      if (isGraph && !GRAPH_KEYS.has(key)) return;
      if (!act || !isViewKey(e)) return;
      e.preventDefault();
      act(e);
    },
  };
};
