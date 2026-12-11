Status: implemented (Phases 1-6)
Category: Kernel, Animation
Epic: p380_animation-epic.md
Blocks: p425_game-events-missions-and-save-games.md
Related: `src/_engine/features/animation/CLAUDE.md` (the clip events and notifies this plan puts on channels), `src/_engine/features/character/CLAUDE.md` (the step event ring, `onLocomotionStateChange`), `src/_engine/kernel/loop/PresentationClock.ts` (`readPresentationStep`: when a step event is shown), `src/_engine/features/decals/CLAUDE.md` (the example's footprints), `src/_engine/debug/CLAUDE.md` (drawer tabs, the stats sources, the test bridge), p990_follow-ups-from-done-plans.md (`getSurfaceAt`: which ground a footstep falls on, for its sound and decal), p428_character-determinism-in-worker-targets.md (step-stamped events in the worker targets: what the `STEP` domain waits on)

# Engine Events

A typed event channel in the kernel, so that one system tells others what happened without either
importing the other: a feature to a feature, a feature to the toolkit or the app, the app to
itself. Its first channels are animation's: a footstep notify that a sound system (later) and a
footprint decal (here) both hear. Cheap enough for per-frame use by a hundred characters, nothing
at all while nobody listens, and with debugging tools to see what fired, when and where.

## Goal

- **One way to send and hear events**, typed by declaration merging (`EngineEventMap`), so the
  engine, the toolkit and the app add their own channels and a listener's payload is typed from
  the channel's name.
- **Two clocks, said by the channel.** Per frame (`FRAME`: presentation, what's shown: sounds,
  decals, particles, UI) built here; per physics step (`STEP`: simulation, deterministic: missions,
  AI hearing a noise) shaped here and built by p425.
- **The first channels:** animation's notifies and clip events, the character's locomotion state
  changes and its step events (take-off, landing) as they're shown. The existing `on*` functions
  stay, as wrappers.
- **Notifies say where and how much:** the clip's weight when told (a volume), and an optional
  bone, so a listener knows which foot.
- **Debugging:** an Events tab (channels, listeners, rates, a recorder of the last events), a
  stats source, events marked in the world where they happened, a listener's error named by its
  channel, and the test bridge's recorder for the scene runner.
- **An example:** footprint decals and a sound blip on a walking character's footsteps.

## Non-goals

- **A sound system.** It's a later plan, and this plan's first real user. The example's blip is
  app code on WebAudio, marked for that plan to replace (Phase 4): the example scene becomes the
  sound system's example too.
- **The `STEP` domain's delivery** (p425: game events, with missions and save games). This plan
  fixes its shape (E4) so p425 adds it without changing the `FRAME` API.
- **Moving every existing listener onto channels.** Only the four channels of Phase 2. The rest
  (`onSkyBoxChange`, `onFogChange`, scene enters, the DOM-driven ones) stay as they are: they fire
  rarely and nothing needs them on a channel yet. Collision events are simulation, p425's.
- **Network replication of events** (p511).

## Grounding (2026-12-10, on `p384_animation-graph` after p384 Phase 3)

- **No generic channel.** The engine has 29 `on*` / `registerOn*` listener functions, each with
  its own list and shape: `onAnimationNotify`, `onAnimationClipEvent`
  (`features/animation/`), `onLocomotionStateChange` (by the character's id string),
  `registerOnDeleteCharacter` (`features/character/Character.ts`), `onSkyBoxChange`, `onFogChange`,
  `onPhysicsRestore`, `onPhysicsJointCreated`, the kernel's scene enters and exits, the canvas,
  renderer, gamepad and window ones. None can be heard by a system that doesn't import the feature.
- **Features don't import each other.** Animation reads the controller's `state` by its fields'
  names, "no character code" (`graph/CharacterFacts.ts`); the kernel imports a feature's types
  only (the lint, p612 D2). A channel both ends reach has to be in the kernel.
- **Animation's dispatch is the pattern to keep** (`AnimationNotifies.ts`, `AnimationPlayer.ts`'
  `emitAnimationClipEvent`, `AnimationEvaluate.ts`): reused event objects, events queued into
  reused slots while posing and told after every instance is posed (at
  `APP_RENDER_SYNC_ORDER.ANIMATION`, -0.4: a listener may change clips), nothing queued or tested
  while nothing listens (`hasAnimationClipListeners`). A notify has `name`, `time`, `minWeight`;
  its event `notify`, `time`, `entityId`, `importId`, `clip`: no weight, no bone.
- **Notifies are presentation by rule** ("never simulation", `features/animation/CLAUDE.md`). A
  simulated prop's events are queued at its steps and told at the frame's `ANIMATION`.
- **The character's step events** are a ring of 16 on the controller's state (`TAKE_OFF`, `LAND`
  with its vertical speed, `STATE_ENTERED`; `getCharacterStepEvent`), read by animation's
  character source once the shown step clock (`readPresentationStep`,
  `kernel/loop/PresentationClock.ts`) reaches the event's `step + 1`. Nothing else tells them.
- **The fixed sub-step's order** (`MainLoop.ts`' `runFixedSubStep`): the pre-step hook, the action
  sample, the held keys, the previous step's events (`flushPhysicsEvents`), then each world's
  `APP_PHYSICS_STEP`. p425's direction (C7) delivers game events there or right after.
