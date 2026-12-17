// p383 V8, Phase 5 (section 3)
/**
 * What the animation editor's evaluations tell: the event sink that keeps them from the channels
 * (the page's, so the suspended scene's listeners), and the last notifies and action events it took,
 * as the Animation section's recorders give them.
 */
import { getMainLoopFrame } from '../../../../kernel/loop/MainLoop';
import type {
  EventRecord,
  EventRecordValue,
} from '../../../../kernel/events/debug/_dbg__EventRecorder';
import { readStatsClock } from '../../../../utils/StatsClock';
import type { AnimationEventSink } from '../../AnimationEventSink';
import { describeAnimationAction } from '../_dbg__AnimationEventsDebug';
import { type AnimationSectionOptions, SHOWN_EVENTS } from '../_dbg__AnimationSection';

type SectionChannel = Parameters<NonNullable<AnimationSectionOptions['createRecorder']>>[0];

export type SandboxEvents = {
  sink: AnimationEventSink;
  /** The Animation section's recorder of a channel: what the sink took of it. */
  createRecorder: NonNullable<AnimationSectionOptions['createRecorder']>;
  /** Forgets them: another graph's. */
  clear: () => void;
};

/** Creates the sink and its records (see the file comment). */
export const createSandboxEvents = (): SandboxEvents => {
  const records: Record<SectionChannel, EventRecord[]> = {
    'animation.notify': [],
    'animation.action': [],
  };
  let seq = 0;
  const record = (
    channel: SectionChannel,
    event: Readonly<{ entityId: number } & Record<string, EventRecordValue>>,
    line: string
  ) => {
    const { entityId } = event;
    const list = records[channel];
    if (list.length === SHOWN_EVENTS) list.shift();
    list.push({
      seq: ++seq,
      frame: getMainLoopFrame(),
      timeMs: readStatsClock(),
      channel,
      entityId,
      line,
      // The event object is reused
      event: { ...event },
    });
  };
  return {
    sink: {
      clipEvent: () => {},
      notify: (event) => record('animation.notify', event, event.notify),
      action: (event) => record('animation.action', event, describeAnimationAction(event)),
    },
    createRecorder: (channel) => ({ getRecords: () => records[channel], dispose: () => {} }),
    clear: () => {
      records['animation.notify'].length = records['animation.action'].length = 0;
    },
  };
};
