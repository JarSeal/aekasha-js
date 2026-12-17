// A time the user moves on the timeline (p383 V2): the playhead and the loop range's ends, each an
// APG slider. Its keys, its ARIA and what a gesture reports.
import { listenStepKeys } from '../../forms/NumberSteps';
import { createElem, writeAttr } from '../CollectionParts';
import { getFrame, getKeyFrames, stepFrames } from './TimelineMath';
import type { TimelineRange } from './TimelineTypes';

/**
 * A time as assistive tech says it: "0.50 seconds, frame 15"
 * @internal
 */
export const getSpokenTime = (time: number, frameRate: number) =>
  `${time.toFixed(2)} seconds, frame ${getFrame(time, frameRate)}`;

/**
 * A gesture's reports: `move()` after each change it made, `end()` once at its end, which reports
 * only when something moved.
 * @internal
 */
export const createGesture = (report: (last: boolean) => void) => {
  let hasMoved = false;
  return {
    move: () => {
      hasMoved = true;
      report(false);
    },
    end: () => {
      if (!hasMoved) return;
      hasMoved = false;
      report(true);
    },
  };
};

/**
 * Makes a time's slider element with its keys: the arrows by a frame, Shift by 10, PageUp and
 * PageDown by 10, Home and End to its own ends.
 * @internal
 */
export const createTimeSlider = (props: {
  class: string;
  label: string;
  getFrameRate: () => number;
  get: () => number;
  /** Where it may go */
  getLimits: () => TimelineRange;
  /** A key's move */
  onKeyMove: (time: number) => void;
  /** The key's end (its keyup, a blur) */
  onKeyEnd: () => void;
}) => {
  const elem = createElem('span', props.class);
  elem.setAttribute('role', 'slider');
  elem.setAttribute('tabindex', '0');
  elem.setAttribute('aria-label', props.label);

  const getKeyTime = (e: KeyboardEvent) => {
    const limits = props.getLimits();
    if (e.key === 'Home') return limits.start;
    if (e.key === 'End') return limits.end;
    const frames = getKeyFrames(e);
    return frames === null ? null : stepFrames(props.get(), frames, props.getFrameRate(), limits);
  };

  const keys = listenStepKeys(elem, {
    getStep: (e) => {
      const time = getKeyTime(e);
      return time === null ? null : () => props.onKeyMove(time);
    },
    commit: props.onKeyEnd,
    isDisabled: () => false,
  });

  return {
    elem,
    /** Writes its value's ARIA, what changed of it */
    writeAria: () => {
      const limits = props.getLimits();
      const time = props.get();
      writeAttr(elem, 'aria-valuemin', String(limits.start));
      writeAttr(elem, 'aria-valuemax', String(limits.end));
      writeAttr(elem, 'aria-valuenow', String(time));
      writeAttr(elem, 'aria-valuetext', getSpokenTime(time, props.getFrameRate()));
    },
    dispose: keys.dispose,
  };
};
