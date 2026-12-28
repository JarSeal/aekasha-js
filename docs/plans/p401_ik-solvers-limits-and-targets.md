Status: in progress | Phases 0-2 implemented
Category: Animation
Epic: p400_procedural-animation-ik-and-ragdoll.md
Blocks: p402_foot-placement-and-limb-clamp.md, p403_look-at-and-aim-ik.md, p404_hand-ik-grips-and-rifle-stance.md, p405_secondary-motion-springs-and-lean.md, p406_ragdoll.md, p408_root-motion-intents.md (soft: the debug draw hook)
Related: `src/_engine/features/animation/CLAUDE.md` (Pose modifiers; `PoseMath.ts`' `solveTwoBone`), `src/_engine/features/animation/debug/editor/CLAUDE.md` (the Skeleton tab: roles, sockets, masks), `hub/pages/features/animation/guide.md` (Pose modifiers, Bones: sockets and attachments)

# IK Solvers, Joint Limits and Targets — Plan

## Goal

Every later p40x plan solves on top of what this plan builds:

- the IK solvers: two-bone with a pole, FABRIK and CCD (p400 D1);
- the joint limits in the rig JSON (D4);
- the IK targets an app sets (D3);
- the first two generic IK modifiers, `TWO_BONE_IK` and `CHAIN_IK` (D2);
- the debug draw hook (D15).

The robot arm reaching for and grabbing a target is its example: the Hub example `ikReach`.

## Scope

- **`graph/PoseIK.ts`** (import-free, beside `PoseMath.ts`):
  - `solveTwoBonePole`: `solveTwoBone` with a pole target or direction and a soft reach near full extension;
  - `solveFabrik` (positions, the bones' twist kept, per-joint cone limits between passes, iterations and a tolerance);
  - `solveCcd` (rotations end to root, hinge axes and swing-twist limits per joint, damping, iterations and a tolerance).

  All three work on the modifier's chain mesh (`modifierMesh`, `MESH_FLOATS`), write local rotations back with `writeLocalRotation`, allocate nothing and pass doubles only through arrays.
- **Joint limits** (D4):
  - the rig schema's `limits` (by role or bone: `swing` as one or two half-angles, `twist` as a range, `hinge` as an axis; degrees in the rest frame), with `satisfies` against its type;
  - the gather's checks (a role the rig lacks, a bone its import lacks);
  - `HUMANOID_JOINT_LIMITS` (the defaults per role), and `applySwingTwistLimit` / `applyHingeLimit` in `PoseIK.ts`.
- **IK targets** (D3):
  - `AnimGraphDef.targets`;
  - `setAnimationTarget(entityId, name, target | null, world?)` and `getAnimationTarget` on `aekasha/animation`;
  - an instance's target slots (`Float64Array`: the position, the rotation, set or not, and its source: world, entity, bone socket). Read in the modifier stage, entity and socket targets after `boneSocketSystem`'s write, with no allocation.
- **Bones by name** (p400 D2): a modifier takes `bones` (names) where it takes roles, so a rig without a rig JSON (the robot arm, the tentacle) can be solved. `createPoseModifiers` resolves either, and the gather checks names against the import's manifest.
- **`TWO_BONE_IK`**: `root`, `mid`, `end` (roles or bones), `target`, `pole?`, `matchRotation?` (the end's rotation to a `TRANSFORM` target's), `softReach?`, `weight`.
- **`CHAIN_IK`**: `from`, `to`, `solver: 'FABRIK' | 'CCD'`, `target`, `iterations?`, `tolerance?`, `weight`; limits from the rig.
- **The debug draw hook** (D15): `drawModifierDebug` per modifier type in a `_dbg__` module, drawing the targets (a cross, a frame), the chain (bones as lines), the limits (cones and arcs) and the miss (a line from the end to the target) through the engine's debug lines. Called from:
  - the Character state window's gizmos;
  - the animated instance window's Animation section (a toggle per modifier);
  - the animation editor's preview.

  The existing five types get theirs too: the foot locks, the floor plane, the aim's turn.
- **The animation editor:** the Skeleton tab shows a selected bone's limits and edits them into the rig's draft (p387's document drafts), with the cone drawn on the bone. Its graph sandbox sets a target with a draggable point.
- **The robot arm:**
  - its graph (one layer: `Idle_Loop`, and a `CHAIN_IK` from `turret` to `wrist` with CCD and hinge limits, by bone names) in the toolkit, beside the model (`roboticArm.animGraph.json`);
  - its rig JSON with the limits and a `grip` socket at the wrist;
  - the grab: a target eased toward an item, a close of the fingers (an additive clip or a `TWO_BONE_IK` per finger: decided in Phase 5), and the item put on the `grip` socket with `attachToBone`.

## Non-goals

Full-body IK (p400's Later). Feet, look-at, hands, springs and ragdolls are the other child plans'.

## Phases

### Phase 0: The spike — done
- Run three's `CCDIKSolver` on a copy of the arm's bones (the TRS copied in and out) against a first `solveCcd`, on the same targets: the result (the end's miss, the joints' angles) and the cost per solve in Node (Vitest bench) and in the browser. Record both. The verdict is expected to be our own (p400 D1); a surprise goes back to the epic.
- Pick each rig's chain for the solvers and record them in the plan: the arm by CCD; the tentacle by FABRIK; the legs and arms by two-bone.

**As built** (2026-12-28):
- `graph/PoseIK.ts` holds a first `solveCcd(pose, parents, rest, mesh, path, links, target, to, solve)`: a path of bones top first, a link for **every** path bone (`CCD_LINK_FLOATS`: `JOINT_KIND.FREE` or `HINGE`, its axis in the bone's own frame, its range in radians from the rest pose's local rotation), the settings and results in one `Float64Array` (`IK_SOLVE`: `ITERATIONS`, `TOLERANCE`, `MAX_STEP` (the damping: the largest turn a link takes a step), `TIP_X`-`Z`, out `MISS`, `ITERATIONS_USED`). The **tip** is a point in the end bone's own frame (its origin by default), so the end is a link too: it turns only when the tip is off its origin. The mesh stays current for the path (a link's turn is carried to the bones below it in place, no rebuild). A hinge flattens the tip's and the target's directions onto its plane, takes the signed angle, and sets its local rotation to the rest's turned about the axis (its other turns dropped). The wanted angle is taken round to within half a turn of the range's centre before the clamp, as three does: without it, a hinge folded against one limit stays stuck there (the first run's worst misses, 87 cm). The cost is that a hinge can jump from one limit to the other across its forbidden arc, so a moving target near a limit can pop. Phase 1 decides whether that stays. `PoseIK.test.ts` has its first cases: free links, hinges on their axis, a range held, past the reach, the tip.
- The spike: `devTools/bench/ikSpike.ts` (the CLI: Node, then the same cases bundled by esbuild into a blank headless Chromium page, no dev server), `ikSpikeCases.ts` (the cases, browser-safe), `ikSpikeRig.ts` (the arm's rig and the start pose, `Idle_Loop`'s first keys, from its GLB) and `ikSpike.bench.ts` (`npx vitest bench --run --reporter=verbose devTools/bench/ikSpike.bench.ts`; Vitest 5's bench is `test(…, ({ bench }) => bench.compare(…))`, its tables shown only by the verbose reporter). `PoseIK.ts` and `PoseMath.ts` are on `devTools/engineImports.test.ts`' list for it.
- The case: the arm's path `turret → arm1 → arm2 → arm3 → wrist` with the wrist's origin as the tip (three's effector), the turret a hinge about y (±180°), arm1 about x (±100°), arm2 about x (±150°), arm3 about y (its roll, ±180°); 200 seeded targets around arm1's joint (10 % past the reach, 1.32 m), each solve from the start pose, no tolerance in the comparison (three has none).
- **Results** (the M2, Node 22.13.0 and headless Chromium 159; the miss over the 180 targets within reach, µs a solve):

  | Iterations | Solver | Miss mean | p95 | Within 1 mm | Past the reach: miss over the gap | µs (Node) | µs (Chromium) |
  |---|---|---|---|---|---|---|---|
  | 4 | ours | 4.11 cm | 15.2 cm | 14 % | 8.8 cm | 1.8 | 1.8 |
  | 4 | three | 8.18 cm | 29.0 cm | 5 % | 8.5 cm | 8.0 | 8.2 |
  | 10 | ours | 0.69 cm | 3.4 cm | 65 % | 1.0 cm | 4.1 | 3.9 |
  | 10 | three | 4.40 cm | 24.9 cm | 38 % | 1.6 cm | 17.9 | 18.5 |
  | 20 | ours | 0.33 cm | 0.8 cm | 88 % | 0.06 cm | 7.3 | 7.0 |
  | 20 | three | 3.71 cm | 22.8 cm | 64 % | 0.5 cm | 31.6 | 32.6 |

  Ours with a 1 mm tolerance (at most 100 iterations): 23 iterations on average, 98 % within 1 mm, 8 µs a solve. Vitest's bench agrees (means 2.1 / 4.7 / 8.3 µs ours, 8.0 / 18.0 / 31.6 µs three's). Where both solve a target within 1 mm they find the same pose (the yaw and the pitches within 1°) for 89-100 % of the targets, 0.003-0.016° apart on average. Ours converges faster because a hinge takes its exact best turn on its plane, where three turns the shortest arc and then projects the quaternion onto the axis. Three's cost is about a third the copy in and out and `updateMatrixWorld`, the rest its `Vector3` and `Matrix4` maths.
- **Verdict:** our own, as p400 D1 expected: 4-5× faster, a smaller miss at every iteration count, no allocation, and no three in the evaluator. Nothing goes back to the epic.
- **CCD's local minimum:** 2 of the 180 targets within reach (at shoulder height to the arm's side) end 20 cm off in both solvers, the turret turned the wrong way and arm1 against its −100° limit. It's CCD's, not ours. For the arm example a target eased from where the gripper is keeps away from it. Phase 1 notes it in `PoseIK.ts`' header, Phase 6 on the Hub's Animation page.
- **The code moved since the plan** (found by the spike):
  - The arm has a third clip, `Reach_Grab` (arm1 and the wrist pitched, the fingers closed 15° about z), besides `Idle_Loop` and `PickPlace_Loop` (the epic's Grounding lists two). Its finger channels are a third answer to open question 2.
  - The arm's joints (from its clips): the turret yaws about y, arm1 and arm2 pitch about x, **arm3 rolls** about y (its own length, so the epic's "a yaw joint and three hinges" is a yaw, two pitches, a roll and the wrist's pitch), the wrist pitches about x (and rolls in `PickPlace_Loop`), the fingers open about z.
  - With `to: 'wrist'`, the tip is the wrist's origin: the gripper doesn't reach the target, its wrist does, and arm3's roll and the wrist's pitch move nothing. The grab needs the tip at the grip point between the fingers (about 0.1 m along the wrist's +y). `solveCcd` has the tip already; **Phase 3 adds an optional `tip`** to `CHAIN_IK` (a point in the end bone's frame, or the name of a rig socket on it: `tip: 'grip'`) unless the review decides otherwise. The tentacle needs the same, since `tentacle_12` has no child.

**The chains** (the second step):

| Rig | Modifier and solver | Bones | Joints |
|---|---|---|---|
| `roboticArm` | `CHAIN_IK`, `CCD`, by bone names | `turret → arm1 → arm2 → arm3 → wrist`, the tip at the rig's `grip` socket | hinges: turret y (full turn), arm1 x, arm2 x, arm3 y (the roll), wrist x; the ranges in its new rig JSON (Phase 2) |
| `tentacle` | `CHAIN_IK`, `FABRIK`, by bone names | `tentacle_01 → … → tentacle_12` (`root` fixed: 0.25 m, then 0.125 m a bone), the tip 0.125 m along `tentacle_12`'s +y | swing cones per joint (Phase 2's limits by bone name) |
| `ualMannequin`, `aekashaMannequin`, `mpfbHuman` | `TWO_BONE_IK`, by role | legs `*_UPPER_LEG → *_LOWER_LEG → *_FOOT`, arms `*_UPPER_ARM → *_LOWER_ARM → *_HAND`; the pole a knee's forward, an elbow's back and down | hinges at the knees and elbows (`HUMANOID_JOINT_LIMITS`, Phase 2). On MPFB a twist bone sits between each pair (`upperarm02.L` between the upper and lower arm, `lowerleg02.L` between the lower leg and the foot); the two-bone solve works in the root's space and leaves a twist bone's local rotation as it is, as `FOOT_IK` does on MPFB today. Phase 1's tests cover a chain with a bone between |

### Phase 1: The solvers — done
- `PoseIK.ts` with its tests: known poses solved within a tolerance; reach past the chain's length (straight toward the target); the pole; the limits held; the soft reach; no allocation (a test over many solves with a heap check where Vitest allows, and the bench in Phase 6).

**As built** (2026-12-28):
- **The limit record** (`JOINT_LIMIT`, `JOINT_LIMIT_FLOATS` = 11 a joint, Phase 0's `CCD_LINK` gone): `KIND` (`JOINT_KIND`: `FREE` 0, `SWING_TWIST` 1, `HINGE` 2), `AXIS_*` (a swing-twist joint's twist axis, the bone's length; a hinge's axis), `SWING_AXIS_*` (the first swing axis, square to the axis), `SWING_1` / `SWING_2` (the largest swing about the swing axis and about axis × swing axis, radians; a 0 allows none about that axis), `TWIST_MIN` / `TWIST_MAX` (the twist's or the hinge's range). All in the bone's own frame, against its rest local rotation (the rig's `restTRS`). A hinge is the same record with no swing: D4's `hinge: 'X'` and `twist: [min, max]` map onto it. `writeJointLimit(limits, l, { kind, axis?, swingAxis?, swing?, twist? })` writes one at the attach (radians; the axis +y and the swing axis the frame's x by default; the swing axis made square to the axis). **Phase 2's input:** the rig JSON's degrees, and each bone's twist axis from its child's rest translation (+y for an end bone), go through it.
- **`applySwingTwistLimit(q, qo, rest, bone, limits, l)`:** the change from the rest split into swing × twist. The swing is brought back into its ellipse along its own direction (component-clamped when a half-angle is 0), and the twist is clamped to its range. **`applyHingeLimit`:** the change kept about the axis only, its angle clamped. Both work in place on a `Float64Array` quaternion and return whether they changed it. A range clamps after the wanted angle is taken round to within half a turn of the range's centre (`clampAngle`).
- **A link's turn** (`turnLink`, shared by CCD and FABRIK) goes from one vector toward another. A hinge turns by the signed angle between them flattened onto its plane, then its limit applies; any other kind turns the shortest way, then a swing-twist limit applies. A link with no turn to take returns at once and isn't limited: a joint the solve doesn't use keeps the clip's rotation, past a limit or not. The first cut limited every link on every pass and was about 60% slower on the arm.
- **`solveCcd(pose, parents, rest, mesh, path, limits, target, to, solve)`:** Phase 0's, on the limit records (the arm's figures unchanged). With the shared turn it costs 2.3 / 4.9 / 8.5 µs at 4 / 10 / 20 iterations in Node, against Phase 0's 1.8 / 4.1 / 7.3; three's is 8.1 / 17.8 / 31.4.
- **`solveFabrik`** (same signature): the points are the path's origins plus the tip (a non-zero tip gives the end a segment, so it turns too; without one the end isn't turned). The backward pass is plain FABRIK (or the straight line from the top when the target is past the total length). The forward pass turns each bone the shortest way onto its new segment, which keeps its twist, limits it there, and puts the next point where the limited bone puts it. Positions and limits therefore agree after every iteration, and the result is always a forward pass's. The path is at most `MAX_IK_CHAIN` (64) bones (a module scratch; a longer one writes a NaN miss and solves nothing: Phase 3's compile refuses it).
- **`solveTwoBonePole(pose, parents, mesh, upper, lower, end, twoBone)`:** the settings and results are in a `TWO_BONE` array (`TWO_BONE_FLOATS` = 14): the target, the pole and its kind (`TWO_BONE_POLE`: `NONE`, `POINT`, `DIRECTION`), `SOFT`, `MATCH` with `END_Q*`, and out `MISS`. It is `PoseMath.ts`' analytic solve: `solveTwoBone` is now split into `writeTwoBoneTurns` (the turns into the exported `twoBoneTurns`, `TWO_BONE_TURN.UPPER` / `LOWER`) and `writeTwoBoneRotations` (the writes, the end's rotation from any array), with the three leg modifiers' results unchanged. The pole twists the upper's whole turn about the line from the upper to the target, until the middle joint's side points at the pole, so the knee stays a true hinge. The soft reach is `start + soft × (1 − e^(−(d − start) / soft))` past `start = length − soft`, with `soft` = `SOFT` × the limb's length. A bone between two of the three (MPFB's twist bones) keeps its local rotation.
- **No double crosses a call** inside the module either: the damping, an angle to clamp, the tip's miss and FABRIK's total length go through `scratch` slots. The heap test caught 250 B a solve before that.
- **Tests** (`PoseIK.test.ts`, 27):
  - the limits: inside left alone, a cone, an ellipse and a zero half-angle, the twist, against a rest rotation, a hinge's projection and its wrap;
  - CCD: free links, hinges on their axis, a range, cones, past the reach, the tip, the damping;
  - FABRIK: within reach with the mesh current, past the reach in one iteration, the twist kept (no part of a bone's change along its own direction), cones, the tip turning the end, a path too long;
  - the pole solve: the same as `solveTwoBone` without a pole, with a twist bone between kept, a pole point and a pole direction, the soft reach, a matched end, past the reach;
  - **no allocation:** 20 000 solves after a 20 000-solve warm-up, `gc` exposed through `v8.setFlagsFromString` and `vm`, the heap's growth under 64 KiB (a boxed double a solve would be 320 KB). Stable over repeated runs.

  Rotations are compared by components: `angleTo`'s `acos` reads a float32 rounding as about 1e-4 rad.

### Phase 2: Joint limits — done
- The schema, the gather's checks, the defaults, the toolkit rigs' limits (`ualMannequin`, `aekashaMannequin`, `mpfbHuman`; the arm's new rig JSON), and the tests (`AnimationSchema.test.ts`, the gather's).

**As built** (2026-12-28):
- **The schema** (`AnimationSchema.ts`, the type `RigJointLimitDef` in `AnimationTypes.ts`, public on `aekasha/animation`): the rig's `limits: { [role or bone]: { swing?, twist?, hinge? } }`, degrees against the bone's rest local rotation. `swing` one half-angle (a cone) or `[about the bone's x, about its z]` (the x made square to its length), 0-180; `twist` `[min, max]`, ±180, min ≤ max (with `hinge`, the hinge's range); `hinge` `'X' | 'Y' | 'Z'`, not with `swing`. **A key is a role when it's one of `BONE_ROLES`, else a bone name** (a notify's `bone` is the other way round; role-first lets the gather name a role the rig lacks without a manifest). **An empty limit `{}` is a free joint**, which takes a default off.
- **The gather** (`AnimationAssetChecks.ts`' `getRigErrors`, which the animation editor's rig saves run too): a limit's role the rig lacks, a bone two keys name (a role's and its bone's, two roles on one bone), and with the manifest a bone the import lacks. The limits stay in the rig's data.
- **The bone's length** (the twist axis; `graph/JointLimits.ts`' `writeBoneLengthAxis`), measured from the rest pose, so it holds whichever axis a rig's bones lie along: the direction to its next role's bone (`getNextRoles`: the spine up to the neck, the lower leg to the foot through a twist bone, the hand to the middle finger, …); for a role ending a chain (the head, the toes, a finger's tip) the line from its parent continued; else the direction to its child, to its children's mean, the line from its parent, else +y. Phase 1 planned "the child's rest translation": the probe found it 30° off on UAL's `SPINE_3` (its first child is a clavicle), and MPFB's head pointing at its eyes and jaw.
- **`HUMANOID_JOINT_LIMITS`** (`graph/JointLimits.ts`, public): hinges about +X for the knees `[-10, 160]` and elbows `[-15, 155]`; swing-twist for the rest (the spine, neck, head, shoulders, upper limbs, hands, fingers, feet, toes); the twist bones twist only (`swing: 0`); the hips and root free. Made for Blender-made rigs (each bone along its +y; the probe: on all three humanoids the knees and elbows bend about local +x, positive) whose limbs are straight at rest.
- **The resolver:** `resolveRigJointLimits(rig, roles, limits, defaults?)` (each bone's limit, its key and whether it's the default: Phase 4's Skeleton tab shows it) and `createRigJointLimits(rig, roles, limits, defaults?)` → a `Float64Array` of `JOINT_LIMIT` records, a bone's index × `JOINT_LIMIT_FLOATS` (free joints kind 0), through Phase 1's `writeJointLimit`. **Phase 3's attach calls it** once per rig and role map (a key naming no bone is skipped: the gather refuses it in a JSON).
- **Measured on the clips** (`devTools/animation/jointLimitsReport.ts [--rigs …] [--threshold 2] [--all]`, about 15 s: how far the resolved limits move each bone's clip keys, and each swing-twist joint's swing and twist spread on its own axes): every swing-twist default moves at most 1.6 % of the humanoids' keys more than 2° (the hands and thighs the most). The fingers and toes are swing-twist, not hinges as first drafted: their curls are up to 25° off any one axis on both libraries. **The knees and elbows stay hinges (decided):** they move 70-100 % of the keys, a median 11-21°, up to 178°, all off their axis: the UAL clips (and MPFB's, made from them) never twist the thighs or upper arms, so the limb's twist is on the calf and forearm, which a hinge drops when CCD or FABRIK turns them. The legs and arms are two-bone, which limits nothing; p406's ragdoll start may show it (a hinge that keeps a twist about the bone's length would be a new joint kind in `PoseIK.ts`).
- **The toolkit rigs:** UAL and Ækasha take the defaults (measured on their clips). `mpfbHuman.rig.json`'s elbows `{ hinge: 'X', twist: [-60, 110] }` (its rest bends them about 47°; the defaults clamped 9-17 % of the keys, this none). **`roboticArm.rig.json`** (new; `roles: {}`): the `grip` socket at `wrist` `(0, 0.24, 0)` (the build script's `GRIP`, between the hooks; the fingers' roots are at 0.10, not the 0.1 m tip Phase 0 guessed), and by bone name: `turret` and `arm3` hinges about Y (any angle), `arm1` X `[-100, 100]`, `arm2` X `[-150, 150]`, the fingers Z (`finger_l` `[-20, 10]`, `finger_r` `[-10, 20]`), and **the wrist a swing-twist joint `{ swing: [120, 0] }`** (a ±120° pitch about x, none about z, any roll about its length): its clips pose it roll then pitch (Blender's `YXZ`), exactly swing × twist, and as a hinge it dropped `PickPlace_Loop`'s 90° claw roll on a third of the keys. Every bone's limit leaves the arm's three clips alone. A rig with a socket is written for every scene listing its import, so `animationShowcase` and `skinnedBounds` now list `roboticArm`'s rig (its empty role map reads as no rig).
- **Tests:** `AnimationSchema.test.ts` (the shapes, the output type, each refusal's message), `devTools/gather/animation.test.ts` (`getRigErrors` with and without a manifest; a gather writing a rig's limits and one failing on a role), `graph/JointLimits.test.ts` (the resolution, the length rule through a turned and scaled twist bone and a head with an eye, the records, poses clamped through `applyHingeLimit` / `applySwingTwistLimit`). The report reads 25 MB of GLBs, so it's a tool, not a test.

### Phase 3: Targets and the two modifiers
- `targets`, `setAnimationTarget`, the target slots; `TWO_BONE_IK` and `CHAIN_IK` in the compile, the runtime, the JSON schema and the gather's role count; bones by name. Tests in `PoseModifiers.test.ts` on the test humanoid and a generated chain: a moving target followed, the weight, a target set to null, an entity target, a socket on another instance.
- From Phase 2: the attach makes the instance's limit records with `createRigJointLimits` (the rig, the instance's roles, its import's rig's `limits` from the scene data: `AnimGraphSceneData.ts` has the roles' and sockets' lookups, a limits' one goes beside them), once per rig and role map. `CHAIN_IK`'s optional `tip` (a point in the end bone's frame, or a rig socket's name: the arm's `tip: 'grip'`). Check CCD on the arm with the wrist a swing-twist link (Phase 0's figures had the wrist's origin as the tip, so the wrist wasn't a link): if it converges much slower than a hinge would, record it (the shortest turn, then the swing about z dropped).

### Phase 4: Debugging
- The draw hook for every modifier type, the windows' toggles, and the Skeleton tab's limits with the sandbox's target.
- From Phase 2: the Skeleton tab shows a bone's limit from `resolveRigJointLimits` (its key and whether it's the default), edits it into the rig's draft (an empty limit frees a default) and draws it at the bone's length axis (`writeBoneLengthAxis`).

### Phase 5: The robot arm and `ikReach`
- The arm's graph, rig and grab; the example scene `src/app/examples/ikReach/` (the target moved by the pointer or the keys, an item to grab and set down, the debug draw on a key); its scene runner entry.
- From Phase 2: the arm's rig JSON is in (limits and the `grip` socket); Phase 5 adds what the grab needs to it.

### Phase 6: Hub
- The Animation page's Pose modifiers (`TWO_BONE_IK`, `CHAIN_IK`, targets, limits), the `ikReach` example page, the Key APIs, the Toolkit page (the arm's graph); the bench's figures (µs a solve) in the page's Performance.

### Phase 7: Versions, changelog, done
- The engine and toolkit minors and the app's (p400 D14), `CHANGELOG.md`, `features/animation/CLAUDE.md` and its editor's `CLAUDE.md`, `readme.md` (IK in Features), `yarn checkVersions --against main`.
- From Phase 2: the root `CLAUDE.md`'s commands list `devTools/animation/jointLimitsReport.ts`; `features/animation/CLAUDE.md` gets the rig's limits (the schema, the length rule, the defaults and the report's figures, the resolver), the toolkit's CLAUDE.md lines on the arm's rig JSON.

## Verification

- `yarn test` (the solvers', modifiers', schema and gather tests), `yarn lint`, `tsc`.
- `yarn verify:scenes --only ikReach,animationShowcase` (the showcase unchanged: no graph of it gains a modifier).
- `yarn verify:baselines` (the API baseline grows by the new names; no debug code in production).
- `yarn sbp`: the solvers are in the graph runtime's lazy chunk (`AnimGraphRuntime.js`), with nothing in the first download. Record the chunk's growth.
- `yarn hub:build`.

## Open questions

1. Modifiers without a graph (the clip player's instances): worth a `setAnimationModifiers` for props, or is a one-layer graph enough? Decided in Phase 5 from the arm's graph's size.
2. The fingers' close on the arm: an additive clip, or IK per finger (two-bone on each of `finger_l` / `finger_r`)? Phase 0 found a third option: `Reach_Grab`'s finger channels (closed 15° about z) on a layer masked to the fingers. Note that a finger is one bone below the wrist, so a two-bone solve has nothing to bend.
