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
({{sbp:app.chunk:assets/AnimGraphSeam.js}}, with the first scene that calls it or the animation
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

What isn't there yet: a weight per bone (the upper body from one clip, the legs from another),
additive clips, root motion and smooth transitions without both poses evaluated. They come with
the animation graph.

## In place

A character's clips keep it where its entity is: the top bones' movement on the ground plane is
left out, and their height and rotation play (a jump still rises, a crouch still drops). Move the
character with its controller or its transform. This is the default for a model with skins,
`inPlace: false` plays the clip's travel as it is. A model without skins (a prop) plays its
travel by default: a chest hopping as it rattles is its clip.

## Clip events and notifies

```ts
import {
  crossFadeTo,
  onAnimationClipEvent,
  onAnimationNotify,
  registerClipNotifies,
} from 'aekasha/animation';

// A chain of one-shot clips: each one's end starts the next
const offEvents = onAnimationClipEvent(({ type, entityId, clip }) => {
  if (type === 'END' && clip === 'Jump_Land') crossFadeTo(entityId, 'Idle_Loop', { duration: 0.2 });
});

// Footsteps: a name at a time of a clip, for every instance playing it
registerClipNotifies({ importId: 'ualHumanoid', name: 'Walk_Fwd_Loop' }, [
  { name: 'footLeft', time: 0.1, minWeight: 0.5 },
  { name: 'footRight', time: 0.63, minWeight: 0.5 },
]);
const offNotifies = onAnimationNotify(({ notify, entityId }) => playFootstep(entityId, notify));
```

- [`onAnimationClipEvent`](api:onAnimationClipEvent) tells `LOOP` each time a looping clip wraps
  or a ping-pong one turns (once a frame at most) and `END` once when a `ONCE` clip stops.
- [`registerClipNotifies`](api:registerClipNotifies) gives a clip named times (replacing any it
  had); [`onAnimationNotify`](api:onAnimationNotify) tells each one the clip's time passes, in
  the direction it plays, through a loop's wrap and a ping-pong's turn. A seek passes none.
  `minWeight` keeps a clip that's fading out, or a small part of a blend, from stepping twice.
- Both are told after every instance of the frame is posed, so a listener may play, stop or seek
  clips. The event object is reused: copy what you keep. Both return their remover.
- They're the presentation's: sounds, decals, particles. Code that acts in the simulation counts
  physics steps instead (see [Animated props](#animated-props)).

## Bones: sockets and attachments

```ts
import { getBoneIndex, getBoneWorldMatrix } from 'aekasha/animation';

const hand = getBoneIndex(hero, 'hand_r'); // once: -1 when the rig has no such bone
// In APP_RENDER_SYNC, after the animation (the camera rigs' order or later):
if (getBoneWorldMatrix(hero, hand, handMatrix)) sword.matrix.copy(handMatrix);
```

- [`getBoneWorldMatrix`](api:getBoneWorldMatrix) gives a bone's (or a prop's node's) world matrix
  for this frame's pose, by index or by name.
- The bones aren't in the scene graph and three.js doesn't update them: the engine writes their
  matrices straight from the pose, relative to the instance's root, so moving the entity moves the
  skin without a bone being written. A bone's own `matrixWorld`, and three's `getWorldPosition()`
  on it, are in the root's space, not the world's: use `getBoneWorldMatrix`.
- A rigid mesh parented to a joint in the file (a sword in a hand, a helmet) follows its joint on
  its own.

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
  parts are never merged either.
- **Morph targets** a clip weighs (a creature's pulse, a face's shapes) play with the bones, on
  skinned meshes and on a prop's meshes alike.

## What it costs

Measured on 2026-12-10 (100 copies of a 65-bone mannequin, WebGPU in Chrome on an AMD RDNA 3 GPU,
the debug build, a figure the median of three runs of 300 frames), the time a character a frame,
its bones' matrices included:

| Clips a character      | Engine | three.js' `AnimationMixer` |
| ---------------------- | -----: | -------------------------: |
| 1                      | 7.0 µs |                    12.4 µs |
| 2-3 (a blend)          | 8.5 µs |                    24.0 µs |
| 3-6 (blends and layer) | 9.8 µs |                    31.0 µs |

The engine's evaluator allocates nothing a frame, where the mixer allocated 833 KB a frame for
those 100 (20 ms of garbage collection a second). Its pose matches the mixer's within 0.06 mm.
Its bones skip three.js' scene graph traversal too, so the whole CPU frame grew by 0.12 ms over
the same 100 copies standing still, against the mixer's 2.42 ms. An instance with nothing playing,
or paused, costs nothing.

## Debugging

- **The Animation tab** in the debug drawer lists the scene's animated instances, each with its
  bones (or nodes), the clips playing and their weights, `SIM` for a prop with bodies; a row's
  toggle draws its skeleton over it (joints, the other animated nodes and each one's axes).
  "Skeletons" shows them all, "On top" draws them through the model, "Axis ticks" sets the axes'
  length. It needs [lines](hub:features/lines).
- **The profiler** (`F8`, see [Profiler and GPU memory](hub:features/debug-suite#profiler-and-gpu-memory)):
  the Overview's Animation row ("12 posed · 3 idle of 15 · 0.21 ms"), and the Objects tab's
  skinned meshes with their skeletons and bones in view.

## Key APIs

- [`animation`](api:animation) and [`spawnImportedAsset`](api:spawnImportedAsset)'s
  `animationEntityId`.
- [`playClip`](api:playClip) with [`PlayClipOptions`](api:PlayClipOptions),
  [`crossFadeTo`](api:crossFadeTo), [`stopClip`](api:stopClip),
  [`setClipWeight`](api:setClipWeight), [`setClipTime`](api:setClipTime) /
  [`getClipTime`](api:getClipTime), [`pauseAnimation`](api:pauseAnimation) /
  [`resumeAnimation`](api:resumeAnimation) / [`isAnimationPaused`](api:isAnimationPaused).
- [`onAnimationClipEvent`](api:onAnimationClipEvent),
  [`registerClipNotifies`](api:registerClipNotifies) /
  [`unregisterClipNotifies`](api:unregisterClipNotifies) and
  [`onAnimationNotify`](api:onAnimationNotify).
- [`getBoneIndex`](api:getBoneIndex) and [`getBoneWorldMatrix`](api:getBoneWorldMatrix);
  [`AnimationData`](api:AnimationData) and [`AnimationRig`](api:AnimationRig), the instance as
  the `ANIMATION` component holds it.

## Read more

- The API reference: [`aekasha/animation`](hub:documentation/aekasha/animation).
- The clips in the asset pipeline:
  [Skins and animations](hub:techniques/asset-optimization#skins-and-animations).

::: claude-md
:::
