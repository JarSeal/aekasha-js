Status: implemented (Phases 1-7)
Category: Animation, Characters
Epic: p380_animation-epic.md
Related: _DONE_p385_humanoid-locomotion-set.md (the graph it adds layers to; one branch), _DONE_p384_animation-graph.md (Body layers, Bone masks, Clip sets, additive layers), _DONE_p381_animation-test-assets-and-rig-standard.md (the library's gun, carry and interact clips), the IK epic prompt (p400) in `docs/templates/todo-plan-prompts.txt` (aim IK and hand IK on weapons)

# Upper-Body Overlays

The upper body doing one thing while the legs do another, with no clip made for each pair: an aim
over a walk, a carry over a crouch, a hit over a run. Layers over p385's locomotion through weighted
masks with a mesh-space spine (p380's Research), and Clip sets swapped per stance.

## Goal

- An upper-body layer in `humanoidLocomotion` with its machine: relaxed, aiming, firing,
  reloading, equipping, carrying, interacting, throwing, emoting (U1: in the graph itself).
- Clip sets per stance: `unarmed`, `pistol` (one hand), `rifle` (two hands), `carry` (one and two
  hands); the app switches with a Fact (`stance`) and `setAnimationClipSet`.
- Aim offsets: an additive grid of poses over yaw and pitch, from Facts the app sets (`aimYaw`,
  `aimPitch`), so the aim follows a target while the legs walk (U13, U14: the library's pitch
  poses on an additive layer, the yaw a pose modifier).
- Additive layers: directional hit reactions (a trigger Fact with a direction), breathing (the
  leans went to p990: U33).
- One-shot actions (interact, throw, emote) as a request API (`requestAnimationAction(entity, name)`)
  with an end event, presentation side.

## Grounding (2026-12-15, after p385's Phase 7)

What the engine and the toolkit graph have, read from the code
(`src/_engine/features/animation/CLAUDE.md`'s The animation graph,
`graph/AnimGraphTypes.ts`, `graph/AnimGraphRuntime.ts`, `graph/AnimGraphCompile.ts`):

- **Layers and masks are p384's, done.** `AnimLayerDef`: `mask` (a name in the graph's `masks`),
  `blend` (`OVERRIDE` / `ADDITIVE`), `space` (`LOCAL` / `MESH`), `weight` (a number, a numeric or
  `BOOL` Fact's or Var's name, or an expression), an additive layer's `reference` (`REST` or
  `{ slot, time }`), `entry`, `states`, `transitions`. A mask's entries by `role` or `bone`, a
  later one overriding an earlier one's subtree, `children: false` for one bone: p380's spine 0.3 /
  0.6 / 1.0 is three entries. `PoseLayers.ts` has all four combines; `OVERRIDE` `MESH` nlerps the
  rotations in the root's space and takes them back into the result's parent, so a masked spine
  keeps its clip's direction whatever the base's hips do. Each layer inertializes on its own (an
  upper-body switch doesn't drag the legs).
- **A layer at weight 0** advances and runs its rows every frame but isn't sampled or combined
  (`evaluate`: `getLayerWeight(…) > 0`), and drops its switches' history. **Its weight isn't
  eased:** `getLayerWeight` reads the value as it is this frame, so a `BOOL` or a stance switching
  pops the whole upper body in one frame. The impact layer's fade is an expression over a `TIMER`
  (`clamp((1.3 - sinceLand) * 4, 0, 1)`), which works for a one-shot but not for a layer that comes
  and goes on a Fact.
- **Value expressions** (a layer's weight, an AnimState's `speed`, a modifier's `weight` and
  `direction`) read Facts, Vars and `yawDrift`, not another layer's AnimState. **A blend space's
  axes take a Fact's or Var's name only** (`numericSlot`, not `numericValue`), so an aim axis
  `aimYaw - yawDrift` (the aim against the visual, which lags the body by up to the graph's
  `drift.maxYaw`, 160° in the toolkit graph) doesn't compile today.
- **An additive layer has one reference pose** (the rest, or one slot at one time). The impact
  layer's is `jumpLand` at 1.25 s. Hit clips "additive by difference" (each against its own first
  frame) would need one per AnimState. **Corrected in Phase 5's planning:** the hit clips start in
  the struck pose and end on the idle, so each is additive against its own **last** frame (U26).
