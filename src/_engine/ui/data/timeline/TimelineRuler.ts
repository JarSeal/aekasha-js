// The timeline's ruler (p383 V2): its labelled ticks, only those in view and one step around it,
// in elements kept from one draw to the next. The marks between two are the tick's own background,
// so a tick is one element.
import { createElem } from '../CollectionParts';
import { formatRulerTick, getRulerStep } from './TimelineMath';
import type { TimelineRange, TimelineUnits } from './TimelineTypes';

type Tick = { elem: HTMLElement; text: Text };

/**
 * Makes a ruler's ticks in its track.
 * @internal
 */
export const createTimelineRuler = (track: HTMLElement) => {
  const ticks: Tick[] = [];
  let shownCount = 0;
  /** The last draw's: the first tick, the count and what they were placed by */
  let drawnKey = '';

  const getTick = (index: number) => {
    const kept = ticks[index];
    if (kept) return kept;
    const elem = createElem('span', 'aekTimeline__tick');
    const label = createElem('span', 'aekTimeline__tickLabel');
    const text = document.createTextNode('');
    label.append(text);
    elem.append(label);
    track.append(elem);
    const tick = { elem, text };
    ticks.push(tick);
    return tick;
  };

  return {
    /** Draws the ticks of a view; nothing when the same ones are drawn */
    draw: (props: {
      range: TimelineRange;
      frameRate: number;
      units: TimelineUnits;
      viewStart: number;
      viewEnd: number;
      pxPerSecond: number;
    }) => {
      const { range, frameRate, units } = props;
      const perSecond = units === 'frames' ? frameRate : 1;
      const step = getRulerStep(units, props.pxPerSecond / perSecond);
      const start = range.start * perSecond;
      const end = range.end * perSecond;
      const first = Math.max(
        Math.ceil(start / step.step - 1e-6),
        Math.floor((props.viewStart * perSecond) / step.step) - 1
      );
      const last = Math.min(
        Math.floor(end / step.step + 1e-6),
        Math.ceil((props.viewEnd * perSecond) / step.step) + 1
      );
      const count = Math.max(0, last - first + 1);
      const key = `${units} ${step.step} ${first} ${count} ${start} ${end}`;
      if (key === drawnKey) return;
      drawnKey = key;
      const duration = end - start;
      const toPercent = (value: number) => (duration > 0 ? (value / duration) * 100 : 0);
      for (let i = 0; i < count; i++) {
        const value = (first + i) * step.step;
        const { elem, text } = getTick(i);
        elem.style.left = `${toPercent(value - start)}%`;
        elem.style.width = `${toPercent(step.step)}%`;
        elem.style.setProperty('--_parts', String(step.parts));
        // The last tick's marks stop at the range's end
        const cut = Math.max(0, (value + step.step - end) / step.step) * 100;
        elem.style.setProperty('--_cut', `${cut}%`);
        text.data = formatRulerTick(value, step);
        if (i >= shownCount) elem.removeAttribute('hidden');
      }
      for (let i = count; i < shownCount; i++) ticks[i].elem.setAttribute('hidden', '');
      shownCount = count;
    },
  };
};
