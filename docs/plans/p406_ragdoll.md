Status: in progress | Phases 0-5 implemented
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

### Phase 0: The spike (Risks 1, 2 and 6) — done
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

**Section 1: the seam and the Node sweep (2027-01-01).**

What was built:
- S2's seam, backend only. `SPHERICAL`'s `frame1`, `frame2`, `axisLimits` (`RapierJoints.ts`); the collider param `visualRagdoll` with its contact-pair hook (`RapierEvents.ts`, asked in `RapierWorld.ts`' `step`); the probe's `excludeFromProbe`. `EngineRapier.test.ts` checks three things:
  - the frames and limits reach Rapier;
  - a limited pendulum stays inside ±0.3 rad where a free one swings past 1;
  - a visual ball passes through a dynamic box onto the ground, meets its own ragdoll and not another.
- S3's layout: `ragdollSpikeLayout.ts`, in the gym's folder, import-free, listed in `devTools/engineImports.test.ts`.
- S5's sweep, `devTools/bench/ragdollSpike.ts`. Beyond the plan, it gained:
  - `--seeds` (each row is N runs, the case turned about y);
  - `--limit-sets`, `--swing-caps`;
  - `--angular-dampings`, `--joint-frictions` (a velocity motor toward 0 on each axis);
  - `--inertia-floors`, `--hz`.

  Each row reports two limit figures: `axis°`, past Rapier's own limits, and `cone°`, past p401's. It also reports "pump", the runs where a body still turns over 1 rad/s at rest.

Findings about Rapier 0.21.0:
- **Rapier JS passes physics hooks only to its step with events.** `world.step(undefined, hooks)` never calls them. The backend makes its event queue only once a collider has active events, so the seam makes one while a visual collider exists. Phase 1 keeps this.
- **A spherical joint comes back as a plain `ImpulseJoint`.** So its per-axis motors (`SphericalImpulseJoint`'s) aren't on the object: they go through the raw set (`jointConfigureMotorVelocity(handle, axis, …)`), as the limits do.
- **Rapier's per-axis limits are a box, not p401's cone.** Each axis limits the joint quaternion's component against `sin(limit / 2)`. A box's corners reach past the ellipse: lying ragdolls settle with their ankles 31° outside `[95, 55]` while inside Rapier's limits.
- **Large per-axis ranges feed energy in.** With p401's full ranges (hips ±130°, shoulders ±120°, ankles ±95°), 4-11 of 8-16 drops end with a body still spinning at 10-16 rad/s. This holds at every setting tried: 4/10/20 solver iterations × 1/2/4 PGS iterations, 120 Hz, inertia floors of 0.01 and 0.03 kg·m², and joint friction of 0.05-2.

  The swing cap is what cuts it. At cap 180/90/70/45°, with angular damping 2 and joint friction 0.5, 6/3/1/0 of 16 drops pumped. Likely why: the constraint is on `sin(θ / 2)`, whose slope `½cos(θ / 2)` falls toward 0 as a joint nears 180°.
- **Free axes of thin limbs never settle.** With no limits, a foot (0.96 kg, a 4.5 cm capsule) spins up to 47 rad/s about its own length and rolls on the floor like a wheel. Rapier has no rolling resistance. With limits, an arm bounces its ±90° shoulder twist from limit to limit at up to 12 rad/s. Body angular damping settles both (2: most runs, 5: all). Joint friction alone doesn't.
- **The mass ratio matters.** `UNIFORM` passes where `DELEVA` (a 22.6 kg chest on a 0.96 kg foot) and `LIGHT_LIMBS` don't.

The sweep's figures, 8 seeds a row, 10 s a run, Node on this machine. The µs is a 60 Hz frame's stepping for 13 bodies (39 in `pile`).

| Setup | drop: pass, pump, peak axis° | pile: pass, pump | lie: pass | µs (drop / pile) |
|---|---|---|---|---|
| As planned (full ranges, no damping), 10 × 1, `DELEVA` | 0/8, 6, 49° | 3/8, 3 | 8/8 (31° outside the cone at rest) | 108 / 231 |
| As planned, 10 × 4, `UNIFORM` | 5/8, 0, 13° | 6/8, 3 | 8/8 | 48 / 353 |
| Cap 45°, damping 2, friction 0.5, 10 × 4, `DELEVA` | 6/8, 0, 15° | 7/8, 1 | 8/8 | 60 / 228 |
| Cap 45°, damping 2, friction 0.5, 10 × 1, `UNIFORM` | 8/8, 0, 4° | 8/8, 0 | 8/8 | 51 / 102 |
| Cap 45°, damping 2, friction 0.5, 10 × 4, `LIGHT_LIMBS` | 8/8, 0, 7° | 7/8, 1 | 8/8 | 80 / 401 |

**V1 from the sweep:** not met with p401's ranges on Rapier's per-axis limits. It is met with swing ranges of 45° or less per axis, angular damping 2 and joint friction 0.5, at the default 10 solver iterations (`DELEVA` needs 4 PGS iterations for 6/8). A 45° cap is too tight for a hip or a shoulder. So V1 depends on the open question below, and Section 2 runs the gym with both setups to compare.

Open question (for review): the large joints' ranges.
- a) Accept Rapier's limits with small ranges. Centre each joint's frame on its anatomical range (a hip's flexion -20..120° is ±70° about 50°), rotating `frame1` by the centre, and test whether ±70° holds.
- b) A cone of our own over Rapier's box: the epic's fallback, a motor toward the cone's edge set each step when a joint is outside it. Step code, deterministic on `MAIN_THREAD`.
- c) Both: centred frames first, and b) only if a) still pumps.

Either way Phase 1 gains:
- `SPHERICAL`'s frames;
- per-axis joint friction (velocity motors through the raw set);
- the event queue for hooks.

The plan's masses (de Leva's) need `angularDamping` on the ragdoll's bodies.

**The answer: c), and a) holds (2027-01-01).** The sweep gained two limit sets:
- `ANATOMICAL`: asymmetric ranges per joint, the right side's AngZ mirrored. Degrees, as AngX twist / AngY / AngZ (a limb hanging down swings back for +AngY; AngZ turns toward +x):
  - spine ±30 / -30..50 / ±30; neck ±60 / -45..50 / ±35;
  - shoulder ±60 / -120..45 / -20..90 (left);
  - elbow and knee hinges 0..145;
  - hip ±40 / -120..20 / -25..45 (left);
  - ankle ±25 / -20..50 / ±25.
- `ANATOMICAL_CENTRED`: the same ranges with the parent's frame turned to their centre (the hinges' too, through their frames). Each axis is then ± its half range about 0: the largest Rapier meets is the shoulder's AngY, ±82.5°.

Extreme poses check the signs: a hip flexed 110° forward is inside, 110° back is 90° out; a hyperextended knee is out by its 20°.

The figures (16 seeds a row, 10 solver iterations, joint friction 0.5):

| Limits, masses, PGS, damping | drop: pass, pump, peak axis° | pile: pass | lie: pass |
|---|---|---|---|
| `ANATOMICAL`, `DELEVA`, 1, 2 | 1/16, 0, 19° | 16/16 | 16/16 |
| `ANATOMICAL`, `DELEVA`, 4, 2 | 15/16, 1, 8° | 15/16 | 16/16 |
| `ANATOMICAL_CENTRED`, `DELEVA`, 1, 2 | 2/16, 2, 17° | 16/16 | 16/16 |
| `ANATOMICAL_CENTRED`, `DELEVA`, 4, 0 | 16/16, 0, 8° | 15/16 | 16/16 |
| `ANATOMICAL_CENTRED`, `DELEVA`, 4, 2 | 16/16, 0, 9° | 16/16 | 16/16 |
| the same without joint friction | 15/16, 0, 8° | 16/16 | 16/16 |
| `ANATOMICAL_CENTRED`, `UNIFORM`, 1, 2 | 16/16, 0, 6° | 16/16 | 16/16 |

So the pumping came from the large ranges: anatomical ones fix most of it, and centring the rest.

**The setup the gym confirms (Section 2):**
- `ANATOMICAL_CENTRED` with de Leva's masses;
- angular damping 2 on the bodies and joint friction 0.5;
- 10 solver iterations and 4 internal PGS iterations, about 90-115 µs a 60 Hz frame for 13 bodies in Node.

The PGS iterations are a world setting, so a ragdoll's world steps every body with 4. With closer masses (`UNIFORM`), 1 passes too. So Phase 2's body plan may trade some realism in the masses for the world's cost. That's Phase 2's call, with the gym's figures.

"pump" now reads the run's last sample: the rest window's first second caught lying ragdolls still settling.

What this asks of the later phases:
- **Phase 1:** `SPHERICAL`'s and `REVOLUTE`'s frames; per-axis joint friction; the event queue for hooks.
- **Phase 2:** the body plan's limits are anatomical ranges per axis with the frames centred on them, not p401's symmetric cones. The rig JSON's `ragdoll` overrides give them per segment, and D4's limits are only a fallback. p401's cone is still what the animation's IK holds, and the ragdoll's box reaches up to 31° past it (the `cone°` column).

**Section 2: the ragdoll in the gym (2027-01-01).**