- **The layout:** `kernel/<area>/` is one rule (`devTools/layout/layoutRules.ts`' `{ from: K }`),
  so `kernel/events/` needs none; its debug modules go in `kernel/events/debug/`.
- **The debug hooks it uses:** `registerStatsSource` (`aekasha/debug`, the profiler's App rows),
  drawer tabs, the test bridge (`registerTestBridge`, `?aekTest=true`), `drawDebugText`
  (`aekasha/debug`, drawn by `text()`'s debug module: without `text()` nothing draws).
- **Decals for the example:** `spawnDecal(pool, opts)` on a `createDecalPool` pool
  (`aekasha/decals`, `DecalSpawn.ts`).

## Decisions

- **E1. In the kernel, on `aekasha`** (`kernel/events/`), because both ends must reach it without
  importing each other (Grounding). Nothing the boot runs imports it: an app whose code and
  features emit nothing doesn't carry it (`yarn sbp --profile banner` unchanged). Its budget: under
  1.2 kB minified for the core (`EventChannel.ts`; raised from 1 kB at Phase 1: 1,115 B, 588 B
  gzip, most of the rest `untilSceneExit`'s bookkeeping), the debug code in `_dbg__` modules.
- **E2. Channels by declaration merging.** `interface EngineEventMap { 'animation.notify':
  AnimationNotifyEvent; … }` in the engine; the toolkit and the app add theirs with
  `declare module 'aekasha' { interface EngineEventMap { … } }`. Names are `<owner>.<event>`: a
  feature's id (`animation.notify`), `toolkit.<…>`, `app.<…>`. `getEventChannel(name)` returns the
  channel's handle, made on its first use and kept (no registration at module load); an emitter and
  a hot listener look it up once. The name is never compared while emitting.
- **E3. The `FRAME` domain is synchronous.** `emitEvent(channel, event)` calls the listeners right
  away, in the order they were added. The emitter picks the moment (animation after posing, as
  today), and each engine channel's moment is documented in one table (the stage and order it
  fires at), so a listener knows what's already updated. Listeners added or removed during a
  dispatch take effect at the next one (the list is copied on change, never on emit). A listener
  emitting on a channel nests (depth over 8 warned once in the debug env).
- **E4. The `STEP` domain, shaped for p425.** A channel's domain is part of its type
  (`EventChannel<'FRAME' | …>`); this plan's type has `'FRAME'` only, and p425 widens it (a minor).
  The shape it commits to: a `STEP` event is stamped with `getPhysicsSubStepIndex()`, copied into
  the channel's preallocated slots as plain data (it outlives the emitter's frame), and told at the
  next sub-step right after `flushPhysicsEvents`, in emission order; a `STEP` event shown to the
  player goes through a `FRAME` channel once the shown step clock reaches it, as Phase 2's
  `character.stepEvent` does. A `FRAME` listener never writes the simulation (the physics rules).
- **E5. Events are borrowed.** The emitter passes a reused object; it's valid during the call only
  (a listener copies what it keeps), typed `Readonly`. The recorder copies (E9).
- **E6. Per-entity listeners.** `onEvent(channel, listener, { entityId?, untilSceneExit? })` →
  remover. `entityId` is allowed only on a channel whose event has an `entityId` (the type checks
  it); such listeners are kept in a map per channel, looked up only while it isn't empty, so a
  character's own listener isn't tried on everyone's events. `untilSceneExit` removes it at the
  current scene's exit (`registerOnSceneExit`).
- **E7. Nothing while unheard.** `hasEventListeners(channel)` is a field read; an emitter checks it
  before filling its event or queueing anything (animation's gate today). The recorder counts as a
  listener only while recording.
- **E8. The existing functions stay** as wrappers over the channels (`onAnimationNotify` is
  `onEvent(getEventChannel('animation.notify'), …)`), so nothing breaks (p380 D12). Whether they're
  deprecated in a later major is open question 2.
- **E9. Debugging** (Phase 3): the Events tab, the recorder, the stats source, the world marks,
  error capture and the test bridge's recorder. Each channel's debug description (`describe`: a
  one-line summary; `position`: where it happened, into an out vector) is registered by its owner's
  debug hook (`registerEventChannelDebug`, `ctx.onDebug`), so none of it ships.
- **E10. Error capture in the debug env only.** A production dispatch has no `try` (an exception
  propagates as from today's listeners). The debug env dispatches through a wrapped path chosen by
  `IS_DEBUG_ENV`, so a production build folds it: a throwing listener is logged with its channel
  and where it was added (a stack taken at `onEvent` in the debug env), and the rest are told.
- **E11. Notifies gain `weight` and `bone`.** The event's `weight` is the clip's share when told
  (layer weight × AnimState weight × blend weight in a graph; the clip's weight in the player). A
  notify's optional `bone` (a bone name, or a role on a graph's instance with a `roles` map) gives
  the event's `boneIndex` (-1 without), resolved once per rig; a listener gets the position with
  `getBoneWorldMatrix`. The clip set schema (p384 Phase 4) gets the optional `bone`.
  Notify names are interned when registered: the event's `notify` is the same string each time and
  `notifyId` a number, so a listener compares numbers.
- **E12. A clip set's markers and notifies are its scene's** (open question 5, decided
  2026-12-11: (a)). What a scene's clip sets registered is forgotten at its exit, the notifies
  they gave unregistered, so each scene's sets give their clips' own whichever scene came first,
  and the example's foot notifies live in its clip set's JSON with their bones.
- **E13. A bone is where its skin draws it** (open question 6, decided 2026-12-11: (a)).
  `getBoneWorldMatrix` takes a skinned instance's frame from its first skinned mesh
  (`AnimationData.skinFrame`, set by the spawn), as the skeleton overlay did, so a visual whose
  skinned meshes are moved in its group (the stand-in for p385's presentation offset) gives its
  bones where they're drawn: the footprints and the Events tab's marks at the feet.

## Phases

### Phase 1: The channel — done

1. `kernel/events/EventTypes.ts`: `EngineEventMap` (empty, for merging), `EventChannelName`,
   `EventOf<N>`, `EventDomain` (`'FRAME'`), `EventChannel<N>` (public: `name`, `domain`; the
   listener lists `@internal`), `EventListenerOptions` (`entityId`, `untilSceneExit`).
2. `kernel/events/EventChannel.ts`: `getEventChannel`, `onEvent`, `emitEvent`,
   `hasEventListeners` (E2, E3, E6, E7); the counters the debug reads (emitted, told) in a typed
   array per channel, only counted while the debug holds them (as `acquireAnimationStats`).
3. On `aekasha`: the four functions and the public types; JSDoc with `@example`.
4. Tests (`EventChannel.test.ts`): order, add and remove during a dispatch, nesting, entity
   listeners (and the type error on a channel without `entityId`, a `@ts-expect-error` line),
   `untilSceneExit`, the unheard path filling nothing, the lists and maps unchanged after 10,000
   emits (an allocation per emit is the bench's to see, Phase 2: Vitest can't).
5. Verification: `yarn test`; `yarn sbp --profile all` (the banner unchanged; the core's size).

As built:

- **`untilSceneExit` doesn't use `registerOnSceneExit`** (one function per scene: it would replace
  the scene's own). The listener keeps the loading scene's id, else the current one's, and a kernel
  `exit` scene hook (`addSceneHooks`, added with the first such listener) removes the listeners of
  the scene it's given, so a failed load's go too. One added before any scene goes at the first load.
- **The order:** the channel's own listeners in the order added, then the event's entity's, both
  lists read when the emit starts.
- **The stats** (`stats`, a `Float64Array` per channel, `EVENT_STAT`'s slots; `acquireEventStats`,
  `releaseEventStats` and `getEventChannels`, `@internal`) are counted only in the debug env's
  dispatch: only the debugger holds them, so a production emit counts nothing.
- **Two dispatch paths** (E10's shape): production calls the listeners with no `try`; the debug env's
  (`tellInDebug`, chosen by `IS_DEBUG_ENV`, folded in production) warns once on nesting past 8 and
  counts. Phase 3's error capture goes there.
- **`EngineEventListener<N>`** is a public type too (`EventListener` is the DOM's).
- **The size** (Rollup, the debug flag off, the import and export lines left out): 1,115 B minified,
  588 B gzip; E1's budget raised to 1.2 kB. `yarn sbp --profile all`: every profile unchanged
  (nothing emits yet). The API baseline (`yarn verify:baselines --update`) is recorded before the PR.

### Phase 2: The first channels — done

1. **Animation:** `animation.notify` and `animation.clipEvent`, emitted where the evaluator tells
   them now; `onAnimationNotify` and `onAnimationClipEvent` wrap them; the evaluator's gate reads
   `hasEventListeners`. The notify's `weight`, `bone` and `notifyId` (E11): `ClipNotify.bone`,
   `AnimationNotifyEvent.weight`, `boneIndex`, `notifyId`; the clip set schema's `bone`.
2. **Character:** `character.locomotionState` (`onLocomotionStateChange` wraps it, its id lookup
   kept) and `character.stepEvent` (new: `TAKE_OFF`, `LAND` with its speed, `STATE_ENTERED`, told
   in `APP_RENDER_SYNC` at `POSE_PRODUCERS` once the shown step clock reaches the event's
   `step + 1`, the rule animation's character source reads them by; a hitch past 16 events takes
   the state as it is). The ring stays: animation keeps reading it inline.
3. `devTools/animation/findSyncMarkers.ts --notifies`: the foot plants printed as a clip set's
   `notifies` too (`footL`, `footR`, with the foot bones).
4. The channel table (E3) in `kernel/events/CLAUDE.md` (new, Phase 5 fills the rest): each engine
   channel, its event, its stage and order.
5. Tests: the wrappers unchanged (the existing tests pass as they are), the weight and bone, a
   step event told once at its shown step and not before.
6. Verification: `yarn test`; the bench (`animationBench.ts`, `engine` and `graph` paths, 100
   characters) with a notify listener on every character's walk: no measurable change in µs a
   character, and the allocation sampling shows nothing from the dispatch.

As built:

- **The engine's channels are declared in the kernel** (`kernel/events/EventTypes.ts`' `EngineEventMap`,
  `import type` of the features' event types, which p612 D2 allows), not by augmentation from each
  feature: one place lists them. Each feature looks its channel up on first use (a `let`, `??=`).
- **The wrappers call in the order added** (E3); `onAnimationNotify` and `onAnimationClipEvent`
  called their lists backwards before. No test depended on it.
- **`getAnimationNotifyId(name)`** (public, `aekasha/animation`): a number per notify name, given out
  on its first use or registration; `ClipNotifyList.ids`. No string interning: JS compares strings
  by value, so `notify` is already the same name each time.
- **The bone:** `ClipNotify.bone` (a bone name, else a role of the instance's graph:
  `AnimGraphInstance.roles`, kept from the attach), resolved at the first notify told and shared by
  every playback of the clip's registration on a rig and role map (`AnimationEvaluate.ts`'
  `notifyBoneCache`, `WeakMap`s; the playback keeps a pointer, `notifyBones`, until a registration
  replaces the list). The first bench run, resolved per playback, allocated about 1 B a character
  a frame while the blend reached new clips. A missing bone is warned once per import and name, the
  notify told with -1. `queueNotifies` takes the instance; the weight is taken at the queue
  (`notifyWeights`, a `Float64Array` grown by doubling).
- **Character:** `CharacterEvents.ts` (`CharacterLocomotionStateEvent`: `entityId`, `character`,
  `state`, `prevState`; `CharacterShownStepEvent`: `entityId`, `character`, `type`, `step`,
  `verticalSpeed`, `state`; both on `aekasha/character`). `onLocomotionStateChange` keeps its id
  lookup and its try/catch per call (a throw can't break the sub-step); its listeners are removed
  with the entity (`locomotionStateRemovers`). `characterStepEventSystem` runs at `POSE_PRODUCERS`
  after physics' interpolation (registered before it); without a clock it tells at once; when the
  channel goes from unheard to heard, every ring's earlier events are taken as told (a listener
  hears from its add on), and a character first seen while heard is told from its ring's start.
- **The first download:** `character()`'s install imports the core (its system checks the channel
  every frame): +1.0 kB gzip with it (the core 0.5, `CharacterEvents.ts` 0.5), within E1's rule
  (an app whose features emit nothing doesn't carry it). `AnimationEvaluate.js` 5.8 → 6.1 kB gzip.
  The bundle baseline is recorded before the PR (`yarn verify:baselines --update`).
- **`findSyncMarkers.ts --notifies`:** the bone is the foot's name in the file (clips bind by bone
  name, so it resolves in the clip player too, where a role needs a graph's role map); no
  `minWeight`.
- **`kernel/events/CLAUDE.md`:** "Engine events" (the core so far) and "The channel table"; its line
  in the root map. `yarn hub:build` warns on both sections until Phase 5's page covers them.
- **Tests:** `CharacterEvents.test.ts` (the wrapper, its removal, a step event once at its shown
  step, no clock, a late listener, an entity's own, the hitch, nothing read unheard); the player's
  weight, id, bone, missing bone and re-registration, and an entity's own listener
  (`AnimationPlayer.test.ts`); a role's bone and a notify mid-crossfade at its AnimState's weight
  (`ClipSets.test.ts`); `toFootNotifies`.
- **The bench** (`animationBench.ts --notifies`: `footL` 0.1 s, `footR` 0.5 s with their bones on
  the 16 walk and jog clips, no `minWeight`, one listener reading the weight and bone; the probe's
  `notifies` figure). 100 characters, `full`, 5 runs each, 2026-12-11, AMD RDNA 3: `engine` 10.8 µs
  a character (10.7-11.5) without, 11.1 (11.0-11.4) with 7.6 notifies told a frame; `graph` 15.5
  (15.3-21.9) without, 15.4 (15.0-15.8) with 7.4. The engine's animation allocates 12 → 16 B a frame
  on `engine`, 48 → 53 on `graph`, within the runs' spread; nothing sampled in the dispatch, but
  `queueClipEvents` in 2 of 5 `graph` runs (612 B, 820 B over 300 frames): the queue's arrays
  growing to a new peak count, not a cost a frame.

### Phase 3: Debugging (E9, E10) — done

1. **The Events tab** (`kernel/events/debug/_dbg__EventsTab.ts`, id `eventsControls`): a table of
   the channels (name, domain, global and per-entity listeners, events a second, the listeners'
   time a frame), a row's listeners with where each was added. The **recorder**: the last 256
   events of the chosen channels as plain copies (frame, time, channel, entity, `describe`'s line),
   filtered by channel, entity or text; pause, clear, copy as JSON. Kept on a scene change.
2. **The stats source** `events` (the profiler's App rows: "142 told · 4 channels · 0.04 ms").
3. **World marks:** a toggle per channel that draws the event's name at its `position` for half a
   second (`drawDebugText`); disabled with the reason without `text()`. Notifies with a bone mark
   the bone.
4. **Error capture** (E10).
5. **The test bridge:** `events.record(channels)` and `events.take()` (the recorded copies since
   the last take), so a scene runner variant counts footsteps.
6. The animation and character channels' `describe` and `position` from their debug hooks; p384's
   Animation section's Last notifies read from the recorder (the entity's last 8 notifies), and its
   own ring goes: `NOTIFY_RING` and the ring's items and fill in
   `features/animation/debug/_dbg__AnimationSectionView.ts`, the `onAnimationNotify` listener the
   section's build adds and its `dispose` removes (`_dbg__AnimationSection.ts`), and the ring's case
   in `_dbg__AnimationSection.test.ts`.
7. Verification: `yarn test` (the tab's rows as data, the recorder's copies), `yarn verify:baselines`
   (no debug code in the production build), the tab checked by hand on `animationShowcase`.

As built:

- **Item 1, the tab and the recorder.** The core keeps, in the debug env only (`IS_DEBUG_ENV`
  branches, folded in production), each listener's site: an `Error` made at `onEvent`, its stack
  read only when shown (the console maps an `Error`'s frames to the sources), removed with the
  listener (`getEventListenerSites`, `EventListenerSite`, `@internal`); and times the dispatch while
  the stats are held (`EVENT_STAT.MS`, a third slot). `registerEventChannelDebug(name,
  { describe?, position? })` is public on `aekasha/debug` (`debug/EventChannelDebug.ts`, a registry
  kept in the thin module as the entity window sections are; `position(event, out)` returns false
  for no place). The recorder is a factory (`kernel/events/debug/_dbg__EventRecorder.ts`,
  `createEventRecorder({ capacity, channels?, entityId?, recording? })`): the tab's, the test
  bridge's (item 5: its `take()` gives the records since the last take and how many were lost) and
  the Animation section's (item 6: `entityId`, capacity 8) are three. A copy is the event's
  primitive fields, `frame` (`getMainLoopFrame`), `timeMs` (`readStatsClock`), `entityId` and the
  line (`describe`, else the fields as `name: value`; a throwing `describe` warned once). The tab
  (`_dbg__EventsTab.ts`, pure parts in `_dbg__EventsTabData.ts`; created by the boot's debug step
  through the thin `kernel/events/EventsDebug.ts`, after the ECS tab; `eventsControls` after
  `ecsControls` in the tab order; a new built-in icon `broadcast`): the channels table (its Record
  column a toggle button, not a checkbox field, whose reset button would show in every row), a
  selected row's listeners with their sites (the first two frames outside the core, `fn (file)`, a
  wrapper first, the file an Open in editor link; no line: Vite's transform moves lines, so a
  served module's line isn't the source's), and the recorder (Recording, the channel, entity and
  text filters, Clear, Copy as JSON, one line a record). Saved in `AEK_debugEvents`: `recording`,
  `recordChannels`. Checked by hand on `animationShowcase` (WebGL, SwiftShader): the channels, a
  Record press adding the recorder's listener, the listeners' sites, the notifies recorded.
- **Item 2, the stats source** (`events`, "Events" under the Overview's App rows): "142 told/s · 4 of
  6 channels heard · 0.04 ms": listener calls a second (events are sparse, often under one a
  frame, so a second, not animation's per-frame means), the channels with a listener of those
  made, the listeners' ms a frame, each since the last read (the first read after a hold only
  starts). Its own hold and last stats (`sumEventStats`, `formatEventStats` in
  `_dbg__EventsTabData.ts`), beside the tab's. Debug env only: the stats count in the debug
  env's dispatch, so in prod test mode it would read zeros. `_dbg__EventsDebug.ts` is the module
  the boot's loader calls (`_registerEventsDebug`: the tab, the source; items 3-5 register there).
- **Item 3, the world marks** (`_dbg__EventMarks.ts`): a Mark toggle per channel row (saved in
  `markChannels`) listens to the channel and draws each event's description (cut to 48
  characters) at its `position`, taken when told, for 500 ms of the page's clock (so it runs out
  while paused too), up to 256 marks, a colour per marked channel; through `addDebugTextOverlay`
  while any channel is marked. A marked channel listens whether or not its owner has described a
  position yet (the features' debug hooks run after the tab is made); an event without one draws
  nothing, a throwing `position` is warned once. The toggle is off with its reason while
  unmarked (a marked one can always be turned off): the debug text's, from the thin entry's new
  `getDebugTextOffReason()` (`@internal`: undefined while its implementation loads, then null or
  "Needs the text() feature"; the implementation's `_isDebugTextAvailable` reads
  `isTextFeatureInstalled`, so the kernel's tab imports no feature code), else "No place: its
  debug description has no position". Checked by hand with a channel of the test's own (a
  position registered from the page): its marks drawn, the engine's channels' toggles off until
  item 6 gives them places.
- **Item 4, error capture** (E10, `EventChannel.ts`): the debug env's dispatch (`tellInDebug`)
  calls each listener in a `try` of its own (`tellCaught`, `tellEachCaught`); a throw is logged
  once per listener (`lerror`: the channel, the error, then the site's `Error`, so the console
  maps both stacks) and counted on its site (`EventListenerSite.throws`); the others are told. A
  listener added outside the debug env has no site: logged once, "unknown". Production keeps
  `tell` (no `try`: the throw reaches the emitter, the later listeners untold); `emitEvent`'s
  JSDoc says both. The tab: a channel row's name gets "(n threw)" in the danger tone, a listener's
  row a Threw column.
- **Item 5, the test bridge** (`debug/_dbg__TestBridgeEvents.ts`, `TEST_BRIDGE_VERSION` 10):
  `window.__AEK_TEST__.events.record(channels)` (by name, so before the first load too; `[]`
  stops; what's recorded and not taken stays) and `events.take()` → `TestBridgeEventTake`
  (`{ records: TestBridgeEventRecord[], dropped }`, the records since the last take, oldest
  first; the types in `debug/TestBridge.ts`, plain data). One recorder of 4,096
  (`TEST_BRIDGE_EVENTS_CAPACITY`) made at the first `record`, so a page that records nothing
  listens to nothing. Count and compare the events and their frames, not `timeMs` (the page's
  clock). Checked in the page: `animationShowcase`'s notifies recorded from before the load,
  taken once.
- **Item 6, the engine channels' descriptions and the Animation section.** Animation's
  (`features/animation/debug/_dbg__AnimationEventsDebug.ts`, from `_registerAnimationDebug`): a
  notify `footL @foot_l · Walk_Fwd_Loop · 0.80` (the bone's rig name), placed at its bone
  (`getBoneWorldMatrix`), else the instance's root; a clip event `LOOP Walk_Fwd_Loop` at the root.
  The character's (`features/character/debug/_dbg__CharacterEventsDebug.ts`, re-exported by
  `_dbg__Character.ts` and called by `registerCharacterTools` right after its load, the `onDebug`
  hook, so before the first scene's events): `hero: WALK → RUN`, `hero: LAND 4.2 m/s`,
  `hero: entered RUN` (the display name, else the id), each at the character's entity. An
  entity's place is the kernel's `setFromEntityPosition` (`kernel/events/debug/_dbg__EventPositions.ts`,
  its default-world Object3D's). The world marks spell the descriptions' symbols in ASCII
  (`toMarkText`: `·` `|`, `→` `->`, `…` `...`): the debug text's `plexMono` is ASCII only (the
  check warned "no ·"). The Animation section's Last notifies: a recorder of its entity's
  `animation.notify` (capacity 8, the entity's own listener, disposed with the section),
  copied at the window's update with the clock's time, so a frozen window keeps its moment (the
  old ring filled live); `formatNotifies(records, now)`. `NOTIFY_RING`, the view's ring fields,
  `pushViewNotify` and the section's `onAnimationNotify` listener are gone, and the ring's test
  case is replaced by the records' format and the section's own entity's last 8 at an update.
  Checked on `animationShowcase`: every engine channel's Mark on, the notifies described and
  marked at their roots (no notify of the app has a bone yet: Phase 4's example shows the bone
  marks).
- **Item 7, verification** (2026-12-11): `yarn test` (7,001), `tsc` both, lint, the docs ratchet
  100 %. `yarn verify:baselines`: no debug code in the production build or either embed, both
  embeds' bundles unchanged; the bundle's changes are Phase 2's (the events core and
  `CharacterEvents.ts` in the first download, `AnimationEvaluate.js` +0.4 kB gzip) and the API's
  are Phases 1-3's export additions, recorded before the PR (Phase 6, `--update`), as planned.
  `yarn sbp --profile all`: every budget within, the embeds unchanged. The core as built is
  1,069 B minified, 552 B gzip (`module-sizes.json`), within E1's 1.2 kB, and holds nothing of
  Phase 3 (its debug branches fold: no site, `try` or debug dispatch in the chunk; the stats
  array's length the only trace). Phase 2's 741 B note was another measure: `kernel/events/CLAUDE.md`
  has the current figure. The tab and each item checked by hand on `animationShowcase` (WebGL on
  SwiftShader, WSL2; the scripts drove the test bridge). The `CLAUDE.md` files: `kernel/events`
  (Debugging, the dispatch paths), `debug` (the API list, the test bridge, the debug text's
  overlays), `animation` (the channels' descriptions, Last notifies), `character`, `text`, and
  the root's map line.

### Phase 4: The example — done

The Hub example `src/app/examples/events/`: a character on p384's graph (the toolkit's walk and
run, Phase 4's character asset) walking a scripted loop on a ground; its walk's notifies with the
foot bones; one listener spawning a footprint decal at the foot (`spawnDecal`), another playing a
short WebAudio blip with the notify's `weight` as its volume (app code, behind a "Sound on" button:
the autoplay rule); its landings (a jump on a timer) spawning a puff from `character.stepEvent`; an
app channel (`app.footstepCount`) to a HUD counter, showing an app's own channel. A scene runner
variant counting the footprints over its run with the test bridge's recorder.

**It's the sound system's example too** (decided 2026-12-10). The later sound feature extends this
scene rather than starting its own, so the parts it will replace are marked where they are:

- Each stand-in gets a comment naming what replaces it, in one form the sound plan can find with a
  search: `// SOUND SYSTEM: replaced by the sound feature (…what replaces it…)`. The stand-ins: the
  WebAudio context and the blip's oscillator (by the sound feature's playback of a sound asset),
  the volume from `weight` (by its own mixing and attenuation), the "Sound on" button (by its
  autoplay unlock), and the foot's position read for nothing yet (by a positional sound at it).
- The event side stays as it is: the channels, `onEvent` and the notifies' `bone` are what the
  sound feature listens to, so a reader sees which part is the engine's events and which the
  temporary sound.
- The scene file's header says the scene is the events example now and the sound example later,
  and the example's Hub page (Phase 5) says the same in a note.
- The blip stays app code with no sound asset and no dependency, so it costs the app's build
  nothing and is deleted whole when the feature lands.

Grounding (2026-12-11, on this branch after Phase 3):

- **A clip's markers and notifies are the page's, not the scene's** (`ClipSets.ts`'
  `registerClipSetMetadata`, p384 G16): the first clip set naming a clip registers them for the
  page load; a later set with others is warned and ignored. `animationShowcaseBase` names
  `Walk_Fwd_Loop` and `Jog_Fwd_Loop` with markers and no notifies, and `animationShowcase.ts`
  registers notifies on `Walk_Fwd_Loop` from code at its visit and unregisters them at its exit
  (`unregisterClipNotifies`: the clip's, whoever registered them). So an example clip set with
  JSON notifies on those clips loses them after a visit to the showcase (warned, or wiped by its
  exit), or wins over the showcase's when visited first. Decided: E12 (section 1).
- `findSyncMarkers.ts --notifies` on `ualHumanoid.glb` with `aekashaMannequin.rig.json`:
  `Walk_Fwd_Loop` (1.333 s) `footL` 0 `foot_l`, `footR` 0.667 `foot_r`; `Jog_Fwd_Loop` (0.933 s)
  `footL` 0, `footR` 0.467; the markers the showcase's set already has.
- The toolkit's `decalsGround` atlas has `footprintBoot` (`terrainShowcase`'s `showcasePlayer.ts`
  stamps it from the walked distance, `decalsGround_blend`); a plain ground box takes it through the
  mesh provider (12 triangles).
- The scene runner reads no events yet: the bridge's `events.record` / `take` (Phase 3) have no
  caller. A key script reaches the page as `window.__AEK_TEST_INPUT__` from an init script, read at
  the bridge's install (`_dbg__TestBridge.ts`); events recorded from the start of the load need the
  same.

Sections (each stopped for review):

1. **A clip set's metadata per scene** (E12) — done.
2. **The scene and its walker** — done. (`src/app/examples/events/`, its own asset ids): the scene JSON
   (camera, lights, a ground mesh with a `FIXED` body, `aekashaMannequin`, `ualHumanoid`, a vertex
   colour material of its own), the character asset `exampleEventsWalker.character.json` on its
   own graph `exampleEvents.animGraph.json` (idle; `move`, a 1D blend of the walk and jog loops over
   `speed` in the sync group `feet`; a jump Phrase, `Jump_Start` / `Jump_Loop` / `Jump_Land`, on the
   character's `takeOff` and `isGrounded`) and clip set `exampleEvents.clipSet.json` (the markers,
   and the foot notifies with their bones and `minWeight` 0.5, so a blend tells one clip's), placed
   by the scene JSON's `characters`; the driver `exampleEventsWalker.ts` (an `APP_PHYSICS_STEP`
   system, on `SIMULATION_FILES`: a loop on the step clock, walking, running, walking, standing,
   and a jump on a timer); a camera that shows the loop whole. No listener yet: checked by the
   Animation section's Last notifies and the Events tab's marks on the bones.
3. **The listeners** — done. A footprint decal per notify at its foot (`getBoneWorldMatrix`, onto the
   ground, turned to the heading; `createDecalPool` on `decalsGround_blend`, `footprintBoot`), a
   landing puff from `character.stepEvent`'s `LAND` (a few pooled meshes growing and fading, sized
   by `verticalSpeed`), and the app's channel `app.footstepCount` (declared in the example with
   `declare module 'aekasha'`, emitted per print) to a HUD counter.
4. **The sound stand-in** — done. The WebAudio blip at the notify's `weight`, behind a "Sound on" button
   (the kit's `createButton` on the HUD), every stand-in marked `// SOUND SYSTEM: …`, the scene
   file's header saying it's the sound example later.
5. **The scene runner's event counts** — done. An init script's `window.__AEK_TEST_EVENTS__` (the
   channels), recorded by the bridge from its install (`TEST_BRIDGE_VERSION` 11); a scene's
   `events` setting (`{ channels, reason }`, `scenes.config.ts`) takes the records after the probe
   and keeps each channel's count in its baseline entry, a changed count failing on `MAIN_THREAD`
   (the characters' rule, p428) and noted elsewhere; a setting on the scene, not a variant (the
   example has one view). The example's entry with `probeSteps` past a few prints and a landing.
   Tests for the pure parts; `devTools/verify/CLAUDE.md`.
6. **Verification** — done. `yarn test`, lint, `tsc`, `yarn verify:scenes --only exampleEvents` (every
   configuration) and `--only animationShowcase` (E12 moved no notify of it), `yarn sbp` (the
   example's chunk; the first download unchanged but E12's hook), by hand in the debug env (the
   Events tab: the app's channel listed, the notifies marked at the feet; the showcase, then the
   example, then the showcase again, each scene's notifies its own). The Hub page and the scene's
   Hub image are Phase 5's.

As built:

- **Section 1, a clip set's metadata per scene** (E12, `graph/ClipSets.ts`): each clip's metadata
  keeps the scene it was registered in (`getLoadingSceneId() ?? getCurrentSceneId()`, null before
  any) and whether its set gave notifies, and each set registered its scene (`sceneSets`); at that
  scene's exit (a failed load's too) `forgetSceneClipSetMetadata` deletes its clips' metadata,
  unregisters the notifies its sets gave (code's notifies on a clip whose set gave none are kept:
  the showcase's on `Walk_Fwd_Loop`) and forgets its sets, so the next scene's register again. The
  hook: a feature reaches the kernel through its install's `ctx`, and the install can't import the
  graph's chunk, so `AnimationFeature.ts`' scene hooks get `exit: runAnimationSceneExit`
  (`AnimationSystem.ts`, first download: a holder of what the chunk sets with
  `setAnimationSceneExit`, called by `registerClipSetMetadata`, so every registration path arms it).
  The warning now says "another set of this scene". A persistent instance's playbacks keep their
  sync maps (made at their creation); the notify lists they hold are emptied in place at the exit.
  Tests (`ClipSets.test.ts`): a scene's metadata forgotten at its exit and not at another's, code's
  notifies kept, the next scene's set giving others unwarned, the same set registered again in the
  next scene, the null scope. `yarn test` 7,004; `tsc`, lint, the docs ratchet. The animation
  `CLAUDE.md`'s Clip sets and the Hub's Animation page (Clip sets) say the rule.
- **Section 2, the scene and its walker** (`src/app/examples/events/`): `exampleEvents.scene.json`
  (a 14 m sand ground mesh and its `FIXED` body from `physicsBodies`, the character from
  `characters` at (4, 0.9, 0); the gather appends the import, the clip library, the graph and the
  set), its camera and two lights, `exampleEventsMannequin.material.json` (vertex colours),
  `exampleEventsWalker.character.json` (the showcase runner's config, `maxVelocity` 4,
  `jumpAmount` 1.5: the default 5 took this light capsule off at 11 m/s, and it tumbled on
  landing), `exampleEventsWalker.animGraph.json` and `.clipSet.json`. The graph as planned but the
  jump: no start (`Jump_Start` is 1.3 s, a standing jump's wind-up; the gap clips'
  `Jump_Start_Running` takes off from one foot of the jog), so `air` is a Phrase of `Jump_Loop` and
  `Jump_Land` (`exitPhase` 0.3, then `move`), entered by an any-state row while the
  `locomotionState` Fact (an `ENUM` of `JUMP`, `FALL`; others read -1) is either, its `stopWhen`
  neither: the `takeOff` / `land` triggers can't hold a Phrase's `stopWhen` (a stop re-enters the
  Phrase the frame it stops holding). Clip sets take no `description`: the set's note is in the
  graph's. `exampleEventsWalker.ts` (on `SIMULATION_FILES`): the showcase runner's circle steering
  (4 m about the origin), a 16 s cycle on the step clock (stand to 0.5 s, walk 1.3 m/s, run 4 m/s
  from 5.5 s, walk from 10.5 s, stand from 13.5 s), a jump pressed at 3 s and 8 s. `exampleEvents.ts`:
  the meshes' stand-in pose in the group (as the showcase's JSON character: down 0.9 m, a quarter
  turn), their shadows on, the walker's system removed at the exit, the HUD line. Checked in the
  Windows Chrome (WebGPU) through the test bridge's recorder (a scratch script on the scene
  runner's browser and server): per 16 s cycle 15 foot notifies, each with its bone (`footR
  @foot_r · Walk_Fwd_Loop · 0.93`; the jog's alone at 0.69 while running: `minWeight` 0.5 holds),
  none in the air, steps again about 0.9 s after a landing; two jumps (`TAKE_OFF 3.3 m/s`, `LAND
  3.2 m/s`, 0.7 s in the air); the controller stays `WALK` while running (`run` isn't pressed: the
  graph reads `speed`); no console error. **Found:** the Events tab's marks of the notifies sit at
  the hips, 0.9 m above the feet: `getBoneWorldMatrix` is the root's world matrix × the bone's
  root-space one, so it misses a skinned mesh moved in its group (the stand-in pose), which the
  skeleton overlay takes from the first skinned mesh's frame (`getSkinFrame`). Open question 6.
- **Section 3, the listeners**, with E13 first. **E13** (`AnimationPlayer.ts`, `AnimationTypes.ts`,
  `AnimationSpawn.ts`): `AnimationData.skinFrame` (the spawn's first skinned mesh, else the root);
  `getBoneWorldMatrix` premultiplies its world matrix (updated with its parents) instead of the
  root's, and no longer reads the entity's `OBJECT3D`; the skeleton overlay reads `skinFrame`, its
  `getSkinFrame` (a lookup of the mesh components each refill) and that function's test gone; a
  player test of a skin moved and turned in its root. The test fixtures building an
  `AnimationData` take `skinFrame`. The animation `CLAUDE.md` and the Hub's Animation page say it.
  **Found: an app's channel didn't type-check** since Phase 1: five engine tests merged their test
  channels through relative paths (`declare module './EventTypes'`), and a second path to the
  interface drops the `'aekasha'` merges' keys from the program (`ComponentDataMap`'s rule), so
  `getEventChannel('app.footstepCount')` failed `tsc` (the `@example` check's program has no
  tests, so it passed). The tests merge through `'aekasha'` now; `kernel/events/CLAUDE.md` says
  the rule. **The example** (`exampleEvents.ts`, regions `app-channel`, `footprints`, `landings`,
  `hud-counter` for Phase 5's page): `app.footstepCount` (`ExampleFootstepEvent`: `entityId`,
  `count`, `foot`) declared in the scene file; the footprints' listener (the walker's entity's own,
  `untilSceneExit`) reads the foot from `getBoneWorldMatrix(event.entityId, event.boneIndex)`, the
  heading from the controller's `charRotation`, and stamps `footprintBoot` 6 cm ahead of the ankle
  with `spawnDecalAsync` (a pool of 64 on `decalsGround_blend`, 30 s lifetimes; the async spawn
  loads the ground mesh's decal code at the first print, and its options are built from copies,
  the event being borrowed), then emits the app's channel with its own reused event, filling it
  only while `hasEventListeners`; the ground is looked up by app id at each print (the scene JSON's
  meshes are made after the scene code). The landings' listener (`character.stepEvent`, `LAND`)
  spawns a puff at the body's `OBJECT3D` sized 0.3 × the landing speed (`exampleEventsPuffs.ts`:
  four half-sphere domes, a `BASIC` transparent material each, growing and fading over 0.5 s in an
  `APP_LOGIC` system on the frame's `dt`, their Object3Ds written directly). The HUD counter hears
  `app.footstepCount` and the landings ("Footsteps: 24 · Landings: 3"). Checked in the Windows
  Chrome: every foot notify stamps a print under its foot, turned along the path, and emits once
  (30 of 30); the puffs where the walker lands; the notify marks at the feet; no warning or
  error. The prints read dark on the sand (the cell's albedo is a muddy boot's; the tint lightens
  them little).
- **Section 4, the sound stand-in** (`exampleEventsSound.ts`, the whole module the stand-in,
  its header saying so): `createFootstepBlips()` puts a "Sound on" toggle (the kit's
  `createButton`, `pressed`, `size: 'sm'`) in a box of its own on the HUD root (the example's text
  panel ignores the pointer), above the text; a press makes and resumes the `AudioContext` (a
  browser starts audio only after a gesture); `playBlip(foot, weight)` plays a triangle wave per
  foot (150 Hz left, 125 Hz right), 5 ms up to 0.25 × the weight and down over 90 ms. `dispose`
  closes the context and removes the box (the scene's exit). Marked `// SOUND SYSTEM:`: the module,
  the context and oscillator (the feature's playback of a sound asset), the button (its autoplay
  unlock), the gain from the weight (its mixing and attenuation), and in `exampleEvents.ts`' new
  `footstep-sound` region the foot's `getBoneWorldMatrix` read for nothing yet (a positional sound
  at it). The listener is a second one on `animation.notify` for the walker's entity, beside the
  footprints'. The scene file's header and the scene JSON's description say it's the sound
  feature's example later. Checked in the Windows Chrome with `createOscillator` and the gain
  ramps counted from an init script: none before the press, the button `aria-pressed` after it,
  then a blip per foot notify (14 of 14), the walk's at 0.233 (its weight 0.93) and the jog's at
  0.172 (0.69); a `loadScene` of another scene removes the button; no error.
- **Section 5, the scene runner's event counts**: the bridge (`TEST_BRIDGE_VERSION` 11) reads
  `window.__AEK_TEST_EVENTS__` at its install (`_dbg__TestBridgeEvents.ts`' `installTestEvents`,
  right after the input script's) and records those channels from then on, before the first load.
  The runner: `SceneVerifyConfig.events` (`{ channels, reason }`); the init script sets the
  global in the debug configurations only (prod test mode has no probe to stop at, so its counts
  would be the settle's); after the probe and the character paths, `compareEventCountsAsync`
  (`sceneRun.ts`) takes the records and hands them to the pure `sceneEvents.ts`: `countEvents`
  (per channel, in the setting's order, 0 for a silent one) and `compareEventCounts` (a note with
  the counts; a channel that told nothing warns; lost records fail; against the baseline entry at
  the same probe steps, a changed count fails when the probe ran on `MAIN_THREAD`, else a note; a
  missing count, other steps or no counts are `no baseline` notes, so the run is NEW). The entry
  it compares with is `getComparedEntry`'s, now shared with the hashes (the run's own, Firefox's
  Chromium's, none while recording). `BaselineEntry.eventCounts` and `RunResult.eventCounts`,
  recorded by `recordBaseline` (no format bump: an optional field). Tests: `sceneEvents.test.ts`,
  `sceneBaseline.test.ts`' recording; `yarn test` 7,021. The example's entry: `probeSteps` 300 and
  the channels `animation.notify`, `character.stepEvent`, `app.footstepCount`. Checked in the
  Windows Chrome (WebGPU): `--update`, then a run: every debug configuration counted
  `animation.notify` 4, `character.stepEvent` 6 (the state entries, the take-off and the
  landing), `app.footstepCount` 4, the worker targets' too, and passed against the recording.
  The scene is new on this branch, so its baseline was recorded here (`main` has none). The
  docs: `devTools/verify/CLAUDE.md` (the scene runner), `src/_engine/debug/CLAUDE.md` (the test
  bridge), `kernel/events/CLAUDE.md` (Debugging).
- **Section 6, verification** (2026-12-11): `yarn test` (7,021), `tsc` both, lint.
  `yarn verify:scenes --only animationShowcase,exampleEvents` in the Windows Chrome (WebGPU):
  `exampleEvents` passes in every configuration against section 5's recording. Every
  `animationShowcase` run (the ten variants × five configurations, against `main`'s baseline at
  `a16bc4ae`) fails only on the branch's planned changes: the system order's
  `characterStepEventSystem@0` (Phase 2), the drawer's tab order with `eventsControls` and the
  Animation tab's shot (Phase 3; the diff is the rail's icons below the new tab, the content
  unchanged). Its probe hashes, character paths and snapshots match, so E12 moved nothing it
  shows. The baselines are recorded before the PR (Phase 6). **The first download did change**,
  against section 6's plan ("unchanged but E12's hook"): every scene's data ships in it, so the
  example's (`app` +1.8 kB gzip) joined the events core and the character's channels (Phases
  1-2, within the headroom at Phase 3), and `yarn sbp` failed three budgets (initial 446.5 kB,
  `assets/index.js` 441.8, `app` 41.2). Raised in `sbp.config.ts` with the growth named, as its
  convention asks: initial 445 → 448 and `assets/index.js` 441 → 443 KiB (at least 1 KiB over
  each), `app` 40 → 42 KiB. `yarn sbp --profile all`: every budget within, both embeds'
  bundles unchanged; the example's own chunk `exampleEvents.js` 2.3 kB gzip. By hand, scripted
  in the Windows Chrome (one page: the showcase, `loadScene` of the example, the showcase
  again, every notify tagged with the scene current when told): each scene's notifies are its
  own once it's current (the example's `footL` / `footR` with their bones, 57 and 62; the
  showcase's code notifies `a` / `b` on both visits). The previous scene's are told while the
  next one loads, which is the old scene still running, not E12. The Events tab lists
  `app.footstepCount` with its listeners; the marks at the feet as section 3 checked; no error
  or warning but Chrome's `powerPreference` note.

### Phase 5: Hub and docs — done

The Hub's Events page (Docs: the two domains, channels, declaring one, per-entity listeners, the
borrowed event, the channel table, the debugging tools) and the example's page;
`kernel/events/CLAUDE.md` completed and its line in the root map; the animation and character
`CLAUDE.md` files' events; `readme.md`'s Features.

Sections (each stopped for review):

1. **The Events page and `kernel/events/CLAUDE.md`** — done. A Features page, `hub/pages/features/events/`
   (the Core group, after ECS: every kernel area's page is a Features page; "Docs" above means
   what it documents), its `intro` (the `exampleEvents` panel) and `guide` (listening, channels
   and declaring one, emitting, one entity's events, the two clocks, the engine's channels and
   their moments, a throwing listener, debugging, what it costs, Key APIs); a Hub icon `radio`
   (Lucide's; the kit's `broadcast` is its own 16 px drawing). `kernel/events/CLAUDE.md`
   completed: the decisions' rules folded in, its sections `Engine events`, `Event debugging`
   and `The channel table`, all three in the page's `aek:covers`.
2. **The example's page** (`hub/pages/examples/events/`) — done: the scene panel with the note that it's
   the sound feature's example later, the walkthrough over the scene file's regions (`app-channel`,
   `footprints`, `footstep-sound`, `landings`, `hud-counter`) and the clip set, "Try it"; the
   Events page's link to it; the scene's Hub image (`exampleEvents.hub.png`).
3. **The other pages and files** — done: the Animation page (the notifies' `weight`, `bone`,
   `notifyId`, the channels), the Characters page (`character.stepEvent`, the wrapper), the
   Debug suite page (the Events tab, `registerEventChannelDebug`, the test bridge's events), the
   animation and character `CLAUDE.md` files, `readme.md`'s Features and Debug suite, the root
   `CLAUDE.md`'s map line.
4. **Verification** — done: `yarn hub:build` (no coverage warning for the events sections, no dead
   link), `yarn test`, lint, `tsc` both, the pages read on `yarn hub:preview`.

As built:

- **Section 1, the Events page** (`hub/pages/features/events/`: Core, `aek:order` 35, icon
  `radio`, `aek:covers` the three sections): the intro (what a channel is, nothing while unheard,
  the `exampleEvents` panel; its link to the example's page comes with section 2) and the guide:
  Listening, Channels (names, looked up once, never at module load) with Declaring your own,
  Emitting, One entity's events (not removed with its entity), Two clocks (`FRAME`; `STEP`
  planned, said without the plan's number: a public page), The engine's channels (the table
  rewritten for a reader, the wrappers), When a listener throws, Debugging (the tab, the
  recorder, the marks, the profiler's row, the Animation window's last notifies,
  `registerEventChannelDebug` with an example; the test bridge and the scene runner's counts in
  `::: dev-only`), What it costs (no size by hand: the Hub's rule; Phase 2's `graph` bench
  figures with their date and setup), Key APIs, Read more. `kernel/events/CLAUDE.md`: the
  decisions' rules folded into Engine events (in the kernel and why, names, an emitter's rules,
  the `STEP` shape for p425, the wrappers, entities per world, no removal with the entity), the
  Phase 3 list moved into its own `## Event debugging`, the page and the example named; the
  "Phase 5 completes this file" line gone. **Found:** three `{@link}`s of this branch resolved
  nowhere on the API pages (`EventTypes.ts`' `getEventChannel` and `onEvent`,
  `AnimationNotifies.ts`' `getBoneWorldMatrix`: TypeDoc resolves a name in the module's scope);
  each module now has an `import type` of them, with an `eslint-disable-next-line` naming the
  reason (lint doesn't count a JSDoc use). `yarn hub:build`: no warning of the branch but the
  example's missing Hub image (section 2); `yarn test` 7,021; lint clean.
- **Section 2, the example's page** (`hub/pages/examples/events/`, `aek:order` 27, after the
  character example): the intro (the scene panel, the three listeners and the app channel, a
  `::: note` that it's the sound feature's example too, the `// SOUND SYSTEM:` marks) and the
  walkthrough: The walker (the character asset, its graph, the script on the step clock; the clip
  set included whole, its markers, notifies, `bone` and `minWeight`), The app's channel
  (`app-channel`), Footprints (`footprints`: the entity's listener, the bone's place, the borrowed
  event and the async spawn, the pool, the gated emit), The HUD's counter (`hud-counter`),
  Landings (`landings`: told as drawn, the speed, the puffs), The footstep sound
  (`footstep-sound`: a second listener, the weight as the volume, the stand-in's parts), Try it
  (the Events tab, Record, Mark, the Animation window's last notifies, a notify's time edited).
  The Events page's panel links it. **The Hub image** (`exampleEvents.hub.png`) wasn't saved from
  the snapshot window but scripted: a scratch script on the scene runner's server and Windows
  Chrome (WebGPU, RDNA 3) loaded the scene with `?physicsProbe=N`, froze it at the probe
  (`whenProbeDone({ freeze: true })`) and took the test bridge's `snapshot` at the snapshot
  window's `HUB_CARD` 1600 × 1000 (the same `takeSnapshotAsync`, the active camera, no debug
  helper); of steps 540, 660 and 780, 660 (walking, the trail round the loop). `yarn hub:build`:
  no warning of the branch; `yarn test` 7,021.
- **Section 3, the other pages and files.** The Animation page: Clip events and notifies
  rewritten (the example with `bone` and `getAnimationNotifyId`, what a notify tells: `weight`,
  `boneIndex` by name or role, `notifyId`; the two channels, `onEvent`'s `entityId`, the Events
  tab; `findSyncMarkers.ts --notifies`; the example's link), Clip sets' slot naming the `bone`,
  Debugging's last notifies (recorded, so a frozen window keeps them), Key APIs. The Characters
  page: Its state (`character.locomotionState`, told in the step: the intent, never the body),
  Motion facts (`character.stepEvent` with a landing-dust listener in place of counting the ring,
  when it's told, the example), Key APIs, Read more. The Debug suite page: the drawer's tabs
  (events), the test bridge's `events` (in its `::: dev-only`), `registerEventChannelDebug` in
  Key APIs; its profiler section lists no App rows, so none added. The Docs page's `aekasha` row
  names event channels. `features/animation/CLAUDE.md`: `ClipNotify.bone` and a "Their channels"
  bullet (the wrappers, the gate, `notifyId`, `weight`, `boneIndex` and the bone cache: Phase 2's
  As built, which only the plan and the kernel's table held); `features/character/CLAUDE.md`: a
  "The channels" bullet (both channels, the wrapper's `try` and removal, the step event system's
  rules). `readme.md`: an Engine events feature, an Events tab in the Debug suite, the example in
  the Examples paragraph (sixteen pages, fourteen scenes). The root map line names the file's new
  parts (an emitter's rules, the wrappers, the `STEP` shape). Prettier padded three existing
  tables of the Animation page (it flagged the file before these edits). `yarn hub:build`: no
  warning of the branch.
- **Section 4, verification** (2026-12-11): `yarn test` (7,021), `tsc` both, lint (no error; its
  4 warnings the generated `generatedAppFns.ts`' toolkit decal material ids), the docs ratchet
  (`engine/kernel/events` members 4 / 4 documented). The full `yarn hub:build` (embeds too): no
  warning of the branch (its 21 are `BrowserBehavior.ts`', the toolkit terrain's and the collider
  types'). On `yarn hub:preview`, a scratch Playwright script (Chromium) read the Events,
  example, Animation, Characters and Debug suite pages and the `events/` API page at 1440 and 390
  px: every page 200, no page overflow, no broken in-page anchor, image or link (42 checked), no
  console error. **Changed:** the Events page's channel table was four columns, its event types
  and their fields as inline code that doesn't wrap, so its last column (what a listener sees)
  was cut off behind a horizontal scroll at desktop width; it's three now (channel, told, what a
  listener sees), the event types in a sentence under it with their entries, `stepEvent`'s `type`
  values and the notify's bone in the bullets. At 390 px it scrolls inside the Hub's table box,
  as every three-column table does there. The phone-width inline code past the viewport on the
  Animation and Characters pages is theirs (the scene panel's long dev URL, an existing table).

### Phase 6: Versions — done

Engine minor, app minor (the example); `CHANGELOG.md`; mark done.

As built (2026-12-11):

- **Versions:** engine (and project) 6.47.0 → 6.48.0, app 1.51.0 → 1.52.0; the toolkit unchanged
  (no file of `src/toolkit/` on the branch). `CHANGELOG.md`'s entry: Engine (the channels, the
  engine's four, the notifies' `weight`, `bone` and `notifyId`, the debugger, the docs; changed:
  the wrappers' order and removal, E12, E13, the Animation section's last notifies, the first
  download and the lazy chunks), App (the example, the bench's notifies), Project (the tools'
  `--notifies`, the scene runner's event counts, the simulation lint's list, the Hub icon, the
  SBP budgets, the baselines). `yarn checkVersions --against main` passes.
- **The baselines** (`yarn verify:baselines`): the API's additions (the public names above and
  the internal ones the API baseline lists), the docs at 100 % (`kernel/events` 18 exports and 4
  members), no debug code in the production build or either embed, the main bundle's changes
  (`assets/index.js` +2.7 KiB gzip: `character` +0.5, `kernel/events` +0.5, `app` +1.8; the new
  `exampleEvents.js` 2.3 KiB; `AnimationEvaluate.js` +0.4, `AnimationPlayer.js` and
  `AnimGraphRuntime.js` +0.2, `DecalSpawn.js` +0.1) recorded with `--update`. Both embeds'
  recordings moved only by gzip bytes, so their files were restored (`devTools/verify/CLAUDE.md`:
  no such commit without a change that explains it); a run against them passes. The scene
  baselines are local (`.cache/verify/scenes/`): `animationShowcase`'s fail only on the branch's
  planned changes (Phase 4 section 6), recorded with `yarn verify:scenes --update` once the
  branch is on `main`.
- **Marked done:** the file is `_DONE_p379_engine-events.md`; p380's and p384's `Blocks`, p425's
  mention name it, and p425's `Blocked by` (this plan alone) is gone. Open questions 1-4 are still open,
  here: they move to the plans they concern (or p990) before this file is removed.

## Open questions

1. **Entities across worlds.** An event's `entityId` is per world (index + generation); a second
   world's entity with the same number would reach a per-entity listener. A `world` in the event
   and the options, or a documented limit until a second world emits events?
2. **The wrappers' future:** keep `onAnimationNotify` and the rest for good as shorthands, or
   deprecate them in engine 7 for one way to listen.
3. **Position for the sound system:** whether a channel's `position` (debug-only here) becomes
   public, so a sound system places any channel's events without knowing each one's payload.
4. **A deferred `FRAME` emit:** whether an emitter inside an iteration it mustn't disturb needs
   `queueEvent` (told at a fixed point, `LATE_MAIN`) beside the synchronous `emitEvent`. None of
   Phase 2's does: each already tells after its loop.
5. **Clip notifies across scenes** (Phase 4's Grounding; decided: E12, option (a)): where the example's foot notifies live,
   given a clip's markers and notifies are the page's. (a) In its clip set's JSON, and the clip
   sets' metadata scoped to the scene that registered it (forgotten, and its notifies
   unregistered, at that scene's exit, so the next scene's sets register theirs): an engine change
   to `ClipSets.ts`, with tests. (b) Registered by the example's code at its load and unregistered
   at its exit, as the showcase and the bench do; its clip set the showcase's markers (the same
   signature, no warning): no engine change, but the example doesn't show the clip set's `bone`.
   (c) The same notifies in both scenes' clip sets, and the showcase's code notifies moved to a
   clip no set names: no engine change, two scenes kept in step by hand.
6. **A bone's world position under a moved skin** (Phase 4 section 2; decided: E13, option (a)): `getBoneWorldMatrix` is the
   root's world matrix × the bone's root-space matrix, while a skin is drawn by its skinned mesh's
   world matrix, so on a visual whose skinned meshes are moved in its group (the showcase's and
   the example's stand-in for p385's presentation offset) it gives the bone off by that move: the
   footprints would need the move undone by hand, and the Events tab's notify marks sit at the
   hips. (a) `getBoneWorldMatrix` takes a skinned instance's frame from its first skinned mesh, as
   the skeleton overlay does (the same for every instance whose skins are at identity, so a fix
   for the rest); (b) the example corrects it in its own code until p385; (c) p385's offset
   replaces the stand-in and `getBoneWorldMatrix` applies it.