- **Clip sets:** an instance's sets by name in priority order, `setAnimationClipSet(entityId,
  name, set | null, { blend })` swaps the changed positions' playbacks in place (phases kept) and
  inertializes the layers that play them. **The attach refuses a slot no set fills**, so the base
  set has to fill every upper-body slot of the graph, unarmed included.
- **Events:** `animation.clipEvent` (`LOOP`, `END` per clip; a graph's playbacks tell them too) and
  `animation.notify`. Nothing names an action, its start, its end or its being cut.
- **Bones:** `getBoneIndex` and `getBoneWorldMatrix` (on the entry; the Hub's Animation page's
  Bones: sockets and attachments shows a sword's matrix copied from a hand in `APP_RENDER_SYNC`).
  No socket component or system: each app copies the matrix itself.
- **The toolkit graph** (`humanoidLocomotion.animGraph.json`, 48 kB, written by hand; its clip
  sets written by `devTools/animation/buildHumanoidLocomotion.ts` from one table; its test
  `devTools/animation/humanoidLocomotionGraph.test.ts`, which reads the impact layer as
  `layers[1]`): no `masks`, two layers, `base` (28 AnimStates) and `impact` (`ADDITIVE`, `rest` /
  `dip`). Its Vars `sinceLand` (TIMER) and `airborne` (BOOL, set by six base AnimStates'
  `onEnter`). Its modifiers (`STRIDE_WARP`, `ORIENTATION_WARP`, `FOOT_LOCK`, `FOOT_IK`) run after
  the layers' combine: `ORIENTATION_WARP` turns the hips toward the move and the spine back so the
  last spine bone keeps its rotation in the root's space, so an upper layer in `MESH` keeps its
  chest's direction through it.
- **The clips** (p381 Phase 0's table; both libraries, `ualHumanoid` and the MPFB human's
  retargeted `mpfbHumanClips`, hold the same 73): `Pistol_Idle_Loop` (50 f), `Pistol_Aim_Up` /
  `_Neutral` / `_Down` (5 f poses: **pitch only**), `Pistol_Shoot` (19 f), `Pistol_Reload` (50 f),
  `Walk_Carry_Loop` (two hands, walking), `Idle_Lantern_Loop` (one hand), `Interact`,
  `PickUp_Kneeling`, `PickUp_Table`, `Chest_Open`, `OverhandThrow`, `Hit_Chest`, `Hit_Head`,
  `Hit_Shoulder_L` / `_R`, `Hit_Stomach` (full body), `Yes`, `Idle_No_Loop`, `Dance_Loop`. The
  packs' .blends (`ualHumanoid/source/raw/`) have more that aren't kept (`Drink`, `Consume`,
  `Celebration`, `Surprise`, `Crying`, `Idle_Torch_Loop`, the sword, bow and spell sets).
  **Missing:** any rifle clip, pistol equip and unequip, aim yaw, a carry idle (two hands), a
  one-hand carry while walking.
- **Where it's checked:** `animationShowcase`'s locomotion row (two JSON characters on the
  toolkit graph, `aekashaMannequin` and `mpfbHuman`, driven by `animationShowcaseLocomotionLegs.ts`'
  script on the step clock, idle for 3 s so the scene runner's probe at 120 steps sees them
  standing; scene runner variant `locomotion`); the bench's `graph` path already plays
  `Pistol_Idle_Loop` on a layer masked from `spine_01`.

## Decisions

- **U1. One graph.** The upper-body layers go into `humanoidLocomotion` itself; the engine has no
  graph include, and a second graph would be a copy of 48 kB of JSON that drifts. Without a stance
  they're at weight 0, so they're never sampled: the gym's player, the Character example's
  mannequin and the showcase's row keep their pose, their cost (a layer's rows at 0 are a few
  condition programs) and their baselines.
- **U2. The layers' order:** `base`, `upper` (`OVERRIDE`, `MESH`, the mask `upperBody`:
  `SPINE_1` 0.3, `SPINE_2` 0.6, `SPINE_3` 1, each over everything under it, a later entry
  overriding: the MPFB rig's unmapped `spine03`, between its `SPINE_1` and `SPINE_2`, takes 0.3),
  then the additive
  ones (`impact`, Phase 3's `aim`, Phase 5's hits and breath). The impact goes after `upper` so a
  landing's dip shows in the torso while armed; the graph's test finds it by name, not
  `layers[1]`. **Changed in Phase 3 section 3:** the impact goes under the upper layers (`base`,
  `impact`, `upper`, `upperOneHand`, `aim`): on top, its dip (additive in `LOCAL`, the arms
  included) turned a held pistol 25° off its aim for 0.3 s; under, a stance's chest and arms keep
  their pose in the model's space and the legs and lower spine take the landing.
- **U3. A layer's weight is eased** (engine minor). `AnimLayerDef.weightBlendTime` (seconds,
  default 0: as today): the applied weight moves toward the weight's value linearly at
  1 / `weightBlendTime` a second, linear as a crossfade is, so it reaches 0 and stops being sampled.
  A settle puts it at its value at once. In the JSON schema, the compile, the Animation section's
  layer rows. The impact layer keeps its expression.
- **U4. The full-body gate is a Var.** `fullBody` (BOOL) is written by the base AnimStates'
  `onEnter` (true in the rolls, hard landings, slides, tumbles and get-ups; false in the rest, so
  every base AnimState and Phrase writes it, as `airborne` is written), and the upper layer's
  weight is `stance != 'UNARMED' && !fullBody`, eased by U3. A full-body clip plays whole; the
  aim comes back as it ends.
- **U5. The stance is an `ENUM` Fact and a clip set** (the Goal's): `stance` (`UNARMED`,
  `PISTOL`, `RIFLE`, `CARRY`; all four named in Phase 1 so later phases don't rename) picks the
  upper layer's machine's rows; the clips are the stance's set, put on with
  `setAnimationClipSet(entityId, 'stance', set, { blend })`. The base sets
  (`humanoidLocomotion.clipSet.json`, `humanoidLocomotionMpfb.clipSet.json`) fill the upper slots
  with the idle (never sampled unarmed; the attach needs a clip in each), and each stance has a set
  per library, written by `buildHumanoidLocomotion.ts` from its table (`humanoidPistol` /
  `humanoidPistolMpfb`, …). Whether the toolkit adds a call doing both (the Fact and the set) is
  Phase 2's: it doesn't, since U10 names the slots by stance and puts each set on once.
- **U6. Actions never hold up the body** (open question 3; the epic's rule that animation never
  holds up the simulation, p380 C6). An action plays on the upper layer (or full body, by U4's
  gate) over whatever the legs do; a game that wants the character still while it opens a chest
  stops its intent in its brain, on the action's start event.
- **U7. Phase 1's check is the showcase's row, armed every second loop.** Each copy gets its
  library's pistol set once (unseen while unarmed: the layer is at 0), and the row sets `stance`
  to `PISTOL` on the script's second loop and back on its third, the label showing the stance, so
  every leg is seen both ways. A scene runner variant
  `locomotionArmed` (a URL parameter the showcase reads, armed from the start) records the gun idle
  over the idle at the probe; the existing variants' baselines don't change.
- **U8. The rifle from KayKit, behind a gate** (open question 1: look for a CC0 source). The
  search (2026-12-15) found one candidate: Kay Lousberg's KayKit Character Animations 1.1
  (itch.io `kaylousberg.itch.io/kaykit-character-animations`, the "Free 1.1" download, CC0, 150+
  humanoid clips on its `Rig_Medium`, its ranged category "shooting, aiming, reloading for
  one-handed, two-handed weapons"; the page names no clips, so an equip isn't confirmed).
  Quaternius' UAL 1 and 2 (the library's packs) have no rifle; his Animated Guns pack animates
  the guns alone; KinemIQ's 35 CC0 clips have none; haroldguidry's Shooter Animations has the set
  but is paid and not CC0. KayKit's rig is stylized (short arms, a large head), and nothing puts
  the off hand on the rifle before p400's hand IK, so a two-hand grip retargeted onto the UAL
  skeleton may miss the rifle. Section 5 is the gate: the download (by the user, through
  itch.io's name-your-own-price page, into the gitignored
  `src/toolkit/animations/kaykitRanged/source/raw/`), its two-hand ranged clips retargeted onto
  the UAL skeleton and checked on both rigs holding the rifle prop. **Pass:**
  `ualHumanoid_rifleClips` beside the library (and the MPFB human's by its retarget), the `rifle`
  stance's sets, the rifle prop, a row in `animations/CREDITS.md`, and the clips KayKit lacks
  (an equip and an unequip at least) scripted as U9's. **Fail:** the toolkit ships unarmed,
  pistol and the carries; `RIFLE`'s slots stay the base set's idle (U10 makes that the
  default), documented for an app to fill, the Hub's walkthrough a pistol, and the plan records
  why. **Section 5's verdict: fail** (its As built): KayKit's two-hand clips never put the left
  hand on the rifle, on its own rig or retarget.
- **U9. The upper-body gaps by script, test quality** (open question 1's smaller gaps: as p381's
  gap clips, `gapClips.py` into `ualHumanoid_gapClips`, the MPFB human's by `buildMpfbHuman.py`'s
  retarget): `Pistol_Draw` (from the idle's arms, the right hand to a holster at the right hip,
  then up into `Pistol_Idle_Loop`'s first frame), `Pistol_Holster` (its reverse), and
  `Idle_Carry_Loop` (a two-hand carry idle: `Walk_Carry_Loop`'s arms and chest held, the walk's
  bob taken out, a breath). The draw's and the holster's clip sets give each a notify `grip` at
  the frame the hand takes or leaves the pistol (U11's socket switches on it). **The one-hand
  carry walk isn't a clip** (a change from the answer): an overlay's free arm is the overlay
  clip's, and a walk clip's swing on it would run out of step with the legs at any other gait
  (sync groups don't reach across layers). The one-hand carry instead leaves the free arm to the
  base: a second mask `upperOneHand` (`upperBody`'s entries, then `LEFT_SHOULDER` at 0 over the
  left arm's subtree) on a layer of its own, `upperOneHand`, playing `Idle_Lantern_Loop`'s right
  arm and spine while the left arm swings with whatever the legs do. Its stance is a fifth
  `stance` name, `CARRY_ONE_HAND`, added after the four (no rename; `CARRY` is two hands).
- **U10. A stance's slots are its own, and its set goes on beside the others** (refines U5). The
  slots are named by stance (`pistolIdle`, `pistolEquip`, `pistolUnequip`, `carryIdle`,
  `carryOneHandIdle`, `rifleIdle`, …; Phase 1's `upperIdle` becomes `pistolIdle`), the base sets
  fill each with `Idle_Loop`, and a stance's set goes on under the stance's own name
  (`setAnimationClipSet(entityId, 'pistol', set)`) once, when the character gets the item, not at
  each switch. So a switch from one stance to another (the holster, then the draw) is the graph's
  rows alone: no set swapped by the app at the right moment (a swap mid-holster would change the
  clip under the playing AnimState), and U5's toolkit call doing both isn't needed: the app sets
  the Fact. A character without a stance's set plays the idle there (U8's fallback). The upper
  layer's weight becomes a Var, `upperOn` (BOOL, true in every stance AnimState, false in
  `holstered`), so `upperOn && !fullBody`: the holster plays out at weight 1 after the Fact says
  `UNARMED`, then `holstered` eases the layer out from the idle's arms the holster ends in. The
  machine: `holstered` (the entry, slot `unarmedIdle`), per stance `<s>Equip` (`ONCE`) →
  `<s>Idle` → `<s>Unequip` (`ONCE`) → `holstered`, each into the next at its end or when `stance`
  isn't the AnimState's; a stance without equip clips (the carries) goes `holstered` ↔
  `<s>Idle`, its fade the layer's ease. `upperOneHand`'s machine is the same for
  `CARRY_ONE_HAND` alone, its weight Var `oneHandOn`.
- **U11. Bone sockets in the engine** (open question 2: here, not in p400; engine minor, on
  `aekasha/animation`). `attachToBone(entityId, { instance, socket? | bone?, offset?, world? })`
  → boolean and `detachFromBone(entityId, world?)`: the kernel's `BONE_SOCKET` component
  (runtime-only, its data type the feature's, as `ANIMATION`), and the feature's system at a new
  `APP_RENDER_SYNC_ORDER.BONE_SOCKETS` (-0.45: after `ANIMATION`, before `POSE_CONSUMERS`, so a
  camera rig framing the weapon sees it placed), writing the attached entity's Object3D (the
  bone's `getBoneWorldMatrix` × the offset, taken into the Object3D's parent's space), not its
  `TRANSFORM`: a socket is presentation (the animation clock), and an entity with a physics body
  is refused. **A rig's sockets:** a `*.rig.json` names them (`sockets: { [name]: { role | bone,
  position?, rotation? } }`, metres and degrees as a scene JSON's transforms), so one pistol
  attaches to `weaponR` on any rig, each rig's offset its own; read from the instance's rig as its
  roles are (`AnimGraphSceneData.ts`), and the gather lists the rig of each import a scene lists
  when the rig has sockets. An instance's delete removes its attachments' sockets (the entities
  stay where they were). Debug: the skeleton overlay draws a shown instance's sockets, the
  Animation section lists its attachments. Not here: a character asset's attachments in JSON,
  hand IK (p400).
- **U12. The props by script** (`devTools/blender/weaponProps.py`, as `treasureChest.py`):
  `models/props/pistol/` (low poly, its origin at the grip where the hand closes, a `muzzle` node
  for Phase 4's fire), and after U8's gate `models/props/rifle/`, each its GLB and import JSON,
  our own (CC0). The rigs' sockets: `weaponR` (the right hand's grip), `holsterR` (the right hip),
  `carryFront` (on `SPINE_3`, in front of the chest), `carryR` (the right hand: `Idle_Lantern_Loop`
  holds its lantern in the right, section 2 found; U12 said `handL`), and after the gate
  `rifleBack`. The carries' items are the showcase's own code meshes (a crate, a lantern-sized
  box).
- **U13. Aim yaw is a pose modifier, `AIM_YAW`** (open question 4; engine minor). A yaw grid of
  made clips would be the library's three pitch poses with the spine turned by script
  (`gapClips.py` has no other source for a yaw): six more clips a library and the MPFB human's
  retarget of them, a grid that ends at its outer poses and nlerps between its steps, and the
  visual's drift taken out on a blend axis. The modifier turns the same spine on any rig with the
  spine's roles, in any stance (an app's rifle too), by any angle up to its largest, against the
  visual itself. `{ type: 'AIM_YAW', yaw, weight?, layer?, maxAngle? }`: `yaw` a value (a numeric
  Fact's or Var's name or an expression: the aim against the body's facing, radians, positive
  left) less the drift's yaw (the visual against the body, as `ORIENTATION_WARP` takes it out),
  wrapped, clamped to `maxAngle` (degrees, default 90), × the weight × the applied weight of its
  `layer` (default the base; the toolkit's names its `aim` layer, so the yaw eases in and out with
  the pitch by U3's ease, with no ease of its own). Its roles: `SPINE_1`, and `SPINE_2`, `SPINE_3`
  when mapped, each turned about the root's up by an even share of the angle in the root's space,
  so the last spine bone, and the arms, the neck and the head under it, turn by the whole angle and
  the hips and legs not at all. It runs on the combined pose, so the additive pitch under it turns
  with it (a pitch stays a pitch). It doesn't add to the `ORIENTATION_WARP`s' applied yaw (the
  hips' turn, which a `STRIDE_WARP` reads). Not here: a look-at, the head and the eyes apart from
  the chest, the off hand on a weapon, a target in the world (p400's aim and look-at IK, on the
  same list after it).
- **U14. The pitch from the library's poses, on an additive `aim` layer.** `Pistol_Aim_Up` /
  `_Neutral` / `_Down` (2-key poses, in both libraries) in the pistol sets' slots `pistolAimUp`,
  `pistolAimNeutral`, `pistolAimDown`; the base sets fill them with `Idle_Loop` (U10: nothing
  added). The layer `aim`, after `impact` (U2's order): `ADDITIVE`, `MESH`, the mask `upperBody`,
  its reference `{ slot: 'pistolAimNeutral', time: 0 }`, its weight `aimOn && !fullBody` eased
  over 0.25 s. `aimOn` (BOOL) is a Var every `upper` AnimState writes: true in `pistolIdle` and
  `rifleIdle`, false in the rest, so the draw and the holster go from and to the neutral and the
  aim eases in once the draw ends. Its AnimStates: `off` (the entry: `pistolAimNeutral` at speed 0,
  its reference, so it adds nothing) and `pistolAim` (a 1D blend over `aimPitch` of the three
  poses, each at its measured pitch: the idle's barrel's pitch plus the pose's against the
  neutral's, section 2), `off` ↔ `pistolAim` on `stance == 'PISTOL'`. So an app's rifle gets the
  yaw (`rifleIdle` turns the layer on, in `off`) and not the pitch: an additive layer has one
  reference (the Grounding), and Phase 5's reference per AnimState lets a `rifleAim` join the
  layer over the rifle set's own neutral. The Facts `aimYaw` and `aimPitch` (`NUMBER`, radians,
  positive left and up, against the body's facing, default 0) are the app's; the character source
  doesn't fill them (U16 makes them from a point). The toolkit's `AIM_YAW` goes after its
  `ORIENTATION_WARP`, `layer: 'aim'`, its yaw `aimYaw` (less the idle barrel's yaw if section 2
  finds it over 1°). **The blend axes take expressions too** (the Grounding's gap: the compile's
  three `numericSlot`s for an axis become `numericValue`). The toolkit graph doesn't need it (its
  yaw is the modifier's, its pitch has no drift), but an app's rifle with an authored grid of yaw
  and pitch poses does (`aimYaw - yawDrift` on its axis), and every other numeric value of a graph
  takes one already.
- **U15. The legs turn with the body, never with the aim.** The aim is presentation: the graph
  never turns the body or the visual toward it (U6; p380 C6). An app keeps its body's facing
  within `maxAngle` of the aim (a shooter faces its aim and strafes), and p385's drift does the
  rest. In `idle` (`HOLD`) the visual stays while the body turns and the spine takes the angle up
  (the aim less the drift); past 60° of drift a turn in place brings the legs round, and the
  spine's share falls as the drift closes, so the gun stays on the target through the turn.
  Moving, `ORIENTATION_WARP` turns the hips to the move with the chest kept on the facing, and
  `AIM_YAW` turns the chest on to the aim. Past `maxAngle` the aim stops following until the body
  turns. How far the spine and the head take the aim before the legs turn is `maxAngle`, tuned in
  section 3.
- **U16. `getAimAngles`: the Facts from a point** (engine, on `aekasha/animation`,
  `AnimGraphApi.ts` beside `getAnimYawDrift`). `getAimAngles(entityId, target, out, { from?,
  world? })` → boolean writes `out.yaw` and `out.pitch` from a bone of the last shown pose to a
  world point. `from` is a role (default `SPINE_3`, through the graph's roles, else the import's
  rig's) or a bone name. The angles are taken in the visual's frame (the skin frame's world matrix:
  the rig's +z forward and +y up, with the mount, the drift and the tilt in it), and the drift's
  yaw is added back, so the yaw is against the body's facing as `aimYaw` is read and `AIM_YAW`
  takes the drift out again: exact, whatever the mount. A frame behind (the last pose); no
  allocation (the caller's `out`); false, `out` untouched, for a non-instance or a bone not found;
  without a graph the drift is 0. The showcase uses it and the Hub's walkthrough shows it
  (Phase 6). The chest isn't the gun: the right hand's line runs parallel to the chest's, about
  0.25 m beside it, which section 3 measures as the barrel's miss at the target.
- **U17. An action is an AnimState named by it, requested through its trigger** (Phase 4; engine
  minor). `AnimStateDef.action?: string`: the name of a `TRIGGER` Fact of the graph (else a compile
  error), so the rows that enter it read it as any Fact and say when it can play (the stance,
  standing, not mid-shot). Several AnimStates may name one action (`pistolFire`, `rifleFire`:
  `fire`). An action played on two layers at once (U23's pick-ups) is named on one of them, so it
  starts and ends once. A Phrase can't be one (a compile error: its parts' start and end aren't
  one AnimState's; later if a looping emote with an intro wants it). Rejected: a graph-level
  `actions` table that forces a layer into an AnimState past its rows: a request would then ignore
  the graph's own rules, which the rows already state, and every action would need its way back
  written twice.
- **U18. `requestAnimationAction(entityId, name, { wait?, world? })` → boolean** (on
  `aekasha/animation`, `AnimGraphApi.ts`). The instance's next evaluation sets the action's trigger
  before its expressions and rows, and so does each one after while the request waits: until an
  AnimState naming the action becomes a layer's current one (the request taken), or `wait` seconds
  of the instance's animation clock pass (default 0: that one evaluation; paused or hidden, the
  wait waits), when it's told `REFUSED` (U19). A request of an action already waiting replaces its
  wait. Refused (false, warned once per entity and name): not an instance, no graph (an attach
  still loading included), a name no AnimState names. `setAnimationFact(entityId, name, true)` stays
  a plain trigger (taken or not, nothing told). `wait` is the input buffer a game wants (a shot
  asked for during the draw's last frames, a throw asked for with the holster still playing) without
  the app trying every frame. No `getAnimAction`: `getAnimState` per layer answers what plays.
- **U19. The channel `animation.action`** (`AnimationActionEvent` on `aekasha/animation`: `type`
  (`START`, `END`, `CUT`, `REFUSED`), `entityId`, `action`, `layer` and `state` (the AnimState's
  and its layer's names; empty for `REFUSED`)). `START` when an AnimState naming an action becomes a
  layer's current one (a row, a settle's rows, the debugger's force); `END` when it stops being the
  current one at or past its end (phase ≥ 1: a `ONCE` clip played out, its row out at `exitPhase`
  1); `CUT` when before (a looping action, U22's dance, only ever ends so), or when it's entered
  again (a shot during a shot: `CUT` then `START`, same frame), or a settle restarts its layer. So
  every `START` gets one `END` or `CUT` while the instance and its graph live (`clearAnimationGraph`,
  a new graph or the instance's delete tell nothing more: documented). Told right after the frame's
  notifies (a `release` notify on an action's last frame comes before its `END`), at
  `APP_RENDER_SYNC` `ANIMATION`; queued only while the channel is heard, the requests resolved
  either way (E7). No `onAnimationAction` wrapper: `onEvent` on the channel (`entityId` for one
  character), as p379 E8 leaves the older wrappers' future open. The debug description `START fire
  (upper · pistolFire)`, its place the instance's root. U6 stands: an action never holds the body;
  a game that wants its character still holds its intent from `START` to `END` or `CUT`.
- **U20. The clips** (the library's, measured 2026-12-16 on the UAL mannequin by
  `.cache/runs/actionClips.ts` and `actionHands.ts`, scratch; none has root motion):

  | Action | Clip | What moves | Where it plays |
  |---|---|---|---|
  | `fire` | `Pistol_Shoot` (0.63 s) | from and back to the pistol idle's first frame (1°); the barrel kicks 15° up by frame 3, back by 13; the left hand stays on | `upper` (U24) |
  | `reload` | `Pistol_Reload` (1.67 s) | from and back to the idle; the barrel tips 53° up and 23° in, the left hand leaves (to 74 cm) and is back at the grip about frame 26 | `upper` |
  | `interact` | `Interact` (2.0 s) | the left hand to chest height 60 cm ahead; the right hand within 3 cm, the legs still | `gesture` (U21) |
  | `take` | `PickUp_Table` (0.83 s) | the left hand 56 cm ahead at hip height, then across the body; the right hand 20 cm back (lost on the mask) | `gesture` |
  | `yes` | `Yes` (2.5 s) | the left hand raised 60 cm ahead, a nod | `gesture` |
  | `no` | `Idle_No_Loop` once (2.5 s) | a head shake | `gesture` |
  | `interactLow` | `Chest_Open` (1.37 s) | a bow to knee height: the head 48 cm forward, the hips 6 cm down, the left hand | base (U22) |
  | `throw` | `OverhandThrow` (1.33 s) | a lunge: the feet 21 cm, the hips 25 cm down, the hand at 21 m/s | base |
  | `dance` | `Dance_Loop` (1.0 s loop) | the legs | base, looping |
  | `pickUpCarryOneHand` | `PickUp_Kneeling` (1.93 s) | kneels (the hips to 0.41 m), the right hand to the floor 0.5 m ahead at frame 24 | base + `upperOneHand` (U23) |

  Every clip but the shot and the reload starts and ends on `Idle_Loop`'s first frame (0°). **By
  script, test quality** (`gapClips.py`, as U9's): `PutDown_Kneeling` (`PickUp_Kneeling` backwards,
  frame by frame: no AnimState plays a `ONCE` clip in reverse, its phase starting at `startPhase`),
  `PickUp_Carry` (two hands: `PickUp_Kneeling`'s legs, hips and spine; both hands on IK to the
  crate's sides, the crate on the floor where the rig's `carryFront` puts it at the grip frame, then
  carried by `carryFront` up with the chest; the arms ending in `Idle_Carry_Loop`'s first frame) and
  `PutDown_Carry` (its reverse), so `pickUpCarry`'s and `putDownCarry`'s clips. As Phase 2's draw:
  retuning `carryFront` means making them again. The notifies (each clip set's, section 2 reads
  the frames): `shot` (the kick, frame 1), `magIn` (the left hand back on the grip), `reach`
  (interact's hand furthest), `take`, `lid` (interactLow's hand lowest), `release` (the throw's and
  the put-downs'), `grip` (the pick-ups'). **Changed in section 2** (its As built): the carry's
  crate can't lie on the floor where `carryFront` is at a kneel, nor the lantern where `carryR`
  is, so both carries' ways in and out are made (`PickUp_Carry`, `PutDown_Carry`,
  `PickUp_Lantern`, `PutDown_Lantern`), the item on the floor ahead, the hands on IK to it, and
  the crate rides the right hand by a new socket `carryFrontR`; `PutDown_Kneeling` isn't made.
- **U21. A `gesture` layer for the left hand and the head.** `interact`, `take`, `yes` and `no`
  move the left arm and the head alone (U20), so they play on a layer of their own over any stance
  but the two-hand carry: unarmed, the pistol (the left hand leaves the grip and comes back: in the
  clips the left arm starts and ends at the side, so the layer's ease takes it from the grip there
  and back; section 4 looks), the one-hand carry (the free hand). `gesture`: `OVERRIDE`, `MESH`, the
  mask `gesture` (`NECK` 1 and `LEFT_SHOULDER` 1, each over its subtree; all three rigs map both),
  weight `gestureOn && !fullBody` eased over 0.2 s, `gestureOn` (BOOL) written by its AnimStates
  (`off`, the entry: false); **after `aim`**, so the aim's additive pitch doesn't turn the reaching
  arm (`AIM_YAW` turns the chest under it: the reach goes where the chest faces). Its rows from `off`
  on each trigger with `stance != 'CARRY' && !fullBody && !bodyAction`, back to `off` at the end
  or on `stopAction`. Not on `upper`: that machine is the stance's (U10), and an interact there
  would drop the pistol's hold or need a holster first.
- **U22. Full-body actions are the base's, from `idle`, unarmed.** `interactLow`, `throw`,
  `dance` and the four pick-ups and put-downs (U23) are base AnimStates entered from `idle` alone
  (the clips stand: a kneel, a lunge) on their trigger and their stance's condition (`!upperOn &&
  !oneHandOn` for the three; U23's for the carries). Each writes the new Var `bodyAction` (BOOL)
  true, and every other base AnimState false (as `fullBody`, U4); `interactLow`, `throw` and `dance`
  write `fullBody` true (the upper layers off), the carries' false. They leave to `idle` at their
  end, or cut when the idle's own leaving holds (a move, `targetSpeed > 0.3 || speed > 0.5`; a
  crouch; a fall) or on `stopAction` (a `TRIGGER`: the dance's way out but a move), the any-state
  rows (tumble, jumps, slide) cutting them as anything. Armed, an app holsters first (sets
  `UNARMED`, requests with a `wait` past the holster's 1.2 s). A moving throw is a clip the library
  hasn't (an app's).
- **U23. A carry's way in and out: one clip on two layers.** A pick-up plays the same clip in the
  base (the legs) and in the stance's layer (`upper`'s `carryEquip`, `upperOneHand`'s
  `carryOneHandEquip`), entered in the same frame: the base's row first (layers run in order),
  writing `bodyAction`, which the stance layer's row reads the same frame (`pickUpCarry &&
  bodyAction`), so the upper body never kneels over walking legs; and cut together (`carryEquip` →
  `holstered` on `!bodyAction`). At its end the stance layer goes on into the stance's idle
  (`PickUp_Carry` ends in `Idle_Carry_Loop`'s first frame) when the stance is the carry's (the app
  sets it at `grip`, attaching the item), else back to `holstered`. The put-down the other way:
  `carryIdle` → `carryUnequip` on `putDownCarry && bodyAction` (the base from `idle` on
  `putDownCarry && upperOn && stance == 'CARRY'`); the app detaches the item at `release` and sets
  `UNARMED`; `holstered` at its end; cut before `release`, back to `carryIdle`. Only the base's
  AnimState names the action (U17). Rejected: `fullBody` on a pick-up (the upper layers off, eased
  back in at its end): the base's switch to `idle` and the upper layer's ease together dip the arms
  toward the idle's while the crate stays on the chest. The stance alone still switches a carry
  (`holstered` ↔ `carryIdle`, the layer's ease, as now; guarded `!bodyAction`): an item got on the
  move, a refused pick-up. The slots (`carryEquip`, `carryUnequip`, `carryPickUp`, `carryPutDown`
  and the one-hand four) are the carry sets', both layers' clips, the base sets filling them with
  `Idle_Loop` (U10): without a carry set a pick-up is the idle on both layers, harmless.
- **U24. Fire and reload on `upper`, the aim kept on.** `pistolFire` (`ONCE`, action `fire`) from
  `pistolIdle` and from itself (a shot during a shot restarts it: 0.05 s `INERTIALIZE`), back at its
  end; `pistolReload` (`reload`) from `pistolIdle` and `pistolFire`, back at its end; both leave to
  `pistolUnequip` on the stance as `pistolIdle` does. Both write `aimOn` true: their first and last
  frames are the idle's, the aim's neutral, so the pitch and `AIM_YAW` stay right through a shot.
  In the reload the pitch adds to the gun's own 53° tip (section 4 looks at the target's pitch
  ends); turning the aim off there would swing the chest back to the facing and out again, up to
  90°. `rifleFire` and `rifleReload` the same for an app's rifle set (U8; the base sets fill them
  with `Idle_Loop`). Not gated by `!fullBody` (a shot under a landing plays unseen, its `shot`
  notify untold, as the draw's `grip`). **What's the game's:** a shot's hit is the simulation's at
  its own step; `shot` is the flash and the sound. A thrown object is the simulation's, made at the
  step the throw was asked for plus the `release` notify's time in steps (the clip set's data),
  never on the notify itself (C6; the notify is the frame clock). Phase 6's Hub text says so.
- **U25. The showcase: an action clock, and the legs held.** `animationShowcaseActions.ts` (pure,
  tested, beside the stance clock): per stance turn a list of requests at times on the frame clock.
  Unarmed: `interact`, `yes`, `no`, `take`, `throw`, `interactLow`, `dance` (then `stopAction`).
  Pistol: shots, a reload, shots, an `interact`. Into the carries by `pickUpCarry` /
  `pickUpCarryOneHand` (a `wait` of 1 s; `REFUSED`, the stance set straight and the item attached at
  once, as now), out by the put-downs. On the moving legs the full-body ones are refused or cut,
  which the label shows (a third line: the last action event, `throw REFUSED`, `fire START`).
  `?animationShowcaseLegs=hold` keeps the script in its first wait (the bodies stand facing +z), so
  every action plays: the scene runner variant `locomotionActions`. No new physics body (the thrown
  ball is a mesh flying a presentation arc from `release` for 1 s), so every other variant's probe
  and path hashes stay. The crate and the lantern stand on the floor ahead from a pick-up's
  `START` (their places from the clips' grip frames, section 2), go in the hand at `grip` and back
  on the floor at `release`.
- **U26. What the hit and breath clips are** (measured 2026-12-16 by `.cache/runs/hitClips.ts` and
  `hitClips2.ts`, scratch, on the UAL mannequin and the MPFB human, the combine the engine's own
  `blendLayerPose`; both rigs the same within 1° and a few cm). The turns are the chest's in the
  rig's frame, against the clip's last frame:

  | Clip | Length | Struck (frame 0) | After |
  |---|---|---|---|
  | `Hit_Chest` | 0.33 s | chest 29° back, head 41° back, hips 10° | 14° at frame 4, 2° at 7 |
  | `Hit_Head` | 0.43 s | chest 9° back, head 27° back, 11° right | gone by frame 8 |
  | `Hit_Stomach` | 0.67 s | chest 47° forward, hips 23° | 60° at frame 4, 47° at 9, gone by 19 |
  | `Hit_Shoulder_L` | 0.53 s | chest turned 52° left, hips 25° | 27° at frame 4, 10° at 8 |
  | `Hit_Shoulder_R` | 0.50 s | chest turned 41° right, hips 26° | the turn gone by frame 6, a 6° lean back by 14 |

  - **They start struck and end on `Idle_Loop`'s first frame** (within 1°): no wind-up frames, so
    the way in is the graph's blend. Against its first frame (the Grounding's and this phase's first
    text) a hit would play inverted and stay bent at its end.
  - **Every one comes from the front.** The library has no hit from the side or behind.
  - **The arms:** `Hit_Chest` and `Hit_Head` move them with the chest alone; `Hit_Stomach` and the
    shoulders' move them on their own, which over a pistol or a crate pulls the left hand 35-39 cm
    (the stomach) and 13-16 cm (the left shoulder) off its hold. With the arms left out of the mask
    they follow the chest, and the hold stays exact (0.0 cm) over the pistol and the crate.
  - **The breath:** `Idle_Loop` already breathes (two breaths in 2.5 s, 5° of chest), and so do the
    pistol's and the carries' idles (4-5°). `Idle_Tired_Loop` is one heavy breath in 2.3 s, the
    chest over 23°, on a hunched pose (62° forward).
  - **The leans:** `Jog_Fwd_LeanL_Loop` and `_LeanR_Loop` are `Jog_Fwd_Loop` with the hips, the chest
    and the head all rolled 7° alike, at every frame: the whole figure tilted, no pose of its own.
- **U27. An additive reference per AnimState** (engine minor). `AnimStateDef.reference?: 'REST' |
  'START' | 'END' | { slot, time }`: the pose an additive layer's AnimState is taken against,
  default the layer's. `START` and `END` are its own clip's first and last frame (each variant's its
  own), so a hit clip an app puts in the slot brings its own neutral; a blend space's points share
  one, so there they're a compile error, as is any `reference` on an `OVERRIDE` layer. A Phrase's
  parts take the Phrase's. **The layer keeps one reference for all it remembers:** an AnimState with
  its own has its sampled pose rebased onto the layer's before anything else reads it (the pose
  whose difference from the layer's reference is the AnimState's from its own, in the layer's
  `space`). So an `INERTIALIZE` or `FROZEN` switch between two references compares like with like
  (unrebased, `pistolAim` → `rifleAim` would jump by the two neutrals' difference), and
  `blendLayerPose` doesn't change. Under a `CROSSFADE` with one such AnimState active, each active
  one is sampled and rebased apart, then blended, so the differences fade exactly. A layer whose
  AnimStates name none runs today's code. Rejected: blending the references by the AnimStates'
  weights (wrong across an inertialization, approximate in a crossfade).
- **U28. A hit's direction: the difference turned, from one clip** (open question 5, answered; engine minor).
  `AnimStateDef.turn?: number | string`, on an `ADDITIVE` `MESH` layer only (else a compile error):
  radians, positive left, a value as `speed` is; the AnimState's difference is turned about the
  root's up by it, in U27's rebase. `Hit_Chest` leans the chest 29° back from a hit ahead; turned 90°
  it leans it 29° to the right from a hit at the left, turned 180° forward from behind, with every
  hold still exact (measured). **Read when the AnimState is entered afresh, then held:** the next
  hit's Facts don't swing the one playing, and a hit during a hit inertializes from what was shown.
  Any angle, any app's clip, one slot a reaction. Not a solver: a hit from behind is the front's
  mirrored, the head thrown forward with the chest. Rejected: made clips for the sides and the back
  in a blend over the angle (three more clips a library and the MPFB human's retarget, per
  reaction, and the same direction read live each frame).
- **U29. The toolkit's `hit` layer.** `ADDITIVE`, `MESH`, the new mask `torso` (`SPINE_1` 1,
  `LEFT_SHOULDER` 0, `RIGHT_SHOULDER` 0: the spine, the neck and the head; the arms follow the
  chest, the legs and the hips stay the locomotion's, so a hit over a run slides no foot).
  - **The Facts:** `hit` (`TRIGGER`), `hitYaw` (`NUMBER`, radians, positive left, 0 ahead: where the
    hit came from against the body's facing, as `aimYaw` reads, so `getAimAngles` from a point on
    the shot's way gives it), `hitArea` (`ENUM`: `CHEST`, `HEAD`, `STOMACH`, `LEFT_SHOULDER`,
    `RIGHT_SHOULDER`), `hitStrength` (`NUMBER`, 0-1, default 1). The app sets the three, then
    requests the action `hit`.
  - **The AnimStates:** `none` (the entry), `hitChest`, `hitHead`, `hitStomach`, `hitShoulderLeft`,
    `hitShoulderRight`, each `ONCE` over its slot, `reference: 'END'`, the action `hit`. With *a* the
    hit's angle to the visual (`wrapAngle(hitYaw - yawDrift)`): `HEAD` → `hitHead`; `STOMACH` within
    60° of ahead → `hitStomach` (turned, its 60° bend would arch the back); a shoulder within 60° of
    ahead → its own, within 60° of behind → the other's (a left shoulder pushed from behind turns
    the chest right); everything else → `hitChest`. From any AnimState, itself included (a hit
    during a hit: `CUT`, `START`), 0.06 s `INERTIALIZE`; to `none` at the end.
  - **The turn** is *a* less what `AIM_YAW` turns the chest after the layers: `hitYaw - yawDrift -
    aimOn * clamp(wrapAngle(aimYaw - 0.115 - yawDrift), -1.571, 1.571)`; without it a chest aiming
    60° left would be pushed 60° off.
  - **The weight** is `hitOn * hitStrength * (!fullBody || bodyAction)`, eased over 0.06 s (the way
    in: the clips start struck), `hitOn` (BOOL) written by its AnimStates. A tumble, a roll, a hard
    landing and a slide refuse a hit (the row's condition too); a throw or a dance takes it.
  - **The gun is thrown off by a hit** (29° up at the struck frame of a chest hit, about 14° at 0.13
    s, 2° at 0.23 s): kept, it's what a flinch is; `hitStrength` is the game's.
  - **What's the game's:** a hit never cuts an action, moves the body or holds its intent (U6); a
    game that wants a reload broken or a stagger does it. `Hit_Knockback` (3 m of root motion) stays
    unused: a knockback is the body's impulse and the controller's tumble.
- **U30. The breath is exertion.** Every idle and stance breathes already (U26), so the layer
  `breath` adds what they lack: `ADDITIVE`, `MESH`, the mask `torso`, one looping AnimState over the
  slot `breathHeavy` (`Idle_Tired_Loop`), the layer's reference that slot at 0.95 s (the middle of
  its swing: ±11° about the pose under it, where its first frame would lean the chest back by up to
  20°). The weight is the new Fact `exertion` (`NUMBER`, 0-1, default 0, the app's: its stamina) ×
  0.7 (added in section 3: ±8° at 1) × `(1 - 0.6 * aimOn)` (a tired aim sways, about ±3°) ×
  `!fullBody`, eased over 0.5 s; the speed `0.8
  + 0.6 * exertion` (21 to 37 breaths a minute). At 0 it isn't sampled, so no pose and no baseline
  changes.
- **U31. The layers' order:** `base`, `impact`, `upper`, `upperOneHand`, `aim`, `gesture`, `breath`,
  `hit` (U21 had `gesture` last). `gesture` overrides the head and the left arm in the model's space:
  over a hit it would hold them still while the chest goes. Breath and hit are two layers, so a hit
  doesn't restart the breath.
- **U32. `rifleAim` joins the aim layer** (U14, U8): a 1D blend over `aimPitch` of the new slots
  `rifleAimDown`, `rifleAimNeutral`, `rifleAimUp` at -90°, 0 and 90°, speed 0, `reference: { slot:
  'rifleAimNeutral', time: 0 }`; `off` ↔ `rifleAim` on `stance == 'RIFLE'`. The base sets fill the
  three with `Idle_Loop` (it adds nothing), so the `RIFLE` stance is eight slots for an app's set.
  The points are nominal: a set whose poses pitch the barrel otherwise needs them moved in a copy of
  the graph, as the pistol's were measured (Phase 3 section 2).
- **U33. The leans aren't an additive layer** (open question 6, answered). The library's are a 7° roll of the
  whole figure (U26), which is the visual's tilt against its body (`RootTilt.ts`' place, beside
  `UPRIGHT` and `GROUND`), driven by the turn rate and the speed, with `FOOT_IK` keeping the feet
  down. That's p385's machinery and none of this phase's: it goes to
  `p990_follow-ups-from-done-plans.md` (Characters) with the measure, and out of the Goal.
- **U34. Where the Hub's text goes** (Phase 6). What the engine does (the layer's ease, additive
  references, `AIM_YAW`, actions, sockets) is in the Animation page's graph sections, each beside what
  it extends; what the toolkit's graph does with it is `### The upper body` under Humanoid locomotion,
  so a reader with a graph of their own isn't sent through the toolkit's names. The tables there
  (stances, actions, hits) are the only place those names are listed. It stays one page: p389 passes
  over it as a whole and writes the Techniques guide "Upper body over locomotion", which this phase
  doesn't. `animationShowcase`'s Hub image (2026-12-10, before the locomotion row) is p389's too.
