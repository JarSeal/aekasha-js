Status: implemented (an epic: p379, p381-p389; closed 2026-12-26)
Category: Animation, Characters
Blocks: _DONE_p379_engine-events.md, _DONE_p381_animation-test-assets-and-rig-standard.md, _DONE_p382_skinned-import-and-pose-evaluator.md, _DONE_p383_animation-editor-view.md, _DONE_p384_animation-graph.md, _DONE_p385_humanoid-locomotion-set.md, _DONE_p386_upper-body-overlays.md, _DONE_p387_animation-graph-editing.md, _DONE_p388_animation-lod-and-performance.md, p389_animation-showcase-and-handbook.md
Related: `src/_engine/features/character/CLAUDE.md` (the actor, controller and brain contracts, the locomotion state, the Character state window), p420_npc-simulation-tiers.md (The gameplay contracts: C6, which this epic decides; animation cost per tier), p421_kinematic-character-controller.md (reports the same locomotion state and facts, D7), p424_ai-brains-and-navigation.md (behaviour trees belong there, not here), p510_headless-simulation-runtime.md (The multiplayer path: root motion and a server without three, D8), `src/_engine/kernel/assets/` (the glTF import in the assets worker), `devTools/assetPipeline/CLAUDE.md` (what the encoder does to a skinned GLB), `src/_engine/debug/editors/CLAUDE.md` and `src/_engine/kernel/render/CLAUDE.md`'s Views (the material editor, the model for p383's view), `src/_engine/ui/CLAUDE.md` (the kit p383 and p387 add components to), `.claude/skills/blender-assets/SKILL.md` (the Blender side of p381), `docs/issues/i140_three-animation-classes-in-builds-without-models.md`, the IK epic prompt in `docs/templates/todo-plan-prompts.txt` (p400: IK, foot placement, look-at, ragdoll)

# Animation — Epic

Skeletal animation as a core feature: rigged models imported with their skeletons and clips, a
layered animation graph that picks and blends poses from what the game knows, a responsive
locomotion set for the characters' locomotion states, upper-body actions over any lower-body
locomotion, the animation shown in the Character state window, and an animation editor view to
preview, scrub and later edit it all. Plus the test models to build it on, and the docs that make
it easy to use.

**Renamed** (2026-12-07): the request was "Animation importing and usage with edit view"
(`p380_animation-importing-and-usage-with-edit-view.md`). Importing and the editor view are two of
its nine parts, so the epic is named for the whole (as `p301_terrain-texturing-epic.md` was).

**Replaces p422** (`p422_animation-state-graph-and-ik.md`, a stub, removed 2026-12-07). Its open
questions went here (root motion D8, authoring D5 and p384, cost per tier p388, retargeting and the
first rig p381, the skinned crouch p385, the tutorials p389), and its IK and ragdoll half to the
IK epic prompt (p400, `docs/templates/todo-plan-prompts.txt`).

## The request, mapped

