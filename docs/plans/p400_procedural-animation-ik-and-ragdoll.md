Status: in progress (an epic: p401-p409; p401-p405 implemented)
Category: Animation, Characters, Physics
Blocks: _DONE_p401_ik-solvers-limits-and-targets.md, _DONE_p402_foot-placement-and-limb-clamp.md, _DONE_p403_look-at-and-aim-ik.md, _DONE_p404_hand-ik-grips-and-rifle-stance.md, _DONE_p405_secondary-motion-springs-and-lean.md, p406_ragdoll.md, p407_powered-ragdoll-and-hit-reactions.md, p408_root-motion-intents.md, p409_procedural-animation-showcase-and-handbook.md
Related: `src/_engine/features/animation/CLAUDE.md` (the evaluator, The animation graph's Pose modifiers, The drift, The tilt, The drift's height, Bone sockets, Animation LOD), `src/_engine/features/character/CLAUDE.md` (the control modes, `TUMBLE` and `GET_UP`, the floor ray, the probes and the Character state window), `src/_engine/features/physics/CLAUDE.md` (impulse and multibody joints, joints in JSON, the determinism probe, the queries in both worker targets), `hub/pages/features/animation/guide.md` (Pose modifiers, Aiming, Humanoid locomotion, Bones: sockets and attachments), p420_npc-simulation-tiers.md (The gameplay contracts: C6, animation is presentation; ragdoll per tier), p421_kinematic-character-controller.md (where it meets this epic, below), p428_character-determinism-in-worker-targets.md (the worker targets' casts and a simulated ragdoll there), p510_headless-simulation-runtime.md (root motion and a server without three), p426_sequencer-splines-and-cutscenes.md (a cutscene's exact steps, p408), p990_follow-ups-from-done-plans.md (Animation: two follow-ups moved here, Small features pulled in), `docs/issues/i250_rapier-joint-on-disabled-bodies-panics.md` (a pooled ragdoll's risk)

# Procedural Animation, IK and Ragdoll — Epic

The procedural side of animation, on the animation epic's pose modifier stage:

- IK solvers with joint limits, and IK targets an app sets;
- full foot placement on stairs and slopes;
- look-at and aim IK;
- hand IK: grips, holds fitted per rig, hands on walls;
- secondary motion (springs, jiggle, a lean);
- ragdolls, visual and simulated, with the way back up;
- powered ragdolls and physical hit reactions;
- root motion that drives a character's intent.

Plus their debugging, the examples and the handbook.

**Where it comes from.** The old stub p422 (`p422_animation-state-graph-and-ik.md`, removed 2026-12-07; its text is in git history) was split in two when the animation epic was written. Its graph half became the animation epic: p380, with p379 and p381-p389, done 2026-12-26. Its plans were removed and their text is in git history (`git show 683fa6c2^:docs/plans/p380_animation-epic.md`). Its IK and ragdoll half became this epic, written from the prompt in `docs/templates/todo-plan-prompts.txt`. p380 kept root motion off bodies (D8), built a pose modifier stage between the blend and the bone write (D10), and said this epic adds its solvers there. p385 put the first modifiers on it: `STRIDE_WARP`, `ORIENTATION_WARP`, `FOOT_LOCK`, and a limited two-bone `FOOT_IK` on the character's floor ray. p386 added `AIM_YAW` and bone sockets.

**Header notes** (2026-12-26): the request's category was "ANIMATION, CHARACTER, PHYSICS", written here as the other plans write theirs. The name is the request's.

## The request, mapped

| Asked for | Where | Notes |
|---|---|---|
| IK solvers: two-bone, FABRIK and/or CCD | p401 | All three, three-free, on the pose buffers. Two-bone generalizes p385's `solveTwoBone` with a pole. FABRIK for free chains (the tentacle reaching). CCD for hinged ones (the robot arm). D1 |
| Three's `CCDIKSolver` against our own | p401 Phase 0 | It can't run on our pose (Grounding); measured as a reference only, D1 |
| Joint limits per bone role | p401 | Swing-twist cones and hinges in the rig JSON, defaults per humanoid role, one source for IK and ragdoll, D4 |
| Full foot placement: per-foot casts, the pelvis offset, stairs and slopes | p402 | `FOOT_IK`'s `floor: 'CASTS'`. The casts are presentation: sync on `MAIN_THREAD`, a frame late on `WORKER_THREAD`, D5 |
| The worker targets' question, as in p428 | p402, D5 | Not p428's question: a foot cast is presentation and never feeds the simulation, so a frame-late batched reply is enough |
| Look-at and aim IK (head, spine, eyes), layered with p386's aim | p403 | `LOOK_AT` (eyes on new roles, D16), and `AIM_IK`, which puts the barrel on the point after `AIM_YAW` and the pitch poses |
| Hand IK: two-handed weapons, carried items, hands on a wall or a ledge | p404 | `HAND_IK` aiming at bone sockets (p386's `attachToBone` and the rig sockets) |
| A hold fitted per rig: MPFB's pistol 10.6 cm off at the draw, the crate 9 cm and the lantern 8 cm at a pick-up's grip (UAL within 0.2 cm) | p404 | The hand solved onto its socket around the `grip` notify, weighted by a per-rig fit |
| The hand on the holster while walking (5 cm, 7-35° apart) | p404 | `HAND_IK` to `holsterR` over the draw's and the holster's reach |
| A rifle stance (KayKit Character Animations 1.1: the left hand 0.29 m off the handguard, about 0.4 m retargeted; no equip, unequip or relaxed idle) | p404, gated | With the off hand by IK, its clips might do: a gate on the measured hand error and a look. The rifle prop and a `rifleBack` socket come with it |
| Bone sockets as IK targets | p401 (targets), p404 | A target can be a socket of the instance or of another one (the rifle's grip) |
| The robot arm reaching and grabbing a target | p401 | The non-human example, a Hub example `ikReach` (the user's choice) |
| Ragdoll: `PHYSICS_ONLY` plus jointed bodies, a body plan per rig from its roles, the blend in and back through `GET_UP`, get-ups by facing | p406 | Impulse joints, not p250's multibodies (D6); two modes (D7); the body plan from roles and the rest-pose skin (D8); the way back (D9, D10) |
| Powered ragdoll, physical hit reactions, the cost per character | p407 | Motors toward the animated pose at a strength per limb, `VISUAL` mode only (D11); a measured cost and a bench path |
| p386's hits are one additive clip turned to the side, so a hit from behind is the front's mirrored | p407 | A physical hit pushes the bone it hits, so a hit from behind reads as one. The additive hits stay the cheap path |
| Secondary motion: jiggle bones, tail and tentacle chains as springs | p405 | `SPRING_CHAIN` and `JIGGLE`, on the animation clock, no bodies, D12 |
| p385's limb clamp (hands, feet and head kept over the floor) | p402 | `LIMB_CLAMP`, for the landings and tumbles that show them through the floor |
| p385's ragdoll for the visual only, its own collision group, never the capsule's, so the physics path hashes hold | p406, D7 | The `VISUAL` mode. Whether its bodies leave the other bodies' results alone is Risk 2, measured first |
| Death clips with the ragdoll | p406 | A death clip that hands over to the ragdoll at a notify, or a ragdoll straight away |
| Root motion that drives an intent (an NPC's exact steps, a cutscene), deterministic on the step clock, with p510 in mind | p408 | An intent source on the step clock over the clips' root curves, D13 |
| The kinematic controller (p421) stays with the gameplay stubs; where the two meet | Below | Foot placement, ragdoll and hand IK against the KCC |
| Debugging: IK targets, chains and limits in the Character state window's gizmos and the animation editor; the Hub content and a Techniques guide | Each plan, D15, p409 | One debug-draw hook per modifier type. Each plan's Hub phase covers its own part; p409 writes the Techniques guide and builds the showcase |
| Beneficial additions | Small features pulled in, Later | A lean into turns, bounds that follow the pose, the nearest bone to a hit, eye and jaw look-at |

## Grounding (2026-12-26)

### The modifier stage

- `AnimGraphDef.modifiers` is an ordered list of `AnimModifierDef`s (`{ type, weight?, layer?, … }`). It is compiled with the graph (`PoseModifierCompile.ts`' `compileAnimModifiers`, with the problems by path) and run by `PoseModifiers.ts`' `applyPoseModifiers` at the end of the runtime's `evaluate`, on the combined pose, before the bone write. `ANIM_MODIFIER` (`AnimGraphSeam.ts`) has `STRIDE_WARP`, `ORIENTATION_WARP`, `FOOT_LOCK`, `FOOT_IK` and `AIM_YAW`.
- **Bones by role.** Each type has required and optional roles (`ANIM_MODIFIER_ROLES`). The attach resolves them through the instance's role map (`createPoseModifiers`), and a role the map or the rig lacks refuses the graph. The gather counts a graph's modifier roles for a scene's `rigs` (`devTools/gather/animation.ts`' `getAnimGraphModifierRoles`). A modifier's `chain` is its bones and their ancestors, parents first, so it builds only those bones' transforms in the root's space, not the whole rig (`modifierMesh`, `MESH_FLOATS` doubles a bone).
- **What is there to reuse.** `PoseMath.ts` has `solveTwoBone` (Daniel Holden's analytic solve; a straight limb bends toward +z, the end's rotation in the root's space kept), `writeChainMesh`, `writeLocalRotation`, `multiplyQuat` / `multiplyInverseQuat`, `writeAxisAngle`, and the pelvis drop the leg modifiers share (`writeLegDrop`, `lowerBone`, `legDrop`). `FootModifiers.ts` has the visual's world frame (`writeVisualFrame`), the floor plane from the character's floor ray, a planted share from a clip set's `contacts`, and a foot turned to the floor (`writeFloorTurn`, `tiltFoot`).
- **The rules it keeps.** No double crosses a call (values through `values`, the module's `numbers`, arrays and their offsets). No allocation a frame. Stateless frame to frame unless a state is cleared at a settle and at weight 0 (`resetPoseModifiers`). All of it is presentation on the animation clock (C6: it reads the simulation, never writes it).
- **Only with a graph.** An instance on the clip player has no modifiers. The robot arm and the tentacle play clips today, so their examples get a one-layer graph (p401 decides whether a graph-less modifier list is worth it).
- **Bone lists** (p388): a layer poses only the bones it uses; a modifier's chain is in the base layer's list. **Animation LOD** holds a pose between evaluations, so a modifier's `dt` can span several frames (springs, D12).

### The rigs

- **The UAL rigs** (`ualMannequin`, `aekashaMannequin`): 65 bones, no eyes or jaw. **The MPFB human**: 164 bones with `eye.L`, `eye.R`, `jaw`, `breast.L`, `breast.R`, three neck bones and the twist bones; it plays clips retargeted from UAL, so its hands miss its own sockets (p386's figures).
- **`BONE_ROLES`** (`graph/AnimGraphTypes.ts`): 53 humanoid roles and MPFB's 8 twist roles. No eye or jaw role (D16).
- **The rig JSON** (`*.rig.json`, `RigAssetSchema`): `roles` and `sockets` (`role` or `bone`, `position`, `rotation` in degrees, `scale`). No limits, no ragdoll.
- **`roboticArm`** (`src/toolkit/models/machines/roboticArm/`, no rig JSON): `base → turret → arm1 → arm2 → arm3 → wrist → finger_l / finger_r`, rigidly skinned, with the clips `Idle_Loop` and `PickPlace_Loop`. A yaw joint and three hinges: CCD with hinge limits, or the turret's yaw and then a planar analytic solve.
- **`tentacle`** (`src/toolkit/models/creatures/tentacle/`): a 12-bone chain with soft weights and a morph target. A spring chain and a FABRIK reach.

### Physics

- **Multibody joints can't carry a ragdoll.** p250's `createMultibodyJoint` is Rapier's reduced-coordinate solver: no drift along a chain, but in Rapier JS 0.21.0 (`@dimforge/rapier3d-compat`) no motors, and no limits after creation. `MultibodyJoint` and its subclasses have getters only, and `SphericalMultibodyJoint` has no limits at all. Ragdolls need cone and twist limits, and powered ragdolls need motors (D6).
- **Impulse joints have what a ragdoll needs.** The raw set has per-axis angular limits and motors on every joint: `RawImpulseJointSet.jointSetLimits(handle, axis, min, max)`, `jointConfigureMotorPosition(handle, axis, target, stiffness, damping)`, `jointConfigureMotorModel`, `jointSetMotorMaxForce`. JS's `SphericalImpulseJoint` wraps the motors per axis but not the limits. The engine's `JointAPI` (`features/physics/types/PhysicsJointTypes.ts`) exposes limits and motors for `REVOLUTE` and `PRISMATIC` only (they throw on other joints). Joints are also data (p845: a scene's `joints`, made inside the load).
- **i250** (`docs/issues/i250_rapier-joint-on-disabled-bodies-panics.md`): 0.19.3 panicked on a joint inserted between disabled bodies. Stepping disabled bodies with joints also mis-solved other joints in `WORKER_THREAD` timing. The panic is gone in 0.21.0; the second symptom is unchecked. The tiers never disable a jointed body (`toJointSafeTier`). That is exactly a ragdoll pooled disabled at the load.
- **The probe** (`?physicsProbe=N`) hashes every dynamic body's state and leaves characters out (the scene runner hashes their paths). The rule "one Rapier build" (p510's rule 9): an upgrade changes every stored hash once.
- **Queries:** `castRaySync`, `castShapeSync` and `castRayAndGetNormalSync` are `MAIN_THREAD` only. On `WORKER_THREAD` they are requests answered a frame or more late.

### The character

- `CharacterControlMode` is `'CONTROLLED' | 'PHYSICS_ONLY'` (`setControlMode`; the controller applies it on its next tick, moves nothing, starts no tumble). `LocomotionState` has `TUMBLE` and `GET_UP`. The dynamic controller tumbles the capsule itself (`tumblingGroundSpeedThreshold`, the wall's threshold, `gettingUpDuration`).
- The toolkit graph plays `Tumble_Loop` with the body and the get-ups by `faceUp` (`GetUp_Front` under 0, else `LayToIdle`). The `UPRIGHT` tilt (`RootTilt.ts`) puts the visual upright on the capsule's lowest point. The single floor ray under the body's centre feeds `FOOT_IK` and the drift's height (`groundGap`, `FLOOR_X`-`Z`, `NORMAL_X`-`Z`).
- The Character state window draws the controller's `probes` as gizmos, and the animated instance window has the Animation section (the modifiers' `values` in its rows).

### Three's `CCDIKSolver`

It reads and writes `bone.position` and `bone.quaternion` and calls `updateMatrixWorld` on a `SkinnedMesh`'s bones. Ours are outside the scene graph, their `matrixWorld.elements` are views of the instance's `worldMatrices`, and their TRS is never written (p382 E7). So it can't solve our pose without copying the pose into the bones and back, and it allocates in its loop. It also brings three's maths into the three-free evaluator (p380 D1).

## Research

- **Two-bone (analytic):** exact, constant cost, with a pole (a knee's or an elbow's direction) and a soft reach near full extension (the last few percent eased, so a limb doesn't snap straight). Legs, arms, the robot arm's last two hinges.
- **FABRIK** (Aristidou and Lasenby): iterates positions forward and back, converges in a few passes, and has no singularity at full reach. Rotations come from the new bone directions with the twist kept. Constraints are applied per joint between passes, which works for cones but less well for hinges. Free chains: the tentacle, tails, a spine bending toward a point.
- **CCD:** iterates rotations from the end to the root, so hinge axes and limits apply naturally per joint, but it curls the end first and needs damping. Mechanical chains: the robot arm (a yaw and three pitch hinges).
- **Jacobian and full-body IK** (Unreal's Full Body IK, Unity's Animation Rigging): solve the whole skeleton for several effectors at once. Large, and the three above plus a pelvis offset cover this epic's cases. Later.
- **Joint limits:** swing-twist decomposition. The swing is limited to a cone (or an ellipse: two half-angles), the twist about the bone to a range. A hinge (knee, elbow, the arm's pitch) is a twist about a fixed axis with no swing. The same limits shape the ragdoll's joints.
- **Foot placement** (Unreal's Leg IK and foot placement, the GDC talks on *The Last of Us* and *Uncharted*): a cast per foot from above its animated position down. The pelvis drops by the lowest foot's offset (never rises over the pose); each leg is solved to its hit; the foot turns to the hit's normal by its planted share, eased; a foot in the air lifts over an obstacle. On stairs, the predicted plant (where the clip's next contact lands) is cast before the foot comes down.
- **Look-at:** a chain of spine, neck and head (and eyes) turned by weights that add up to the whole angle (more on the head, little on the spine), each within its limit, eased, with a behaviour for a target behind (turn back the short way, or stop and let the app turn the body).
- **Hand IK:** a two-bone arm to a target transform: the off hand on a weapon's grip, a hand on a carried item's handle, a hand on a wall (a cast from the shoulder). Fitting a retargeted rig: the error between the hand and its socket at a known clip time (the `grip` notify) is corrected by IK around it, not by editing the clip.
- **Ragdolls:** a body per major bone (the pelvis, two or three spine pieces, the head, upper and lower arms, the hands, upper and lower legs, the feet: 11-15 bodies), capsules or boxes sized from the vertices each bone carries in the rest pose, the mass split by segment fractions (Dempster's or de Leva's tables). Spherical joints with cone and twist limits at the hips, shoulders and spine; hinges at the knees and elbows. The pose comes back from the bodies' interpolated transforms. Getting up: snapshot the ragdoll's pose, pick the get-up clip by the pelvis's facing, blend from the frozen pose into it, with the capsule placed at the pelvis.
- **Powered ragdolls and physical animation** (Euphoria and NaturalMotion, Unreal's physical animation component): each joint's motor drives toward the animated pose's relative rotation (stiffness, damping), at a strength. 1 follows the clip, 0 is limp. A hit lowers the strength around the bone it hits and pushes that body, then the strength comes back. Costs: the bodies, the joints, the solver iterations a chain needs.
- **Secondary motion:** a verlet chain with length constraints, gravity, damping and a stiffness back to the animated pose, colliding with a few spheres or capsules on the rig (the body's own limbs), on the animation clock. Jiggle: a damped spring on one bone's offset or rotation. Cheap enough for many instances.
- **Root motion that drives intent:** the simulation plays a clip's root curves on the step clock and turns them into the move it asks the controller for. The presentation plays the same clip phase-locked to that step clock, so the feet match the steps exactly. Used for an NPC's scripted steps and a cutscene's walk to a mark; most games keep it off remote actors (p420's risk 2).

## Decisions

- **D1. Our own solvers.** Three-free, import-free modules on the pose buffers (`graph/PoseIK.ts` and its helpers, beside `PoseMath.ts`), with no allocation a frame and no double crossing a call. Three's `CCDIKSolver` is never used: measured in p401 Phase 0 against ours on the robot arm as a reference for cost and result, not as a candidate.
- **D2. New modifier types on the same list.** They go after the existing five in `ANIM_MODIFIER`. Each names its bones by role, or by bone name for a rig without roles (as p401 built it: each bone field takes one string, a role when it's one of `BONE_ROLES`, else a bone's name; no separate `bones` map. The five older types take roles only), in code and in the JSON schema, and keeps the existing modifiers' conventions (`weight`, `layer`, values, the reset):
  - `TWO_BONE_IK` and `CHAIN_IK` (`solver: 'FABRIK' | 'CCD'`), p401;
  - `FOOT_IK`'s new `floor: 'RAY' | 'CASTS'` (default `'RAY'`: today's), p402;
  - `LIMB_CLAMP`, p402;
  - `LOOK_AT` and `AIM_IK`, p403;
  - `HAND_IK`, p404;
  - `SPRING_CHAIN` and `JIGGLE`, p405;
  - `RAGDOLL` (a pose source blended in last), p406.

  The order in the list is the app's, with a recommended order in the Hub: the warps, the foot lock, the feet, look-at and aim, the hands, the springs, the ragdoll.
- **D3. IK targets.**
  - A graph declares its targets: `targets: { [name]: { type: 'POINT' | 'TRANSFORM' } }`, in code and JSON.
  - A modifier names one by name. A target unset, or set to null, leaves the modifier at weight 0.
  - `setAnimationTarget(entityId, name, target | null, world?)` on `aekasha/animation` takes:
    - `{ position, rotation? }` in the world;
    - `{ entity, offset? }`: follow an entity's Object3D;
    - `{ instance?, socket | role | bone, offset? }`: a bone socket of this instance or another one (the off hand on the rifle's grip, a hand on another character).
  - It's read in the modifier stage each frame into a `Float64Array` slot of the instance, with no allocation. An entity or bone target is read after the bone sockets are written, so a held item's socket is this frame's.
  - Facts stay scalars. A target isn't a Fact.
- **D4. Joint limits in the rig.**
  - `*.rig.json` gains `limits: { [role or bone]: { swing?: number | [number, number], twist?: [number, number], hinge?: 'X' | 'Y' | 'Z' } }`, in degrees in the bone's rest frame.
  - The engine has defaults per humanoid role (`HUMANOID_JOINT_LIMITS`), so a rig with roles and no limits gets sensible ones.
  - The solvers (p401), look-at (p403) and the ragdoll's joints (p406) read the same limits.
  - The animation editor's Skeleton tab shows and edits them (p401's debug phase), as it edits roles and sockets.
- **D5. The casts are presentation.**
  - IK never writes the simulation (C6). A foot's or a hand's cast is a physics query read at `APP_RENDER_SYNC`, before the animation system:
    - on `MAIN_THREAD`, synchronous;
    - on `WORKER_THREAD` (with or without SAB), one batched request a frame for every cast of every instance, its hits used the next frame at the casts' predicted places (the foot's position plus its velocity).
  - The casts leave out characters' capsules and ragdoll bodies (a collision group of their own).
  - p428 doesn't change this: a frame-late hit moves a foot, never a body, so it costs nothing in determinism. p402's Phase 0 measures what the frame of latency shows on stairs at a run.
- **D6. Ragdoll joints are impulse joints.** They are spherical (the hips, the shoulders, the spine, the neck) with per-axis angular limits and motors, and revolute (the knees, the elbows) with a limit and a motor. Not p250's multibody joints (Grounding: no motors or limits in Rapier JS 0.21.0).
  - p406 adds the spherical joint's per-axis limits and motors to the Physics API in both worker targets and in the joint JSON (`JointAPI`'s axis-taking variants, through the raw set's `jointSetLimits` and `jointConfigureMotor*`). This is an additive minor.
  - Its Phase 0 spikes their stability: a ragdoll falling, piling and lying in the gym, across both targets.
  - It also checks whether a newer Rapier build exposes multibody motors and limits. Switching would be its own change, because every probe hash changes once.
  - **p406 Phase 0's results (2027-01-01):**
    - Rapier's per-axis limits are a box on the joint quaternion's parts, not D4's cones, and wide ranges feed energy in. So the ragdoll's limits are anatomical ranges per axis, each joint's frame turned to its range's centre (`SPHERICAL` and `REVOLUTE` gain `frame1` / `frame2`).
    - The bodies get angular damping 2 and the joints friction, a velocity motor toward 0 on each axis.
    - The world takes 4 internal PGS iterations (10 solver iterations, the default).
    - D4's cones stay the IK's. The ragdoll's box may reach 31° past one.
    - Multibody: no newer build (0.21.0 is the newest, and `dimforge/rapier` master's TypeScript bindings still comment out the multibody limits and motors), so this decision stands.
- **D7. Two ragdoll modes** (the user's decision, 2026-12-26).
  - **`VISUAL`:** presentation only.
    - Its bodies meet static and fixed bodies only: never the capsule, other characters or dynamic bodies. A group filter can't say that (it knows groups, not body types; the gym's props and ground share the default groups). So it's Rapier's contact-pair hook (p406 Phase 0): a visual collider's pairs with dynamic bodies outside its own ragdoll are refused, and its group keeps it off the capsules.
    - They're left out of the probe's hash (a flag on the body, as characters are) and out of the scene runner's paths.
    - It may be powered (D11), and is made and driven from presentation code.
    - It's for the tumbles and landings p385 left to this epic, cosmetic deaths, and powered hit reactions.
    - It must leave the other bodies' results bit for bit: Risk 2, measured in p406 Phase 0 with the gym's probe. It does, in all three targets, with the hook and the probe flag, so no second world is needed.
  - **`SIMULATED`:** a world object.
    - Its bodies push and are pushed: a body falling on crates.
    - It's made and switched at the step (`APP_PHYSICS_STEP`), from step-clock state only (the controller's, a death at a step), and is deterministic on `MAIN_THREAD`, as characters are (p610).
    - It's unpowered in this epic. A powered one needs the animated pose on the step clock, which this epic doesn't evaluate (Later).
    - On `WORKER_THREAD` it goes with p428.
    - Its bodies are pooled (p406 Phase 0, V3): made with the instance, joined enabled and disabled, then enabled at the step that needs them, their poses and velocities set then. On 0.21.0 this is clean (i250's second symptom didn't show). It gives the world a create at that step would, bit for bit, the same in all three targets: an enable and its writes at a step are one-way commands, captured for that step in the worker targets.
    - A create behind a step gate (`addPhysicsStepGate`) is deterministic in all three targets too, held under a frame in the gym. It's the fallback where no pool holds the bodies.
    - So the worker targets' blocker is the start's decision, which comes from the characters' step state (p428), not the bodies' creation.
- **D8. The body plan per rig.** It's made from the rig's roles and the skinned mesh's rest pose (`SkinnedBounds.ts`' CPU skinning, `skinPositions`): a capsule per segment around the vertices its bone and its twist bones carry, the masses by segment fractions of a total mass. The rig JSON's `ragdoll` overrides any segment (shape, size, mass, the joint's limits over D4's). Made once per rig and cached. The animation editor's Skeleton tab draws it and edits the overrides (p406).
- **D9. The blend, both ways.**
  - Into a ragdoll: the bodies are placed at the shown pose's bones with that pose's velocities (the bones' motion over the last frame). The `RAGDOLL` modifier, last in the list, blends from the animated pose to the bodies' interpolated transforms by its weight.
  - Back: the ragdoll's pose is snapshotted. The get-up clip is chosen by the pelvis's facing (front, back, and optionally a side), and the graph enters it with the existing `FROZEN` or `INERTIALIZE` switch from the snapshot (p384's switches), the `RAGDOLL` weight easing out over it.
  - The toolkit graph gains a `ragdoll` AnimState and the rows back to its get-ups.
- **D10. The character's hand-off.**
  - A ragdolled character is `PHYSICS_ONLY` with its capsule out of the world's way: disabled for `SIMULATED`, left where it is (and blocked from moving) for `VISUAL`.
  - Its instance root follows the pelvis body, so the bounds, the camera rig and the sockets follow the body.
  - Getting up puts the capsule back under the pelvis at its facing (`setTranslation`, `setRotation` at the step) and the control mode back to `CONTROLLED`.
  - The dynamic controller's own tumble stays the default. A ragdoll replaces it only where the app asks for one, through a character asset's `ragdoll` key or a call.
  - p421's `attach` / `detach` (C2) is where a controller swap would go. This epic doesn't need it: the dynamic controller keeps its body and stops moving it.
- **D11. Powered ragdolls are `VISUAL` only.** Each joint's motors drive toward the last shown pose's relative rotation, set before each step from the last frame's pose (a presentation input, so not deterministic, which `VISUAL` allows). Stiffness and damping are scaled by a strength per limb group (`SPINE`, `HEAD`, `LEFT_ARM`, `RIGHT_ARM`, `LEFT_LEG`, `RIGHT_LEG`), eased by the app or a hit (p407).
- **D12. Secondary motion on the animation clock.** No bodies: the state is the modifier's own (positions and velocities a bone), advanced by the frame's `dt` (clamped, and sub-stepped for animation LOD's held frames and for a hitch), reset at a settle, a teleport (as `FOOT_LOCK` drops its locks) and weight 0. The colliders are spheres or capsules on bones by role.
- **D13. Root motion that drives an intent.**
  - A step-clock intent source (a brain kind, `ROOT_MOTION`, or a helper an app's brain calls) plays a clip's root curves (`RootMotion.ts`, already three-free and import-free) at the step index's time and writes the move and turn the controller should make that step.
  - The presentation plays the same clip with a phase match (p385's `match: { phase }`) on a Fact the source writes, so the feet land on the body's steps.
  - Deterministic on `MAIN_THREAD` (step index → clip time, no frame clock).
  - Headless (p510): the curves must come without three or a GLB parse, so p408 decides between the animation manifest's per-key root curves and a sidecar the asset pipeline writes.
- **D14. Additive changes only.** Optional fields, new modifier types, new API calls, an optional rig JSON key, the joint API's axis variants. Each merge is an engine and toolkit minor (and the app's); no major and no integration branch. Nothing required is added to `ActorController` or `CharacterIntent`.
- **D15. One debug draw per modifier type.** p401 adds a hook each modifier type fills (`drawModifierDebug`: its targets, chain, limits as cones and arcs, casts and hits). The Character state window's gizmos, the animated instance window and the animation editor's preview use it, behind the debug loaders (`_dbg__` modules, nothing in a production build). Each plan draws its own types.
- **D16. Three new roles.** `LEFT_EYE`, `RIGHT_EYE` and `JAW` go in `BONE_ROLES` (MPFB has `eye.L`, `eye.R`, `jaw`; the UAL rigs don't), mapped in `mpfbHuman.rig.json`. `LOOK_AT`'s eyes are optional roles, so a rig without them looks with its head.

## The child plans

| Plan | What | Waits on |
|---|---|---|
| _DONE_p401_ik-solvers-limits-and-targets.md | The solvers (two-bone with a pole, FABRIK, CCD), joint limits in the rig JSON and their defaults, IK targets, `TWO_BONE_IK` and `CHAIN_IK`, bones by name for non-humanoids, the debug draw hook, the robot arm's reach and grab, the Hub example `ikReach` | |
| _DONE_p402_foot-placement-and-limb-clamp.md | Per-foot casts (D5), the pelvis offset, stairs and slopes, the feet turned to their hits, the plant predicted from the contacts, `LIMB_CLAMP`, the KCC's floor | p401 |
| _DONE_p403_look-at-and-aim-ik.md | `LOOK_AT` (spine, neck, head, eyes), `AIM_IK` (the barrel on the point after `AIM_YAW` and the pitch poses), the eye and jaw roles | p401 |
| _DONE_p404_hand-ik-grips-and-rifle-stance.md | `HAND_IK`: grips, the MPFB hold fit, the holster hand, carried items, hands on walls and ledges; the gated rifle stance, the rifle prop and `rifleBack` | p401, p403 |
| _DONE_p405_secondary-motion-springs-and-lean.md | `SPRING_CHAIN`, `JIGGLE`, the colliders by role, the tentacle; the lean into turns (`LEAN`, from p990) | p401 |
| p406_ragdoll.md | Phase 0's spike (joints, the hash, i250, pooled or created), the spherical joint's limits and motors in the Physics API, the body plan, `RAGDOLL`, the two modes, the hand-off and the get-up, deaths, bounds that follow the pose, the Hub example `ragdoll` | p401 |
| p407_powered-ragdoll-and-hit-reactions.md | Motors following the pose at a strength per limb, physical hits, `findNearestBone`, the cost per character and a bench path | p406 |
| p408_root-motion-intents.md | The step-clock root-motion intent source, an NPC's exact steps, a cutscene's hook (p426), the headless curves (p510) | p401 (soft: only the debug hook) |
| p409_procedural-animation-showcase-and-handbook.md | The verification scene `proceduralShowcase`, the Techniques guide, the feature page's sections, closing the epic | p401-p408 |

**The order:** p401 first (everything uses its solvers, limits, targets and debug hook). Then p402, p403 and p405 in any order; p402 first is the recommendation (Risk 3 is the earliest to settle, and the dynamic controller's hops make it the most visible gap). p404 after p403 (`AIM_IK` holds the gun on the point while the off hand follows it). p406 then p407. p408 at any time after p401, since it shares no code with the IK. p409 last.

**The user's choices** (2026-12-26): the examples are a verification scene `proceduralShowcase` (p409, every part on one stage, with the scene runner's configurations) and two Hub examples: `ikReach` (p401: the robot arm reaching for and grabbing a target the player moves, the non-human walkthrough) and `ragdoll` (p406: a character knocked down into a ragdoll and getting up, and a death). The ragdoll's modes are D7.

## Where it meets the kinematic controller (p421)

- **Foot placement:** it reads a controller's floor through the character fact source, by field names (`CharacterFacts.ts`), so any controller reporting the probe fields works. p402 names the fields a KCC reports: its ground hit and normal from Rapier's `computeColliderMovement`, written as the dynamic controller's `probes.floorRay`. The per-foot casts are the same for both.
- **Ragdoll on a KCC character:** a KCC body is kinematic, so `PHYSICS_ONLY` can't make it fall. Going ragdoll is where p421's `attach` / `detach` (C2) swaps the controller out, or disables the KCC's collider while the ragdoll lies. p406's hand-off (D10) is written against the control mode and the capsule's enable, so p421 adds its branch there.
- **Traversal** (swimming, climbing, ladders, vaults, ledges; p421's question 8): their hand and foot placement is p404's `HAND_IK` and p402's casts on ledge and rung targets (D3). The states and clips stay p421's.
- **Root motion intents** (p408) drive any controller through the intent, so both.

## Small features pulled in

- **Leaning into turns** (p990's Animation, from p386 U33): a `LEAN` tilt mode beside `UPRIGHT` and `GROUND` (`RootTilt.ts`), rolled toward the turn by the yaw rate × the speed, eased, with the feet kept on the floor by `FOOT_IK`. The pivot (the feet's line), the sprint's angle and its sum with an `AIM_YAW` are p405's to settle. Moved from p990 on 2026-12-26. As built (p405 Phase 4): rolled by the ground velocity's own turn rate × its speed, not the body's `yawRate` (a turn on the spot leans none), about the feet's line; the sprint by the same gain up to a 12° clamp; the aim takes the roll the next frame.
- **Bounds that follow the pose** (p990's Animation, from p382): a ragdoll's limbs and the robot arm at full stretch leave the rest pose's sphere. p406 adds a sphere from a few key bones for instances that ask for it (a ragdolling instance always). Moved from p990 on 2026-12-26.
- **`findNearestBone(entityId, point, out, world?)`** (p407): the bone (and its role) nearest a world point in the shown pose, so a hit from a raycast against the capsule or a ragdoll body names the bone it struck. Presentation only.
- **Eye and jaw look-at on MPFB** (p403, D16).
- **The arm's grab** (p401): an item attached to the arm's `wrist` with `attachToBone` at the grab, so the example shows IK and sockets together.

## Later (not in this epic)

- **Full-body IK:** several effectors solved over the whole skeleton (a character bracing on a wall with both hands and a foot).
- **Procedural creature locomotion:** legs stepping by themselves (a spider, a mech), with foot targets planned from the body's motion. The horse (p381's quadruped) on clips with p402's foot placement is this epic's quadruped at most.
- **Bone hitboxes:** kinematic sensor bodies per bone following the pose, for hits by bone. Presentation only, so a server-authoritative game hits capsules (p510's question 5). `findNearestBone` covers the hit's bone without them.
- **A powered `SIMULATED` ragdoll:** needs the animated pose on the step clock (the graph evaluated in the simulation, or its pose recorded per step). p420's risk 2 and p510 decide whether it's ever wanted.
- **Traversal's states and clips:** p421.
- **Motion matching:** out of scope.

## Branches and PRs

| Branch | Plans | Into | PR when |
|---|---|---|---|
| `p401_ik-solvers-limits-and-targets` | p401 | `main` | done (the others build on it) |
| `p402_foot-placement-and-limb-clamp` | p402 | `main` | done |
| `p403_look-at-and-aim-ik` | p403 | `main` | done |
| `p404_hand-ik-grips-and-rifle-stance` | p404 | `main` | done |
| `p405_secondary-motion-springs-and-lean` | p405 | `main` | done |
| `p406-p407_ragdoll` | p406, p407 | `main` | p407 done (the joint API, the body plan and the powered motors are one change to review; p406's Phase 0 verdict can stop the branch before any API lands) |
| `p408_root-motion-intents` | p408 | `main` | done |
| `p409_procedural-animation-showcase-and-handbook` | p409 | `main` | done; closes the epic |

Each merge bumps the engine, toolkit and app minors it touches (D14). The branches go in the child plans' order. Two can run side by side (p402 and p405, say) since they touch different modifier files, but each rebases on the last merge before its PR.

## Risks

1. **High → settled: ragdoll joint stability** (D6). Rapier's per-axis angular limits on a spherical joint are approximate past large swings, a chain of light bodies jitters, and the capsule-vs-limb masses can explode a pile. Settled by p406 Phase 0 on the gym, with the solver iterations and the masses measured. If spherical limits misbehave, the fallback is a `GENERIC` joint with locked linear axes, or a swing cone built from two revolute motors.
   - **Settled (p406 Phase 0, V1):** the fallback isn't needed, but D4's full ranges don't hold.
   - They pump energy in: drops still spinning at 10-16 rad/s at rest.
   - Anatomical ranges on centred frames, with angular damping 2, joint friction 0.5 and 4 internal PGS iterations, settle every drop and pile. That's de Leva's masses, in Node and in the gym, in all three targets alike: at most 8.7° past Rapier's limits at the impact, under 0.1° at rest.
   - About 100 µs of stepping a 60 Hz frame for 13 bodies (Node).
2. **High → settled: `VISUAL` bodies changing the world's results** (D7). Extra colliders change the broad phase's tree and maybe the order of other pairs, so the probe hash of a scene with a visual ragdoll may differ, even though nothing touches them. Measured in p406 Phase 0 (the gym's probe with and without a visual ragdoll lying in a corner, in all three targets). The fallback is a second Rapier world for visual bodies.
   - **Settled (p406 Phase 0, V2):** the fallback isn't needed.
   - The hash is unchanged in all three targets, with the visual ragdoll's bodies left out of the probe: a ragdoll lying in the corner, and one dropped through the falling props, refused by the contact-pair hook. So are the course's character paths on `MAIN_THREAD`.
   - The hook costs nothing measurable. It may not call into Rapier, and the world must get it on every step.
3. **Medium-high: the worker targets' frame of latency for the casts** (D5). On stairs at a run, a hit a frame old puts a foot on the step it just left. Measured in p402 Phase 0 with the predicted cast places. The fallbacks are casting farther ahead along the clip's travel, or two casts a foot.
4. **Medium: the feet's modifiers in order.** `FOOT_LOCK` holds a foot in the world, and `FOOT_IK` with casts moves it to a hit. Their order and the hand-over (the held foot takes the cast's height, as it takes the plane's today) are p402's.
5. **Medium: cost per character.** IK chains, casts and springs on 100 characters. Each modifier gets a µs budget measured on the M2 (the bench's `GRAPH` path with the modifiers on), and animation LOD's levels can drop modifiers by their own `lod` key.
6. **Medium → lower: a `SIMULATED` ragdoll in the worker targets** (D7). Creating or enabling jointed bodies mid-scene at a deterministic step there is p428's; this epic promises `MAIN_THREAD`.
   - **p406 Phase 0 (V3):** both are deterministic there.
     - A pooled ragdoll enabled at a step gives the same hash in all three targets.
     - So does one created behind a step gate, in under a frame.
     - The two give the same world as each other.
   - What's left for p428 is the start's decision (the characters' step state), not the bodies.
   - The epic still promises `MAIN_THREAD` only.
7. **Low-medium: the rifle clips' quality** (p404). KayKit's clips with the off hand by IK may still look wrong (the chest's twist, the elbow). A gate: within 2 cm of the handguard after IK on all three rigs, and a look. Else no rifle set again, as p386 left it.
8. **Low: the new roles on the existing rigs** (D16). An optional role changes no graph. The gather counts the roles the modifiers name.