- **U35. The example** (open question 7, answered). `exampleArmedCharacter`, one mannequin on a flat
  floor with three targets standing at different sides and heights, on the toolkit's graph with the
  pistol set alone:
  - Keys: W A S D moves (Shift runs), F draws and holsters, T picks the next target, the left button
    or Space fires, R reloads, G takes a hit from the target's side (H and Ctrl+Enter are the
    debugger's: section 4).
  - **The body turns in a step system** (`intent.faceYaw` to the target while armed, null in the
    holster, so the `WORLD_FIXED` brain turns it to its move again), **the aim each frame**
    (`getAimAngles` from the right hand): U15's two halves, which no scene shows yet (the showcase's
    bodies follow a script that never looks at the target).
  - The targets stand still, so the step reads constants and a visit is deterministic. The shot's
    flash is at `shot`; nothing is hit, and the page says where a game casts its ray (U24).
  - Not in it: the carries, the gestures and the full-body actions (the showcase's row has them),
    `exertion`, a moving or pointer aim.

## Phases

### Phase 1: The upper-body layer and the mesh-space spine — done

The layer's eased weight in the engine, the `upper` layer with its mask and the stance Fact in the
toolkit graph, the pistol's idle as its first clip, checked over every leg of the showcase's
locomotion row on both models.

Sections, each stopped for review:

1. **The eased layer weight (U3), engine.** `AnimLayerDef.weightBlendTime` (types with its JSDoc,
   `AnimationSchema.ts`, the compile: a number ≥ 0, a negative one a problem), the runtime (the
   applied weight per layer in the layer's values, eased after the expressions each frame, put at
   its value by a settle; `getLayerWeight` reads it), the Animation debug section's layer row
   showing the applied weight against the value. Tests: `AnimGraphRuntime.test.ts` (a layer eased
   in and out over its time, sampled until it reaches 0, a settle), `AnimGraphCompile.test.ts`,
   `AnimationSchema.test.ts`. The Animation CLAUDE.md's definition and frame lines.
2. **The toolkit graph's `upper` layer (U1, U2, U4, U5).** The `upperBody` mask; the `stance` Fact;
   the `fullBody` Var on every base AnimState's `onEnter`; the `upper` layer (`MESH`, its weight
   `stance != 'UNARMED' && !fullBody`, `weightBlendTime` 0.25) with one AnimState, `relaxed`,
   playing the slot `upperIdle`; the impact layer after it; the build table's `upperIdle` slot
   (`Idle_Loop` in the base sets) and the pistol sets (`upperIdle` = `Pistol_Idle_Loop`; both
   libraries); `humanoidLocomotionGraph.test.ts` (the layers by name, the mask's roles on the three
   rigs, every base AnimState writing `fullBody`), `--check` and the gather.
