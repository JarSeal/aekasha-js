Status: draft | not-implemented
Category: Animation, Characters, Physics
Epic: p400_procedural-animation-ik-and-ragdoll.md
Blocks: p407_powered-ragdoll-and-hit-reactions.md
Related: `src/_engine/features/physics/CLAUDE.md` (impulse and multibody joints, joints in JSON, interaction groups, the probe), `src/_engine/features/character/CLAUDE.md` (`setControlMode`, `TUMBLE`, `GET_UP`, the capsule), `src/_engine/features/animation/CLAUDE.md` (The tilt's `UPRIGHT`, the switches' `FROZEN` and `INERTIALIZE`, `SkinnedBounds.ts`), `docs/issues/i250_rapier-joint-on-disabled-bodies-panics.md`, p428_character-determinism-in-worker-targets.md (a simulated ragdoll in the worker targets), p421_kinematic-character-controller.md (a ragdoll on a KCC character), p990_follow-ups-from-done-plans.md (Animation: where Bounds that follow the pose came from)

# Ragdoll — Plan

## Goal

Characters that fall as bodies and get back up. This plan covers:

- a ragdoll body plan per rig, made from its roles (p400 D8);
- jointed bodies with cone, twist and hinge limits (D6: impulse joints);
- the blend from animation into the ragdoll and back through a get-up chosen by the body's facing (D9);
- the character's hand-off (D10);
- death clips ending in a ragdoll;
- the visual-only ragdoll p385 left for tumbles and landings.

There are two modes (D7, the user's decision): `VISUAL` (presentation, may be powered: p407) and `SIMULATED` (a world object, deterministic on `MAIN_THREAD`, unpowered).

## Scope

- **The Physics API:**
  - the spherical joint's per-axis angular limits and motors (`setAxisLimits(axis, min, max)`, `configureAxisMotor*`; the raw set's `jointSetLimits` and `jointConfigureMotor*`) on `JointAPI` in both worker targets;
  - the joint JSON's `limits` and `motors` per axis (p845's `joints`);
  - the probe's exclusion flag for a body (`excludeFromProbe`, as characters are left out);
  - the collision groups `RAGDOLL_VISUAL` (static and fixed only) and `RAGDOLL` (the world, not its own capsule).
- **The body plan** (D8):
  - `createRagdollPlan(rig, skinnedGeometry, opts)` (three-free where it can be: the vertices skinned by the rest pose come from `SkinnedBounds.ts`' `skinPositions`) gives a capsule per segment (pelvis, spine pieces, head, upper and lower arms, hands, upper and lower legs, feet), its joint by role, the limits (p401's), the masses by segment fractions;
  - the rig JSON's `ragdoll` overrides per segment;
  - cached per rig;
  - the animation editor's Skeleton tab draws it and edits the overrides.
- **The ragdoll instance:** `startRagdollAsync(entityId, { mode, from?, impulse?, world? })` and `stopRagdoll(entityId, { getUp?, blendTime? })` on `aekasha/animation`:
  - the bodies placed at the shown pose's bones with their velocities (the bones' motion over the last frame);
  - the joints made (or the pool enabled: Phase 0);
  - the `RAGDOLL` modifier reading the bodies' interpolated transforms into the pose, its weight eased;
  - the instance root following the pelvis.

  A `SIMULATED` start is made at the step (`APP_PHYSICS_STEP`), from step-clock state.
- **The character's hand-off** (D10): `PHYSICS_ONLY` with the capsule disabled (`SIMULATED`) or held (`VISUAL`). The get-up:
  1. the ragdoll's pose snapshotted;
  2. the get-up clip by the pelvis's facing (`GetUp_Front`, `LayToIdle`; a side's if the library has one);
  3. the capsule placed under the pelvis at the get-up's end facing;
  4. the graph's `FROZEN` / `INERTIALIZE` switch from the snapshot into the get-up;
  5. back to `CONTROLLED`.

  The toolkit graph gains `ragdoll` (an AnimState holding the snapshot) and its rows to the get-ups. A character asset's `ragdoll` key (`{ mode, onTumble?, onDeath? }`) opts in.
