/**
 * The component library's timeline (the Hub's `features/ui-kit/data/` page, p383 Phase 2). Out of
 * `graphs.ts` for its size. Its times are fixed, so the screenshots hold: playing is a switch in
 * the box, off at the start.
 */
import { createTimeline } from 'aekasha/ui';
import type { TimelineItem, TimelineLane } from 'aekasha/ui';
import { addLiveSwitch, createFrameLoop } from './graphs';
import { ID_PREFIX, addButton, addGroup, addKitRoot } from './page';
import type { Demo } from './page';

const TIMELINE_ID = (name: string) => `${ID_PREFIX}Timeline${name}`;

/** A walk's metadata, as a clip set holds it: each foot down once, the left one across the end */
const WALK_LANES: TimelineLane[] = [
  {
    id: 'markers',
    label: 'Sync markers',
    items: [
      { id: 'left', time: 0.1, label: 'footL' },
      { id: 'right', time: 0.9, label: 'footR' },
    ],
  },
  {
    id: 'notifies',
    label: 'Notifies',
    items: [
      { id: 'left', time: 0.1, label: 'footstep' },
      { id: 'cloth', time: 0.55, label: 'cloth' },
      { id: 'right', time: 0.9, label: 'footstep' },
    ],
  },
  { id: 'leftFoot', label: 'Left foot', items: [{ id: 'down', time: 1.5, end: 0.8 }] },
  {
    id: 'rightFoot',
    label: 'Right foot',
    items: [{ id: 'down', time: 0.7, end: 1.55, label: 'planted' }],
  },
];

/** A cutscene's lanes: more than the box shows, with a colour and a mark of their own */
const CUTSCENE_LANES: TimelineLane[] = [
  {
    id: 'camera',
    label: 'Camera',
    items: [
      { id: 'wide', time: 0, end: 14, label: 'Wide' },
      { id: 'close', time: 14, end: 31, label: 'Close up' },
      { id: 'crane', time: 31, end: 60, label: 'Crane out' },
    ],
  },
  {
    id: 'dialogue',
    label: 'Dialogue',
    items: [
      { id: 'ask', time: 16, end: 21, label: '“Who built this?”' },
      { id: 'answer', time: 23, end: 30, label: '“Nobody remembers.”' },
    ],
  },
  { id: 'music', label: 'Music', items: [{ id: 'theme', time: 4, end: 52, label: 'Theme' }] },
  {
    id: 'lights',
    label: 'Lights',
    items: [
      { id: 'dim', time: 14, label: 'dim' },
      { id: 'dawn', time: 33, label: 'dawn' },
    ],
  },
  {
    id: 'cues',
    label: 'Cues',
    color: 'var(--aek-danger)',
    shape: 'circle',
    items: [{ id: 'door', time: 31, label: 'door opens' }],
  },
];

/** A labelled row on the surface the timeline sits on */
const addPanel = (root: HTMLElement, label: string) => {
  const group = addGroup(root, label);
  group.classList.add('hubDemoGraphs');
  return group;
};

const initTimelineDemo: Demo = (box) => {
  const root = addKitRoot(box);
  const clipPanel = addPanel(root, 'A clip of 1.6 s at 30 frames a second, a part of it looped');
  let isHeld = false;
  let time = 0.5;
  const clip = createTimeline({
    id: TIMELINE_ID('Clip'),
    label: 'Walk clip',
    range: { start: 0, end: 1.6 },
    time,
    loop: { start: 0.3, end: 1.2 },
    lanes: WALK_LANES,
    onTimeChange: (next, { last }) => {
      isHeld = !last;
      time = next;
    },
  });
  clipPanel.append(clip.cmp.elem);

  /** Flashes what the playhead passed */
  const flashPassed = (from: number, to: number) => {
    for (const lane of WALK_LANES) {
      for (const item of lane.items) {
        if (item.time > from && item.time <= to) clip.flash(lane.id, item.id);
      }
    }
  };
  let last = 0;
  const run = createFrameLoop(() => {
    const now = performance.now();
    const step = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (isHeld) return;
    const loop = clip.getLoop()!;
    const from = time;
    time += step;
    flashPassed(from, Math.min(time, loop.end));
    if (time > loop.end) {
      time = loop.start + ((time - loop.end) % (loop.end - loop.start));
      flashPassed(loop.start, time);
    }
    clip.setTime(time);
  });
  addLiveSwitch(clipPanel, 'Play', (on) => {
    last = performance.now();
    run(on);
  });
  addButton(clipPanel, 'Zoom to the loop range', () => clip.setView(clip.getLoop()!));
  addButton(clipPanel, 'Show all of it', () => clip.setView(true));

  const longPanel = addPanel(
    root,
    'A minute, counted in frames, without a loop bar, its lanes scrolled'
  );
  longPanel.style.setProperty('--aek-timeline-max-height', '108px');
  const long = createTimeline({
    id: TIMELINE_ID('Minute'),
    label: 'Cutscene',
    range: { start: 0, end: 60 },
    units: 'frames',
    time: 12,
    lanes: CUTSCENE_LANES,
    selected: { lane: 'camera', item: 'close' },
  });
  longPanel.append(long.cmp.elem);
};

const initTimelineEditDemo: Demo = (box) => {
  const root = addKitRoot(box);
  const editPanel = addPanel(root, 'A clip’s lanes, editable');
  let lanes: TimelineLane[] = WALK_LANES.map((lane) => ({
    ...lane,
    editable: true,
    named: !lane.id.endsWith('Foot'),
    adds: lane.id.endsWith('Foot') ? 'span' : 'point',
    wraps: true,
  }));
  const undos: TimelineLane[][] = [];
  const setItems = (id: string, items: readonly TimelineItem[]) =>
    lanes.map((lane) => (lane.id === id ? { ...lane, items } : lane));
  const status = document.createElement('p');
  status.className = 'hubDemoLine';
  status.textContent = 'No edit yet';
  const edited = createTimeline({
    id: TIMELINE_ID('Edited'),
    label: 'Edited walk clip',
    range: { start: 0, end: 1.6 },
    time: 0.5,
    lanes,
    onChange: (items, { lane, item, action, prev, last }) => {
      // One undo step a gesture
      if (last) undos.push(setItems(lane, prev));
      lanes = setItems(lane, items);
      status.textContent = `${action} ${lane} / ${item}${last ? '' : ' …'}`;
    },
  });
  editPanel.append(edited.cmp.elem, status);
  addButton(editPanel, 'Undo', () => {
    lanes = undos.pop() ?? lanes;
    edited.setLanes(lanes);
    status.textContent = `${undos.length} to undo`;
  });
};

/** The timeline's demos by their box's key (`data-hub-demo`): editing in a box of its own */
export const TIMELINE_DEMOS: Record<string, Demo> = {
  timeline: initTimelineDemo,
  timelineEdit: initTimelineEditDemo,
};
