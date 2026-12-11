## Listening

```ts
import { getEventChannel, onEvent } from 'aekasha';

// Every footstep notify of one character, until the scene exits
const off = onEvent(
  getEventChannel('animation.notify'),
  (event) => {
    if (event.notify === 'footL' || event.notify === 'footR') stampFootprint(event);
  },
  { entityId: heroEntityId, untilSceneExit: true }
);
```

- [`getEventChannel`](api:getEventChannel) gives a channel's handle by its name, and the name
  types the rest: the listener's `event` is an
  [`AnimationNotifyEvent`](api:AnimationNotifyEvent) here, and a name no channel has is a type
  error.
- [`onEvent`](api:onEvent) returns its remover. A listener hears the channel's events in the
  order the listeners were added; one added or removed while the channel is telling an event
  counts from the next event.
- **The event is borrowed.** The emitter passes the same object every time and fills it again for
  the next event, so it's valid during the call only: copy the fields you keep, never the object.
  It's typed `Readonly`.
- **`untilSceneExit: true`** removes the listener when the scene it was added in exits: the
  scene being loaded, when a scene file adds it, else the current one. A load that fails removes
  it too.

## Channels

A channel's name is `<owner>.<event>`: a feature's id for the engine's (`animation.notify`),
`toolkit.<event>` for the toolkit's and `app.<event>` for your app's. The channel is made the
first time its name is used and kept for the page's life, so look it up once, where your code
starts (a scene file, an install, a system's setup), not in a loop. Never at a module's top
level: a module does nothing when it's imported (see the
[smallest build](hub:features/smallest-build)), so it keeps the channel in a variable and looks
it up on first use.

### Declaring your own

A channel's event type is declared by merging into the engine's map of channels,
[`EngineEventMap`](api:EngineEventMap):

```ts
/** The app's own channel's event: a door opened */
export type DoorOpenedEvent = {
  /** The door's entity (so a listener can hear one door's) */
  entityId: number;
  door: string;
};

declare module 'aekasha' {
  interface EngineEventMap {
    'app.doorOpened': DoorOpenedEvent;
  }
}
```

- Merge through `'aekasha'` only, never through a path into the engine: a second path to the map
  drops every other merge's channels from the program.
- Give the event an `entityId` (a number) when it's about an entity: a listener can then hear only
  that entity's (below).
- Keep its fields plain data: numbers, strings, booleans. The debugger's recorder copies those.

## Emitting

```ts
import { emitEvent, getEventChannel, hasEventListeners } from 'aekasha';

const doorOpened = getEventChannel('app.doorOpened');
// One event object, reused for every event
const event: DoorOpenedEvent = { entityId: 0, door: '' };

const tellDoorOpened = (entityId: number, door: string) => {
  // Nothing to fill while nobody listens
  if (!hasEventListeners(doorOpened)) return;
  event.entityId = entityId;
  event.door = door;
  emitEvent(doorOpened, event);
};
```

- [`emitEvent`](api:emitEvent) tells the listeners **at once**, before it returns: the event is
  told when your code calls it, so you pick the moment, and a listener sees what your code has
  updated before the call.
- [`hasEventListeners`](api:hasEventListeners) is a field read. Check it before you fill the event
  or gather anything for it: an event nobody hears costs that one check.
- Reuse one event object: an event a frame is an object a frame for the garbage collector.
- A listener may emit on another channel (or the same one): that event is told inside the first
  one's call. The debug env warns once when it nests past 8 deep.

## One entity's events

`entityId` in [`onEvent`](api:onEvent)'s options tells only that entity's events. It's allowed
only on a channel whose event has an `entityId`, which the type checks. An entity's listeners are
kept apart, by entity, so a hundred characters each listening to their own footsteps don't each
try every character's: an emit looks up its event's entity only while the channel has a
listener per entity. The channel's own listeners are told first, then the entity's.

The listener isn't removed with its entity. Remove it when the entity goes, or add it with
`untilSceneExit` when the entity goes with the scene.

## Two clocks

The game runs on two clocks: the frame, which draws what's shown, and the fixed physics step,
which simulates. A channel's `domain` says which one its events are on:

