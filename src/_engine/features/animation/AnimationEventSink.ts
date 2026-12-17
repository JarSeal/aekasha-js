// The evaluation's event sink (p383 V8): the clip events, notifies and action events go out on the
// kernel's channels, which are the page's, so an editor view evaluating a preview in a world of its
// own would tell the suspended scene's listeners, with an entity id of another world. While a sink is
// set they go to it instead. Debug builds only: `__AEK_DEBUG__` folds every read of it out of a
// production build.
import type { AnimationNotifyEvent } from './AnimationNotifies';
import type { AnimationActionEvent, AnimationClipEvent } from './AnimationTypes';

/**
 * What takes an evaluation's events in the channels' place. Each event object is reused, as a
 * listener's is.
 * @internal
 */
export type AnimationEventSink = {
  clipEvent: (event: Readonly<AnimationClipEvent>) => void;
  notify: (event: Readonly<AnimationNotifyEvent>) => void;
  action: (event: Readonly<AnimationActionEvent>) => void;
};

let sink: AnimationEventSink | null = null;

/**
 * The sink set now, null for the channels (always null in a production build).
 * @internal
 */
export const getAnimationEventSink = () => (__AEK_DEBUG__ ? sink : null);

/**
 * Runs an evaluation with `next` taking its clip events, notifies and action events: the channels
 * tell none of them, whoever listens. The sink before it is back when `evaluate` returns or throws.
 * @internal
 */
export const runWithAnimationEventSink = (next: AnimationEventSink, evaluate: () => void) => {
  const previous = sink;
  sink = next;
  try {
    evaluate();
  } finally {
    sink = previous;
  }
};
