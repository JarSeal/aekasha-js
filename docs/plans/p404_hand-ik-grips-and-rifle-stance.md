Status: draft | not-implemented
Category: Animation, Toolkit
Epic: p400_procedural-animation-ik-and-ragdoll.md
Blocked by: p401_ik-solvers-limits-and-targets.md, p403_look-at-and-aim-ik.md
Related: `src/_engine/features/animation/CLAUDE.md` (Bone sockets; the toolkit graph's upper layers, stances and carries), `hub/pages/features/animation/guide.md` (Bones: sockets and attachments; Humanoid locomotion's A rifle of your own), the Armed character example (`src/app/examples/armedCharacter/`), `src/toolkit/animations/CREDITS.md`, `.claude/skills/blender-assets/SKILL.md` (the rifle prop)

# Hand IK, Grips and the Rifle Stance — Plan

## Goal

Hands where they hold things:

- the off hand on a two-handed weapon's grip;
- a hand on a carried item's handle;
- a hold fitted to a rig whose clips were made for another;
- the reaching hand on the holster while the legs walk;
- a hand on a wall or a ledge.

Then, gated, the toolkit's rifle stance, whose clips p386 couldn't use without IK.

## Scope

- **`HAND_IK`:** a two-bone arm (`UPPER_ARM`, `LOWER_ARM`, `HAND` by side, the elbow's pole from the pose or a target) to a `TRANSFORM` target (p401's: a socket on the held item, an entity, a world pose), the hand's rotation matched. `weight` takes the AnimStates' or a curve's, `blendTime`.
- **The grip** (the off hand on a weapon): the target is a socket on the item (the rifle's `handguard`, the pistol's two-hand grip) followed through `attachToBone`. The weight is on in the aiming and firing AnimStates and off through the draw and the holster.
- **A hold fitted per rig** (p386's figures). The MPFB human plays clips retargeted from UAL, so its hand misses its own sockets:
  - the pistol jumps 10.6 cm as the draw takes it from the holster (standing);
  - the crate is 9 cm off and the lantern 8 cm off at a pick-up's grip;
  - the UAL rigs are within 0.2 cm.

  Around each `grip` notify (from the clip's `reach` to its `grip`), `HAND_IK` takes the hand onto the socket the item is at (the holster's, the floor place's). The weight follows the clip's time (a curve in the clip set's slot: `ik: [{ from, to, peak }]`), so the hand meets the item and the item jumps by nothing. The figures are measured before and after on all three rigs.
- **The holster hand while walking** (p386): the holster follows the legs' hips and the reaching hand the upper layer, 5 cm and 7-35° apart on both rigs. `HAND_IK` to `holsterR` over the draw's reach and the holster's put-away.
- **Carried items:** the two-hand carry's hands on the crate's handles (two sockets on the crate), the one-hand carry's on the lantern's handle, so a crate of another size is held by its own handles.
- **Hands on a wall or a ledge:** a cast from the shoulder along the visual's forward and the hand's side (p402's casts, D5). Within `reach`, a hand goes flat on the wall at the hit with the palm to its normal, eased, as an option on an AnimState (a lean on a wall, a stop at a wall). The ledge is a target an app or p421's traversal sets.
- **The rifle stance** (gated). The toolkit graph has `RIFLE`'s AnimStates and eight slots (`rifleEquip`, `rifleIdle`, `rifleUnequip`, `rifleFire`, `rifleReload`, `rifleAimUp`, `rifleAimNeutral`, `rifleAimDown`) but no clips. The one CC0 source found, KayKit Character Animations 1.1, never puts the left hand on the rifle: 0.29 m from the handguard on its own rig, about 0.4 m retargeted. It also has no equip, unequip or relaxed idle.
  - A rifle prop (built by script in Blender, as the pistol is: `devTools/blender/weaponProps.py`; its origin at the grip, the barrel +z, a `handguard` socket).
  - A `rifleBack` socket on each humanoid rig.
  - The clips retargeted onto UAL (`buildUalHumanoid.py`'s path for the gap clips), with equip and unequip made by script from the pistol's draw if KayKit lacks them.
  - `humanoidRifle` clip sets per library.
  - **The gate:** with `HAND_IK` on the handguard, the left hand within 2 cm of it on all three rigs through the idle, aim, fire and reload, and a look in the showcase. Failing it, no rifle set, as p386 left it, and the reason goes on the Hub's A rifle of your own.
- **The Armed character example:** the off hand on the pistol's grip in the aim, and the rifle if the gate passes.

## Phases

### Phase 1: `HAND_IK`
- The modifier, the clip set's `ik` curves and their schema, the tests (the hand on a moving socket, the rotation, the curve's weight, the pole).

### Phase 2: Holds fitted per rig
- The draw, the holster and the carries' pick-ups on MPFB, with the hand curves in the MPFB clip sets. The figures measured before and after (cm at the grip), recorded here; `humanoidLocomotionClipSets.test.ts` checks the curves' times against the notifies.

### Phase 3: Grips, the holster hand, carried items
- The pistol's two-hand grip, `holsterR` while walking, the crate's and the lantern's handles.

### Phase 4: Hands on walls
- The casts, the option on an AnimState, and the toolkit graph's wall stop (a hand on a wall the move stops at).

### Phase 5: The rifle stance (the gate)
- The rifle prop, `rifleBack`, the clips, `humanoidRifle`, the measured gate. Its verdict is recorded here.

### Phase 6: Hub
- Bones: sockets and attachments (the hand on a socket), Humanoid locomotion (the holds, the rifle or the gate's verdict), the Armed character example's page, the Toolkit page.

### Phase 7: Versions, changelog, done

## Verification

- `yarn test` (the clip sets' tests); `yarn verify:scenes --only armedCharacter,animationShowcase`; the figures in Phase 2 and Phase 5; the clips' licences in `src/toolkit/animations/CREDITS.md`.

## Open questions

1. Is KayKit's set still the only CC0 rifle source? Search again in Phase 5 before retargeting.
2. The wall's hand: an AnimState option, or a modifier the app's Facts drive (`handOnWall`)?