- **`FRAME`** (every channel today): the presentation's events, for what's shown: sounds, decals,
  particles, the HUD. Told at once when emitted, whenever that is in the frame. A `FRAME` listener
  never writes the simulation (a body's position or velocity, an intent): see
  [Deterministic scene loads](hub:features/physics#deterministic-scene-loads).
- **`STEP`** (planned): the simulation's events, for game rules, missions and AI hearing a noise.
  Each will be stamped with its physics step and told at the next step, in the order emitted, so a
  replay tells the same events at the same steps.

A simulation event that's also shown goes through a `FRAME` channel once the drawn world has
caught up with it: `character.stepEvent` tells a landing in the frame the character is drawn
touching down, not in the physics step that found it, which can run a frame ahead.

## The engine's channels

Each engine channel is told at a fixed point of the frame, so a listener knows what's already
updated (the stages: [ECS](hub:features/ecs#systems-and-stages)):

| Channel                     | Event                                                                                                                       | Told                                                                                                       | A listener sees                                                                                                     |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `character.locomotionState` | [`CharacterLocomotionStateEvent`](api:CharacterLocomotionStateEvent): `entityId`, `character`, `state`, `prevState`         | In the physics step that changed the state (`APP_PHYSICS_STEP`, the controller's tick), on the main thread | That step's controller state, the body not yet stepped. It's in the simulation: write the intent, never the body    |
| `character.stepEvent`       | [`CharacterShownStepEvent`](api:CharacterShownStepEvent): `entityId`, `character`, `type`, `step`, `verticalSpeed`, `state` | `APP_RENDER_SYNC`, among the pose producers, once the drawn body reaches the step it happened in           | The body where it's drawn; not this frame's bones yet. `type` is `TAKE_OFF`, `LAND` or `STATE_ENTERED`              |
| `animation.clipEvent`       | [`AnimationClipEvent`](api:AnimationClipEvent): `type`, `entityId`, `importId`, `clip`                                      | `APP_RENDER_SYNC`, once every animated instance of the frame is posed                                      | Every instance's pose and bones this frame. A listener may play, stop or seek clips: the next frame shows it        |
| `animation.notify`          | [`AnimationNotifyEvent`](api:AnimationNotifyEvent): `notify`, `notifyId`, `time`, `weight`, `boneIndex`, `entityId`, …      | Right after the frame's clip events                                                                        | As a clip event. The notify's bone is at [`getBoneWorldMatrix`](api:getBoneWorldMatrix)`(entityId, boneIndex, out)` |

- A notify's `weight` is its clip's share of the pose when it's told (a step of a clip fading in
  is quieter), and `boneIndex` the bone its clip set names, -1 without one: see
  [Clip events and notifies](hub:features/animation#clip-events-and-notifies).
- A listener added to `character.stepEvent` hears the events from then on, not the ones the
  character had before.
- The older listener functions are the same channels: [`onAnimationNotify`](api:onAnimationNotify)
  and [`onAnimationClipEvent`](api:onAnimationClipEvent) listen to every instance's,
  [`onLocomotionStateChange`](api:onLocomotionStateChange) to one character's by its id.

## When a listener throws

- **In the debug env** each listener is called on its own: a throw is logged once per listener,
  with its channel and the place in your code that added it, and the other listeners are still
  told.
- **In production** nothing is wrapped: the throw reaches the emitter, as any exception would, and
  the listeners after it aren't told that event.

## Debugging

- **The Events tab** in the debug drawer lists every channel made so far: its listeners (its own
  and per entity), events a second and the listeners' time a frame, with "(2 threw)" on a channel
  whose listeners threw. A row's click lists its listeners, each with what it hears and where it
  was added, a link that opens the file in your editor.
- **The recorder** (the tab's **Record** toggle per channel) keeps the last 256 events of the
  recorded channels as copies: the frame, the time, the entity and a line describing it, filtered
  by channel, entity or text, paused, cleared or copied as JSON. It records with the tab closed and
  across scene loads.
- **World marks** (the tab's **Mark** toggle): each event's line drawn where it happened for half a
  second, a colour per channel. A notify is marked at its bone, a character's event at the
  character. The marks are debug text, so they need the [text](hub:features/text) feature.
- **The profiler's Events row** (F8, the Overview's App rows): "142 told/s · 4 of 6 channels heard ·
  0.04 ms", the listener calls a second, the channels with a listener and the listeners' time a
  frame.
- **An animated instance's window** shows its entity's last 8 notifies (see
  [Debugging](hub:features/animation#debugging) on the Animation page).

A channel's events are described and placed by its owner, so your own channels show the same
way. Register the description from debug code (see
[Write your own tab](hub:features/debug-suite#load-it-only-in-debug-builds)), so none of it ships:

```ts
import { ComponentType, getECSWorld } from 'aekasha';
import { registerEventChannelDebug } from 'aekasha/debug';

registerEventChannelDebug('app.doorOpened', {
  // The recorder's and the marks' line
  describe: ({ door }) => `${door} opened`,
  // Where the mark goes: false for no place
  position: ({ entityId }, out) => {
    const door = getECSWorld().getComponent(entityId, ComponentType.OBJECT3D)?.value;
    if (!door) return false;
    out.copy(door.position);
    return true;
  },
});
```

Without `describe`, a line lists the event's plain fields (`door: east`); without `position`, the
channel's Mark toggle is off.

::: dev-only The test bridge's events
The test bridge records channels for a test: `window.__AEK_TEST__.events.record(['animation.notify'])`
starts, and `events.take()` returns the copies since the last take (and how many were lost past
4,096). A scene runner script sets `window.__AEK_TEST_EVENTS__` to the channels to record them from
before the first load, and a scene's `events` setting in `devTools/verify/scenes.config.ts` counts
each channel's events over the probe's steps and keeps the counts in its baseline: see
[the scene runner](repo:devTools/verify/CLAUDE.md).
:::

## What it costs

- **Unheard, a check:** every engine emitter reads `hasEventListeners` first, so a channel nobody
  listens to fills nothing, queues nothing and calls nothing. The animation evaluator doesn't even
  test a clip's notifies then.
- **Heard, no allocation:** the event objects and the listener lists are reused; a list is copied
  only when a listener is added or removed.
- **Loaded with the first emitter:** nothing the engine's start runs imports the channels. They're
  in the first download with the [characters](hub:features/characters) feature (its system checks
  its channel every frame), else in the chunk of the first code that emits, and an app that emits
  nothing doesn't carry them.
- **Measured:** 100 characters on an animation graph, footstep notifies on their walk and run
  clips, and one listener reading every notify's weight and bone: 15.4 µs a character a frame
  with it (7.4 notifies told a frame) against 15.5 µs without, within the runs' spread
  (`devTools/bench/animationBench.ts`, the `graph` path, 5 runs each, AMD RDNA 3, December 2026).

## Key APIs

- [`getEventChannel`](api:getEventChannel), [`onEvent`](api:onEvent) with
  [`EventListenerOptions`](api:EventListenerOptions), [`emitEvent`](api:emitEvent) and
  [`hasEventListeners`](api:hasEventListeners).
- [`EngineEventMap`](api:EngineEventMap) (declare a channel), [`EventChannel`](api:EventChannel),
  [`EventOf`](api:EventOf) and [`EngineEventListener`](api:EngineEventListener).
- The engine's events: [`AnimationNotifyEvent`](api:AnimationNotifyEvent),
  [`AnimationClipEvent`](api:AnimationClipEvent),
  [`CharacterLocomotionStateEvent`](api:CharacterLocomotionStateEvent) and
  [`CharacterShownStepEvent`](api:CharacterShownStepEvent).
- [`registerEventChannelDebug`](api:registerEventChannelDebug) on `aekasha/debug`.

## Read more

- [Animation](hub:features/animation#clip-events-and-notifies): notifies, their weight and bone.
- [Characters](hub:features/characters#motion-facts): the step events a character keeps.
- The API reference: [`events/`](hub:documentation/aekasha/events) of `aekasha`.

::: claude-md
:::