What was built:
- `_dbg__RagdollSpike.ts` in the gym's folder, `import()`ed by the gym's scene file in the debug env only, after the stair steps (so the gym's own bodies keep their handles). It makes S3's layout through the public API: `createPhysicsEntity` per segment (in `RAGDOLL`, group 12, filtering all but `CHARACTER`; the segments' angular damping), then `createJoint` per joint (contacts off; a revolute's limits and `configureMotorVelocity(0, friction)`; a spherical's frames, axis limits and friction through the seam). It sets the world's internal PGS iterations, and an `APP_POST_PHYSICS` system logs S4's figures at 5 s and 10 s of the physics clock: a `console.table` and a `[RagdollSpike] figures {…}` JSON line. The system removes itself when the scene changes.
- The seam gained `axisFriction` on `SPHERICAL` and `frame1` / `frame2` on `REVOLUTE` (the centred hinges), both through `toWireJointParams`.
- The URL params (debug env): `ragdollSpike=drop|pile`, `ragdollSpikeSetup=tuned|plan` (tuned by default: Section 1's setup; plan: p401's full ranges, no damping or friction, the world's PGS as configured), `ragdollSpikePgs=<n>`, `ragdollSpikeSeed=<n>` (the case turned by n × 45° about y), `gymCharacters=off`.
- `devTools/bench/ragdollSpikeGym.ts`, the driver: one page per case × setup × target × seed on the Windows Chrome (the verify server and browser), the target by the Physics tab's boot override, each page's 10 s figures printed as a line.

The figures, 10 s a run, peak and rest as S4's:

| Case, setup | Targets | At rest at 10 s | Peak past Rapier's limits | Peak speed |
|---|---|---|---|---|
| drop, tuned, 8 seeds | `mainThread` | 8/8 | 7.6-8.4° (an ankle) | 6.2-7.6 m/s |
| drop, plan, 8 seeds | `mainThread` | 8/8 | 10.3-24.3° (hips, spine, ankles) | 9.1-9.2 m/s |
| pile, tuned, 8 seeds | `mainThread` | 8/8 | 0.4-4.4° | 6.1-10.0 m/s |
| pile, plan, 8 seeds | `mainThread` | 6/8 (#3 and #5 still turning 0.7-1.0 rad/s; #6 moved in the rest window, still by 10 s) | 2.8-32.6° | 6.4-8.1 m/s |
| each case and setup, seed 0 | all three | the same | the same | the same |

- **The three targets give the same figures**, to every printed digit, for each case and setup (12 of 12 pages). The ragdoll through the public API steps alike on `MAIN_THREAD` and on the worker with and without SAB. The hash is Section 3's.
- **The gym confirms the sweep.** The tuned setup settles every drop and pile, no joint more than 8.4° past its limit at the impact and under 0.1° at rest, the gap at the joints under 0.1 mm. The plan's setup settles the drops in the gym (the sweep's didn't: the gym's floor friction differs from the sweep's), but its piles still turn at 10 s in 2 of 8, and its joints go up to 32.6° past their limits.

**V1: met** with Section 1's setup (`ANATOMICAL_CENTRED`, de Leva's masses, angular damping 2, joint friction 0.5, 10 × 4 iterations), in the gym and in all three targets. Not met with the plan's setup (p401's full ranges), so Phase 2's body plan takes the anatomical ranges and their centred frames.

**Section 3: the hash (2027-01-01).**

What was built:
- The `visualCorner` and `visualProps` cases in `_dbg__RagdollSpike.ts`. A visual ragdoll's colliders carry `visualRagdoll` (its number) and its bodies the user data `excludeFromProbe`.
  - `visualCorner`: lying on its back in the ground's corner, at (90, 90).
  - `visualProps`: dropped from 2 m through the cube and the two Suzannes as they fall, at (3, 2.5).

  Both use the tuned limits, damping and friction, but keep the world's own PGS iterations (1). So their base run is the gym with no ragdoll param. `?ragdollSpikeHook=off` leaves `visualRagdoll` out but keeps `excludeFromProbe`, to see the check fail.
- A variant's own `sameHashAs` (`scenes.config.ts`' `SameHashAsSetting`). It replaces the scene's and may be limited to some `configs`. Where both runs have a characters' path hash (`MAIN_THREAD`), the paths must be equal too. It is read through `sceneSelect.ts`' `getRunSameHashAs`, the start's check covers the variants' run names, and `sceneSelect.test.ts` has three new cases.
- The gym's spike variants, kept for Phase 3's permanent check, all with `debugger: false`:

  | Variant | Params | `sameHashAs` |
  |---|---|---|
  | `spikeBase` | `gymCharacters=off` | none |
  | `spikeVisualCorner` | `gymCharacters=off`, `ragdollSpike=visualCorner` | `@spikeBase` |
  | `spikeVisualProps` | `gymCharacters=off`, `ragdollSpike=visualProps` | `@spikeBase` |
  | `spikeCourseVisual` | `ragdollSpike=visualCorner`, the course's input script | `@course`, `mainThread` only (the course's worker hash is p428's) |
- The driver (`ragdollSpikeGym.ts`) takes the visual cases and prints a page error's stack.

A bug the first run found: **the contact-pair hook can't call into Rapier.** During the step, any call into the world throws ("recursive use of an object detected which would lead to unsafe aliasing in rust"), here the other body's `isDynamic()`. Rapier reads a throwing hook as a refused pair, so every pair was refused, the gym's fixed ground included. The visual ragdoll fell through it and world bounds deleted it at -50 m. Section 1's test passed only because its ground was a collider without a body, where the hook passes before the call. The test's ground is now a `FIXED` body.

The fix (spike form): right before each step with hooks, the backend notes the dynamic bodies' handles in a set (`forEachRigidBody`), and the hook reads only that set and the visual colliders' map.

A second finding: **a world with a hooked collider must get the hooks on every step.** A step without them crashes in Rapier's wasm (`Cannot read properties of null (reading 'bind')`). The backend's step passes them, but `WorldAPI.step()` (app code's step, `EngineWorldProxyAPI`) passes none.

The runs (`yarn verify:scenes --only 'thirdPersonGymScene@spike*,thirdPersonGymScene@course' --config mainThread,workerSab,workerMsg`, 600 steps):

| Run | `mainThread` | `workerSab` | `workerMsg` |
|---|---|---|---|
| `@spikeBase` | `ef57ca55` | `ef57ca55` | `ef57ca55` |
| `@spikeVisualCorner` | `ef57ca55` | `ef57ca55` | `ef57ca55` |
| `@spikeVisualProps` | `ef57ca55` | `ef57ca55` | `ef57ca55` |
| `@course` | `0ab89064`, paths `ddc3bdd3` | `e25fd69e` | `e25fd69e` |
| `@spikeCourseVisual` | `0ab89064`, paths `ddc3bdd3` | `e25fd69e` | `e25fd69e` |
| `visualProps` with the hook off | `477bc4f6` | `477bc4f6` | (not run) |

- Both visual cases hash as the base, in all three targets. With the hook off, the same ragdoll meets the props and the hash moves: the check sees a ragdoll that touches the gym.
- With characters on `MAIN_THREAD`, the course keeps its probe hash and every character's path.
- The ragdolls land and rest as a simulated one does (the driver, all three targets alike):

  | Case | Peak speed | Past Rapier's limits: peak | At rest |
  |---|---|---|---|
  | `visualCorner` | 3.3 m/s | 3.1° | 0.05° |
  | `visualProps` | 3.8 m/s | 5.6° | 1.04° |

  Both are still at 10 s, at the world's PGS 1.
- The filter's cost, raw Rapier in Node, a world of resting boxes and 13 hooked capsules:

  | Bodies | No hooks | The hook | The hook + the set rebuilt a step |
  |---|---|---|---|
  | 100 | 26 µs | 27 µs | 30 µs |
  | 500 | 102 µs | 100 µs | 122 µs |
  | 2000 | 398 µs | 381 µs | 553 µs |

  The hook is free: Rapier asks it only for a pair with a hooked collider. The spike's rebuild costs about 0.08 µs a body a step.

**V2: met.** A visual ragdoll leaves the gym's hash and the characters' paths alone, in all three targets, with its own bodies left out of the probe. The second world isn't needed.

What this asks of Phase 1:
- The hook reads only engine-side state. The dynamic body set is kept where a body's type changes, instead of rebuilt a step:
  - the create;
  - `setBodyType`, which the tiers use;
  - world bounds' freeze;
  - a detach, a reattach and a delete;
  - a snapshot restore, which rebuilds it from the world.
- Every step of a world with a hooked collider passes the hooks, `WorldAPI.step()` included.
- `EngineRapier.test.ts` keeps a `FIXED` body's ground in the filter's case.
- The probe flag is as the spike's: user data read through `getUserDataSync`, whose proxy copy comes from the create's params in both targets.

**Section 4: i250 and multibody (2027-01-01).**

What was built:
- Three cases in `_dbg__RagdollSpike.ts`, all with the tuned setup (PGS 4) and the characters off:
  - `pool`: a simulated ragdoll lies on its back 4 m from the spot from the load ("the other joints"). A second one, the faller, is made in the load at the drop case's pose, joined while enabled, then disabled (`setEnabled(false)`) before the first step. At step 300 an `APP_PHYSICS_STEP` system enables it at that pose, with every body pushed at 1 m/s.
  - `create`: the same faller made at step 300 with that push.
    - On `MAIN_THREAD` it is made inside step 300's `APP_PHYSICS_STEP` system, synchronously.
    - In the worker targets it is made behind a step gate (`addPhysicsStepGate(300)`, added in the load). It is requested after step 299 and awaited, and the gate is released once every body and joint exists.
    - `?ragdollSpikeCreate=gate` takes the gate on `MAIN_THREAD` too.
  - `soak`: the lying ragdoll and a pool of two fallers. Every 300 steps, one faller is enabled and dropped while the other is disabled where it lay. It runs 18 000 steps (5 minutes, 60 cycles) and logs a line every 1800 steps.
  - The controls, `lie` and `soakLie`: the lying ragdoll alone.

  The figures come at step 900 (10 s after the start): the faller's, S4's with the last 2 s as the rest window, and the lying ragdoll's over steps 300-900 and 600-900. Those are its fastest body and turn, and how far any body rose or drifted from where it lay at step 300.
- **The lying ragdoll is kept awake** from step 300 on (`wakeUp()` on each body every step, a one-way command captured for its step). The first runs found it asleep: its figures read exactly 0, and Rapier doesn't solve a sleeping body's joints, so it couldn't show i250's symptom.
- **The seam gained create-time settings:** `contactsEnabled` on `SPHERICAL` and `REVOLUTE`, and `REVOLUTE`'s `limits` and `motorFriction`. They're needed because `MAIN_THREAD`'s `createJoint` returns the joint's API a microtask later, after the frame's steps, so a joint made inside a step can't be set up by calls after its create. Every case now makes its joints this way, and Section 3's variants kept their hashes (`ef57ca55`; `0ab89064` / `e25fd69e`).
- The scene runner's variants `spikePool`, `spikeCreate` and `spikeCreateGate`, each probed at 900 steps. `spikeCreateGate` has `sameHashAs` `@spikeCreate` on `mainThread`: a create behind the gate makes the world a create inside the step does.
- The driver takes the new cases and `--create-gate`. It prints each `[RagdollSpike] i250` and `soak` line as it comes.

The figures at step 900, the same to every printed digit in `pool`, `create` (on `MAIN_THREAD` inside the step; behind the gate in the worker targets and with `--create-gate`) and all three targets:

| | Peak speed | Past Rapier's limits: peak | At rest (the last 2 s) |
|---|---|---|---|
| The faller | 6.29 m/s | 8.7° (right ankle) | 0.06°, gap 0.04 mm, asleep |

| The lying ragdoll, awake | Fastest body | Fastest turn | Rose | Drifted |
|---|---|---|---|---|
| steps 300-900, `pool` / `create` | 4.1 cm/s | 0.81 rad/s | 0.28 cm | 4.6 cm |
| steps 600-900, `pool` / `create` | 3.9 cm/s | 0.80 rad/s | 0.28 cm | 3.2 cm |
| both windows, `lie` (alone) | the same | the same | the same | the same |

- **The pooled and the created faller don't touch the other ragdoll's solve.** The lying ragdoll moves the same, to every digit, with a ragdoll disabled beside it for 300 steps and then enabled, with one made at step 300, and with none.
- **The gated create's hold:** 4.4-7.1 ms from the request to the last reply (`MAIN_THREAD` 4.4, `workerSab` 4.7-6.5, `workerMsg` 5.4-7.1), inside the frame, so no frame was held. The next frame stepped 300 as it would have anyway.

The probe hashes (`yarn verify:scenes --only 'thirdPersonGymScene@spike*' --config mainThread,workerSab,workerMsg`, run twice; both runs alike in all 21 runs):

| Run | `mainThread` | `workerSab` | `workerMsg` |
|---|---|---|---|
| `@spikePool` | `f3daa4cc` | `f3daa4cc` | `f3daa4cc` |
| `@spikeCreate` | `f3daa4cc` | `f3daa4cc` | `f3daa4cc` |
| `@spikeCreateGate` | `f3daa4cc` | `f3daa4cc` | `f3daa4cc` |

**Pooled and created are the same world at step 900, bit for bit,** in all three targets and on every visit. A ragdoll disabled since the load and enabled at a step becomes exactly the one made at that step. Nothing of its 300 disabled steps shows.

The soak (`workerSab` and `workerMsg`, the same to every digit at every line; each window's worst):

| At step | The lying ragdoll: fastest body, turn | Rose (since step 300) | Drifted (since step 300) | The fallers' fastest body |
|---|---|---|---|---|
| 2100 | 4.1 cm/s, 0.86 rad/s | 0.4 cm | 7.6 cm | 7.1 m/s |
| 5700 | 3.8 cm/s, 0.79 rad/s | 1.5 cm | 18.5 cm | 7.2 m/s |
| 9300 | 4.0 cm/s, 0.82 rad/s | 2.1 cm | 29.3 cm | 7.7 m/s |
| 12 900 | 3.3 cm/s, 0.60 rad/s | 2.6 cm | 31.6 cm | 7.7 m/s |
| 16 500 | 2.5 cm/s, 0.51 rad/s | 3.1 cm | 35.2 cm | 6.8 m/s |
| 18 300 (end) | 3.0 cm/s, 0.55 rad/s | 3.0 cm | 36.3 cm | 6.8 m/s |

The control, `soakLie` (the lying ragdoll alone, `workerSab`), gives the lying ragdoll's figures **the same to every digit at all ten lines.** The creep above is its own: the pool cycling 4 m away changes nothing in it over 5 minutes.

- No body of the fallers went over 7.7 m/s in 60 cycles (no fling; the check counts any over 30 m/s).
- **An awake ragdoll lying on the ground creeps:** 36 cm in 5 minutes, turning up to 0.86 rad/s, its highest-risen body 3 cm over where it lay. Asleep it is still (the first runs' zeros). So Phase 3's ragdoll has to be let sleep, and nothing may wake its bodies every step: the `RAGDOLL` modifier only reads them. A powered ragdoll (p407) keeps its bodies awake, so p407 measures this creep under its motors.

**V3: met, pooled.** Both ways are clean: no panic, the other ragdoll unchanged to the bit, the same hash on every visit in all three targets, and a 5-minute soak in both worker timings without a rise or a fling (the lying ragdoll's creep is the same without the pool). By V3's rule that's pooled. Created behind a step gate is deterministic in all three targets too, and costs under a frame here. So neither way limits a `SIMULATED` start to `MAIN_THREAD`. What does limit it is the start's decision, which comes from the characters' step state, deterministic only on `MAIN_THREAD` (p428).

i250's second symptom didn't show in this pattern on 0.21.0: joints made on enabled bodies, the bodies disabled and stepped so, then enabled, 60 times over. i250 records it, and what is still unchecked.

What this asks of the later phases:
- **Phase 1:**
  - the joints' create-time settings (contacts, limits, motors in the params), so a joint made at a step needs no calls after it: the joint JSON's `limits` and `motors` are the same shape;
  - a `SPHERICAL` or `REVOLUTE` joint's frames (Sections 1-2).
- **Phase 3:** the start takes the pool.
  - The bodies and joints are made with the instance (or on its first ragdoll), joined enabled, and disabled with `setEnabled` in the load or at the step.
  - A start enables them at a step, setting their poses and velocities then.
  - A stop disables them where they are.
  - The pool's bodies stay out of the tiers while pooled. Their rule gives a jointed group `STATIC` for `DISABLED` (`toJointSafeTier`), which a pool's disable would fight. A dead ragdoll asleep can still go `STATIC` through the tiers.
  - The step gate stays the fallback for a ragdoll no pool holds (one made for a death of an instance made mid-scene).

**V4: no change in sight.**
- npm's newest is still 0.21.0 (the canary `0.0.0-b716d37-20260925` is its own commit).
- rapier.js moved into `dimforge/rapier` (`bindings/typescript`) in September 2026. Its master (2026-12) is 5 commits past the 0.21.0 release, none in `bindings/typescript`.
- There, `RawMultibodyJointSet` still has only the limits' getters. Its per-axis and ball motors are commented out, and so are `UnitMultibodyJoint`'s limits and motors and `SphericalMultibodyJoint`'s motors, the last under "Unsupported by this alpha release".
- No open pull request adds them. The open multibody work is the Rust core's: #1028, #1041 and #1042, a dynamic root's rotation and velocity.
- D6 stands: impulse joints.
- Not ours, but for p428's record: rapier #1054 and #1112 (open) report platform maths breaking `enhanced-determinism` between native builds (`AngularLimitParams::new`'s `sin_cos` differing between Windows and Linux). The wasm build carries its own maths, so the browser targets aren't affected.

**Phase 1 can go ahead as planned,** its scope gaining:
- `SPHERICAL`'s and `REVOLUTE`'s frames;
- the joints' create-time settings;
- per-axis joint friction (velocity motors through the raw set);
- the visual filter's hook (Section 3's list);
- the probe flag.

### Phase 1: The Physics API — done
- The axis limits and motors, the JSON, the probe flag, the groups. From Phase 0: `SPHERICAL`'s and `REVOLUTE`'s frames, the joints' create-time settings (contacts, limits, motors), per-axis joint friction, the visual filter's contact-pair hook with its dynamic body set, and the hooks on every step. Their tests in both targets (`PhysicsFacade.test.ts`, `PhysicsWorkerRequests.test.ts`, `ScenePhysicsJoints.test.ts`).

#### Decided (2027-01-01)

- **P1. Every setting in the create.** `JointParams` carries them and the backend's `createJoint` applies them in one place (both targets), so a joint made at a step needs no call after it:
  - every impulse joint: `contactsEnabled?`;
  - `REVOLUTE` / `PRISMATIC`: `limits?: { min, max }`, `motor?` (the JSON's shapes);
  - `REVOLUTE` / `SPHERICAL`: `frame1?`, `frame2?` (x the hinge or twist axis);
  - `SPHERICAL` / `GENERIC`: `limits?` and `motors?` per angular axis, keyed `AngX`, `AngY`, `AngZ` (`JointAxesMask`'s and the JSON `axesMask`'s names);
  - radians, in code and JSON; `MultibodyJointParams` drops all of them (the schema refuses them on `MULTIBODY`).
  - The spike's `axisLimits`, `axisFriction` and `motorFriction` go. Rapier's raw axis numbers (3-5) are pinned in `EngineRapier.test.ts`.
- **P2. Joint friction is a motor** per axis, `{ targetVel: 0, damping: f }` (Rapier's `configureMotorVelocity`): no `friction` field. A motor's max force is p407's.
- **P3. `JointAPI`'s axis methods,** `SPHERICAL` and `GENERIC` only (other types throw, as `asUnitJoint` does): `setAxisLimits(axis, min, max)`, `axisLimits(axis)` / `axisLimitsSync`, `configureAxisMotorModel`, `configureAxisMotorVelocity`, `configureAxisMotorPosition`, `configureAxisMotor`. Protocol numbers from 819.
- **P4. The visual filter** is the collider param `visualGroup?: number` (public): the collider meets fixed and kinematic bodies and its own group's colliders, never another dynamic body. The plan's `RAGDOLL_VISUAL` group is this param (a group can't say "static and fixed only").
  - **Sensors see it,** and tell it apart: `ColliderAPI.visualGroupSync()` (both targets, from the create's params; the group never changes), so a sensor's `collisionEventFn` reads the other collider's group.
  - The dynamic body set is kept where a body's type changes (Section 3's list, plus a world reset); the visual colliders' map is cleaned on a collider's or body's delete, a reset and a restore; the hooks and their event queue go to every step, `WorldAPI.step()` included.
- **P5. The group:** `RESERVED_INTERACTION_GROUPS.RAGDOLL` 12 and `RAGDOLL_COLLISION_GROUPS` (in `RAGDOLL` alone, filtering all but `CHARACTER`: no capsule, the floor ray or the feet's casts meet a ragdoll).
- **P6. The probe flag** stays user data (`excludeFromProbe: true`), documented on `RigidBodyParams.userData` and in the physics notes' probe paragraph.
- **P7. The debugger's joint Create form** stays as it is.

#### Sections

1. **The joints' params and the backend.** P1, `toWireJointParams`, the `EngineRapier.test.ts` cases (frames, axis limits, axis motors, the refusals), the gym's spike module on the new names. **Stop.**
2. **`JointAPI`'s axis methods** (P3) in both targets: the protocol, both proxies, the switch; `PhysicsFacade.test.ts` and `PhysicsWorkerRequests.test.ts` (the frames' wire form too). **Stop.**
3. **The JSON:** `SPHERICAL`'s frames, `limits` and `motors`, `REVOLUTE`'s frames; `toSceneJointParams` puts everything in the create's params; `physicsJson` and `physicsJsonCode` each gain a limited spherical joint and a centred hinge; `PhysicsSchema.test.ts`, `ScenePhysicsJoints.test.ts`; the pair's hashes in all three targets. **Stop.**
4. **The filter, the group, the probe flag, the close:** P4-P6 with their tests in both targets; the physics notes; no `p406 Phase 0 spike` left in the engine; `yarn test`, `verify:baselines --docs`, the gym's spike variants and `physicsTiers` in all three targets (Phase 0's hashes: `ef57ca55`, `0ab89064` / `e25fd69e`, `f3daa4cc`); the phase marked done. **Stop.**

#### As built

**Section 1 (2027-01-01).**
- The types (`types/PhysicsJointTypes.ts`, on `aekasha/physics`): `JointAngularAxis`, `JointLimits`, `JointMotorParams`, `JointAxisLimits`, `JointAxisMotors`, and P1's fields on `JointParams` (`contactsEnabled` on every type). `JOINT_ANGULAR_AXES` (`@internal`) orders the axes for the backend's loops. `MultibodyJointParams` is the four types with the impulse-only keys omitted (`FIXED` keeps its frames).
- The backend (`RapierJoints.ts`): `createJoint`'s `applyJointSettings`, in this order: contacts, then the frames (`setLocalFrame1/2`, since the limits are read in them), then the limits and motors. Revolute and prismatic joints go through Rapier's `UnitImpulseJoint`; spherical and generic joints through the raw set's `jointSetLimits`, `jointConfigureMotorModel` and `jointConfigureMotor`. A motor is `configureMotorModel` when its model is given, then `configureMotor` with the missing values 0 (the scene JSON's rule). `toRawJointAxis` and `toRawMotorModel` (`@internal`) are the numbers Section 2's methods use.
- `createMultibodyJoint` sets `contactsEnabled` in the create. It throws for an impulse-only setting that untyped params carry (frames other than `FIXED`'s, limits, motors), before Rapier sees it.
- `toWireJointParams` is unchanged apart from its comment: it turns the revolute's and spherical's frames into plain objects.
- `EngineRapier.test.ts`:
  - the enum pin adds the angular axes' raw numbers (3, 4, 5);
  - seven cases: the spherical joint's frames and per-axis limits on the Rapier joint; a limited pendulum; a friction motor stopping a spin that the free joint keeps; a force-based position motor turning the twist to 0.5 rad; the revolute's frames, limits, motor and contacts; the prismatic joint's limits and a generic joint's limit on a free axis; a multibody joint's contacts and its refusals.
  - The visual filter's case waits in its own spike `describe` for Section 4.
- The gym's `_dbg__RagdollSpike.ts` uses the new params: friction as `{ targetVel: 0, damping }`, and the layout's `ANG_*` axis names mapped to the API's.
- The checks: `yarn test` 8330 passed; `verify:baselines --docs` at 100 % (the new exports documented); tsc and lint clean.
- The gym's spike variants in all three targets (`--only 'thirdPersonGymScene@spike*'`) give Phase 0's hashes:
  - `spikeBase`, `spikeVisualCorner` and `spikeVisualProps`: `ef57ca55`;
  - `spikeCourseVisual`: `0ab89064` / `e25fd69e`;
  - `spikePool`, `spikeCreate` and `spikeCreateGate`: `f3daa4cc`.

  So a motor given as a `configureMotor` makes the same world as the spike's `configureMotorVelocity(0, f)`.

**Section 2 (2027-01-01).**
- `JointAPI` has P3's methods. `axisLimits` answers `JointLimits | null`, null for an axis without limits. The type's summary now names both groups and the create-time settings.
- Protocol 819-824: `JOINT_AXIS_LIMITS` (a query with its `axis`, answered `{ limits }`, `JointAxisLimitsResponse`), `JOINT_SET_AXIS_LIMITS`, and `JOINT_CONFIGURE_AXIS_MOTOR_MODEL` / `_VELOCITY` / `_POSITION` / `JOINT_CONFIGURE_AXIS_MOTOR`, all one-way. The joint switch calls the backend proxy's methods.
- Both proxies keep the joint's type (a constructor argument from the params). `PhysicsJointKinds.ts` is a leaf the worker bundles. Its `assertUnitJoint` / `assertAxisJoint` are the one check for both targets.
  - **A change on `WORKER_THREAD`:** a unit-joint call (`setLimits`, `configureMotor*`, `limitsEnabled`) on the wrong type now throws at the call, as it does on `MAIN_THREAD`. It used to go out as a command, fail in the worker, and be logged as an `ERROR` without a request.
  - The backend proxy's unit check is by type, no longer `instanceof UnitImpulseJoint`.
- `toRawJointAxis` and `toRawMotorModel` moved to `RapierEnums.ts` as plain number maps, so the proxy doesn't import `RapierJoints.ts` (which imports the proxy). `EngineRapier.test.ts` pins both against Rapier's `JointAxis` and `MotorModel`.
- Tests:
  - `PhysicsFacade.test.ts` (`MAIN_THREAD`): a spherical joint's create-time contacts, limits and motors read back; each axis method; each group's refusal on a spherical, a revolute and a rope joint.
  - `PhysicsWorkerRequests.test.ts` (`WORKER_THREAD`): the frames sent as plain objects and the limits as given; the contacts and limits read back through the worker; each axis command sent; `axisLimitsSync` throwing; the wrong type throwing before a message.
- The checks: `yarn test` 8332 passed, tsc clean, `verify:baselines --docs` at 100 %.

**Section 3 (2027-01-01).**
- The schema (`PhysicsSchema.ts`'s `SceneJointSchema`):
  - `REVOLUTE` gains `frame1` / `frame2`.
  - `SPHERICAL` gains the frames, `limits` and `motors`.
  - `GENERIC` gains `limits` and `motors` too, to match `JointParams`.
  - The per-axis fields are strict objects of optional `AngX` / `AngY` / `AngZ`, each with its description, so an unknown axis fails.
  - `JointLimitsSchema` and `JointMotorSchema` are shared with the unit joints' `limits` / `motor`.
  - `MULTIBODY` refuses `motors`, and frames on anything but `FIXED`.
- `toSceneJointParams` copies every setting into the params, contacts included. `createSceneJointsAsync` no longer calls anything after a create: its old `applyJointSettings` is gone. A multibody joint's `contactsEnabled` now goes through the backend's create (Section 1).
- `physicsJson` and `physicsJsonCode` gain a swing and a flap at x = 15, z = 5 and 8:
  - each is a fixed anchor with a 1.2 m bar level to its right (`physicsJsonBarGeo`);
  - the swing hangs on a ball joint, pushed sideways at 2 m/s. Its frame on the anchor is turned -25° about z, with `AngZ` ±35°, `AngY` ±0.3, `AngX` ±0.2, and friction 0.3 on each axis.
  - The flap hangs on a hinge whose frames' x is world z, the anchor's turned -25°, with ±35° and friction 0.3.
  - So both hold -60° to +10° from level.
  - The code scene writes the JSON's decimals as constants (not computed), so both give Rapier the same f32s.
  - The door's hinge and the rope's joints in code take their settings in the create. The Hub shows the `door-hinge` region; the new region is `ball-joint-limits`.
- `EngineRapier.test.ts` gains the centring's sign: a bar on a centred hinge and one on a centred ball joint both rest at -60° ±1.6°. They don't hang at -90°, and they don't stop at -10°, which a centre of the opposite sign would give.
- Tests:
  - `PhysicsSchema.test.ts`: the new fields taken, seven refusals;
  - `ScenePhysicsJoints.test.ts`: a spherical joint through a load (contacts, axis limits, a multibody's contacts off) and `toSceneJointParams`' copies;
  - `PhysicsWorkerRequests.test.ts`: the JSON joint test checks the limits and motor in `CREATE_JOINT`'s params and no setter after.
- The Hub's physics page:
  - the scene panel's list;
  - the Scene joints bullets (the frames, the per-axis `limits` and `motors`);
  - the Joints table's controls row;
  - a short "Limits, motors and frames" section including `ball-joint-limits`.

  Phase 7 writes the rest. The physics notes' JSON paragraphs say the same.
- The checks: `yarn test` 8336 passed; tsc clean; `verify:baselines --docs` at 100 %; `yarn hub:build` passes with no new warning (`MultibodyJointParams`' omitted keys are inline, so it names no type off the entry).
- `verify:scenes --only physicsJson,physicsJsonCode` in all three targets: both scenes hash `fb9d2338` in all six runs, against the old baseline's `2778de80`, which differs because the scenes changed. Their screenshots are within tolerance, since the bars are outside the default camera's view.

**Section 4 (2027-01-01).**
- Visual groups (`backends/rapier/RapierVisualGroups.ts`, out of `RapierEvents.ts`):
  - `ColliderParams.visualGroup` is public; the spike's `visualRagdoll` is gone.
  - The hook reads the visual colliders' groups and the dynamic bodies' handles.
  - The set is kept by `noteBodyType` (the create in `RapierBodies.ts`, `EngineRigidBodyProxyAPI.setBodyType`, the world bounds' freeze in `RapierWorldBounds.ts`, a reattach) and by `forgetBodyHandle` (a delete, a detach). It is rebuilt from the restored world in `RapierWorld.ts`' `restoreSnapshot`, and cleared with the world (`clearEventRegistrations`, and again in `createWorld`).
  - The groups' map is cleaned with each collider's event registrations. Those cover its delete, its body's, a restore's reaped colliders and the world's delete; the spike already called that cleanup, and a detached collider keeps its id.
  - `getStepHooks` also makes the event queue. Both steps pass the hooks: `RapierWorld.ts`' and `WorldAPI.step()`'s (`EngineWorldProxyAPI`).
- `ColliderAPI.visualGroupSync()`, in both proxies from the create's params (a new constructor argument). Sensors aren't filtered.
- The group (`InteractionGroups.ts`, on `aekasha/physics`): `RESERVED_INTERACTION_GROUPS.RAGDOLL` 12 and `RAGDOLL_COLLISION_GROUPS` (P5). The gym's spike module uses the preset, which has the same value as its own packing.
- The probe flag (P6): `RigidBodyParams.userData`'s JSDoc names `excludeFromProbe`, and the probe's comment lost its spike mark. No `p406 Phase 0 spike` is left in `src/_engine/`.
- Tests:
  - `EngineRapier.test.ts`, the spike's describe made permanent:
    - the filter on a `FIXED` ground;
    - a ball landing on a box made `FIXED` and falling through again once it is `DYNAMIC`;
    - the kept set equal to the world's dynamic bodies after a kinematic change, a detach, a reattach, a body made since, a restore that reaps it, a delete, the world bounds' freeze of a jointed body and the world's delete;
    - `WorldAPI.step()` with a visual collider. With the hooks taken out, this fails with Rapier's `Cannot read properties of null (reading 'bind')`, checked.
  - `PhysicsFacade.test.ts` and `PhysicsWorkerRequests.test.ts`: a visual ball 0.3 m off a dynamic ball's centre, neither pushed, inside a sensor and seen, with `visualGroupSync` from the create. Without the group, the worker case fails (the balls 0.12 m apart), checked.
  - `InteractionGroups.test.ts`: the preset packed as `packInteractionGroups` would, no character or feet's cast meeting a ragdoll, everything else meeting it.
- Notes and Hub:
  - the physics notes gain two bullets, Impulse joints' settings and Visual groups; the layout lists name `PhysicsJointKinds.ts` and `RapierVisualGroups.ts`; the groups and probe paragraphs are updated;
  - the root `CLAUDE.md`'s Physics paragraph says four reserved groups and `visualGroup`;
  - the Hub's physics page's Reserved groups gains `RAGDOLL_COLLISION_GROUPS`, and a Visual groups section follows it.
- The checks: `yarn test` 8342 passed; tsc and lint clean; `verify:baselines --docs` at 100 %; `yarn hub:build` passes with no new warning.
- `verify:scenes --only 'thirdPersonGymScene,thirdPersonGymScene@*,physicsTiers,physicsJson,physicsJsonCode'` in all three targets:
  - `physicsJson` / `physicsJsonCode`: `fb9d2338`;
  - `physicsTiers`: `d4cd17ec`, as its baseline;
  - the gym's `@course` and `@stairs`: their baselines;
  - every spike variant: Phase 0's hashes (`ef57ca55`; `spikeCourseVisual` `0ab89064` on `mainThread`; `f3daa4cc`).
  - One run failed, `@course` on `workerSab`: its screenshot differs by 53 % and it hashed `320053e2`. The same run gave `spikeCourseVisual` on `workerMsg` `320053e2` too. Four reruns of `@course` in both worker targets gave its baseline `e25fd69e` and passed. So it's the course's characters' timing in the worker targets (p428: they tick on the main thread against the latched snapshot), which this run caught in both the screenshot and the hash, not this phase.

**What Phase 1 gives the later phases:**
- **Phase 2's plan** writes its joints as `JointParams` with everything in them:
  - a ball joint's `frame1` turned to its range's centre, `frame2` along the bone, and `limits` per axis (`AngX` the twist);
  - a hinge's frames and `limits`;
  - friction as `motors` / `motor` of `{ targetVel: 0, damping }`;
  - `contactsEnabled: false` between joined bodies.

  Its colliders take `RAGDOLL_COLLISION_GROUPS`.
- **Phase 3's `VISUAL` ragdoll** gives each collider `visualGroup` (a number per ragdoll instance) and each body `userData: { excludeFromProbe: true }`. A pooled ragdoll's joints are made in the load with their settings, so an enable at a step needs no joint call.

### Phase 2: The body plan — done
- `createRagdollPlan`, the rig JSON's `ragdoll`, the defaults, the Skeleton tab. Tests: the plan on the three humanoid rigs (segment sizes against the mesh, masses summing to the total).

#### Grounding (2027-01-01)

- The rest poses differ: UAL and Ækasha are T-poses, MPFB an A-pose with its elbows bent about 47°. The spike's anatomical ranges are about a figure standing with its arms down.
- The trunks differ: UAL and Ækasha have `pelvis`, `spine_01`-`03`, the clavicles and `neck_01`. MPFB has `pelvis.L` / `.R`, `spine05`-`01` (`spine05` and `spine03` unmapped), `neck01`-`03`, 167 nodes, and two meshes of 8 primitives between them. UAL has 2 primitives. So the plan reads every skinned primitive of an instance.
- Only MPFB maps twist roles (8). `HandIkRigs.test.ts` reads the three GLBs in Node as the import does, so the tests can run on the real meshes.

#### Decided (2027-01-01)

- **R1. A reference posture, not the rest pose.** Each segment's axis in the rest pose (its joint to the next one) is turned the shortest way onto a fixed direction in the rig's space: up for the spine and head, down for the arms and legs, forward (+z) for the feet. That gives a standing posture with the arms down. Each joint's frame is built in that posture as the spike's was: x along the bone, y the figure's left (+x), z = x × y.
  - `frame2` is the child body's reference rotation, inverted, × the frame.
  - `frame1` is the parent's, inverted, × the frame × the centre (the spike's order, Y·Z·X).
  - So T-pose and A-pose rigs get the same joints, and MPFB's bent rest elbows don't matter.
- **R2. The ranges are the spike's `ANATOMICAL_CENTRED`,** in the plan's own table: each segment's roles, its de Leva fraction, its fixed direction, its capsule's axis, its joint's kind and ranges. They are written for the left side, and the right side's AngZ is mirrored. D4's `limits` aren't read: they're measured from the rest pose, and a symmetric cone about a T-pose is what Phase 0 found Rapier can't hold. The rig JSON's `ragdoll` overrides them per segment.
- **R3. Bones to segments.**
  - A segment owns its roles' bones. An unmapped bone goes with its nearest mapped ancestor: MPFB's `spine05` to the pelvis, `spine03` to the abdomen, the face bones to the head.
  - A vertex goes to the segment carrying most of its weight.
  - A joint sits at its child segment's first bone.
  - A body's pose is given in its bone's frame, the capsule along the body's y, so no collider rotation.
  - The plan lists the bones each body drives (for Phase 3's `RAGDOLL` modifier) and each segment's p407 limb group.
- **R4. The capsules.**
  - A limb's axis runs from its joint to the next joint. An end segment's (the head, a foot, a forearm with its hand) runs to its vertices' far end.
  - Its radius is a percentile of the vertices' distances from the axis over the middle of its length, chosen by Section 1's tests on the meshes.
  - The pelvis lies across the body, as in the spike.
  - Joined capsules may overlap (their contacts are off). Unjoined ones may not in the reference posture, which a test checks.
- **R5. The spike's tuning:** angular damping 2 on each body; friction 0.5 on each joint (motors of `{ targetVel: 0, damping }`); contacts off between joined bodies; `RAGDOLL_COLLISION_GROUPS`. The joints come out as `JointParams` without the body ids, which Phase 3 fills in.
- **R6. Humanoids only.** A rig lacking a required role gets an error naming the missing roles, not a plan. The required roles are `HIPS`, a spine role, `HEAD`, and each arm's and leg's upper and lower bones.
- **R7. 14 bodies:** pelvis, abdomen, chest, head, and per side the upper arm, the forearm with the hand, the upper leg, the lower leg and the foot. That's the spike's 13 with the trunk split, so a ragdoll folds at the waist. The hands stay in the forearms (a hand is 0.43 kg, and Phase 0 found thin, light bodies the ones that never settle). A rig's `ragdoll` can turn on `LEFT_HAND` / `RIGHT_HAND` as segments (16 bodies). The spike's one spine joint (±30 / -30..50 / ±30) is split between the two spine joints, and Section 2 sets the split.
- **R8. Masses against PGS iterations are measured,** by Section 2 on the real plans: de Leva's masses at 4 internal PGS iterations against masses halfway to uniform at 1-2. The world's PGS iterations apply to every body in it.
- **R9. Capsules only,** unless the sweep shows the chest rolling when it lies on the floor.
- **R10. The public names:**
  - `createRagdollPlan(input, opts?)`: plain arrays in (the rig, the roles, each skinned primitive's positions, skin indices, weights and skin), and no three in its maths;
  - `HUMANOID_RAGDOLL_SEGMENTS` (the defaults, as `HUMANOID_JOINT_LIMITS`);
  - `RigRagdollDef`.

  The per-rig cache and the instance's geometry reader are internal. Phase 3 decides whether an instance-level `getRagdollPlan(entityId)` goes public.

#### Sections

1. **The plan's maths and defaults** (`features/animation/ragdoll/`): R1-R7 and the segment table. Tests on `AnimGraphTestRig`'s humanoid and the three GLBs:
   - the capsules against the mesh (the share of each segment's vertices inside, the radius against their spread);
   - the masses summing to the total;
   - no unjoined overlap;
   - each joint's two anchors at one point;
   - each joint centred in the reference posture (its relative rotation the centre's inverse).

   **Stop.**
2. **The plan in the sweep.** `devTools/bench/ragdollSpike.ts --plan ualMannequin,aekashaMannequin,mpfbHuman`: the bodies from the real plans; drop, pile, lie; 16 seeds; R8's masses at 1, 2 and 4 PGS iterations. The verdict goes here, and the table's defaults (the spine split, the masses, the radius percentile) are set from it. **Stop:** the figures, and the choice of masses and PGS iterations.
3. **The rig JSON's `ragdoll`, the cache, the entry:**
   - `RigAssetSchema`'s key: per segment its shape, size, offset, mass share, its joint's ranges, and whether it's on; a total mass;
   - `getRigErrors`' checks;
   - the overrides merged over the defaults;
   - the cache by the rig, roles and overrides objects (as `getRigJointLimits`);
   - the geometry reader (`SkinnedBounds`' float reader shared, level 0's primitives only);
   - the exports;
   - tests in `AnimationSchema.test.ts`, `devTools/gather/animation.test.ts` and the plan's.

   **Stop.**
4. **The Skeleton tab:**
   - the plan drawn on the stage (the capsules, each joint's frame and ranges);
   - a Ragdoll folder: the selected bone's segment, the plan's values, the override's fields, each edit through `editAsset`;
   - pure in `_dbg__RagdollEdit.ts` with its tests (as `_dbg__LimitEdit.ts`).

   **Stop.**
5. **The close:**
   - the animation and editor `CLAUDE.md` notes and the root's animation line (a bullet in an existing section, so no new `aek:covers`);
   - `yarn test`, `verify:baselines` (the API baseline grows), the docs ratchet;
   - `yarn sbp` (nothing new in the first download);
   - "What Phase 2 gives Phase 3"; the phase marked done.

   **Stop.**

#### As built

**Section 1 (2027-01-01).**
- The folder `features/animation/ragdoll/`, import-free but for the rig maths and types (no three):
  - `RagdollMath.ts`: tuples and quaternions, the spike's `frameFromBone` / `frameFromAxis` and its centre order, `shortestArc`, `percentile`.
  - `RagdollSegments.ts`: `RAGDOLL_SEGMENT_IDS` (16) and `HUMANOID_RAGDOLL_SEGMENTS`. Per segment:
    - its first bone by role candidates (`CHEST`: `SPINE_3`, `SPINE_2`, `SPINE_1`; `HEAD`: `NECK`, `HEAD`);
    - its parent and `toward` candidates;
    - its direction (`UP`, `DOWN`, `FORWARD`) and capsule (`ALONG`, `ACROSS`);
    - its de Leva share, its p407 limb group;
    - its joint (`SPHERICAL` per-axis ranges, `REVOLUTE` axis and range; degrees, left side written, the right's twist and `AngZ` mirrored in the table), and the chest's `jointOnLastParent` (the whole spine's range when there's no abdomen);
    - `enabled`, `required`.

    The spine's two joints each take half the spike's range: ±15 / -15..25 / ±15. The wrist, for `hands`: ±45 / -20..35 / -80..70 (left).
  - `RagdollPlan.ts`: `createRagdollPlan(input, opts?)` → `{ plan } | { error }`.
    - The input is `RagdollPlanInput`: the rig, the roles, and `RagdollPlanMesh`es (positions, skin indices and weights as floats, the skin's joints and inverse binds).
    - The options are `RagdollPlanOptions`: `totalMass` 70, `hands` false, `massUniformity` 0, `radiusScale` 1, `angularDamping` 2, `jointFriction` 0.5.
    - The plan: `bodies` (`RagdollBodyPlan`: segment, group, bone, bones carried, parent, `offset` in the bone's rigid frame, `reference` rotation, radius, half height, mass, damping, vertex count), `joints` (`RagdollJointPlan`: parent, child, `params` as `RagdollJointParams`, `ranges` in degrees, `centre` in radians) and `totalMass`.
    - Internal helpers: `getRagdollBodyPoses` (bodies from bone world matrices), `getRagdollReferencePoses` (the standing posture built from the anchors), `measureRagdollJoint` (Rapier's per-axis angle plus the centre) and `getRestWorldMatrices`.
  - All of it is on `aekasha/animation` now, not in Section 3: the `@example` check type-checks examples against the entries.
- **Changed from R4 while building:**
  - **The radius** is the geometric mean of the segment's two cross-section half-widths (5th-95th percentile) over the middle three fifths of its length, × `radiusScale`. It isn't a percentile of the vertices' distances, which followed how the vertices are spread: Ækasha's low-poly chest has 25 vertices. `radiusPercentile` became `radiusScale`.
  - **The chest lies across the body** (`ACROSS`) like the pelvis and abdomen. Along the spine its span (spine_03 to the neck, about 0.25 m) under a 0.15 m radius made it a sphere.
- The bodies are placed by the rest pose's bones. A limb's capsule runs on its joint line, a torso piece's and an end's on its vertices' centre. A body's y is its capsule's axis, and its reference rotation is fixed by its capsule: identity up, a half turn about x down, a quarter about x forward, -90° about z across.
- **Measured on the three rigs** (`RagdollPlanRigs.test.ts`, the GLBs in Node in about 0.5 s, so it runs in `yarn test`; `AEK_RAGDOLL_FIGURES=1` prints):
  - The radii: UAL pelvis 0.102, abdomen 0.108, chest 0.124, head 0.091, upper arm 0.063, forearm 0.051, thigh 0.080, shin 0.058, foot 0.058.
  - Each body holds 40-83 % of its vertices within 1 cm and 82-100 % within 5 cm. Two exceptions inside 1 cm: MPFB's pelvis 9 % (its cross-section is an ellipse, 0.15 × 0.26 m) and Ækasha's segmented parts 21-35 %.
  - The rest pose's angles, with the signs as the table means them:
    - UAL and Ækasha shoulders `AngZ` +86.7° on the left and -86.7° on the right (T-pose); MPFB ±41° (A-pose);
    - MPFB's elbows 47.3° (its bent rest), the mannequins' 2°;
    - the feet `AngY` +16-26° (pointing down at rest).
  - No unjoined capsules overlap in the rest pose (the thighs 1-2 cm apart).
- **Found:**
  - **The measure is approximate where a centre turns about several axes.** Rapier limits each quaternion part, and the centre composes three turns, so the reference posture reads up to 11° of twist at the shoulders and 4° at the hips. A T-pose arm 90° out reads 86.9°. Inside the limits is exact; as an anatomical angle it's a few degrees off. This was so in the spike too.
  - **In the reference posture, the hanging arms overlap the hips:** the forearms up to 10 cm into MPFB's thighs and 6 cm into its pelvis, and up to 4 cm on Ækasha. The arms hang straight down from the shoulder joint, where a real arm hangs a little out. The bodies are never placed there (they start from the shown pose), so the overlap test is on the rest pose. But:
    - **Section 2** doesn't drop the reference posture as it is: the arms are abducted about 10° for the drop (a start pose, not a frame change);
    - **Phase 3** has to deal with a start pose whose arms rest on the hips (an idle), where unjoined capsules touch.
- Tests:
  - `RagdollPlan.test.ts`, a hand-made T-pose figure of rings: the capsules' radii and spans exact; the forearm carrying the hand and finger; the T-pose arms 90° out and mirrored; the frames putting the reference posture at the centre; the limits about it; the friction motors and contacts; the hinges' axis agreeing with their frames; `hands` (16 bodies, the shares); one spine bone (no abdomen, the chest on the pelvis with the whole range); a missing role's error; `massUniformity`.
  - `RagdollPlanRigs.test.ts`, on the three GLBs: the 14 bodies and their bones; the masses; the capsules against the mesh; no unjoined overlap at rest; the anchors together at rest and in the reference posture; the reference inside every joint's limits within 12° of their middle; the rest pose's signs.
- The checks: `yarn test` 8371 passed; tsc clean; the docs ratchet at 100 % (39 of 39 in `ragdoll/`). `RagdollPlan.ts` is 783 lines, so Section 3's overrides go in a file of their own.

**Section 2: the plan in the sweep (2027-01-01).**

What was built:
- `devTools/bench/ragdollSpikePlan.ts`:
  - it reads each humanoid's GLB with gltf-transform: the skins' joints and their ancestors as the rig, parents first; the skinned meshes but the `__lod` levels; normalized attributes as floats;
  - it makes the plan with the engine's `createRagdollPlan` (`RagdollPlan.ts` is on `devTools/engineImports.test.ts`' list: it loads no package);
  - it lays the plan out as the spike's bodies and joints, so the sweep makes, steps and measures it as before.
- The pose is the reference posture with each arm turned 10° out about its shoulder (Section 1's overlap), its lowest point on the floor. The sweep's cases turn it as the spike's:
  - `drop`: tilted 20°, the lowest point 2 m up;
  - `lie`: on its back, 1 cm up;
  - `pile`: three on their backs, at 0.15, 0.85 and 1.55 m.
- `ragdollSpike.ts` gained:
  - `--plan <rig,…>`;
  - `--mass-uniformities` (the plan's `massUniformity`);
  - `--spine-scales` (the two spine joints' limits about their centres × this);
  - `--radius-scales` (the plan's `radiusScale`).

  A ragdoll's body count now comes from its plan (it was 13). The `cone°` column is 0 for a plan, which has no p401 cone.

The runs: 10 solver iterations, joint friction 0.5, 10 s a run, on the three plans. Passes are V1's: no body over 30 m/s; no joint over 10° past Rapier's limits at the peak or 3° at rest; every body asleep at the end or under 1 cm/s and 0.05 rad/s. The logs are in `.cache/bench/ragdollPlanSweep1-3.log`.
- **Sweep 1** (16 seeds, damping 2): at 1 or 2 internal PGS iterations, no masses pass the drops on any rig. At 4:

  | Masses | UAL drop, pile | Ækasha drop, pile | MPFB drop, pile |
  |---|---|---|---|
  | de Leva's | 0/16, 16/16 | 0/16, 16/16 | 15/16, 15/16 |
  | halfway to uniform | 16/16, 16/16 | 14/16, 16/16 | 15/16, 15/16 |

  With de Leva's masses, every UAL drop fails on a foot (0.96 kg, under a 3 kg shin) 13° past its limits at the impact; Ækasha's also end with a body still creeping. Every lying case passes, in every row. No row pumps energy in the way Phase 0's full ranges did.
- **Sweep 2** (16 seeds, 4 PGS iterations): the masses 0, 0.25 and 0.5 of the way to uniform × damping 2 and 3 × the spine's ranges ×1 and ×1.4. The spine ×1.4 does no better anywhere, and MPFB's piles then fail 4 of 16, 2-3 of them pumped. So the spine keeps half the spike's range per joint.
- **Sweep 3** (32 seeds, drop, pile and lie, 4 PGS iterations), passes of 288 runs:

  | Damping | Masses | Drops | Piles | Lying | All |
  |---|---|---|---|---|---|
  | 2 | 0.25 to uniform | 96/96 | 94/96 | 96/96 | 286 |
  | 3 | 0.5 to uniform | 95/96 | 95/96 | 96/96 | 286 |
  | 2 | 0.5 to uniform | 92/96 | 94/96 | 96/96 | 282 |
  | 3 | 0.25 to uniform | 93/96 | 93/96 | 96/96 | 282 |

  The chosen row's two failures are MPFB piles: a body still moving slowly at 10 s, or an upper arm 10.4° past its limits at the peak. None pumped.
  - Peak speeds: 7.5-7.7 m/s in the drops, 9.2-9.4 m/s in the piles.
  - The worst excess at the peak: 5-8.4° in the drops, 4.9-10.4° in the piles; at rest under 0.3°.
  - The stepping, per 60 Hz frame in Node: 78-89 µs for one ragdoll of 14 bodies, 243-287 µs for three.

**The verdict (R8):**
- **The world takes 4 internal PGS iterations** (10 solver iterations, the default), as Phase 0 found. At 1-2, no masses pass the drops. It's a world setting, so a scene with ragdolls steps every body with it: Phase 3 decides how a scene asks for it (`AppConfig.physics.internalPgsIterations`, or the scene).
- **The masses default to a quarter of the way to uniform** (`massUniformity` 0.25): a UAL mannequin's foot 1.5 kg, forearm 2.0 kg, pelvis 7.1 kg. It ties the halfway masses at damping 3 (286 of 288), keeps the spike's damping 2, and stays closer to de Leva's. A rig or app can ask for 0 (de Leva's) or more.
- **The bodies' angular damping stays 2, the joint friction 0.5, and the spine joints take half the spike's range each** (the table as Section 1 wrote it).
- **`radiusScale` stays 1.** Every lying case passes with it.

Code: `createRagdollPlan`'s `massUniformity` now defaults to 0.25. The tests that check de Leva's shares ask for 0, and `RagdollPlanRigs.test.ts` checks the default.

**Section 3: the rig JSON's `ragdoll`, the cache, the reader (2027-01-01).**
- **The rig JSON's `ragdoll`** (`RigRagdollDef`, `RigRagdollSegmentDef`, `RigRagdollJointDef` on `aekasha/animation`; `RigAssetSchema`'s `ragdoll`, `.schemas/rig.schema.json`):
  - `totalMass` (kg; the options' `totalMass` over it, 70 without either);
  - `segments`, by segment id, each key over its default:
    - `enabled` (the hands on, a foot or the abdomen off);
    - `capsule` (`ALONG` / `ACROSS`: the shape);
    - `radius` and `halfHeight` (metres, over the fitted ones);
    - `offset` (`{ x, y, z }`, metres in the body's frame, its capsule along y: the body moves, its joints' anchors stay at the joints);
    - `massPercent` (the shares are made to sum to the whole, as before);
    - `joint` (degrees: `AngX`, `AngY`, `AngZ` for a ball joint, `hinge` for a hinge; an axis left out keeps its default). A chest's ranges go on both its joints (on the abdomen, and the whole spine's on the pelvis).

  Each segment's values are its own side's, as the table writes them: the right side's aren't mirrored from the left's. No rig-level `massUniformity` or `hands`: those stay options in code (the hands are a segment's `enabled`).
- **The checks are one list** (`RagdollOverrides.ts`' `getRagdollDefProblems`, as `path: problem` lines). `getRigErrors` runs it when the rig has `ragdoll`, so the gather and the animation editor's saves refuse the same. `createRagdollPlan` runs it too and returns them as its error. It refuses:
  - a required segment turned off;
  - an `enabled` segment none of whose roles the rig maps;
  - a joint on the pelvis;
  - a ball joint's axis on a hinge, or `hinge` on a ball joint;
  - a range out of order or past ±180;
  - a size or share not over 0;
  - a rig with `ragdoll` that lacks a required segment's roles.

  It needs no manifest. The schema is generic (any segment takes a `joint` of either kind), so the kinds are the checks', not the JSON Schema's.
- **The merge** (`mergeRagdollSegments`): the humanoid table with the overrides over it, the same object when the rig gives no `segments`. `createRagdollPlan` reads the merged table everywhere it read `HUMANOID_RAGDOLL_SEGMENTS`. A capsule's sizes and move are applied after its fit.
- **The cache** (`RagdollPlanCache.ts`' `getRigRagdollPlan(rig, roles, ragdoll, readMeshes, opts?)`, `@internal`): by the identity of the rig, the role map, the `ragdoll` (or none) and the options (or none), as `getRigJointLimits`. `readMeshes` is called only on a miss, and an error is kept too.
- **The reader** (`RagdollMeshes.ts`, `@internal`):
  - `readInstanceRagdollMeshes(data, world)`: an instance's skinned meshes at mesh level 0 (`meshLevels.first`), in `meshEntityIds`' order;
  - `readRagdollMesh(mesh, boneIndices)`: one mesh, its joints from its skeleton's bones as indices into the instance's, its inverse binds from `boneInverses`.

  Its vertices come through `SkinnedBounds.ts`' float reader, now exported as `readAttributeFloats`. It imports three's types and `SkinnedBounds` (three at runtime), so it isn't in the import-free plan's file.
- **Moved:** `getRagdollBodyPoses`, `getRagdollReferencePoses`, `measureRagdollJoint` and `getRestWorldMatrices` into `RagdollPoses.ts` (the plan's file was at 785 lines; it's 710 now). `devTools/engineImports.test.ts` lists `RagdollPoses.ts` for the sweep.
- Tests:
  - `AnimationSchema.test.ts`: a ragdoll of every key, with its type; an unknown segment, a size and a share not over 0, a range the wrong way round, an unknown joint key, an unknown capsule.
  - `devTools/gather/animation.test.ts`: every check of `getRagdollDefProblems` through `getRigErrors`, without a manifest; a rig without `ragdoll` isn't checked for a humanoid's roles.
  - `RagdollPlan.test.ts`:
    - the overrides on the ring figure: the sizes, the head's move with its joint's anchors still together, the shares, a shoulder's range with its centre and limits, a knee's hinge, the rig's mass and the options' over it;
    - the abdomen and a foot off with the hands on: 14 bodies, the chest on the pelvis with the whole spine's range and the rig's twist, the shin carrying the foot's bones and share;
    - the checks' error;
    - the cache: one plan and one read per key, a new object a new plan, the options, an error kept.
  - `RagdollPlanRigs.test.ts`: on each of the three GLBs, the instance's meshes built as the spawn binds them (a bone per node, a skeleton per skin, MPFB's distant level among them) read back equal to the extraction's level-0 meshes.
- The checks: `yarn test` 8381 passed; tsc (both projects) clean; lint clean but the two `no-console` warnings; the docs ratchet unchanged (nothing to look at); `yarn gatherAppData` changes only `.schemas/rig.schema.json`.
- **For Phase 3:**
  - **A scene's data lists a rig only for role masks, IK, role notifies or sockets** (`devTools/gather/animation.ts`). A ragdolling scene needs its import's rig for the roles and the `ragdoll`, so whatever opts a character in (the character asset's `ragdoll` key) has to list its visual's rig too.
  - The plan's keys are object identities: the scene data's rig objects and role maps are stable, and an instance's roles are its graph's (`AnimGraphInstance.roles`) or its import's rig's.

**Section 4: the Skeleton tab (2027-01-01).**
- **The draw** (`debug/_dbg__RagdollLines.ts`, beside the joint limit's lines, so Phase 3 can draw a live ragdoll with it):
  - `writeRagdollPlan(writers, plan, worldMatrices, toGroup, selected)`: each body's capsule where its bone puts it at the pose (two rings, four half circles, four lines); each joint's frame on its parent body (`frame1` without its centre: x along the child's bone in the reference posture, y the figure's left; a hinge's x its axis); the selected body's joint's ranges (a ball joint's x swung about y and about z, its y twisted about x; a hinge's child direction swept about its axis, 0° along the straight limb).
  - Each range is drawn about one axis alone: Rapier's per-axis limits hold that only roughly when a joint turns about several (Section 1's measure note).
  - Six lines (one colour each): the bodies, the selected body, the three axes, the ranges. Nothing allocates a frame: the poses and the joints' frames go through arrays made once per plan (a `WeakMap`).
  - `createRagdollLines` makes them.
- **The stage** (`_dbg__AnimationEditorSkeleton.ts`): `getRagdoll` in its options, read at each update.
  - While the Ragdoll folder shows (open, and the tab mounted: the Bone mask folder's rule), the plan is drawn whatever the skeleton's settings say, and the joints can be picked then too.
  - The selected bone's IK joint limit isn't drawn under it (two different limits at one joint).
  - Every joint's frame shows at 0.45 of its size. The selected segment's joint shows at full size with its ranges: 0.8 of its child body's length along its bone (a limb's capsule's whole length, a torso piece's width across it), the IK limit's share, worked out once per plan. Only that joint's ranges are drawn, since every joint's at once hid the capsules.
  - The selected capsule is magenta: the skeleton's white for a selection doesn't read on the light mannequins.
- **The Ragdoll folder** (`_dbg__AnimationEditorRagdollItems.ts`, after the Bone mask folder in the tab's first pane), in this order:
  - a note (no rig JSON, the plan's error, "Select a bone…");
  - Plan ("14 bodies, 13 joints, 70.0 kg");
  - Total mass (kg);
  - Segment: the selected bone's, i.e. the one it starts, else the body carrying it (`getBoneRagdollSegment`: a hand's bone edits the hand's segment, off, "its bones in LEFT_LOWER_ARM"). A select of the 16 picks its bone, and one the rig has no bone for is told;
  - Body: mass, capsule, fitted or the rig's size, the bones carried, or why it has none;
  - On (disabled for a required segment);
  - Capsule (Along, Across);
  - Radius (m), Half height (m), Offset (m), and Fit again (the size and move taken out);
  - Mass share (%);
  - Joint (its ranges in a line; the chest's "the whole spine's: no abdomen");
  - Twist, Swing Y, Swing Z (a ball joint) or Hinge (°) range sliders;
  - Reset the segment.
- **The edits:**
  - Each edit writes the rig's whole `ragdoll` through `editAsset`. A drag's ticks carry a coalesce key and its end doesn't, the joint limit folder's pattern: a slider's end repeats the last tick's value, which records nothing, so a drag is one entry.
  - The values come from the plan as edited. `createRagdollPlanSource` uses the engine's cache by the instance's rig and the draft's `roles` and `ragdoll` objects (the drafts are copy-on-write, so an edit is a new `ragdoll` and a new plan), and reads the instance's meshes once per instance (`readInstanceRagdollMeshes` on the preview's world).
  - A plan costs 8.2 ms on MPFB (17,461 vertices), 3.5 on UAL (8,546) and 0.7 on Ækasha (1,126), in Node. So a drag makes at most one plan a frame, and the plan's fit needn't be split from its overrides.
- **Pure** (`_dbg__RagdollEdit.ts`):
  - `getStartedSegment` (a required segment over another on one bone), `getBoneRagdollSegment`, `getSegmentBone`;
  - `getRagdollSegmentView` (the merged defaults, the override, the body, the joint that applies, `isWholeSpine`);
  - the setters `setRagdollSegmentValue`, `setRagdollJointRange` (whole degrees; the chest's default by the joint it has), `setRagdollMass`, `fitRagdollSegment`, `resetRagdollSegment`. A value at its default is left out, an emptied segment, `segments` and `ragdoll` are taken out, segments go in the table's order and keys in the schema's;
  - `describeRagdollSegment`, `formatRagdollJoint`.
- **Moved:** the ring figure from `RagdollPlan.test.ts` into `ragdoll/RagdollTestFigure.ts` (tests only: `makeRagdollTestFigure`, `RAGDOLL_TEST_BONES`, `RAGDOLL_TEST_ROLES`), so the editor's tests make real plans.
- Tests:
  - `_dbg__RagdollEdit.test.ts`: the segments a bone starts and is carried by; the views; the setters' defaults, order and tidying; the chest's default both ways; what the edits write passing `getRagdollDefProblems` and made by the plan; the descriptions.
  - `_dbg__RagdollLines.test.ts`: on the figure at rest, every capsule point on its body's surface; each frame at its joint's anchor; the elbow's arc from along the straight forearm to 145° forward; the shoulder's swings at -120°, 45°, -20° and 90° from x and its twist ±60°; the group's matrix on every point; the same segments drawn twice.
  - `_dbg__AnimationEditorRagdollItems.test.ts`: over a real draft, the segment select, a drag one entry, the plan made again, the size, Fit again, a reset and its undo, a hand on (15 bodies), the pelvis's defaults taken out, the chest's whole spine, the draw's selected body.
  - `_dbg__AnimationEditorSkeleton.test.ts`: the stage's six lines drawn whatever the settings, a pick while the skeleton is hidden, the IK limit hidden under it and back, and the folder shown only while open and mounted.

    Its wide lines are now preloaded thick (`preloadFatLineBackend` in `beforeAll`) and counted by backend (a thick line's segments are its instances). A wide line starts thin and swaps when the chunk arrives, so under the full suite's load "names the joint under the pointer" read a swapped line's `drawRange` (`Infinity`). The new test ahead of it had shifted the timing.
- **In the browser** (`.cache/look/p406p2s4.mts`, the Windows Chrome on WebGPU, RDNA 3; the shots and `p406crop.mjs`'s crops in `.cache/look/p406p2s4/`): the three humanoids in the editor, the folder open.
  - Each plan read "14 bodies, 13 joints, 70.0 kg".
  - The capsules sat on the mesh at rest and followed `Idle_Loop` held at 0.5 s.
  - The left upper arm's Body and Joint rows: UAL 2.67 kg, 6.3 × 7.4 cm, fitted to 170 vertices; Ækasha 5.8 × 7.9 cm, 60; MPFB 5.5 × 7.1 cm, 533, carrying `upperarm01.L` and `upperarm02.L`. Each a ball joint, twist ±60°.
  - The forearm a hinge 0° to 145°. Its radius stepped up twice into the rig's draft (`{"segments":{"LEFT_LOWER_ARM":{"radius":0.053}}}`), the Body then "the rig's size", and undone with no draft left.
  - No console error.
  - It found the two changes above. The first shots had a white selected capsule lost on the mannequin, and ranges at 0.6 of the child's half length, about 20 px at the stage's framing.
  - Seen: the shoulder's ranges hang from it in the standing posture, the Swing Z arc reaching the T-posed arm at its 90° end. The elbow's hinge arc lies horizontal in the T-pose, edge-on from the default camera.
- The checks: `yarn test` 8398 passed (one run failed `BoneSockets.test.ts`' allocation check under load, untouched here; it passes alone and on the rerun); tsc (both projects) clean; lint clean but the two `no-console` warnings; the docs ratchet at 100 % (nothing to look at).

**Section 5: the close (2027-01-01).**
- Notes:
  - the animation notes gain a bullet, The ragdoll body plan, after Joint limits in The animation graph (so no new `aek:covers`), and the ragdoll body plan in their first line;
  - the editor notes gain the Ragdoll folder in the Skeleton tab's bullet, after the joint limit's, and p406 in their first line;
  - the root `CLAUDE.md`'s `animation()` line in Bootstrap flow and both map lines name p406.
- `yarn verify:baselines` recorded (`--update`): the API's 53 ragdoll exports, `readAttributeFloats`, and Phase 1's physics names, which Phase 1 hadn't recorded; the docs at 100 %; no debug code in the production build or the embeds. The bundle's only changes are Phase 1's physics chunks: `EngineRapier.js` +0.9 kB gzip (+1.0 in the worker), `PhysicsWorker.js` +0.2, `physicsJsonCode.js` +0.3, the first download's physics group +0.6 kB (38 → 39 modules: `PhysicsJointKinds.ts`). The embeds' changes are a few bytes of chunk noise.
- `yarn sbp`: nothing of Phase 2 in any chunk (the ragdoll has no shipping caller yet; the animation group unchanged). Phase 1's growth had put the physics group 0.3 KiB over its 31 KiB budget and `assets/index.js` 0.1 over its 459. So `sbp.config.ts` raises the physics group 31 → 33 KiB, `assets/index.js` 459 → 461 and the initial download 464 → 465 KiB (463.8), each at least 1 KiB over, with the growth in their comments. After that, all 64 budgets pass.
- The checks: `yarn test` 8398 passed; tsc (both projects) clean; lint clean but the two `no-console` warnings.

**What Phase 2 gives Phase 3:**
- **The plan per instance:** `getRigRagdollPlan(rig, roles, ragdoll, () => readInstanceRagdollMeshes(data, world), opts?)`, cached by the identity of each. The rig is the scene data's (its `ragdoll` with it), the roles the graph's (`AnimGraphInstance.roles`) or the import's rig's. A miss costs 0.7-8.2 ms (Ækasha to MPFB, in Node), so the first plan of a rig belongs in the load, with the pooled bodies (Phase 0's V3), not at the start. Whether an instance-level `getRagdollPlan(entityId)` goes public is Phase 3's (R10).
- **The bodies at the shown pose:** each `RagdollBodyPlan`'s `bone` and its `offset` in that bone's frame. `RagdollPoses.ts`' `getRagdollBodyPoses` places every body from a pose's world matrices (the root's space; × the root's world matrix for the world). The capsule lies along the body's y, so a collider needs no rotation: `radius`, `halfHeight`, `mass`, `angularDamping` as they are. The bodies' velocities (the bones' motion over the last frame) are Phase 3's.
- **The joints:** each `RagdollJointPlan`'s `params` are `RagdollJointParams`, `JointParams` without the two bodies' ids: the frames (`frame1` with the ranges' centre in it), the anchors, the per-axis `limits`, the friction `motors` and `contactsEnabled: false`. Phase 3 adds the ids. The colliders take `RAGDOLL_COLLISION_GROUPS`, a `VISUAL` one's also a `visualGroup` and `excludeFromProbe` (Phase 1).
- **The `RAGDOLL` modifier's bones:** a body drives its `bone` (the body's pose × its `offset` inverted), and its `bones` list the rest it carries (a forearm's hand and fingers, MPFB's twist bones), which keep their local pose under it. The bones above the pelvis (a rig's `root`, its `Armature`'s joints) are no body's: the modifier leaves them to the pose and the root's following of the pelvis (the scope's).
- **The world's PGS iterations:** the ragdolls hold at 4 internal PGS iterations (Section 2's verdict), a world setting that steps every body. Phase 3 decides how a scene asks for it.
- **The start pose:** the arms of an idle rest on the hips, so unjoined capsules touch at a start (Section 1: up to 10 cm into MPFB's thighs in the reference posture). Phase 3 measures what the solver does with that (a push apart at the first steps) and, if it shows, turns those pairs' contacts off for the first steps or starts the arms a little out.
- **The rig in a scene's data:** a scene lists a rig only for role masks, IK, role notifies or sockets (Section 3), so the character asset's `ragdoll` key (Phase 4) has the gather list its visual's rig too. Until then a test or a scene lists the rig by a socket or a mask.
- **The draw:** `debug/_dbg__RagdollLines.ts`' `createRagdollLines().write(plan, worldMatrices, toGroup, selected)` draws a plan at any pose's world matrices, so a live ragdoll is drawn at the bones its modifier wrote (the Animation section's toggle, or the modifiers' draw). The editor's Ragdoll folder edits the rig's `ragdoll` for every instance after the save.
- **Not read:** p401's `limits` (the ragdoll's ranges are the table's and the rig's `ragdoll`'s). Each body's `group` is p407's limb group.

### Phase 3: The ragdoll and `RAGDOLL` — done
- The start and stop, both modes (the bodies pooled: Phase 0's V3), the modifier, the root following the pelvis, the bounds. Tests on real Rapier (`MAIN_THREAD`): a fall, the pose read back, `SIMULATED`'s path the same on every run.

#### Grounding (2027-01-01)

- **A character's instance root is its body's entity.** `createCharacter` puts the body on the visual's entity, and a JSON character's import visual is one group (`spawnImportedAsset(…, { group: true })`), which is also the animated instance's root. So the root's `TRANSFORM` is the capsule's, synced from the body. "The instance root following the pelvis" can't move the root without fighting the body. The skinned meshes, though, sit in the root by `AnimationData.presentation` (the mount, the drift and the tilt, `writePresentationTransform`). And everything reading bones goes through the skin frame's world matrix (`getBoneWorldMatrix`, `writeBoneSockets`, the LOD's significance sphere, the kernel's culling of each `SkinnedMesh`).
- **Interpolation writes only the Object3D.** `physicsInterpolationSystem` (`POSE_PRODUCERS`, before `ANIMATION`) writes a `BODY_DYNAMIC_VISUAL` entity's Object3D, while its `TRANSFORM` keeps the stepped pose. A headless body isn't interpolated. So a body the stage reads needs an Object3D of its own (`createGroupEntity` as the `target`).
- **A teleport snaps the interpolation.** `world.setTransform(entityId, { pos, rot, resetVelocity })` moves the body and calls the transform reset listeners, so physics' `onPhysicsTransformReset` shows the new pose as it is until a later snapshot lands. So a pooled body moved at a start doesn't streak from where it lay.
- **The evaluator's one bone write.** `writePose` (`AnimationEvaluate.ts`) writes the bones, pieces and morph weights for both paths: the clip player's `samplePose` and the graph's `poseGraphInstance` (the pose modifiers run inside the runtime's `evaluate`, before it). A clip player's instance with nothing playing is skipped unless `player.dirty`. A graph instance whose root isn't visible isn't posed. Animation LOD can hold or advance an instance without a pose. A simulated prop (`isSimulated`) is posed at the steps.
- **The animation feature already reaches physics from its lazy chunks.** `graph/FootCasts.ts` imports physics' state and groups, `AnimationSpawn.ts` a body type. Its install and entry import nothing of physics. So the ragdoll's runtime can import `createPhysicsEntity`, `createJoint` and the body API in a lazy chunk, and check `isPhysicsWorldEnabled` first.
- **The pieces already there:**
  - the plan's cache (`getRigRagdollPlan`) and the instance's meshes (`readInstanceRagdollMeshes`);
  - the body poses from bone matrices (`getRagdollBodyPoses`) and the reference posture (`getRagdollReferencePoses`);
  - a clip sampled at a time into a pose (`AdditiveReferences.ts`' `sampleReferencePose`; `ClipPoseSample.ts`' `sampleClipPose` since Section 2);
  - the scene data's rig lookups (`AnimGraphSceneData.ts`: `findSceneRigRoles`; a rig's `ragdoll` is read the same way);
  - physics' settle wait (`addPhysicsSettleWait`), which keeps a load's release until a ragdoll's bodies and joints exist;
  - the step gate (`addPhysicsStepGate`);
  - the world's `setNumInternalPgsIterations`, set by a scene's load code on the fresh world.
- **Who reads what:** p407 drives each joint's motors toward the animated pose before the ragdoll's blend, so that pose must still be there at the blend (the stage's input). Phase 4 snapshots the ragdoll's pose at the stop and hands it to the graph's `FROZEN` / `INERTIALIZE` switch, and places the capsule under the pelvis.

#### Decided (2027-01-01)

- **K1. The API,** on `aekasha/animation`, its entry file `ragdoll/RagdollApi.ts` importing the runtime's types only. The first call `import()`s the runtime, `ragdoll/RagdollRuntime.ts`, a lazy chunk, and sets it through a seam (`setRagdollRuntime`, as the graph runtime's).
  - `createRagdollAsync(entityId, { mode, plan?, planOptions?, world? })` → `Promise<boolean>`: the instance's ragdoll, its bodies and joints made and pooled (K4).
  - `startRagdollAsync(entityId, { mode, from?, impulse?, blendTime?, world? })` → `Promise<boolean>` (K6-K8).
  - `stopRagdoll(entityId, { blendTime?, world? })` → `boolean` (K9).
  - `deleteRagdoll(entityId, world?)` → `boolean`.
  - `getRagdollState(entityId, world?)` → `RagdollState | undefined`: `mode`, `isActive`, `weight` (the applied one), `bodyCount`, `sleeping` (the bodies asleep, from the proxies' copies).
  - `getRagdollBodies(entityId, world?)` → `readonly { segment, entityId }[] | undefined`: each body's entity, for an app's push or read.

  `world` is in the options for the coding standards' shape, but only the default world has physics, so another is refused (warned). R10's `getRagdollPlan(entityId)` isn't made public: `getRagdollBodies` covers what an app reads, and the plan's type is already public for `plan`.
- **K2. One ragdoll per instance, of one mode.** A collider's `visualGroup` is fixed at its create (Phase 1), so the mode is the ragdoll's. `createRagdollAsync` on an instance whose ragdoll has the other mode deletes it first (warned in the debug env). A start whose `mode` differs from the ragdoll's does the same, through K5's fallback.
- **K3. The plan:**
  - `plan` if given (an app's own, made with `createRagdollPlan`; a test's);
  - else from the cache, `getRigRagdollPlan(rig, roles, ragdoll, () => readInstanceRagdollMeshes(data, world), planOptions)`. The roles are the graph's (`AnimGraphInstance.roles`), else the import's rig's in the scene data (`findSceneRigRoles`), its `ragdoll` found the same way.
  - Refused, warned: no roles (the warning says the scene has to list the rig: Phase 2's Section 3 note, until Phase 4's character key does it), the plan's error, a `plan` whose bones aren't the instance's rig's.
  - **The instance's scale:** the plan is in the rig's units. The bodies take the skin frame's uniform world scale at the create (positions, offsets, radii, half heights, anchors × s; the masses as the plan's). A scale that isn't uniform is refused.
- **K4. The pool** (Phase 0's V3), made by `createRagdollAsync`, or by the start's fallback (K5):
  - **The bodies:** per plan body, a group entity (`createGroupEntity`, `managedBy` the instance, app id `<instance app id>:ragdoll:<segment>` when the instance has one, not persistent) as the `target` of `createPhysicsEntity`. The body is `DYNAMIC` with the plan's `angularDamping` and `initialTier: 'FULL'` (out of the tiers while pooled, as characters are), placed at the instance's shown pose (`getRagdollBodyPoses` × the skin frame). The collider is one `CAPSULE` (`halfHeight`, `radius`) with the density that gives the plan's mass (the shape's inertia with it) and `RAGDOLL_COLLISION_GROUPS`.
  - **`VISUAL` also gets:** `visualGroup` (a counter per world, the instance's ragdoll's own) on the collider, and `userData: { excludeFromProbe: true }` on the body.
  - **The joints:** once the bodies exist, the plan's `params` with `body1Id` / `body2Id` filled and the anchors scaled, all settings in the create (Phase 1's P1).
  - **Then the disable:** `setEnabled(false)` on every body. The joints are made between enabled bodies, then disabled, never inserted on disabled ones (i250's unchecked pattern).
  - **In a load,** the whole create is one `addPhysicsSettleWait`, so the release waits for the joints and the disables too. So a `SIMULATED` pool made by a scene's load code (awaited or not) is in the world before its first step, the same on every visit.
  - **Mid-scene** (`VISUAL`, or a `SIMULATED` one an app makes outside a step), the bodies may step for a frame or two before their disable lands on `WORKER_THREAD`. A `VISUAL` one meets only fixed and kinematic bodies and its own. A `SIMULATED` one made so isn't deterministic, and the debug env warns.
  - `AnimationData.ragdoll` (`@internal`, `RagdollInstance`): the plan, the mode, the bodies' entity ids and their body ids, the joints, the scale, the state (K6-K9) and its numbers in a `Float64Array`.
- **K5. The start's fallback,** for a start with no pool (or a pool of the other mode): `VISUAL` makes the pool then starts once it exists, a frame or more later. `SIMULATED` makes it behind a step gate: the call at step n (inside an `APP_PHYSICS_STEP` system, K7) adds `addPhysicsStepGate(n + 1)`, makes the pool and the start's pose from step n's state, and the runtime's own `APP_PHYSICS_STEP` system enables it at step n + 1 before releasing the gate. Phase 0 found a gated create the same world as a create inside the step on `MAIN_THREAD`, and deterministic in all three targets.
- **K6. The start** (`startRagdollAsync` with the pool made): at the step it's called in (`SIMULATED`), or the next (`VISUAL` from frame code), each body is enabled, then moved with `world.setTransform(bodyEntity, { pos, rot, resetVelocity: true })` (the interpolation snapped, Grounding), then given its velocities (`setLinvel`, `setAngvel`), then `impulse`. All of it happens in the call, so a pooled start's writes are one-way commands captured for the caller's step. The promise is for a fallback's create.
  - **`from`** (the pose the bodies start in):
    - `'SHOWN'` (the default for `VISUAL`): the last shown pose, each body's velocity its bone's motion over the last posed frame. The runtime keeps the bodies' world poses of each posed frame while the ragdoll is pooled (`getRagdollBodyPoses` into its numbers, no allocation: 14-16 rigid decompositions), and the frame's advance they moved over.
    - `'REFERENCE'`: the plan's standing posture, the pelvis where the rest pose puts it.
    - `{ clip, time }` (an `AnimationClipRef` and seconds): the clip sampled there (`sampleReferencePose`), its root's motion left out.

    `REFERENCE` and a clip are placed by the root's step pose (K7), their velocities the root body's (none without one).
  - **`impulse`** (`{ value: PhysVector, segment?: RagdollSegmentId }`, N·s): on that segment's body at its centre (`applyImpulse`), or without a segment spread over every body by its mass share, so each changes by the same velocity.
  - **`blendTime`** (seconds, default 0.1): the stage's weight from 0 to 1 (K8).
- **K7. `SIMULATED` is started and stopped at the step** (D7):
  - `startRagdollAsync` and `stopRagdoll` in `SIMULATED` are refused (warned) outside an `APP_PHYSICS_STEP` system (`getPhysicsSubStepIndex() < 0`).
  - `from: 'SHOWN'` is refused in `SIMULATED` (warned): the shown pose is the presentation clock's, so a start from it would differ with the frame rate. **`SIMULATED` has no default `from`**: its options type requires `REFERENCE` or a clip (`RagdollStartOptions`, a union on `mode`).
  - **The root's step pose:** its body's translation and rotation read at the step (`MAIN_THREAD`'s getters are the step's state), else its `TRANSFORM` (an app's root placed in load or step code). Then × the presentation's mount (its offset, yaw and scale, not the drift or the tilt, which are the animation clock's). On `WORKER_THREAD` a body's pose is the latched snapshot's, so the start isn't deterministic there (p428's).
  - **The world's PGS iterations:** the runtime never changes them. A `VISUAL` ragdoll steps at the world's own (Phase 0's Section 3: at rest, at 1), and raising them would change every other body's solve, so the hash. A `SIMULATED` start in a world under 4 warns in the debug env once per world, naming `setNumInternalPgsIterations(4)` in the scene's load code (Phase 2's R8 verdict).
- **K8. The `RAGDOLL` stage,** not a graph modifier (D9's "modifier, last in the list"):
  - **Where it runs:** the evaluator's `writePose` calls the runtime's `applyRagdollPose(data, world)` before `writeBoneMatrices` while `data.ragdoll` is active or blending, in both paths. So a clip player's instance ragdolls as a graph's does, and no graph changes.
  - **It reads** the pose as the animation made it (p407's motor target), so it runs after the pose modifiers.
  - **While it's active** the instance is posed every frame it's shown: `player.dirty` is set, so an idle clip player's instance isn't skipped. Animation LOD's gate still holds a far one at its rate.
  - **The target** of each body's bone: its root-space matrix, the skin frame's world matrix inverted × the body entity's interpolated world pose (its Object3D: position, quaternion) × its `offset` inverted, with the bone's own scale kept from the animated pose.
  - **The blend:** one parents-first pass over the rig (`computeRigWorldMatrices`' order) keeps each bone's root-space matrix as the pass goes. A body's bone's local target is its parent's root-space matrix (as blended so far) inverted × its target, and its local pose is lerped / nlerped from the animated one by the weight. The bones a body carries (`bones` after the first), and the bones above the pelvis (the root, an `Armature`), keep their animated locals. No allocation: scratch arrays per runtime, the body poses read straight from the Object3Ds.
  - **The weight** eases linearly with the frame's advance (`frameAdvance`), at `1 / blendTime`, toward 1 while active and toward 0 after a stop (K9).
- **K9. The stop** (`stopRagdoll`): the body bones' local pose is copied (the snapshot, `RagdollInstance.snapshot`: Phase 4's input), the bodies are disabled where they are (`setEnabled(false)`, no move), and the weight eases to 0 over `blendTime` (default 0.2; 0 at once) from the snapshot, not the bodies. `SIMULATED` is stopped at the step (K7), `VISUAL` anywhere. A stop before a fallback's create has finished cancels its start.
- **K10. The skin frame follows the pelvis,** not the root (Grounding).
  - While the weight is over 0, the presentation's place is replaced (`PRESENTATION` gains `RAGDOLL_X`-`Z` and a flag, read by `writePresentationTransform`): the skinned meshes' origin is put where the pelvis body is, less the rest pose's pelvis height (× the scale), along the root's up. It keeps the mount's yaw and scale, and drops the drift and the tilt. So the meshes' rest sphere is centred on the ragdoll, and the sockets, `getBoneWorldMatrix`, the LOD's significance and the culling follow it, whatever the root does.
  - An instance without a presentation gets one at the root's origin, as a graph's `yaw` does.
  - Through a stop's blend the place stays where the ragdoll lay; at weight 0 the flag is cleared, and the presentation is the root's again. A plain instance's app moves its root first; a character's capsule is Phase 4's (open question 3).
  - The root itself is never moved.
- **K11. The bounds** (p990's Animation):
  - **A ragdoll's sphere:** while the weight is over 0, a sphere round the bodies' capsules (each capsule's two end points ± its radius, in the skin frame's space, grown by 10 %) is set on each skinned mesh's `boundingSphere`, distant levels included, and on `meshLevels`' significance sphere. Each spawn sphere is put back at weight 0.
  - **For any instance:** `setAnimationBounds(entityId, { bones, margin? } | null, world?)` (on `aekasha/animation`, `AnimationBoundsDef`: `bones` as roles or names; `margin` metres, default 0.3) does the same from those bones' positions each posed frame, for a rig reaching far from its bind pose (a robot arm, a tentacle). A ragdoll's sphere wins while it shows. Both are written in the evaluator's bone write (`AnimationBounds.ts`, in the evaluator's chunk), so an instance without either pays one check.
- **K12. The life:**
  - the instance's removal or delete deletes its ragdoll (`disposeInstance`);
  - a body entity's delete (a world bounds exit, the app) stops the ragdoll and deletes the rest, warned;
  - physics' scene exit deletes the bodies with every physics entity, and the runtime's exit hook drops every ragdoll of that scene (a persistent instance's included: it keeps its animation, without a ragdoll);
  - `deleteRagdoll` during a blend stops at once.
  - Refused, warned: a non-instance, a simulated prop, an instance without skinned meshes, physics off (`isPhysicsWorldEnabled`).
- **K13. Tests on real Rapier,** `MAIN_THREAD` (as `FootCastsRapier.test.ts`), on an instance of `RagdollTestFigure.ts`' rig (a test import made from it, Section 1) with its plan given:
  - the pool made in a load and disabled before the first step;
  - a `VISUAL` start falling through a dynamic box onto a fixed ground, and the box not pushed;
  - a `SIMULATED` start at a step onto the box;
  - the pose read back (every body's bone within 1 mm and 0.5° of its body at weight 1, the bones it carries keeping their locals);
  - the blend's halfway pose;
  - a stop's snapshot held through its blend;
  - the fallback's gated start landing at step n + 1;
  - `SIMULATED`'s path per step the same with one sub-step a frame and with uneven frames (1, 3, 2 sub-steps), and on a second visit.

  Then one worker case in `PhysicsWorkerRequests.test.ts`' harness style: a pooled start's writes in the step's captured commands.

#### Sections

1. **The pool.** K1's entry and seam, K2-K4, K12's life and refusals, the test import from the ring figure (`RagdollTestFigure.ts` gains `makeRagdollTestImport`), the tests of the pool (made in a load, disabled, the groups and the visual group, `excludeFromProbe`, a scaled instance, the deletes). **Stop.**
2. **The start and the stop.** K5-K7 and K9, the runtime's step system, `getRagdollState`, `getRagdollBodies`, and K13's start, stop, fallback and determinism tests (the pose as the bodies' own, the stage not yet). **Stop.**
3. **The `RAGDOLL` stage and the frame.** K8 and K10 in the evaluator and the presentation, and K13's pose read back, blend and snapshot tests. A look in the browser: a `VISUAL` UAL mannequin on `?ragdollSpike=` in the gym (`_dbg__RagdollSpike.ts` gains `mannequin`, through the API), falling and lying on the Windows Chrome in the three targets. **Stop.**
4. **The bounds.** K11, the tests (a lying ragdoll's sphere holding every body, the spawn sphere back, `setAnimationBounds` on the robot arm's reach, no allocation), and the skinned bounds scene's look (`skinnedBounds`). **Stop.**
5. **The debug and the close:**
   - the Animation section's Ragdoll rows (mode, weight, bodies, asleep) and its Draw toggle, the live plan drawn at the bodies through `_dbg__RagdollLines.ts`;
   - the gym's permanent check: a `spikeVisualMannequin` variant (the mannequin lying in the corner through the API, `sameHashAs` `@spikeBase`) in all three targets, with Phase 0's hashes kept;
   - the notes (the animation notes' bullet, the root's line);
   - `yarn test`, `verify:baselines --update` (the API grows), the docs ratchet, `yarn sbp` (the runtime a lazy chunk, nothing in the first download);
   - "What Phase 3 gives Phase 4"; the phase marked done.

   **Stop.**

#### As built

**Section 1: the pool (2027-01-01).**
- **The files** (`features/animation/ragdoll/`):
  - `RagdollTypes.ts`: `RagdollMode`, `CreateRagdollOptions`, `RagdollBody` (public); `RagdollInstance` and `RagdollPhase` (`CREATING`, `POOLED`; Section 2 adds its own) `@internal`. `AnimationData.ragdoll` names it.
  - `RagdollSeam.ts`: the `RagdollRuntime` type (`create`, `delete`, `exitScene`), `setRagdollRuntime`, `getRagdollRuntime`. A leaf, types only.
  - `RagdollApi.ts` (the entry's): `createRagdollAsync`, `deleteRagdoll`, and `getRagdollBodies`, which K1 lists and Section 2 was to add. It came here: the pool's tests read the bodies through it. Its checks come before the chunk's load and are read again after it: not an instance, not the default world, a simulated prop, physics without a world.
  - `RagdollRuntime.ts`, the lazy chunk: the plan (K3), the skin frame's scale, the bodies, the joints and the disable (K4), the delete.
- **The hooks:** the feature's `disposeInstance` deletes the instance's ragdoll. `runAnimationSceneExit` drops every ragdoll's state in the default world after the graph chunk's exit. Physics' exit, later, deletes the bodies.
- **The scene data:** `AnimGraphSceneData.ts` gains `findSceneRigRagdoll` (the rig's `ragdoll`, the cache's key object).
- **Found: the backend's shapes take a 0 size for their default.** `RapierShapes.ts` reads `params.halfHeight || size.halfHeight` (and the same for the radius and the box's sizes), so a capsule with `halfHeight: 0` was made 0.25 m long. The ring figure's abdomen plans as a sphere (`halfHeight` 0). So a body with no cylinder is made a `BALL` of its radius. The backend is unchanged (the JSON schema refuses a 0 size; code can still pass one). Filed as `docs/issues/i090_physics-shape-zero-size-takes-the-default.md`.
- **`Array.at` in the hub's project:** the new type imports bring `RagdollPlan.ts` into `tsc -p hub`, whose lib has no `Array.at`. Its one call is an index now.
- **Not in this section yet:** K12's "a body entity's delete stops the ragdoll". Section 2's start and stop check their bodies are alive before they write.
- Tests (`ragdoll/RagdollPool.test.ts`, real Rapier on `MAIN_THREAD`, an instance of the ring figure, `RagdollTestFigure.ts`' new `makeRagdollTestImport`, with the figure's plan):
  - the bodies at the shown pose (a moved root), disabled, the plan's masses, `RAGDOLL_COLLISION_GROUPS`, an Object3D each and `MANAGED_BY` the instance;
  - `VISUAL`: each ragdoll its own visual group, its bodies `excludeFromProbe`;
  - still after 60 steps;
  - `settlePendingPhysicsEntities` waiting for the joints and the disable without an await;
  - a scaled instance: places × 2, masses kept;
  - the same call giving the same ragdoll, another mode making it again with the old bodies gone;
  - the deletes: `deleteRagdoll`, the instance's delete, a delete during the create (it resolves false and leaves nothing);
  - the scene exit;
  - the five refusals, each warned.
- The checks: `yarn test` 8407 passed; `tsc` (both projects) clean; lint clean but the two `no-console` warnings; the docs ratchet at 100 % (`ragdoll/` 53 → 66 exports).

**Section 2: the start and the stop (2027-01-01).**
- **The API** (`RagdollApi.ts`): `startRagdollAsync`, `stopRagdoll`, `getRagdollState`. The types (`RagdollTypes.ts`, public): `RagdollStartPose`, `RagdollImpulse`, `StartRagdollOptions` (K7's union on `mode`), `StopRagdollOptions`, `RagdollState`. `@internal`: `RAGDOLL_NUMBER` (the weight, its target and rate, the records' slots), `ROOT_STATE` (a start's root state), `RagdollPendingStart`, and the instance's `pendingStart`, `numbers`, `records`, `scratch`. The phase gains `ACTIVE`.
- **The start's options take `plan` and `planOptions`** too (not in K1): a start with no pool makes one, and an app's own plan has to reach it.
- **The root's state is read by the API at the call** (`readRootState`: the root's body's `readPoseInto` and `readVelocitiesInto` when it has one, else its `TRANSFORM`, else its Object3D; the mount's offset and yaw), so a fallback's start, made later, is placed from step n's state. The mount's scale isn't read: the ragdoll's scale (the skin frame's at the create) already holds it, and the bodies' sizes are that.
- **The maths** (`RagdollStart.ts`, in the runtime's chunk): each `from`'s world poses (`writeStartPoses`: `SHOWN` from the pose and the skin frame now, `REFERENCE` from the plan's posture cached per plan, a clip sampled in place), the velocities from the root's body (`v + ω × r`) or from the records, and the records themselves. Poses are 7 floats a body in a `Float64Array`, no double passed as an argument (the records run every posed frame).
- **The records** (K6's `SHOWN`): the evaluator's `writePose` calls the seam's `recordPose` after the bone write for an instance with a ragdoll; a pooled `VISUAL` one keeps its bodies' world poses of the last two posed frames with the animation clock's time. A start's velocities come from them when both are under 0.25 s old and apart; else from the root's body; else none. A start or a stop clears them.
- **The sampler moved:** `AdditiveReferences.ts`' `sampleReferencePose` is `ClipPoseSample.ts`' `sampleClipPose` (the feature's root), so the ragdoll's chunk samples a clip without the graph's chunk. `AnimationPlayer.ts`' `createPlayback` is exported (`@internal`) for the clip's playback.
- **K5's fallback, as built, has no step system:** the API adds the gate at step n + 1 synchronously in the call (`SIMULATED`), then the runtime (`startAfterCreateAsync`) awaits a microtask first, so the bodies are made after step n's systems and step n itself, makes the pool with its bodies at the start's pose (not the shown one: `createRagdoll` takes the `from` and the root state), waits for it (or for a create of the same mode already in flight), starts it with the pooled start's code, and the API releases the gate (in a `finally`). On `MAIN_THREAD` all of it lands before step n + 1; on a worker the start's writes are in step n + 1's commands. The mid-scene `SIMULATED` create's warning is left out when gated.
- **A later call wins:** a start waiting on its create is `pendingStart`; a stop (which then returns true) or a later start replaces it, and the first one resolves false. A start of a ragdoll already going keeps it going and applies its impulse.
- **K12's body delete:** a start or a stop first checks every body is alive (`checkBodies`); one gone deletes the ragdoll, warned.
- **The stop, for now:** the bodies disabled, the phase back to `POOLED`, the weight's target 0 and its rate from `blendTime`. The snapshot and the easing are Section 3's; `numbers[WEIGHT]` is set to the target at once until then.
- **`getRagdollState`:** `isActive` is also true while a start waits for its create; `bodyCount` 0 while creating; `sleeping` counts an active ragdoll's bodies by `isSleepingSync` on `MAIN_THREAD` (0 pooled), undefined on a worker (the proxies keep no sleep flag).
- **The PGS warning:** once per physics world object, in the debug env, at a `SIMULATED` start under 4 iterations.
- Tests (`ragdoll/RagdollStart.test.ts`, real Rapier on `MAIN_THREAD`, the step clock and the gates mocked in `PhysicsStepping`, the world stepped by the test):
  - `VISUAL` from `SHOWN`: every body enabled at the shown pose, a push spread by mass (the same velocity on each), falling through a dynamic box (which moves as its twin settling alone does) onto the ground;
  - `SHOWN`'s velocities from two records (a 5 cm move and a 0.02 rad turn over a 60th), and none from stale ones;
  - an impulse on one segment, and a start of a ragdoll going (the push again);
  - `VISUAL` without a pool (waiting shows as active, no gate);
  - `SIMULATED` from `REFERENCE` at a step, placed and turned by the root (1e-5 m), pushing a box, the PGS warning;
  - from a root body: `v + ω × r` on every body;
  - the refusals (outside a step, `SHOWN`, a clip not found);
  - without a pool: the gate at step n + 1, released after the start, no create warning; a stop before it's made dropping the start;
  - the stop: disabled where they lay through 30 more steps, a stop of none false, the pool started again; a `SIMULATED` stop only at a step; a body deleted;
  - `SIMULATED`'s path per step (a push at step 10, 200 steps, a fresh physics world each run): the same bit for bit with a frame a step, with frames of 1, 3 and 2 steps (the animation system run between), and again.

  Not yet: K13's worker case (the pooled start's writes in the step's captured commands), which comes with Section 3's tests.
- The checks: `yarn test` 8421 passed; `tsc` (both projects) clean; lint clean but the two `no-console` warnings; the docs ratchet at 100 % (`ragdoll/` 66 → 85 exports, `animation/` 235 → 237).

**Section 3: the `RAGDOLL` stage and the frame (2027-01-01).**
- **The stage** (`ragdoll/RagdollStage.ts`, in the runtime's chunk, the seam's `applyPose`): the evaluator's `writePose` calls it in place of `writeBoneMatrices` while `RagdollInstance.isPosing` (from a start until the weight is back at 0 after a stop), in both paths. It eases the weight by `frameAdvance`, places the skin frame (K10), then does one parents-first pass that writes each body bone's blended local into `pose` and every bone's matrix into `worldMatrices` (so no second matrix pass), and counts `matricesVersion`. A body bone's local target is the body's Object3D pose taken into the rig's space by the skin frame's inverse (its rotation and uniform scale), × the body's offset inverted, then into its parent's space through the parent's blended matrix (the inverse of its 3 × 3 on the position, its rotation on the rotation), the bone's animated scale kept. The position is lerped and the rotation nlerped (the shorter way) by the weight. No allocation: module scratch, the weight read from `numbers`, integers as the only arguments.
- **The weight eases from where it is:** a start no longer sets it to 1 (Section 2's stand-in). A start sets `isPosing` and `player.dirty`. The clip player's path keeps `player.dirty` on while `isPosing` (`player.dirty = instance.ragdoll?.isPosing === true` after the pose), so an idle instance is posed every frame; the graph's path runs every frame anyway.
- **The stop's snapshot** is the whole `pose` as the stop finds it (`RagdollInstance.snapshot`, rig-sized): the stage's last output. Through the blend back the body bones go from the animated locals toward it; the bodies aren't read.
- **The end:** at weight 0 after a stop the stage clears `isPosing`, hands the presentation back (`releaseRagdollPresentation`: the flag cleared, dirty), writes it and the bones as the plain write would. A delete (`deleteRagdoll`, the instance's, a scene exit) during a blend releases the presentation too, so the next pose is the animation's at the root's place.
- **K10 as built:** `PRESENTATION` gains `RAGDOLL_X`-`Z` and `RAGDOLL` (the flag), so `PRESENTATION_COUNT` is 17. `writePresentationTransform` takes the ragdoll's place when the flag is set: the mount's yaw and scale, no drift or tilt. So a `FOOT_LOCK`'s visual frame and `writePresentation` read the same place. While active, the place is the pelvis body's position in the root's space (the root's world matrix inverted) less the rest pose's pelvis body height × the mount's scale on the root's y (`getRestPelvisHeight`, cached per plan). Through a stop's blend it stays where it was. `AnimationMount.ts`' `createPresentation` is exported (`@internal`) for an instance without one.
- **The bodies' Object3Ds** are kept on the instance (`bodyObjects`, filled with the body ids), so the stage reads no storage a frame.
- **Tests** (`ragdoll/RagdollStage.test.ts`, real Rapier on `MAIN_THREAD`, the bodies' poses copied into their Object3Ds as physics' interpolation would):
  - at weight 1 every body's bone within 1 mm and 0.5° of its body, frames apart, and every other bone at its animated (rest) local;
  - halfway through a 0.2 s blend, the pelvis' local half way from the animated to the same bodies' weight 1 pose. Two ragdolls falling side by side the same way (each in its own visual group, so neither meets the other) drifted 1.8 cm apart in 60 steps, so the test takes the weight 1 pose from the same ragdoll a frame later instead;
  - a stop's blend holding the snapshot with the pelvis body moved 3 m after it, then at 0 the rest pose, `isPosing` off, `player.dirty` off, and the pool started again;
  - a delete during a blend;
  - the skin frame (a stand-in skinned mesh as the skin frame): under the pelvis by the rest pelvis height, the bones still on their bodies through it, and back at the root's origin after a stop at once.

  And K13's worker case (`ragdoll/RagdollWorker.test.ts`, `AnimationStepWorker.test.ts`' in-process worker): a pooled `SIMULATED` start inside a step's capture gives that step's commands (the enables, moves, rotations and impulses one per body, the velocities), and after the step the bodies are enabled at the plan's posture under the root.
- **The browser look** (`_dbg__RagdollSpike.ts`' `mannequin` case, through `aekasha/animation`'s API): the **Ækasha** mannequin, not the UAL one. It's the gym's player's import, with its rig already in the scene's data, so the gym's load doesn't change for the look. It stands at the spot in its bind pose, its `VISUAL` ragdoll pooled in the load, started at 1 s of every 7 from the shown pose with a chest push (the seed's direction) and stopped at 6 s with a 0.3 s blend, each logged with `getRagdollState`. The scene runner's variants `thirdPersonGymScene@spikeVisualMannequin` (600 steps: 2 s into its second fall, lying, `sameHashAs` `@spikeBase`: Section 5's permanent check, brought forward) and `@spikeMannequinBlend` (366 steps: a third into the blend back).
- **What the look showed** (the Windows Chrome on WebGPU, AMD RDNA 3, the three targets and `prodTest`): no console errors in any run. `@spikeVisualMannequin` hashes `ef57ca55` on `workerSab`, `workerMsg` and `mainThread`, the same as `@spikeBase`: the `VISUAL` ragdoll's bodies touch none of the simulation. `@spikeMannequinBlend` hashes `61d425a6` on all three targets (its steps differ from the base's, so it has its own hash). In the shots the mannequin lies flat on the floor at 600 steps, and kneels a third of the way back to its bind pose at 366. The first cycle started at 0 s, so its 10 s shot fell 1 s into the second fall, still in mid-air with a leg up. A Node check on the real rig (a throwaway test, deleted) found the stage exact at weight 1 (0.00 mm, ≤ 0.02°). The bodies were still falling 60 steps after the start, with the feet 0.69-0.84 m up; they lay by 120 steps and slept by 180. So the start moved to 1 s, and the 600-step shot now lands 2 s into the fall.
- **Checks:** `yarn test` 8427 passed (a run made during the scene runner failed `LimbClamp.test.ts`' allocation test under the load; it passed alone and in the rerun). `tsc` on both projects is clean. Lint shows 0 errors (the 2 old `no-console` warnings in `RagdollPlanRigs.test.ts`). The docs ratchet is at 100 %: ragdoll 53 → 89 exports, animation 235 → 238.

**Section 4: the bounds (2027-01-01).**

- **The state** (`AnimationData.bounds`, `AnimationBoundsState` in `AnimationTypes.ts`, `@internal`): the instance's skinned meshes that have a bounding sphere (distant levels too), their spawn spheres (4 floats a mesh), the mesh levels' spawn sphere, `setAnimationBounds`' bones (rig indices) and `BOUNDS_NUMBER`'s numbers: the sphere written, the ragdoll's, whether a ragdoll gave one, the margin and whether the spawn's are replaced. `AnimationBoundsApi.ts`' `getAnimationBoundsState` makes it (three-free, so the entry's `setAnimationBounds` takes no three code into a scene's chunk). The ragdoll's stage uses it too.
- **The write** (`AnimationBounds.ts`, the evaluator's chunk): `writePose`, after the bone write, calls `updateAnimationBounds` when the instance has a state (so an instance without one pays one check). The sphere is the ragdoll's while one gave it, else the bones'. It goes in place on each mesh's `boundingSphere` (the spawn's clones, so no other mesh shares them), on `meshLevels.sphere` (the LOD's measure) and on the animation LOD's numbers (`LOD_NUMBER.CENTER_X`-`RADIUS`). With neither, the spawn's spheres go back (the LOD's numbers through `AnimationLod.ts`' new `resetAnimationLodSphere`) and the state is dropped. An instance an animation LOD holds keeps its last sphere.
- **The fit** (`fitBoundsSphere`, over `getBoundsPoints`' scratch, grown only for a larger count): balls (a point and a radius), the sphere centred on their box, its radius the farthest ball's reach. It isn't the smallest sphere (within about √3 of it) but is cheap and never misses one.
- **The ragdoll's sphere** (the stage's `writeRagdollSphere`, after its matrices pass, every posed frame): each body's capsule **as its bone shows it** (the bone's matrix × the body's offset, the capsule along the body's y, its two ends ± its radius, in the rig's space, which is the meshes'), grown by 10 %. K11 said the bodies. The shown pose holds what's drawn through a start's and a stop's blend too, when the bodies aren't where the mesh is. The capsules' bones, half heights and radii are read from a typed array per plan (`getCapsules`). `releaseRagdollPresentation` (the end of a stop's blend, a delete, a scene exit) clears its flag, so the next pose gives the bones' sphere or the spawn's back.
- **`setAnimationBounds(entityId, { bones, margin? } | null, world?)`** on `aekasha/animation` (`AnimationBoundsDef`): the bones by name, else by role (the graph's roles, else the import's rig's in the scene data); the margin in metres (default 0.3), divided by the skin frame's world scale into the rig's units. It sets `player.dirty`, so an idle clip player's instance takes it at its next frame. Refused, warned: not an instance, a simulated prop, no bones, a bone neither a name nor a mapped role, a negative margin, no skinned mesh. `null` puts the spawn's spheres back at the next pose.
- **Found on the way:** the stage allocated about 1 KB a frame. `RigMatrices.ts`' `decomposeRigidMatrix` (Phase 1's, three calls a body a frame in the stage, and also in the pooled ragdoll's pose records and the simulated props' step) used `Math.hypot`, whose arguments V8 boxes. It's now `Math.sqrt` of the sum. `propAnimation`'s hash is unchanged (`b9e47d22` in all three targets) and `skinnedBounds` passes. The stage's `target.set(point)` became three writes, and `easeWeight`'s and the fit's `Math.min` / `Math.max` became comparisons.
- **What's left of the allocation:** a showing ragdoll's frames against the same instance posed by its player allocate about 8 B a frame in a test file of their own (`RagdollAllocation.test.ts`), under one boxed double. After the stage's other tests (other instance shapes through the same code) it's about 50 B a frame. The growth is new-space garbage, but V8's sampling heap profiler doesn't attribute it, the deopt trace shows only one-off "wrong map" deopts, and a bisection narrowed it to the stage's sphere fit and the state's first use without a cause. So that test's bound catches a boxed double a body a frame (256 KB over 10,000 frames, where `Math.hypot` was 10 MB), not the 64 KB of the other allocation tests. The browser bench is the measure that settles it (an open question for Phase 5's or p407's bench).
- **Tests:** `AnimationBounds.test.ts` (no physics, 6 tests, on the test character with a stand-in skinned mesh): the bones' sphere with its margin each posed frame, following a clip, the levels' sphere the same; the margin in metres on an instance scaled 2×; `null` putting the spawn's spheres back and dropping the state; the refusals; no allocation against the player's frames; the fit. `RagdollStage.test.ts` gains the ragdoll's sphere (the stand-in mesh is now a `SkinnedMesh` with a spawn sphere): every capsule held while it shows and through a stop's blend, then the spawn's sphere back and the state dropped; the ragdoll's winning over `setAnimationBounds`' bones, and the bones' after a stop; a delete putting the spawn's back. `RagdollAllocation.test.ts`, above. K11's "on the robot arm's reach" is a Node test on the test character, and a look: the arm's `GLB` rig isn't in the unit tests' imports.
- **The look** (`skinnedBounds`: the robot arm's bounds follow its turret and its fingers, `setAnimationBounds` with a 0.3 m margin): the scene runner passes in the three targets and `prodTest` on the Windows Chrome (the hash `811c9dc5` unchanged: no physics). A debug shot on WebGL shows the arm in view inside its own sphere, with no errors.
- **Checks:** `yarn test` 8437 passed. `tsc` on both projects is clean. Lint is clean (the 2 old warnings). The docs ratchet is at 100 % (animation 235 → 247, ragdoll 53 → 89).

**Section 5: the debug and the close (2027-01-02).**

- **The Ragdoll folder** (`debug/_dbg__AnimationSectionRagdoll.ts`, in the Animation section while the instance has a ragdoll; making or deleting one rebuilds the section): State (`VISUAL · active · weight 0.62`, `blending back`, `pooled`) and Bodies (`14 bodies, 3 asleep`, `being made`; on `WORKER_THREAD` the sleep isn't read, `asleep: on MAIN_THREAD only`), from `getRagdollState` at the window's update, so a frozen window keeps its moment. **Draw** toggles the new `debug/_dbg__RagdollOverlay.ts`. It draws each drawn instance's live bodies while the ragdoll is active: their Object3Ds taken into the rig's space and drawn under the skin frame's matrix, so the plan's sizes apply at the instance's scale. A pooled ragdoll's disabled bodies aren't drawn. It runs at `DEBUG_DRAW`, and a scene change forgets the drawn instances. `_dbg__RagdollLines.ts` gains `writeRagdollBodies` (a plan at body poses: the same capsules and joint frames as `writeRagdollPlan` at the bones that put them there, tested) and `beginWrite` / `endWrite` / `objects` on its lines, so one refill draws several plans. **Not looked at in the browser:** a Playwright script on the dev server could start the spike but not reach the app's modules (its `import()`s got separate copies that never saw the app's ECS world). The rows and the line write are unit-tested (`_dbg__AnimationSection.test.ts`' Ragdoll folder, `_dbg__AnimationSectionRagdoll.test.ts`, `_dbg__RagdollLines.test.ts`), the draw itself isn't.
- **The gym's permanent check** (`thirdPersonGymScene@spikeVisualMannequin`) was brought forward into Section 3, its hash `ef57ca55` = `@spikeBase`'s, with Phase 0's hashes kept.
- **The notes:** the animation notes' The ragdoll (after The ragdoll body plan), the bounds bullet's sphere that follows the pose, and The ragdoll's rows and draw under Animation debugging; the root's `animation()` line and its map line.
- **Checks:** `yarn test` 8441 passed (a run beside the baselines' build failed the animation editor's tests while the build rewrote the generated data; alone, all pass). `tsc` on both projects is clean. Lint is clean (the 2 old warnings). `yarn verify:baselines --update` recorded the API (`aekasha/animation` + 16 names: the ragdoll's API and types, `setAnimationBounds`, `AnimationBoundsDef`), the bundle and the docs (100 %: animation 247, ragdoll 89), and found no debug code in the production build or either embed. `yarn sbp`: 64 budgets within; the animation feature is 1.2 kB in the first download as before, 105.2 kB lazy. No shipped scene starts a ragdoll (the gym's spike is a `_dbg__` module), so the runtime's chunk isn't in the production build at all, and the evaluator's chunk (`AnimationEvaluate.js` 10.5 kB gzip) carries the seam's calls and `AnimationBounds.ts`.

**What Phase 3 gives Phase 4:**
- **The ragdoll on any instance:** `createRagdollAsync` in the load (a character asset's `ragdoll` key, Phase 4's, would call it from the feature's `assetsLoaded` hook, and make the gather list the visual's rig: today a scene lists it by a socket or mask, or the warning says so); `startRagdollAsync` / `stopRagdoll` in both modes; `getRagdollState`, `getRagdollBodies`.
- **The stop's snapshot:** `RagdollInstance.snapshot`, the body bones' locals at the stop (the rig's TRS layout), is what the graph's `FROZEN` / `INERTIALIZE` switch takes over from. Today the stage blends back to the animation from it over `blendTime`. Phase 4 hands it to the graph's switch instead, and puts the get-up AnimState in by facing (the pelvis body's up, `getRagdollBodies`' pelvis entity).
- **The capsule:** the root is never moved. The skin frame follows the pelvis (`PRESENTATION.RAGDOLL_*`), and at a stop with blend 0 the meshes jump back to the root. For a character the capsule has to be put under the pelvis at the hand-off (`setControlMode`, the body teleported with `setTransform(…, resetVelocity)`), before the flag is cleared. Open question 3 (`VISUAL`: held or carried) is Phase 4's.
- **The modes:** `SIMULATED` is started and stopped inside an `APP_PHYSICS_STEP` system, from `REFERENCE` or a clip, at 4 PGS iterations set by the scene. A character's tumble on the dynamic controller (deterministic on `MAIN_THREAD`) can start one at its step.
- **The bounds:** a showing ragdoll's sphere is its capsules' as drawn, so the culling and the LOD follow it through the get-up's blend too.
- **Known:** the residual per-frame allocation (open question 4); the zero-size capsule made a ball (i090).

### Phase 4: The hand-off and the get-up — done
- The control mode, the capsule, the snapshot, the get-up by facing, the toolkit graph's `ragdoll` AnimState, the character asset's key.

#### Grounding (2027-01-02, on `4923ff2c`)

- **The control mode today** (`Character.ts`' `setControlMode(id, mode)`, `CharacterTypes.ts`' `CharacterControlMode`: `CONTROLLED` | `PHYSICS_ONLY`) only sets `CharacterObject.controlMode`. The dynamic controller's tick applies a change (`Tumble.ts`' `applyControlMode`): into `PHYSICS_ONLY` the rotations are freed and the angular damping 0; back to `CONTROLLED` it starts the getting-up path (`isTumbling` and `isGettingUp`, the uprighting torque over `gettingUpDuration`, default 1000 ms, then `stopTumbling`: upright, the facing kept). In `PHYSICS_ONLY`, `deriveLocomotionState` returns `TUMBLE` whatever the body does. Nothing in the app or the toolkit calls `setControlMode`.
- **No control mode takes the capsule out of the world, and none holds it still.** A disabled body, a place to put it at, and a get-up that doesn't need the torque are all new. Only the tick writes the body (the controller's rule), so each goes through the tick.
- **A teleport snaps the interpolation only through `world.setTransform`** (the transform reset listeners, `PhysicsEntity.ts`' `onPhysicsTransformReset`). The tick writes through the body's API, whose `setTranslation` doesn't call them, so a capsule placed by the tick would streak from where it stood over the interpolation's frames.
- **The toolkit graph's way down and up:** `* → tumble` (priority 2, `locomotionState == 'TUMBLE'`, 0.3 s `INERTIALIZE`) plays `Tumble_Loop`; `tumble → getUpFront` on `GET_UP && faceUp < 0`, else `getUpBack` (`LayToIdle`), both `ONCE` at 1.5×, `tilt: 'UPRIGHT'`; a get-up leaves for `move` once the controller is out of `GET_UP` with a move, else for `idle` at its end. `faceUp` is the root's (the capsule's) world matrix's. The graph has 10 any-state rows: any of them could fire out of a `ragdoll` AnimState.
- **`UPRIGHT` places the visual** at the ground under the root (an upright capsule: its bottom) plus the clip's root path from its end (`readRootOffsetX` / `Z`), so the clip ends on the body. Its weight eases in at 1 / the switch's duration, and the drift's yaw eases back at 180°/s (`BODY`).
- **The stage's way back today** (Phase 3's K9, K10): the stop copies `data.pose` into `snapshot` and the weight eases to 0 from it, the skin frame held where the ragdoll lay until weight 0, when it jumps back to the root. The graph knows nothing of it: it went on evaluating under the stage all along.
- **A layer's last outputs** (`AnimLayerInstance.previous`, `beforePrevious`, rig-sized TRS) are what an `INERTIALIZE` or `FROZEN` switch starts from, recorded after the layer's switch and before the combine each frame. Written after frame k's graph evaluation, they're what frame k + 1's switch sees.
- **The animation feature's scene hooks:** `assetsLoaded` attaches the JSON characters' graphs (after character()'s, which made the visuals); there's no `objectsCreated`. character()'s `objectsCreated` starts the characters' body creates (synchronously, the kinds preloaded). `objectsCreated` hooks run in install order, so an animation hook there runs after the characters' creates started.
- **The test figure** (`RagdollTestFigure.ts`' `makeRagdollTestImport`) has no clips. A get-up test needs clips of the figure lying on its back and front.

#### Decided (2027-01-02)

- **H1. The hand-off is the ragdoll's, on any instance whose root is a character's entity** (a JSON character's visual, or a graph attached with `character`: the root's `CHARACTER`, else the instance's `characterRoot`). No character API for it: `startRagdollAsync` on that instance hands the character off (H3) and `stopRagdoll` hands it back (H5). `StartRagdollOptions.handOff?: boolean` (default true; false leaves the character alone: p407's hit on a standing character). The animation code imports character's types only and writes `CharacterObject`'s fields (H2), as `CharacterFacts.ts` reads them by name: no character code in the ragdoll's chunk.
- **H2. Two control modes and a place,** on `aekasha/character` (additive: `CharacterControlMode` widens; no code switches on it):
  - `HELD`: the controller keeps the body upright and where it is, as `CONTROLLED` at rest: the intent's moves, turn, jump and crouch ignored (cleared, as read), no tumble started (a pending one dropped), the idle grip. Other bodies still meet it.
  - `DETACHED`: the body out of the simulation (`setEnabled(false)` in the tick), the controller's state kept, its locomotion state `TUMBLE` (as `PHYSICS_ONLY`'s). Enabled again when it leaves `DETACHED`.
  - `setControlMode(id, mode, opts?)` gains `CharacterControlModeOptions`, read on the change: `place?: { position, yaw }` (into `CONTROLLED` only): the tick moves the body there upright, its velocities 0, through `world.setTransform(…, resetVelocity)` so the interpolation snaps (Grounding), then starts the getting-up path as today; with the body upright its torque is nil, so `GET_UP` lasts `gettingUpDuration` (the time the brain's moves wait). Stored on `CharacterObject.controlPlace` (`@internal`), taken by the tick.
  - `PHYSICS_ONLY` is unchanged.
- **H3. The start on a character:** `SIMULATED` sets `DETACHED` (the capsule out of the world's way, as D10), `VISUAL` sets `HELD` (the capsule stays, still: D10's "blocked from moving"). Both in the start's call, so a `SIMULATED` start in an `APP_PHYSICS_STEP` system (order 0) is applied by the controller's tick in the same step (order -10). The ragdoll's bodies never meet the capsule either way (`RAGDOLL_COLLISION_GROUPS`).
- **H4. The get-up's place: the capsule goes to the ragdoll, in both modes** (open question 3: held while it lies, carried at the get-up). At the stop (H5):
  - **The side,** by the pelvis body's facing: the figure's forward (the plan's reference posture's +z, taken into the pelvis body's frame once per plan) in the world, its up component. Under 0 `FRONT`, else `BACK`, the toolkit graph's rule for `faceUp`. A side get-up stays open question 2.
  - **The clip's start,** per clip and rig (cached: a `WeakMap` on the bound clip): the clip sampled at 0 in place (`sampleClipPose`), its bodies' poses in the rig's space (`getRagdollBodyPoses` on its rig matrices), and its root path's end offset (`readRootOffsetX` / `Z` at the end).
  - **The heading:** the trunk's direction on the ground, the pelvis body to the chest body (over 5 cm, else the pelvis body's figure-up), in the ragdoll and in the clip's start. The visual's yaw ψ turns the clip's onto the ragdoll's.
  - **The place:** the clip's pelvis body at its start put on the ragdoll's pelvis on the ground (x, z), so the visual's origin at the clip's start is the ragdoll's pelvis less the clip's pelvis turned by ψ (× the skin frame's scale); the capsule's ground point is that origin plus the clip's root path to its end, turned by ψ. Its height: the lowest body's bottom (each capsule's lower end less its radius) plus half the config's `height` (read by name, as the mount does) and 2 cm. Its yaw: ψ less the mount's yaw (the rig's +z to the body's +x). No cast: the floor is where the ragdoll lies.
  - The clips are the get-up's slots on the instance's graph (`getUpFront`, `getUpBack` by default; `StopRagdollOptions.getUp`'s `front` / `back` slot names over them), resolved through its clip sets. An instance without a graph, or a slot it can't resolve, places the capsule under the pelvis at ψ = the trunk's heading, warned once per instance.
  - Read at the stop's call: a `SIMULATED` stop is at a step (K7), so it's the step's state, deterministic on `MAIN_THREAD`. A `VISUAL` stop reads the bodies as the call finds them: it carries the capsule as deterministically as the ragdoll's start was (`SHOWN`: not; `REFERENCE` or a clip at a step on `MAIN_THREAD`: yes).
  - Phase 5's `VISUAL` tumble keeps its own capsule (it tumbles as before), so it needs the other way round, the get-up at the capsule: Phase 5 adds it as `getUp.at: 'CAPSULE'` on this phase's hand-back. Phase 4's is `'RAGDOLL'` only.
- **H5. The stop on a character:** `stopRagdoll(entityId, { getUp?, blendTime?, world? })`, `getUp?: boolean | { front?, back? }` (default true on a character, ignored elsewhere):
  1. The bodies are disabled where they lie and the snapshot taken (K9), as today.
  2. The place (H4) goes to the character: `setControlMode(id, 'CONTROLLED', { place })`. Its tick applies it at the next step (the same step for a `SIMULATED` stop in an `APP_PHYSICS_STEP` system), starting `GET_UP`.
  3. **The hand-over waits** until the capsule shows at its place: the shown step clock (`readPresentationStep`) reaches the controller's `internal.isGettingUpStartStep` + 1 (read by name), the step events' rule; at once without a clock. Meanwhile the stage keeps the ragdoll's presentation and shows the snapshot at weight 1 (the phase `HANDING_BACK`, `@internal`).
  4. **At the hand-over** (in that frame's stage, after its bone write, so frame k + 1's graph sees it): the snapshot rebased into the get-up's start frame, the frame H4 designed (the capsule's shown pose × the mount, ψ, the clip's root path): the bones above the pelvis take the clip's first frame, the pelvis bone's local is rewritten so its world pose is the ragdoll's, the body bones below keep their locals. Written into the base layer's `previous` and `beforePrevious` (no velocity: a lying ragdoll's is nil; a stop mid-fall loses its motion). The graph's drift is put at the get-up's start (no yaw, the tilt's weight 1, so `UPRIGHT`'s place applies at once), the ragdoll's Facts set (H6), the stage's weight to 0 at once.
  5. Frame k + 1: the graph's row from `ragdoll` into the get-up fires (`INERTIALIZE`), starting from the snapshot; the stage ends, the presentation the graph's. The inertialization carries what the clip's first frame and the ragdoll's pose differ by (the limbs, the pelvis's height and tilt), with nothing of the place or the facing left to blend for the capsule's place was chosen by it.

  `getUp: false` on a character: the capsule placed under the pelvis at the trunk's heading, the graph's Facts set to `NONE`, the stage's own blend back (K9's, over `blendTime`) to whatever the graph plays. An instance that isn't a character keeps Phase 3's stop.
- **H6. The graph's part: the ragdoll's Facts,** written by the ragdoll's runtime when the graph declares them with their types (no warning otherwise: a graph without them just doesn't know):
  - `ragdoll` (`BOOL`): true from a start (and while a start waits for its create) until the hand-over;
  - `ragdollGetUp` (`ENUM`, names `NONE`, `FRONT`, `BACK`): the hand-over's side, `NONE` without a get-up. The hand-off's choice is the Fact, so the rows and the place can't disagree.

  Written as an app's Facts are (`setAnimationFact`'s checked path, at the start and the hand-over only: no per-frame cost).
- **H7. The toolkit graph:** the Facts `ragdoll` and `ragdollGetUp`; an AnimState `ragdoll` (`{ slot: 'tumbleLoop' }`: the pose the stage blends from at a start, and p407's motor target; `onEnter` `fullBody` true, `bodyAction` and `airborne` false); `* → ragdoll` on `ragdoll` at priority 3 (over the tumble's 2), duration 0 (the stage's own blend is the way in); `ragdoll → getUpFront` on `!ragdoll && ragdollGetUp == 'FRONT'`, `→ getUpBack` on `'BACK'`, 0.4 s `INERTIALIZE`, priority 3, and `→ idle` on `!ragdoll` (0.3 s). Every any-state row gains `&& !ragdoll`, so none leaves `ragdoll` on the capsule's state (a `HELD` capsule reads `IDLE`, a `DETACHED` one `TUMBLE`). The `LIMB_CLAMP`'s `states` and the feet's modifiers are unchanged: the controller is in `GET_UP` through the get-up, which already turns the feet's off. No new clip slot.
- **H8. The get-up at rest** (`StartRagdollOptions.getUp?: 'MANUAL' | 'AT_REST' | { atRest: { minTime?, still? } }`, character instances only; default `MANUAL`): the runtime's `APP_PHYSICS_STEP` system (added with the first such start, order -2: after the app's at 0 and the animation step at -1, before the brains) checks each at step: from `minTime` (default 1.5 s) after the start, every body's position moved under `still` (default 2 cm) over the last 0.5 s, read at the step (`readPoseInto`: the step's state on `MAIN_THREAD`, the latched snapshot on a worker), then stops it with its get-up there. Step-counted, so on `MAIN_THREAD` a `SIMULATED` one gets up at the same step on every visit. Phase 5's tumbles and deaths build on it.
- **H9. The character asset's `ragdoll`** (`CharacterAssetSchema`, an imported asset visual with `animation` only; Phase 5 adds `onTumble` and `onDeath`): `{ mode: 'VISUAL' | 'SIMULATED', totalMass?, hands?, getUp?: 'MANUAL' | 'AT_REST' }`.
  - **The gather** lists the visual's import's rig in the scene's `rigs` when a character has it (Phase 2's Section 3 note), and fails a visual without a rig JSON.
  - **The pool:** animation's new `objectsCreated` hook (after character()'s, so the pool's bodies come after every character's body, in the list's order) calls `createRagdollAsync` for each such character's instance, its promise handed to `addPhysicsSettleWait`, so the pool is in the world before the first step on every visit. The ragdoll's runtime chunk is loaded in `assetsLoaded` for a scene with one, so the create starts synchronously.
  - The key's `getUp` is the default of the character's starts.
  - A `SIMULATED` key warns at the load (debug env) when the world's internal PGS iterations are under 4 (K7's warning, brought to the load).
- **H10. Tests on real Rapier, `MAIN_THREAD`:**
  - character: each mode through the tick (`HELD` still under a held move and a jump, no tumble on a hard push; `DETACHED` out of the world, a box falling through where it stood, enabled again; `place` upright at its place, its velocities 0, `GET_UP` for `gettingUpDuration`, the interpolation snapped); the path hash of the character course unchanged (nothing calls them);
  - the hand-off, on a dynamic character whose visual is the ring figure on a small graph (the test figure gains two get-up clips, lying on its back and on its front, with root motion): the modes set at the start, the side by facing, the place (the clip's start pelvis on the ragdoll's within 1 cm on the ground, the heading within 1°), the hand-over waiting for the shown step, the rebased snapshot's pelvis at the ragdoll's world pose (1 mm, 0.5°), the switch into the get-up, the stage ended, the get-up at rest at the same step on two visits, and a `SIMULATED` character's path the same with uneven frames;
  - the asset key: the schema, the gather's rig, the pool made in the load before the first step (`AnimationSceneCharacters.test.ts`).

#### Sections

1. **The character side.** H2: `HELD`, `DETACHED`, `setControlMode`'s options and `place`, the tick (`Tumble.ts`' `applyControlMode` and the intent's masking), the types and JSDoc on `aekasha/character`; H10's character tests. The character notes' control mode bullet. **Stop.**
2. **The hand-off and the place.** H1, H3, H4 (`ragdoll/RagdollGetUp.ts`: the side, the clip's start cache, the heading, the place), H5's steps 1-3 (the stop to the character, `HANDING_BACK`, the wait), the test figure's get-up clips, the tests of the modes, the side and the place. **Stop.**
3. **The hand-over to the graph.** H5's steps 4-5 (the rebase, the layer's last outputs, the drift, the stage's end), H6's Facts, `getUp: false`, H8's at-rest system, their tests (the rebased pelvis, the switch, at rest on two visits, the uneven frames). **Stop.**
4. **The toolkit graph and the asset key.** H7 in `humanoidLocomotion.animGraph.json` (`humanoidLocomotionGraph.test.ts`: the rows by values), H9 (the schema, the gather, the hook, the load's warning, their tests). The look: the gym's spike gains `?ragdollSpike=character` (the Ækasha mannequin as a JSON character on the toolkit graph, knocked down `SIMULATED` at a step and `VISUAL`, getting up at rest), on the Windows Chrome in the three targets: the hand-over's pelvis jump, the heading's error, the get-up's feet against the capsule's place measured. **Stop.**
5. **The close:** the animation and character notes (The ragdoll's hand-off; the character's modes), the root's lines; the scene runner variants (`spikeCharacterSimulated` with its path hash on `mainThread`, the base hashes kept); `yarn test`, `verify:baselines --update`, the docs ratchet, `yarn sbp`; "What Phase 4 gives Phase 5"; the phase marked done. **Stop.**

#### As built

**Section 1: the character side (2027-01-02).**
- **The types** (`CharacterTypes.ts`, on `aekasha/character`): `CharacterControlMode` gains `HELD` and `DETACHED`; `CharacterPlace` (`position`, the body's origin; `yaw`, the controller's `charRotation`: about +y, 0 facing +x) and `CharacterControlModeOptions` (`place?`). `CharacterObject.controlPlace` (`@internal`) holds a copy.
- **`setControlMode(id, mode, opts?)`** writes the mode and a copy of the place (so the caller's object can change after); a later call before the tick wins, a call without a place clears an earlier one's. A place with another mode than `CONTROLLED` is refused (false, warned, nothing changed). An `@example` now.
- **The tick** (`controllers/dynamic/ControlMode.ts`, new; `applyControlMode` moved out of `Tumble.ts`): still right after the body read. Leaving `DETACHED` enables the body, entering it disables it (the rotation locks kept). `PHYSICS_ONLY` as before. Into `CONTROLLED` or `HELD`: a place first (`getECSWorld().setTransform(entityId, { pos, rot, resetVelocity, resetForces })` with module scratch, `charRotation` set, the pose and velocities read again, which a worker proxy answers with its pending writes), then the getting-up path when there's a place or the mode before was `PHYSICS_ONLY` or `DETACHED`. Between `CONTROLLED` and `HELD` nothing else changes (today's code started the get-up on any change into a mode that wasn't `PHYSICS_ONLY`; with two modes that was the same thing).
- **`HELD` in the tick** (`DynamicCharacter.ts`): `clearIntentSubStep(intent)` without the copy before the intent's read, so the moves, turn and jump read 0 and `lastIntent` shows none; the turn is skipped (`faceYaw` with it); `updateCrouch` gets `isControlled` false, so the crouch pose holds. Everything else runs as `CONTROLLED` at rest: the grip, a steep slope's slide, a moving platform's ride, a tumble already going on getting up. No tumble starts because the sensors record one only while the applied mode is `CONTROLLED` (unchanged).
- **The pending tumble** (`Tumble.ts`' `applyPendingTumble`): dropped when the requested mode isn't `CONTROLLED` or a place is pending. The sensors recorded it in the flush under the mode before, and it's applied before `applyControlMode` (moving it after the body read would change a tumble's velocities read in the same step: Rapier's `applyImpulse` changes `linvel()` at once).
- **`DETACHED` and the sensors:** Rapier ends a disabled body's touches, so the floor sensor lets the ground go (`touchingGroundColliders` empty) and touches it once again when it's enabled.
- **The `CONTROLLED` path is unchanged** (the new checks are false there, and nothing calls `setControlMode` yet), so the path hashes don't move by construction. The scene runner's check of the character course comes with Section 5's runs.
- **Tests** (`controllers/dynamic/ControlModeRapier.test.ts`, real Rapier on `MAIN_THREAD`, the characters ticked and the world stepped by the test, a transform reset listener recording): `HELD` still for 90 steps under a held move, world move, turn, `faceYaw`, jump, crouch and run (within 1 mm, the yaw and the crouch blend unchanged, `IDLE`, `lastIntent` 0, gripping), and back to `CONTROLLED` with no `GET_UP`, walking; `HELD` and `CONTROLLED` dropped from 6 m side by side (only the controlled one tumbles); `DETACHED` disabled, `TUMBLE`, its touches gone, a box falling through its column to the ground, the body not moved, then back enabled with `GET_UP` and `IDLE`, grounded on one touch; a place from `HELD` with the body moving (at the place to f32, the yaw's quaternion, velocities 0, `charRotation`, `GET_UP` from that tick for exactly `gettingUpDuration` in steps, the yaw kept, one reset told for the entity, the caller's object copied); a place with `HELD` refused and warned, an unknown id false; `PHYSICS_ONLY` into `HELD` getting up.

  In the harness the physics delete hook isn't installed (it's the feature's install), so a test deleting a body's entity deletes the body with `deleteRigidBodySync` too.
- **The notes:** the character notes' The control modes bullet (Dynamic character controller), the file list's `ControlMode.ts`, and the friction and crouch bullets' modes.
- **Checks:** `yarn test` 8448 passed. `tsc` on both projects is clean. Lint is clean. The docs ratchet is at 100 % (character 115 → 117 exports), not recorded yet (Section 5's `--update`).

**Section 2: the hand-off and the place (2027-01-02).**
- **The files:** `ragdoll/RagdollCharacter.ts` (new, in the API's chunk, character's types and the kernel only): `findRagdollCharacter` (the root's `CHARACTER`, else the graph's bound character, else its `characterRoot`'s), `getHandOffMode` (`SIMULATED` → `DETACHED`, `VISUAL` → `HELD`) and `setRagdollCharacterMode` (the mode and a copy of the place, as `setControlMode` writes them). `ragdoll/RagdollGetUp.ts` (new, the runtime's chunk): H4. The rest is in `RagdollApi.ts`, `RagdollRuntime.ts` (now 617 lines), `RagdollStage.ts` and `RagdollTypes.ts`.
- **The types** (public): `StartRagdollOptions.handOff?`; `StopRagdollOptions.getUp?: boolean | RagdollGetUpSlots` (`front`, `back`; `RagdollGetUpSlots` on the entry). `@internal`: the phase `HANDING_BACK`, `RagdollSide`, and on `RagdollInstance` `heldFrame`, `character` (the character the start handed off, until the stop or a delete gives it back) and `side` (the last stop's, null without a get-up clip).
- **Found: the skin frame had to be held in the world.** Phase 3 kept a stopped ragdoll's meshes in the root's space (`RAGDOLL_X`-`Z`, turned by the mount's yaw), which was fine while the root never moved. The stop now moves the root (the capsule goes to the get-up's place, turned), so the meshes would have jumped with it. So the presentation gains `RAGDOLL_QX`-`QW` (`RAGDOLL` moves to 20, `PRESENTATION_COUNT` 21; `createPresentation` starts the rotation at identity), and `writePresentationTransform` takes the ragdoll's rotation from them. While the ragdoll is going the stage writes the mount's yaw there as before. At every stop `holdRagdollFrame` keeps the meshes' world pose (the root's world matrix × the presentation's transform) in `heldFrame`. After it the stage takes that into the root's current space each frame (position through the matrix's inverse, rotation by the root's inverse), so a blend back stays where the ragdoll lay whatever the root does. For Phase 3's stops (the root still) the figures are the same.
- **The start (H1, H3):** the API finds the character unless `handOff: false` or a ragdoll of the start's mode is already going (a push doesn't hand off). With a pool, the runtime's `start` (which takes the character now, as `startAfterCreateAsync` does) sets the mode after the bodies are enabled. Without one, the API sets it at the call, before the create, so a `SIMULATED` start at step n detaches the capsule in step n's tick and the ragdoll appears at step n + 1. If that start doesn't start (refused, stopped or deleted while waiting), the API's `finally` gives the character back (`CONTROLLED`), unless a later start holds it. A delete of a going ragdoll (`deleteRagdoll`, the instance's, a body deleted) gives its character back where the capsule is (`CONTROLLED`, no place); the scene exit doesn't (the characters go with it).
- **The place (H4, `writeRagdollGetUpPlace`):** the bodies' poses read from their bodies at the call (`readPoseInto`: the step's on `MAIN_THREAD`). The side from the figure's forward in the pelvis body's frame (cached per plan with its up and the chest's index, else the abdomen's). The trunk's heading runs from the pelvis body to the chest's (over 5 cm on the ground, in rig units over the scale for a clip), else along the pelvis' figure-up, else along its forward. The clip's start is cached per clip (`TransferableClip`) and plan: `createPlayback`, `sampleClipPose` at 0 in place, `getRagdollBodyPoses`, and the root path's end, the last key of `ClipRootMotion.offsetsX` / `Z`. The slot's clip is the graph's resolved slot's first variant. Yaws are wrapped to -π..π. The height: the lowest capsule point, plus half the controller's `config.values.height` (read by name; without one, the rest height × the scale), plus 2 cm. A mount's x / z offset isn't in the place (a character's mount has none).
- **The stop on a character (H5, steps 1-3):** the bodies are disabled, the snapshot taken and the frame held, as any stop does. Then `setRagdollCharacterMode(character, 'CONTROLLED', place)`. With a get-up clip the phase is `HANDING_BACK` at weight 1 (target 1). Without one, or with `getUp: false`, it's `POOLED` with Phase 3's blend back at once (Section 3 adds the Facts). `getUp: false` was Section 3's in the plan; its place (under the pelvis along the trunk) came here with the no-clip case, which is the same code.
- **The wait** (the stage's `updateHandingBack`, `isCapsuleShown`, before the weight's ease): the character gone, or the tick has taken the place (`controlPlace` cleared) and either no shown step clock, no `internal.isGettingUpStartStep` (read by name; a controller without it), the get-up already over (-1), or the shown clock at its step + 1. Meanwhile the stage shows the snapshot at weight 1 from the held frame. **At the hand-over, for now,** the phase goes to `POOLED` with target 0, so Phase 3's blend back runs over the stop's `blendTime` (the character dropped from the ragdoll). Section 3 replaces that with the rebase into the graph. A start during `HANDING_BACK` takes the ragdoll again (and the character, whose place is dropped if the tick hasn't taken it yet).
- **The test figure** (`RagdollTestFigure.ts`): `makeRagdollTestImport(bones, withClips)` and `RAGDOLL_TEST_CLIPS`: `stand` (the rest pose), `getUpBack` (lying on the back at 0.15 m, the hips turned -90° about x, the head toward -z, up in 1 s, the root 0.6 m along +z) and `getUpFront` (on the front at 0.2 m, +90°, the head toward +z, the root 0.3 m along +x and 0.5 m along +z). `RAGDOLL_TEST_GET_UP_TRAVEL` is their root travel.
- **Tests** (`ragdoll/RagdollHandOff.test.ts`, real Rapier on `MAIN_THREAD`; the step index and the shown step clock are the test's; a dynamic character whose visual group is the figure's instance, with a stand-in skinned mesh as its skin frame, on a graph playing the three clips' slots attached with `character`): `VISUAL` → `HELD` (still under a held move), a push on it going leaves the mode, a delete gives it back; `SIMULATED` at a step → `DETACHED` with the capsule disabled in that step's tick; `handOff: false`; a start waiting for its create holding the character at the call, stopped, given back; started on each get-up clip's first frame with the character turned 0.7 rad and stopped at once: the side, `HANDING_BACK`, the place exactly the capsule moved along the clip's root path by the visual's yaw (the body's plus the mount's quarter), the body's yaw kept, the height the lowest capsule point + half the height + 2 cm; pushed over and left to lie 180 steps: the clip's first frame's pelvis, placed back from the place, within 1 cm of the ragdoll's on the ground and its trunk within 1°; `getUp: false` (under the pelvis, the visual along the trunk, the blend back at once, no warning); a graph without the clip (under the pelvis, warned once over two stops); the hand-back (the meshes' world pose held through the tick's move and turn of the capsule, the body bones at the snapshot at weight 1 while the shown clock is at the get-up's step or before, then the blend back at its step + 1); without a clock, the hand-over right after the tick took the place.

  Found in the harness: a graph without `facts` throws a `TypeError` in the compile (the type requires it; the tests aren't type-checked).
- **Checks:** `yarn test` 8459 passed. `tsc` on both projects is clean. Lint is clean (the 2 old warnings). The docs ratchet is at 100 % (ragdoll 89 → 102 exports), not recorded yet.

**Section 3: the hand-over to the graph (2027-01-02).**
- **The files** (all in the ragdoll's folder): `RagdollHandOver.ts` (new, the runtime's chunk: the rebase, the drift, the stage's end), `RagdollFacts.ts` (new, the API's chunk: `hasRagdollFacts`, `writeRagdollFacts`; the graph seam's constants only), `RagdollAtRest.ts` (new, the runtime's chunk: H8). Changed: `RagdollStage.ts`, `RagdollRuntime.ts` (633 lines), `RagdollApi.ts`, `RagdollGetUp.ts`, `RagdollTypes.ts`, `RagdollSeam.ts` (`checkAtRest`), and `AnimationSystem.ts`' step system (below).
- **Where the hand-over runs:** the stage's check moved from the start of `applyRagdollPose` to its end, after that frame's bone write and sphere. So frame k (the first with the capsule shown at its place, `isCapsuleShown` as in Section 2) is the ragdoll's last frame, still at the snapshot, and frame k + 1 is the graph's. Section 2's stand-in (the blend back) is kept for a graph that can't take the pose, and it now starts the frame after too (Section 2's hand-back test was changed for that).
- **The hand-over** (`handOverRagdoll`, H5 step 4). It runs when the character is alive, the stop kept a get-up start (`RagdollInstance.getUp`, below), the side is set, and the graph declares both Facts (`ragdoll` `BOOL`, `ragdollGetUp` `ENUM` naming `FRONT` and `BACK`). Otherwise the stage blends back and the Facts go to `false` / `NONE`.
  - **The start frame V** is what the graph's `UPRIGHT` gives the clip's first frame on an upright capsule: the ground under the capsule's centre (the root's world position less half the controller's `config.values.height`, `readCharacterHeight`, factored out of the place), in the root's space, less the clip's root path to its end (`endX`, `endZ` × the mount's scale), turned by the mount's yaw, at the mount's scale, × the root's world matrix. It's computed from the root as it is in frame k, and no step runs between frame k and frame k + 1's graph in the same frame order. A drop of the capsule between them moves V with it.
  - **The rebase:** the snapshot's rig matrices are computed from the snapshot's locals (its ancestors included, so it's the pose the stage showed at the stop). The pelvis bone's (`plan.bodies[0].bone`) world pose is the held skin frame's world matrix (as `placeSkinFrame` left it that frame) × the snapshot's. That goes into V's rig space, then into the clip's first frame's parent of the pelvis (the clip's pose through `computeRigWorldMatrices`). The output pose: the clip's first frame for every bone not below the pelvis, the pelvis' new position and rotation (its scale the snapshot's), and the snapshot's locals below. It's written into the base layer's `previous` and `beforePrevious`, `HISTORY` 2 (no velocity).
  - **The drift:** `YAW` 0 (and the built-in `yawDrift`), `TILT_WEIGHT` 1, the tilt's target at none, its place at the mount's, `HAS_HEIGHT` 0 (a `GROUND` height starts at its target), no lean. The presentation's drift and tilt are cleared too (the next frame's graph writes them).
  - Then the Facts (`ragdoll` false, `ragdollGetUp` the side), the character and the get-up start dropped, the phase `POOLED`, the weight and its target 0. The stage ends itself (`endRagdollPose`: `isPosing` false, `releaseRagdollPresentation`), so the stage doesn't import the hand-over's module back.
- **The get-up start** (`RagdollGetUpStart`, exported from `RagdollGetUp.ts`, `@internal`): Section 2's cached `GetUpStart` now keeps the clip's sampled first-frame pose too. `writeRagdollGetUpPlace` returns it as `start` (null without a clip), and the stop keeps it on the ragdoll until the hand-over.
- **The Facts (H6):** `writeRagdollFacts(data, isRagdoll, getUp)` writes each Fact only when the graph declares it with its kind (and the enum the name). It doesn't warn and doesn't go through `setAnimationFact` (same effect, no warning path). When each is written:
  - `true`: at the API's call for a start without a pool (so also while it waits for its create), and in the runtime's start, a push included.
  - `false` / `NONE`:
    - a start that didn't start (the API's `finally`) while no other ragdoll goes or waits;
    - a stop with nothing to hand over to (not a character's, `getUp: false`, no clip);
    - a delete (the runtime's `deleteRagdoll`, which a mode change's re-create runs too; the start then writes `true` again).
  - `false` / the side: at the hand-over.
- **`getUp: false`** is unchanged in the runtime since Section 2 (the place under the pelvis, the blend back at once). It now also gets the Facts at `NONE` at the stop, so the graph's row out of `ragdoll` fires while the stage blends back.
- **The get-up at rest (H8):**
  - `StartRagdollOptions.getUp?: 'MANUAL' | 'AT_REST' | { atRest: RagdollAtRestOptions }` (`minTime`, default 1.5 s; `still`, default 2 cm; `RagdollAtRestOptions` on the entry). It applies to a start that hands off a character: the runtime's start makes `RagdollInstance.atRest` (`createRagdollAtRest`) only with a character, and a push or a stop clears it.
  - **Changed from the plan:** the check isn't a system added at the first such start. `addSystem` sorts the stage's array in place, so a start from a system ordered after it (a brain at -5) would shift the running stage's list and run a system twice. Instead, `animationStepSystem` (order -1, after the app's systems at 0 and before the brains) calls `getRagdollRuntime()?.checkAtRest(world, dt)` after its evaluation. So there's no new system and no change to any system's order.
  - **The check** (`checkRagdollsAtRest`, at a step only): the first step it sees the ragdoll going starts its clock and takes the anchor (every body's position, `readPoseInto`). A later step with any body more than `still` from its anchor takes the anchor again. The ragdoll is at rest when the time since the start is at least `minTime` and the anchor is at least `AT_REST_WINDOW` (0.5 s) old. This is an anchor, not a window of samples: a body creeping slowly is "still" until it has moved `still` from where the anchor caught it. The stop is the runtime's, with `getUp: true` at that step, so it places the capsule and starts `HANDING_BACK` as an app's stop does.
- **Tests** (`ragdoll/RagdollHandOver.test.ts`, 5 tests, real Rapier on `MAIN_THREAD`, a graph knowing the ragdoll as H7's does: the two Facts, a `ragdoll` AnimState on `* → ragdoll` at priority 3, `INERTIALIZE` 0.4 s rows into `UPRIGHT` get-ups, a row to `stand` on `!ragdoll`, and the get-ups back to `stand` at their end):
  - on the get-up clip's first frame and pushed over, lying where it fell: the Facts through it, `HANDING_BACK` until the capsule shows, then at frame k the stage ended (phase, weight 0, `isPosing` false, the Facts, the drift); at frame k + 1 the get-up's AnimState, the presentation the graph's, the hips bone's world pose within 1 mm and 0.5° of where the ragdoll showed it; the get-up then plays to its end into `stand` and the controller leaves `GET_UP`;
  - `getUp: false`: the Facts at `NONE` at the stop, the graph into `stand` the next frame, the stage blending back and ending;
  - the Facts through a waiting start stopped before its create, a start, and a delete (no warning);
  - the get-up at rest on two visits of a `SIMULATED` ragdoll pushed over at a step: started at step 30, stopped at step 227 (3.3 s) on both, the capsule's and the pelvis body's positions equal step for step over 317 steps with one frame a step and with 0-3 frames of uneven lengths, each visit ending in `stand` with the stage ended.
- **The harness** (`ragdoll/RagdollHandOffRig.ts`, new, tests only): Section 2's harness moved out of `RagdollHandOff.test.ts` so both files share it. The test file's mocked step index is passed in (a mock is hoisted per file). Its step runs `animationStepSystem` at its order before the ticks, and `resetWorldAsync` is a scene's visit again: the characters deleted, `resetPhysicsWorld`, the step count back at 0, the ground.
- **Found: the harness's visits weren't the same until it reset the world as a load does.** `createPhysicsWorld` alone kept Rapier's history (the freed handles, the broad phase, the islands), so even a lone capsule settled differently on each visit (by 5 µm over 5 steps, less with each visit). `resetPhysicsWorld` (flush, delete, create) made every visit the same, as p101 found for scene loads.
- **Found: the inertialization's first frame keeps all but 0.07 % of the offset, not all of it.** With no velocity, the quintic's first term is 10 x0 (t / t1)³, so at 60 fps over 0.4 s the frame after the switch shows the rebased pose less 0.068 % of its offset from the clip's first frame. On a ragdoll lying near the clip's start that's well under a millimetre. The test found it on a 1.7 m offset (bodies left standing by a missing step in the test) as 1.2 mm.
- **Checks:** `yarn test` 8464 passed. `tsc` on both projects is clean. Lint is clean (the 2 old warnings). The docs ratchet is at 100 % (ragdoll 89 → 118 exports, character 115 → 117), not recorded yet (Section 5's `--update`).

**Section 4: the toolkit graph, the asset key and the look (2027-01-02).**
- **H7 in `humanoidLocomotion.animGraph.json`:** the Facts `ragdoll` (`BOOL`) and `ragdollGetUp` (`ENUM` `NONE`, `FRONT`, `BACK`) after `tumbleSpeed`; the AnimState `ragdoll` after `getUpBack` (`tumbleLoop`, `onEnter` `airborne` false, `fullBody` true, `bodyAction` false; the tumble's default yaw, tilt and height); `* → ragdoll` on `ragdoll` (priority 3, duration 0), listed before the tumble's row; `ragdoll → getUpFront` / `→ getUpBack` on `!ragdoll && ragdollGetUp == 'FRONT'` / `'BACK'` (priority 3, 0.4 s `INERTIALIZE`) and `ragdoll → idle` on `!ragdoll` (0.3 s `INERTIALIZE`), listed before the tumble's get-up rows. The description names the ragdoll (its way in and out, the full-body list, the `FOOT_IK`'s).
  - **`ragdoll → idle` is at priority 3 too** (H7 gave it none). After a `getUp: false` stop of a `SIMULATED` ragdoll the Facts are `NONE` at once, but the detached capsule reads `TUMBLE` until its tick takes the place. At priority 0 the `* → tumble` row (2) would win out of `ragdoll`, and the tumble would then play its get-up on a standing capsule. At 3, idle wins.
  - **The any-state rows gaining `&& !ragdoll` are the base's four** (the tumble, both take-offs, the slide). The hit layer's five triggered rows are already closed by `(!fullBody || bodyAction)`, which `ragdoll`'s `onEnter` makes false. Its `* → none` at `exitPhase` 1 has no condition, and one would keep a hit from ending. The Grounding's "10 any-state rows" counted both layers. Only the base's can leave `ragdoll`.
  - **Changed from the plan: the feet's modifiers are off in a ragdoll.** `FOOT_LOCK`'s and `FOOT_IK`'s weights gain `&& !ragdoll`. H7 left them unchanged because the get-up is `GET_UP`, but a `VISUAL` ragdoll's `HELD` capsule reads `IDLE`, grounded, all through the ragdoll. The `FOOT_IK` would cast its six rays every frame and bend the `ragdoll` pose the stage blends in from (p407's motor target). The `LIMB_CLAMP`'s `states` are unchanged. The upper layers, the aim, the `LOOK_AT`, the breath and the hits are off by `fullBody`. The wall hands are off by their `states`.
  - Tests (`humanoidLocomotionGraph.test.ts`): the Facts and their compiled slots, the AnimState's slot and Vars; in from eleven AnimStates over the tumble and a take-off, the row `isAny`, priority 3, duration 0; no row out of it while `ragdoll` holds (twelve sets: the held and detached capsules' states, a slide, a fall, a take-off, a landing, a move, a crouch, `stopAction`, a side written early); out by the side under `GET_UP`, `NONE` into idle, and over a `TUMBLE` still read; the get-ups' rows (priority 3, 0.4 s, `INERTIALIZE`) and their way on as a tumble's; every other base any-state row false while `ragdoll`, and a hit refused; `ragdoll` added to the `BODY` height, `fullBody` and `airborne` lists; both feet's weights 0 in a ragdoll on an idle grounded capsule.
- **H9, the schema** (`CharacterSchema.ts`): `CharacterRagdollSchema`, strict, `{ mode: 'VISUAL' | 'SIMULATED', totalMass? (> 0), hands?, getUp?: 'MANUAL' | 'AT_REST' }`, in `CHARACTER_OVERRIDE_FIELDS`, so a save entry replaces it whole, and in `CharacterFields`, so it reaches `SceneCharacterDef`. "Needs its `animation`" is the gather's check, as the animation's visual is (not a schema refinement).
- **H9, the gather:**
  - **The checks:** `animation.ts`' `getCharacterRagdollProblems(reg, fields, where)`, errors only. A ragdoll without `animation` fails. A visual that isn't an import is left to the animation's error. An import without a rig JSON fails, and so does a rig lacking a required segment's roles. The last is `AnimationAssetChecks.ts`' new `getCharacterRagdollRigErrors(importId, rig)`, on `RagdollOverrides.ts`' new `getRagdollLackingRoles`, which `getRagdollDefProblems` now uses too; a rig's own `ragdoll` overrides stay the rig's errors.
  - **Where they run:** pass 1 runs them on an asset, and on a scene's latest save entry that changes its `animation`, `ragdoll` or `visual`; the scene pass on an inline character.
  - **The rigs:** `resolveRigs` appends the rig of each scene character with a `ragdoll`, whatever its graphs need. So a graph naming no role still gets the rig the body plan is made from.
- **H9, the load** (`AnimationFeature.ts`' `animationSceneHooks`, now exported `@internal` for the scene tests; `AnimationSceneSpawn.ts`):
  - **`assetsLoaded`:** after the graphs' attach, `loadSceneRagdollsAsync` loads the ragdoll runtime's chunk (`RagdollApi.ts`' `loadRagdollRuntimeAsync`, exported `@internal`) for a scene with a ragdoll key.
  - **The new `objectsCreated`:** after character()'s, so after every character's body create started. `createSceneCharacterRagdolls` goes through each character with `ragdoll` and `animation`, in the list's order. It makes the key's `getUp` the default of its instance's starts (`RagdollCharacter.ts`' `setRagdollCharacterGetUp`, a `WeakMap` by the instance's data). It calls the runtime's new `checkSimulatedWorld(label)` for a `SIMULATED` key: K7's PGS warning, once per world, in the debug env, now after the scene code too. Then it calls `createRagdollAsync` with the key's mode and plan options (`totalMass`, `hands`; one object per key's data, so the plan's cache, by identity, makes no plan again on a visit; none without either).
  - **The create starts synchronously** (the runtime loaded), and its own `addPhysicsSettleWait` holds the first step, so the hook adds none.
  - **A start's default get-up:** the API's start applies the key's `getUp` to a start on the character that gives none (`withCharacterGetUp`, a copy of the options at the start only).
  - **Not kept:** a start of the other mode makes the pool again with the rig's default plan, without the key's `totalMass` or `hands`.
- **Tests:**
  - `CharacterSchema.test.ts`: the key, its refusals (Phase 5's `onTumble` not yet a key), inline and in a save entry, replaced whole by one.
  - `devTools/gather/animation.test.ts`: the rig listed for a ragdoll on a graph naming no role, the key written; the failures without the animation, on a rig lacking roles, an inline character on an import without a rig, a save entry's.
  - `AnimationSceneCharacters.test.ts`: the load's hooks now the feature's. A `SIMULATED` ring figure character (a real skinned mesh, `RagdollHandOffRig.ts`' new `skinRagdollTestFigure`, so the rig's default plan is fitted from the scene data's rig), pooled and disabled before the first step, its 14 bodies' handles after the capsule's in the fresh world, the key's mass, the PGS warning naming the scene and the character, a start on it `DETACHED` and at rest by default, one with `getUp: 'MANUAL'` not. With the hook's create taken out, the pool test fails.
- **Checks:** `yarn test` 8469 passed. `tsc` on both projects is clean. Lint is clean. The docs ratchet is at 100 % (animation 247 → 251 exports, ragdoll 89 → 123, character 115 → 117), not recorded yet. The generated data changed only by the graph, and `.schemas/` by the key. The scene runner wasn't run: the graph's new conditions are false at their defaults, so no pose changes by construction (Section 5's runs check it).
- **The look** (`?ragdollSpike=character`, `_dbg__RagdollSpikeCharacter.ts`, dispatched by `_dbg__RagdollSpike.ts`; the driver `devTools/bench/ragdollSpikeGym.ts --cases character --setups tuned`, its shots in `.cache/bench/ragdollSpike/`). Not the JSON asset: the gym's spike code makes two Ækasha mannequins on dynamic capsules (1.6 × 0.5, no brain) on `humanoidLocomotion` with `character`, side by side at the spike's spot, `ragdollSpikeSim` `SIMULATED` (started in an `APP_PHYSICS_STEP` system from `REFERENCE`) and `ragdollSpikeVis` `VISUAL` (from frame code, the shown pose), each pooled in the load, PGS 4. Every 10 s from 1 s both are pushed over in the chest (backward, forward, to the side: 45 N·s, 0.2 up), `getUp: 'AT_REST'`, a forced stop after 8 s; three rounds. A `LATE_MAIN` watch logs each get-up 1.5 s after its end as one JSON line. The load path of H9 is `AnimationSceneCharacters.test.ts`'.
  - **Found: the hand-over frame flashed.** The first run's "jump" was 72-78 cm: at the hand-over's frame `applyRagdollPose` called `endRagdollPose` after the bone write, so that frame drew the snapshot's bones in the mount's frame. Fixed in `RagdollStage.ts`: the hand-over leaves the stage at weight 0, and the next frame's write (the weight-0 branch) ends it with the graph's pose. `RagdollHandOver.test.ts` now checks the hand-over frame still posing (`PRESENTATION.RAGDOLL` 1, the hips within 1e-4 of the lie) and the next not; with the old stage it fails (1.14 m / 1.10 m).
  - **The figures** (the Windows Chrome, WebGPU, AMD RDNA 3, `MAIN_THREAD`, `WORKER_THREAD` with the shared buffer and with messages; 6 get-ups a target, every one at rest into its get-up and on into `idle`):

    | | getUpBack | getUpFront |
    |---|---|---|
    | the hand-over's pelvis jump (the next frame's for scale) | 0.18-0.21 cm (0.2-0.3) | the same |
    | the trunk's heading at the hand-over | ≤ 0.13° | ≤ 0.13° |
    | its turn over the 0.4 s blend | −25 to −29° | −6 to +1.6° |
    | the feet's midpoint to the capsule at the end (the idle's 6.33-6.36 cm) | 6.33 cm | 11.21 cm |
    | the feet's line to the facing (the idle's −47.84°) | −47.85° | −50.66° |
    | the drift at the hand-over and the end | 0 | 0 |
    | the get-up | 1.02-1.03 s | 1.87 s |

    The turn over the blend is each clip's own first 0.6 s; its spread, about 5° a clip, bounds the heading's error. The `SIMULATED` stops' steps differ between `MAIN_THREAD` and the workers (deterministic on `MAIN_THREAD` only, as the character).
  - **Found: the front get-up's stance is held** (`docs/issues/i087_front-get-up-stance-held-by-foot-lock.md`): the idle's feet are 46.75 cm apart, `getUpBack` ends at 46.77, `getUpFront` at 57.12 and still 57.12 1.5 s later in `idle` (`MAIN_THREAD`), a visible lean. `FOOT_LOCK` takes `GetUp_Front`'s wide stance once the controller leaves `GET_UP` (its contacts run to the clip's end) and `Idle_Loop`'s keep it. The tumble's get-up has it too: the toolkit graph's and the clip's, not the hand-over. Not fixed here.
- **Checks after the look:** `yarn test` 8469 passed, `tsc` on both projects and lint clean, the docs ratchet at 100 % (not recorded). A Stop hook run under the browser's load failed `DeviceCapabilities.test.ts` once ("starts a later boot corrected, …"), 3/3 alone: `docs/issues/i165_device-capabilities-test-flaky-cache-read.md`'s area, unrelated.
- **Not yet:** the notes (the gather's, Characters in JSON's asset, the toolkit graph's line: Section 5).

**Section 5: the close (2027-01-02).**
- **The notes:**
  - the animation notes: The ragdoll's hand-off, after The ragdoll (the start, the place, the wait, the hand-over, the Facts, the get-up at rest, in JSON, the tests, the look, i087); The ragdoll's own bullet (the stop's held frame, the skin frame's rotation, the root moved only by a character's stop: Phase 3's "the root is never moved" and "Phase 4's input" were stale); the toolkit graph's line (the `ragdoll` AnimState, its rows, the any-state rows' and the feet's `&& !ragdoll`); The data assets' pointer to the key;
  - the character notes: Characters in JSON's asset line (`ragdoll?`) and the save entry's merge (`ragdoll` replaces). Section 1 had done the control modes;
  - the gather notes: `getCharacterRagdollProblems` beside the animation check, and `rigs` listing a ragdoll character's rig;
  - the root's `animation()` line (p406 Phase 4's hand-off) and the map's lines for the animation notes (the hand-off) and the character notes (the control modes).

  The readme has no ragdoll line yet (Phase 3 left it too): Phase 7's, with the Hub.
- **The scene runner's variant** `thirdPersonGymScene@spikeCharacterSimulated` (`gymCharacters=off&ragdollSpike=character&ragdollSpikeCharacter=simulated`, 1620 steps, no `debugger`). The spike's `?ragdollSpikeCharacter=simulated` is new: `ragdollSpikeSim` alone (`createRagdollSpikeCharacterCaseAsync`'s `isSimulatedOnly`). `ragdollSpikeVis` is left out because its at-rest get-up is read from bodies started by frame code, so its capsule's placed path would differ run to run in the path hash. The driver gained `--simulated-only` for it.
  - **The steps:** with the driver on `MAIN_THREAD`, the three knockdowns stop at steps 320 and 883 (both `getUpBack`: the forward push lands it on its back too) and 1378 (`getUpFront`, from the side push; it ends at about 1495). The first setting, 1200 steps, held only the two back get-ups, so the probe moved to 1620 (27 s), 2 s into the idle after the front one. The driver's figures are Section 4's again: the hand-over's pelvis jump 0.17-0.18 cm (the next frame 0.18-0.22), the heading ≤ 0.05°, the front get-up's stance 57.12 cm (i087).
  - **The hashes:** on `mainThread`, the probe `5e3f69b5` and the character path `a97246b0` (`TUMBLE` / `GET_UP` / `IDLE`), the same on the recording run and the one after it. At 1200 steps, three runs agreed the same way (`d2a63c9c`, `ee39aed1`). Its bodies are in the probe: a `SIMULATED` ragdoll's bodies aren't `excludeFromProbe`. The worker targets hash `fc3029d7` (both), under the gym's `unstableHash` (the character's tick, p428), which every variant inherits. So the variant needs no setting of its own (a variant's own `unstableHash` was added to the runner and taken out again).
- **The scene runs** (the Windows Chrome, WebGPU, AMD RDNA 3; the gym's variants, `characterCourse`, `animationShowcase`'s 22 variants, `terrainShowcase`, `exampleCharacter`, `exampleArmedCharacter`, `exampleEvents`, `exampleIkReach`, `skinnedBounds`, `propAnimation`, `physicsJson`, `physicsTiers`, `topDownTestScene`, in the three targets, `prodTest` and `debugger`): 180 passed, 0 failed, 40 new.
  - **The base hashes are kept:** every run with a baseline passed. That covers the gym's course and stairs, the character course's paths (Section 1's "by construction"), the showcase's rows on the toolkit graph (Section 4's "no pose changes by construction") and the examples.
  - **The 40 new** were the gym's spike variants, which no run had recorded. Their hashes are Phase 3's: `@spikeBase`, `@spikeVisualCorner`, `@spikeVisualProps` and `@spikeVisualMannequin` `ef57ca55` in all three targets, `@spikeMannequinBlend` `61d425a6`, `@spikePool`, `@spikeCreate` and `@spikeCreateGate` `f3daa4cc`, `@spikeCourseVisual` the course's (`e25fd69e` in the workers, `0ab89064` on `mainThread`). They're now recorded as local baselines for Phase 5's runs.
- **`yarn test`:** 8469 passed.
- **`yarn verify:baselines --update`:**
  - **The API:** `aekasha/animation` + `RagdollAtRestOptions`, `RagdollGetUpSlots`; `aekasha/character` + `CharacterControlModeOptions`, `CharacterPlace`. The internal modules' exports; `applyControlMode` moved to `ControlMode.ts`.
  - **The docs:** 100 % (animation 247 → 251, ragdoll 89 → 123, character 115 → 117).
  - **The bundle:**
    - `RagdollRuntime.js` is new in the production build (15.3 kB gzip, lazy): the scene hook's `loadSceneRagdollsAsync` reaches it, where in Phase 3 nothing shipped did.
    - `ClipPoseSample.js` (10.0 kB) and `SkinnedBounds.js` (0.7 kB) are chunks of their own now that the ragdoll's runtime shares them with the graph's (`AnimGraphRuntime.js` −9.3 kB, `AnimationSpawn.js` −0.4 kB).
    - `AnimationSceneSpawn.js` +1.0 kB, `DynamicCharacter.js` +0.3 kB.
    - The main chunk's animation group is 3 → 4 modules, 1.26 → 1.38 kB gzip: `RagdollSeam.ts` (37 B minified), since `animationStepSystem` calls `checkAtRest` through it.

    No debug code in the production build or either embed.
- **`yarn sbp`:** 64 budgets within; the animation feature 1.3 kB in the first download, 122.2 kB lazy.

**What Phase 4 gives Phase 5:**
- **The hand-off:** a `startRagdollAsync` on a character's instance takes the character (`SIMULATED` → `DETACHED`, `VISUAL` → `HELD`; `handOff: false` leaves it), and its `stopRagdoll` places the capsule at the get-up of the side the pelvis faces, waits for it to show there, and hands the pose to the graph. A death is a start whose stop never comes: the Facts hold `ragdoll` true, the capsule stays detached or held, and nothing is placed.
- **The get-up at rest** (`getUp: 'AT_REST'`, `RagdollAtRestOptions`) is checked at each step by `animationStepSystem`. A `SIMULATED` one stops at the same step on every visit on `MAIN_THREAD`. A dead ragdoll's sleep (Phase 5) can use the same check's anchor, at a step, without the stop.
- **`VISUAL` tumbles need the other way round** (H4's last bullet): the character tumbles its own capsule (`PHYSICS_ONLY` / `TUMBLE`, not `HELD`), so the get-up goes where the capsule is: `getUp.at: 'CAPSULE'` on the hand-back, with a start that doesn't hand off (`handOff: false`) and a stop that doesn't place. Today's hand-off would hold the capsule still (`HELD`) and then move it to the ragdoll.
- **The key:** `CharacterRagdollSchema` is strict, so `onTumble` and `onDeath` are refused today (`CharacterSchema.test.ts` checks `onTumble`). Phase 5 adds them. A start of the other mode pools again with the rig's default plan, without the key's `totalMass` or `hands` (Section 4's "Not kept").
- **The toolkit graph:** `ragdoll` and `ragdollGetUp` with their rows. A death's clip into the ragdoll (a notify at its fall) starts from `SHOWN` (`VISUAL`) or from the clip at its time (`SIMULATED`). The `ragdoll` AnimState (`tumbleLoop`) is what the stage blends in from.
- **The check:** `@spikeCharacterSimulated`'s hashes on `mainThread`, and the spike variants' local baselines.
- **Known:** the front get-up's stance held by `FOOT_LOCK` (i087, the tumble's get-up too); a stop mid-fall loses the ragdoll's motion (no velocity in the layer's outputs); a side get-up (open question 2); the showing ragdoll's last bytes a frame (open question 4); the worker targets not deterministic (p428).

### Phase 5: Tumbles and deaths — done
- `onTumble: 'VISUAL'`, the death clips' notify, the dead ragdoll's sleep.

#### Grounding (2027-01-02, on `a3621749`)

- **The tumble today** (`Tumble.ts`): a hard landing or wall hit (`tumblingGroundSpeedThreshold` 9 m/s, the wall's) is recorded by the sensors and started by the tick (`startTumbling`: rotations freed, `tumblingAngularDamping`, a random push of at most 1 N·s from `character:<id>`). The controller stays `CONTROLLED`; its locomotion state is `TUMBLE`. `updateTumbling` starts getting up after `tumblingMinTime` (2.2 s) once the body is under `tumblingEndMinVelo` (1.4 m/s) and `tumblingEndMinAngVelo`, so the capsule may still be sliding. `GET_UP` is an uprighting torque over `gettingUpDuration` (1 s), the facing kept from wherever the roll left it. The toolkit graph plays `tumble` (`Tumble_Loop`, a log roll rolling with the body) and at `GET_UP` the get-up by the capsule's `faceUp`.
- **When a tumble is shown:** `character.stepEvent`'s `STATE_ENTERED` (`CharacterEvents.ts`) is told at `APP_RENDER_SYNC` once the shown step clock reaches the step the state was entered in + 1, the bodies' shown poses ready, the bones not yet posed. So `TUMBLE` and `GET_UP` are heard at the frame that first shows them, from frame code: the moment a `VISUAL` start from `SHOWN` wants. `character.locomotionState` is the step's (inside the simulation) and too early for the shown pose.
- **`UPRIGHT` already gets a tilted capsule up** (`RootTilt.ts`' `writeUprightTarget`): the visual righted about the root by the shortest rotation, its origin at the ground under the capsule's centre at its tilt (`(half - radius) |cos tilt| + radius`), the clip's root path played so its end lands on the capsule. Phase 4's hand-over frame V assumes an upright capsule (the root less half the height), which only a placed capsule is.
- **The drift can turn but not move the visual:** `DRIFT.YAW` (eased back to the body at the graph's `yawRate`, 180°/s, clamped at `maxYaw`, 160°, in a `BODY` AnimState; the get-ups are `BODY`). There's no horizontal offset in the drift: a visual away from its capsule in x / z can only come back through the inertialization.
- **Graph actions** (`AnimActions.ts`) are a `TRIGGER` Fact an AnimState names, set by `requestAnimationAction` until an AnimState starts or the wait runs out, with `START` / `END` / `CUT` / `REFUSED` told on `animation.action`; the toolkit graph's are the gestures, the carries, `throw` and `dance`, each back to `idle` on `stopAction`. A slot's variants are drawn from the seeded stream `anim:<id>` when the AnimState starts (presentation), so a simulation can't know which variant a slot plays.
- **Notifies are presentation** (the animation clock): `animation.notify`, told after the frame's posing, `onEvent` with an `entityId` for one instance. A clip set's `notifies` are data, so a notify's time is known before the clip plays.
- **No death clip is kept.** UAL 1 and 2 have `Death01` and `Death02` (the purchased packs are in the gitignored `source/raw/` on this machine; `gapClips.py` starts `GetUp_Front` from `Death02`'s end, face down). `ualHumanoid.importedAsset.json`'s keep list has neither. The library is built by `buildUalHumanoid.py` from that list; the MPFB copy (`mpfbHumanClips.glb`) by `buildMpfbHuman.py`, retargeted from `ualHumanoid.glb`. `humanoidLocomotionClipSets.test.ts` checks every slot filled and both libraries' sets agreeing within two frames.
- **The tiers** (`physicsTiers()`): `FULL`, `FIXED`, `DISABLED`, `REMOVED`; the ragdoll's bodies are pinned `FULL` (out of the policy, as characters). Rapier sleeps a body at rest by itself (no solve while asleep; a touch wakes it).
- **The gym's course** (`@course`, 600 steps) makes one of its two players tumble. The animated player is the code-made Ækasha mannequin (`thirdPersonGymScene.ts`, `IS_PLAYER_ANIMATED`); which one tumbles is checked in Section 4.
- **Open question 4** (the showing ragdoll's 8-50 B a frame): p407's Phase 3 bench has an "N lying limp" path in the browser with allocation sampling, the measure the question asks for.

#### Decided (2027-01-02)

- **T1. The tumble ragdoll is `VISUAL` only and never takes the character.** The capsule tumbles as before (the simulation unchanged: the path hashes hold), so the start is `handOff: false` and the get-up goes to the capsule. A `SIMULATED` tumble (the capsule replaced by the ragdoll at the step) isn't in this plan.
  - `setRagdollOnTumble(entityId, opts | null, world?)` on `aekasha/animation` (`RagdollTumbleOptions`: `blendTime?`, the start's; `tether?: RagdollTetherOptions | false`, T3): a character instance's tumbles shown as its `VISUAL` ragdoll, `null` off. Refused (warned): not a character's instance (Phase 4's `findRagdollCharacter`), a `SIMULATED` pool (K2: one mode).
  - **The listener:** one `character.stepEvent` listener for the runtime while any instance is bound (none otherwise: the channel stays unheard). At `STATE_ENTERED` `TUMBLE` on a bound character: `startRagdollAsync(instance, { mode: 'VISUAL', from: 'SHOWN', handOff: false, getUp: 'MANUAL' })`, the ragdoll marked a tumble's (`RagdollInstance.tumble`, `@internal`). Its velocities come from the last two shown frames (K6's records): the fall or the run the capsule hit with. At `STATE_ENTERED` `GET_UP`, or any other state while a tumble's ragdoll goes (a delete, `PHYSICS_ONLY`): `stopRagdoll(instance, { getUp: { at: 'CAPSULE' } })`. A ragdoll the app started (not a tumble's) is left alone.
  - **The graph:** nothing new. The Fact `ragdoll` is true from the start, so `* → ragdoll` (priority 3) wins over `* → tumble` (2); out by `ragdollGetUp` as Phase 4's.
- **T2. The get-up at the capsule** (`StopRagdollOptions.getUp`'s `at?: 'RAGDOLL' | 'CAPSULE'`, default `'RAGDOLL'`, H4's last bullet):
  - **No place:** the capsule is left where it is. A character the start held (`HELD` / `DETACHED`) is given back `CONTROLLED` without a place (the getting-up path, the capsule's yaw kept). A tumbling one is left to its controller.
  - **The side** is the ragdoll's (the pelvis body's facing, H4), so the Fact and the pose agree; the capsule's `faceUp` isn't read.
  - **No wait:** the capsule is where it's shown, so `HANDING_BACK` hands over at the next stage (no `isGettingUpStartStep` check).
  - **The start frame V** is what `UPRIGHT` gives the clip's first frame on the capsule as frame k shows it, tilted or not: `RootTilt.ts`' righting and ground place shared (exported `@internal` for the hand-over, no double across a call), so Phase 4's placed (upright) capsule is its special case and V is computed one way.
  - **The yaw:** the drift's `YAW` is set to the ragdoll's trunk heading (H4's, onto the clip's) less the capsule's righted yaw, so V faces as the ragdoll lies and the rebase turns nothing; the get-up's `BODY` yaw then eases the visual onto the capsule's facing at the graph's `yawRate`. Past `maxYaw` (160°) the drift is clamped and the inertialization turns the rest.
  - **The place's difference** (the ragdoll's pelvis on the ground against the clip's pelvis at V) goes into the inertialization (0.4 s), as the limbs' does. T3 keeps it small; Section 4 measures it.
- **T3. The tether:** a `VISUAL` tumble's pelvis body is pulled toward the ground under the capsule's centre, so the ragdoll lies where the capsule ends (the Scope's words) and T2's difference stays small.
  - At each step (the runtime's step hook, with `checkAtRest` in `animationStepSystem`: the step's `dt`, not the frame's), the capsule's and the pelvis' positions read at the step (`readPoseInto`; a worker's latched snapshot), on the ground plane only: past a slack (default 0.25 m), an impulse on the pelvis body toward the capsule as a critically damped spring of time constant `time` (default 0.5 s) on the ragdoll's total mass, its change of speed capped (default 2 m/s a second), the pelvis' own horizontal speed damped.
  - It writes only the ragdoll's bodies, which meet only fixed bodies and their own (Phase 0's V2): no hash moves. Section 4's look tunes the defaults; `tether: false` turns it off.
- **T4. The death:** `startRagdollDeathAsync(entityId, opts)` → `Promise<boolean>` on `aekasha/animation` (`StartRagdollDeathOptions`: `mode?` (the pool's by default; required without one), `slot?` (default `'death'`), `notify?` (default `'ragdoll'`), `from?` and `impulse?` (the start's), `rest?` (T6), `blendTime?`, `world?`). A death is a start whose stop may never come: no get-up by itself, revived by `stopRagdoll` with a get-up (H5 or T2's).
  - **The clip:** the graph's slot, resolved through its clip sets (one clip: a slot with variants is refused for `SIMULATED`, whose step count needs the clip, and takes its first variant's notify time with a warning for `VISUAL`), its notify's time from the set's `notifies`, the time over the AnimState's speed that plays the slot when it's a number (an expression warned, taken as 1). No graph, no slot or no notify: the ragdoll starts at once (straight away).
  - **The graph's way in is a Fact,** not an action: `dead` (`BOOL`), written by the runtime when the graph declares it (as H6's), true from the call until a revive's hand-over. An app's graph enters its death AnimState on it. A Fact can't be refused or cut, which an action can, and the simulation's count (below) doesn't hear the presentation's refusals.
  - **The timeline, counted in steps from the call's step n** (`getPhysicsSubStepIndex()`; from frame code, the next step), so the capsule's part is deterministic on `MAIN_THREAD` in both modes when the call is at a step:
    - at n: a character's capsule `HELD` (the dying character stops: the intent ignored, no tumble);
    - at n + k, k = ⌈notify time / step⌉ (0 straight away): the capsule `DETACHED` in both modes (a corpse blocks nothing but its `SIMULATED` bodies), and a `SIMULATED` ragdoll started at that step from the clip at its notify time (`from: { clip, time }`, placed by the root's step state);
    - a `VISUAL` ragdoll starts at the notify told (`animation.notify` for that instance, from `SHOWN`, the records giving the clip's fall as velocities), or at step n + k + 1's shown frame if the notify never comes (the AnimState cut, the instance off screen), so a death always ends lying.
  - The runtime's step hook runs the schedule (beside T3's and `checkAtRest`), no system of its own (Phase 4's `addSystem` finding).
  - A death on a ragdoll already going (a tumble's, an app's) makes it dead at once: no clip, the capsule `DETACHED` at the call's step.
- **T5. A clip start's velocities:** `from: { clip, time }` also samples the clip a step earlier (`time - step`, clamped at 0) and adds each body's motion between the two to the root's velocity (K6 gave the root's only). So a death from its clip keeps falling the way the clip fell. Deterministic (the clip and the step are data). Phase 3's starts from a clip change with it (their tests: the velocities), the spike's `REFERENCE` starts don't.
- **T6. The dead ragdoll's rest** (`rest?: 'FREEZE' | 'SLEEP'`, default `FREEZE` for `VISUAL`, `SLEEP` for `SIMULATED`), checked by the at-rest anchor (H8's, `RagdollAtRestOptions` the death's `atRest?`), at a step:
  - **`FREEZE`:** at rest the bodies are disabled where they lie (a `SIMULATED` one at the step: deterministic), the snapshot taken and the frame held (K9's stop without the blend back), the phase `FROZEN` (`@internal`). The instance is then posed once more and skipped by the evaluator (no graph evaluation, no stage) until a stop, a start or a delete: a frozen corpse costs no bones a frame. A frozen `SIMULATED` corpse leaves the world (nothing meets it).
  - **`SLEEP`:** the bodies stay in the world; Rapier sleeps them, a hit wakes them. The stage keeps reading them each posed frame.
  - **The graph under a dead ragdoll** isn't evaluated once the stage's weight is 1: the body bones are the bodies' and the carried bones (fingers, toes) keep their last locals. So a dead `SLEEP` ragdoll costs the stage alone.
  - The tiers aren't used (the bodies stay pinned `FULL`): a far corpse under a tier policy is p420's.
- **T7. The revive:** `stopRagdoll` on a dead ragdoll is a stop as any (H5's place, or T2's at the capsule), frozen or not (a frozen one's bodies' poses are where they lie); the Facts `dead` false and `ragdoll` false with the side at the hand-over. `getRagdollState` gains `isDead` and `isFrozen`; the Ragdoll folder's State row shows `dead`, `frozen` and `tumble`.
- **T8. The character asset's key** (`CharacterRagdollSchema`): `onTumble?: 'VISUAL'` (refused with `mode: 'SIMULATED'`, a refinement naming T1), calling `setRagdollOnTumble` in the load; `onDeath?: { slot?, notify?, rest?, atRest? }`, the defaults of the character's `startRagdollDeathAsync` calls (kept as the key's `getUp` is, `setRagdollCharacterGetUp`'s `WeakMap`). The gather's checks: an `onDeath.slot` the character's graph doesn't have, a notify its clip sets don't name (errors).
- **T9. The toolkit graph:**
  - the Fact `dead` (`BOOL`); an AnimState `death` (`{ slot: 'death' }`, `ONCE`, no root path beyond the clip's, `onEnter` `fullBody` true, `bodyAction` true, `airborne` false, the `FOOT_LOCK`'s and `FOOT_IK`'s weights off in it);
  - `* → death` on `dead && !ragdoll` (priority 4, 0.2 s `INERTIALIZE`), and `&& !dead` on the base's other any-state rows (the tumble, both take-offs, the slide): `death` leaves only by `* → ragdoll`;
  - `ragdoll → idle`'s `NONE` row unchanged; a revive's rows are the get-ups (Phase 4's).
  - **The clip:** `Death01` (UAL 1) added to the keep list, the library rebuilt (`buildUalHumanoid.py`), its MPFB copy retargeted (`buildMpfbHuman.py`, the clips output only), the slot `death` in both base sets with the notify `ragdoll` where the knees give (set by hand, looked at in the animation editor, the two libraries within two frames). `Death02` (face down) if `Death01` doesn't fall cleanly in the look. The other clips' bytes in both GLBs must not change (checked by the clips' manifests and `propAnimation` / the showcase's hashes).
- **T10. Tests on real Rapier, `MAIN_THREAD`** (`RagdollHandOffRig.ts`' dynamic character on the ring figure; its test import gains a `death` clip with a `ragdoll` notify):
  - the tumble: a bound character dropped from 6 m tumbles (the capsule's path the same with and without the binding, bit for bit), the ragdoll started at the shown `TUMBLE` with `handOff: false` (the mode `CONTROLLED` throughout), the tether holding the pelvis within its slack plus a margin of the capsule at `GET_UP`, the stop at the shown `GET_UP`, the hand-over at the next stage with V on the tilted capsule (the rebased pelvis within 1 mm and 0.5°, the drift's yaw the heading's difference), no place written;
  - the death: `HELD` at n, `DETACHED` at n + k, a `SIMULATED` start at n + k from the clip at its notify (its velocities the clip's), the same steps and bodies on two visits with uneven frames; `VISUAL` at the notify told, and at n + k + 1 without it; straight away; a death on a going tumble's ragdoll;
  - the rest: `FREEZE` (the bodies disabled at the same step on two visits, the instance no longer posed, its bones held), `SLEEP` (the bodies asleep, a dropped box waking them), the graph skipped at weight 1;
  - the revive (a frozen corpse getting up at the ragdoll and at the capsule);
  - the key (the schema's refinement, the gather's checks, the load's binding and defaults) and `humanoidLocomotionGraph.test.ts` (the Fact, `death`'s rows by values, no other row out of it, the feet off).

#### Sections

1. **The tumble.** T1-T3: `setRagdollOnTumble`, the listener, `getUp.at: 'CAPSULE'` with V shared from `RootTilt.ts` and the drift's yaw, the tether at the step; T10's tumble tests. **Stop.**
2. **The death and the rest.** T4-T7: `startRagdollDeathAsync`, the Fact `dead`, the step schedule, the clip start's velocities, `FREEZE` / `SLEEP`, the evaluator's skip, the revive, `getRagdollState` and the Ragdoll folder's row; T10's death, rest and revive tests. **Stop.**
3. **The key, the toolkit graph and the clip.** T8 (the schema, the gather, the load) and T9 (the graph; `Death01` into both libraries through Blender, the clip sets' slot and notify); their tests. **Stop.**
4. **The look.** The gym's spike gains `?ragdollSpike=tumble` (the animated player's tumbles as `VISUAL` ragdolls, through `setRagdollOnTumble`) and `?ragdollSpike=death` (two mannequins on the toolkit graph dying, `SIMULATED` at a step and `VISUAL`, each revived after 6 s; `&ragdollSpikeCharacter=simulated` the first alone), on the Windows Chrome in the three targets: the tether's distance at the get-up, the hand-over's pelvis jump and the inertialized offset, the drift's yaw, the death's notify against the shown clip, the frozen corpse's cost. The scene runner: `@spikeTumbleCourse` (the course with the tumbling player's ragdoll: its path hashes `@course`'s on `mainThread`, `sameHashAs`; if the course's tumbler isn't the animated player, a scripted knock at a step), `@spikeDeathSimulated` (its probe and path hashes on `mainThread`). **Stop.**
5. **The decisions.** Section 4's "Decided after the review": the get-ups' `HOLD` and `drift.maxYaw` 180° in the toolkit graph (its MPFB copy too, `humanoidLocomotionGraph.test.ts` and the clip set tests still passing), the tether's defaults and its target (the get-up's pelvis spot: the side by the pelvis' facing at the step), the JSON pool's scale in `createSceneCharacterRagdolls` (a test on `AnimationSceneCharacters.test.ts`' JSON character: the pool's scale the mount's); their tests. The spike's tumble case again on the Windows Chrome (`devTools/bench/ragdollSpikeGym.ts --cases tumble --setups tuned`, no `--tether`, no `--hold-yaw`: the defaults now; expect about Section 4's last row, less with the target) and the death case (the first cycle's jump with the death at 2 s). The scene runner: the gym's variants and `@course` (the toolkit graph's change moves the course's player paths, whose tumble gets up: record again what changed and say why), `@spikeCharacterSimulated` recorded again (the scale fix), `animationShowcase`'s locomotion runs (the tumble's get-ups `HOLD` now). **Stop.**
6. **The close:** the animation notes (The ragdoll's hand-off gains the tumble and the death, or a bullet of their own), the character notes (Characters in JSON's key), the gather notes, the root's lines; the scene runs (the base hashes kept); `yarn test`, `verify:baselines --update`, the docs ratchet, `yarn sbp`; "What Phase 5 gives Phase 6"; the phase marked done. **Stop.**

#### As built

**Section 1: the tumble (2027-01-02).**
- **The files:** `ragdoll/RagdollTumble.ts` (new, the API's chunk: `setRagdollOnTumble`, the listener, the tether's defaults `createTetherNumbers`), `ragdoll/RagdollTether.ts` (new, the runtime's chunk: `pullRagdollTethers`). Changed: `RagdollRuntime.ts` (694 lines: the stop at the capsule, the step hook), `RagdollHandOver.ts` (the start frame through `RootTilt.ts`), `RagdollStage.ts` (no wait at the capsule), `RagdollTypes.ts`, `RagdollSeam.ts`, `graph/RootTilt.ts`, `AnimationTypes.ts` (`AnimationData.ragdollTumble`), `AnimationFeature.ts` (the dispose hook removes the binding), `AnimationSystem.ts`, the entry.
- **The types** (public, on `aekasha/animation`): `setRagdollOnTumble`, `RagdollTumbleOptions` (`tether?`), `RagdollTetherOptions` (`slack?` 0.25 m, `time?` 0.5 s, `maxAcceleration?` 6 m/s²), `RagdollGetUpOptions` (`RagdollGetUpSlots` and `at?: 'RAGDOLL' | 'CAPSULE'`; `StopRagdollOptions.getUp` takes it). `@internal`: `RagdollTumble`, `RagdollTumbleBinding`, `TETHER`, `RAGDOLL_NUMBER.GET_UP_YAW` (the count 8), and on `RagdollInstance` `isGetUpAtCapsule` and `tumble`.
- **The seam's `checkAtRest` is now `step`:** it runs `checkRagdollsAtRest`, then `pullRagdollTethers`. Section 2's death schedule joins it.
- **The binding** (T1): `setRagdollOnTumble` keeps `{ tumble, remove }` on `AnimationData.ragdollTumble`. Its listener is `onEvent` on `character.stepEvent` with the character's entity id, so only that character's events reach it, and there's no global listener. The feature's dispose hook removes it with the instance; `null` or a second call removes it too. The call also preloads the runtime's chunk, so a pooled tumble starts in the listener's call.
  - **At the shown `TUMBLE`:** a `VISUAL` start from `SHOWN`, `handOff: false`, `blendTime: 0`. The bodies are at the shown pose, so weight 1 at once shows nothing new. A blend would show the `ragdoll` AnimState's pose (`tumbleLoop`) for its first frames instead: the graph switches into it with duration 0 in the same frame. A pooled start is marked (`ragdoll.tumble`) right after the call. A fallback start is marked once its create resolves; a `GET_UP` before that drops the waiting start.
  - **At any other shown state:** the stop, with `getUp: { at: 'CAPSULE' }`, if the ragdoll is the tumble's and active. A ragdoll the app (or a death) has going or waiting is never taken or stopped.
- **The stop at the capsule** (T2, `handBackAtCapsule`): the character is the start's if it held one (given back `CONTROLLED` without a place), else the instance's (`findRagdollCharacter`). The side, the clip and the visual's yaw come from Phase 4's `writeRagdollGetUpPlace` (its place is computed but not used). Then `startHandingBack`, shared with Phase 4's path: it keeps the side, the clip's start and the yaw (`GET_UP_YAW`) and goes `HANDING_BACK`. The stage hands over in that frame with no wait (`isGetUpAtCapsule`).
- **The start frame V, one way for both** (`writeStartVisual`):
  - `RootTilt.ts`' `writeUprightTarget` is split into `writeUprightGround` (the righting and the ground, into the drift) and `addUprightPath` (a root path turned by the tilt and the yaws). Exported `@internal`: `writeUprightFrame` (`readRoot`, the ground, and the righted root's heading into `out[0]`) and `addUprightRootPath`. The target's maths is unchanged, value for value.
  - The hand-over sets the drift's yaw to the stop's visual yaw less the righted heading and the mount's yaw (`DRIFT.YAW`, the `yawDrift` slot, `PRESENTATION.DRIFT_YAW`), then adds the clip's path less its end. V is root × (place, tilt × yaw(mount + drift), scale), as `writePresentationTransform` composes it at the tilt's weight 1.
  - `resetGetUpDrift` no longer resets the tilt, the place or the yaw.
  - Phase 4's placed capsule is the upright case: its drift comes out at 1e-8 rad, not 0 (`RagdollHandOver.test.ts` now checks it under 1e-6), and its rebased hips keep their 1 mm and 0.5°. Phase 4's V read half the height from the config; the shared one reads the character's Facts (`HALF_HEIGHT`, `RADIUS`) as the graph's `UPRIGHT` does at k + 1.
- **Changed from T2:** `BODY` yaw doesn't clamp at `maxYaw` (only `HOLD` does), so no difference is clamped.
- **Found: the AnimState that eases the drift at frame k + 1 is `ragdoll`, not the get-up.** The drift runs before the rows, so the AnimState that played the frame's advance turns it. Under `BODY` (the toolkit's `ragdoll` today), frame k + 1 shows the ease's first step: 3° at 60 fps about the visual's origin, 13.6 mm at the test figure's hips. It's the start of a continuous turn, not a jump.
  - The test graph's `ragdoll` is `HOLD` (with `maxYaw` 180°), so frame k + 1 checks the rebase alone.
  - **For Section 3:** the toolkit's `ragdoll` AnimState could be `HOLD`, so the visual also stays put while the capsule rights itself. But `HOLD` clamps at the graph's `maxYaw` (160°), and a difference from 160° to 180° would then turn the rest at once. Decided with the look.
- **Changed from T3: the tether pushes every body alike**, each its mass × the change of speed, not the pelvis alone. A `VISUAL` ragdoll solves its joints at the world's PGS iterations (1 by default), and a push on the pelvis alone stretched them.
  - The spring is on the pelvis' ground distance to the capsule's centre past the slack, and the damper on their velocities' difference. Its acceleration is capped at 6 m/s², under a lying body's friction on the gym's ground (2), so it steers a fall or a roll but doesn't drag a body at rest.
  - It allocates nothing: its impulse object is reused, which a worker's commands copy at capture.
- **Tests** (`ragdoll/RagdollTumble.test.ts`, 5 tests, real Rapier on `MAIN_THREAD`, `RagdollHandOffRig.ts` with `characterStepEventSystem` run in each frame):
  - the capsule's path and states over 600 steps of a 6 m drop with a sideways push are the same bit for bit unbound, bound and bound without the tether;
  - the pelvis from the capsule at the stop: 0.32 m tethered, 0.49 m not (`AEK_RAGDOLL_FIGURES=1` prints it);
  - the start in the frame that first shows `TUMBLE` (not the one before), `CONTROLLED` and no place throughout, weight 1 at once, the graph in `ragdoll`;
  - the stop in the frame that first shows `GET_UP`, handed over in that frame (the hips within 0.1 mm of the lie), and at k + 1 the get-up with the hips within 1 mm and 0.5°, the capsule untouched;
  - the get-up to its end, the drift eased to 0;
  - an app's ragdoll left alone through a tumble;
  - a `HELD` character stopped at the capsule: given back where it stands, into the get-up;
  - the refusals (no instance, not a character's, a `SIMULATED` ragdoll), a second call and `null` (the listener removed), and the binding gone with the instance's delete.
- **Found in the harness:**
  - **i045 in the rig:** the rig's 0.3 m radius leaves the floor sensor above the floor, so its characters are never grounded and never tumble. `makeCharacterAsync` takes a `config` now, and the tumble tests give `groundDetectorOffset: 0.18`, the issue's workaround.
  - **The random streams:** two unbound visits differed from the tumble's step, because the push draws from `character:<id>`, which a scene load restarts and the rig's `resetWorldAsync` didn't. It calls `resetRandomStreams()` now, as `loadScene` does.
- **Checks:** `yarn test` 8473 passed (`LimbClamp.test.ts`' allocation test failed once in the full run and passes alone, Phase 3's flake under load). `tsc` on both projects is clean. Lint is clean. The docs ratchet is at 100 % (ragdoll 123 → 132 exports, graph 429 → 431), not recorded yet.
- **Not yet:** the Ragdoll folder's `tumble` in its State row (Section 2, with `dead` and `frozen`). The ragdoll runtime now imports `RootTilt.ts` from the graph's chunk, so the bundle may share it as a chunk: Section 5's baselines.

**Section 2: the death and the rest (2027-01-02).**
- **The files:** `ragdoll/RagdollDeath.ts` (new, the API's chunk: `startRagdollDeathAsync`, the clip's lookup, the step schedule `stepRagdollDeaths`), `ragdoll/RagdollDeathEnd.ts` (new, a leaf: `endRagdollDeath`, shared by the API, the death and the runtime without a cycle through `RagdollApi.ts`). Changed: `RagdollRuntime.ts` (739 lines), `RagdollApi.ts`, `RagdollAtRest.ts` (the freeze), `RagdollStage.ts` (the frozen pose), `RagdollStart.ts` (T5), `RagdollFacts.ts`, `RagdollSeam.ts`, `RagdollTypes.ts`, `AnimationEvaluate.ts` (the skips; its header now says why it's over 800 lines: 809 before this section), `AnimationTypes.ts` (`AnimationData.ragdollDeath`), `AnimationFeature.ts`, `AnimationSystem.ts`, the Ragdoll folder, the entry.
- **The types** (public): `startRagdollDeathAsync`, `StartRagdollDeathOptions` (`mode?`, `slot?`, `notify?`, `from?`, `impulse?`, `rest?`, `atRest?`, `blendTime?`, `world?`), `RagdollRest`; `RagdollState` gains `isDead`, `isFrozen` and `isTumble`. `@internal`: `RagdollDeath`, `RagdollDeathState` (`CLIP`, `STARTING`, `DEAD`), the phase `FROZEN`, `RagdollInstance.isFrozenPosed`, `RagdollAtRest.isFreeze`, the seam's `markDead`, `checkRagdollInstance` (the API's check, exported for the death).
- **The call** (T4): refused (warned) as a start is, and for no mode (no pool and no `mode`), a `SIMULATED` death from frame code (K7's rule) and a `SIMULATED` death on a slot with variants. The clip is the graph's slot's (its first variant, warned for `VISUAL`), its notify's time from the clip's notify list (the graph's registry: the clip sets' notifies and code's), over the first AnimState playing the slot's speed (an expression warned, taken as 1). No slot or no notify is warned, and the ragdoll starts at once; no graph starts it at once quietly.
  - **The promise resolves at the ragdoll's start** (true), or false when a stop, a delete or a failed start comes first. A second call while a death goes returns the first's promise.
  - **The schedule:** `startStep` is the call's step, or -1 from frame code, taken by the first step the hook sees. At its first step the hook counts `fireStep` (`startStep + ⌈wait / dt⌉`) and `fallbackStep`. At `fireStep` the capsule goes `DETACHED` and a `SIMULATED` ragdoll starts from `{ clip, time: notify }` (the death's `from` over it when given; without a clip, `REFERENCE`). A `VISUAL` one starts at the notify (an `animation.notify` listener with the instance's entity id, from `SHOWN`).
  - **Changed from T4: the `VISUAL` fallback** is at `fireStep + ⌈0.1 s / dt⌉`, from the step hook, not at step n + k + 1's shown frame. The hook runs whether the instance shows or not, and the shown clock lags the step by up to a step, so the notify comes at n + k or n + k + 1 (the test: the 31st or 32nd frame). The fallback starts from `SHOWN` too.
  - **Changed from T4: `blendTime` defaults to 0.** The bodies start at the pose, and the graph enters its `ragdoll` AnimState with duration 0, whose pose would show under a blend (the tumble's finding).
  - **The runtime chunk:** the schedule runs in the runtime's step hook. A death without it loaded loads it, and a call at a step holds the next step (`addPhysicsStepGate`) until it has.
  - **Dead is marked by the start itself:** the runtime's `startRagdoll` marks an instance whose death waits (`CLIP` or `STARTING`) dead (`markDead`): the ragdoll's character the death's, no tumble's, its rest asked for, the listener removed, the promise resolved. So an app's start during the clip makes the corpse too.
  - **A death on a going ragdoll** (`ACTIVE`: a tumble's, an app's) is dead at the call: its character (the ragdoll's, else the instance's) `DETACHED` at once, `markDead` through the seam.
- **The Fact `dead`** is written by `writeRagdollDeadFact` (`!!data.ragdollDeath`) at the call and the end, and with the other two Facts.
  - **Changed from T7: it goes false at the stop,** not at the hand-over. The get-up's rows read `ragdoll`, which stays true until the hand-over, so a graph between the stop and the hand-over stays in its `ragdoll` AnimState either way.
- **The rest** (T6):
  - **`FREEZE`:** the at-rest anchor (`createRagdollFreeze`, the death's `atRest`) freezes at rest (`freezeRagdoll`, in `RagdollAtRest.ts`): the bodies' poses read at the step into `scratch.poses`, the bodies disabled, the phase `FROZEN`. The stage's next posed frame poses it from those poses (not the Object3Ds, which a disabled body's interpolation may no longer write), then keeps the snapshot and the held frame (`isFrozenPosed`). After that the evaluator skips the instance before its LOD: no pose, no bones, no graph; only its pieces when its root moves.
  - **Its presentation stays in the root's space,** so a root moving under a frozen corpse would carry it. A dead capsule is `DETACHED` and doesn't move.
  - **`SLEEP`:** nothing at rest; Rapier sleeps the bodies.
  - **The graph under a dead ragdoll:** once the stage's weight is 1 (`ACTIVE` or `FROZEN` before its pose), the evaluator runs only `writePose` (the stage), off screen too, so the ragdoll's sphere follows the bodies. Animation LOD's `HOLD` still holds it.
- **The revive** (T7): `stopRagdoll` on a `FROZEN` ragdoll stops as on an `ACTIVE` one (its bodies' poses read where they lie).
  - **A stop while the clip plays or the start waits cancels the death:** the character is given back `CONTROLLED` where it stands, `dead` goes false, a waiting start is dropped, and the promise resolves false. Its mode is checked as a stop's: a `SIMULATED` one only at a step.
  - **For Section 3:** T9's "`death` leaves only by `* → ragdoll`" leaves a cancelled death's graph in `death`. The toolkit graph gets a row out of it on `!dead` (to `idle`, 0.3 s).
  - **A delete ends the death with its ragdoll** (`endRagdollDeath` in the runtime's delete; the feature's dispose hook ends one still waiting without a ragdoll). So does a scene's exit. `releaseCharacter` gives back a `HELD` or `DETACHED` character (a `VISUAL` death's is `DETACHED`).
- **T5** (`addClipVelocities`): a clip start samples the clip a step earlier (clamped at 0) and adds each body's motion to the root's velocity (angular as the shorter turn). The velocity maths is shared with the records' (`writePoseVelocity`). Phase 3's and 4's clip starts' tests are unchanged: their clips are still at those times.
- **The Ragdoll folder's State row:** `VISUAL · active · weight 1.00 · dead`, `frozen` as the phase, `· tumble`.
- **Tests** (`ragdoll/RagdollDeath.test.ts`, 14, real Rapier on `MAIN_THREAD`). The test figure gains a `death` clip (standing to lying on its back in 1 s) and the rig's clips its slot, with a `ragdoll` notify at 0.5 s registered by the test.
  - **The timeline:** `SIMULATED` `HELD` at the call's step, `POOLED` to n + 29, then `DETACHED` and started at n + 30, the promise true. T5: every body turning at π/2 rad/s with the hips, rigid within the secant's error. Two visits with uneven frames: the same start step and bodies, bit for bit.
  - **`VISUAL`:** started in the frame that tells the notify (the 31st or 32nd), `DETACHED` at n + 30, weight 1 from the next frame, `FREEZE` asked for. The clip kept out by a Fact: started at n + 36.
  - **Straight away and going:** no slot on the graph: warned, started at the call, a second call the first's promise. On a going ragdoll (`handOff: false`): dead at once. Refused: a `SIMULATED` death from frame code.
  - **The rest:** `FREEZE`: the bodies disabled, posed once, then `matricesVersion`, the bones and the skin frame unchanged over 10 steps. `SIMULATED` with `FREEZE`: the same freeze step and bodies on two visits. `SLEEP`: the graph not run at weight 1 (a Fact that would take it out of `ragdoll` unread), every body asleep, a dropped box waking them.
  - **The revive:** a frozen corpse at the ragdoll (placed, handed over once shown, into a get-up, `dead` false); at the capsule (handed over at once, the capsule untouched); a stop during the clip (the death cancelled, the promise false, never started).
- **Checks:** `yarn test` 8489 passed. `tsc` on both projects is clean. Lint is clean. The docs ratchet is at 100 % (ragdoll 123 → 144 exports), not recorded yet.

**Section 3: the key, the toolkit graph and the clip (2027-01-02).**
- **The key** (T8, `CharacterSchema.ts`): `CharacterRagdollSchema` gains `onTumble?: 'VISUAL'` (a literal) and `onDeath?` (`CharacterRagdollDeathSchema`, strict: `slot?`, `notify?` (non-empty strings), `rest?: 'FREEZE' | 'SLEEP'`, `atRest?: { minTime? (≥ 0), still? (> 0) }`, strict too). A `superRefine` refuses `onTumble` on a `SIMULATED` key at `ragdoll.onTumble`, naming why.
- **The load** (`AnimationSceneSpawn.ts`' `createSceneCharacterRagdolls`, after the pool's create):
  - `setRagdollCharacterDeath(data, onDeath)` keeps the defaults in a `WeakMap` beside the get-up's (`RagdollCharacter.ts`; `withCharacterDeath` puts them under a call's own, a copy only when there are some). `startRagdollDeathAsync` applies them after its instance check, so `death.opts` holds the merged options and the runtime's `atRest` read needs no change.
  - **Found: `setRagdollOnTumble` can't be called from the load.** The character's body, and so its `CHARACTER`, comes in the physics settle, after `objectsCreated`, so `findRagdollCharacter` finds none and the call refuses. The binding is split out as `bindRagdollTumble(data, entityId, characterEntityId, opts, world)` (`@internal`, unchecked), which `setRagdollOnTumble` calls after its checks and the load calls with the instance's own entity: a JSON character's `CHARACTER` is made on its visual's group, the instance's root. The listener filters `character.stepEvent` by that entity, so it hears the character once it exists.
- **The gather** (`devTools/gather/animation.ts`' `getCharacterRagdollProblems`, now given the graphs and sets too, so the asset, a save entry and an inline character are all checked): only with `onDeath`, whose slot (default `death`) must be one the graph plays (`compileAnimGraph`'s slots), the set filling it (the last of the character's that does) one clip for a `SIMULATED` key, and its clip (a variant's first) given the notify (default `ragdoll`) by any of the character's sets (a clip's notifies are the clip's). Errors, as T8 says. A notify a scene registers in code fails the gather then: a JSON character's death names its notify in data. Nothing is checked without `onDeath` (a death from code starts at once without a slot, warned).
- **The clip** (T9): `Death01` (UAL 1, 72 frames at 30 fps: it clutches its stomach, the knees bend, and it falls onto its back, its root still until 0.8 s and then 0.65 m back) falls cleanly; `Death02` isn't needed.
  - **The notify `ragdoll` at 0.667 s** (frame 20): the knees have given (the pelvis 0.21 m down) and the topple back has begun (the pelvis moving back at 0.8 m/s, speeding up). Measured in a background Blender from UAL1.blend (the pelvis, head and knee angles per frame, and renders from the side and front). The same time in both sets (the MPFB clips are baked frame for frame). Not yet looked at in the animation editor: Section 4's look.
  - **The builds:** the keep list gains `Death01` at its end. `buildUalHumanoid.py library` and `buildMpfbHuman.py clips`: each GLB gains `Death01`, and every other clip's channels are byte-identical to before (a script comparing each animation's samplers' bytes). Only an accessor index moved in the skins, their inverse binds unchanged. `mpfbHumanGapClips.glb` and `mpfbHumanRifleClips.glb` came out byte-identical.
  - **The retarget's check:** `Death01`'s ankle is 56.1 mm off the library's. That's in line with the other clips that lie or roll (`KipUp` 67.6, `Roll` 66.0, `LayToIdle` 53.6).
  - **The encode:** `checkUalPlayback.py library mpfb` puts the encoded `Death01` within 0.38 mm of its source on the library and 0.76 mm on the MPFB human.
  - **The budgets:** `ualHumanoid` is 1.26 MB of 1.3. `mpfbHumanClips` at 1.41 MB went over its 1.4 MB budget, raised to 1.45. The Hub's counts (73 → 74 clips: the toolkit, animation and the two animation technique pages), the readme's and the root's are updated. The root's and the readme's other lines wait for Section 5.
- **The toolkit graph** (T9):
  - The Fact `dead` (`BOOL`) and the AnimState `death` (`{ slot: 'death' }`, `ONCE`, `onEnter` `airborne` false, `fullBody` true, `bodyAction` true; `BODY` yaw, tilt and height: the capsule is `HELD` and the clip lies down in place).
  - The rows: `* → death` on `dead && !ragdoll` (priority 4, 0.2 s `INERTIALIZE`), and `&& !dead` on the tumble's, both take-offs' and the slide's any-state rows.
  - Section 2's row out: `death → idle` on `!dead` (priority 3, 0.3 s `INERTIALIZE`), for a death cancelled during its clip. So `death` leaves only by `* → ragdoll` or a cancel.
  - `FOOT_LOCK`'s and `FOOT_IK`'s weights gain `&& !dead`.
  - The `LIMB_CLAMP` isn't on `death`: the ragdoll takes over at the clip's knees, before the body is near the floor.
  - With `bodyAction` true, the `hit` layer's weight stays open: a hit still plays on the dying.
  - The graph's description has a sentence on the death.
  - The clip sets: `death` (`Death01`, the notify `ragdoll` at 0.667 s) in `humanoidLocomotion` and `humanoidLocomotionMpfb`, after the get-ups. The library's description says where the time comes from.
- **Still open, for the look (Section 4):** the toolkit `ragdoll` AnimState's `HOLD` (Section 1's note) stays `BODY`.
- **Tests:**
  - `CharacterSchema.test.ts`: the keys, the refinement, and the key's refusals.
  - `devTools/gather/animation.test.ts`: given and at the defaults, no slot, no notify, a later set's variants for `SIMULATED` (refused) and `VISUAL` (the first variant's notify, given by another set), and a save entry's.
  - `AnimationSceneCharacters.test.ts`: a `VISUAL` key with both, on real Rapier. The binding is made in the load by the instance's entity, which is the character's once its body exists. A death from code takes the key's slot, rest and `atRest`, and a call's own options win.
  - `humanoidLocomotionGraph.test.ts`: the Fact; `death`'s slot, loop, modes and Vars; in from eleven AnimStates over the tumble, a take-off and the slide; the ragdoll's row over it; nothing but the ragdoll and a cancel out of it; the other any-state rows shut while dead; the feet off; the upper layers off and the hit layer open. Its lists gain `death`, and the any-state rows now number 6.
  - `humanoidLocomotionClipSets.test.ts` passes unchanged: the two sets agree, and the notify isn't a foot's.
- **Checks:** `yarn test` 8492 passed. `tsc` on both projects is clean. Lint is clean. The docs ratchet is at 100 % (ragdoll 123 → 148 exports, graph 429 → 431), not recorded yet. `yarn assets` was run whole, pruning the old outputs.

**Section 4: the look (2027-01-02).** On the Windows Chrome (159, WebGPU, AMD RDNA 3) at 144 fps, through `devTools/bench/ragdollSpikeGym.ts`. The logs: `.cache/runs/p406p5s4-look1.log` to `look3.log` (look3 is after both fixes below), the shots in `.cache/bench/ragdollSpike/`.
- **The spike's cases** (debug env, Phase 8 deletes them):
  - `?ragdollSpike=tumble` (`_dbg__RagdollSpikeTumble.ts`): the characters on. The gym's player gets its `VISUAL` ragdoll pooled after every other body, and `setRagdollOnTumble`. `&ragdollSpikeTether=off` or `=<slack>,<time>,<maxAcceleration>` sets the tether. `&ragdollSpikeGetUpYaw=hold` re-attaches the toolkit graph as a copy whose `ragdoll`, `getUpFront` and `getUpBack` are `HOLD`, with `maxYaw` 180°.
  - `?ragdollSpike=death` (`_dbg__RagdollSpikeDeath.ts`): two mannequin characters on the toolkit graph, pooled `SIMULATED` and `VISUAL`. Every 12 s from 2 s both die, the first cycle `rest: 'FREEZE'`, the second `'SLEEP'`; each is revived 6 s after its call. `&ragdollSpikeCharacter=simulated` makes the `SIMULATED` one alone.
  - Both log each hand-over through `_dbg__RagdollSpikeWatch.ts`. Its `pelvis from capsule` is the pelvis on the ground from the capsule's centre, in the trunk's frame. On a placed get-up (at the ragdoll) that's the clip's own vector; on a get-up at the capsule, its difference from that vector is what the inertialization carries (T2's "place's difference").
  - The Phase 4 case's mannequin maker is shared (`createSpikeMannequinAsync`).
- **The driver:**
  - `--cases tumble` plays the course's input script through the test bridge. `--tether` and `--hold-yaw` pass the two settings.
  - `--cases death` reads the animation figures (`AnimationStats.ts` through the dev server's module) at the case's `stats` windows.
  - `--cases deathClip` shoots the animation editor holding `Death01` on the Ækasha mannequin and the MPFB human round 0.667 s.
  - It doesn't gather. The first runs had the toolkit graph without `death`: the generated data was from before Section 3's commit, so every death started at once, warned "no slot". Its header says so now.
- **The scene runner** (`scenes.config.ts`):
  - `thirdPersonGymScene@spikeTumbleCourse`: `sameHashAs` `@course` on `mainThread`, the probe and the character paths. The course's tumbler is the animated player, `topDownChar` (TUMBLE from step 58 to 194), so no scripted knock is needed.
  - `@spikeDeathSimulated`: the `SIMULATED` mannequin alone, probe at step 1080 (18 s: the second death's corpse asleep).
- **Found and fixed: the start's frame showed the bodies where they were pooled.** A start writes the bodies and their `TRANSFORM` (`setTransform`), but physics' interpolation writes their Object3Ds only at the next frame's sync. So a start before that frame's posing showed the bodies where they were pooled for one frame: the tumble's listener at `APP_RENDER_SYNC`, or any `VISUAL` start from frame code before the animation system. The gym's player showed its ragdoll 8.4 m off for one frame.
  - The runtime's start now puts each body's Object3D at its start pose too.
  - `RagdollTumble.test.ts` checks the start's frame: the hips within 0.5 m of the frame before. Without the fix it fails at 3.46 m.
  - The death's `VISUAL` start comes from the notify, after the posing, so it never met this.
- **Found and fixed: a pool made right after a character graph's attach took scale 1.** The pool's scale was read from the skin frame's world matrix. The mount is set at the attach but written into the skin frame only at the next evaluation. So the gym's ragdolls (Phase 4's character case too) were 1 / 0.879 too big: 14 %.
  - A clip or `REFERENCE` start was placed at that size. The `SIMULATED` death's start jumped the pelvis 6.7 cm up and 3 cm back. A `SHOWN` start reads the skin frame at the start, which hid it.
  - `readSkinFrameScale` now takes the root's world scale × the presentation's `SCALE` when there's a presentation.
  - `RagdollPool.test.ts`: "a mounted instance's scale". Without the fix it reads 2, against 1.6.
  - Phase 4's hand-over figures didn't move at the right size (0.18 cm, ≤ 0.06°).
- **Still open: a JSON character's pool has the same gap.** `createSceneCharacterRagdolls` pools at `objectsCreated`, before `bindRootCharacter` mounts the visual (the body comes in the physics settle). So its ragdoll has scale 1 whatever its height; the app's JSON characters so far are mounted at 1. To decide (below).
- **The death** (the figures after the fixes; the worker targets agree):
  - **The notify:** at 0.667 s the animation editor shows the knees deep and the trunk upright, just starting back; the root moves from 0.8 s. The same on the MPFB human. It's where T9 wants it.
  - **`SIMULATED`:** `HELD` at the call's step n, `DETACHED` and started at n + 41 (⌈0.667 × 60⌉). It's shown 0.68 s after the call, the `death` AnimState having shown 0.673-0.678 s of the clip. The jump into the ragdoll's first frame is 0.7-1.1 cm.
  - **The additive layers:** a death right after a landing (at 1 s, the spawn's dip on the `impact` layer still playing) jumped 6-10 cm. A clip start samples the base's clip alone, not the additive layers (`impact`, `hit`, `breath`) the shown pose has. The case dies at 2 s now. A limit to document (Section 5).
  - **`VISUAL`:** started at the notify told, 0.58-0.67 s after the call (at 144 fps the animation clock can lead the 60 Hz steps by up to a step), jump 0. `DETACHED` at n + 41, after the start. The probe test (the notify before the step) confirmed the engine does this.
  - **The freeze:** 1.5-2.2 s after the start.
  - **The cost, two instances, means a frame:** standing 0.11-0.16 ms (the first window, 0.25-0.40, still has cold code); two frozen corpses 0.003 ms, nothing posed; two asleep 0.022-0.024 ms, both posed (the stage alone).
  - **The revive at the ragdoll:** the pelvis' jump 0.17-0.27 cm, the heading ≤ 0.12°. `LayToIdle` takes 1.03 s, then idle with the feet 6.3 cm from the capsule. The get-up's pelvis from the capsule is 21.0-21.3 cm along the trunk and ±1.6 across: `getUpBack`'s own vector. The deaths fall backward, so `getUpFront`'s was measured only at the wrong scale (-26.1, 3.5 cm): about (-22.9, 3.1) at the right one.
- **The tumble** (the course's one, 2.27 s, on `MAIN_THREAD`). `offset` is the pelvis from the capsule less the get-up's own vector, what the 0.4 s inertialization carries. `slide` is the pelvis' move over that blend.

  | setup | pelvis from capsule | offset | slide | fastest | k + 1 jump |
  |---|---|---|---|---|---|
  | no tether | 85 cm | 68 cm | 100 cm | 4.4 m/s | 4.6 cm |
  | default tether (0.25 m, 0.5 s, 6 m/s²) | 72 cm | 57 cm | 91 cm | 3.9 m/s | 3.8 cm |
  | tether 0.1 m, 0.3 s, 12 m/s² | 35 cm | 18 cm | 54 cm | 2.0 m/s | 1.9 cm |
  | default, the get-ups' yaw held | 72 cm | 57 cm | 67 cm | 3.1 m/s | 0.6 cm |
  | tether 0.1 m, 0.3 s, 12 m/s², held | 35 cm | 18 cm | 46 cm | 1.9 m/s | 0.4 cm |

  - 20 m/s² held no closer than 12 (44 cm, before the scale fix). The tether can't drag a body lying still: the cap is under a lying body's friction, 2 × 9.81 on the gym's ground. So the gap left at the get-up is the capsule still rolling after the ragdoll settled (`GET_UP` starts under 1.4 m/s).
  - The worker targets: 60 cm with the default tether, a front get-up, a slide of 97 cm at 4.3 m/s.
  - The get-up itself was cut by the course's move after 0.93-0.97 s.
- **The yaw (Section 1's open question):** at these get-ups the drift at the hand-over is 159-173°. The capsule's righted yaw faces about opposite to the way the ragdoll lies.
  - `BODY` eases that at 180°/s, about the visual's origin, the ground under the capsule's centre. With the pelvis 35-85 cm from it, the lying body swings most of a turn round that point over about 0.9 s. The heading turned 109-115° in the blend's 0.4 s, and the pelvis moved 3.8 cm at frame k + 1.
  - `HOLD` on the three AnimStates keeps the visual as it lies: 0.4-0.6 cm at k + 1, and the slide down by the swing's part. The capsule's own turn while it rights itself goes into the drift (about -105° at the get-up's end), which the move's ease (or idle's turn clips) takes after.
- **Decided after the review (2027-01-02; Section 5 builds them):**
  - **The get-ups' yaw: `HOLD`** (T2's `BODY` amended). The toolkit graph's `ragdoll`, `getUpFront` and `getUpBack` `yaw: 'HOLD'`, with `drift.maxYaw` 180° (no clamp left: a drift wraps at ±180°). A tumble without a ragdoll then also stands up without following the capsule's turn while it rights itself.
  - **The tether's defaults: 0.1 m, 0.3 s, 12 m/s²** (from 0.25, 0.5, 6). Still under a lying body's friction on grounds of friction 1.25 and up; on a slipperier ground it would drag a corpse.
  - **The tether's target: the get-up's pelvis spot** (the capsule's centre plus the side's own vector, the side by the pelvis' facing at the step) instead of the capsule's centre. It would take the last 18 cm's clip part (the vectors are 21-23 cm).
  - **The JSON pool's scale: the mount applied before the pool's create** in `createSceneCharacterRagdolls` (the character's data's controller height over the instance's rest height, the asset's `animation.mount` over it), inside the load. Not a second pool at `bindRootCharacter` (outside the load: not deterministic for `SIMULATED` on a worker).
  - **The slide's rest: left as it is** (46 cm at 1.9 m/s with both changes): the capsule moves while it rights itself, and the get-up follows its centre.
- **Checks:** the animation tests (1317) pass. `tsc` on both projects is clean. Lint is clean. The scene runner (`--only thirdPersonGymScene@course,@spikeTumbleCourse,@spikeDeathSimulated,@spikeCharacterSimulated,@spikeCourseVisual`, the three targets, Windows Chrome on WebGPU): `@course` and `@spikeCourseVisual` pass (0ab89064 on `MAIN_THREAD`, e25fd69e on the workers); `@spikeTumbleCourse` is new with `@course`'s hashes in every target and its path hashes on `MAIN_THREAD` (its `sameHashAs` holds: the tumbling player's `VISUAL` ragdoll moves nothing of the simulation); `@spikeDeathSimulated` is new, 7ae82aaf in all three targets (the characters out of the probe's hash; its paths recorded on `MAIN_THREAD`); `@spikeCharacterSimulated` changed, as the pool scale fix makes it (`MAIN_THREAD` 94ee0cac against 5e3f69b5, the path of `ragdollSpikeSim` alone, snapshots 1.01 % and on the workers 0.62 %): to record again with `--update` once the fix is accepted. No baseline was updated.

**Section 5: the decisions (2027-01-02).**
- **The get-ups' yaw** (`humanoidLocomotion.animGraph.json`): `ragdoll`, `getUpFront` and `getUpBack` `yaw: 'HOLD'`, `drift.maxYaw` 180 (from 160). The MPFB human plays the same graph (there's no copy of it, only its clip sets), so nothing else changed. The graph's description says both.
  - **Found: `HOLD` still clamped at 180°.** The clamp to ±`maxYaw` ran before the wrap, so a drift past 180° stuck at ±180° for a frame and lost that frame's overshoot. `RootDrift.ts` now clamps only under 180° (`maxYaw` 180 clamps nothing and the drift wraps). `AnimDriftDef.maxYaw`'s JSDoc and the schema's description say so.
  - **The other `HOLD` AnimStates feel the 180° too:** `idle` and `crouchIdle` turn past 135° anyway. The actions' AnimStates (the carries, the gestures, `throw`, `dance`) have no turn rows, so a body turning 160-180° under one no longer drags the visual.
- **The tether** (`RagdollTether.ts`, `RagdollTumble.ts`, `RagdollGetUp.ts`):
  - **The defaults:** 0.1 m, 0.3 s, 12 m/s² (`RagdollTetherOptions`' JSDoc: on grounds of friction under 1.25 it can drag a body lying still).
  - **The target: the get-up's pelvis spot.** The ground under the capsule's centre plus the side's clip vector (the clip's first-frame pelvis less its root path's end, at the ragdoll's scale), turned by the ragdoll's trunk heading less the clip's. That's what `writeStartVisual` gives the get-up at the capsule. A side whose slot has no clip pulls toward the capsule's centre.
  - **Both sides' vectors are read at each tumble's first pull** (`writeGetUpSpots` into `RagdollTumble.spots`, `GET_UP_SPOT`'s offsets; `hasSpots` is cleared when the listener marks the start, so a clip set swapped between tumbles is read again). The clips' starts are cached per clip and plan (`getGetUpStart`).
  - **At every step:** the side and heading come from the pelvis' and chest's poses read at the step (`writeTrunkFrame`, `TRUNK_FRAME`: `readRagdollSide`'s and `trunkHeading`'s rules, inline, no allocation; `getRagdollChestBody`). So the side can flip mid-roll, and the spot jumps with it.
  - **The damper** is still on the pelvis' velocity against the capsule's (the spot's own turn is left out).
- **The JSON pool's scale** (`AnimationSceneSpawn.ts`' `createSceneCharacterRagdolls`):
  - Before the pool's create, the instance is mounted as its body will mount it: `mountOnHeight`, split out of `CharacterMount.ts`' `mountOnCharacter`, which now calls it. The height is the character's data's `controller.params.config.height`, else `DYNAMIC_CHARACTER_DEFAULT_HEIGHT` (1.6) for a `DYNAMIC_CHARACTER`, else none (the turn alone). The asset's `animation.mount` goes over it, as `data.graph.mount`.
  - `bindRootCharacter` later writes the same values. The module stays free of character code, so the test checks that the constant equals `DEFAULT_CONFIG.height`.
  - The visual is mounted from the load on. Before, it stood at the root's origin until the body bound, which no frame showed.
- **Tests:**
  - `RootDrift.test.ts`: `HOLD` with `maxYaw` 180° keeps the visual in the world through a body turning past 180°, the drift the short way round. It fails without the fix.
  - `humanoidLocomotionGraph.test.ts`: the get-ups' and `ragdoll`'s `HOLD`, and `driftMaxYaw` π.
  - `AnimationSceneCharacters.test.ts`: the ragdoll pooled at the config's height over the rest height (its mock figure now has a rest height of 1.6). The presentation mounted before the bind, with the same values after it. The tumble case has no height (the default) and the asset's `mount.scale` 0.9, so it pools at 0.9.
  - `RagdollTumble.test.ts`: the pelvis' distance from its spot at the stop (`pelvisToSpot`, the tether's maths), tethered under untethered. `AEK_RAGDOLL_FIGURES=1` prints 0.52 m tethered against 0.72 m untethered from the spot, and 0.06 against 0.49 m from the capsule. The test figure lies still within a few tenths of a second, its ground's friction is over the pull's cap, and its side flips mid-roll, so the gap left is mostly the capsule rolling on.
- **The look** (the Windows Chrome, WebGPU, 144 fps; `ragdollSpikeGym.ts --cases tumble,death --setups tuned` at the defaults, the log `.cache/runs/p406p5s5-look.log`):
  - **The tumble on `MAIN_THREAD`** (the course's one, a back get-up): the pelvis 34 cm from the capsule at the get-up (29.6 along, 17.0 across), 19 cm from its spot (`getUpBack`'s own vector is 21 cm along); the slide over the blend 46 cm at 1.96 m/s at most; the hand-over's jump 0.35 cm, the next frame 0.09 cm, the heading -0.44°. That's Section 4's last row ("tether 0.1 m, 0.3 s, 12 m/s², held": 35 cm, 18 cm, 46 cm, 1.9 m/s), so the target changes nothing here. The ragdoll settles before the capsule stops rolling (the farthest over the tumble 44 cm), and 12 m/s² doesn't drag a lying body. The gap left is the capsule's own roll after, as Section 4 found.
  - **The tumble on the workers** (a front get-up): the pelvis 17 cm from the capsule, about 39 cm from its spot (`getUpFront`'s vector is about (-23, 3)); the slide 32 cm at 2.2 m/s. Section 4 (the old defaults, the capsule's centre) had 60 cm from the capsule, about 70 cm from the spot, and a 97 cm slide at 4.3 m/s.
  - **The side flips mid-roll:** the pelvis ends near the capsule on the workers, 35 cm off the front spot. The spot follows the side read at each step, so a roll that ends on its front may have been pulled toward the back spot until its last turn.
  - **Found and fixed (from Section 4): the front get-up at the capsule's trunk turned 30° in a frame.** The watch's trunk heading (the pelvis bone to `spine_03` on the ground) jumped 29.8° at the hand-over on the workers' front get-up, with the pelvis 0.06 cm. Section 4's front get-ups at the capsule had 10-33° too; every get-up at the ragdoll had ≤ 0.12°.
    - **The cause:** the toolkit graph's `ORIENTATION_WARP`, at weight 1 in every AnimState. The capsule is still sliding at `GET_UP` (under 1.4 m/s), so the warp turned the hips about the world's up by the move's angle (up to 45°) and the spine back. On a body lying face down that swings the trunk round the pelvis. A placed capsule (at the ragdoll) is still, so there it did nothing. A tumble's get-up without a ragdoll had the same turn since p385.
    - **The fix:** its weight is `locomotionState != 'TUMBLE' && locomotionState != 'GET_UP' && !ragdoll && !dead`, `weightBlendTime` 0.2 (the graph's description says why). The workers' front get-up now turns -0.1°. `MAIN_THREAD`'s back one is unchanged (-0.44°, the capsule still there). The heading's fix also moves the watch's "pelvis from capsule" (in the trunk's frame): (13.9, -9.3) cm, about 39 cm from the front spot.
    - Kept as it was: the side read at each step (the stop reads it the same way, so the spot is right at the end; a lock would add state for a gap that's mostly the capsule's own roll).
    - `humanoidLocomotionGraph.test.ts`: the warp's weight by values and its ease.
  - **The death** (at 2 s): `SIMULATED` `HELD` at n, `DETACHED` and started at n + 41, the jump 0.3-1.0 cm in every target; `VISUAL` started at the notify (0.65-0.67 s after the call), the jump 0, but 1.9 cm once on `MAIN_THREAD`'s first death, about a frame of the clip's fall. Frozen 1.5-1.85 s after the start. Two frozen corpses 0.003 ms a frame, two asleep 0.021-0.024 ms, two standing 0.10-0.22 ms. The revives at the ragdoll: jump 0.18-0.22 cm, heading ≤ 0.12°, `getUpBack` 21.0-21.3 cm along, `getUpFront` -23.1 to -23.2 cm along and 2.9-3.8 across (Section 4's guess at the right scale was (-22.9, 3.1)). So the pool's scale fix holds.
- **The scene runner** (the Windows Chrome, WebGPU; `--only thirdPersonGymScene` and `animationShowcase`'s locomotion runs and `@landings`, the log `.cache/runs/p406p5s5-scenes.log`):
  - Every gym variant but `@spikeCharacterSimulated` passes, `@course` and `@stairs` included. The character paths are the simulation, which the graph's yaw modes don't touch, so the course's paths didn't move (the plan expected they would). Its snapshot at step 600 is within the tolerance.
  - `@spikeCharacterSimulated` changed as Section 4 said (`MAIN_THREAD` 94ee0cac, workers 615e7a92, snapshots 1.01 % and 0.62 %): recorded again.
  - `@spikeTumbleCourse` is new with `@course`'s hashes (0ab89064, e25fd69e). `@spikeDeathSimulated` is new, 7ae82aaf in all three targets. Both recorded.
  - `animationShowcase@locomotionMoving`, `@locomotionHill`, `@locomotionWall` and `@locomotionLean` tell 2-3 more `animation.clipEvent`s on `MAIN_THREAD` (1676 against 1674, 1652 / 1650, 2189 / 2186, 1733 / 1731), their paths and snapshots unchanged. Inferred, not traced per clip: at their 530-700 steps the landings row's tumbled copy (`animationShowcaseLanding2`) has got up. Its get-up now holds the visual's yaw, so it ends with the capsule's righting turn in the drift (Section 4's -105°), and the idle's turn in place plays it off: a turn clip's events. Recorded. `@locomotion`, `@locomotionArmed`, `@locomotionActions`, `@locomotionHits` and `@landings` pass (their probes before any get-up).
- **Checks:** `yarn test` 8494 passed (8495 with the warp's test). `tsc` on both projects is clean. Lint is clean. The docs ratchet is at 100 % (animation 251 → 252, graph 429 → 432, ragdoll 123 → 153 exports), recorded in Section 6.

**Section 6: the close (2027-01-02).**
- **Built here after Section 5's commit:** Section 5's front get-up finding (the `ORIENTATION_WARP`'s gate in the toolkit graph and its test, the look's run `.cache/runs/p406p5s5-warp.log`), decided at Section 5's review with the side kept as read each step.
- **The notes:**
  - The animation notes gain two bullets after The ragdoll's hand-off: The tumble's ragdoll and The death. In JSON says what the load does with `onTumble`, `onDeath` and the mount before the pool. The toolkit graph's lines give the get-ups' and `ragdoll`'s `HOLD`, `maxYaw` 180 and the `ORIENTATION_WARP`'s gate; The drift gives 180° clamping nothing; the graph's file list names `UprightFrame.ts`.
  - The character notes' Characters in JSON gain `onTumble` and `onDeath`.
  - The gather notes gain `onDeath`'s checks.
  - The root `CLAUDE.md`'s map entry and the animation feature's lines gain the tumble and the death.
  - The readme's ragdoll line stays Phase 7's (Phase 4's note).
- **Found: the ragdoll's runtime pulled in the graph's compile.** Section 1's import of `RootTilt.ts` (for `writeUprightFrame`) made Rollup's shared chunk between the graph's runtime and the ragdoll's `RootTilt.js`: 30.8 kB gzip, holding `AnimGraphCompile`, `Phrases`, `BlendSpace`, the conditions, `PoseIK` and `CharacterFacts` with it. `RootTilt.ts` imports `ANIM_TILT` from the compile, `CHARACTER_FACT_NUMBER` from the fact source and `SyncGroups`. So a ragdoll without a graph would have downloaded about 20 kB more than before; a graph's user the same total.
  - **The fix:** `graph/UprightFrame.ts` (new) holds `UPRIGHT`'s frame (the scratch array and its slots `UPRIGHT_SCRATCH`, `UPRIGHT_SLOT`; `rotate`, `normalize`, `writeFromUp`, `readRoot`, `writeUprightGround`, `addUprightPath`, `writeUprightFrame`, `addUprightRootPath`), importing only `AnimationTypes`, the seam and `PoseMath`. `RootTilt.ts` imports it and shares its scratch, so the maths is value for value (the tilt's and the hand-over's tests unchanged). `CHARACTER_FACT_NUMBER` moved from `CharacterFacts.ts` to `AnimGraphSeam.ts` (its eight importers updated).
  - The shared chunk is now `UprightFrame.js`, 10.8 kB gzip, where `ClipPoseSample.js` (10.2 kB) was. `AnimGraphRuntime.js` is back at its size.
- **The baselines** (`verify:baselines --update`, recorded):
  - `bundle.json`: `AnimationSceneSpawn.js` +2.0 kB (Section 3's tumble binding and death defaults, Section 5's mount), `RagdollRuntime.js` +1.7 kB (the tumble, the death, the freeze, the tether), `AnimationEvaluate.js` +0.1 kB (the frozen skip), `AnimGraphSeam.js` +0.1 kB; new `UprightFrame.js` 10.8 kB, `CharacterMount.js` 0.5 kB (shared by the scene spawn and the graph's runtime), `RagdollTypes.js` 0.2 kB (the tumble's slots); gone `ClipPoseSample.js`.
  - One run showed both embeds' "main app" group 0.3-0.4 kB bigger, with no embed file changed. The next run had it unchanged, and that's what was recorded.
  - `api.json`: the phase's exports (`setRagdollOnTumble`, `startRagdollDeathAsync`, their types and the `@internal` ones).
  - `docs.json`: 100 % (animation 252, graph 432, ragdoll 153 exports).
- **`yarn sbp --profile all`:** every budget within (64, 30 and 43 checked), the diff against the baselines unchanged.
- **The scene runs:** the 70 runs after the warp's gate passed (the gym's course runs, the showcase's locomotion runs and landings), the base hashes kept. After the split, `thirdPersonGymScene@course`, `@spikeTumbleCourse`, `@spikeCharacterSimulated`, `@spikeDeathSimulated`, `animationShowcase@locomotionMoving` and `@landings` again: all 27 runs pass.
- **Checks:** `yarn test` 8495 passed. `tsc` on both projects is clean. Lint is clean.

**What Phase 5 gives Phase 6:**
- **The tumble:** `setRagdollOnTumble(visualId, {})` (or a character asset's `ragdoll: { mode: 'VISUAL', onTumble: 'VISUAL' }`) shows a character's tumbles as its ragdoll, from the shown `TUMBLE` to the get-up at the capsule, the simulation unchanged. The example's push is a tumble's: a hard landing or a wall hit past the controller's thresholds (the gym's course and the showcase's drops do it). A push on a standing character without a tumble is `startRagdollAsync` with an `impulse` and its `stopRagdoll` (Phase 4's hand-off).
- **The death:** `startRagdollDeathAsync(visualId)` on the toolkit graph plays `Death01` to its `ragdoll` notify, then the ragdoll. `SIMULATED` from an `APP_PHYSICS_STEP` system (deterministic on `MAIN_THREAD`), `VISUAL` from anywhere. It rests frozen (`VISUAL`'s default) or asleep (`SIMULATED`'s), and `stopRagdoll` revives it into the get-up. A JSON character's `ragdoll.onDeath` gives the defaults.
- **A `SIMULATED` body on crates:** a `SIMULATED` ragdoll meets the scene's dynamic bodies (Phase 3). A death at a step is the example's way to drop one; its `SLEEP` rest lets a crate's hit wake it.
- **The check:** the scene runner's `thirdPersonGymScene@spikeTumbleCourse` (`sameHashAs` `@course`) and `@spikeDeathSimulated` show the runs the example's variants can copy: a `SIMULATED` death's path and probe hashes on `MAIN_THREAD`, a `VISUAL` tumble's `sameHashAs` its scene without it.
- **The limits to say on the Hub (Phase 7):**
  - A `SIMULATED` death's clip start leaves out the additive layers (a death during a landing's dip jumps 6-10 cm).
  - A tumble's pelvis lies 19-39 cm from its get-up's spot, because the capsule rolls on after the ragdoll settles.
  - A roll that flips side pulls toward the other side's spot until its last turn.
  - The front get-up's wider stance held by `FOOT_LOCK` (i087).
  - The worker targets aren't deterministic (p428).

### Phase 6: The `ragdoll` example
- `src/app/examples/ragdoll/`: a character knocked down (a push), lying, getting up; a death; a `SIMULATED` body falling on crates. The scene runner's configurations.

### Phase 7: Hub
- The Animation page's Ragdolls section, the Characters page (the hand-off), the Physics page (the spherical joint's axis limits and motors), the `ragdoll` example page.

### Phase 8: Versions, changelog, done
- The engine, toolkit and app minors (p400 D14); the PR is the `p406-p407_ragdoll` branch's after p407.

## Verification

- `yarn test`; `yarn verify:scenes --only ragdoll,thirdPersonGymScene,physicsJson` in the three targets; the probe hashes of the gym and `physicsTiers` unchanged with no ragdoll, and the gym's unchanged with a `VISUAL` one (Phase 0's verdict); `yarn verify:baselines`; `yarn sbp` (the ragdoll code a lazy chunk).

## Open questions

1. ~~Pooled or created bodies~~: pooled (Phase 0, V3). A create behind a step gate is the fallback.
2. A side get-up: the clip library has none; a third choice would be a gap clip.
3. ~~A `VISUAL` ragdoll's capsule: held where the ragdoll fell, or carried along under the pelvis (so a camera rig on it follows)?~~ Decided (2027-01-02, Phase 4's H3-H4): held while it lies (`HELD`: carrying it with a `VISUAL` ragdoll would move the simulation by presentation state every step), carried once, at the get-up, to where the get-up ends. A camera rig on the character stays on the capsule meanwhile; an app that wants it on the ragdoll follows the pelvis body (`getRagdollBodies`).
4. The showing ragdoll's last 8-50 B a frame (Phase 3 section 4): V8's state decides it in Node, and its sampler doesn't attribute it. Measure it on the browser bench (the animation bench's allocation sampling) with a crowd of ragdolls: p407's Phase 3 (its "N lying limp" path; Phase 5's Grounding left it there).
