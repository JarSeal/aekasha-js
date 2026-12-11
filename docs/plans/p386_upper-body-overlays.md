Status: draft | not-implemented (refined when p385 lands)
Category: Animation, Characters
Epic: p380_animation-epic.md
Blocked by: p385_humanoid-locomotion-set.md (the graph it adds layers to; one branch)
Related: _DONE_p384_animation-graph.md (Body layers, Bone masks, Clip sets, additive layers), _DONE_p381_animation-test-assets-and-rig-standard.md (the library's gun, carry and interact clips), the IK epic prompt (p400) in `docs/templates/todo-plan-prompts.txt` (aim IK and hand IK on weapons)

# Upper-Body Overlays

The upper body doing one thing while the legs do another, with no clip made for each pair: an aim
over a walk, a carry over a crouch, a hit over a run. Layers over p385's locomotion through weighted
masks with a mesh-space spine (p380's Research), and Clip sets swapped per stance.

## Goal

- An upper-body layer in `humanoidLocomotion` (or a graph that includes it) with its machine:
  relaxed, aiming, firing, reloading, equipping, carrying, interacting, throwing, emoting.
- Clip sets per stance: `unarmed`, `pistol` (one hand), `rifle` (two hands), `carry` (one and two
  hands); the app switches with a Fact (`stance`) and `setAnimationClipSet`.
- Aim offsets: an additive grid of poses over yaw and pitch, from Facts the app sets (`aimYaw`,
  `aimPitch`), so the aim follows a target while the legs walk.
- Additive layers: directional hit reactions (a trigger Fact with a direction), breathing, leans.
- One-shot actions (interact, throw, emote) as a request API (`requestAnimationAction(entity, name)`)
  with an end event, presentation side.

## Phases (an outline)

1. The upper-body layer and the mesh-space spine blend, checked with the library's gun idle over
   every locomotion row of `animationShowcase`.
2. Clip sets per stance and the stance Fact; equip and unequip transitions.
3. Aim offsets (a 2D additive blend space) and the aim Facts; how far the spine and the head take
   the aim before the legs turn (orientation warping, p385 L1).
4. Fire, reload, carry, interact, throw, emotes; the action request API and its events.
5. Additive hit reactions and breathing.
6. Hub: the feature page's layers section, a walkthrough of "a rifle over the locomotion".
7. Versions (shares p385's changelog entry and PR).

## Open questions

1. Which weapon clips the library has (p381 Phase 0's table), and which the gap clips must add.
2. Whether a weapon's own model attaches to a hand bone here (a bone socket: an entity following a
   bone at the `ANIMATION` order's end) or in the IK epic with hand IK.
3. Whether one-shot actions block locomotion's start (a presentation lock the controller can't see)
   or never: the epic's rule is that animation never holds up the simulation, so a game that wants
   a lock puts it in its brain.
