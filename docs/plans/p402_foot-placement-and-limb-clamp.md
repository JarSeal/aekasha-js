Status: in progress | Phases 0-2 implemented, Phase 3 sections 1-2
Category: Animation, Characters
Epic: p400_procedural-animation-ik-and-ragdoll.md
Related: `src/_engine/features/animation/CLAUDE.md` (Pose modifiers: `FOOT_LOCK`, `FOOT_IK`; The drift's height), `src/_engine/features/character/CLAUDE.md` (the floor ray, `probes`), `src/_engine/features/physics/CLAUDE.md` (the queries in both worker targets), p421_kinematic-character-controller.md (its floor for the fact source), `docs/issues/i050_dynamic-character-hops-down-slopes.md` (the body's hops the visual hides)

# Foot Placement and the Limb Clamp — Plan

## Goal

Feet on the ground they stand on, not on the plane under the body's centre. p385's `FOOT_IK` puts both feet on the plane through the character's single floor ray. This plan casts per foot, so a foot finds its own step on stairs, its own height across a slope's edge or a kerb, and its own normal on a rock. The pelvis drops as far as the lower foot needs.

It also adds `LIMB_CLAMP`, which p385 left to this epic: the hands, feet and head kept over the floor in the landings and tumbles that show them through it.

## Scope

