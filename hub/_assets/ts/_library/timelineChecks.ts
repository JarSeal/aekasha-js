/**
 * The timeline's checks (`timeline.ts`' demos): an item selected, a name open, and the keys of the
 * playhead, the loop range, the lanes and their editing. Playing is a switch no check turns on.
 */
import type { UiDemoChecks } from '../_componentChecks';

/** A demo timeline's part (`timeline.ts`' `TIMELINE_ID`) */
const PART = (name: string, selector: string) => `#hubDemoTimeline${name} ${selector}`;
const PLAYHEAD = '.aekTimeline__playheadHead';
const LOOP_START = '.aekTimeline__loopHandle[data-end="start"]';
const ITEM = (name: string) => `[role="option"][aria-label^="${name}"]`;

/** The timeline's checks by its demos' keys (`data-hub-demo`) */
export const TIMELINE_CHECKS: Record<string, UiDemoChecks> = {
  timeline: {
    states: [
      {
        name: 'a span across the end selected',
        steps: [{ clickInBox: PART('Clip', ITEM('Left foot')) }],
      },
    ],
    keyboard: [
      {
        name: 'the playhead: the arrows by frames, Home and End, + and 0 the zoom',
        steps: [
          { focusInBox: PART('Clip', PLAYHEAD) },
          {
            expectAttr: PART('Clip', PLAYHEAD),
            name: 'aria-valuetext',
            value: '0.50 seconds, frame 15',
          },
          { press: 'ArrowRight' },
          {
            expectAttr: PART('Clip', PLAYHEAD),
            name: 'aria-valuetext',
            value: '0.53 seconds, frame 16',
          },
          { press: 'Shift+ArrowLeft' },
          {
            expectAttr: PART('Clip', PLAYHEAD),
            name: 'aria-valuetext',
            value: '0.20 seconds, frame 6',
          },
          { press: 'End' },
          { expectText: PART('Clip', '.aekTimeline__frames'), text: 'f 48' },
          { press: 'Home' },
          { expectText: PART('Clip', '.aekTimeline__seconds'), text: '0.00 s' },
          { press: '+' },
          { press: '0' },
          { expectFocus: PART('Clip', PLAYHEAD) },
        ],
      },
      {
        name: 'the loop range’s ends, each kept a frame from the other',
        steps: [
          { focusInBox: PART('Clip', PLAYHEAD) },
          { press: 'Tab' },
          { expectFocus: PART('Clip', LOOP_START) },
          { press: 'End' },
          {
            expectAttr: PART('Clip', LOOP_START),
            name: 'aria-valuetext',
            value: '1.17 seconds, frame 35',
          },
          { press: 'Home' },
          {
            expectAttr: PART('Clip', LOOP_START),
            name: 'aria-valuetext',
            value: '0.00 seconds, frame 0',
          },
        ],
      },
      {
        name: 'a tab stop a lane, the arrows between items and lanes, each selecting',
        steps: [
          { focusInBox: PART('Clip', ITEM('footL')) },
          { press: 'ArrowRight' },
          { expectFocus: ITEM('footR') },
          { press: 'ArrowDown' },
          { expectFocus: ITEM('footstep, 0.90') },
          {
            expectAttr: PART('Clip', ITEM('footstep, 0.90')),
            name: 'aria-selected',
            value: 'true',
          },
          { press: 'Tab' },
          { expectFocus: ITEM('Left foot') },
          { press: 'Alt+ArrowUp' },
          { expectFocus: ITEM('Left foot, 1.50 to 0.80') },
        ],
      },
    ],
  },
  timelineEdit: {
    states: [
      {
        name: 'a point selected',
        steps: [{ clickInBox: PART('Edited', ITEM('footR')) }],
      },
    ],
    keyboard: [
      {
        name: 'Alt + the arrows move, Delete, Enter adds with its name, Escape doesn’t',
        steps: [
          { focusInBox: PART('Edited', ITEM('footR')) },
          { press: 'ArrowLeft' },
          { expectFocus: ITEM('footL, 0.10 seconds, frame 3') },
          { press: 'Alt+ArrowRight' },
          { expectFocus: ITEM('footL, 0.13 seconds, frame 4') },
          { press: 'Delete' },
          { expectFocus: ITEM('footR') },
          { expectCount: PART('Edited', ITEM('footL')), count: 0 },
          { press: 'Enter' },
          { expectFocus: '.aekTimeline__name' },
          { type: 'clap' },
          { press: 'Enter' },
          { expectFocus: ITEM('clap, 0.50 seconds, frame 15') },
          { press: 'F2' },
          { expectValue: '.aekTimeline__name', value: 'clap' },
          { type: 'snap' },
          { press: 'Escape' },
          { expectFocus: ITEM('clap') },
          { press: 'ArrowDown' },
          { press: 'ArrowDown' },
          { press: 'Alt+ArrowDown' },
          { expectFocus: ITEM('Left foot, 1.50 to 0.77') },
        ],
      },
    ],
  },
};
