Status: draft | not-implemented
Category: Animation, Characters
Epic: p400_procedural-animation-ik-and-ragdoll.md
Blocked by: p401_ik-solvers-limits-and-targets.md
Related: `src/_engine/features/animation/CLAUDE.md` (Pose modifiers: `FOOT_LOCK`, `FOOT_IK`; The drift's height), `src/_engine/features/character/CLAUDE.md` (the floor ray, `probes`), `src/_engine/features/physics/CLAUDE.md` (the queries in both worker targets), p421_kinematic-character-controller.md (its floor for the fact source), `docs/issues/i050_dynamic-character-hops-down-slopes.md` (the body's hops the visual hides)

# Foot Placement and the Limb Clamp — Plan

## Goal

Feet on the ground they stand on, not on the plane under the body's centre. p385's `FOOT_IK` puts both feet on the plane through the character's single floor ray. This plan casts per foot, so a foot finds its own step on stairs, its own height across a slope's edge or a kerb, and its own normal on a rock. The pelvis drops as far as the lower foot needs.

It also adds `LIMB_CLAMP`, which p385 left to this epic: the hands, feet and head kept over the floor in the landings and tumbles that show them through it.

## Scope

- **`FOOT_IK`'s `floor: 'CASTS'`** (p400 D2; `'RAY'`, today's, stays the default). Per foot:
  - a ray (or a thin sphere cast: Phase 0 decides) down from above the foot's animated position (`castUp`, default 0.5 m) to under it (`castDown`, default the leg's reach);
  - the foot's target height from the hit plus its height over the visual's ground in the pose, never under its rest height;
  - the foot turned to the hit's normal by its planted share;
  - the pelvis lowered by the most a leg needs (`writeLegDrop`, `maxDrop`), never raised over the pose.

  The drift's height (`RootHeight.ts`) can take the lower foot's hit instead of the body's ray (an option, so a visual on stairs stands on the lower step).
- **The casts** (p400 D5), in a module the runtime calls before the modifiers:
  - `MAIN_THREAD`: `castRayAndGetNormalSync` (or the shape cast), in the frame;
  - `WORKER_THREAD`: one batched request a frame for every foot of every instance, answered into a ring; a foot uses the last answer, cast at its predicted place (the foot's world position plus its velocity × the reply's age). It's a new request kind in the protocol: one message, plain arrays.

  The filter is a collision group that leaves out capsules and ragdoll bodies (`CHARACTER`, `RAGDOLL` groups: the physics schema's interaction groups). An instance with no physics, or a miss, falls back to the floor ray's plane, then to no lift.
- **The plant predicted:** a foot in the air during a contact's approach (the clip's next contact for that foot, `ClipPlayback.contacts`) casts where its contact will land (the clip's root path to that time), so on stairs the foot comes down onto the step it will stand on.
- **`FOOT_LOCK` with casts:** a held foot keeps its world x and z and takes its cast's height and normal, as it takes the plane's today.
- **`LIMB_CLAMP`:** the bones by role (`HEAD`, the hands, the feet; optional), each kept a `margin` over the floor (the floor ray's plane, or a foot's cast where there's one) by lowering the chain's root's rotation: a two-bone solve lifting the end with the limb's other joints kept. For the toolkit graph's `tumble`, `landHard`, `roll` and the get-ups. Its weight is the AnimStates' own.
- **The toolkit graph:** `FOOT_IK` with `floor: 'CASTS'` on the move, idle, crouch and turns; `LIMB_CLAMP` on the tumble, rolls, hard landings and get-ups. The UAL and MPFB clip sets unchanged.
- **The KCC's floor** (p400's Where it meets p421): name the probe fields the fact source reads (`probes.floorRay`'s hit, normal and distance), so p421's controller fills the same ones.

## Non-goals

Hands on walls (p404). Procedural steps (p400's Later).

## Phases

### Phase 0: The spike (Risk 3)
- In the gym's stairs and ramp, and on the terrain showcase's rocks: rays against thin sphere casts, and the frame of latency on `WORKER_THREAD` at a walk and a run, with and without the predicted places. Measured as the foot's error at its plant against `MAIN_THREAD`'s (cm), recorded here. The verdict decides the cast's shape, its default distances and whether the prediction is enough.

### Phase 1: The casts
- The module, both targets' paths, the batched request and its ring, the collision groups. Tests: `PhysicsWorkerRequests.test.ts`-style (the batch answered, a held reply, a late reply dropped), and a `MAIN_THREAD` test on real Rapier.

### Phase 2: `FOOT_IK` per foot
- `floor: 'CASTS'`, the pelvis, the normals, the plant predicted, `FOOT_LOCK`'s hand-over, the drift's height option. Tests in `FootModifiers.test.ts` (a step under one foot, a slope's edge, a hole: no lift, the prediction on stairs).

### Phase 3: `LIMB_CLAMP`
- The modifier and its tests (a hand through the floor lifted, the margin, the weight).

### Phase 4: The toolkit graph and the scenes
- The graph's modifiers, the gym's stairs, the showcase's stage; the scene runner's configurations for stairs (a walk up and down).

### Phase 5: Hub
- Pose modifiers (`floor`, the casts, `LIMB_CLAMP`), Humanoid locomotion (the feet on stairs), the Characters page (what a controller reports for the feet), the figures in Performance.

### Phase 6: Versions, changelog, done

## Verification

- `yarn test`; `yarn verify:scenes --only thirdPersonGymScene,animationShowcase,characterCourse` in both worker targets (the scene runner's configurations), the baselines updated for the feet on stairs.
- The probe hash of the gym is unchanged with the casts on (they're queries only).
- The bench's `characters` path, for the casts' cost a character in both targets.

## Open questions

1. A sphere cast's radius against the toes' and heels' two rays.
2. Whether the drift's height should follow the lower foot by default on stairs (smoother) or keep the body's floor (steadier on rubble).
