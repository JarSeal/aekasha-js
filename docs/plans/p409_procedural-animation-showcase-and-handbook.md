Status: draft | not-implemented
Category: Animation, Hub
Epic: p400_procedural-animation-ik-and-ragdoll.md
Blocked by: p401_ik-solvers-limits-and-targets.md, p402_foot-placement-and-limb-clamp.md, p403_look-at-and-aim-ik.md, p404_hand-ik-grips-and-rifle-stance.md, p405_secondary-motion-springs-and-lean.md, p406_ragdoll.md, p407_powered-ragdoll-and-hit-reactions.md, p408_root-motion-intents.md
Related: `hub/CLAUDE.md` (pages, scenes and examples, feature pages), `hub/pages/features/animation/guide.md`, `devTools/verify/CLAUDE.md` (the scene runner's configurations)

# Procedural Animation Showcase and Handbook — Plan

## Goal

The epic's closing plan, as p389 was the animation epic's: one verification scene with every part, the handbook, and the epic closed.

## Scope

- **`proceduralShowcase`** (`src/app/scenes/proceduralShowcase/`, the user's choice): a stage per part, each with the debug draw on a key and a scene runner configuration:
  - the solvers on the robot arm, the tentacle and a humanoid's arms;
  - foot placement on stairs, a slope and rubble, in both worker targets;
  - look-at and `AIM_IK` with a laser;
  - hand IK: the grips, the MPFB holds, a wall;
  - springs and the lean;
  - ragdolls: `VISUAL`, `SIMULATED`, a death, a get-up;
  - powered hits beside p386's additive ones;
  - the root motion NPC.

  It's the Animation feature page's scene (its `.hub.png`) for the procedural sections.
- **The Techniques guide** `hub/pages/techniques/procedural-animation/guide.md`:
  - when to use which solver;
  - a rig's limits;
  - setting targets from gameplay;
  - foot placement on a new character;
  - fitting a retargeted rig's holds;
  - a ragdoll body plan for a new rig;
  - the modes and their determinism;
  - the costs with the M2's figures;
  - a decision table (the additive hit or the physical one, `AIM_YAW` or `AIM_IK`, a spring or a ragdoll).
- **The feature page:** the sections each plan added, read through as one; Key APIs; Debugging; Performance's table for every modifier.
- **Closing the epic:**
  - the children `_DONE_` and then removed with the epic, as p380's were, after making the open plans that cite them self-contained (`docs/plans/CLAUDE.md`);
  - the open follow-ups moved to `p990_follow-ups-from-done-plans.md`;
  - `readme.md`'s Features;
  - the root `.claude/CLAUDE.md`'s `animation()` paragraph;
  - p420's C6 and p421's meeting points brought up to date.

## Phases

### Phase 1: The showcase
- The stages and the scene runner's configurations.

### Phase 2: The handbook
- The Techniques guide, the feature page's read-through.

### Phase 3: Closing the epic
- The `_DONE_` moves, p990, the CLAUDE.md files, `readme.md`, the versions and changelog.

## Verification

- `yarn verify:scenes --only proceduralShowcase` in its configurations and in all three targets; `yarn hub:build` (no dead links, the roadmap without warnings); `yarn verify:baselines`.
