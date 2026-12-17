/**
 * The component library's timeline (the Hub's `features/ui-kit/data/` page, p383 Phase 2). Out of
 * `graphs.ts` for its size. Its times are fixed, so the screenshots hold: playing is a switch in
 * the box, off at the start.
 */
import { createTimeline } from 'aekasha/ui';
import { addLiveSwitch, createFrameLoop } from './graphs';
import { ID_PREFIX, addButton, addGroup, addKitRoot } from './page';
import type { Demo } from './page';

const TIMELINE_ID = (name: string) => `${ID_PREFIX}Timeline${name}`;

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
    onTimeChange: (next, { last }) => {
      isHeld = !last;
      time = next;
    },
  });
  clipPanel.append(clip.cmp.elem);
  let last = 0;
  const run = createFrameLoop(() => {
    const now = performance.now();
    const loop = clip.getLoop()!;
    if (!isHeld) time += Math.min(0.1, (now - last) / 1000);
    last = now;
    if (time > loop.end) time = loop.start + ((time - loop.end) % (loop.end - loop.start));
    clip.setTime(time);
  });
  addLiveSwitch(clipPanel, 'Play', (on) => {
    last = performance.now();
    run(on);
  });
  addButton(clipPanel, 'Zoom to the loop range', () => clip.setView(clip.getLoop()!));
  addButton(clipPanel, 'Show all of it', () => clip.setView(true));

  const longPanel = addPanel(root, 'A minute, counted in frames, without a loop bar');
  const long = createTimeline({
    id: TIMELINE_ID('Minute'),
    label: 'Cutscene',
    range: { start: 0, end: 60 },
    units: 'frames',
    time: 12,
  });
  longPanel.append(long.cmp.elem);
};

/** The timeline's demo by its box's key (`data-hub-demo`) */
export const TIMELINE_DEMOS: Record<string, Demo> = { timeline: initTimelineDemo };
