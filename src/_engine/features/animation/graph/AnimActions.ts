// An animation graph's actions (p386 U17-U19): an AnimState names the action it plays (a
// `TRIGGER` Fact, `AnimStateDef.action`); `requestAnimationAction` sets that trigger at the next
// evaluations until an AnimState naming it starts or its wait runs out; the channel
// `animation.action` tells each action's `START`, its `END` or `CUT`, and a request's `REFUSED`.
// The runtime's switches note each layer's change here (`noteLayerSwitch`), each evaluation sets
// the waiting requests' triggers (`setRequestTriggers`) and resolves them after its layers
// (`resolveActionRequests`), and the evaluator tells the frame's queue after its notifies
// (`emitActionEvents`). The evaluator reaches it through the graph runtime's seam, never by import:
// this stays in the runtime's lazy chunk, so an app without a graph doesn't load it. The queue's
// slots are reused and filled only while the channel is heard (p379 E7); the requests resolve
// either way.
import { emitEvent, getEventChannel, hasEventListeners } from '../../../kernel/events/EventChannel';
import type { EventChannel } from '../../../kernel/events/EventTypes';
import { getAnimationEventSink } from '../AnimationEventSink';
import type { AnimationActionEvent } from '../AnimationTypes';
import { LAYER_VALUE, type AnimGraphInstance, type AnimLayerInstance } from './AnimGraphSeam';
import { SYNC_NUMBER, syncNumbers } from './SyncGroups';

/**
 * An action event's kind in the frame's queue, `AnimationActionEvent['type']`'s by index.
 * @internal
 */
export const ACTION_EVENT = { START: 0, END: 1, CUT: 2, REFUSED: 3 } as const;

const TYPES: readonly AnimationActionEvent['type'][] = ['START', 'END', 'CUT', 'REFUSED'];

let channel: EventChannel<'animation.action'> | undefined;
const getActionChannel = () => (channel ??= getEventChannel('animation.action'));

const queuedEntityIds: number[] = [];
const queuedTypes: number[] = [];
const queuedActions: string[] = [];
const queuedLayers: string[] = [];
const queuedStates: string[] = [];
let queuedCount = 0;
/** Whether the channel was heard (or a sink set) when the frame began: the queue is filled only
 * then */
let isHeard = false;
const event: AnimationActionEvent = {
  type: 'START',
  entityId: -1,
  action: '',
  layer: '',
  state: '',
};

const queueAction = (
  entityId: number,
  type: number,
  action: string,
  layer: string,
  state: string
) => {
  queuedEntityIds[queuedCount] = entityId;
  queuedTypes[queuedCount] = type;
  queuedActions[queuedCount] = action;
  queuedLayers[queuedCount] = layer;
  queuedStates[queuedCount] = state;
  queuedCount++;
};

/**
 * Reads whether anything hears the action events, once a frame before the instances run (a
 * debugger's force between frames queues by the last frame's).
 * @internal
 */
export const beginActionFrame = () => {
  isHeard = getAnimationEventSink() !== null || hasEventListeners(getActionChannel());
};

/**
 * Tells the sink (`AnimationEventSink.ts`), else the channel, the frame's queued action events, in
 * their order.
 * @internal
 */
export const emitActionEvents = () => {
  if (!queuedCount) return;
  const count = queuedCount;
  queuedCount = 0;
  const sink = getAnimationEventSink();
  const actionChannel = getActionChannel();
  for (let i = 0; i < count; i++) {
    event.type = TYPES[queuedTypes[i]];
    event.entityId = queuedEntityIds[i];
    event.action = queuedActions[i];
    event.layer = queuedLayers[i];
    event.state = queuedStates[i];
    if (sink) sink.action(event);
    else emitEvent(actionChannel, event);
  }
};

/**
 * Notes a layer's current AnimState changing: `left` the one it was (-1: none yet), `isEnded`
 * whether it was left at or past its end (a `ONCE` one at phase 1), `entered` the new one (the same
 * one entered again included). The action it played (`LAYER_VALUE.ACTION`) ends or is cut, the new
 * one's starts (marked in `actionStarts`, a request taken).
 * @internal
 */
export const noteLayerSwitch = (
  instance: AnimGraphInstance,
  layer: AnimLayerInstance,
  left: number,
  isEnded: boolean,
  entered: number
) => {
  const { values } = layer;
  const { states, name } = layer.layer;
  const { actions } = instance.graph;
  const previous = values[LAYER_VALUE.ACTION];
  if (previous >= 0 && left >= 0 && isHeard) {
    const type = isEnded ? ACTION_EVENT.END : ACTION_EVENT.CUT;
    queueAction(instance.entityId, type, actions[previous], name, states[left].name);
  }
  const next = states[entered].action;
  values[LAYER_VALUE.ACTION] = next;
  if (next < 0) return;
  instance.actionStarts[next] = 1;
  if (isHeard) {
    queueAction(instance.entityId, ACTION_EVENT.START, actions[next], name, states[entered].name);
  }
};

/**
 * Sets the triggers of the requests that wait, before an evaluation's expressions and rows, and
 * clears its started actions.
 * @internal
 */
export const setRequestTriggers = (instance: AnimGraphInstance) => {
  const { actionStarts } = instance;
  for (let i = 0; i < actionStarts.length; i++) actionStarts[i] = 0;
  if (!instance.actionsWaiting) return;
  const { actionWaits, values } = instance;
  const { actionTriggerSlots } = instance.graph;
  for (let i = 0; i < actionWaits.length; i++) {
    if (actionWaits[i] >= 0) values[actionTriggerSlots[i]] = 1;
  }
};

/**
 * After an evaluation's layers: each waiting request whose action started is taken; the others'
 * waits run down by the frame's `dt` (`syncNumbers[DT]`), and one past its wait is told `REFUSED`.
 * @internal
 */
export const resolveActionRequests = (instance: AnimGraphInstance) => {
  if (!instance.actionsWaiting) return;
  const { actionWaits, actionStarts } = instance;
  const dt = syncNumbers[SYNC_NUMBER.DT];
  for (let i = 0; i < actionWaits.length; i++) {
    const wait = actionWaits[i];
    if (!(wait >= 0)) continue;
    if (actionStarts[i]) {
      actionWaits[i] = -1;
      instance.actionsWaiting--;
      continue;
    }
    const left = wait - dt;
    if (left >= 0) {
      actionWaits[i] = left;
      continue;
    }
    actionWaits[i] = -1;
    instance.actionsWaiting--;
    if (isHeard) {
      queueAction(instance.entityId, ACTION_EVENT.REFUSED, instance.graph.actions[i], '', '');
    }
  }
};
