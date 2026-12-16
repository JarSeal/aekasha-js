Status: draft | not-implemented (refined when p385 lands)
Category: Animation, Performance
Epic: p380_animation-epic.md
Related: _DONE_p385_humanoid-locomotion-set.md (a real graph to measure: `humanoidLocomotion`), p420_npc-simulation-tiers.md (animation per tier; vertex animation textures for `CROWD`), `src/_engine/features/lod/CLAUDE.md` (LOD chains refuse skinned geometry; skinned meshes don't cross-fade), `devTools/bench/` (the bench tools' pattern), the `perf-auditor` agent (per-frame allocations)

# Animation LOD and Performance

What an animated character costs, and how many fit: measured at 10, 50 and 100 characters, then cut
where it matters.

## Goal

- A bench (`devTools/bench/animationStress.ts`, like `instanceStress`): N animated characters on
  their locomotion graph (scripted brains), both worker targets, CPU ms per frame split into the
  fact source, the graph, sampling, modifiers, the bone write, `updateMatrixWorld` and
  `skeleton.update`; GPU ms; at 10, 50 and 100 (and 200 for the low-poly mannequin).
- **Update rates by significance:** full rate near and on screen, half and quarter rate further,
  off-screen a minimal rate (the root offset and the events only), with the in-between frames
  interpolated or held; the thresholds per graph or global.
- **Bone LOD:** far away, fingers and twist bones stop evaluating (masked out by role, held at the
  rest pose).
- **A masked layer samples its whole clip** (p386 Phase 5's measure): `accumulateClip` decodes every
  bound track whatever the layer's mask, and the toolkit graph's `breath` and `hit` (the mask
  `torso`) need 5 bones of the UAL rig's 65, and 69 of the MPFB rig's 164 (the face's among them, which
  every retargeted clip has tracks for). On the MPFB rig a hit costs 31 µs a character a frame and a
  breath 21 (a production bundle in Node). Sampling only the bones a mask weighs (a
  bone list per layer, at the compile or the attach; a `MESH` layer's parents too) should take much
  of it, the pistol's and the carries' upper layers' as well.
- **Skinned mesh LOD:** levels made in Blender on the same skeleton (the LOD chain generator refuses
  skinned geometry, so it's authored), swapped by the LOD feature without a cross-fade.
- **If `updateMatrixWorld` dominates:** a skeleton update writing `boneMatrices` straight from the
  pose buffers in model space (p380 risk 6).
- **The hand-off to p420's tiers:** the `REDUCED` tier's simpler graph and lower rate, and the
  `CROWD` tier's vertex animation textures (baking a clip into a texture, an instanced material
  reading it): p420 builds it; this plan records the bake's input from the evaluator.

## Phases (an outline)

1. The bench and its first figures (the cost table into this plan).
2. Update rates and the off-screen rule, re-measured.
3. Bone LOD and skinned mesh levels.
4. The skeleton update, only if Phase 1 shows it's worth it.
5. Hub (the feature page's performance section with the figures) and versions.

## Open questions

1. The device to measure on besides the M2 and the RX 7900 XT (a mid-range laptop GPU; the
   device capability levels could pick the rates).
2. Whether evaluation moves to a worker for large crowds (the evaluator is three-free, p380 D1): the
   pose buffers back through a shared buffer, as physics' transforms come back.
