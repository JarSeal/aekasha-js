// p383 Phase 3
/**
 * The animation editor's clip curves, under the timeline on its time axis: a row per thing followed
 * (the root's ground speed and turn, each foot's height and ground speed with its contacts shaded
 * behind), each row's series over the part of the clip in the timeline's view, their values at the
 * playhead in the label column. Its columns are the timeline's: the label column, then the time
 * 24 px in from both ends (`--aek-timeline-label-width`, the timeline's inset). A row's SVG is
 * stretched to its box, so a resize redraws nothing; the curves are written again when the view or
 * the rows change, the playhead and the values when they change.
 */
import { CMP } from '../../../../ui/core/CMP';
import type { CMPHandle } from '../../../../ui/core/CMPTypes';
import type { TimelineRange } from '../../../../ui/data/timeline/TimelineTypes';
import { readCurveAt } from './_dbg__RootTravel';
import styles from './AnimationEditor.module.scss';

const SVG_NS = 'http://www.w3.org/2000/svg';
/** A row's SVG box: 1000 wide, 100 high, stretched */
const WIDTH = 1000;
const HEIGHT = 100;
/** Room at the top and the bottom, in the box's units */
const PAD = 10;

/** A curve of a row. */
export type CurveSeries = {
  /** Its name, said with its value */
  label: string;
  times: Float32Array;
  values: Float32Array;
  /** Its scale: drawn from the row's bottom (`min`) to its top (`max`) */
  min: number;
  max: number;
  /** Its colour, a CSS one */
  color: string;
  /** Its value's text at the playhead, from the value rounded by `step` */
  format: (value: number) => string;
  /** What its value is rounded to before it's written: its text changes only with it */
  step: number;
};

/** A row of curves. */
export type CurveRow = {
  /** Its key */
  id: string;
  label: string;
  series: readonly CurveSeries[];
  /** Spans shaded behind its curves (a foot's contacts), seconds; an `end` before its `start` runs
   * over the clip's end and on from its start */
  bands?: readonly { start: number; end: number }[];
  /** The clip's length, for a band across its end */
  duration?: number;
  /** A line across at a value of one of its series (the turn's 0, a foot's rest height) */
  zero?: { series: number; value: number };
};

export type ClipCurvesChart = {
  cmp: CMPHandle;
  /** The rows to draw (none: the message); hidden with `isShown` false. */
  setRows: (rows: readonly CurveRow[], isShown: boolean) => void;
  /** The part of the clip the timeline shows. */
  setView: (view: TimelineRange) => void;
  /** The playhead's time (every frame: it writes what changed). */
  setTime: (time: number) => void;
};

const createSvgPart = (tag: string, attr: Record<string, string>) => {
  const part = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attr)) part.setAttribute(key, value);
  return part;
};

const toY = (value: number, { min, max }: CurveSeries) =>
  HEIGHT - PAD - ((value - min) / (max - min || 1)) * (HEIGHT - 2 * PAD);

/** A series' points in the view */
const getPoints = (series: CurveSeries, view: TimelineRange) => {
  const span = view.end - view.start;
  if (!(span > 0)) return '';
  const { times, values } = series;
  const points: string[] = [];
  for (let k = 0; k < times.length; k++) {
    const x = ((times[k] - view.start) / span) * WIDTH;
    points.push(`${x.toFixed(1)},${toY(values[k], series).toFixed(2)}`);
  }
  return points.join(' ');
};

/** A row as drawn: its parts and the values its texts show */
type RowView = {
  row: CurveRow;
  svg: SVGSVGElement;
  lines: SVGPolylineElement[];
  texts: CMPHandle[];
  shown: number[];
};

