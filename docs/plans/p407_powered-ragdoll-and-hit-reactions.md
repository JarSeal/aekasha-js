Status: draft | not-implemented
Category: Animation, Characters, Physics
Epic: p400_procedural-animation-ik-and-ragdoll.md
Blocked by: p406_ragdoll.md
Related: `src/_engine/features/animation/CLAUDE.md` (the toolkit graph's `hit` layer, additive AnimStates' `turn`), `hub/pages/features/animation/guide.md` (Hits and breath), `devTools/bench/animationBench.ts`

# Powered Ragdoll and Physical Hit Reactions — Plan

## Goal

A ragdoll that follows the animation with a strength, and hits that push the bone they strike:

- motors on the ragdoll's joints drive toward the animated pose (p400 D11, `VISUAL` mode only);
- a hit lowers the strength around the struck bone and pushes it, then the strength comes back;
- a strong hit or a death lets go entirely.

p386's hits are one additive clip turned to the hit's side, so a hit from behind is the front's mirrored. A physical hit reads as coming from where it came from. This plan also measures what it costs per character, so an app knows when to use which.

## Scope

- **Powered:**
  - `setRagdollStrength(entityId, strength | { [group]: strength }, { blendTime?, world? })`, the groups `SPINE`, `HEAD`, `LEFT_ARM`, `RIGHT_ARM`, `LEFT_LEG`, `RIGHT_LEG`;
  - each joint's motors set before each step toward the last shown pose's relative rotation (the bones' locals through the joint frames), stiffness and damping scaled by the strength;
  - the pelvis held to the animated root by a soft drive (a joint to a kinematic anchor at the capsule, or forces), so a powered ragdoll at 1 stands where the character stands;
  - `RAGDOLL`'s weight at 1 shows the bodies; at strength 1 they are the animation with physics' contacts.
- **Physical hit reactions:**
  - `applyRagdollHit(entityId, { point, direction, impulse, bone?, radius?, recover? })`: the struck bone (given, or `findNearestBone`'s) gets the impulse;
  - the strength around it (its group, and the neighbours by `radius`) drops and recovers over `recover` seconds;
  - a powered `VISUAL` ragdoll is started for the hit if none runs (a partial ragdoll: the struck groups weak, the rest at 1) and stopped when the strength is back.

  The toolkit graph's `hit` layer stays the cheap path; an app chooses per character.
- **`findNearestBone(entityId, point, out, { role?, world? })`** on `aekasha/animation`: the shown pose's bone (and role) nearest a world point (the distance to each bone's segment), with no allocation.
- **The cost:** a `ragdoll` path in `devTools/bench/animationBench.ts`: N characters powered and standing, N hit at once, N lying limp, in both targets. It reports the physics step's time, the main thread's (the motors' writes and the pose read) and the bodies. The figures (the M2's) go into the Hub's Performance, with a recommendation (how many powered ragdolls a frame's budget holds).

## Phases

### Phase 1: The motors
- The motor targets per step, the strength groups, the pelvis drive. Tests on real Rapier: a powered ragdoll at 1 holds the idle within a tolerance; at 0 it falls.

### Phase 2: Hits
- `applyRagdollHit`, `findNearestBone`, the partial ragdoll, the recovery. Tests: a hit from behind moves the struck bone forward, and the strength comes back over `recover`.

### Phase 3: The bench and the figures
- The bench path and the M2's figures, recorded here and in the Hub.
- p406's open question 4: the showing ragdoll's 8-50 B a frame, measured by the bench's allocation sampling on the "N lying limp" path.

### Phase 4: The example and the showcase
- The `ragdoll` example's hits (a click shoots), the showcase's hit row (the additive hits beside the physical ones).

### Phase 5: Hub
- The Ragdolls section's powered part and hits, Hits and breath (when to use which), Performance.

### Phase 6: Versions, changelog, done
- The `p406-p407_ragdoll` branch's PR.

## Verification

- `yarn test`; `yarn verify:scenes --only ragdoll,animationShowcase` (a configuration with hits at fixed steps: the powered ragdoll is `VISUAL`, so its screenshots are compared with a tolerance; the scene runner's settings per scene); the bench in both targets.

## Open questions

1. The pelvis drive: a joint to a kinematic anchor, or forces at the step?
2. Whether a hit on a character without `ragdoll` in its asset should start one anyway (an option) or fall back to the additive hit.