3. **The showcase (U7).** The row's script arming both copies every second loop, the label's
   stance, the `locomotionArmed` variant; checked by eye on WebGPU over a whole armed loop on both
   models (the walk, jog and sprint rings, the starts, stops, pivots and turns, the crouch, the air
   and the landings, the full-body gate's fades in and out), the mask's spine weights and the
   blend time tuned there; `yarn verify:scenes --only animationShowcase` (the new variant's
   baseline recorded, the others unchanged), `animationShowcaseLocomotion.test.ts`.
4. **The checks and the plan:** `yarn test`, the gym's and the Character example's path hashes
   and baselines unchanged (`yarn verify:scenes --only thirdPersonGymScene,exampleCharacter`), the
   Animation CLAUDE.md, the plan's As built.

As built (section 1, 2026-12-15):

- **`AnimLayerDef.weightBlendTime`** (seconds, default 0) in the types, the schema (`seconds`,
  so a negative one is the schema's error) and the compile (a negative one a problem at
  `layers[i].weightBlendTime`; `CompiledAnimLayer.weightRate`, 1 / the time, `Infinity` for 0).
- **The runtime:** the applied weight is the layer's `LAYER_VALUE.WEIGHT` (the seam's
  `LAYER_VALUE_COUNT` 9). `updateLayerWeight` runs first in each layer's turn of `evaluate`, so
  every reader in that frame (the sampling, the notifies' share, the combine) sees one value. It
  reads `dt` from `syncNumbers` (no double crosses the call), so a paused instance's weight waits.
  A settle, or no blend time, puts the weight at its value. `getLayerWeight(layer)` returns the
  slot; its unused `instance` parameter is gone.
- **The debugger:** the layer's Weight row shows the applied weight, and while it eases
  `0.40 → 1.00` (`formatLayerWeight`; the view's `layerTarget` beside `layerWeight`).
- **Tests:** `AnimGraphRuntime.test.ts` (eased in over 1 s at 0.25 s frames, sampled at 0.25 on the
  way down, at 0 not sampled, waiting at `dt` 0, settled at its value when shown again),
  `AnimGraphCompile.test.ts` (the rate, the problem), `AnimationSchema.test.ts`,
  `_dbg__AnimationSection.test.ts` (the row's text). `yarn test`: 714 files pass. `tsc` and lint
  clean. The gather wrote `.schemas/animGraph.schema.json` again.
- **The Animation CLAUDE.md:** the definition's layer and the frame's combine.
- The Hub's Layers and Bone masks section gets `weightBlendTime` in Phase 6.

As built (section 2, 2026-12-15):

- **The graph** (`humanoidLocomotion.animGraph.json`, edited by a one-off script and prettier):
  the Fact `stance` (`ENUM`: `UNARMED` first, the default, `PISTOL`, `RIFLE`, `CARRY`), the Var
  `fullBody`, the mask `upperBody` after `vars`, and the layers `base`, `upper`, `impact`.
  `upper`: `MESH`, weight `stance != 'UNARMED' && !fullBody`, `weightBlendTime` 0.25, one
  AnimState `relaxed` on the slot `upperIdle`. Every base AnimState's `onEnter` writes `fullBody`:
  true in `tumbleBrace`, `landHard`, `roll`, `slide`, `slideExit`, `tumble`, `getUpFront`,
  `getUpBack`; false in the rest (the turns, pivots, crouch, take-offs, air and `landReach`
  included: section 3 checks them by eye). The graph's description has a sentence on the upper
  layer.
- **The mask** isn't U2's draft (`children: false` on the two lower spine entries): each entry
  is over its subtree, a later one overriding. The MPFB rig maps `SPINE_1` `spine04`, `SPINE_2`
  `spine02`, `SPINE_3` `spine01`, so the draft left its `spine03` at 0; nested, it takes 0.3.
  The UAL rigs' weights are the same either way.
- **The sets** (`buildHumanoidLocomotion.ts`): the base table's `upperIdle` (`Idle_Loop`, a bare
  name, so no metadata: the idle's contacts stay the clip's), `STANCE_SLOTS` (`pistol`:
  `upperIdle` = `Pistol_Idle_Loop`), the libraries' `suffix` and `label`, `buildStanceClipSet`,
  `HUMANOID_STANCES` and `listHumanoidClipSetFiles` (every file and its text: the base set and
  then each stance's, per library), which `main` and `--check` walk. New files
  `humanoidPistol.clipSet.json` and `humanoidPistolMpfb.clipSet.json` (ids by their names; no
  scene lists them yet: section 3's showcase does).
- **Tests:** `humanoidLocomotionGraph.test.ts` (the layers by name; `upper`'s space, rate and mask,
  the mask's roles in the three rigs' JSONs, its weight unarmed, armed and in a full-body state,
  every base AnimState but a Phrase's stops writing `fullBody`, and which write true);
  `buildHumanoidLocomotion.test.ts` (the four files as written; a stance's slots only the upper
  layer's, the same on both libraries). `--check` passes; the gather passes without warnings
  (`generatedAppData.json` written again); `yarn test` 714 files; `tsc` and lint clean.
- **The root CLAUDE.md:** the build command's line and the toolkit's `animations/` line name the
  stance sets.

As built (section 3, 2026-12-15):

- **The script** (`animationShowcaseLocomotion.ts`): each runner counts its loops round the legs
  (`RunnerState.loops`, on the leg's wrap to 0) and the script returns `getLoop(index)` beside
  `getLegLabel`. The stance isn't the script's: it's presentation, set on the frame clock.
- **The scene** (`animationShowcase.ts`): `LOCOMOTION_PISTOL_SETS` (each copy's character id to
  `humanoidPistol` / `humanoidPistolMpfb`); in each copy's label update, once `getAnimState`
  answers (the graph is on), `setAnimationClipSet(entityId, 'stance', <its set>)` once, then
  `setAnimationFact(entityId, 'stance', …)` whenever the loop's parity changes (`PISTOL` on the odd
  loops, or the even ones with `?animationShowcaseArmed=true`, `Visit.isArmedFirst`); the label's
  name gets ` (pistol)`. The scene JSON lists the two sets in `clipSets`, and its description
  says so.
- **The scene runner:** the variant `locomotionArmed` (`animationShowcaseView: 'locomotion'`,
  `animationShowcaseArmed: 'true'`).
- **The look** (WebGPU in the Windows Chrome, AMD RDNA 3; `.cache/look/p386p1s3.mts`, one whole
  armed loop, 371 s, a close-up of each copy at each distinct leg and the upper layer's applied
  weight per base AnimState per frame; no console error):
  - The pistol idle holds on both models over every leg: the walk, jog and sprint rings, past the
    sprint, under the walk, the starts and stops, the turns in place, the pivots, the jumps and
    the air, the walk off the ledge, the crouch and its ring and turns, the hill and the roof. In
    `MESH` the chest keeps the clip's direction and height whatever the legs do: the sprint's
    forward lean doesn't reach it, and the crouch is an upright shooter's stance. Nothing tuned:
    the spine's 0.3 / 0.6 / 1 and the 0.25 s stay.
  - The full-body gate: from 0.3 s into `landHard`, `roll`, `slide`, `slideExit`, `tumble`,
    `getUpFront` and `getUpBack` the layer is at 0 on both copies; `tumbleBrace` (46 frames) is
    caught fading out (0.39-1), and the roll's first frames fade from 1. Every other AnimState
    holds 1 once 0.3 s in (`landReach` and the crouch's enter and exit are shorter than that).
  - The legs aren't the layer's: the upper mask has no leg bone on either rig (read in the page),
    and the thigh's local rotation runs on unbroken across a stance toggle (0.001 a frame, the
    idle's own) while the hand eases out at 4 a second.
- **The Animation tab** listed each layer's AnimStates without the layer's weight, so the locomotion
  copies read `upper relaxed 1.00` and `impact rest 1.00` while both were off. A layer over the
  base now shows `off` at 0 and `×0.40` while it's under 1 (`_dbg__AnimationTab.ts`'
  `describeGraph`, its test). The debugger configuration's shot of the tab changed with the new
  layer (the rows wrapped), and changes again with this; the gym's will in section 4.
- **`yarn verify:scenes --only animationShowcase`:** before the tab's change every hash, path hash,
  snapshot and system order passed in all 11 old variants, and only the tab's shot differed (the
  new layer); recorded again after it (`--update`, 60 runs, no errors), `locomotionArmed` new (both
  labels "(pistol)" at the probe). `yarn test` 714 files, `tsc` and lint clean.
- **The Animation CLAUDE.md:** the showcase's locomotion row armed, and the tab's layer line.

As built (section 4, 2026-12-15):

- **`yarn verify:scenes --only thirdPersonGymScene,exampleCharacter`:** 13 runs pass against the
  baselines, nothing recorded: the gym's and both of the example's looks' hashes, character path
  hashes (the gym's `20deb1d7`, the example's `48892fe7`), snapshots and system orders, and the
  gym's debugger shots (its Animation tab's within the tolerance).
- **`yarn verify:baselines`:** one change over the line, `assets/animationShowcase.js` 8.7 → 8.9 kB
  gzip (section 3's arming), recorded in `bundle.json` with `AnimGraphRuntime.js` +287 B (section
  1, within the tolerance). The API, the docs (100 %) and both embeds unchanged (the embeds'
  files, rewritten with a byte or two of gzip jitter, left as committed); no debug code in any
  build.
- **Phase 2 waits on open questions 1 and 2** (the rifle and the missing clips, a bone socket):
  its steps are written once they're answered (done: U8-U12).

### Phase 2: Stances and equipping — done

The weapon in the hand (bone sockets, a pistol prop), the draw and the holster, the carries, and
the rifle if a CC0 source holds up; every stance switched on the showcase's row on both models.

Sections, each stopped for review:

1. **Bone sockets, engine (U11).** `BoneSockets.ts` (`attachToBone`, `detachFromBone`, the system
   at `APP_RENDER_SYNC_ORDER.BONE_SOCKETS`, its scratch matrices, the parent's inverse once per
   attachment a frame), the kernel's `BONE_SOCKET` key and `import type` of its data, the
   instance's delete hook; `RigAssetSchema`'s `sockets` (`SceneRigDef` with it), resolved per
   instance with its roles; the gather's rig rule (`devTools/gather/animation.ts`); the skeleton
   overlay's sockets and the Animation section's attachments. Tests: `BoneSockets.test.ts` (on
   `AnimGraphTestRig.ts`' humanoid: placed at the bone after the animation system, with an offset,
   under a moved parent, by socket name and by role, a missing socket or bone refused and
   warned, a body refused, the instance deleted), `AnimationSchema.test.ts`, the gather's test.
   The Animation CLAUDE.md (The evaluator and the clip player's bones line, the data assets),
   `SystemStages.ts`' order comment, the root CLAUDE.md's `animation()` line.
2. **The pistol and the rigs' sockets (U12).** `weaponProps.py` (the pistol; `--renders`), its
   GLB and import JSON through `yarn assets`, `models/CREDITS.md`'s "our own" line; the sockets
   `weaponR`, `holsterR`, `carryFront`, `carryR` in `ualMannequin.rig.json`,
   `aekashaMannequin.rig.json` and `mpfbHuman.rig.json`; the showcase's armed copies holding the
   pistol at `weaponR` (Phase 1's arming, unchanged otherwise), the offsets tuned by eye on WebGPU
   on both models over the pistol idle (the grip in the closed hand, the barrel along the
   forearm's aim).
3. **The gap clips (U9).** `gapClips.py`'s `Pistol_Draw`, `Pistol_Holster` and `Idle_Carry_Loop`
   (on the control rig, as the others; the draw's hand on an IK target to the holster), into
   `ualHumanoid_gapClips.glb` and `.blend` (`buildUalHumanoid.py`), its import JSON's keep; the
   MPFB human's `mpfbHumanGapClips.glb` again (`buildMpfbHuman.py`, its `gapReport.json`); the
   renders checked beside the library's pistol idle; the `grip` frames read off them.
4. **The graph (U9, U10).** `humanoidLocomotion.animGraph.json`: the `stance` name
   `CARRY_ONE_HAND`, the Vars `upperOn` and `oneHandOn`, the mask `upperOneHand`, the `upper`
   layer's machine (`holstered`, the pistol's, `RIFLE`'s and `CARRY`'s AnimStates and rows) and
   the `upperOneHand` layer after it (before `impact`); `buildHumanoidLocomotion.ts`' slots
   (`upperIdle` → `pistolIdle`, the base sets' idles in every stance slot) and stance sets
   (`humanoidPistol*`: idle, draw, holster and their `grip` notifies; `humanoidCarry*`:
   `Idle_Carry_Loop`; `humanoidCarryOneHand*`: `Idle_Lantern_Loop`); the showcase's sets put on
   under the stances' names (Phase 1's `'stance'` name goes). Tests:
   `humanoidLocomotionGraph.test.ts` (the machine's paths per stance and between two, the holster
   at weight 1 after `UNARMED`, the one-hand mask's left arm at 0 on the three rigs, every base
   AnimState still writing `fullBody`), `buildHumanoidLocomotion.test.ts`; `--check`, the gather.
5. **The rifle gate (U8).** Starts with the user's download. A script listing KayKit's clips
   (names, lengths, the rig's bones), a retarget onto the UAL skeleton (`retarget.py`'s, a map for
   `Rig_Medium`), the two-hand clips rendered on both rigs with a scratch rifle; the verdict in
   the plan. Pass: `weaponProps.py`'s rifle, `ualHumanoid_rifleClips` and the MPFB human's,
   KayKit's missing clips scripted, the `rifle` sets, `rifleBack`, `CREDITS.md`, the graph test's
   rifle paths. Fail: the verdict and the reason, nothing else.
6. **The showcase.** The row's stance on the frame clock (every 12 s or so, independent of the
   legs' loop: unarmed, pistol, a switch pistol → carry straight, the carries; no rifle, section
   5's verdict; the label
   showing it); each copy's item entities, the pistol moved from `holsterR` to `weaponR` on the
   draw's `grip` notify and back on the holster's (the crate at `carryFront`, the box at `carryR`
   while carried, hidden otherwise); `locomotionArmed` armed from the start as now. Checked by eye
   on WebGPU on both models (the draw and the holster at a stand and on the move, a switch between
   two stances, the one-hand carry's free arm against the walk, jog and sprint, the full-body
   gate), `yarn verify:scenes --only animationShowcase` (`locomotionArmed` recorded again with the
   pistol in hand; the others unchanged), `animationShowcaseLocomotion.test.ts`.
7. **The checks and the plan:** `yarn test`, the gym's and the Character example's baselines
   unchanged (`yarn verify:scenes --only thirdPersonGymScene,exampleCharacter`),
   `yarn verify:baselines`, the Animation CLAUDE.md, the root CLAUDE.md's toolkit lines (the props,
   the clip libraries), the plan's As built.

As built (section 1, 2026-12-15):

- **The API** (`BoneSockets.ts`, on `aekasha/animation`): `attachToBone(entityId, { instance,
  socket? | role? | bone?, offset?, world? })` → boolean and `detachFromBone(entityId, world?)` →
  whether it was attached. A `role` option beside U11's `socket` and `bone` (the graph's roles,
  else the import's rig's), exactly one of the three. The offset (`BoneSocketOffset`) has a
  uniform `scale` too; the call's goes on after the socket's (an item's grip on a shared socket).
  Refused and warned: not alive or no Object3D, `TAG_IS_PHYSICS_OBJECT`, the instance itself, a
  non-instance, a socket, role or bone not found. Attached again it moves; the attach places it
  at once (a call after the frame's system).
- **Unlike U11, the `TRANSFORM` is written too**, as a piece's (`writePieces`): what gameplay code
  reads (a muzzle's place for Phase 4's fire) is the shown pose, and the next frame's Object3D
  sync copies the same values. The pose is still presentation (no body may be attached).
- **The rotation is degrees, `{ x, y, z }`** (Euler XYZ), not "as a scene JSON's transforms"
  (radians): a socket is tuned by hand, and the animation JSONs' angles are degrees.
- **The engine:** the kernel's `BONE_SOCKET` key (`BoneSocketData`: the instance, the bone's
  index, the socket's or bone's name, the offset's 16 floats or null);
  `APP_RENDER_SYNC_ORDER.BONE_SOCKETS` -0.45; `AnimationSystem.ts`' per-world attachment arrays
  (`getBoneSocketList`, kept by the feature's `BONE_SOCKET` hooks), `boneSocketSystem` and the
  writer seam `setBoneSocketWriter` (the first download stays three-free), `detachInstanceSockets`
  from `disposeInstance`. `RigAssetSchema`'s `sockets` (`RigSocketDef`: `role` or `bone`, the
  offset's fields), `findSceneRigSockets` beside `findSceneRigRoles`.
- **The gather:** a socket whose role the rig lacks, or whose bone its import's manifest lacks,
  fails it; a scene whose graphs and sets need no role still gets the rigs with sockets in `rigs`.
  No rig has sockets yet, so the generated data is unchanged (section 2 adds them).
- **The debugger:** the skeleton overlay draws a rig's sockets (a magenta segment from the bone,
  axis ticks three times a node's; `writeSocketSegments`, resolved once per instance), the
  Animation section has an Attached row (`entity → socket (bone)`).
- **Tests:** `BoneSockets.test.ts` (10), `AnimationSchema.test.ts`, `animation.test.ts` (the
  gather's socket errors and rigs), `_dbg__SkeletonOverlay.test.ts`, `_dbg__AnimationSection.test.ts`.
  `yarn test` 715 files pass; `tsc`, lint and the docs ratchet (100 %) clean.
- **Docs:** the Animation CLAUDE.md (the install, the three systems, Bone sockets, the rig asset,
  the overlay and the section), the gather's CLAUDE.md (the rig rule), the root's `animation()`
  line, `SystemStages.ts`' order comment.

As built (section 2, 2026-12-15):

- **The pistol** (`devTools/blender/weaponProps.py`, a runner like `buildAnimationTests.py`:
  `blender -b --factory-startup --python-exit-code 1 --python weaponProps.py -- <repo root>
  [--renders <dir>] [pistol]`, then `yarn assets --only pistol`): 376 triangles, 0.22 m long,
  built from `modelParts.py`' lofts (the slide with its serrations and sights, the rear sight's
  cyan dot toward the shooter, the frame and its rail, the trigger guard, the trigger, a grip
  raked 16°, the magazine's base), one node and one vertex-colour material, its origin at the
  grip's centre, the barrel +z, its top +y. `src/toolkit/models/props/pistol/` (the GLB and
  `pistol.importedAsset.json`), encoded 22.4 → 5.7 KB; `models/CREDITS.md`'s "our own" line.
  **No `muzzle` node** (U12): an empty node isn't a spawned entity, so the muzzle's point, (0,
  0.064, 0.181) in the pistol's frame, is in the import JSON's description for Phase 4.
- **The sockets** in the three rigs (`weaponR`, `holsterR` on `HIPS`, `carryFront` on
  `SPINE_3`, `carryR` on `RIGHT_HAND`; the two UAL rigs alike), fitted from the bones, not by
  hand: a scratch script (`.cache/runs/socketFit.ts`, not committed) read each character's rest
  and its library's clip at frame 0 from the GLBs (`@gltf-transform/core`). `weaponR` in
  `Pistol_Idle_Loop`: the barrel along the forearm (the wrist straight), the side across the
  knuckles (index to pinky) and the forearm, the grip's centre 2.2 cm from the knuckles' middle
  toward the palm and 4.2 cm back into the fist. A first fit, the grip's rake along the knuckles,
  pointed the barrel 17° over the forearm and put the grip ahead of the fist: changed after the
  look. `holsterR` in `Idle_Loop`: 0.2 m to the right of the hips and 8 cm down in the visual's
  frame, the muzzle down, the slide's top forward, the grip back; the MPFB human's at 0.245 m
  (its thigh is wider: the pistol was inside it), fitted in the page from the engine's own
  `getBoneWorldMatrix` (`.cache/look/p386holster.mts`; within 1.4° of the GLB fit). `carryFront`
  (between the hands in `Walk_Carry_Loop`, on the chest) and `carryR` (the knuckles' middle in
  `Idle_Lantern_Loop`, the item upright) are fits not looked at yet: section 6 does.
- **The showcase:** each locomotion copy spawns the toolkit's pistol (the scene's
  `animationShowcaseVertexColors`, as its other imports; app id `<character id>:pistol`) and
  attaches it to `weaponR` while armed, else `holsterR`, at the stance's change (section 6 moves
  it on the draw's `grip` notify). The scene JSON lists `pistol`.
- **The look** (`.cache/look/p386p2s2.mts`, WebGPU in the Windows Chrome, AMD RDNA 3; close-ups
  of both copies from the front quarter, the side and the right, armed and unarmed, standing and
  walking): the pistol in the closed hand along the aim on both rigs (the MPFB human's two-hand
  hold included), the holster beside the right thigh, both following the walk; no console error
  but the look script's own reload attempt.
- **Not run yet:** `yarn verify:scenes --only animationShowcase`: the pistols change the
  locomotion row's shots (`locomotion`, `locomotionArmed`, and any configuration framing it),
  recorded in section 6, which changes the row again. `yarn test` 715 files, `tsc` and lint
  clean.
- **Docs:** the root CLAUDE.md's toolkit models (`props/pistol`, the rigs' sockets), the
  Animation CLAUDE.md's locomotion row.

As built (section 3, 2026-12-15):

- **The sources** (read on the control rig first): `Idle_Loop` and `Walk_Carry_Loop` key both
  arms in FK (`IK_FK` 1), `Pistol_Idle_Loop` both in IK (`IK_FK` 0: a two-hand hold, the right
  arm out past its reach, its hand 1.2 cm short of `hand_ik.R`). `SOURCES` gets
  `Pistol_Idle_Loop` and `Walk_Carry_Loop`.
- **`Pistol_Draw`** (`gapClips.py`' `pistol_draw`, 31 frames, 1.0 s; `PISTOL_DRAW`: reach 10,
  hold 2, pull 5, lift 13): from `Idle_Loop`'s first frame the right arm switches to IK over 4
  frames (as `GetUp_Front`'s arms), `hand_ik.R` reaches the holstered pistol's grip and follows
  the hips there, pulls the pistol 0.14 m out against its barrel, then lifts it on an arc 0.15 m
  forward of the straight line into `Pistol_Idle_Loop`'s first frame. The left arm switches to IK
  as the lift starts and its hand comes up on the same arc with it (the first build started it at
  the grip's end: it led the pistol; changed after the sheets). Per bone (`blend_bones`): the FK
  arms stay the idle's, the right fingers close over the 4 frames before the grip, the
  shoulders, the elbows' IK twist and the left fingers move with the lift, the body from the
  grip on; the feet (root-relative) with the body. On the spot, no root motion.
- **The grip is the sockets'**: the hand's target is `pelvis × holsterR × weaponR⁻¹` from
  `ualMannequin.rig.json` (`build` takes the rig JSON; `Sockets`, `socket_matrix` composing as
  the engine does: Rx Ry Rz in degrees). The GLB's joints keep Blender's bone axes (the
  exporter turns only the armature +Y up: the mannequin GLB's rest matrices are `C × M`, within
  1e-7), so a socket's offset is the same matrix on the control rig's deform bone. **Retuning the
  UAL rigs' `weaponR` or `holsterR` means making the clips again.** The check
  (`grip_offset`, in the report as `gripOffMmDeg`): at the grip frame the pistol `weaponR` puts
  in the hand is 1.3 mm and 0° from the holstered one, both clips.
- **`Pistol_Holster`** (37 frames, 1.2 s; `PISTOL_HOLSTER`: reach 12, hold 3, pull 6, lift 15):
  the same, played backwards: the pistol lowered, pushed into the holster, the hand back to the
  idle's side.
- **The grip frames** (`pistol_grips`, section 4's notifies): `Pistol_Draw` **10** (the hand
  takes the pistol: it's on the grip 10-12), `Pistol_Holster` **24** (the hand leaves it: on the
  grip 21-24).
- **`Idle_Carry_Loop`** (`idle_carry`, 76 frames, 2.5 s: `Idle_Loop`'s): the idle frame by frame
  with `Walk_Carry_Loop`'s arm and finger controls at their cycle's mean (`swing_mean`), and its
  chest held where the walk leans it on average, root-relative in armature space (the walk tilts
  its hips, 31° from the idle's at its first frame: its chest's local rotation alone would lean the idle's wrong),
  turned by the idle's own chest motion (its breath). Hips, legs and head the idle's: no bob.
  Measured against the walk on the rig: the hands 0.44 m apart (the walk's 0.43-0.45) and within
  2 mm of the walk's mean against `spine_03`; the loop closes (0 mm).
- **The checks** (`clipCheck.py`, `.cache/runs/p386s3-gapClips.log`): the three clips' joins 0
  mm at both ends, no root motion, the feet still; the 24 movement clips' reports identical to
  the last build's. The encode (`checkUalPlayback.py gap`): within 0.44 / 0.42 / 0.72 mm (draw,
  holster, carry) on the UAL skeleton, 0.35 / 0.40 / 0.56 mm on the MPFB human's (the old clips'
  worst, `Jog_Stop_L`'s 2.7 mm, as before).
- **The sheets** (`--renders`): `buildUalHumanoid.py`' `render_gap_sheets` imports the toolkit's
  pistol and puts it in the holster or the hand per frame as the grips say (`gapClips.sheet_props`;
  `render_clip_sheets` takes a `place` hook), removed before the .blend's save; looked at from the
  side and the front: the reach to the hip, the pull, the lift, the left hand meeting the pistol
  at the aim, the holster the reverse; the carry idle beside `Walk_Carry_Loop` on the same
  mannequin.
- **The MPFB human** (`buildMpfbHuman.py clips`): `mpfbHumanGapClips.glb` with the three (its
  renders `GAP_RENDER_POSES` get them); `mpfbHumanClips.glb` came out byte-identical. **Its hand
  reaches the UAL rigs' holster** (retargeted, scaled), while its own `holsterR` is 4.5 cm further
  out (section 2 widened it for its thigh): the pistol will shift a few cm at its `grip` switch
  on that rig. Section 6 looks; a holster fitted per rig is p400's hand IK.
- **In the engine** the draw's hand reaches where the idle's hips hold the holster; on the move
  the holster follows the base's hips while the reaching hand is the upper layer's (`MESH`), so
  the hand meets the pistol only roughly while walking (section 6 looks; p400's hand IK).
- **Encoded** (`yarn assets`): `ualHumanoid_gapClips` 537 KB (its budget 0.55 → 0.6 MB),
  `mpfbHumanGapClips` 607 KB (0.6 → 0.7 MB: it was over), the budgets ~10 % over as before. The
  gap clips' import JSON has no keep list (every clip of the GLB is kept): nothing to add there.
  The dev server running meanwhile encoded the first build too; the full run pruned it.
- **`set_hand_ik`** takes a subset of the hands (`GetUp_Front` passes both: unchanged).
- **Docs:** the gap clips' import JSON description, `animations/CREDITS.md`, the root
  CLAUDE.md's toolkit `animations/` line and the Hub's Toolkit page (27 clips; `yarn hub:build`
  passes). `yarn test` 715 files.

As built (section 4, 2026-12-15):

- **The graph** (`humanoidLocomotion.animGraph.json`, by a one-off script and prettier, as
  section 2): `stance` gets `CARRY_ONE_HAND` fifth; the Vars `upperOn`, `oneHandOn` (BOOL); the
  mask `upperOneHand` (`upperBody`'s three entries, then `LEFT_SHOULDER` 0); the layers `base`,
  `upper`, `upperOneHand`, `impact`. The description's upper-layer sentences rewritten for the
  machine.
- **`upper`'s machine** (U10; `relaxed` and its slot `upperIdle` gone): `holstered` (the entry,
  `unarmedIdle`, writes `upperOn` false), per stance with a draw (`pistol`, `rifle`) `<s>Equip`
  (`ONCE`) → `<s>Idle` → `<s>Unequip` (`ONCE`), each writing `upperOn` true, so the holster plays
  out at weight 1 after `UNARMED` and `holstered` eases the layer out; `carryIdle` without either.
  Its weight `upperOn && !fullBody`, still `weightBlendTime` 0.25. The rows: `holstered` →
  `<s>Equip` on `stance == '<S>'`; `<s>Equip` → `<s>Idle` at its end (`exitPhase` 1); `<s>Equip`
  or `<s>Idle` → `<s>Unequip` on `stance != '<S>'`; `<s>Unequip` → `holstered` at its end only
  (a stance asked back mid-holster waits for it); `holstered` ↔ `carryIdle` on `CARRY`. **One row
  U10 didn't name:** `pistolEquip` → `holstered` on `stance != 'PISTOL' && phase < 0.32`
  (priority 1): a draw let go of before the hand takes the pistol (its grip at 0.333) goes back
  to the idle's arms, not through a holster of a pistol still in its holster. The rows into a
  clip that starts where the last one ends (the end rows, `holstered` → a draw) are 0.15 s
  `INERTIALIZE`, the others 0.2 s. A switch between two stances is the holster, then the draw (one
  frame in `holstered` between: the layer eases down 1/60 × 4 before the draw turns it back on).
- **`upperOneHand`** (U9): `MESH`, the mask `upperOneHand`, weight `oneHandOn && !fullBody`, 0.25
  s; `holstered` (`unarmedIdle`, `oneHandOn` false) ↔ `carryOneHandIdle` on `CARRY_ONE_HAND`,
  0.2 s `INERTIALIZE`. While it's on, `upper` is in `holstered` (off), and the other way round.
- **The sets** (`buildHumanoidLocomotion.ts`): the base table fills `unarmedIdle`, `pistolIdle`,
  `pistolEquip`, `pistolUnequip`, `rifleIdle`, `rifleEquip`, `rifleUnequip`, `carryIdle`,
  `carryOneHandIdle` with a bare `Idle_Loop`. `SlotClip.notifies` (`[name, time, role]`: a notify
  that isn't a plant). `STANCE_SLOTS`: `pistol` (`pistolIdle` `Pistol_Idle_Loop`, `pistolEquip`
  the gap clips' `Pistol_Draw` with `grip` at 0.333 s, `pistolUnequip` `Pistol_Holster` with
  `grip` at 0.8 s, both at `RIGHT_HAND`, `minWeight` left at 0: section 3's frames 10 and 24 at
  30 fps), `carry` (`carryIdle` the gap clips' `Idle_Carry_Loop`), `carryOneHand`
  (`carryOneHandIdle` `Idle_Lantern_Loop`); `STANCE_FACTS` names each one's Fact. New files
  `humanoidCarry`, `humanoidCarryOneHand` and their `Mpfb` copies (8 files in all); the sets'
  descriptions say they go on under the stance's name. No scene lists the carry sets yet
  (section 6); the gather checks them all (every set file is read, its clips and notify times
  against the manifests) and passes.
- **The showcase:** the pistol set goes on under `'pistol'` (Phase 1's `'stance'` gone); nothing
  else, so for now the pistol jumps to `weaponR` at the Fact's change while the draw plays
  (section 6 moves it on `grip`). Not looked at, and `yarn verify:scenes` not run: section 6.
- **Tests:** `humanoidLocomotionGraph.test.ts` (the four layers by name; both masks, the one-hand
  mask's roles on the three rigs; both weights on their Vars and the gate, every AnimState's
  `upperOn` / `oneHandOn`; the machine: the entries, each AnimState's slot and the `ONCE` ones,
  the draw and the holster per stance, a draw let go of before and after the grip, the carry, a
  switch pistol → rifle, pistol → carry, carry → pistol, pistol → one-hand carry and back on the
  one-hand layer; `fireAt` runs a layer's rows at a phase, its `exitPhase` rows too), and
  `buildHumanoidLocomotion.test.ts` (the eight files; each stance's slots only the upper layers',
  the same on both libraries but the gap clips' import; the base filling every upper slot with
  `Idle_Loop`; the three sets' clips and the grips). `--check` passes; the gather passes
  (`generatedAppData.json` written again: the development data has every set); `yarn test` 715
  files; `tsc` and lint clean.
- **For section 6:** a notify (and a clip event) is told only while its layer's weight is over 0
  (`advanceLayer`), so a draw or a holster under a full-body AnimState (a roll) tells no `grip`:
  the app should place the pistol by the AnimState too (in hand in `pistolIdle`, holstered in
  `holstered`), not by the notify alone. A settle (a new instance, one shown again) starts
  `upper` in `holstered`, so a copy shown armed draws again (`locomotionArmed`: the draw is over
  by the probe's 2 s).
- **For section 5:** until the rifle has clips, `rifleEquip` and `rifleUnequip` play `Idle_Loop`
  `ONCE` (2.5 s each). If the gate fails, the rifle's draw and holster rows go (`holstered` ↔
  `rifleIdle`, as the carry) or stay for an app's set; the verdict decides.
- **Docs:** the root CLAUDE.md's build command and toolkit `animations/` lines, the Animation
  CLAUDE.md's toolkit graph (the upper layers) and locomotion row, the build script's header.

As built (section 5, 2026-12-15): **the rifle gate fails** (U8).

- **The download** (KayKit Character Animations 1.1, its `License.txt` CC0, in the gitignored
  `src/toolkit/animations/kaykitRanged/source/raw/`): glTF and FBX clip files per rig
  (`Rig_Medium`: CombatMelee, CombatRanged, General, MovementAdvanced, MovementBasic, Simulation,
  Special, Tools; `Rig_Large`: no ranged file) and the mannequins `Mannequin_Medium` /
  `_Large`. Keyed at 30 fps; each file has a `T-Pose` clip.
- **The listing** (`.cache/runs/kaykitList.ts`, scratch, `@gltf-transform/core`; its output
  `.cache/runs/kaykitList.log`): `Rig_Medium` has 23 joints: `root`, `hips`, `spine`, `chest`,
  `head`, per side `upperarm`, `lowerarm`, `wrist`, `hand`, `handslot` (a weapon bone in the
  fist), `upperleg`, `lowerleg`, `foot`, `toes`. No clavicles, neck or fingers. Stylized: the
  hips at 0.41 m and the head at 1.24 m (the UAL's at 0.92 and 1.57), and arms of about the UAL's
  length in metres. The ranged file's 19 clips: `Ranged_1H_Aiming` / `_Reload` / `_Shoot` /
  `_Shooting` (1.07-1.6 s), `Ranged_2H_Aiming` (1.6 s), `_Reload` (1.6), `_Shoot` (1.07),
  `_Shooting` (1.07), the bow's six and the magic's five. Beside them, `Running_HoldingRifle`
  (0.8 s, MovementAdvanced). **No equip, unequip or relaxed rifle idle**: `Ranged_2H_Aiming` is a
  raise from a relaxed first frame to an aim held from 0.3 s, and every two-hand clip keys
  `handslot.r` (the weapon's place in the fist moves during the clip).
- **On KayKit's own rig** (`.cache/runs/kaykitGate.py kaykit`, a background Blender, a scratch
  box rifle about 1.07 m long on `handslot.r`: its barrel along the slot's +x and its top along +y,
  which point ahead and up in the aim): the rifle is held at the right side of the chest, pointing
  straight ahead. The left fist rests in front of the sternum **0.285 m from the handguard** in
  every held frame of the aim, the shot and the shooting loop. The reload brings it to 0.23 m at
  its nearest. `Running_HoldingRifle` carries the rifle at the hip one-handed (0.17-0.22 m off).
  A chibi's hold: the chunky stylized weapons KayKit's characters carry cover part of the gap.
- **The retarget** (`kaykitGate.py retarget`, `retarget.py` with a map for `Rig_Medium`: the
  trunk, head, limbs and toes by name, `spine_02` and `neck_01` sharing, the clavicles at rest on
  `spine_03`; the right hand from `handslot.r`, its correction chosen so that `weaponR` puts the
  rifle where KayKit's slot does; the fingers keyed to `Pistol_Idle_Loop`'s first frame, a closed
  right hand and a cupped left; the hips scaled 2.26) onto Quaternius' mannequin, exported to a
  scratch `ualHumanoid_rifleClips.glb`. The MPFB human's then came from that GLB through
  `buildMpfbHuman.py`'s own retarget (a scratch copy, `.cache/runs/mpfbRifle.py`, writing to the
  scratchpad only). The rifle points where KayKit's does: yaw 1°, pitch within ±3° in the held
  aim.
- **Measured** from the exported GLBs alone (`.cache/runs/kaykitMeasure.py`: the left palm, the
  hand bone and the middle finger's base averaged, against the handguard's underside, 0.24-0.56 m
  ahead of the grip): in the held aim and the shot, **0.43 m on the UAL skeleton, 0.39 m on the
  MPFB human**. In the reload, 0.40-0.58 and 0.33-0.51 m. In `Running_HoldingRifle`, 0.28 and
  0.27 m. Never on the rifle.
- **Seen** (the sheets, front, right side and above, KayKit beside the UAL mannequin and the UAL
  mannequin beside the MPFB human): on a body of human proportions the hold reads as wrong. The
  right arm holds the rifle out at shoulder height beside the body, not shouldered, and the left
  hand floats palm-up in front of the chest.
- **Why it fails:** making it pass would mean the left arm put on the handguard by IK and the
  right arm brought in to the shoulder, in every clip, on the control rig as the gap clips are,
  plus a scripted equip, unequip and relaxed idle. That is every clip of the set remade by
  script, KayKit adding only the timing of a shot and a reload. The off hand on the weapon is
  p400's hand IK.
- **So, by U8's fail path:** the toolkit ships unarmed, pistol and the two carries. No rifle prop,
  no `rifleBack` socket, no `humanoidRifle*` sets and nothing from KayKit in the repo; the download
  stays local and gitignored. `RIFLE` stays in `stance`, and the graph's `rifleEquip` →
  `rifleIdle` → `rifleUnequip` rows stay. An app's rifle set (draw, idle, holster under
  `'rifle'`) gets the same machine as the pistol with nothing changed. Without one, the three
  slots are the base's `Idle_Loop`: harmless to the look, but the draw and the holster then take
  `Idle_Loop`'s 2.5 s each, which Phase 6's Hub text says (fill all three slots, or don't set
  `RIFLE`). The Hub's walkthrough is the pistol. Section 6's showcase switches pistol → carry, not
  rifle.
- **Nothing committed but this plan.** The scratch scripts and the logs are in `.cache/runs/`
  (gitignored); the renders and the scratch GLBs were in the session's scratchpad.

As built (section 6, 2026-12-15):

- **The stance clock** (`animationShowcaseStances.ts`, its test `animationShowcaseStances.test.ts`):
  `getLocomotionStance(seconds, isArmedFirst)` turns every `LOCOMOTION_STANCE_SECONDS` (12) of the
  frame clock through `UNARMED`, `PISTOL`, `CARRY`, `CARRY_ONE_HAND`, apart from the legs' loop;
  `?animationShowcaseArmed=true` starts it at `PISTOL`. The script's `getLoop` (Phase 1's arming
  every second loop) is gone from `animationShowcaseLocomotion.ts`.
- **The row** (`animationShowcase.ts`' `showLocomotionRow`): once a copy's graph answers, its
  library's three stance sets go on under their names (`pistol`, `carry`, `carryOneHand`; the scene
  JSON lists the carry sets now), then `setAnimationFact(…, 'stance', …)` at each turn. The label:
  `name: <base AnimState>`, then a line with the stance and the upper layers' AnimState
  (`pistol · pistolIdle`, `unarmed · pistolUnequip`; none unarmed and holstered), the feet, the leg.
  The first try put the stance in the first line, `name (pistol · pistolIdle): idle`: the two
  copies' labels met in the scene runner's frame.
- **The items**, per copy: the pistol (as section 2's; its mesh entity, the one with the
  `BONE_SOCKET`, is `<character id>:pistol/Pistol`, the GLB's node), a crate (a 0.38 × 0.3 ×
  0.32 m box, `animationShowcaseCrateGeo`, `animationShowcaseCrate`) and a lantern (0.12 × 0.2 ×
  0.12 m, `animationShowcaseLanternGeo`, `animationShowcaseLantern`), both made hidden. An
  `onAnimationNotify` listener moves the pistol to `weaponR` on `Pistol_Draw`'s `grip` and to
  `holsterR` on `Pistol_Holster`'s; each frame also places it by the AnimState (section 4's note:
  a notify under the full-body gate isn't told): `weaponR` in `pistolIdle`, `holsterR` outside the
  draw and the holster. The crate at `carryFront` while `carryIdle` plays, the lantern at `carryR`
  0.14 m down while `carryOneHandIdle` does, else detached and hidden. An item is attached again
  only when its socket changes.
- **The look** (WebGPU in the Windows Chrome, AMD RDNA 3; scratch scripts in `.cache/look/`:
  `p386p2s6.mts` (a frame log of each copy's upper AnimStates and items, close-ups at times),
  `p386p2s6grip.mts` (per frame of the draw and the holster, the distance and angle between the
  `weaponR` and `holsterR` sockets, the switch frame marked), `p386p2s6gate.mts` (a whole loop,
  close-ups at each full-body AnimState under a stance and at the one-hand carry's jog and
  sprint)). On both copies the frame log runs the round as scripted: the draw, the pistol in
  `weaponR` 0.34 s in, `pistolIdle`; at the switch the holster, the pistol in `holsterR` 0.81 s
  in, `holstered` for a frame, `carryIdle` with the crate; the one-hand carry with the lantern;
  everything hidden at unarmed. No console error. The fits (section 2's `carryFront` and `carryR`
  untried until now) need no change: the crate between the hands (the MPFB human's right hand at
  its side), the lantern under the fist with the left arm swinging free at the walk, the jog and
  the sprint.
- **The grip, measured** (the socket gap at the switch): the mannequin's draw at a stand
  **0.2 cm, 0°** (the hand on the holster from 1.81 to 1.95 s, the grip inside it); its holster
  walking 4.9 cm, 7°. The MPFB human's draw at a stand **10.6 cm, 2°**: its hand stops there for
  the same frames, so the time is right and the place isn't. It reaches where the UAL rigs'
  holster is, inside its wider thigh (section 3's note), and its own `holsterR` is out from it.
  Its holster walking 4.7 cm, 35° (the base's hips against the masked upper body, section 3's
  note). Left for p400's hand IK; a holster moved in would put the pistol in the thigh.
- **The full-body gate** (`landHard`, `tumble`, `tumbleBrace`, the get-ups, `slide`,
  `slideExit`): the upper layers at 0, the arms the base's. The items stay in their sockets, as
  the upper AnimState does: the pistol and the lantern ride their hand through a tumble, the crate
  stays on the chest while the hands go to the floor (a hard landing, the slide).
- **`yarn verify:scenes --only animationShowcase`** against the baseline recorded before
  section 1: no probe hash or character path changed. Every run fails the system order
  (`boneSocketSystem@-0.45` added, section 1), every `debugger` run the `animationControls` shot
  (each locomotion copy's instance line a line longer with section 4's `upperOneHand off`, the
  entity ids 6 higher: the items), and `locomotionArmed`'s snapshot (the pistol in hand, the
  label). `locomotion` (unarmed at the probe) unchanged. Recorded again (`--update`).
- **Tests and docs:** `animationShowcaseStances.test.ts`; `tsc` and lint clean; the Animation
  CLAUDE.md's locomotion row (the stance clock and the items, for Phase 1's arming);
  `scenes.config.ts`' note on `locomotionArmed`.

As built (section 7, 2026-12-15):

- **`yarn test`:** 716 files pass (7207 tests, 1 skipped).
- **`yarn verify:scenes --only thirdPersonGymScene,exampleCharacter`:** all 13 runs fail on one
  line only, the system order (`APP_RENDER_SYNC: added boneSocketSystem@-0.45`, section 1's,
  in every world; the showcase's runs failed on it in section 6). The probe hashes, the character
  path hashes (the gym's `20deb1d7`, the example's `48892fe7`), the snapshots and the gym's
  debugger shots pass. Recorded again (`--update`, 13 runs).
- **`yarn verify:baselines`:** the API's additions are section 1's (`aekasha/animation` exports
  `attachToBone`, `detachFromBone`, `AttachToBoneOptions`, `BoneSocketData`, `BoneSocketOffset`,
  `RigSocketDef`; the rest `@internal`), the docs 100 %. The bundle: `animationShowcase.js` 8.9 →
  11.0 kB gzip (section 6's stance clock, items and listener); the main bundle's app group 49.98
  → 50.82 kB gzip, `generatedAppData.json` (the showcase's carry sets, the rigs' sockets, the
  pistol, crate and lantern); the lazy chunk `AnimGraphSceneData.js` named `AnimGraphSeam.js` by
  Rollup now (the same three modules, 1884 → 1964 B). The embeds' main files +31 B (the
  kernel's `BONE_SOCKET` key and the stage's order), recorded with the rest; no debug code in any
  build. Recorded (`--update`).
- **Docs:** the Animation CLAUDE.md's toolkit graph line says there's no rifle set (U8's gate)
  and what `RIFLE`'s slots play until an app fills them. The root CLAUDE.md's toolkit lines (the
  pistol, the rigs' sockets, the 27 gap clips, the stance sets) were current from sections 2-4.
  `readme.md` (not in the section's list; the root's Workflow asks for it with a new toolkit
  asset): the Animation feature's `attachToBone` and sockets, the pistol among the models and the
  CC0 assets, the 27 gap clips, the graph's upper body in a stance.

### Phase 3: Aim offsets — done

The pistol's aim over the locomotion: the library's three pitch poses on an additive `aim` layer
(U14), the yaw an `AIM_YAW` pose modifier on the spine against the visual (U13), the Facts
`aimYaw` and `aimPitch` from a point (`getAimAngles`, U16), the legs turning with the body (U15);
checked on the showcase's row aiming at a moving target on both models.

Sections, each stopped for review:

1. **`AIM_YAW`, `getAimAngles` and the blend axes, engine (U13, U14, U16).** `AnimAimYawDef` in
   `AnimModifierDef`'s union with its JSDoc, `AnimationSchema.ts`, `PoseModifierCompile.ts` (the
   roles `SPINE_1` and optional `SPINE_2`, `SPINE_3`; the `yaw` value's slot by `numericValue`;
   `maxAngle` 0-180°, default 90; the `layer`), `ANIM_MODIFIER.AIM_YAW` and its `MODIFIER_VALUE`
   slots (the turn, and the aim against the visual before the clamp), `PoseModifiers.ts`'
   `applyAimYaw` (the drift out, the clamp, × the weight × the layer's `LAYER_VALUE.WEIGHT`, the
   spine bones turned about the root's up in even shares by `writeChainMesh`, `writeYawed` and
   `writeLocalRotation`, no double across a call), the Animation section's modifier row
   (`formatModifier`: the turn, the aim, "clamped"), and the gather's modifier roles if
   `getAnimGraphModifierRoles` doesn't read `ANIM_MODIFIER_ROLES` already; `getAimAngles` in
   `AnimGraphApi.ts` and the entry; the compile's blend axes through `numericValue`. Tests:
   `PoseModifiers.test.ts` (on the test humanoid: the last spine bone turned by the whole angle in
   the root's space and the hips and legs untouched, the drift taken out, the clamp, the weight
   and the layer's applied weight, a rig without `SPINE_2` and `SPINE_3`, after an
   `ORIENTATION_WARP` the chest at the aim and the hips at the move), `AnimGraphCompile.test.ts`
   (the problems, an axis expression and its value), `AnimationSchema.test.ts`,
   `_dbg__AnimationSection.test.ts`, `getAimAngles`' test (a point ahead, left and up; a drift; a
   turned, mounted and scaled root; a bone not found). The Animation CLAUDE.md (Pose modifiers,
   the entry's list, the value expressions' list).
2. **The poses measured and the toolkit graph (U14, U15).** A scratch script (as Phase 2's
   `socketFit.ts`: the GLBs through `@gltf-transform/core`) reading the pistol's barrel through
   `weaponR` in `Pistol_Idle_Loop` (over its loop) and in the three aim poses, on the UAL rig and
   on the MPFB human: each one's yaw and pitch in the rig's frame, and the left hand's place
   against the right in each (whether the poses keep the idle's two-hand hold); the blend points'
   `at` and the yaw's offset from them, in the plan. The graph: the Facts `aimYaw` and
   `aimPitch`, the Var `aimOn` in every `upper` AnimState's `onEnter`, the layer `aim` after
   `impact`, `AIM_YAW` after `ORIENTATION_WARP`, the description's aim sentences.
   `buildHumanoidLocomotion.ts`: the base table's `pistolAimUp`, `pistolAimNeutral`,
   `pistolAimDown` (`Idle_Loop`), the pistol sets' three poses. Tests:
   `humanoidLocomotionGraph.test.ts` (the five layers by name; `aim`'s blend, space, mask and
   reference; its weight in each `upper` AnimState and under the full-body gate; `off` ↔
   `pistolAim` by the stance; every `upper` AnimState writing `aimOn`; the modifier's place, layer
   and yaw), `buildHumanoidLocomotion.test.ts` (the pistol sets' poses, the base's idles);
   `--check`, the gather.
3. **The showcase.** Each locomotion copy gets a target marker (a code mesh, as the crate), moving
   on the frame clock in the world around it: about 6 m out, its yaw within 80° of the facing the
   script holds, its pitch over the poses' range. While the copy is armed, its `aimYaw` and
   `aimPitch` come from `getAimAngles` each frame and the label shows them; unarmed, the marker
   hides. Checked by eye on WebGPU on both models over the stance clock's pistol turn and
   `locomotionArmed`: the idle, the walk, jog and sprint rings, the starts' turns (the target out
   of range: the clamp), the turns in place, the crouch, the jumps, and the full-body gate's fade.
   The barrel's miss is logged per frame per leg (the line from the pistol's muzzle point along
   its barrel against the target). Tuned there: `maxAngle`, the aim layer's mask (the
   `upperBody` spine's 0.3 / 0.6 / 1, or a mask of its own), the blend time, and `from`.
   `yarn verify:scenes --only animationShowcase` (`locomotionArmed` recorded again with the aim;
   the system order unchanged; the debugger's Animation tab shot with the new layer), the row's
   tests.
4. **The checks and the plan:** `yarn test`; the gym's and the Character example's baselines
   (`yarn verify:scenes --only thirdPersonGymScene,exampleCharacter`: unarmed, the aim layer and
   the modifier at 0, so the probe hashes and path hashes unchanged, and the gym's Animation tab
   shot with `aim off` within or past its tolerance); `yarn verify:baselines`; the Animation
   CLAUDE.md's toolkit graph and locomotion row; the plan's As built.

As built (section 1, 2026-12-15):

- **`AIM_YAW`** as U13: `AnimAimYawDef` (on the entry), its schema shape, `ANIM_MODIFIER.AIM_YAW`
  4, `MODIFIER_VALUE.AIM_TURN` (the turn) and `AIM_ANGLE` (the aim against the visual before the
  clamp), `ANIM_MODIFIER_ROLES.AIM_YAW` (the gather's role counts read that table, so nothing
  there changed), `CompiledAnimModifier.yawSlot` by `numericValue` (a name or an expression; a
  layer's built-ins refused), `maxAngle` default 90° for this type. `applyAimYaw`: each spine
  bone's local rotation set against its parent's mesh rotation from before the turn, so the shares
  add (an unmapped bone between two, the MPFB rig's `spine03`, included); no double crosses a call.
- **The debugger:** the modifier's row "weight 1.00 · chest 57.3° left (aim 57.3° left)", and
  ", clamped" past `maxAngle`.
- **`getAimAngles(entityId, target, out, { role?, bone?, world? })`** as U16, with `role` and
  `bone` options as `attachToBone`'s (`bone` a name or an index, over `role`; default role
  `SPINE_3`) in place of U16's `from`, and `AimAngles` / `GetAimAnglesOptions` on the entry.
  Three-free: the bone's place is its `worldMatrices` translation in the skin frame, the direction
  is taken back by the frame's transpose (a rotation and a uniform scale). **The drift is added
  back only when the skin frame isn't the root:** a skinned instance's skin frame is its first
  skinned mesh, which the presentation (mount, drift, tilt) places; an instance drawn at its root
  (the test rig, a prop) is in the body's frame already, and adding the drift there was wrong.
- **The blend axes** through `numericValue` (U14).
- **Tests:** `PoseModifiers.test.ts` (5: the shares with the hips and feet kept, the clamp and the
  wrap, the weight and the layer's applied weight, the drift, after an `ORIENTATION_WARP`, one
  spine bone), `AnimGraphCompile.test.ts` (the compiled values, the problems, a blend axis
  expression and a refused one), `AnimationSchema.test.ts`, `_dbg__AnimationSection.test.ts` (the
  row, clamped), a new `AnimGraphApi.test.ts` (`getAimAngles`: ahead, left and up, behind; a moved,
  turned and scaled root; a skin frame turned by the drift, and an `AIM_YAW` fed its yaw landing on
  the point within 0.05°; the root as the frame; by name, index and role; the refusals).
  `yarn test` 717 files (7217 tests); `tsc`, lint and the docs ratchet (100 %) clean; the gather
  wrote `.schemas/animGraph.schema.json` again, the generated data unchanged.
- **Docs:** the Animation CLAUDE.md (the entry's list, the value expressions, Pose modifiers'
  `AIM_YAW` and `getAimAngles`), the root CLAUDE.md's `animation()` line.

As built (section 2, 2026-12-15):

- **The measure** (`.cache/runs/aimPoses.ts`, scratch, `@gltf-transform/core`; its output
  `.cache/runs/aimPoses.log`): each character posed by the clip at a time, the pistol put in the
  right hand by the rig JSON's `weaponR`, the barrel (the pistol's +z) read in the rig's frame.

  | | barrel yaw | barrel pitch | left hand on the pistol |
  |---|---|---|---|
  | `Pistol_Idle_Loop` (6 times over its loop) | 6.6° left | 4.7° | yes |
  | `Pistol_Aim_Neutral` | 6.6° left | 4.7° | yes |
  | `Pistol_Aim_Up` | (near vertical) | 83.4° | yes |
  | `Pistol_Aim_Down` | (near vertical) | −81.1° | yes |

  The same on both UAL mannequins; the MPFB human's within 0.1°. **The neutral is the idle's first
  frame** (its barrel, chest and left hand match it to the print's rounding), and the idle's
  barrel holds still over its loop (its hands are on IK; only the chest breathes), so the additive
  against the neutral should put each pose's barrel on the idle; section 3 measures it in the
  engine, where the mask's spine weights and the blend's nlerp between 79° steps may leave a few
  degrees. Every pose keeps the two-hand hold: the left hand within 4 cm of where it is in the
  idle against the pistol. The chest's own +z faces 38° right (a bladed stance), and the barrel's
  line runs 26-28 cm right of `SPINE_3` (section 3 measures its miss and tries `getAimAngles` from
  the right hand).
- **The graph** (`humanoidLocomotion.animGraph.json`, by a one-off script and prettier): the Facts
  `aimYaw` and `aimPitch` after `stance`; the Var `aimOn` in every `upper` AnimState's `onEnter`
  (true in `pistolIdle` and `rifleIdle`; the one-hand layer's don't write it); the layer `aim`
  last, as U14, its blend's points at −1.415, 0.082 and 1.456 rad, its rows `off` ↔ `pistolAim`
  0.25 s `CROSSFADE`. **Both aim AnimStates play at speed 0** (U14 said `off` only): the poses are
  still, and a character without the pistol set (its slots the base's `Idle_Loop`) would otherwise
  add the idle's breathing against its first frame. `AIM_YAW` after `ORIENTATION_WARP`,
  `layer: 'aim'`, its yaw `aimYaw - 0.115` (6.6°), `maxAngle` the default 90°. The description's
  aim sentences.
- **The sets** (`buildHumanoidLocomotion.ts`): the base table's `pistolAimUp`, `pistolAimNeutral`,
  `pistolAimDown` (`Idle_Loop`), the pistol set's three poses; `humanoidLocomotion*` and
  `humanoidPistol*` written again, the carry sets unchanged.
- **Tests:** `humanoidLocomotionGraph.test.ts` (the five layers; the aim's layer, reference,
  points, speed and rows; its weight and every `upper` AnimState's `aimOn`; the modifier's place,
  layer, `maxAngle` and yaw's offset; the three rigs' spine roles; the foot modifiers found by
  type, not index), `buildHumanoidLocomotion.test.ts` (the aim layer's slots and reference among
  the stances', the pistol set's poses). `--check` passes; the gather passes
  (`generatedAppData.json` written again); `yarn test` 717 files (7220 tests); `tsc` and lint
  clean.
- **Docs:** the Animation CLAUDE.md's toolkit graph (the aim), the root CLAUDE.md's stance sets.

As built (section 3, 2026-12-15):

- **The target** (`animationShowcaseStances.ts`' `AIM_TARGET` and `writeAimTargetOffset`, tested):
  per copy, against its body (the capsule's centre, 0.9 m up), on the frame clock: 4 m out on the
  ground, its yaw swinging 70° either way of +z over 9 s (toward −x for the mirrored copy), its
  pitch 12° ± 30° over 5.5 s (18° down at its lowest: 10 cm over the floor). It stays in the world's
  axes, not the body's, so the body's turns, the visual's drift and the turn clips play against
  it. **The pitch's centre moved from 10° to 12°** so its lowest stays over the floor from the
  body's centre.
- **The scene** (`animationShowcase.ts`): a red sphere per copy (`<character id>:target`, the scene
  JSON's `animationShowcaseTargetGeo`, `animationShowcaseTarget`), shown while the stance is
  `PISTOL`; each frame then the target placed, `aimYaw` and `aimPitch` from `getAimAngles(…, {
  role: 'RIGHT_HAND' })`, and a label line of its own (`aim 34° left 12° up`: beside the stance
  the two copies' labels met in `locomotionArmed`'s frame). **`?animationShowcaseStance=<name>`**
  (`parseHeldStance`) holds one stance for the visit, so a stance is seen over every leg of the
  script; the scene JSON's description says so.
- **The measure** (`.cache/look/p386p3s3.mts`, WebGPU in the Windows Chrome, AMD RDNA 3; held at
  the pistol; per frame per copy the barrel, the pistol's +z from its muzzle point, against the
  line from the muzzle to the target: the angle, the miss at the target, the signed yaw and pitch
  errors; summarized per base AnimState over the frames `pistolIdle` plays with the aim layer at 1
  and the aim within `maxAngle`).
  - **The pitch points tuned:** the first run's barrel pitched 6.8 % past the Fact above the
    neutral and 2 % below (the layer blends each bone's local rotation, and a chain of partial
    rotations doesn't turn the barrel by the pose's pitch × the weight), on both models. The ends
    moved out by those ratios, Up 1.456 → **1.549** rad (88.8°), Down −1.415 → **−1.445**
    (−82.8°); after, the barrel's pitch is within ±0.13° of the Fact in every 10° band from −20° to
    +45°, both models. The graph's test and description and the CLAUDE.md carry the points.
  - **The origin:** from the right hand (the wrist, about 8 cm under the bore) the Fact asks
    about 1° more pitch than the muzzle's line at 4 m: a parallel offset, 8-9 cm of miss at any
    distance. From the chest (the default `SPINE_3`, a 25 s run with `AIM_FROM` swapped and put
    back) 22-26 cm, its yaw 3-4° off at 4 m. The showcase aims from the hand.
  - **Over the script's whole loop** (380 s, about 106,000 frames, both models): the barrel 1.1-1.8°
    off the line on average and under 3° at p95 in every AnimState (idle, the walk, jog and sprint,
    the starts, stops and turns in place, the crouch and its turns, the air, the reach, the take-offs)
    but the pivots (p95 8-9.6°: the visual turning fast) and the 180° turns (p95 4-6°); the yaw's
    bias under 1°, the pitch's about 1° (the origin). 8,400 frames clamped (left out): the starts'
    170° turns put the target past 90° until the legs come round.
  - **The bursts:** after the jumps and the drops (the Ækasha copy here; the MPFB copy's landings
    at the same legs show none, not looked into) the barrel swings up to 25° off for about 0.3 s:
    the `impact` layer at 0.52 every time (a second run logging the impact's weight, the tilt and
    the drift: the error averages 6.6° with the impact over 0.3, 1.5° at 0). Its `Jump_Land` dip
    is additive on the whole body, the arms too (U2 put it after `upper` so the dip shows in the
    torso while armed). The drops' teleports leave a few frames up to 150° off, a frame of lag on
    a body moved 1-5 m at once.
  - **The impact under the upper layers** (after the review): a mask leaving the arms out
    (`ROOT` 1, both shoulders 0) made it worse, 15.9° on average and 32° at most: in `LOCAL` (and
    in `MESH`, where a bone at 0 keeps its local rotation too) the arms then follow the chest's
    whole dip, which `Jump_Land`'s own arm motion had partly cancelled. Reverted. Instead the layers
    are `base`, `impact`, `upper`, `upperOneHand`, `aim` (U2 changed): the upper layer's `MESH`
    override sets the chest and arms after the dip. Measured again to 270 s: with the impact over
    0.3 the barrel is 1.43° off on average, 1.93° at p95, 2.9° at most (1.49° without one), and
    the landing's bent knees show (`.cache/look/p386p3s3d/`). Unarmed nothing changes: the upper
    layers are at 0 and not combined. The graph's description and test (the layers' order, with the
    reason) say so.
  - **Nothing else tuned:** `maxAngle` 90°, the aim layer on `upperBody`'s spine, 0.25 s. By eye
    (profile close-ups every 30 s over the loop) the pistol points at the sphere on both models
    with both hands on it.
- **`yarn verify:scenes --only animationShowcase`** against the baselines committed with Phase 2:
  every probe hash, character path hash and system order passed; failed only the debugger
  configuration's Animation tab shot (all 11 variants: the `aim off` row) and `locomotionArmed`'s
  snapshot (the aim and the spheres). Looked at, then recorded (`--update`, 60 runs, no error).
  After the impact's move, again: everything passed but the Animation tab's shot in the 12
  debugger runs (the layers' order), recorded (`--config debugger --update`).
- **Tests and checks:** `animationShowcaseStances.test.ts` (the held stance, the sweep: its
  start, its distance, its swings, the mirror, over the floor), `humanoidLocomotionGraph.test.ts`
  (the tuned points); the row's tests, `tsc` and lint clean.
- **Docs:** the Animation CLAUDE.md's locomotion row (the target, the held stance, the measure),
  the points in its toolkit graph line; `scenes.config.ts`' note on `locomotionArmed`.

As built (section 4, 2026-12-15):

- **`yarn test`:** 717 files pass (7224 tests, 1 skipped); `tsc` and lint clean.
- **`yarn verify:scenes --only thirdPersonGymScene,exampleCharacter`:** 12 of 13 runs pass: the
  probe hashes, the character path hashes (the gym's `20deb1d7` with its player's jumps,
  landings and tumble, the example's `48892fe7`), the snapshots and the system orders. The gym's
  debugger run failed only its Animation tab shot (the `aim off` row), recorded
  (`--config debugger --update`). Unarmed, the aim layer, `AIM_YAW` and the impact's move under
  the upper layers change no pose.
- **`yarn verify:baselines`:** `animationShowcase.js` 11.0 → 11.4 kB gzip (the aim target and
  its label), `AnimGraphApi.js` 1.8 → 2.2 kB (`getAimAngles`), `AnimGraphRuntime.js` +198 B
  (`AIM_YAW`, within the tolerance); the API's additions section 1's (`aekasha/animation`:
  `getAimAngles`, `AimAngles`, `GetAimAnglesOptions`, `AnimAimYawDef`); the docs 100 %; both
  embeds unchanged; no debug code in any build. Recorded (`--update`).
- **Docs:** the Animation CLAUDE.md (section 1's API, section 2's aim layer, section 3's row and
  measure, the layers' order) and the root CLAUDE.md (`animation()`'s aim, the pistol set's
  poses) were current from the sections; nothing in `readme.md` names the aim yet (Phase 6's Hub
  pass covers both).
- **For Phase 6:** the Hub's Pose modifiers section gets `AIM_YAW`, the Humanoid locomotion
  section the aim layer and the impact's place, the walkthrough `getAimAngles` from the hand (the
  chest's origin misses by 22-26 cm), blend axes taking expressions, and `readme.md`'s Animation
  feature line the aim.

### Phase 4: Actions — done

Fire, reload, pick up and put down (the carries' way in and out), interact, throw, emotes; the
action request API and its events (an `animation.action` channel: start, end, cut, refused; U6,
U17-U25).

Sections, each stopped for review:

1. **Actions, engine (U17-U19).** `AnimStateDef.action` with its JSDoc, `AnimationSchema.ts`, the
   compile (the trigger check, a Phrase refused, `CompiledAnimState.action` and the graph's actions:
   each name, its trigger slot), the runtime (the waiting requests' triggers set before the
   expressions; per layer the current AnimState's action and its phase when it's left, kept by
   `enterState` and `restartLayer`; after the layers the requests taken or their wait run down, and
   the events queued: in a module of its own, `AnimActions.ts`, import-free, since the runtime is
   past its 800 lines), the seam's state (the requests' waits in a `Float64Array`, no allocation a
   frame), `AnimationEvaluate.ts`' action queue told after the notifies and its listening flag,
   `EventTypes.ts`' channel, `requestAnimationAction` and its types on the entry. Debug: the events'
   description and place (`_dbg__AnimationEventsDebug.ts`), the Animation section's Actions row (the
   waiting requests; a menu requesting each of the graph's actions), the tab's AnimState with its
   action. Tests: a new `AnimActions.test.ts` on the test character (taken: `START`; `END` at the
   end; `CUT` by a row, by entering it again, by a settle; a wait taken on a later frame; `REFUSED`
   when it runs out, and with no wait; a second request replacing the wait; paused, the wait
   waits; resolved while unheard, nothing queued; two AnimStates naming one action),
   `AnimGraphCompile.test.ts`, `AnimationSchema.test.ts`, the API's refusals,
   `_dbg__AnimationSection.test.ts`. Docs: the Animation CLAUDE.md (the definition's `action`, an
   Actions bullet in The animation graph, the entry's list), the events CLAUDE.md's channel table and
   the Hub Events page's copy of it, the root CLAUDE.md's `animation()` line.
2. **The clips (U20).** The notify frames read by a scratch script (as `actionClips.ts`) on both
   libraries; `gapClips.py`' `PutDown_Kneeling`, `PickUp_Carry` and `PutDown_Carry` (`build` reading
   `carryFront` from `ualMannequin.rig.json` as it reads `holsterR` and `weaponR`; the crate's floor
   place and the hands' grip frames in the report), into `ualHumanoid_gapClips.glb` and `.blend`
   (`buildUalHumanoid.py`, the sheets with the crate placed per frame), the MPFB human's
   `mpfbHumanGapClips.glb` (`buildMpfbHuman.py`); `clipCheck.py` and `checkUalPlayback.py`;
   `yarn assets` (the budgets); the renders looked at; the gap clips' import JSON description,
   `animations/CREDITS.md`, the root CLAUDE.md's and the Hub Toolkit page's clip counts.
3. **The toolkit graph (U21-U24).** `humanoidLocomotion.animGraph.json` (by a one-off script and
   prettier, as before): the triggers (`fire`, `reload`, `interact`, `take`, `yes`, `no`,
   `interactLow`, `throw`, `dance`, `pickUpCarry`, `putDownCarry`, `pickUpCarryOneHand`,
   `putDownCarryOneHand`, `stopAction`), the Vars `bodyAction` and `gestureOn`, the mask `gesture`,
   the layer `gesture` last, `upper`'s fire and reload (pistol and rifle) and the carry's equip and
   unequip, `upperOneHand`'s, the base's seven action AnimStates and their rows, every base
   AnimState writing `bodyAction`, the description's action sentences.
   `buildHumanoidLocomotion.ts`: the base table's action and gesture slots (the library's clips) and
   every new stance slot filled with `Idle_Loop`; the pistol sets' fire and reload, the carry sets'
   four slots each; the notifies at section 2's times. Tests: `humanoidLocomotionGraph.test.ts` (the
   six layers; the `gesture` mask on the three rigs; each action's AnimStates and trigger; every
   base AnimState writing `bodyAction`; the paths: a shot, a shot during a shot, a reload, the
   holster mid-shot; a pick-up entering both layers in one frame, cut together by a move, ending
   in the carry idle or `holstered`; a put-down, and cut before `release`; the stance alone into a
   carry; the gestures refused under the crate and a full-body action; a full-body action from
   `idle` only, unarmed only, cut by a move and by `stopAction`), `buildHumanoidLocomotion.test.ts`;
   `--check`, the gather.
4. **The showcase (U25).** `animationShowcaseActions.ts` and its test; the scene: the action clock's
   requests, the label's action line, the crate and the lantern on the floor and in the hand, the
   thrown ball, `?animationShowcaseLegs=hold`, the variant `locomotionActions`. Checked by eye and
   measured on WebGPU on both models, held and moving: every action; the shot's kick against the
   aim; the reload at the target's pitch ends; the gesture's left hand over the pistol, its way
   off and back on the grip; each pick-up's and put-down's hands against the item at `grip` and
   `release` (as Phase 2's socket gap); the two layers in step; each cut (a move mid-pick-up, a
   holster mid-shot, `stopAction`). Tuned there: the gesture's ease, the rows' durations.
   `yarn verify:scenes --only animationShowcase` (`locomotionActions` new; the others' probe and
   path hashes unchanged; the debugger's Animation tab shot with the new layer), the row's tests.
5. **The checks and the plan:** `yarn test`; the gym's and the Character example's baselines
   (`yarn verify:scenes --only thirdPersonGymScene,exampleCharacter`: nothing requested, the
   gesture layer at 0, so no pose changes; their Animation tab shots with `gesture off`);
   `yarn verify:baselines`; the Animation CLAUDE.md's toolkit graph and locomotion row; the plan's
   As built.

As built (section 1, 2026-12-16):

- **The definition and the compile:** `AnimStateDef.action` (its JSDoc, the schema's `action`, a
  non-empty string); `CompiledAnimState.action` (an index, -1 none) into `CompiledAnimGraph.actions`
  (each name once, in its first use's order) with `actionTriggerSlots`. A Fact of another kind, a
  Var, an unknown name: `no TRIGGER Fact '<name>' (an action is its trigger)`; a Phrase: `a Phrase
  isn't an action`. `defineAnimGraph`'s `CheckedAnimLayers` doesn't check the name against the
  Facts (it would take another type parameter on a public type; the compile does).
- **`AnimActions.ts`** (import-free, as section 1 said): `noteLayerSwitch` from `enterState` and
  `restartLayer` (`LAYER_VALUE.ACTION`, the 10th slot, -1 at the attach: `createLayerValues`),
  `setRequestTriggers` right after the character's Facts (before the `TIMER`s and the expressions;
  it clears `actionStarts`), `resolveActionRequests` after the layers, before the triggers clear;
  the queue filled only while `beginActionFrame` (once a frame, from `evaluateAnimation`) found the
  channel heard, told by `emitActionEvents` after the notifies. The seam: `AnimGraphInstance`'s
  `entityId` (from `AnimGraphAttachOptions.entityId`, which `setAnimationGraphAsync` passes),
  `actionWaits` (-1 none), `actionsWaiting`, `actionStarts`.
- **One rule for END and CUT** (a refinement of U19): an action's AnimState left (another entered,
  or it entered again) at or past its end (`ONCE`, phase ≥ 1) is `END`, else `CUT`; so a shot
  entered again mid-clip is `CUT` then `START` (U19's case), and one entered again at its very end
  would be `END` then `START`. A settle's restart is always `CUT`.
- **The API:** `requestAnimationAction(entityId, name, { wait?, world? })` and
  `RequestAnimationActionOptions`, `AnimationActionEvent` (in `AnimationTypes.ts` beside the clip
  event), on `aekasha/animation`; the channel in `EventTypes.ts`. Refused and warned once per
  entity, name and problem: no graph, a name no AnimState plays, a negative wait.
- **The debugger:** the events' description (`START fire (upper · pistolFire)`, `REFUSED throw`)
  at the root; the Animation section's Actions folder (Waiting, an action and a wait with "Request
  the action", Last actions: the entity's last 8 by a recorder) and its AnimState row naming the
  action (`pistolFire · action fire`). **Not the Animation tab's line** (the section's plan said
  so): the line is long already, and naming the action there would change every debugger shot
  with an action playing for little; the section shows it.
- **Tests:** `AnimActions.test.ts` (12), `AnimGraphCompile.test.ts` (the compiled actions, the
  problems), `AnimationSchema.test.ts`, `_dbg__AnimationEventsDebug.test.ts`,
  `_dbg__AnimationSection.test.ts` (the formatters). `yarn test` 718 files (7239 tests); `tsc`
  (both), lint and the docs ratchet (100 %: 229 / 229 in the graph folder, the events' 5 / 5)
  clean. The gather wrote `.schemas/animGraph.schema.json` again (the field, its definitions
  renumbered after it).
- **Docs:** the Animation CLAUDE.md (the files, the entry's list, the definition's `action`, an
  Actions bullet, the frame, the section and the channels' descriptions), the events CLAUDE.md's
  channel table and the Hub Events page's copy (`AnimationActionEvent` linked), the root
  CLAUDE.md's `animation()` line.

As built (section 2, 2026-12-16):

- **U20's carries didn't hold up, so their clips are made** (a change from U20 and U23). Measured
  on the control rig (`PickUp_Kneeling`, the probe in the session's scratch): at its grip (frame
  24) the chest is bent about 100°, so `carryFront` holds the crate 0.38 m up and tipped onto its
  front (its up along the facing); no spine puts it upright on the floor, the socket being 0.34 m
  in front of the chest. Kneeling, the shoulders are 0.73 m up, and two hands at a 0.3 m crate's
  sides (its middle, where `Idle_Carry_Loop` holds it) are 0.63 m from them, past the arm's
  0.55 m. The lantern: `carryR` on the kneel's palm-down hand lays it on its side at the grip.
  `Fixing_Kneeling` (UAL1, not kept) reaches no lower. So four clips by script, all on
  `PickUp_Kneeling`'s legs, hips and timing (`gapClips.py`' `pick_up`, specs `PICK_UP_CARRY` and
  `PICK_UP_LANTERN`, 59 frames, 1.93 s each):
  - **`PickUp_Carry`**: the crate (the showcase's 0.38 × 0.3 × 0.32 m) upright on the floor 0.65 m
    ahead, its front's heading the carry's; both arms into IK over the first 4 frames, the hands
    on the crate's sides where `Idle_Carry_Loop`'s first frame holds them (each hand against the
    crate there) at frame **23**, `chest` bent 25° further over frames 4-18 and back over 28-44;
    from frame 28 the crate carried against the chest (`spine_03`), from the floor's place at the
    lift to where `carryFront` holds it in the carry idle, on an arc 5 cm forward and 10 cm up
    (clearing the left knee); the chest and the shoulders into the carry idle's over 36-54, the
    neck and the head over 26-42 (they bent into the crate's path at frame 38), the arms back to
    FK over the last 4 frames: it ends on `Idle_Carry_Loop`'s first frame.
  - **`PickUp_Lantern`**: the same with the right hand alone, the lantern box (0.12 × 0.2 × 0.12)
    0.55 m ahead and 0.15 m right, its grip at frame **25**, the lift from 27 (the extra bend out
    over 30-46): `carryR` holds the lantern level with the wrist a hand ahead of it, so the wrist
    goes down to 0.1 m and the reach is later. The left arm stays the kneel's (the base's, under
    the one-hand mask); it ends on `Idle_Lantern_Loop`'s first frame.
  - **`PutDown_Carry`**, **`PutDown_Lantern`**: each played backwards (`put_down`), the hands
    leaving the item at frame **35** and **33** (59 − 1 − the grip). U20's `PutDown_Kneeling`
    isn't made: the lantern's put-down is `PutDown_Lantern`, and `PickUp_Kneeling` plays no
    action of its own now.
- **The crate rides the right hand: a socket `carryFrontR`** (`RIGHT_HAND`, the crate against the
  hand as `Idle_Carry_Loop`'s first frame holds it: `hold`, the report's `sockets`). From the grip
  to the end of the pick-up the crate is a fixed offset from the right hand (the hands' targets are
  the crate's), so an app attaches it there at `grip` and detaches it at `release`; in the carry
  idle the FK arms move with the chest, so `carryFrontR` and `carryFront` put it in the same place
  every frame (either serves a carry got without a pick-up). The lantern's is `carryR` already.
  `carryFrontR` is in `ualMannequin.rig.json` and `aekashaMannequin.rig.json` (from the build's
  report, -0.1468 / 0.1071 / -0.1368 m, -61.9 / 18.3 / 135.4°; `to_socket` composes it back as
  the engine does and checks it) and `mpfbHuman.rig.json` (its own, from its retargeted carry
  idle: the scratch `.cache/runs/carryGrips.ts`). **Retuning `carryFront` or `carryR` on the UAL
  rigs means making the four clips again**, and `carryFrontR` with them.
- **The MPFB human** (`buildMpfbHuman.py clips`): `mpfbHumanGapClips.glb` with the 31 (its
  renders `GAP_RENDER_POSES` get the carry's grip and lift and the lantern's grip; the feet as the
  library's `PickUp_Kneeling` retargets them, 14 mm, 0.16 m/s); `mpfbHumanClips.glb` came out
  byte-identical. Its `carryFrontR` (-0.1413 / 0.0948 / -0.146 m, -69.9 / 22.2 / 135°) is the crate
  against its hand where its own `carryFront` holds it in its retargeted carry idle, so the socket
  means the same on every rig. **Its hands hold the items low at the grips:** the retarget keeps
  the pose, and its arms are a little longer for its height, so its wrists end lower: through its
  own sockets the crate's centre is 0.06 m up (9 cm into the floor) 0.525 m ahead, the lantern's
  0.017 m (8 cm into it) at (-0.155, 0.421). Section 4 looks (the item stood on the floor and
  dropping into the hand at `grip` on that rig, or each item's floor place per rig); a hold fitted
  per rig is p400's hand IK, as the holster's 4.5 cm (Phase 2 section 3).
- **The IK aims at the deform hands** (`set_deform_hands`): the UAL rig's deform arm copies the
  IK chain's rotations only and its bones are a little shorter, so the deform wrist ended 21.7 mm
  from `hand_ik` wherever the target was in reach. Four rounds of moving the target by the hand's
  miss take it to 0. Only the pick-ups use it, so the draw, the holster and `GetUp_Front` came
  out identical.
- **The checks** (`item_check`, in the report): the right hand against the item's path while it
  holds it (the crate's 5.3 mm worst, in the switch back to FK at frames 56-57, else ≤ 1; the
  lantern's 1.5 mm at the grip, else ≤ 1), the item's floor place, and a knee's head (a 6 cm ball)
  or the skull (a 10 cm ball at the middle of `Head`) inside its box: none. `clipCheck`: no root
  motion, the feet still (≤ 2 mm/s), the ends 0 mm against `PickUp_Kneeling`'s (= `Idle_Loop`'s)
  first frame and 0.15 mm (carry) / 0.29 mm (lantern) against the idle's. The 27 clips made
  before have reports identical to section 3's build. On the GLBs, in three's composition
  (`.cache/runs/carryGrips.ts`): `carryFrontR` as the report has it, and at the grips the crate's
  centre at (0, 0.149, 0.650) and the lantern's at (-0.150, 0.102, 0.550), glTF axes, +z ahead,
  0.0° off upright: the showcase stands them there (U25) from the pick-up's `START`.
- **The sheets** (`--renders`, `.cache/runs/p386p4s2-renders/`): `render_gap_sheets` makes the
  crate's and the lantern's boxes (`item_box`) and `sheet_props` places a pick-up's item along its
  path per frame. Looked at from the side and the front: the kneel, both hands down on the
  crate's sides, the lift with the legs and the back, the crate onto the chest into the carry;
  the right hand onto the lantern and up into the lantern idle's arm held out.
- **Encoded** (`yarn assets`, the full run pruning the old outputs): `ualHumanoid_gapClips` 610
  KB (its budget 0.6 → 0.7 MB: over), `mpfbHumanGapClips` 692 KB (0.7 → 0.8 MB), the budgets about
  10 % over as before. `checkUalPlayback.py gap` (`.cache/verify/p386p4s2-playback/`): the four
  within 0.42 mm on the UAL skeleton and 0.57 mm on the MPFB human's (the worst clip still
  `Jog_Stop_L`'s 2.7 / 2.8 mm). The .blend 4.45 → 5.06 MB, the source GLB 1.85 → 2.14 MB.
- **Docs:** the gap clips' import JSON description, the root CLAUDE.md's toolkit `animations/`
  line (31 clips) and its sockets list (`carryFrontR`), the Hub's Toolkit page (31 clips; `yarn
  hub:build` passes), the build scripts' headers. `animations/CREDITS.md`'s line covers them as
  it is. `yarn test` 718 files.
- **The notifies' frames** (the scratch `.cache/runs/actionNotifies.ts`, both libraries; the same
  but where noted):

  | Notify | Clip | Frame | Time | What |
  |---|---|---|---|---|
  | `shot` | `Pistol_Shoot` | 1 | 0.033 s | the kick starts (the barrel +11°; its top, +15°, at frame 5) |
  | `magIn` | `Pistol_Reload` | 27 | 0.9 s | the left hand stops at the pistol, 9 cm from its grip (back on the grip at 42, the MPFB human's 41) |
  | `reach` | `Interact` | 22 | 0.733 s | the left hand furthest ahead |
  | `take` | `PickUp_Table` | 8 | 0.267 s | the left hand furthest ahead (the MPFB human's peak at 7, 1 cm from 8's) |
  | `lid` | `Chest_Open` | 15 | 0.5 s | the left hand lowest |
  | `release` | `OverhandThrow` | 10 | 0.333 s | the hand ahead of the head at its highest (the speed's peaks are the keys' steps) |
  | `grip` | `PickUp_Carry` / `PickUp_Lantern` | 23 / 25 | 0.767 / 0.833 s | the hands take the item |
  | `release` | `PutDown_Carry` / `PutDown_Lantern` | 35 / 33 | 1.167 / 1.1 s | the hands leave it |

  Section 3 writes them into the sets' table (both libraries the same times).
- **For section 3:** the slots `carryEquip` / `carryUnequip` play `PickUp_Carry` / `PutDown_Carry`
  (both layers), `carryOneHandEquip` / `carryOneHandUnequip` `PickUp_Lantern` / `PutDown_Lantern`;
  U20's table's `pickUpCarryOneHand` row is `PickUp_Lantern` now. The base's own `carryPickUp`
  and so on (U23's four names per carry) play the same clips.

As built (section 3, 2026-12-16):

- **The graph** (`humanoidLocomotion.animGraph.json`, by a one-off script and prettier, the
  scratch `p386p4s3Graph.mjs` in the session's scratchpad): the 14 triggers after `aimPitch`, the
  Vars `bodyAction`, `carryOn`, `gestureOn`, the mask `gesture` (`NECK` 1, `LEFT_SHOULDER` 1), the
  layers `base`, `impact`, `upper`, `upperOneHand`, `aim`, `gesture`. 13 actions compile (the
  graph's `actions`), 96 slots. The file 60 → 86 kB (the base's 42 cut rows the most of it;
  section 5's `yarn verify:baselines` measures the data's gzip). The description's action
  sentences, and its slot list names `pistolFire` and `carryPickUp`.
- **The base:** seven AnimStates after `getUpBack`: `carryPickUp`, `carryOneHandPickUp`,
  `carryPutDown`, `carryOneHandPutDown`, `interactLow`, `throw`, `dance` (each its slot of the
  same name, its action U20's, `ONCE` but the dance, **`yaw: 'HOLD'` and `height: 'GROUND'`** as
  `idle`: the visual stays while the body turns, `idle`'s turn rows after; `fullBody` true in the
  last three); every other base AnimState writes `bodyAction` false. Their rows from `idle`, after
  its own (a crouch, a move, a turn in place first), 0.2 s `INERTIALIZE`, the two-hand pick-up first
  (so with both pick-ups asked the base takes it, and the one-hand layer's guard refuses its half).
  **Each also needs `!gestureOn`** (not in U22): a throw or a pick-up asked during an interact
  waits for it, as a gesture waits for a body action (`!bodyAction`). Leaving: at the end to `idle`
  (0.2 s); **cut to where `idle`'s rows would go** (U22 said "cut"), `crouchEnter` / `crouchMove`
  on `wantsCrouch`, `move` (the Phrase's choice picks the start) on `targetSpeed > 0.3 || speed >
  0.5`, `air` (priority 1) on a fall past 0.8 m, `idle` on `stopAction`; the any-state rows as
  everywhere.
- **The guards U23 didn't hold, and what they are now:**
  - **The put-down's `carryOn`** (a new Var, true in `carryIdle` alone, written by every `upper`
    AnimState): U23's `putDownCarry && upperOn && stance == 'CARRY'` also holds while a pistol
    holsters after a switch straight to `CARRY` (`pistolUnequip` writes `upperOn` true), which
    would kneel the legs under the holster. The one-hand put-down's `oneHandOn` is exact (that
    layer has the one carry).
  - **The stance layers' pick-up rows** `pickUpCarry && bodyAction && !fullBody && !oneHandOn`
    (the one-hand's `… && !upperOn`): `bodyAction` alone is true in a throw, a dance or the other
    carry's put-down too, so a request waiting through one of them (its trigger set each frame)
    would start the upper half alone. In a pick-up's first frame no stance layer is on yet, so the
    guards hold only then. The row is the first of `holstered`'s, over a draw the stance would
    start in the same frame.
  - **The cuts go by the stance**, not the grip's phase: a pick-up's or a put-down's stance half
    cut (`!bodyAction`) goes to the carry's idle when the stance is the carry's (the app set it at
    `grip`, or hasn't cleared it at `release`), else `holstered` (U23 said `holstered` for a cut
    pick-up, which after the grip would pass a frame through `holstered` with the crate held).
  - **The end rows have priority 1:** at a pick-up's end the base's row to `idle` runs first and
    writes `bodyAction` false, so in the same frame the stance layer's end row (into the idle by
    the stance, else `holstered`) must win over the cut row.
  - `holstered` → the carry's idle by the stance alone is guarded `!bodyAction` (U23).
- **`upper`** (rebuilt by the script, its old rows unchanged): `pistolFire`, `pistolReload`,
  `rifleFire`, `rifleReload`, `carryEquip`, `carryUnequip`; `aimOn` true in the four guns'
  actions and the two idles, `carryOn` in every AnimState. The shot's rows **0.05 s `INERTIALIZE`
  from the idle too** (U24 named it for the restart only: the clip starts on the idle's first frame
  and the kick begins at frame 1), the reload's 0.15 s from the idle and 0.2 s from a shot, the
  ends 0.15 s; each shot and reload state's holster row first, so a holster wins over a shot asked
  in the same frame. A shot at a shot's end with `fire` set chains (`END` then `START`); no shot
  mid-reload (a request's `wait` takes it after).
- **`upperOneHand`:** `carryOneHandEquip`, `carryOneHandUnequip`, the carry's rows by the same
  function as `upper`'s.
- **`gesture`:** `off` (`unarmedIdle`, `gestureOn` false) and `interact`, `take`, `yes`, `no`
  (`ONCE`, each its action), in from `off` on the trigger `&& stance != 'CARRY' && !fullBody &&
  !bodyAction` (0.15 s), out at the end (0.15 s) or on `stopAction` (0.2 s), its weight eased 0.2 s
  (U21). A gesture's left hand overrides a reload's (not guarded: section 4 looks).
- **The sets** (`buildHumanoidLocomotion.ts`): the library's sets get the action and gesture slots
  (`interact` `Interact` with `reach`, `take` `PickUp_Table` with `take`, `yes`, `no`
  `Idle_No_Loop`, `interactLow` `Chest_Open` with `lid`, `throw` `OverhandThrow` with `release` at
  the `RIGHT_HAND`, the rest at the `LEFT_HAND`; **`dance` bare**: the showcase's clip player row
  registers `Dance_Loop`'s notifies in code, and a set giving others would be warned and ignored)
  and the 12 new stance slots as `Idle_Loop`; `humanoidPistol*` `pistolFire` (`Pistol_Shoot`,
  `shot` at the `RIGHT_HAND`) and `pistolReload` (`Pistol_Reload`, `magIn` at the `LEFT_HAND`);
  the carry sets (`CARRY_WAYS`) the pick-up and put-down in both layers' slots, the same clip and
  notifies in each (one signature: registered once, no warning), `grip` and `release` at the
  `RIGHT_HAND`. A carry set fills base slots now, so its description says so.
- **The notifies of a clip on two layers are told twice** (once per layer playing it: a notify is
  its playback's, `advanceLayer`, and the event names no layer), so a pick-up's `grip` and a
  put-down's `release` come twice in one frame. Harmless to an attach made only when the socket
  changes (the showcase's way); the action's `START` / `END` come once (named on the base alone).
  **Kept so** (the review, 2026-12-16): no engine dedupe; Phase 6's Hub text says it.
- **Tests:** `humanoidLocomotionGraph.test.ts` (the six layers; the actions' AnimStates per
  trigger and layer; the base actions' loop, yaw and height; the gesture layer's mask on the three
  rigs, weight and Vars; the gestures over each stance and moving, refused under the crate, a
  full-body or body action, back at the end and on `stopAction`; the shot, the shot during a shot,
  chained at its end, the reload, none mid-reload or from the draw, the holster mid-shot over a
  shot asked; the full-body actions from `idle` alone, unarmed, no gesture, a move asked winning;
  every base action's end and cuts; `bodyAction` and `carryOn` written; a pick-up on both layers
  in one frame, the guards against a waiting request, its end and cut by the stance; the put-down
  and its guard against a holstering pistol, cut either side of the release; the stance alone);
  `buildHumanoidLocomotion.test.ts` (the action and gesture clips, the stance sets' new slots, the
  plants check skipping the actions' notifies). `--check` passes; the gather passes, no warning;
  `yarn test` 718 files (7251 tests); `tsc` and lint clean.
- **Docs:** the Animation CLAUDE.md's toolkit graph line (the actions), the root CLAUDE.md's build
  command line.
- **For section 4:** the showcase places the pistol by the upper AnimState (`weaponR` in
  `pistolIdle`, `holsterR` outside the draw and the holster), so `pistolFire` and `pistolReload`
  must count as in hand; the crate at `carryFront` / lantern at `carryR` while their idle plays,
  so the pick-ups' and put-downs' AnimStates need `carryFrontR` / `carryR` between `grip` and
  `release`. The debugger shots change with the `gesture off` row.

As built (section 4, 2026-12-16):

- **The action clock** (`animationShowcaseActions.ts`, pure, its test `animationShowcaseActions.test.ts`):
  `LOCOMOTION_ACTIONS` per stance turn, as U25 listed: unarmed `interact` 2.5 s, `yes` 5, `no` 8,
  `take` 11, `throw` 12.5, `interactLow` 14.5, `dance` 16.5, `stopAction` 19.5 (a Fact: no
  AnimState names it, so `requestAnimationAction` would refuse it); with the pistol three shots
  from 3 s 0.4 s apart, a reload at 5, three shots from 7.2, an `interact` at 9; under the crate an
  `interact` at 7 (refused: the label shows it); with the lantern a `yes` at 7. Waits 0.5 s (a shot's
  0.3). The first of each turn after 2 s, so `locomotion`'s and `locomotionArmed`'s probes see what
  they saw. `isActionDue` (the scene loops the table: no array a frame), `CARRY_WAYS`,
  `CARRY_FLOOR_PLACES`, `THROW_ARC` / `writeThrowArc`, `getCarryHangShare`.
- **The stance clock's turns per stance** (`animationShowcaseStances.ts`): unarmed's seven actions
  don't fit 12 s, so `LOCOMOTION_STANCE_SECONDS` is per stance (unarmed 21 s, the others 12) and
  `getLocomotionTurn` gives the turn, its number and the time into it (a held stance's turn over
  and over); `getLocomotionStance` is its stance.
- **The carries by their actions** (`animationShowcaseItems.ts`, the items moved out of
  `animationShowcase.ts`, which is 642 lines now): `updateCopyStance` sets the `stance` Fact as the
  row's stance turns, but a carry is got by its pick-up (the Fact set to `UNARMED` first, so a
  pistol holsters, and the request's **wait 2 s**, not U25's 1 s: the holster takes 1.23 s) and
  left by its put-down (1 s). From the pick-up's `START` the item stands on the floor where the
  copy's hands take it (`CARRY_FLOOR_PLACES`, per rig, through the skin frame: the visual's frame,
  public on `AnimationData`), any item lying there before hidden; at `grip` it goes on
  `carryFrontR` / `carryR` and the Fact is set to the carry; at the pick-up's end the crate goes on
  `carryFront`. A refusal holds it at once (the Fact set straight, as before this phase), a cut
  before the grip hides it and asks again, a cut after it holds it. The put-down's `START` puts the
  crate on `carryFrontR`; its `release` (or its end, when the release went untold) stands the item
  on the floor and sets `UNARMED`; a refusal hides it; a cut before the release holds it again.
  The floor's items are hidden at the next turn. The double `grip` / `release` (section 3) changes
  nothing the second time.
- **The lantern's hang** (`CarryWay.hang`, `getCarryHangShare`): the clips carry the lantern's
  centre at `carryR` (on the floor at the grip, inside the fist in the idle: a box held up), the
  row hung it 0.14 m under the fist; so the hang eases in over the 1.1 s from the grip to the
  pick-up's end and out over the put-down's start to its release (re-attached each frame of the
  ease). No pop: at the grip it's at the socket, in the idle it hangs.
- **The pistol in hand** in `pistolFire` and `pistolReload` too (section 3's note).
- **The thrown ball** (`<character id>:ball`, the scene JSON's `animationShowcaseBallGeo` and
  `animationShowcaseBall`): from the hand's bone (the notify's `boneIndex`) at `release` along the
  visual's forward, 6 m/s ahead and 3 up under gravity, hidden after 1 s or under the floor. A
  mesh, no body.
- **The label's line** after the aim: the last `animation.action` event (`throw REFUSED`), from an
  `onEvent` listener on the channel.
- **`?animationShowcaseLegs=hold`** (`startLocomotionScript`'s `isHeld`: the first leg, a wait, for
  ever) and **`?animationShowcaseClock=<s>`** (where the stance and action clock starts: a turn's
  later part without waiting for it). The scene runner variant `locomotionActions`: held, the clock
  from 11 s, so the probe at 2 s is the throw (asked at 12.5).
- **The look** (WebGPU in the Windows Chrome, AMD RDNA 3; `.cache/look/p386p4s4.mts`: a frame log
  of the four layers' AnimStates, the action events and notifies, the items' sockets and their
  jump at a socket change, close-ups at times or after named events):
  - **Held, a round (57 s), three runs:** every action of the clock plays on both copies as
    scripted: the gestures; the throw (its `release`, the ball on its arc), `interactLow` (`lid`),
    the dance cut by `stopAction`; the draw; the shots, a shot during a shot `CUT` then `START`, the
    third's `END`; the reload (`magIn`); the interact over the pistol, the left hand off the grip and
    back; the holster, then the pick-up's `START` the frame the holster ends (base and `upper` in
    the same frame), `grip` twice, the crate's jump onto `carryFrontR` **0.1 cm** on the mannequin
    and **9.0 cm** on the MPFB human (section 2's low hold: the crate goes 9 cm into the floor for
    the 0.2 s to the lift), onto `carryFront` at the end 0.0-0.1 cm; the interact refused under the
    crate; the put-down, the crate onto `carryFrontR` at its start 0.1 cm, on the floor at
    `release`; the lantern's pick-up the frame the put-down ends, its jump at the grip 0.1 cm and
    **8.3 cm** (the MPFB human), the hang easing in; the `yes` with the free hand; the lantern's
    put-down. No console error. The MPFB human's dip is left for p400's hand IK, as the holster's.
  - **Moving, two rounds (120 s):** the gestures play over the gait; the full-body actions are
    refused while the legs move (one `interactLow` played in a wait); the shots and the reload on
    the move; the pick-ups and put-downs refused on the move and the stance set straight (one of
    each played whole, a turn's start in a wait); a lantern put-down cut by a move after its
    release (nothing to undo). One `no` refused in the first round: a hitch's long frame passed
    the clock over `yes` and `no` at once, and a gesture can't start under another.
  - **The barrel against the target** (`.cache/look/p386p4s4aim.mts`, Phase 3's measure keyed by
    the upper AnimState and the gesture, the legs held at the pistol, 60 s, both models): the idle
    **1.2-1.3°** on average as in Phase 3; with the interact over it **1.2-1.4°** (the gesture's
    neck and left arm leave the gun alone); a shot **11° on average, 18° at most, all pitch** (the
    clip's 15° kick on the aim; the yaw within 1°); the reload **36° on average, 55° at most** (the
    clip's 53° tip added to the aim, U24: kept).
  - **Nothing tuned:** the gesture's 0.2 s ease, the shot's 0.05 s and the rows' durations stay as
    section 3 wrote them. The checks were the frame log (no AnimState flickering between two) and
    stills at the events, not a frame-by-frame measure of each switch's pose.
- **`yarn verify:scenes --only animationShowcase`** against Phase 3's baselines: in all 12 old
  variants every probe hash, character path hash, snapshot and system order passed (`locomotion`
  and `locomotionArmed` see nothing of the actions by their probes); only the debugger
  configuration's Animation tab shot failed in each (0.18 %: `gesture off` on the locomotion
  copies' lines, the entity ids 2 higher, the balls). `locomotionActions` new: both copies
  mid-throw at the probe (`throw START` on the labels; the ball too small to see at 512 × 288).
  Recorded (`--update`).
- **Tests:** `animationShowcaseActions.test.ts` (the table's actions and triggers against the
  toolkit graph's, in their turns and order, after the probe; due once; the carries' actions and
  the rigs' sockets; the floor places; the ball's arc; the hang's ease),
  `animationShowcaseStances.test.ts` (the turns per stance, `getLocomotionTurn`, a held stance's).
  `yarn test` 719 files (7260 tests); `tsc` (both) and lint clean.
- **Docs:** the Animation CLAUDE.md's locomotion row (the turns, the items and the carries, the
  action clock, the ball, the label's line, the two URL parameters, the variant); the scene JSON's
  description; `scenes.config.ts`' variant with its reason.
- **For section 5:** the gym's and the Character example's debugger shots change with `gesture
  off`; the look scripts are `.cache/look/p386p4s4.mts` and `p386p4s4aim.mts`.

As built (section 5, 2026-12-16):

- **`yarn test`:** 719 files pass (7260 tests, 1 skipped); `tsc` (both), lint and
  `buildHumanoidLocomotion.ts --check` clean.
- **`yarn verify:scenes --only thirdPersonGymScene,exampleCharacter`:** all 13 runs pass: the probe
  hashes, the character path hashes (the gym's `20deb1d7`, the example's `48892fe7`, as after Phase
  3), the snapshots and the system orders. With nothing requested the actions change no pose. **The
  gym's debugger run passed too, where a failed Animation tab shot was expected:** `gesture off` is
  on its one line, but changes 0.024 % of the shot, under the debugger shots' 0.1 %. Its Events tab
  changed too (section 1's `animation.action` row, 0.096 %: just under). Compared by hand and
  recorded (`--config debugger --update`). The Character example has no debugger configuration.
- **`yarn verify:baselines` found the actions' code in the wrong chunk, fixed here:** the evaluator
  imported `AnimActions.ts`, which imports `SyncGroups.ts` and through it `SyncMarkers.ts`, so all
  three moved into `AnimationEvaluate.js` (6.8 → 8.9 kB gzip), which an app that only plays clips
  loads. `beginActionFrame` and `emitActionEvents` are now on the graph runtime's seam
  (`AnimGraphRuntime` in `AnimGraphSeam.ts`), which the evaluator calls when a graph's runtime is
  loaded, so the actions stay in the graph's lazy chunk and `AnimationEvaluate.js` is back to its
  baseline (+26 B). No behaviour changes: the gym, the example and the showcase's `locomotion`,
  `locomotionArmed`, `locomotionActions` and `graph` variants ran again after it, 33 runs, all
  passing (`locomotionActions`' label shows the `throw START` event).
- **The baselines recorded** (`--update`): `AnimGraphRuntime.js` 33.2 → 34.0 kB gzip (the actions),
  `AnimGraphApi.js` 2.2 → 2.3 kB (`requestAnimationAction`), `animationShowcase.js` 11.4 → 13.4 kB
  (section 4's items and action clock), the main chunk's app data +1.6 kB (section 3's question: the
  toolkit graph's and the sets' new JSON, +19 kB minified); the API's additions section 1's
  (`aekasha/animation`: `requestAnimationAction`, `RequestAnimationActionOptions`,
  `AnimationActionEvent`); the docs 100 %; both embeds unchanged; no debug code in any build.
- **Docs:** the Animation CLAUDE.md's toolkit graph line (the six layers' order once, the aim no
  longer called the last, `aimOn` in the guns' shots and reloads, the `RIFLE` stance's five slots),
  its Actions bullet (the seam) and the locomotion row (section 4's barrel measures with the
  actions). `readme.md` doesn't name the aim or the actions yet (Phase 6).
- **For Phase 5:** a new layer or AnimState shows in the debugger's Animation tab shots, and may
  pass unseen under the 0.1 %: compare the gym's by eye. The graph's JSON is in the first download
  (`appData`), so each AnimState added there costs bytes before the first frame.

### Phase 5: Hits and breathing — done

Additive hit reactions from any direction and by area, a breath that follows exertion, and an
additive reference per AnimState, with `rifleAim` as its second user (U26-U33).

Sections, each stopped for review:

1. **`reference` and `turn` per AnimState, engine (U27, U28).** `AnimStateDef.reference` and `turn`
   with their JSDoc, `AnimationSchema.ts`, the compile (`CompiledAnimState`'s reference kind, slot
   and time, its `turn` or `turnSlot` by `numericValue`; the layer's `hasRebase`; the problems: an
   `OVERRIDE` layer, `START` or `END` on a blend space, `turn` outside `ADDITIVE` `MESH`; a named
   slot into the graph's slots, which the gather's slot check reads). A new import-free module,
   `AdditiveRebase.ts` (the runtime and the compile are past their 800 lines): the rebase in both
   spaces, the turn, its scratch. The runtime: a `START` or `END` pose per playback, the others per
   AnimState, sampled at the attach and again when `setAnimationClipSet` changes the slot; the turn
   kept at a fresh entry (`startState`); `sampleLayer`'s one-AnimState and crossfade paths; no
   allocation a frame and no double across a call. The Animation section's layer rows show the
   turn. Tests: `AdditiveRebase.test.ts` (the rebased pose over the layer's reference combines as
   the original over its own, `LOCAL` and `MESH`; a turn of 90° and 180°; a turn of a yaw changes
   nothing), `AnimGraphRuntime.test.ts` (`END` adding nothing at a clip's end; a variant's own; an
   `INERTIALIZE`, a `FROZEN` and a `CROSSFADE` between two references without a jump when both are at
   their neutral; the turn held while its Fact changes; a swapped set's reference; a layer without
   either the same output as before), `AnimGraphCompile.test.ts`, `AnimationSchema.test.ts`,
   `_dbg__AnimationSection.test.ts`. The Animation CLAUDE.md (the files, the definition, the frame).
2. **The toolkit graph and its sets (U29-U32).** `humanoidLocomotion.animGraph.json` by a one-off
   script and prettier: the Facts `hit`, `hitYaw`, `hitArea`, `hitStrength`, `exertion`, the Var
   `hitOn`, the mask `torso`, the layers `breath` and `hit` last, `rifleAim` and its rows, the
   description's sentences. `buildHumanoidLocomotion.ts`: both libraries' sets get `hitChest`,
   `hitHead`, `hitStomach`, `hitShoulderLeft`, `hitShoulderRight`, `breathHeavy` and the three rifle
   aim slots. Tests: `humanoidLocomotionGraph.test.ts` (the eight layers in order; `torso` on the
   three rigs; each area from ahead, the sides and behind, with a drift; a hit during a hit; refused
   in a tumble, taken in a throw; the turn's value with an aim and a drift; the weights at the
   defaults 0; `rifleAim`'s reference and rows), `buildHumanoidLocomotion.test.ts`; `--check`, the
   gather. The poses in Node on both rigs, through the real graph: the chest's lean against the
   hit's direction over the idle, the pistol aimed 60° to the side and the jog, and the holds' gap.
3. **The showcase.** `animationShowcaseHits.ts` (pure, tested): a table of hits per stance turn at
   times on the frame clock, the first at 4 s (past the probes), going round the directions and the
   areas; the copy's `exertion` rising while it sprints and falling over 8 s. The scene: a small
   marker on the side each hit comes from for 0.3 s, `hitYaw` from `getAimAngles` to it, the
   label's action line showing `hit START`, and its exertion; `?animationShowcaseExertion=<0-1>`
   holds it. A scene runner variant `locomotionHits` (the legs held, the pistol, a stomach hit at
   the probe: the longest, so the frame clock's jitter stays inside it). Checked by eye and measured
   on WebGPU on both models, held and moving: each area and direction against the marker, the way
   in (no one-frame jump), a hit during a hit from the other side, over the aim, a shot, a reload,
   the crate and the lantern, a gesture; the breath at 0.3 and 1 over the idle, the aim and the
   walk. Tuned there: the 0.06 s, the breath's reference, weight and speed. `yarn verify:scenes
   --only animationShowcase` (the older variants' probe, path hashes and snapshots unchanged; the
   Animation tab's shots with the two new layers).
4. **The checks and the plan:** `yarn test`; `yarn verify:scenes --only
   thirdPersonGymScene,exampleCharacter` (nothing hit, `exertion` 0: no pose changes; the gym's
   Animation tab shot compared by eye, Phase 4's note); `yarn verify:baselines` (the runtime's
   chunk, the graph's JSON in the first download); the evaluation's time in Node on the MPFB rig with
   a hit playing against none; the leans into p990 (U33); the Animation CLAUDE.md's toolkit graph
   and locomotion row, the root CLAUDE.md's `animation()` line; the plan's As built.

As built (section 1, 2026-12-16):

- **The definition and the compile** as U27 and U28: `AnimStateDef.reference` and `turn` (no new
  public type), the schema's shapes, `ANIM_REFERENCE` (`LAYER`, `REST`, `START`, `END`, `SLOT`),
  `CompiledAnimState.reference`, `referenceSlot`, `referenceTime`, `turn`, `turnSlot`, `isRebased`, the
  layer's `hasRebase`. The problems: `only an additive layer's AnimStates have a reference`, `only an
  ADDITIVE MESH layer's AnimStates turn`, `START and END are one clip's`. A Phrase's parts take both
  (`listPhraseParts`).
- **Two modules, not one:** `AdditiveRebase.ts` (the rewrite and the turn, import-free but for
  `PoseLayers.ts`' quaternion helpers, exported `@internal` now) and `AdditiveReferences.ts` (the
  reference poses' sampling, the layers' moved there out of the runtime with its own accumulator).
  The runtime is 1,098 lines (1,039 before).
- **The turn is cheap:** turning a rotation's difference about the up is turning its axis, two
  multiplications a bone beside the rewrite.
- **The runtime:** a `START` or `END` pose on the clip's playback (`ClipPlayback.reference`), the rest
  in `AnimLayerInstance.stateReferences`, the turns read at a fresh entry in `turns`. While a
  rebased AnimState is active each active one is sampled on its own, rewritten and blended
  (`sampleRebasedLayer`); otherwise `sampleLayer` does what it did (its clip loop is
  `accumulateState` now, shared).
- **The debugger:** the turn on the layer's AnimState row ("hitChest · action hit · turned 90.0°
  left"), not a row of its own.
- **Tests:** `AdditiveRebase.test.ts` (11) and a new `AdditiveStates.test.ts` (14, in place of
  `AnimGraphRuntime.test.ts`' list: each kind in both spaces, a variant's own `END`, the three
  switches at the neutrals within 0.1°, a crossfade's halfway, a swapped slot, the turn held and read
  again), `AnimGraphCompile.test.ts`, `AnimationSchema.test.ts`, `_dbg__AnimationSection.test.ts`. With
  the rewrite switched off 10 of the 14 fail. `yarn test` 721 files (7289 tests); `tsc` (both), lint
  and the docs ratchet (100 %) clean; the gather wrote `.schemas/animGraph.schema.json` again, the
  generated data unchanged.
- **`yarn verify:scenes --only exampleCharacter,animationShowcase --config mainThread`:** 15 runs pass
  (hashes, character paths, snapshots, system orders): the split of `sampleLayer` changes no pose of
  the graphs that use neither field.
- **Docs:** the Animation CLAUDE.md (the files, the definition, the attach, an Additive AnimStates
  bullet).

As built (section 2, 2026-12-16):

- **The graph** (`humanoidLocomotion.animGraph.json`, by the scratch `p386p5s2Graph.mjs` in the
  session's scratchpad and prettier) as U29-U32: the Facts `hitYaw`, `hitArea`, `hitStrength`,
  `exertion` after `aimPitch`, the trigger `hit` before `stopAction`, the Var `hitOn`, the mask
  `torso`, `rifleAim`, the layers `breath` and `hit` last. 14 actions; the file 88 → 97 kB. Each hit
  has an any-state row and a row from itself (an any-state row never enters its own AnimState), in
  the areas' order, one any-state row to `none` at the end.
- **`none` is held at its own `START`** (speed 0; U29 didn't say): the first run found the chest
  jumping 21° for a frame as each hit ended, `none`'s idle added against the layer's default
  reference, the rest pose, while the weight eased out. The trap is in the Animation CLAUDE.md.
- **The sets** (`buildHumanoidLocomotion.ts`): the library's hits and `breathHeavy` in both
  libraries' sets, the rifle's three aim poses `Idle_Loop`; the stance sets unchanged.
- **The measure** (`.cache/runs/hitGraph.scratch.test.ts`, its output `hitGraph.txt`: the real graph,
  sets and clips on both rigs through `animationSystem` at 60 fps, two instances in step, one hit;
  over the idle, the pistol aimed 60° left, the crate and a jog; no character, so no drift):
  - A chest hit from 0°, 90°, 180° and -90° leans the chest away from there to the degree, in every
    stance and both rigs, the pistol's 60° aim included (the turn's `aimOn` term).
  - The way in: 0, 8, 16, 22, 25° over the first five frames (the clip's 29° less what the 0.06 s ease
    loses), the trigger's own frame showing nothing; the largest step in a frame 8° (chest), 14°
    (shoulder), 16° (stomach), the clips' own.
  - The peaks: the chest 25°, the head's hit 8° of chest, the stomach 60° at frame 11, the left
    shoulder 44° of twist from ahead, 30° the other way from behind (`hitShoulderRight`).
  - The left hand against the right 0.00 cm off, the feet 0.00 cm, and 0.83 s later the pose within
    0.02° of the one not hit.
- **Tests:** `humanoidLocomotionGraph.test.ts` (the eight layers; `rifleAim`; `torso` on the three
  rigs; off at the defaults; the breath's weight, reference and speed; each hit's reference, action,
  Var and end; the area by direction from every AnimState, with a drift; a tumble's refusal and a
  throw's; the turn with a drift and an aim), `buildHumanoidLocomotion.test.ts` (the rifle's slots,
  the hits' clips). `--check` and the gather pass.
- **Docs:** the Animation CLAUDE.md's toolkit graph line, the graph's own description.
- **For section 3:** a hit during a hit, the drift on a turning body and the breath weren't
  measured here.

As built (section 3, 2026-12-16):

- **The showcase** as planned: `animationShowcaseHits.ts` (pure: `LOCOMOTION_HITS`, the dart's
  place, the exertion's step and its parameter) with its test; `animationShowcaseItems.ts` lands a
  hit as an app would (`hitCopy`: the dart, `getAimAngles` to it, the three Facts, the action) and
  keeps the dart by the moving body. Two changes from the plan: a hit comes from a side of the
  **world**, not of the body, so a turning body gets every angle and `getAimAngles` does its work;
  the hits have label lines of their own (`hit START · exertion 0.4`, then `chest, 90° left`), since
  the other actions' events replaced theirs within frames.
- **The measure** (`.cache/look/p386p5s3.mts`, WebGPU, both models, the test clock: 1/60 s a frame
  and physics on `MAIN_THREAD`, so a run with the hits and one without differ by the hits alone;
  `p386p5s3cmp.mts` compares them frame by frame). Standing over a round of the stances with the
  scene's table, and over the script's whole loop (380 s) with a hit every 0.9 s, 413 a copy:
  - A chest hit leans the chest 23-25° away from its side, off it by 2° in the median. Past 20° only
    where the visual turns under the held turn (a turn in place's end at 17° a frame: 68° once; a
    pivot 23°): U28's, a flinch turns with its body. Kept.
  - No step over the clips' own: 8° a frame the chest, 14° the shoulders, 16° the stomach; a hit
    0.15 s after one from the other side 11°. The 0.06 s stays.
  - The bodies and the feet 0.0 cm moved, the left hand at most 1.1 cm off its hold (the stomach's
    bend with the pistol: the aim Facts follow the hand), 0.0 cm on the crate.
  - Refused only in the tumbles, the rolls, the hard landing and the slide (12 of 413); taken in the
    throw, the dance, the pick-ups, the crouches and the air.
  - By eye: each area and side on both models, over the aim, a reload, the gestures, the crate and
    the lantern. The stomach's 60° bend brings the crate against the mannequin's thighs: the clip's,
    a game carrying heavy things has `hitStrength`.
- **The breath tuned:** its weight is `0.7 * exertion * …` (U30 had no factor). At 1 it swung the
  chest ±12° at 37 breaths a minute, faster than the clip's own: 0.7 takes back the speed's 1.4. Now
  ±8° at 1, ±2.4° at 0.3, ±3° with the pistol aimed, the hold within 0.1 cm. Its reference (the mean
  within 0.4° of the pose) and its speed stay. By eye over the idle, the walk and the aim; the
  script's sprints bring it to 1 about 38 s in, for about 6 % of the loop.
- **Checks:** `yarn test` 722 files (7302 tests), both `tsc`, eslint, `--check`, the gather,
  `yarn hub:build`. `yarn verify:scenes --only animationShowcase`, every configuration: the older
  variants' hashes, paths and snapshots unchanged; their 13 Animation tab shots differ by the two
  new layers (`breath off · hit off`) and the entity ids the darts moved (by 2), looked at and
  recorded again with the new variant `locomotionHits`.
- **For section 4:** the Animation CLAUDE.md's toolkit graph line and locomotion row are written
  already (this section's); the gym's Animation tab shot will show the same two layers.

As built (section 4, 2026-12-16):

- **`yarn verify:scenes --only thirdPersonGymScene,exampleCharacter`**, every configuration: the
  hashes, the character paths and the snapshots unchanged (nothing hit, `exertion` 0). The gym's
  Animation tab shot passes under the 0.1 % and shows ` · breath off · hit off`, looked at. One
  shot failed, not this branch's: the Device capabilities tab's CPU benchmark scored 84 against the
  baseline's 100 on a loaded machine. Not recorded.
- **`yarn verify:baselines`, recorded (`--update`):** the first download's app data +0.7 kB gzip (the
  graph's and the sets' JSON), `AnimGraphRuntime.js` 34.0 → 35.2 kB (the rebase, the references),
  `animationShowcase.js` 13.4 → 14.3 kB; the API's 13 additions all internal (no new public name:
  `reference` and `turn` are fields of `AnimStateDef`); docs 100 %; both embeds unchanged, no debug
  code.
- **The evaluation's time** (`.cache/runs/hitTimeBundle.ts`, a production bundle in Node 22, 40
  characters on the toolkit graph, 600 frames, the least of 9 rounds; µs a character a frame):

  | | idle | + breath | + hit | + both | pistol aimed | + both | jog | + hit |
  | --- | --- | --- | --- | --- | --- | --- | --- | --- |
  | UAL, 65 bones | 14.0 | 21.0 | 25.0 | 32.7 | 33.2 | 51.9 | 19.3 | 30.7 |
  | MPFB, 164 bones | 26.5 | 47.6 | 57.7 | 78.8 | 74.6 | 127.6 | 37.0 | 68.5 |

  A hit costs 11 µs (UAL) and 31 µs (MPFB) while it plays (a third to two thirds of a second), a
  breath 7 and 21 while a body is tired; the two layers at rest 1.5 µs (their rows and
  expressions; against Phase 4's graph). A masked layer samples every bone of its clip, and `torso`
  holds 5 of the UAL rig's 65 and 69 of the MPFB rig's 164 (its face): a lead for p388, written
  there.
- **The leans** are in `p990_follow-ups-from-done-plans.md` (Characters, "Leaning into turns").
- **Docs:** the root CLAUDE.md's `animation()` line (additive AnimStates, the toolkit graph's upper
  layers). `readme.md` names neither the aim, the actions nor the hits: Phase 6's, with the Hub.

### Phase 6: Hub — done

The Hub's pages for Phases 1-5 and `readme.md`. Today no page names the sockets, the aim, the
actions, the additive references, the hits or the breath, but for the Events page's
`animation.action` row and `readme.md`'s `attachToBone`. Where each part goes, and the example, are
U34 and U35.

Sections (2026-12-16), each stopped for review:

1. **The Animation page: the layers and the aim (the engine's).**
   - **Layers and Bone masks:** `weightBlendTime` (linear, off and unsampled once at 0; a settle
     puts it at its value) in the bullets and in the aiming example; a new `#### Additive layers`:
     the layer's `reference`, an AnimState's own (`REST`, `START`, `END`, a slot at a time), `turn`
     (radians, positive left, an `ADDITIVE` `MESH` layer's only, read at the entry and held), an
     example (a flinch from its clip's `END`, turned to the hit), and the trap: an `off` AnimState
     has to add nothing, so it holds its own `START` at speed 0.
   - **Blend spaces:** an axis takes an expression too (`aimYaw - yawDrift`), not only a Fact's or
     a Var's name.
   - **Pose modifiers:** `AIM_YAW` (`yaw` against the body's facing, the drift taken out, even
     shares up the spine, the hips and legs not turned, `maxAngle` 90°, `layer` for its ease) and
     `getAimAngles`: from the hand for a gun (the chest's origin misses by 22-26 cm at any
     distance), a frame behind, `out` kept. U15's rule: the graph never turns the body, the app
     does (`intent.faceYaw`), and the turns in place follow.
   - Key APIs, tags.
2. **The Animation page: actions and sockets (the engine's).**
   - **`### Actions`** (after Transitions' and the layers' sections, before A character on a graph):
     an AnimState's `action` is its `TRIGGER` Fact, the rows say when it can play;
     `requestAnimationAction` and `wait` (the input buffer); `animation.action` heard with
     `onEvent` (`START`, `END`, `CUT`, `REFUSED`, one `END` or `CUT` a `START` while the instance
     and its graph live, after the frame's notifies); a plain trigger by `setAnimationFact`; an
     action on two layers named on one, its clip's notifies told by both. **What's the game's:**
     the body is never held (hold the intent from `START` to `END` or `CUT`), a shot's hit is the
     simulation's at its step and `shot` its flash, a thrown object is made at the step, never on
     the notify.
   - **`## Bones: sockets and attachments`** written again around `attachToBone` (`socket`, `role`
     or `bone`, exactly one; `offset`; moved by attaching again) and `detachFromBone`, a rig JSON's
     `sockets` (the mannequin's `weaponR` as the example), what's refused (a physics body), the
     instance's delete, a hidden instance; `getBoneWorldMatrix` after it, for what isn't an entity.
   - **Debugging:** the layer rows' applied weight and `turned`, the Actions folder, `AIM_YAW`'s
     row, a shown skeleton's sockets. **What it costs:** Phase 5 section 4's table (idle, breath,
     hit, both, the pistol aimed, on both rigs, its date and setup).
   - The Events page's `animation.action` row and the Characters page's An animated character link
     to them. Key APIs, tags.
3. **The toolkit's upper body.** Under Humanoid locomotion, `### The upper body` after What it
   plays:
   - The eight layers in their order, one line each; nothing is sampled without a stance.
   - **Stances:** the Fact `stance`, a table (stance, its set per library, its slots, its sockets,
     its ways in and out), each set put on once under the stance's name, the draw's and the
     holster's `grip`.
   - **The aim:** `aimYaw` and `aimPitch`, what the poses cover.
   - **Actions:** a table of the 14 (the action, its layer, when it plays, its notify and what the
     app does there) and `stopAction`; the carries' steps (the request, the item on `carryFrontR` or
     `carryR` and the Fact at `grip`, the put-down's `release`); `grip` and `release` told twice.
   - **Hits and breath:** `hitYaw` (from `getAimAngles`), `hitArea`, `hitStrength`, which area
     plays what by direction, what refuses one, `exertion`; a stagger, a knockback or a broken
     reload is the game's.
   - **A rifle of your own:** `RIFLE` has no clips here. A set under `'rifle'` with its eight slots
     (`rifleEquip`, `rifleIdle`, `rifleUnequip`, `rifleFire`, `rifleReload`, `rifleAimUp`,
     `rifleAimNeutral`, `rifleAimDown`) as JSON; all of them, since the base's `Idle_Loop` in a
     `ONCE` slot holds a switch or a shot for 2.5 s; the aim points' nominal ±90°; the off hand
     isn't fitted to the weapon.
   - Its clip sets: the six stance sets, 31 gap clips' upper-body part. Making it yours: the
     showcase's row by its URL parameters (`animationShowcaseStance`, `animationShowcaseLegs=hold`,
     `animationShowcaseClock`). The page's scene panel text (the stances, the aim, the hits).
   - **The Toolkit page:** `props/pistol`, the rigs' sockets, the graph's upper body and its stance
     sets.
4. **The example scene** (U35): `src/app/examples/armedCharacter/`
   (`exampleArmedCharacter`: the scene JSON, the scene file in regions, its input map, camera and
   lights), its scene runner entry (a variant holstered, one drawn from the start by a URL
   parameter) and baselines, its Hub image.
5. **The example's page:** `hub/pages/examples/armed-character/` (`aek:order` 26,
   after Character): the walkthrough over the regions (the lists in the scene JSON, the set and the
   pistol in its holster, the draw by the Fact and `grip`, the aim each frame and the body turned at
   the step, fire and reload with their wait, the flash at `shot`, a hit from the target), linked
   from the Animation, Characters and Character example pages.
6. **`readme.md`, the checks and the plan:** `readme.md`'s Animation feature (the upper body: the
   aim, the actions, hits from any direction), its Animation clips (31 gap clips, not 27; the pick-ups
   and put-downs; the actions and hits on the graph), its Examples count; `yarn hub:build` (no
   new warnings, as after every section), `yarn test` (it type-checks `readme.md`'s code),
   `yarn verify:scenes` on the new scene and `yarn verify:baselines`; the Animation
   CLAUDE.md's pointers to the page's new sections; p389's guide 4 (Upper body over locomotion)
   pointed at what's written here; the plan's As built.

As built (section 1, 2026-12-16):

- **The Animation page:**
  - **Blend spaces:** an axis is a name or an expression. **Layers and Bone masks:**
    `weightBlendTime`, in the aiming example too.
  - **`### Additive layers`** (a section of its own, not an `####`, so "On this page" lists it): a
    flinch from any direction as a whole graph, `reference` on the layer and on an AnimState, `turn`,
    `LOCAL` against `MESH`, and the resting AnimState that has to add nothing as a warning.
  - **`### Aiming`** after Pose modifiers, whose list has `AIM_YAW` in short and links it: the pitch
    from poses on an additive layer and the yaw from the modifier as one graph, the points placed by
    measure, `getAimAngles` from the hand (with the misses measured in Phase 3), and the body turned
    by the app (`intent.faceYaw` in a step system).
  - Key APIs and tags.
- **`AnimClipMotionDef`'s JSDoc** said a blend's parameter is a Fact or a Var: it has the expression
  now (the type's text only).
- **Checked:** the page's four whole graphs of these sections compiled by `compileAnimGraph` in a
  scratch test (removed); `tsc`; `yarn hub:build` passes. It prints 21 warnings, none in a file
  of this section's: API JSDoc in `BrowserBehavior.ts` (6), `PhysicsColliderTypes.ts` (2) and the
  toolkit's terrain files (13), links to names TypeDoc doesn't find and `@internal` names on an
  entry. Not touched here.

As built (section 2, 2026-12-16):

- **The Animation page:**
  - **`### Actions`** after Additive layers: a shot as a whole graph (from the idle and from itself),
    the request with a `wait`, the channel heard for one entity, the four types as a table, the
    guarantee, an action on two layers named on one and its clip's notifies told by both, and what
    stays the game's (standing still, what a shot hits, a thrown object's body).
  - **`## Bones: sockets and attachments`** written again: `attachToBone` and `detachFromBone` first
    (holster, hand, dropped), then `socket` (the mannequin's `weaponR` as the JSON), `role`, `bone`
    and `offset`, what's refused, the `TRANSFORM`, the model's delete and hide; `getBoneWorldMatrix`
    after it, for a place without an entity.
  - **What it costs:** seven of Phase 5 section 4's figures on both rigs, the walk under a pistol not
    among them (not measured).
  - **Debugging:** the applied weight in the tab and the section, the action and the turn of an
    AnimState, `AIM_YAW`'s row, the Actions folder, Attached, the sockets drawn with a skeleton.
  - Key APIs and tags.
- **The Events page** links Actions from its channels' notes; **the Characters page's** An animated
  character links the sockets, the aim and the actions.
- **Checked:** the sections' code blocks type-checked as app code (scratch files, removed);
  `yarn hub:build` passes, its 21 warnings section 1's.

As built (section 3, 2026-12-16):

- **The Animation page's `### The upper body`** (under Humanoid locomotion, after What it plays), with
  a `####` per part:
  - The seven layers over `base` as a table.
  - **Stances:** the set put on once and the Fact, the five stances with their sets, ways in and out
    and sockets; a character asset may list a stance's set after the locomotion's; the item moved at
    `grip`, with the check by `getAnimState` for a draw faded out under a roll (which tells none).
  - **The aim**, **Its actions** (the 14 as a table, `stopAction`, the holster first with a 1.5 s wait,
    the carries in four steps), **Hits and breath**.
  - **A rifle of your own:** the eight slots as a clip set's JSON. **Found while writing it:** the
    graph's `AIM_YAW` takes the pistol idle's 6.6° off `aimYaw` in every stance, so a rifle pointing
    straight ahead needs 0.115 added to the Fact; the page says so. The graph isn't changed.
  - Its clip sets (the stances' sets, what the gap clips hold, the sizes: 1.2 and 0.6 MB, the MPFB
    human's 1.4 and 0.7), Making it yours (the showcase's URL parameters), the intro's panel, tags.
- **The Toolkit page:** `props/pistol`, the rigs' sockets, the graph's upper body and stance sets, tags.
- **The Character example's walkthrough** gave the load as 1.7 MB: 1.9 with the gap clips since Phase 4.
- **Checked:** the page's 14 actions and eight rifle slots against the graph's JSON;
  `yarn hub:build` passes with section 1's 21 warnings; the three longest parts looked at in the
  built page (no sideways scroll).

As built (section 4, 2026-12-16):

- **`src/app/examples/armedCharacter/`** as U35: the scene JSON (the floor with unseen walls, the
  character placed, the pistol's import), `exampleArmedCharacterHero.character.json` (the toolkit's
  graph with `["humanoidLocomotion", "humanoidPistol"]`, so no code puts the stance's set on), its
  input map, camera and lights, and `exampleArmedCharacter.ts` in seven regions (`pistol`, `turn`,
  `aim`, `flash`, `hit`, `keys`, `action-events`, each note naming `hub/pages/examples/armed-character/`).
  - The pistol goes to `weaponR` or `holsterR` by the clip that told the `grip` (`Pistol_Draw` or
    not), so a draw asked again during the holster can't put it in the wrong place.
  - The flash is a mesh on the same socket with the muzzle as its offset, shown 50 ms.
  - The HUD's last line is the last `animation.action` event.
  - `?exampleArmedCharacterDrawn=true` starts drawn. No jump and no crouch: the map leaves them out.
- **Keys moved from U35's:** H toggles the debug drawer and Ctrl+Enter takes a snapshot, which the
  debug env warned about, so a hit is G and the second fire key Space.
- **Found: a body of radius 0.3 needs `groundDetectorOffset: 0.18`.** With the default 0.3 the floor
  sensor hangs clear of the floor, and the character stands in `FALL` for ever: it looks right
  standing, but slides on after a move. Every app character of that radius sets it; nothing in the
  Hub says so and nothing warns. Section 5's page says why the example has it.
- **Looked at** on WebGPU (Windows Chrome, AMD RDNA 3; `.cache/look/p386p6.mts`, `p386p6b.mts`): the
  draw and the holster with the pistol changing sockets, the aim at each target's height, the turn
  in place to a target behind with the gun kept up, the strafe, the flash, the reload, the hit; no
  console error.
- **The scene runner:** variants `holstered` and `drawn` in `scenes.config.ts`; recorded, and a second
  run passes all 8 with the same character paths (`19479be9`, `a90e1a43`); `exampleCharacter`'s 8 too.
- **The Hub image** through the snapshot window's own take (`HUB_IMAGE`), drawn, the camera's field of
  view narrowed to 31° for it (the scene's is 45°).
- **Checks:** `yarn test` 722 files (7308 tests), `tsc`, eslint (the scene file on
  `SIMULATION_FILES`, for its turn).

As built (section 5, 2026-12-16):

- **The page:** `hub/pages/examples/armed-character/` (`index.html`, `aek:order` 26, its image the
  scene's; `intro.md`, the `::: scene` panel; `walkthrough.md`, all seven regions and the three
  JSONs, the scene's and the input map's collapsed). "Try it" has the debugger's Animation and Events
  tabs, the body's turn taken out, and another `hitArea`.
- **Linked from** the Animation guide (Humanoid locomotion, The upper body), the Characters guide (An
  animated character) and the Character example (The second look). The Examples page's card comes by
  itself.
- **The issue:** `docs/issues/i045_small-character-never-grounded.md`. Measured in a scratch Rapier
  test (removed): with the default `groundDetectorOffset` a radius of 0.38 stands and one of 0.37 is in
  `FALL` for ever, slides at full speed after a move (7.40 m in 2 s against 0.56 m) and can't jump. Its
  fix is an engine change outside this plan: a default of 0.6 × `radius`, and a debug warning. The
  Characters guide (A character), the example's page and the Characters `CLAUDE.md` (Body plans) name
  the trap until then.
- **Corrected while writing, against the graph's rows:** a shot during a shot restarts at once, so
  `wait` is for the draw and a reload (the scene's comment and the Animation guide's Actions example
  said the last shot). The draw is a change of stance, not an action: only its `grip` is told.
- **Seen, not changed:** on a phone's width the `::: scene` panel clips the "Run it locally" URL of a
  long scene id (the panel's own style, every example's; the page itself doesn't scroll sideways).
- **Checks:** `yarn hub:build` exit 0, its 21 warnings the ones from before; the page, the Examples card
  and the issue looked at in the built Hub at 1440 and 390 px (`.cache/look/p386p6s5.mts`); `yarn test`.

As built (section 6, 2026-12-16):

- **`readme.md`:** the Animation feature (the aim over a strafe, actions asked for once with a wait and
  heard of, a hit clip for any side), the Animation clips (31 gap clips with the pick-ups and
  put-downs; the graph's stances with the aim and a rifle of your own, its actions, hits and breath),
  the Examples (seventeen: fifteen scenes, the armed character after the Character). No command, flag,
  asset type or signature it lists changed in p386.
- **The Animation `CLAUDE.md`:** the how-to's pointers name Additive layers, Actions, Aiming, Bones and
  The upper body, and the Armed character example. **p389's guide 4** says what's written here, and what's
  left for it: making the clips and a stance of your own.
- **`yarn verify:baselines`:** two changes, both the new scene's, recorded: `exampleArmedCharacter.js` (1.7 kB
  gzip), and `BoneSockets.js` (1.6 kB) out of `animationShowcase.js` (14.3 → 13.0 kB), since two scenes
  use the sockets now. The main chunk's app data +0.6 kB. The embeds, the API and the docs are
  unchanged, and no debug code ships.
- **`yarn verify:scenes --only exampleArmedCharacter,exampleCharacter`:** 16 of 16 pass, the character paths
  `19479be9` (holstered), `a90e1a43` (drawn) and `48892fe7` (the Character example) as before. Phase 6
  changed no engine code but a JSDoc, so the gym and the showcase weren't run again.
- **Checks:** `yarn hub:build` exit 0 (the same 21 warnings), `yarn test` 722 files (7308 tests, 1 skipped),
  `tsc` (both).
- **For Phase 7:** the CHANGELOG entry also gets the Armed character example (App), the Hub's new
  sections, and the filed i045. The parts' bumps stay p385's minors unless the diff against `main` says
  otherwise.

### Phase 7: Versions — done

Shares p385's `CHANGELOG.md` entry (`2026-12-15 — p385-p386_locomotion-and-upper-body`): its
phases into the heading, its parts into the sections, the date at the PR. No second bump unless a
part's change is bigger than p385's minors (engine 6.49.0, toolkit 3.12.0, app 1.53.0). Then the
branch's PR into `main` (the epic's Branches and PRs).

Sections, each stopped for review:

1. **The changelog and the versions:** p386 into the shared entry, p385's lines the later phases
   outdated, `yarn checkVersions --against main`.
2. **The follow-ups:** what's open in the As builts into `p990_follow-ups-from-done-plans.md` or the
   plan it belongs to.
3. **The plan done:** its status and file name, the references to it, the epic, the CLAUDE.md files.

As built (section 1, 2026-12-16):

- **The entry** is dated 2026-12-16 (the PR's day replaces it) and names both plans' phases. p386 is
  in every section of it. p385's lines that p386 changed are corrected: the base layer's 35
  AnimStates and 172 rows, 105 slots a set, 31 gap clips, the lazy chunks' sizes, the Character
  example's 1.9 MB, the first download's engine code (+0.2 KiB).
- **The versions stay** (engine 6.49.0, toolkit 3.12.0, app 1.53.0): against `main` the public API only
  gains names. `yarn checkVersions --against main` passes.
- **Found: the app's build is over three of its SBP budgets, so `yarn build` exits 1** (`yarn sbp`
  is in its chain, before `yarn hub:build`). Initial 458.3 KiB against 456, `assets/index.js` 453.7
  against 451, the group `app` 52.8 against 50. Over since Phase 4 section 5 (457.0, 452.3, 51.5), which
  ran `yarn verify:baselines` and not `yarn sbp`. The growth is the gathered data in the first
  download: the toolkit graph's JSON, its sets and the new scene. Both embeds are within theirs. **Raised in section 2**
  (the review's decision): 460, 455 and 54 KiB, the reasons in `sbp.config.ts`, the entry's line with
  them; `yarn sbp` passes.

As built (section 2, 2026-12-16): where each open item went.

- **`p990_follow-ups-from-done-plans.md`:** the animation data apart from the first download (about 15
  KiB; in the item on every scene's JSON), the aim's pistol offset in every stance, a character
  asset's attachments in JSON, a Phrase as an action, an import's empty nodes (the muzzle), the scene
  panel's URL on a phone, the Device capabilities tab's shot on a busy machine. The leans were there.
- **p400's prompt** (`docs/templates/todo-plan-prompts.txt`): hand IK's part with p386's figures (the MPFB
  human's holds, the holster on the move, the rifle stance after U8's gate), the sockets as built, a hit
  from behind.
- **p389:** `animationShowcase`'s Hub image (U34), and the aim's offset before guide 4. **p388** had the
  masked layers' sampling already (Phase 5 section 4).
- **Issues:** i045 was filed in Phase 6; `i195` gets `BrowserBehavior.ts`' six warnings.
- **Not follow-ups, decided here:** a notify told by both layers of one clip (Phase 4 section 3), the
  gun thrown off by a hit (U29), a hit turning with its body (Phase 5 section 3).

As built (section 3, 2026-12-16):

- **The references:** p380 (its `Blocks`, the gap clips' row, the clip list's leans and rifle), p384, p385,
  and p389, which waits on p383 alone now. The root CLAUDE.md's map names the animation file's bone
  sockets, additive AnimStates and actions; the nested file, `readme.md` and the Hub were current from
  Phases 1-6.
- **Time for the PR:** `p385-p386_locomotion-and-upper-body` into `main` (p380's Branches and PRs), opened
  when asked.

## Open questions

1. ~~The rifle and the missing clips.~~ A CC0 source for the rifle, behind a gate (U8); the
   pistol's draw and holster and a carry idle by script, the one-hand carry's free arm the base's
   (U9).
2. ~~A bone socket.~~ Here, in the engine (U11), with a scripted pistol (U12).
3. ~~Whether one-shot actions block locomotion's start.~~ Never (U6).
4. ~~Aim yaw.~~ A pose modifier, `AIM_YAW`, over the library's pitch poses on an additive layer
   (U13, U14), the legs turning with the body (U15), the Facts from a point (U16).
5. ~~A hit's direction.~~ The one clip's difference turned by the engine (U28), no made clips.
6. ~~The leans.~~ Out of p386, into p990: a tilt of the visual, not an additive pose (U33).
7. ~~An example scene for the upper body.~~ Yes, a small one of its own (U35), over the pistol in
   the Character example and a walkthrough without a scene.