/** Creates the chart, hidden until rows are given. */
export const createClipCurvesChart = (): ClipCurvesChart => {
  let views: RowView[] = [];
  let view: TimelineRange = { start: 0, end: 1 };
  let shownTime = NaN;

  const cmp = CMP({
    class: styles.curves,
    attr: { role: 'group', 'aria-label': 'Clip curves', hidden: '' },
  });
  const rowsBox = cmp.add({ class: styles.curvesRows });
  const headLayer = cmp.add({ class: styles.curvesHeadLayer });
  const head = headLayer.add({ class: styles.curvesHead });
  const empty = cmp.add({
    tag: 'p',
    class: styles.curvesEmpty,
    text: 'No root motion in this clip, and no feet to follow.',
  });

  /** A row's bands and curves in the view */
  const drawRow = ({ row, svg, lines }: RowView) => {
    for (const band of svg.querySelectorAll('rect')) band.remove();
    const span = view.end - view.start;
    if (!(span > 0)) return;
    const toX = (time: number) => ((time - view.start) / span) * WIDTH;
    const addBand = (start: number, end: number) =>
      svg.insertBefore(
        createSvgPart('rect', {
          class: styles.curvesBand,
          x: toX(start).toFixed(1),
          width: Math.max(0, toX(end) - toX(start)).toFixed(1),
          y: '0',
          height: String(HEIGHT),
        }),
        svg.firstChild
      );
    for (const { start, end } of row.bands ?? []) {
      if (end >= start) addBand(start, end);
      else {
        addBand(start, row.duration ?? start);
        addBand(0, end);
      }
    }
    row.series.forEach((series, i) => lines[i].setAttribute('points', getPoints(series, view)));
  };

  const makeRow = (row: CurveRow, index: number): RowView => {
    // On its own grid line: the playhead's layer spans the time column's rows, so auto-placement
    // would put a plot in the label column
    const gridRow = String(index + 1);
    const label = rowsBox.add({ class: styles.curvesLabel, style: { gridRow } });
    label.add({ tag: 'span', class: styles.curvesName, text: row.label });
    const texts = row.series.map((series) =>
      label.add({
        tag: 'span',
        class: styles.curvesValue,
        style: { '--_line': series.color },
        text: '',
      })
    );
    const plot = rowsBox.add({ class: styles.curvesPlot, style: { gridRow } });
    const svg = createSvgPart('svg', {
      viewBox: `0 0 ${WIDTH} ${HEIGHT}`,
      preserveAspectRatio: 'none',
      'aria-hidden': 'true',
    }) as SVGSVGElement;
    const zeroSeries = row.zero && row.series[row.zero.series];
    if (row.zero && zeroSeries) {
      const y = toY(row.zero.value, zeroSeries).toFixed(2);
      svg.append(
        createSvgPart('line', {
          class: styles.curvesZero,
          x1: '0',
          x2: String(WIDTH),
          y1: y,
          y2: y,
        })
      );
    }
    const lines = row.series.map((series) => {
      const line = createSvgPart('polyline', { class: styles.curvesLine }) as SVGPolylineElement;
      line.style.stroke = series.color;
      svg.append(line);
      return line;
    });
    plot.elem.append(svg);
    return { row, svg, lines, texts, shown: row.series.map(() => NaN) };
  };

  const setTime = (time: number) => {
    if (!views.length || time === shownTime) return;
    shownTime = time;
    const span = view.end - view.start;
    const at = span > 0 ? (time - view.start) / span : 0;
    head.elem.style.left = `${(at * 100).toFixed(3)}%`;
    head.elem.hidden = at < 0 || at > 1;
    // A text only when what it shows changed
    for (const rowView of views) {
      rowView.row.series.forEach((series, i) => {
        const value = readCurveAt(series.times, series.values, time);
        const rounded = Math.round(value / series.step) * series.step;
        if (rounded === rowView.shown[i]) return;
        rowView.shown[i] = rounded;
        rowView.texts[i].updateText(series.format(rounded));
      });
    }
  };

  return {
    cmp,
    setRows: (rows, isShown) => {
      cmp.elem.hidden = !isShown;
      rowsBox.removeChildren();
      views = rows.map(makeRow);
      cmp.elem.style.setProperty('--_rows', String(Math.max(1, views.length)));
      empty.elem.hidden = views.length > 0;
      headLayer.elem.hidden = !views.length;
      for (const rowView of views) drawRow(rowView);
      const time = shownTime;
      shownTime = NaN;
      if (!Number.isNaN(time)) setTime(time);
    },
    setView: (next) => {
      if (next.start === view.start && next.end === view.end) return;
      view = { start: next.start, end: next.end };
      for (const rowView of views) drawRow(rowView);
      const time = shownTime;
      shownTime = NaN;
      if (!Number.isNaN(time)) setTime(time);
    },
    setTime,
  };
};