| Asked for | Where | Notes |
|---|---|---|
| Animated test characters: one low-poly, one high-poly with more bones | p381 | A low-poly Ækasha mannequin built in Blender on the clip library's skeleton; a high-poly MPFB2 (MakeHuman) human with finger bones, the clips retargeted onto it |
| Build them or download them? Mixamo? | p381, Test assets below | CC0 sources only in the repo (it's public and Apache-2.0); no Mixamo |
| A non-human character: a robot arm with a claw | p381 | Rigidly weighted bones: one mesh, one draw, and an IK chain later (p400) |
| A skinning example | p381 | Skeletal animation *is* skinning; the tentacle creature shows soft weights and a morph target |
| Other animated example models | p381 | A node-animated prop (a chest), optionally a CC0 quadruped |
| The locomotion clips, and what else | p385, p386, The clip list below | |
| Different landings | p385, The clip list | One soft land standing; moving landings keep the legs going with an additive impact; a hard land by impact speed |
| A behaviour tree for the locomotion animations | p384 | State machines with transition tables (Graph structure below); behaviour trees decide AI (p424) |
| Mixing animations | p382, p384 | Blends, masks, additive layers, sync |
| three's mixer, our own, or a library? | p382, D1 | Our own evaluator |
| Lower body from one animation, upper body from another | p384, p386, D1 | Weighted bone masks with a mesh-space spine blend |
| RAGE-like moves, body parts, environment, transition tables, under other names | p384, D11 | Phrases, Body layers and Bone masks, Facts and Vars, Transition tables, Clip sets |
| The animation in the Character state window | p384, D9 | An Animation section |
| An animation editor view: preview, play, loop, reverse loop, scrub | p383 | A new timeline in the UI kit |
| The layers and the environment in the editor | p383 (later phases) | Mask preview, blend space pad, facts sandbox |
| Creating, deleting and editing them in the editor later | p387 | Planned now, built last; the data (D5) is designed for it |
| Tools, documentation and techniques | p389, each plan's Hub phase | The feature page and Techniques guides; the verification scene `animationShowcase` |
| The Hub's Character example with an animated low-poly character, a switch to the capsule (the default) | p385 (L7, Phase 5) | The mannequin as a second visual on the same controller; its walkthrough section |
| Animation events for a later sound system (footsteps), as a generic way for systems and features to send and hear events, with debugging | p379, D13 | A typed event channel in the kernel; per frame here, per physics step shaped for p425; footprint decals and a sound blip as the example |
| IK and the kinematic controller: here or another epic? | D10, the p400 prompt | IK and ragdoll: a separate epic plugging into this one's pose modifiers; the kinematic controller stays p421 |

## Research

### Three's `AnimationMixer`, our own, or a library (D1)

Three's mixer plays clips well, and every build already ships it (i140). It doesn't do what a
character graph needs:

| Need | `AnimationMixer` | Our own evaluator |
|---|---|---|
| Upper body from one clip, lower from another | A clip with only some tracks: a bone is in or out | A weight per bone (the spine 0.3 / 0.6 / 1.0) |
| Aim that holds while the hips turn | Local-space blending only | A mesh-space blend on the spine chain |
| Walk and run feet in step | `syncWith` copies time and time scale | Sync groups by foot markers |
| Instant, smooth transitions | Crossfades (both poses evaluated) | Inertialization |
| Warping and IK after the blend | It writes the bones itself | Pose modifiers between the blend and the bones |
| Update rate, LOD | Per mixer | Per instance and layer |
| Root curves for a server (p510) | Needs the Object3D graph (`PropertyBinding`) | Plain typed arrays, no three |
| The editor view (no `APP_*` stage runs there) | `mixer.update` by hand | `evaluate(instance, dt)` by hand, the same code |

**Estimated** cost per character per frame, 65 bones, about 8 clips (a 2D blend space, a
crossfade, an upper-body layer): the mixer 0.1-0.17 ms (about 8 actions × 130 tracks at 80-150 ns),
our own 0.03-0.04 ms (520 samples at 15-30 ns, plus the blends and the bone writes; both pay three's
`updateMatrixWorld` and `skeleton.update`). At 100 characters that's 10-17 ms against 3-4 ms. p382's
Phase 0 measures both before the evaluator is committed.

No JavaScript library fits: ozz-animation is C++ (no maintained WebAssembly build on npm), and the
web libraries sit on three's mixer. The clips stay glTF animations, read into our own format (D5).

### State machines, not a behaviour tree

A behaviour tree decides what an actor wants (go there, attack, flee): that's a brain's job (C4,
p424). An animation graph decides which poses to show for what the actor already does, and engines
do that with state machines whose states hold blends, and transitions with conditions. RAGE's
transition tables are such a machine written as a table: for each state, the rows that can leave it,
in priority order. That's what p384 builds (Graph structure below).

### The lower and upper body apart

Yes, and it's the reason for D1. A **Body layer** plays its own state machine over the layers under
it, through a **Bone mask**: a weight per bone (by role, D5), so the upper body can take a rifle's
aim while the legs walk, run or crouch, with no clip made for each combination. The spine blends in
mesh space, so the aim keeps its direction while the hips turn with the legs. Additive layers (a
lean, a breath, a hit, an aim offset) add to the pose instead of replacing it.

### RAGE's ideas, Ækasha's names (D11)

RAGE's names may be protected, and some clash with ours, so none is used:

| RAGE | Ækasha | What it is |
|---|---|---|
| Motion | **Phrase** | A start, a loop and a stop, with variants (walk start left foot, walk, walk stop right foot); "Move" would clash with `intent.moveX` and friends |
| Archetype (lower, upper, full body) | **Body layer** + **Bone mask** | A layer and the weights of the bones it drives |
| Blackboard | **Facts** + **Vars** | Facts: read-only values from the game (speed, grounded, slope, stance, weapon, wetness); Vars: the graph's own latches and timers |
| Transition tables | **Transition table** | A state's exits as prioritized rows |
| Clip sets | **Clip set** | Clips by slot name, swapped per stance or weapon (unarmed, pistol, rifle, carry), so one graph serves them all |
| (a graph state) | **AnimState** | A state of a layer's machine; plain "state" means `controller.state` |

### Root motion (D8)

Characters are moved by their physics controllers (the capsule), deterministically, and a server
runs no three (p510). So in this epic no clip moves a body. A clip's root motion is extracted at
import into curves (speed, turn, distance) in a three-free format, and used to choose and time
clips: playback rate from the capsule's speed against the clip's, stop clips timed to the distance
left (distance matching), and stride and orientation warping. Root motion that drives an intent
(an NPC's exact steps, a cutscene) is the IK epic's question (p400), on the same curves.

## The clip list

What the humanoid set needs, with the request's "what else" answered. p385 builds the locomotion,
p386 the upper body; p381 sources or makes the clips.

- **Idle:** idle, two or three fidgets (variants drawn from `anim:<id>`, D4), the stance idles
  (crouch, carry, armed).
- **Walk and run:** forward, backward, strafe left and right, the diagonals (2D blend spaces over
  the eight directions), sprint. **Starts** (from idle, per first foot, and at 90° and 180° to the
  facing) and **stops** (per planted foot), and a **pivot** (a 180° turn while running).
- **Turn in place** (only without movement): 90° and 180°, left and right. The capsule's
  `charRotation` turns at `rotateSpeed`; the visual's yaw lags it (D6) and the turn clip catches it
  up, so a quick tap doesn't play a turn.
- **Crouch:** stand to crouch and back, crouch idle, crouch walk in four directions, crouch turns,
  driven by `crouchBlend` so the mesh stays inside the leaning capsule (p385).
- **Jump:** take-off standing and running, rising, apex, fall loop.
- **Land:** one soft landing into idle. **Moving landings keep the legs in the locomotion and add an
  impact on top** (an additive layer, its weight from the landing speed), so no land-walk and
  land-run clips are needed. A hard landing (or a roll) past an impact speed, full body. The landing
  never holds the character up: any recovery time is the controller's config.
- **Fall, slide, tumble:** fall loop; slide start, loop and end; a tumble loop; get up from front
  and back (`GET_UP` is a locomotion state).
- **Lean:** additive leans from acceleration and turn rate, and on slopes. (Not built: p386 found the
  library's leans are a tilt of the whole figure, so they're in `p990_follow-ups-from-done-plans.md`.)
- **Upper body** (p386): aim offsets (a grid of poses over yaw and pitch), pistol (one hand) and
  rifle (two hands) idle, aim, fire, reload, equip and unequip; carry with one hand and two;
  interact and pick up; throw; directional hit reactions (additive); emotes. (Built without the rifle:
  no CC0 source holds up before hand IK, p400; the graph has its slots for an app's clips.)
- **Later** (not in this epic): death (with ragdoll, p400), swim, climb, ladders, vaults and ledges
  (with the kinematic controller, p421).

## Test assets and their licences

The repo is public and Apache-2.0 (our own assets CC0: the readme's License), and the toolkit's
assets are made to be copied into apps, so every committed asset must be redistributable: CC0, or
our own.
**Mixamo is out**: Adobe's terms allow Mixamo characters and animations inside a project but not the
raw files redistributed, which a template repo does. A developer can still use Mixamo in their own app.

| Model | Source | What it tests |
|---|---|---|
| Humanoid clip library | Quaternius' Universal Animation Library 1 and 2 (CC0): one humanoid rig (65 bones, fingers, a T-pose, 30 fps), 252 clips and a T-pose in the paid tiers (8-direction locomotion, jog, sprint, slide, jump, carry, combat), 84 in the free Standard tiers (the forward basics), with root motion on `root` (p381 Phase 0) | The clip format, the locomotion set |
| Low-poly character | **The Ækasha mannequin**, built in Blender through MCP (about 1,500 triangles) on the library's skeleton | Every library clip without retargeting; the cheap case |
| Mid-poly character | **Quaternius' male mannequin** (`ualMannequin`, 13,744 triangles), the library's own character, shipped as it comes | The library's exact rig from p382's start, fingers |
| High-poly character | An MPFB2 (MakeHuman) human (CC0 output) on MPFB's `default` skeleton (163 bones: face, toes, fingers), the library's clips retargeted in Blender | More bones, a second rig and a real retarget, a heavier mesh |
| Robot arm with a claw | Built in Blender: one mesh, each part weighted wholly to its bone | Rigid skinning, a non-human rig, an IK chain later |
| Tentacle creature | Built in Blender: smooth weights along a bone chain, plus a morph target (a pulse) | Soft deformation; morph targets with skinning |
| A hinged chest | Built in Blender: node (object transform) animation, no skin | Prop animation; a kinematic collider following it |
| A quadruped (optional) | Quaternius' CC0 animated animals | The graph isn't humanoid-only |
| Gap clips | Keyframed in Blender by script, **test quality**, beside the library | What the library lacks: 23 movement clips (walk and jog starts and stops, a jog pivot, crouch turns, a running take-off, a tumble loop, getting up from the front; p381 Phase 5); and p386's seven for the upper body (the pistol's draw and holster, a carry idle, the carries' pick-ups and put-downs) |

## Decisions

- **D1. Our own evaluator.** Skeletons and clips as plain typed arrays (D5); sample into pose
  buffers (local translation, rotation and scale per bone), blend and mask through the graph, run
  the pose modifiers (D10), write the bones once; three's GPU skinning does the rest. Three's mixer
  isn't used, for props either: `spawnImportedAsset` flattens a model's nodes into entities, so a
  prop's animated nodes don't exist after a spawn for a mixer to bind to, and a prop with a collider
  is simulation (p382 samples it at the step). Measured in p382 Phase 0 (2026-12-08; the user kept
  D1): at 100 characters on the full graph, the spike costs 44 % of the mixer a character (13.7 µs
  against 31.3) and allocates nothing, the mixer 8.3 KB a character a frame, when the bones get
  their world matrices from the pose (p382 E7); written through three's TRS setters, 70 %.
- **D2. An `animation()` feature** (`features/animation/`, the entry `aekasha/animation`), the
  twentieth, installed after `character()` and working without it (props, the editor). Its
  evaluator, the graph and the glTF extraction are lazy chunks; the install is small.
- **D3. Its own place in the frame.** `APP_RENDER_SYNC_ORDER.ANIMATION = -0.4`
  (`kernel/loop/SystemStages.ts`): after `POSE_PRODUCERS` (the interpolated body pose) and
  `MERGE_BATCH_SYNC`, before `POSE_CONSUMERS` (the follow camera rig, the gizmos, things attached to
  a bone). p422's "in the `POSE_CONSUMERS` slot" would order animation by registration only.
- **D4. Its clock and randomness.** Animation time is the physics render clock (the time the
  interpolated pose is shown at, `features/physics/PhysicsInterpolation.ts`), so a verify run's
  screenshots don't depend on the frame rate; props without physics use the frame clock. Variants
  draw from a seeded stream named after the character's id, `anim:<id>` (never the entity number,
  never the simulation's `character:<id>`).
- **D5. The data.** Three asset types, gathered and validated like the others:
  - `*.rig.json`: an import's skeleton, its bones' **roles** (hips, spine 1-3, neck, head, the
    limbs, fingers), and named Bone masks by role, so graphs and masks work on any rig with the
    roles. (As built: roles and named sockets, p386 U11; the masks are the graph's, by role or bone,
    `AnimGraphDef.masks`, p384.)
  - `*.clipSet.json`: clips by slot name from imports, each with its metadata (loop, speed, root
    motion mode, sync markers, notifies, tags) and variants; checked against its rig. (As built: sync
    markers, notifies, contacts and the feet's speed; the loop and the root's yaw are an AnimState's,
    and tags weren't built, p383 V7.)
  - `*.animGraph.json`: Facts, Vars, Body layers and their machines (p384).
  - A character asset gets `animation: { graph, clipSets }`; its rig comes from its visual's
    import.
  - Graphs are written in code first, the JSON with the same types later in p384, so p385's needs
    shape them. The asset pipeline writes an **animation manifest** for each import (bones and
    parents, each clip's duration, root curves, markers and notifies), so the gather validates
    references without parsing GLBs, and a headless runtime reads the same times. (As built in
    p381 Phase 1: `AnimationManifestSchema`'s nodes, skins, root and clips with their root motion,
    in the lock entry and development data; markers and notifies come from the clip set, p384.)
- **D6. A presentation root offset.** A node between the character's visual root and its skinned
  mesh holds the only drift the visual may have from the capsule: the turn-in-place yaw lag, the
  smoothing of steps on stairs, the crouch's pelvis. Animation never moves the body (C6).
- **D7. The facts the controller gives.** At `APP_RENDER_SYNC` the intent reads zero (it's cleared
  every step, `CharacterIntent.ts`' `clearIntentSubStep`), and a jump's one step or a landing's
  speed happens between frames. So the controller's `state` gains optional fields: `lastIntent` (the
  last step's move, run, crouch and turn), a step-stamped event ring (take-off, landing with its
  vertical speed, state entered) and `yawRate`. Starts then begin from the intent, before the body
  speeds up. Optional fields keep it a minor change; p421's controller reports them too.
- **D8. No root motion on bodies** in this epic (Root motion above).
- **D9. A section registry for entity windows.** The Character state window's folders are a closed
  list (`_dbg__CharacterStateWindowState.ts`' `GROUPS`). A generic `registerEntityWindowSection` on
  `aekasha/debug` lets a feature add a section to an entity's window; animation adds its Animation
  section to characters' and props' windows.
- **D10. Pose modifiers.** A list of steps between the blend and the bone write, each reading and
  writing the pose: stride and orientation warping, foot locking and a limited two-bone foot IK on
  the existing floor ray (p385). The IK epic (p400) adds its solvers there.
- **D11. The names** (RAGE's ideas above).
- **D12. Additive changes only:** optional fields, new seams, a new feature. Each merge is an engine
  (and toolkit) minor; no major, no integration branch. A required member on `ActorController`
  would force a major: avoid it.
- **D13. Events on a kernel channel** (p379, 2026-12-10). Notifies and clip events reach other
  systems (a sound system later, decals now) through a typed event channel in the kernel
  (`getEventChannel`, `onEvent`, `emitEvent` on `aekasha`), not only through animation's own
  listeners, which stay as wrappers. Presentation only (the `FRAME` domain): a gameplay system
  hearing a footstep (an AI's hearing) takes the controller's step events on the step clock, p425's
  `STEP` domain, never a notify.

## Graph structure (p384 decides the detail)

- A graph has **Facts** (typed inputs, filled each frame by a fact source: the character's, or the
  editor's sandbox), **Vars** and an ordered list of **Body layers**.
- A layer has a **Bone mask**, a blend mode (override or additive, local or mesh space), a weight
  (a constant, a Fact or a Var) and a state machine.
- A machine's **AnimStates** hold a clip slot, a 1D or 2D blend space, or a **Phrase** (start, loop,
  stop and variants, chosen by Facts).
- Its **Transition table**: per AnimState, the rows that leave it (a condition on Facts, Vars and
  the clip's phase, a target, a duration, crossfade or inertialization, a sync group), plus
  any-state rows, all by priority. Compiled to indices at load, so an update allocates nothing.
- **Clip sets** fill the slots, so a stance or a weapon swaps clips, not graphs.

## Branches and PRs

| Branch | Plans | Into | PR when |
|---|---|---|---|
| `p381-p382_animation-foundation` | p381, p382 | `main` | p382 done (the assets can't be checked without playback) |
| `p383_animation-editor-view` | p383 | `main` | done; next p387, then p388, p389 |
| `p384_animation-graph` | p384 | `main` | done; next after p381-p382 (below) |
| `p379_engine-events` | p379 | `main` | done; after p384, before p385-p386 (its notifies' `bone` and the footstep notifies go into p385's clip sets) |
| `p385-p386_locomotion-and-upper-body` | p385, p386 | `main` | p386 done (one toolkit graph) |
| `p387_animation-graph-editing` | p387 | `main` | done |
| `p388_animation-lod-and-performance` | p388 | `main` | done (2026-12-23); next p389 |
| `p389_animation-showcase-and-handbook` | p389 | `main` | done; closes the epic |

**The order after p381-p382 (decided 2026-12-10, at p382's PR): p384 before p383.** p384 is on
the critical path (it blocks p385, p386, p387 and most of p383), its first phase is Risk 1 (the
facts), and p383's Phase 4 saves sync markers and notifies into a clip set's JSON, whose schema is
p384's Phase 4, so p383 started first would stop after its Phase 3 or invent that schema. p383's
Phases 1-3 (the view, the timeline, the transport) depend on nothing of p384's: they can run
alongside it, on their own branch, when a break from the graph helps.

Each merge bumps the engine, toolkit and app minors it touches (D12).

## Risks

1. **High: the facts (D7).** Without them, starts react to the body's speed a few frames late and
   landings are guessed. p384's first phase.
2. **High: skinned import's traps** (p382): the quantized geometry's dequantization lives in the
   inverse bind matrices; three's bounds of a skinned mesh are wrong or costly; glTF ignores a
   skinned mesh node's own transform; GLTFLoader renames nodes (map clips through
   `parser.associations`, not names); one skeleton per instance, shared by its meshes; cubic-spline
   tracks.
3. **High: scope.** Building a graph framework before one good locomotion set exists. p385's needs
   drive p384; graphs in code first.
4. **Medium-high: the visual leaving the capsule.** The crouch tilts the capsule 70°, stairs move it
   in steps, `charRotation` snaps. D6 and p385's foot locking and foot IK.
5. **Medium: download size.** The library is one large GLB; p381's clip keep-list and track
   cleanup, budgets per profile.
6. ~~**Medium: the cost at 50-100 characters** (p388): three's `updateMatrixWorld` visits every bone.~~
   Settled by p382 and p388. The bones are out of the scene graph (p382 E7, amended), so the three
   cost left was `skeleton.update`, which p388 replaced with the engine's own skin write (3-6× faster,
   nothing written for a held pose). On the MacBook Air M2, 100 UAL mannequins on the toolkit graph
   cost 28.5 µs each a frame on screen. In a third-person crowd the opt-in animation LOD
   (`ANIMATION_LOD_PRESET`) takes them from 2.73 to 0.78 ms a frame: the update rates, the off-screen
   advance and bone LOD. The MPFB human's distant mesh level takes its seven draws to one. A worker
   evaluation was spiked and left as a follow-up (p990).
7. **Medium: verify determinism** (D4).
8. **Medium: two UI kit components** (a timeline, p383; a node graph, p387) with their demos and
   checks.
9. ~~**Low-medium: the library's rig and root motion.**~~ Read in p381's Phase 0: a 65-bone rig,
   root motion on `root` (turns in place only there), the non-root-motion export the same clips
   with `root` at rest. What it left: the root speed isn't the feet's in the backward and sideways
   clips (p385), and the clips' speeds are far from the controller's defaults (p385).
10. ~~**Low: the licences.**~~ CC0 in every tier (p381 Phase 0, `src/toolkit/animations/CREDITS.md`).
