Status: draft | not-implemented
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

### Phase 0: The spike
- Run three's `CCDIKSolver` on a copy of the arm's bones (the TRS copied in and out) against a first `solveCcd`, on the same targets: the result (the end's miss, the joints' angles) and the cost per solve in Node (Vitest bench) and in the browser. Record both. The verdict is expected to be our own (p400 D1); a surprise goes back to the epic.
- Pick each rig's chain for the solvers and record them in the plan: the arm by CCD; the tentacle by FABRIK; the legs and arms by two-bone.

### Phase 1: The solvers
- `PoseIK.ts` with its tests: known poses solved within a tolerance; reach past the chain's length (straight toward the target); the pole; the limits held; the soft reach; no allocation (a test over many solves with a heap check where Vitest allows, and the bench in Phase 6).

### Phase 2: Joint limits
- The schema, the gather's checks, the defaults, the toolkit rigs' limits (`ualMannequin`, `aekashaMannequin`, `mpfbHuman`; the arm's new rig JSON), and the tests (`AnimationSchema.test.ts`, the gather's).

### Phase 3: Targets and the two modifiers
- `targets`, `setAnimationTarget`, the target slots; `TWO_BONE_IK` and `CHAIN_IK` in the compile, the runtime, the JSON schema and the gather's role count; bones by name. Tests in `PoseModifiers.test.ts` on the test humanoid and a generated chain: a moving target followed, the weight, a target set to null, an entity target, a socket on another instance.

### Phase 4: Debugging
- The draw hook for every modifier type, the windows' toggles, and the Skeleton tab's limits with the sandbox's target.

### Phase 5: The robot arm and `ikReach`
- The arm's graph, rig and grab; the example scene `src/app/examples/ikReach/` (the target moved by the pointer or the keys, an item to grab and set down, the debug draw on a key); its scene runner entry.

### Phase 6: Hub
- The Animation page's Pose modifiers (`TWO_BONE_IK`, `CHAIN_IK`, targets, limits), the `ikReach` example page, the Key APIs, the Toolkit page (the arm's graph); the bench's figures (µs a solve) in the page's Performance.

### Phase 7: Versions, changelog, done
- The engine and toolkit minors and the app's (p400 D14), `CHANGELOG.md`, `features/animation/CLAUDE.md` and its editor's `CLAUDE.md`, `readme.md` (IK in Features), `yarn checkVersions --against main`.

## Verification

- `yarn test` (the solvers', modifiers', schema and gather tests), `yarn lint`, `tsc`.
- `yarn verify:scenes --only ikReach,animationShowcase` (the showcase unchanged: no graph of it gains a modifier).
- `yarn verify:baselines` (the API baseline grows by the new names; no debug code in production).
- `yarn sbp`: the solvers are in the graph runtime's lazy chunk (`AnimGraphRuntime.js`), with nothing in the first download. Record the chunk's growth.
- `yarn hub:build`.

## Open questions

1. Modifiers without a graph (the clip player's instances): worth a `setAnimationModifiers` for props, or is a one-layer graph enough? Decided in Phase 5 from the arm's graph's size.
2. The fingers' close on the arm: an additive clip, or IK per finger (two-bone on each of `finger_l` / `finger_r`)?
