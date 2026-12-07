Status: draft | not-implemented (refined as the other plans land)
Category: Animation, Hub
Epic: p380_animation-epic.md
Blocked by: p385_humanoid-locomotion-set.md, p386_upper-body-overlays.md (what the showcase and the guides show); p383_animation-editor-view.md (the editor the guides use)
Related: `hub/CLAUDE.md` (feature pages and `aek:covers`, Techniques pages), `hub/pages/techniques/blender-prop/guide.md` (the tutorial the rigging guide follows; its last line promises rigging and animation), `devTools/verify/CLAUDE.md` (`scenes.config.ts`)

# Animation Showcase and Handbook

The epic's closing plan: the verification scene finished, and the documentation that makes
animation easy to make, use and debug. Each earlier plan documents its own API in its Hub phase;
this one writes the handbook across them.

The user chose a verification scene and the animated gym player over new Hub example scenes and
tutorials with their own scenes (2026-12-07), so the guides point at `animationShowcase`, the gym
and the Hub's Character example, which gets the mannequin and a switch to the capsule (p385 L7).

## Goal

- **`animationShowcase` finished** (`src/app/scenes/animationShowcase/`, started by p382): a row per
  topic (the models and their clips; the locomotion graph on a scripted path; the upper-body layers
  over each locomotion; landings from heights; the robot arm, the tentacle and the chest), camera
  presets per row, its `scenes.config.ts` configurations and baselines, the Hub image.
- **The Animation feature page** complete: concepts (with the names' table), the data assets, the
  API, the debug section, the editor, performance figures (p388).
- **Techniques guides** (`hub/pages/techniques/<slug>/guide.md`, a new Animation group):
  1. Rigging and animating in Blender for Ækasha: the armature, roles, weights, the export with skins
     and animations, root motion, clips in their own GLB (from p381's notes).
  2. Importing clips: the import JSON's animation options, the manifest, retargeting a library to
     another rig (p381 Phase 3's steps).
  3. Building a locomotion graph: Facts, layers, blend spaces, Phrases, Transition tables, sync
     markers, the clip set, on the toolkit's `humanoidLocomotion`.
  4. Upper body over locomotion: masks, the mesh-space spine, aim offsets, stances.
  5. Debugging animation: the Character state window's section, the editor's sandbox, the freeze
     and step, the skeleton overlay, common failures (feet sliding, popping, a mesh outside the
     capsule) and their fixes.
- `blender-prop/guide.md`'s last line points at guide 1; `readme.md`'s features and highlights (the
  root CLAUDE.md names the animation system as a highlight candidate).

## Phases (an outline)

1. The showcase's last rows and its verify configurations.
2. The guides (five, or fewer merged where short).
3. The feature page's pass, `readme.md`, `yarn hub:build`.
4. Versions; mark the epic done (p380 and its children `_DONE_`, their follow-ups to `p990`).
