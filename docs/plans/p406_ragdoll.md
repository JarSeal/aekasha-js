Status: draft | not-implemented
Category: Animation, Characters, Physics
Epic: p400_procedural-animation-ik-and-ragdoll.md
Blocked by: p401_ik-solvers-limits-and-targets.md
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
