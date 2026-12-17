// The timeline's zoom and scroll (p383 V2): the part of the range in view. The box scrolls
// natively: its content is the box's width times the zoom (`--_zoom`), and everything on it is
// placed in percents, so a scroll writes nothing and a zoom one property.
import type { TimelineRange } from './TimelineTypes';
import { clamp } from './TimelineMath';

/** The track's width until it's measured (and where nothing measures it), px */
const UNMEASURED_WIDTH = 600;
/** Where a page turned by the playhead puts it, from the view's edge (a share of the view) */
const PAGE_INSET = 0.05;

/**
 * What a timeline's view moves and asks.
 * @internal
 */
export type TimelineViewProps = {
  /** The scrolling box */
  scroller: HTMLElement;
  /** The element whose width follows `--_zoom` */
  content: HTMLElement;
  /** The element the range is drawn across: its width is measured, its left is time's start */
  track: HTMLElement;
  getRange: () => TimelineRange;
  /** The closest zoom for a track this wide unzoomed */
  getMaxZoom: (width: number) => number;
  /** The view changed; `isRescaled` when a second's width did too, not only the scroll */
  onChange: (isRescaled: boolean) => void;
};

/**
 * Makes a timeline's view.
 * @internal
 */
export const createTimelineView = (props: TimelineViewProps) => {
  const { scroller, content, track } = props;
  let zoom = 1;
  let start = props.getRange().start;
  /** The track's width at zoom 1, px */
  let width = UNMEASURED_WIDTH;
  /** The scroll last written: its own scroll event changes nothing */
  let writtenLeft = 0;

  const getDuration = () => {
    const range = props.getRange();
    return Math.max(0, range.end - range.start);
  };
  const getSpan = () => getDuration() / zoom;

  /** Writes the zoom and the scroll */
  const apply = (isRescaled: boolean) => {
    const range = props.getRange();
    start = clamp(start, range.start, Math.max(range.start, range.end - getSpan()));
    if (isRescaled) content.style.setProperty('--_zoom', String(zoom));
    const duration = getDuration();
    writtenLeft = duration > 0 ? ((start - range.start) / duration) * width * zoom : 0;
    scroller.scrollLeft = writtenLeft;
    props.onChange(isRescaled);
  };

  /** Zooms, the time `about` staying where it's drawn */
  const zoomAbout = (about: number, factor: number) => {
    const next = clamp(zoom * factor, 1, props.getMaxZoom(width));
    if (next === zoom) return;
    start = about - (about - start) * (zoom / next);
    zoom = next;
    apply(true);
  };

  const onScroll = () => {
    const duration = getDuration();
    if (duration <= 0 || Math.abs(scroller.scrollLeft - writtenLeft) < 1) return;
    writtenLeft = scroller.scrollLeft;
    start = props.getRange().start + (writtenLeft / (width * zoom)) * duration;
    props.onChange(false);
  };

  const getTimeAt = (clientX: number) => {
    const rect = track.getBoundingClientRect();
    return (
      props.getRange().start +
      (rect.width > 0 ? (clientX - rect.left) / rect.width : 0) * getDuration()
    );
  };

  const onWheel = (e: WheelEvent) => {
    // A trackpad's pinch comes with ctrlKey; without one the wheel scrolls
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    e.stopPropagation();
    const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    zoomAbout(getTimeAt(e.clientX), Math.exp(-clamp(delta, -50, 50) * 0.005));
  };

  let observer: ResizeObserver | null = null;
  if (typeof ResizeObserver !== 'undefined') {
    observer = new ResizeObserver((entries) => {
      const measured = entries[entries.length - 1].contentRect.width / zoom;
      // Hidden, it has no width: the last one stays
      if (measured <= 0 || Math.abs(measured - width) < 0.01) return;
      width = measured;
      zoom = clamp(zoom, 1, props.getMaxZoom(width));
      apply(true);
    });
    observer.observe(track);
  }
  scroller.addEventListener('scroll', onScroll, { passive: true });
  scroller.addEventListener('wheel', onWheel, { passive: false });
  content.style.setProperty('--_zoom', '1');

  return {
    getTimeAt,
    zoomAbout,
    /** A second's width, px */
    getPxPerSecond: () => {
      const span = getSpan();
      return span > 0 ? width / span : width;
    },
    getStart: () => start,
    getEnd: () => start + getSpan(),
    /** Shows a part of the range (null: all of it) */
    show: (view: TimelineRange | null) => {
      const range = props.getRange();
      const duration = getDuration();
      const span = view ? Math.max(0, view.end - view.start) : duration;
      zoom = clamp(span > 0 ? duration / span : Infinity, 1, props.getMaxZoom(width));
      // The zoom's limits may show more or less than asked: around its middle
      start = view ? (view.start + view.end - getSpan()) / 2 : range.start;
      apply(true);
    },
    /** Scrolls the least that brings a time into view (a key's or a drag's move) */
    reveal: (time: number) => {
      const end = start + getSpan();
      if (time >= start && time <= end) return;
      start = time < start ? time : time - getSpan();
      apply(false);
    },
    /** Turns the page under a playhead that left the view by itself; one that was already out of it
     * (the user scrolled away) is let go */
    follow: (from: number, time: number) => {
      const span = getSpan();
      const end = start + span;
      if (zoom === 1 || from < start || from > end || (time >= start && time <= end)) return;
      // A small step back is a reversed playback's; a far one a loop's, which goes on forward
      const isReversed = time < start && from - time < span * 0.1;
      start = isReversed ? time - span * (1 - PAGE_INSET) : time - span * PAGE_INSET;
      apply(false);
    },
    dispose: () => {
      observer?.disconnect();
      observer = null;
      scroller.removeEventListener('scroll', onScroll);
      scroller.removeEventListener('wheel', onWheel);
    },
  };
};

/**
 * A view `createTimelineView` made.
 * @internal
 */
export type TimelineView = ReturnType<typeof createTimelineView>;
