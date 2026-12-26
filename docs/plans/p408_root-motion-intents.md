Status: draft | not-implemented
Category: Animation, Characters
Epic: p400_procedural-animation-ik-and-ragdoll.md
Blocked by: p401_ik-solvers-limits-and-targets.md (soft: the debug draw hook)
Related: `src/_engine/features/animation/CLAUDE.md` (Root motion and the speed match, The phase match; `RootMotion.ts`), `src/_engine/features/character/CLAUDE.md` (the brain contract, `CharacterIntent`, step time), p426_sequencer-splines-and-cutscenes.md (a cutscene's walk to a mark), p424_ai-brains-and-navigation.md (an NPC's scripted steps), p510_headless-simulation-runtime.md (the curves without three), p420_npc-simulation-tiers.md (risk 2: root motion in the simulation)

# Root Motion That Drives an Intent — Plan

## Goal

A character whose steps are the clip's. In the animation epic no clip moves a body (p380 D8): the capsule is moved by its controller and the clips are timed to it. For an NPC's exact steps (a turn on the spot to a mark, a scripted walk through a door) and a cutscene's, the simulation instead plays a clip's root curves on the step clock and asks the controller for that move. The presentation plays the same clip locked to that clock, so the feet land where the body goes (p400 D13). It's deterministic on `MAIN_THREAD` and three-free, with the headless runtime (p510) in mind.

## Scope

- **The intent source:**
  - `ROOT_MOTION` as a brain kind, or a helper an app's brain calls (`createRootMotionDriver`): Phase 1 decides;
  - a clip (an `AnimationClipRef`) started at a step, with its rate, its loop, and an end (a step count, the clip's end, a target point and facing);
  - each step it reads the root curves (`RootMotion.ts`: the ground path, the yaw) at the step's clip time and writes the move and the turn into the intent (`CharacterIntent`), as the controller's units want them (its speed and turn rate), with the error against the body's real position folded back in so the path doesn't drift;
  - step-index time only, no frame clock, and the curves read without three.
- **The presentation:** a Fact the source writes (the clip's phase, `rootMotionPhase`) drives an AnimState's phase match (p385's `match: { phase }`), so the graph plays the clip at the body's step. `getRootMotionState` reads it for an app.
- **The headless curves** (p510): the source needs the curves without a GLB parse. Either the animation manifest carries each clip's per-key root path (the asset pipeline writes it; the gather and a server read it), or a sidecar per import. Decided in Phase 0 by the size on the clip library (73 + 31 clips).
- **Uses:**
  - the toolkit graph's `scripted` AnimState (any clip by slot, phase-locked);
  - an NPC example in the showcase (a walk to a mark with a turn in place and a stop on it);
  - a hook for p426's sequencer (a cutscene's "walk to mark" a driver run).

## Non-goals

Root motion on remote actors in a networked game (p420's risk 2, p512). Motion matching.

## Phases

### Phase 0: The curves headless
- The manifest's size with per-key root paths on the clip libraries, against a sidecar; the choice recorded here.

### Phase 1: The driver
- The source, its intent writes, the drift correction, the end conditions. Tests on real Rapier (`MAIN_THREAD`): the same path on every run, the body within a tolerance of the clip's path, a turn in place ending on its facing.

### Phase 2: The presentation
- The Fact, the phase-locked AnimState in the toolkit graph, the showcase's NPC.

### Phase 3: Hub
- The Animation page's Root motion section (the speed match and this), the Characters page (a scripted brain).

### Phase 4: Versions, changelog, done

## Verification

- `yarn test`; `yarn verify:scenes --only animationShowcase` (the NPC's path in the scene runner's character paths, deterministic on `MAIN_THREAD`).

## Open questions

1. A brain kind or a helper (Phase 1).
2. The worker targets: the driver reads the body's position at the step. On `WORKER_THREAD` that's the latched snapshot, as the controller reads it, so it is as deterministic as characters there (p428).
