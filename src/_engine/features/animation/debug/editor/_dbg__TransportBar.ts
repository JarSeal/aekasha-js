// p383 Phase 3
/**
 * The animation editor's transport bar, over the selector's cards: the clip's buttons (its ends, a
 * frame back and on, play, reverse, the loop mode), its speed, and the timeline with its playhead
 * and the part that plays. It shows the transport (`_dbg__Transport.ts`), which the view moves on:
 * `update` every frame, `showClip` when the clip changed.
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
import { createSlider } from '../../../../ui/forms/Slider';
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
} as const;

const MODE_LABELS: Record<TransportMode, string> = {
  LOOP: 'Loop',
  PING_PONG: 'Ping-pong',
  ONCE: 'Once',
};

/** A clip's frames a key with Shift moves by */
const LONG_STEP = 10;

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
const isViewKey = ({ target }: KeyboardEvent) => {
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
};

export type TransportBar = {
  cmp: CMPHandle;
  /** Shows the transport's clip under its name; null for none. */
  showClip: (name: string | null) => void;
  /** Shows the transport's time and whether it plays (every frame: it writes what changed). */
  update: () => void;
  /** Takes a keydown when it's one of the transport's. */
  handleKey: (e: KeyboardEvent) => void;
};

/** Creates the transport bar (see the file comment). */
export const createTransportBar = ({
  transport,
  onSettingsChange,
}: TransportBarOpts): TransportBar => {
  let hasClip = false;

  const toggle = () => {
    if (transport.isPlaying()) transport.pause();
    else transport.play();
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
  const controls = createButtonGroup({
    label: 'Transport',
    toolbar: true,
    buttons: [
      makeButton("To the clip's start", 'Home', ICONS.toStart, () => goTo(0)),
      makeButton('A frame back', '←', ICONS.back, () => transport.step(-1), 'ArrowLeft'),
      play,
      makeButton('A frame on', '→', ICONS.on, () => transport.step(1), 'ArrowRight'),
      makeButton("To the clip's end", 'End', ICONS.toEnd, () => goTo(transport.getDuration())),
      reverse,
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
  bar.add(modes.cmp);
  bar.add(speed.cmp);
  const clipName = bar.add({ tag: 'span', class: styles.transportClip, text: '' });
  cmp.add(timeline.cmp);
  cmp.add({
    tag: 'p',
    class: styles.transportEmpty,
    text: 'No clip is shown: pick one in the Clips tab.',
  });

  let isShownPlaying = false;
  const update = () => {
    if (!hasClip) return;
    timeline.setTime(transport.getTime());
    const isPlaying = transport.isPlaying();
    if (isPlaying === isShownPlaying) return;
    isShownPlaying = isPlaying;
    play.setLabel(isPlaying ? 'Pause' : 'Play');
    play.cmp.updateAttr({ 'data-playing': String(isPlaying) });
  };

  const keys: Record<string, (e: KeyboardEvent) => void> = {
    ' ': (e) => !e.repeat && toggle(),
    arrowleft: (e) => transport.step(e.shiftKey ? -LONG_STEP : -1),
    arrowright: (e) => transport.step(e.shiftKey ? LONG_STEP : 1),
    home: () => goTo(0),
    end: () => goTo(transport.getDuration()),
    l: (e) => {
      if (e.repeat) return;
      const next = (modes.getPressedIndex() + 1) % TRANSPORT_MODES.length;
      modes.setPressedIndex(next);
      setMode(TRANSPORT_MODES[next]);
    },
  };

  return {
    cmp,
    showClip: (name) => {
      hasClip = name !== null;
      cmp.elem.toggleAttribute('data-empty', !hasClip);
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
      update();
    },
    update,
    handleKey: (e) => {
      if (!hasClip || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      const act = keys[e.key.toLowerCase()];
      if (!act || !isViewKey(e)) return;
      e.preventDefault();
      act(e);
    },
  };
};
