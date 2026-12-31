## Installing it

List [`animation()`](api:animation), from `aekasha/animation`, in `InitEngine`'s `features` after
[`character()`](api:character) (see
[How the app starts](hub:examples/quick-start#how-the-app-starts)). It doesn't need physics or
characters: a scene of animated props works with it alone.

Without it, a skinned model spawns as plain meshes in its bind pose (a T-pose, usually), with a
warning naming the feature, and an animated prop stands still. Nothing fails: the clips are
simply not read.

The feature's part of the first download is {{sbp:app.group:_engine/features/animation}}: its
flag, its two systems and its figures. The rest loads when it's used: the clip player
({{sbp:app.chunk:assets/AnimationPlayer.js}}, with the first scene that calls it or the animation
graph), the clips' extraction from a model ({{sbp:app.chunk:assets/AnimationGLTF.js}}, with the
first file that has skins or clips), the spawn ({{sbp:app.chunk:assets/AnimationSpawn.js}}) and
the evaluator ({{sbp:app.chunk:assets/AnimationEvaluate.js}}) with the first animated spawn, and
the animation graph's compile and evaluator ({{sbp:app.chunk:assets/AnimGraphRuntime.js}}, with
the first graph an instance takes). No three.js animation code is added.

## Models and clips

An animated model is an ordinary [imported asset](hub:features/scenes-and-assets#the-asset-types):
a GLB with skins (a character, a creature, a robot arm) or with animated nodes (a chest, a door,
a lever). Its clips can be in the same file or in a **clip library**: a GLB of a skeleton and
clips with no mesh, which every model on that skeleton plays, matched by bone name. The toolkit's
`ualHumanoid` is one (73 clips for its mannequins). List both in the scene's `importedAssets`.

The asset pipeline cleans the clips up when it encodes the file (a keep-list, constant tracks,
redundant keys, cubic curves baked): see
[Animated and skinned models](hub:features/asset-optimization#animated-and-skinned-models). The
engine plays `LINEAR` and `STEP` tracks; a `CUBICSPLINE` one it's given plays linearly on its
keys, with a warning.

Making them is a Techniques guide each:
[Rig and animate a character in Blender](hub:techniques/animation-blender-rigging) (your mesh on
the toolkit's skeleton, so the library plays on it, then clips of your own) and
[Import clips and retarget a library](hub:techniques/animation-importing-clips) (what to keep of a
large library, what the encode tells you about each clip, and a library made for another
skeleton).

## Playing a clip

[`spawnImportedAsset`](api:spawnImportedAsset) returns the instance's entity as
`animationEntityId` (the spawn's root: its group with `group: true`, else a group entity of its
own at `transform`). Every clip call takes it:

```ts
import { spawnImportedAsset } from 'aekasha';
import { playClip } from 'aekasha/animation';

const { animationEntityId: hero } = await spawnImportedAsset('ualMannequin', {
  material: 'heroBody',
  castShadow: true,
});
if (hero !== undefined) {
  // A clip of the model's own file, by name
  playClip(hero, 'Idle_Loop');
  // Or a clip of a library on the same skeleton
  playClip(hero, { importId: 'ualHumanoid', name: 'Walk_Fwd_Loop' });
}
```

- A clip is an [`AnimationClipRef`](api:AnimationClipRef): a name in the instance's own file, or
  `{ importId, name }`. [`playClip`](api:playClip) returns false, with a warning, for an entity
  that isn't an animated instance or a clip that isn't there; a library bone the model lacks is
  warned once and left out.
- The clips advance on the animation clock from the next frame: the render clock physics
  interpolates its bodies on, else the frame's time, so a character's pose and its body stay in
  step.
- The model's glTF materials aren't imported (as for every import): give the spawn a `material`.

## Loops, speed and seeking

```ts
playClip(hero, 'Interact', { loop: 'PING_PONG' });
playClip(hero, 'Walk_Fwd_Loop', { speed: -1 }); // backwards
playClip(hero, 'Jump_Start', { loop: 'ONCE', from: 0 });
```

- `loop`: `LOOP` (the default) starts again at the end, `PING_PONG` plays back and forth, `ONCE`
  holds its last pose.
- `speed` multiplies the clock: 0.5 is half speed, a negative speed plays in reverse (a `ONCE`
  clip then starts at its end).
- [`setClipTime`](api:setClipTime) seeks a playing clip (wrapped for `LOOP`, else clamped), and
  [`getClipTime`](api:getClipTime) reads it.
  [`pauseAnimation`](api:pauseAnimation) and [`resumeAnimation`](api:resumeAnimation) stop and
  start an instance's clock; a seek or a new clip still shows while it's paused, and a paused
  instance costs nothing a frame.
- Playing a clip that's already playing keeps its time (unless `from` is given) and takes the new
  options: `playClip(hero, 'Jog_Fwd_Loop', { speed: 1.4 })` speeds the jog up without a restart.

## Blends and crossfades

Several clips play at once, and the pose is their weighted average. The weights don't need to sum
to 1, and a bone one clip doesn't move counts at its rest pose for that clip's share:

```ts
import { crossFadeTo, playClip, setClipWeight, stopClip } from 'aekasha/animation';

// A diagonal walk: two clips of one length, half each
playClip(hero, 'Walk_Fwd_Loop', { weight: 0.5 });
playClip(hero, 'Walk_L_Loop', { weight: 0.5 });

// Every frame, from the stick: no allocation, cheap enough for many characters
setClipWeight(hero, 'Walk_L_Loop', stickX);

// To a run in 0.3 s: every other clip fades out and is removed
crossFadeTo(hero, 'Jog_Fwd_Loop', { duration: 0.3 });

// Or one clip out on its own
stopClip(hero, 'Walk_L_Loop', { fadeOut: 0.2 });
```

- `fadeIn` on [`playClip`](api:playClip) raises a clip's weight to `weight` over that time;
  [`setClipWeight`](api:setClipWeight) sets it at once (a weight of 0 keeps it playing, unseen).
- [`crossFadeTo`](api:crossFadeTo) takes `playClip`'s options with `duration` for the fade; 0
  switches at once.
- [`stopClip`](api:stopClip) removes it at once or after `fadeOut`. The bones no clip moves any
  more go back to their rest pose.

A weight per bone (the upper body from one clip, the legs from another), additive clips and
switches that react at once without evaluating both poses are the
[animation graph](#the-animation-graph)'s. A clip's travel doesn't move the character (see
[In place](#in-place)).

## In place

A character's clips keep it where its entity is: the top bones' movement on the ground plane is
left out, and their height and rotation play (a jump still rises, a crouch still drops). Move the
character with its controller or its transform. This is the default for a model with skins,
`inPlace: false` plays the clip's travel as it is. A model without skins (a prop) plays its
travel by default: a chest hopping as it rattles is its clip.

The travel left out isn't lost: an animation graph reads it to time its clips to the body that
moves the character (see [Matching the body](#matching-the-body)). The rigging guide's
[Root motion](hub:techniques/animation-blender-rigging#root-motion) keys it in Blender: the travel
and a turn on the root bone, a jump's height in the hips.

## Clip events and notifies

```ts
import {
  crossFadeTo,
  getAnimationNotifyId,
  onAnimationClipEvent,
  onAnimationNotify,
  registerClipNotifies,
} from 'aekasha/animation';

// A chain of one-shot clips: each one's end starts the next
const offEvents = onAnimationClipEvent(({ type, entityId, clip }) => {
  if (type === 'END' && clip === 'Jump_Land') crossFadeTo(entityId, 'Idle_Loop', { duration: 0.2 });
});

// Footsteps: a name at a time of a clip, for every instance playing it, at a foot's bone
registerClipNotifies({ importId: 'ualHumanoid', name: 'Walk_Fwd_Loop' }, [
  { name: 'footL', time: 0, minWeight: 0.5, bone: 'foot_l' },
  { name: 'footR', time: 0.667, minWeight: 0.5, bone: 'foot_r' },
]);
const footL = getAnimationNotifyId('footL');
const offNotifies = onAnimationNotify(({ notifyId, entityId, boneIndex, weight }) => {
  playFootstep(entityId, boneIndex, notifyId === footL ? 'LEFT' : 'RIGHT', weight);
});
```

- [`onAnimationClipEvent`](api:onAnimationClipEvent) tells `LOOP` each time a looping clip wraps
  or a ping-pong one turns (once a frame at most) and `END` once when a `ONCE` clip stops.
- [`registerClipNotifies`](api:registerClipNotifies) gives a clip named times (replacing any it
  had); [`onAnimationNotify`](api:onAnimationNotify) tells each one the clip's time passes, in
  the direction it plays, through a loop's wrap and a ping-pong's turn. A seek passes none.
  `minWeight` keeps a clip that's fading out, or a small part of a blend, from stepping twice.
- **What a notify tells** ([`AnimationNotifyEvent`](api:AnimationNotifyEvent)): its `notify` and
  `time`, the instance's entity, the import and the clip, and:
  - `weight`: the clip's share of the pose when it's told, 0-1 (its weight in the player; on a
    graph, its layer's weight × its AnimState's × its share of the blend). A footstep of a clip
    fading in is quieter: a volume.
  - `boneIndex`: the bone its `bone` names, -1 without one. A bone name, or on a graph's instance
    a role (`LEFT_FOOT`) of its rig. Where the foot is this frame is
    [`getBoneWorldMatrix`](api:getBoneWorldMatrix)`(entityId, boneIndex, out)`.
  - `notifyId`: the name's number, the same for every clip naming it
    ([`getAnimationNotifyId`](api:getAnimationNotifyId)), so a listener compares numbers.
- Both are told after every instance of the frame is posed, so a listener may play, stop or seek
  clips. The event object is reused: copy what you keep. Both return their remover.
- They're [event channels](hub:features/events), `animation.clipEvent` and `animation.notify`:
  [`onEvent`](api:onEvent) with an `entityId` hears one instance's only (a character's own
  footsteps), and the debug drawer's Events tab records them and marks each notify at its bone.
  Nothing is queued or tested while nobody listens.
- They're the presentation's: sounds, decals, particles. Code that acts in the simulation counts
  physics steps instead (see [Animated props](#animated-props)).
- `devTools/animation/findSyncMarkers.ts --notifies` prints a clip's foot plants as notifies
  with their bones, for a clip set's `notifies`. The [events example](hub:examples/events) stamps
  footprints and plays a sound on them.

## The animation graph

The clip player does what your code tells it, clip by clip. An **animation graph** decides for
itself: you give it what the game knows (a speed, a stance, a landing), and every frame it picks
the clips, blends them and switches between them. It has the parts a character's animation
needs: the upper body and the legs from different clips, blends over a speed or a direction,
switches that react in the frame they're asked for, feet that stay in step through a blend, and
starts and stops on the right foot. A graph is data (a `*.animGraph.json`, its clips in
`*.clipSet.json`s) or code with the same types, and one graph drives any number of instances.

| Name             | What it is                                                                                                               |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Fact             | A value from the game the graph reads: a number, a boolean, an enum or a trigger. Code sets it, or a character fills it. |
| Var              | The graph's own value, set when an AnimState starts: a number, a boolean or a timer.                                     |
| Body layer       | A state machine with a pose of its own, over the layers before it. The first is the base.                                |
| Bone mask        | How much of a layer each bone takes, by bone role or by bone name.                                                       |
| AnimState        | What a layer plays: a clip slot, a blend space or a Phrase.                                                              |
| Transition table | A layer's rows: from an AnimState (or any) to another when a condition holds, how fast and how.                          |
| Blend space      | Clips placed along one or two Facts, blended by where the value is.                                                      |
| Sync group       | Clips whose markers (left foot down, right foot down) keep them in step.                                                 |
| Phrase           | A start, a loop and a stop as one AnimState.                                                                             |
| Clip set         | The clips that fill a graph's slots, swapped at runtime for a stance, a weapon or a mood.                                |

The graph names **slots**, never clips: a clip set fills them, so one graph serves every
character whose clips fit it.

The sections below are the reference for each part. To build one a step at a time, from an idle
to a character moving in every direction with its starts, stops, turns and jumps, follow
[Build a locomotion graph](hub:techniques/animation-locomotion-graph).

### A graph in JSON

The showcase's graph row runs this one: an idle, a walk that starts, loops and stops on the foot
it planted last, and a run blending the walk, jog and sprint by the speed:

<<< src/app/scenes/animationShowcase/animationShowcaseWalkRun.animGraph.json

- **`facts`:** `speed` (the showcase's code sets it; on a character, the character fills it:
  [A character on a graph](#a-character-on-a-graph)) and `stopping`, which starts the stop a
  little before the speed falls. A `NUMBER` or `BOOL` Fact takes a `default`, an `ENUM` its
  `names`; a `TRIGGER` has none.
- **`vars`:** `fromIdle`, set to true by the idle's `onEnter` and to false by the run's. The walk's
  start plays only `when` it's true, so back from the run the walk goes straight into its loop.
- **`syncGroups`:** `feet`, its markers in the order of a cycle. The walk and the run are in it
  (`sync`), so they hand over on the same foot.
- **`layers`:** one, `base`, starting in `idle`. Its `states` are the idle (a clip slot), the
  walk (a Phrase: a start from idle, the loop, a stop chosen by the foot planted last, back to
  `idle` at its end) and the run (a 1D blend space over `speed`, each clip at the speed its feet
  travel at).
- **`transitions`:** its Transition table. `idle` to `walk` above 0.2 m/s, `walk` to `run` above
  1.5, back below 1.2 (the gap keeps it from flickering at one speed), `run` to `idle` at a stop.
  Each switch takes 0.3 s and inertializes.

The gather checks a graph as it will run: an unknown AnimState, Fact, Var, mask or sync group, a
condition that doesn't parse, a name given twice, each listed with its path
(`layers[0].transitions[3].when: …`), and fails on any. A scene names the graphs its code uses in
its `animGraphs` and their clip sets in its `clipSets`; the sets' imports are added to its
`importedAssets`. The locomotion graph guide's
[first step](hub:techniques/animation-locomotion-graph#1-the-files) starts a graph, its clip set
and a character on them, and each later step's JSON gathers as it is.

The scene's data holds only their ids. The definitions are in the app's data once each (the
graphs, the clip sets, and the rigs a graph's roles need), whichever scenes list them, so a
second scene on the same graph adds its ids to the first download, not another copy; a
production build holds those its shipped scenes list, without their names and descriptions (and a
graph's `__layout`, the [machine view](#the-machine-view)'s places of its nodes). A
scene can use only what it lists: an id it doesn't list is refused with a warning naming the list
to add it to.

### Clip sets

A clip set fills a graph's slots. The showcase's:

<<< src/app/scenes/animationShowcase/animationShowcaseBase.clipSet.json

- **`importId`:** the import its bare clip names are in (here the `ualHumanoid` library), else the
  instance's own. A clip of another import is `{ importId, name }`, as
  [`playClip`](api:playClip) takes it (the walk's start and stops are `ualHumanoid_gapClips`').
- **A slot:** a clip, the clip with its `markers` (its sync markers), `notifies` (as
  [`registerClipNotifies`](api:registerClipNotifies) takes them, a `bone` each by name or role),
  `speed` (see [Matching the body](#matching-the-body)), `contacts` (see
  [Pose modifiers](#pose-modifiers)) and `ik`, its hand IK curves (see [`HAND_IK`](#hand-ik)), or
  `variants`: the idle draws one of its two each time it
  starts, `Idle_Loop` twice as often, from the seeded random stream `anim:<id>` (the character's
  id, else the instance's), so a scene draws the same idles on every visit.
- **Markers, notifies, speed, contacts and curves are the clip's**, whichever set names them: the first
  set of a scene naming a clip gives it them, and a later set giving it others is warned and
  ignored. They last until that scene exits, so each scene's sets give their own, whichever scene
  was visited first; notifies registered by code stay until the code unregisters them.
- **The clips it names** come from clip libraries
  ([Import clips and retarget a library](hub:techniques/animation-importing-clips): what each
  keeps, the manifest's root speeds a `speed` reads), and their markers and contacts from the
  feet's plants (the locomotion graph guide's
  [step 2](hub:techniques/animation-locomotion-graph#2-move-at-the-body-s-speed) and
  [step 5](hub:techniques/animation-locomotion-graph#5-feet-on-the-floor)).

An instance takes its clip sets by name, the last over the others.
[`setAnimationClipSet`](api:setAnimationClipSet) puts one on top (a mood, a weapon) or takes it
off, and every AnimState goes on at its point of the cycle in its new clips; with `blend`, the
change is inertialized. The showcase's tired copy swaps in a set of two slots:

```ts
import { setAnimationClipSet } from 'aekasha/animation';

// The tired idle and walk over the base set, the other slots still the base's
setAnimationClipSet(hero, 'mood', 'animationShowcaseTired', { blend: 0.3 });
// And back
setAnimationClipSet(hero, 'mood', null, { blend: 0.3 });
```

### On an instance

[`setAnimationGraphAsync`](api:setAnimationGraphAsync) puts an animated instance on a graph, by
its id in the scene's data or by its definition, its clip sets by name. From the next frame its
pose is the graph's:

```ts
import { spawnImportedAsset } from 'aekasha';
import { getAnimState, setAnimationFact, setAnimationGraphAsync } from 'aekasha/animation';

const { animationEntityId: hero } = await spawnImportedAsset('aekashaMannequin', {
  material: 'heroBody',
});
if (
  hero !== undefined &&
  (await setAnimationGraphAsync(hero, 'animationShowcaseWalkRun', {
    clipSets: { base: 'animationShowcaseBase' },
  }))
) {
  setAnimationFact(hero, 'speed', 1.4); // Read at the next frame
  getAnimState(hero, 'base'); // 'idle' now, 'walk' once that frame has run
}
```

- It resolves false, with a warning saying why, for an entity that isn't an animated instance, an
  id the scene's lists lack (naming the list), a graph with problems or a slot without a clip. A
  later call for the same instance wins, and the graph's code loads with the first call.
- [`setAnimationFact`](api:setAnimationFact) takes a number, a boolean, an enum's name or `true`
  for a trigger; a name the graph doesn't declare is warned once.
  [`getAnimState`](api:getAnimState) answers a layer's current AnimState (a Phrase's name for any
  of its parts), [`getAnimStatePart`](api:getAnimStatePart) which part of a Phrase it's in, and
  [`getAnimYawDrift`](api:getAnimYawDrift) the visual's yaw against its root's (the `yawDrift` a
  row reads), and [`getAnimTilt`](api:getAnimTilt) how far its AnimStates' `tilt` turns the
  visual from its root (a get-up held upright, a slide on its slope).
- [`getSceneAnimGraph`](api:getSceneAnimGraph)`(id)` gives a graph the scene lists as its
  definition (undefined otherwise), the same object in every scene: a graph your code derives
  from it (a copy with another row, other weights) starts there.
- While the graph drives it, the clip player's calls on the instance warn and do nothing.
  [`pauseAnimation`](api:pauseAnimation) still pauses it, and
  [`clearAnimationGraph`](api:clearAnimationGraph) hands it back to the clip player.
- A prop whose colliders follow its clips can't take a graph: its clips run on the physics
  steps, and a graph on the frames.

In code, [`defineAnimGraph`](api:defineAnimGraph) and [`defineClipSet`](api:defineClipSet) give
the same definitions their types, so a row's `from` and `to`, a layer's `entry` and `mask` and an
AnimState's `onEnter` must name what the graph declares:

```ts
import { defineAnimGraph, defineClipSet, setAnimationGraphAsync } from 'aekasha/animation';

const graph = defineAnimGraph({
  facts: { speed: { type: 'NUMBER' } },
  layers: [
    {
      name: 'base',
      entry: 'idle',
      states: [
        { name: 'idle', motion: { slot: 'idle' } },
        { name: 'walk', motion: { slot: 'walk' } },
      ],
      transitions: [
        { from: 'idle', to: 'walk', when: 'speed > 0.2', duration: 0.2 },
        { from: 'walk', to: 'idle', when: 'speed < 0.1', duration: 0.25 },
      ],
    },
  ],
});
const clips = defineClipSet({
  importId: 'ualHumanoid',
  clips: { idle: 'Idle_Loop', walk: 'Walk_Fwd_Loop' },
});
await setAnimationGraphAsync(hero, graph, { clipSets: { base: clips } });
```

The graph is compiled once per definition object: build a changed graph as a new object.

### Conditions

A row's `when` is a string, the same in JSON and in code: `'speed > 0.2 && !stopping'`. It reads
the graph's Facts and Vars by name, numbers, `true` and `false`, and three values of its layer:
`timeInState` (seconds in the current AnimState), `phase` (how far its clips are: 0-1 a cycle,
counting on past 1 while it loops) and `syncMarker` (below). An enum Fact is compared with one
of its names in quotes: `"locomotionState == 'JUMP'"`. The operators are `!`, unary `-`, `*`, `/`,
`+`, `-`, `<`, `<=`, `>`, `>=`, `==`, `!=`, `&&`, `||` and parentheses, in the usual precedence,
and the functions `abs(x)`, `min(a, b)`, `max(a, b)`, `clamp(x, min, max)` and `wrapAngle(x)`
(an angle into -π to π, the short way round: `'wrapAngle(intentAngle - yawDrift) > 0.785'`).
A condition is parsed once when the graph is compiled, and an error names its column:
`'speed >> 2' at 7: unexpected '>'`.

### Transitions

Each frame a layer tries the rows that leave its current AnimState, and the first that holds
fires:

- **The order:** a higher `priority` first (default 0), then the table's order. A row `from: '*'`
  leaves any AnimState (a fall from anywhere), but never into the one it's in.
- **Holding a row back:** `minTimeInState` (seconds in `from` first) and `exitPhase` (how far its
  clips must be, 0-1: 1 is a one-shot clip's end). A row without `when` waits for those alone.
- **A trigger** is true for one evaluation, then false whether a row read it or not: a row held
  back that frame misses it.
- **`duration`** is the switch's time, and **`kind`** how it switches:
  - `CROSSFADE` (the default): both AnimStates sampled and blended over the time. A new switch
    during a fade stacks on it (up to four AnimStates fading at once).
  - `INERTIALIZE`: the new AnimState alone at once, and the difference from the pose shown
    before (and the speed it was moving at) decays to nothing over the time. Only one AnimState
    is sampled, and the new motion shows in the frame the row fires: the switch to use for a
    character's controls.
  - `FROZEN`: the new AnimState alone, the last pose held still and faded out over it. The
    cheapest; it suits a switch the eye doesn't follow.

A row into the AnimState it leaves starts it again from its beginning.

### Blend spaces

An AnimState's `motion` is a slot, a blend space or a Phrase:

- **`blend1D`:** points along one value (`x`), each a slot `at` a value. The value blends the two
  points around it, and past the ends the end's clip plays alone.
- **`blend2D`:** points on two (`x`, `y`), a direction and a speed, say: the points are joined
  into triangles once, the value blends its triangle's three, and outside them the nearest edge's
  two.
- **An axis** (`x`, `y`) is a Fact's or a Var's name, or an expression in the conditions' language:
  `'aimYaw - yawDrift'` blends by the aim against the visual, which may lag its body.
- An AnimState's clips share one phase, so a blend's clips of different lengths go through their
  cycles together, its `speed` (a number, a Fact's or Var's name, or an expression in the
  conditions' language: `'max(speed / 4, 0.5)'`) scales them, and its `loop` is `LOOP` (the
  default), `ONCE` or `PING_PONG`. An expression is worked out once a frame before the layers
  run, so it reads Facts, Vars and `yawDrift` (last frame's), not a layer's `timeInState`,
  `phase` or `syncMarker`.
- `startPhase` (0 to under 1) starts its clips there at every entry but one fading back in: a
  take-off from the frame the feet leave the ground. It's a seek, so the clips' notifies before
  it aren't told. A Phrase's start and stop take a `startPhase` of their own.

### Sync groups

Clips of one length keep their feet together in a blend; clips of different paces need their
markers. A sync group names markers in the order of a cycle (`footL`, then `footR`), and each
clip of an AnimState in the group has them at its own times (its clip set's `markers`). The
group's clips then go from marker to marker together, each at its own pace in between:

- A walk-to-run blend keeps both clips on the same step at every weight, its cadence the
  weights' blend of theirs.
- A row between two AnimStates of the group starts the new one at the old one's point of the
  cycle: a walk turning into a run lands on the same foot.
- `syncMarker` in a condition is the last marker the layer passed: `syncMarker == 'footL'` holds
  from the left foot's plant to the right's.
- A looping clip's markers repeat the group's order a whole number of times; a one-shot clip in
  the group (a Phrase's start or stop) needs two or more. A clip whose markers don't fit is
  warned, and plays through its length as one cycle.

The markers for a GLB's clips can be found by script: `npx tsx devTools/animation/findSyncMarkers.ts
<file.glb> --rig <file.rig.json> --clips Walk_Fwd_Loop,Jog_Fwd_Loop` prints the frames each foot
plants (low and still, with the clip's root motion) as a clip set's `markers`. Check them on the
model before you rely on them: a shuffle or a slide can fool it. The
[animation editor](#markers-notifies-and-contacts) finds them too, on its timeline, where you can correct them
against the feet's curves.

### Phrases

A move that starts, loops and stops is one AnimState, a **Phrase**: its `start`s, its `loop`,
its `stop`s and the AnimState it goes on to (`then`):

- **Into it:** a row into the Phrase plays the first `start` whose `when` holds, else goes
  straight into the loop. The start goes on into the loop at its `exitPhase` (its end by
  default).
- **Out of it:** once `stopWhen` holds (in a start or the loop), it plays the first `stop` whose
  `after` is the last marker passed (the foot that's down) and whose `when` holds, and at the
  stop's end goes to `then`. If `stopWhen` stops holding during the stop (the player pushes on
  again), the Phrase starts again from a start.
- Its own switches take the Phrase's `duration` and `kind` (0.2 s and `INERTIALIZE` by default),
  or a start's or stop's own. The rows from the Phrase in the table leave from any of its parts.
- [`getAnimState`](api:getAnimState) answers the Phrase's name throughout, and
  [`getAnimStatePart`](api:getAnimStatePart) its part by the clip slot playing (`start:walkStart`,
  `loop`, `stop:walkStopL`); the debugger shows the part too (`walk · stop:1`).

### Layers and Bone masks

A layer after the base plays over it, through its mask, at its `weight` (a number, a Fact's
or Var's name: an aim that comes and goes, or an expression: `'clamp(landSpeed / 9, 0, 1)'`).
The upper body aiming over the legs' walk:

```ts
import { defineAnimGraph } from 'aekasha/animation';

const graph = defineAnimGraph({
  facts: { speed: { type: 'NUMBER' }, aiming: { type: 'BOOL' } },
  masks: {
    // From the first spine bone up, the lower spine taking less of it
    upperBody: [
      { role: 'SPINE_1', weight: 1 },
      { role: 'SPINE_1', weight: 0.3, children: false },
      { role: 'SPINE_2', weight: 0.6, children: false },
    ],
  },
  layers: [
    { name: 'base', entry: 'idle', states: [{ name: 'idle', motion: { slot: 'idle' } }] },
    {
      name: 'upper',
      mask: 'upperBody',
      space: 'MESH', // The aim keeps its direction while the hips under it sway
      weight: 'aiming',
      weightBlendTime: 0.25, // In and out over a quarter of a second, not in one frame
      entry: 'aim',
      states: [{ name: 'aim', motion: { slot: 'aim' } }],
    },
  ],
});
```

- **A mask's entries** name a bone by its `role` or by `bone` name, with the weight the layer has
  on it and on every bone under it (`children: false`: on it alone). A later entry overrides an
  earlier one.
- **Roles** are a rig's bones by what they are (`HIPS`, `SPINE_1`, `LEFT_HAND`, the eyes'
  `LEFT_EYE` and `RIGHT_EYE`, `JAW`: the list is [`BONE_ROLES`](api:BONE_ROLES)), so one mask fits
  every rig. A model's `*.rig.json` names its
  bone for each role (the toolkit's mannequins have one), and an instance takes its import's rig
  from the scene's data, which carries the rigs only when one of the scene's graphs names a role.
  Code can pass `roles` instead.
- **A rig JSON** holds `importedAsset` (the import whose skeleton it describes: one rig per
  import), `roles` (its bone's name per role, a role it lacks left out) and `sockets` (see
  [Bones: sockets and attachments](#bones-sockets-and-attachments)). The animation editor's
  [New rig…](#making-animation-data) finds the roles by the bones' names; a model on the toolkit's
  skeleton copies a mannequin's
  ([The rig JSON](hub:techniques/animation-importing-clips#the-rig-json)).
- **`weightBlendTime`:** the seconds the weight takes from 0 to 1, or back, when its value changes,
  linearly (default 0: the layer comes and goes in one frame). Give it to a layer that a `BOOL` or
  a stance switches. An instance that's new, or shown again after it was hidden, starts at the
  value.
- **`blend`:** `OVERRIDE` (the default) replaces the pose under it by the mask's weights.
  `ADDITIVE` adds its pose's difference from a reference pose on top of whatever plays: see
  [Additive layers](#additive-layers).
- **`space`:** `LOCAL` (the default) blends each bone's rotation to its parent; `MESH` blends in
  the model's space, so a masked spine points where its clip says whatever the hips do.
- The base layer has every bone and overrides: a mask or `ADDITIVE` on it is an error. A layer
  at weight 0 isn't sampled, and each layer switches on its own: an upper-body row's
  inertialization leaves the legs alone.

### Additive layers

An `ADDITIVE` layer adds how far its pose is from a **reference** pose: a breath, a lean, a flinch
over an idle, a run or an aim, with no clip made for each pair. A flinch from any direction, from
one clip:

```ts
import { defineAnimGraph } from 'aekasha/animation';

const graph = defineAnimGraph({
  facts: {
    hit: { type: 'TRIGGER' },
    hitYaw: { type: 'NUMBER' }, // Where it came from: radians, positive left, 0 ahead
  },
  masks: {
    // The spine, the neck and the head: the arms follow the chest, so what they hold stays held
    torso: [
      { role: 'SPINE_1', weight: 1 },
      { role: 'LEFT_SHOULDER', weight: 0 },
      { role: 'RIGHT_SHOULDER', weight: 0 },
    ],
  },
  layers: [
    { name: 'base', entry: 'idle', states: [{ name: 'idle', motion: { slot: 'idle' } }] },
    {
      name: 'hit',
      mask: 'torso',
      blend: 'ADDITIVE',
      space: 'MESH',
      entry: 'none',
      states: [
        // Adds nothing: its clip held at its first frame, against that frame
        { name: 'none', motion: { slot: 'idle' }, speed: 0, reference: 'START' },
        {
          name: 'flinch',
          motion: { slot: 'hitChest' },
          loop: 'ONCE',
          reference: 'END', // The clip starts struck and ends on the idle
          turn: 'hitYaw - yawDrift', // Made for a hit from ahead, turned to this one
        },
      ],
      transitions: [
        { from: 'none', to: 'flinch', when: 'hit', duration: 0.06, kind: 'INERTIALIZE' },
        { from: 'flinch', to: 'none', exitPhase: 1, duration: 0.1 },
      ],
    },
  ],
});
```

- **`reference`**, on the layer: the rig's rest pose (`'REST'`, the default) or a slot's pose at a
  time (`{ slot: 'aimNeutral', time: 0 }`). Take it from the pose the clip was made over: against
  the rest pose, an idle's whole stance is added on top of the stance under it.
- **An AnimState's own `reference`** goes over the layer's: `'REST'`, a slot at a time, or its own
  clip's first or last frame (`'START'`, `'END'`: one clip, not a blend space; each of a slot's
  variants takes its own). A row between two AnimStates of different references switches as any
  other, with no jump.
- **`turn`**, on an `ADDITIVE` `MESH` layer's AnimState: its difference turned about the model's
  up, radians, positive left (a number, a Fact's or Var's name, or an expression). A clip that
  leans the chest back from a hit ahead leans it right from one on the left, and forward from one
  behind. It's read when the AnimState is entered and held while it plays, so the next hit's
  Facts don't swing this one.
- `'LOCAL'` adds each bone's change to the bone as it's turned now; `'MESH'` keeps the change's
  direction in the model's space, so a lean back is a lean back whatever the spine under it does.

::: warning An AnimState that adds nothing
An additive layer's resting AnimState still plays while the layer's weight eases out. A plain clip
there adds its whole pose, and the body jumps for a moment. Hold it on its reference: `speed: 0`
with `reference: 'START'`, as `none` above, or the layer's own reference slot at speed 0.
:::

### Actions

A shot, a reload, picking something up: a move your code asks for once, and wants to hear the end
of. An AnimState plays an **action** when it names the action's trigger, and the rows into it say
when it can play:

```ts
import { defineAnimGraph } from 'aekasha/animation';

const graph = defineAnimGraph({
  facts: { fire: { type: 'TRIGGER' } },
  layers: [
    {
      name: 'base',
      entry: 'armed',
      states: [
        { name: 'armed', motion: { slot: 'armed' } },
        { name: 'shot', motion: { slot: 'shot' }, loop: 'ONCE', action: 'fire' },
      ],
      transitions: [
        { from: 'armed', to: 'shot', when: 'fire', duration: 0.05, kind: 'INERTIALIZE' },
        // A shot during a shot starts it again
        { from: 'shot', to: 'shot', when: 'fire', duration: 0.05, kind: 'INERTIALIZE' },
        { from: 'shot', to: 'armed', exitPhase: 1, duration: 0.15 },
      ],
    },
  ],
});
```

[`requestAnimationAction`](api:requestAnimationAction) asks for it, and the
[event channel](hub:features/events) `animation.action` tells what became of it:

```ts
import { getEventChannel, onEvent } from 'aekasha';
import { requestAnimationAction } from 'aekasha/animation';

// Asked for up to 0.2 s early (the gun still being drawn, a reload about to end)
requestAnimationAction(hero, 'fire', { wait: 0.2 });

const off = onEvent(
  getEventChannel('animation.action'),
  ({ type, action }) => {
    if (action === 'fire' && type === 'REFUSED') playDryClick();
  },
  { entityId: hero }
);
```

| `type`    | Told when                                                                                                                          |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `START`   | An AnimState naming the action becomes its layer's current one.                                                                    |
| `END`     | It's left at its end: a `ONCE` clip played out.                                                                                    |
| `CUT`     | It's left before its end (a looping action always is), or entered again (a shot during a shot: `CUT`, then `START`, in one frame). |
| `REFUSED` | No row took the request within its `wait`.                                                                                         |

- **Every `START` gets one `END` or `CUT`** while the instance and its graph live, so what you
  begin at the one you can undo at the other. Clearing or replacing the graph, or deleting the
  instance, tells nothing more.
- **`wait`** is seconds of the instance's own clock (default 0: the next frame only). The trigger is
  set every frame until a row takes it. Asking again for an action that waits replaces its wait.
- **What it returns:** false, with a warning, without a graph (one still loading too) or for a name
  no AnimState plays. Whether it plays is the channel's to tell.
- Several AnimStates may name one action (a pistol's shot and a rifle's). An action played on two
  layers at once (the legs kneel in one, the arms reach in the other) is named on one of them, so
  it starts and ends once. Its clip's notifies are told by both layers: let a listener do its work
  once. A Phrase can't be an action.
- [`setAnimationFact`](api:setAnimationFact)`(hero, 'fire', true)` sets the trigger for one frame
  without any of this: nothing is told of it unless an action starts.
- The events come after the frame's notifies, so a notify on an action's last frame is told before
  its `END`. [`AnimationActionEvent`](api:AnimationActionEvent) also has the layer's and the
  AnimState's names.

**An action never holds the body.** The graph shows what the game decided, so these stay in your
code:

- **Standing still for it:** hold the character's intent from `START` to `END` or `CUT`.
- **What a shot hits:** cast its ray in the simulation, at the step the shot was asked for. A `shot`
  notify is its flash and its sound.
- **A thrown object:** make its body in a step system too, the `release` notify's time after the
  throw was asked for, counted in steps. A notify comes on the frame clock, so a body made on it
  starts at another step on every visit.

### A character on a graph

A [character asset](hub:features/characters#characters-in-json) whose visual is an imported
asset takes its graph by id:

<<< src/app/scenes/animationShowcase/animationShowcaseRunner.character.json

The gather adds the graph and the sets to the scene's lists, checks that the sets fill every slot
the graph plays, and the scene's load puts the visual on the graph, with the sets under their ids
(`setAnimationClipSet(entityId, 'animationShowcaseBase', …)` swaps one), and its character fills
the Facts the graph declares under these names, with these types, each frame:

| Fact                                     | Type      | What it is                                                                                             |
| ---------------------------------------- | --------- | ------------------------------------------------------------------------------------------------------ |
| `speed`                                  | `NUMBER`  | m/s on the ground plane, relative to a moving platform.                                                |
| `speedRatio`                             | `NUMBER`  | `speed` over the controller's `maxVelocity`.                                                           |
| `moveAngle`                              | `NUMBER`  | The velocity's direction against the facing, radians, positive to the left (0 forward, ±π backward).   |
| `intentAngle`, `intentAmount`            | `NUMBER`  | The move input's direction the same way, and its length (0-1): a start reads it before the body moves. |
| `velocityForward`, `velocityLeft`        | `NUMBER`  | The velocity in the facing's frame, m/s: a 2D blend space's axes (`moveAngle` jumps at ±π).            |
| `intentForward`, `intentLeft`            | `NUMBER`  | The move input the same way, its length up to 1.                                                       |
| `yawRate`                                | `NUMBER`  | The character's own turn, rad/s, positive to the left.                                                 |
| `isGrounded`, `isRunning`, `isCrouching` | `BOOL`    | As the controller's state has them.                                                                    |
| `crouchBlend`                            | `NUMBER`  | How far the crouch has gone, 0 standing to 1.                                                          |
| `wantsCrouch`                            | `BOOL`    | Whether the crouch is going down or held: the crouch input, or a stand-up blocked by a low ceiling.    |
| `groundSlope`                            | `NUMBER`  | The ground's angle from level, radians.                                                                |
| `groundGap`                              | `NUMBER`  | How far the floor is under the body, m: about 0 standing, more on a slope's hop or over a ledge.       |
| `fallSpeed`                              | `NUMBER`  | The body's downward speed, m/s: 0 rising or standing.                                                  |
| `timeToGround`                           | `NUMBER`  | Seconds until a fall reaches the floor under the body, `Infinity` with no floor in its ray's reach.    |
| `impactSpeed`                            | `NUMBER`  | The speed the body will land at, m/s (0 with no floor in reach): against `tumbleSpeed`, a tumble.      |
| `tumbleSpeed`                            | `NUMBER`  | The controller's `tumblingGroundSpeedThreshold`: a landing faster than it tumbles.                     |
| `locomotionState`                        | `ENUM`    | The [locomotion state](hub:features/characters#its-state), its `names` any of the states.              |
| `locomotionStateTime`                    | `NUMBER`  | Seconds since the shown body entered it.                                                               |
| `takeOff`, `land`                        | `TRIGGER` | In the frame the body is shown leaving the ground in a jump, or landing from a jump or a fall.         |
| `landSpeed`                              | `NUMBER`  | The landing's speed, m/s downward.                                                                     |
| `stopDistance`                           | `NUMBER`  | How far the body still goes before it stops or turns back, m: what a stop's distance match reads.      |
| `targetSpeed`                            | `NUMBER`  | The speed the move input asks for, m/s: a walk start or a jog start before the body has a speed.       |
| `turnsToMove`                            | `BOOL`    | Whether the body turns to face its move (the controller's `turnToMoveDirection`).                      |
| `bodyTilt`                               | `NUMBER`  | The body's tilt from upright, radians: about π/2 lying after a tumble.                                 |
| `faceUp`                                 | `NUMBER`  | Which way a lying body faces: -1 face down, 1 on its back, about 0 on its side (picks a get-up).       |

The triggers and the time follow the body as it's drawn (physics interpolates it a little behind
its last step), so a landing's trigger fires in the frame the feet are shown touching down. They
come from the controller's [motion facts](hub:features/characters#motion-facts), which any
controller can fill. A Fact under one of these names with another type is warned and left to your
code, and the graph may declare others for your code to set. In code, `setAnimationGraphAsync`'s
`character` option (the [`createDynamicCharacter`](api:createDynamicCharacter) result's
`character`) does the same for any instance.

::: note The visual's mount
A character's body is placed by its capsule's centre and faces +x, where a mannequin stands on its
feet and faces +z. A character's graph mounts its visual on the body by itself: the skinned meshes
half the body's height down, a quarter turn round, and scaled from the rig's rest height to the
body's height. A character asset's `animation.mount` (or `setAnimationGraphAsync`'s `mount`)
changes any of the three (`scale: 1` keeps the rig's own size), and
[`setAnimationMount`](api:setAnimationMount) places any animated instance's meshes in its root.
:::

### Matching the body

A character's capsule reaches a jog in a tenth of a second and stops within a metre, where a
clip takes a second or more to get going or to stop. An AnimState's `match` times its clips to the
body instead of the clock, from their **root motion**: how far, which way and how fast each clip's
root bone travels, read from the clip itself the first time it plays (the travel
[in place](#in-place) leaves out of the pose). A walk's start, loop and stops on one character:

```ts
import { defineAnimGraph } from 'aekasha/animation';

const graph = defineAnimGraph({
  facts: {
    speed: { type: 'NUMBER' },
    targetSpeed: { type: 'NUMBER' },
    stopDistance: { type: 'NUMBER' },
    crouchBlend: { type: 'NUMBER' },
    isCrouching: { type: 'BOOL' },
  },
  syncGroups: { feet: { markers: ['footL', 'footR'] } },
  layers: [
    {
      name: 'base',
      entry: 'idle',
      states: [
        { name: 'idle', motion: { slot: 'idle' } },
        {
          name: 'walk',
          sync: 'feet',
          // The loop: its clip at the body's speed
          match: { speed: 'speed' },
          motion: {
            phrase: {
              // The start: its clip as far along its path as the body has gone
              start: [{ slot: 'walkStart', when: 'speed < 1', match: { distance: 'START' } }],
              loop: { slot: 'walk' },
              // The stops: the foot lands where the body stops (stopDistance from now)
              stop: [
                { slot: 'walkStopL', after: 'footL', match: { distance: 'STOP' } },
                { slot: 'walkStopR', after: 'footR', match: { distance: 'STOP' } },
              ],
              stopWhen: 'targetSpeed < 0.3',
              then: 'idle',
            },
          },
        },
        // Down as far as the capsule is: the clip's phase is the crouch's blend
        {
          name: 'crouchDown',
          motion: { slot: 'crouchEnter' },
          loop: 'ONCE',
          match: { phase: 'crouchBlend' },
        },
      ],
      transitions: [
        { from: 'idle', to: 'walk', when: 'targetSpeed > 0.3', duration: 0.2, kind: 'INERTIALIZE' },
        { from: 'idle', to: 'crouchDown', when: 'isCrouching', duration: 0.1, kind: 'INERTIALIZE' },
        { from: 'crouchDown', to: 'idle', when: '!isCrouching', duration: 0.1 },
      ],
    },
  ],
});
```

- **A speed match**, `{ speed, clamp? }` ([`AnimSpeedMatchDef`](api:AnimSpeedMatchDef)): the clips
  play at the value (a numeric Fact or Var, m/s) over their own speed (a blend's, by its weights;
  × the visual's mount scale), the rate kept within `clamp` (default `[0.8, 1.25]`). The speed
  that's left past the clamp is the stride a `STRIDE_WARP` takes up (see
  [Pose modifiers](#pose-modifiers)); without one, the feet slide. In a blend space whose points sit at their clips' speeds the rate is about 1
  already, so the match serves its ends (slower than the walk, faster than the sprint) and a
  scaled visual. Clips under 0.05 m/s (an idle) play at the AnimState's `speed` alone.
- **A clip set's `speed`** (m/s) on a clip replaces its root's: a sideways or backward walk's
  root may sway or travel at another speed than its feet.
- **A distance match**, `{ distance, remaining?, clamp? }`
  ([`AnimDistanceMatchDef`](api:AnimDistanceMatchDef)), one clip (`{ slot }`) played `ONCE`: its
  time is the point of its root's path that has gone as far as the body:

  - `'START'`: as far as the body since the AnimState's entry. A body that starts quickly takes the
    clip's push-off with it.
  - `'STOP'`: the path its clip has left is `remaining` (a numeric Fact or Var, default
    `stopDistance`, which a character fills: how far its body still goes), so the stop's last
    step lands where the body stops. Once the body is still, the clip plays on to its end.
  - `'PIVOT'`: a `'STOP'` to the clip's turning point, then a `'START'` from it once the body
    turns back: a jog's reversal.

  Its first frame jumps to its distance (a seek: the notifies before it aren't told), and after
  that its time goes at a rate within `clamp` (default `[0.5, 3]`), so a body blocked by a wall
  doesn't freeze the clip and one much faster than the clip leaves its feet behind. A Phrase's
  starts and stops take a `match` of their own over the Phrase's: the loop matches the speed,
  they the distance.

- **A phase match**, `{ phase }` ([`AnimPhaseMatchDef`](api:AnimPhaseMatchDef)), one clip played
  `ONCE` and not synced: its phase is the value (a numeric Fact or Var, or an expression:
  `'1 - crouchBlend'`), clamped to 0-1, each frame, forward or back. A transition clip follows a
  blend the game owns: the crouch above goes down in the capsule's 0.25 s rather than the clip's
  0.83, and goes back up with the blend when the crouch is let go before it's down. Its notifies
  are told only while the phase moves forward; it takes no `startPhase`, its `speed` plays no part,
  and a Phrase's parts can't have one.

### The visual against the body

A character's visual is mounted on its body and turns, tilts and rises with it. Three settings of
a base layer's AnimState let it part from the body for a while, and the body never knows:

- **`yaw`** ([`AnimYawMode`](api:AnimYawMode)), how the visual turns against the body. The
  difference is the **drift**: the built-in `yawDrift` in conditions and expressions (radians,
  positive left, the visual's yaw less the body's), and
  [`getAnimYawDrift`](api:getAnimYawDrift) in code.
  - `'BODY'` (the default): the drift eases back to 0 at the graph's `drift.yawRate` (degrees a
    second, default 180).
  - `'HOLD'`: the visual keeps its yaw in the world while the body turns, up to `drift.maxYaw`
    (degrees, default 120), past which it turns with the body. An idle that turns in place: rows on
    `abs(yawDrift)` play a turn clip once the lag is large enough.
  - `'CLIP'`: the clips' root turn is taken out of their pose, and the visual turns from where it
    was to the body by the share of its clip's turn played. It ends facing the body whatever the
    clip's angle and however far the body turned meanwhile: a 90° turn clip serves a 60° lag, a
    start at an angle and a pivot alike. A clip turning under 1° counts as `'BODY'`.
  - `'TRAVEL'`: the visual turns at `drift.yawRate` so that its clip's travel goes along the body's
    ground velocity, whichever way the body faces: a slide down a slope, a roll. It holds under
    0.5 m/s, and without a character it's `'BODY'`.
- **`tilt`** ([`AnimTiltMode`](api:AnimTiltMode)), how the visual tilts against the body:

  - `'BODY'` (the default): with the body (a tumble rolls it).
  - `'UPRIGHT'`: upright on the ground under the body, facing the way the body will face once it's
    righted, its clip's root path played into its place so the clip's end lands on the body: a
    get-up from lying, as the body rights itself.
  - `'GROUND'`: its up along the ground's normal, standing where the capsule touches the slope: a
    slide lying on it.
  - `'LEAN'`: rolled into the curve of its path about the feet's line, as a runner leans round a
    bend ([Leaning into turns](#leaning-into-turns)). For the blend it counts as `'BODY'`, so a
    get-up cut by a move still blends out over the switch; the lean eases in and out by a half-life
    of its own, in any AnimState.

  The tilt blends in over the row's `duration` into the AnimState, and out over the one out of it.
  [`getAnimTilt`](api:getAnimTilt) reads the angle it's turned by.

- **`height`** ([`AnimHeightMode`](api:AnimHeightMode)), where the visual stands:

  - `'BODY'` (the default): on its body, the capsule's bottom.
  - `'GROUND'`: on the floor the character's floor ray sees under the body. A dynamic character's
    capsule bounces up to 0.3 m going up steps, and hops up to 0.45 m walking and 0.8 m running
    down a slope, while the floor under it is steady. While the floor is more than
    `drift.groundReach` under the capsule (metres, default 0.8: a fall, not a hop), the ray
    misses or there's no character, it's the body's.

  The height eases toward its target with `drift.heightHalfLife` (seconds to go half the way,
  default 0.05), so a step's edge rises over a few frames, and so does a switch between the two.
  It's for the upright AnimStates: a `'GROUND'` tilt places the visual itself.

  Which floor is the graph's `drift.ground`: `'RAY'` (the default) the floor ray's under the
  body, or `'FEET'` the lower of the feet's floors from a [`FOOT_IK`](#pose-modifiers) with
  `floor: 'CASTS'` (the ray's while neither foot has one). On stairs `'FEET'` stands the visual on
  the lower step and the other leg bends up to the higher. On a slope it stands it on the downhill
  foot's floor, half a stride's rise under the ray's, and over rocks it follows each plant. The
  toolkit's graph keeps `'RAY'`: along a ramp over steps the ray's floor is smooth, the pelvis'
  drop gives the lower foot its reach, and `'FEET'` put the feet farther from the ground
  ([measured](#feet-on-stairs-and-rocks)).

A Phrase's start and stop take their own `yaw`; its loop, and all of them for `tilt` and
`height`, the Phrase's. The settings are the base layer's only (an error on another layer), and a
graph that uses none of them costs nothing for them. The graph's `drift`
([`AnimDriftDef`](api:AnimDriftDef)) holds the rates, the limits, the floor and the lean.

#### Leaning into turns

A `'LEAN'` AnimState rolls the visual into its turn about the ground under the body: the feet stay
on their line and the hips and the head go in, as the clip library's lean clips do. The toolkit's
[locomotion graph](#what-it-plays) leans its `move` so:

```ts
import { defineAnimGraph } from 'aekasha/animation';

const graph = defineAnimGraph({
  facts: {},
  // The lean's defaults, written out
  drift: { lean: { angle: 7, acceleration: 7, maxAngle: 12, halfLife: 0.15 } },
  layers: [
    {
      name: 'base',
      entry: 'move',
      states: [{ name: 'move', motion: { slot: 'jog' }, tilt: 'LEAN' }],
    },
  ],
});
```

- **What it leans by:** the curve of the body's path, its ground velocity's turn rate × that
  velocity: the sideways acceleration a body on that path has. The body's facing doesn't count: a
  turn on the spot leans none, nor a start that turns the body while it still moves straight, and
  a curve leans at any facing, backing round it the other way, strafing round it forward or back.
  Under 0.5 m/s it doesn't lean, and without a character it stands upright.
- **How far:** `drift.lean` ([`AnimLeanDef`](api:AnimLeanDef)): `angle` (degrees, default 7) at a
  sideways acceleration of `acceleration` (m/s², default 7: a jog round a 4 m circle), in
  proportion, at most `maxAngle` (degrees, default 12). A faster body leans more for the same
  curve, up to the clamp. It's a gain and a clamp, not physics: a body leaning truly into the turn
  a dynamic character makes at a jog would lie at 70°.
- **Eased, then clamped:** it goes half the way to its target in `halfLife` (seconds, default
  0.15; 0 at once), so a path turning in steps (a body's velocity changes at the physics steps, a
  route's corners) averages out, and a reversed curve rolls through upright.
- **The feet and the aim:** under a lean, [`FOOT_IK`](#pose-modifiers) keeps the feet on the floor
  and a planted foot flat on it, the pelvis dropping for the leg that needs it, and
  [`getAimAngles`](api:getAimAngles) measures in the leaned frame: an aim takes the roll out the
  next frame, and an [`AIM_IK`](#the-barrel-on-the-point) closes the rest.
- [`getAnimTilt`](api:getAnimTilt) includes the lean.

Measured on the toolkit graph at the defaults (the Ækasha mannequin and the MPFB human on dynamic
characters, WebGPU in Chrome, the median of each lap):

| Path                                                       | Lean                                        |
| ---------------------------------------------------------- | ------------------------------------------- |
| A jog round a 4 m circle (5.4 m/s)                         | 6.7°                                        |
| A sprint round it (8.3 m/s: 17 m/s²)                       | 11.6°, at the clamp                         |
| A walk round a 2 m circle                                  | 0.9°                                        |
| A walk or a jog starting 90° or 170° to its side           | 0°                                          |
| A cut: a jog's 135° corner, its velocity turned at 30 m/s² | The clamp at the corner (1.7° over the leg) |

The app's `animationShowcase` scene runs them in its locomotion row:
`?isDebug=true&startScene=animationShowcase&animationShowcaseLegs=lean` starts both humans at the
laps (a jog round a circle each way, a sprint, a walk).

### Pose modifiers

The layers make a pose from clips; **pose modifiers** then bend it to fit the body, the ground
and the game: legs that stride further than their clip, hips turned toward the move, a chest
turned to an aim and a gun's barrel put on it, feet held where they landed and stood on the ground
under each, hands and a head kept out of the floor in a tumble, a head turned to look at something,
a hand on the grip of what it holds or flat on a wall, a claw reaching for a point
([Reaching with IK](#reaching-with-ik)), a tail swinging behind the body
([Secondary motion](#secondary-motion)). They're the graph's `modifiers`
([`AnimModifierDef`](api:AnimModifierDef)), run in their order on the layers' pose before the
bones are written:

```ts
import { defineAnimGraph } from 'aekasha/animation';

const graph = defineAnimGraph({
  facts: {
    speed: { type: 'NUMBER' },
    velocityLeft: { type: 'NUMBER' },
    velocityForward: { type: 'NUMBER' },
    isGrounded: { type: 'BOOL' },
  },
  modifiers: [
    // The stride the speed match's clamp leaves over
    { type: 'STRIDE_WARP' },
    // The hips and legs toward the move, the chest keeping the facing
    { type: 'ORIENTATION_WARP', direction: { left: 'velocityLeft', forward: 'velocityForward' } },
    // On the ground only: a planted foot held, then each foot on the ground under it
    { type: 'FOOT_LOCK', weight: 'isGrounded' },
    { type: 'FOOT_IK', weight: 'isGrounded', floor: 'CASTS' },
  ],
  layers: [
    // A base layer whose loop matches the speed (Matching the body above)
  ],
});
```

- **`weight`**, 0-1: a number, a numeric or boolean Fact or Var, or an expression (default 1). At
  0 a modifier is skipped and costs nothing. **`layer`** is the layer whose clips it reads (their
  speed match, their travel, their contacts), the base by default.
- **`weightBlendTime`:** the seconds its weight takes from 0 to 1, or back, when its value changes,
  linearly, as a [layer's](#layers-and-bone-masks) (default 0: at once). Give it to a modifier whose
  weight a `BOOL` switches, so it fades in and out instead of popping; it's skipped once the eased
  weight is 0. A new or settled instance starts at the value.
- **Bones by role:** each names the bones it moves by their
  [roles](#layers-and-bone-masks) (the hips, each side's upper leg, lower leg and foot, the
  spine), so it fits any rig with a role map. A rig missing a role it needs refuses the graph,
  with a warning, and the gather fails a character whose rig lacks one. The IK modifiers take a
  bone's name too.
- The legs are bent by an analytic two-bone solve, each foot's rotation kept, and the pelvis
  lowers when a leg can't reach.

**`STRIDE_WARP`** ([`AnimStrideWarpDef`](api:AnimStrideWarpDef)): where a speed match's clamp
leaves the clips slower (or faster) than the body, it scales each foot's distance from the hips
along the way the clips travel by the share left over, so the feet keep up without a faster rate.
The share is kept within `clamp` (default `[0.5, 1.5]`), and past it the rate leaves the match's
clamp instead. One a layer.

**`ORIENTATION_WARP`** ([`AnimOrientationWarpDef`](api:AnimOrientationWarpDef)): turns the hips
and legs about the vertical from the way the clips travel toward the body's move (`direction`, its
`left` and `forward` in the facing's frame: a character's `velocityLeft` and `velocityForward`),
up to `maxAngle` (degrees, default 45), the spine turned back so the chest keeps the facing. On
one clip it turns the whole angle between the clip's travel and the move; on a blend space whose
points sit at their clips' velocities, what the blend misses: eight directions of clips look like
any. An idle, which doesn't travel, isn't turned.

**`AIM_YAW`** ([`AnimAimYawDef`](api:AnimAimYawDef)): turns the chest toward an aim, the arms, the
neck and the head with it and the hips and legs not at all, so a gun stays on its target over any
gait. **`AIM_IK`** ([`AnimAimIkDef`](api:AnimAimIkDef)) then turns the spine by what's left, so a
held gun's barrel lands exactly on the point. See [Aiming](#aiming).

**Contacts:** where each foot is down in a clip, from its plant to its lift, is the clip's data
like its markers: a clip set's clip gives `contacts`
([`ClipContact`](api:ClipContact): `foot`, a bone or a role, and its `start` and `end` in
seconds; a loop's may run across its end). The toolkit's walk:

```json
"walkFwd": {
  "clip": "Walk_Fwd_Loop",
  "markers": [
    { "name": "footL", "time": 0 },
    { "name": "footR", "time": 0.667 }
  ],
  "contacts": [
    { "foot": "LEFT_FOOT", "start": 0, "end": 0.55 },
    { "foot": "RIGHT_FOOT", "start": 0.667, "end": 1.317 }
  ]
}
```

`npx tsx devTools/animation/findSyncMarkers.ts <file.glb> --rig <file.rig.json> --contacts --roles`
prints them for a GLB's clips, as it prints the markers; check them on the model, as the markers.
A clip without contacts locks nothing, tilts no foot and predicts no landing, and the gather checks
their times against the clip's length.

**`FOOT_LOCK`** ([`AnimFootLockDef`](api:AnimFootLockDef)): a foot its clips have down stays where
it landed in the world while the body moves on and the visual turns, so it doesn't slide.

- **When it holds:** a foot's planted share is the weight of the layer's clips whose time is
  inside one of its contacts; at 0.5 or more it locks where it's shown (a foot still blending back
  from a lock locks where it is, so nothing pops), and the leg is bent to reach it.
- **When it lets go:** when the share falls under 0.5, or when the pose's foot gets more than
  `maxDistance` (metres, default 0.15) from the lock: then it waits for its contact to end before
  it locks again, so a dragged foot isn't locked again a frame later. A released foot blends back
  to the pose over `blendTime` (default 0.15 s).
- **The jumps:** the locks are dropped at a settle, at weight 0 and when the body moves faster than
  25 m/s or more than 1 m in a frame (a teleport).
- Held feet let a turn in place shuffle with them, up to `maxDistance`. Give it a weight that's 0
  in the air and when the body leaves the clips behind (a slide, a tumble).
- [`getAnimFootLock`](api:getAnimFootLock)`(entityId, 'LEFT' | 'RIGHT')` reads how firmly a foot
  is held: 1 held, falling to 0 as it blends back, undefined without a `FOOT_LOCK`.

**`FOOT_IK`** ([`AnimFootIkDef`](api:AnimFootIkDef)): stands the feet on the floor. Its `floor`
says which: `'RAY'` (the default) is the plane a character's floor ray sees, through its last hit
along the ground's normal, one plane for both feet; `'CASTS'` gives each foot its own, from rays
of its own (below).

- Each foot keeps its height over the visual's ground in the pose, measured from the plane under
  it, so on a slope the uphill foot rises and the downhill one drops; never under its height in the
  rig's rest pose (the ankle over the sole, and the toes when the rig maps them), so a pose that
  sinks a foot (an air pose's hanging toe at a landing) is lifted onto the floor.
- The pelvis lowers as far as the lower foot's leg needs, at most `maxDrop` (metres, default
  0.25), easing there with `dropHalfLife` (default 0.08 s), so an edge doesn't snap it. It never
  rises over the pose.
- Each foot turns from upright toward its floor's normal by its planted share (its clips'
  contacts), so a foot in the air keeps its swing.
- After a `FOOT_LOCK`, a held foot keeps its place and takes the floor's height.
- Without a character, or with no floor in the ray's reach, it does nothing (the pelvis eases
  back).

**Each foot on its own ground** (`floor: 'CASTS'`): one plane under the body's centre doesn't know
the ground under each foot. On stairs whose body walks a ramp, the feet follow the ramp and the
toes go into the next riser; on rocks, a foot stands in the air beside a rock or inside it. With
casts:

```ts
{ type: 'FOOT_IK', weight: 'isGrounded', floor: 'CASTS' }
```

- **Three rays a foot,** straight down from over its heel, its ball and its toe tip: from `castUp`
  over them (metres, default 0.5: the highest step a foot finds over where the pose has it) to
  `castDown` under them (default the leg's length). The highest hit is the foot's support, so a
  toe over the next step finds it. A rig without toe roles casts at the ankle alone.
- **Its own floor:** a plane through the support along its normal, then everything above on it:
  the foot's height, its tilt by its own normal, the pelvis as low as the lower foot's leg needs.
  A normal steeper than 60° (a ray grazing a step's side) counts as level at the hit's height.
- **Eased:** a foot's floor goes half the way to a new one in `floorHalfLife` (seconds, default
  0.05), so a step's edge rises over a few frames and a frame's miss doesn't pop. The plane is
  eased, not the height: on an even slope a moving foot doesn't lag.
- **The plant predicted:** a foot in the air, in the last half of its swing toward its next
  contact, is also cast where its clip will put it down (the foot's place at the contact's start,
  moved along the clip's root path to then), and the higher hit wins. Up a step, the foot comes
  down onto it instead of through its edge; down a step, it keeps the step it's leaving until its
  own rays are past the edge. It reads the clip's [contacts](#pose-modifiers), so a clip without
  them isn't predicted, nor one turning 1° or more, played ping-pong or reversed.
- **A held foot,** after a `FOOT_LOCK`, is cast where it's held: it takes the ground's height and
  normal there.
- **What the rays see:** what a character's body touches, but no character (its own colliders or
  another's) and no sensor. Physics' [reserved groups](hub:features/physics#reserved-groups) part
  the two: a `BODY_ONLY` collider is walked on by the bodies and not seen by the feet (a ramp over
  stairs), a `FEET_ONLY` one is stood on by the feet and not touched by a character (the steps
  under the ramp).
- **Where they miss:** a foot whose rays find nothing takes the floor ray's plane (a hole under one
  foot: no lift), then none (its pose's place). A character that isn't a physics object (the
  animation editor's sandbox) uses the floor ray's plane.
- **With physics on a worker** (the default), the feet of every character go to it in one request a
  frame and each foot uses the last answer, a frame late: exact for a held foot, which doesn't
  move; a foot crossing an edge takes the new height a frame after. On the main thread they're
  cast in the frame.

How close they put the feet on stairs and rocks, against the floor ray:
[Feet on stairs and rocks](#feet-on-stairs-and-rocks).

::: warning A foot over a step's edge floats
A foot planted across a step's nosing finds the upper step under its heel or its toe tip and stands
on it level, so the rest of its sole hangs over the lower tread, by up to a riser. Walking a test
course's stairs, the toolkit's mannequin floated about 8 cm on average going down and 6 cm going up
0.20 m steps; the floor ray's plane floats there too. The fix it needs, the foot pitched onto the
edge or the plant moved off it, is [an open issue](hub:issues/foot-over-a-step-edge-floats).
:::

**`LIMB_CLAMP`** ([`AnimLimbClampDef`](api:AnimLimbClampDef)): keeps the head, the hands and the
feet over the floor. A landing, a roll, a tumble or a get-up was made on flat ground; on a slope or
by a step its hands, its head or its feet go through the floor. Put it last, after the feet:

```ts
{
  type: 'LIMB_CLAMP',
  // Only while these play: its weight is their share of the layer's blend
  states: ['landHard', 'roll', 'tumble', 'getUpFront', 'getUpBack'],
  floor: 'CASTS',
}
```

- **`states`:** the AnimStates of its `layer` it applies in (default every one). Its weight is ×
  their share of the layer's blend, so it fades in and out with their crossfades, and at 0 it
  costs nothing and casts nothing. A [Phrase](#phrases) named covers each of its parts.
- **`bones`** ([`AnimLimbClampBone`](api:AnimLimbClampBone)): the ends it keeps up, `HEAD`,
  `LEFT_HAND`, `RIGHT_HAND`, `LEFT_FOOT` and `RIGHT_FOOT` (default all five). Each by its roles:
  a limb is clamped only when the rig maps its upper bone, its lower one and its end (the neck and
  the head for the head), and none is required.
- **`margin`:** the height kept between the floor and an end, metres: one number for all, or
  `{ head, hands, feet }` (defaults 0.1 from the head bone's origin, the skull's base; 0.04 from
  the wrist; the feet 0 over their rest heights, as `FOOT_IK` keeps them).
- **How it lifts:** a hand or a foot under its margin is lifted straight up by a two-bone solve
  (the upper arm or leg turned, the elbow or knee bent, the end keeping its rotation), its x and z
  kept, or pulled in toward its shoulder or hip at the height wanted when the limb can't reach.
  The head is lifted by turning the neck toward the up, at most 60°.
- **The floor:** `'RAY'` (the default) the floor ray's plane; `'CASTS'` a ray straight down from
  each end, from `castUp` over it (default 0.5 m: the deepest an end can be through the floor and
  still find it) to `castDown` under it (default 1 m: an end higher than that over any floor isn't
  clamped), a foot's at its heel, ball and toe tip. A ray that misses means no floor in reach: no
  lift. A foot already standing on a casting `FOOT_IK`'s floor takes that one. The floors aren't
  eased: a clamp is a limit, and an end crossing a step's edge takes the new height at once (a
  frame late with physics on a worker).

**`LOOK_AT`** ([`AnimLookAtDef`](api:AnimLookAtDef)): turns the spine, the neck, the head and the
eyes toward a point, each by its share of the turn and within its [joint limit](#joint-limits),
eased in and out. The point is an [IK target](#reaching-with-ik) of the graph:

```ts
import { defineAnimGraph } from 'aekasha/animation';

const graph = defineAnimGraph({
  facts: {},
  targets: { lookAt: { type: 'POINT' } },
  modifiers: [
    // Last but a LIMB_CLAMP: after an AIM_YAW, so the head looks from where the chest aims
    { type: 'LOOK_AT', target: 'lookAt', keepChest: 'aim' },
  ],
  layers: [
    // Whatever plays, and an aim layer named 'aim'
  ],
});
```

```ts
import { setAnimationTarget } from 'aekasha/animation';

// Once: someone's head, wherever they go
setAnimationTarget(hero, 'lookAt', { entity: npcId, offset: { position: { x: 0, y: 1.6, z: 0 } } });
// Look away: the head eases back to its clip
setAnimationTarget(hero, 'lookAt', null);
```

- **The shares:** each spine bone takes 0.1 of the turn, the neck 0.25 and the head the rest
  (`shares: { spine, neck }`; the three spine bones and the neck at most 1). A bone its limit holds
  passes what it couldn't take on to the bones after it, so a stiff neck gives the head more; past
  the head's limit, the look falls short. Each bone turns about the visual's up, then up or down:
  the head stays upright, never rolled.
- **The eyes** (the roles `LEFT_EYE` and `RIGHT_EYE`, which the toolkit's MPFB human maps) each turn
  the rest of the way onto the point, up to their own limits. A rig without them looks with its
  head; `eyes: false` leaves them to the clip.
- **In front only:** a point more than `maxAngle` (degrees, default 100) from the visual's forward
  is let go, the look easing back (`behind: 'RELEASE'`, the default), or held at that edge, on the
  side toward it (`'HOLD'`). The body is yours to turn, as for an aim.
- **Nothing pops:** the look eases in over `blendTime` (default 0.3 s) once its target is set and
  in front, and out when it's unset or let go, holding where it last looked; the direction it looks
  in turns at most `turnRate` (degrees a second, default 360), so a point that jumps is followed,
  not snapped to. Its weight is its own × its `layer`'s applied weight × that ease.
- **`keepChest`** names a layer (an aim's) whose applied weight keeps the chest where it is: the
  spine's shares × (1 − that weight), the neck and the head taking the rest. With a gun out the
  chest stays on its aim and the head looks; as the aim layer fades, the chest joins in again.
- Unset, it costs nothing: it returns before it builds a bone. The toolkit's
  [locomotion graph](#the-look) has one, off until your code sets `lookAt`.

### Aiming

An aim is two angles, and each has its own means: **up and down** from poses, on an additive layer
over whatever holds the gun, and **left and right** by `AIM_YAW`, which needs no clips:

```ts
import { defineAnimGraph } from 'aekasha/animation';

const graph = defineAnimGraph({
  facts: {
    aiming: { type: 'BOOL' },
    aimYaw: { type: 'NUMBER' }, // Radians against the body's facing, positive left
    aimPitch: { type: 'NUMBER' }, // Radians, positive up
  },
  masks: { upperBody: [{ role: 'SPINE_1', weight: 1 }] },
  modifiers: [
    // After an ORIENTATION_WARP, if there is one: it turns the chest on from the facing
    { type: 'AIM_YAW', yaw: 'aimYaw', layer: 'aim' },
  ],
  layers: [
    // The gun held straight ahead. Over a walk this is a masked layer on the legs' base
    { name: 'base', entry: 'hold', states: [{ name: 'hold', motion: { slot: 'aimHold' } }] },
    {
      name: 'aim',
      mask: 'upperBody',
      blend: 'ADDITIVE',
      space: 'MESH',
      reference: { slot: 'aimNeutral', time: 0 },
      weight: 'aiming',
      weightBlendTime: 0.25,
      entry: 'aim',
      states: [
        {
          name: 'aim',
          motion: {
            blend1D: {
              x: 'aimPitch',
              points: [
                { slot: 'aimDown', at: -1.4 },
                { slot: 'aimNeutral', at: 0 },
                { slot: 'aimUp', at: 1.4 },
              ],
            },
          },
        },
      ],
    },
  ],
});
```

- **`yaw`** is against the body's facing: a Fact's or Var's name, or an expression. The modifier
  takes out how far the visual lags its body (the [drift](#the-visual-against-the-body)), so the
  gun stays on the target while an idle's feet stay put and the body turns under them.
- The angle goes up the spine in even shares (`SPINE_1`, and `SPINE_2` and `SPINE_3` when the rig
  has them), up to **`maxAngle`** (degrees, default 90). **`layer`** is the layer whose weight it
  turns by: the aim layer's, so the two come and go together.
- **The points' places:** put each pose `at` the pitch the gun has in it, then check between them.
  A blend of bone rotations doesn't turn the barrel by exactly the blend's share (the toolkit's
  pistol went 7 % past the Fact upward, until its end points were moved out).

[`getAimAngles`](api:getAimAngles) gives both angles from a point in the world, each frame:

```ts
import { getAimAngles, setAnimationFact } from 'aekasha/animation';

// Kept: nothing is allocated a frame
const aim = { yaw: 0, pitch: 0 };
const FROM_HAND = { role: 'RIGHT_HAND' } as const;

// Each frame, in APP_LOGIC or later, before the animation
if (getAimAngles(hero, target, aim, FROM_HAND)) {
  setAnimationFact(hero, 'aimYaw', aim.yaw);
  setAnimationFact(hero, 'aimPitch', aim.pitch);
}
```

- It aims from the chest (`SPINE_3`) unless you give a `role` or a `bone`. **Aim a gun from the
  hand that holds it:** the gun runs beside the line from the chest, so from there the toolkit's
  pistol misses by about 25 cm at any distance, and from the hand by 8 to 9.
- It reads the last shown pose, so it's a frame behind.

**The body is yours to turn.** The graph never turns it: past `maxAngle` the chest stops
following, and a target behind a character stays behind it. Turn the body toward its target (a
character's `intent.faceYaw`, in a step system), and the rest follows: standing, the spine takes
the angle until the legs turn in place; moving, the hips turn to the move and the chest to the
aim.

```ts
// In APP_PHYSICS_STEP: a character's yaw 0 faces +X, and π/2 faces -Z
intent.faceYaw = isAiming ? Math.atan2(-(target.z - body.z), target.x - body.x) : null;
```

#### The barrel on the point

The poses and `AIM_YAW` get a gun near its target, not onto it: a blend of bone rotations isn't
exactly its share between two poses, the angles are from the hand while the muzzle is ahead of it
and above, and another rig's hands hold the gun a little differently. **`AIM_IK`**
([`AnimAimIkDef`](api:AnimAimIkDef)) closes what's left: it turns the spine until the barrel points
at the aim point. Two more [IK targets](#reaching-with-ik): the point, and the barrel, which is the
gun itself:

```ts
import { defineAnimGraph } from 'aekasha/animation';

const graph = defineAnimGraph({
  facts: {},
  targets: {
    aim: { type: 'POINT' },
    // Its position the muzzle, its +z the barrel's direction
    barrel: { type: 'TRANSFORM' },
  },
  modifiers: [
    { type: 'AIM_YAW', yaw: 'aimYaw', layer: 'aim' },
    // After the coarse aim and the feet (a FOOT_IK's pelvis drop moves the muzzle)
    { type: 'AIM_IK', target: 'aim', barrel: 'barrel', layer: 'aim' },
  ],
  layers: [
    // The aim layers above
  ],
});
```

```ts
import { getAimAngles, setAnimationFact, setAnimationTarget } from 'aekasha/animation';

// Once: the pistol, with its muzzle in its own frame (its barrel along its +z)
setAnimationTarget(hero, 'barrel', { entity: pistol, offset: { position: { x: 0, y: 0.064, z: 0.181 } } });

// Kept: the call copies the point, so nothing is allocated for it
const aimAt = { position: target };

// Each frame, beside the Facts
if (getAimAngles(hero, target, aim, FROM_HAND)) {
  setAnimationFact(hero, 'aimYaw', aim.yaw);
  setAnimationFact(hero, 'aimPitch', aim.pitch);
  setAnimationTarget(hero, 'aim', aimAt);
}
```

- **The barrel is set once**, to the entity [attached](#bones-sockets-and-attachments) to the hand:
  it's read at its socket in this frame's pose, after the coarse aim, and it follows the gun from
  the holster to the hand by itself. Without an item, a rig socket with an offset does too
  (`{ socket: 'weaponR', offset }`).
- **Only a gun the spine carries:** an item on a bone under `SPINE_1` (a hand, a shoulder) is
  corrected; one in a holster on the hips, a world place or an entity on no bone gives no
  correction (its weight 0).
- **The turn** is the shortest one from the barrel's direction to the line from its muzzle to the
  point, shared evenly over the spine bones as `AIM_YAW`'s, so the arms and the gun turn with the
  chest and the hips and legs not at all. The muzzle moves as the chest turns, so it reads the
  barrel again and turns again, up to four times: the barrel ends within a hundredth of a degree.
- **`maxCorrection`** (degrees, default 10) is the most it turns: a larger miss is the pose's to
  fix. Its weight is its own × its `layer`'s applied weight, so it eases with the aim layer.
- **A shot's kick:** a clip that kicks the gun up is the aim's error too, and `AIM_IK` turns up to
  `maxCorrection` of it back. Give it a weight that's off while the shot plays, eased
  (`weightBlendTime`): the toolkit's graph turns it off in its shots and reloads over 0.1 s. Its
  pistol's kick peaks 15.7° from the aim without an `AIM_IK`, 16.3° with the graph's (its ease out),
  and 7.0° with one always on.

The coarse aim's miss and `AIM_IK`'s, measured on 2026-12-30 on the toolkit's humanoids standing
(their GLBs in Node, the toolkit's graph, its pistol in `weaponR`, the angles from the right hand,
a point 6 m out), the barrel's angle from the line to the point in degrees:

| Aim's pitch | Ækasha mannequin | UAL mannequin | MPFB human | With `AIM_IK` |
| ----------: | ---------------: | ------------: | ---------: | ------------: |
|        −80° |             6.32 |          6.32 |       6.47 |      ≤ 0.002 |
|        −60° |             3.26 |          3.26 |       3.35 |      ≤ 0.001 |
|        −40° |             1.19 |          1.19 |       1.29 |      ≤ 0.001 |
|        −20° |             0.68 |          0.68 |       0.77 |      ≤ 0.001 |
|          0° |             0.86 |          0.86 |       0.96 |      ≤ 0.001 |
|         20° |             0.72 |          0.73 |       0.86 |      ≤ 0.001 |
|         40° |             1.37 |          1.36 |       1.57 |      ≤ 0.001 |
|         60° |             3.49 |          3.48 |       3.74 |      ≤ 0.004 |
|         80° |             6.61 |          6.59 |       6.89 |      ≤ 0.007 |

So the default 10° covers the pistol's whole range with room for a clip's own wander. `AIM_IK`
doesn't replace `AIM_YAW`: the coarse aim stays a crowd's cheap path, and `AIM_IK` takes its last
degrees.

::: dev-only The sweep
`AEK_AIM_IK_RIGS=1 npx vitest run src/_engine/features/animation/graph/AimIk.test.ts -t toolkit
--silent=false` (about 4 s): the table above, then the shot's kick frame by frame.
:::

### Reaching with IK

Three pose modifiers bend a pose so that a bone reaches a point your game gives it: a hand on a door
handle, a foot on a step, a robot arm's claw on an item. **`TWO_BONE_IK`** bends a limb of three
bones (an arm, a leg) exactly and at a fixed cost. **`HAND_IK`** is that solve made for a hand: the
grip of what it holds on the target, while some AnimStates or some part of a clip plays, or the
palm flat on a wall it finds. **`CHAIN_IK`** turns a line of bones of any length (a robot arm, a
tentacle, a tail, a spine) toward the point, within each joint's [limits](#joint-limits).

The points are the graph's **IK targets**: it declares them by name, its modifiers name them, and
your code sets them on the instance. The [IK reach example](hub:examples/ik-reach) is the
toolkit's robot arm on three `CHAIN_IK`s, picking up blocks and setting them down.

```ts
import { defineAnimGraph } from 'aekasha/animation';

const graph = defineAnimGraph({
  facts: { reaching: { type: 'NUMBER' } },
  // POINT: a position. TRANSFORM: a position and a rotation
  targets: { handle: { type: 'TRANSFORM' } },
  modifiers: [
    {
      type: 'TWO_BONE_IK',
      root: 'RIGHT_UPPER_ARM',
      mid: 'RIGHT_LOWER_ARM',
      end: 'RIGHT_HAND',
      target: 'handle',
      // The hand turned as the handle is
      matchRotation: true,
      // The elbow down and a little out: in the visual's frame, +x is left
      pole: { direction: [-0.3, -1, 0] },
      // Eased in by the game, 0 to 1
      weight: 'reaching',
    },
  ],
  layers: [
    // Whatever plays: an idle, a walk
  ],
});
```

```ts
import { setAnimationFact, setAnimationTarget } from 'aekasha/animation';

// Once: the handle's entity, wherever it goes (the door can swing)
setAnimationTarget(hero, 'handle', { entity: handleId });
setAnimationFact(hero, 'reaching', 1);
// Let go: the arm plays its clip again
setAnimationTarget(hero, 'handle', null);
```

- **Unset, a modifier does nothing:** it runs at weight 0 until its target is set, and a new graph
  on the instance starts with every target unset. `null` unsets one.
- **The weight** (a number, a Fact, a Var or an expression) × its `layer`'s applied weight blends
  each bone it moves from the pose's rotation toward the solve's. So a weight of 0.5 bends the arm
  halfway, where moving the point halfway would swing the elbow to its pole at once.
- **Bones by role or by name:** each bone field is a [role](#layers-and-bone-masks) when it's one of
  `BONE_ROLES` (`'RIGHT_HAND'`), else a bone's name in the model (`'wrist'`). A graph by roles fits
  every rig with a role map; one by names solves a model without one: a machine, a creature. A role
  the rig hasn't, or a name the model hasn't, refuses the graph with a warning, and the gather
  fails a character whose model lacks one.
- **They run in the list's order**, as the other modifiers do, each on the pose the one before left:
  put a hand's IK after a `FOOT_IK`, so it reaches from where the body stands.

#### Where a target is

[`setAnimationTarget`](api:setAnimationTarget)`(entityId, name, target | null)` takes one of three
([`AnimationTarget`](api:AnimationTarget)), read each frame by the modifiers that name it:

| Target                                                                      | Is                                                                                                                          | Read                                                                                                                                                                                                                                                       |
| --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `{ position, rotation? }`                                                   | A place in the world: the rotation a quaternion, which a `TRANSFORM` target needs.                                          | Where you last set it. Set it again each frame to follow something; keep the object and change its numbers, and the call allocates nothing.                                                                                                                |
| `{ entity, offset? }`                                                       | An entity's place (its Object3D's), × an offset in its space.                                                               | Each frame. An entity [attached to a bone](#bones-sockets-and-attachments) is read at its socket in this frame's pose, not where it was drawn last frame: a hand reaches for an item the other hand holds, and meets it.                                   |
| `{ instance?, socket, offset? }`, or `role` or `bone` in the socket's place | A bone of an animated instance, this one by default: by a rig socket, a role or a name, × an offset after the socket's own. | This instance's: its pose as the modifiers before this one left it. Another instance's: its pose of this frame, since an instance with such a target is posed after the others. Two instances reading each other: one of them sees the other's last frame. |

- **Set once** for an entity or a bone: the bone and the socket are looked up at the call. An
  entity or an instance deleted later reads as unset.
- **The modifiers read a target in the world**, so it holds while the body moves and the visual
  turns: a hand on a rail stays on the rail while the character walks.
- A call that can't be done returns false and warns once (an entity without a graph, a name the
  graph doesn't declare, a `TRANSFORM` target in the world without a rotation, a bone not found),
  and leaves the target unset.
- [`getAnimationTarget`](api:getAnimationTarget)`(entityId, name, out)` gives where it is in the
  world, as set or as last read: to draw a marker on it, or to see where an entity's target was.

#### `TWO_BONE_IK`

[`AnimTwoBoneIkDef`](api:AnimTwoBoneIkDef): `root`, `mid` below it and `end` below that, solved
analytically: the end is on the target when the limb can reach it.

- **The middle joint stays a hinge.** The limb bends in the plane it bends in now (a straight limb
  toward its +z), or toward **`pole`** ([`AnimTwoBonePoleDef`](api:AnimTwoBonePoleDef)): `{ direction:
[x, y, z] }` in the visual's frame (+z forward, +y up, +x left: a knee's `[0, 0, 1]`), or `{ target
}`, one of the graph's targets, a point the knee or elbow points at.
- **Past its reach** the limb points straight at the target. **`softReach`** (0 to under 1, default 0) eases the last share of the limb's length, so a target pulled away straightens it smoothly
  instead of snapping it straight: 0.05 eases the last 5 %, at the cost of a miss there.
- **The end** keeps its rotation in the visual's frame, so a foot stays level as the leg bends; with
  **`matchRotation`** it takes a `TRANSFORM` target's (the hand turned to the handle).
- A bone between two of the three (a twist bone between the upper and lower arm) keeps its own
  rotation. Joint limits don't apply: the hinge is the limit.

#### `HAND_IK`

[`AnimHandIkDef`](api:AnimHandIkDef): a `TWO_BONE_IK` on one arm, by `side` (`'LEFT'` or
`'RIGHT'`: that side's `UPPER_ARM`, `LOWER_ARM` and `HAND` roles), with what a hand needs on top:
the grip it holds by, and a weight from the AnimStates or the clips that want it. The toolkit's
[locomotion graph](#the-hands) holds its guns and its carried items with twelve of them. Two from
it, a rifle's:

```ts
import { defineAnimGraph } from 'aekasha/animation';

const graph = defineAnimGraph({
  facts: {},
  targets: { rifleSling: { type: 'TRANSFORM' }, handguard: { type: 'TRANSFORM' } },
  modifiers: [
    // The right hand's grip on the rifle where it hangs, over the part of the draw its clip says
    {
      type: 'HAND_IK',
      side: 'RIGHT',
      layer: 'upper',
      target: 'rifleSling',
      tip: 'weaponR',
      states: ['rifleEquip'],
      curve: 'grip',
    },
    // The left palm under the handguard while the rifle is held
    {
      type: 'HAND_IK',
      side: 'LEFT',
      layer: 'upper',
      target: 'handguard',
      tip: 'palmL',
      states: ['rifleIdle', 'rifleFire'],
      weightBlendTime: 0.15,
    },
  ],
  layers: [
    // A base layer, and an upper one playing rifleEquip, rifleIdle and rifleFire
  ],
});
```

```ts
import { setAnimationTarget } from 'aekasha/animation';

// Once each, when the rifle spawns: where it hangs, and where the left palm holds it on the rifle
setAnimationTarget(hero, 'rifleSling', { socket: 'rifleBack' });
setAnimationTarget(hero, 'handguard', {
  entity: rifle,
  offset: { position: { x: 0.0172, y: 0.0514, z: 0.25 }, rotation: { x: -90, y: -35, z: 90 } },
});
```

- **`tip`:** a [socket](#bones-sockets-and-attachments) of the rig on the hand. The hand is placed so
  that the socket lands on the target, its rotation too, so the target can be the item's own frame:
  `weaponR`, where the rig holds a gun, onto the rifle's rest place. Without it, the hand bone's
  origin and frame. On a rig without that socket this `HAND_IK` stays off with a warning (the gather
  warns for a JSON character) and the rest of the graph runs; a socket on another bone than the
  hand refuses the graph.
- **`matchRotation`** is on by default: the hand takes the target's rotation, so the target is a
  `TRANSFORM`. Off, it keeps its own and the target may be a `POINT`. `pole` and `softReach` are
  [`TWO_BONE_IK`](#two-bone-ik)'s: by default the elbow bends the way the pose bends it.
- **`states`:** the AnimStates of its `layer` it applies in (default every one, a
  [Phrase](#phrases) covering its parts). Its weight is × their share of the layer's blend.
- **`curve`:** a name of the clips' [`ik` curves](#a-hand-s-curves). Its weight is × their value at
  the clips' times, by the clips' weights, so the clip says when the hand reaches. A clip without
  one counts 0.
- **Its weight** is its own × its layer's applied weight × that share, and **`weightBlendTime`**
  eases the whole of it. A switch into its AnimStates by `INERTIALIZE` puts the share at 1 at once;
  with 0.15 s the hand goes onto the handguard over 0.15 s instead of in a frame. A curve that
  changes no faster than 1 / the blend time a second is followed exactly.
- **An item on a bone is read where its socket holds it this frame**, after the modifiers before
  this one: put the off hand's `HAND_IK` after the one that moves the hand holding the item, and
  it meets the item. A target that hangs from this arm's own hand moves nothing: the hand is on it
  already.
- No joint limits, as for `TWO_BONE_IK`: the elbow is a hinge.

::: warning Meeting an item: target where it rests, not the item
A hand that takes an item (a gun from its holster, a crate from the floor) reaches for the place
the item is at, not the item. From the frame your code attaches the item to the hand, an entity
target reads where the hand already is, and the curve's fall would take the hand back to the
clip's place with the item in it: the jump you wanted gone, a frame later. A place stays put while
the curve eases the hand back onto its clip, the item riding it: the toolkit graph's `holster` is
the rig's `holsterR` socket, and its `itemHandle` a world place you set as the pick-up starts.
:::

#### A hand's curves

A clip's `ik` ([`ClipIkCurve`](api:ClipIkCurve)) in its clip set: when a `HAND_IK` naming the curve
applies over the clip's time. The toolkit rifle's draw, whose right hand takes the rifle off the
back at its `grip` notify:

```json
"rifleEquip": {
  "clip": "Rifle_Draw",
  "notifies": [{ "name": "grip", "time": 0.4, "bone": "RIGHT_HAND" }],
  "ik": [
    { "name": "grip", "from": 0.2, "peak": 0.367, "to": 0.467 },
    { "name": "grip", "from": 0.367, "peak": 0.467, "to": 0.533 }
  ]
}
```

- **A curve** is 0 before `from`, eases up to 1 at `peak` and back down to 0 at `to` (seconds from
  the clip's start, `from ≤ peak ≤ to`, within the clip: the gather refuses one past its end).
- **A clip's curves of one name add**, up to 1, so two sharing an edge hold 1 between their peaks:
  above, the hand is on the sling from 0.367 to 0.467 s, the notify inside, so the rifle goes from
  the back into the hand without a jump.
- **Hold it over the frames the clip's hand is still** at the item, which the
  [animation editor](#the-timeline) shows frame by frame: a single peak would move an IK'd hand
  through them. To hold 1 to the clip's end, end the last curve at its length rounded up (the
  gather takes 1 ms past it): rounded down, it's 0 on the last frame.
- They're the clip's, as its markers are: the first set naming it gives them. The animation
  editor's Clip tab neither shows nor edits them: write them in the JSON (its saves keep them).

#### A hand on a wall

With **`wall`** ([`AnimHandWallDef`](api:AnimHandWallDef)) in the target's place, the hand goes flat
on a wall it finds itself: a stop at a wall, a lean on one. The toolkit graph's two, on `idle` and
`move` under a walk's speed:

```ts
import { defineAnimGraph } from 'aekasha/animation';

// The wall's keys at their defaults
const lean = {
  wall: {},
  states: ['idle', 'move'],
  weight: 'speed < 0.8',
  weightBlendTime: 0.3,
} as const;
const graph = defineAnimGraph({
  facts: { speed: { type: 'NUMBER' } },
  modifiers: [
    // Each palm on a wall its own casts find, standing or walking slowly
    { type: 'HAND_IK', side: 'LEFT', tip: 'palmL', ...lean },
    { type: 'HAND_IK', side: 'RIGHT', tip: 'palmR', ...lean },
  ],
  layers: [
    // Whatever plays
  ],
});
```

- **The casts:** three level rays from the shoulder, the visual's forward, 45° out to the hand's
  side and straight out to it, from `castBack` behind the shoulder (default 0.1 m) as far as the
  hand can reach. The wall is the nearest one the rays hit facing within `maxAngle` of the ray back
  (default 60°): a wall grazed isn't leaned on. They go in one batch with a casting `FOOT_IK`'s, so
  a frame late with physics on a worker, and only on a character that's a physics object.
- **The place:** level with the shoulder's foot on the wall, `drop` under it (default 0.1 m) and
  `along` it toward the visual's forward and the hand's side (default 0.1 m). The palm faces into
  the wall, the fingers up it, turned `fingers` (default 30°) toward `along`'s way.
- **In reach:** the hand goes on the wall while that place is between `minReach` and `reach` of the
  arm's length from the shoulder (defaults 0.35 and 0.9; nearer, the body is against the wall). Once
  on, it lets go only 0.05 of the arm past either, so a body sliding to a stop doesn't flicker the
  hand on and off.
- **Eased:** the contact goes into the weight, so `weightBlendTime` eases the hand on and off the
  wall. The wall's plane is eased too (`halfLife`, default 0.08 s), and a wall that's gone (a
  doorway) lets the hand ease off where it was, then the next wall is taken at once.
- **`tip`** is a palm socket: its +z out of the palm, its +y along the fingers, on the palm's skin.
  The toolkit's humanoids have `palmL` and `palmR`; give your rig's its own.
- Each hand casts for itself, so a wall straight ahead takes both (a brace) and a wall beside the
  near one. To keep one off, put a Fact of yours in its weight.
- **Only the arm moves:** the fingers keep the clip's pose (a loose fist on an idle), and the
  elbow bends the way the pose does, so braced it hangs down. A `pole` out to the side opens it.

**A ledge** is a target, not a wall: a `HAND_IK` with `tip: 'palmL'` and a `TRANSFORM` your game (or
its climbing) sets on the edge, the palm's +z down into the top, its +y over the edge.

#### `CHAIN_IK`

[`AnimChainIkDef`](api:AnimChainIkDef): `from` down to `to`, each the parent of the next, at most
64 bones, by one of two solvers:

- **`FABRIK`** moves the joints' positions toward the target and back, then turns each bone onto
  its new line, keeping its twist: for a free or loosely limited chain (a tentacle, a tail, a
  spine). A joint's cone holds between the passes; with tight cones it can stall short of a
  target, where CCD gets there (see [What IK costs](#what-ik-costs)).
- **`CCD`** turns one joint at a time, from the end up, each by its best turn toward the target:
  for hinged, mechanical chains (a robot arm, a crane). A hinge takes its exact best angle about its
  axis.

The settings: **`tip`**, the point that reaches, a point `[x, y, z]` in the end bone's frame or the
name of a [rig socket](#bones-sockets-and-attachments) on it (the gripper's grip between its
fingers; by default the end's origin, so the end itself doesn't turn); **`iterations`** (1-100,
default 10) and **`tolerance`** (default 0.001: a millimetre on a rig in metres), it stops at
whichever comes first; **`maxStep`** (degrees, default 0: none), the largest turn a joint takes in
one step, so that CCD doesn't curl the end first.

::: tip One chain per job
A chain solves best when every joint in it can move the tip toward the target. The toolkit's
robot arm is three `CHAIN_IK`s, not one: its turret alone turns the arm's plane toward the
target (one iteration, a `tip` ahead of it), the shoulder, elbow and wrist put the wrist over the
point, and the wrist's roll and pitch point the claw down at it. As one chain, a target straight
to the arm's side left the pitching joints nothing to turn toward, and missed by up to a metre.
:::

::: warning CCD's dead ends
CCD can settle in a local minimum: a joint against its limit, turned the wrong way, the tip short of
a target it could reach. With the robot arm as one chain, 2 of 180 targets within its reach ended
20 cm off, at shoulder height to its side (three.js' `CCDIKSolver` ends on the same two). Each frame
solves from the clip's pose, so such a target misses the same way every frame: split the chain as
above, or narrow the limit the joint stops against. And a hinge with a range can jump from one limit
to the other across the angles it can't take, so a target moving near a limit can pop.
:::

### Joint limits

How far each joint may turn from its rest pose is the rig's: the `limits` of its `*.rig.json`
([`RigJointLimitDef`](api:RigJointLimitDef)), by role or by bone name, in degrees in the bone's own
frame. The toolkit's robot arm:

```json
"limits": {
  "turret": { "hinge": "Y" },
  "arm1": { "hinge": "X", "twist": [-100, 100] },
  "arm2": { "hinge": "X", "twist": [-150, 150] },
  "arm3": { "hinge": "Y" },
  "wrist": { "swing": [120, 0] }
}
```

- **A swing-twist joint** splits a turn into a swing of the bone away from its rest direction and a
  twist about it. `swing` is one half-angle (a cone) or two, `[about the bone's x, about its z]` (an
  ellipse; 0 allows none that way), 0-180; `twist` is a range, `[min, max]`, each ±180. The wrist
  above pitches ±120° and rolls any amount.
- **A hinge** (`hinge: 'X' | 'Y' | 'Z'`) turns about that axis of the bone's frame alone, within
  `twist` (any angle without it). A right-hand turn: on a rig made in Blender, each bone along its
  +y, a knee or an elbow bends about +X, positive.
- **The bone's length** (a swing's rest direction, a twist's axis) is measured from the rest pose:
  toward its next role's bone (the lower leg to the foot, through a twist bone), else toward its
  child, else along the line from its parent. An eye's (`LEFT_EYE`, `RIGHT_EYE`) is where it looks
  in the rest pose: the rig's forward.
- **A key is a role** when it's one of `BONE_ROLES`, else a bone's name. The gather fails on a role
  the rig hasn't, a name its model hasn't, and two keys on one bone.
- **The humanoid defaults:** a rig with roles gets [`HUMANOID_JOINT_LIMITS`](api:HUMANOID_JOINT_LIMITS)
  for each role its `limits` doesn't name: hinges at the elbows and knees, swing-twist for the
  spine, neck, head, eyes (30° up or down, 35° aside, no roll), shoulders, limbs, hands, fingers,
  feet and toes, the hips and the jaw free. An empty limit,
  `"HEAD": {}`, frees a joint. They were checked against the toolkit's clips: at most 1.6 % of a
  joint's keys go past them by more than 2°. They're made for limbs straight at rest: a rig whose
  rest pose bends an elbow gives that joint's range itself (the toolkit's MPFB human does).

`CHAIN_IK` and [`LOOK_AT`](#pose-modifiers) hold each joint they turn within its limit; a joint
they don't turn keeps the clip's rotation, past its limit or not. `TWO_BONE_IK` and `HAND_IK` limit
nothing. `setAnimationGraphAsync`'s `limits`
and `sockets` ([`SetAnimationGraphOptions`](api:SetAnimationGraphOptions)) replace the rig JSON's
for one instance; by default they're the rig JSON's of the scene that lists the model. The
animation editor shows and edits them: see [Editing a rig](#editing-a-rig).

::: note Why a knee is a hinge
A hinge keeps no twist about its bone, and the toolkit's clips twist the legs and arms at the calves
and forearms. A CCD or FABRIK chain through a knee would drop that twist: solve legs and arms with
`TWO_BONE_IK` or `HAND_IK`, which limit nothing.
:::

### Secondary motion

The motion that follows the motion: a tail swinging behind a running body, a tentacle whipping on
after its strike, an ear flicking as the head turns, a lantern swinging from a hand. Two pose
modifiers make it:

- **`SPRING_CHAIN`**, a line of bones (a tail, a tentacle, an antenna, a strap) swinging behind the
  motion, under gravity and the wind, kept out of spheres and capsules on the rig.
- **[`JIGGLE`](#jiggle)**, one bone (an ear, a pouch, a soft part) on a damped spring from its
  pose.

An item attached to a bone swings the same way without a graph:
[A swinging item](#a-swinging-item).

They're for what's shown: no physics bodies, on the animation clock, a few microseconds a chain
([What a spring costs](#what-a-spring-costs)), nothing allocated. Each runs on the pose the modifiers before it left, so put a spring after what
moves the bones it hangs from (the feet, an aim) and before an IK that should reach from its swing.

#### `SPRING_CHAIN`

[`AnimSpringChainDef`](api:AnimSpringChainDef): `from` down to `to`, by role or by bone name, as a
[`CHAIN_IK`](#chain-ik)'s. `from`'s origin stays where the clip puts it; it and every bone under it
to `to` swing. A quadruped's tail, kept out of its hind legs:

```ts
import { defineAnimGraph } from 'aekasha/animation';

const graph = defineAnimGraph({
  facts: {},
  modifiers: [
    {
      type: 'SPRING_CHAIN',
      from: 'Tail1',
      to: 'Tail7',
      stiffness: 0.7,
      // The tail's thickness against its colliders, metres
      radius: 0.05,
      colliders: [
        // A capsule down each hind leg, from the hip to the hock
        { bone: 'BackUpperLeg.L', end: 'BackLowerLeg.L', radius: 0.07 },
        { bone: 'BackUpperLeg.R', end: 'BackLowerLeg.R', radius: 0.07 },
      ],
    },
  ],
  layers: [
    // Whatever plays: the tail follows the clip's own swish
  ],
});
```

- **The points:** each bone's origin, and the chain's **`tip`**, its last point: `[x, y, z]` in
  `to`'s frame or a [rig socket](#bones-sockets-and-attachments) on it. By default it's `to`'s
  child's origin, else `to`'s own length continued past it; a chain whose end has neither is
  refused (give it a tip).
- **`stiffness`** (0-1, default 0.1): how much the chain keeps the clip's shape. Each point is
  pulled toward where the clip has it from the point before it, so each joint keeps its bend: 0
  hangs, 1 follows the clip. At the default a 1.25 m chain swings at about 2.2 Hz, back within a
  tenth of its swing 1.5 s after the body stops, and laid level its tip sags 5 cm. A long chain
  needs more (the tip below).
- **`damping`** (0-1, default 0.1): the share of the points' velocity lost each 1/60 s. The
  stiffness damps too, so the default chain settles in 1.5 s, at 0.03 in 2.8 s, at 0.3 in half a
  second.
- **`gravity`** (default 1): × the app's (`AppConfig`'s `physics.gravity`, (0, −9.81, 0) by
  default).
- **`wind`** (`{ x, y, z }`, m/s² in the world, default none): each a number, a numeric Fact or
  Var, or an expression, read each frame. The engine writes none: your code sets the Facts, and a
  gust is a Fact you change.
- **`colliders`** ([`AnimSpringColliderDef`](api:AnimSpringColliderDef)): a sphere at `bone`'s
  origin + `offset` (in its frame, the rig's units), or with `end` a capsule from there to `end`'s
  origin; bones by role or name, `radius` in metres. The chain's own **`radius`** is added. They're
  read from the pose before the chain moves, so a leg is where its clip puts it.
- **`rate`** (10-240 steps a second, default 60) is what it costs, not how it swings: a chain
  swings at 2.2 Hz at every rate from 30 to 240, so a crowd's chains can step at 30 for half the
  work.
- **`weight`**, `weightBlendTime` and `layer` as every modifier's: under 1, each bone is blended
  from the clip's rotation toward the spring's.

How it behaves:

- **In the world:** its points are simulated where the model is, so the body's motion is the
  chain's inertia. A run trails a tail out behind, a stop swings it forward, a turn swings it
  wide. Its first point stays on the pose.
- **Fixed steps:** it steps at its `rate` whatever the frame rate, and a frame shows the chain at
  that frame's time (the last step carried on to it), so it swings the same at 30, 60 and 144
  frames a second (the test chain's tip within 2 mm) and a screenshot doesn't depend on the frame
  rate. A long frame is stepped through, at most 0.25 s of it.
- **Joint limits:** each bone is turned onto its points within its [joint limit](#joint-limits)
  (the rig's; a rig without limits: free). The limits hold the bones, not the points, so a joint at
  its limit holds while the chain swings past it and leaves it as the chain comes back.
- **The colliders hold the points:** each point is kept out of every collider at its length from
  the point before it, so the bones land on the points. A segment between two points can pass
  through a collider thinner than their spacing: keep a collider wider than the chain's bones are
  long.
- **It starts again at rest on the pose** at a settle, at weight 0, after an off-screen stretch
  under an [animation LOD](#animation-lod), and when its first bone moves more than 1 m (or faster
  than 25 m/s) in a frame, so a teleport doesn't fling it.
- [`getAnimSpringOffset`](api:getAnimSpringOffset)`(entityId)` reads how far the graph's first
  chain's tip is from the clip's (metres in the world; undefined without a chain): to show it, or to
  drive a sound by it.

::: tip A long chain's soft joints add up
The default stiffness suits a short chain. On the toolkit's 1.5 m tentacle, twelve bones at 0.3
(with half the gravity) sagged up to 12 cm standing, and a strike flung it more than a metre off
its clip. At 0.7 it stands within 4 cm of the clip's tip and still whips half a metre at the lash.
Tune a long chain from about 0.7 down, by eye, in its liveliest clip.
:::

#### `JIGGLE`

[`AnimJiggleDef`](api:AnimJiggleDef): one bone on a damped spring, lagging the pose's motion and
settling back on it; everything under it follows. The toolkit horse's left ear:

```ts
import { defineAnimGraph } from 'aekasha/animation';

const graph = defineAnimGraph({
  facts: {},
  modifiers: [
    {
      type: 'JIGGLE',
      bone: 'Ear1.L',
      // The ear's tip in Ear1.L's frame: its four bones turn as one
      tip: [-0.023, 0.244, -0.024],
      stiffness: 0.5,
      damping: 0.2,
      // Never more than 20° off the clip's ear
      maxAngle: 20,
    },
  ],
  layers: [
    // Whatever plays
  ],
});
```

- **`bone`**, by role or by name, and **`tip`**, the point whose lag turns it: `[x, y, z]` in the
  bone's frame or a rig socket on it; by default its child's origin, else its own length continued.
- **`stiffness`** (0-1, default 0.1): how stiff its spring is, which sets how fast it swings:
  about 9.5 × √stiffness Hz, so 0.1 about 3 Hz, the ear's 0.5 a flick at 6.7 Hz, 1 about 10 Hz.
- **`damping`** (0-1, default 0.1): the share of its velocity lost each 1/60 s, which sets how soon
  it settles: at the default a swing is gone in under a second, at 0.03 in 2.5 s, at 0.3 in 0.2 s.
- **`maxAngle`** (degrees, over 0 to 180, default 45): how far it may turn from the clip's
  direction. At the edge it slides along it, so a hard shake holds it there instead of bouncing it
  off.
- **`maxOffset`** (metres in the world, default 0): how far its origin may move from the clip's. At
  0 it only turns (an ear, a pouch on a strap); over 0 a soft part moves too, and needs no tip.
- **`rate`**, `weight`, `weightBlendTime` and `layer` are a `SPRING_CHAIN`'s, and so are its clock,
  its fixed steps and when it starts again at rest.

What moves it is the pose's motion: its parent's, and its own clip's, so a clip turning the bone
itself makes it wobble too, less the stiffer it is. Measured at the defaults on a 0.25 m bone whose
parent moved at 1 m/s for 0.3 s and stopped: a swing of 3.2 Hz and 6.6° at most, under a tenth of
it 0.8 s after the stop, the same within a millimetre at 30, 60 and 120 frames a second.

::: note Why its stiffness isn't a chain's
A `JIGGLE`'s spring pulls its two points toward their places and its `damping` alone slows them, so
its stiffness is how fast it swings and its damping how soon it stops, apart. In a chain that
spring flutters: the bend's pull on each point is a force the points before it don't answer, and it
feeds the swing. So a `SPRING_CHAIN`'s pull also damps each point's motion against the point before
it, and its stiffness both holds and settles the chain: a stiffer chain swings faster and stops
sooner.
:::

#### The toolkit's creatures

The toolkit's tentacle and horse each have a graph beside the model, ready to run and to copy for a
creature of your own.

**The tentacle** (`creatures/tentacle/`, its clip set `tentacle`): the idle's sway, and a strike on
the action `strike`; a `SPRING_CHAIN` over its twelve bones, in the wind of two Facts, kept out of
a sphere in its body; and after it a `FABRIK` `CHAIN_IK` reaching for the target `reach` while the
Fact `reaching` is on.

<<< src/toolkit/models/creatures/tentacle/tentacle.animGraph.json

- **The spring before the reach:** the reach starts from the swinging chain and lands exactly on
  its target, and when it lets go the tentacle is already moving. The other way round, the spring
  after the reach missed the target by 2 cm (its lag and sag) and moved the tip up to 7.4 cm a
  frame as the reach eased in.
- **Measured** on its model at 60 frames a second: standing, its tip within 3.5 cm of the clip's;
  the strike's lash 52 cm off the clip at its widest, back within 2 cm of standing 1.45 s after the
  request; carried at 1.6 m/s, trailing up to 16 cm; 10 m/s² of wind leaning it 9 cm; the reach on
  its target, easing in and out without moving the tip more than 4.8 cm a frame.

```ts
import {
  requestAnimationAction,
  setAnimationFact,
  setAnimationGraphAsync,
  setAnimationTarget,
} from 'aekasha/animation';

await setAnimationGraphAsync(tentacle, 'tentacle', { clipSets: { tentacle: 'tentacle' } });
// A strike: the spring whips on after the lash
requestAnimationAction(tentacle, 'strike');
// A gust along +x, m/s²
setAnimationFact(tentacle, 'windX', 8);
// A reach: where, then the reach eased in over 0.4 s
setAnimationTarget(tentacle, 'reach', { position: { x: 0.45, y: 0.9, z: 0.5 } });
setAnimationFact(tentacle, 'reaching', true);
```

**The horse** (`creatures/horse/`, its clip set `horse`): one AnimState playing the slot `clip` (the
set's `Idle`), a `SPRING_CHAIN` on its tail kept out of three capsules (across the hindquarters and
down each hind leg), and a [`JIGGLE`](#jiggle) on each ear. Another clip is a clip set over the toolkit's:

```ts
import { setAnimationGraphAsync } from 'aekasha/animation';

await setAnimationGraphAsync(horse, 'horse', {
  // The last set over the others: its clip in the slot
  clipSets: { horse: 'horse', gallop: { importId: 'horse', clips: { clip: 'Gallop' } } },
});
```

Its tail at stiffness 0.7 follows the clips' own swish standing and lags behind a gallop or a kick
(measured against the clip's own tail, each clip 1 s in, then 4 s):

| Off the clip's tail, mean / max | `Idle`       | `Walk`       | `Gallop`   | `Attack_Kick` |
| ------------------------------- | ------------ | ------------ | ---------- | ------------- |
| The tail                        | 1.5 / 2.4 cm | 1.8 / 4.1 cm | 11 / 28 cm | 6.8 / 21 cm   |

Its ears stay under 1° off the clip standing, up to 11° in the gallop and 18° in a kick, within
their 20°. No point of the tail goes into a collider in any clip, where some of the clips' own
tails go into the legs. `Jump_toIdle` and `Death` aren't loops: played looped, the jump back at
the wrap flings the tail.

The app's `animationShowcase` scene has them in its creature row (key `s`, or
`?isDebug=true&startScene=animationShowcase&animationShowcaseView=creatures`): five tentacles
(still, carried, striking, in the wind and reaching) and five horses side on (`Idle`, `Walk`,
`Gallop`, `Attack_Kick`, `Idle_HitReact_Left`), each labelled with its tip's offset from
`getAnimSpringOffset`. The main stage's tentacle and horse rows play the same clips without
springs, to compare.

## Humanoid locomotion

The toolkit's `humanoidLocomotion` graph is a character's locomotion, ready to use: idle, walk,
jog and sprint in any direction with their starts, stops and turns, the crouch, jumps, landings,
slides, tumbles and getting up, all driven by the body. Over the legs goes [the upper
body](#the-upper-body): a pistol or a rifle aimed at a target in both hands, something carried, a
shot, a hit, and [the hands](#the-hands) on what they hold or on a wall. It fits any character whose model has
the humanoid [roles](#layers-and-bone-masks) (the toolkit's mannequins and MPFB human have them)
on a [dynamic character](hub:features/characters#controllers). A character asset takes it by id:

<<< src/app/characters/mannequinRunner.character.json

In code, the model's group is the character's visual, and the graph takes the character:

```ts
import { getGroupByAppId, spawnImportedAsset } from 'aekasha';
import { setAnimationGraphAsync } from 'aekasha/animation';
import { createDynamicCharacter } from 'aekasha/character';

await spawnImportedAsset('aekashaMannequin', {
  group: true,
  material: 'heroBody',
  castShadow: true,
  entityOpts: { appId: 'heroVisual' },
});
const visual = getGroupByAppId('heroVisual');
if (visual) {
  const { character } = await createDynamicCharacter({
    id: 'hero',
    visual,
    brain: { kind: 'WORLD_FIXED', params: { bindings: 'default' } },
  });
  await setAnimationGraphAsync(character.entityId, 'humanoidLocomotion', {
    clipSets: { locomotion: 'humanoidLocomotion' },
    character,
  });
}
```

The scene lists the model, the graph and its clip set (the JSON character's are added by the
gather); the set's clip libraries are added to its imports. The
[Character example](hub:examples/character#the-second-look) switches between a capsule and the mannequin on it, and
the [Armed character example](hub:examples/armed-character) has a pistol and a rifle over it.

### What it plays

- **Standing:** `idle` (two variants) holds the visual's yaw while the body turns (`yaw: 'HOLD'`)
  and plays a 90° turn in place past 60° of drift, a 180° one past 135° (`'CLIP'`).
- **Moving:** `move`, a Phrase.
  - **Its starts**, from a body under 1 m/s, are chosen by the move's angle to the visual
    (forward, 90° and 180° each side; the angled ones only when the body turns to its move) and
    by the speed asked (`targetSpeed`: a walk under 2.5 m/s, else a jog), distance matched to the
    body's path.
  - **Its loop** is a 2D blend space over `velocityLeft` and `velocityForward` with the walk ring,
    the jog ring and the sprint at their clips' velocities, in the sync group `feet`, speed
    matched.
  - **Its stops**, by the planted foot and the speed, are distance matched to `stopDistance`.
  - **Its lean:** the whole Phrase leans into the curve of the body's path (`tilt: 'LEAN'`, at the
    [lean's defaults](#leaning-into-turns)).
  - **A pivot** (the move reversed above 2.5 m/s) plays a jog pivot matched to the reversal.
- **Crouched:** `Crouch_Enter` at `crouchBlend` and `Crouch_Exit` at `1 - crouchBlend` (phase
  matches), so the mesh crouches as fast as the capsule; a crouched idle that turns in place as
  `idle` does; a crouched move, a 2D blend space like `move`'s, crossed with `move` over 0.25 s by
  `wantsCrouch`.
- **In the air:** a jump from its take-off frame (a running one over 2.5 m/s) into the air pose.
  Walking off an edge enters it only once the floor is more than 0.8 m under the capsule
  (`groundGap`): a hop down a slope or off a step stays on the ground.
- **The ground ahead:** a fall reaches for the floor (`Jump_Land` up to its contact, by a phase
  match) once it's under 0.15 s from it (`timeToGround`), or braces for a tumble when it will land
  faster than the controller tumbles at (`impactSpeed` over `tumbleSpeed`).
- **Landings:** under 6.5 m/s back to the ground's AnimStates, an additive layer dipping the body
  by the landing's speed (after a real flight only, not a hop's landing); past it a hard landing,
  or a roll turned to the travel when moving.
- **Slides, tumbles and getting up:** a slide laid on the slope and turned to its travel
  (`tilt: 'GROUND'`, `yaw: 'TRAVEL'`); a tumble rolling with the body, a log roll inside the
  capsule; a get-up chosen by the side the body lies on (`faceUp`), upright where the body will
  stand (`tilt: 'UPRIGHT'`), at 1.5×, which a move cuts once the body is up.
- **The visual on the floor:** the ground's AnimStates are `height: 'GROUND'`, so a body bouncing
  over steps or hopping down a slope doesn't carry the mesh with it.
- **Its pose modifiers**, in this order: a `STRIDE_WARP`, an `ORIENTATION_WARP` over the body's
  velocity, the aim's `AIM_YAW` (off without a gun), a `FOOT_LOCK` weighted `!airborne && groundGap <= 0.8` and a `FOOT_IK` weighted
  `(isGrounded || !airborne) && groundGap <= 0.8`, both 0 while sliding, tumbling or getting up
  (the Var `airborne` is set by the air's AnimStates and cleared by a landing), then an
  [`AIM_IK`](#the-barrel-on-the-point) and a [`LOOK_AT`](#pose-modifiers) (both off until your
  code sets their targets: [The aim](#the-aim), [The look](#the-look)), twelve
  [`HAND_IK`](#hand-ik)s ([The hands](#the-hands): ten on targets your code sets, two on walls),
  and last a `LIMB_CLAMP` in
  `tumbleBrace`, `landHard`, `roll`, `tumble`, `getUpFront` and `getUpBack`, every end at its
  default margin.
- **The feet on stairs and rocks:** its `FOOT_IK` and `LIMB_CLAMP` have `floor: 'CASTS'`, so each
  foot stands on the step or the rock under it, a foot coming down onto a step finds it before it
  lands, and a hand or a head in a tumble or a get-up stays out of a slope. The visual stands on
  the floor ray's floor (`drift.ground` `'RAY'`), and the pelvis drops for the lower foot. On
  stairs whose body walks a ramp, give the steps under it to the feet alone
  (physics' [reserved groups](hub:features/physics#reserved-groups)). How near the ground it
  keeps the feet: [Feet on stairs and rocks](#feet-on-stairs-and-rocks).

It reads the Facts a character fills (the table in
[A character on a graph](#a-character-on-a-graph)); on another instance, your code sets them.

The locomotion graph guide builds its core from nothing (the idle, the move's blend space, starts
and stops, turns, the feet, jumps) and then
[shows what each part above adds](hub:techniques/animation-locomotion-graph#the-toolkit-s-graph-grown-from-this).

### The upper body

The [Armed character example](hub:examples/armed-character) is a pistol and a rifle on this
graph, start to end, and [Add a weapon stance to the upper body](hub:techniques/animation-upper-body) makes a
stance of your own, from its clips in Blender to its aim measured in the engine. Seven layers go
over the legs' `base`, in this order. All but the landing's dip wait for the Facts your code sets:
until then they're at weight 0 and aren't sampled.

| Layer          | What it plays                                                                                      |
| -------------- | -------------------------------------------------------------------------------------------------- |
| `impact`       | A landing's dip. Under the rest, so a held gun stays on its aim through a landing.                 |
| `upper`        | The stance on the spine, the head and both arms: the pistol, the rifle, the two-hand carry.        |
| `upperOneHand` | The one-hand carry: as `upper`, the left arm left to swing with the legs.                          |
| `aim`          | A gun's pitch, additive. Its yaw is the `AIM_YAW`, its last degree the `AIM_IK`.                   |
| `gesture`      | The left arm and the head: an interact, a nod.                                                     |
| `breath`       | A heavy breath, additive, by how tired the body is.                                                |
| `hit`          | A hit's reaction, additive, on the spine and the head. The arms follow the chest, so a hold stays. |

Full-body moves (a roll, a hard landing, a slide, a tumble, a get-up) fade the stance and its aim
out, and they come back after.

#### Stances

The Fact `stance` picks what the upper body holds. Its clips are a clip set of their own, put on
once, when the character gets the item:

```ts
import { setAnimationClipSet, setAnimationFact } from 'aekasha/animation';

// The character finds a pistol
setAnimationClipSet(hero, 'pistol', 'humanoidPistol');

// Drawn, then put away: the graph plays the draw and the holster
setAnimationFact(hero, 'stance', 'PISTOL');
setAnimationFact(hero, 'stance', 'UNARMED');
```

| `stance`           | Clip set               | In and out                                  | The item's sockets                                                                   |
| ------------------ | ---------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------ |
| `'UNARMED'`        |                        |                                             |                                                                                      |
| `'PISTOL'`         | `humanoidPistol`       | A draw and a holster, on the Fact           | `holsterR`, and `weaponR` in the hand                                                |
| `'RIFLE'`          | `humanoidRifle`        | A draw and a holster, on the Fact           | `rifleBack`, and `weaponR` in the hand ([The rifle](#the-rifle))                     |
| `'CARRY'`          | `humanoidCarry`        | `pickUpCarry`, `putDownCarry`               | `carrySideR` by its handle while picked up and put down, `carryFront` while carried |
| `'CARRY_ONE_HAND'` | `humanoidCarryOneHand` | `pickUpCarryOneHand`, `putDownCarryOneHand` | `carryR`, by its handle                                                              |

- The MPFB human's sets are the same names with `Mpfb` after them. The toolkit's three humanoids have
  these sockets and [the hands'](#the-hands).
- List the sets in the scene's `clipSets`. A character that always has the item can have its set from
  the start, after the locomotion's: `"clipSets": ["humanoidLocomotion", "humanoidPistol"]` in a
  character asset, or two in `setAnimationGraphAsync`'s.
- From one stance straight to another, the graph holsters first, then draws. Without its set a stance
  holds the idle's arms.
- **The item moves at the `grip` notify**, which the draw and the holster tell in the frame the
  hand takes or leaves it: [attach it](#bones-sockets-and-attachments) to the other socket there. A
  draw during a roll is faded out and tells none, so also check where the item should be once
  [`getAnimState`](api:getAnimState)`(hero, 'upper')` is `'pistolIdle'` (or `'rifleIdle'`).

#### The aim

While a gun is out, the Facts `aimYaw` and `aimPitch` point it: radians against the body's facing,
positive left and up, from [`getAimAngles`](#aiming) with the role `RIGHT_HAND`. The pistol's poses
cover straight down to straight up, the rifle's 80° down to 80° up, the yaw 90° either way. Turning the body past that is yours, and
the turns in place follow it.

The graph's [`AIM_IK`](#the-barrel-on-the-point) then puts the barrel on the point, given its two
targets: `barrel`, set once to the gun, and `aim`, the point, set each frame with the Facts:

```ts
import { getAimAngles, setAnimationFact, setAnimationTarget } from 'aekasha/animation';

// Once, when the pistol spawns: its muzzle in its own frame, its barrel along its +z
setAnimationTarget(hero, 'barrel', { entity: pistol, offset: { position: { x: 0, y: 0.064, z: 0.181 } } });

// Each frame while it's out
const aimAt = { position: target };
if (getAimAngles(hero, target, aim, FROM_HAND)) {
  setAnimationFact(hero, 'aimYaw', aim.yaw);
  setAnimationFact(hero, 'aimPitch', aim.pitch);
  setAnimationTarget(hero, 'aim', aimAt);
}
```

- It corrects in the guns' idles (the Var `aimHold`), whatever the legs do, by the aim layer's
  weight. A shot's kick and a reload's tip are the clips' and stay: it eases out over 0.1 s as they
  start and back in after, and out through a hit.
- A gun in its holster or on the back corrects nothing, so `barrel` can stay set for the whole
  visit. With two guns, set it to the one in the hand at each draw's `grip` (the rifle's muzzle is
  at (0, 0.076, 0.599) in its frame), as the [Armed character example](hub:examples/armed-character)
  does.
- Without the two targets the Facts alone aim it: measured over the showcase's whole course, the
  barrel stays 1-2° off the target on average, and a pivot's fast turn puts it about 10° off for a
  moment.

#### The look

The target `lookAt` turns the head toward a point, with the spine, the neck and, on the MPFB human,
the eyes: the graph's [`LOOK_AT`](#pose-modifiers), at its defaults.

```ts
import { setAnimationTarget } from 'aekasha/animation';

// Once, for an entity: an NPC's head, wherever it goes
setAnimationTarget(hero, 'lookAt', { entity: npcId, offset: { position: { x: 0, y: 1.6, z: 0 } } });
// Done looking: the head eases back to its clip
setAnimationTarget(hero, 'lookAt', null);
```

- A point more than 100° off the visual's forward is let go, the head easing back over 0.3 s, and
  looked at again once it's in front.
- **With a gun out the chest stays on the aim**, and the neck and head take the look (its
  `keepChest` is the aim layer).
- It eases out over 0.2 s through the full-body moves (a roll, a tumble, a get-up), a gesture and a
  hit, whose heads it would hold still, and comes back after.

#### The hands

Ten of the graph's [`HAND_IK`](#hand-ik)s put the hands on what they hold, once your code says where
it is. Set each target once, when the item spawns (`itemHandle` at each pick-up and put-down);
unset, a hand plays its clip.

| Target                         | Set it to                                | What reaches for it                                                                                                                                        |
| ------------------------------ | ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `holster`                      | `{ socket: 'holsterR' }`                 | The right hand's `weaponR`, over the pistol's draw and holster: the hand takes the pistol where it sits, and leaves it there.                              |
| `supportGrip`                  | `{ entity: pistol, offset }`             | The left hand's `weaponL` through the pistol's idle and shots: both hands on it, through the aim and the `AIM_IK`'s turn.                                  |
| `rifleSling`                   | `{ socket: 'rifleBack' }`                | The right hand's `weaponR`, over the rifle's draw and holster.                                                                                             |
| `handguard`                    | `{ entity: rifle, offset }`              | The left palm (`palmL`) under the handguard through the rifle's idle and shots, and through the draw, the holster and the reload where the clip's is on it. |
| `itemHandle`                   | `{ position, rotation }`, in the world   | The right hand onto the crate's or the lantern's handle on the floor, over the pick-up's `grip` and the put-down's `release`.                              |
| `carryHandleL`, `carryHandleR` | `{ entity: crate, offset }`, each a side | The left hand on the crate's side through the pick-up and the put-down, and both hands on its sides in the carry.                                          |

```ts
import { setAnimationTarget } from 'aekasha/animation';

// Where the guns rest: the hand takes and leaves each there
setAnimationTarget(hero, 'holster', { socket: 'holsterR' });
setAnimationTarget(hero, 'rifleSling', { socket: 'rifleBack' });
// Where the off hand holds each, in the gun's own frame (also in its import JSON's description)
setAnimationTarget(hero, 'supportGrip', {
  entity: pistol,
  offset: {
    position: { x: 0.0174, y: -0.0519, z: -0.0444 },
    rotation: { x: -3.4, y: -32.1, z: -50.2 },
  },
});
setAnimationTarget(hero, 'handguard', {
  entity: rifle,
  offset: { position: { x: 0.0172, y: 0.0514, z: 0.25 }, rotation: { x: -90, y: -35, z: 90 } },
});
// A crate's sides at its half width, its +x its left: the clips' crate is 0.38 m wide
const side = (x: number) => ({ entity: crate, offset: { position: { x, y: 0, z: 0 } } });
setAnimationTarget(hero, 'carryHandleL', side(0.19));
setAnimationTarget(hero, 'carryHandleR', side(-0.19));
```

- **What they fix:** the MPFB human plays clips made for the mannequins' skeleton, and without the
  targets its hand misses the pistol in its holster by 10.7 cm and the crate and the lantern on the
  floor by 8-9 cm, so each jumps as the hand takes it. On every rig the off hand comes 1.5-7 cm off
  a gun at the aim's ends. With them, measured on the three rigs standing and walking, the hands are
  on their targets to the millimetre, but where an arm is straight: a mannequin's left hand
  reaching for the crate's side on the floor misses by up to 7 cm at the put-down's release.
- **Your own humanoid** on the graph needs the sockets the hands use, in its rig JSON beside the
  stances': `weaponL` (a grip in the left hand, `weaponR` mirrored), `carrySideL` and `carrySideR`
  (a crate's side in each hand), `palmL` and `palmR` (the palms, for the walls) and `rifleBack`. A
  `HAND_IK` whose socket the rig lacks stays off, with a warning, and the rest of the graph runs.
- **On a wall:** standing or under 0.8 m/s, with no stance, action or gesture on, a hand whose casts
  find a wall within its reach goes flat on it, over 0.3 s ([A hand on a wall](#a-hand-on-a-wall)): a
  stop beside a wall leans the near hand on it, a stop facing one braces both. Only on a character
  with a physics body. The `BOOL` Fact `leanOnWalls` (default true) turns it off; to keep only one
  hand off, add a Fact of yours to that `HAND_IK`'s weight in a copy of the graph.

#### Its actions

Asked for with [`requestAnimationAction`](#actions):

| Action                                | When it plays                                                      | Notifies                                            |
| ------------------------------------- | ------------------------------------------------------------------ | --------------------------------------------------- |
| `fire`                                | A gun held; during a shot, again                                   | `shot`: the flash and the sound                     |
| `reload`                              | A gun held, or after a shot                                        | `magIn`: the magazine in (the rifle's `magOut` too) |
| `interact`, `take`                    | Any stance but the two-hand carry, whatever the legs do            | `reach`, `take`: the left hand furthest ahead       |
| `yes`, `no`                           | As `interact`                                                      |                                                     |
| `interactLow`, `throw`                | Standing, unarmed                                                  | `lid`: the hand lowest. `release`: the hand lets go |
| `dance`                               | Standing, unarmed, until `stopAction`                              |                                                     |
| `pickUpCarry`, `pickUpCarryOneHand`   | Standing, unarmed                                                  | `grip`: the hands take the item                     |
| `putDownCarry`, `putDownCarryOneHand` | Standing, carrying it                                              | `release`: the hands leave it                       |
| `hit`                                 | Any time but a roll, a hard landing, a slide, a tumble or a get-up |                                                     |

- The standing ones are cut by a move, a crouch or a fall. The trigger `stopAction`
  (`setAnimationFact(hero, 'stopAction', true)`) ends those and the gestures.
- With a gun out, holster it first: set `'UNARMED'` and give the request a `wait` of 1.5 s, past the
  holster.
- The clips are only the pose: the flash, the sound, the ball and the crate are yours.

**Picking up and putting down.** The item stands on the floor ahead of the character (the crate's
middle 0.65 m ahead of a mannequin of the rig's own 1.8 m, a lantern's 0.55 m ahead and 0.15 m
right; less on a smaller body). Then:

1. Set the graph's target `itemHandle` to where the item's handle is (`{ position, rotation }`: the
   crate's right side's centre, a lantern's handle 0.14 m over its centre, the item's rotation), and
   request `pickUpCarry`. The legs kneel and both hands go down together, the right one onto the
   handle ([The hands](#the-hands)).
2. At `grip`, attach the item to `carrySideR` by its handle (the handle's place in the item, negated,
   as the `offset`) and set the stance to `'CARRY'`. Cut before the grip, the item is still on the
   floor; cut after it, the character goes on carrying it.
3. At the action's `END` (or a `CUT` after the grip), attach the crate to `carryFront`, no offset.
4. To put it down, set `itemHandle` to where its handle will stand on the floor, request
   `putDownCarry`, and at its `START` attach the crate to `carrySideR` by its handle again. At
   `release`, detach it, stand it on that place and set `'UNARMED'`.

The one-hand pair is the same with `carryR`, the lantern on its handle throughout. Both layers
playing the clip tell `grip` and `release`, so each comes twice. An item got on the move (the
pick-up `REFUSED`) can go straight into the hands: attach it and set the stance.

- **The crate's sides** are the targets `carryHandleL` and `carryHandleR`, set once to the crate
  ([The hands](#the-hands)): the left hand takes its side through the pick-up and the put-down,
  and both hands hold them in the carry, so a crate of another width is held by its own sides.
- **A crate of another width** rides the right hand by its right handle up to the pick-up's end,
  then `carryFront` by its centre: ease its offset between the two over that switch, or it moves by
  half the difference from the clips' 0.38 m.

#### Hits and breath

When the game lands a hit, say where it came from, what it struck and how hard, then ask for `hit`:

```ts
import { getAimAngles, requestAnimationAction, setAnimationFact } from 'aekasha/animation';

// `from`: a point the hit came from
const angles = { yaw: 0, pitch: 0 };
if (getAimAngles(hero, from, angles)) {
  setAnimationFact(hero, 'hitYaw', angles.yaw);
  setAnimationFact(hero, 'hitArea', 'CHEST');
  setAnimationFact(hero, 'hitStrength', 0.6); // 0-1, default 1
  requestAnimationAction(hero, 'hit');
}
```

- **`hitYaw`** is where the hit came from against the body's facing (radians, positive left, 0
  ahead). The body leans away from it, from any side.
- **`hitArea`** picks the clip:

  | `hitArea`                             | What plays                                                                         |
  | ------------------------------------- | ---------------------------------------------------------------------------------- |
  | `'CHEST'`                             | The chest thrown back, 25° at full strength                                        |
  | `'HEAD'`                              | The head thrown back, the chest a little                                           |
  | `'STOMACH'`                           | A deep bend, for a hit within 60° of ahead; else the chest's                       |
  | `'LEFT_SHOULDER'`, `'RIGHT_SHOULDER'` | That shoulder driven back; from behind, driven forward; from the side, the chest's |

- A hit throws a held gun off its aim for about a quarter of a second, as a flinch does; a lower
  `hitStrength` throws it less. A hit during a hit starts again from where the body is.
- **It's only the flinch.** A hit never cuts an action, moves the body or slows it. A stagger, a
  knockback, a reload that's lost: your game decides those.
- **`exertion`** (0-1, default 0) makes the body breathe hard: set it from your stamina. At 1 the
  chest swings 8° either way at 37 breaths a minute; with a gun aimed it's 0.4 of that, so a tired aim
  sways.

#### The rifle

The toolkit has a rifle, `rifle` (a 0.9 m carbine whose frame is the pistol's, so `weaponR` holds
it), and the stance's clips for it: `humanoidRifle` (`humanoidRifleMpfb` on the MPFB human), the
rifle shouldered, the cheek on the stock and both hands on it.

```ts
import { spawnImportedAsset } from 'aekasha';
import { attachToBone, setAnimationClipSet, setAnimationFact } from 'aekasha/animation';

const { meshEntityIds } = await spawnImportedAsset('rifle', { material: 'rifleMaterial' });
const rifle = meshEntityIds[0];
// Slung on the back, until the draw's grip moves it to weaponR (the hands' targets: The hands)
attachToBone(rifle, { instance: hero, socket: 'rifleBack' });
setAnimationClipSet(hero, 'rifle', 'humanoidRifle');

// Drawn: the right hand reaches back for it, brings it round and shoulders it
setAnimationFact(hero, 'stance', 'RIFLE');
```

- **On the back** (`rifleBack`, on `SPINE_3`): its grip by the right hip, where the hand
  reaches back for it, its muzzle up past the left shoulder. The draw's `grip` (0.4 s) and the
  holster's (0.97 s) move it between there and `weaponR`, as the pistol's do.
- **The actions:** `fire` kicks the muzzle 10° up and back by 0.3 s (`shot` at its start). `reload`
  tips the rifle down across the chest while the left hand takes the magazine out (`magOut`),
  goes to the belt and seats another (`magIn`). The magazine is part of the rifle's mesh: a
  dropped one is yours to spawn at `magOut`.
- **The aim:** its poses point 80° down and up, where the graph's `rifleAim` puts its points; the
  poses alone point within 4.5° of `aimPitch` on the mannequins, and the `AIM_IK` closes the rest.
- The clips are made by script on the UAL rig for this rifle, test quality as the gap clips, with
  the path of KayKit's CC0 rifle animations as their data (the kick and its recovery, the reload's
  tips).

#### A rifle of your own

Another rifle, or another way of holding one, is a clip set of yours over the same eight slots,
put on under the same name in place of the toolkit's:

```json
{
  "$schema": "../../../.schemas/clipSet.schema.json",
  "name": "Rifle",
  "importId": "myRifleClips",
  "clips": {
    "rifleEquip": {
      "clip": "Rifle_Draw",
      "notifies": [{ "name": "grip", "time": 0.4, "bone": "RIGHT_HAND" }],
      "ik": [
        { "name": "grip", "from": 0.2, "peak": 0.35, "to": 0.45 },
        { "name": "grip", "from": 0.35, "peak": 0.45, "to": 0.55 },
        { "name": "support", "from": 1.0, "peak": 1.2, "to": 1.234 },
        { "name": "support", "from": 1.2, "peak": 1.234, "to": 1.234 }
      ]
    },
    "rifleIdle": "Rifle_Idle",
    "rifleUnequip": {
      "clip": "Rifle_Holster",
      "notifies": [{ "name": "grip", "time": 0.8, "bone": "RIGHT_HAND" }]
    },
    "rifleFire": {
      "clip": "Rifle_Shoot",
      "notifies": [{ "name": "shot", "time": 0.03, "bone": "RIGHT_HAND" }]
    },
    "rifleReload": "Rifle_Reload",
    "rifleAimUp": "Rifle_Aim_Up",
    "rifleAimNeutral": "Rifle_Aim_Neutral",
    "rifleAimDown": "Rifle_Aim_Down"
  }
}
```

Put it on with `setAnimationClipSet(hero, 'rifle', 'myRifle')`, and give your model's rig JSON the
rifle's sockets.

- **Fill all eight.** A slot you leave out plays the idle: a draw or a shot then holds still for the
  idle's 2.5 s, and the aim doesn't go up or down.
- The shot, the reload and the draw should start or end on `rifleIdle`'s first frame, and
  `rifleAimNeutral` should be that frame.
- **The pitch:** the three aim poses are taken as 80° down, level and 80° up. If yours reach
  elsewhere, move the points of `rifleAim` in a copy of the graph.
- **The yaw:** the rifle's idle is taken as pointing straight ahead. The graph takes how far a
  gun's idle points off the visual's forward from `aimYaw`: the Var `aimYawOffset`, 0.115 rad
  (6.6° left) in the pistol's AnimStates and 0 in the rifle's (`rifleIdle`, `rifleFire`,
  `rifleReload` write it). If your rifle's idle points elsewhere, set those three in a copy of the
  graph.
- **The hands** hold your rifle as they hold the toolkit's: set `handguard` to where your rifle's
  left palm goes, in its frame, and `rifleSling` to your rig's `rifleBack`
  ([The hands](#the-hands)). In the idle and the shots the palm is on it whatever your clips do.
  Over the draw, the holster and the reload they follow your clips' curves: `grip` 1 while the
  right hand is on the slung rifle, around the `grip` notify, and `support` 1 while the left palm
  is on the handguard ([A hand's curves](#a-hand-s-curves)). Without them, the hands there are your
  clips'.

[Add a weapon stance to the upper body](hub:techniques/animation-upper-body) does all of it from
start to end: the eight clips keyed in Blender against the rifle, the notifies placed, the sockets
fitted, and [the aim measured](hub:techniques/animation-upper-body#7-measure-the-aim) in the engine
for the copy of the graph.

### Its clip sets

- `humanoidLocomotion`: the `ualHumanoid` library (73 clips of Quaternius' Universal Animation
  Library, CC0) and `ualHumanoid_gapClips` (what the library lacks, made by script, test quality:
  the starts, stops, pivots, crouch turns, running take-off, log roll and get-up, the pistol's draw
  and holster, the carry's idle, the pick-ups and put-downs), for the Ækasha and the UAL mannequin.
- `humanoidLocomotionMpfb`: the same clips retargeted onto the MPFB human's skeleton.

- `humanoidPistol`, `humanoidCarry` and `humanoidCarryOneHand`, and each with `Mpfb` after it: the
  [stances'](#stances) clips, put on over the first two. They load nothing more: their clips are in
  the same files. The pistol's and the carries' hold the hands' curves (`grip`, and the crate's
  `hold`), which the graph's `HAND_IK`s follow over the draws, the holsters, the pick-ups and the
  put-downs.
- `humanoidRifle` and `humanoidRifleMpfb`: the [rifle's](#the-rifle), from clip files of their own,
  `ualHumanoid_rifleClips` and `mpfbHumanRifleClips` (0.11 MB and 0.16 MB), which a scene listing
  the set loads. Its curves are `grip` (the right hand on the slung rifle) and `support` (the left
  palm on the handguard).

The first two fill the same slots with the same foot plants: `footL` and `footR` markers and notifies at
the `LEFT_FOOT` and `RIGHT_FOOT` roles (footstep sounds and decals hear them: the
[events example](hub:examples/events)) and the feet's contacts. The JSONs are their own source: the
times were found by `devTools/animation/findSyncMarkers.ts` and corrected by hand where each set's
`description` says, and the [animation editor](#markers-notifies-and-contacts) edits them. Edit a set and its
MPFB copy together: `devTools/animation/humanoidLocomotionClipSets.test.ts`
fails when the two disagree by more than two frames (their curves too), or a plant isn't a marker
and a footstep notify inside a contact of its foot.

A scene on it loads the clip libraries with the model: about 1.2 MB and 0.6 MB for the UAL
set's, 1.4 MB and 0.7 MB for the MPFB human's. The graph's code is the [lazy chunk](#installing-it) every graph shares.

### Making it yours

- **Other clips, same graph:** a clip set of your own over its slots, put on top with
  [`setAnimationClipSet`](api:setAnimationClipSet) (a tired walk, an injured one) or given in
  place of the toolkit's.
- **Another graph:** copy the graph's JSON into your app under a new id and change it (the
  [animation editor](#making-animation-data)'s graph form starts one as a copy, and edits it); your
  clip sets fill its slots as before. [`getSceneAnimGraph`](api:getSceneAnimGraph) gives its
  definition to code that derives graphs from it.
- `devTools/animation/humanoidLocomotionGraph.test.ts` runs its rows on values (a start's angle, a
  stop's foot, a landing's speed): a copy of the graph can keep a copy of the test.
- The app's `animationShowcase` scene shows it in its locomotion row: the Ækasha mannequin and the
  MPFB human, one on each clip set, walking a scripted course of every move above, each labelled
  with its AnimState and its feet's locks. Their upper bodies go through the stances meanwhile, with
  the actions, a moving target their barrels stay on and hits from every side. Open it with
  `?isDebug=true&startScene=animationShowcase`, and add `&animationShowcaseStance=PISTOL` (or
  `UNARMED`, `RIFLE`, `CARRY`, `CARRY_ONE_HAND`) to hold one stance, `&animationShowcaseLegs=hold` to keep
  them standing, `&animationShowcaseLegs=lean` to start them at the laps that lean them into
  curves, `&animationShowcaseLegs=hill` to start them just before the course's hill (a 25°
  slope up one side, 0.2 m steps without a ramp down the other: the feet on each step),
  `&animationShowcaseLegs=wall&animationShowcaseActions=off` to start them at the course's wall (a
  strafe to a stop beside it, the near hand on it, then a step to face it and brace both; without
  the actions and hits: a gesture or a standing action takes the hands off the wall), or `&animationShowcaseExertion=1` to tire
  them. In front of that row, on the scene's front stage:
  every stance over the idle, the walk, the jog and the crouch walk side by
  side, every head following an orb across them (key `u`), six characters dropped from 1, 3 and 5.5 m landing together (`l`), the toolkit's spring
  graphs on tentacles and horses (`s`), and a crowd on
  the [animation LOD](#animation-lod) (`c`). The debugging guide's
  [table of the rows](hub:techniques/animation-debugging#the-showcase-s-rows) lists each with its
  key and what it shows done right.

## Bones: sockets and attachments

[`attachToBone`](api:attachToBone) puts an entity on a bone: a pistol in a hand, a hat on a head,
a crate against a chest. It follows the bone from then on, after each frame's animation:

```ts
import { spawnImportedAsset } from 'aekasha';
import { attachToBone, detachFromBone } from 'aekasha/animation';

const { meshEntityIds } = await spawnImportedAsset('pistol', { material: 'pistolMaterial' });
const pistol = meshEntityIds[0];

attachToBone(pistol, { instance: hero, socket: 'holsterR' });
// Drawn: attaching it again moves it
attachToBone(pistol, { instance: hero, socket: 'weaponR' });
// Dropped: it stays where it was
detachFromBone(pistol);
```

Where on the rig is one of three:

- **`socket`**, a named place of the model's rig, with how the item sits there. One pistol then fits
  every model that has the socket. The sockets are in the model's `*.rig.json`, beside its
  [roles](#layers-and-bone-masks):

  ```json
  "sockets": {
    "weaponR": {
      "role": "RIGHT_HAND",
      "position": { "x": -0.0199, "y": 0.0703, "z": -0.0002 },
      "rotation": { "x": -96.2, "y": -5.1, "z": 180 }
    }
  }
  ```

  The bone is by `role` or by `bone` name, `position` is in metres and `rotation` in degrees, in the
  bone's space; `scale` is uniform. A scene that lists the model carries its sockets.

- **`role`**, a bone by what it is (`'HEAD'`), on a model with a rig JSON.
- **`bone`**, a bone by its name in the file, or its index ([`getBoneIndex`](api:getBoneIndex)).

`offset` ([`BoneSocketOffset`](api:BoneSocketOffset)) moves it from there, after the socket's own: how
this item is held, where the socket says where the hand is.

**The hand onto the item, too.** An attachment puts the item where the clip puts the hand. On a rig
whose clips were made for another (the MPFB human plays clips retargeted from the UAL mannequin's
skeleton), that isn't quite where the item is: its pistol jumped 10.7 cm as the draw took it from
the holster. A [`HAND_IK`](#hand-ik) whose `tip` is the socket takes the hand onto the item for the
frames around the swap, and it jumps by nothing. A second hand on an item the first holds (the off
hand on a rifle) is a `HAND_IK` too, to the item with an offset: an item has no sockets of its own.

- **It's for what's shown.** An attachment follows the frame clock, so an entity with a physics
  body is refused, as is a socket, role or bone the model hasn't (false, with a warning saying
  which). An item that falls to the floor gets its body once it's detached.
- The entity's `TRANSFORM` is written too (in its parent's space: the world's for an entity at the
  top of the scene), so your code can read where it is. What you write to it is overwritten while
  it's attached.
- Deleting the model detaches what it held and leaves it in the scene: delete those entities
  yourself. Hiding the model doesn't hide them either.

**A bone's place without an entity** (a flash at a muzzle, dust at a foot) is
[`getBoneWorldMatrix`](api:getBoneWorldMatrix)`(hero, bone, out)`, the bone by index or by name:

```ts
import { getBoneIndex, getBoneWorldMatrix } from 'aekasha/animation';

const hand = getBoneIndex(hero, 'hand_r'); // once: -1 when the rig has no such bone
// In APP_RENDER_SYNC, after the animation (the camera rigs' order or later):
if (getBoneWorldMatrix(hero, hand, handMatrix)) flash.position.setFromMatrixPosition(handMatrix);
```

- It's this frame's pose, where the skin draws the bone, so a skinned mesh moved inside the
  instance's root (a character's visual set down to the body's feet) moves its bones with it. A
  prop's nodes work the same.
- The bones aren't in the scene graph and three.js doesn't update them: the engine writes their
  matrices straight from the pose, relative to the instance's root, so moving the entity moves the
  skin without a bone being written. A bone's own `matrixWorld`, and three's `getWorldPosition()`
  on it, are in the root's space, not the world's: use `getBoneWorldMatrix`.
- A rigid mesh parented to a joint in the file (a sword in a hand, a helmet) follows its joint on
  its own.

### A swinging item

`attachToBone`'s `jiggle` ([`BoneSocketJiggle`](api:BoneSocketJiggle)) hangs an item on a spring
where it's held: a lantern from a hand, a pouch from a belt. It swings about its pivot behind its
bone's motion and settles back on its place:

```ts
import { attachToBone } from 'aekasha/animation';

attachToBone(lantern, {
  instance: hero,
  socket: 'carryR',
  // The handle is 14 cm over the lantern's centre: the hand holds it there
  offset: { position: { x: 0, y: -0.14, z: 0 } },
  // A slow swing, about 1.6 Hz, never past 40°
  jiggle: { stiffness: 0.03, damping: 0.06, maxAngle: 40 },
});
```

- **Its keys** are a [`JIGGLE`](#jiggle)'s, with the same defaults: `stiffness`, `damping`,
  `maxAngle`, `maxOffset`, `rate`.
- **`pivot`**, where it's held, in the item's frame: by default the point at the socket, where
  `offset` moves the item from, so an item hung by an offset turns about its handle with no key.
  **`tip`**, the point whose lag turns it: by default the centre of its meshes at the attach. A tip
  on the pivot and no `maxOffset` leave nothing to swing: the attach is refused, with a warning.
- **No graph needed:** an instance playing clips swings its items too.
- **Its clock is the instance's:** paused with it, slowed with it. Under an
  [animation LOD](#animation-lod) the item still swings every frame, behind its root, while the
  instance holds its pose.
- **It starts at rest** at the attach (attached again, afresh) and when its pivot jumps more than
  1 m in a frame, or faster than 25 m/s.

The app's `animationShowcase` scene swings its lantern so, in the one-hand carry of the locomotion
row and of the upper body block.

## Animated props

A model animated without a skeleton spawns its nodes as ordinary mesh entities, each following
its node's animation: its `TRANSFORM` is what gameplay code reads, and the same clip calls play
it.

**With colliders, its moving parts are kinematic bodies that follow the clip at the physics
step**: give the animated nodes a `POS_BASED` body (custom properties in the file, or
`physicsParams`, see [From imported models](hub:features/physics#from-imported-models)):

```ts
const hull = {
  isPhysObj: true,
  keepMesh: true,
  rigidBody: { rigidType: 'POS_BASED' as const },
  collider: { type: 'CONVEXHULL' as const },
};
const { animationEntityId: chest } = await spawnImportedAsset('treasureChest', {
  physicsParams: [hull, hull], // the lid's mesh, then the body's, in the file's order
});
```

- Its clips advance by the physics timestep, so where a lid is depends only on the steps since it
  started: the same on every visit and in both physics worker targets. A dynamic body it pushes
  and a character riding it are deterministic with it.
- A character stands on a moving part as on a [moving platform](api:createMovingPlatform): the
  part's velocity and turn are given to it each step.
- A call from a step system (`APP_PHYSICS_STEP`) takes effect in that step; one from frame code (a
  key, a UI button) at the next step. Clip events and notifies are still told at the frame:
  for something the simulation must do when a lid is open, count the steps
  ([`getPhysicsSubStepIndex`](api:getPhysicsSubStepIndex)).
- A part with no body of its own (a chest's base under a lid that has one) follows the clip
  between two steps, as the interpolated bodies are drawn, so it stays with them.
- A `DYNAMIC` or `FIXED` body on an animated node is left to physics, with a warning: the clip
  doesn't move it. A body takes no scale: an animated scale moves the mesh, not the collider.

Without colliders, a prop animates at render time like a character.

## Skinned meshes in the engine

- **Culling:** each skinned mesh gets a bounding sphere made once from its rest pose, 1.4 times
  as large, so the camera's culling and the shadows' see a pose leaning out of it. A rig whose
  poses reach much further than that (an arm at full stretch) can be culled while a part of it is
  still on screen.
- **What doesn't take skinned meshes:** [mesh merging](hub:features/mesh-merging), [LOD
  chains](hub:features/lod) and [decals](hub:features/decals) leave them out. A prop's animated
  parts are never merged either. A skinned model's lower-detail mesh comes from its own file
  instead: see [A distant mesh level](#a-distant-mesh-level).
- **Morph targets** a clip weighs (a creature's pulse, a face's shapes) play with the bones, on
  skinned meshes and on a prop's meshes alike.

## The animation editor

An [editor view](hub:features/debug-suite#editor-views) for your models and their clips: play a
clip on any model whose rig it fits, scrub it on a timeline with its skeleton, its root motion and
its footsteps in view, run a whole [animation graph](#the-animation-graph) on a flat stage, driven
by hand, and make and edit the data a graph runs on: a model's rig (its bone roles and sockets), a
clip set's slots and times, and a graph's Facts, layers, AnimStates, Bone masks and Transition
tables, as tables or as a state machine you draw. Every edit runs at once on the stage and saves
into the asset's JSON. The scene is suspended meanwhile, and nothing you do in the editor reaches
it: its footstep listeners hear none of the editor's steps.

Open it in debug mode in one of two ways:

- **The film strip button** at the top left. The view comes back on the model, the clip and the
  settings you left it with, over reloads too.
- **Open in animation editor**, in the window of any animated instance: the one a click on the
  Animation tab's row opens, or a character's state window. The editor shows a copy of that
  instance, paused in its pose of that moment: its clip at its time, or its graph with its
  AnimStates and Facts (see [From a running scene](#from-a-running-scene)).

### Models and their clips

The cards at the bottom are the project's models: every animated import with a mesh, whatever the
current scene lists. The drawer's **Clips** tab lists the picked model's clips, searched by name or
clip set: its own, then those of each clip library that fits it (at least 80 % of the library's
bones are in the model by name). A row has the clip's length, its root's speed and the clip sets
that hold its metadata. A click plays it, and a library loads then, not with the model.

Another model keeps the clip and its time when it has a clip of that name: the way to compare two
rigs. A library that fits no model has a card of its own and shows as a skeleton.

The **Stage** tab has the material (the one a character asset gives the model by default), a
turntable, the camera's field of view and **Frame the model**.

### The timeline

The transport over the cards plays the clip: once, looping or back and forth, reversed, at 0.1 to
2 times its speed. Drag the playhead to scrub, drag the bar above it by its ends to repeat a part
of the clip, and zoom with `Ctrl/⌘` + the wheel. It's the UI kit's
[timeline](hub:features/ui-kit/data#timelines).

| Key            | Does                                          |
| -------------- | --------------------------------------------- |
| `Space`        | Plays and pauses.                             |
| `←` / `→`      | A frame back or on (with `Shift`: ten).       |
| `Home` / `End` | To the clip's start or end.                   |
| `L`            | The next loop mode: loop, ping-pong, once.    |
| `T`            | Root motion: in place, or travelling with it. |

The keys work while no field or control has the focus. How a clip plays is kept per model and clip,
in your browser: a preview setting, never part of a clip set.

Under the timeline are the clip's curves, on the same time axis: the root's speed and turn, and for
each foot the height of its sole over the floor and its speed along the ground, with its
[contacts](#pose-modifiers) shaded behind. Inside a contact both should stay at the bottom: a sole
that rises there, or moves, is a contact at the wrong time or a foot that slides in the clip.

**Travelling** moves the model by its clip's root motion, each loop going on from where the last
one ended, its path drawn on the ground and the camera following.

### The skeleton

The skeleton is drawn over the model. Point at a joint for its name and its
[bone roles](#layers-and-bone-masks), and click it to select it; the **Skeleton** tab has the bone
tree, searched by name or role, and the selected bone's roles, sockets and transforms. The skeleton
needs [lines](hub:features/lines).

**Item at a socket** in the same tab puts a test box or any still model of the project at one of the
rig's [named sockets](#bones-sockets-and-attachments), so you can check a grip against every clip
and stance while you edit the socket (see [Editing a rig](#editing-a-rig)).

### A crossfade

The Clips tab's **Crossfade** folder fades the clip into a second one, on one timeline you can scrub
both ways: how long the fade takes, where it starts in the first clip, where the second one starts,
and whether the first loops on past its end. The curves are the blend's, so feet that would slide in
the fade show it. It plays in place.

### Markers, notifies and contacts

While a [clip set](#clip-sets) names the clip, its sync markers, notifies and contacts are lanes on
the timeline, and they light up as the clip plays past them. With several sets naming it, the **Clip
set** select picks whose you see and edit.

- **Click** an item to select it, and drag it, or a contact's ends: it snaps to the clip's frames.
- **Double-click** an empty place on a lane to add one there; `Enter` on a lane adds one at the
  playhead.
- `Alt` + the arrows move the selected item, `F2` renames it and `Delete` deletes it.
- The **Clip** tab has the selected item's fields: its name, its time to the millisecond, a notify's
  bone or role and its `minWeight`, a contact's foot. And the clip's own **Speed**, for a
  [speed match](#matching-the-body) on a clip whose feet go faster than its root.

**Find the plants** fills in each foot's plants: the markers and footstep notifies `footL` and
`footR`, and the contacts, as [`findSyncMarkers.ts`](#sync-groups) finds them in a GLB, on the model
on the stage. It needs the `LEFT_FOOT` and `RIGHT_FOOT` roles in the model's rig JSON. Check the
result on the curves: a shuffle or a slide can fool it, and it replaces times corrected by hand.

Every edit undoes with `Ctrl/⌘ + Z`. Edits stay in your browser, also over a reload, until **Save
scene** (`Ctrl/⌘ + S`) writes them into the set's JSON: every slot naming the clip gets them. The
save refuses what the data check would refuse, and the Clip tab says why; it also warns when the
markers no longer fit a graph's [sync group](#sync-groups). A graph running in the sandbox plays
the edited times at once.

A clip's metadata is the clip's, whichever set names it, so sets a scene uses together should agree:
**Other clip sets** lists those that differ, and **Copy to them** copies the kinds you tick. A clip
in no set yet has **Add to a clip set**, which opens a set in the **Clip set** tab: its **Add the
shown clip** adds the clip as a slot (see [The Clip set tab](#the-clip-set-tab)).

### Running a graph

The **Graph** tab runs a whole graph on the model in its clip's place. **Run the graph** starts it
with the graph and clip sets of the character asset that has the model (else of one whose clips fit
it); pick another graph, and reorder the sets, take one off or add one. **New graph…** and **New
clip set…** make one (see [Making animation data](#making-animation-data)). Your unsaved edits are
in it: an edit of its graph, its clip sets or the model's rig reaches it where it is (see
[Edits, drafts and saving](#edits-drafts-and-saving)).

There's no physics here: the **Body** folder is a stand-in for the character, moving as the
[dynamic controller](hub:features/characters) would on an endless flat floor, with the model's
character's speeds. A stick and sliders give its direction, speed and turn, with switches to run and
crouch, a jump, and a drop from a height for the landings. Or drive it by the keys: `W` `A` `S` `D`
move, `Q` `E` turn, `Shift` runs, `C` crouches and `J` jumps. So every Fact a character fills has its
value as in a game. Slopes, the slide and the tumble need a world: enter their AnimStates by force.

Under it:

- **Game's Facts:** a field for each Fact your game sets (a stance, an aim, a hit's direction), an
  aim as a pad.
- **IK targets**, for a graph that declares [IK targets](#reaching-with-ik): each one on or off, a
  point on the stage while it's on. It starts where its first modifier reaches (a limb's end, a
  chain's tip); drag the point, or type its **Position (m)** and a `TRANSFORM` target's **Rotation
  (°)**. It turns with the turntable and stays put while the body walks off. Off, the target is
  unset and the clip shows. **On** puts it on the stage or on a socket of the model's rig JSON,
  with an **Offset (m)** and an **Offset turn (°)** after the socket's own: an `AIM_IK`'s barrel
  at the hand's weapon socket, its +z along the barrel, with no gun in the hand. The places are
  kept per graph.
- **Bone masks:** a mask of the graph's on the skeleton, each bone in its weight's colour.
- **One AnimState:** a blend space on a pad, its clips as points sized by their weights, live as the
  graph runs; with **Play it alone** you drag through the space yourself. An additive AnimState
  alone plays over its reference pose.
- **State:** the same section as an [instance's window](#debugging) has: each layer's AnimState and
  weights, Force and Hold, the actions to ask for, the pose modifiers and the Transition table. A
  modifier's **Draw** draws it on the stage: an IK chain with its target, its miss and its joints'
  limits.

Picking a clip ends the graph.

### From a running scene

Opened from an instance on one of the project's graphs, the editor holds the graph where the
instance was: the same AnimStates at the same phase on every layer, the same Facts, the visual turned
against the body as it was. `Space` lets it go on from there, the body moving as the game asked of
it, and `→` goes a frame at a time. So a moment that looks wrong in the game opens for a closer look.

A freshly switched AnimState opens on its target pose, without the rest of its
[inertialization](#transitions), and the floor is flat: a foot set on a step stands on the stage's.
A graph made in code isn't in the project's data, so its instance opens on the clip it shows most of.

### Making animation data

The plus menu's **Animation** group and the Animation tab's **Create** button make the three files
a graph reads, in the [Create dialog](hub:features/debug-suite#creating-assets):

- **Rig** (`*.rig.json`): for an import with a skin and no rig yet. **Find its roles by its bones'
  names** (on) gives each [bone role](#layers-and-bone-masks) the bone whose name says it: the UAL
  library's names, MPFB's, Mixamo's (`mixamorig:`) and Blender's (`.L`, `_l`), the spine and the
  neck by their depth. Check them in the Skeleton tab. Put it beside the import's JSON: the dialog
  suggests each import's folder.
- **Clip set** (`*.clipSet.json`): **Clips of**, the import its bare clip names are in, and **Start
  from**: empty, every clip of that import (a slot each, named in camel case: `Walk_Fwd_Loop` as
  `walkFwdLoop`), or a copy of another set.
- **Animation graph** (`*.animGraph.json`): a name, a description and **Start from**: **Minimal**
  (a `speed` Fact and a base layer of one AnimState, `idle`, on the slot `idle`), **Idle and
  move** (`idle`, and `move`, a 1D blend space over `speed` of the slots `walk` at 1.4 m/s and
  `run` at 4, with a row each way at 0.1 m/s), or a copy of another graph.

A clip set or a graph goes into the scene's folder by default, and **Add to scene** puts it in the
scene JSON's `clipSets` or `animGraphs`. One that several scenes share goes into
`src/app/animations/`, which the dialog suggests.

In the editor, the **New…** buttons open the same forms filled in for the model shown, and what
they make is in use once the page has reloaded with it:

- The Skeleton tab's **New rig…**, for a model with a skin and no rig (its Rig row says why when
  it's off).
- The Graph tab's **New graph…**, which then runs in the sandbox on the model, and **New clip
  set…**, which goes on top of the graph's sets, its clips the model's own or a clip library's
  that fits it.
- The Clip set tab's **New clip set…**, which the tab then shows.

### Edits, drafts and saving

An edit of a rig, a clip set or a graph (a role, a slot, a Fact, a row) goes into that asset's
**draft**, kept in your browser over reloads. `Ctrl/⌘ + Z` undoes the edits one at a time (a
drag of a number is one) and `Ctrl/⌘ + Shift + Z` redoes them. A tab that edits an asset shows:

- **Edits:** whether it's edited and not saved yet.
- **Not saveable:** why the save would leave it out (below), only when it would.
- **Discard the draft:** the asset as its file has it again, as one undo step.

**The editor runs the drafts:** the skeleton's roles and sockets, the item at a socket, the clip
sets and the graph in the sandbox all show the data as edited. An edit of the running graph
attaches it again where it is: each layer goes on in its AnimStates at their phases, with the
same Facts and the body where it was, so a duration tuned while walking keeps the walk going. A
layer whose current AnimState the edit removed starts at its entry, and the Graph tab says so. An
edit that leaves the graph with a problem keeps the last good one running, and the Graph tab says
why: "Runs … as it was before the last edits". A clip set's edit swaps the changed slot's clips in
place, at the same point of their cycle.

**Save scene** (`Ctrl/⌘ + S`) writes each edited asset into its JSON whole, in the file's own key
order, from any scene. It leaves out, with why, what the [gather](#a-graph-in-json) would refuse
(a graph that doesn't compile, a socket on a bone its import lacks: the first three problems
named), and a draft whose file was changed since its first edit: a draft holds whole documents,
and the save never merges one into a file you changed by hand, so discard it, or copy what you
need first. The animation editor edits the toolkit's files as well as yours: to make the
[toolkit's locomotion graph](#making-it-yours) your own, start a graph from a copy of it.

### Editing a rig

The **Skeleton** tab edits the model's rig (its Rig row names it; a model without one has **New
rig…**):

- **Role**, on the selected bone: one of the [bone roles](#layers-and-bone-masks), each listed with
  the bone that has it now (`HIPS · pelvis`). A role another bone has moves to this one; a bone
  has one role.
- **Find roles by name** gives the roles the rig lacks to the bones that look like them, as the
  rig's create form does, and says what it found. It never moves a role a bone has.
- **Sockets:** the rig's [named sockets](#bones-sockets-and-attachments) as a list. **Add at the
  selected bone** makes one there, named after the bone's role (`rightHand`). The selected socket
  has its **Name**, what it's **On** (a role, so it fits every rig with that role, or a bone by
  name), its **Position (m)**, **Rotation (°)** and **Scale**, and **Remove the socket**. The list's
  selection is the socket the **Item at a socket** sits at, so the item moves as you type.
- **Joint limit**, of the selected bone (see [Joint limits](#joint-limits)): the **Limit** it has
  and where it comes from ("the rig's, by arm1", "the humanoid default for LEFT_LOWER_ARM", "none: a
  free joint"), drawn on the stage at the bone: a swing's cone, a twist's arc, a hinge's sweep.
  **Kind** is the default, free (`{}`, which takes a default off), swing and twist, or a hinge;
  another kind starts from the limit shown. **Swing (°)** about the bone's x and z, **Twist (°)**
  (a hinge's range) and **Hinge axis** edit it. The edit goes under the key that names the bone in
  the rig's `limits`, else its role, else its name.

A roles or limits edit reaches the running graph at once: its masks and pose modifiers find their
bones by role, and a `CHAIN_IK` holds its joints to the limits as edited.

**Bone mask**, a folder of the same tab, paints a [Bone mask](#layers-and-bone-masks) on the
skeleton: the Graph data tab's graph, and its selected mask. While the folder is open the skeleton
takes the mask's colours and the bone tree shows each bone's weight. For the selected bone:

- **From:** where its weight comes from: its own entry ("0.6: its own entry"), a bone above it
  ("1 from spine_03"), or no entry ("0: no entry reaches it").
- **Weight:** set on a bone without its own entry, it adds one for it (by its role when it has
  one), so only that bone and those under it with the same weight change.
- **Its children too**, **By** (its role or its name) and **Remove its entry**.
- **Entries, a later one over an earlier one:** the mask's entries in order. Drag one, or press
  `Alt` + the arrows, to move it: a later entry overrides an earlier one's bones under it. A joint
  picked on the stage selects its entry.

### The Clip set tab

The **Clip set** tab edits a [clip set's](#clip-sets) slots. Its set is the one you pick, else
**Follow**: the clip shown's, else the first of the sandbox's graph's.

- **Clips of:** the import its bare clip names are in. Another one keeps every slot's clip, each
  written again for the new import.
- **The slots,** a list you can search, each with its clip (or its variants) and a badge for each
  kind of metadata its clips hold.
- **Add the shown clip** adds the clip on the timeline as a slot named after it.
- The selected slot: **Slot** renames it (the graphs that name it aren't renamed: the sandbox
  lists the slot as missing), **Clip** is one of the model's clips or of a library that fits it,
  and **Add a variant**, the **Variants** list, **Weight** and **Remove the variant** make it a
  random pick of several. A changed clip loses the old clip's metadata, which was that clip's.
  **Remove the slot** removes it.

### Editing a graph

The **Graph data** tab edits a graph: the one you pick, else the sandbox's. In order:

- Its name and description, then **Problems**: what the gather would refuse in it, each with its
  path. Activating one goes to its field; a row's opens the Transition table at the row.
- **Facts**, **Vars**, **Sync groups** (their markers in order), **Bone masks** (their names;
  the weights are the Skeleton tab's) and **IK targets** (their types): each a list to add to,
  remove from and reorder, the selected one's fields under it.
- **Drift** (the rates of [the visual against the body](#the-visual-against-the-body)) and the
  **Pose modifiers** in their order: each one's weight and its blend time, its layer, and its
  type's own fields (a `LOOK_AT`'s shares in a folder, an `AIM_IK`'s barrel a pick of the graph's
  targets, a `HAND_IK`'s side, target, tip, pole, rotation, soft reach, AnimStates and curve, and
  its **Wall** folder: "On a wall" takes the target's place and shows the wall's keys).
- **Layers**, the base first: name, mask, blend, space, weight, its blend time, an additive
  layer's reference, the entry, and **Edit its rows…**, its Transition table.
- The selected layer's **AnimStates**: added, duplicated, removed with their rows and reordered;
  the selected one's motion (a slot, a blend space's axes and points, a Phrase's starts, loop and
  stops), speed, start phase, loop, `onEnter`, sync group, match, yaw, tilt, height and action,
  and on an additive layer its reference and turn. A field shows only where the graph takes it:
  `yaw` on a base layer's AnimState, `turn` on an additive one's.

**A rename goes through the graph:** a Fact renamed is renamed in every condition and value that
reads it, an AnimState in its layer's entry and rows and the `states` of a `LIMB_CLAMP` or a
`HAND_IK`, a mask, a sync group or an IK target wherever it's named, in one undo step. A name taken is refused.

### Typing a condition

A row's `when`, a Phrase's `stopWhen` and the values written as expressions (a weight, a speed, a
blend space's axis, a `turn`) are text in the graph's [condition language](#conditions), checked
as you type against its Facts, Vars and built-ins. An error says where and why under the field
("At 16: no Fact, Var or built-in 'sped'"), with that place in the text marked. A condition with
an error is kept all the same: Problems lists it, and the sandbox goes on running the graph from
before it.

Completions open as you type a name where one goes: the Facts, Vars, built-ins and functions it
starts; after `==` or `!=` of an enum Fact, its names in quotes; after `syncMarker ==`, the
markers. `↓` opens the list wherever a completion fits, `↑` and `↓` move in it, `Enter` or `Tab`
takes one, and `Escape` closes it.

### The Transition table

**Transition table…** in the Graph tab, or a layer's **Edit its rows…**, opens the graph's
Transition table in a window, on the Graph data tab's selected layer (the window's **Layer**
switch changes both). Its rows are the layer's in their order, then the Phrases' generated rows,
which can't be edited. While the sandbox runs this graph as edited it's live as an
[instance's](#debugging) is: the rows the current AnimState tries, whether each holds, the last
one fired; otherwise a line says why not.

- **Add** (after the selected row, from its AnimState to another, its `when` `false` so it
  doesn't fire before you give it a condition), **Duplicate**, **Delete**, **Move up** and **Move
  down**, or `Alt` + `↑` / `↓` on a row.
- The selected row's fields beside the table: From (an AnimState or Any), To, When, Duration,
  Kind, Priority, Min time and Exit phase. A field at its default leaves its key out of the JSON.
- A row with a problem has its number marked, and its problems under its fields.

### The machine view

The window's **View** switch, at **Machine**, shows the layer as a state machine: a node per
AnimState (a Phrase is one, its part playing after its kind), an **Any** node for the rows from
any AnimState, and an arrow for each pair of AnimStates with rows between them, with their count
when there are several. While the graph runs, the current AnimState is lit, the active ones show
their weights, the arrows it doesn't try are dimmed, the row fired last flashes, and the view
follows the current AnimState.

- **Select** an arrow, and its row's fields show beside it (**Row** picks one when it has several).
  `Enter` on an arrow goes to its row's When; on a node, it picks the AnimState in the Graph data
  tab.
- **Draw an arrow** from a node's port (the dot on its right) to another node, or with `c`, the
  arrows and `Enter`: a new row, its `when` `false`.
- **Delete** removes an arrow's rows, or a node's AnimState with its rows.
- **Move** a node by a drag or `Alt` + the arrows. The places are saved in the graph's JSON
  (`__layout`, the editor's only: a production build leaves it out), so the graph shows as you
  arranged it to everyone who opens it. **Lay out again** forgets them.
- The keys are the [node graph's](hub:features/ui-kit/data#node-graphs): the arrows to the
  nearest node, `[` and `]` along its arrows, `+` and `-` to zoom, `0` to show all of it.

A machine too large to read whole starts at a readable size on its entry: `0`, or the button in
the corner, shows all of it.

### In your project

The editor comes with `animation()` and lists what your project's data has: a model with clips, a
rig, a clip set or a graph of yours is there as soon as its JSON is. None of it is in a production
build. A JSON changed by hand reloads the page with it; a draft begun before your change isn't
saved over it (see [Edits, drafts and saving](#edits-drafts-and-saving)).

## Performance

What an animated character costs, what its IK, its hands, its feet's casts and its springs cost,
how near the ground the casts keep its feet, and how to make a crowd cheaper: an **animation LOD** that
evaluates distant and off-screen characters less often and stops posing their small bones, and a
**distant mesh level** that draws a far character with fewer triangles and draws.

### What a character costs

Measured on 2026-12-22 on a MacBook Air M2 (Chrome, WebGPU, a minified build, the median of three
runs): 100 characters on a grid in front of the camera, every one on screen and posed every frame,
on the toolkit's [locomotion graph](#humanoid-locomotion) with its upper body layers. The script
gives them a mix: standing, walking, jogging, aiming a pistol, breathing hard, and a hit now and
then.

|                                            | 65-bone mannequin | 164-bone human | The human at its distant level |
| ------------------------------------------ | ----------------: | -------------: | -----------------------------: |
| Triangles, draws a character               |          13.7k, 2 |   about 32k, 7 |                          6k, 1 |
| The animation, a character a frame         |           28.5 µs |        32.7 µs |                        31.8 µs |
| Its skin matrices, a character a frame     |            2.1 µs |         3.2 µs |                                |
| The render's submit (the CPU's draw calls) |           1.62 ms |        6.15 ms |                        1.63 ms |
| The whole CPU frame                        |           4.60 ms |        9.72 ms |                        5.21 ms |
| The GPU frame                              |           3.39 ms |        5.90 ms |                        2.40 ms |

Where a character's animation time goes, from a CPU profile of the same scene: the graph's own
logic (its rows, conditions, phases and sync) is about 8-10 µs whatever the rig, and the rest
grows with the bones it poses: sampling the clips, blending the layers, the pose modifiers and the
bones' matrices. A layer samples and blends only the bones its mask takes, and a bone no clip
animates (the human's face, its toes and helper bones) is never posed. On bodies (characters
walking on a physics ground) the animation costs the same, and the character's facts for the graph
add under 1 µs.

The draws are the 164-bone human's largest cost: about 9 µs of CPU each, 7 a character, twice with
a shadow-casting light. Its [distant level](#a-distant-mesh-level) is one draw.

The engine writes the skin matrices itself, and only when the pose changed since the last write,
so a character whose pose is held costs nothing there, and one that isn't drawn is never written.
Nothing is allocated from one frame to the next.

### What IK costs

Measured on 2026-12-29 on a desktop (AMD Ryzen 7 7800X3D, Node 22.13 and headless Chromium 153,
the solver code alone): each solve from the clip's pose toward one of 200 seeded targets, as the
[IK modifiers](#reaching-with-ik) run it, at their defaults (10 iterations, 1 mm), the median of 15
rounds.

| Rig and modifier                                                    | Iterations | Miss: mean, p95 |   Node | Chromium |
| ------------------------------------------------------------------- | ---------: | --------------: | -----: | -------: |
| The UAL mannequin's leg, `TWO_BONE_IK` with a pole                  |            |    0.3 mm, 0 mm | 0.4 µs |   0.5 µs |
| The robot arm's three CCD `CHAIN_IK`s (the IK reach example's band) |         10 |  0.2 mm, 0.4 mm | 4.0 µs |   4.3 µs |
| The tentacle's 12 bones, `FABRIK`, free joints                      |          5 |  1.1 mm, 5.5 mm | 8.8 µs |   8.7 µs |
| The tentacle, `FABRIK`, a 30° cone at each joint                    |          8 |   26 mm, 143 mm |  21 µs |    25 µs |
| The tentacle, `CCD`, the same cones                                 |          8 |    10 mm, 64 mm |  22 µs |    25 µs |

- **A two-bone solve** is a fixed handful of maths: a limb costs well under a microsecond, and a
  leg's miss is only where the target is past its reach.
- **A chain** costs by its bones × the iterations it takes, and the tolerance stops it early: the
  arm's three chains take 10 iterations between them, 4 µs a frame.
- **Free FABRIK** leaves 5 % of the tentacle's targets over a millimetre at 10 iterations; with
  `iterations: 30` all of them are within it, at 6 iterations on average.
- **Nothing is allocated** a frame by the solvers or by the modifiers around them: the target
  read, the blend and the second pass.

::: warning FABRIK and tight cones
With a 30° cone at each of the tentacle's joints, FABRIK stalls short of many targets: 16 cm off at
the 95th percentile, even at 100 iterations. CCD gets within 1.5 mm of every one at 100 iterations
(17 on average, 53 µs). At 45° FABRIK reaches 95 % of them to a millimetre at 100 iterations, a few
still off; from 60° it converges as on a free chain, where CCD at 10 iterations falls far short. So:
FABRIK for free or loose chains, CCD with more iterations for tightly limited ones (these runs: 100
targets each). The stall is [an open issue](hub:issues/fabrik-stalls-with-tight-cones).
:::

::: dev-only Measuring it yourself
`npx tsx devTools/bench/ikBench.ts [--cases arm,tentacle,tentacleCones,tentacleCcd,leg]
[--iterations <n>] [--cone 30] [--targets 200] [--rounds 15] [--no-browser]`: the cases on the
toolkit's rigs read from their GLBs, in Node, then bundled into a blank headless Chromium page (no
dev server). `--iterations` gives every chain that many, `--cone` the tentacle's cones. The
allocation checks are tests: `PoseIK.test.ts` (the solvers) and `IkModifiers.test.ts` (the
modifiers in the animation system, every target source).
:::

**The look and the aim**, measured on 2026-12-30 on the same desktop (Chrome on WebGPU, an AMD
RDNA 3 GPU, a minified build, the median of three runs): 100 characters on a grid on the toolkit's
[locomotion graph](#humanoid-locomotion) with the [script above](#what-a-character-costs), a third
of them aiming the pistol and every one looking at a point wandering ahead (while no gesture,
full-body move or hit plays), against the same without the targets set:

| Model                     | Animation a character | With the look and the aim | Whole CPU frame | With the look and the aim |
| ------------------------- | --------------------: | ------------------------: | --------------: | ------------------------: |
| UAL mannequin, 65 bones   |               20.2 µs |                   24.0 µs |         3.59 ms |                   3.91 ms |
| MPFB human, 164 bones     |               29.0 µs |                   35.8 µs |         9.68 ms |                  10.44 ms |

- **A look and an aim** add about 4 µs to a mannequin's animation (19 %) and 7 µs to the MPFB
  human's (23 %: its eyes, and the longer chain to them). Unset, a `LOOK_AT` costs nothing, and an
  `AIM_IK` off its gun is skipped by its weight.
- **Setting the targets** costs little: the 133 `setAnimationTarget` calls a frame took 0.023 ms.
- **Nothing is allocated** by the two modifiers, nor by a world target's `setAnimationTarget`.

::: tip A point you write each frame
Give it a class of its own: `class TargetPoint { x = 0; y = 0; z = 0; }`. Every `{ x, y, z }`
literal in a program shares one hidden class, and once some code has widened its fields, each
number stored into one of them is boxed: an allocation a store. The bench's driver allocated
4.7 KB a frame so for its 133 calls, and nothing with the class. For a few characters it doesn't
matter.
:::

::: dev-only Measuring the look and the aim
`npx tsx devTools/bench/animationBench.ts --paths toolkit --counts 100 --models ual,mpfb --ik
off,on --runs 3 --build`. The allocations need the dev server: `--runs 1 --warmup 1200`, no
`--build`.
:::

**The hands**, measured on 2026-12-30 on the same desktop (a minified build, the median of three
runs): 100 characters on the toolkit's [locomotion graph](#the-hands) with the
[script above](#what-a-character-costs), against a copy of the graph without its twelve
[`HAND_IK`](#hand-ik)s, and with the pistol's hand targets set (`holster`, and `supportGrip` on the
pistol's two-hand grip, so the third that aim hold it with the left hand too). On bodies they walk
circles on flat ground, as in [What the casts cost](#feet-on-stairs-and-rocks). The figures are a
character's animation. That day the machine ran the graph slower than for the tables above (the
same build of the graph, without hands, measured again: 28.0 µs on the UAL mannequin against
20.2), so compare within a row:

| Model, physics                     | Without hands | The graph's hands, no target set | With the pistol's targets |
| ---------------------------------- | ------------: | -------------------------------: | ------------------------: |
| UAL mannequin, no bodies           |       31.2 µs |                          29.8 µs |                   29.1 µs |
| MPFB human, no bodies              |       46.3 µs |                          47.7 µs |                   48.6 µs |
| UAL mannequin, physics on a worker |       29.4 µs |                          30.0 µs |                   29.9 µs |
| MPFB human, physics on a worker    |       42.9 µs |                          44.4 µs |                   45.9 µs |
| UAL mannequin, on the main thread  |       33.0 µs |                          37.8 µs |                   37.6 µs |
| MPFB human, on the main thread     |       45.9 µs |                          48.9 µs |                   48.7 µs |

- **Without bodies the hands cost nothing measurable:** the three columns are within the runs' own
  spread. Most of the twelve are at weight 0 at any moment, and one whose target isn't set stays
  off. The off hand's solve on the pistol is a two-bone solve, well under a microsecond.
- **The wall hands cast** three rays each while their weight is on (an unarmed character under 0.8
  m/s, a wall near or not), and only on a character with a body. On a worker (the default) the rays
  go into the feet's request: about 1 µs a character. On the main thread they're cast in the
  animation, 3-5 µs a character: 0.6 ms more of the whole CPU frame for the 100 mannequins (6.13 →
  6.70 ms), and Rapier's answer to each ray is an object of its own, as with the feet's
  ([an open issue](hub:issues/main-thread-foot-casts-allocate-in-rapier)). With many characters and
  physics on the main thread, the Fact `leanOnWalls` set to false for those far from the camera
  stops their casts.
- **Nothing is allocated** by the hands: on the dev server, after 1200 frames, the engine's
  animation allocates the same bytes a frame with and without them.

::: dev-only Measuring the hands
`npx tsx devTools/bench/animationBench.ts --paths toolkit,characters --counts 100 --models ual,mpfb
--worker main,worker --hands off,on,set --runs 3 --build`: `--hands off` runs a copy of the toolkit
graph without its `HAND_IK`s, `set` sets the pistol's `holster` and `supportGrip`. The allocations:
`--runs 1 --warmup 1200`, no `--build`.
:::

### What a spring costs

Measured on 2026-12-31 on the same desktop (Chrome on WebGPU, an AMD RDNA 3 GPU, a minified build,
the median of five runs): 100 of the toolkit's tentacles on [their graph](#the-toolkit-s-creatures),
no bodies, each striking every 4 s (staggered, so some are always mid-lash) and a third in a gusting
wind, against a copy of the graph without its `SPRING_CHAIN`:

|                                     | Without the spring | With it |
| ----------------------------------- | -----------------: | ------: |
| The animation, a tentacle a frame   |             2.8 µs |  8.4 µs |
| The whole CPU frame, 100 tentacles  |            1.13 ms | 1.58 ms |

- **A 12-bone chain costs about 5.6 µs a frame** at its default 60 steps a second (a step a frame
  here), 0.56 ms for the hundred. It's the points' steps and the bones turned onto them, so it
  grows with the bones and the steps.
- **For a crowd,** `rate: 30` takes half the steps and swings the same, and a chain at weight 0
  costs nothing. An [animation LOD](#animation-lod) doesn't save a chain's steps: an instance posed
  every 4th frame takes the frames' steps it missed when it's next posed, so give a distant crowd's
  chains a lower `rate` (or a weight that turns them off far from the camera).
- **Nothing is allocated** by the spring: on the dev server the animation allocates the same bytes
  a frame with and without it.
- A `JIGGLE` is two points a bone, a small part of a chain's work; it wasn't measured apart.

::: dev-only Measuring the springs
`npx tsx devTools/bench/animationBench.ts --paths creatures --counts 100 --springs on,off --runs 5
--warmup 1200 --build`: `--springs off` runs a copy of the tentacle graph without its
`SPRING_CHAIN`. The allocations: `--runs 1`, no `--build`.
:::

### Feet on stairs and rocks

How near the ground a [`FOOT_IK`](#pose-modifiers) keeps the feet, its own casts against the floor
ray's plane. Measured on 2026-12-30 on a desktop (WebGPU in Chrome on an AMD RDNA 3 GPU, the dev
server): the Ækasha mannequin on the toolkit's [locomotion graph](#humanoid-locomotion), walking and
running a test course each way, twice: eight 0.15 m steps up (0.30 m treads), a
landing, five 0.20 m steps down (0.35 m treads), a 12 cm kerb, a 15° slope up and a 25° one down,
and rubble 6-14 cm high. The steps are `FEET_ONLY` colliders under a `BODY_ONLY` ramp, so the body
walks the ramp, the floor ray sees the ramp and the casts see the steps. For each foot held by its
`FOOT_LOCK`, every frame, the lowest point of its sole over the ground under it, less the same on
flat ground: 0 touching, above 0 floating, below 0 sunk. The figures are its size in cm, the median,
the 95th percentile and the worst, with the mean in brackets, at a walk with physics on the main
thread:

| Where                             | `floor: 'CASTS'`         | `floor: 'RAY'`           |
| --------------------------------- | ------------------------ | ------------------------ |
| The whole course                  | 3.2 / 7.0 / 13.6 (-1.2)  | 3.0 / 11.9 / 56.6 (-1.7) |
| The whole course, on a worker     | 4.1 / 7.6 / 18.6 (-1.8)  | 3.5 / 11.2 / 21.7 (-2.0) |
| Up the 0.15 m steps               | 2.5 / 7.2 / 12.4 (+0.9)  | 1.6 / 16.0 / 16.2 (-3.3) |
| Down the 0.20 m steps             | 8.4 / 11.3 / 11.3 (+8.7) | 7.7 / 11.9 / 11.9 (+7.0) |
| Up the 0.20 m steps               | 5.4 / 13.6 / 13.6 (+6.4) | 1.9 / 4.3 / 4.3 (-1.7)   |
| Down the 0.15 m steps             | 8.6 / 12.9 / 12.9 (+7.7) | 6.0 / 10.3 / 10.3 (+4.4) |
| The rubble, one way               | 2.7 / 5.7 / 8.0 (-2.5)   | 9.7 / 17.2 / 56.6 (-6.2) |
| The rubble, the other way         | 5.7 / 6.9 / 7.2 (+3.7)   | 5.4 / 21.7 / 22.5 (+3.9) |
| The kerb, the slopes, the landing | 1.6-5.1 / 4.4-7.6        | 1.0-4.0 / 3.8-6.6        |

- **The measure's own noise** is that of the flat ground: 5-6 cm at the 95th percentile at a walk,
  10-13 at a run (the foot's pitch through a contact), so single centimetres don't tell the floors
  apart. Whole risers and rocks do.
- **Where the ground under a foot isn't the ground under the body,** the casts end the floor ray's
  sinks and floats: up the 0.15 m steps the ray's ramp puts the toes into the next riser, and on the
  rubble it stands a foot in the air beside a rock or inside it, 57 cm off at worst. Over the whole
  course the casts' 95th percentile is 7 cm against the ray's 12.
- **Over a step's edge** both float, the casts more: see the warning in
  [Pose modifiers](#pose-modifiers). Up the 0.20 m steps the ray's ramp happens to lie on the
  treads' noses.
- **On a worker,** a frame late, the casts are within a centimetre of the main thread's but at the
  steps' edges (2-4 cm more there).
- **At a run** the course gives 5.1 / 10.7 / 18.5 cm with casts against 3.8 / 9.1 / 20.4 with the
  ray, within the run's noise, the rubble too (6.6-7.2 cm at the 95th percentile against 5.7-9.1,
  but 19.2 with the ray on a worker).
- **`drift.ground: 'FEET'`** (the visual on the lower foot's floor) gave 3.3 / 12.8 / 62.9 over the
  course, sinking the feet up the 0.15 m steps (19.3 cm at the 95th percentile): the toolkit's graph
  keeps `'RAY'`.

**What the casts cost**, measured on 2026-12-30 on the same desktop (a minified build, the median of
three runs of 300 frames): 100 Ækasha mannequins on the toolkit's graph, each on a
[character](hub:features/characters) walking circles on flat ground, against the same graph with
its `FOOT_IK` and `LIMB_CLAMP` on `floor: 'RAY'`. A foot casts three rays, six while its landing is
predicted:

| Physics runs       | Animation a character, casts | With the floor ray | Whole CPU frame, casts | With the floor ray |
| ------------------ | ---------------------------: | -----------------: | ---------------------: | -----------------: |
| On a worker        |                      26.3 µs |            24.1 µs |                5.27 ms |            4.72 ms |
| On the main thread |                      30.0 µs |            21.5 µs |                5.08 ms |            4.25 ms |

- **On a worker** (the default) a character's feet add about 2 µs to its animation: the rays are
  written into the frame's one request, and the worker casts them. The whole frame took 0.5 ms
  more for the 100.
- **On the main thread** they're cast in the animation, about 8.5 µs a character, and Rapier's
  answer to each ray is an object of its own: about 3.7 KB allocated a character a frame (375 KB a
  frame for the 100, against 3 KB with the floor ray), and 7 garbage collections over the 300
  frames against 3 ([an open issue](hub:issues/main-thread-foot-casts-allocate-in-rapier)). With
  many characters and physics on the main thread, a graph on `'RAY'` for those far from the camera
  saves both.
- A `LIMB_CLAMP` casts only in its `states` (none in this walk), a ray an end.

::: dev-only Measuring it yourself
`npx tsx devTools/bench/animationBench.ts --paths characters --counts 100 --models aekasha --worker
main,worker --feet casts,ray --build`: `--feet ray` runs a copy of the toolkit graph with both
modifiers on `'RAY'`. The allocations need the dev server (no `--build`): its heap profile names
Rapier's `castRayAndGetNormal` and the finalizer registry.
:::

### Animation LOD

Off by default: every animated instance is evaluated every frame. Turn it on for every instance
with the engine's preset in your config:

```ts title="src/CONFIG.ts"
import type { AppConfig } from 'aekasha';
import { ANIMATION_LOD_PRESET } from 'aekasha/animation';

const config: AppConfig = {
  // …
  animation: { lod: ANIMATION_LOD_PRESET },
};

export default config;
```

Each instance then gets a **screen size** every frame: its bounding sphere's diameter over the
view's height, from the main camera (as the [LOD system](hub:features/lod) measures, without
needing `lod()`). A **level** by screen size says how often it's evaluated:

- **Every frame** from 0.25 (a human about 10 m away at a 60° field of view).
- **Every 2nd frame** down to 0.08 (about 30 m).
- **Every 4th frame** beyond, where it also stops posing its fingers, twist bones and face: they
  hold their last pose and follow their parents.
- **Off screen, every 4th frame**, without a pose: its graph still runs (its Facts, transitions,
  actions, notifies and events), so a sound or your code hears what it would on screen, at most 3
  frames late. On screen means in the camera's view, or drawn in any pass the frame before (its
  shadow counts).

Between its frames an instance holds its pose. The model still moves with its body, since its
bones are placed relative to it, and the time it missed is added at its next frame, so it doesn't
fall behind and each notify comes once. A [spring](#secondary-motion) steps through the time it
missed (at most 0.25 s at once), so a chain posed every 4th frame swings as it would every frame;
after an off-screen stretch it starts again at rest on the pose. The instances are staggered, so each frame poses about half
of those at every 2nd frame and a quarter of those at every 4th. A character coming into view, or spawned, is posed on its first frame whatever
its rate: you never see a stale pose. The levels have a hysteresis (0.1), so a character on a
threshold doesn't flicker between rates.

**Per instance:** [`setAnimationLod`](api:setAnimationLod) gives one instance its own def, `'NONE'`
for every frame whatever the app's (the player's character, the one the camera follows), or `null`
for the app's again:

```ts
import { setAnimationLod } from 'aekasha/animation';

// The player is always at full rate
setAnimationLod(playerVisualId, 'NONE');
```

A [character asset](hub:features/characters#characters-in-json) names one in its `animation`:
`"lod": "NONE"`, or a def of its own.

**A def of your own** ([`AnimationLodDef`](api:AnimationLodDef)): its `levels`, each a
`screenSize` it starts at (strictly descending, the last one's not read), a `rate` and an optional
`drop`, then `offScreen.rate` (default 1) and `hysteresis` (default 0.1):

```ts
import type { AnimationLodDef } from 'aekasha/animation';

const crowdLod: AnimationLodDef = {
  levels: [
    { screenSize: 0.2, rate: 1 },
    // From about 20 m at 60°: every 2nd frame, the fingers held
    {
      screenSize: 0.12,
      rate: 2,
      drop: [{ role: 'LEFT_THUMB_1' }, { role: 'RIGHT_THUMB_1' } /* … */],
    },
    { screenSize: 0, rate: 6 },
  ],
  offScreen: { rate: 8 },
};
```

A `drop` entry is written as a [Bone mask](#layers-and-bone-masks)'s: a `role` or a `bone`, with
`children` (default true) and `weight` 0 to keep what an earlier entry dropped, so
`[{ role: 'HEAD' }, { role: 'HEAD', children: false, weight: 0 }]` drops the face and keeps the
head. A role the rig doesn't have drops nothing, so one def serves rigs with and without twist
bones. Bones a pose modifier moves (the legs under foot IK, the spine under the aim) are never
dropped. A clip player's instance ignores `drop`: it's only for an animation graph's instance.

What it saved, measured on the M2 as above but in a crowd: 10 characters 3-8 m in front of a
third-person camera, the rest within 60 m around it, behind it too. The time is the animation and
its skin matrices, a frame:

| In the crowd                            |  No LOD | The preset | Evaluated a frame |
| --------------------------------------- | ------: | ---------: | ----------------: |
| 100 65-bone mannequins                  | 2.73 ms |    0.78 ms |         35 of 100 |
| 100 164-bone humans                     | 3.18 ms |    1.09 ms |         32 of 100 |
| 100 65-bone mannequins, the sun casting | 3.04 ms |    1.49 ms |         37 of 100 |
| 200 65-bone mannequins                  | 5.55 ms |    2.02 ms |                   |

With the sun casting more characters are on screen, since their shadows are. Opting in costs about
0.1 µs an instance a frame. The GPU frame doesn't change: a held pose is still drawn and skinned.

To see it, the app's `animationShowcase` scene has a crowd row (key `c` in debug mode, or
`?animationShowcaseView=crowd`): sixty Ækasha and UAL mannequins and MPFB humans on the locomotion
graph round a third-person camera, each with the preset through `setAnimationLod` and tinted by how
often it's posed (cream every frame, blue every 2nd, orange every 4th, purple advanced off screen,
at the view's edge), the MPFB humans switching to their
[distant mesh level](#a-distant-mesh-level) as they shrink. The rest of the scene is posed every
frame.

::: note Where the preset stops posing bones
Dropping the fingers nearer, at the every-2nd-frame level (from about 10 m), saves about a sixth of a
posed character's time, but a hand held through a change (a pistol drawn while far: an open hand
against the grip) was up to 10-12 px off in a 1080p view, and snapped by as much when the character
came near. At the last level it's at most 3 px. A game with a dense crowd at middle distance can
drop nearer in its own def, at that cost.
:::

::: tip Evaluate it in a worker?
Not yet. Evaluating 200 characters of the crowd in a worker took about 1.8 ms more off the main
thread after the LOD, at the cost of a frame of latency on every pose, and events told back a frame
late. It pays for a crowd much denser near the camera than this one.
:::

### A distant mesh level

A skinned model can bring its own lower-detail mesh: in its GLB, a skinned mesh named
`<mesh>__lod1` on the same skeleton (the same joints in the same order) is level 1 of the mesh
named `<mesh>` ([from Blender](hub:techniques/asset-optimization#skins-and-animations)). The
spawn makes it hidden, on the same bones. A [LOD](hub:features/lod) on the instance's root shows
it in the base meshes' place, at once (skinned meshes don't cross-fade): the spawn's `lod`, or
[`setMeshLod`](api:setMeshLod) on its `animationEntityId`.

```ts
import { spawnImportedAsset } from 'aekasha';

const { animationEntityId } = await spawnImportedAsset('mpfbHuman', {
  // Level 1 beyond about 12 m at 60°, casting no shadow
  lod: { levels: [{ screenSize: 0.2 }, { screenSize: 0, castShadow: false }] },
});
```

A level's `castShadow` goes on the meshes it shows. The level mesh draws in its own material from
the file (the human's is an atlas of the base's textures); a spawn's `material` replaces every
mesh's, so give the level's its own in `meshProps`, by its geometry id
(`'<import id>/<mesh>__lod1': { mat: 'myAtlas' }`). Below `cullScreenSize` the instance is
hidden, and its graph isn't evaluated either. A base of several meshes (the
164-bone human's seven) gives way to one level mesh. Its animation doesn't change: the level is
drawn, not evaluated.

With the human's level shown (6k triangles and one atlas, against the base's 32k and seven
materials), 100 of them cost the render's submit 1.63 ms instead of 6.15 and the GPU 2.40 instead
of 5.90; with the sun casting, 2.73 ms instead of 13.32 and 7.14 instead of 13.09 (the table above's
setup). There's no JSON route yet: a character asset's visual and a scene's spawn don't take a
`lod`.

### On a fast desktop

Measured on 2026-12-10 on a desktop (WebGPU in Chrome on an AMD RDNA 3 GPU, the debug build, 100
copies of a 65-bone mannequin, the median of three runs of 300 frames), the clip player's time a
character a frame, its bones' matrices included, against three.js' mixer:

| Clips a character      | Engine | three.js' `AnimationMixer` |
| ---------------------- | -----: | -------------------------: |
| 1                      | 7.0 µs |                    12.4 µs |
| 2-3 (a blend)          | 8.5 µs |                    24.0 µs |
| 3-6 (blends and layer) | 9.8 µs |                    31.0 µs |

The mixer allocated 833 KB a frame for those 100 (20 ms of garbage collection a second); the
engine's pose matches the mixer's within 0.06 mm. Its bones skip three.js' scene graph traversal,
so the whole CPU frame grew by 0.12 ms over the same 100 copies standing still, against the mixer's
2.42 ms. An instance with nothing playing, or paused, costs nothing.

The same workloads on an animation graph, its Facts set every frame, in a later run of the same
bench and setup (the clip player's column is that run's):

| Workload                                                                    | Clip player |   Graph |
| --------------------------------------------------------------------------- | ----------: | ------: |
| One clip                                                                    |      6.7 µs |  6.9 µs |
| A 2D blend space of 9 clips                                                 |     12.5 µs |  9.0 µs |
| Two 2D blend spaces with a crossfade between them, and a masked upper layer |     10.3 µs | 14.4 µs |

The M2 took about 1.4-1.5 times as long on the last two. A graph hidden (its model or a parent not
`visible`) isn't evaluated, and when it's shown again it settles straight into the AnimStates its
Facts call for. A layer at weight 0 costs only its rows and expressions.

::: dev-only Measuring it yourself
The bench is `devTools/bench/animationBench.ts` on the debug scene `animationBench`: `--paths
toolkit` (the locomotion graph, `--models aekasha,ual,mpfb`), `characters` (on bodies, `--worker
main,worker`), `--spread grid|crowd`, `--shadow`, `--lod none,preset,custom` with `--lod-def
<json>`, `--mesh-levels 0,1`, `--profile` (the split, on the dev server) and `--build` (a minified
build: the record). `?animBenchView=true` on the scene dollies through the crowd with each
character tinted by its rate. The M2 runs a light page on lower clocks, so compare at 100
characters or more, the same case back to back, and GPU figures at the same CPU frame
(`--pad-ms`).
:::

## Debugging

The tools below, in full. When something looks wrong (the feet slide, a pose pops, the mesh leaves
its capsule, a model stands in its rest pose), [Debug animation](hub:techniques/animation-debugging)
starts from the question and leads to the tool, the cause and the fix.

- **The Animation tab** in the debug drawer lists the scene's animated instances, each with its
  bones (or nodes), the clips playing and their weights (or, on a graph, each layer's AnimStates
  and their weights: "graph · base walk 0.80, run 0.20", a layer fading in "upper ×0.40 aim 1.00",
  one at 0 "upper off"), `SIM` for a prop with bodies; a row's toggle draws its skeleton over it
  (joints, the other animated nodes, each one's axes, and the rig's sockets with theirs).
  "Skeletons" shows them all, "On top" draws them through the model, "Axis ticks" sets the axes'
  length. The skeletons need [lines](hub:features/lines).
- **An instance's window:** a row's click opens it (a character's opens its edit window, whose
  "Open character state window" has the same section). Its **Animation** section shows, live or
  frozen with the window:

  - Playback: paused, slowed (0.1-1×), stepped a frame at a time, and the skeleton.
  - **LOD**, with an [animation LOD](#animation-lod): its level, rate, whether it's on screen and
    its screen size, whose def it is, and how many bones its level holds ("level 2 of 3 · every
    4th frame · on screen · size 0.061 (the app's) · 30 bones held"); its Status says how it's
    evaluated ("posed every 2nd frame", "advanced off screen every 4th frame"), and the tab's row
    too ("LOD 1, 1/2", "off screen, 1/4").
  - On a graph, per layer: its weight as applied, the AnimState (a Phrase's part after it, its
    action, how far it's turned: "hitChest · action hit · turned 90.0° left") with its time and
    phase, the transition in progress, the inertialization or frozen pose fading, bars of the AnimStates'
    and the clips' weights, the sync group's position and last marker, the last row fired, and
    **Force**: an AnimState entered at once, held there while **Hold** is on.
  - **Drift**, for a graph that parts the visual from the body: the yaw against the body and its
    mode ("22.5° right · HOLD"), the tilt's mode, angle and weight, the lean ("· lean 3.0°"),
    and the height
    ("height -40.0 cm GROUND").
  - **Pose modifiers**, a row each: its weight and what it did in the last frame. A `STRIDE_WARP`'s
    stride and the pelvis' drop, an `ORIENTATION_WARP`'s turn with the move's and the clips'
    angles, a `FOOT_LOCK`'s feet ("L held 0.80 · 3.2 cm · R free 0.20": the planted share, how
    far a held foot's pose has pulled from its lock, the weight blending back), a `FOOT_IK`'s feet
    ("L +3.2 cm 25.0° · R -1.0 cm": the lift and the tilt) and the pelvis' drop, or "no floor". A
    `LIMB_CLAMP`'s lifts ("L hand +4.2 cm · head +1.0 cm": the ends it lifted), "every end over its
    margin" or "no floor"; outside its `states` it reads "skipped (weight 0)". An
    `AIM_YAW`'s turn and the aim it follows ("chest 57.3° left (aim 57.3° left)"), "clamped" past
    its `maxAngle`. An `AIM_IK`'s barrel before it, the turn and what's left ("weight 1.00 · barrel
    3.4° off (2.9° left, 1.8° up) · turned 3.4° · misses 0.0°", ", at the max" past its
    `maxCorrection`), or at weight 0 why: its target or barrel unset, its layer out, or its barrel
    not on a bone its spine turns (a holster). A `LOOK_AT`'s ease, the target's angle off the
    visual's forward and what the head and the eyes miss ("weight 0.80 · ease 0.80 · target 45.0°
    off forward · head misses 2.0° · eyes 0.0°", ", held at the edge" with `'HOLD'`), "let go:
    target 150.0° off forward, past 100.0°" or "its target lookAt is unset". A `TWO_BONE_IK`'s or
    `CHAIN_IK`'s weight, its miss and the iterations its solve took ("weight 1.00 · miss 0.1 cm · 7
    iterations"), or "its target grip is unset". A `SPRING_CHAIN`'s steps this frame, how far its
    tip is from the clip's and the points on its colliders ("weight 1.00 · 6 steps · tip 12.3 cm
    off the pose · 1 point on colliders"), or "started afresh on the pose" the frame it starts
    again. A `JIGGLE`'s steps and how far it's off the clip's ("weight 1.00 · 6 steps · 12.3° and
    1.2 cm off the pose", the centimetres with a `maxOffset`). A `HAND_IK`'s weight, its share of its AnimStates
    and curve, how far the clip's hand was from the target and what the solve missed ("weight 0.80
    · share 0.80 · gap 12.3 cm · miss 0.0 cm"), or at weight 0 why: its target unset, its layer out,
    "out of its AnimStates", "its curve grip is at 0", or "off: its tip names the socket …" the rig
    hasn't. On a wall, where the wall is ("on the wall (0.62 of the arm)", "the wall out of reach
    (0.95 of the arm)", "too near the wall (0.20 of the arm)", "no wall within reach", "not cast (no
    physics body)"). A modifier with a `weightBlendTime` shows its weight as eased.
    **Draw**, under each row, draws the modifier in the scene, through the model: an IK chain's
    bones to its tip, its target (a cross, with its axes for a `matchRotation`), the miss from the
    tip to the target and each joint's limit; a two-bone limb's pole; a `FOOT_LOCK`'s holds; a
    `FOOT_IK`'s floor under each foot (a square on the plane, with casts each foot's own, its
    support a cross and a predicted landing another) and the gap to it; a `LIMB_CLAMP`'s ends, each
    one's floor and support, and its lift down to where the pose had it; the warps' and the aim's
    angles; an `AIM_IK`'s spine and, from the muzzle, the barrel before its turn and after it, to
    the point, and the miss; a `LOOK_AT`'s chain to the head, its `maxAngle` cone, the head's look,
    the direction it eases toward, the target and the miss, and each eye's look as far as the
    target; a `HAND_IK`'s arm and pole, its target (with the frame the tip takes there), its tip
    now and where the clip had it, and on a wall its three rays to their hits and the wall's plane
    at the shoulder (in the feet's colour while the hand is on it); a `SPRING_CHAIN`'s chain as
    shown to its tip, the clip's beside it, a cross at each simulated point, its colliders at
    their radius + the chain's, and its tip's offset from the clip's; a `JIGGLE`'s bone as shown and
    the clip's, a cross at its two points, its `maxAngle` cone and its `maxOffset` sphere. It needs
    [lines](hub:features/lines).
  - **IK targets**, for a graph that declares some: each one's source and where it was last read
    ("world at (0.41, 0.06, 0.62)", "entity crate at (…)", "bone hand_l of hero at (…) · offset",
    "unset").
  - **Actions**, for a graph that has some: the requests waiting, any action asked for from a menu
    with a wait, and the last 8 action events.
  - **Attached:** the entities on its bones, each with its socket and bone, and with a
    [jiggle](#a-swinging-item) how far it's swung ("lantern → carryR (hand_r) · swung 12.3°").
  - The Facts and Vars, and the instance's last 8 notifies (recorded from its `animation.notify`
    events, so a frozen window keeps its moment's).
  - Without a graph, the clips playing.

  The controls stay on the instance when the window closes (the tab's row says "×0.25", "held");
  **Reset the controls** puts them back.

  Its **Animation editor** section opens the instance in the [animation editor](#the-animation-editor):
  a copy of it, paused in this moment's pose (a frozen window's own moment).

- **The Transition table** ("Transition table…" in the section): a layer's rows as a table, the
  Phrases' generated rows after the table's own, the rows the current AnimState tries in full
  with whether each holds now (or what it waits for), the others dimmed, the last row fired
  marked. The animation editor's is the same table, editable (see
  [The Transition table](#the-transition-table)).
- **The draw from your code:** [`setPoseModifierDebugDraw`](api:setPoseModifierDebugDraw)`(entityId,
isDrawn, { modifier? })`, on `aekasha/debug`, turns the same drawing on or off, every modifier of
  the instance's graph or one by its index: a debug key of your game's. The Draw toggles show it
  and turn it off too. It does nothing outside debug mode, and a production build has none of it.

  ```ts
  import { setPoseModifierDebugDraw } from 'aekasha/debug';

  let isDrawn = false;
  actions.onPressed('draw', () => {
    isDrawn = !isDrawn;
    setPoseModifierDebugDraw(arm, isDrawn);
  });
  ```

- **The profiler** (`F8`, see [Profiler and GPU memory](hub:features/debug-suite#profiler-and-gpu-memory)):
  the Overview's Animation row ("12 posed · 30 held · 8 advanced · 3 idle of 53 · 0.21 ms": with
  an [animation LOD](#animation-lod), the instances holding their pose and those advanced off
  screen), and the Objects tab's skinned meshes with their skeletons and bones in view.

## Key APIs

- [`animation`](api:animation) and [`spawnImportedAsset`](api:spawnImportedAsset)'s
  `animationEntityId`.
- [`playClip`](api:playClip) with [`PlayClipOptions`](api:PlayClipOptions) and
  [`AnimationLoop`](api:AnimationLoop), [`crossFadeTo`](api:crossFadeTo) with
  [`CrossFadeOptions`](api:CrossFadeOptions), [`stopClip`](api:stopClip) with
  [`StopClipOptions`](api:StopClipOptions),
  [`setClipWeight`](api:setClipWeight), [`setClipTime`](api:setClipTime) /
  [`getClipTime`](api:getClipTime), [`pauseAnimation`](api:pauseAnimation) /
  [`resumeAnimation`](api:resumeAnimation) / [`isAnimationPaused`](api:isAnimationPaused).
- [`onAnimationClipEvent`](api:onAnimationClipEvent) with
  [`AnimationClipEvent`](api:AnimationClipEvent),
  [`registerClipNotifies`](api:registerClipNotifies) with [`ClipNotify`](api:ClipNotify) /
  [`unregisterClipNotifies`](api:unregisterClipNotifies),
  [`onAnimationNotify`](api:onAnimationNotify) with
  [`AnimationNotifyEvent`](api:AnimationNotifyEvent), and
  [`getAnimationNotifyId`](api:getAnimationNotifyId); the channels on [Events](hub:features/events).
- The animation graph on an instance: [`setAnimationGraphAsync`](api:setAnimationGraphAsync) with
  [`SetAnimationGraphOptions`](api:SetAnimationGraphOptions),
  [`clearAnimationGraph`](api:clearAnimationGraph), [`setAnimationFact`](api:setAnimationFact),
  [`getAnimState`](api:getAnimState), [`getAnimStatePart`](api:getAnimStatePart),
  [`getAnimYawDrift`](api:getAnimYawDrift), [`getAnimTilt`](api:getAnimTilt),
  [`getAnimFootLock`](api:getAnimFootLock),
  [`getAnimSpringOffset`](api:getAnimSpringOffset), [`getSceneAnimGraph`](api:getSceneAnimGraph);
  [`getAimAngles`](api:getAimAngles) with [`AimAngles`](api:AimAngles) and
  [`GetAimAnglesOptions`](api:GetAimAnglesOptions); [`setAnimationMount`](api:setAnimationMount)
  with [`AnimationMount`](api:AnimationMount).
- The graph's definition: [`defineAnimGraph`](api:defineAnimGraph) with
  [`AnimGraphDef`](api:AnimGraphDef) and [`CheckedAnimLayers`](api:CheckedAnimLayers); the Facts
  and Vars [`AnimFactDef`](api:AnimFactDef) and [`AnimVarDef`](api:AnimVarDef);
  [`AnimLayerDef`](api:AnimLayerDef) with [`BoneMaskDef`](api:BoneMaskDef) and
  [`BoneMaskEntry`](api:BoneMaskEntry); [`AnimStateDef`](api:AnimStateDef) and what it plays,
  [`AnimMotionDef`](api:AnimMotionDef) and [`AnimClipMotionDef`](api:AnimClipMotionDef) (the blend
  spaces' [`AnimBlend1DPoint`](api:AnimBlend1DPoint) and
  [`AnimBlend2DPoint`](api:AnimBlend2DPoint)); [`AnimPhraseDef`](api:AnimPhraseDef) with
  [`AnimPhraseStartDef`](api:AnimPhraseStartDef) and [`AnimPhraseStopDef`](api:AnimPhraseStopDef);
  [`AnimTransitionDef`](api:AnimTransitionDef) with [`AnimTransitionKind`](api:AnimTransitionKind);
  [`AnimSyncGroupDef`](api:AnimSyncGroupDef); the matches
  [`AnimSpeedMatchDef`](api:AnimSpeedMatchDef),
  [`AnimDistanceMatchDef`](api:AnimDistanceMatchDef) with
  [`AnimDistanceMatchKind`](api:AnimDistanceMatchKind), and
  [`AnimPhaseMatchDef`](api:AnimPhaseMatchDef); the visual against the body
  [`AnimYawMode`](api:AnimYawMode), [`AnimTiltMode`](api:AnimTiltMode),
  [`AnimHeightMode`](api:AnimHeightMode) and [`AnimDriftDef`](api:AnimDriftDef) with
  [`AnimLeanDef`](api:AnimLeanDef); the pose
  modifiers [`AnimModifierDef`](api:AnimModifierDef) by [`AnimModifierType`](api:AnimModifierType)
  (`STRIDE_WARP` [`AnimStrideWarpDef`](api:AnimStrideWarpDef), `ORIENTATION_WARP`
  [`AnimOrientationWarpDef`](api:AnimOrientationWarpDef), `AIM_YAW`
  [`AnimAimYawDef`](api:AnimAimYawDef), `FOOT_LOCK` [`AnimFootLockDef`](api:AnimFootLockDef),
  `FOOT_IK` [`AnimFootIkDef`](api:AnimFootIkDef), `TWO_BONE_IK`
  [`AnimTwoBoneIkDef`](api:AnimTwoBoneIkDef) with [`AnimTwoBonePoleDef`](api:AnimTwoBonePoleDef),
  `CHAIN_IK` [`AnimChainIkDef`](api:AnimChainIkDef), `LIMB_CLAMP`
  [`AnimLimbClampDef`](api:AnimLimbClampDef) with [`AnimLimbClampBone`](api:AnimLimbClampBone),
  `LOOK_AT` [`AnimLookAtDef`](api:AnimLookAtDef), `AIM_IK` [`AnimAimIkDef`](api:AnimAimIkDef),
  `HAND_IK` [`AnimHandIkDef`](api:AnimHandIkDef) with [`AnimHandWallDef`](api:AnimHandWallDef),
  `SPRING_CHAIN` [`AnimSpringChainDef`](api:AnimSpringChainDef) with
  [`AnimSpringColliderDef`](api:AnimSpringColliderDef), `JIGGLE`
  [`AnimJiggleDef`](api:AnimJiggleDef));
  the IK targets
  [`AnimTargetDef`](api:AnimTargetDef).
- IK targets on an instance: [`setAnimationTarget`](api:setAnimationTarget) with
  [`AnimationTarget`](api:AnimationTarget) ([`AnimationWorldTarget`](api:AnimationWorldTarget),
  [`AnimationEntityTarget`](api:AnimationEntityTarget),
  [`AnimationBoneTarget`](api:AnimationBoneTarget)) and
  [`getAnimationTarget`](api:getAnimationTarget) with
  [`AnimationTargetPoint`](api:AnimationTargetPoint); a rig JSON's `limits`,
  [`RigJointLimitDef`](api:RigJointLimitDef), over
  [`HUMANOID_JOINT_LIMITS`](api:HUMANOID_JOINT_LIMITS); on `aekasha/debug`,
  [`setPoseModifierDebugDraw`](api:setPoseModifierDebugDraw) with
  [`PoseModifierDebugDrawOptions`](api:PoseModifierDebugDrawOptions).
- Clip sets and rigs: [`defineClipSet`](api:defineClipSet) with [`ClipSetDef`](api:ClipSetDef),
  its slots [`ClipSlotDef`](api:ClipSlotDef) (a [`ClipDef`](api:ClipDef) or
  [`ClipVariantDef`](api:ClipVariantDef)s), a clip's [`ClipMarker`](api:ClipMarker)s,
  [`ClipContact`](api:ClipContact)s and [`ClipIkCurve`](api:ClipIkCurve)s; [`setAnimationClipSet`](api:setAnimationClipSet) with
  [`SetAnimationClipSetOptions`](api:SetAnimationClipSetOptions); [`BONE_ROLES`](api:BONE_ROLES)
  with [`BoneRole`](api:BoneRole) and [`BoneRoleMap`](api:BoneRoleMap), a rig JSON's `roles`.
- Performance: [`setAnimationLod`](api:setAnimationLod), [`ANIMATION_LOD_PRESET`](api:ANIMATION_LOD_PRESET),
  [`AnimationLodDef`](api:AnimationLodDef), [`AnimationLodLevel`](api:AnimationLodLevel) and
  [`AnimationLodDropEntry`](api:AnimationLodDropEntry); `AppConfig`'s `animation.lod`; a distant
  mesh level through [`SpawnImportedParams`](api:SpawnImportedParams)' `lod` or
  [`setMeshLod`](api:setMeshLod) on the instance's root.
- Actions: [`requestAnimationAction`](api:requestAnimationAction) with
  [`RequestAnimationActionOptions`](api:RequestAnimationActionOptions), and
  [`AnimationActionEvent`](api:AnimationActionEvent) on the channel `animation.action`.
- [`attachToBone`](api:attachToBone) with [`AttachToBoneOptions`](api:AttachToBoneOptions),
  [`BoneSocketOffset`](api:BoneSocketOffset) and [`BoneSocketJiggle`](api:BoneSocketJiggle), [`detachFromBone`](api:detachFromBone), and
  [`RigSocketDef`](api:RigSocketDef), a rig JSON's socket; [`BoneSocketData`](api:BoneSocketData),
  an attached entity's `BONE_SOCKET` component;
  [`getBoneIndex`](api:getBoneIndex) and [`getBoneWorldMatrix`](api:getBoneWorldMatrix);
  [`AnimationData`](api:AnimationData) and [`AnimationRig`](api:AnimationRig), the instance as
  the `ANIMATION` component holds it.

## Read more

- The API reference: [`aekasha/animation`](hub:documentation/aekasha/animation).
- The clips in the asset pipeline:
  [Skins and animations](hub:techniques/asset-optimization#skins-and-animations).
- The Techniques section's [Animation guides](hub:techniques#animation), in order:
  [Rig and animate a character in Blender](hub:techniques/animation-blender-rigging),
  [Import clips and retarget a library](hub:techniques/animation-importing-clips),
  [Build a locomotion graph](hub:techniques/animation-locomotion-graph),
  [Add a weapon stance to the upper body](hub:techniques/animation-upper-body) and
  [Debug animation](hub:techniques/animation-debugging).
- [Characters](hub:features/characters): the body the graph plays on.

::: claude-md
:::