- **`FOOT_IK`'s `floor: 'CASTS'`** (p400 D2; `'RAY'`, today's, stays the default). Per foot:
  - three rays (heel, ball, toe tip: Phase 0's verdict) down from above the foot's animated position (`castUp`, default 0.5 m) to under it (`castDown`, default the leg's reach), the highest hit its support;
  - the foot's target height from the hit plus its height over the visual's ground in the pose, never under its rest height;
  - the foot turned to the hit's normal by its planted share;
  - the pelvis lowered by the most a leg needs (`writeLegDrop`, `maxDrop`), never raised over the pose.

  The drift's height (`RootHeight.ts`) can take the lower foot's hit instead of the body's ray (an option, so a visual on stairs stands on the lower step).
- **The casts** (p400 D5), in a module the runtime calls before the modifiers:
  - `MAIN_THREAD`: `castRayAndGetNormalSync` (or the shape cast), in the frame;
  - `WORKER_THREAD`: one batched request a frame for every foot of every instance, answered into a ring; a foot uses the last answer (a frame late: Phase 0 measured the replies under 1.5 ms), cast where it is, a held foot where it's held. No velocity prediction (Phase 0: it moves the edge misses around). It's a new request kind in the protocol (307): one message, plain arrays.

  The filter is the engine's reserved interaction groups (none exist yet: Phase 1 adds them to `InteractionGroups.ts`): `CHARACTER` (a character's colliders are in it alone, so the casts leave out every capsule; p406 adds `RAGDOLL` beside it), `BODY_ONLY` (what a body walks on and the feet don't see: a ramp over stairs) and `FEET_ONLY` (what the feet stand on and no character touches: the steps under it; a character's colliders' filters leave it out, as does the floor ray's, the wall cast's and the stand-up cast's). An instance with no physics, or a miss, falls back to the floor ray's plane, then to no lift.
- **The plant predicted:** a foot in the air during a contact's approach (the clip's next contact for that foot, `ClipPlayback.contacts`) casts where its contact will land (the clip's root path to that time), so on stairs the foot comes down onto the step it will stand on.
- **`FOOT_LOCK` with casts:** a held foot keeps its world x and z and takes its cast's height and normal, as it takes the plane's today.
- **`LIMB_CLAMP`:** the bones by role (`HEAD`, the hands, the feet; optional), each kept a `margin` over the floor (the floor ray's plane, or a foot's cast where there's one) by lowering the chain's root's rotation: a two-bone solve lifting the end with the limb's other joints kept. For the toolkit graph's `tumble`, `landHard`, `roll` and the get-ups. Its weight is the AnimStates' own.
- **The toolkit graph:** `FOOT_IK` with `floor: 'CASTS'` on the move, idle, crouch and turns; `LIMB_CLAMP` on the tumble, rolls, hard landings and get-ups. The UAL and MPFB clip sets unchanged.
- **The KCC's floor** (p400's Where it meets p421): name the probe fields the fact source reads (`probes.floorRay`'s hit, normal and distance), so p421's controller fills the same ones.

## Non-goals

Hands on walls (p404). Procedural steps (p400's Later).

## Phases

### Phase 0: The spike (Risk 3) — done
- In the gym's stairs and ramp, and on the terrain showcase's rocks: rays against thin sphere casts, and the frame of latency on `WORKER_THREAD` at a walk and a run, with and without the predicted places. Measured as the foot's error at its plant against `MAIN_THREAD`'s (cm), recorded here. The verdict decides the cast's shape, its default distances and whether the prediction is enough.

**Grounding (2026-12-29, before the spike): what the plan assumed and the code has.**

- No `CHARACTER` or `RAGDOLL` interaction groups exist, and a character's colliders have no groups (every group, filter every group). The floor ray leaves out its own body only (`Floor.ts`: `filterExcludeRigidBody: c.body`).
- The gym's stairs (`gymStairsAndWall.ts`) are a ramp collider along the steps' fronts plus the landing: the steps are a mesh only, so the feet cast against them stand on the ramp, up to a riser (20 cm) over a tread. Their ramp shapes the characters' paths, which the scene runner hashes.
- The terrain showcase's player and the character course's characters are beaked capsules: the only animated character on a body is the gym's player (`topDownChar`, the Ækasha mannequin on the toolkit graph) and the animation showcase's rows.
- The worker's queries are one request each (`messageWorkerAsync`); no request is batched yet. 307 is the world queries' next number.
- **Decided (the user, 2026-12-29):** the spike on a course of its own in the gym, behind a URL parameter; the terrain showcase's rocks left to Phase 4. Stairs whose body walks a ramp get feet-only steps: engine-reserved interaction groups (below, Phase 1).

**As built:** `src/app/scenes/thirdPersonGymScene/_dbg__FootCastSpikeCourse.ts` and `_dbg__FootCastSpike.ts` (debug env only, `?footCastSpike=true` on the gym, which `import()`s them after its stress test) and `devTools/bench/footCastSpike.ts` (`npx tsx devTools/bench/footCastSpike.ts [--configs mainThread,workerSab,workerMsg] [--url] [--headed] [--webgl]`, the rows in `.cache/bench/footCastSpike.json`). The course: a 2 m lane at x −80 from z 12 North for 28 m (the spike first checks it's bare ground: at x −45 it ran over another gym model), with eight 0.15 / 0.30 m steps up, a landing, five 0.20 / 0.35 m steps down, a 0.12 m kerb, a 15° slope up and a 25° one down with a plateau between, eight tilted rubble boxes 6-14 cm high. The steps are feet-only colliders (their own group, which the player's colliders' filters leave out) under body-only ramps through their nosings (a group the foot casts' filter leaves out); the landing, the kerb, the slopes and the rubble both see. The player's brain is taken off and an `APP_PHYSICS_STEP` system walks it North and South, then runs, twice (eight legs). After the animation each frame (`APP_RENDER_SYNC` at −0.6) the page reads the mannequin's `foot_*` and `ball_*` bones and casts from 0.5 m over the ankle 1.7 m down; a foot counts while `FOOT_LOCK` holds it (`getAnimFootLock` 1: `planted`) and at its first held frame (`plant`). The truth for the shapes is the highest of 7 rays from the heel (0.35 of ankle → ball behind the ankle) to the toe's tip (0.6 of it past the ball): a flat sole's support. On a slope or a tilted rock that's the rise along the sole, not a miss (the ankle's ray is right there once the foot turns to the normal), so the shapes are read on the stairs' and the kerb's rows.

**Measured** (2026-12-29, Windows Chrome on the AMD RDNA 3 machine, WebGPU, the dev server; 3136 frames a target, 44-63 plants and 238-527 planted frames per mode; cm, p50 / p95 / max of the error's size):

| Shape (`MAIN_THREAD`, every place) | plant, walk | plant, run | planted, walk | planted, run |
|---|---|---|---|---|
| one ray at the ankle | 0 / 15 / 20 | 0 / 6.3 / 20 | 0 / 15 / 20 | 0 / 6.4 / 20 |
| heel and ball rays | 0 / 4.0 / 20 | 0 / 2.8 / 4.1 | 0 / 4.2 / 20 | 0 / 2.4 / 15 |
| heel and toe tip rays | 0 / 0 / 6.2 | 0 / 0 / 0 | 0 / 0 / 6.2 | 0 / 0 / 0 |
| heel, ball and toe tip rays | 0 / 0 / 2.9 | 0 / 0 / 0 | 0 / 0 / 2.9 | 0 / 0 / 0 |
| a 5 cm sphere at the ankle | 0 / 15 / 20 | 0 / 8.8 / 20 | 0 / 15 / 20 | 0 / 8.8 / 20 |
| an 8 cm sphere at the ankle | 0 / 12.2 / 20 | 0 / 9.5 / 20 | 0 / 10.4 / 20 | 0 / 9.5 / 20 |

The misses are whole risers (12, 15, 20 cm): the ankle over a lower tread while the toes stand on the next step, or (the 0.20 / 0.35 flight walked up) the toes over the next riser, which only a ray at the tip sees. A sphere misses the same edges (its contact is under the ankle) and floats over the rubble (mean +2 to +5 cm at 8 cm).

| Latency (one ray at the ankle, every place) | plant, walk | plant, run | planted, walk | planted, run |
|---|---|---|---|---|
| `workerSab` / `workerMsg`, the last reply (`late`) | 0 / 12 / 20 | 0 / 2.3 / 4 | 0 / 0 / 20 | 0 / 0 / 4 |
| the same, cast a frame ahead by the foot's velocity (`predicted`) | 0 / 2.5 / 12 | 0 / 1.0 / 6.5 | 0 / 0.5 / 20 | 0 / 0.5 / 20 |
| `MAIN_THREAD`, last frame's cast (`late1`) | 0 / 1.7 / 12 | 0 / 11.9 / 20 | 0 / 0 / 15 | 0 / 0 / 20 |
| `MAIN_THREAD`, last frame's, a frame ahead (`predicted1`) | 0 / 15 / 15.8 | 0 / 2.4 / 6.2 | 0 / 0.8 / 20 | 0 / 0 / 7 |

The worker's replies took 0.9 ms (p50) and 1.4 ms (p95), every one before the next frame, in both transports alike: the frame of latency is exactly one frame (on a light scene; a loaded worker can take more, which Phase 1's ring holds). Its cost is the frame a foot crosses an edge: a whole riser for that frame, at the plant mostly. The velocity's prediction moves those misses around rather than removing them: it helps at a plant on the worker (12 → 2.5 cm p95 at a walk) and hurts elsewhere (`MAIN_THREAD`'s walk plants 1.7 → 15 cm; on the worker, planted runs 0 → 0.5 cm p95 with a 20 cm max) since a foot slowing into its plant is cast past it.

**Verdict:**

- **The shape: rays, three a foot** (heel, ball, toe tip; open question 1 answered): the support is the highest hit, every place's p95 0 and the worst 2.9 cm; heel and tip alone reach 6.2 cm on the rubble. No sphere cast. The heel and the tip come from the foot's and toes' roles (the tip 0.6 of foot → toes past the toes, the heel 0.35 behind the foot, rig-tunable later); a rig without toe roles casts at the foot only.
- **The distances:** `castUp` 0.5 m and `castDown` the leg's reach (the spike's 1.2 m was never short) stand.
- **No velocity prediction.** A held foot (`FOOT_LOCK`) casts where it's held, which doesn't move, so a frame-old hit is exact; a free foot casts where it is. The plant's frame is the predicted plant's job (the clip's next contact, cast during the approach: Phase 2), and each foot's height target eases over a few frames (a half-life, as the drop's) so a one-frame miss at an edge doesn't pop.
- **Feet-only and body-only colliders work:** the body walked the ramps up and down at both speeds, the feet's casts saw only the steps. Whether the engine's groups keep the gym's and the course's hashes is Phase 1's check (the spike's groups are set by the spike, on its own course and on the player).
- The spike stays (`_dbg__FootCastSpike*.ts`, `footCastSpike.ts`) until Phase 4, which runs it again on the real casts.

### Phase 1: The casts — done
- The reserved groups (`CHARACTER`, `BODY_ONLY`, `FEET_ONLY`: bits the engine names and documents as taken, with `packInteractionGroups` refusing nothing new), a character's colliders and its floor ray, wall cast and stand-up cast put on them. The check: the gym's, `topDownTestScene`'s and the course's path hashes and every probe hash unchanged (a scene without `FEET_ONLY` colliders must not move), in all three targets.
- The module, both targets' paths, the batched request and its ring, the three rays a foot. Tests: `PhysicsWorkerRequests.test.ts`-style (the batch answered, a held reply, a late reply dropped), and a `MAIN_THREAD` test on real Rapier.

**As built (section 1, the groups):**

- `InteractionGroups.ts` (on `aekasha/physics`): `RESERVED_INTERACTION_GROUPS` (`CHARACTER` 15, `FEET_ONLY` 14, `BODY_ONLY` 13: the top of the 16, taken downward, so p406's `RAGDOLL` is 12), and the packed presets `CHARACTER_COLLISION_GROUPS` (in `CHARACTER` alone, filtering all but `FEET_ONLY`), `FEET_ONLY_COLLISION_GROUPS` and `BODY_ONLY_COLLISION_GROUPS` (each in its group alone, filtering every group: other bodies meet both; only a character's filter leaves the steps out, only the feet's casts the ramp), and `FOOT_CAST_QUERY_GROUPS` (`@internal`, for section 2: a character's membership, so a collider a character doesn't touch isn't stood on, filtering all but `CHARACTER` and `BODY_ONLY`).
- The dynamic controller puts every body plan collider in `CHARACTER_COLLISION_GROUPS` unless the plan's params give their own (`getBodyColliders`), and keeps `MAIN`'s as `c.collisionGroups`, the query groups of the floor ray, the wall cast and the stand-up cast (the probes see what the body touches; the same test as the body's contacts). No JSON shorthand for the groups (a step's `collisionGroups` takes the packed number).
- The change for apps: a collider whose filter names only the app's groups no longer meets a character (it was in every group); none of the app's scenes has one. Documented on `CHARACTER_COLLISION_GROUPS`.
- The spike uses the engine's groups (its player's groups no longer set by hand).
- The check (2026-12-29, `yarn verify:scenes --config workerSab,workerMsg,mainThread`, every scene, Windows Chrome on the RDNA 3 machine): 345 passed, 0 failed, against the baseline recorded after 8a1e0690: every probe hash and the gym's, `topDownTestScene`'s and the course's path hashes unchanged. Tests: `InteractionGroups.test.ts` (Rapier's test on the packed numbers) and `CharacterGroupsRapier.test.ts` (real Rapier: every collider in the groups, a character through a `FEET_ONLY` box onto the ground with its floor ray on the ground, standing on a `BODY_ONLY` box as on a default one).