- **The visual-only ragdoll for tumbles** (p385): with `onTumble: 'VISUAL'`, the dynamic controller's tumble shows a `VISUAL` ragdoll in place of `Tumble_Loop`. The capsule tumbles as before (the simulation unchanged, so the path hashes hold), the ragdoll lies where the capsule ends, and the get-up is the same.
- **Death:** `startRagdollAsync` at a death clip's notify (`ragdoll`), so a death clip plays its fall and hands over, or straight away; a dead ragdoll stays (or sleeps and is frozen to a static pose by the tiers).
- **Bounds that follow the pose** (p990's Animation, from p382): a ragdolling instance's sphere comes from its bodies (and, for any instance that asks, from a few key bones), so a limb far from the rest pose isn't culled. (p990's entry moved into p400 when the epic was written.)

## Non-goals

A powered ragdoll and hits (p407). A powered `SIMULATED` ragdoll (p400's Later). The worker targets' determinism for `SIMULATED` (p428).

## Phases

### Phase 0: The spike (Risks 1, 2 and 6)
- **Joint stability:** a hand-made 13-body ragdoll on spherical impulse joints with per-axis limits through the raw set, dropped, piled (three) and lying in the gym, in all three targets: no jitter at rest, no explosion, within its limits. Solver iterations and masses noted.
- **The hash:** the gym's probe hash with and without a `VISUAL` ragdoll lying in a corner, all three targets. If it differs, try a second Rapier world for visual bodies, stepped with the first, and measure its cost.
- **i250 on 0.21:** a pool of jointed bodies disabled since the load, then enabled at a step, against the same bodies made at that step. Check the other joints' solve and the determinism in both, and pick pooled or created.
- **Multibody:** check the newest `@dimforge/rapier3d-compat` for multibody motors and limits and record it; an upgrade is its own change.
- Each verdict is recorded here, and the epic's D6 / D7 are updated if one changes.

#### Grounding (2027-01-01, on `main` after p405's merge)

- **Rapier:** `@dimforge/rapier3d-compat` 0.21.0, pinned (`package.json`), is still the newest release (npm: only canary builds after it, the last `0.0.0-b716d37-20260925`, the release's own day). Its multibody surface: `RawMultibodyJointSet` has the limits' getters (`jointLimitsEnabled`, `jointLimitsMin`, `jointLimitsMax`) and no setter and no motor; `MultibodyJoint` and its subclasses are getters only. So the installed build already answers the multibody bullet "no"; what's left is rapier.js's unreleased work (Section 4).
- **The spherical impulse joint in Rapier JS:**
  - `JointData.spherical(anchor1, anchor2)` goes to the raw joint with its anchors only (`intoRaw`: `RawGenericJoint.spherical(a1, a2)`; `frame1` / `frame2` are read by `fixed` alone), so a spherical joint's frames are the bodies' own at the create. `ImpulseJoint.setLocalFrame1` / `setLocalFrame2(anchor, rotation)` (raw `jointSetLocalFrame1/2`) set them after.
  - Per-axis limits are the raw set's only: `RawImpulseJointSet.jointSetLimits(handle, axis, min, max)` (`JointAxis.AngX` 3, `AngY` 4, `AngZ` 5). `SphericalImpulseJoint` wraps the motors per axis (`configureMotorModel(axis, …)`, `configureMotorPosition(axis, …)`, `setMotorMaxForce(axis, …)`) but not the limits.
  - Revolute: `JointData.revolute(a1, a2, axis)` (one axis in both bodies' frames); JS also has `revoluteWithAxes(a1, a2, axis1, axis2)`, which our params don't reach.
  - **So Phase 1's scope misses the frames:** the axis limits are about the joint frame's axes (twist about its x), so `SPHERICAL` needs `frame1` / `frame2` (as `FIXED` has), or every body would have to be made with its x along its bone.
- **The engine's joints:** `JointParams`' `SPHERICAL` is `{ anchor1, anchor2 }` (`types/PhysicsJointTypes.ts`). `toJointData` / `createJoint` (`backends/rapier/RapierJoints.ts`) are the one path of both targets (the params cross the worker as data). `createImpulseJointOnDisabled` enables a disabled body for the insert and disables it again (i250's workaround). `EngineJointProxyAPI`'s `asUnitJoint` throws the limits and motors for anything but revolute and prismatic.
- **The world settings:** `AppConfig.physics` has `solverIterations` 10, `internalPgsIterations` 1 and `timestep` 60 (`src/CONFIG.ts`), per world in both targets, editable in the Physics API tab.
- **The groups can't say "static and fixed only".** A group filter knows groups, not body types. The gym's dynamic props and its ground both have Rapier's default groups (in and filtering all 16); only characters are apart (`CHARACTER` alone, `RESERVED_INTERACTION_GROUPS`: 15-13, `RAGDOLL` 12 named in a comment only). So `RAGDOLL_VISUAL` as a group keeps a ragdoll off the capsules and nothing else. What can keep it off dynamic bodies is Rapier's contact-pair hook: `PhysicsHooks.filterContactPair(c1, c2, b1, b2)`, asked only for a pair where a collider has `ActiveHooks.FILTER_CONTACT_PAIRS`, passed as `world.step(eventQueue, hooks)`. The backend steps with no hooks today (`RapierWorld.ts`). A `null` refuses the pair: no contact, no island link.
- **The probe** (`debug/_dbg__PhysicsDeterminism.ts`) hashes every dynamic body (keyed by app id, else creation order) and splits out characters by entity (`getCharacters`). Nothing else leaves a body out. A body's user data reads in both targets (`getUserDataSync`, the proxy's copy).
- **The gym** (`thirdPersonGymScene.ts`) is built in a fixed order, and "every body and collider before keeps its handle (the props' tumbles depend on the contact pairs' order)": anything the spike adds goes after the stair steps, the last bodies. `ARE_CHARACTERS_ENABLED` is a `const` (true). The scene runner has `@course` (600 steps) and `@stairs` (570), its hash `unstableHash` in `workerSab` and `workerMsg` (the characters, p428). So a hash in all three targets needs the characters off, by a URL param. `sameHashAs` is a scene's setting only (`sceneSelect.ts`' `getRunSettings` gives a variant four of its own, not that one). `_dbg__PhysicsStressTest.ts` is the pattern: a gym `_dbg__` module `import()`ed behind `IS_DEBUG_ENV`.
- **i250** on 0.21.0: the repro steps fine, and the second symptom (other joints mis-solved with disabled jointed bodies about, `WORKER_THREAD` timing) is unchecked. The workarounds stay (`toJointSafeTier`, `createImpulseJointOnDisabled`). A pooled ragdoll is exactly that case. A create inside a step is synchronous only on `MAIN_THREAD` (`createPhysicsEntity` runs its `*Sync` form). On `WORKER_THREAD` it's a request answered a frame or more later (Risk 6, p428).
- **The limits to copy** (`HUMANOID_JOINT_LIMITS`, `graph/JointLimits.ts`, degrees): swing-twist, an elliptical cone of two half-angles about the bone plus a twist range. Spine `[60, 35]`, ±40; neck `[60, 35]`, ±50; head `[65, 35]`, ±65; upper arm 120, ±90; upper leg `[130, 90]`, ±45; foot `[95, 55]`, ±50; the hinges lower arm `X` -15..155 and lower leg `X` -10..160. Rapier's spherical joint limits each axis apart (AngX the twist, AngY and AngZ the swing's parts): how well two axis ranges hold a cone past large swings is Risk 1's question.
- **Spike precedent:** `devTools/bench/hlodSpike.ts`, `batchedMeshSpike.ts` and their scenes' `_dbg__` modules, gated by URL params and kept on `main` after their verdicts.

#### Decided (the spike's setup)

- **S1. Throwaway.** The engine seam (S2) is marked `// p406 Phase 0 spike`: Phase 1 reshapes it into the API or the verdicts revert it. The spike's tools stay as `hlodSpike`'s did (Phase 8 deletes them unless they're still worth a run). Nothing public, no Hub, no versions.
- **S2. The engine seam,** in the backend, so it runs the same in both targets:
  - `SPHERICAL`'s optional `frame1`, `frame2` (set by `setLocalFrame1/2` right after the create) and `axisLimits` (`{ axis: 'ANG_X' | 'ANG_Y' | 'ANG_Z', min, max }[]`, the raw `jointSetLimits`);
  - the probe leaves out a body whose user data has `excludeFromProbe: true`, reported beside the characters (Phase 1's flag, spike form);
  - the visual filter: a collider param `visualRagdoll` (a ragdoll number) turns on `FILTER_CONTACT_PAIRS`, and the backend steps with one hooks object (made once, passed only while a visual collider exists). It refuses a visual collider's pair with a dynamic body outside its own ragdoll, and passes the rest (`COMPUTE_IMPULSE`).
  - The revolute joints use the existing `setLimits`; the solver settings are the world's own.
- **S3. The hand-made ragdoll** (`ragdollSpikeLayout.ts` in the gym's folder: plain data and maths, no three and no engine, so the Node sweep and the gym build the same one). 1.75 m, 70 kg, standing, arms down.
  - **13 capsules and their masses** (de Leva's fractions, %): pelvis 11.17; chest 32.29 (the upper and middle trunk); head 6.94; upper arms 2.71; lower arms with the hands 2.23; upper legs 14.16; lower legs 4.33; feet 1.37.
  - **12 joints:**
    - spherical at the spine, neck, shoulders, hips and ankles: each frame's x along the bone, AngX the twist and AngY / AngZ the swing half-angles, the limits from `HUMANOID_JOINT_LIMITS` (the spine's for pelvis-chest);
    - revolute at the elbows and knees (lateral axis, the hinges' ranges).
  - Contacts between joined bodies off, the rest on. The colliders in `RAGDOLL` (12), filtering all but `CHARACTER`.
- **S4. What every run measures,** from the synced transforms on the main thread (so the same in all three targets), logged as a `[RagdollSpike]` table at fixed steps:
  - the peak speed of any body;
  - each joint's worst limit excess: the relative rotation's swing against its cone and its twist against its range (p401's decomposition), in degrees, at the peak and at rest;
  - each joint's anchor gap (cm);
  - at rest (the last 2 s of 10 s lying), the largest linear and angular speed, and the bodies asleep.
- **S5. The Node sweep** (`devTools/bench/ragdollSpike.ts`): raw Rapier 0.21.0 in Node, the same layout, S4's table and the step's time.
  - The cases: a drop from 2 m, a pile of three, lying.
  - The settings: solver iterations {4, 10, 20} × internal PGS iterations {1, 2, 4}.
  - The masses: de Leva's; uniform (5.4 kg each); de Leva's with the feet and lower arms halved (the worst ratio).
  - It picks the settings and masses the gym then confirms.
- **S6. The gym runs.**
  - `?ragdollSpike=<case>` (`drop`, `pile`, `visualCorner`, `visualProps`, `pool`, `create`) and `?gymCharacters=off`, both read by the gym. The first `import()`s `_dbg__RagdollSpike.ts` behind `IS_DEBUG_ENV`, its bodies made after the stair steps.
  - The scene runner's spike variants (Section 3) compare the hashes.
  - A variant-level `sameHashAs` (`getRunSettings`, tested), kept for Phase 3's permanent check (this plan's Verification: "the gym's unchanged with a `VISUAL` one").

**What each verdict needs:**

- **V1, joint stability (Risk 1)** passes when the Node sweep and the gym's `drop` and `pile` in all three targets, at solver iterations ≤ 10 (the default; more is recorded as a per-world cost), show:
  - no body over 30 m/s;
  - limit excess under 10° at the peak and under 3° at rest;
  - anchor gaps under 1 cm at rest;
  - every body asleep within 5 s of landing, or under 1 cm/s and 0.05 rad/s.

  If the axis limits don't hold the cones, the fallback is the epic's: a swing cone from motors, or the limits on a `GENERIC` joint's frame reworked. Its cost is recorded.
- **V2, the hash (Risk 2)** passes when `visualCorner` (a `VISUAL` ragdoll lying in the ground's corner, 90 m out) and `visualProps` (one dropped onto the props, refused by the hook) hash as the base run (no ragdoll, characters off) in all three targets at 600 steps, with the ragdoll's bodies left out. On `MAIN_THREAD` with characters, `@course` with a `visualCorner` ragdoll also keeps its character paths. If it differs, a second Rapier world for the visual bodies gets its own section (the statics it needs copied in, stepped after the first) and its cost.
- **V3, i250 (pooled or created)** compares two cases, each with a second ragdoll lying enabled from the load as "the other joints":
  - `pool`: a `SIMULATED` ragdoll made in the load and disabled before the first step, then enabled at step 300 by an `APP_PHYSICS_STEP` system, its poses and velocities set then;
  - `create`: the same bodies and joints made at step 300 (synchronous on `MAIN_THREAD`).

  Pooled wins if it's clean: no panic, the other ragdoll stays at rest (S4's rest figures over 600 steps), the same hash on every visit in all three targets, and a 5-minute `WORKER_THREAD` soak without a rise or a fling. That also gives the worker targets a `SIMULATED` start at a known step (p428's help). Otherwise created (`MAIN_THREAD` only, as D7 promises). i250 gets the second symptom's result either way.
- **V4, multibody:** the 0.21.0 surface (above) and rapier.js's unreleased changes recorded. D6 stands unless a release has multibody limits and motors.

The verdicts go under Verdicts below. The epic's D6 / D7 and Risks 1, 2 and 6 change if one does, and i250 gets its 0.21.0 result.

#### Sections

1. **The seam and the sweep.** S2 in the backend, with one `EngineRapier.test.ts` case for the frames and axis limits so the seam is known to reach Rapier. Then S3's layout and S5's Node sweep. **Stop:** the sweep's table, and the settings and masses it picks.
2. **The ragdoll in the gym.** `_dbg__RagdollSpike.ts`, the two URL params, the `drop` and `pile` cases, S4's table in the console. **Stop:** you look at it in the three targets (dev server, the Physics tab's boot overrides), and V1.
3. **The hash.** The `visualCorner` and `visualProps` cases, the hook, the variant-level `sameHashAs`, the spike variants in `scenes.config.ts`, the runs in all three targets (in the background, with a `tail -f`). **Stop:** V2, and whether the second world is needed.
4. **i250 and multibody.** The `pool` and `create` cases, their runs and the soak; rapier.js's unreleased changes. The verdicts written here, and the epic and i250 updated. **Stop:** V3 and V4, and whether Phase 1 goes ahead as planned (with Phase 1's scope gaining `SPHERICAL`'s frames and the visual filter hook).

#### Verdicts

(Written by Sections 1-4.)

### Phase 1: The Physics API
- The axis limits and motors, the JSON, the probe flag, the groups; their tests in both targets (`PhysicsFacade.test.ts`, `PhysicsWorkerRequests.test.ts`, `ScenePhysicsJoints.test.ts`).

### Phase 2: The body plan
- `createRagdollPlan`, the rig JSON's `ragdoll`, the defaults, the Skeleton tab. Tests: the plan on the three humanoid rigs (segment sizes against the mesh, masses summing to the total).

### Phase 3: The ragdoll and `RAGDOLL`
- The start and stop, both modes, the modifier, the root following the pelvis, the bounds. Tests on real Rapier (`MAIN_THREAD`): a fall, the pose read back, `SIMULATED`'s path the same on every run.

### Phase 4: The hand-off and the get-up
- The control mode, the capsule, the snapshot, the get-up by facing, the toolkit graph's `ragdoll` AnimState, the character asset's key.

### Phase 5: Tumbles and deaths
- `onTumble: 'VISUAL'`, the death clips' notify, the dead ragdoll's sleep.

### Phase 6: The `ragdoll` example
- `src/app/examples/ragdoll/`: a character knocked down (a push), lying, getting up; a death; a `SIMULATED` body falling on crates. The scene runner's configurations.

### Phase 7: Hub
- The Animation page's Ragdolls section, the Characters page (the hand-off), the Physics page (the spherical joint's axis limits and motors), the `ragdoll` example page.

### Phase 8: Versions, changelog, done
- The engine, toolkit and app minors (p400 D14); the PR is the `p406-p407_ragdoll` branch's after p407.

## Verification

- `yarn test`; `yarn verify:scenes --only ragdoll,thirdPersonGymScene,physicsJson` in the three targets; the probe hashes of the gym and `physicsTiers` unchanged with no ragdoll, and the gym's unchanged with a `VISUAL` one (Phase 0's verdict); `yarn verify:baselines`; `yarn sbp` (the ragdoll code a lazy chunk).

## Open questions

1. Pooled or created bodies (Phase 0).
2. A side get-up: the clip library has none; a third choice would be a gap clip.
3. A `VISUAL` ragdoll's capsule: held where the ragdoll fell, or carried along under the pelvis (so a camera rig on it follows)?