**As built (section 2, the casts):**

- **The ray batch** (physics, public): `WorldAPI.castRayBatch(rays, count, filter?)` / `castRayBatchSync(rays, count, out, filter?)`, plain `Float32Array`s (`RAY_BATCH_IN_STRIDE` 7 a ray in: origin, direction, max time of impact; `RAY_BATCH_OUT_STRIDE` 5 out: time of impact or -1, normal, collider id or -1), one `RayBatchFilter` (`solid`, `filterFlags`, `filterGroups`) for every ray. General, not the feet's own: p404's hands can take it. `WORLD_CAST_RAY_BATCH` is 307: the rays a slice of exactly `count`, transferred (`messageWorkerAsync` takes a transfer list now), the hits transferred back. The query observer counts each ray. Not on the Hub yet (Phase 5).
- **The module** is `src/_engine/features/animation/graph/FootCasts.ts` (`@internal`): `createFootCast(castUp, castDown)`, `setFootCastPoints(cast, ankle, ball | null)` (the three points from the ankle and the ball; a rig without toes casts at the ankle), `queueFootCast`, `flushFootCasts` (once a frame: `MAIN_THREAD` casts and applies at once; `WORKER_THREAD` sends one request into a ring of 4), `getFootCastStats`, `resetFootCasts`. The support is the highest hit (point, normal, collider id, the batch it came from). Each ring slot keeps its rays' origins as sent, so a frame-late support is where its ray went. A full ring skips the frame; a reply older than the last applied, from before a reset or from a replaced world (`getPhysicsWorld()`'s identity, which a scene load changes) is dropped. Nothing calls it yet: Phase 2 wires it into `FOOT_IK` (the runtime queues each foot before the modifiers and flushes once; which frame's points a held foot sends, and when the flush runs against the modifiers, are Phase 2's). Its chunk: Phase 2 imports it from `FootModifiers.ts`, so it joins the graph's runtime chunk with the physics facade's small leaf `PhysicsState.ts` (check with `yarn sbp` then).
- Tests: `FootCastsRapier.test.ts` (`MAIN_THREAD`, real Rapier: the batch against the single cast, `count` respected, the points, a step's edge under the toe tip, the ramp, a character's box and a sensor left out, a hole and `castDown`) and `FootCastsWorker.test.ts` (the in-process worker, `AnimationStepWorker.test.ts`' bridge with holds: one message each way, transferred; a frame late; held replies kept, then applied in order; a full ring skipping; an older reply, an earlier generation's and a replaced world's dropped). Rapier's queries see a collider only from the first step after its create: both tests step once.
- **Outside the plan (the user, 2026-12-29):** the gym's player inputs work in the debug camera view, to watch the feet: `enabledInDebugCam: 'ENABLED_IN_DEBUG'` on `tankPlayer.inputMap.json` (so also in `textShowcase` and `terrainShowcase`, which share it) and `thirdPersonGymArrowsPlayer.inputMap.json`. The debug camera's pan with Shift / Ctrl + drag also toggles run / crouch there. An app change: its version and changelog line in Phase 6.

### Phase 2: `FOOT_IK` per foot — done
- `floor: 'CASTS'`, the pelvis, the normals (over an edge: the highest hit's), the plant predicted, `FOOT_LOCK`'s hand-over (a held foot cast at its lock), each foot's height target eased (a half-life, as the drop's: a one-frame miss at an edge doesn't pop), the drift's height option. Tests in `FootModifiers.test.ts` (a step under one foot, a slope's edge, a hole: no lift, the prediction on stairs).
- Sections: 1 `floor: 'CASTS'` (the keys, the casts wired in, each foot's floor eased, the normals, the fallbacks, the hand-over); 2 the plant predicted; 3 the drift's height option, the docs and `yarn sbp`.

**As built (section 1, `floor: 'CASTS'`):**

- **The keys** (`AnimFootIkDef`, the schema, the compile, the Graph data tab): `floor` (`'RAY'` default, `'CASTS'`), `castUp` (0.5 m), `castDown` (default the leg's length: `-1` compiled, the rest pose's upper + lower leg × the frame's scale at run time), `floorHalfLife` (0.05 s; the plan's "a half-life, as the drop's" got its own key, since a riser wants a quicker ease than the pelvis). `FOOT_FLOOR` holds the compiled floor.
- **What eases** is each foot's floor plane, not its height: the last plane's height under the foot now goes toward the new plane's by the half-life's share, the normal nlerped by the same share (`IK_PLANE` in the modifier's `state`). Easing the height itself would lag a moving foot on a slope (a swing foot at 3 m/s on 25° by about 10 cm at 0.05 s); a plane eased this way doesn't lag on a uniform slope and still eases an edge.
- **The fallbacks:** a foot whose rays miss takes the floor ray's plane (a hole under one foot: no lift, since the visual stands on that plane), then none (the pose's foot, no lift or tilt), per foot; a normal steeper than 60° is taken as level at the hit's height (a ray grazing an edge's side); a support over 1 m from its foot (a teleport's reply still in flight) is ignored. "An instance with no physics" is a graph whose character isn't a physics object in the instance's world (`TAG_IS_PHYSICS_OBJECT`): the animation editor's sandbox runs a stub character, which would otherwise cast into the game's world.
- **The wiring:** `applyFootIk` queues both feet from the pose it gets (so a `FOOT_LOCK`'s held foot is cast at its lock) and calls `flushFootCastsInFrame`: `MAIN_THREAD` casts each instance's two feet at once, its supports this frame's (one sync batch per instance, not one per frame: the pose is only known inside each instance's evaluation); `WORKER_THREAD` leaves them for the graph runtime's new `endFrame` (the last call of `evaluateAnimation`), one request for every instance.
- **No allocation** (a heap test against the floor ray's frames): `FootCasts.ts`' queue keeps its array (`queue.length = 0` gave the store back, a new one a frame), a point's share is read by index, and the points written each frame are `FootPoint`s, a class of their own: `{ x, y, z }` literals share one hidden class program-wide, a field some code has widened boxes every double stored in it (336 B a frame measured; its fields `declare`d, since a defined field starts `undefined`). `FootCast`'s `point` and `normal` keep their `PhysVector` type.
- **Tests:** `FootModifiers.test.ts`' `CASTS` block on a stub physics world (its rays answered from a scripted ground; the visual faces the stub's +x, so its left foot is at z < 0): a step under one foot and a step down under the other (the drop), a slope's edge, a hole, no body, the ease, the three points on `AnimGraphTestRig.ts`' new `humanoidToes` (the humanoid with toe bones, its own tests unchanged), a foot held by a `FOOT_LOCK`, `WORKER_THREAD` a frame late, no allocation; `AnimGraphCompile.test.ts` and `AnimationSchema.test.ts` for the keys.

**As built (section 2, the plant predicted):**

- `graph/FootPrediction.ts` (`writeFootLanding`, `footLanding`): a foot in the air (planted share under 0.5) whose next contact, in the heaviest of its layer's playbacks with a contact of it, starts within the last half of its swing (`PREDICT_SHARE`: the time from its last contact's end to the next's start; no earlier contact in a `ONCE` clip: from the clip's start) is predicted. Left out: a foot its clip has down, a playback not in place, ping-pong or reversed, a clip turning 1° or more (its path turns with it; the stride and orientation warps leave such clips out the same way).
- **Where it lands:** the foot's and its toes' places at the contact's start in the clip's in-place pose (sampled once per playback with `AdditiveReferences.ts`' `sampleReferencePose`, kept in the new `PlaybackContacts.lands`), plus the clip's root ground offsets from now to then (`RootMotion.ts`' `readRootOffsetX` / `Z`; across a loop's end, plus the loop's travel). The clip's path, not the body's: the speed match keeps the two close, and a stride warp's scaling isn't taken in.
- **Cast both places, the highest hit wins** (not "casts where its contact will land" alone, as the scope said): a foot cast only at its landing would drop to the lower step while still over the upper one's edge going down. `addFootCastPoints` gives a foot a second set of points (`FOOT_CAST_MAX_RAYS` 6). Up a step, the landing's hit lifts the foot from mid-swing; down one, the foot keeps the step it leaves until its own rays pass the edge.
- The support's distance check is against every point cast this frame (a landing is up to a stride ahead of the ankle), still 1 m. The draw marks a predicted landing with a cross in the target's colour.
- Tests: `FootModifiers.test.ts` (the right foot's contact at 0.6-0.9 s: cast where it is at 0.1 s, where it lands 0.3 m on at 0.3 s, lifted onto a step there, kept up over a step down; the left, planted, not predicted; the no-allocation test with the prediction running) and `FootCastsRapier.test.ts` (`addFootCastPoints`' points).

**As built (section 3, the drift's height option, the docs, `yarn sbp`):**

- **`drift.ground`** (`AnimDriftDef`, the schema, the compile's `ANIM_DRIFT_GROUND` / `CompiledAnimGraph.driftGround`, the Graph data tab's drift folder): `'RAY'` (the default, as before) or `'FEET'`: a `GROUND` AnimState stands the visual on the lower of the first casting `FOOT_IK`'s feet's floors (their eased planes' heights under the feet, as the last frame's modifiers left them: `RootHeight.ts` runs before the modifiers), within `groundReach` of the visual's place; else the ray's. A graph-wide setting, not a new height mode: the AnimStates keep `GROUND`. Open question 2 (which default) is left to Phase 4's toolkit graph: on a slope `'FEET'` stands the visual on the downhill foot's floor, half a stride's rise under the ray's, the uphill leg bending to it.
- **`yarn sbp`** (2026-12-29): every budget within. `FootCasts.ts` (1.5 kB gzip), `FootPrediction.ts` (1.0 kB) and the rest of `FootModifiers.ts` and `RootHeight.ts` join the graph runtime's lazy chunk, `AnimGraphRuntime.js` 47.1 → 50.5 kB gzip; `PhysicsState.ts`, `InteractionGroups.ts` and `PhysicsQueryTypes.ts` stay in the main chunk, where the physics entry already has them. `EngineRapier.js` +0.3 kB (both builds) is Phase 1's ray batch. `devTools/verify/baselines/` recorded (`bundle.json`, `api.json`, `docs.json`; the embed profiles' only moved by gzip noise, not recorded).
- Docs: `src/_engine/features/animation/CLAUDE.md` (`FOOT_IK`'s `CASTS`, the plant predicted, the feet's casts' allocation notes, `drift.ground`). The Hub is Phase 5's.
- Tests: `FootModifiers.test.ts` (`FEET` against `RAY`: one foot on a step the floor ray sees, the visual on the other's floor; both up; the rays missing), `AnimGraphCompile.test.ts`, `AnimationSchema.test.ts`.

### Phase 3: `LIMB_CLAMP`
- The modifier and its tests (a hand through the floor lifted, the margin, the weight).
- What Phase 2 left for it: a foot's floor with casts is the `FOOT_IK`'s `state` at `IK_PLANE` (`FootModifiers.ts`; `RootHeight.ts`' `writeLowerFootFloor` reads it the same way, a frame old since the modifiers run in order); the floor ray's plane is the character source's numbers (`FLOOR_X`-`Z`, `NORMAL_X`-`Z`, `FLOOR_HIT`). A cast of its own per limb would be a `FootCast` with one point (`setFootCastPoints(cast, point, null)`), queued and flushed as `castFeet` does (`flushFootCastsInFrame`; on `WORKER_THREAD` the runtime's `endFrame` sends it with the feet). The per-frame scratch points are `FootPoint`s, not `{ x, y, z }` literals (Phase 2's allocation finding).
- **Decided (the user, 2026-12-29):** the weight follows the AnimStates through a new `states` key (the weight × their share of the layer's blend, so the clamp fades with the crossfade); the floor `'RAY'` by default with a `'CASTS'` option (one ray per clamped end, in the feet's batch); the head lifted by turning the neck.
- Sections: 1 the modifier on the floor ray's plane (the keys, the compile, the attach, the frame, the Graph data tab's fields, the section's line); 2 `floor: 'CASTS'` (a ray per end) and a casting `FOOT_IK`'s planes for the feet; 3 the draw, the docs and `yarn sbp`.

**As built (section 1, the modifier):**

- **The keys** (`AnimLimbClampDef`, `AnimLimbClampBone` on the entry; the schema): `weight`, `layer`, `states` (its layer's AnimStates; default every one), `bones` (`HEAD`, `LEFT_HAND`, `RIGHT_HAND`, `LEFT_FOOT`, `RIGHT_FOOT`; default all five), `margin` (a number for all, or `{ head, hands, feet }`; defaults 0.1 m from the head bone's origin, the skull's base; 0.04 m from the wrist; 0 over the feet's rest heights). The plan's one `margin` got per-end defaults: the three ends' points sit at different depths in their flesh.
- **The compile** (`PoseModifierCompile.ts`' `compileLimbClamp`): `CompiledAnimModifier.limbs` (bits by `LIMB`: head, left hand, right hand, left foot, right foot), `margins` (a `Float64Array` by `LIMB`), `stateMask` (a `Uint8Array` by the layer's AnimState index, null for every one); problems: an empty `bones` or `states`, another end, a negative margin, an AnimState not in the layer. Its roles (`ANIM_MODIFIER_ROLES.LIMB_CLAMP`, all optional, `LIMB_BONE`'s order): `NECK`, `HEAD`, each limb's upper, lower and end (the hands', then the feet's), the toes. The gather's role count takes them as optional with no change.
- **The attach** (`PoseModifiers.ts`): a limb is clamped only when its three bones are mapped; a mapped limb (or the head and neck) out of order refuses the graph (`getLimbOrderProblem`); `rest` holds the feet's and toes' rest heights, as `FOOT_IK`'s.
- **The frame** (`graph/LimbClamp.ts`, `applyLimbClamp`): the weight × the layer's applied weight × the states' share (into `values[WEIGHT]`, as the IK modifiers'); the floor ray's plane (none: nothing); the head first (the neck, or the head's parent without a `NECK` role, turned about `v × up` by the least angle that lifts the head's origin onto its margin, × the weight, at most 60°; the mesh written again after a turn, for a rig whose arms hang from the neck), then each hand and foot: the lift its end needs (a foot's the larger of its ankle's over its rest height and its toes' over theirs), × the weight, the target straight up; past the limb's reach (its length × 0.999 from the upper bone) pulled in on the ground toward the upper bone at the height wanted; `PoseIK.ts`' `solveTwoBonePole` with no pole and the end's rotation kept. `values` from `MODIFIER_VALUE.LIMB_LIFT` (1-5, by `LIMB`): each end's lift in metres (the head's as it rose), 0 over its margin, NaN not clamped (no floor, not in `bones`, not mapped). No allocation (the heap test).
- **The debug tooling** (the type-checked minimum; the draw is section 3's): the Graph data tab's fields (`states` and `bones` as name lists, a Margin folder of Head / Hands / Feet that shows a one-number margin on each and writes the object on an end's edit, a default leaving its key out; `MARGIN_LABELS`), an AnimState's rename going through a `LIMB_CLAMP`'s `states` on its layer (`renameState`), the Animation section's line ("weight 1.00 · L hand +4.2 cm · head +1.0 cm", "every end over its margin", "no floor") and its Draw hint.
- **Tests (section 1):** `LimbClamp.test.ts` on the test rig's new `humanoidFull` (`AnimGraphTestRig.ts`: the toes humanoid with a neck, a head and hanging arms; its clip `bow`, the spine level 0.4 m up, the neck 30° under it): a hand through a raised floor lifted onto its margin with its x, z and rotation kept and the elbow bent; the margin's forms; the weight, the states' share through a crossfade, weight 0; past the reach pulled in at the height wanted; the head by the neck and its 60° cap; the feet and toes over their rest heights, on a slope; no character, no hit, a rig without arms; out of order refused; no allocation. `AnimGraphCompile.test.ts`, `AnimationSchema.test.ts`, `_dbg__AnimationEditorGraphDataTab.test.ts` (every key a field; the margin's edits), `_dbg__GraphEdit.test.ts` (the rename).

**As built (section 2, `floor: 'CASTS'` and the `FOOT_IK`'s floors):**

- **The keys** (`AnimLimbClampDef`, the schema, the Graph data tab): `floor` (`'RAY'` default, `'CASTS'`), `castUp` (0.5 m), `castDown` (1 m: an end higher over any floor needs no clamp). No `floorHalfLife`: the clamp's floors aren't eased (a clamp is a limit; an eased floor would let an end through a step for a few frames). The compile's floor keys are one helper with `FOOT_IK`'s (`compileFloor`; `FOOT_IK`'s problems and defaults unchanged).
- **Each end's floor** (`LimbClamp.ts`' `writePlanes`, by `LIMB`), the first that applies: a foot's casting `FOOT_IK`'s eased plane for its side while that has one (`IK_PLANE`, this frame's when the `FOOT_IK` runs before; with either floor, so the plan's "or a foot's cast where there's one"), and the foot isn't cast then; with `CASTS` the end's own support as a plane (`FootModifiers.ts`' new `writeSupportPlane`, the steep-normal and 1 m rules `FOOT_IK`'s floors now share with it); a cast answered with a miss is no floor within `castDown`: lift 0, not the floor ray's plane; else (no answer yet, a support from before a teleport, no physics body: `isCasting`, now exported) the floor ray's plane; else none (NaN).
- **The casts:** `AnimModifierInstance.casts` holds a `LIMB_CLAMP`'s five `FootCast`s (one per end, by `LIMB`; `createModifierCasts`), each clamped, mapped end not on a `FOOT_IK`'s floor queued from the pose before any end moves (a hand at its wrist, the head at its bone's origin, a foot at its heel, ball and toe tip when the rig has toes) and flushed as `castFeet` does: `MAIN_THREAD` at once, `WORKER_THREAD` in the runtime's `endFrame` batch with the feet's, read a frame late. `applyLimbClamp` takes the world now.
- **Tests:** `LimbClamp.test.ts`' `CASTS` block on the stub physics world (`FootModifiers.test.ts`' scripted ground): a step under one hand lifting it alone, the floor ray's plane not read; a miss past `castDown` no lift under a higher floor ray, within it its own floor; no body, no casts, the plane; a foot on a casting `FOOT_IK`'s floor with either clamp floor and not cast (its batch only the hand's ray); `WORKER_THREAD`'s one batch with the feet's, a frame late; no allocation against the floor ray's frames. `AnimGraphCompile.test.ts`, `AnimationSchema.test.ts`.

### Phase 4: The toolkit graph and the scenes
- The graph's modifiers, the gym's stairs (feet-only steps under its ramp, which keeps its group-less shape for the body: its hashes checked), the terrain showcase's rocks (its player as the mannequin), the animation showcase's stage; an input script for the gym's stairs (a walk up and down). Phase 0's spike run again on the real casts, then removed.

### Phase 5: Hub
- Pose modifiers (`floor`, the casts, `LIMB_CLAMP`), Humanoid locomotion (the feet on stairs), the Characters page (what a controller reports for the feet), the figures in Performance.

### Phase 6: Versions, changelog, done

## Verification

- `yarn test`; `yarn verify:scenes --only thirdPersonGymScene,animationShowcase,characterCourse` in both worker targets (the scene runner's configurations), the baselines updated for the feet on stairs.
- The probe hash of the gym is unchanged with the casts on (they're queries only).
- The bench's `characters` path, for the casts' cost a character in both targets.

## Open questions

1. ~~A sphere cast's radius against the toes' and heels' two rays.~~ Phase 0: three rays (heel, ball, toe tip), no sphere.
2. Whether the drift's height should follow the lower foot by default on stairs (smoother) or keep the body's floor (steadier on rubble).
