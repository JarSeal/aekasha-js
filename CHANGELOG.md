# Changelog

One entry per branch merged to `main`, newest first, written in that branch's PR next to its version bumps (see "Versioning" in `.claude/CLAUDE.md`). Each entry has a section per part that changed: **Engine** (`src/_engine/`), **Toolkit** (`src/toolkit/`) and **App** (`src/app/` and the app-level files in `src/`). **Project** covers repo tooling that belongs to none of them. A part without a section kept its version.

Earlier releases are only recorded in the git history.

## 2026-12-31 — p405_secondary-motion-springs-and-lean (p405 Phases 1-6)

The procedural animation epic's fifth plan (p400's child p405): the motion that follows the motion. It's all simulated on the animation clock, with no physics bodies, and is cheap enough for a crowd:

- `SPRING_CHAIN` swings a chain of bones (a tail, a tentacle, a strap) behind the body under gravity and a wind, kept out of spheres and capsules on its bones;
- `JIGGLE` springs one bone (an ear, a soft part) within an angle;
- `attachToBone`'s `jiggle` swings an item on its socket (the showcase's lanterns on their handles), with no graph needed;
- the `LEAN` tilt rolls a running character into its path's curves about its feet.

The toolkit's tentacle and horse get graphs that use the springs. The tentacle stands on a spring over its sway, strikes, leans in the wind and reaches for a target. The horse's tail swings clear of its hind legs and its ears flick. The locomotion graph's `move` leans into its curves. The animation showcase has a creature row and a lap of leaning legs.

### Engine 6.57.0 (Sunset)

**Added**

- **`SPRING_CHAIN`** (`AnimSpringChainDef`, `AnimSpringColliderDef`, on `aekasha/animation`): a chain of bones from `from` to `to` (by role or name) as verlet points in the world, so the body's motion is its inertia.
  - `stiffness` (a bending stiffness toward the clip's shape, also damping it against the point before: 0 hangs, 0.1 about 2.2 Hz on a 1.25 m chain), `damping`, `gravity` (× the app's), `wind` (m/s² in the world: constants, Facts, Vars or expressions your code writes).
  - `colliders`: spheres on bones, or capsules from one bone to another, with the chain's `radius`. The points are kept out of them with each segment's length kept. A collider thinner than the points' spacing lets a segment through.
  - `tip`: a point or a rig socket on the end bone. By default it's the end's child, or its own segment continued.
  - Fixed steps at `rate` (default 60 Hz), whatever the frame rate: the tip lies within 2 mm between 30, 60 and 144 Hz frames, and the swing is the same at any rate, so a crowd's chains can step at 30. Between steps it shows the next step's share, not a step behind.
  - The bones are turned onto the points within the rig's joint limits.
  - It starts afresh on the pose after a settle, a teleport (over 1 m, or faster than 25 m/s, in a frame), weight 0 or an animation LOD's off-screen stretch. It steps through held frames and hitches, at most 0.25 s of them.
- **`JIGGLE`** (`AnimJiggleDef`): a damped spring on one bone's rotation (and with `maxOffset` its origin), driven by its parent's motion and its own clip's, within `maxAngle`. Its stiffness is a spring's (about 9.5 × √stiffness Hz; the default 0.1 is about 3 Hz, settling in 0.8 s), not a chain's. It has the same clock and resets as `SPRING_CHAIN`.
- **`attachToBone`'s `jiggle`** (`BoneSocketJiggle`): the same spring swinging an attached item about its pivot (by default the socket's point, the call's `offset` undone), its tip the centre of its meshes. It runs on the instance's own clock (paused and slowed with it), on a clip player's instance too.
- **`tilt: 'LEAN'`** and `drift.lean` (`AnimLeanDef`: `angle` at `acceleration`, `maxAngle`, `halfLife`; defaults 7° at 7 m/s², 12°, 0.15 s): the visual rolled into its path's curves about the feet's line. It's driven by the ground velocity's own turn rate × its speed in the root's space, so a turn on the spot or a start's turn leans none, backing up leans the other way and a strafe pitches. It's eased by its half-life, then clamped. It blends with the other tilts as `BODY`, and eases out by its own half-life in any AnimState. `FOOT_IK` keeps the feet flat under it, and the aim takes the roll the next frame. `getAnimTilt` includes it.
- **`getAnimSpringOffset`**: the first `SPRING_CHAIN`'s simulated tip's distance from the clip's, in metres (the showcase's labels show it).
- The debugger:
  - The Animation section's lines for the chain ("6 steps · tip 12.3 cm off the pose · 1 point on colliders") and the jiggle ("12.3° and 1.2 cm off the pose"). Attached shows an item's swing, and the Drift row the lean.
  - Their Draws (and `setPoseModifierDebugDraw`): the chain as shown, the pose's chain, the simulated points, the colliders and the tip's offset; the jiggle's bone, its pose, its cone and its sphere.
  - The Graph data tab edits both modifiers' keys (a Wind folder; the colliders in the JSON) and the drift's Lean folder; the tilt select lists `LEAN`.
- The docs:
  - the Hub's Animation page: Secondary motion (`SPRING_CHAIN`, `JIGGLE`, the toolkit's creatures), A swinging item, Leaning into turns, What a spring costs, Debugging and Key APIs;
  - the toolkit page, the locomotion graph and debugging guides, and the nested `CLAUDE.md` files for animation and the animation editor.

**Changed**

- FABRIK's forward pass is shared as `alignChainToPoints`, which `SPRING_CHAIN` runs on its points; FABRIK's results are unchanged.
- The animation graph's runtime chunk, `AnimGraphRuntime.js`, grew from 62.2 to 68.4 kB gzip, and the sockets' chunk from 2.5 to 3.6. The spring's maths is a chunk of its own both use (`JiggleSpring.js`, 1.9 kB). The engine's first download is unchanged.

### Toolkit 3.18.0 (Gibbous)

**Added**

- **The tentacle's graph** (`tentacle.animGraph.json`, `tentacle.clipSet.json`): a `SPRING_CHAIN` over its 12 bones on its idle sway (stiffness 0.7), a sphere in its sac and the wind's Facts `windX` / `windZ`; a strike action (`strike`); and a FABRIK `CHAIN_IK` after the spring toward its `reach` target on the Fact `reaching`, so the reach lands on its target and eases out onto a chain in motion. Measured: standing within 3.5 cm of the clip's tip, a strike's lash 52 cm, back in 1.45 s.
- **The horse's graph** (`horse.animGraph.json`, `horse.clipSet.json`): one slot `clip` for an app's set over it; a `SPRING_CHAIN` on the tail, kept out of three capsules across the hindquarters and down each gaskin; a `JIGGLE` on each ear (20°). The tail stays within 1.5 cm of the clip's own standing, and lags 11 cm on average in the gallop.

**Changed**

- **`humanoidLocomotion.animGraph.json`:** `move` (its starts, loop and stops) on `tilt: 'LEAN'` at the defaults. Measured: a jog round a 4 m circle 6.7°, a sprint at the 12° clamp, a walk round 2 m 0.9°, the turned starts 0°.

### App 1.60.0 (Preschooler)

**Changed**

- **The animation showcase:**
  - a creature row (key `s`, `?animationShowcaseView=creatures`): five tentacles (still, carried, striking, in a gusting wind, reaching for an orb) and five horses side on (`Idle`, `Walk`, `Gallop`, `Attack_Kick`, `Idle_HitReact_Left`), each labelled with its tip's offset from the clip; out of the overview's frame, spawned last. The crowd keeps its key `c`;
  - lean legs (`?animationShowcaseLegs=lean`): a jog round a 4 m circle each way, a sprint, a walk round 2 m;
  - the lanterns swing on their handles (`attachToBone`'s `jiggle`).
- The animation bench scene: its `CREATURES` path (tentacles on the toolkit graph), and `?animBenchSprings=off`, a copy of the graph without its `SPRING_CHAIN`.

### Project

**Added**

- The animation bench's `creatures` path and `--springs on,off`. Over 100 tentacles (desktop, a minified build) the spring costs 5.6 µs a 12-bone chain a frame (8.4 against 2.8 µs a tentacle's animation), and allocates nothing.
- `CreatureSprings.test.ts`: the tentacle's and the horse's graphs on their GLBs, their tuning's bounds. The figures print with `AEK_SPRING_FIGURES=1` (also `SpringChain.test.ts`'s) and `AEK_JIGGLE_FIGURES=1` (`Jiggle.test.ts`'s). `AEK_SPRING_TUNE` and `AEK_JIGGLE_TUNE` sweep their keys.
- The scene runner's variants `creatures` and `locomotionLean` (`animationShowcase`).

**Changed**

- `devTools/gather/animation.ts`: a `SPRING_CHAIN`'s and a `JIGGLE`'s bones counted as an IK modifier's (roles required, names checked against the import), their tip sockets as a `CHAIN_IK`'s, their scene's rigs listed for the joint limits.
- The readme: the springs, the swinging item and the lean in Animation, the spring's cost, the creatures' graphs, the showcase's creature row and lean, and the licences line (the creatures' graphs, and the rifle p404 left out).
- The root `CLAUDE.md`: the bench's `creatures` and `--springs`, the springs and the lean in the animation feature's line, the creatures' graphs.
- The weather plan's prompt and p427: the springs' `wind` as a consumer of a later wind system.
- `devTools/verify/baselines/`: `api.json` (the six names on `aekasha/animation`), `bundle.json` (`AnimGraphRuntime.js` +6.2 kB gzip, `animationShowcase.js` +1.3, the app's data +0.6) and `docs.json` (100 % throughout). Every SBP budget is within.

## 2026-12-31 — p404_hand-ik-grips-and-rifle-stance (p404 Phases 1-7)

The procedural animation epic's fourth plan (p400's child p404): hands where they hold things. `HAND_IK` puts a hand on a target by a two-bone solve, with the hand's rotation matched: an item's handle, a weapon's grip, a rig socket or a place in the world. Its weight follows the AnimStates it names and curves a clip carries, so it takes hold and lets go with the clip. With a `wall` in place of a target, the hand finds a wall by three rays from its shoulder and leans on it. The toolkit's locomotion graph uses twelve of them:

- the hand meets the holster at the pistol's draw, and the item's handle at a pick-up, even on the MPFB human, whose clips were made for another rig (8-11 cm off before, 0.00 now);
- the off hand stays on the pistol's grip, both hands stay on a crate's sides, and the lantern is held by its handle;
- a character that stops by a wall leans on it.

Gated on the hands, the toolkit now has the rifle stance p386 couldn't ship: a rifle prop, its eight clips and a stance set for each library. The left palm is on the handguard through the aim, the shots and the reload on all three rigs. The Armed character example carries both guns.

### Engine 6.56.0 (Sunset)

**Added**

- **`HAND_IK`** (`AnimHandIkDef`, on `aekasha/animation`): a `side`'s arm (`UPPER_ARM`, `LOWER_ARM`, `HAND`) solved to a `TRANSFORM` target.
  - `tip` names a rig socket on the hand (a grip, a palm) that goes onto the target, its rotation included (`matchRotation`, on by default; a `POINT` target only with it off). A rig without the socket leaves that `HAND_IK` off with a warning, at the gather and at the attach.
  - `pole` and `softReach` as `TWO_BONE_IK`'s; no joint limits.
  - `states` takes the weight from the AnimStates it names, by their share of the layer's blend. `curve` takes it from the playing clips' curves of that name. `weightBlendTime` eases the weight and the share together.
  - An item hanging from the other hand (the off hand on a gun in the right) is read where that hand puts it in the same frame.
- **A clip's `ik` curves** (`ClipIkCurve`, a clip set slot's `ik: { <name>: [{ from, peak, to }] }`): a smoothstep up from `from` to `peak` and down to `to`, in seconds. Two curves sharing an edge hold 1 across it. The gather checks each time against the clip's length, and the animation editor's clip set save keeps them.
- **A hand on a wall** (`AnimHandWallDef`, `wall` in the target's place):
  - three rays from the shoulder, level, ahead, 45° out and out to the hand's side, in the feet's ray request (a frame late on `WORKER_THREAD`). They're cast only on a character with a body, and only while the hand's weight is on.
  - The nearest wall facing within `maxAngle` (60°) is taken, its plane eased by `halfLife`. The palm goes on it `drop` below and `along` ahead of the shoulder, its fingers turned by `fingers`.
  - The hand holds on while the place is within `minReach`-`reach` of the arm's length (0.35-0.9), with a 0.05 hold either side, so a body at a bound doesn't flicker.
- The debugger:
  - The Animation section's line per `HAND_IK`: the weight, the share, the gap before the solve and the miss, or why it's at 0 (its target unset, out of its AnimStates, its curve at 0, its tip missing). A wall hand's line adds the wall's status and its reach in arm's lengths.
  - Its Draw (and `setPoseModifierDebugDraw`): the arm, the pole, the target with the frame the tip takes there, the tip before and after, the miss; a wall hand's rays, their hits and the wall's plane.
  - The Graph data tab edits `HAND_IK`'s keys and a Wall folder. A target's rename reaches its `target` and `pole.target`, an AnimState's its `states`.
- The docs:
  - the Hub's Animation page: `HAND_IK`, a hand's curves, a hand on a wall and a ledge as a target, in Reaching with IK; the curves in Clip sets; a hand on a socket; Joint limits, Debugging, Editing a graph and Key APIs; what the hands cost;
  - the nested `CLAUDE.md` files for animation and the animation editor.

**Changed**

- The feet's casts take a direction and a point, so a hand casts along its own rays in the same request. A ray down computes to the same bits as before.
- A `HAND_IK`'s compile is a module of its own (`HandIkCompile.ts`), as are the Graph data tab's modifier specs and the Animation section's IK lines.
- The animation graph's runtime chunk, `AnimGraphRuntime.js`, grew from 57.7 to 62.2 kB gzip. The engine's first download is unchanged.

### Toolkit 3.17.0 (Gibbous)

**Added**

- **The rifle** (`models/props/rifle`, `rifle`): a carbine 0.9 m long, 584 triangles, its grip the pistol's so the same socket holds it, its muzzle at (0, 0.076, 0.599).
- **The rifle clips**, eight, made by script on the UAL rig, the shot's and the reload's moves from KayKit Character Animations (CC0): `Rifle_Idle_Loop`, `Rifle_Shoot`, `Rifle_Reload`, the aim's poses at -80°, 0° and 80°, `Rifle_Draw` and `Rifle_Holster`. Both libraries have them: `ualHumanoid_rifleClips` and the MPFB human's retargeted `mpfbHumanRifleClips`.
- **`humanoidRifle` and `humanoidRifleMpfb`**: the eight `RIFLE` slots. The notifies are `grip` at the draw and the holster, `shot`, and `magOut` and `magIn` in the reload. The curves are `grip` (the hand on the sling) and `support` (the palm on the handguard).
- **The rigs' new sockets** on all three humanoids: `weaponL` (the left hand's two-hand grip on the pistol), `carrySideL` and `carrySideR` (the hands on a crate's sides), `palmL` and `palmR` (the palms, on a wall or under the handguard), and `rifleBack` (the rifle slung on the back).

**Changed**

- **`humanoidLocomotion.animGraph.json`:**
  - its targets: `holster`, `itemHandle`, `supportGrip`, `carryHandleL`, `carryHandleR`, `rifleSling` and `handguard` (`TRANSFORM`);
  - ten `HAND_IK`s on targets: the right hand at the holster through the pistol's draw and holster, and at the item's handle through the pick-ups and put-downs; the off hand on the pistol's grip while it aims and shoots; both hands on a crate's sides; the right hand at the rifle's sling and the left palm on its handguard;
  - two wall hands, in `idle` and `move` under 0.8 m/s while unarmed and free, off with the new Fact `leanOnWalls` (default true);
  - `rifleAim`'s points at ±80°, the rifle poses' pitch.

  The ten are at weight 0 until an app sets their targets. The wall hands lean wherever a character with a body stops by a wall.
- **The stance sets' `ik` curves:** `grip` round the pistol's draw and holster and the carries' pick-ups and put-downs, in both libraries, and `hold` on the crate's. The carries' curves were timed so a held item never dips into the floor.
- `pistol.importedAsset.json`: its description gives the support grip, and the muzzle at z 0.181 (the barrel's end).

### App 1.59.0 (Preschooler)

**Changed**

- **The Armed character example:** both guns, the pistol at the hip and the rifle slung on the back. Q picks the other gun, and while armed the hero holsters one and draws the other. F draws and holsters. The laser and the muzzle flash follow the gun in the hand.
  - The graph's hand targets are set once (`holster`, `rifleSling`, `supportGrip`, `handguard`), so both hands stay on the gun.
  - `?exampleArmedCharacterGun=rifle` starts with the rifle.
  - Its Hub page walks through the guns and the hands.
- **The animation showcase:**
  - the copies' hand targets: the holster, the items' handles, the crate's sides (a 0.5 m crate on two copies) and the rifle's;
  - the lantern is held by its handle throughout;
  - the rifle is the stance round's last turn: draw, shots, a reload and hits;
  - a wall leg (`?animationShowcaseLegs=wall`, with `?animationShowcaseActions=off`): a strafe past the ledge's face, then a stop facing it, both hands on it.
  - An item stood on the floor no longer shows one frame at its last place.
- The animation bench scene: `?animBenchHands=off|set`, a copy of the toolkit graph without its `HAND_IK`s, or the pistol's hand targets set.

### Project

**Added**

- The animation bench's `--hands off,on,set` on its `toolkit` and `characters` paths. Over 100 characters (desktop, minified build), the hands add nothing measurable without bodies. With bodies, the wall hands' casts add about 1 µs a character's animation with physics on a worker, and 3-5 µs on the main thread.
- The opt-in sweeps (`AEK_HAND_IK_RIGS=1`): `HandIkRigs.test.ts` (the grips at the draws, the holsters and the items' ways), `HandIkHolds.test.ts` (the off hand, the crate's hands and the rifle's palm, before and after) and `HandWallRigs.test.ts` (the palm sockets from the rigs' meshes).
- `devTools/blender/rifleClips.py`, the rifle in `weaponProps.py`, and the rifle clips' targets in `buildUalHumanoid.py` and `buildMpfbHuman.py`. Their sockets are now written in three's Euler order (`rifleBack` was 165° off).
- The scene runner's variants `locomotionWall` (`animationShowcase`) and `rifle` (`exampleArmedCharacter`).

**Changed**

- The Hub's search has a Features scope apart from the Hub's (Examples, Versions & Issues, Project), which had grown past its 400 KiB mark.
- `devTools/gather/animation.ts`: a `HAND_IK`'s arm roles and its tip socket counted for its scene's rigs, a missing tip a warning.
- `devTools/animation/humanoidLocomotionGraph.test.ts` and `humanoidLocomotionClipSets.test.ts`: the twelve `HAND_IK`s, the targets, the curves and the rifle sets.
- The readme: `HAND_IK` in Animation, the rifle, its clips and both hands on the stances.
- The root `CLAUDE.md`: the bench's `--hands`, `HAND_IK` in the animation feature's line, the sockets, the rifle and its clips.
- `sbp.config.ts`: the initial 462 → 464 KiB, `assets/index.js` 457 → 459 and `app` 56 → 58, for the scenes' data the hands and the rifle add (`app` +1.3 KiB).
- `devTools/verify/baselines/`: `api.json` (the three definitions on `aekasha/animation`), `bundle.json` (`AnimGraphRuntime.js` +4.5 kB gzip, the app's data +1.3 kB) and `docs.json` (100 % throughout).

## 2026-12-30 — p403_look-at-and-aim-ik (p403 Phases 1-5)

The procedural animation epic's third plan (p400's child p403): a character that looks at things, and a gun that hits what it aims at. `LOOK_AT` turns the spine, the neck, the head and (on a rig with eyes) the eyes toward a target, each by its share and within its joint limit, eased in and out. `AIM_IK` takes the last degrees the aim's poses and `AIM_YAW` leave, turning the spine until a held item's barrel points exactly at the aim point. Every pose modifier can now ease its weight. The toolkit's locomotion graph has both, off until an app sets their targets. The Armed character example shows them with a laser from the muzzle and an orb its head follows.

### Engine 6.55.0 (Sunset)

**Added**

- **`LOOK_AT`** (`AnimLookAtDef`, on `aekasha/animation`): the spine, the neck, the head and the eyes turned toward a `POINT` target.
  - The shares: each spine bone 0.1, the neck 0.25, the head the rest (`shares: { spine, neck }`). A bone its limit holds (the rig's `limits` over `HUMANOID_JOINT_LIMITS`) passes what's left on to the bones after it. Each turns about the visual's up, then up or down, so the head stays upright.
  - The eyes (`eyes`, default true) each turn the rest of the way onto the point, within their own limits. A rig without them looks with its head.
  - `maxAngle` (100°) off the visual's forward, past which `behind: 'RELEASE'` (the default) lets go and `'HOLD'` holds at the edge.
  - `blendTime` (0.3 s) eases it in while its target is set and in front, and out while it's unset or let go, holding its last look. `turnRate` (360°/s) is the fastest the look's direction turns.
  - `keepChest` names a layer (an aim's) whose weight keeps the chest where it is, so a gun stays on its aim while the neck and the head look.
  - Unset, it returns before it builds a bone. Tested on MPFB's GLB in Node: the head and the eyes on a point within 0.05°.
- **`AIM_IK`** (`AnimAimIkDef`): a held item's barrel put exactly on an aim point after `AIM_YAW` and the additive aim.
  - Its `target` is the point, and its `barrel` is a `TRANSFORM` target the app sets once to the item (`{ entity, offset }`: the offset is the muzzle, its +z the barrel), or to a rig socket with an offset.
  - The barrel follows the item between sockets. One on a bone the spine doesn't carry (a holster on the hips), a world place or a free entity gives no correction.
  - The spine turns by the shortest arc from the barrel's direction to the line from the muzzle to the point, shared evenly like `AIM_YAW`, the barrel read again and the turn repeated up to four times. `maxCorrection` (10°) caps the turn.
  - Measured on the toolkit's three humanoids with the pistol: the coarse aim misses by 0.7-0.9° level and 6.3-6.9° at ±80° of pitch, and with `AIM_IK` by 0.007° at most.
- **`weightBlendTime` on every pose modifier:** its applied weight follows its value linearly over that many seconds, as a layer's (default 0: at once). A modifier is skipped only once the eased weight is 0, so a `BOOL` gate fades it instead of popping.
- **The roles `LEFT_EYE`, `RIGHT_EYE` and `JAW`** in `BONE_ROLES`, after `HEAD`. An eye's length axis is the rig's forward in its rest pose, and `HUMANOID_JOINT_LIMITS` gives the eyes 30° up or down, 35° aside and no roll. The animation editor's role guess finds them.
- The debugger:
  - The Animation section's rows for both: `AIM_IK`'s error before its turn (its yaw and pitch), the turn and the miss; `LOOK_AT`'s ease, the target's angle and the head's and the eyes' misses. At weight 0 each row says why.
  - Their Draw (and `setPoseModifierDebugDraw`): the barrel before and after the turn, the point and the miss; the look's chain, its `maxAngle` cone, the head's look and the eyes', and the direction it eases toward.
  - The Graph data tab edits both types and every modifier's `weightBlendTime`. A target's rename renames a barrel, and a layer's rename a `keepChest`.
  - The animation editor's sandbox puts an IK target on a rig socket with an offset, to preview an `AIM_IK` without an item in the hand.
- The docs:
  - the Hub's Animation page: `LOOK_AT` and `weightBlendTime` in Pose modifiers, The barrel on the point (with the figures and the shot's kick), the eyes in the roles and Joint limits, the toolkit graph's aim and look, Debugging, the animation editor, the look's and the aim's cost, Key APIs;
  - the Armed character example's page, and the upper body, locomotion graph and debugging guides;
  - the nested `CLAUDE.md` files for animation and the animation editor.

**Changed**

- An IK target's read records the bone it came from, for `AIM_IK`'s check of the barrel.
- The modifiers' debug draw is split: the shapes every draw shares are their own module, and each new type's draw is one too.
- The animation graph's runtime chunk, `AnimGraphRuntime.js`, grew from 53.2 to 57.7 kB gzip. `setAnimationTarget` and `getAnimationTarget` are a chunk of their own, `AnimTargetApi.js` (2.5 kB), now that more scenes call them. The first download is unchanged.

### Toolkit 3.16.0 (Gibbous)

**Changed**

- **`humanoidLocomotion.animGraph.json`:**
  - its `targets`: `lookAt` and `aim` (`POINT`) and `barrel` (`TRANSFORM`);
  - the Var `aimHold`, true in the guns' idles and false in every other `upper` AnimState;
  - after the `FOOT_IK`, an `AIM_IK` on the aim layer (weight `aimHold && !hitOn`, eased 0.1 s, so a shot's kick and a reload's tip stay the clips'), then a `LOOK_AT` (weight `!fullBody && !gestureOn && !hitOn`, eased 0.2 s, `keepChest` the aim layer).

  Both are at weight 0 until an app sets their targets, so no scene's pose changes without them. The description says so. Measured through a shot, the barrel peaks 16.3° from its aim with the graph's `AIM_IK`, 15.7° without one.
- **`mpfbHuman.rig.json`:** the MPFB human's `eye.L`, `eye.R` and `jaw` mapped to the new roles.

### App 1.58.0 (Preschooler)

**Changed**

- **The Armed character example:**
  - the graph's `barrel` set once to the pistol with its muzzle (`MUZZLE`, which the flash uses too), and `aim` to the target each frame, so the barrel lands on it;
  - a laser from the muzzle (a line parented to the pistol), which ends on the target when the barrel points at it;
  - an orb circling the floor on the physics' step clock, which the head follows through `lookAt`. The key L clears or sets it again.
  - Its Hub page walks through the laser and the look.
- **The animation showcase:** the locomotion row's pistols are the copies' `barrel`, and their red sphere their `aim`. In the upper body block, the pistol copies aim through `AIM_IK`, and every copy's head follows an orb sweeping across the block. Every per-frame target is one object written in place. Setting a `barrel` before a copy's first evaluation moves the crowd's animation LOD phases, so the crowd's events and snapshot at the probe shift, as deterministically as before.
- The animation bench scene: `?animBenchIk=true` sets the aimers' `barrel` at `weaponR` and their `aim` along the sweep, and everyone's `lookAt` a point wandering ahead. Its point is a class of its own, since an `{ x, y, z }` literal's stores were boxed.

### Project

**Added**

- The animation bench's `--ik off,on` on its `toolkit` path. Over 100 characters (desktop, minified build), a UAL mannequin's animation is 24.0 µs with the look and the aim against 20.2 without, an MPFB human's 35.8 against 29.0. The CPU frame goes from 3.59 to 3.91 ms and from 9.68 to 10.44 ms.
- `AimIk.test.ts`' opt-in sweep (`AEK_AIM_IK_RIGS=1`): the barrel's error before and after over the pistol's pitch range on the three rigs, and the shot's kick frame by frame.

**Changed**

- `devTools/animation/humanoidLocomotionGraph.test.ts`: the targets, `aimHold` per `upper` AnimState, the two modifiers' order, weights, eases and `keepChest`. `devTools/gather/animation.test.ts`: the roles counted.
- The readme: the look and the aim in Animation and its cost in the performance table, the armed character example, the animation showcase.
- The root `CLAUDE.md`: the bench's `--ik`, the look and the aim in the animation feature's lines and the toolkit graph's.
- `devTools/verify/baselines/`: `api.json` (the two definitions on `aekasha/animation`), `bundle.json` (`AnimGraphRuntime.js` +4.4 kB gzip, `AnimTargetApi.js` new) and `docs.json` (100 % throughout).

## 2026-12-30 — p402_foot-placement-and-limb-clamp (p402 Phases 0-6)

The procedural animation epic's second plan (p400's child p402): feet on the ground they stand on. Until now `FOOT_IK` put both feet on the plane through the character's single floor ray. With `floor: 'CASTS'` each foot casts its own three rays (heel, ball and toe tip), so on stairs, a kerb or a rock each foot stands on its own step, turned to its ground, with the pelvis lowered for the lower foot. A foot in the air comes down onto the step its next contact lands on. `LIMB_CLAMP` keeps the head, the hands and the feet over the floor in the tumbles, landings and get-ups that showed them through it. Under them, physics gets a ray batch (many rays as one worker request) and three interaction groups of the engine's own. Those let stairs have a smooth ramp the body walks and steps under it that only the feet see. The toolkit's locomotion graph uses both modifiers. The gym's stairs, the terrain showcase's rocks (its player is now the Ækasha mannequin) and the animation showcase's hill show them.

### Engine 6.54.0 (Sunset)

**Added**

- **`FOOT_IK`'s `floor: 'CASTS'`** (`AnimFootIkDef`; `'RAY'`, the old behaviour, stays the default), with `castUp` (0.5 m), `castDown` (by default the leg's length) and `floorHalfLife` (0.05 s):
  - three rays a foot, from above its animated place to under it, the highest hit its support (a rig without toe roles casts at the ankle);
  - each foot's floor plane eased by the half-life, so a one-frame miss at an edge doesn't pop, without lagging a foot on a uniform slope;
  - the foot turned to its hit's normal by its planted share, and the pelvis lowered by the most a leg needs, never raised over the pose;
  - a foot held by `FOOT_LOCK` cast where it's held, taking its cast's height and normal;
  - **the plant predicted:** a foot in the last half of its swing toward its next contact (from the clip set's `contacts`) also casts where that contact lands on the clip's root path, and the higher of the two hits wins. Up a step, the foot lifts onto it mid-swing; down one, it keeps the step it leaves until its own rays pass the edge;
  - the fallbacks, per foot: rays that miss take the floor ray's plane, then the pose (no lift). A normal steeper than 60° counts as level, and a support over 1 m away (a teleport's reply still in flight) is ignored. A character that isn't a physics object (the editor's sandbox) doesn't cast.

  On `MAIN_THREAD` the casts run in the frame. On `WORKER_THREAD` one request a frame carries every foot of every instance, and a foot uses the last reply, a frame late (Phase 0 measured the replies at 0.9 ms p50, 1.4 ms p95).
- **`drift.ground`** (`AnimDriftDef`): `'RAY'` (the default) or `'FEET'`. With `'FEET'` a `GROUND` AnimState stands the visual on the lower of the casting feet's floors instead of the body's ray.
- **`LIMB_CLAMP`** (`AnimLimbClampDef`, `AnimLimbClampBone`): the head, the hands and the feet (`bones`, by default all five) kept a `margin` over the floor (a number, or `{ head, hands, feet }`; by default 0.1 m for the head, 0.04 m for the hands, the rest heights for the feet).
  - A hand or a foot is lifted by a two-bone solve with its end's rotation kept, pulled in at the height wanted when the floor is out of reach. The head is lifted by turning the neck (at most 60°).
  - Its weight is the AnimStates' it names (`states`, by default every one) × their share of the layer's blend, so it fades with the crossfade.
  - Its floor is `'RAY'` (the floor ray's plane, the default) or `'CASTS'`, a ray per end in the feet's batch (`castUp`, `castDown`). A foot on a casting `FOOT_IK`'s floor takes that floor.
- **The ray batch** (on `aekasha/physics`): `WorldAPI.castRayBatch(rays, count, filter?)` and `castRayBatchSync(rays, count, out, filter?)`, plain `Float32Array`s (`RAY_BATCH_IN_STRIDE`, `RAY_BATCH_OUT_STRIDE`) with one `RayBatchFilter` for every ray. On `WORKER_THREAD` it's one request, the arrays transferred both ways. The query statistics count each ray.
- **The engine's reserved interaction groups** (on `aekasha/physics`): `RESERVED_INTERACTION_GROUPS` (`CHARACTER` 15, `FEET_ONLY` 14, `BODY_ONLY` 13), and the packed presets `CHARACTER_COLLISION_GROUPS`, `FEET_ONLY_COLLISION_GROUPS` and `BODY_ONLY_COLLISION_GROUPS`. A `FEET_ONLY` collider (a step) is one the feet stand on and no character touches. A `BODY_ONLY` one (a ramp over the steps) is walked by bodies and not seen by the feet's casts.
- The debugger:
  - The Graph data tab edits the new keys: `FOOT_IK`'s floor keys, `drift.ground`, and `LIMB_CLAMP`'s ends, AnimStates, margins and floor. An AnimState's rename goes through a `LIMB_CLAMP`'s `states`.
  - The Animation section reports each clamped end's lift.
  - The Draw toggles (and `setPoseModifierDebugDraw`) draw each foot's own floor (its support a cross, a predicted landing another), and a clamped limb, its floor and its lift.
- The docs:
  - the Hub's Animation page: `FOOT_IK`'s "Each foot on its own ground", a step's edge as a known limit, `LIMB_CLAMP`, `drift.ground`, Humanoid locomotion's feet on stairs and rocks, Performance's figures and What the casts cost, Debugging, Key APIs;
  - the Characters page: what the animation reads of a controller, so a kinematic controller reports the same probe fields;
  - the Physics page: Reserved groups and the ray batch;
  - two Techniques guides: the locomotion graph and debugging animation;
  - the nested `CLAUDE.md` files for animation, the animation editor, characters and physics.

**Changed**

- **A character's colliders are in `CHARACTER_COLLISION_GROUPS`** (in `CHARACTER` alone, filtering every group but `FEET_ONLY`), unless its body plan gives its own groups. The floor ray, the wall cast and the stand-up cast use the same groups. Before, a character's colliders were in every group: now a collider whose filter names only an app's own groups no longer meets a character. None of the app's scenes has one, and every probe and path hash stayed the same.
- The animation graph's runtime chunk, `AnimGraphRuntime.js`, grew from 47.1 to 53.2 kB gzip (the casts, the prediction and the clamp); `EngineRapier.js` grew 0.3 kB (the ray batch). The first download is unchanged.

**Fixed**

- A pose modifier's AnimState mask (`LIMB_CLAMP`'s `states`) is indexed by the compiled layer's AnimStates, where a Phrase is its parts. Indexing by the definition's put the mask on the wrong AnimStates after a Phrase. A Phrase named in `states` covers every part.

**Known**

- `docs/issues/i085_foot-over-a-step-edge-floats.md`: a foot straddling a step's nosing stands level on the upper step, its sole hanging up to a riser over the lower tread.
- `docs/issues/i125_main-thread-foot-casts-allocate-in-rapier.md`: on `MAIN_THREAD` the casts allocate in Rapier's JS API (about 3.7 KB a character a frame).

### Toolkit 3.15.0 (Gibbous)

**Changed**

- **`humanoidLocomotion.animGraph.json`:** its `FOOT_IK` casts (`floor: 'CASTS'`) on the move, idle, crouch, turns, pivots, hard landings and rolls. A `LIMB_CLAMP` (`floor: 'CASTS'`) holds the ends over the floor in `tumbleBrace`, `landHard`, `roll`, `tumble`, `getUpFront` and `getUpBack`. `drift.ground` stays `'RAY'`. The description says so. The UAL and MPFB clip sets are unchanged.

### App 1.57.0 (Preschooler)

**Changed**

- **The gym's stairs** (`gymStairsAndWall.ts`): the ramp the body walks is `BODY_ONLY`, and the nine steps under it are `FEET_ONLY` colliders on a fixed body of their own, created last in the load so every earlier handle stays put. Shown in the Hub's physics page (region `feet-only-steps`).
- The gym's box stack (`test_multi_box`) spawns at (-12, 2, 6), on the ground west of the wall, instead of inside the cube at (2, 2, 2), from where it was thrown across the stairs. The gym's probe hash and paths changed once. The worker targets and `MAIN_THREAD` no longer hash alike (the cube now rests where a character meets it, p428), which the gym's `unstableHash` names.
- **The terrain showcase's player** is the Ækasha mannequin on the toolkit's locomotion graph, as the gym's is. Its footprints follow the animation's footstep notifies at the foot bone, in place of the capsule's stride system.
- The animation showcase: `?animationShowcaseLegs=hill` starts the locomotion row's legs at the wait before the hill, where the copies walk its steps.
- The animation bench scene: `animBenchFeet=ray` gives the bodies a copy of the toolkit graph with both foot modifiers on `'RAY'`, for the bench's `--feet`.
- The player inputs work in the debug camera view (`enabledInDebugCam: 'ENABLED_IN_DEBUG'` on `tankPlayer.inputMap.json` and `thirdPersonGymArrowsPlayer.inputMap.json`), to watch the feet. The debug camera's Shift / Ctrl + drag also toggles run and crouch there.

### Project

**Added**

- The scene runner's gym variants: `thirdPersonGymScene@course` (the old run and script, with the debugger) and `@stairs` (`devTools/verify/inputs/thirdPersonGymStairs.json`, 570 steps: up the stairs, down, a run up and a walk down, the probe mid-flight). A variant can take its own `inputScript` and `debugger: false` (`SceneTarget.skipDebugger`). Also `animationShowcase@locomotionHill` (530 steps, the copies on the hill's steps).
- The animation bench's `--feet casts,ray` on its `characters` path: the casts' cost. Over 100 Ækasha mannequins on bodies (desktop, minified build), a character's animation is 30.0 µs against the floor ray's 21.5 on `MAIN_THREAD` (CPU frame 5.08 against 4.25 ms), and 26.3 against 24.1 on `WORKER_THREAD`.
- Phase 0's spike (in git history): rays against sphere casts and the worker's frame of latency on a stairs, kerb, slope and rubble course. Three rays a foot was the only shape whose p95 error was 0 cm (the worst 2.9 cm); a sphere misses the same edges as one ray, and predicting from the velocity moves the misses rather than removing them. Its re-run on the real casts: over the course, the casts' p95 is 7.0 cm against the floor ray's 11.9.
- `docs/issues/i085_foot-over-a-step-edge-floats.md` and `docs/issues/i125_main-thread-foot-casts-allocate-in-rapier.md`.

**Changed**

- `devTools/animation/humanoidLocomotionGraph.test.ts`: the modifiers' order, the `FOOT_IK`'s floor, and the clamp's ends, floor and AnimStates.
- The readme: the ray batch and the engine's groups, `floor: 'CASTS'` and `LIMB_CLAMP` in Animation, the casts' cost in the performance table, the mannequin in the terrain showcase, the animation showcase's hill, the gym's stairs.
- The root `CLAUDE.md`: the bench's `--feet`, the feet's casts and `LIMB_CLAMP` in the animation feature's lines, the reserved groups and the ray batch in Physics. `devTools/verify/CLAUDE.md`: the scene runner's variants.
- `devTools/verify/baselines/`: `api.json` (the ray batch, the groups and the clamp's types on their entries), `bundle.json` (`AnimGraphRuntime.js` +6.1 kB gzip, `EngineRapier.js` +0.3 kB) and `docs.json` (100 % throughout).

## 2026-12-29 — p401_ik-solvers-limits-and-targets (p401 Phases 0-7)

The procedural animation epic's first plan (p400's child p401): inverse kinematics on the animation graph. There are three solvers of our own (two-bone with a pole, FABRIK and CCD), joint limits in the rig JSON with defaults for every humanoid bone, IK targets an app points at a place, an entity or a bone, and the first two IK pose modifiers, `TWO_BONE_IK` and `CHAIN_IK`. A debug draw shows what every modifier did. The robot arm reaches for blocks, grabs them and sets them down in the new Hub example `ikReach`. Everything the epic's later plans solve (feet, look-at, hands, springs, ragdolls) builds on this.

### Engine 6.53.0 (Sunset)

**Added**

- **IK targets** (on `aekasha/animation`): a graph declares its targets (`AnimGraphDef.targets`, each `POINT` or `TRANSFORM`, `AnimTargetDef`), and `setAnimationTarget(entityId, name, target | null, world?)` sets one:
  - a world place, `{ position, rotation? }` (written straight into the instance's slot, so a call every frame allocates nothing);
  - an entity, `{ entity, offset? }` (an item attached to a bone is read at its socket in this frame's pose);
  - a bone, a role or a rig socket of this instance or another one, `{ instance?, socket | role | bone, offset? }` (an instance reading another's bone is posed after it, so it reads this frame's pose).

  `getAnimationTarget` gives where a target was set or last read. Types: `AnimationTarget`, `AnimationWorldTarget`, `AnimationEntityTarget`, `AnimationBoneTarget`, `AnimationTargetPoint`. A target left unset turns its modifiers off.
- **`TWO_BONE_IK`** (`AnimTwoBoneIkDef`): a limb (`root`, `mid`, `end`) bent toward a target, with a `pole` (a direction in the visual's frame, or another target) for its knee or elbow, a `softReach` near full extension, and `matchRotation` turning the end to a `TRANSFORM` target. A twist bone between two of the three (the MPFB human's) keeps its rotation.
- **`CHAIN_IK`** (`AnimChainIkDef`): a chain from `from` to `to` turned toward a target by `FABRIK` or `CCD`, within the rig's joint limits, its `tip` a point in the end bone's frame or a rig socket's name (`tip: 'grip'`), with `iterations`, `tolerance` and CCD's damping, `maxStep`.
- Both take a `weight` (a value) and a `layer`. Under weight 1 each solved bone's rotation is blended from the clip's toward the solve's. Each bone field is a role when it's one of `BONE_ROLES`, else a bone's name, so a rig without roles (the robot arm, the tentacle) is solved too. The gather checks the bones by name against the import and a tip's socket against its rig.
- **Joint limits** in the rig JSON, `limits` (`RigJointLimitDef`): by role or bone name, a swing cone (one half-angle or two), a twist range or a hinge (`'X' | 'Y' | 'Z'` with its range), in degrees against the bone's rest rotation; `{}` frees a joint. The twist axis is each bone's length, measured from its rest pose, so it holds for a rig whose bones lie along any axis. **`HUMANOID_JOINT_LIMITS`** are the defaults for every humanoid role: hinges for the knees and elbows, swing-twist joints for the rest, measured to move at most 1.6 % of the toolkit humanoids' clip keys more than 2°. The gather refuses a role the rig lacks, a bone two keys name and a bone its import lacks. `setAnimationGraphAsync` takes `limits` and `sockets`, by default the import's rig JSON's.
- **`setPoseModifierDebugDraw(entityId, isDrawn, { modifier? })`** on `aekasha/debug` (`PoseModifierDebugDrawOptions`): draws what an instance's pose modifiers did, from a key in the app. Each of the seven types draws its own: the legs and the pelvis' drop, the hips' turn, the foot locks, the floor under each foot, the aim's turn, and the IK's chain, target, pole, joint limits (cones and arcs) and miss. Nothing of it is in a production build.
- The debugger:
  - The Animation section (the Character state and animated instance windows) has a Draw toggle under each modifier, the IK modifiers' weight, miss and iterations, and an "IK targets" folder with each target's source and place.
  - The animation editor's Skeleton tab shows and edits a bone's joint limit (the default or the rig's, free, swing and twist, or a hinge) into the rig's draft, drawn at the bone. Its graph sandbox attaches with the rig's limits and sockets, and its Graph tab's "IK targets" folder puts each target on the stage as a point to drag. The Graph data tab edits a graph's targets (a rename goes through every modifier) and both IK modifiers' fields.
- The docs: the Hub's Animation page (Reaching with IK, with where a target is, `TWO_BONE_IK`, `CHAIN_IK`, one chain per job and CCD's dead ends; Joint limits; the editor's IK targets and Joint limit folder; Debugging's Draw toggles and `setPoseModifierDebugDraw`; Performance's What IK costs; Key APIs), the Debug suite page, animation's `CLAUDE.md` (the solvers, the targets, the two modifiers, joint limits, the measurements) and its editor's.

**Changed**

- The animation graph's runtime chunk, `AnimGraphRuntime.js`, grew from 36.9 to 47.1 kB gzip (the solvers, the limits, the targets and the two modifiers). It loads with the first graph, so the first download is unchanged but for the new scene's data.

### Toolkit 3.14.0 (Gibbous)

**Added**

- **The robot arm's IK graph**, `roboticArm.animGraph.json` with `roboticArm.clipSet.json` beside the model. Three CCD `CHAIN_IK`s by bone name point the claw straight down at a `grip` target: the turret turns the arm toward it, the arm brings the wrist over it, and the claw points at it. A `claw` layer closes the fingers on the Fact `isGripping`. Over the example's reach (0.45-1.1 m out, 0.06-0.5 m up) the worst miss is 0.85 mm, with the claw at most 0.52° off straight down.
- **`roboticArm.rig.json`:** the arm's joint limits by bone name (the turret's and arm3's yaw and roll, the two pitches, the fingers, the wrist's pitch and roll as a swing-twist joint), each leaving its three clips alone, and a `grip` socket between the hooks.

**Changed**

- `mpfbHuman.rig.json`'s elbows have a hinge range of their own (`[-60, 110]`), since its rest pose bends them about 47°.
- The arm's import description names its graph.

### App 1.56.0 (Preschooler)

**Added**

- **The IK reach example** (`src/app/examples/ikReach/`, scene `exampleIkReach`, "Example: IK reach"): the robot arm on a floor with its reach band drawn and three blocks. A ring follows the pointer or the move keys within the band, and the arm's grip follows the ring. A click, a tap, Space or a pad's bottom button picks up the block under the ring (the claw goes down, closes, and the block goes onto the `grip` socket with `attachToBone`) or sets the held one down there. G toggles the IK debug draw in the debug env. It has a Hub image and a page in the Hub's Examples.

### Project

**Added**

- `devTools/bench/ikBench.ts`: the IK modifiers' solves on the toolkit's rigs from their GLBs, in Node and in a headless Chromium. Its figures (desktop, Node / Chromium): a two-bone leg 0.35 / 0.48 µs a solve, the arm's three CCD chains 4.0 / 4.4 µs, the 12-bone tentacle by FABRIK 8.8 / 8.7 µs, and with 30° cones at each joint FABRIK 21 / 25 µs and CCD 22 / 25 µs.
- `devTools/bench/ikSpike.ts` (and `ikSpike.bench.ts`): Phase 0's comparison with three's `CCDIKSolver` on the arm. Ours is 4-5× faster with a smaller miss at every iteration count, so three's is never used.
- `devTools/animation/jointLimitsReport.ts`: how far each toolkit rig's joint limits move its clips' keys, per bone, for tuning the defaults and a rig's own.
- `devTools/animation/roboticArmReach.test.ts`: the arm's graph solved over the example's reach (the miss, the claw's angle, the pinch axis).
- `docs/issues/i080_fabrik-stalls-with-tight-cones.md`: on the tentacle with 30° cones FABRIK stops 16-19 cm short at p95 whatever the iterations, where CCD reaches every target. The Hub page recommends FABRIK for free or loosely limited chains.
- The scene runner's `exampleIkReach` entry (`hover`, and `held` with the block in the claw).

**Changed**

- The gather: an IK modifier's roles count as required roles, a graph's bones by name are checked against its character's import, a tip's socket against the rig, and a scene whose graph has an IK modifier lists its imports' rigs. `animationShowcase` and `skinnedBounds` now list the arm's rig.
- `devTools/engineImports.test.ts` allows the bench and the report to import `PoseIK.ts`, `PoseMath.ts` and `JointLimits.ts`.
- The readme: IK in the Animation feature, the robotic arm's graph among the models, IK's cost in the performance table, the joint limits report among the commands, the IK reach example.
- The root `CLAUDE.md`: the two tools, and IK in the animation feature's and the robot arm's lines.
- `devTools/verify/baselines/`: `api.json` (the IK names on `aekasha/animation`, `setPoseModifierDebugDraw` on `aekasha/debug`), `bundle.json` (`AnimGraphRuntime.js` +10.2 kB gzip, `AnimGraphSeam.js` +0.2 kB, `exampleIkReach.js` 3.1 kB, the main chunk's app data 53.5 → 54.6 kB) and `docs.json` (100 % throughout).

## 2026-12-26 — p389_animation-showcase-and-handbook (p389 Phases 1-4)

The animation epic's closing plan (p380's child p389): the verification scene finished, and the handbook. `animationShowcase` gains a front stage with three new rows: the toolkit graph's upper body over each gait, six bodies landing together from 1, 3 and 5.5 m, and a crowd of sixty on the animation LOD, each copy tinted by its rate. It also gets a new overview and Hub image, and runs that reach into the locomotion script's legs and count its events. The Hub's Techniques section has a new Animation group of five guides: rigging and animating a character in Blender, importing clips and retargeting a library, building a locomotion graph, adding a weapon stance to the upper body, and debugging animation. The Animation feature page links them and lists every export of `aekasha/animation`. The toolkit graph's aim offset is now a Var, so a rifle stance points where its own clips do. The animation epic (p380: p379, p381-p389) is done.

### Engine 6.52.1 (Sunset)

**Changed**

- The docs: the Hub's Animation page is now the reference the guides lean on. It links the five guides where they extend a section and lists them in Read more. Key APIs takes the 29 exports the page described without a link, so every export of `aekasha/animation` is linked. The Facts table gains `velocityForward`, `velocityLeft`, `intentForward` and `intentLeft`, which the character fills. The rig JSON's keys are in one place, Animation LOD describes the showcase's crowd row, and Making it yours names the front stage's rows. Animation's `CLAUDE.md` describes the AIM_YAW's Var and the showcase's front stage, overview and runs.

### Toolkit 3.13.1 (Gibbous)

**Fixed**

- `humanoidLocomotion`'s aim took the pistol idle's 6.6° in every stance: its `AIM_YAW` and its five hits' `turn`s subtracted 0.115 from `aimYaw`, so a rifle set aimed straight ahead pointed 6.6° off. A `NUMBER` Var `aimYawOffset` replaces the constant. `pistolIdle`, `pistolFire` and `pistolReload` write 0.115 in their `onEnter`, and `rifleIdle`, `rifleFire` and `rifleReload` write 0. Through a holster the Var keeps the gun's value while the aim eases out. The pistol aims as before. A rifle that points elsewhere changes the rifle's three values in a copy of the graph.

### App 1.55.0 (Preschooler)

**Added**

- `animationShowcase`'s front stage, past the main ground's front edge and out of every earlier preset's view, on a ground of its own. It has three rows, each with a camera preset, a key and a scene runner run:
  - **The upper body block** (`u`): `humanoidLocomotion` on Ækasha mannequins without bodies, each gait (idle, walk, jog, crouch walk) under each stance (the pistol aimed at a target, the one-hand carry, the carry). The items sit on their sockets, and each copy's label shows its upper layer's AnimState.
  - **The landings** (`l`): six JSON characters on a fixed ground, dropped from 1, 3 and 5.5 m standing and at a jog (`animationShowcaseLandingLegs.ts`, on the simulation lint). They're lifted so all six touch down together every 12 s, and the frame at 2 s shows every landing the graph has: the dip, the hard landing, the roll and the tumbles, then the get-ups.
  - **The crowd** (`c`): sixty Ækasha and UAL mannequins and MPFB humans round a third-person camera of its own, standing, walking and jogging, each on `ANIMATION_LOD_PRESET` with `setAnimationLod`. The MPFB humans also use their distant mesh level. Each copy is tinted by its rate (every frame, every 2nd, every 4th, off screen), with a legend on the ground.
- The locomotion script runs a second row's legs: a wait's `until`, a leg's `startAt` and a runner's own legs, one script and one step system for both rows.

**Changed**

- The overview frames every row but the crowd from over the front stage (`OVERVIEW_POSE`), and the Hub image is a new shot of it: the landing bodies in the air over their shadows, the block in its stances.
- The sun's shadow box covers both stages (its target at z 24, the box 106 × 104 m, `HIGH` kept).
- The locomotion row's labels fade with distance, and the keys' and the views' descriptions, the scene's description and its file's header name the new rows.
- The LOD tints (`VIEW_TINTS`, `getTintIndex`) moved from `animationBench`'s view to `src/app/shared/animationLodTints.ts`, shared by the bench and the showcase.

### Project

**Added**

- The Hub's Animation guides, a new group in the Techniques section after Assets: "Rig and animate a character in Blender" (`techniques/animation-blender-rigging/`), "Import clips and retarget a library" (`animation-importing-clips/`), "Build a locomotion graph" (`animation-locomotion-graph/`), "Add a weapon stance to the upper body" (`animation-upper-body/`) and "Debug animation" (`animation-debugging/`). Each was checked against the code, a background Blender 5.3 or the running engine: the library's round trip through Blender, the retarget script against the shipped MPFB clips, every graph block through the gather, the sandbox's AnimStates, and the aim measured on WebGPU. The Blender prop tutorial's Read next and the Armed character example link them.
- The scene runner: a variant's own `probeSteps` and `events` (`SceneVariant`, resolved by `sceneSelect.ts`' `getRunSettings`, tested), and a snapshot tolerance per configuration (`SnapshotSetting.configs`, `getSnapshotSetting`). `animationShowcase` has four new runs (`upperBody`, `landings`, `crowd`, and `locomotionMoving` at 540 steps, in the walk ring's star) and counts `animation.notify`, `animation.clipEvent` and `animation.action` in every run. Its worker targets allow 1 mean and 1.5 % of the pixels, because their probe report reaches the main thread 3-11 frames after its step, so the frame clock's clips are a few frames out of phase; the hashes and paths stay exact. 90 runs recorded (18 × 5 configurations).
- `python` among the Hub's code block languages (shiki's `py` alias with it) and `.py` among the snippets' extensions.

**Changed**

- `humanoidLocomotionGraph.test.ts` checks the aim's Var: its writes, the AIM_YAW and the hits' turns.
- The readme: the Animation feature's line names the guides; a new highlight, "Animation, from Blender to a crowd" (the showcase's image, its rows, the M2's figures, the five guides); the data-driven list names characters, rigs, clip sets and graphs; the project structure lists the `animation` feature folder.
- `devTools/verify/CLAUDE.md`'s scene runner line: a variant's `probeSteps` and `events`, and the snapshot setting's `configs`.
- `devTools/verify/baselines/bundle.json` recorded for the branch: `animationShowcase.js` 13.0 → 16.0 kB gzip (the three rows), `AnimationLodApi.js` 0.8 → 1.0 kB (the crowd is the first production scene to call `setAnimationLod`), and the first download's app data +0.7 kB (the showcase's scene JSON).
- **The animation epic is closed** (p380: p379, p381-p389). Its plans are removed; their text is in git history. Their open items went into `docs/plans/p990_follow-ups-from-done-plans.md` (a new Engine events section; Assets, Debugger, Editor views, UI kit, Animation and Ækasha Hub), into p421 (traversal) and into the IK and audio prompts (`docs/templates/todo-plan-prompts.txt`). The open plans, the prompts and the `CLAUDE.md` files that pointed at them point at the nested notes and the Hub instead.

## 2026-12-23 — p388_animation-lod-and-performance (p388 Phases 1-7)

The animation epic's performance plan (p380's child p388): what an animated character costs on the toolkit's locomotion graph, measured on a MacBook Air M2 at 10 to 200 characters, and those costs cut where the figures showed they matter. The per-frame allocations are gone, each layer poses only the bones it uses, the engine writes the skin matrices itself, an opt-in animation LOD evaluates distant and off-screen characters less often and stops posing their small bones, and the MPFB human has a distant mesh level. 100 mannequins in a third-person crowd went from 2.73 to 0.78 ms of animation a frame with the LOD's preset. A worker evaluation was spiked and left as a follow-up.

### Engine 6.52.0 (Sunset)

**Added**

- **Animation LOD** (opt-in, on `aekasha/animation`): `AnimationLodDef` (`levels` of `{ screenSize, rate, drop? }`, `offScreen.rate`, `hysteresis`), from `AppConfig.animation.lod` for every instance, `setAnimationLod(entityId, def | 'NONE' | null, world?)` for one (`'NONE'`: every frame, a player's character), or a character asset's `animation.lod`. Each instance's screen size is measured from the main camera, so no `lod()` is needed:
  - **The rates:** an instance is posed once every `rate` frames, staggered, its pose held between and the missed time added at its next, so notifies and events come once, at most N-1 frames late. A character coming into view or spawned is posed on its first frame.
  - **Off screen** (outside the camera's view and not drawn in any pass the frame before, shadows included): the graph advances without a pose (Facts, transitions, actions, notifies, events), its switches dropped, so its first pose back is fresh.
  - **Bone LOD:** a level's `drop` (`AnimationLodDropEntry`, a Bone mask's syntax) holds bones at their last pose, following their parents; a pose modifier's chain is never dropped.
  - **`ANIMATION_LOD_PRESET`:** every frame from a screen size of 0.25, every 2nd down to 0.08, every 4th beyond (where the fingers, twist bones and face are held) and off screen.
  - The debugger: the Animation section's LOD row and Status, the Animation tab's row, and the profiler's "held" and "advanced" counts.
- **A skinned mesh's distant level:** a skinned `<mesh>__lod<n>` in a GLB, on the base's joints, is spawned hidden on the same bones and shown in the base meshes' place by a LOD on the instance's root (`SpawnImportedParams.lod`, or `setMeshLod` on its `animationEntityId`), at once, its `castShadow` per level; refused and warned on other joints.
- `LodTarget.measure` on `aekasha/lod`: a target's own world centre and radius for the selection.

**Changed**

- **The skin matrices are the engine's:** each skeleton's `update` writes world × inverse bind from the instance's matrices with an affine product (3-6× three's `Skeleton.update` in Chrome), only when the pose changed since its last write, so a held pose writes nothing; three's motion-vector copy and its once-a-frame guard stay.
- **A layer poses only the bones it uses:** each layer of an animation graph samples, resolves, inertializes and combines a list of bones (its mask's, with their ancestors in `MESH`), and a bone no clip tracks and no modifier or `MESH` layer needs isn't posed (the MPFB human's face, toes and helpers: 89 of 164 bones). The pose is the same; the toolkit graph's evaluation is 12 % (65 bones) to 27 % (164 bones) faster.
- The rig's world matrices use the affine product too (10-17 % off the evaluation).
- `lod()`'s selection measures through a target's `measure` when it has one.
- The lazy animation chunks grew (`AnimationEvaluate.js` 6.8 → 9.4 kB gzip, `AnimationSpawn.js` 4.0 → 5.4, `AnimGraphRuntime.js` 35.5 → 36.9, `AnimationGLTF.js` 2.2 → 2.8), and `AnimationLodApi.js` (0.8 kB) is new; the first download and every budget are unchanged.
- The docs: the Hub's Animation page (Performance: what a character costs, Animation LOD, A distant mesh level, the older desktop figures), the Characters page (`animation.lod`, the player at `'NONE'`), the asset optimization guide (a skinned distant level from Blender); animation's `CLAUDE.md` (a new Animation LOD section), character's and LOD's.

**Fixed**

- **The toolkit graph allocated every frame:** a `FOOT_LOCK`'s frame time passed as an argument, and the character fact source's helpers returning doubles (1.2-3.4 KB a frame at 100 characters). Now under 1 byte a character a frame in the steady state.

### Toolkit 3.13.0 (Gibbous)

**Added**

- The MPFB human's distant level, `MpfbHuman__lod1` in `mpfbHuman.glb`: 5,998 triangles on the same skin, its seven materials' base colours packed into one 1024 × 768 atlas (one draw for the base's seven), made by `devTools/blender/buildMpfbHuman.py`. 100 humans at the level cost the render's submit 1.63 ms instead of 6.15 on the M2. Its download is 1.43 MB (1.26 before; the budget 1.5).

### App 1.54.0 (Preschooler)

**Added**

- The `animationBench` debug scene's new paths: `toolkit` (the toolkit's locomotion graph with its upper layers on the Ækasha mannequin, the UAL mannequin or the MPFB human, a scripted mix of Facts), `characters` (the same on dynamic character bodies), `worker-spike` (the evaluation in a module worker, the poses back through shared memory a frame late), the sun's shadow, a third-person crowd spread, the animation LOD and mesh levels, a frame pad, and a view mode dollying through the crowd with each character tinted by its rate.

### Project

**Added**

- `devTools/bench/animationBench.ts`: `--paths toolkit,characters,worker-spike`, `--models`, `--worker`, `--shadow`, `--spread`, `--lod` with `--lod-def`, `--pad-ms`, `--mesh-levels`, `--profile` (a CPU profile's split into the animation's costs, on the dev server) and `--build` (a minified test build, the record); its tables in `animationBenchToolkit.ts`, its trace and heap readers in `animationBenchProfiles.ts`, with tests.
- `devTools/bench/benchBuild.ts`: the bench build and its static server with the COOP and COEP headers, shared with `instanceStress.ts`.
- `devTools/blender/buildMpfbHuman.py` builds the human's distant level.

**Changed**

- The bench scene's bodies script is on the simulation lint's list, and its worker entry is the fourth `moduleSideEffects.test.ts` exempts.

## 2026-12-21 — p387_animation-graph-editing (p387 Phases 1-5)

The animation epic's editing (p380's child p387): the animation editor makes and edits the data an animation graph runs on. A model's rig (its bone roles and sockets), a clip set's slots and variants, and a graph's Facts, Vars, layers, AnimStates, pose modifiers, Bone masks and Transition tables, the rows as a table or as a state machine drawn with the UI kit's new node graph. Every edit is undoable, runs at once in the graph playing in the sandbox, which goes on where it was, and is saved into the asset's JSON by the Æ menu.

### Engine 6.51.0 (Sunset)

**Added**

- **Create forms for the animation data**, in a new `ANIMATION` group of `CreateFormGroup` (the Plus menu's Animation group, after Physics) and on the Animation tab's Create button:
  - **Rig:** for an import with a skin and no rig, its bone roles found by its bones' names and depths (the UAL library's, MPFB's, Mixamo's and Blender's names; the three committed rigs' roles found exactly).
  - **Clip set:** empty, a slot for every clip of an import (named in camel case), or a copy of a set.
  - **Animation graph:** a minimal one, an idle and a move (a 1D blend over `speed`), or a copy of a graph.
  - The animation editor's "New rig…", "New graph…" and "New clip set…" open them for the model shown, and the new file is in use after the reload.
- **Editing in the animation editor**, each asset's edits a draft in localStorage, every edit an undo entry, saved by "Save scene" into the file whole, in its key order:
  - **The Skeleton tab:** the selected bone's role, "Find roles by name", the rig's sockets (added at a bone, renamed, moved, turned, scaled, removed) with the item at a socket following them, and a Bone mask folder painting a graph's mask on the bones (each bone's weight and where it comes from, its entries in order).
  - **The Clip set tab:** a set's import and its slots (added from the clip shown, renamed, their clips and variants changed, removed). "Add to a clip set" opens a set there.
  - **The Graph data tab:** a graph's name and description, Facts, Vars, sync groups, masks, drift, pose modifiers, layers and their AnimStates with every field the schema allows where it allows it, and its problems by path, each a link to its field. A rename (a Fact, a Var, an AnimState, a layer, a mask, a sync group, an enum's name) goes through every condition and reference in the graph.
  - **The condition field:** a row's `when`, a Phrase's `stopWhen` and the value expressions, checked as they're typed against the graph's names, the error's column marked, with completions (Facts, Vars, built-ins, functions, an enum Fact's names after `==`).
  - **The Transition table window**, editable: rows added, duplicated, deleted and moved (Alt + the arrows), the selected row's fields in a pane, a row's problems on its number; live while the sandbox runs the draft.
  - **Its Machine view:** the layer as a state machine (a node per AnimState, an Any node, an edge per pair of AnimStates with rows), the current AnimState, the active ones' weights and the row firing live and followed; edges drawn into new rows, rows and AnimStates deleted, nodes moved and their places saved in the graph's JSON.
  - **Live:** an edit of the running graph, or of the rig's roles, attaches it again with each layer's AnimStates, phases, Facts and Vars carried over by name, so it goes on where it was; a draft with problems leaves the last graph running and says why. A clip set's edit swaps its changed slots in place.
  - **Saving:** three global save sources (`animationEditor.rigs`, `.clipSets`, `.animGraphs`), each refusing what the gather would and a file changed by hand since the draft began ("Discard the draft" in the tab).
- **`createNodeGraph`** on `aekasha/ui` (`NodeGraph`, `NodeGraphProps`, `NodeGraphNode`, `NodeGraphEdge`, `NodeGraphNodeState`, `NodeGraphEdgeState`, `NodeGraphMoveChange`, `NodeGraphView`, `NodeGraphData`, `NodeGraphConnection`, `NodeGraphItemRef`, `NodeGraphPoint`): boxes joined by arrows, laid out by themselves (layered from `roots`, crossings reduced, a tall column wrapped), with live states (current, active with a weight, firing, muted, a problem), pan, zoom, fit, `minStartZoom` and `reveal` for a large graph, and moves, edges drawn and deletes reported to the owner. It's operable by keyboard (the arrows to the nearest node, `[` / `]` along its edges, `c` to draw an edge) and announced to screen readers.
- **`AnimGraphAssetSchema`'s `__layout`:** the machine view's node places, kept in development data and left out of production builds.
- **`DebuggerPaneFolder.onExpandedChange`** on `aekasha/debug`: a pane folder's open state, told at the build and at each toggle.
- The test bridge (version 13): `openAnimationEditor`'s `time` (the clip held there, the transport paused) and the tab host `ANIMATION_EDITOR`.
- The docs: the Hub's Animation page (the animation editor's Making animation data, Edits, drafts and saving, Editing a rig, The Clip set tab, Editing a graph, Typing a condition, The Transition table, The machine view), the Debug suite page (Creating assets' Animation data), the UI kit's data page (Node graphs, Editing a graph) and component library; the animation editor's own `CLAUDE.md`, the animation, debug and UI kit ones.

**Changed**

- "Add to a clip set" adds the slot as an edit of the set's draft (undoable, live), not a write into its file.
- The gather's checks of rigs, clip sets and graphs are the engine's (`AnimationAssetChecks.ts`, which no shipping code imports), so the editor's saves refuse exactly what the gather would.
- The graph's compile keeps each problem's path and a condition's column (`AnimConditionError`'s `column` and `reason`); its error text is the same. The lazy `AnimGraphRuntime.js` grew 273 B gzipped (36,080 → 36,353); the first download and every budget are unchanged.
- The Graph tab's "Transition table…" opens the editor's editable window (920 × 480 by default); the instances' windows stay read-only, sharing its rows and columns.

**Fixed**

- The Skeleton tab's "Item at a socket" said the model had no rig JSON for a rig without sockets.

### Project

**Added**

- The scene runner's `debugger` configuration opens the animation editor (`SceneDebuggerConfig.animationEditor`: a model, a clip and a time) and shoots its selector and every tab; `testDebugScene` holds `aekashaMannequin` at `Idle_Loop`'s 0.5 s.
- `src/app/animations/`, the app's type folder for animation graphs and clip sets several scenes share (`layoutRules.ts`).
- The create forms' cases in `devTools/gather/createForms.test.ts` (every graph starter compiled) and the node graph's "Used by" on the component library page (`COMPONENT_USES`).

**Changed**

- `devTools/gather/animation.ts` takes its rig, clip set and graph checks from the engine's `AnimationAssetChecks.ts` (on `engineImports.test.ts`' list with the three create forms), and strips a graph's `__layout` from production data.

## 2026-12-17 — p383_animation-editor-view (p383 Phases 1-6)

The animation epic's editor view (p380's child p383): every animated model of the project on a stage of its own, where a clip is played, scrubbed and looked at with its skeleton, its root motion and its feet's curves. A clip set's sync markers, notifies and contacts are edited on the timeline and saved into its JSON, and a whole animation graph runs there with its Facts and a stand-in character set by hand. A scene's animated instance opens in it in the pose of that moment. Its timeline is a new UI kit component. All of it is debug code: a production build carries two small seams.

### Engine 6.50.0 (Sunset)

**Added**

- **The animation editor**, an editor view registered by `animation()`'s debug hook (the film strip button at the top left):
  - **Models and clips:** every animated import with a mesh, whatever the scene lists. Each has its own clips and those of every clip library that fits its rig (80 % of the library's bones by name), and another model keeps the clip and its time. A library that fits no model shows as a skeleton. The material is the model's character's, or one picked from the project's.
  - **The transport:** loop, ping-pong and once, reverse, 0.1-2×, a frame step and a loop range, on the timeline or by the keys (Space, the arrows, Home, End, L, T), kept per model and clip.
  - **What shows:** the skeleton with its roles and sockets, a bone tree and a bone's transforms; the root motion in place or travelling, with its path; the root's speed and turn and each foot's sole height and ground speed as curves, the contacts shaded behind.
  - **A crossfade** into a second clip on one timeline, scrubbed both ways.
  - **Editing a clip set:** its markers, notifies and contacts as editable lanes, each clip's own speed, the selected item's fields, and "Find the plants", which fills in the feet's markers, footstep notifies and contacts from the model's motion. Every gesture undoes. The edits are drafts in localStorage until the Æ menu's save writes the set's JSON, checked as the gather would. "Copy to them" keeps the other sets naming the clip in step, and "Add to a clip set" gives a clip a slot.
  - **The graph sandbox:** a graph of the project's on the model, its clip sets reordered, added or taken off, with the drafts in it. A stand-in body moves by the dynamic controller's rules (a stick, W A S D, run, crouch, a jump, a drop from a height), and the other Facts are fields. It shows the Animation section's state with Force, Hold, the actions and the Transition table, a Bone mask's weights on the skeleton, and a blend space or an additive AnimState alone.
  - **An item at a rig's socket:** a test box or an import, to check a grip.
- **"Open in animation editor"** in the windows of an animated instance (and the Character state window): the editor on its model, held in that moment's pose, with its graph, clip sets and Facts when the graph is the project's.
- **`createTimeline`** on `aekasha/ui` (`Timeline`, `TimelineProps`, `TimelineLane`, `TimelineItem`, `TimelineItemsChange` and the rest of its types): a ruler in seconds or frames, a playhead, a loop range, zoom and scroll, and lanes of points and spans, read-only or editable (add, move, rename, delete, a span's ends, snapped to frames). It's operable by keyboard, and `setTime` runs every frame without making an element.
- **`spawnImportedAsset`'s `world`:** the ECS world the entities are made in (default the default one).
- The test bridge (version 12): `openAnimationEditor({ model?, clip? })` and `closeAnimationEditor()`.
- The docs: the Hub's Animation page (The animation editor), the Debug suite page (Editor views, Saving your edits), the UI kit's data page (Timelines, Editing a lane) and component library; the animation, `debug/editors/`, debug, Views, scene and UI kit `CLAUDE.md` files.

**Changed**

- The editor views share what the material editor had: the selector (`createEditorSelector`, a card's picture and a piece of the editor's own over the cards), the saved selector and drawer state, the studio environment and the debug key list. The material editor looks and works as before.
- "Save scene" saves global changes too: a clip set's, from any scene.
- The evaluator gives its events to a sink while one is set, and a graph's attach can bring its own registry of clip metadata, both in debug builds only. `animationBench` finds no difference from before (100 characters: 17 → 16 B a frame and 10.2 µs a character on the clip player, 56 → 57 B and 14.4 → 13.5 µs on a graph, each within the runs' spread).

**Fixed**

- A filtered `createList` without virtual rows hid nothing: the rows' `display` won over `hidden`.
- The Animation section and the Transition table threw on a graph attached but not evaluated yet (an instance hidden from its start): they show no AnimState until it is.
- The skeleton overlay drew its empty lines, which WebGPU warned about: a line with nothing in it is hidden.

### Toolkit 3.12.1 (Gibbous)

**Changed**

- The eight `humanoidLocomotion` clip sets are their own source: edit the JSONs, in the animation editor or by hand. Their slots, clips and times are the same. The base sets' `description`s hold the notes on every time corrected by hand, which were in the script that wrote them.

### Project

**Added**

- `devTools/animation/humanoidLocomotionClipSets.test.ts` checks the eight sets: each library's set and its MPFB copy agree within two frames, each foot's notify has its marker, each plant is inside a contact, and every slot of the graph is filled.

**Changed**

- `findSyncMarkers.ts`' heuristic is the animation editor's `_dbg__FootPlants.ts`, which the script imports. It prints the same.
- The bundle, API and docs baselines are recorded again.

**Removed**

- `devTools/animation/buildHumanoidLocomotion.ts` and its test: the clip sets are no longer generated.

## 2026-12-16 — p385-p386_locomotion-and-upper-body (p385 Phases 1-7, p386 Phases 1-7)

The animation epic's locomotion set and the upper body over it (p380's children p385 and p386). The toolkit's `humanoidLocomotion` graph animates a physics-driven capsule on any rig with the humanoid roles. Starts begin with the input, stops land on the planted foot, the body turns in place and pivots, and it jumps, lands by impact, slides, tumbles, gets up and crouches inside the capsule. The capsule still moves the character, and the graph times its clips to it: by speed, by the distance left to stop or turn, or by a value. The visual lags, tilts and stands on the floor apart from the body, and pose modifiers warp the stride and the hips and lock the feet to the ground. The gym's player and a second look in the Character example are the animated Ækasha mannequin, and every character path hash is unchanged.

Over the legs, the same graph's upper body does its own work, with no clip made for each pair: a pistol drawn, aimed at a point, fired and reloaded, a crate or a lantern picked up, carried and put down, gestures, hits from any direction and a heavy breath. The engine's part works on any graph: eased layers, an additive reference and a turn per AnimState, an aim modifier, actions asked for once and heard on a channel, and bone sockets for what a hand holds. The Hub has an armed character example.

### Engine 6.49.0 (Sunset)

**Added**

- **Matching the body** on `aekasha/animation`, an AnimState's `match`:
  - **Speed** (`AnimSpeedMatchDef`: `{ speed, clamp? }`): the playback rate is the value over the clips' blended root speed × the visual's scale, clamped (default `[0.8, 1.25]`). The share outside the clamp is the stride ratio a `STRIDE_WARP` takes on, and with one the rate leaves the clamp by what the warp's range can't take. Each clip's root curves (ground distance, yaw, offsets, its turning point) are read from its own `root` track when a graph's playback is made and cached per clip and rig; a clip set's clip can give `speed`, the feet's speed over the root's.
  - **Distance** (`AnimDistanceMatchDef`, `AnimDistanceMatchKind`): `START` plays the clip's root path as far as the body has gone since the entry, `STOP` to the end of its travel as the body stops (`remaining`, default the Fact `stopDistance`), and `PIVOT` stops to the clip's turning point, then starts from it. The time's rate is clamped (default `[0.5, 3]`). A Phrase's start and stop take their own `match` over the Phrase's.
  - **Phase** (`AnimPhaseMatchDef`: `{ phase }`): the clip's phase is the value (a crouch's enter at `crouchBlend`), and notifies are told only while it moves forward.
- **The visual against the body:**
  - **The mount** (`AnimationMount`: an offset, a yaw and a uniform scale; `setAnimationMount`, `setAnimationGraphAsync`'s `mount`, a character asset's `animation.mount`). For a character it's derived at the attach: down half the capsule's `height`, the rig's +z turned to the body's +x, the rig scaled to the height from its rest pose. It's written as the skinned meshes' transform in the root.
  - **The drift**, per AnimState on the base layer: `yaw` (`AnimYawMode`: `BODY`, `HOLD` up to `maxYaw`, `CLIP` taking the clip's root yaw out of its pose and landing on the body at its end, `TRAVEL` along the velocity), `tilt` (`AnimTiltMode`: `BODY`, `UPRIGHT` for a get-up, `GROUND` along the slope for a slide) and `height` (`AnimHeightMode`: `BODY`, `GROUND` on the floor the character's ray sees, so the body's hops and stairs don't move the mesh). The graph's `drift` (`AnimDriftDef`: `yawRate`, `maxYaw`, `heightHalfLife`, `groundReach`), and the built-in `yawDrift` in conditions.
- **Pose modifiers**, the graph's `modifiers` (`AnimModifierDef`, `AnimModifierType`): an ordered list run after the layers' combine and before the bone write. Each names bones by role and takes a `weight` (a number, a Fact, a Var or an expression; skipped at 0). A missing role refuses the attach and fails the gather, and nothing allocates a frame.
  - `STRIDE_WARP` (`AnimStrideWarpDef`): the stride scaled along the clips' travel by the stride ratio, the pelvis lowered to keep the feet down.
  - `ORIENTATION_WARP` (`AnimOrientationWarpDef`): the hips and legs turned toward the move (`maxAngle`, default 45°), the spine back to the facing.
  - `FOOT_LOCK` (`AnimFootLockDef`): a foot held where it planted while its clips' share in their `contacts` is 0.5 or more, and the leg solved to it. It lets go past `maxDistance` (0.15 m), blends back over `blendTime` (0.15 s) and drops its locks on a teleport (25 m/s, or 1 m in a frame).
  - `FOOT_IK` (`AnimFootIkDef`): the feet on the plane of the floor ray's hit, never under it. The pelvis lowers up to `maxDrop` (0.25 m), eased by `dropHalfLife`, and the planted feet tilt to the normal. There's no cast per foot.
- **Contacts:** a clip set's clip `contacts` (`ClipContact`: `{ foot, start, end }`, the foot a bone or a role, a loop's may wrap), the clip's metadata like its markers.
- **The aim** (p386):
  - `AIM_YAW` (`AnimAimYawDef`), a fifth pose modifier: the spine turned to `yaw` (against the body's facing, the visual's drift taken out) in even shares up `SPINE_1` to `SPINE_3`, so the chest, the arms and the head turn by the whole angle and the hips and legs not at all. It's clamped to `maxAngle` (default 90°) and can follow a `layer`'s ease.
  - `getAimAngles(entityId, target, out, { role?, bone? })`: the yaw and the pitch from a bone (default the chest) to a world point, to set as the graph's Facts. Aim a gun from its hand.
- **Actions** (p386): an AnimState's `action` names a `TRIGGER` Fact, and its rows say when it can play.
  - `requestAnimationAction(entityId, name, { wait? })` asks for it, for up to `wait` seconds.
  - The channel `animation.action` (`AnimationActionEvent`) tells its `START`, then its `END` or `CUT`, or `REFUSED` when the wait runs out. An action never holds the body.
- **Bone sockets** (p386): `attachToBone(entityId, { instance, socket | role | bone, offset? })` puts an entity on an animated instance's bone, placed after the animation each frame and before the cameras (`APP_RENDER_SYNC_ORDER.BONE_SOCKETS`), and `detachFromBone` leaves it where it is. A `*.rig.json` names `sockets` (`RigSocketDef`: a role or a bone, a position, a rotation in degrees), so one item fits the hand of every rig. An entity with a physics body is refused.
- **Layers** (p386):
  - `weightBlendTime` eases a layer's weight over that many seconds, so a stance fades in and out. A layer at 0 isn't sampled.
  - An additive layer's AnimState takes its own `reference` (`REST`, its clip's `START` or `END`, or a slot at a time), so clips with different neutrals share a layer.
  - On an `ADDITIVE` `MESH` layer an AnimState's `turn` turns what it adds about the up, read at its entry and held: one hit clip answers a hit from any side.
- **The graph's values:** `abs`, `min`, `max`, `clamp` and `wrapAngle` in conditions. A layer's and a modifier's `weight`, an AnimState's `speed`, a blend space's axes and the orientation warp's `direction` take an expression, while a bare name stays a slot read. `startPhase` starts an AnimState's clip (a Phrase's start and stop too) at a phase on every entry, a seek that tells no notifies before it.
- **Readers:** `getAnimStatePart` (a Phrase's part), `getAnimYawDrift`, `getAnimTilt`, `getAnimFootLock`, and `getSceneAnimGraph` (a graph's definition from the scene's data).
- **The character's Facts**, filled when a graph declares them: `velocityForward`, `velocityLeft`, `intentForward` and `intentLeft` (the 2D blend spaces' axes), `stopDistance` (the grip's deceleration observed per character, 12.26 m/s² before the first stop), `targetSpeed`, `turnsToMove`, `wantsCrouch`, `faceUp`, `bodyTilt`, and the floor: `groundGap`, `fallSpeed`, `timeToGround` (gravity counted), `impactSpeed` and `tumbleSpeed`.
- **Debugging** (p386): the Animation section shows each layer's applied weight, an AnimState's action and turn, the aim's row, what's attached to the bones, and an Actions folder (the waiting requests, a request by hand, the last events). A shown skeleton draws its rig's sockets, and the Events tab and the world marks describe `animation.action`.
- The docs: the Hub's Animation page (Matching the body, The visual against the body, Pose modifiers, Additive layers, Aiming, Actions, Bones: sockets and attachments, Humanoid locomotion with The upper body, the data's one copy), the Characters page's An animated character, the Toolkit page's animations and models, the Character example's walkthrough (The second look), the new Armed character example; the animation and character `CLAUDE.md` files.

**Changed**

- **One notify per blend:** a blend space's notifies are its heaviest clip's, told at the AnimState's share, so `minWeight` 0.5 means "the AnimState in front" across a 2D blend and a crossfade.
- **The scene's data lists ids:** `SceneData.animGraphs`, `clipSets` and `rigs` are `string[]`, and the definitions are in the gathered data once, by id, however many scenes use them. A production build holds what its shipped scenes list, without `name` and `description`. An id the loading or current scene doesn't list is refused with a warning, as before.
- A scene's data holds its imports' rigs when its clip sets' notifies or its graphs' modifiers name a role, or the rig has sockets, not only for a mask. A role notify on an instance without a graph takes its import's rig's roles.
- A JSON character's imported visual casts and receives shadows.
- The presentation is written right after a graph's pose, so the drift shows in its own frame.
- The lazy chunks: `AnimGraphRuntime.js` 17.8 → 35.2 KiB gzipped (the matches, the drift, the modifiers, the actions, the additive references), `AnimGraphApi.js` 1.6 → 2.4 KiB, `AnimGraphSeam.js` 0.2 → 1.0 KiB (the scene data lookup), `AnimationEvaluate.js` +0.6 KiB, and a new `BoneSockets.js` (1.6 KiB). The first download's engine code grows by 0.2 KiB (the sockets' system).

**Fixed**

- A spawned dynamic character turned to +x on its first tick: `charRotation` starts at the visual's yaw now.

### Toolkit 3.12.0 (Gibbous)

**Added**

- **The `humanoidLocomotion` graph** (`src/toolkit/animations/humanoidLocomotion/humanoidLocomotion.animGraph.json`), for any character with the humanoid roles:
  - **What it plays** (on the base layer, 35 AnimStates and 172 rows with the upper body's full-body actions):
    - Standing: idle with its variants and 90° and 180° turns in place.
    - Moving: a move Phrase with walk and jog starts (forward, 90° and 180° each way), stops on the planted foot and pivots past 2.5 m/s. Its loop is a 2D blend space over the walk ring, the jog ring and the sprint.
    - Crouched: the crouch's enter and exit following the capsule's `crouchBlend`, the crouched idle and turns, and the crouch ring.
    - In the air: standing and running take-offs and the air, reaching for the ground before a landing and bracing before a tumble.
    - Landing: an additive dip by the landing's speed, past 6.5 m/s a hard landing or a roll.
    - The slide, the tumble's log roll and the get-ups by the side the body lies on.
  - **Its modifiers:** the two warps, `AIM_YAW`, `FOOT_LOCK` and `FOOT_IK`, the feet's off in the air, sliding, tumbling and getting up.
  - **Its inputs:** 25 of the character's Facts, and the app's for the upper body.
- **The graph's upper body** (p386), six layers over the legs and the landing's dip, none sampled until the app sets a Fact:
  - **Stances** by the Fact `stance`: `PISTOL` with its draw and holster, `CARRY` (two hands) and `CARRY_ONE_HAND` (the left arm swings with the legs). Each stance's set goes on once, under its name. A tumble, a roll, a hard landing or a slide plays whole and the stance comes back after it.
  - **The aim** by `aimYaw` and `aimPitch`: the library's pitch poses and `AIM_YAW`. With the target within 90° of the facing, the held pistol stays within 3° of it (the 95th percentile) over every leg of the showcase's script but the pivots and the 180° turns. A shot and a reload move it by their own clips.
  - **14 actions:** `fire`, `reload`, `interact`, `take`, `yes`, `no`, `interactLow`, `throw`, `dance`, `hit`, and the pick-up and put-down of each carry (`pickUpCarry`, `putDownCarry`, `pickUpCarryOneHand`, `putDownCarryOneHand`). `stopAction` ends a gesture or a full-body one. Their notifies (`shot`, `magIn`, `reach`, `take`, `lid`, `grip`, `release`) say when.
  - **Hits** by `hitYaw`, `hitArea` (chest, head, stomach, shoulders) and `hitStrength`, over anything the body does. The hands keep their hold and the feet don't slide.
  - **A heavy breath** by `exertion`, 0 to 1.
  - **No rifle:** the one CC0 source found never puts the left hand on the weapon. `RIFLE` is in the graph, waiting for an app's set of eight slots.
- **Its clip sets**, 105 slots each: `humanoidLocomotion` over `ualHumanoid` and its gap clips, and `humanoidLocomotionMpfb` over the MPFB human's. Each slot has sync markers, `footL` / `footR` notifies by role (`LEFT_FOOT`, `RIGHT_FOOT`, `minWeight` 0.5) and contacts, so the events example's footprints and footstep sounds work on it unchanged.
- **The stance sets** (p386): `humanoidPistol`, `humanoidCarry` and `humanoidCarryOneHand`, each with its `…Mpfb` copy for the MPFB human.
- **Eight gap clips** in both libraries, 31 in all (test quality, by script):
  - `Tumble_Start`, from the air pose into the log roll.
  - p386's `Pistol_Draw`, `Pistol_Holster`, `Idle_Carry_Loop`, `PickUp_Carry`, `PutDown_Carry`, `PickUp_Lantern` and `PutDown_Lantern`.
- **The pistol** (`models/props/pistol/`, p386): 376 triangles, 5.7 KB encoded, its origin at the grip, our own (CC0).
- **The humanoid rigs' sockets** (p386): `weaponR`, `holsterR`, `carryFront`, `carryFrontR` and `carryR` on `ualMannequin`, `aekashaMannequin` and `mpfbHuman`. On the MPFB human a drawn pistol shifts about 10 cm as the hand takes it, and a picked-up item about 9 cm: a hold fitted per rig waits for hand IK (p400).

**Changed**

- `Tumble_Loop` is made again as a log roll inside the capsule's radius (0.26 m from its axis on the UAL rig, 0.29 m on the MPFB human), arms guarding the head, in both libraries.
- `animations/CREDITS.md` lists `humanoidLocomotion/`, and `models/CREDITS.md` the pistol.

### App 1.53.0 (Preschooler)

**Added**

- **The Armed character example** (`exampleArmedCharacter`, p386): the mannequin on the toolkit graph with the pistol set and three targets around it. It draws and holsters (F), picks a target (T), strafes with the gun kept on it, fires (the left button or Space), reloads (R) and takes a hit from the target's side (G). `?exampleArmedCharacterDrawn=true` starts with the pistol drawn.
- **`animationShowcase`'s locomotion row** (key 1): the Ækasha mannequin and the MPFB human as JSON characters (`animationShowcaseLocomotion`, `animationShowcaseLocomotionMpfb`) on the toolkit graph, on a script on the step clock.
  - The script runs a star of the eight directions at walk, jog and sprint speeds, then starts, stops, pivots and turns in place, jumps, a ledge, drops and tumbles with both get-ups, and a slide down a ramp. It ends crouching, crouch walking and blocked under a low roof, and walking and running over a hill with a slope and steps.
  - Labels show each copy's AnimState, Phrase part, drift, tilt and feet's locks. The row has a ground and blocks of its own.
  - **Its upper body** (p386) runs on a clock of its own over the script: the stances in turn (unarmed, the pistol, the crate, the lantern), the aim at a moving sphere, every action, and hits from a dart's side. The exertion rises in the sprints.
  - **URL parameters:** `animationShowcaseStance` holds a stance, `animationShowcaseArmed` starts with the pistol, `animationShowcaseLegs=hold` keeps the bodies standing, `animationShowcaseClock` starts the clock later and `animationShowcaseExertion` holds the breath.
- **The gym's player** (`topDownChar`) is the Ækasha mannequin on the toolkit graph (`IS_PLAYER_ANIMATED`), while `arrowKeysChar` keeps the beaked capsule beside it. Every path hash is unchanged.
- **The Character example's second look:** the mannequin on the toolkit graph beside the capsule, one controller and two visuals, the hidden one costing nothing.
  - A segmented control and V switch the looks, and `?exampleCharacterLook=mannequin` starts with the mannequin. The capsule stays the default.
  - The scene's JSON loads the model and the clip libraries (about 1.9 MB) with the capsule shown.
- The character asset `mannequinRunner` and the material `mannequinVertexColors`.

**Changed**

- `animationShowcase`'s keys: 1 is the locomotion row, the others moved up one, the horse's to `-`.
- The showcase's and the events example's mesh pose stand-ins are gone: the engine's mount places their visuals.
- The showcase's base clip set gives the toolkit set's markers, notifies and contacts for the clips both name, the clip player row's notifies copy plays `Dance_Loop`, and `animationShowcaseSkin` is a material file.

### Project

**Added**

- `devTools/animation/buildHumanoidLocomotion.ts [--check]`: the toolkit's eight clip sets (the two libraries' and their stances') from one table of slots, plants, contacts and notifies. Its test fails on a file that differs.
- `findSyncMarkers.ts --roles` (a notify's `bone` as its role) and `--contacts` (each foot's contacts).
- `devTools/animation/humanoidLocomotionGraph.test.ts`: the toolkit graph's compiled rows and Phrase choices on values. `devTools/engineImports.test.ts` lists the conditions, the Phrases, the modifiers' compile and the graph's types for it and the gather.
- The gather checks a character's rig against its graph's modifier roles and contacts' times against their clips, and writes the animation tables once (`selectAnimationTables` for an embed profile).
- `gapClips.py`'s log roll and tumble start, and p386's upper-body clips, whose hands meet the rig JSON's sockets (retuning a UAL rig's sockets means building them again); `clipCheck.py` checks a join against a clip made before it.
- `devTools/blender/weaponProps.py`: the pistol, built by script.
- The gather checks a rig's sockets (p386): a role the rig lacks or a bone its import lacks fails it.
- Rapier tests measuring the capsule: its starts, stops and reversals, the air and the tumble, the crouch, steps and slopes, and the Facts against the body.
- The scene runner's `animationShowcase@locomotion`, `locomotionArmed`, `locomotionActions` and `locomotionHits` variants, `exampleCharacter`'s `capsule` and `mannequin` and `exampleArmedCharacter`'s `holstered` and `drawn`. The locomotion row's two script files and the armed character's scene file are on the simulation lint's list.
- Issues `i045_small-character-never-grounded.md` (a radius of 0.375 m or less needs its own `groundDetectorOffset`), `i050_dynamic-character-hops-down-slopes.md` and `i060_fast-landing-tumbles-on-the-wall-sensor.md`.

**Changed**

- SBP budgets: the initial 448 → 460 KiB (now 458.3), `assets/index.js` 443 → 455 KiB and `app` 42 → 54 KiB: the toolkit graph, its eight clip sets, the showcase's row and the new example are in the scenes' data, which the first download carries.
- The bundle, API and docs baselines are recorded again.

## 2026-12-11 — p379_engine-events (p379 Phases 1-6)

The animation epic's engine events (p380's child). A typed event channel in the kernel lets one system tell others what happened without either importing the other: a feature to the app, the app to itself. Its first channels are animation's clip events and footstep notifies (now with the clip's weight and the foot's bone) and the character's locomotion state changes and step events. A channel nobody listens to costs one check. The debugger records, marks and counts the events, and the scene runner counts them over a run. The new events example stamps footprints, raises landing dust and plays a footstep sound from them, and becomes the sound feature's example later.

### Engine 6.48.0 (Sunset)

**Added**

- **Event channels** on `aekasha`: `getEventChannel(name)` (made on first use and kept), `onEvent(channel, listener, { entityId?, untilSceneExit? })` → remover, `emitEvent` and `hasEventListeners`, with the types `EngineEventMap`, `EventChannel`, `EventChannelName`, `EventOf`, `EventDomain`, `EngineEventListener` and `EventListenerOptions`.
  - A channel's name types its events: the toolkit and the app add channels by merging into `EngineEventMap` through `'aekasha'` (`app.<event>`, `toolkit.<event>`).
  - `FRAME` channels tell at once, in the order the listeners were added, then the event's entity's (`entityId`: a listener of one entity, kept apart, so it isn't tried on every entity's events). `untilSceneExit` removes a listener when its scene exits. A listener added or removed during a dispatch counts from the next one, and a listener may emit (nested; warned past 8 deep in the debug env).
  - Events are borrowed: the emitter reuses one object, typed `Readonly`. An emitter checks `hasEventListeners` before it fills anything, so an unheard channel costs one field read.
  - In the debug env each listener is called in a `try` of its own: a throw is logged once with its channel and where the listener was added, and the others are told. Production has no `try`.
  - The core is about 0.5 KiB gzipped. Nothing the boot runs imports it: it's in the first download with `character()` (its system checks its channel every frame), else in the chunk of its first emitter.
- **The engine's channels:** `animation.clipEvent`, `animation.notify`, `character.locomotionState` and `character.stepEvent`, each told at a documented point of the frame (the Events page's table).
  - `character.stepEvent` (`CharacterShownStepEvent` on `aekasha/character`: `TAKE_OFF`, `LAND` with its vertical speed, `STATE_ENTERED`) tells the controller's step events in the frame the drawn body reaches each one's step. `character.locomotionState` (`CharacterLocomotionStateEvent`) is told in the physics step that changed the state.
  - A notify's event (`AnimationNotifyEvent`) has `weight` (its clip's share of the pose when told: the player's weight, or layer × AnimState × blend weight in a graph), `boneIndex` (from the notify's new `bone`, a bone name or a graph role; -1 without) and `notifyId` (`getAnimationNotifyId`, on `aekasha/animation`). A clip set's notifies take `bone` too. Measured at 100 characters on a graph (WebGPU, AMD RDNA 3): 15.4 µs a character with a listener hearing 7.4 notifies a frame, against 15.5 without, within the runs' spread; nothing allocated by the dispatch.
- **The debugger:**
  - The Events tab (`eventsControls`, after ECS; the UI kit's new icon `broadcastIcon`): every channel with its listeners, its rate and the listeners' time, "(n threw)"; a row's listeners with where each was added (an editor link); a recorder of the last 256 events as copies (filtered by channel, entity or text, paused, copied as JSON), recording across scenes with the tab closed; and world marks, each event's line drawn where it happened for half a second.
  - `registerEventChannelDebug` on `aekasha/debug` (`EventChannelDebug`: `describe`, `position`), how the recorder and the marks show a channel's events. Animation's and the character's channels have theirs: a notify `footL @foot_l · Walk_Fwd_Loop · 0.80` at its bone.
  - The profiler's Events row ("142 told/s · 4 of 6 channels heard · 0.04 ms").
  - The test bridge (version 11): `events.record(channels)` and `events.take()`, and `window.__AEK_TEST_EVENTS__` to record from its install.
- The docs: the Hub's Events page (listening, channels and declaring one, emitting, one entity's events, the two clocks, the engine's channels, a throwing listener, debugging, the costs) and the events example's page. The Animation page's Clip events and notifies, the Characters page's Its state and Motion facts, the Debug suite page. `kernel/events/CLAUDE.md` (Engine events, Event debugging, The channel table), the animation and character `CLAUDE.md` files' channels.

**Changed**

- `onAnimationNotify`, `onAnimationClipEvent` and `onLocomotionStateChange` are listeners on the channels. The first two call their listeners in the order added (they called them backwards). `onLocomotionStateChange`'s listeners are removed with their character's entity.
- A clip set's markers and notifies are its scene's: forgotten at that scene's exit, the notifies its sets gave unregistered, so each scene's sets give their clips their own whichever scene came first. Notifies registered by code stay.
- `getBoneWorldMatrix` gives a bone where its skin draws it: a skinned instance's frame is its first skinned mesh (`AnimationData.skinFrame`), so a skinned mesh moved in its group (a character visual set down to the body's feet) moves its bones too. The skeleton overlay reads the same frame.
- An animated instance's window shows its last 8 notifies from a recorder of its `animation.notify` events (a frozen window keeps its moment's), not a ring of its own.
- The first download with `character()`: the events core and the character's channels, about 1 KiB gzipped. The lazy chunks: `AnimationEvaluate.js` +0.4 KiB gzipped (the notifies' weights and bones), `AnimationPlayer.js` and `AnimGraphRuntime.js` +0.2 KiB.

### App 1.52.0 (Preschooler)

**Added**

- The events example, `exampleEvents` (`src/app/examples/events/`): a JSON character on an animation graph of its own (idle, a walk and jog blend in a sync group, a jump's loop and landing) walks, runs and jumps round a 4 m circle on a 16 s script on the step clock. Its clip set's foot notifies (with their bones, `minWeight` 0.5) stamp `footprintBoot` decals at the foot, its landings on `character.stepEvent` raise dust puffs sized by the landing's speed, and the app's own channel `app.footstepCount` carries the count to the HUD. A "Sound on" button plays a WebAudio blip per footstep at the notify's weight: a stand-in for the sound feature, every part it replaces marked `// SOUND SYSTEM:`. Its Hub image.
- The animation bench's `?animBenchNotifies=true`: footstep notifies on the walk and jog clips and one listener.

### Project

**Added**

- `devTools/animation/findSyncMarkers.ts --notifies`: the foot plants as a clip set's `notifies` too, with each foot's bone.
- `animationBench.ts --notifies`, and the probe's notifies figure in its tables.
- The scene runner's event counts: a scene's `events` setting (`{ channels, reason }`, `scenes.config.ts`) records those channels from the page's start and keeps each one's count at the probe in the baseline entry (`eventCounts`), a changed count failing on `MAIN_THREAD` (`sceneEvents.ts`). `exampleEvents` has one.
- The example's walker is on the simulation lint's list.
- The Hub's icon `radio`.

**Changed**

- SBP budgets: the initial 445 → 448 KiB, `assets/index.js` 441 → 443 KiB and `app` 40 → 42 KiB (the events core and the character's channels, and the `exampleEvents` scene's data).
- The bundle, API and docs baselines are recorded again.

## 2026-12-11 — p384_animation-graph (p384 Phases 1-7)

The animation epic's graph (p380's third child). A layered animation graph picks and blends an animated instance's poses from what the game knows. It has Facts and Vars, Body layers with Bone masks, and per layer a machine of AnimStates and its Transition table. An AnimState plays a clip slot, a 1D or 2D blend space or a Phrase (start, loop and stop). Transitions switch by crossfade, inertialization or a frozen pose, and sync groups keep the feet in step. Clip sets fill the slots, so a stance swaps clips, not graphs. A graph is written in code or as `*.animGraph.json` with `*.clipSet.json` and `*.rig.json`, and a character asset names one. The dynamic character controller reports the motion facts a graph reads. The debugger shows a graph live in an entity window section and a Transition table.

### Engine 6.47.0 (Sunset)

**Added**

- **The animation graph** on `aekasha/animation`: `defineAnimGraph` (its types check each layer's `entry`, rows, mask, `onEnter`, `sync` and Phrases' `then` against its own AnimStates and the graph, `CheckedAnimLayers`), `setAnimationGraphAsync` (`SetAnimationGraphOptions`: `clips`, `clipSets`, `roles`, `character`, `id`), `clearAnimationGraph`, `setAnimationFact`, `getAnimState`, and the definition's types (`AnimGraphDef`, `AnimFactDef`, `AnimVarDef`, `AnimLayerDef`, `AnimStateDef`, `AnimMotionDef`, `AnimClipMotionDef`, `AnimBlend1DPoint`, `AnimBlend2DPoint`, `AnimPhraseDef`, `AnimPhraseStartDef`, `AnimPhraseStopDef`, `AnimTransitionDef`, `AnimTransitionKind`, `AnimSyncGroupDef`, `BoneMaskDef`, `BoneMaskEntry`, `BoneRole`, `BoneRoleMap`, `BONE_ROLES`).
  - Facts (`NUMBER`, `BOOL`, `ENUM`, `TRIGGER`) and Vars (`NUMBER`, `BOOL`, `TIMER`). Conditions are strings, the same in code and JSON (Facts, Vars, `timeInState`, `phase`, `syncMarker`, an enum compared with a quoted name), compiled once to a program over value slots. A problem names its path and column.
  - Layers, the base first: a Bone mask by role or bone, `OVERRIDE` or `ADDITIVE`, in `LOCAL` or `MESH` space (a masked spine keeps its direction whatever the hips do), and a weight from a number, a Fact or a Var.
  - Transition tables: rows by priority, any-state rows, `minTimeInState`, `exitPhase`, and up to four active AnimStates per layer. A row's `kind` is `CROSSFADE`, `INERTIALIZE` (the offsets of the layer's last pose decaying on a quintic, per layer) or `FROZEN` (the last pose faded out over the new one).
  - Blend spaces: 1D, and 2D triangulated once at the compile. An AnimState's clips share one normalized phase.
  - Sync groups from a clip's markers: an AnimState's clips and the AnimStates in a layer advance together, and a transition within a group lands on the same point of the cycle (the same foot).
  - Phrases (`{ phrase: { start?, loop, stop?, stopWhen, then } }`) compile into AnimStates and generated rows, a start chosen by condition and a stop by the last planted foot.
  - The runtime is a lazy chunk, loaded by the first `setAnimationGraphAsync` (`AnimGraphRuntime.js`, 17.6 KiB gzipped). Nothing allocates a frame. Measured at 100 characters (WebGPU, AMD RDNA 3): 14.4 µs a character for two 2D blend spaces, a crossfade and a masked layer, against the clip player's 10.3; 9.0 µs for one 2D blend space; 6.9 µs for one clip.
- **Clip sets:** `defineClipSet` and `setAnimationClipSet` (`SetAnimationClipSetOptions`: `blend`; `ClipSetDef`, `ClipSlotDef`, `ClipDef`, `ClipVariantDef`, `ClipMarker`). A slot is a clip with its sync markers and notifies, or variants drawn by weight from a seeded stream. Sets stack by priority, and a swap keeps each AnimState's phase and can inertialize.
- **The data assets** on `aekasha/schemas`: `AnimGraphAssetSchema` (`*.animGraph.json`), `ClipSetAssetSchema` (`*.clipSet.json`), `RigAssetSchema` (`*.rig.json`: an import's bone per role) with their types, and the scene's `animGraphs` and `clipSets` (`animationSchemaPart`). A scene's data holds them resolved, and the rigs of its imports only when one of its graphs masks by role. `setAnimationGraphAsync` and `setAnimationClipSet` take ids. A character asset's `animation: { graph, clipSets? }` puts its imported visual on the graph, its Facts filled by the character.
- **The character's Facts:** a graph that declares them by name gets `speed`, `speedRatio`, `moveAngle`, `intentAngle`, `intentAmount`, `yawRate`, `isGrounded`, `isRunning`, `isCrouching`, `crouchBlend`, `groundSlope`, `locomotionState`, `locomotionStateTime`, and the step events `takeOff`, `land` and `landSpeed`, each read once the shown bodies reach its step.
- **The motion facts** on `aekasha/character`: the dynamic controller's state has `yawRate`, `locomotionStateStep`, `lastIntent` (`CharacterLastIntent`) and `events`, a ring of step events (`TAKE_OFF`, `LAND` with its vertical speed, `STATE_ENTERED`; `CharacterStepEvents`, `CharacterStepEvent`, `CharacterStepEventType`, `CharacterMotionFacts`) read with `getCharacterStepEvent`. Written at the step, so the path hashes are unchanged.
- **The debugger:**
  - Entity window sections on `aekasha/debug`: `registerEntityWindowSection` (`EntityWindowSection`, `EntityWindowSectionContext`, `EntityWindowSectionHandle`). The Character state window's folders are sections now, the registered ones after them.
  - The Animation section, in a character's state window and in the new animated instance window (a prop's or any other instance's). It shows the playback (pause, speed 0.1-1, a step, the skeleton), and with a graph its clip sets, each layer's AnimState, phase, transition, switch, weights, sync position, the last row fired and a Force control with Hold. Then the Facts, the Vars and the last notifies, or without a graph the player's clips.
  - The Transition table window: a layer's rows with their conditions, kinds and whether each holds now, the last fired highlighted.
  - The Animation tab lists a graph instance's layers with their active AnimStates and opens the entity's window.
  - The Add to scene dialog lists animation graphs and clip sets.
- `readPresentationStep` writes a step's length into `out[1]` when there's room.
- The docs: the Animation page's The animation graph (the names, the showcase's graph and clip set walked through, each part, a character on a graph), its costs and debugging. The Characters page's Motion facts. `features/animation/CLAUDE.md`'s The animation graph, `features/character/CLAUDE.md`'s Motion facts, `debug/CLAUDE.md`'s Entity window sections.

**Changed**

- `playClip`, `crossFadeTo`, `stopClip`, `setClipTime` and `setClipWeight` on an instance a graph drives warn and return false (`clearAnimationGraph` hands it back). `pauseAnimation` pauses its graph.
- With a scene on a graph, the evaluator is its own lazy chunk (`AnimationEvaluate.js`, 5.8 KiB), shared by the spawn's (3.9 KiB, was 8.7) and the graph's runtime.

### Toolkit 3.11.1 (Gibbous)

**Changed**

- The three rig JSONs (`ualMannequin`, `aekashaMannequin`, `mpfbHuman`) name their schema (`.schemas/rig.schema.json`): they're gathered and checked against their imports now.

### App 1.51.0 (Preschooler)

**Added**

- `animationShowcase`'s graph row, in front of the other rows: five `aekashaMannequin` copies on one scripted speed through idle (two variants), a walk Phrase (a start, the loop, a stop per planted foot) and a run blend of the walk, jog and sprint at their root speeds, in the sync group `feet`. They switch by crossfade, inertialization, a frozen pose and an unsynced crossfade, and a tired clip set is put on and taken off every 4 s. Its graph and clip sets are JSON (`animationShowcaseWalkRun.animGraph.json`, `animationShowcaseBase.clipSet.json`, `animationShowcaseTired.clipSet.json`). A sixth copy is a JSON character, `animationShowcaseRunner`, on the same graph by its `animation`, running a scripted circle on the step clock.
- The animation bench's `graph` path (`?animBenchPath=graph`): its workload as a graph, its Facts through `setAnimationFact`.

**Changed**

- `animationShowcase`'s keys: 1 is the graph row, the others moved to 2-9.

### Project

**Added**

- `devTools/animation/findSyncMarkers.ts`: the times each foot of a GLB's clips plants, printed as a clip set's sync markers (test quality).
- The gather's animation types (`devTools/gather/animation.ts`): `*.animGraph.json` (compiled, its problems failing the gather with their paths), `*.clipSet.json` and `*.rig.json` (checked against their imports' animation manifests), their `.schemas/`, the scenes' and characters' closure and the dev index. `devTools/engineImports.test.ts` lists the graph's compile.
- The animation bench's `graph` path and its tables (`--paths …,graph`).
- The scene runner's `animationShowcase@graph` variant. The showcase's runner is on the simulation lint's list.

**Changed**

- SBP budgets: the initial 444 → 445 KiB and `assets/index.js` 439 → 441 KiB (the character's motion facts and step events, the graphs' scene hook, `animationShowcase`'s graph, clip sets and JSON character in the scenes' data).
- The bundle, API and docs baselines are recorded again.

## 2026-12-10 — p381-p382_animation-foundation (p381 Phases 0-6, p382 Phases 0-7)

The animation epic's foundation (p380's first two children, one branch). p381: the test assets the epic is built and checked on, and the asset pipeline keeping, trimming and describing skins and clips. A humanoid clip library from Quaternius' Universal Animation Library (CC0) and the movement clips it lacks, three humanoid characters on two skeletons, four non-human tests, each rebuilt by a script in a background Blender and checked to play within about a millimetre of its source after encoding. p382: the `animation()` feature plays them. Rigged and animated imports spawn as skinned instances and play through the engine's own pose evaluator (no `AnimationMixer`) behind a small clip player API. A node-animated prop with colliders is posed at the physics steps, so a character can ride it. The `animationShowcase` scene shows every model and the player's features.

### Engine 6.46.0 (Sunset)

**Added**

- **The `animation()` feature** on a new entry, `aekasha/animation` (the twentieth feature, listed after `character()`). With it, the assets worker extracts a file's rig, skins and clips into transferable buffers (its code loads only for a file that has them). `spawnImportedAsset` then makes an **animated instance**: a `SkinnedMesh` per skinned primitive over one set of bones per instance, which its skins share (a body and its clothes). Its root entity has the new `ANIMATION` component (`SpawnImportedResult.animationEntityId`). The bones are outside the scene graph, their matrices in the root's space, so moving the entity moves its skin without a bone write. Without the feature, a skinned import spawns in its bind pose with one warning. Its first download is 0.9 KiB gzipped. The extraction, the spawn with the evaluator, and the clip player are lazy chunks.
- **The pose evaluator:** clips are sampled into pose buffers, blended by weight (rotations as normalized quaternion sums) and written as the bones' matrices. Nothing allocates a frame. Measured at 100 characters (WebGPU, AMD RDNA 3): 7.0-9.8 µs a character on 1-6 clips, against three's mixer's 12.4-31.0, with the pose within 0.06 mm of the mixer's.
- **The clip player:** `playClip` (`PlayClipOptions`: `loop` `LOOP`, `PING_PONG` or `ONCE`, `speed` (negative plays in reverse), `from`, `fadeIn`, `weight`, `inPlace`), `crossFadeTo` (`CrossFadeOptions`), `stopClip` (`StopClipOptions`), `setClipTime`, `getClipTime`, `setClipWeight`, `pauseAnimation`, `resumeAnimation`, `isAnimationPaused`, `getBoneIndex` and `getBoneWorldMatrix`. A clip (`AnimationClipRef`) is a name in the instance's own import or `{ importId, name }` in another import (a clip library such as `ualHumanoid`), bound to the rig by bone name. Clip events: `onAnimationClipEvent` (`AnimationClipEvent`: `LOOP`, `END`). Notifies: `registerClipNotifies`, `unregisterClipNotifies` and `onAnimationNotify` (`ClipNotify`, `AnimationNotifyEvent`), named times on a clip with a `minWeight`. The types `AnimationData`, `AnimationLoop` and `AnimationRig`, and `APP_RENDER_SYNC_ORDER.ANIMATION` (-0.4, where the instances are posed).
- **Skinned bounds:** each skinned mesh's bounding sphere is its bind pose's, skinned once on the CPU (cached per geometry and skin) and grown by 1.4. So neither the engine's culling nor three's (the camera's and the shadow map's) skins vertices on the CPU.
- **Prop animation:** an import's node-animated meshes follow their nodes, and a rigid mesh under a joint follows the joint. A node with a kinematic position-based body is posed at the physics steps from the step index, so it's deterministic on every worker target. Its body carries moving platform data, so a character rides it. Without a body, it animates at render time.
- **The debugger:** the Animation tab (`animationControls`, after Character controls) lists the instances with their clips and weights, and draws a skeleton overlay per instance or for all of them (on `lines()`). The profiler Overview has an Animation row (posed, idle, ms), and the Objects tab's SkinnedMesh row counts skeletons and bones. The UI kit's icons `personRunningIcon` and `boneIcon` are on `aekasha/ui`.
- An import's `optimize.animation` (`AnimationSettings`, at every level as `mesh` is; `false` keeps the clips as they are): `keep` (the clips kept, by name or glob; an entry matching none warns), `stripConstantTracks` (a track held at its node's rest value dropped: a missing track plays as the rest pose), `resample` (keys their neighbours interpolate to removed, within 1e-4, a rotation's under both slerp and nlerp) and `cubicToLinear` (`CUBICSPLINE` samplers baked to `LINEAR`), each on by default.
- `optimize.mesh.weightBits` (8, the default, or 16): the bits a quantized skin weight keeps.
- The animation manifest (internal, not on an entry): an import's nodes (by file index, with parents and rest transforms), skins, root and clips (duration, frame rate, frames, tracks, root motion: distance, speed, turn). It's written to `assets.lock.json` and to the development data as an import's `__animation` (not to the production data yet).
- The docs: the Animation feature page with the `animationShowcase` scene (installing, models and clips, playing, blends and crossfades, events and notifies, bones, animated props, the costs, debugging). The Asset optimization feature page's Animated and skinned models and its Techniques guide's Skins and animations. The physics page's note on an animated node's body. `features/animation/CLAUDE.md`, and the feature count (twenty) in the root and kernel `CLAUDE.md` files, the Hub and the readme.

**Changed**

- The ECS frustum culling places a mesh's bounding sphere by its world matrix, so a sphere's centre counts (a geometry whose origin is at its base, not only a skinned one), and it uses a `SkinnedMesh`'s own sphere.

### Toolkit 3.11.0 (Gibbous)

**Added**

- `animations/`, a new asset category: `ualHumanoid`, 73 clips of Quaternius' Universal Animation Library 1 and 2 (CC0) on its 65-bone skeleton, with root motion on `root`, in one clip GLB (1.23 MB, 292 KiB gzipped); `ualHumanoid_gapClips`, 23 movement clips the library lacks, test quality (walk and jog starts, at 90° and 180° too, stops per planted foot, jog pivots, crouch turns, a running take-off, a tumble loop, a get-up from the front), with their `.blend` source to improve by hand; `animations/CREDITS.md`.
- `models/characters/`: `ualMannequin` (Quaternius' mannequin, 13,744 triangles), `aekashaMannequin` (our low-poly segmented mannequin in the brand's colours, 1,404 triangles), both on the library's skeleton with no clips, and `mpfbHuman` (an MPFB 2 human, 31,820 triangles, textured, MPFB's 163-bone skeleton with face and toe bones in an A-pose; its tee's MakeHuman logo painted out by the build) with `mpfbHumanClips` and `mpfbHumanGapClips`, the library's and the gap clips retargeted onto it; each humanoid's bone roles in a provisional `<id>.rig.json`.
- The non-human tests: `models/machines/roboticArm` (rigid skinning, 8 bones, a claw: idle, reach and grab, pick and place), `models/creatures/tentacle` (smooth weights along 12 bones and a `pulse` morph target keyed with them), `models/creatures/horse` (Quaternius' quadruped re-rigged as plain FK, its 13 clips baked, the weights fitted to 4 influences) and `models/props/treasureChest` (node animation: a hinged lid, open, close, rattle); `models/CREDITS.md`.

### App 1.50.0 (Preschooler)

**Added**

- `animation()` in the app's features, after `character()`.
- The `animationShowcase` scene (the Animation feature page's), with eight rows. `ualMannequin`, `aekashaMannequin` and `mpfbHuman` each play the same ten clips. The horse, the robotic arm and the tentacle play all their clips, and the tentacle's include its morph target. The treasure chest opens and closes on clip events. The clip player row shows crossfades, ping-pong, reverse, half and double speed, a 50/50 blend, a `ONCE` chain on clip events and notifies. Each copy's clip is named under it (`text()`). Keys 1-8 move the camera to a row's preset and 0 to the overview, and `?animationShowcaseView=<row>|overview` starts there.
- Three debug scenes. `skinnedBounds` walks four skinned models out of view (the bounds and the culling, a sphere overlay). `propAnimation` has three chests: a simulated one a character rides, one with only its lid simulated, and a render-time one. `animationBench` is p380 D1's bench: three's mixer, the spike evaluator and the engine's own, by `?animBenchPath=`.

### Project

**Added**

- The asset pipeline's animation step (`devTools/assetPipeline/gltfAnimation.ts`: the keep-list, the cubic bake, the constant strip, the bounded resample `gltfResample.ts`, shared sampler accessors), the manifest (`gltfAnimationManifest.ts`), the skin weights rounded per vertex before quantizing with a check of the result (`gltfWeights.ts`; gltf-transform's own renormalization can wrap a weight, `docs/issues/i265_gltf-transform-weight-renormalization-wrap.md`), and a file without meshes compressed with meshopt's filters alone (keeping its skin); their tests.
- The Blender build scripts in `devTools/blender/`: `buildUalHumanoid.py` (the library, its gap clips, the two mannequins), `buildMpfbHuman.py` (the human and its retargeted clips), `buildAnimationTests.py` (the four non-human tests), with their modules (`exportGlb.py`, the shared exporter settings; `retarget.py`, retargeting for any rig; `clipSynthesis.py`, `gapClips.py`, `clipCheck.py`; `modelParts.py` and a module per model) and the playback checks `checkUalPlayback.py` and `checkAnimationTests.py`.
- The layout rules of `animations/<setId>/` and both `CREDITS.md` files; `.gitignore` keeps the downloads (`source/raw/`) out under `animations/` and `models/`.
- The `blender-assets` skill's Rigs and animation.
- The animation bench, `devTools/bench/animationBench.ts` (`ENGINE` path included): per character time, CPU frame, GC and allocations by path and count, a pose check against three's mixer, and the verdicts.
- The scene runner's `animationShowcase` (the overview and a run per row, and the debugger's Animation tab) and `propAnimation` (300 probe steps).
- The `_engine/features/animation` SBP group's budget (2 KiB).

**Changed**

- SBP budgets: the initial 441 → 444 KiB, `assets/index.js` 437 → 439 KiB and `app` 37 → 40 KiB (the animation install 0.9 KiB, the presentation clock 0.3 KiB, `animationShowcase`'s data 1.3 KiB).
- The bundle, API and docs baselines are recorded again.
- **The licence is Apache 2.0** (it was MIT): `LICENSE` (the licence's text) and `NOTICE` at the repo's root, `package.json`'s `license` `Apache-2.0` (the About dialog shows it). The readme's License lists what has terms of its own: our own animation test assets (CC0), the third-party assets, fonts and code.

## 2026-12-06 — p846_character-assets-in-json (p846 Phases 1-8)

Characters as data (p846, the p840 epic's sixth and last child). A `*.character.json` names a character's controller and its config, its brain, its visual and its world bounds; a scene JSON's `characters` places them, each with its app id, pose and an optional brain of its own. The scene load makes them before its first step, so a character course declared in JSON replays its recorded inputs step for step as the code-made one did. The Character controls tab creates character assets and saves a JSON character's tuned config into its JSON.

### Engine 6.45.0 (Sunset)

**Added**

- **The character asset** (`*.character.json`, its id the `id` field or the file name): `controller` (`kind` and `params`; `DYNAMIC_CHARACTER`'s are `bodyPlan`, a registered body plan's id, and `config`, any of the dynamic controller's config keys, each checked against its range), `brain` (`kind` and `params`; the player brains' `bindings`, `"default"` or an `inputMap` id, their run and crouch modes and turning options, `CAMERA_RELATIVE`'s camera as an app id), `visual` (a registered visual factory with its params, or a mesh or imported asset, an import with a material) and `worldBounds` (`DELETE` or `DISABLE`, as a physics object's). The gather checks the engine kinds' params; an app kind's params pass through to its registered params schema at the spawn. Save entries (`__saveData`) merge a controller's or brain's `params` key by key.
- **A scene's `characters`:** `id`, `name`, `character` (an asset's id, or the asset inline), `position`, `rotation` and `brain` (replacing the asset's; `null` for none). The load makes the visuals in `assetsLoaded`, so they exist while the scene code runs, and the characters in `objectsCreated`, inside physics' settle: stepping starts once every controller is set, and the characters are deterministic on `MAIN_THREAD`. An unknown kind or factory, refused params or a missing camera is logged and that character (or brain) skipped. A scene with `characters` needs `character()` (the feature manifest).
- The registries a character asset names: `registerCharacterBodyPlan` (`character()` registers `HUMANOID_CAPSULE`) and `registerCharacterVisualFactory` (`CharacterVisualFactory`, its context `CharacterVisualFactoryContext`: `characterId`, `height`, `radius`, `sceneId`), each with `unregister…` and `get…Ids`; and `registerCharacterBrainParamsSchema` / `registerCharacterControllerParamsSchema` with their `unregister…`, a kind's zod schema for its params, checked at the spawn and by the Create form.
- `createCharacterOfKind`'s `position`, `rotation` and `worldBounds`; `registerControllerKind`'s options (`ControllerKindOpts.preloadAsync`, the kind's code loaded before the load's bodies); `DynamicCharacterParams.bodyPlan` (a registered plan's id, in place of `body`).
- The player brains' `bindings: "default"`, and the sets it stands for: `DEFAULT_TANK_BRAIN_BINDINGS` and `DEFAULT_DIRECTIONAL_BRAIN_BINDINGS` on `aekasha/character`.
- The schemas and types on `aekasha/schemas`: `CharacterAssetSchema`, `CharacterControllerSpecSchema`, `CharacterBrainSpecSchema`, `CharacterVisualSchema`, `DynamicCharacterConfigSchema`, `SceneCharacterSchema`, `characterSchemaPart`, `applyCharacterSaveEntry`, `CharacterAsset`, `CharacterDef`, `SceneCharacterDef` and their parts; and physics' `EntityWorldBoundsDataSchema`.
- `spawnImportedAsset`'s `group`: the pieces under one group entity at `transform`, each relative to it (their physics, GPU instances and merges left out, warned), and `SpawnImportedResult.groupEntityId`.
- The Character form (the Plus menu's Physics group and the Character controls tab's Create button): the controller kind, body plan and main config keys, the brain and its input, modes and camera (another kind's params as JSON, checked by its params schema), the visual and the world bounds. "Add to scene" appends a `characters` entry standing at the debug camera's target.
- `CreateFileFormDef.sceneEntry(values, ctx)` and `CreateSceneEntry` on `aekasha/debug`: a file form whose "Add to scene" appends an entry to a scene list, not an id (an entry id the list has is refused). `CreateContext.viewTarget`: the debug camera's saved orbit target.
- The "Character config" save source: a JSON character's config edits in the state window saved as a save entry of its asset, then cleared. A character made in code, an inline one or an asset two of the scene's characters name says why it can't be saved ("Copy changes" stays for those).
- The character edit window's Origin, File and Scene entry rows.

**Changed**

- `character()`'s scene hooks: `assetsLoaded` loads the spawn (a lazy chunk) for a scene with `characters`. The `HUMANOID_CAPSULE` body plan now loads with the feature, not only in the controller's chunk.
- The load's physics settle also waits for the work handed to it (`addPhysicsSettleWait`, internal): a character's controller is set before the first step.
- The docs: the characters feature page's new Characters in JSON section, the debug suite page's Character form and saving a character's config, the Scenes and assets page's character type, the physics page's imported group; the character `CLAUDE.md`'s new Characters in JSON section, the debug, physics, scene loads' and gather `CLAUDE.md` files, the root `CLAUDE.md` and the readme.

### App 1.49.0 (Preschooler)

**Added**

- The `beakedCapsule` visual factory (`createBeakedCapsuleVisualAsync`, its param `beakColor`), registered in the app's install and loaded on its first use.
- The `beakedRunner` character asset in `src/app/characters/`, the folder for the characters no one scene owns.

**Changed**

- `characterCourse` declares its characters in its JSON: the stations' characters (the `courseStation` asset, or inline for the two whose config differs), their `COURSE_SCRIPT` scripts as their entries' brains, and the player (`coursePlayer`). Its probe hash and character paths are unchanged.
- The course script's `repeat` (an entry fired that many times) replaces `jumpRepeatedly`.

### Project

**Added**

- The gathered type `character` (`devTools/gather/characters.ts`): its id space, the development data's `characters` section, the dev index's character rows and `.schemas/character.schema.json`; a `{ mesh }` visual or an `inputMap` no JSON has fails the gather. A scene's `characters` (`sceneCharacters.ts`) append a mesh visual's geometry and material and an import visual's import to the scene's lists, and the texture closure reads a visual mesh's inline material.
- The gather's union errors: a discriminated union's unknown discriminator counts as a type mismatch at any depth, and branches failing alike are reported once.
- `src/app/characters/` is an app asset folder in the layout rules.
- `devTools/gather/createForms.test.ts` has the Character form's examples, and checks a file form's `sceneEntry` through the scene schema.

**Changed**

- The bundle, API and docs baselines are recorded again.

## 2026-12-06 — p845_physics-objects-in-scene-json (p845 Phases 1-9)

Physics objects as data (p845, the p840 epic's fifth child). A mesh JSON's `physics` gives the mesh a body and colliders, their sizes from its geometry; a scene JSON's `physicsBodies` are bodies without a mesh, and its `joints` join bodies named by app id. Colliders get collision and solver groups, in JSON and in code. The scene load makes all of it before its first step, so a scene declared in JSON is as deterministic as one made in code: the new `physicsJson` scene and its code-made twin give the same probe hash. The Physics API tab's Create menu makes all three.

### Engine 6.44.0 (Sunset)

**Added**

- **A mesh's `physics`** (a `*.mesh.json`'s `props`, an inline scene mesh's, or `createMeshEntity`'s props in code): `body` (`rigidType` and the body's state: velocities, gravity scale, added mass, locks, damping, dominance, CCD; none is a `FIXED` body), `colliders` (box, ball, capsule, cone, cylinder; `TRIMESH` and `CONVEXHULL` with `fromGeometry: true`), and on a `DYNAMIC` body `tier` and `worldBounds` (`DELETE` or `DISABLE`). The body starts at the mesh, and the mesh's `appId` names it.
  - A collider's missing sizes come from the mesh's geometry: from its `createGeometry` params when the geometry is the collider's own shape (as `createPhysicsEntity` with a `target` takes them), else from its bounds, the mesh's scale included. A collider sized from the bounds is centred on them.
  - A persistent mesh gets no body and a warning. Without `physics()`, a code-made mesh's `physics` warns once.
- **A scene's `physicsBodies`:** bodies without a mesh (`id`, `name`, `position`, `rotation` or `quaternion`, and the same `body`, `colliders`, `tier` and `worldBounds`), each collider giving its sizes. An id twice fails the gather, and an id another entity has is skipped with an error.
- **A scene's `joints`:** `IMPULSE` (every type) or `MULTIBODY` (fixed, revolute, prismatic, spherical) joints between two app ids, with the type's data, `contactsEnabled`, a generic joint's `axesMask` as axis names, and an impulse revolute or prismatic joint's `limits` and `motor`. A missing body is logged and skipped. A streaming scene's joints are skipped with an error.
- **Collision and solver groups:** `ColliderParams.collisionGroups` and `solverGroups` (a packed number, on both worker targets), and `packInteractionGroups(memberships, filter)` with the `InteractionGroupsAPI` type on `aekasha/physics`. In JSON: `{ memberships, filter }` (groups 0-15) or the packed number.
- The data types `PhysicsBodyData`, `PhysicsColliderData`, `PhysicsObjectData`, `ScenePhysicsBodyDef` and `SceneJointDef` on `aekasha/physics`, and their schemas on `aekasha/schemas`. A scene using any of the fields needs `physics()` (the feature manifest).
- The Physics group of Create forms, on the Plus menu and the Physics API tab: "Physics mesh object…" (the mesh form with a body type and one collider, its shape from the geometry by default), "Physics body (no mesh)…" and "Joint…" (body pickers over the scene's physics entities, the type's fields, limits and motor).
- Scene entry forms: `CreateSceneEntryFormDef` (`kind: 'SCENE_ENTRY'`, `entryList`, `toEntry`, `takenIds`) on `aekasha/debug`, a form that appends an entry to a list of the current scene JSON in one write against the file as read. `CreateFormDef` is now the union of it and `CreateFileFormDef` (a file form, `kind` optional, so every existing form compiles unchanged), both on `CreateFormBase`.
- The physics entity window's Origin and File rows: a body from JSON links its mesh's JSON, or the scene JSON at its `physicsBodies` entry or inline mesh.
- `DevIndexRow.geometryType`: a geometry row's primitive type.

**Changed**

- Physics' scene hooks: `assetsLoaded` loads the bodies' and joints' code (lazy chunks) for a scene that has them, `objectsCreated` makes the bodies, and `entered` makes the joints between settling the bodies and releasing the step hold.
- The scene JSON's file links find an inline mesh by its app id.
- The docs: the physics feature page's new Physics in JSON section, the debug suite page's Physics objects and scene entry forms, the Scenes and assets page's feature manifest, physics' `CLAUDE.md` (a new Physics objects in JSON section), the scene loads' and debug `CLAUDE.md` files, the root `CLAUDE.md` and the readme (the roadmap item is now a feature).

### App 1.48.0 (Preschooler)

**Added**

- The `physicsJson` scene: every body, collider and joint in its JSON. It has boxes, a ramp, a ball, a convex hull cone on a triangle mesh post, a box that falls through a plank by its collision groups, a sensor, a door on a motorised hinge and a multibody rope.
- The `physicsJsonCode` scene: the same objects in code, at the same places, app ids and creation order. The determinism probe gives both scenes the same hash in all three physics targets.
- Their shared camera and lights (`physicsJsonCamera`, `physicsJsonSun`, `physicsJsonAmbient`).

### Project

**Added**

- The scene runner's `sameHashAs` (`scenes.config.ts`): a scene's probe hash must equal another scene's in the same configuration, else the run fails. `physicsJson` and `physicsJsonCode` are in the runner's configuration, the second with `sameHashAs: { run: 'physicsJson', reason }`.
- The gather logs an error for a streaming scene with `joints` (`streamingManifest.ts`).
- The dev index's geometry rows carry `geometryType` and their names (the geometry pickers show names).
- `devTools/gather/createForms.test.ts` has the three physics forms' examples, and checks a scene entry form's entry through the scene schema.

**Changed**

- `streamingPhysics`' `workerSab` snapshot has a tolerance (`maxChangedRatio: 0.006`): its follow camera's frames before the step release vary with the load's timing, while its hash stays the same.
- The bundle, API and docs baselines are recorded again (the first time since p843).

## 2026-12-05 — p844_create-scenes-and-scene-entries (p844 Phases 1-4)

Create scenes and fill their lists from the debugger (p844, the p840 epic's fourth child). The Plus menu's Scene group gains "Scene…", also a "Create scene…" button in the Debug tools tab's scenes folder: it writes `src/app/scenes/<id>/` with the scene JSON and an empty scene file, starting empty, with a camera, lights and a ground, or with another scene's lists of ids, and the page reloads into the new scene. "Add to scene…", at the end of the Plus menu and of each tab's Create menu ("Add existing to scene…"), edits a scene JSON's lists of ids with a picker per list: add an asset that exists, or take one out.

### Engine 6.43.0 (Sunset)

**Added**

- The scene form (Plus menu → Scene, and the Debug tools tab's "Change scene and debug start scene" folder): id (letters, digits and `_`: it names the code), name, description, and what it starts with: **Empty** (only the id, `sceneFile`, name and description), **Basic** (inline: a perspective camera at (0, 3, 8) looking at the origin, an ambient light, a shadow-casting sun and a 20 m ground, their ids the scene's own) or **Copy of** another scene (its lists of ids, never its inline entries, save entries or code). Its folder is fixed, `src/app/scenes/<id>/`, which the layout rules allow. "Create and open" opens the scene file, and "Open the new scene after the reload" (on) starts the new scene after the gather's reload, as `?startScene=` would, without changing the URL.
- `openAddToSceneDialog(opts?)` on `aekasha/debug`, with `AddToSceneDialogOpts` (`sceneId`, default the current scene; `lists`, default every list): the "Add to scene" dialog. A picker per scene list that takes ids (18, grouped Scene, Rendering, Assets and World as the Plus menu is), each starting with the scene's ids, shown when the scene has something in it or the app has an asset of its type. Entries written inline are named in the list's hint and kept as they are; picking an id the scene has inline is an error. Save checks the JSON against the scene schema on the server, then writes it against the file as it was read (`CONFLICT` when it changed since): new ids at the end of their lists, an emptied list removed. The page reloads on the same scene. A scene made in code has no JSON: a toast says so.
- "Add to scene…" at the end of the Plus menu, and "Add existing to scene…" at the end of a tab's Create menu for the lists of its forms' types.
- `CreateFormDef`'s `isFolderFixed` (the folder shown read only, `defaultFolder` with the id typed), `openInEditor: 'JSON' | 'CODE'` ("Create and open" opens the first template write's file) and `reloadSceneId(values, ctx)` (the scene the reload starts).
- `DevIndexRow.sceneLists`: a scene row's lists of ids as its own JSON has them.

**Changed**

- A drawer tab's Create button is a menu whenever its forms' types have a scene list, which is every tab that has one now (Cameras, Lights, Fog, Sky box, PostFX, Assets, Merging, Text, Decals): one form's dialog opened at once is left for a form whose type has no list.
- The docs: `src/_engine/debug/CLAUDE.md`'s Create forms (the scene form, the three form fields, the Add to scene dialog and its menus), `src/_engine/kernel/scene/CLAUDE.md` (a scene made from the debugger, the reload's scene), the debug suite feature page's new A new scene and Adding to a scene sections, the Scenes and assets page, the root `CLAUDE.md`'s Debug system and the readme.

### Project

**Added**

- The dev files template `sceneFile` (`<sceneId>.ts`, a plain `.ts` suffix: a JSDoc naming the scene's JSON and an empty `export const scene = async () => {}`). `templates.test.ts` parses every rendered template with the project's `tsconfig.json` options.
- The dev index's scene rows carry `sceneLists` (`getSceneLists`, `devTools/gather/devIndex.ts`): each list's string ids, inline items, empty lists and save entries left out.
- `devTools/gather/createForms.test.ts` has the scene form's examples (each starter) and checks the Add to scene dialog's lists are exactly the scene schema's arrays that take ids.

## 2026-12-05 — p843_create-forms-for-assets (p843 Phases 1-8)

Create every asset type from the debugger (p843, the p840 epic's third child). The Plus menu gains textures, texture arrays, texture sets, materials, merge materials, geometries (primitives or merged parts), meshes, imported models, fonts, decal sets, scatters and terrain blocks, each on its tab's Create button too, and the material editor's list starts with a "New material" card. "Add to scene" also lists the assets a new mesh names. The id pickers show a preview per row: the texture itself (a KTX2 drawn on the GPU when its row scrolls into view, two at a time), a texture set's or material's colour, a font's sample, else the type's icon. A new texture, material or font is encoded by the dev server before the page reloads.

### Engine 6.42.0 (Sunset)

**Added**

- The asset forms:
  - **Textures** (the Assets tab): a texture (its image from the folder or its `source/` folder, colour space, `flipY`, tiling, the encoder slot and codec; sRGB on a data slot refused), a texture array (its layers, an optional square size, slot and colour space) and a texture set (category, tile size, height scale, and its textures per slot of one packing or a registered generator with its seed, bake size and packing).
  - **Materials:** a material (Plain or TSL node, each with the six mesh types; Plain writes the colour, maps, roughness and metalness its type takes; TSL picks an existing `.tsl.ts` or makes one from a template, with a texture set as its surface) and a merge material (its 2-256 members, one layer size, the slots it bakes; the Merging and Assets tabs).
  - **Geometry and meshes** (the Assets tab): a geometry (box, sphere, cylinder, capsule or cone with their sizes, or merged parts, each a geometry or an imported piece with its transform and material slot), a mesh (geometry, material, shadows, position, LOD, merge group and mode; "Add to scene" adds its geometry, import and material) and an imported asset (its GLB or glTF, node, LOD chain and mesh codec).
  - **A font** (the Text and Assets tabs): its file among the folder's TTF, OTF and WOFF, name, atlas type, size, distance range, character sets and collecting from scenes, written with every default filled in, as `yarn importFont` writes it; the server refuses what `importFont` would.
  - **World** (the Plus menu; a decal set also on the Decals tab): a decal set (its import and material), a scatter (placed by a registered generator, an import's nodes or placements; its items) and a terrain block (a registered generator or an imported node, its material, grid, collider, shadows, scatters and decal sets). The `instancing()` and `terrain()` features get their first debug hooks for them.
- The material editor's "New material" card, first in its list whatever the filter: the material Create dialog with the shown material's type, and the editor selects the new material after the reload.
- Id picker previews: every row gets one. A texture's image, or for a KTX2 texture a thumbnail drawn on the GPU (the scene's own texture when it's loaded, else the file loaded on its own, drawn and freed), two at a time and kept for the page's life; a texture set's colour texture, else its average colour; a material's colour, else its texture set's; a font's "Aa Ææ" in the font; else the type's icon. A thumbnail or a font loads only once its row is on screen.
- `CreateFormDef.sceneRefs(values, ctx)` and `CreateSceneRef` on `aekasha/debug`: the other ids "Add to scene" appends in the same write (each only when the scene doesn't list it), named in "Will create".
- `CreateField`'s new kinds and options: `multiSelect` (several of `options`), `records` (a list of items, each with fields of its own, added and removed, `min` to `max`), `options` as a getter read whenever the dialog opens, `allowCustom` (a select that keeps a typed value), `multiline`, `includeSourceOnly` (a ref picker offering source-only textures), and a `file` field listing the folder's `source/` folder too.

**Changed**

- A material editor card whose material samples a texture set shows the set's average colour, not its type's initials.
- The docs: `src/_engine/debug/CLAUDE.md` (the field kinds, the scene refs, the asset forms, the previews), `src/_engine/debug/editors/CLAUDE.md` ("New material"), the texture sets', merging's, text's, instancing's and terrain's `CLAUDE.md` (their forms and debug hooks), the debug suite feature page's Creating assets with its new Pickers and previews and Fonts sections, the Text page and the text-fonts technique (the font form beside `yarn importFont`), the root `CLAUDE.md`'s Debug system and the readme.

### Project

**Added**

- `devTools/fonts/fontChecks.ts`: the font refusals `yarn importFont` makes (a WOFF2, a collection, a variable font, no fallback glyph), shared with the dev file server, whose commit runs `checkFontJsonAsync` on every `.font.json` write, dry runs included, its issues on the JSON's `fileName`. `yarn verify:devFiles` has three font cases.
- `.font.json` is in the dev server's asset suffixes: a created or edited font JSON is encoded before its gather (0.5-1.6 s for one font in the dev server's process; about 5 s with every preset), as a texture is.
- The dev files templates `tslMaterial` (the `color` input as the colour) and `tslSurfaceMaterial` (a texture set sampled over the mesh's UV, tinted by `color`).
- The dev index: a row per procedural texture set generator module (`textureSetGenerator`), and a font row's `previewUrl` (its file's dev server URL).
- `src/app/scatters/` is an app asset folder in the layout rules.
- `devTools/gather/createForms.test.ts` has every asset form's defaults and filled examples (a `records` item's empty required field skipped as a field's is).

## 2026-12-05 — p842_create-dialog-framework-and-first-forms (p842 Phases 1-8)

Create new assets from the debugger (p842, the p840 epic's second child). A Plus menu next to the Æ menu, and a Create button in the Camera, Light, Fog, Sky box and PostFX tabs, open a form that writes a new asset JSON into the repo through the dev file server: its id (checked against the app's ids), its folder (suggested, and kept to the project's layout rules), its type's fields and, checked by default, the id added to the current scene's JSON. The server checks the files against their schemas before anything is written, a new PostFX pass gets a working `.tsl.ts` from a template, "Create and open" opens the new JSON in the editor, and the page reloads on the scene it was on. An app's own asset type joins with `registerCreateForm`. The UI kit gets the combobox field the form's id and folder pickers are built on.

### Engine 6.41.0 (Sunset)

**Added**

- `registerCreateForm(def)` and `openCreateDialog(type, preset?)` on `aekasha/debug`, with `CreateFormDef`, `CreateField`, `CreateFieldKind`, `CreateFieldOption`, `CreateFormGroup`, `CreateContext`, `CreateValues`, `CreateWrite` and `DevIndexRow`. A create form is data: its fields (text, number, select, toggle, vector, colour, an id picked from the app's assets, a list of them, a file, or a variant with each choice's own fields), its default and suggested folders, and a pure `toFiles` that turns the values into the files to write. Registering works at any time and is a no-op in a production build.
- The Create dialog: Id (its format, and taken ids named by their file), Folder (a combobox of the scene's folder, the type's folders and the folders under `src/app/` and `src/toolkit/`; a new one allowed), the form's fields, "Add to scene" (the id appended to the scene JSON's list in the same write; not offered for a scene without a JSON), "Will create" (the paths, updated as you type), and Cancel, Create and Create and open. A submit runs the fields' checks, then a dry run on the server: a schema issue shows on the field its JSON path names, a file that exists on the id, a folder the layout rules refuse on the folder. Then one batch writes every file ("Confirm writes" applies), a toast says what was created, and "Create and open" opens the JSON in the editor before the reload. One dialog at a time: another type asks before dropping the typed values.
- The Plus tool ("Create…", after the Æ menu): a menu of the registered forms by group (Scene, Rendering, …, App), disabled with the reason when no form is registered, a save is running or the dev files are unavailable. Each drawer tab a form names gets a Create button in its heading (one form its dialog, several a menu of them).
- The first five forms: camera (perspective or orthographic, near and far, position and look-at point), light (ambient, hemisphere, point, directional or spot, each with its colours, intensity and shape; a spot's angle in degrees and its texture picked), fog (linear, exp² or height with that mode's values, its colour source and colour, the scene's default), sky box (a preset, a colour, or an equirectangular or cube texture picked from the app's; a toolkit folder suggested) and PostFX (the JSON with an `intensity` param and its slider, and its `<id>.tsl.ts` from the dev server's `postFx` template).
- `createComboboxField` on `aekasha/ui`, with `ComboboxField`, `ComboboxFieldProps`, `ComboboxOption` and `ComboboxValue`: WAI-ARIA's editable combobox on a binding. Typing filters a list of options by their label, value and keywords (whole words or letters in order, the matches marked, the best first within each group), each option with an optional description line and a preview picture loaded when it first shows. `allowCustom` keeps a value no option has, marked "not found"; `multiple: true` makes the value a list of rows that move up, down or go. Its keys, ARIA and announcements follow the APG; a demo on the component library and the Forms and fields page.
- `writeDevFiles` takes template writes (`DevFilesTemplateWrite`: `{ path, template, vars }`), the only way a code file is written. `DevFilesError`'s new code `LAYOUT` has `DevFilesLayoutIssues` as its details.

**Changed**

- A reload set off by the page's own dev files write (a Create, a save, an export) comes back to the scene the page was on, over `?startScene` and the Debug tools' start scene, within 60 s; it used to land on the start scene.
- The Æ menu and the Plus tool are one cluster before undo and redo (the gap after the Æ menu moved after the Plus tool).
- A form's `required` counts an empty array as no value.
- The docs: `src/_engine/debug/CLAUDE.md` (create forms and the Create dialog), `src/_engine/ui/CLAUDE.md` (the combobox field), the debug suite feature page's new "Creating assets" section and its "Dev file server" section, the Forms and fields page's "Combobox fields", the root `CLAUDE.md`'s Debug system and the readme.

**Fixed**

- A checkbox or switch field hidden by its shell (`hidden`) still showed outside a property grid: `Checkbox.scss`' `display: grid` beat `Field.scss`' `[hidden]` rule.

### Project

**Added**

- The dev index in the development data (`__index`, `devTools/gather/devIndex.ts`): a row per gathered file's id (its type, name, source path and, for a texture, a preview URL), an atlas's and a palette's slots and a procedural set's baked textures as texture rows; a source-only texture marked. The production data doesn't get it. The id pickers and the Create dialog's id check read it.
- The dev files' `GET list?dir=&ext=` (`devTools/devFiles/list.ts`): a folder's subfolders and files (by extension), under the write roots, with the read rules (the token, local or the LAN; no dot names, `node_modules`, tool config names or symlinks; at most 2,000 entries).
- Template writes (`devTools/devFiles/templates.ts`, the first template `templates/postFx.ts`): a template's id and its placeholders' values, each an identifier, into `src/app/` or `src/toolkit/` only; a `.ts` without a template stays refused. The rendered file is formatted with the root's Prettier config, backed up and confirmed as any write.
- The layout check on created files: the commit (and its dry run) refuses a file that doesn't exist yet where `devTools/layout/layoutRules.ts` allows none (`getCreatedFileLayoutError`), with `LAYOUT` and the folders its root's files go in; an existing file is never refused. `fogs/` is an app asset folder.
- `devTools/gather/createForms.test.ts`: every engine create form's defaults and filled examples, as the dialog builds the writes, against their schemas (`validateGatheredJson`), the layout rules and the templates' checks; a `_dbg__*CreateForm.ts` without examples fails it.
- `yarn verify:devFiles`: the listing's cases, a template write, a refused var, a `.ts` without a template and a `LAYOUT` refusal; its folder moved to `src/app/scenes/__devFilesSelfCheck__/`. `yarn verify:scenes`' `testDebugScene` opens the Create dialog from the Plus menu and from a tab (`createCamera`, `createCameraTab`, `createLight`, `createSkyBox`).

**Fixed**

- `yarn verify:ui`'s state shot with a top-layer popover open in the demo box pinned the box to the viewport's corner, away from the popover: it shoots the box and its popovers where they are.

## 2026-12-04 — p841_open-in-editor-and-local-settings (p841 Phases 1-7)

Open any repo file in your editor from the debugger and the Hub (p841, the first of the p840 epic's children). Every edit window and tab that knows its entity's or asset's JSON shows the file as a link, which opens it at the line that holds it. The Debug tools tab's new Editor folder sets how files open: the dev server runs the editor's command, or the browser opens an editor URL (VS Code, Cursor, Windsurf, JetBrains, Sublime Text, Zed or a template of your own). The setting goes in a gitignored, per-developer `aekasha.local.json`, over the project's default in `AppConfig.devFiles.editor`. It works on macOS, Linux and WSL2, where the Hub's source links opened nothing before. Vite's own `/__open-in-editor`, which launched an editor for any device on the LAN, is now answered in its place and only from the dev server's machine.

### Engine 6.40.0 (Sunset)

**Added**

- `openInEditorAsync(path, { line?, column?, search? })` and `OpenInEditorOpts` on `aekasha/debug`: opens a repo file in the developer's editor through the dev server, at a line or at the first line holding `search`; resolves true when it opened. A URL answer is opened through a temporary link's click, so the page stays. Text it doesn't find opens the file at line 1 with a warning toast, and a failure is an alert toast naming the file (and the Editor folder, when no editor is set). Debug env only: a production build folds it away.
- `AppConfig.devFiles.editor` (`{ mode?, preset? }`): the project's default of how files open, under each developer's own setting. `DevFilesEditorMode` (`AUTO`, `SERVER`, `URL`, `OFF`), `DevFilesEditorPreset` and `DevFilesEditorStatus` on `aekasha/debug`. Never a command: that's set by hand in the developer's own file.
- The dev files' status body has `repoRoot`, `wslDistro`, `editor` (the resolved mode, the command and where it comes from, the URL template) and `settingsWarning`; the first three are null for another device's request.
- File links in the debugger: a "File" row with the path and an edit button in the camera, light, text and placed decal edit windows and each PostFX pass's window, the Sky box and Fog tabs' first folders, the PostFX tab ("Scene file"), the material editor's Source row, and the Assets info window (a texture's JSON, an array's or atlas slot's file, each texture set's file). An inline camera, light, sky box or fog opens its scene JSON at its id; a code-made entity shows no file. The button is hidden while the setting is `OFF`, and disabled with the reason on a page that can't open files (another device).
- The Debug tools tab's Editor folder, after "File server": "Open files by" (Auto, Server command, Browser URL, Off), "Editor" (the presets), "URL template", what's in use (the resolved mode, the command and where it comes from, the URL), a link that opens `aekasha.local.json`, "Test: open src/CONFIG.ts", and a note on where the setting is saved. Changes are written to the settings file through the dev server, not local storage; a pick equal to the project's default removes the key. The command is shown read only. Without the dev files the folder says why and is read only.
- The UI kit's icons `plus`, `edit` and `external` (Bootstrap Icons' `plus-lg`, `pencil-square` and `box-arrow-up-right`), exported as `plusIcon`, `editIcon` and `externalIcon` on `aekasha/ui`, and on the component library's icon table.

**Changed**

- The material editor's info section is DOM instead of an HTML string, so its Source value can hold the file link; only its status and textures are read again on a refresh. The Settings tab's empty note the same.
- The docs: `src/_engine/debug/CLAUDE.md` (the Editor folder, the file links, `openInEditorAsync`), the debug suite feature page's new "Open in your editor" section (the file rows, the setting, the presets' commands and URLs, WSL2, Vite's overlay) and its "Dev file server" section, the root `CLAUDE.md`'s dev file server line (the settings file) and the readme.

### Project

**Added**

- The developer's settings file `aekasha.local.json` at the repo root (gitignored; `devTools/devFiles/localSettings.ts`, its JSON Schema `.schemas/localSettings.schema.json`), read by the dev server only, never by a build or the app. Its `editor` holds the mode, the preset, the command (by hand only) and the URL template. The dev files' `GET settings` and `PUT settings` read and write it: local requests only, even with `AEK_DEV_FILES_LAN=true`, with the token. A `PUT` naming `editor.command` is refused, so no request can choose what the dev server runs. An invalid file is never written over and shows as a warning. `AEK_DEV_LOCAL_SETTINGS=<absolute path>` puts it elsewhere. The project's default is read from `src/CONFIG.ts` (`server.ssrLoadModule`, again after it changes).
- The dev files' `POST open` (`devTools/devFiles/openInEditor.ts`): opens a repo file under the open roots (`src/`, `devTools/`, `hub/`, `docs/`, `docsApp/`, `.claude/`, the root's `*.md`, `*.ts` and `*.json`; never `node_modules`, `.git`, `.cache` or `.env*`, nor a symlink out), at a line or at the first line holding a `search` text. `SERVER` mode launches the command on the dev server's machine with launch-editor's per-editor line arguments (`launch-editor` 2.14.2, a devDependency), reporting a failed launch with its output. `URL` mode answers the preset's or the template's URL for the browser. `AUTO` is the VS Code WSL remote URL under WSL, else the server's launch with launch-editor's guess. Local requests only, with the token.
- The plugin's `api` (`DevFilesPluginApi.getToken()`, `DEV_FILES_PLUGIN_NAME`): the dev files' token for another dev plugin. The dev Hub's pages get the token's meta, filled when served and never on disk.
- The dev Hub's editor links open through `POST open`, so they follow the setting and work on WSL2; an error is a toast (`hub/_assets/ts/_devToasts.ts`, a dev-only chunk). Their hrefs are repo-relative (the API pages' source links too), so a built page holds no path of the machine that built it, and a modified click follows the href to Vite's route.
- Windsurf opens at its line in `SERVER` mode: launch-editor 2.14.2 has no line arguments for it, so `getEditorFileArguments` gives it VS Code's (`VSCODE_FORKS`).
- `yarn verify:devFiles` checks the guard, the settings and the open: the refusals against any server, the writes and the opens on its own server only (with a temporary settings file), never touching the developer's file or starting their editor. Unit tests: `localSettings.test.ts`, `openInEditor.test.ts`, `editorLinks.test.ts` and the new cases of `security.test.ts`.

**Fixed**

- Vite's `/__open-in-editor` launched an editor on the dev machine for a request from any device on the LAN (`yarn dev` listens with `--host`), or from a website's `<img>`. The dev files plugin answers the route in Vite's place: a foreign Host or Origin, a request that isn't local and a cross-site `Sec-Fetch-Site` are refused (403), and the file opens through `POST open`'s policy and setting. Vite's error overlay opens files this way too.
- The Hub's Markdown made a domain of a file name in the text: "CLAUDE.md" linked `http://CLAUDE.md` (22 times, on the changelog and Writing Hub pages: `.md` is a top-level domain). `createHubMarkdown` sets `fuzzyLink: false`, so only a URL with its scheme links; the texture sets guide's two domains got theirs.

**Changed**

- The docs: `devTools/devFiles/CLAUDE.md`'s new Open in editor section, `devTools/hub/CLAUDE.md` (the editor links, the token meta), `hub/CLAUDE.md` and the Writing Hub pages guide (`repo:` links, the fuzzy links). p841 is marked done (`_DONE_p841_open-in-editor-and-local-settings.md`).
- `devTools/verify/baselines/` recorded for the branch (the new names on `aekasha/debug` and `aekasha/ui`).

## 2026-12-04 — p580_hub-search-split-and-techniques-section (p580 Phases 1-5)

The Hub's search loads only what a reader searches, and the Hub gets a Techniques section (p580). The one 799 KiB search payload is now three scopes (Hub, Techniques, Documentation), each an index and a text file loaded on its first use, so a first search loads 111-309 KiB before its results show, and the snippets fill in when the text lands. The search palette has tabs: All, Hub, Techniques and Documentation. The handbook (`docs/techniques/`) moved into the Hub as the Techniques section, public and searchable, with a first tutorial: modelling a prop in Blender and bringing it into a scene, with its example scene.

### Engine 6.39.0 (Sunset)

**Added**

- Command palette scopes (`aekasha/ui`): `createCommandPalette`'s `scopes` (`PaletteScope[]`, `{ key, label }`), `scope` (the first selected, default the first), `scopesLabel` (default 'Search in') and `onScopeChange(key)` (the user's changes only). The scopes are a radio group with the segmented control's look between the field and the results; Alt + Left / Right in the input switch them (wrapping), Tab reaches the selected one, and the hints footer lists Alt + ← → (`hints.scope`). The source is called `source(query, { scope })` (`PaletteSourceContext`), and a scope change asks it again at once.
- The palette handle's `getScope()`, `setScope(key)` (not reported) and `refresh()`: asks the source again for the current query, keeping the active row and the scroll when its command is still shown, for a source that gets more data later.

**Fixed**

- The focus trap (every modal dialog, the palette, a window's first focus, spatial navigation) counts a radio group as one Tab stop, its checked radio else its first, as the browser does: Tab from a group's checked first radio left the dialog.

**Changed**

- The docs that named `docs/techniques/…` name the Hub page's source (`hub/pages/techniques/<slug>/guide.md`): the nested `CLAUDE.md` files and a schema comment. `features/physics/CLAUDE.md` notes the issue `i040` below, and `ui/CLAUDE.md` the palette's scopes and the focus trap.

### Toolkit 3.10.1 (Gibbous)

**Changed**

- The Blender add-on's text and the nine `.blend` templates' README text blocks (built again by `devTools/blender/buildTerrainTemplates.py`) name the Hub's Techniques pages instead of `docs/techniques/…`; so does `terrain/CLAUDE.md`.

### App 1.47.0 (Preschooler)

**Added**

- The example scene `exampleBlenderProp` ("Example: Blender prop", `src/app/examples/blenderProp/`), the Blender prop tutorial's: a crate modelled in Blender (its `.blend`, its GLB with face-corner colours and its custom props for a `DYNAMIC` box collider and the `BATCHED` merge group `exampleBlenderPropCrates`, and its import JSON) in a heap of 14 that falls onto a floor, Space (a pad's bottom button) dropping one more, 60 at most. The crates spawn one after another (see `i040`); all four scene runner configurations pass with one probe hash in every physics target. Its Hub image is saved.
- The fog showcase's Hub image (`fogShowcase.hub.png`).

**Changed**

- Code comments and two terrain showcase material descriptions name the Techniques pages instead of `docs/techniques/…`.

### Project

**Added**

- The Hub's search scopes: `hub.config.ts`' `searchScopes` (Hub: Features, Examples, Versions & Issues and the dev Project section; Techniques; Documentation), a section in no scope or in two a build error. Each scope is `_assets/hub-search-<key>.js` (the index, the paths, the menu and pages trimmed to it) and `hub-search-<key>-text.js` (the sections' text for the snippets), each page's `<meta name="aek-hub-search-<key>">` giving both URLs and the tab's label. Sizes (`gzip -9`): Hub 309 KiB and its text 302 KiB, Techniques 111 and 150 KiB, Documentation 177 and 22 KiB, against the one 799 KiB payload; a first search loads 62-86 % less. `yarn hub:build` prints a line per file and warns over 400 KiB for any index or text file. Techniques is its own scope since, in the Hub scope, it took both Hub files over that mark.
- The search palette's tabs (`hub/_assets/ts/_search.ts`): All (a group per scope, each its best 25 with "25 of N") and one per scope; a tab loads only its scopes, shows results once the index is in and refreshes when the text lands. The session keeps the last tab, and a first open is on Documentation from a documentation page, else on All.
- The Techniques section (`hub/pages/techniques/`, between Features and Docs): the handbook's 18 pages moved from `docs/techniques/` in three groups (Tutorials, Assets, Terrain), their links checked `hub:` links, plan references reworded, and two statements corrected (modular kits: a `BATCHED` merge group keeps a member's LOD; streaming exists). Its page holds the "Which text for my game" table and the terrain decision matrix. The first tutorial, "Model a prop in Blender and bring it into a scene" (`techniques/blender-prop/`), with the example's `::: scene` panel and regions. The Hub's 103 `repo:docs/techniques/…` links became `hub:techniques/…` links, and the code, the CLAUDE.md files, the skill, the plans and the Blender scripts name each page's source. `docs/techniques/README.md` is a pointer: each old file, its page, its source and its Hub URL.
- `\{{sbp:…}}` writes a `{{sbp:…}}` placeholder out unfilled, in Markdown and code blocks (`devTools/hub/sbp.ts`' `replaceSbpPlaceholders`, `sbp.test.ts`).
- The issue `i040` (`docs/issues/i040_parallel-imported-physics-spawns-not-deterministic.md`): imported assets with physics spawned in parallel make their bodies in a random order, so the scene load isn't deterministic; spawn them one after another. The physics feature page says so.

**Changed**

- The Hub's header: the nav's labels are shorter (`aek:menu` "Docs", "Versions"; the titles stay), the footer has a theme toggle, and the header's GitHub link and theme toggle go first when it's short of room. The breakpoints, measured again: the full header from 1480 px, the search box its icon below 1375, the nav without icons below 1125.
- `docs/techniques/hub-authoring.md` moved to the Project section's dev page "Writing Hub pages" (`hub/pages/project/aekasha/hub-authoring/`), brought up to date (the search scopes, the changelog page, the design document's slots, the issue files, the Project table, `embed`, `--no-embed`, the Techniques groups).
- The component library's command palette demo (both pages) has scopes, a "Search in Data" state and texts arriving after the index; `yarn verify:ui`'s palette checks drive the scope keys, the late texts and the Hub search's tabs.
- The docs: `devTools/hub/CLAUDE.md` (Search), `hub/CLAUDE.md` (Techniques, the escape, the header, a tutorial's scene), the root `CLAUDE.md`'s Ækasha Hub, the UI kit overlays page (Scopes) and the readme. p580 is marked done (`_DONE_p580_hub-search-split-and-techniques-section.md`).
- `devTools/verify/baselines/` recorded for the branch (the new names on `aekasha/ui`).

## 2026-12-04 — p105_snapshot-window (p105 Phases 1-6)

One snapshot tool for every scene and view (p105): the debugger's snapshot window, opened with Ctrl+Enter / ⌘Enter or the Æ menu's "Take snapshot…", takes an image at any size, through any camera, with or without PostFX, the background or the debug helpers, as PNG, WebP or JPEG. It saves to the downloads, a folder picked on disk that can be every session's default, the scene's Hub image, or only the clipboard, or just shows it, and while it's open a framing guide shows on the canvas what an image of another aspect covers. It replaces the example scenes' Hub tab: every app scene can save its Hub image, and a scene whose image isn't a card says so with `setHubImageDefaults`.

### Engine 6.38.0 (Sunset)

**Added**

- The snapshot window (debug env only, loaded on its first open): a draggable window kept in the editor views, so it also takes the material editor's preview. Its settings: the size (the canvas's, twice it, HD to 4K, a square, the Hub's card and hero, or custom, with an aspect lock), the image's aspect against the canvas's and the GPU memory the render takes (a warning past 1 GB), the camera (the active one or any of the scene's, the Runtime view only), PostFX, a transparent background, the debug helpers, the MSAA samples (none past 4K by default), the format (PNG byte exact, WebP, JPEG with a quality), a file name template (`{scene}`, `{view}`, `{date}`, `{time}`, `{w}`, `{h}`, `{n}`) and the destination, kept in `AEK_debugSnapshot`. After a take it shows the image with its size and what became of it, with Copy, Open and Download, and "Copy to the clipboard too" copies every saved one as well.
- The destinations: Downloads; Folder, a folder picked with the File System Access API (Chrome and Edge on desktop; elsewhere the window says why it's missing), kept as every session's default in IndexedDB, its permission asked again from the press when the browser wants it, a taken name getting `-2`, `-3`, …, and a refused or gone folder downloading instead with a warning; Hub image, the scene's `<sceneId>.hub.png` beside its scene file through the dev files (PNG, the Runtime view only; an unchanged image isn't written, and without the dev files it's downloaded with the path to put it at); Clipboard only (a PNG, no file); and Show only (nothing saved). A clipboard write starts at the press, with the image a promise the render resolves, so the browsers that ask for the click's user activation keep it through a long render.
- The framing guide: while the window is open and the image's aspect isn't the canvas's, a layer over the canvas dims what a narrower image leaves out, or marks the sides past which a wider one shows more (the camera keeps its vertical view). A toggle in the window, on by default; off in the editor views and while another camera than the canvas's is picked.
- The debug key `sc-snapshot` (Ctrl+Enter / ⌘Enter, group `aek:debugger`, in the Runtime and the material editor views' lists): opens the window, and takes a snapshot while it's open. While a text field outside the window has the focus it does nothing (the UI kit's multiline write chord); one in the window loses the focus first, so a typed size is used.
- The Æ menu's "Take snapshot…", after "Save specific data…", with the key's chord as its hint.
- `setHubImageDefaults({ sceneId, size?, transparent? })` and `HubImageDefaults` on `aekasha/debug`: a scene's Hub image size (`CARD` 1600 × 1000 by default, `HERO` 1560 × 960) and background in the window; a call before the window loads counts, and a production build folds it to nothing.

### App 1.46.0 (Preschooler)

**Changed**

- The example scenes' Hub tab is gone (`src/app/examples/_dbg__exampleHub.ts` with its `OTHER_HUB_SCENES` and `TRANSPARENT_HUB_SCENES`): the snapshot window's Hub image destination saves any app scene's. `src/app/shared/_dbg__hubImageDefaults.ts`, from `src/index.ts`' debug block, gives the `banner` a transparent image and `exampleHubHero` the hero's size. The Hub images saved through the window came out unchanged.

### Project

**Changed**

- The Hub image path rule in `devTools/hub/scenes.ts` is `getHubImageFile`, tested on the same cases as the engine's copy (`devTools/hub/scenes.test.ts`); its missing-image warning and the dev panel's note point at the snapshot window.
- The scene runner's `exampleDebugTab` and `lodShowcase` configurations no longer open the Hub tab (`devTools/verify/scenes.config.ts`): their `drawer.exampleHub` shots are gone.
- The docs: the debug suite page's new Snapshots section and its key, the rendering and quick start pages, `docs/techniques/hub-authoring.md`'s Hub images steps, `hub/CLAUDE.md`, `debug/CLAUDE.md` (the snapshot window), `kernel/render/CLAUDE.md` and the readme. p105 is marked done (`_DONE_p105_snapshot-window.md`).
- `devTools/verify/baselines/` recorded for the branch (the new exports on `aekasha/debug`).

## 2026-12-04 — p771_app-input-bindings-gather (p771 Phases 1-6)

An app's action maps become data (p771): an `*.inputMap.json` names a map's actions with their names, descriptions, icons and groups, and its default bindings, which the gather checks against each action's type. A scene JSON names the maps it uses in `inputMaps` and its load creates them, active in that scene; a map no scene names is created at the boot. Their action ids are typed in code from the gathered data, and the same definitions are the help data: `getInputHelp` lists one scene's controls or the whole app's, and the UI kit's new `createInputHelpPage` draws them as a controls page in sections, rebinding through the live maps. A player's rebinds are kept as their differences from the defaults (`getBindingOverrides`, `applyBindingOverrides`), so a default changed in an update reaches whoever didn't rebind that action. The player brains read an input map by id, every map in the example app moved to JSON, and a new example opens a help page with every action rebindable.

### Engine 6.37.0 (Sunset)

**Added**

- Input map JSONs: `*.inputMap.json`, its schema `InputMapAssetSchema` on `aekasha/schemas` (with `InputMapActionSchema`, `InputGroupSchema`, `ActionBindingSchema`, `getActionBindingType`, `INPUT_MAP_ACTION_TYPES`, `INPUT_MAP_GAMEPAD_BUTTONS` and the types `InputMapAsset`, `InputMapAction`, `InputMapDef`): `id` (default the file name), `name`, `description`, `createActionMap`'s `context`, `enabledInDebugCam`, `ignoreModifiers`, `preventDefault` and `gamepadIndex`, `groups`, `actions` (each `type`, `name`, `description`, `groupId`, `icon` (a registered icon's name), `listed`), `bindings` and `listed`. A binding of another kind than its action's type, bindings for an action the map lacks and a group defined twice fail the gather. A scene JSON's `inputMaps` names the maps it uses.
- The maps made from the data: a scene's load creates the maps its JSON names right before the scene code, with its `sceneId`, and its exit deletes them (a failed load's too); the boot creates the app-wide ones. The creation is a lazy chunk (`InputMapLoad.js`, 0.4 kB gzip), loaded only when the data declares a map.
- Typed ids: `InputMapDefs` on `aekasha`, which the gather's `src/generated/inputMaps.d.ts` augments, `ActionMapId` and `ActionMapById`; `getActionMap('player')` returns the map typed by its actions.
- `getInputMapDef(id)` (`InputMapDefById`, `InputMapDefOf`) and `getInputHelp(sceneId?)` (`InputHelp`, `InputHelpMap`, `InputHelpAction`): the controls a help view lists, one scene's or the whole app's, each map with the scenes it belongs to, its listed actions with their default bindings and the groups they use.
- Saved rebinds: `getBindingOverrides(map)` and `applyBindingOverrides(map, overrides)` (`BindingOverrides`), and `ActionMap.getDefaultBindings(actionId)`. `apply` checks what it reads (an action an update removed, a list that isn't one), warning in the debug env.
- `listed` on `ActionMapOpts`, the handle and `ActionDef` (with `icon`, a registered icon's name): `listed: false` keeps a map or an action out of the help.
- The player brains' `inputMap` (an input map JSON's id) in place of `bindings`: the brain reads that map by id at each step and doesn't own it, so a rebind reaches it; its type takes only a declared map with the brain's movement actions. On `aekasha/character`: `PlayerBrainInput`, `PlayerBrainInputMapId`, `TankBrainMoveActions`, `DirectionalBrainMoveActions`, `WorldFixedBrainTurnParams`.
- The UI kit's controls page in sections: `ControlsSection` (`{ id, title, description? }`), `ControlsPageProps.sections`, `ControlsAction.section` and `icon`, `setActions(actions, sections?)`.
- The UI kit's help page: `createInputHelpPage({ help, getMap?, onRebind?, conflictGroup?, … })` on `aekasha/ui` (`InputHelpPage`, `InputHelpPageProps`, `InputHelpData`, `InputHelpDataMap`, `InputHelpDataAction`, `InputHelpDataGroup`, `InputHelpLiveMap`, `InputHelpRebind`): a section per group, then one per map, a map that's there rebindable through it and another read-only, with `setHelp`, `refresh` and `getBindings`.
- The key shortcuts dialog's App tab lists the actions of the current scene's and the app-wide input map JSONs whose maps aren't created, marked "Declared, not created".

**Changed**

- In the debug env, an action map made in code outside the `DEBUG` context warns once unless it's `listed: false`: the help doesn't list it, and the warning says how to declare it as JSON.
- The player brains with `bindings` make their own map `listed: false`.
- The controls page's public types moved to `ControlsPageTypes.ts` (the same names on `aekasha/ui`).
- The first download 433.4 kB gzip (`assets/index.js` 424.8 → 428.8 kB): the scenes' map definitions in their data (the app group +3.3 kB, 2.3 kB of it the 24 maps; they were code in the scenes' lazy chunks, which shrank: `exampleGameHud.js` 45.5 → 40.3 kB), and the boot's and the brains' code (+0.6 kB). The app budgets went 430 → 435 kB (initial), 426 → 430 kB (`assets/index.js`) and 31 → 35 kB (the app group). The embeds' first downloads are unchanged but for 0.3 kB (`kernel/init` +0.1, `kernel/render` +0.2 kB); `InputMapLoad.js` is emitted in each (8.1 kB, the action layer with it) but never loaded, since they declare no map.

### App 1.45.0 (Preschooler)

**Added**

- The `exampleInputHelp` example scene ("Example: Input help & rebinding"): a walker and a menu, two input map JSONs with groups, icons and a `listed: false` action; C or START opens a help page in a dialog where every action can be rebound, the rebinds saved in the browser as overrides and applied on the next visit, and the HUD's prompts following them.

**Changed**

- Every action map with static bindings is an input map JSON in its scene's or example's folder, named in the scene JSON's `inputMaps`: `largeWorld`, `physicsTiers`, `assetCompare`, `textShowcaseKeys`, and the sky box, terrain, physics, merging, UI kit and game HUD examples' (the UI kit's `exampleUiKitMenu` and `exampleUiKitShortcuts`, the game HUD's `exampleGameHudDialogue` and `exampleGameHudMenu`, renamed from ids with a `:`). Only the debug stress test's map stays in code, `listed: false`.
- The player characters read input map JSONs (`inputMap`): `tankPlayer` in a new shared `src/app/inputMaps/` (the gym's, `textShowcase`'s and `terrainShowcase`'s player), and `thirdPersonGymArrowsPlayer`, `topDownPlayer`, `coursePlayer`, `exampleCharacterPlayer` and `exampleGameHudPlayer`.
- `createScenePalette` (the UI kit example) lost its `sceneId` parameter, and the game HUD's `createGameplayMap` is `getGameplayMap`. The game HUD's character map's saved rebinds (`exampleGameHudChar:input/…`) are lost: its controls page's rows follow the map's id, now `exampleGameHudPlayer`.

### Project

**Added**

- The gather's input maps (`devTools/gather/inputMaps.ts`, its test): their own id space, the scenes' `inputMaps` resolved into their data, the app-wide ones as the data's `appInputMaps` (every embed profile's too), and `src/generated/inputMaps.d.ts`; `.schemas/inputMap.schema.json`.
- The Hub: the Input page's input map JSONs, Help views and Saved rebinds; the input help example's page (`examples/input-help/`, with a screenshot of its help page); the Game UI page's Help pages; the component library's help page demo (`inputHelpPage`) and the controls page's sections.

**Changed**

- The docs: the Input, Characters, Scenes and assets, Architecture and UI kit overlays pages (the code maps are input map JSONs), the `createControlsPage` and `createInputPrompt` `@example`s, `devTools/gather/CLAUDE.md`, `kernel/input/CLAUDE.md` (a new Input map JSONs section), `kernel/init/`, `kernel/scene/`, `features/character/`, `ui/`, `debug/` and `hub/CLAUDE.md`, the root `CLAUDE.md` and the readme. p771 is marked done (`_DONE_p771_app-input-bindings-gather.md`).
- `devTools/verify/baselines/` recorded for the branch (the new exports on `aekasha`, `aekasha/character`, `aekasha/schemas` and `aekasha/ui`, the controls page's types moved, the new and shrunk chunks); `sbp.config.ts`' app budgets raised.

## 2026-12-03 — p770_browser-default-key-mouse-mapping-and-key-refactoring (p770 Phases 1-7)

An app now chooses which of the browser's own key and mouse behaviours stay, per mode (p770): F5's reload, Ctrl+wheel's page zoom, the canvas's "Save image as…" menu, the pinch zoom. `AppConfig.defaultBrowserBehavior` names them from a catalogue of 122 entries, each with what Chromium, Firefox and Safari let a page do about it, measured by hand on Windows and macOS in the new `browserDefaults` check scene and shown as a table on the Hub's Input page. The keys no page can block (the tab and window keys) are reachable through Chromium's Keyboard Lock in fullscreen, and fullscreen itself is new on `aekasha`, with an on-screen button in the debugger. An app that sets none of it loads none of it. The debug keys become a list per view, so only the active view's keys run and the material editor has its own; each list is changed from CONFIG.ts' `debugKeyBindings`, carries its own groups and the pointer gestures as hints, and builds its tab of the key shortcuts dialog, which `I` now opens on the active view's tab and cycles. An app's action maps and bindings take the same groups, and the dialog's App tab lists them by group.

### Engine 6.36.0 (Sunset)

**Added**

- The browser's own behaviours (`kernel/input/`):
  - The catalogue on `aekasha`: `BROWSER_BEHAVIORS` (each entry's id, chords with their physical `code` or gesture, platforms, browsers, `blockable`: `YES`, `KEYBOARD_LOCK` or `NO`, with exceptions per browser and platform, and how the engine prevents it), `getBrowserBehaviorChords(id, platform)` (Ctrl or ⌘ resolved for the `MOD_` chords), `getBrowserBehaviorBlockable(id, browser, platform)`, `isBrowserBehaviorOnPlatform`, `isMetaModPlatform` and the types `BrowserBehavior`, `BrowserBehaviorId`, `BrowserChord`, `BrowserPlatform`, `BrowserFamily`, `BrowserBehaviorBlockable`, `BrowserBehaviorHow`, `BrowserBlockableException`. Its `blockable` values are the manual matrix's (2026-12-03: Chrome 157 and Firefox 161 on Windows, Chrome 139, Safari 26.5 and Firefox 158 on macOS; Linux unchecked).
  - `AppConfig.defaultBrowserBehavior`: by id, `false` prevents the behaviour, `true` or leaving it out keeps it; the object form (`{ prod?, prodTest?, debug? }`) sets each mode apart. `resolveBrowserBehavior(config, mode)` returns the ids a mode prevents (the boot's, and a desktop shell's), with the types `DefaultBrowserBehaviorConfig`, `BrowserBehaviorSetting` and `BrowserBehaviorMode`.
  - The prevention, `BrowserBehavior.js` (a lazy chunk, 4.6 kB gzip, `import()`ed only when the mode prevents something): its listeners by the input scope (an embed's only on its canvas, keys only while it has focus), never in a text field, never stopping propagation, a non-passive wheel listener only for a wheel entry, and the touch, overscroll, selection and callout entries as CSS classes on the root and the canvas; removed with the input listeners (an embed's unmount). `true` never takes back what something else prevents (a debug key, an active action map's key, the UI kit's controls).
  - `AppConfig.browserKeyboardLock`: in a fullscreen the page asked for, Chromium's Keyboard Lock (`navigator.keyboard.lock`) on the physical keys of the prevented `KEYBOARD_LOCK` entries (the tab and window keys, Escape: leaving fullscreen becomes holding Esc), unlocked on leaving it. Elsewhere a no-op.
  - The debug env warns once for a `NO` entry set to `false` (naming its platforms and the Hub's desktop shell recipe) and for the keyboard lock outside Chromium.
- Fullscreen on `aekasha` (`kernel/render/Fullscreen.ts`): `isFullscreenAvailable()`, `isFullscreen()`, `setFullscreenAsync(on)`, `toggleFullscreenAsync()` and `onFullscreenChange(fn)` (the remover), on the page's root, or the mount's container in an embed. `AppConfig.fullscreenOnFirstInput` (`boolean` or per mode, default off) goes fullscreen on the first click or key press after load, its module (0.5 kB gzip) loaded only then.
- The on-screen tools' fullscreen group, left of the play tools in the debug env and prod test mode, its label and icon following the state. The built-in icons `fullscreen`, `fullscreenExit` and `cameraVideo` (Bootstrap Icons) on `aekasha/ui`.
- Input groups: `InputGroupDef` on `aekasha` (`id`, `title`, `description`, `orderNr`, `icon`, `collapsed`, `hidden`), `ActionMapOpts.groups`, `ActionDef.groupId`, `BindingMeta.group` (a definition or a map's group id) and `ActionMap.getGroups()`. The first definition of an id wins, and a different one warns in the debug env.
- A debug key list per view: the Runtime view's, the material editor's (its own keys, without F1, F5 and the scene and camera drop-downs) and prod test mode's, each its own `DEBUG` action map (`aek:debugKeys:<viewId>`); only the active view's runs. A list's entries are its keys (with a `groupId`), `GROUP` entries and `HINT` rows that are never bound (the debug camera's drags and wheel, the axes gizmo, the ray tester's pick). `ViewDef.debugKeys` gives an editor view its own list. On `aekasha/debug`: `DebugKeyListEntry`, `DebugKeyEntry`, `DebugKeyGroupEntry`, `DebugKeyHintEntry`.
- `AppConfig.debugKeyBindings` (`DebugKeyBindingsConfig`: `runtimeView`, `materialEditorView`, `prodTest` and `views[id]`, each a `DebugKeyListConfig` of `replaceDefaults`, `keys` and `groups`; `DebugKeyListEntryConfig`, `DebugKeyGroupConfig` on `aekasha/debug`): a key changed by its id, removed with `enabled: false` or added, a group changed or added, and `replaceDefaults: true` keeping only the listed keys. The prod test keys can now be changed.
- `AccordionItem.icon` in the UI kit (an icon in the item's header).

**Changed**

- The key shortcuts dialog ("Key shortcuts"): a tab per view with a key list (Runtime, Material editor, a later editor view's), built from the list alone (its groups, as a kit accordion, the hints, CONFIG.ts' added keys), the prod test keys a group of the Runtime tab; then App (current scene), whose rows a map's or a binding's group gathers into its section (an app without groups sees it as before). `I` (`sc-open-key-shortcuts`) opens it on the active view's tab and, open, selects the next tab. The Debug tools tab's one button is "Key shortcuts [I]". `DebugKeyShortcutsTab` is a view id or `'APP'`.
- `u` (`sc-open-app-key-shortcuts`) and its button are gone: `I` reaches the App tab. A CONFIG.ts override of it is skipped with a warning, and one of `sc-open-engine-key-shortcuts` applies to `sc-open-key-shortcuts` with a warning to rename it.
- F1, F5 and F7 check no view in their `fn`s: their view's list holding them is the rule. A `KEY_UP` debug key runs only when its map saw the press, so a view switch mid-key runs neither view's.
- The debug camera's tool and toast icon is `cameraVideo` (`aspectRatio` looked like fullscreen; it stays a built-in).
- The first download 434.2 → 435.0 kB gzip (the input group 8.0 → 8.3 kB: the resolver and the groups; the init group 2.1 → 2.3 kB: the boot's two lazy loads); the banner embed 274.3 → 274.7 kB.

**Deprecated**

- `AppConfig.debugKeys` and `DebugKeyBindingConfig` (until engine 7.0.0): use `debugKeyBindings`. Its overrides still apply to every view's list holding the id, and its new keys run in every view.

### App 1.44.0 (Preschooler)

**Added**

- The `browserDefaults` scene (`src/app/scenes/browserDefaults/`), the catalogue's check: every entry in a table by group, a switch per entry, a live log of what the page saw and prevented, a result per entry saved per browser and platform ("Not tried", "Blocked", "Browser acted"), "Copy results" (the matrix's Markdown table), its own fullscreen button for the keyboard lock, and the debug keys off while it's open (a switch turns them on).

**Changed**

- `CONFIG.ts`: `debugKeys: []` gives way to a commented `debugKeyBindings` example (one change per list), and commented `browserKeyboardLock`, `fullscreenOnFirstInput: { prodTest: true }` and `defaultBrowserBehavior` (the canvas's context menu, the page zoom, and Ctrl/⌘ + A, S, P, D and W prevented).

### Project

**Added**

- The Hub's browser behaviour table, a generated section of the Input page (`devTools/hub/generated/browserBehaviors.ts`, its test): the matrix's runs, then a table per catalogue group with each browser family's `blockable`. It reads the catalogue and the notes by path (on `devTools/engineImports.test.ts`' list).

**Changed**

- The scene runner's `testDebugScene` debugger shots: `keysAekasha` is `keysRuntime` (pressing "Key shortcuts [I]"), `keysApp` presses it and then the App tab; a step's windows are the last opening step's, so a later step can act in them.
- The docs: the Hub's Input page (Groups, Debug keys, Fullscreen, The browser's own shortcuts: what wins, keyboard navigation, what a page can't block, the keyboard lock, desktop shells, the catalogue; a new `reference` slot), the Debug suite page (the per-view lists, the dialog, `debugKeyBindings`, keys for an editor view), the Viewports page, the UI kit's accordion texts, and the physics and sky box walkthroughs (`i` in place of `u`); `kernel/input/CLAUDE.md` (Browser behaviours, groups), `debug/CLAUDE.md`, `kernel/render/CLAUDE.md`, `kernel/init/CLAUDE.md`, `ui/CLAUDE.md`, `devTools/hub/CLAUDE.md`, the root `CLAUDE.md` and the readme (the browser's own shortcuts, fullscreen, the debug keys per view, the config example). p990's Firefox Shift+F7 check is done, and p990 lists the engine 7.0.0 removals (`debugKeys`, and the earlier `inTheAirDiminisher`, sky box `env.size` 64 and 128, and streaming far `instances`). p770 is marked done (`_DONE_p770_browser-default-key-mouse-mapping-and-key-refactoring.md`).
- `devTools/verify/baselines/` recorded for the branch (`BrowserBehavior.js` and `Fullscreen.js` in the app and both embed profiles, the check scene's chunk, the UI kit's lazy chunks split anew; the new exports on `aekasha`, `aekasha/debug` and `aekasha/ui`).

## 2026-12-03 — p072_refactor-dynamic-character-code (p072 Phases 0-7)

The dynamic character's reported bugs are fixed, and it gets the movement options a game expects (p072). A character that jumps against a stair's side, a ledge or a wall corner slides along it instead of hanging there; a jump that brushes an obstacle's edge on the way up keeps its height and speed; no jump leaves ground too steep to walk, so a character can't hop up a steep slope; and a jump is the same height every time, also from a box still bouncing under it. New: coyote time (`jumpGraceTime`), an air control limit (`airControl`, which replaces `inTheAirDiminisher`), trampolines (a body's `jumpMultiplier`), and a crouch that leans the standing capsule forward over a quarter second and waits to stand up until there's room. The player brains turn the character to its last heading by default. Each bug and option has a lane in the new `characterCourse` scene, where a scripted character replays it step for step, and the scene runner names the characters whose path changed.

### Engine 6.35.0 (Sunset)

**Added**

- `CharacterMovementConfig` on `aekasha/character`: the movement settings every character controller takes by the same names (p421's kinematic controller will too), so a brain's `configDefaults` or a game's tuning works on either. `DynamicCharacterConfig` is now `CharacterBodyData & CharacterMovementConfig & { …its own }`.
  - `jumpGraceTime` (ms, default 0): one jump still works within it after leaving walkable ground without a jump (coyote time); none off ground too steep to walk, stairs excepted.
  - `airControl` (0..1, default 0.6): the share of the ground acceleration the character has in the air. 0 keeps the velocity it left the ground with (it still turns), 1 steers as on the ground.
  - `crouchHeight` (moved here; its default 1.32 → 1.2) and `crouchTransitionTime` (ms, default 250): how long crouching down or standing up takes.
- Trampolines: a body whose user data has `jumpMultiplier` (> 1 higher) multiplies a jump's take-off speed from it; the floor sensor keeps the touching bodies' multipliers and the jump takes the largest. A passive bounce stays the physics engine's restitution.
- The tilting crouch. `CharacterBodyPlan.getCrouchPose(dims, blend, out)` (optional) and `CharacterCrouchPose` (`pivot`, `rotation`, `translation`, on `aekasha/character`): `HUMANOID_CAPSULE` leans its walk capsule forward about its bottom sphere's center until its top is at `crouchHeight` (70.5° at the defaults) and moves it back by `crouchBalance` (a new `CharacterBodyData` key, 0..1, default 0.5) of how far the lean takes its middle forward. The controller moves `state.crouchBlend` (0..1) over `crouchTransitionTime` and poses `MAIN` and the wall sensor on each step it changes; a visual follows the same pose (the example's `followCrouchPose`, the app's `characterVisual.ts`). `HUMANOID_CAPSULE` no longer has a `CROUCH` collider; a body plan without `getCrouchPose` keeps the swap to its `CROUCH`.
- The stand-up wait: letting go of crouch stands up only once the standing capsule fits (a capsule cast, synchronous on `MAIN_THREAD`, a step late in the worker targets); `state.isCrouchBlocked` says it's waiting. Standing up under a low ceiling used to wedge the character into the ground.
- `turnToLastMoveDirection` as a dynamic controller config key (default false; the directional player brains' `configDefaults` set it from their param), so the state window's checkbox switches it live.
- `state.isMovingTowardsImpossibleSlope` is written (it was declared and never set): grounded on unwalkable ground with a move that has an uphill part.
- The physics API: `ColliderAPI.setFrictionCombineRule` (a new command on every target), and `ColliderAPI.localPoseVersion`, counting `setTranslationWrtParent` / `setRotationWrtParent` calls, which the Physics tab's wireframes read to follow a collider posed after their build.
- The character gizmos' Body capsule (`body`, off by default): the solid capsule posed at `crouchBlend`, red while `isCrouchBlocked`. The wall cast gizmo draws the cast's actual shape (`CharacterCastRecord`'s new `shape`, `halfHeight`, `radius`, `rotation`).
- The test bridge's character paths have a hash per character (`hashes`, beside the combined `hash`; `TEST_BRIDGE_VERSION` 9).

**Changed**

- The `WORLD_FIXED` and `CAMERA_RELATIVE` player brains' `turnToLastMoveDirection` is on by default: a move key tapped and let go turns the character all the way to it. `false` turns it off; it acts only while the controller has `turnToMoveDirection` and `turnToLastMoveDirection` on.
- A jump sets the vertical speed (`jumpAmount` over the body's mass, read once at creation, × the floor's `jumpMultiplier`, + a moving platform's vertical speed) instead of adding an impulse to the body's own, so a jump from rest is as before and a jump never grows.
- No jump from ground too steep to walk (stairs excepted); a floor ray that misses keeps the last ground's normal and walkability, so the air control never pushes uphill on a slope the character just left; a wall cast hit is a wall up to `max(wallNormalMaxY, cos(maxWalkableAngle))` of `|normal.y|`, so a slope too steep to walk is a wall to slide along.
- Friction by state: the character's colliders have friction 0 under `MIN` while it moves or is in the air, and their body plan's friction and rule back while it's idle on walkable ground, tumbling or `PHYSICS_ONLY` (switched only on a change). Runs reach the configured speed (the ground's friction took about 2 %).
- The wall cast covers the active capsule from 0.25 m above its bottom to its top (a hit within 1 cm of its bottom is a ledge to step or land on, not a wall), runs on every step with a move (not only while the wall sensor touches), and while crouching is the leaning capsule's posed axis.
- `isCrouching` lasts from the crouch's first step until the body is upright again, so the crouch's speed and no-jump rule last through standing up. The wall sensor leans with the capsule and keeps its lift off the floor.
- The jump phase (`JUMP`) ends only when the character stops rising: touching an edge on the way up doesn't end it.
- Readability: the floor sensor's handler split into its touch start and end, one reader of a floor body's user data (`isStairs`, `isMovingPlatform`, `jumpMultiplier`; the unread `stairsColliderIndex` went), the step comments in the engine's style, the config's JSDoc and the debugger's hints saying what `accumulateVeloPerInterval`, `keepMovingAfterJumpThreshold` and the wall settings do, `_rotateSpeed` → `rotateSpeed` in `PlayerBrains.ts`.
- `DynamicCharacter.js` 7.3 → 9.7 kB gzip (loaded with the first dynamic character); the first download's character and physics groups 0.1 kB each.

**Deprecated**

- `inTheAirDiminisher` (until engine 7.0.0): a creation `config` or `applyDefaults` naming it writes `airControl` (warned once per page load; `airControl` wins when both are given), and the debugger's saved `_inTheAirDiminisher` is moved to `_airControl`. `DynamicCharacterDeprecatedConfig` on `aekasha/character` types it.

**Fixed**

- A character that jumped against a stair's side, a ledge or a wall corner stuck there: the wall cast aimed along the body's velocity before the move, about 0 against a face, so it was skipped and nothing slid. It now aims along the move the tick writes.
- A floor sensor touch on a rising jump (eg. brushing an obstacle's edge) counted as a landing and zeroed the jump, and capped its speed to the grounded maximum.
- A character sliding on a slope too steep to walk could jump off it again and again.
- A jump from a dynamic body grew with the body's rebound (take-off speeds 1.57 to 4.83 m/s on the course's box stack; now the same every jump).
- Standing up under a low ceiling pressed the character 10 cm into the ground, stuck.
- A crouched character's wall sensor kept the standing size, so it couldn't pass under a low ceiling; fully crouched, the leaning sensor touched the floor (a wall on open ground).
- A creation `config` key given as `undefined` overwrote its default.

### App 1.43.0 (Preschooler)

**Added**

- The `characterCourse` scene (`src/app/scenes/characterCourse/`): 17 lanes 10 m apart, a station per bug and option (`StairSide`, `LowLedge`, `ThinLedge`, `PlatformEdge`, `JumpOver`, `JumpOverLate`, `Steep50`, `Steep60`, `SteepSide`, `SteepEdge`, `BoxStack`, `Trampoline`, `CoyoteGap`, `AirGap`, `CrouchTunnel`, `CrouchCorner`, `CrouchSlide`), each with its own scripted character, and a `WORLD_FIXED` player at the entrance for testing by hand. The scripts run on the `COURSE_SCRIPT` brain kind (`CourseScriptBrain.ts`, registered in `AppECSPlugins.ts`): a step-indexed table of intents (move, turn, run, crouch, jump), an entry firing after its time and, optionally, once the character reaches a z.
- The character example: a trampoline pad beside a block only its jump reaches, a ledge across a gap reached with coyote time (`jumpGraceTime: 150`), a tunnel under a 1.4 m roof to crouch through, `airControl: 0.3`, the capsule leaning with the crouch (`followCrouchPose`, a `#crouch-pose` region the Hub shows), a kill height and a respawn at the start. The brain's explicit `turnToLastMoveDirection: true` went (the default).

**Changed**

- `characterVisual.ts`: a pivot under the visual's root follows the character's crouch pose (a system per visual in `APP_RENDER_SYNC`), so the capsule mesh leans with the collider.
- The gym's stairs no longer set `stairsColliderIndex`.

### Project

**Added**

- The scene runner prints every scene's locomotion states per character, and a changed character path hash names the characters whose own hash changed, came or went (`pathHashes` in the baseline, `getChangedCharacters`). `characterCourse`'s entry in `scenes.config.ts` (600 steps; its worker-target hashes warnings only, as the gym's). The gym's input script taps ArrowLeft at steps 515-518, which shows the turn to the last heading.
- `CourseScriptBrain.ts` on the simulation lint's list.

**Changed**

- The character path hashes (`MAIN_THREAD`), each moved on purpose: the gym `b32821e1` → `20deb1d7` (`testDummyChar` no longer hangs on a wall after jumping into it, and with friction by state slides further; `arrowKeysChar` keeps turning after the new ArrowLeft tap; `topDownChar` stands up over 15 steps and ends 0.24 m off; each character's jumps set, not added, move it under 1 cm; its probe hash moved too, the characters pushing the props differently, and its snapshot, whose follow camera is on `topDownChar`), `topDownTestScene` `9c4d47e7` unchanged, `characterCourse` new (`dda56333`, 18 characters), `exampleCharacter` `48892fe7` unchanged (its player has no input in the run; its snapshot shows the new block, pad, ledge and tunnel, and its system order `exampleCharacterCrouchPose`).
- The docs: the Hub's characters guide (Movement, Jumps and trampolines, Crouching, the turn default, the body capsule gizmo, `characterCourse` among the scenes to try) and the character example's walkthrough and intro; `features/character/CLAUDE.md`, `debug/CLAUDE.md` (the test bridge's per-character hashes), `devTools/verify/CLAUDE.md`, the root `CLAUDE.md` and the readme (the Characters feature, the example's new pieces, the course). p421 notes the crouched wall sensor's fix; p990's `isMovingTowardsImpossibleSlope` item is done. p072 is marked done (`_DONE_p072_refactor-dynamic-character-code.md`).
- `devTools/verify/baselines/` recorded for the branch (`DynamicCharacter.js`, `characterVisual.js`, the course's chunk, `exampleCharacter.js` 1.6 → 2.1 kB gzip; the first download 433.5 → 434.2 kB gzip, 0.5 kB of it the app's: the course's data and brain kind; the new exports `CharacterMovementConfig`, `CharacterCrouchPose` and `DynamicCharacterDeprecatedConfig` on `aekasha/character`, and the internal ones).
- `docs/templates/todo-plan-prompts.txt`: a prompt for a GitHub Action checking a PR.

## 2026-12-02 — p395_dynamic-glyph-atlas (p395 Phases 1-5)

Text the build can't know now draws: a player's name, a chat line, a language added later (p395). A font with `dynamic` ships, beside its atlas, a subset of its source font for the scripts it lists (Latin, Greek, Cyrillic, kana, the jōyō and jinmeiyō kanji). A character its atlas lacks is drawn as the fallback glyph for a frame or two while the assets worker makes it from the subset, then as itself: a typed kanji draws 2 frames after it's written, on a desktop and on a phone. A runtime glyph is the font's true signed distance field in all four channels, the bytes the static atlas would hold in its alpha, so every text effect works on it; the worker makes one in 0.2-0.4 ms on a desktop and 0.4-1.1 ms on a phone, with 4.2 kB of code and no WebAssembly. The glyphs go onto 2048² pages, uploaded a few rows at a time so a landing drops no frame, up to `maxPages` (4), after which the glyphs no text draws any more make room. A build whose fonts are all static downloads none of it, and a dynamic font's code (5.6 kB) loads with the font. The text showcase's new station writes your name, typed in Latin, Cyrillic or kanji, on a board and over the player. The text epic (p390) is done with it.

### Engine 6.34.0 (Sunset)

**Added**

- Dynamic fonts in `text()`: a `*.font.json`'s `dynamic: { scripts, maxPages }`. `scripts` from `FONT_DYNAMIC_SCRIPTS`: `LATIN` (ASCII, Latin-1, Latin Extended-A, -B and Additional, General Punctuation, Currency), `GREEK` (and Greek Extended), `CYRILLIC` (and its Supplement), `KANA` (hiragana, katakana and its phonetic extensions, CJK Symbols and Punctuation, the halfwidth and fullwidth forms), `JOYO_KANJI` (2,140: the 2,136 and the four alternative forms the list allows) and `JINMEIYO_KANJI` (864), the characters the font has and its atlas doesn't; `maxPages` 1-16, 4 by default (`FONT_DYNAMIC_DEFAULTS`). On `aekasha/schemas`: `FONT_DYNAMIC_SCRIPTS`, `FONT_DYNAMIC_DEFAULTS` and `FontDynamicScript`, the type also on `aekasha/text`. The generated font entry's `dynamic` (`maxPages`, `__subsetUrl`, `__kerningUrl`).
  - The runtime: a dynamic font's load `import()`s its runtime side (`DynamicFonts.js`, 5.6 kB gzip). A text, a label or a screen text pool meeting a character its font's atlas lacks asks the font for it (once) and draws the fallback; the assets worker's new `GLYPHS` job (its own lazy chunk, 4.2 kB gzip) reads the subset with a minimal TrueType reader (`cmap` formats 4 and 12, `loca`, simple and composite glyphs, `hmtx`) and makes the glyphs' tiles, at most 64 code points a request and one request in flight a font, the font's kerning file loaded with the first. Where the worker can't run it (`AppConfig.assets.fallbackToMainThread`), the main thread makes the same tiles, its code another lazy chunk.
  - A runtime glyph is the static atlas's tile exactly (the size, plane rect, advance and every byte of the true SDF, for every ASCII and Latin-1 glyph of `plexSans`), the true SDF written into all four channels: the text graph's median of RGB reads the field its alpha holds, so the effects and the graph don't change. Its corners round when it's drawn far larger than its atlas size, where an MTSDF glyph's stay sharp.
  - The pages: a dynamic font's atlas becomes a 2D array texture of 2048² RGBA pages (16 MiB each), the static atlas copied into page 0's corner, made by the font's first text (not at its first runtime glyph, which would rebuild its material mid-play) and grown a page at a time on the GPU. Tiles are packed on shelves of 8 px height classes and uploaded a shelf run at a time through the backend's sub-rect write (three r187 would upload the whole page, which drops one or two frames on a phone); a test fails when a three upgrade renames the internals it uses. A frame lands at most 64 tiles, and the texts waiting for them draw them that frame. A glyph's page rides in its `u`, so a static font's shader is the same as before, byte for byte, and a dynamic font's needs no attribute or variant of its own.
  - Eviction: a runtime glyph counts the texts and pool slots that draw it. Past `maxPages`, a tile that doesn't fit evicts the runtime glyphs idle longest (no text or slot draws them), never an atlas glyph and never one in use; with none idle the character draws the fallback, warned.
  - Kerning: the subset's pairs with a runtime glyph, as the encoder's classes, read by the layout after the atlas's pairs.
  - `FontData.staticGlyphCount` (the atlas's glyphs). `glyphCount` counts the runtime glyphs too (an evicted glyph's index stays, its code point 0, until the next glyph reuses it), and the glyph arrays are replaced as the font grows: read them through the font each time.
  - The Text debug tab: a dynamic font's row (`MTSDF · dynamic`, atlas + runtime glyphs, pages of `maxPages`), and in its atlas window a page picker, the live figures (runtime, in use, idle, queued, in flight, waiting to land, failed, evicted, the kerning file), the queued and evicted characters, "Evict idle glyphs" and "Read back".
  - Measured in the text showcase's station, typing a kanji every 6 frames: each drawn 2 frames after it was written; the text system's frame 0.10 ms in a landing frame on a desktop (Windows Chrome, AMD RDNA 3) and 0.53 ms on a phone (Chrome on Android, Adreno 6xx), WebGPU and WebGL2 alike, and no dropped frame from the uploads. A page's growth costs a phone a long frame (22-25 ms on WebGPU; on WebGL2 one of three was 118 ms), once or twice a session per font.

**Changed**

- A dynamic font's missing characters warn once a batch (eight named, the rest counted), not once a character; a static font's warn as before.
- Text decals draw a runtime glyph as their font's fallback (their material samples the static atlas).
- The first download gains a dynamic font's hook alone (the text group 3.0 → 3.2 kB gzip).
- The outline's flattening and the true SDF are the engine's (`features/text/`, import-free): the font encoder uses them too, the same bytes 2.3-3.8× faster.

**Fixed**

- The Text tab's atlas window showed every font's atlas upside down.

### App 1.42.0 (Preschooler)

**Added**

- `textShowcase`'s Dynamic fonts station (`textShowcaseDynamic.ts` and `.scss`, `import()`ed after the walk so every earlier entity keeps its id), east of the HTML / CSS station on a ground and collider of its own: a board with the name in `plexSansJpDynamic` (the load's `Zoë 山田さくら`) and the font's atlas + runtime glyph counts under it, a guest book (Latin, Greek, Cyrillic, kana and kanji names, and two the font can't make whole: Vietnamese `Đặng Thị Hà` and Hangul `김민준`) and a label over the player with the name. A HUD panel, shown while the camera is within 15 m of the station: a UI kit text field writing the name as it's typed (its keys stop at the panel, so typing moves no player and opens no drawer), a switch between `plexSansJpDynamic` and `plexSansDynamic` (which gives the other font's glyphs back), and a button per sample name. A close view `dynamic` (the scene's tab and `?textShowcaseStation=dynamic`), and the tab's Dynamic fonts pane.
- Two dynamic fonts in `textShowcase`'s folder, each with an ASCII atlas: `plexSansDynamic` (the toolkit's IBM Plex Sans Medium; Latin, Greek and Cyrillic: a 52.5 kB subset, 28.3 gzip, and a 72.8 kB kerning file, 21.8 gzip) and `plexSansJpDynamic` (IBM Plex Sans JP Medium 3.0.0, OFL, committed with its `LICENSE.txt`, `OFL.txt` and `CREDITS.md`; every script: an 833.8 kB subset, 565 gzip, and a 67.6 kB kerning file, 17.7 gzip). The load's names have kana and kanji, so every visit downloads the Japanese subset.

**Changed**

- `textShowcase`'s walk returns `{ player, remove }`, and the scene's description names the new station.

### Project

**Added**

- The font encoder's dynamic source (`devTools/assetPipeline/fonts/dynamicSource.ts`, `sfnt.ts`, `gposKerning.ts`): a dynamic font's characters as a lean TrueType subset (HarfBuzz' subsetter through `subset-font` 2.9.0, a new dev dependency, without hinting or GSUB's closure), cut to the tables the worker reads and renamed `AekashaDynamicSubset` (the OFL counts a subset as a Modified Version, which may not carry a Reserved Font Name such as IBM Plex's "Plex"), its licence and copyright records kept; and the kerning pairs with one of its glyphs, read from GPOS as fontkit's layout applies them and written as classes (Plex Sans' Latin, Greek and Cyrillic: 73,160 pairs, 73 kB as classes against 583 kB pair by pair). A font with CFF outlines is refused for `dynamic`, the error naming a TrueType build. Their outputs are in `assets.lock.json`; the gather writes their URLs into the font's entry, a build copies them (`assetOutputsBuildPlugin`), and `.schemas/font.schema.json` has `dynamic`.
- The scene runner's `dynamic` view of `textShowcase`, with a page shot of the HUD panel.
- `sbp.config.ts`: a 0 budget for each dynamic font module in the first download, so a static import of one fails `yarn sbp` by name.
- Dynamic fonts in the docs: the Hub's Text page (a Dynamic fonts section: the JSON, what a dynamic font ships, when a character comes, pages and eviction, what it doesn't do; and its Licences, Debugging, Performance and Key APIs), the Text example page's Dynamic fonts station, the handbook's `text-fonts.md` (Dynamic fonts: the fields, the scripts, what the source needs, what it costs on a desktop and a phone) and `docs/techniques/README.md`'s "Which text for my game" (typed names and chat).

**Changed**

- The encoder's true SDF is the engine's (`devTools/assetPipeline/fonts/trueSdf.ts` removed; the tests check the two byte for byte, the golden atlas unchanged).
- `sbp.config.ts`: the first download's budget 428 → 429 KiB and the `app` group's 30 → 31 KiB, for the dynamic font hook and `textShowcase`'s two dynamic fonts' entries.
- `devTools/verify/baselines/` recorded for the branch (the bundle, API and docs baselines: the dynamic font chunks, `textShowcase`'s station chunk, the text feature's new internal exports).
- The docs: `features/text/CLAUDE.md` (dynamic pages, dynamic fonts at runtime, their layout, graph and debugging), `kernel/init/CLAUDE.md` (the `GLYPHS` job), `features/decals/CLAUDE.md`, `devTools/assetPipeline/CLAUDE.md`, `devTools/gather/CLAUDE.md` and the readme (the Text feature, the examples; the Roadmap's "Text typed by players" item landed). p395 is marked done (`_DONE_p395_dynamic-glyph-atlas.md`), and with it the text epic (`_DONE_p390_text-rendering-and-text-decals.md`).

## 2026-12-01 — p399-text-showcase (p399 Phases 1-5)

The text showcase is finished (p399), and the Hub has a tour of it. `textShowcase` is now a walk: a player starts at a sign listing the stations and the keys, W walks the avenue of stations from p392-p398, and the camera follows the player until the scene's tab flies it to a station. N switches between day and night, where the glowing text decals glow. A new station at the east end shows station 5's labels and a nameplate again as the UI kit's HTML world anchors, with the CSS effects (an outline, a glow, a blur, a pulse and a fade) beside the MSDF texts' own, and the guide's table on a board. The Hub's new example page walks the scene station by station, linking each to the Text or Decals page section that shows its code, and shows the HTML station's code in full. The Text and Decals pages name the machine behind each measured figure and add a desktop GPU's (AMD RDNA 3), and the handbook gains "Which text for my game", a table from need to API, cost and docs.

### App 1.41.0 (Preschooler)

**Added**

- `textShowcase`'s walk (`textShowcaseWalk.ts`): a ground collider; a start station west of the first (a "Text showcase" sign with the keys and a board listing the stations); the `terrainShowcase` player (a TANK brain on `characterVisual`: WASD, Shift to run, Space to jump, Ctrl to crouch) in front of it, facing east. The camera starts on the overview, or on a `?textShowcaseStation=` view; the player's first step hands it to a follow camera, and the tab's flights take it back. The tab's new Walk pane has "Walk (the camera on the player)" and "Day / night (N)".
- Day and night: N (the gamepad's NORTH; production too) and the tab's toggle switch the sky between 11:00 and 22:00.
- `textShowcase`'s HTML / CSS station (`htmlLabels`, `textShowcaseHtmlLabels.ts` and `.scss`, loaded with `import()` so the UI kit's world anchors and `registerWorldAnchorSync` stay out of the scene's chunk): station 5's crate, falling box and moving platform again, a post behind a wall ("HTML: always on top") and a cart with a nameplate, each with a UI kit world anchor in the MSDF label's look; a row of posts each showing one CSS effect (`-webkit-text-stroke`, a `text-shadow` glow, `filter: blur`, a `@keyframes` pulse and a `transition` fade switched on the physics step; the pulse and the fade off under reduced motion); and the guide's table on a board. Close views `start`, `htmlLabels` and `htmlLabelsGuide`, on the tab and `?textShowcaseStation=`.

**Changed**

- `textShowcase`'s ground reaches x 160, past the new station. Its name is "Text showcase" (the Hub image's alt), and its description names the walk and the stations, without plan numbers.

### Project

**Added**

- The scene runner's page shot (`pageShot` on a scene or a variant, `PageShotSettings`): on the debug configurations' frozen page, after the snapshot, a screenshot of the whole page (`<run>.<config>.page.png`, a baseline entry of its own, the snapshot's tolerance) with CSS animations stopped and its `hide` selectors hidden, for HTML over the canvas the snapshot doesn't show. `textShowcase@htmlLabels` has one (its world anchors, the debugger hidden).
- The scene runner's `start`, `htmlLabels` and `htmlLabelsGuide` views of `textShowcase` (26 runs).
- The Hub's example page "Example: Text showcase" (`hub/pages/examples/text/`): walking the scene, a table of its stations linking the feature page sections that include their code, the scene file's step clock and exit, and the HTML / CSS station in full from new regions in `textShowcaseHtmlLabels.ts` and its stylesheet. The Text and Decals pages, and the UI kit's world guide, link it.
- The Hub's Text page: a Performance section with the text bench's figures on one machine (Windows Chrome 157, AMD RDNA 3, WebGPU and WebGL2): a desktop GPU 35 to 65 times below the Apple GPU's figures, WebGPU's render submit growing with the texts in view, HTML anchors about 4 times the MSDF labels' main thread. The effects, drawing and labels tables name their machine and add RDNA 3's figures. The Decals page's baked decals table has the M2's and RDNA 3's columns.
- The handbook: "At a glance" at the head of `text-fonts.md`'s Performance tables (every bench suite on RDNA 3 in one table, linking the detailed ones), RDNA 3's column in `decals.md`'s baked decals, and `docs/techniques/README.md`'s "Which text for my game": a row per need (world signs, labels, nameplates, screen text pools, effects, text decals and the bake, the UI kit's HTML, `drawDebugText`) with its API, its cost and its docs.
- Issues: `docs/issues/i135_text-webgpu-render-submit-grows-with-texts-in-view.md` (on WebGPU the render submit grows to 2.94 ms with 10,000 static texts in view, while the GPU frame stays at 0.22 ms), `i165_device-capabilities-test-flaky-cache-read.md` (an engine test failing about one full `yarn test` run in four) and `i195_hub-api-unresolved-links-terrain-and-physics.md` (14 `{@link}`s in the terrain toolkit and the physics types the Hub's API pages show as code, and `TerrainQualityLevel` naming an internal constant).

**Changed**

- The readme: the debug drawer's Decals tab and the placed decals' edit windows, a Technical highlights row for text, the text showcase among the examples, and "Text typed by players" (p395) on the Roadmap. The root `CLAUDE.md`'s `verify:scenes` line names the page shots, and its text bench line the RDNA 3 run; `devTools/verify/CLAUDE.md` describes the page shot. The Hub's examples intro no longer says every example scene is in `src/app/examples/`.
- `devTools/verify/baselines/bundle.json` recorded for the branch: `textShowcase.js` 12.8 → 14.1 kB gzip (the walk), and the HTML / CSS station's own chunk (2.5 kB) and stylesheet (0.4 kB). The first download is unchanged (427.4 kB gzip, every budget within).
- p399 is marked done (`_DONE_p399_text-showcase-scene-and-hub.md`). The epic, p390, stays open until p395 is done or dropped.

## 2026-12-01 — p396-decals (p396 Phases 1-6, p397 Phases 1-6, p398 Phases 1-6)

Decals become an engine feature (p396). `decals()`, on a new entry `aekasha/decals`, draws decals on any mesh and any material, three ways. Pools stamp short-lived decals by the hundred (bullet holes, footprints, scorch marks): a spawn takes a place in one batched draw and allocates nothing, a full pool reuses its oldest decal, and a decal can fade out at the end of its lifetime. Placed decals are entities: a decal put on a wall, a crate or a moving box, from code or from a scene JSON's `decals`, stays on its target, is rebuilt when the target moves or changes, and can be changed later. Material decals belong to a material: a `*.material.json`'s `decals` puts up to eight atlas cells in its meshes' UV space, over its colour, normal, roughness and emissive, so every mesh drawn with it carries them, and a material without decals builds the same shader as before. What a decal sticks to (a mesh's triangles, a terrain block's grid) and what it draws (an atlas cell, or a font's text) are registries, so a new surface or source plugs in. The terrain toolkit's decal pools moved into the feature, and their old names keep working, deprecated. The feature adds 0.9 kB to an app's first download; the rest loads with the first decal. A new handbook page, `docs/techniques/decals.md`, and a Hub Decals page explain all three.

Text decals (p397) paint a font's text onto a surface with any of the three: FRAGILE on a crate, a number round a barrel, a serial number stamped on every crate of a material. The text comes from the font's distance field atlas, so it stays sharp up close, and so do its effects: an outline, worn paint eaten from the edges in by a seeded noise, a raised paint edge lit by a normal computed from the field, stencil gaps and a glow, with no normal map. On a flat surface a text decal is a quad per glyph; on a curved one (a barrel, a rock) it's the surface's own patch, and the shader finds the glyphs under each pixel through a small grid written when it's placed. A scene JSON's text decals bring their fonts and their characters along. Their code loads with the first text decal: nothing is added to the first download.

Decals are edited in the debugger, and a material's decals bake into textures (p398). The material editor has a Decals tab: a material's decals added, removed, reordered and changed on its preview stage, live, placed by a click on the shape or on its UV layout, with undo and the scene save, on a shape of your choice (a ball, a rounded box, a plane or a cylinder). A placed decal has an edit window (its target, placement, source and look, "Snap to target", "Select in scene"), and a Decals tab lists the pools and the placed decals. The bake renders a material's decals into textures in its mesh's UV space, which a single `BAKED` decal then draws: one texture fetch per output, however many decals. Eight decals on a crate filling the view add 7.65 ms of GPU time live and 0.94 ms baked (WebGPU, Apple M2). The editor bakes, compares the bake with the live decals and exports the textures and the material in dev; `bakeMaterialDecalsAsync` bakes from code.

### Engine 6.33.0 (Sunset)

**Added**

- The `decals()` feature on a new entry, `aekasha/decals`, id `decals`, requiring `merging()`; the template lists it after `merging()` and before `terrain()`. Its install adds 0.9 kB gzip to the first download (its state, the scene hooks, the material layer's registration and the text decals' loader); the pools, spawns, placed decals, the material layer and three's `DecalGeometry` are lazy chunks (10.6 kB gzip in all).
  - Pools: `createDecalPool({ id, material, atlas, maxDecals, maxPatchVertices, lift, fifoFade, renderOrder, receiveShadow, transparentOrder, randomStream, world })` returns a `DecalPool` (`getDecalCount`, `isDisposed`, `dispose`, and its settings, read-only); it throws naming the feature when `decals()` isn't installed. A pool is one `BATCHED` merge group of any material: 192 decals draw as 2 render objects. A spawn writes its patch into its place's own arrays and allocates nothing; a full pool reuses its oldest decal, its oldest `fifoFade` decals fading towards it, and its random draws come from the stream it names (`decals` by default). A pool ends with its scene.
  - Spawns: `spawnDecal(pool, { target, position, normal, source, size, rotation, depth, color, opacity, lifetimeSec, fadeSec })` stamps a decal on an entity's surface (the surface clipped to the decal's box) and returns its entity, or `null` when it misses, taking no place (a full pool's oldest decal stays drawn). It's synchronous and throws for a target whose surface's code isn't loaded yet; `spawnDecalAsync` loads it first (a mesh's `DecalGeometry`, the first time). `spawnDecalPatch(pool, opts)` draws a patch the caller writes (`SpawnDecalPatchOpts`), and `resolveDecalSource(pool, source)` resolves a source to its look. The types `CreateDecalPoolOpts`, `DecalPool`, `DecalSpawnLife` and `SpawnDecalOpts`.
  - Surfaces: `registerDecalSurfaceProvider({ id, matches, isLoaded, loadAsync, writePatch })` and `unregisterDecalSurfaceProvider(id)`: what a decal on an entity conforms to, asked newest first; registering an id again keeps the first. The engine's own is any mesh's triangles (three's `DecalGeometry`, loaded with the first decal on a mesh). `createDecalPatchArrays`, `getDecalFrame` and `getDecalPatchMaxIndices` for a provider's patch; the types `DecalSurfaceProvider`, `DecalSurfaceSpec`, `DecalPatchTarget`, `DecalFrame`, `DecalPatchArrays` and `DecalPatchCounts`.
  - Sources: `registerDecalSource({ kind, resolve })`: what a decal draws, resolved to a UV rect in its material's texture and a default size. `ATLAS` (a cell of a `DECAL` atlas, or a list to draw one from) is built in; a new kind adds its source type to the `DecalSourceMap` interface. The types `DecalSource`, `AtlasDecalSource`, `DecalSourceKind`, `DecalSourceLook`, `DecalSourceContext` and `DecalSourceMap`.
  - Placed decals: `createDecalEntityAsync(props, opts)` puts an editable decal on a target entity: `position`, `normal`, `up` and `rotation` in the target's space (or the world's, `space: 'WORLD'`), `source`, `size` in metres, `depth`, `color`, `opacity`, and a `pool` or a `material` (the scene's pool for it, 1,024 places); `opts` takes `appId`, `disabled`, `userData`, `debugData` and `world`. It returns the decal's entity, or `null` when it misses. The decal holds its pool's place (no spawn reuses it, no lifetime ends it), keeps its look (a list's cell is drawn once) and follows its target: when the target moves, or its geometry or LOD level changes, its patch is rebuilt in `APP_RENDER_SYNC`, at most 8 a frame; a rebuild that misses hides the decal until one hits again, and deleting the target deletes the decal. A target moved by writing its Object3D directly isn't seen: `updateDecalEntity(entityId, changes)` changes the target, placement, source, size or depth (a rebuild) or the colour and opacity (at once). The types `CreateDecalEntityProps`, `CreateDecalEntityOpts`, `UpdateDecalEntityProps`, `DecalSpace`, `DecalData` and `DecalVector`. A new core component, `DECAL` (read it; don't add it), and `APP_RENDER_SYNC_ORDER.DECAL_SYNC` (−0.55).
  - Placed decals in a scene JSON: a scene's `decals` lists them (`id`, a `target` app id, the placement in the target's space, `source`, a required `material`, `entityOpts`), placed by the load right after its JSON meshes; a scene's save entry merges its `decals` by id. A decal whose target isn't there, whose id is taken or that misses is logged, naming the scene, and skipped. Their code is a chunk of its own, downloaded only with a scene that has JSON decals. On `aekasha/schemas`: `DecalEntitySchema`, `DecalEntityDef`, `AtlasDecalSourceSchema` and `decalsSchemaPart`. `SceneData.decals`.
  - Material decals: a material's `decals` (in a `*.material.json`, a scene's inline materials and a mesh's), up to 8, each an `ATLAS` cell placed in a UV set (`uv`: `set` 0-3, `center`, `size`, `rotation`), with `opacity`, `color`, `normalStrength`, `roughness` and `emissive`. A decal covers the material's colour; its normal (not on `BASIC`); its roughness, and its metalness towards 0, on standard and physical materials; and its emissive when the material has one or the decal sets one. They work on every mesh type's node material, over a TSL `setup` material's graph, and in its variants; not on terrain or merge materials. Each decal is its own block of the shader, its placement and values uniforms (`userData.uniforms.decal<i>_<name>`), so changing them rebuilds nothing. A material without decals builds the same shader as before, byte for byte. Their atlas textures load with the material. A decal samples its atlas on every pixel of its material's meshes; the handbook says what that costs. The types `MaterialDecal`, `MaterialDecalSource`, `MaterialAtlasDecalSource` and `MaterialDecalPlacement`; on `aekasha/schemas`, `MaterialDecalSchema` and `MaterialDecalDef`.
  - Text decals (p397): a `TEXT` source, `{ kind: 'TEXT', text, font, align, fit, fontSize, lineHeight, letterSpacing, color, outline, wear, paint, stencil, emissive, blend }`, for a pool's decal, a placed decal or a material decal, when `text()` is installed before `decals()` (the template's order). The text is laid out by the font's layout in the decal's box (`fit` `CONTAIN`, `WIDTH` or `NONE` at `fontSize`, metres per em, 0.1, which also sizes a decal without `size`) and drawn from the font's MTSDF atlas in a lit material of its own, `BLEND` or `CUTOUT`. On a flat surface (one plane under the whole box) it's a quad per glyph; on a curved one, the surface's patch with a glyph grid over the box (up to 4 glyphs a cell; more are dropped, warned), which a rebuild on a moving target writes unchanged. Its effects come from the distance field: `outline` (`width` em, at most the font's reach, `color`), `wear` (`amount`, `scale`, `edge`, `seed`: a seeded noise eats the paint from the edges in), `paint` (`thickness`, the slope of a 0.04 em bevel lit by a normal computed per pixel; `roughness`, `metalness`), `stencil` (`width`, `spacing`, `offset`: unpainted bars) and `emissive` (`intensity`, `color`); wear and stencil cut the outline and the bevel too. A placed text decal needs no `material` or `pool`: it goes into its scene's pool for its font, blend and effects (`textDecals:<font>:<blend>[:<effects>]`, 1,024 places). `createTextDecalPool({ id, font, blend, effects, … })` makes a pool of them for `spawnDecal` (`CreateTextDecalPoolOpts`); a source of another font or blend, or using an effect the pool isn't built with, throws naming both, and `updateDecalEntity` can't add an effect to a placed decal (place it again). In a material, a `TEXT` source (`MaterialTextDecalSource`: no `blend`, `fontSize` in UV units per em) is laid out in the decal's UV rect and always found through a glyph grid, sampling only inside its rect; its `paint.roughness` and `emissive` replace the decal's own `roughness` and `emissive`, which are refused, and its fonts load with the material (without `text()`, or with a font that didn't load, the decal is left out, warned). Measured with 64 text decals on a wall (AMD RDNA 3): +0.14 ms of GPU time on WebGPU with quads, +0.21 with the grid; WebGL2 costs about 0.04 ms a decal on both paths, an open issue (`i145`). The code is lazy (the decals group's lazy chunks 10.6 → 23.2 kB gzip, and three small chunks split out of the text renderer's, which the text decals share); the first download gains its loader alone (the decals group 0.8 → 0.9 kB). The types `TextDecalSource`, `TextDecalOutline`, `TextDecalWear`, `TextDecalPaint`, `TextDecalStencil`, `TextDecalEmissive`, `TextDecalFit`, `TextDecalBlend` and `TextDecalEffect`, with `TEXT_DECAL_FITS`, `TEXT_DECAL_BLENDS` and `TEXT_DECAL_EFFECTS`.
  - A decal source kind's optional parts (p397): `isLoaded` and `loadAsync` (its code loaded on first use: awaited by `spawnDecalAsync`, `createDecalEntityAsync` and a scene's load; `spawnDecal` and `resolveDecalSource` throw before it), `getPool` (the pool of a placed decal that names neither `pool` nor `material`) and `shapePatch` (reshapes the surface's patch on every rebuild, or misses). `createDecalPool`'s `attributes` (extra per-vertex floats, 1-4 each) and `DecalPatchTarget.index` (the decal's place).
- Material layers on `aekasha`: `registerMaterialLayer({ key, apply, dependencies, loadAsync })` (also `FeatureContext.registerMaterialLayer`; the types `MaterialLayer`, `MaterialLayerContext` and `MaterialLayerProps`) gives a feature a key of the material JSON. `createMaterial` applies the layer after the TSL graph, before the first compile; `ensureMaterialDependencies` and a scene's asset load await its `loadAsync`, then load the textures its `dependencies` name. A material without the key is built as before. The material decals are the first layer.
- `FeatureSchemaPart.material`: a feature's fields of a material JSON, added to both branches of the material schema; `createMaterialAssetSchema(parts)` and `FeatureSchemaKey` on `aekasha/schemas`.
- `getTerrainBlockOfEntity(entityId)` on `aekasha/terrain`: the terrain block whose mesh an entity is.
- The decal bake (p398) on `aekasha/decals`: `bakeMaterialDecalsAsync({ id, decals, geometry, type, uvSet, size, matrixWorld, isPersistent })` renders up to 8 material decals (no `BAKED` one) into textures in the geometry's UV set `uvSet` (0-3, one without overlapping islands), at `size` (1024² by default), for the outputs the material `type`'s sockets read: `<id>.albedo`, `<id>.normalRough` and `<id>.emissive`. It resolves `{ bake, decal }` (`BakedMaterialDecals`, its options `BakeMaterialDecalsOpts`): the kernel's `BakedTexture` (`rebake()`, `dispose()`) and the `BAKED` decal that draws it. A build that doesn't call it doesn't hold its code; one that does loads its graph with the first bake.
- The `BAKED` source of a material decal (`MaterialBakedDecalSource`): `{ kind: 'BAKED', albedo, normalRough, emissive, emissiveScale }`, texture ids, placed over the UV square of its set. The textures are premultiplied by the decals' coverage (the albedo sRGB with the coverage in A; `normalRough` the tangent normal's XY, roughness and metalness; the emissive × `emissiveScale`), so a filtered or mipmapped sample at a decal's edge stays right. Its `opacity`, `color` and `normalStrength` are uniforms as any decal's; its own `roughness` and `emissive` are refused. A scene's asset load and the texture closure load its textures; an id that isn't registered leaves the decal out, warned. A material's `decalsSource` keeps the decals a bake was made from (never built; a production build's data drops it), so they can be baked again. `MatProps.decalsSource`.
- `BakeMesh.uvSet` (p398): `bakeTexture`'s mesh bake in UV set 0-3, not only `uv`.
- The debugger edits decals (p398):
  - The material editor's **Decals tab**, for a material the decal layer takes: its decals listed, added (an atlas cell or a text), removed, duplicated and reordered; an active decal placed by a click on the preview shape (its UV), on the tab's UV layout panel (the shape's islands and every decal of the set as its rect) or by fields, Shift + drag scaling it and Alt + drag turning it; an atlas decal's atlas and cell, with the cells' thumbnails; a text decal's text, font (the scene's first, the ones without an output marked), align, fit, sizes, colours and effects, and a note naming the characters its font lacks. Edits are live on the preview's copy when they're uniforms or a text decal's row and grid (the text, the sizes, the effects' values), else the copy is made again; undo per field, and the scene save writes the material's whole `decals` list into its entry.
  - Its **Bake folder**: a mesh (the preview shape or a scene mesh drawn with the material), a UV set (overlaps checked on the CPU, the set without them offered), a size; "Bake decals", "Show the bake" against the live decals; the export in dev, into the material or a new `<id>Baked` beside it: PNGs padded 8 texels and their `*.texture.json`s in `textures/` beside the material (or a folder given), and the material's `decals` replaced by the `BAKED` decal with the old list as `decalsSource`, in one dev file commit (an earlier export's files refused without Overwrite). "Edit the source decals" on a baked material.
  - The material editor's **preview shapes** (a Settings tab setting per material): ball, rounded box, plane and cylinder, each with a `uv` and a `uv1` without overlapping islands; and its **layer tabs**, which let a feature add a tab for its key of the material JSON (the Decals tab is the first; the editor imports no feature code).
  - A placed decal's **edit window**: its target (any entity with a fixed app id and a mesh), position, normal and up in the target's space, rotation, size, depth, the source (atlas or text, and the switch between them), material, colour, opacity and visibility; "Snap to target" (the nearest point on the target's meshes and its normal) and "Select in scene" (the debug camera in front of it). An edit changes the decal in place, or places it again under its app id (another material, source kind or text pool); undo per gesture; a scene JSON decal's edits are kept (`AEK_debugDecals`) and saved into the scene's entry, a code decal's live only. The profiler's entity window opens it.
  - The drawer's **Decals tab** (`decalsControls`, after the text tab): the placed and spawned decals and the live pools, searchable; a placed decal's row shows what it draws on what, a miss, its visibility toggle, and opens its window; a pool's its fill, material and the FIFO's evictions a second.

**Changed**

- A plain mesh material type (`BASIC`, `LAMBERT`, `PHONG`, `STANDARD`, `PHYSICAL`, `TOON`, `MATCAP`, `NORMAL`) with a material layer's key (`decals`) is built as its node class, the class three's renderer converts it to anyway, keeping `userData.type`; another type with the key is warned and built without the layer. A material without a layer's key is built as before.
- A scene JSON decal's `up`, `size`, `depth` and `material` take `null`, their default (p398), so a save entry, merged over the file's decal field by field, can set one back; an `ATLAS` decal still needs a material and a `TEXT` decal refuses one.
- Queued texture bakes run while an editor view shows (p398): they waited until the runtime view came back.
- The material editor's load runs a material's layers' load and loads its dependencies (p398): a decal material's copy was built without the layer's code, its atlas textures or its fonts.

### Toolkit 3.10.0 (Gibbous)

**Added**

- `registerTerrainDecalSurface()` on `aekasha/toolkit/terrain`: `aekasha/decals`' surface for terrain blocks, so a decal on a block conforms to its grid as before. Call it in the scene code before its first decal on a block (again is a no-op); from an app's install it would bring the terrain block code into the first download.

**Deprecated**

- `createDecalPool`, `spawnDecal` and `spawnMeshDecalAsync` on `aekasha/toolkit/terrain`, and their types `CreateDecalPoolOpts`, `DecalPool`, `SpawnDecalOpts` and `SpawnMeshDecalOpts`: wrappers over `aekasha/decals`' `createDecalPool`, `spawnDecal` (`target: block.meshEntityId`, `source: { kind: 'ATLAS', cell }`) and `spawnDecalAsync`. Removed in toolkit 4.0.0.

**Changed**

- The runtime decals (the pools, the block and mesh patches) moved into `aekasha/decals`. `spawnRibbonDecal` and `createDecalTrail` stay here, drawn in its pools, with the same options (`SpawnRibbonDecalOpts` is a type of its own now). The deprecated `createDecalPool` needs `decals()` installed (it throws naming it), and the deprecated `spawnDecal` returns `null` for a block from a scene that was left instead of throwing. On the terrain decals bench the CPU frame stayed within noise on WebGPU and WebGL2.

### App 1.40.0 (Preschooler)

**Added**

- `textShowcase`'s Decals station: eight decals from the scene JSON on a concrete wall, a crate and a barrel (a leak, formwork marks, cracks and stains: upright on the crate's front and side through `up`, one from a list on its top, one wrapped round the barrel) and one placed by code on a box turning on the physics step. Beside it, material decals: a crate with a stain and a turned crack on every face, a panel with decals from two atlases over its glow, and a `BASIC` sign made in code. A close view, `materialDecals` (the scene's tab and `?textShowcaseStation=materialDecals`).
- `textShowcase`'s text decals (p397): FRAGILE on the Decals station's crate and BAY 07 on its wall (flat), UN 1203 round its barrel and KM 116 on a generated rock placed by code (curved, through the glyph grid); a panel right of the material decals with DANGER five times, plain, worn, raised, stencilled and glowing, each captioned; a material, `textShowcaseDecalSerial`, on three crates (a worn lot number and a raised, stencilled THIS SIDE UP on every face); and STAFF ONLY over the code's sign's decals. The close views `textDecals`, `curvedTextDecals`, `textDecalEffects`, `textDecalEffectsNight` (the sky's hour at 22, where the glowing one glows) and `materialTextDecals`, on the scene's tab and `?textShowcaseStation=`. The measurement station's `decals` case (`?textMeasure=decals`, `textMeasureDecalSurface=flat|ripple`: text decals on a flat or a rippled wall).
- `textShowcase`'s baked decals (p398): behind the material decals' panel, two crates on a code-made crate geometry with a `uv1` (its faces in a 3 × 2 grid): `textShowcaseDecalCrate8`, eight live decals in `uv1` (four atlas cells, four texts, one glowing), and `textShowcaseDecalCrate8Baked`, the same decals baked by the material editor and exported as a new material, its three textures in `scenes/textShowcase/textures/`. A close view, `bakedMaterialDecals`. The measurement station's `decalBake` case (`?textMeasure=decalBake`: a cube of the crate's geometry filling the view, live, baked and plain).

**Changed**

- The app lists `decals()`. `terrainShowcase`, `terrainBlockTest` and `terrainGallery` use `aekasha/decals`' names, and the scene code that stamps on blocks calls `registerTerrainDecalSurface()`.
- `textShowcase`'s material decal crates (p398): the stamped crate, the decal panel and the serial crate's materials moved from the scene JSON into material files beside it (`textShowcaseDecalStamped`, `textShowcaseDecalPanel`, `textShowcaseDecalSerial`), so the material editor lists them; the scene draws the same.

### Project

**Added**

- The gather reads a scene's `decals` (`devTools/gather/sceneDecals.ts`: their materials appended to the scene's, a source's atlas and cell checked, `debugData` dropped in production, a save entry's `decals` merged by id) and a material's `decals` (read with the engine's material schema; each atlas slot a decal samples added to the texture closure and checked as an atlas cell input is, failing on decals on a type that takes none). The streaming cut moves a material's decal textures with it, and the feature manifest names `decals` for a scene with JSON decals or a material with decals. The JSON schemas in `.schemas/` have both.
- The handbook's `docs/techniques/decals.md`: the three kinds, `DECAL` atlases and your own cells, the decal material, pools, placed and material decals, surfaces and sources, the render order bands and the pitfalls (a `CUTOUT` hairline cell vanishes; a cell's albedo replaces its surface's). `terrain-decals.md` keeps decal sets, decals on a block's grid, ribbons and trails, and `structure-materials.md` says which decals a structure material takes.
- The Hub's Decals feature page (World): pools, placed decals, decals in a scene JSON, material decals, surfaces and sources, with snippets from the showcase. The Terrain, Toolkit, Mesh merging, Rendering and Scenes and assets pages point at it, the Documentation page's entry table lists `aekasha/decals`, the Architecture page the feature, and the ECS page's feature contract `registerMaterialLayer`.
- The scene runner's `decals` and `materialDecals` views of `textShowcase`.
- The gather reads text decals (p397): a scene JSON `TEXT` decal's font, and the fonts of the scene's materials' text decals, are appended to the scene's `fonts` (so the manifest names `text`), and `collectFromScenes` collects their characters; a `TEXT` source adds no texture to the closure and takes no `material`. The JSON schemas in `.schemas/` have the `TEXT` sources.
- The text bench's `decals` suite (`npx tsx devTools/bench/textMeasure.ts --suites decals`, `--decal-count`): text decals on a flat and a rippled wall on WebGPU and WebGL2.
- The scene runner's `textDecals`, `curvedTextDecals`, `textDecalEffects`, `textDecalEffectsNight` and `materialTextDecals` views of `textShowcase`.
- An issue, `docs/issues/i145_text-decals-webgl2-gpu-cost.md`: a text decal costs about 18× more GPU time on WebGL2 than on WebGPU.
- Text decals in the handbook's `docs/techniques/decals.md` (what they are, the effects, the parameters, the costs, the variations and the pitfalls) and on the Hub's Decals page (a Text decals section with the showcase's code), which the Text page points at.
- The gather's character collection applies the scene's save entries (p398): a text decal's text changed in the material editor and saved has its characters collected (`listSceneMaterialTextDecals`, with `mergeMaterialProps` and `mergeGeoOrMat` moved into `saveEntries.ts`). A `BAKED` decal's textures join the texture closure (an unknown id fails the gather), and a production gather drops a material's `decalsSource`. The JSON schemas in `.schemas/` have the `BAKED` source, `decalsSource` and the `null` fields.
- The text bench's `decalBake` suite (`npx tsx devTools/bench/textMeasure.ts --suites decalBake`, p398): the crate's eight decals live against baked against a plain material, on WebGPU and WebGL2. On an Apple M2: +7.65 ms live and +0.94 ms baked on WebGPU, +9.46 and +1.42 ms on WebGL2.
- The scene runner's `bakedMaterialDecals` view of `textShowcase` (p398).
- An issue, `docs/issues/i185_export-baked-texture-404-probes.md` (p398): `exportBakedTexture` probes each file with a read, which logs a 404 for every new one.
- Decal editing and the bake in the docs (p398): the handbook's `docs/techniques/decals.md` (baking material decals: when, the workflow, the JSON, rebaking, baked against live, the API, the measured costs; editing decals in the debugger; their pitfalls), the Hub's Decals page (Baking material decals, Editing decals in the debugger) and the Debug suite page (the material editor's shapes, layer tabs and Decals tab; saving decals, texts and fogs).

**Changed**

- `sbp.config.ts`: the first download's budget 425 → 427 KiB and `assets/index.js`' 420 → 422 KiB, for the feature's install and the material layer's seam; then 427 → 428 and 422 → 424 KiB for the text decals' loader and the chunks the projected and material text decals share (p397), and the `app` group's 29 → 30 KiB for `textShowcase`'s text decals.
- The docs: a new `src/_engine/features/decals/CLAUDE.md` (projected decals, surfaces and sources, placed decals, the material decal layer), the root `CLAUDE.md`, the terrain feature's and toolkit's, the gather's, init's and text's `CLAUDE.md` files, and the readme. The feature counts are nineteen, with `decals()` in their lists. p396 is marked done (`_DONE_p396_engine-decals-feature.md`). p397: a Text decals section in `features/decals/CLAUDE.md` (and its material decal layer's `TEXT` source), `features/text/CLAUDE.md`'s pointers, the root `CLAUDE.md`, `devTools/gather/CLAUDE.md`, `text-fonts.md`, the techniques index and the readme; p397 is marked done (`_DONE_p397_text-decals.md`). p398: `features/decals/CLAUDE.md`'s The decal bake and Decal debugging sections (and its `BAKED` source), `debug/editors/CLAUDE.md` (layer tabs, preview shapes, the layer preview), `kernel/render/CLAUDE.md` (`BakeMesh.uvSet`, the queue in editor views), the root `CLAUDE.md`, the techniques index and the readme; p398 is marked done (`_DONE_p398_decal-editing-and-bake.md`).
- `devTools/verify/baselines/` recorded for the branch (the API, bundle and docs baselines).

## 2026-11-30 — p390-text (p391 Phases 1-6, p392 Phases 1-7, p393 Phases 1-6, p394 Phases 1-5)

Fonts (p391), the first part of text in the 3D world: a font is now an asset. A `*.font.json` next to a TTF, OTF or WOFF names the characters an app needs, as presets (`ASCII`, `LATIN_1`, `GREEK`, …), extra characters, or the texts scenes write, and `yarn assets` encodes exactly those into a lossless distance-field atlas and a small layout file with the metrics and the kerning. The default atlas type, MTSDF, keeps letters sharp at any size and leaves room for outlines, glow and shadows. `yarn importFont` starts a font in one command: it refuses a font the encoder can't read before it writes anything, copies the font, writes its JSON and licence note, shows what the font covers and encodes it. The toolkit ships three fonts from IBM Plex. At runtime a new `text()` feature loads a scene's fonts with its other assets.

Texts in the 3D world (p392): `createText` draws a string in a loaded font as signs, labels, nameplates and counters, sized in metres or in screen pixels, lying in its own plane or facing the camera, wrapped, aligned and anchored, placed in the world or following an entity, from code or from a scene JSON's `texts`. Its setters change it in place, and only a changed string is laid out again. Texts are drawn as instanced glyph quads in a few batches, sharp from 4 px to filling the screen and at grazing angles, and world texts are batched by the 32 m ground cell they stand in, so the ones behind the camera cost nothing. The renderer is a chunk of its own, downloaded with the first text. A debug tab lists, edits and saves texts and shows a font's atlas. A new handbook page, `docs/techniques/text-fonts.md`, has the measured cost of an atlas per charset and size, and of drawing texts on WebGPU and WebGL2.

Text effects (p393): a text can wear an outline, a soft edge, a glow, a drop shadow, a colour pulse and a top-to-bottom gradient, each drawn from the font's distance field and built into the texts' shader only for the texts that use it, so a text without effects costs what it did. Texts with the same effects share a draw whatever their values, and changing a value writes a few floats. Texts fade in when they're made and out when they're removed, at once under reduced motion. On 10,000 texts all six effects together cost about 1.7 ms of GPU time on WebGPU and 2.7 ms on WebGL2, the drop shadow half of it; the handbook has each effect's figure. A fourth toolkit font, `plexSansDisplay`, has twice the distance range, for glows and soft shadows twice as wide.

Labels, screen text and debug text (p394): `createLabel` puts a label over a thing in the world in a few lines: it follows an entity or any Object3D, stays a fixed size on screen, sits on a rounded plate, fades with distance, hides behind walls or draws over them, and can point at its target with a leader line. Any text can have the plate and the distance fade. A screen text pool shows damage numbers, pickups and other text that appears and disappears many times a second: a spawn writes one slot and allocates nothing, and its rise, drift, scale and fade out run on the GPU. Debug code draws text with one call a frame, `drawDebugText`, which a production build doesn't contain, and three debugger overlays use it: entity names, the physics bodies' names and states, and the spatial cells' counts. The Hub's Text page has a guide to choosing MSDF labels or the UI kit's HTML world anchors, with measured figures: at 1,000 moving labels the MSDF ones took 0.5 to 1.6 ms less of the page's main thread per frame than HTML anchors (WebGL2, WebGPU), and 2.7 to 4.4 ms more GPU time (WebGPU, WebGL2). Snapshots now draw text and thick lines sized in screen pixels as the canvas shows them, at any snapshot size.

### Engine 6.32.0 (Sunset)

**Added**

- The `text()` feature on a new entry, `aekasha/text`, id `text`. It loads fonts, makes texts and draws them.
  - `createText(props)` makes a text: a string in a loaded font, sized in metres or CSS pixels (`size`, `sizing` `WORLD` or `SCREEN`), lying in its plane or facing the camera (`orientation` `PLANE`, `BILLBOARD` or `BILLBOARD_Y`), with `color`, `opacity`, `align`, `anchor` (twelve box points, the first line's baseline among them), `maxWidth`, `lineHeight`, `letterSpacing`, `depthTest`, `renderOrder`, `blend`, `visible`, a transform (`position`, `rotation` or `quaternion`, `scale`) and `attach` (world space, an entity's Object3D or any Object3D). It throws naming the feature when `text()` isn't installed, and naming the font and the fixes when the font isn't loaded. `getText(id)` finds a live one.
  - The handle, `TextObject`: a setter per option, each writing in place and marking only what changed, so a text is laid out once a frame however many setters ran, and a colour or a move never relays it out. A scene switch disposes every text that isn't `persistent`. A text that stays keeps its font: the font's atlas becomes the next scene's too, and goes with the scene its last text was in. The batches a scene switch empties are kept until the load has settled, so the next scene's texts in the same font and look reuse them instead of building their material again.
  - The layout: lines break at `\n`, and past `maxWidth` at the last space or after a hyphen (a word longer than the line breaks between glyphs); kerning, letter spacing, per-line alignment and the anchor; surrogate pairs are one character, and a character the font lacks draws its fallback glyph with one warning per character in the debug env. It allocates nothing once its buffer has grown.
  - The renderer: the texts of one font and look (orientation, sizing, blend, depth test, render order) share one table and material and are drawn as instanced draws, a quad per glyph, filled from the font's distance field atlas with a one-pixel edge at any size, and a wider one where a grazing angle squeezes the glyphs, so a text lying on the ground doesn't alias. A text's place and colour are one row of its batch's table, so a move or a colour change writes 16 floats and never touches its glyphs, and a text attached to an entity or an Object3D follows its pose of the frame. `BILLBOARD` faces the camera, `BILLBOARD_Y` turns about the world's up, `SCREEN` keeps its size in CSS pixels at any distance (on perspective and orthographic cameras). `blend: 'AUTO'` blends (premultiplied); `ALPHA_TO_COVERAGE` writes depth and needs no sorting but draws a dark rim over bright backgrounds; a plane text's back shows nothing. Texts are laid out and written once a frame after the final poses, also while the app loop is paused, and allocate nothing once their buffers have grown. A text attached to an entity that's deleted is hidden, with one warning in the debug env. World texts in metres are batched by the 32 m cell of the ground (x and z) they stand in, each cell's draw culled by its texts' bounding sphere, so 10,000 texts behind the camera cost about nothing on the GPU (3.3 ms on WebGPU when drawn whole); texts attached to an entity or an Object3D and `SCREEN` texts have one batch per look, drawn wherever they are, with a table of its own, so a moving one doesn't re-upload the static texts' table (0.9 ms of GPU time on WebGL2 with 10,000 static texts). The renderer is its own chunk (about 10 kB gzip with the effects), downloaded with the first text or with a scene that lists `fonts`, so the feature adds about 2 kB to an app's first download; `preloadTextRendererAsync()` loads it ahead for texts made from code.
  - Texts in a scene JSON: a scene's `texts` lists text entities (`id`, `font` and `createTextEntity`'s props, a JSON colour, `maxWidth` and `lineHeight` null for none and the font's, and `entityOpts` with `parent`, the app id of an entity the text moves with), made by the scene load after its JSON lights and meshes. The gather adds their fonts to the scene's `fonts`, and a scene's own save entry merges its `texts` by id. A text that can't be made (its font didn't load, its id is taken, its parent isn't there) is logged and skipped. Their code is a small chunk of its own, downloaded only with a scene that has JSON texts. On `aekasha/schemas`: `TextEntitySchema` and `TextEntityDef`.
  - Debugging (debug env): a Text tab with the texts (searchable; a row opens the text's edit window), the batches (each named by its look and its effects, as the edit window's Batch line), the loaded fonts (a row opens the font's atlas at 1:1, as its RGB median, one channel or RGB) and an overlay of each text's layout box. The edit window edits every option and the text's place, with undo; a scene's JSON text's edits are kept until the Æ menu saves them into the scene's save entry. The profiler's entity links open a text entity's window. A new built-in icon, `text`.
  - Texts as entities, as lines: `createTextEntity(props, opts)` makes a text whose entity's transform places it (its `OBJECT3D` an empty Object3D the text follows; the props' `position`, `rotation` and `scale` are the transform's start, the entity's `persistent` keeps both), `bindTextToEntity(text, entityId)` ties a text's life to an entity, and `getTextForEntity(entityId)` finds it. Deleting the entity disposes the text and the other way round. The scene exit leaves an entity's text to its entity. A new core component, `TEXT` (`{ textId }`).
  - Text effects: `effects` in a text's props, any of six: `outline` (`width` in em, `color`), `softness` (in em: a blur of the glyphs' edge, not of the image), `glow` (`radius` in em, `color`, `intensity`: past 1 brighter than its colour, for bloom), `shadow` (`offset` `{ x, y }` in em in the text's plane, turning with it; `softness`, `color`, `opacity`), `pulse` (towards a `color` by `mix`, every `period` seconds, at a `phase` of the cycle) and `gradient` (`top` to `bottom` over the text's box, in place of `color`). Every distance is in em, so an effect scales with the text in metres and in screen pixels. `setEffect(name, value)` merges a value into an effect: a row write, since texts with the same effects share a batch whatever their values (an effect animated to 0 stays in it); `setEffect(name, null)` takes one away, moving the text to the batch of its new set. `effects` reads them. An invalid value is warned, naming the text, and the last one kept. Not in a scene JSON's `texts`.
  - The effects' reach: the font's distance field bounds how far an effect goes past the glyphs' edge, 90 % of its half range (`0.45 × pxRange ÷ size` em: 0.075 em for a font at `pxRange` 8 and 48 px, 0.15 em at 16). An outline's width and a glow's radius are clamped to it and a softness to twice it, with one warning per text and effect in the debug env naming the `pxRange` that would reach. A shadow's offset isn't bounded: its glyph quads grow towards it.
  - How effects are drawn: each is a part of the texts' shader built only into a batch whose texts use it, its values in the text's row of the batch's table (4 texels a row without effects, up to 12 with all six), so a text without effects draws the shader it did. The pulse and the gradient are computed per vertex; the edge effects from the glyph's one atlas sample (the shadow from a second), composited shadow, glow, outline, fill. Alone, outline, softness, pulse, gradient and glow cost about nothing; on 10,000 texts filling a 1600 × 900 view (an Apple GPU) a shadow adds 0.9 ms of GPU time on WebGPU and 1.4 ms on WebGL2, all six 1.7 and 2.7 ms.
  - Fades: `fadeIn` (ms) in a text's props and `dispose({ fade })` (ms) on the handle fade the text's opacity, its effects included, with an ease-out and without moving its batch. While it fades out a text is live: the new `isFadingOut` is true, its setters work and its id stays taken, and `isDisposed` turns true at the end, when the text (and a text entity's entity) is deleted. `dispose()` during a fade removes it at once; a fade-out interrupting a fade-in starts from where it was. The durations follow the UI kit's motion factor, so under reduced motion a fade is instant. A scene exit disposes its texts at once, fading or not.
  - `setTextEffectClock(clock | null)`: the time the pulses and fades run on, in seconds (`null`, the default, is the main loop's elapsed time), so a scene can run them on its physics step and look the same on every visit, or a cutscene on its own timeline.
  - The types `TextObject`, `TextEntityProps`, `TextProps`, `TextSizing`, `TextOrientation`, `TextAlign`, `TextAnchor`, `TextBlend`, `TextAttachment`, `TextLocalTransform`, `TextEffects`, `TextEffectName`, `TextOutline`, `TextGlow`, `TextShadow`, `TextPulse` and `TextGradient`, and the value lists `TEXT_SIZINGS`, `TEXT_ORIENTATIONS`, `TEXT_ALIGNS`, `TEXT_ANCHORS`, `TEXT_BLENDS` and `TEXT_EFFECTS`.
  - `loadFontAsync(id, { isPersistent })` loads a font outside a scene's list: the layout and the atlas download together, a second call returns the loaded font, and two at once share one load. A font belongs to the scene that loaded it, and is released with it, unless `isPersistent` or a text drawing with it outlives the scene.
  - `getFont(id)`, `getFontGlyphIndex(font, codePoint)` (a code point the font lacks gives the fallback glyph) and `getFontKerningKey(first, second)` (a key for `FontData.kerning`, past the BMP too).
  - `FontData`: the layout parsed into typed arrays (advances, glyph quads in em, atlas rectangles in UV), the metrics, a code point → glyph map, the kerning in em, and the atlas. The atlas is a registered texture, `font:<id>`, linear filtered without mips, so the Assets and GPU memory tabs list it and the scene's release frees it.
  - The types `FontData`, `FontMetrics`, `FontAsset`, `FontCharsetPreset`, `FontType` and `SceneFontDef`.
  - A scene's fonts start downloading with its textures and are loaded before the scene's code runs. A font that fails to load is logged, naming the scene, and the load goes on.
  - A layout of another format, a missing fallback glyph, an atlas of the wrong size or from another encode, and a font without an output each fail its load with the fix (`yarn assets --only <id>` or `yarn gatherAppData`).
- Fonts as assets: the `*.font.json` (`fileName`, `type` `MTSDF` (the default), `MSDF` or `SDF`, `size`, `pxRange`, `charset` with `presets`, `chars`, `charsFromFiles` and `collectFromScenes`, `fallbackGlyph`, `kerning`, `atlas`), and a scene JSON's `fonts` list. A scene that lists fonts needs the feature (the boot's feature check). On `aekasha/schemas`: `FontAssetSchema`, `FONT_TYPES`, `FONT_CHARSET_PRESETS`, `FONT_DEFAULTS`, `textSchemaPart` and the font types.
- `SceneData.fonts`: the scene's fonts as the gatherer resolved them, with their layout's and atlas's URLs. `SceneData.texts`: the scene's text entities.
- A scene hook phase for features, `objectsCreated(sceneData)`, right after a load's JSON lights and meshes are made: the texts' JSON entities use it.
- Plates and distance fades on any text: `plate` (a rounded rectangle behind the text: `padding` and `radius` in em, `color`, `opacity`; the text's anchor moves to the plate's box) and `distanceFade` (`near` to `far` metres from the camera) in a text's props, `setPlate` and `setDistanceFade` on the handle (`null` takes one away). Each is a part of the texts' shader like an effect: zero cost when off, a value is a row write. The types `TextPlate` and `TextDistanceFade`.
- Labels: `createLabel(props)` returns a text with a label's defaults (`SCREEN` 14 px, `BILLBOARD`, `BOTTOM_CENTER`, a plate) over a `target` (an entity id or any Object3D) at a world-space `offset`, or at a `position`; `occlusion` `'DEPTH'` (hidden by what's in front) or `'NONE'` (drawn over it), `fade` for the distance fade, `leader` for a line to the target. A label follows its target's position only, so its offset stays above a tumbling body, and it doesn't live with its target: when the entity goes, the label hides. `createLabelEntity(props, opts)` is a text entity with a label's defaults, its own Object3D the point it labels. The types `LabelProps`, `LabelEntityProps`, `LabelOptions`, `LabelOcclusion` and `LABEL_OCCLUSIONS`.
- `follow: 'TRANSFORM' | 'POSITION'` on a text's `ENTITY` and `OBJECT3D` attachments (`TextFollow`): `POSITION` takes the target's world position only, not its rotation and scale.
- Leader lines: `setLabelLeader(label, on)`, `hasLabelLeader` and `setLabelLeaderStyle` (`LabelLeaderStyle`: colour, opacity, width in CSS pixels, depth test). Every leader is one `FAT` line of `lines()`, refilled only when an end moved; a leader isn't drawn while its label is hidden or faded past half. Without `lines()` the leaders are off, logged once.
- Screen text pools: `createTextPool(props)` (`capacity` spawns of up to `maxGlyphs` glyphs in one draw; the font, size, sizing, orientation, effects and the spawns' defaults) returns a `TextPool`: `spawn({ text, position, color, rise, drift, scale, lifetime, fadeOut })`, `spawnNumber(value, { decimals, sign, prefix, suffix, … })`, `setEffect`, `clear()`, `dispose()` and `liveCount`. A spawn takes a free slot or the oldest and allocates nothing; its motion (rising and drifting in em, scaling, fading out, eased out) runs in the vertex stage on the effects' clock, so the CPU writes once per spawn; reduced motion scales the motion, not the lifetime. Drawn over the world by default (`depthTest: false`, `renderOrder` 1). Disposed with its scene unless `persistent`. Its renderer is its own chunk (2.0 kB gzip), loaded with the first pool. The types `TextPoolProps`, `TextSpawn`, `TextNumberSpawn`, `TextSpawnOptions`, `TextSpawnScale`, `TextNumberSign` and `TEXT_NUMBER_SIGNS`.
- Debug text on `aekasha/debug`: `drawDebugText(position, text, { color, size, onTop, anchor })` draws a line of `plexMono` text on a dark plate for one frame, from any stage (`DebugTextOptions`). Immediate mode: up to 1,024 calls and 4,096 glyphs a frame, the rest dropped with one warning. Outside the debug env it returns at once, and a production build has none of its code. Without `text()` it logs once and draws nothing.
- Debug overlays drawn with it (debug env, each off by default and saved with its tab): the ECS tab's "Entity names" (each visible entity's fixed app id, name or id within a radius), the Physics API tab's "Names and states" (each body's name and its state: awake, sleeping, kinematic, fixed, disabled or its simulation tier, in its wireframe colour) and the Spatial index tab's "Show cell counts" per domain (each occupied cell's member count on its floor).
- `APP_RENDER_SYNC_ORDER.DEBUG_DRAW` (−3): the debug text's flush, last in `APP_RENDER_SYNC`. `SpatialGrid.getOccupiedCellCountsInto(out)`: each occupied cell's member count, for debug tooling.

**Changed**

- The ECS tab saves its settings under a key of its own (`AEK_debugECS`), so its clear button clears the entity names overlay's settings; `AEK_ecs` stays the storage modes' list.

**Fixed**

- Snapshots (`takeSnapshotAsync`) drew sizes given in CSS pixels at the snapshot's own pixels, so a snapshot smaller than the canvas drew `FAT` lines thicker relative to the frame, and larger ones thinner (the renderer's pixel ratio changed it too). Now `FAT` lines and `SCREEN` texts keep the share of the frame the canvas gives them, at any snapshot size, on both paths.

### Toolkit 3.9.0 (Gibbous)

**Added**

- A new asset category, `fonts/`: a folder per font with its static WOFF, its `*.font.json`, `LICENSE.txt` (from the font's name table) and `OFL.txt`, and a `CREDITS.md`. All four are `MTSDF` at 48 px:
  - `plexSans`: IBM Plex Sans Medium, ASCII, Latin-1 and typographic punctuation (200 glyphs, 6,115 kerning pairs, a 1024 × 512 atlas).
  - `plexMono`: IBM Plex Mono Regular, ASCII (95 glyphs, 512²).
  - `digitsDisplay`: IBM Plex Sans Bold, the digits and `+-.,:%` only, for damage numbers and counters (18 glyphs, 256², 41 kB).
  - `plexSansDisplay`: IBM Plex Sans Bold, ASCII, `Ææ` and typographic punctuation, at `pxRange` 16 for titles with effects: twice the others' reach, so glows and soft shadows 0.15 em wide (107 glyphs, 512², 336 kB). Its quads are 1.5 times the others' area for every text in it, effects or none (about 1.3 ms of GPU time on WebGPU at 10,000 texts), so a scene lists it only where a text needs the wider reach.

### App 1.39.0 (Preschooler)

**Added**

- `textShowcase`'s measurement station: `?textMeasure=<case>` builds, in place of the stations, a wall of 12-glyph texts filling the view (`world`, with `textMeasureCount` and `textMeasureView=behind`, and with `textMeasureEffect` (`none`, one of the six, `all` or a set joined by `+`) in `textMeasureFont` (`plexSans` or `plexSansDisplay`); `setText`; `followers`, still or moving, beside static texts), with a probe in the debug env (`window.__aekTextMeasure`: the text sync, the render submit, the CPU and GPU frame, the draws).
- `textShowcase`, the text feature's showcase scene: signposted stations for sizing (metres beside screen pixels at four distances), orientation, wrapping and alignment, texts attached to a moving cart (a nameplate and a counter rewritten every step), sharpness (a 3 m glyph, 4 and 6 px text, a line lying on the ground, a swinging text), and texts written in the scene JSON (one a child of a JSON crate); and two close views (the glyph magnified, the ground line at a grazing angle). Its debug tab flies the camera to each and tours the stations; `?textShowcaseStation=<id>` starts there, and the scene runner checks each.
- `textShowcase`'s effects stations, east of the others on a ground grown to 180 m: Effects (an outline, a softness, a pulse and a gradient each alone and all four together, a 2 m Æ with an outline and a gradient, a soft `blur`), Glow and shadow (in `plexSansDisplay`: glows on a dark wall, shadows and a dark halo on a light one, an 18 px `SCREEN` text over each; a second view from 25 m) and Fades (texts made and removed with fades on a 4 s cycle: a plain one, one with effects, a text entity and a `SCREEN` text, and a fade-in cut by a fade-out). The scene runs its pulses and fades on the physics step (`setTextEffectClock`), so the scene runner's `effects`, `glow`, `glowFar` and `fades` views are the same on every run.
- `textShowcase`'s Labels station: labels with leaders on a crate (a distance fade), the toolkit's moving platform and a physics box dropped again every 4 s, and two world labels behind a wall, depth-tested beside drawn on top. Its platform, plinth and box are the scene's first physics bodies.
- `textShowcase`'s Screen text station: a target dummy hit every half second by the scene's step (damage numbers, yellow crits, green heals, `MISS` from a second pool, the hits drawn from a seeded stream) and `+25 gold` over a chest in metres; the scene's tab has a button per kind of hit.
- The measurement station's `labels` and `anchors` cases: `textMeasureCount` moving entities, each with an MSDF label or a UI kit HTML world anchor of the same string and look, and the probe's `LATE_MAIN` time.

**Changed**

- The template lists `text()` right after `lines()`.

### Project

**Added**

- The font encoder in `yarn assets` (`devTools/assetPipeline/fonts/`). msdfgen-wasm 1.0.0 makes the colour channels, the engine's own true distance field the alpha, and fontkit 3.0.0 reads the metrics, the coverage and the GPOS kerning (pinned devDependencies). Glyphs are packed into a power-of-two atlas up to `atlas.maxSize`; the encode fails past it, naming how many glyphs fit. The outputs are a KTX2 atlas (`R8G8B8A8_UNORM`, or `R8_UNORM` for `SDF`; zstd, no mips) and a layout JSON, both locked in `assets.lock.json`. WOFF2 and variable fonts are refused, naming the formats that work. It warns when a glyph's contours overlap, when a named character is missing, and past the font budgets (a 2048² atlas, 2,000 glyphs).
- `yarn importFont <file>` (`devTools/importFont.ts`): `--id`, `--charset`, `--chars`, `--into app|toolkit|<folder>`, `--type`, `--size`, `--force` and `--no-encode`. A font goes into `src/app/fonts/<id>/` by default.
- The gather reads `*.font.json` in an id space of their own and a scene's `fonts`, failing on an unknown id. A scene's `texts` add their fonts to its `fonts`, and its save entry's `texts` merge by id. The development data has a `fonts` section, so `loadFontAsync` finds any font in development. With `collectFromScenes`, the characters scenes write go into `src/generated/fontCharsets.json` and the font's cache key. A character the encode lacks makes the font stale: the gather warns, naming the characters, the scenes and the command, and a production build fails for a shipped scene. A production build also fails on a scene font without an output.
- A build and an embed profile ship each font's atlas beside its layout (`collectUrls` keeps `__url` and `__atlasUrl`).
- `.schemas/font.schema.json`, the `aekasha/text` alias, and layout rules for `src/toolkit/fonts/<id>/` and `src/app/fonts/<id>/`.
- The handbook's `docs/techniques/text-fonts.md`: the atlas types, charsets, the collection, `yarn importFont`, choosing `size` and `pxRange` (the effects' reach, and a wider range for effects), licences and the measured atlas cost table. `asset-optimization.md` has a Fonts section.
- `npx tsx devTools/bench/textMeasure.ts`: the text feature's bench, `textShowcase`'s measurement station case by case on WebGPU and on WebGL2 on the same GPU (the Renderer tab's `forceWebGL`), each figure the median of `--repeat` pages; its suites `world`, `behind`, `setText` and `followers`, and `effects` (`--effects`, `--effect-counts`), run only when `--suites` names it: each effect's GPU cost against the fill alone in `plexSansDisplay`; `--dpr` sets the pages' device scale factor. `text-fonts.md` has its drawing and effects cost tables.
- The Hub's Text feature page (World): drawing text (sizing, orientation, layout, following an entity, texts in a scene JSON, effects (each of the six, how far they reach, changing one, what they cost, their clock), fades, how texts are drawn and what they cost, scene changes, the Text tab), with snippets from the showcase, then font assets and loading them. The Scenes and assets, Toolkit and Asset optimization pages list fonts (the Toolkit page all four), and the entry table lists `aekasha/text`.
- The Hub's Text page: Labels (plates and distance fades, leader lines, a label as an entity, the nameplate recipe, and "HTML or MSDF labels": when to pick which, with measured figures), Screen text and Debug text; the Debug suite page links Debug text, and the UI kit's game page the HTML or MSDF guide.
- The text bench's `labels` suite (`--suites labels`, `--label-counts`): MSDF labels against HTML world anchors on the same moving entities, with every page's main thread from Chrome's performance metrics (the new columns Late main, Main thread, Main vs ref, Style + layout). `text-fonts.md` has the table at 1,000 and 2,000 on both backends.
- The scene runner's `labels` and `screenText` views of `textShowcase`.

**Changed**

- The asset pipeline's cache entries can have extra outputs (a font's atlas beside its layout): the presence check, the store, its restore and the prune see each one. `ktxEncode.ts` has a raw encode (`encodeKtx2Raw`) for uncompressed formats.
- The docs: a new `src/_engine/features/text/CLAUDE.md`, the root `CLAUDE.md` (the command, the text folder, the toolkit's and the app's fonts), the asset pipeline's, the gather's and init's `CLAUDE.md` files, `hub/CLAUDE.md` and the readme. `src/_engine/features/text/CLAUDE.md` has a section per part of the texts (the API, scene texts, layout, batches, the graph, effects, disposal, debugging), each covered by the Hub's Text page. p391, p392, p393 and p394 are marked done (`_DONE_p391_font-assets-and-msdf-font-tool.md`, `_DONE_p392_text-feature-msdf-renderer.md`, `_DONE_p393_text-effects.md`, `_DONE_p394_labels-screen-text-and-debug-text.md`).
- The feature counts are eighteen in the root and init `CLAUDE.md` files and the Hub's pages, with `text()` in their lists.
- `sbp.config.ts`: the app's initial budget 420 → 425 KiB and `assets/index.js`' 416 → 420 KiB, for `text()` in the template (2.6 KiB: the font load, the texts' install and the renderer's loader) and the `textShowcase` scene's data (the `app` group 27 → 29 KiB). A budget for the `_engine/features/text` group (4 KiB), and 0 for the lazy text modules in the first download: the renderer, the handle, the API, the JSON texts' spawn, and the effects' row layout (with the renderer) and state (with the handle).
- `sbp.config.ts`: 0 budgets in the first download for the screen text pools' handle, renderer and number formatting.
- `devTools/verify/baselines/` recorded for the branch (the API, bundle and docs baselines), including p105's themed scrollbars, merged without them.
- The notes: `features/text/CLAUDE.md`'s Labels, Screen text pools and Debug text sections (covered by the Hub's Text page), `debug/CLAUDE.md`'s Debug text, the ECS, physics and spatial notes' overlays, `ui/CLAUDE.md`'s world anchors, `kernel/render/CLAUDE.md`'s CSS-pixel sizes in snapshots, and `devTools/sbp/CLAUDE.md`'s `import()` trap (Vite's preload wrapper keeps a dynamic import's whole namespace, so a module in the first download keeps every export). The readme names labels, screen text pools and debug text.
- `docs/issues/_DONE_i175_screen-text-twice-as-large-in-scene-runner-webgpu.md`: the snapshot sizing, found by the scene runner and fixed (see the Engine's Fixed).

## 2026-11-27 — p104_p105-remove-plan-references_and_themed-scrollbar (p104 Phases 1-3, p105 Phases 1-3)

Plan references out of JSDoc (p104): the engine's and the toolkit's doc comments no longer cite the plans and issues that made them (`(p607 D7)`, `i250`, `p303_….md`). The Hub's API Documentation, its search snippets, `yarn docs` and the editor's hover now read as documentation of the engine, not of its history. A reference a maintainer needs moved to a `//` comment by the code, which nothing renders and a search for the plan's number still finds. One that carried meaning was reworded as the fact it pointed at, and an issue's warning was kept in words. A lint rule keeps it so.

Themed scrollbars (p105): every scroller in the UI kit, the debugger and the Hub has one scrollbar, drawn from new theme tokens. The track is the colour of the surface it's on, with a thin line along its middle that shows its length; the thumb is a rounded bar in a control's colour, lighter under the pointer; an arrow button sits at each end. Firefox gets the thumb and track colours. The scrollbar is a documented part of the design: its tokens are in the design document's tables, its anatomy in a section of its own.

### Engine 6.31.0 (Sunset)

**Added**

- The scrollbar tokens in both themes: `--aek-scrollbar-track`, `--aek-scrollbar-line`, `--aek-scrollbar-thumb`, `--aek-scrollbar-thumb-hover`, `--aek-scrollbar-button` and `--aek-scrollbar-button-glyph`, and on the kit root `--aek-scrollbar-size` (10 px at the defaults) and `--aek-scrollbar-line-width`. The thumb, its hover and the arrows hold 3:1 on every surface in both themes; the contrast test checks them.
- The kit's scrollbar (`ui/styles/scrollbars.scss`, in `kit.scss`): every scroller under a kit root and the kit root itself, in `aek.base` with `:where()`, so an app's rule wins. Chrome, Edge and Safari draw all of it (`::-webkit-scrollbar`); Firefox the thumb and track colours (`scrollbar-color`).

**Changed**

- Every scrolling part of the kit and the debugger takes the kit's scrollbar: the draggable windows, the drop-down's list, the toasts, the tabs' list, the debugger's drawer, the profiler, the material editor, About, the key shortcuts, Save data and the dev files. Their own `scrollbar-color` and `scrollbar-width` declarations went: since Chrome 121 either one switches the `::-webkit-scrollbar` style off for the element and everything under it. Set the tokens to change the look, never those two properties.
- The theme blocks' `color-scheme` now themes the native form controls only; the scrollbars are the kit's.
- On macOS, Chrome and Safari draw the kit's scrollbars as classic ones, which take their width where the system's overlay scrollbars took none: a window's or the drawer's content is 10 px narrower when it scrolls.
- The JSDoc of every engine module, `_dbg__` modules included (p104): 743 blocks in 383 files had their plan and issue references moved to `//` comments or reworded. Nothing else changed, and no summary was emptied (the docs baseline is unchanged).

**Fixed**

- `InitEngine`'s JSDoc said the template lists "all ten" features (it lists seventeen); it now says every engine feature.
- `_dbg__OnScreenTools.test.ts` failed on macOS, where Node's `navigator.platform` is the host's (`Meta+S`). It is pinned to Linux, as `_dbg__DebugKeyShortcuts.test.ts` is.
- The test bridge's `focusDebuggerControl` finds an open menu's items, so the scene runner reaches About Ækasha in the Æ button's menu again (its setting pressed a control that moved into the menu).

### Toolkit 3.8.2 (Gibbous)

**Changed**

- The JSDoc of the toolkit, the terrain material's config and define the most of it: 123 blocks in 40 files, as the engine's.

### App 1.38.1 (Preschooler)

**Changed**

- The app code and asset JSONs the Hub includes have no plan references in what a reader sees: the comments, and the JSON `description`s. The procedural set `p304ProcRipples` is named "Procedural ripples" (its id stays: scenes and `__saveData` name it).
- The `terrainGallery` and `terrainShowcase` scenes are named "Terrain gallery" and "Terrain showcase", without their plan numbers (the Hub's image `alt` texts show the names).

### Project

**Added**

- A lint rule (`jsdoc/no-restricted-syntax`, an error) that flags a plan or issue reference in any `/** */` block of `src/_engine/` and `src/toolkit/`, tags included, tests aside. It has no fix: rewording needs a person.
- The rule in the coding standards: the root `CLAUDE.md`'s JSDoc line, and the Hub's JSDoc page with a before-and-after example.

**Changed**

- The Hub's pages show no plan references outside the Project section, the Issues and the Versions. The UI kit's game page and the smallest build page's include of `sbp.config.ts` were reworded; the banner profile's history is a `//` line above its region. Two remain on purpose: the toolkit page's `p302_gradientMat` (an asset id) and the homepage's What's new (the changelog's branch name).
- p104 is marked done (`_DONE_p104_plan-references-out-of-jsdoc.md`).
- The Hub has the kit's scrollbar everywhere (`hub.scss` uses `scrollbars.scss`): the page's own, the code blocks, the navigation, the table of contents and the tables. The code tabs' `scrollbar-width` went.
- The design document's Scrollbars section (its anatomy, the browsers, the macOS note, a don't) with a generated table of the size tokens and a live scroller in each theme; the Colours page's and the styling guide's `color-scheme` sentences rewritten, and the guide's own Scrollbars section with the Chrome 121 warning.
- The component library's `scrollbars` demo (a panel that scrolls down, one that scrolls both ways, each a named tab stop) with its keyboard script, on both library pages and the styling guide.
- `yarn verify:ui` and the scene runner launch Chromium without Playwright's `--hide-scrollbars`, so their shots show the scrollbars. The window demo's key script expects the window 5 px further left: the page's own scrollbar takes 10 px of the viewport.
- The scene runner's About setting opens the Æ button's menu, then About Ækasha.
- p105 is marked done (`_DONE_p105_themed-scrollbars.md`).

## 2026-11-27 — p106_fog-system (Phases 1-5, 7; Phase 6 dropped)

Fog (p106): a new `fog()` feature gives a scene one fog at a time from the fogs its JSON lists. The fog is linear, exponential, or a height fog that lies thick in the valleys and thins out over the hills. By default its colour is the sky box's horizon colour, so on a day-night cycle the far fog meets the sky at every hour, and it can glow toward the sun. Every material reads it through one graph whose uniforms the engine writes in place, so switching the mode, the glow, a fog or the whole fog off, and `updateFog`'s smooth transitions, never recompile a material. A Fog tab in the debug drawer edits every value with undo and saves it into the fog's file. The new `fogShowcase` scene shows each mode over an 800 m valley. Sun light shafts were measured as a PostFX pass and dropped (three's godrays don't compile under VSM shadows, and their depth pre-pass costs most of a millisecond); the idea is a follow-up in p990.

### Engine 6.30.0 (Sunset)

**Added**

- The `fog()` feature on a new entry, `aekasha/fog`, id `fog`:
  - Three modes: `LINEAR` (three's `Fog`), `EXP2` (three's `FogExp2`) and `HEIGHT`, an exponential height fog integrated along each pixel's ray in closed form (`density`, `baseHeight`, `falloff`, `startDistance`, `maxOpacity`).
  - The sun glow (`sunScattering`: `enabled`, `strength`, `exponent`) in every mode, on by default for `HEIGHT` only.
  - The colour from the sky (`colorSource: 'SKY'`, the default) or the fog's own `color` (`MANUAL`), and `background: 'FOG_COLOR'`, which clears to the fog's colour while no sky box shows a background.
  - The API: `setFog(id | definition | null)`, `getFog()`, `updateFog(values, { transitionSec })` (the latest call wins per value), `setFogEnabled` / `isFogEnabled` (the whole fog, kept across scenes), `onFogChange`, `getFogNodes()` (the graph, the factor and each uniform), and `setFogColorSource` / `setFogSunSource`, through which the app ties the fog to its sky.
  - The types `FogDef`, `FogMode`, `FogColorSource`, `FogBackground`, `FogLinearParams`, `FogExp2Params`, `FogHeightParams`, `FogSunScattering`, `FogInput`, `FogUpdate`, `UpdateFogOpts`, `FogNodes`, `FogChangeListener`, `FogChangeReason`, `FogSkyColorSource` and `FogSunSource`.
- Fogs as assets: a `*.fog.json`, or an inline fog, in a scene JSON's new `fogs` list. The scene starts with the one marked `isDefault`, else the first. A scene that lists `fogs` needs the feature (the boot's feature check). On `aekasha/schemas`: `FogAssetSchema`, `FogOverridesSchema`, `fogSchemaPart`, `FOG_MODES`, `FOG_DEFAULTS`, `resolveFogDef` and `applyFogSaveEntry`.
- `getSkyHorizonColor(out, { direction? })` and `SkyHorizonColorOpts` on `aekasha/skybox`: the sky's colour at the horizon, linear and before tone mapping, away from the sun or in a given direction. It's computed on the CPU from the layers' twins of the sky's shader. Measured against the rendered sky through the `DAY_NIGHT` cycle, it agrees within float precision away from the sun, dusk and dawn included.
- The debug drawer's Fog tab (`fogControls`, after the surface conditions' tab): the scene's fogs and the master switch, the mode and its parameters, the colour's source with the sky's live colour, the sun glow, the background, a fog factor view and Copy JSON. Edits go through undo, are kept per scene and fog over reloads, and the Æ menu's Save writes them into the fog's `.fog.json` (an inline fog moves into a file of its own).
- The built-in icon `fog` (`fogIcon` on `aekasha/ui`).

**Changed**

- `markDebugHelper` sets `fog = false` on the materials of the subtree it marks, so the fog leaves debug helpers out. The 3D symbols are marked after their per-clone materials are made, and the Debug tools' grid, axes and polar grid are marked now too.

### App 1.38.0 (Preschooler)

**Added**

- `fogShowcase`, the fog's verification scene: an 800 m valley between hills (generated in the scene code with `generateTerrain`), a lake, posts every 25 m out to 700 m, the `DAY_NIGHT` sky standing still at 16:30, and three fogs, one per mode (`HEIGHT` the default). Its debug tab switches the fogs, plays the day and fills the valley with a dense fog through `updateFog`. `?fogShowcaseFog=linear|exp2|height|none` picks the fog at load. The Hub's tab can save its image.

**Changed**

- The template lists `fog()` right after `rainOcclusion()`. `appECSPlugins` wires the fog to the sky: its colour is the sky's horizon away from the sun, and its glow is the sky's horizon toward the sun.

### Project

**Added**

- The gather reads `*.fog.json` and a scene's `fogs`. It resolves each fog with its defaults, merges the scene's `__saveData` entry, and fails on an id listed twice. The development data has a `fogs` section for the save. `.schemas/fog.schema.json`, and the `aekasha/fog` alias.
- The scene runner's `fogShowcase@linear`, `@exp2` and `@height` variants, each in the five configurations.
- The Hub's Fog feature page (World): the modes, the colour and the sun glow, the API, what it costs and what it fogs, debugging, and the `fogShowcase` scene panel. The other pages that list the features, the entries, the asset types and the scene keys list the fog too. The component library's icons demo shows `fog`.

**Changed**

- The docs: a new `src/_engine/features/fog/CLAUDE.md`, the root `CLAUDE.md` (seventeen features), the sky box, debug, gather and init `CLAUDE.md` files, `hub/CLAUDE.md` and the readme. p106 is marked done (`_DONE_p106_fog-system.md`). p427 points at the fog's `CLAUDE.md`, and p990's Rendering has the sun light shafts with Phase 6's figures.
- The SBP budgets: the fog's group (`_engine/features/fog`, 2.8 KiB gzip of 3), and the initial and `assets/index.js` budgets raised from 417 and 413 to 420 and 416 KiB. The runtime keeps zod out of the first download (`FogDefaults.ts`).
- The bundle, API and docs baselines recorded.

## 2026-11-25 — p103_small-bug-fixes-and-tweaks (Phases 1-5)

Small fixes and tweaks collected from using the app, the debugger and the Hub (p103). Three runtime warnings are gone: three's "PCFSoftShadowMap has been removed" (the Renderer tab offered it), a spatial overlay's 0-vertex draw, and Rapier's "using deprecated parameters" warning, which Rapier 0.21.0 (engine 6.27.0) had already fixed. The debug camera no longer moves while the master loop is off and then jumps once the loop runs again. The light helpers follow the sky's sun with its real shadow box, and the target line no longer shakes. A player character's keys can belong to a scene. The on-screen tools' top-left buttons sit in one box. The app's favicon shows on dark browser tabs. On the Hub, "Versions & Issues" replaces the Issues and Version menu items, and the changelog and the A–Z index each have a page of their own.

### Engine 6.29.0 (Sunset)

**Added**

- `sceneId` on the player brains' params (`PlayerBrainCommonParams`): the brain's action map is active only while that scene is current, and the debugger's App key shortcuts list its keys under "This scene", not "All scenes". Leave it out for a character that lives across scenes. There's no default from the loading scene, which would scope such a character wrongly.

**Changed**

- The on-screen tools' top-left row is one box: the Æ menu and undo / redo, then the view switch, every gap the same (8 px in the compact density). Before, they were two boxes with redo → Runtime twice as far apart. They stay two toolbars (two tab stops), and the box dims as one while the on-screen tools are click-through (the Debug tools tab's "On-screen tools" folder, or §).
- While the master loop is off, the scene debug camera's and the editor views' orbit controls take no input, so a drag no longer moves a camera that nothing renders. This includes physics single-stepping and the device calibration, which pause the master loop. A drag in progress stops moving and still ends. The Loop controls tab's "Master loop" switch goes through `toggleMainPlay` now, as the on-screen button does.
- The Renderer tab no longer offers "PCF soft shadow map". `RendererOptions.shadowMapType`'s `PCFSoftShadowMap`, an app's or one saved by the tab, is mapped to `PCFShadowMap` (three removed its filter for WebGPU in r186), and a saved one is rewritten in the tab's saved state.
- The light helpers update in `MAIN` before the render (`lightHelperSyncSystem` at order −1, was `LATE_MAIN`). A shadow camera's box takes the camera's frustum whenever its projection changes, and is hidden while the light's `shadow.intensity` is 0 (the sky's sun at night). A target line that would end within 10 m of the active camera stops 10 m short. A `yarn verify:scenes` baseline recorded before this shows the system order change: record it again when that's all it shows.

**Fixed**

- three's "PCFSoftShadowMap has been removed" warning on every render, once "PCF soft shadow map" had been picked in the Renderer tab.
- A spatial domain overlay's empty line was drawn as a `Draw` with 0 vertices (a WebGPU warning) after a scene change, or when the overlay was turned on before its first refill. An empty overlay line is hidden now.
- Dragging the debug camera or an editor view's camera while the master loop was off moved it without a frame showing it, and the camera jumped when the loop came back on.
- The light helpers' shadow camera box was drawn with three's default frustum (±5 m, 0.5-500 m) instead of the light's (the sky's sun: ±30 m, 0.5-200 m), and stood still through the night. The sky's sun's target line, which ends at the camera it follows, swung across the screen at every shadow texel snap.

### App 1.37.1 (Preschooler)

**Changed**

- The player characters' brains name their scene (`sceneId`), so their keys are listed under "This scene": `topDownTestScene`, both players of `thirdPersonGymScene`, `terrainShowcase` and the character and game HUD examples.
- The favicon has one mid slate fill (`#7d899b`) on light and dark tabs. Before, it was black, or white under a dark OS colour scheme, so it disappeared on a dark Chrome theme over a light OS. `favicon.ico` (16, 32 and 48 px) and `apple-touch-icon.png` are rendered from it. The glyph is unchanged, so the Æ symbol's GLB builds byte for byte the same.
- `src/index.ts`' comment on three's shadow types no longer lists `PCFSoftShadowMap`.

### Project

**Added**

- The Hub's "Versions & Issues" menu item replaces Issues and Version. Its page shows the versions table and cards for the Issues and the Changelog, and the hero's two buttons are one. The issue pages keep their URLs (`issues/<name>/`) through a new page meta, `aek:navParent="version/"`, which moves a page under another in the Hub's tree. The nav, its active item, the breadcrumbs, the body class, the search's section and `::: cards` all follow it. A nav parent that's missing, the page itself or one of its children is an error, and so is a cycle. The search's crumbs keep a page's first folder when its section isn't that folder (an issue reads Versions & Issues › Issues › …).
- The changelog has its own page, `version/changelog/`, with an entry per h2 and a part per h3, and the table of contents lists the entries. The homepage's "What's new" links to it, and its card's icon is a new `history` icon (`HubGeneratedPage.icon`).
- The A–Z index has its own page, `documentation/a-z/`, in the Documentation menu after `aekasha`. The Documentation landing page links to it.
- Tests: `navParent.test.ts` (the tree, the nav, the trail, the section and the errors, on a fixture folder) and the nav parent cases in `searchResults.test.ts`.

**Changed**

- The Hub's header: the nav items' side padding is 0.375rem up to 1099 px wide, so the longer "Versions & Issues" item still fits at 960 px. The version pill's title reads "Versions & Issues".
- The docs: the lines, editors, render, ECS, debug and character `CLAUDE.md` files, `hub/CLAUDE.md`, `devTools/hub/CLAUDE.md` and `hub-authoring.md` (`aek:navParent`, the changelog and A–Z pages). On the Hub: the characters guide and the character example's walkthrough (`sceneId`), and the workflow and toolkit pages, which now link the Changelog. p103 marked done (`_DONE_p103_small-bug-fixes-and-tweaks.md`) with its As built lists.
- The bundle, API and docs baselines recorded: `MainLoop.ts`' two `@internal` functions `isMasterPlayOn` and `onMasterPlayChange`, and byte-level size changes (the main chunk +134 B minified).

## 2026-11-25 — p355_save-menu-and-file-server-settings (Phases 1-9)

Saving debug edits into the repo (p355): the debug tools kept every edit in localStorage, and nothing wrote one back to the asset JSONs. Now the Æ button on the debug toolbar opens a menu with "Save scene" (Ctrl+S / ⌘S), which writes the current scene's edits as `__saveData` entries into the files they came from in one commit of the dev file server, and "Save specific data…" (Ctrl+Shift+S / ⌘⇧S), a dialog to pick which changes, of any scene, to write. An entry holds only what differs from its file, a file changed since the page loaded fails the save with `CONFLICT` and keeps the edits, and the saved edits leave localStorage after the reload. Sky boxes, PostFX passes and switches, spatial domains' cell sizes, cameras, lights and the material editor's materials save this way, and a debug module adds its own with `registerSaveSource`. A camera, light or sky box written inline in a scene JSON moves into a file of its own on its first save. The dev file server stamps entries with git's `user.name`, keeps a set number of backups, and can show every write's files before they land.

### Engine 6.28.0 (Sunset)

**Added**

- The Æ menu: the debug toolbar's Æ button is a menu button with "Save scene", "Save specific data…" and "About Ækasha" (About moved into it). While a save runs, until its reload, the button is a spinner and the menu is off. A save item that can't save is disabled with the reason as its tooltip: the dev files off, a save history size of 0, the debugger still starting, nothing to save.
- `registerSaveSource({ id, label, collect, onSaved })` (`aekasha/debug`) with the types `SaveSource`, `SaveChange`, `SaveChangeWrite` and `SaveChangeExtract`: a source lists its changes (each a file, a scene, a summary, and `build`, which returns the entry from the scene's latest one, or why it can't be saved), and clears what it saved in `onSaved`. The pipeline reads each file fresh and sends its hash as `expectedHash`, builds one file's changes one after the other, and writes every file in one `writeDevFiles` batch.
- "Save scene" (debug key `sc-save-scene`, Ctrl+S / ⌘S): the current scene's saveable changes and the global ones, in one commit. "Nothing to save" when every file is unchanged. A material edited in the material editor that the scene doesn't list is left out with a warning toast, keeping its editor changes. The key works in a text field too, which it blurs first.
- "Save specific data…" (debug key `sc-save-specific`, Ctrl+Shift+S / ⌘⇧S): a dialog with the changes grouped as This scene, Other scenes (a group per scene) and Not saveable (with the reasons). It has group checkboxes, Check all / Uncheck all and Save (n), and a failed save is shown in the dialog.
- The sources: sky boxes, PostFX passes, the scene's PostFX switch (`postFxEnabled`) and a spatial domain's cell size (both into the scene JSON's entry), cameras and lights (only their values, not the debugger's preferences; light colours as `#rrggbb`), and the material editor's overrides of the current scene's materials. An inline camera, light or sky box in a scene JSON moves on its first save to `<id>.camera.json`, `<id>.light.json` or `<id>.skybox.json` next to the scene JSON, with the entry, and the scene JSON lists its id in its place. The move isn't saveable when the id or the new path is taken.
- `AppConfig.devFiles.gatherToasts` (default true: a toast after a write's reload, "Saved n files", with the asset errors when a source failed, and an alert when the gather fails) and `confirmWrites` (default false: a dialog lists every write's files and statuses before they land; Cancel rejects with the new `DevFilesClientErrorCode` `CANCELLED`). Both are also switches in the Debug tools tab's File server folder, which shows "Save entry author" and "Backups kept" too.
- `DevFileWrite`: a `json` write may carry `saveData` (the entries put into the new value, stamped: how a moved inline asset's file is created), and `saveData` may be a list, one entry per scene.
- `MetaSchema.author`: a save entry's `__meta` may name its author.
- The UI kit: `MenuActionItem.disabledReason` (a tooltip on a disabled item), and `createForm`'s `setError(message | null, { focus? })` / `getError()` (the form's own error, first in the error summary, without a link). The debug toaster has a `success` icon.
- The on-screen toolbar's tools take `menu`, `isLoading` and `getDisabledReason`.

**Changed**

- The material editor shows a material as the current scene has it (its latest save entry applied), not as its file, so after a save it shows the saved values and an entry's value can be set back to the file's.
- A menu button whose trigger is `disabled` or `aria-disabled="true"` opens nothing by a click or its arrow keys (`open()` from code still does).

**Fixed**

- A light's helper or symbol toggled in the debugger no longer saves `enabled: true` with it, which switched a light created disabled back on after a reload (`docs/issues/_DONE_i165_light-debug-save-reenables-disabled-light.md`).

### App 1.37.0 (Preschooler)

**Changed**

- `src/CONFIG.ts` sets the new `devFiles.gatherToasts` (true) and `devFiles.confirmWrites` (false), the defaults, with a comment on each.

### Project

**Added**

- The dev file server stamps each entry's `__meta.author` with git's `user.name` (none when it isn't set), keeps the backups of the last 20 commits (`AEK_DEV_FILES_BACKUPS=<n>`: -1 all, 0 none), and takes `dryRun` on `POST commit` (the statuses and hashes without writing). Each commit result has `previousHash`. A write's `json` may carry `saveData`, and `saveData` may be a list (each scene once). The self-check covers them, running its own server with `AEK_DEV_FILES_BACKUPS=0` and a git user of its own (`withGitUser`), so it never touches the developer's git config or backups.
- The gather: the development data's scene has `__sourcePath` (its JSON's path) and `__inlineAssets` (the ids of its inline cameras, lights and sky boxes), and a scene's save entry merges `spatialDomains` by id. The production data is unchanged byte for byte.

**Changed**

- The docs: the debug `CLAUDE.md` (the Æ menu and saving, save sources, the keys, the toolbar's menu tools), the dev files `CLAUDE.md` (the write kinds, the dry run, the author, the backups, the File server folder), the gather `CLAUDE.md` (`__inlineAssets`), the root `CLAUDE.md` (`AEK_DEV_FILES_BACKUPS`), the UI kit's `CLAUDE.md` and the Hub's overlays and forms pages (the item's reason, the form's own error), the Hub's Debug suite page (a "Saving your edits" section, its settings, a save source of your own, the save keys), the readme, and p355 marked done (`_DONE_p355_save-menu-and-file-server-settings.md`).
- The bundle, API and docs baselines recorded, with `physicsTest.js`'s size from the previous merge, which it didn't record. The UI kit's library demos: the menu's "Revert" with its reason and the form's "Submit it, the server down".

## 2026-11-24 — p250_physics-api-support-for-multibody-joints (Phases 0-2)

Multibody joints (p250): next to the impulse joints, the Physics API now makes Rapier's multibody joints, which solve a tree of bodies as one articulated body, so a chain never drifts apart at its joints (a robot arm, a crane, a ragdoll's limbs), at the cost of motors and limits. Rapier kills its world on a tree it can't hold, so the engine checks every multibody joint before Rapier sees it and rejects one it would panic on, and the simulation tiers, the world bounds and the snapshots each handle a multibody whole. To get there, Rapier went from 0.19.3 to 0.21.0: on 0.19.3, deleting any body of a multibody chain killed the world. The upgrade doubles Rapier's download, changes how every scene simulates, and changed when a character tumbles against a wall on a hard landing.

### Engine 6.27.0 (Sunset)

**Added**

- `createMultibodyJoint(params)`, `deleteMultibodyJoint(id, wakeUp?)` and `getMultibodyJoint(id)` (`aekasha/physics`), with the types `MultibodyJointParams` (the `FIXED`, `REVOLUTE`, `PRISMATIC` and `SPHERICAL` members of `JointParams`; `body1Id` is the parent, `body2Id` the child) and `MultibodyJointAPI` (what Rapier's joint has: `isValid`, `body1Id` / `body2Id` from the params, `contactsEnabled` / `setContactsEnabled` and the user data; no anchors, limits or motors). The same in both worker targets; `getPhysicsObjectCounts().multibodyJoints` counts them. `WorldAPI` gains `createMultibodyJoint` / `createMultibodyJointSync`, `getMultibodyJoint` / `getMultibodyJointSync` and `removeMultibodyJoint`, which bypass the facade's registry as its `createJoint` does.
- The multibody's tree, kept by the engine (Rapier's joints have no body getters) and checked in both targets before Rapier's insert: a create rejects, naming the bodies and the rule, for a body joined to itself, a child that isn't `DYNAMIC` or has a parent already, two bodies of one multibody (a loop: an impulse joint closes one), and a fixed or kinematic parent that has a parent itself. A child that is a multibody's root joins with its subtree. `setBodyType` throws on a body with a parent for any type but `Dynamic` (a root can change type), a body's delete takes its multibody joints and splits the tree there (its children become roots), and `detachRigidBody` refuses a body in a multibody. The debug env warns once per body where Rapier ignores a move: `setTranslation` / `setRotation` on a link with a parent, kinematic targets on a root with children.
- `WorldBoundsExitInfo.takenWith` and `WorldBoundsExitEvent.takenWith`: a multibody link that leaves its box takes every dynamic link of its multibody out with it (disabled, each given the action), each record naming the body that left (`null` on that body's own). The exits list says "with its multibody".
- `RestoreSnapshotDelta.reapedMultibodyJointIds` and `orphanCounts.multibodyJoints`: a restore rebinds the multibody joints both know, deletes those made since, and always takes out those deleted since, whatever `orphanPolicy` (a kept one would hide a parent from the checks). The Snapshot folder lists them.
- The enums mirroring Rapier's gain its new members: `RigidBodyTypeAPI.SoftFrame` (4; the API makes no soft bodies) and `ShapeType.Compound` (8). No other number moved.
- The profiler's overview line adds "· N multibody joints" when there are some.

**Changed**

- Rapier (`@dimforge/rapier3d-compat`) 0.19.3 → 0.21.0. Every scene simulates differently from before (the scene runner's hashes were recorded again), and still the same on every visit and in every worker target. The joint panic of `docs/issues/i250_rapier-joint-on-disabled-bodies-panics.md` no longer happens; its other symptom is unchecked, so the workarounds stay.
- Rapier's download, `assets/rapier.js`, went from 810.2 to 1605.2 KiB gzip (its WASM's soft bodies, convex decomposition and compound shapes), loaded with the first physics world as before; the SBP budget is 1670 KiB. The physics code grew 2.8 KiB gzip for the multibody joints (the backend 11.2 → 12.9, the worker 9.7 → 10.0, the main chunk's physics 27.1 → 28.0).
- The simulation tiers by a group's joints: a group with multibody joints is `DISABLED` where `STATIC` or `DISABLED` is asked for (a multibody link made `FIXED` kills the world), one with impulse joints `STATIC` as before, one with both stays `FULL` (the debug env warns); none can be `REMOVED`. A group ends at a fixed or kinematic body, so a multibody's branches under a fixed base change tier on their own.
- A character's wall tumble reads its horizontal speed only (`tumblingWallSpeedThreshold`'s docs and debug hint say so): Rapier 0.21.0's sensors report touching a few cm sooner, and a hard landing counted as hitting a wall at the fall's speed.

### App 1.36.0 (Preschooler)

**Added**

- `physicsTest`'s joint row has a chain of four links on `REVOLUTE` joints made twice side by side, on impulse joints (yellow) and on multibody joints (blue), to compare the two solvers. The row's demos are 5.25 m apart now (7 m before), from -21 to 21 as before.

## 2026-11-24 — p240_client-device-capability-sniffer (Phases 1-4)

The device capability check (p240): the engine reads what the device can do (the GPU, memory, CPU cores, display and page) and tells the app, so it can pick its settings before and during play. It rates the device on the shadow presets' scale, `LOW` to `ULTRA`, per category and overall, checks it against targets with engine defaults the app overrides, and suggests settings (pixel ratio, antialias, shadow quality, PostFX, backend, physics thread). It's advice: the engine applies none of it. It runs only when asked, at boot (`AppConfig.deviceCapabilities.runAtInit`) or from app code, and keeps its measurements in localStorage, so a later boot measures again only on another device, browser or display. Besides what the browser tells, a benchmark of about 1.5 s measures the GPU and a CPU core and samples the refresh rate, and the GPU's level comes from the frame rate it predicts for a reference frame calibrated on the example app's game-like scenes. The debug drawer has a tab for it that also forces the levels, so an app's low end can be tried on a strong machine, and the profiler shows the device's level and takes its GPU memory budget from it. With `observe` on, the check then watches the app's own scenes: when the GPU holds them clearly slower than predicted, it corrects the prediction, keeps the correction with the measurements, and reports lower suggestions for the app to offer lower settings. The example app runs the check at boot, renders at the pixel ratio it suggests, and observes its game-like scenes.

### Engine 6.26.0 (Sunset)

**Added**

- `runDeviceCapabilityCheckAsync({ force?, saveToLS?, targets? })` (`aekasha`): probes the device and returns a `DeviceCapabilityReport` (its `measurements` and a `verdict`: each target's check, `meetsTargets`, `failedTargets`, the levels, scores and `recommendations`). A stored result (`AEK_deviceCapabilities`) is reused while its version and the device's fingerprint (the user agent, the GPU, the screen and pixel ratio, the cores) match and it's younger than `maxAgeDays`; only the measurements are stored, so the verdict follows the current targets. Overlapping calls share one check. `getDeviceCapabilityReport()`, `evaluateDeviceCapabilities(targets)` (scores the last measurements against other targets without measuring), `clearStoredDeviceCapabilityReport()` and `onDeviceCapabilityReport(listener)` with it.
- `AppConfig.deviceCapabilities` (`DeviceCapabilitiesConfig`): `runAtInit` (default false) runs the check in the boot, before the kernel and the features install, so the report is there in the app's `start`; a failed check is warned and the boot goes on. `saveToLS` (default true), `maxAgeDays` (30), `targets` (`DeviceCapabilityTargets`: `fps`, `resolution`, `minDeviceMemoryGB`, `minGPUMemoryMB`, `minCpuCores`, `requireWebGPU`, `requiredGPUFeatures`, `minLevels`, `unknownIs`) and `levelThresholds`. The module loads only when the check runs.
- The levels (`DeviceLevels`): without the benchmark the GPU from its adapter (software or no API `LOW`, WebGL2 only or integrated `MEDIUM`, discrete or unified memory `HIGH`) and the CPU from its cores; the memory from `navigator.deviceMemory` and the GPU memory from a guess for a GPU that shares the system memory (no browser tells it). The overall level is the lowest known one; an unknown category doesn't lower it, nor does a memory reading of exactly 8 GB (an older browser's cap, which checks a higher target as `UNKNOWN`).
- `QUALITY_LEVELS`, `QualityLevel`, `compareQualityLevels` and `minQualityLevel` (`aekasha`): the one `LOW`…`ULTRA` scale of the shadow presets and the device levels. A light's `ShadowQuality` is the same scale, and its JSON Schema is unchanged.
- The benchmark (Phase 2), `import()`ed only when the check measures, so a stored result's boot downloads none of it: the GPU's fill rate and triangle rate on a WebGPU device or WebGL2 context of its own at the target resolution (3840×2160's pixels at most), each workload repeated until its budget ends and its fastest batch kept (a GPU idled down clocks up meanwhile), timed with timer queries when the GPU has them; one CPU core's 4×4 matrix multiplies per ms; the display's refresh rate from the animation frames. `AppConfig.deviceCapabilities.benchmark` (`enabled`, default true; `budgetMs`, default 1500). A hidden page is waited for, and a run that stalled isn't stored. The measurements gain `benchmark` and `cpu.benchScore` (`DEVICE_CAPABILITY_REPORT_VERSION` 2: a stored result measures again).
- The check's options `benchmark`, `pauseMainLoop` (default true: a check while the main loop plays pauses it and plays it again after) and `onProgress(phase, progress01)`.
- The frame-rate prediction: `verdict.estimatedFps` for `targets.referenceFrame` (`DeviceReferenceFrame`: `fixedMPixOps` 16, `fullscreenPasses` 18, `trianglesPerFrame` 500 000, calibrated on the gym, the terrain showcase and the large world) at the target resolution (`'CANVAS'`: the canvas's size × the pixel ratio, a mounted engine's container too), the `fps` check against the lower of the target and the refresh rate, the GPU's level by its headroom (`levelThresholds.gpuHeadroom`, `{ MEDIUM: 0.5, HIGH: 1, ULTRA: 2 }`), the CPU's the lower of the cores' and the score's (`cpuBenchScore`, `{ MEDIUM: 6000, HIGH: 12000, ULTRA: 20000 }`), and `recommendations.pixelRatio` solved as the largest of the device's ratio, 2, 1.75 … 0.5 that holds the target frame rate.
- The Device capabilities drawer tab (debug env, Phase 3): the levels next to the device's own, the target checks, the recommendations and the measurements; buttons that run the check, measure again and clear the stored result; forced levels per category and overall (saved in the browser, `AEK_debugDeviceCapabilities`), which the report, `evaluateDeviceCapabilities` and the report listeners get with their recommendations while the measured figures stay; the calibration tool's measurements of the running scene (`kernel/deviceCapabilities/debug/_dbg__DeviceCalibration.ts`). A production build has none of it.
- The profiler's Overview has a "Device level" row (the overall level and the categories, a warning while they're forced), and the GPU memory tab's budget follows the device's GPU memory level (256 to 2048 MB) until one is set in the tab.
- The built-in icon `cpu` (Bootstrap Icons).
- The observer (Phase 4): `AppConfig.deviceCapabilities.observe` (`DeviceObserveConfig`: `enabled`, default false; `warmUpMs` 5000; `frames` 300; `sceneIds`, default every scene; `slowerThan` 1.25), downloaded only when enabled and started by the first report with a GPU benchmark. After a scene's load and warm-up it measures windows of rendered frames (their interval, the main loop's CPU time, and every 4th frame whether the GPU was still busy with the last one), left out during loads, editor views, a hidden page, a paused loop, a check measuring and a resize, and tells what held each: the refresh rate or the max FPS limiter, the GPU, the CPU, or a cap it doesn't know (the browser throttling the page). Each scene's slowest GPU-held window is kept in `measurements.observed` (stored with the measurements, 8 scenes at most; a new measuring drops them), and the slowest one's frame time over the reference frame's predicted time, over `slowerThan`, divides the GPU benchmark's throughputs before scoring: `verdict.observedCorrection`, and the predicted frame rate, the GPU's level and the pixel ratio follow it. A report it lowered (a level or a recommendation went down) has `isSuggestionLowered: true` (a new field of every report). It only lowers, and the engine applies nothing.
- The Device capabilities tab's Observation folder (the observer's state and progress, the last window of each kind with what held it and its ratio, the kept windows, the correction, "Clear observations"), and the profiler's Device level row names a correction ("observed ×1.5").

### App 1.35.0 (Preschooler)

**Changed**

- `src/CONFIG.ts` runs the device capability check at boot (`deviceCapabilities.runAtInit`), and `src/index.ts` creates the renderer at the pixel ratio it suggests. Antialias stays on, so the scene runner's snapshots compare across machines.
- `src/CONFIG.ts` turns the observer on (`deviceCapabilities.observe`) for the three game-like scenes the reference frame was calibrated on: `thirdPersonGymScene`, `terrainShowcase` and `largeWorld`.

## 2026-11-24 — p150_current-entity-data-source-info-on-edit-windows (Phases 1-3)

The camera and light edit windows say where the entity's values come from (p150): its origin (the scene's JSON or code), whether its edits are saved at all (only with an app ID, the usual reason an edit didn't survive a reload), which saved values override its creation props now, and the order they apply in. The values saved from those windows apply in prod test mode too (`?isProdTest=true`), not only in the debug env, without loading the debugger's camera and light modules there.

### Engine 6.25.0 (Sunset)

**Added**

- `EntityDebugData.source`: `'SCENE_JSON'` for an entity the scene loader creates from a scene's data (its JSON cameras, lights and meshes, a streaming cell's too), `'CODE'` for every other (the default). Set by the engine in the debug env and prod test mode, never by the creator's options.
- The camera and light edit windows' rows after the entity info (not a managed light's): Origin, Persistable (with a note when the entity has no app ID), "Local storage override" ("None", or "Active" with the saved keys that override its creation props, read on every refresh, so an edit and "Clear local storage" show at once; the debugger's own preferences, the helper, the symbol and the folders, don't count) and a note on the precedence: the JSON's or code's values, then the asset's saved entry for the scene (JSON only), then local storage.

**Changed**

- A camera's or light's saved debugger values (`AEK_debugCams`, `AEK_debugLights`) are merged over its creation props in prod test mode too: they were in the debug env only. The read is in two lean modules (`kernel/camera/debug/CameraDebugStorage.ts`, `kernel/light/debug/LightDebugStorage.ts`) behind the debug flags, so a production build drops it as before; the writes stay in the debugger.
- `createEntity` stores a copy of `opts.debugData` as the entity's `DEBUG_DATA`: it stored the options' own object (for a scene's JSON entity, the cached scene data's). A production build skips the copy too, not only the store.
- The `@internal` `getSavedCameraDebugProps` / `getSavedLightDebugProps` are gone: the property loader reads the lean modules.

## 2026-11-23 — p500_restore-physics-snapshot (Phases 0-4)

Physics snapshots work (p500): `takePhysicsSnapshot` takes the physics world's state at a fixed step, and `restorePhysicsSnapshot` puts it back, as often as you like, on the main thread or the worker. Every body that both know comes back with its pose and velocity, the step clock goes back to the snapshot's step, and an entity whose body was made after the snapshot is deleted with its mesh. When nothing was created or deleted since, it's an exact rewind: 90 steps after a restore came out bit for bit the same in all three physics configurations. The skeleton that was there before was dead and broken: a restore left every cached body pointing at freed memory, leaked the old world, and crashed on bytes it couldn't read. The Physics API debug tab has a Snapshot folder that takes, restores and clears one, with its size, step and timings.

### Engine 6.24.0 (Sunset)

**Added**

- `takePhysicsSnapshot()` and `restorePhysicsSnapshot(snapshot, opts?)` (`aekasha/physics`): the same in both worker targets. A `PhysicsSnapshot` is plain data (`bytes`, `worldEpoch`, `step`), not used up by a restore, and refused by any other world (a scene load makes a new one). A restore keeps every body, collider and joint the snapshot and the API both know (the same API objects, so their entities need nothing), deletes what was made since with its entities (reaped), takes out what was deleted since (orphans; `orphanPolicy: 'KEEP'` leaves them), sets the world's settings and the step clock (`getPhysicsSubStepIndex`) to the snapshot's, and drops the events and world bounds exits not delivered yet. Stepping waits for it. Its result (`RestoreSnapshotResult`, `RestoreSnapshotDelta`) lists the reaped ids and the orphan counts; the debug env warns when either isn't empty.
- On `WORKER_THREAD` the snapshot goes to the worker as a copy (the caller's bytes stay usable) and comes back transferred; the worker frees the reaped bodies' transform slots and writes the restored poses back before it replies, so they show without a step, with `useSAB` on or off.
- The entities follow a restore: a reaped body's entity is deleted, a reaped collider is taken out of its entity's colliders, every `BODY_STATIC` entity's transform is synced again, and a tiered entity (`physicsTiers()`) gets the tier its restored body is in, dropping a tier requested and not applied.
- The Physics API debug tab's "Snapshot" folder: take, restore and clear one snapshot, an orphan policy, the snapshot's size, step and scene, the take's and the last restore's time and what it reaped and found orphaned; each restore logs its delta. The snapshot is dropped on a scene exit.

**Changed**

- `WorldAPI.takeSnapshot` / `takeSnapshotSync` return a `PhysicsSnapshot` (they returned the bytes), and `restoreSnapshot` / `restoreSnapshotSync` take one with `RestoreSnapshotOpts` and return a `RestoreSnapshotResult` (they returned the world). A restore keeps the world's API object. On `MAIN_THREAD` the world's own `restoreSnapshot` restores the backend alone (no entity, no step clock): use `restorePhysicsSnapshot`.

**Fixed**

- A snapshot restore rebinds every body, collider and joint proxy to the restored world's objects: they pointed at the replaced world's freed memory. It frees the replaced world (it leaked one per restore), throws on bytes Rapier can't read instead of leaving no world, and has one implementation (there were two, on different Rapier namespaces).
- `takeSnapshot` without a world returns `undefined`, and deleting a world that isn't there is a quiet no-op (both threw).

## 2026-11-23 — issue-fixing-20261123 (i080, i090, i100, i110)

A merge group large enough to build in the assets worker (more than 65 536 vertices) now builds while its members change (i080). A member updated with `updateMergeMember` every frame, or a member joining every frame, dropped the running build and started another, which the next frame dropped again: the group never built, and every member stayed drawn on its own. The build is kept now, the members updated meanwhile are written where they are once it lands, and those that joined go into the build after it.

Static instance cells (a scatter's, `createStaticInstances`', an import's GPU instances) are light receivers now (i090): a point or spot light with object culling whose only receivers in range were cells was culled, so a scatter on a target without a mesh went unlit near it. A cell joins the spatial index, measured by its bounds over every instance.

Pool instances in the `DEFAULT` spatial domain (a pool's `spatialDomain: 'DEFAULT'`) are light receivers now too (i100): light culling found them but rejected every one, since an instance has no `Object3D` of its own to measure, so a point or spot light with object culling whose only receivers in range were pool instances was culled. Each instance is measured where its pool draws it.

A scene load that fails after the previous scene's teardown no longer keeps what it loaded (i110): its textures, materials, geometries and imports stayed registered for the page's life unless that scene was loaded again and left. The failed load now deletes what it built of its scene and releases the assets the scene that's current doesn't share.

### Engine 6.23.0 (Sunset)

**Changed**

- An `InstancedMesh` entity is measured by its own bounds over every instance (`InstancedMesh.boundingSphere`, computed if missing) by ECS frustum culling, light culling's receiver test and the spatial index's mesh radius (i090); they read one instance's geometry at the mesh's origin. A plain mesh is measured as before.
- `createInstancedMeshEntity` (so every static instance cell) keeps its entity options: a cell joins the spatial index by default, so it's a light receiver (`spatialIndex: false` keeps it out), and `ecsFrustumCullingEnabled` opts it into ECS frustum culling; both were forced off. After changing a cell's matrices, call `refreshSpatialRadius` too.
- Light culling's receiver test measures an instanced mesh pool's instance (i100): its drawn copy's sphere (the instance matrix in the pool mesh's world space; an instanced LOD pool's over every level), its outgoing copy while it fades to LOD culled, and none while it's LOD culled, so it lights nothing then. It rejected every instance, which has no `OBJECT3D`. Plain meshes and static instance cells are measured as before.

**Fixed**

- `updateMergeMember` during a group's worker build no longer drops it (i080): the member is marked, and once the build lands its part is written for its pose then, in place (the build read its pose at its start). A built member updated during a rebuild is written in the mesh drawn now too, as before. A member whose geometry was replaced meanwhile (another vertex count) doesn't drop the build either: it lands, warns, and the group builds again.
- A member joining a group (`addToMergeGroup`, a mesh's `merge`) during its worker build no longer drops it, nor does `rebuildMergeGroup` or a removal past the waste share: the group stays pending until the build lands and builds again then. The scene step waits for a build that was running when the load began, then builds the group again. Only a member leaving or the group's deletion drops a worker build.
- `endMergeMemberEdit` during a worker build, for a member waiting for that build, has it land at the session's end pose: it landed at the pose the build read when it started.
- A `loadScene` that fails after the previous scene's teardown, before its scene is current, deletes what it built of that scene (the features' exit hooks with its id, its groups, loopers and entities; not its exit listeners) and then releases the assets its scene holds alone (i110): they stayed registered, GPU memory and the assets worker's ImageBitmaps, until that scene was loaded and left. What the current scene shares with it stays. Its loopers no longer run on its next visit beside the new ones, and its viewports go. A failure before the teardown changes nothing, as before, and a throw while deleting is logged: the load still resolves `false`.

### App 1.34.1 (Preschooler)

**Changed**

- `scatterTest` checks i090: 16 rocks scattered on a target with no mesh, away from every other mesh, must keep the object-culled point light over them on, and a second such light over nothing must be culled; the load logs an error otherwise.
- `scatterTest` checks i100 beside it: a pool of 9 rocks joined to `DEFAULT`, front right, must keep the object-culled point light over it on (the pool's mesh isn't in the spatial index, so its instances are the light's only receivers). The light over nothing moved 20 m up, above the pool.

## 2026-11-23 — p102_physics-world-bounds (Phases 1-4)

Physics world bounds (p102 Phase 1): a scene can set a box its dynamic bodies must stay in. A body that leaves it, falling through a floor or off the edge of the level, is taken out of the simulation on the fixed step it left the box and its entity deleted, instead of falling and stepping for the rest of the visit. It happens on the same step on every visit and in both worker targets, so scene loads stay deterministic, and the determinism probe leaves out the bodies that left by its step. The third-person gym deletes what falls 50 m below its ground. Phase 2 adds an entity's own bounds (its own box, or exempt) and what happens on an exit: the entity deleted, disabled, or handed to a callback (eg. a player's respawn). Phase 3 makes them visible: the bounds in use and the latest exits can be read from code, and the Physics API debug tab shows them, lists the exits and draws the boxes. Phase 4 puts a scene's bounds in its JSON (`worldBounds`), so they change without code, and the gym's kill height moved there.

### Engine 6.22.0 (Sunset)

**Added**

- `setSceneWorldBounds(def, sceneId?)` (`aekasha/physics`), with the types `WorldBoundsBox`, `WorldBoundsDef` and `WorldBoundsAction`: a scene's world bounds, an axis-aligned box whose every side is optional (`{ min: { y: -50 } }` is a kill height). A dynamic body whose translation is outside it after a step is disabled on that step (made `FIXED` when it has a joint: Rapier mis-solves the joints of disabled bodies, i250) and its entity deleted when the exit is delivered, with the collision events at the start of the next sub-step. Without a scene id it's the loading scene's, else the current one's, and it applies at once to that scene's world; a scene keeps its bounds for its later visits, and `null` turns them off. Every body is checked when the bounds are set, and a new body before the next step, so one asleep outside is caught too. Only dynamic bodies are checked, by their translation. In the debug env each exit logs a warning with the entity's name, position and step.
- `AppConfig.physics.worldBounds` (`PhysicsState.worldBounds`, default `null`): the bounds of every scene that doesn't set its own.
- `setEntityWorldBounds(entityId, bounds | null, world?)` and `createPhysicsEntity`'s `worldBounds` option (`aekasha/physics`, type `EntityWorldBounds`; the `WORLD_BOUNDS` core component): an entity's own bounds. With any side, its box replaces the scene's for that entity; without one, the scene's box applies with the entity's own action; `ignore: true` exempts it. The option sends them with the body's create, so they apply from its first check in both worker targets. On a fixed or kinematic body (or colliders without one) they're not read, and the debug env warns.
- The actions `'DISABLE'` (the entity disabled with `world.setDisabled`, its mesh hidden) and `'CALLBACK'` (`onExit`, with a `WorldBoundsExitEvent`: the entity, its world, the body, the step, the position, which bounds and whether the body was made `FIXED`), on a scene's definition, the config's or an entity's (`WorldBoundsAction`, `WorldBoundsExitCallback`). An entity handled so leaves the physics tier policy, and a tier requested and not applied is dropped. `'CALLBACK'` without `onExit` disables.
- `createCharacter`'s and `createDynamicCharacter`'s `worldBounds` option (`aekasha/character`): a character's own bounds, eg. a respawn. No default: a character follows the scene's like any dynamic body.
- `getWorldBoundsStats()` (`aekasha/physics`, types `WorldBoundsStats`, `WorldBoundsSource` and `WorldBoundsExitInfo`): the current scene's bounds and where they come from (the scene, the app's default or none), how many bodies have left them, and the last 20 exits, each with its entity's name, step, position, which bounds and the action taken. Both start over with each scene's world.
- A scene's JSON `worldBounds` (`physicsSchemaPart`, `SceneWorldBoundsSchema` and the type `SceneWorldBounds` on `aekasha/schemas`; the scene JSON Schema in `.schemas/` has it): the box, every side optional, and `'DELETE'` or `'DISABLE'` (a callback is code), or `null` to turn `AppConfig.physics.worldBounds` off for the scene. The gather fails on an axis whose `min` isn't below its `max`, and a scene that sets them (not `null`) names `physics` in its feature manifest. Physics' new `sceneRegistered` hook keeps them as the scene's own, as `setSceneWorldBounds(def, sceneId)` would, so they apply to each of its worlds before its bodies; its code's `setSceneWorldBounds` replaces them, for its later visits too, and `getWorldBoundsStats` reads `'SCENE'` for both. `SceneData` has the field.
- The Physics API debug tab's "World bounds (live)" folder (the box, its source and action, the exit count, the entities with their own bounds) with a toggle that draws the box (each closed side a grid, through the level; kept across reloads), and a list of the latest exits after the physics entities' list, a row opening the entity's edit window while it still exists. The edit window has a "World bounds" folder for a dynamic body: its own bounds, and a toggle that draws their box. Drawn with `lines()`; without it the toggles are left out.

**Changed**

- The determinism probe waits for the physics side to flush before it hashes, and leaves out the bodies whose exit step is at most its target: their entities are deleted a sub-step later on `MAIN_THREAD` and later on `WORKER_THREAD`, so one run would hash them and another not. Its log says how many it left out.
- Physics' scene hook `beforeAssets` applies the next scene's world bounds to its new world right after the reset, before any of its bodies.
- A new (or reattached) body is checked against the bounds right before the next step instead of inside its create, so its own bounds sent with the create apply first; the exit's step is the same. On `WORKER_THREAD` an exit's delivery updates its body's proxy (`isEnabledSync`, or `bodyTypeSync` when made `FIXED`). `INIT_PHYSICS` sends the physics state without its world bounds (they may hold a callback).
- Without bounds the step's check costs one flag test; the Rapier backend's chunk grows by 0.5 kB gzipped (in the main build and in the physics worker).
- An exit's entity name is worked out in production too (for `getWorldBoundsStats`), not only for the debug env's warning.
- The physics entity edit window saves only its wireframe folder's open state (it saved any folder's as the wireframe's).

### Toolkit 3.8.1 (Gibbous)

**Fixed**

- `TerrainAsync.test.ts`' first test, which imports and starts the terrain worker's modules cold, has a 30 s timeout: it takes about a second alone and ran past the 5 s default under the full suite's load, and its late request then failed the next test.

### App 1.34.0 (Preschooler)

**Added**

- `thirdPersonGymScene` sets its world bounds 50 m below the ground, in its scene JSON (`worldBounds`): a body that falls off the 200 m ground, or through it, is deleted there. Its probe hash and character paths are unchanged.

### Project

**Changed**

- The docs: the physics `CLAUDE.md`'s World bounds section (and its tests' note on the worker harness), the character `CLAUDE.md`, the root `CLAUDE.md`'s Physics, the Hub's physics page (a World bounds section with the entity's bounds and the actions, the scene JSON key, the key APIs, `aek:covers`), its scenes and assets page (the feature manifest names `worldBounds`) and characters page (Falling out of the level), the gather `CLAUDE.md` (physics' schema part; its list of parts had left out two), the readme (world bounds moved from the Roadmap into Features), and p102 marked done (`_DONE_p102_physics-world-bounds.md`) with its As built lists.
- The physics worker test harness's fake `self` carries `performance`: Rapier's step reads its clock through it, so any `STEP` in `PhysicsWorkerRequests.test.ts` made Rapier panic with `unreachable` (on `main` too: no test stepped there before).
- The layout check's and the module side effects test's tree-wide tests have a 30 s timeout: about 2 s alone, they ran past the 5 s default under the full suite's load.
- The bundle, API and docs baselines recorded, with the previous merge's `kernel/assets` names (`AssetPropsDiff.ts`, `ImportPhysicsGroups.ts`) and its embed bundle sizes, which it didn't record.

## 2026-11-21 — issue-fixing-20261120 (i010, i020, i030, i040, i050, i060, i170, i180)

Eight issues fixed. VSM shadows no longer draw stripes down a slope facing the sun that nothing shadows (i010). It was the receiver shadowing itself: under VSM three draws every shadow receiver into the map, and its blur stores the depth's mean in half floats, whose rounding (2⁻¹¹ at depths 0.5..1, where a sky light puts the ground under the camera) outgrew the `MEDIUM` preset's bias. And a GLB the asset pipeline quantized (its default meshopt encode) now gives the same geometries as the unquantized file (i020): a mesh made from an imported geometry's id was drawn at the size and place of its quantized positions, a mesh node with children lost its id and its custom props, and two identical meshes lost the second one's id. The positions upload as 32-bit floats now (the download is unchanged). And an imported file with several bodies but no `index` custom props gets all of them (i030): only the first node with a `rigidType` got a body, the others were drawn but never moved or collided, and nothing said so. And a component added to a deleted entity is ignored (i040): it was stored where no delete would clear it, and in `TYPED_ARRAY` storage a stale id's transform write could take a live entity's transform. And `createMaterial` and `createGeometry` with an id that's taken say so in the debug env when the call's props differ (i050): they return the registered asset and ignore the props, as before, so two scenes giving one id other props drew the second with the first's. And `persistent: true` on an entity keeps it on a scene switch (i060): `createEntity` never added the `PERSISTENT` component for it, so a camera, light, mesh or instanced pool given the flag was deleted anyway; a scene JSON's persistent entity is now created once and reused by every later load. A scene JSON with a persistent entity and no app id fails the gather; none in the repo has one. And `yarn verify:scenes` reports a scene whose first load failed in seconds, with the load's error, instead of waiting out its 180 s and calling it a slow load (i170). And the test bridge's `focusDebuggerControl` focuses a property grid button in a labelled row by its own text, not the control after it (i180).

### Engine 6.21.0 (Sunset)

**Added**

- `ImportedGeometryInfo.isDequantized` (`aekasha`): the geometry's positions were quantized by the asset pipeline and the import made them floats again, so they're only within the encode's precision of the source's. The Assets tab's geometry info window shows it.

**Fixed**

- A quantized GLB's geometry used by its id (a scene's or a `*.mesh.json`'s `geo`, `createMeshEntity({ geo })`, a scatter item) is in its node's space, as an unquantized file's (i020). The import reads the dequantization the asset pipeline records on each node (`aekQuantization` in its extras) and puts it back into the positions, as floats (morph targets and prebuilt LOD levels too, the chain's extent scaled), and out of the node's transform or its GPU instances' matrices; normals and UVs stay quantized. `spawnImportedAsset` draws the same as before. A file another tool quantized imports as before.
- A mesh node with children keeps its geometry id and custom props when quantized (`door_left`, not `door_left_1` without its collider props): `quantize()` moves its mesh into a new child node, whose name, props and parent path the import now takes from the node. A file whose only root is such a node isn't unwrapped as the import root.
- Two glTF meshes with the same accessors (identical meshes an encode's `dedup()` joined) each get their own geometry and id, sharing the attributes: three's GLTFLoader gave them one geometry, registered under the first node's id only.
- A point cloud (`aekScatterPoints`) and an `IMPORTED` scatter's GPU instances from the asset pipeline's default encode are read, not refused; a terrain block still refuses quantized positions (`isDequantized` too: a neighbour's edge wouldn't meet exactly). The scatter refusals' messages name a file another tool quantized.

- `spawnImportedAsset` gives each node with a `rigidType` and no `index` custom prop a body of its own (i030); before, the nodes without an `index` were one group, so only the first got a body and the others no physics at all. The physics nodes with neither join the file's one such body, as before; with several such bodies they join none. Each physics node left without a body now logs a warning naming the import and the node: those colliders, a second `rigidType` in one `index` (still one body per `index`) and a group without a `rigidType`. The spawn's `merge` leaves out only the nodes of a group whose body moves: before, one moving body without an `index` kept every node without one out of it.

- Under `VSMShadowMap` a shadow preset's depth bias is at most −0.0005 (one half-float step at depths 0.5..1), for `createLightEntity`'s lights and the sky lights: `MEDIUM` (−0.0002), `HIGH` (−0.0001) and `ULTRA` (−0.00005) take −0.0005 there, `LOW` had it, PCF keeps the presets as they were, and a light's own `shadowBias` isn't limited. On terrainGallery's ramps the stripes went (each a correct 1.000 against the shot without shadows, from 0.946) and the cliff wall's contact shadow stayed the same; `largeWorld` (its sun on `HIGH`) is unchanged within its run-to-run noise. The sky box tab's default bias shows the same value.

- `ECSWorld.addComponent` and `ECSWorld.commitTransform` ignore an id that isn't alive (i040): before, `addComponent` stored the data and ran the type's `onAddComponent` hooks for a deleted entity, where it stayed until its slot's next entity was deleted, and in `TYPED_ARRAY` storage a stale id's `TRANSFORM` write (either call) after its slot was reused took the new entity's place in the store, so the live entity's `TRANSFORM` read `undefined`. The debug env warns, naming the world, the entity and the component type.
- `createCharacter` rejects, naming the visual, when the visual's entity is deleted while its body is created (a scene exit during a `WORKER_THREAD` create; i040), and `createDynamicCharacter` then disposes the brain it made: before, the character was left on the deleted entity with its brain's action map, and `createDynamicCharacter` threw from finding no body.

- `createMaterial` and `createGeometry` warn in the debug env when an id is registered already and the call's props differ from those it was created with, naming them (`type`, `params.color`; i050): the registered asset is still returned and the props ignored. A texture compares by its id (so a scene's material, created with its textures resolved, matches code giving their ids), a colour by its hex, a vector by its components, a TSL node by identity; `debugData` is skipped. An id `saveMaterial` or `saveBufferGeometry` registered warns too (it has no props to compare). `getGeometryRegistry()`'s entries keep their creation props (`props`), as the material registry's do.

- `entityOpts.persistent` adds the `PERSISTENT` component at creation (`ECSWorld.createEntity`, so every `create*Entity`, an instanced pool's meshes and the instances `spawn` makes with it; i060): before, only lines, instance sets and a light's target entity read it, and a scene switch deleted the rest. A scene's JSON camera, light or mesh with it is created on the first load and reused by every later one (the live `PERSISTENT` entity with its app id; a reused camera with `active` is made active again): its first load's props stay, a later scene's or save entry's aren't applied. Code that creates a persistent entity on every visit gets another each time.
- `createCameraEntity` and `createLightEntity` give the entity their props' `appId` (`camProps.appId`, `lightProps.appId`) over `entityOpts.appId`, as `createMeshEntity` does and the schema said: a JSON camera or light without `entityOpts.appId`, whose gathered props always carry its id (the file name by default), had a generated id, so `getCameraByAppId` and `getLightByAppId` didn't find it by that id.

- The test bridge's `whenSceneReady` resolves `{ status: 'FAILED', sceneId }` as soon as a load fails with no scene loaded before it (i170; `TEST_BRIDGE_VERSION` 8): it waited for its timeout, since a failed first load leaves no scene loaded. A load that throws before it starts (an unknown scene id) still times out.
- The test bridge's `focusDebuggerControl` focuses the control a label is inside (i180): a property grid button in a labelled row, named by its row's label and its text, was looked for by its text alone, and the bridge focused the first control after it in the pane (the showcase's "Rain shower" pressed "Dry"). The results are unchanged (`TEST_BRIDGE_VERSION` 8).

### App 1.33.1 (Preschooler)

**Changed**

- terrainGallery's `NO_SHADOWS` stays, now as the measurement mode's condition (the handbook's GPU tables are without a shadow pass), not as i010's workaround.
- `p371MergeKit` takes the default (quantized) mesh encode again: i020's workaround is gone.
- The quantized GLBs are encoded again with the dequantization recorded: `p371MergeKit`, `testImport` (`box01.glb`, whose box in `sceneTestECS` is now its own 1 m size, not 2 m), `showcaseBunker` and its leaks, and the decal sets of `terrainBlockTest` and `terrainShowcase`.

### Project

**Changed**

- The docs: i010 closed (`docs/issues/_DONE_i010_vsm-stripes-on-unshadowed-slopes.md`, with its cause and the measurements), the texture sets handbook's troubleshooting line, the sky box's and texture sets' `CLAUDE.md`.
- i040 closed (`docs/issues/_DONE_i040_ecs-components-on-deleted-entities.md`, with the scan of the callers), the ECS and characters `CLAUDE.md` and the Hub's ECS guide (Entities).
- i050 closed (`docs/issues/_DONE_i050_create-with-a-taken-id-ignores-props.md`, with the scan of the scenes' ids), the Hub's scenes and assets guide (an asset id is one asset across every scene), `hub/CLAUDE.md` and the Hub authoring handbook.
- i060 closed (`docs/issues/_DONE_i060_entity-persistent-flag-not-applied.md`): the gather fails on a scene's persistent camera, light or mesh without an app id, and a streaming scene's cut keeps a persistent mesh or light in the base; the Hub's ECS and scenes and assets guides, the ECS, scenes and instancing `CLAUDE.md`.
- The asset pipeline records each quantized mesh's dequantization (i020, `devTools/assetPipeline/gltfQuantization.ts`): around `meshopt()` and `quantize()`, in the extras of every node using the mesh, with where `quantize()` put it (the node, a new child node or the GPU instances). Its format version (`GLTF_QUANTIZATION_FORMAT_VERSION`) is in a quantizing encode's cache key only, so those GLBs encode once more. The run's VRAM figure, which the budgets read, counts those positions as floats. The LOD chain step reads a moved mesh's node's extras.
- The docs: i020 closed (`docs/issues/_DONE_i020_quantized-glb-geometry-by-id.md`, with the fix and the two cases the scene run found), the asset optimization and terrain scatter handbooks, the Hub's LOD page (an `IMPORTED` scatter's import needn't be lossless), the asset pipeline's and instancing's `CLAUDE.md`.
- i170 closed (`docs/issues/_DONE_i170_scene-runner-waits-on-a-failed-load.md`): the scene runner fails a run whose first load failed at once, "the scene "<id>" failed to load" with the load's error under it, and goes on; `instanceStressPage.ts` names a failed load too. The debug and verify `CLAUDE.md`.
- i180 closed (`docs/issues/_DONE_i180_test-bridge-focus-labelled-grid-button.md`), with the bridge's first unit test (`_dbg__TestBridgeDebugger.test.ts`); the debug `CLAUDE.md`.

## 2026-11-20 — p311_sky-box-ktx2-cube-textures

Sky box KTX2 cube textures (p311): a sky box's cube map can be one KTX2 file or a cube texture asset that the asset pipeline encodes from six images, instead of six PNGs. On scene01's desert dunes sky, the download goes from 22.6 MB to 0.64 MB (ETC1S, 1024 per face) and the main thread's upload from 160-190 ms to under 3 ms, and the environment map baked from it from 268 MB of GPU memory to 67 MB. Pre-filtered cubes (the plan's Phase 3) were dropped on Phase 0's figures: the runtime bake they'd save costs less than what the KTX2 cubes cut. Nothing breaks.

### Engine 6.20.0 (Sunset)

**Added**

- A cube texture asset: `faces` on a `*.texture.json` (`TextureAssetSchema`, `aekasha/schemas`), six sources in the order +x, −x, +y, −y, +z, −z, each what `fileName` takes, in place of `fileName` or `pack` (the schema refuses two of the three, and with `faces` any `texOpts.flipY` and `optimize.alphaCoverage`). The asset pipeline encodes it as one KTX2 cube, which `loadTextureAsync` loads as a `CompressedCubeTexture`.
- A `CUBE_TEXTURE` sky box base takes one `.ktx2` cube as `file` (its mips, filter and colour space kept; `colorSpace` replaces the colour space), or a lone `textureId`: a cube texture asset, which a scene listing the sky box loads with its own textures. `SkyBoxDef`'s base has `file`, and `fileNames` is optional: one of `fileNames`, `file` and a lone `textureId` is needed. A texture that isn't a cube (a KTX2 without six faces), or a `textureId` nobody registered, is reported and shows black, as a failed load does.
- `TextureProps.__sourceUrls` (development data only): a cube texture asset's six faces, which `loadTextureAsync` loads as a six-image cube when the pipeline has no output for it (with a warning) or under the Assets tab's "Load source files".

**Changed**

- The sky box tab's base folder shows `File` for a KTX2 cube and `Files` only for a cube of six images.

### App 1.33.0 (Preschooler)

**Added**

- scene01's `desertDunesKtx2` sky box: the desert dunes cube as the cube texture asset `desertDunes` (its six 2048 PNGs, encoded as one ETC1S KTX2 at 1024 per face, 637.5 KB), switched to in the sky box tab. scene01's default stays the PNG cube, so its scene runner snapshot is unchanged.

### Project

**Added**

- The asset pipeline encodes cube textures (`devTools/assetPipeline/textureCubes.ts`): the six faces (square, of one size) fit to the slot's `maxSize` (1024 by default), `ktx create --cubemap`, stored unflipped, output `<json path>.cube.<hash>.ktx2` with its lock entry. A cube defaults to ETC1S (`settings.ts`' `CUBE_LEVEL`, after the profile: only the JSON's own `optimize.textures` names another codec), codec `none` is refused, and the VRAM figures and budgets count six faces. A cube is KTX2 only: with optimization off it has no output, and `yarn build` fails on one a shipped scene uses, even with `AEK_ASSETS_ALLOW_UNOPTIMIZED=true`.
- The gather: a scene's texture closure adds the cube texture a listed sky box names by `textureId` alone, checks a cube's faces (`checkCubeSources`), and writes its faces' URLs into the development data (`__sourceUrls`).
- The docs: `docs/techniques/asset-optimization.md`'s Cube textures with Phase 0's measurements, the Hub's sky box page (A cube map), asset optimization page (Cube textures) and scenes-and-assets page, the sky box's, asset pipeline's and gather's `CLAUDE.md`, and the readme's sky box and asset optimization lines.

**Changed**

- The baselines: the API's and the docs' (the internal `resolveCubeSourceUrls`, documented) and the bundles' (the sky box feature +0.3 KiB gzip in the app's first download, the embeds' main chunks about 0.1 KiB).
- The plans: p311 done (Phases 0-2 and 4; Phase 3, pre-filtered cubes, dropped).

## 2026-11-20 — p310_terrain-preview-scenes

Terrain preview scenes (p310, the last plan of the terrain texturing epic p301): the terrain work put together and measured. A new scene, `terrainShowcase`, has a coast, an alpine slope and wetlands built in Blender with the toolkit's add-on, a block generated from rules and a concrete bunker, each with its scatter and decals, under a day-night sky and weather that rains, dries and snows, walked by a player who leaves footprints. `terrainGallery` is complete: a row per technique, camera presets per game type and a measurement mode, whose figures (WebGPU, 1920 × 1080) fill the handbook's decision matrix and every technique page. A new Hub example places a generated terrain block with its collider. The add-on paints a second splat map, two wet responses and the structure leak decals are corrected, and nothing breaks.

### Engine 6.19.1 (Sunset)

**Changed**

- Two categories' wet response in `TEXTURE_SET_WET_RESPONSES` (`aekasha/schemas`), judged against CC0 photos of wet ground: `SNOW.wetDarkening` 0.25 → 0.45 (wet snow greys toward slush, 15 % darker soaked instead of 8 %) and `GRASS.wetRoughness` 0.35 → 0.55 (wet grass stays rough, its water beading on the blades, instead of a glossy film). A set's own `surface` still overrides them; the gather writes the new values into every snow and grass set without one.

### Toolkit 3.8.0 (Gibbous)

**Added**

- The Blender add-on 1.2.0's second splat map: New Splat Map takes the map (`Layers 1-4` makes `<id>_splat0`, `Layers 5-8` `<id>_splat1`, with the `RGBA` layout), and the block's preview material draws layers 5-8 from the second, so a block is painted with eight layers over its base as the terrain material's two splat maps read them.

**Fixed**

- The add-on's Export Block skipped a block image that wasn't loaded (a splat map saved as a file and not drawn since, eg. in a reopened `.blend`) without a word, so the second map and its stub weren't written. It reads the pixels first now, and warns of an image without any.
- The `decalsStructure` atlas's leak cells (`leak01`-`leak03`) were nearly transparent: their opacity came from ambientCG height maps that are almost black, remapped over their full range. Their recipes remap the range the streaks use (0-0.05, 0-0.09, 0-0.02), and the atlas's `albedoAlpha` is encoded again: the leaks show as dark drips.

### App 1.32.0 (Preschooler)

**Added**

- The scene `terrainShowcase`: `showcaseCoast` (dunes, a cliff band and a beach to the sea, vertex colour splatting, the cliffs triplanar by slope, the shoreline's wash, pebble and rock scatters, tyre tracks), `showcaseAlpine` (a ridge, a rock scarp and a frozen pond, two splat maps and a snow rule, sparse sampling, Blender-scattered boulders with colliders, ice cracks), `showcaseWetlands` (a channel, puddle hollows and a ford, a painted regional wetness, leaf litter, ruts and mud splatters), `showcaseProcedural` (a `rulesTerrain` block of four of the Alpine's sets, rocks and boulders scattered on its scree) and `showcaseBunker` (a bunker and a wall in a structure material, their wear painted in Blender, leaks, box colliders, an occluder of the rain); the sea at the water level, a day-night sky and a third-person player stamping footprints into a pool on the block under it. Its tab: the blocks (the player put on one), the weather's scenarios (Rain shower, Dry, Snowfall) with their GPU cost, the day playing, and every block's debug view and quality tier, the procedural block's rules on the CPU or in the shader. Its blocks are built by `devTools/blender/buildShowcaseBlocks.py`.
- `terrainGallery` completed: the B Packing row (three sets in each packing, with a time of day slider), the structures' leak decals, the footprint pad (click to stamp, dry or wet), the Orientation block, signposts over the rows and a Rows list, camera presets per game type (first and third person, top-down, isometric, side view, a flyover) and a measurement mode: a block alone in its own pose or a preset's, the frame's GPU ms and draws with it hidden and at each quality tier, a row in turn, the handbook matrix's runs, the table copied with the machine (WebGPU).
- The example scene `exampleTerrain`: a generated `rulesTerrain` block with its heightfield collider and procedural rocks on its scree, and balls dropped on it (Space or the pad's south button).
- The Hub images of `terrainShowcase` (its first), `terrainGallery` (saved again) and `exampleTerrain`; `terrainShowcase` joins `OTHER_HUB_SCENES`.

**Changed**

- `terrainBlockTest`'s Blender orientation block moved to the shared `src/app/terrainBlocks/terrainBlockTestBlender/` (its ids kept): the gallery shows it too.
- The gallery's GPU frame sampler is in `src/app/shared/_dbg__gpuFrameMeasure.ts`, shared with the showcase, and counts the frame's draws; the Procedural row's and the Live block's measurements use it.
- `terrainGallery`'s scene runner snapshot changes (the new rows, and its snow and grass blocks where they show wet).

### Project

**Added**

- The handbook's measured figures: `docs/techniques/README.md`'s matrix gets its texel density cells and a second table per game type (the far surface, the weather, scatter and decals, the measured cost from its camera), what the measurements changed, a Static dressing note, a Start here path and How the figures are measured; every technique page's Performance section gets the gallery's figures beside p305's, and `wet-dry-surfaces.md` its reference photos and the showcase's weather costs. The pages' Template file sections name the showcase's blocks as worked examples, and `terrain-blocks-blender.md`, `terrain-splat-map.md`, `terrain-scatter.md`, `terrain-decals.md` and `structure-materials.md` the steps the showcase's build corrected.
- The Hub: the terrain page's intro panel is the showcase, with a Where to start section (the handbook's reading order and the matrix's figures) and the gallery's panel in its Debugging; the example page `examples/terrain/`, linked from the terrain and toolkit pages.
- `devTools/blender/buildShowcaseBlocks.py` (the showcase's blocks and the bunker, in a background Blender through the add-on's operators); `yarn verify:blender` checks the second splat map and its export from a file.
- `terrainShowcase` in the scene runner (`debugger` configuration included; `terrainGallery`'s recorded again).
- The issue [The test bridge's `focusDebuggerControl` focuses the next control for a property grid button in a labelled row](docs/issues/test-bridge-focus-labelled-grid-button.md) (open, with the fix).
- The root `CLAUDE.md`'s Terrain section (covered by the Hub's terrain page), the terrain feature's verification scenes, `hub/CLAUDE.md`'s `OTHER_HUB_SCENES`, and the readme: a terrain highlight with the showcase's picture, the example "Place a terrain block", the showcase and the gallery's rows.

**Changed**

- `sbp.config.ts`: the app's initial download 403 → 411 KiB, `assets/index.js` 399 → 407 KiB and the `app` group 19 → 27 KiB. It's production scene data, which every scene puts in the first download: `terrainShowcase`'s 6.5 KiB and `exampleTerrain`'s 1.5 KiB gzip, about 1 KiB other groups' drift; no terrain code is in the first download.
- `buildTerrainTemplates.py` runs its `main()` only as the script, so `buildShowcaseBlocks.py` imports its helpers; the layout rules' app asset folders include `terrainBlocks`.
- The baselines: the bundles.
- The plans: p310 done, and with it the terrain texturing epic p301; their open follow-ups (structures placed with their block, snow on scatter rocks, Git LFS for the terrain binaries) in `p990_follow-ups-from-done-plans.md`.

## 2026-11-19 — p309_terrain-decals

Terrain decals (p309, part of the terrain texturing epic p301): tyre tracks, cracks, stains, scorch marks, leaks and footprints as small meshes UV'd into a decal atlas and drawn over the ground in a decal material that gets wet with it, its ruts and prints filling with water first. A new asset, `*.decalSet.json`, is an import's meshes drawn as decals: made in Blender with the terrain add-on's new decal tools and spawned with their terrain block. The toolkit brings two decal atlases (ambientCG scans and cells baked by nine decal generators), the decal material, and runtime decal pools that stamp footprints, tyre ribbons and trails onto a block's own grid, or decals onto any mesh, as one render object a pool. Meshes get a `renderOrder`. The handbook gains its decals page and a Blender template, the Hub the terrain page's decals. Nothing breaks, and the template's first download is unchanged.

### Engine 6.19.0 (Sunset)

**Added**

- The decal set asset, `*.decalSet.json` (the `terrain()` feature's; its schema on `aekasha/schemas`: `DecalSetAssetSchema`, `DecalSetAsset`, `DecalSetDef`, `DECAL_SET_DEFAULTS`): `importedAsset` (its meshes are the decals: planes UV'd into a decal atlas's cells with a second UV set, `uv1`, 0..1 over each decal), `material`, `renderOrder` (default 10) and `receiveShadow` (default true). A scene lists the sets its code spawns in `decalSets` (the manifest names `terrain`); a terrain block names its own in `decals`.
- `spawnDecalSet(id, { transform?, appId? })` and `getDecalSet(id)` (`aekasha/terrain`): the set's meshes in its material at its render order, never casting shadows, without physics; a node with physics custom props or GPU instances is skipped with a warning, one without `uv1` warned of. Resolves `null` when the scene was left meanwhile. Types `DecalSet`, `SpawnDecalSetOpts`, `DecalSetDef`.
- Terrain blocks spawn their `decals` last, at their place (`block.decalIds`, deleted by its `dispose()`).
- `MeshProps.renderOrder` and a mesh JSON's `props.renderOrder`: the mesh's draw order within its pass (default 0), kept through its LOD's level swaps and fade copies. The bands: terrain 0, decals 10, other transparents 20 and up.
- `sourceOnly` on a `*.texture.json`: a texture that's only an atlas cell's or an array layer's source. The asset pipeline doesn't encode it on its own, and the gather fails a scene, material or texture set naming it.

### Toolkit 3.7.0 (Gibbous)

**Added**

- The decal atlases `decalsGround` (2048², 14 cells: `tireTracks` and `asphaltDamage` from ambientCG, and `crack`, `mudSplatter`, `wetPatch`, `stain01`, `stain02`, `scorch`, four footprints, `leafPatch`, `iceCrack` generated) and `decalsStructure` (2048 × 1024: `leak01`-`leak03` from ambientCG, and `formworkMarks`, two cracks and two stains generated), in the `DECAL` packing: `albedoAlpha` (sRGB albedo, opacity) and `normalRough` (normal XY, roughness, a puddle mask). Each cell's `data` gives its `physicalSize`, `tileAlong` and opacity source, and a generated cell's recipe (`generator`, `seed`, `params`). The ambientCG decals are source folders fetched by `yarn fetchTextureSources`, packed by `sourceOnly` recipes; `CREDITS.md` lists them.
- `setupDecalMaterial` (`aekasha/toolkit/terrain`, type `DecalMaterialInputs`) and the materials `decalsGround_blend`, `decalsGround_cutout`, `decalsStructure_blend`, `decalsStructure_cutout`: any cell of the atlas at the mesh's UV, `BLEND` (transparent, sorted) or `CUTOUT` (alpha-tested, alpha to coverage), a polygon offset on both, an edge fade by `uv1`, wet by the surface conditions with puddles that fill the puddle mask first, frost, rain ripples and an optional snow set; `tint`, `opacity`, `normalStrength`, `roughnessScale` and the wet response as inputs.
- Runtime decals (`aekasha/toolkit/terrain`): `createDecalPool(opts)`, a `BATCHED` merge group of up to `maxDecals` decals (128) drawn as one render object, recycling the oldest (its last `fifoFade` fading out by place); `spawnDecal(pool, opts)`, a patch of a terrain block's own grid under the decal, so it follows the block exactly; `spawnRibbonDecal(pool, opts)`, a strip along a path, its cell repeating along it and its ends faded in metres; `createDecalTrail(pool, opts)`, a ribbon stamped every `segmentLength` behind a moving point; `spawnMeshDecalAsync(pool, opts)`, three's `DecalGeometry` on any plain mesh, loaded with its first call. Lifetimes fade by time; a cell list and a missing rotation draw from the named stream `decals`. Measured: 128 footprints and 64 track segments are 2 render objects, the CPU frame 0.75 ms against 1.74 with a mesh per decal (WebGPU), the batch's buffers the same after 10 minutes of spawning. Types `CreateDecalPoolOpts`, `DecalPool`, `SpawnDecalOpts`, `SpawnRibbonDecalOpts`, `CreateDecalTrailOpts`, `DecalTrail`, `SpawnMeshDecalOpts`.
- Decal generators: `defineDecalGenerator(def)` (a TSL graph's albedo, opacity, height, roughness and optional puddle mask and normal, packed into the `DECAL` slots) and `bakeDecalGenerator(opts)` (both slots in one bake, the surface bake's controls), and nine: `decalCracks`, `decalStain`, `decalScorch`, `decalMudSplatter`, `decalFootprint` (`shape` `BOOT`, `BARE`, `PAW`, `SNOW_BOOT`), `decalWetPatch`, `decalIceCrack`, `decalLeafPatch`, `decalFormwork`. Types `DecalGenerator`, `DecalGeneratorDef`, `DecalOutputs`, `DecalBuildContext`, `BakeDecalGeneratorOpts`, `BakedDecal`.
- A `choice` param for surface and decal generators (`SurfaceChoiceParam`): a build-time string among its options.
- The Blender add-on 1.1.0's Decal Sets panel: Add Decal Set, Add Decal (a quad, or a strip along its own path for a cell that tiles, UV'd into its cell with a second UV map, subdivided and shrinkwrapped onto the block) and Export Decal Set (the GLB and its JSON stubs); the template `terrain/blender/terrain_decals.blend`.

**Changed**

- The terrain scatter's block surface reader is shared with the decals (`terrain/blocks/BlockSurface.ts`, internal).

### App 1.31.0 (Preschooler)

**Added**

- `terrainGallery`'s decals: the Decals row (both atlases' slots, each cell outlined and named), the Decals stage (every cell on a mud block and a concrete wall, `BLEND` beside `CUTOUT`) and, from its tab, the bake bench for the decal generators (a cell baked from its data as decals on wet mud, its seed and params edited, its data copied and its PNGs exported); the tab's Decals sections have the weathers, the cameras at 1, 50 and 200 m and switches for the polygon offset and the edge fade.
- `terrainBlockTest`'s decal block: a Blender block with a ridge and its decal set (two tyre tracks over the ridge, an asphalt damage and a crack), and a seeded walk stamping boot prints and cart tracks into two runtime pools (`?tbtDecals=blend|cutout|off`, `?tbtDecalRate`, `?tbtDecalFifoFade`), with its tab's Runtime decals pane.

**Changed**

- `terrainGallery`'s ground is 6 m wider for the bake bench, so its scene runner snapshot changes.

### Project

**Added**

- The handbook's `docs/techniques/terrain-decals.md`: mesh decals in a forward renderer, what fits which game, the cost (`BLEND` against `CUTOUT`, draws, spawns, VRAM, the measured pools), the `DECAL` maps and your own decals, the Blender steps and export, decal sets and runtime pools, every parameter, the variations and the pitfalls; the index's row.
- The Hub: the terrain page's decals section, the asset types table's missing four (`*.mergeMaterial.json`, `*.terrainBlock.json`, `*.scatter.json`, `*.decalSet.json`), the rendering page's draw order, the toolkit page's decals, the merging page's pools.
- `yarn fetchTextureSources` takes source folders (a `source.json` without a set beside it, an `opacity` map type); the asset pipeline skips `sourceOnly` textures; the gather's decal sets (`devTools/gather/decalSets.ts`).
- `yarn verify:blender` checks the add-on's decal tools; `devTools/blender/buildDecalTest.py` makes `terrainBlockTest`'s decal block; the bench `devTools/bench/terrainBlockTestDecals.ts` measures the runtime pools (render objects, draws, the CPU frame, the buffers over time, WebGL2's GPU time with its own timer queries).
- The issue [A killed verify or bench run leaves its headless Windows Chrome rendering on the GPU](docs/issues/verify-chrome-left-running.md) (open, with the workaround).

**Changed**

- `FeatureFactories.test.ts`' timeout is 30 s: it imports every feature entry and timed out under a full run's load.

## 2026-11-18 — p308_terrain-scatter

Terrain scatter (p308, part of the terrain texturing epic p301): pebbles, rocks, boulders and leaf litter on terrain blocks, drawn as static instances in cells with no entity per instance and no per-frame cost. A new asset, `*.scatter.json`, names the items and the source that places them: a generator (the toolkit's `terrainScatter`, which follows a block's painted layers, slope and height), Blender's Geometry Nodes exported as GPU instances or as a point cloud, which the glTF import now reads, or a list. A terrain block spawns its own scatters, seeded by the world seed and its grid place. The toolkit brings procedural and scanned rocks, a rock material that draws the ground's own texture set and gets wet with it, and leaf litter cards. The handbook gains its scatter page and a Blender template, the Hub a static instances section and the terrain page's scatter. Nothing breaks.

### Engine 6.18.0 (Sunset)

**Added**

- `createInstancedMeshEntity(props, opts?)` (`aekasha/instancing`): one entity of a whole `InstancedMesh` whose instances don't move, made with `createMeshEntity`'s steps (the registry refs, the root scene, the shadows, the transform, `preWarm`, the LOD), `instances` (placements or a `Float32Array` of matrices) and `colors` (`instanceColor`) copied, its bounds over every instance. With a `lod` the whole mesh switches levels and hides by its own screen size. Type `InstancedMeshEntityProps`.
- `createStaticInstances(opts)`: many static instances split into cells of `cellSize` (16 m) on the ground's grid, each cell such an entity at its centre, culled, switched and hidden by its LOD as a whole; returns `{ entityIds, count, dispose() }`. Types `CreateStaticInstancesOptions`, `StaticInstances`.
- The scatter asset, `*.scatter.json` (the `instancing()` feature's; its schema on `aekasha/schemas`: `ScatterAssetSchema`, `ScatterAsset`, `ScatterDef`, `ScatterItemDef`, `ScatterPlacementDef`, `ScatterSourceDef`, `ScatterColliderType`, `SCATTER_DEFAULTS`, `SCATTER_SOURCE_TYPES`, `SCATTER_COLLIDER_TYPES`, `SCATTER_COLLIDER_WARNING`, `instancingSchemaPart`): `items` (a geometry, a material, a `weight`, the shadows and a `collider`, `CONVEXHULL`, `BALL` or `NONE`), a `source` (`PROCEDURAL`: a registered generator with its `params` and `seed`; `PLACEMENTS`: a list relative to the target; `IMPORTED`: an import's GPU instances and point clouds, by node name globs), `cellSize` and `lod`. A scene lists the scatters its code spawns in `scatters`; a terrain block names its own in `scatter`. The scene's manifest names `instancing`, and `physics` for a collider item.
- `spawnScatter(id, { target?, appId?, world? })` and `getScatter(id, sceneId?)`: each item's instances as static cells, a `FIXED` collider per instance of a collider item (through `physics()`, its code loaded with the first; without the feature a warning and none, past 200 a target a warning), resolving `null` with nothing kept when the scene was left meanwhile. Its seed mixes the world seed (`getRandomSeed`), the target's grid place and the scatter's id, so every block gets its own placements, the same on every visit and in any load order. Types `SpawnScatterOpts`, `SpawnedScatter`, `ScatterTarget`.
- `registerScatterGenerator(id, fn)`, `unregisterScatterGenerator(id)` and `getScatterGenerator(id)`: a generator gets the scatter's params, seed, items and target and returns world-space matrices, items and colours. Types `ScatterGenerator`, `ScatterGeneratorInput`, `ScatterGeneratorResult`.
- Terrain blocks spawn their `scatter` ids after their collider, on the block's mesh (`TerrainBlockSchema`'s new field; the block's `scatterIds` holds their cells and colliders, deleted by its `dispose()`).
- The glTF import reads GPU instances (`EXT_mesh_gpu_instancing`): such a node's instances (and their `_COLOR_0`) are in the manifest (`ImportedGeometryInfo.instances`, type `ImportedInstances` on `aekasha`) and transferred from the assets worker, and `spawnImportedAsset` draws them as static cells (`instancing()` registers the import extension's `spawnInstances` member; without it the node warns once and draws its geometry once). A node with the custom prop `aekScatterPoints` (or a points node under one) is a point cloud whose `_ROT`, `_SCALE` and `_ITEM` attributes, in Blender's axes, are read into instances (`ImportedAssetManifest.pointClouds`, type `ImportedPointCloudInfo`); quantized positions or a wrong-sized attribute refuse it with a warning. `ImportedGeometryInfo.meshName` is the glTF mesh's name.

**Changed**

- The glTF extraction is out of the main chunk: `lod()`'s install reached it through `getGLTFPrimitiveKey`, which has a module of its own now. The template's first download shrinks 1,587 B gzip (`assets/index.js` 421,971 → 420,384 B): `_engine/kernel/assets` 13.7 → 11.8 KiB, `_engine/features/instancing` 4.6 → 4.8 KiB (the scatter generators' registry). `StaticInstances.js` (1.2 KiB) loads with the first imported GPU instances, the scatter's spawn and colliders with the first scatter; every build carries the import extension's new member (22 B in the banner's).
- A lone point or line node is no longer taken for Blender's empty wrapper root by the import.

**Fixed**

- [No public way to make an entity of an `InstancedMesh` with static instances](docs/issues/no-public-instanced-mesh-entity.md): `createInstancedMeshEntity`. `lodShowcase`'s static cell lane uses it.

### Toolkit 3.6.0 (Gibbous)

**Added**

- `registerTerrainScatter()` (`aekasha/toolkit/terrain`, `terrain/scatter/`): the `terrainScatter` generator, its code loaded with its first scatter. Poisson-disk candidates `minSpacing` apart over a block (inset by half the spacing, so neighbours keep it across their seam), kept by `density` × a mask of the block's terrain material's layer weights (its vertex colours, splat maps and rules, evaluated on the CPU), slope and height ranges and a clustering simplex noise that continues across blocks; each placed on the mesh's own triangle, tilted toward its normal (`alignToNormal`), sunk (`sink`), scaled and darkened (`tint`). About 4 µs a candidate on the main thread (a dense 64 m block at 0.4 m: about 70 ms).
- `generateRock(opts?)` (`aekasha/toolkit/geometry`): a seeded scatter rock, an asteroid without craters, squashed, stretched and cut flat, its origin at its base's centre; kinds `PEBBLE` (80 triangles), `ROCK` (320), `BOULDER` (1,280) within `ROCK_TRIANGLE_BUDGETS`. `saveRockGeometries({ kinds? })` registers `rockPebble_a..c`, `rockSmall_a..c` and `boulder_a..b`. Types `RockKind`, `RockOptions`, `GeneratedRock`.
- `generateLeafCard(opts?)` and `saveLeafCardGeometry()` (`LEAF_CARD_GEOMETRY_ID`, `leafCard`): a leaf card folded along its midrib, 4 triangles. Type `LeafCardOptions`.
- `setupRockMaterial` (`aekasha/toolkit/terrain`, type `RockMaterialInputs`) and the material `rockScatter`: a texture set on scatter rocks, the ground's own (no texture memory of their own), triplanar in the rock's own space and dual-scale anti-tiled (12 fetches a pixel on a `LITE` set), or an imported rock's own maps at its UV (`tiling: 'UV'`); a macro tint by world position, dust toward the set's average colour on top, the surface conditions' wetness and frost.
- The material `leafLitter`: a leaf of the `leafLitter` atlas (ambientCG LeafSet024's nine leaves, `textures/leafLitter/`, its alpha coverage kept down the mips) per instance, a share turned brown, alpha-tested with `alphaToCoverage`, wet with the ground.
- Scatter rocks from Poly Haven (CC0, `models/nature/`), decimated to the budgets with their maps still fitting: `namaqualandStones01` (pebbles `StoneA`-`E`, rocks `RockA`-`C`) and `namaqualandBoulder02` (`Boulder`), each with its maps as a texture set and its `rockScatter` material; `CREDITS.md` lists them.
- The Blender template `terrain/blender/terrain_scatter.blend`: a painted block, three rocks and a Geometry Nodes scatter of them masked by the block's `Splat`, exportable as GPU instances or as a point cloud.

**Changed**

- The terrain material's define reader and the rules are chunks of their own (`TerrainDefine.js` 8.1 KiB, `TerrainRules.js` 0.9 KiB gzip), which the block generators (now 2.3 KiB) and the scatter generator (`TerrainScatter.js`, 5.4 KiB) share.

### App 1.30.0 (Preschooler)

**Added**

- The debug scene `scatterTest`: 20,000 pebbles in 32 cells culled per cell, hand-placed boulders, a Blender scatter exported both ways and compared instance by instance, and a `rulesTerrain` block with `terrainScatter` pebbles on its rock and slabs with colliders, a box dropped on one; its load logs an error on any failed check.
- `terrainGallery`'s Scatter row: the procedural rocks and the imported ones on the two halves of one block, and leaf litter beside it, wet with the ground; its tab's Scatter section has the weather and three camera poses.
- `appECSPlugins` registers `terrainScatter`.

**Changed**

- `lodShowcase`'s static cell lane is made with `createInstancedMeshEntity`.

### Project

**Added**

- The handbook's `docs/techniques/terrain-scatter.md`: instancing and cells, what fits which game, the cost (draws, vertices, fetches, the generator, `cellSize` against `cullScreenSize`), the items, the Blender steps and export both ways, the procedural scatter with examples, every param, the variations and the pitfalls; the index's row.
- The Hub: the LOD page's Static instances section, the terrain page's scatter section, the toolkit page's rocks, materials and models.
- The issue [Static instance cells aren't light receivers](docs/issues/static-instance-cells-not-light-receivers.md) (open, read from the code).
- `devTools/blender/buildScatterTest.py` (`scatterTest`'s Blender scatter), `devTools/toolkit/buildNatureRocks.ts` (the Poly Haven rocks), `devTools/toolkit/buildLeafLitter.ts` (the leaf atlas), and `terrain_scatter` in `buildTerrainTemplates.py`.
- The gather's `*.scatter.json` (`devTools/gather/scatters.ts`, `.schemas/scatter.schema.json`).
- `features/instancing/CLAUDE.md`'s Static instances section; the root `CLAUDE.md`, `features/lod/CLAUDE.md`, `features/terrain/CLAUDE.md`, `toolkit/terrain/CLAUDE.md`, `devTools/gather/CLAUDE.md` and the readme.

**Changed**

- `sbp.config.ts`: the app's `_engine/kernel/assets` 14 → 13 KiB, the banner's and uiKit's 11 → 12 KiB.
- The baselines: `api.json` (the new exports), `docs.json` and the bundles.
- The plans: p308 done; p310 no longer waits on it.

## 2026-11-18 — p307_wet-and-dry-surface-states

Wet and dry surface states (p307, part of the terrain texturing epic p301). A new `surfaceConditions()` feature holds the weather on the ground as one global state (wetness, rain, puddle level, a water level, snow cover, temperature, drying rate and wind), simulated or set by the game, and gives materials stable uniforms to read; a second feature, `rainOcclusion()`, renders a depth map from above so the ground under roofs, trees and bridges stays dry. The toolkit's wet response turns it into a look: each layer of a terrain or structure material darkens and glosses by its texture set's own response to water, with puddles and rain ripples, streaks down steep faces, a shoreline, snow turning to slush, and frost. Texture sets gain two wet fields and per-category defaults. The handbook gains its wet and dry page and the Hub a Surface conditions page. Nothing breaks.

### Engine 6.17.0 (Sunset)

**Added**

- The `surfaceConditions({ timeSource? })` feature (`aekasha/surface`, `features/surface/`; the template lists it right after `skyBox()`): one global state of `wetness`, `rain`, `puddleLevel`, `snowCoverage` (0..1 each), `waterLevel` (a world Y, or `null`), `temperature` (°C), `dryingRate` (per minute), `wind` (`[x, z]` m/s) and `mode`. In `SIMULATED` mode rain wets, drying follows `dryingRate` × the sun × the wind, puddles fill and drain behind the wetness, and snow melts into it above 0 °C; in `MANUAL` only the app moves the values. It runs on a surface clock that stops with the app loop, stands still during a scene load and restarts at every scene; `timeSource: 'MAIN'` ignores the app loop's pause.
- Its API: `getSurfaceConditions()`, `setSurfaceConditions(values, { transitionSec? })` (linear transitions per value), `startRain(intensity, { rampSec?, durationSec? })`, `stopRain({ rampSec? })`, `getSurfaceConditionNodes()` (the state as TSL uniforms made once, so a material binds them at build and never goes stale), `getSurfaceTime()`, `setSurfaceSunSource(fn)` (the drying's sun, the sky box's `getSunElevation` in the template) and `SURFACE_WATER_LEVEL_NONE`, with the types `SurfaceConditions`, `SurfaceConditionsInput`, `SurfaceConditionsMode`, `SurfaceConditionNodes`, `SurfaceSunSource`, `SurfaceTimeSource`, `SetSurfaceConditionsOpts`, `StartRainOpts`, `StopRainOpts` and `SurfaceConditionsFeatureOpts`. Without the feature the getters return `null` and the setters throw naming it.
- A scene's `surfaceConditions` (its starting values, applied before its scene code on every visit), the feature's schema part on `aekasha/schemas` (`surfaceConditionsSchemaPart`, `SceneSurfaceConditionsSchema`, `SceneSurfaceConditions`): a scene that sets it names the feature in its manifest.
- The `rainOcclusion(opts?)` feature (on `aekasha/surface`, requires `surfaceConditions()`; the template lists it right after): a depth map rendered straight down around the camera (`size` 512, `extent` 64 m, `height` 100 m, `updateFrames` 30, `bias` 0.05 m) of what casts shadows or has `userData.rainOccluder`, rendered only once a material reads it. `getRainOcclusionNode({ position?, normal? })` (0 open sky to 1 under cover), `setRainOcclusionEnabled`, `isRainOcclusionEnabled` and `requestRainOcclusionUpdate`; types `RainOcclusionOpts`, `RainOcclusionNodeOpts`. Measured on the gallery's 512² map: 0.26 ms CPU and 0.005 ms GPU a render, about 0.01 ms CPU a frame at the default rate, 1.25 MiB.
- The debug drawer's Surface conditions tab (debug builds only): a rain shower, stop rain, dry now, soak and a snowfall; every value and the mode; the surface clock and the drying's sun and wind factors; with `rainOcclusion()`, the map's switch, update rate, status and its render's CPU and GPU time. Its icon is a new built-in, `droplet` (`aekasha/ui`'s `dropletIcon`, Bootstrap Icons' `droplet-fill`).
- Texture sets' `surface` gains `puddleResponse` (how readily water stands on it) and `dryingSpeed` (how fast it dries against the overall wetness). `TEXTURE_SET_WET_RESPONSES` (`aekasha/schemas`, with `TextureSetWetResponse`) holds each category's five wet values, which the gatherer gives a set for each one it leaves out.

**Changed**

- A texture set's missing `porosity`, `wetDarkening` and `wetRoughness` come from its category (sand 0.9 / 0.55 / 0.45, mud 0.7 / 0.6 / 0.15, …), no longer the flat 0.5 / 0.5 / 0.3 (`OTHER` keeps those). No material read them before this release.
- A texture set array's `layerParams` holds 5 vec4 a layer (was 4): the fifth has `puddleResponse` and `dryingSpeed`. `getTextureSetLayerParams` reads them by name; only code indexing the buffer itself changes.
- The template's first download grows 2,685 B gzip (`assets/index.js` 405,317 → 408,002 B): the two features (the `_engine/features/surface` group, 3.6 KiB gzip on its own) and the kernel's feature names, which every build carries (38 B in the banner's).

### Toolkit 3.5.0 (Gibbous)

**Added**

- `applySurfaceWetness(surface, conditions, opts?)` (`aekasha/toolkit/terrain`, `terrain/nodes/Wet.ts`): a dry surface (albedo, roughness, normal, relief, cavity, a regional wetness) wet by the surface conditions and its response to water (porosity, darkening, wet roughness, puddle response, drying speed): rain reaches what faces the sky, low points wet first and peaks dry first, the pores darken the albedo, a water film lowers the roughness and flattens the normal. Options: `quality` (`FULL`, `SIMPLE`), `shelter`, `heightInfluence`, `cavityInfluence`, `puddles` (in the low spots of flat ground, filling patches first), `ripples` (rain rings on standing water, two atlas taps in a branch on the rain), `streaks` (rivulets down steep faces, damp after the rain, one fetch in a branch), `shoreline` (the wash, saturated sand and a damp band along the water level, with waves), `snow` (a texture set over flat ground first, frozen or slush, its meltwater wetting the ground around; its taps in a branch on the cover), `frost` (below 0 °C, by 1 − the porosity, with a sparkle near the camera) and `rainOcclusion` (the map's node). It returns the surface and its masks. Types `ApplySurfaceWetnessOpts`, `SurfacePuddleOpts`, `SurfaceRippleOpts`, `SurfaceStreakOpts`, `SurfaceShorelineOpts`, `SurfaceSnowOpts`, `SurfaceFrostOpts`, `SurfaceSparkleOpts`, `SurfaceWetnessMasks`, `SurfaceWetResponse`, `WetSurface` and `WetSurfaceInput`.
- The terrain material's `wet` key (both routes, and a quality tier's override; structure materials too): `quality`, `heightInfluence`, `cavityInfluence`, `shelter`, `puddles` (`maxSlope`, `edge`, `patches`), `regional` (a float vertex attribute, `_wetness` by default, or the first splat map's A), `ripples`, `streaks`, `shoreline`, `snow`, `frost` and `rainOcclusion` (`NORMAL_Y`, `MAP`). Each layer's response comes from its set and is blended by the layers' weights, the far surface's too. The inputs `ripples` (a ripple atlas) and `snow` (a `{ textureSet }`), and `macro` for the puddle patches and streaks; the code route's `rippleTexture` (default `rippleAtlas`), `snowSet` (default `snow01`) and `noiseTexture` (now also for the patches and streaks). Every part compiles only when its key is there, and its numbers are uniforms.
- The `WETNESS` debug view (the pores, the film and the puddles over the checker, the snow in pale blue); `TAPS` counts the wet response's fetches, the gated ones where they happen; the texture budget counts the ripple atlas and the snow set; the colour-map bake leaves `wet` out.

### App 1.29.0 (Preschooler)

**Added**

- `terrainGallery`'s Wet/dry row: a block of each library category and a beach (`sand02` with `rocks01` on slopes), every material with `wet` (puddles in patches, ripples, snow, frost, the map) and a `LOW` tier with `SIMPLE`; the grass block's regional riverbank band, the beach's shoreline under a water plane, a concrete wall and a cliff boulder that streak, and a concrete canopy over the mud as a rain occluder. The scene's JSON starts its conditions (`MANUAL`, wetness and puddle level 0.6, water at 0.15 m); its tab's "Wet/dry row" section has the wetness, rain, puddle level, snow, temperature and water level, the row's quality and view (shaded, `WETNESS`, `TAPS`), the map's switch and each block's response.
- `src/index.ts` lists `surfaceConditions()` and `rainOcclusion()` after `skyBox()`; `appECSPlugins` ties the drying to the sky box's sun (`setSurfaceSunSource`).

### Project

**Added**

- The handbook's `docs/techniques/wet-dry-surfaces.md`: what water does to a surface, each part's cost in fetches, the maps, painting a regional wetness in Blender, both material routes, every `wet` key, the sets' responses, the conditions and the map's options, the variations for each kind of game, and the pitfalls. The index's `W` term and the texture sets page's `surface` row follow it.
- The Hub's Surface conditions page (`features/surface-conditions/`, group World) and the terrain page's wet and dry section; the documentation intro's `aekasha/surface` and `aekasha/terrain` rows; the Hub icon `droplet` (Lucide).
- `src/_engine/features/surface/CLAUDE.md` (Surface conditions, Rain occlusion map); the root `CLAUDE.md`, `kernel/init/CLAUDE.md`, the readme and the Hub's quick start, architecture and smallest build pages count sixteen features.

**Changed**

- The `aekasha/surface` alias (`devTools/aliases.ts`, `tsconfig.json`); the gather writes the scene's `surfaceConditions` and fills the sets' wet responses (`.schemas/scene.schema.json`, `.schemas/textureSet.schema.json`).
- `sbp.config.ts`: the app's initial budget 401 → 403 KiB and `assets/index.js` 396 → 399 KiB, the `_engine/features/surface` group at 4 KiB.
- The baselines: `api.json` (the new exports), `docs.json`, and the bundles (above).
- The plans: p990 gains the rain occlusion map tilted by the wind, and its weather idea points at `aekasha/surface`; p427's grounding names the API it drives.

## 2026-11-17 — p306_terrain-blocks-and-procedural-terrain-meshes

Terrain blocks and procedural terrain meshes (p306, the geometry side of the terrain texturing epic p301). A terrain block is a square heightfield grid that a scene lists and spawns as one unit: its mesh, its terrain material with the block's own inputs, and its collider, from a `*.terrainBlock.json` of the new `terrain()` feature. Blocks come from Blender, through a new add-on and seven templates, or from generators: the toolkit's terrain generator now samples its noise at the world place, so neighbouring blocks continue each other in shape and light, lays the terrain material's rules into vertex colours on the CPU, bakes a horizon AO, reads raw heightmaps, returns its heightfield collider and runs on a worker. A `HEIGHTFIELD` collider's grid layout is now one tested conversion, and the import reads a heightfield by position, which fixes colliders that missed their mesh by up to 0.2 m. The handbook gains the block workflow and generated terrain, and the p305 pages their Blender sections. Nothing breaks.

### Engine 6.16.0 (Sunset)

**Added**

- The `terrain()` feature (`aekasha/terrain`, `features/terrain/`; the template lists it last): the `*.terrainBlock.json` asset (`geometry`: an imported node or a registered generator with its `params` and `seed`; `material` and the block's own `materialInputs`, a variant per block; `grid`: `x`, `z`, `size`, `resolution`; `collider`: `HEIGHTFIELD`, `TRIMESH` or `NONE`, with `friction` and `restitution`; `shadows`), its schema on `aekasha/schemas` (`TerrainBlockAssetSchema`, `TERRAIN_BLOCK_COLLIDER_TYPES`, `TERRAIN_BLOCK_DEFAULTS`, `terrainSchemaPart` and the types), and a scene's `terrainBlocks` list as the feature's schema part (the gather writes each listed block into the scene's data and adds its import, material and textures to the scene's lists; a block with a collider names `physics()` in the scene's feature manifest).
- `spawnTerrainBlock(id, { appId? })` and `getTerrainBlock(id)` (`TerrainBlock`, `SpawnTerrainBlockOpts`): the block's mesh at `(x · size, 0, z · size)` (an imported node's transform ignored, with a warning; quantized positions refused, naming the `terrainBlock` asset profile), its collider a `FIXED` body on it, both released with the scene or by `dispose()`; a spawn whose scene is left across an `await` deletes what it made and resolves with `null`. The collider's code loads with the first block that has one, so an app without physics loads no Rapier for its blocks.
- `registerTerrainGenerator(id, fn)`, `unregisterTerrainGenerator(id)` and `getTerrainGenerator(id)` (`TerrainGenerator`, `TerrainGeneratorOpts`, `TerrainGeneratorResult`): a block's geometry from its params, seed and grid, optionally with its heightfield, maybe async.
- `toHeightfieldColliderParams({ heights, rows, cols, width, depth })` (`HeightfieldGrid`, on `aekasha/physics`): a `HEIGHTFIELD` collider's params from a row-major height grid, the layout (column-major, `nrows` cells along +z, `ncols` along +x, centred, each cell split along (row + 1, col)–(row, col + 1)) pinned by raycasts against Rapier.

**Changed**

- An imported `HEIGHTFIELD` node is read by position, not vertex order: each vertex to the grid point under it, so Blender's and three's row orders, non-square grids and quantized, reordered (meshopt, Draco) meshes all work. It skips the collider, naming the node, for a vertex off its grid line (over 1 % of the spacing), a grid point with no vertex, or duplicates whose heights differ; a grid not centred on its node gets the offset as the collider's `translation`; it warns, counting them, for cells split along the other diagonal. `nCols` counts the cells along x and `nRows` along z (the old read had `nRows` along x); a count not given is counted from the vertices.
- The template's first download grows 353 B gzip (`assets/index.js` 404,964 → 405,317 B): the `terrain()` factory and install (the feature's group 338 B) and the toolkit's generator registration in `appECSPlugins`. Lazy: `ImportPhysics.js` +0.6 kB (the by-position read), `HeightfieldColliderParams.js` 0.4 kB.

**Fixed**

- A `HEIGHTFIELD` collider imported from a glTF missed its mesh (the Gym's `terrainSmooth` by up to 0.216 m near an edge): the import read the vertices in their order, and the layout was documented nowhere but in that conversion (`docs/issues/heightfield-grid-layout.md`, fixed).

### Toolkit 3.4.0 (Gibbous)

**Added**

- `generateTerrain`'s new options (`aekasha/toolkit/geometry`, `geometry/generate/terrain/`; the defaults build the same geometry as before): `center` (the noise sampled at the world's `center + (x, z)`, so blocks of one seed continue each other), `heightFn`, `heightmap`, `normals` (`GEOMETRY`, `HEIGHT_FN`: central differences past the edge, seamless across blocks), `ao` (`TerrainAoOptions`: a horizon AO on the height grid, 8 directions, the result's `ao` and `RGB_AO`'s A), `vertexColors` (`TerrainVertexColorOptions`: the terrain rules into `COLOR_0`, bytes), `collider` (the result's `heightfield`, its cells split as the mesh's) and `skirt`; `maxHeight` optional with a height function or map; the result's `center`. Types `TerrainNormalSource`.
- `generateTerrainAsync(opts)` (`TerrainAsyncOptions`): the same on the toolkit's own module worker (loaded on first use; a 257² block with rules and AO about 70-90 ms there, no frame dropped, against one dropped frame of that length on the main thread), or `workerTarget: 'MAIN_THREAD'`; options without functions.
- `loadTerrainHeightmapAsync({ url, format, size, heightRange, extent, center? })` (`TerrainHeightmap`, `TerrainHeightmapFormat`, `TerrainHeightmapOptions`): raw `R16` or `R32F` heightmaps from terrain tools, plain data that `heightmap` samples bilinearly and the worker gets once.
- `evaluateTerrainRulesCPU` and `getTerrainRuleCoverageCPU` (`TerrainRuleNoiseTexels`, `TerrainRulePoint`): the terrain material's rules evaluated per vertex with its math.
- `registerTerrainGenerators()` and `readTextureTexelsAsync(textureOrId, { size? })` (`aekasha/toolkit/terrain`): the block generators `noiseTerrain` and `rulesTerrain` (seeded octaves; `rulesTerrain` adds the rules into vertex colours and the AO), registered from an install, their code a lazy chunk generating on the worker; and a texture's texels read back to the CPU (the rules' `macroNoise`).
- The Blender add-on `src/toolkit/terrain/blender/aekasha_terrain_tools.py` (one file, Install from Disk, Blender 5.3): Add Terrain Block (the exact grid, triangles along the heightfield's diagonal, top-down UVs, the byte `Splat` colour, the custom props), a Collider setting (`HEIGHTFIELD`, `TRIMESH`, `NONE`), Validate Block, Normalize Splat, a preview material of the terrain material's layers, New Splat Map (a Non-Color, channel-packed map drawn by the block's own preview material for Texture Paint), Bake AO → Splat Alpha, Bake Colour Map, Split Into Blocks (shared edges, the large grid's normals) and Export Block (the locked glTF settings, the images, the JSON stubs, the GLB read back).
- Seven templates beside it, each with a README text block: `terrain_blockTemplate`, `terrain_singleLayer`, `terrain_vertexColorSplat`, `terrain_splatMap` (with `splatMap_splat0.png`), `terrain_triplanarCliff`, `terrain_colormapDetail` and `structure_concrete`.

**Changed**

- `generateTerrain` moved into `geometry/generate/terrain/` and builds on an internal core shared with the worker: 2-3 × faster on the main thread (a 257² block with the defaults 30 → 11 ms).
- Lazy chunks: `Terrain.js` 0.8 → 4.2 kB gzip (the core and the heightmap sampler), `TerrainBlockGenerators.js` 3.8 kB, the worker 5.8 kB, and the shared `TextureBaker.js` 3.0 kB (out of `TextureSetBakes.js`, now 1.1 kB, for the texel readback).

### App 1.28.0 (Preschooler)

**Added**

- `terrainBlockTest` (a debug scene): an imported block (the Gym's `terrainSmooth`), a `noiseTerrain` block with its heightfield, a generated `TRIMESH` block, a block from the committed `terrainBlockTestHeightmap.r16` (its heights checked against the texels), and the add-on's orientation block (`blenderBlock/`: red at the engine's −x, −z corner, green at +x, −z, a mound and its AO) through its vertex colour and through its splat map; boxes dropped on each, an error logged for one not resting on its block. Its tab spawns a 256 m `rulesTerrain` block and measures its generation on either thread. Its probe in `yarn verify:scenes`.
- `terrainGallery`'s Blocks patch: 3 × 3 `rulesTerrain` blocks (`patch/*.terrainBlock.json`, one seed, rocks by slope, snow by height and facing, cliffs, 8 m AO) under `terrainGalleryPatch`, switchable with its `RULES` variant built from the blocks' own rules.
- `appECSPlugins` registers the toolkit's terrain generators; `src/index.ts` lists `terrain()`.

**Changed**

- The Gym's `terrainSpiked.glb` re-triangulated onto the heightfield collider's diagonal (899 of its 10,000 cells; the index only): its colliders match their mesh within 0.2 mm.
- `testDebugScene`'s `p371MergeKit` keeps its positions unquantized (`"quantize": false`): quantization moves a mesh's dequantization into its node, which meshes made from its geometries' ids never get (`docs/issues/quantized-glb-geometry-by-id.md`).

### Project

**Added**

- The handbook's `terrain-blocks-blender.md` (the block conventions, the add-on's workflow step by step, the locked export settings, the import, the pitfalls) and `terrain-procedural-meshes.md` (the options, CPU against shader rules, the AO, colliders, seeds, the worker's measurements, heightmaps); the Blender, Export and block import sections of the seven p305 technique pages.
- `yarn verify:blender` (`devTools/blender/`): every add-on operator in a background Blender, then its GLBs read as the engine reads them; `devTools/blender/buildTerrainTemplates.py` and `exportOrientationBlock.py` make the templates and the orientation block again.
- `yarn setupBlenderMcp`, `.mcp.json`'s `blender` server and the `blender-assets` skill: Blender Lab's MCP server for agents, `findBlender` (`AEK_BLENDER`, PATH, the Windows installs from WSL2).
- `src/_engine/features/terrain/CLAUDE.md` (Terrain blocks); the Hub's terrain page (now "Terrain") covers blocks, the toolkit and physics pages the new terrain and heightfield APIs.

**Changed**

- The asset pipeline no longer keeps collider sources lossless (the import reads any encoding by position): `COLLIDER_LEVEL` is never simplified, quantized like any mesh; the `terrainBlock` profile stays lossless for blocks' shared edges.
- `sbp.config.ts`: the app's initial budget 400 → 401 KiB (the generators' registration), the `_engine/features/terrain` group at 1 KiB.
- The baselines: `api.json` (the new exports), `docs.json`, and the bundles (above).

## 2026-11-17 — p305_terrain-material-generator

The terrain material generator (p305, the fourth child of the terrain texturing epic p301). One toolkit function, `createTerrainMaterial`, and its JSON route, the material `terrain`, build a single node material from a declarative config of up to 16 texture set layers, and compile only what the config turns on: weights from vertex colours, splat maps or rules of slope, height, facing and noise, with height blending; anti-tiling and a macro variation; biplanar, triplanar and slope-gated projection for cliffs; sparse sampling of the few layers that matter at each pixel; a block's baked colour map under tiled detail and a far surface that stops sampling the layers in the distance; object space for structures; layers that run a procedural surface live; quality tiers and debug views. The engine gains what the material needs from texture sets (a set's average colour as a uniform, a bundle's set, the generators) and a bake in a mesh's UV space. The terrain gallery gains a row per technique with its measurements (an 8-layer terrain at the `HIGH` tier costs 1.7 ms of a 1080p frame on an AMD RDNA 3 GPU), and the handbook a page per technique. Nothing breaks.

### Engine 6.15.0 (Sunset)

**Added**

- A `{ textureSet }` bundle's `averageColor` (`TextureSetInput`, on `aekasha/texturesets`): the set's measured average albedo as a linear colour uniform, present only when the set has one (a procedural set, or one whose albedo the asset pipeline didn't encode, has none). A set array's layer params carry it too, in the fourth vec4's `yzw` (`getTextureSetLayerParams().averageColor`), mid-grey (`#808080`) for a set without one, warned once per set a page load.
- `getTextureSetOfInput(bundle)` on `aekasha/texturesets`: the set a `{ textureSet }` bundle was made from (the resolver keeps each bundle's set; the material sees only the bundle's nodes).
- `loadTextureSetGeneratorAsync(id)` and `getTextureSetGenerator(id)` on `aekasha/texturesets`: a procedural set's generator, loaded through the bakes' lazy chunk and cache (rejecting with the generator's id), or synchronously once a bake or that load has it.
- `bakeTexture`'s `mesh: { geometry, matrixWorld? }` (`BakeMesh` on `aekasha`): bakes in the mesh's UV space, each triangle drawn at its UVs (both faces), the graph reading the mesh's attributes and world position. No dilation: a texel no triangle covers stays transparent black.

**Changed**

- The template's first download grows 27 B gzip (`assets/index.js` 404,937 → 404,964 B): the `textureSets()` feature's first-download group from 1090 to 1135 B (the bundle's average colour and set). The lazy `TextureSetBakes.js` chunk grows 248 B gzip (the generator loader), `TextureSetArrays.js` 143 B (the layers' average colours).

### Toolkit 3.3.0 (Gibbous)

**Added**

- The terrain material generator (`aekasha/toolkit/terrain`, `terrain/material/` and `terrain/nodes/`): `createTerrainMaterial(config)` (synchronous: its sets' textures loaded first), `getTerrainMaterialProps(config)` (the JSON route's props for a config, for `ensureMaterialDependencies`), `getTerrainMaterialVariant(id, level)` (a quality tier's variant, its own shader), `setupTerrainMaterial` (the TSL `setup` of the JSON route) and `TERRAIN_TSL_MATERIAL_ID` (`aek.terrain`). The config (`TerrainMaterialConfig`, its Zod schemas `TerrainMaterialConfigSchema`, `TerrainMaterialDefineSchema` and the parts' `Terrain*Schema` with their types) has `layers` (1-16: a set, `tiling`, `rotation`, `tint`, `normalStrength`, `roughnessScale`, `heightContrast`, `heightOffset`, its own anti-tiling and projection, `source`), `packing`, `uv` (`WORLD`, `MESH_UV`), `space` (`WORLD`, `OBJECT`), `blend` (`SINGLE`, `VERTEX_COLOR` with `RGB_AO` or `RGBA`, `SPLAT_MAP` with one or two maps, `RULES`, `VERTEX_COLOR_AND_RULES`, `SPLAT_MAP_AND_RULES`; `HEIGHT` or `LINEAR`), `antiTiling` (`NONE`, `DUAL_SCALE`, `HEX`, `apply: 'DOMINANT'`), `projection` (`PLANAR`, `BIPLANAR`, `TRIPLANAR`, `slopeGate`, `normalBlend`), `macro`, `sparse` (2-4 layers a pixel), `colorMap` (`DETAIL`, `FAR_ONLY`), `distance` (`fade`, `far`: `AVERAGE_COLOR` or `COLOR_MAP`, `farBlend`), `ao`, `storage` (`AUTO`, `SEPARATE`, `ARRAY`), `reservedTextures`, `quality`, `qualityLevel` and `debugView`. Every field is a build-time branch, every number a uniform (`terrain_l<i>_*`, `terrain_r<i>_*`, `terrain_<name>` in `userData.uniforms`); the define is checked by hand in a build (no zod), each refusal naming its field; the textures bound are counted against the renderer's limit less `reservedTextures` (default 6). Under `ARRAY` a procedural set's layer and a live layer keep their own input beside the set array.
- The JSON route: the material `terrain` (`src/toolkit/materials/terrain/`), its config the static define `terrain` and its textures inputs (`layer<i>` or the set array `layers`, `splat0` / `splat1`, `macro`, `colorMap`), so a mesh's variant swaps a block's sets and splat maps without another shader.
- `getTerrainQualityPreset({ cliffLayers?, cliffGate?, liveLayers?, far? })` (`TerrainQualityPresetOpts`): the suggested `quality` table, `LOW` (no anti-tiling, 2 layers a pixel, cliffs `BIPLANAR` gated, live layers baked, far from 60 m), `MEDIUM` (`DUAL_SCALE`, 3, `TRIPLANAR` gated, baked, 120 m), `HIGH` (`HEX` on the dominant layer, 3, `TRIPLANAR` gated, live, 200 m), `ULTRA` (`HEX` on all, 4, `TRIPLANAR`, live, no far surface). `TerrainQualityLevel`.
- `bakeTerrainColorMap({ id, mesh, material?, size?, ao?, isPersistent? })` (`BakeTerrainColorMapOpts`): a block's terrain material rendered at the block's UVs into `<id>.color` (sRGB, mipmapped), for its colour map.
- `createStructureMaterial(layers, opts)` and `getStructureMaterialConfig` (`StructureMaterialOpts`): the terrain material with a structure's defaults (object space, `TRIPLANAR`, `DUAL_SCALE`, a `macroNoise` macro at 12 m).
- `loadTerrainDebugViewsAsync()`: the debug views (`TEXEL_DENSITY`, `NORMALS`, `WEIGHTS`, `PROJECTION`, `TAPS`, `LAYER_COUNT`), a debug chunk (`terrain/debug/`) a production build doesn't carry.
- The terrain rules' type on `aekasha/toolkit/geometry` (`geometry/generate/TerrainRules.ts`, for p306's CPU evaluation to share): `TerrainRule`, `TerrainRuleRange`, `TerrainRuleAspect`, `TerrainRuleNoise`, `TERRAIN_RULE_DEFAULTS`, `TERRAIN_RULE_NOISE_CHANNELS`.

**Changed**

- `buildSurfaceGraph` (internal) is built on a new internal `prepareSurfaceGraph`, which makes a generator's uniforms once and evaluates its graph at any point (a live layer's planes and taps share them).

### App 1.27.0 (Preschooler)

**Added**

- `terrainGallery`: a row per technique of the terrain material, each with its section in the tab (camera poses, live sliders on the material's uniforms, its blocks' list and figures): Anti-tiling (`NONE`, `DUAL_SCALE`, `HEX` on 48 m blocks, the macro switch), Splatting (vertex colours and splat maps, `LINEAR` beside `HEIGHT`, the vertex AO, 9 layers in a set array), Rules (rules alone, a splat map combo, the 8-layer terrain of the tiers' measurement), Cliffs (each projection and the slope gate on a mesa), Colour map (`DETAIL` and both far surfaces, each block's map baked at load from its own mesh), Structures (a world-space wall, an object-space bunker piece, both worn by vertex colours, moving pillars) and the Live block (a procedural layer, `terrainGalleryLiveDunes`, live or baked, with `window.__terrainGalleryLive` for scripts). The tab's Material control switches the library between the JSON route, the code route and the baseline, its Quality select every terrain block to a tier, its Debug view select to a view. The scene lists `macroNoise` and the rows' set arrays; its Hub image shows the rows.

**Changed**

- `terrainGallery`'s library blocks are variants of the toolkit's `terrain` material (the walls `MESH_UV`), with the tier preset; `textureSetSurface` stays as the baseline mode.

### Project

**Added**

- The terrain material's handbook pages in `docs/techniques/`, each on the page template with its measured costs: `terrain-single-layer.md` (the routes, a layer, anti-tiling, macro, tiers, debug views), `terrain-vertex-color-splat.md`, `terrain-splat-map.md` (also set arrays, the binding budget and sparse sampling), `terrain-procedural-rules.md`, `terrain-triplanar-cliffs.md`, `terrain-colormap-detail.md` (also the far surface) and `structure-materials.md`; `procedural-textures.md`'s live terrain layers; the techniques index's matrix filled in. Their Blender and export sections are p306's.
- `src/toolkit/terrain/CLAUDE.md` (Terrain materials), with its layout rule; the Hub's terrain page ("Terrain texturing") covers it.
- A p990 follow-up: the material editor can't edit a terrain material's uniforms (they aren't TSL inputs).

**Changed**

- The baselines: `api.json` (the new exports), `docs.json`, and the bundles (above).

## 2026-11-14 — p304_procedural-texture-baker

The procedural texture baker (p304, the third child of the terrain texturing epic p301). `bakeTexture` renders a TSL node graph once into a mipmapped texture, so a material pays one fetch a pixel instead of the graph's noise maths every frame: up to four outputs in one render, up to 256 array layers, during a scene load with the loader's progress or one bake a frame at runtime. On top of it, the toolkit adds a noise library that tiles, ten procedural surface generators that bake into any texture set packing or run live in a material, and two shared generated textures (a macro noise and a rain ripple atlas). A texture set JSON can name a generator instead of maps and is baked on load. In debug builds a bake's output exports as a PNG into the repo, so a procedural look ships compressed as KTX2 with no bake at load. The terrain gallery gains a Procedural row that measures baked, live and imported surfaces side by side, and `docs/techniques/procedural-textures.md` says which way to choose. Nothing breaks.

### Engine 6.14.0 (Sunset)

**Added**

- `bakeTexture({ id, size, outputs, layers?, build?, mipmaps?, wrap?, anisotropy?, isPersistent? })` → `BakedTexture` (`{ id, textures, memoryBytes, rebake(), isDisposed(), dispose() }`), on `aekasha`. Each output (`BakeOutput`: `name`, `node?`, `colorSpace?` `SRGB` | `LINEAR`, `type?` `UNSIGNED_BYTE` | `HALF_FLOAT`) is a texture registered as `<id>.<name>` and owned like any other (released with its scene unless persistent; deleting it disposes the bake). One to four outputs are one MRT render; `layers` (1-256) makes each an array texture, the graph reading the layer from `build`'s context (`BakeBuildContext`: `uv`, `layer`, `texel`). Mips are generated once after the last layer. The pipeline compiles before the first render. During a scene load a bake renders right after its compile; outside one its renders queue, one bake a frame and a rebake of an id at most once per 150 ms, the latest request always running, so a slider can call `rebake()` on every change. The target is cleared on allocation, so nothing samples an unallocated texture. Types `BakeTextureOpts`, `BakeBuildContext`, `BakeOutput`, `BakeOutputType`.
- `getBakedTextureMemoryBytes({ size, outputs, layers?, mipmaps? })` (`BakedTextureMemoryOpts`): a bake's GPU memory (an RGBA8 1K output with mips is about 5.6 MB; `HALF_FLOAT` twice that).
- `getTextureBakeStats(id)` → `TextureBakeStats` (`bakes`, `cpuMs`, `gpuMs`, `bakesPerSec`), the debug env's timing of each bake (GPU ms on WebGPU); undefined outside it.
- `exportBakedTexture({ id, output, dir, fileName?, overwrite? })` → `BakedTextureExport` (`{ path, status, reason?, clampedValues }`, `ExportBakedTextureOpts`), debug env only: an output's level 0 as an 8-bit PNG written through the dev file server (flipped, so the PNG imports as the bake samples), `CREATED`, `UPDATED`, `UNCHANGED`, `EXISTS` (another file is there and `overwrite` isn't set: nothing written) or `DOWNLOADED` (no dev files). A `HALF_FLOAT` output is clamped to 0..1 with a warning; an array bake is refused.
- `SceneLoader.updateBakeStatusFn(loader, { id, bakedCount, totalCount })` (`SceneLoadBakeStatus`, optional): the bakes a scene load runs, counted from its first bake.
- Procedural texture sets: a `*.textureSet.json` gives `procedural` (`{ generator, params?, seed?, size?, packing? }`) instead of `packings` and is baked on load (`features/texturesets/TextureSetBakes.ts`, a lazy chunk with the baker) into its packing's slots, registered as `<setId>.<slot>`, so materials, the resolver and `loadTextureSetAsync` see an ordinary set. A failed bake is logged and the load goes on. Set arrays refuse a procedural set (their members are assembled on the CPU). `TEXTURE_SET_PROCEDURAL_DEFAULTS` (`LITE`, 1024, seed 0), `TextureSetProcedural`, `TextureSetProceduralDef` and `TextureSetCategory` on `aekasha/schemas`; the generator's engine-side type `TextureSetGenerator` (`{ id, category, buildPacking }`), `TextureSetGeneratorBuildOpts`, `TextureSetGeneratorParams` on `aekasha/texturesets`. `AppData.textureSetGeneratorFiles` (optional): the generators' loaders the gather writes.
- `onGpuFrameTime(listener)` on `aekasha/debug`: the frame's render GPU ms to the listener while it's listened to (debug env, WebGPU's timestamp queries or WebGL 2's timer queries), returning its remover.

**Changed**

- `sampleArrayLayer` also samples a baked array (three's `isArrayTexture` render target texture), by layer index.
- `TextureSetAsset.packings` is optional (a procedural set has none); the gathered `TextureSetDef` keeps it required.
- The template's first download grows 286 B gzip (`assets/index.js` 404,651 → 404,937 B): the scene loader's bake status. The baker is in the lazy `TextureSetBakes.js` chunk (3.6 kB gzip) with the procedural sets' bake, and `BakeRenderer.js` (0.35 kB) is shared with the impostor bakes. The `textureSets()` feature's first-download group grew from 976 B to 1090 B (the scene hook that starts a scene's procedural bakes).

**Fixed**

- The GPU frame record (`debug/_dbg__GPUFrameTimes.ts`) recycled its records under the batch it was handing to the listeners when a listener released the last hold from inside its call (a measurement that has its frames), which threw ("reading 'renderUids'") and stopped every later frame time: such a stop now waits for the batch's end.
- A scene's release warned "None of the textures … could be deleted" for every multi-output bake (deleting its first output disposes the bake with the others): a texture an earlier deletion took with it is skipped.

### Toolkit 3.2.0 (Gibbous)

**Added**

- The noise library (`aekasha/toolkit/terrain`, `terrain/nodes/noise/`): `valueNoise`, `gradientNoise`, `fbm`, `domainWarp`, `worley` (`{ f1, f2, cellId }`), `hash12` / `hash22`, `heightToNormal` and `heightToCavity`, 2D TSL functions with an optional `period` (a whole number, a pair or a uniform vec2 node): periodic for a bake that tiles, or left out for live use in world space. Integer-hashed (pcg2d), so they're safe on SwiftShader and agree across backends up to float precision. Types `NoisePeriod`, `NoiseSeed`, `HashOptions`, `NoiseOptions`, `FbmOptions`, `DomainWarpOptions`, `WorleyOptions`, `WorleySample`, `HeightFunction`, `HeightToNormalOptions`, `HeightToCavityOptions`.
- Procedural surface generators (`terrain/procedural/`): `defineSurfaceGenerator({ id, category, params, physicalSize, heightScale, cavity?, build })` with plain param specs (numbers with `min` / `max` / `step`, sRGB colours, toggles; numbers and colours are uniforms, so a slider rebakes without a rebuild), `packSurfaceOutputs`, `getSurfacePackingOutputs`, `doesPackingStoreNormal`; ten generators, each a `<id>.generator.ts` and on the entry by its id: `sandRipples`, `sandFlat`, `mudCracked`, `mudSmooth`, `rockyGround`, `cliffStrata`, `snowDrift`, `iceSheet`, `grassGround`, `concretePores`. `bakeSurfaceGenerator({ id, generator, packing?, size?, seed?, params?, … })` → `BakedSurface` (the bake, `get/setParams`, `get/setSeed`) bakes one into any packing; `createLiveSurface(generator, { uv?, seed?, params?, normal?, ao?, … })` → `LiveSurface` evaluates it in a material (it never repeats and costs per pixel; the normal a bump of the height by default, `normal: 'TAPS'` and `ao: 'CAVITY'` opt in). Their types (`SurfaceGenerator`, `SurfaceGeneratorDef`, `SurfaceBuildContext`, `SurfaceOutputs`, `SurfaceParamSpec`, …).
- The shared generated textures (`terrain/textures/`): `bakeMacroNoise` (512², R and G two fbms, B soft-edged Worley patches, A a high-passed noise) and `bakeRippleAtlas` with `decodeRippleAtlas(sample, time, { width?, halfWaves? })` (256², 4 × 4 cells: per texel its drop's direction, falloff and time offset, from which the decode makes the animated rings). Their committed KTX2 copies, `src/toolkit/textures/macroNoise/` and `rippleAtlas/` (ids `macroNoise` and `rippleAtlas`, UASTC, 318 kB and 35 kB), exported from the bakes.

### App 1.26.0 (Preschooler)

**Added**

- `noiseLibrary` (a debug scene, the noise library's verification scene): each function's periodic bake repeated 3 × 3 beside its live variant, checked on load for seams, periodicity and statistics; the shared textures' bakes, their committed copies compared texel for texel, and the decoded rings (`window.__noiseLibrary`, its tab, "Export PNG" for each shared texture).
- `proceduralSurfaces` (a debug scene): the ten generators on blocks, each read back in every packing and checked (its slots written, no seam, a tile away the same), baked or live (the tab's switch), two procedural set JSONs (`p304ProcRipples`, `p304ProcCracks`) compared byte for byte with code bakes, and two live blocks; its tab exports a generator's PNGs.
- `terrainGallery`: a Procedural row, a block per generator by its category pair, shown baked, live, live with the taps or as a library set of its category; a click tunes a generator (its seed and params, rebaking live, "Copy JSON" as a set's `procedural` block, "Export PNGs"), and the tab measures a block's or the row's frame GPU ms in each mode (on an M2: about 1 ms baked against 8-20 live for a block filling a 1080p view). The camera's overview takes in the row, and its Hub image is new.
- `testDebugScene`: a baked checker with and without mips, and a three-output, four-layer bake during the load, with a "Texture bakes" tab (a `phase` slider and a burst of rebakes).

**Changed**

- `src/index.ts`' scene loader shows "Baking textures, n / m" through `updateBakeStatusFn`.
- `src/app/shared/`: `surfaceShading.ts` (a bake's textures drawn as a texture set), `channelStats.ts` (image statistics) and `_dbg__exportBake.ts` (the scenes' export buttons).

### Project

**Added**

- `docs/techniques/procedural-textures.md`: baked, exported or live (a decision table), the measured costs and VRAM, the maps, the export workflow, a procedural set's JSON, writing a generator (`sandRipples` piece by piece), tiling, seeds and determinism (visual only), pitfalls.
- The gather: `*.generator.ts` files (`devTools/gather/textureSets.ts`), a procedural set checked against the known generators, its defaults filled and its slot ids claimed, and `textureSetGeneratorObjects` written into `generatedAppFns.ts` only for the generators a set names (none in an app without a procedural set). The layer lint's generated-code exception takes the toolkit's `*.generator.ts`; layout rules for `terrain/procedural/` and `terrain/textures/`.

**Changed**

- The Hub: the rendering page's "Texture bakes" section, the terrain page's "Procedural textures" section and the gallery's row, the debug suite's `onGpuFrameTime`, the toolkit page's terrain category, the documentation intro's entries and the UI kit walkthrough's loader. `readme.md`: the texture baker, procedural sets, the toolkit's procedural textures, the tree, the scenes and the guides.
- `src/_engine/kernel/render/CLAUDE.md`'s Texture bakes section; the root, debug, impostors, scene, sky box, texture sets and gather `CLAUDE.md`. `docs/techniques/README.md` and `texture-sets.md` link the new page.
- `.schemas/textureSet.schema.json` regenerated; `assets.lock.json` (the two shared textures); `sbp.config.ts`: `_engine/features/texturesets` 1 → 1.25 KiB. The bundle, API and docs baselines.
- The plans: p304 done; p305, p307 and p309 no longer wait on it, and the p301 epic follows.

## 2026-11-13 — p303_texture-sets-and-terrain-texture-library

Texture sets and the terrain texture library (p303, the second child of the terrain texturing epic p301). A texture set is a new asset (`*.textureSet.json`): a surface's packed PBR maps in one of three packings (`FULL`, `LITE`, `MINIMAL`), with the facts a terrain material needs about it (tile size, relief, surface defaults). The opt-in `textureSets()` feature samples one through a material input, and several sets of one packing as layer arrays (on p299's texture arrays): two bindings for any number of `LITE` layers. The toolkit ships 16 CC0 sets (sand, mud, rocks, cliffs, snow, ice, grass, concrete) as KTX2, a `terrain` entry with the decode helper and a baseline material that draws one set; a fetch tool and a scaffold make a set from ambientCG or Poly Haven, and a clone uses the committed outputs without fetching. The `terrainGallery` scene shows every set, and the handbook's first technique page explains how to make one. Nothing breaks.

### Engine 6.13.0 (Sunset)

**Added**

- `textureSets()` (`aekasha/texturesets`; the template lists it last of the thirteen features). It registers the `{ textureSet }` input's resolver and builds a scene's set arrays with its load. Without it, a scene whose JSON lists a set or whose material names one fails the boot's feature check, and a code-made material with the input fails as an unknown input.
- The `*.textureSet.json` asset (`TextureSetAssetSchema`, `TextureSetAsset` on `aekasha/schemas`): `id`, `category` (`SAND`, `MUD`, `ROCKS`, `CLIFF`, `SNOW`, `ICE`, `GRASS`, `CONCRETE`, `OTHER`), `physicalSize` (metres a tile covers), `heightScale` (metres of relief at height 1), `packings` (at least one; each slot a texture id), `defaultPacking`, `surface` (`tint`, `normalStrength`, `roughnessScale`, `aoStrength`, `heightContrast`, and the wet response `porosity`, `wetDarkening`, `wetRoughness`, whose defaults are provisional until p307), `averageColor` and `debugData`. The packings' slots: `FULL` `albedoHeight`, `normal`, `orm`; `LITE` `albedoRough` (AO baked into the albedo), `normalHeight` (N.z rebuilt); `MINIMAL` `albedoHeight` (AO baked, the normal from the height). The gathered form, `TextureSetDef`, has every default filled. With the constants `TEXTURE_SET_CATEGORIES`, `TEXTURE_SET_PACKINGS` (each packing's slots in order), `TEXTURE_SET_PACKING_PREFERENCE`, `TEXTURE_SET_SURFACE_DEFAULTS` and `isTextureSetColorSlot`, and the types `TextureSetPacking`, `TextureSetSlot` and `TextureSetSurface` (also on `aekasha/texturesets`).
- The material input `{ "textureSet": "<id>", "packing"?: "FULL" | "LITE" | "MINIMAL" }` (`TextureSetInputSchema`, `TextureSetInputRef`), in `inputs`, a `nodes` socket and their overrides: a bundle (`TextureSetInput`) of the packing's texture nodes by slot, `physicalSize` (vec2), `heightScale` and each `surface` field as uniforms (`tint` a linear colour). Without `packing`, the set's default one.
- The material input `{ "textureSetArray": ["<id>", …], "packing": "<packing>" }`, or `{ "textureSetArray": "<id>" }` naming a set array the scene lists (`TextureSetArrayInputSchema`, `TextureSetArrayInputRef`): a bundle (`TextureSetArrayInput`) of an array texture per slot, the per-layer `layerParams` and `layerCount`. A list whose array isn't built samples a white stand-in, warned; an id that isn't built throws naming the input.
- A scene's `textureSets` (each set's default packing loads with the scene) and `textureSetArrays` (`[{ id?, sets, packing, swappable? }]`, built with the scene's load before its materials; `SceneTextureSetArraySchema`, `SceneTextureSetArrayEntry`), the feature's schema part `textureSetsSchemaPart`; `SceneData.textureSets` and `SceneData.textureSetArrays`.
- `getTextureSet(id)`, `loadTextureSetAsync(id, { packing? })` (loads only that packing's textures, typed by it: `TextureSetTextures`) and `getTextureSetPackingTextures(id, { packing? })`.
- Set arrays: `buildTextureSetArray({ id?, sets, packing, swappable?, isPersistent? })` → `TextureSetArray` (one `buildTextureArray` per slot, layer `i` the set `sets[i]`; a derived id, so two materials with one palette share it; a swappable one keeps its CPU copy), `getTextureSetArray(id)`, `setTextureSetArrayLayer(id, layer, setId)` (a swappable array's layer swapped slot by slot, restored when a slot fails) and `getTextureSetLayerParams(layerParams, layer)` (a layer's ten fields as TSL nodes, from one `vec4` uniform array: one uniform buffer binding, not ten). Types `BuildTextureSetArrayProps`, `TextureSetLayerParamsNode`, `TextureSetSlotMap`.
- A texture JSON's `pack` channel and `multiply` factor take `cavity: { radius?, strength? }` (`AssetsConfigSchema`): its `src` is a height map, and the value its cavity term `1 − strength × max(0, blur(h) − h)`, an AO for a source without one (defaults 24 px and 4, fitted to a 2K ground scan).
- A texture set's `averageColor` (sRGB `#rrggbb`) is its default packing's albedo average, measured by the asset pipeline (the JSON's own wins). The texture's `__averageColor` (linear) is in the development data only.
- The Assets tab's texture info window has a Texture set folder: the sets, packings and slots the texture fills. The material editor builds the set arrays a material's inputs name before opening it, in any scene.

**Changed**

- An app that lists `textureSets()` carries the feature's 976 B gzip in its first download (the template's `assets/index.js` 403,936 → 404,651 B gzip). The set arrays are a lazy chunk (`TextureSetArrays.js`, 2.8 kB gzip), imported by a scene's first set array, and the kernel's `TextureArray.js` is now a chunk of 3.1 kB that it shares with p299's resolvers (0.5 kB before). The embeds' main chunk grows 19 B gzip; they carry nothing of the feature.

### Toolkit 3.1.0 (Gibbous)

**Added**

- `aekasha/toolkit/terrain`, the toolkit's terrain category: `sampleTextureSet(bundle, uv, { layer?, grad? })` → `TextureSetSample` (`packing`, `albedo`, `normalTS`, `roughness`, `ao`, `isAoBaked`, `height`; a value the packing lacks is null) decodes a `{ textureSet }` bundle or a `{ textureSetArray }` bundle's layer in any packing; `transformTangentNormalToView(normalTS, uv)` builds the tangent frame of the UV actually sampled (three's `normalMap` uses the mesh UV's, which turns a normal map tiled by world position); `bumpNormalView(height)` bumps by a height in metres (three's `bumpMap` scales per screen pixel). Type `SampleTextureSetOptions`.
- `textureSetSurface` (`src/toolkit/materials/textureSetSurface/`): a `setup` material that draws one texture set in any packing, with its `surface` values, tiled by world XZ (`tiling: "WORLD_XZ"`, the default) or by the mesh's UV in metres (`"UV"`); `MINIMAL`'s normal is a bump from the height (`minimalNormal: "BUMP"`) or flat (`"FLAT"`). The baseline p305's terrain techniques are compared against.
- The terrain texture library (`src/toolkit/textures/<setId>/`): 16 CC0 sets from ambientCG and Poly Haven, `sand01`, `sand02`, `mud01`, `mud02`, `rocks01`, `rocks02`, `cliffs01`, `cliffs02`, `snow01`, `snow02`, `ice01`, `ice02`, `grass01`, `grass02`, `concrete01` (1.1 × 0.55 m, for structures) and `concrete02`. Each ships `LITE` at 1024² (KTX2 UASTC, 1.4-2.5 MB on disk, 2.67 MB of VRAM); `sand01`, `grass01` and `cliffs01` also `FULL` and `MINIMAL`. 45.6 MB of committed outputs in all. Each set's `heightScale` is fitted to its normal map, the AO-less ice and concrete sets get a cavity AO, and `snow01`, `snow02`, `concrete01` and `grass01` are tuned (`tint`, `roughnessScale`). `src/toolkit/textures/CREDITS.md` lists each set's source and licence.

### App 1.25.0 (Preschooler)

**Added**

- `terrainGallery` (a debug scene, `src/app/scenes/terrainGallery/`): the 16 library sets on 12 × 12 m blocks of `generateTerrain` with a 35° ramp, and 6 m walls by the cliff sets, through `textureSetSurface`, under its own day-night sky held at 10:00. Its debug tab "Terrain gallery" switches the packing of the three sets that ship all three, shows a 1 m checker over the blocks, and lists the sets, a click flying the camera to its block. Its meshes neither cast nor receive shadows until the VSM stripes on their slopes are fixed (`docs/issues/vsm-stripes-on-unshadowed-slopes.md`). It has a Hub image.
- `textureSets` (a debug scene): `p303TestSet`, a hand-made PNG set in all three packings drawn through `{ textureSet }`, its release on exit; and a four-set `LITE` array, from PNGs and from KTX2, drawn against the same sets one by one, through `{ textureSetArray }` by list and by id (`window.__textureSets.results`: the textures each draws with and a pixel comparison).

**Changed**

- `src/index.ts` lists `textureSets()` last of the thirteen features.

### Project

**Added**

- `yarn fetchTextureSources [--only <setId>[,…]] [--force] [--scaffold]` (`devTools/fetchTextureSources.ts`): downloads the source maps a set's `source.json` names from ambientCG or Poly Haven (cached in `.cache/texture-downloads/`, checked by size, CRC or MD5) into its gitignored `source/raw/`, and writes `src/toolkit/textures/CREDITS.md`. `--scaffold` first writes the texture JSONs a set's packings name and no file has: each packing's recipe (D2's channel layouts, the AO multiplied into the albedo, a cavity AO without an AO map). A zip reader in `devTools/assetPipeline/archives.ts`, no new dependency.
- The asset pipeline: a clone without a set's fetched sources takes the committed outputs by their recipe key (`recipeKey` in a lock entry whose pack reads a `source/raw/` file); an edited recipe without its sources fails naming `yarn fetchTextureSources`. The `cavity` pack source, and the average colour of an sRGB texture in its lock entry.
- The gather: the `*.textureSet.json` suffix (`devTools/gather/textureSets.ts`), each slot checked as a texture and its colour space against the slot; a scene's sets written inline with their default packing's textures; the texture closure adds a `{ textureSet }` input's packing and a `{ textureSetArray }` input's array, with its members declared in the scene's data but not loaded (`textureSetArrays.ts`), and fails on an unknown set, a packing it lacks or an id the scene doesn't list, naming the material and the input; the streaming manifest moves a cell-only material's set textures into its cell. `.schemas/textureSet.schema.json`.
- The handbook: `docs/techniques/README.md` (the techniques' index, a start path, the "which technique for my game" matrix, the page template, the cost formula) and `docs/techniques/texture-sets.md` (the maps and packings, AO into albedo, AO from height, a tileable set baked in Blender, importing and the KTX2 settings, every field, pitfalls).
- The Hub: a Terrain feature page (texture sets, packing, using a set, set arrays, writing a terrain material, the library, debugging), with the gallery's scene panel and a `mountain` icon.
- `src/_engine/features/texturesets/CLAUDE.md`; the issues `texture-array-image-layers-premultiplied.md` and `vsm-stripes-on-unshadowed-slopes.md`.

**Changed**

- `.schemas/`: `material`, `mesh`, `scene` and `texture` regenerated.
- The Hub: the scenes-and-assets page (the asset type, the scene keys, a set input in a scene's textures, the feature manifest), the toolkit page (the `terrain` category, the library, `textureSetSurface`), and the documentation intro (the `aekasha/texturesets` and `aekasha/toolkit/terrain` rows), the architecture guide, the quick start and the smallest build page count thirteen features. `hub/CLAUDE.md`.
- `docs/techniques/asset-optimization.md`' pack channels (`cavity`, the average colour). `readme.md`: Texture sets, the toolkit's terrain entries and library, the command, the project tree, the entries' count (21). The root, `kernel/init`, debug, editors, merging, gather and asset pipeline `CLAUDE.md`.
- The aliases `aekasha/texturesets` and `aekasha/toolkit/terrain` (`devTools/aliases.ts`, `tsconfig.json`), `TOOLKIT_CATEGORIES`, the layout rules (`terrain/`, `textures/` and `CREDITS.md`), `.gitignore` (the sets' `source/raw/`).
- `sbp.config.ts`: the app profile's initial (399 → 400 KiB) and `assets/index.js` (395 → 396 KiB) budgets, and `_engine/features/texturesets` 1 KiB. `scenes.config.ts`: `terrainGallery`'s tab. The bundle, API and docs baselines.
- The plans: p303 done; p304 no longer waits on it, p305 waits on p304 only (soft), and the p301 epic follows.

## 2026-11-13 — p299_texture-arrays-and-atlases

The last two phases of texture arrays and atlases (p299; its Phases 0-4, the asset types, runtime arrays, helpers and debug views, reached `main` with earlier branches). A material JSON now samples an array layer or an atlas cell without TSL code, through two new input forms on p302's resolver registry. The resolvers load with the first array or atlas slot instead of in every build, and the gather checks each layer, slot and cell against its asset. The Hub, the asset handbook and the readme document both kinds.

### Engine 6.12.0 (Sunset)

**Added**

- Two material input forms (in `inputs`, a `nodes` socket and their overrides): `{ "textureArray": "<id>", "layer": "<name>" | <index> }` samples a layer of a texture array at the mesh's UV and keeps it through `.sample(uv)`; `{ "atlas": "<id>", "slot": "<slot>", "cell": "<cell>", "clampToCell"?: boolean }` samples an atlas slot at the mesh's UV mapped into the cell's rect, half a texel inside it by default. Types `TextureArrayInputRef` and `AtlasCellInputRef` (`aekasha`). A layer, slot or cell the texture lacks, or a texture of another kind, throws naming the input; a texture that isn't loaded samples the white texel with its warning.
- `TextureInputRefSchema`, `TextureArrayInputSchema` and `AtlasCellInputSchema` (`aekasha/schemas`): a material's `inputs` and `nodes` check an object with a `texture`, `textureArray` or `atlas` key against its form (an unknown key fails), and the JSON Schema offers the three forms to the editors.

**Changed**

- The two resolvers are a lazy chunk (0.7 kB gzip), imported and registered by the first texture array or atlas slot load (`loadTextureAsync`, `buildTextureArray`). The forms' dependency functions are built in, so `ensureMaterialDependencies` and the material editor load an array or a slot before the resolvers exist. Without them, the material input path samples the white texel and names the missing texture, instead of failing on an unknown object.
- `TextureArray.js` and `TextureAtlas.js` are chunks of their own in the app (out of `MergeMaterialRegister.js`). The kernel's assets group grows 0.2 kB gzip in every build.

### App 1.24.3 (Preschooler)

**Changed**

- textureArrays: `p299ArrayLayerMat`, a `setup` material whose inputs are the same layer of `p299TestArray` by name and by index, its halves side by side, drawn beside the layer sampled from code.
- textureAtlases: `p299AtlasCellMat`, the `checker` cell of `p299TestAtlas`'s albedo slot as an input, drawn next to the same cell sampled from code (`addMaterialQuad`, split out of `addQuad`).

### Project

**Added**

- The gather's texture closure adds the array or atlas slot a material input names, and fails on a layer name or index the array doesn't have, an atlas, slot or cell that doesn't exist, or an id of another kind of texture, naming the material, the input and what the asset has. The streaming manifest moves a cell-only material's atlas slot into its cell.

**Changed**

- `.schemas/`: `material`, `mesh` and `scene` regenerated.
- The Hub: the asset-optimization page's texture atlases (the format, the slot textures, the runtime helpers) and arrays (the JSON form, which to use), the toolkit page's input forms, the scenes-and-assets page's asset table and "A scene's textures".
- `docs/techniques/asset-optimization.md`: "Texture arrays and atlases" (which to use, both formats, codecs, sizes and budgets). `readme.md`: a Features line. The gather and streaming `CLAUDE.md`.
- `sbp.config.ts`: the app profile's initial (398 → 399 KiB), `assets/index.js` (394 → 395 KiB) and `_engine/kernel/assets` (13 → 14 KiB) budgets, over since p302 (initial 398.7 KiB, about 0.2 of it this branch's). The bundle, API and docs baselines.
- The plans: p299 done, and with it its epic p370 (static mesh merging and texture atlases: every child done) and p376 (its Phase 0 kept, the proxies not adopted); p303 and p309 no longer wait on p299, p303 has its lazy-resolver pattern, and p309's decal atlas settings are fixed to what the atlas schema takes.

## 2026-11-13 — p302_material-and-texture-system-refactor

The material and texture system refactor (p302), the engine changes the terrain texturing epic (p301) needs, each general-purpose. A TSL material can build every socket from one graph (a `setup` export with shared `inputs`), so a texture used by several sockets is sampled once; code can register a graph without a TSL file; new input forms plug in through a resolver registry instead of edits to the material code; the texture JSON gets three's remaining options and named constants; and the gather adds a scene's material textures to its `textures`, so a scene lists a material without its textures. Nothing breaks existing JSON. The plan's two bugs (a missing texture, a revisited scene's material params) shipped with p613. Variants stay full materials: three r187's `NodeMaterialInstance` would save a CPU node build per variant but no GPU pipeline (variants already share one), so it's a follow-up (p990).

### Engine 6.11.0 (Sunset)

**Added**

- A TSL material file's `setup(inputs, material, staticDefines)` export assigns any sockets from one graph, with the material's new top-level `inputs` (wrapped as a socket's inputs are, cached as `setup_<key>` uniforms). It runs first; a `nodes` socket function then overrides a socket it set (the debug env warns). `inputs` in the material JSON's TSL member, `matOverrides` and variant overrides, merged shallowly by `getMaterialVariant`.
- `registerTslMaterial(id, { setup?, <socket>? })` (`aekasha`): a TSL graph from code, looked up before the loaded TSL files, under `tslMaterialId` (default the material's `id`), so a code-made node material needs no `tslFile`. Register on first use, never at module load; an id registered again with other functions keeps the first (the debug env warns). Types: `TslMaterialProps`, `TslMaterialFns`, `TslSetupFn`, `TslSocketFn`, `TslInputs`.
- `registerMaterialInputResolver({ kind, match, resolve, dependencies? })` (`aekasha`, and `FeatureContext.registerMaterialInputResolver` for a feature's install): new input forms, asked in registration order before the built-in rules. A resolver returns a node or a bundle (an object of nodes, each cached as `<group>_<key>_<field>`); its `dependencies` name the textures a value needs. Types: `MaterialInputResolver`, `MaterialInputContext`, `ResolvedInput`, `ResolvedInputNode`, `MaterialInputDependency`, `TextureInputRef`.
- The kernel's resolver: the object-form texture input `{ "texture": "<id>" }`, and `{ "texture": "<id>", "channel": "r" }` (one to four of `r`, `g`, `b`, `a`) for a swizzled sample. The bare id keeps working.
- `ensureMaterialDependencies(props)` (`aekasha`): loads the textures a material's props or a variant's overrides name that aren't registered yet (its params, inputs and sockets, a resolver's `dependencies` included) and its TSL file, before `createMaterial`. A production build's data has only the textures its scenes name, so a texture only code uses is still listed in a scene.
- Texture JSON `texOpts`: `repeat`, `offset` and `center` (`[x, y]`), `rotation`, `flipY`, `generateMipmaps`, `premultiplyAlpha`, `format`, and `anisotropy: "MAX"` (the renderer's maximum); `isPersistent` at the top level. The constants (`wrapS`, `minFilter`, `mapping`, `type`, `format`, …) also take three's names (`"REPEAT"`, `"LINEAR_MIPMAP_LINEAR"`), mapped to the numbers by the gather.
- The material editor's Params tab lists a `setup` material's `inputs` as the group "setup (inputs)" (editable, undoable, saved as `overrides.inputs`), and shows a resolver's value read-only.

**Changed**

- The gather appends to a scene's `textures` the textures its materials (listed, a mesh's inline `mat`, `matOverrides`: their params, `inputs` and sockets), its spot lights' cookies and its `backgroundTexture` name, after the listed ones (the texture closure). A named id no asset JSON has fails the gather naming what names it. A listed texture stays valid.
- The texture JSON's constants accept only three's valid values, and `anisotropy` only an integer ≥ 1 or `"MAX"` (WebGPU rejects 0): a texture JSON with another number fails the gather. Every texture JSON in the repo validates.
- The TSL path: a node material runs it with a `tslFile` or a registration; any TSL export that isn't a function throws, a `nodes.setup` socket is skipped and warned (it would replace three's `NodeMaterial.setup`), and `nodes` or `inputs` on a node material without a graph warn.
- The assets worker decodes a texture's bitmap with the texture's `flipY` and `premultiplyAlpha` (before: always flipped).
- The material editor loads a material's textures through `ensureMaterialDependencies`. The streaming manifest moves a `setup` material's input textures into its cell.

**Fixed**

- A texture's options apply every defined value: `flipY: false`, `anisotropy` and other falsy values were skipped (`setTextureOpts`; the import path's copy of it went).

### App 1.24.2 (Preschooler)

**Changed**

- sceneTestECS' `testTslMat` is a `setup` material, the reference example: one sample of `testTexture` drives the colour, the roughness and the emissive (`glow` input).
- testDebugScene: two planes beside the top row, `p302ChannelMat` (a JSON `setup` material with the object-form texture input, plain and its red channel) and `p302_gradientMat` (a graph and a `{ gradient: [from, to] }` resolver registered from the scene file; shown on the Hub's toolkit page). The scene no longer lists `testTexture`: the texture closure adds it.
- `testTexture` uses the named `"REPEAT"` wraps.

### Project

**Added**

- The asset pipeline encodes a texture with `texOpts.flipY: false` stored as its source is (its own output, "unflipped" in the run); a texture array's or atlas slot's `texOpts` refuse `flipY: false`, and a merge palette fails on a member texture with it.
- The gather's texture closure (`devTools/gather/textureClosure.ts`), with the runtime's import-free `MaterialInputRefs.ts` on `engineImports.test.ts`' list. A save entry's material `inputs` merge key by key.

**Changed**

- `writeJsonSchemas` writes a transform's input side (the texture constants' names and numbers); `.schemas/` regenerated.
- The Hub: the toolkit page's "Writing a TSL material" (`setup`, a function per socket, the input forms, loading, graphs and input forms from code), the scenes-and-assets page's Textures and "A scene's textures", the ECS and streaming pages.
- The gather, scene, editors and init `CLAUDE.md`; `docs/techniques/asset-optimization.md`'s Orientation; the bundle, API and docs baselines (the app's first download 415,351 → 416,199 B gzip, the kernel's assets group 12 → 15 modules).
- The plans: p302 done; p299, p303, p304 and p305 no longer wait on it, and p990 has its follow-up: material variants as `NodeMaterialInstance`s.

## 2026-11-12 — p378_baked-members-out-of-the-scene-graph

Baked merge members out of the scene graph (p378, Tier 3.3 of the merging epic p370). A baked member's own mesh stayed in the scene graph, hidden, while its group's mesh drew it, and three walked it in every scene update and every render's projection: p377's far field found that walk to be about 60 % of the field's CPU cost. Its Phase 0 measured the member out of the graph against frozen in it (both matrix updates off) and split the rest of the members' cost. Out of the graph won by 2.2-3.7 ms at 400 sites, so a built member's mesh now leaves the scene graph in both modes, as a batched member's did since p375. On the far field (400 sites, 20,770 members, Apple M2, Chrome) the CPU frame went from 9.5-11.8 to 5.7-6.3 ms on WebGPU and from 10.8-13.2 to 5.9-6.5 ms on WebGL2, the image unchanged; `largeWorld` alone saves 0.13-0.23 ms. What the members still cost, the kernel's transform sync visiting every mesh entity (0.6-0.85 ms there), and a second scene walk a frame for every scene are follow-ups. The one behaviour change: a raycast of the root scene no longer hits a baked group's hidden members.

### Engine 6.10.0 (Sunset)

**Changed**

- A merge member's own mesh leaves the scene graph when its group draws it (`TAG_MERGED`'s add hook; `MergeSceneGraph.ts`): a built baked member now, as a batched member already did. Only a mesh directly under the root scene with no children leaves; a leave, a dissolve, a deleted group, an edit session and "Show unmerged" put it back under the root scene, and a rebuild and a disabled member leave it out. three's scene update, its render projections and a raycast skip it. Its readers (the builds, the in-place writes, the moved-member check, the overlay, LOD's measure, frustum culling, a deletion) don't need its place in the graph.
- A raycast of the root scene hits a baked group's mesh only, as it already hit only a batched group's batch: `getMergeMemberAtFace` maps a hit to its member. A member under another parent is still hit, hidden.
- A batched member with children of its own (an app's attachment) now stays in the scene graph, hidden, as a baked one does, where p375 took it out with its child. Nothing draws differently.
- The profiler's Objects tab totals count the scene graph, so they leave a scene's merged members out (testDebugScene's Mesh 24 / 734 → 24 / 34); the Merging tab counts them.

### App 1.24.1 (Preschooler)

**Added**

- largeWorld's far field's members modes (the debug env and prod test mode): `?hlodFieldMembers=graph|detached|frozen` (every built baked member of the world taken out of the scene graph, or its matrix updates turned off, once the scene step's builds are done; `window.__aekHlodMembers`) and `?hlodFieldWalk=once` (the root scene's walk run once a frame). The spike's probe splits the CPU frame further: each system's time and the projection walks per render (`src/app/shared/_dbg__hlodSpikeSplit.ts`).

### Project

**Added**

- `hlodSpike.ts --step draws`' members cases (`members@32:detached|frozen|walk-once`, `floor` with the same modes), `--cases p378` and `--reference <case>`, and the CPU frame's parts tables (the walk, the projection by render kind, the systems one by one, the rest of the submit; `frozen` against `detached`).

**Changed**

- The Hub's Mesh merging page: a member out of the scene graph, which member a ray hit, and "A large far field"'s figures with the members out.
- The `merging/` and debug `CLAUDE.md`; the bundle, API and docs baselines (the merging group 12 → 13 modules, 9,837 → 9,901 B gzip).
- The plans: p378 done, with its Phase 0 results; Phase 2 dropped. The p370 epic follows it, and p990 has its two follow-ups: `object3DSyncSystem` visiting every mesh entity each frame, and one scene update a frame instead of two.

## 2026-11-12 — p377_hlod-streaming-cell-proxies

HLOD streaming cell proxies (p377, Tier 3.2 of the merging epic p370): far static content drawn in few draws. Its Phase 0 measured four ways to fewer draws on p376's far field (400 ruin sites, 20,000 pieces) and chose the cheapest that paid: a streamed cell's kit meshes (a JSON mesh without `lod`: a wall piece, a pillar, rubble) are now their own far entries, so a `FAR` cell draws its kit as one `InstancedMesh` per geometry and material instead of nothing, measured as cheap as the cell merged into one mesh. No build-time cell proxy is built. For far content that doesn't stream, larger `AUTO` merge cells are a recommendation on the Hub (128-256 m save 2.8-6.2 ms of CPU a frame at 400 sites); the hidden members' scene graph walk it found is p378's. Nothing breaks: `instances` is deprecated, not removed.

### Engine 6.9.0 (Sunset)

**Added**

- `streaming.farEntries` (`'ALL'`, the default, or `'LOD_LEVELS'`, the rule before this version) in a scene's JSON (`SceneStreamingSettings`): which of a streamed cell's meshes get a far entry. Build time only, like `base` and `radii`: the gather reads it, the runtime settings drop it, and `setSceneStreamingSettings` warns once (one warning naming all three) and ignores it.
- `StreamingFarMesh.entries` (`aekasha/schemas`): a far group names its near entries by their index in the manifest's `meshes`, whose transforms are its instances. The gather writes it for every group (explicit-levels ones too), so a far instance costs the app's first download an index instead of a second transform (`streamingGrid`'s `__streaming` 6 % smaller before its ruins).

**Changed**

- A streamed cell's JSON mesh without `lod` is its own far entry (its `geo`, `mat` and shadows at its transform, in its cell's far group of that geometry and material), when it groups: a registered `geo` and `mat` and no `matOverrides`; one that wouldn't group gets none. Unchanged: a mesh with explicit `levels` (its coarsest level), `AUTO` and a `cullScreenSize` over 0 (none), an oversized mesh (kept), a light (none). Neither streaming scene's data changed with the rule.
- The far layer draws a group from `entries` (the near entries' `position`, `rotation` or `quaternion`, and `scale`), else from `instances`; no allocation per instance.
- The Streaming tab's JSON content: the manifest's cells, meshes and lights, then its far meshes as groups (with their instances) and meshes of their own; its note says a mesh without `lod` is its own far entry.

**Deprecated**

- `StreamingFarMesh.instances` and `StreamingFarInstance`: replaced by `entries`, which the gather writes instead; still drawn when a group has no `entries`, removed in engine 7.0.0.

**Fixed**

- A far mesh of its own (a far entry that doesn't group) no longer keeps the mesh's `merge`, so a far copy never joins a merge group from a `FAR` cell (a `BATCHED` member with explicit levels and an inline `geo` / `mat` or `matOverrides` reached it).

### App 1.24.0 (Preschooler)

**Added**

- `streamingGrid`'s ruins: a small kit (`streamingGridRuinBlock`, `streamingGridRuinSlab`, `streamingGridRuinPost` in the materials `streamingGridRuinStone` and `streamingGridRuinTimber`, cell-only) and a six-piece ruin in 16 cells (`cx` and `cz` each -7, -3, 1 or 5; 96 meshes), each piece `merge: 'AUTO'` (the scene's `mergeGroups` `AUTO` entry at 32 m) and, without `lod`, its own far entry: merged near, a ruin cell's three far groups far. Its Hub image shows a ruin.
- largeWorld's HLOD far field's ways (debug env and prod test mode): `?hlodFieldCell=<m>` (the `AUTO` cell size) and `?hlodFieldAs=members|proxy|instanced` (merged members, a cell's pieces of one material merged into one mesh, or one `InstancedMesh` per cell, geometry and material). The spike's probe gains `screenSizes`, `setCull`, `cpuSplitAsync`, `fieldDraws` and `rebuildAsync` (`src/app/shared/_dbg__hlodSpikeDraws.ts`), and `setupSkyAsync`'s `holdClouds`.

**Changed**

- largeWorld's ruins: `layoutRuins` places the pieces without making them (`RuinPiece`, `getRuinGeometries`, `getRuinMaterial`), and `createRuins` makes them from it, so the far field draws the same pieces each way; the scene's own ruins are unchanged.

### Project

**Added**

- `hlodSpike.ts --step draws` (`devTools/bench/hlodSpikeDraws.ts`): largeWorld's far field drawn each way (`floor`, `<as>@<cell>`, with `+cull25|50|75`), a page per case and run on both backends and three views: the CPU frame and its split (the submit, three's scene walk, the systems), the WebGPU scene passes and WebGL2's GPU frame, the draws, the rebuild and load times, and a screenshot compared with the reference's.
- The Hub's streaming page: a mesh without `lod` as its own far stand-in, `farEntries` and the two ways out, a merged kit's near ↔ far fade, the test scene's ruins. The Mesh merging page: "A large far field" (larger `AUTO` cells for far content that doesn't stream, with Phase 0's figures, and what they don't reach: p378), and its Streaming section's far entries.

**Changed**

- The SBP budgets for `streamingGrid`'s ruins (every scene's JSON is in the app's first download): the initial 394 → 398 KiB, `assets/index.js` 390 → 394 KiB and the `app` group 15 → 19 KiB (`sbp.config.ts`); the bundle baseline recorded again.
- The `streaming/`, `merging/` and gather `CLAUDE.md`, and `readme.md`'s streaming line.
- The plans: p377 done, with its Phase 0 results; p378 (a baked member's mesh out of the scene graph) written from them; the p370 epic and p990 follow them.

## 2026-11-12 — p376_hlod-merged-cluster-proxies

HLOD merged cluster proxies (p376, Tier 3.1 of the merging epic p370), not adopted: its Phase 0 measured simplified proxies of merge groups on a far field of ruin sites (largeWorld, up to 400 sites and 1,838 groups) and failed its gate. The proxies cut 39-50 % of the groups' triangles in view without saving GPU time on WebGL2, and the CPU frame followed the draws, one per group, which a proxy level doesn't change. So no group proxies are built; far static content in few draws continues as p377, from draws rather than triangles. The branch keeps the results, the spike's tools and a debugger fix found while measuring.

### Engine 6.8.1 (Sunset)

**Fixed**

- The debugger's GPU frame time on WebGPU: a render pass resolving with a negative duration counts as 0 instead of sinking the frame's sum (`_sumGpuMs`). Three r187 gives a shadow map pass with no caster in its frustum a stale timestamp, thousands of ms below its other one, so the stats panels' and the profiler's GPU figure read low or negative. That the figure sums passes which overlap on a tile-based GPU is still open (`docs/issues/gpu-timer-webgpu-frame-sum.md`).

### App 1.23.1 (Preschooler)

**Added**

- largeWorld's HLOD far field (`?hlodField=<sites>`, the debug env and prod test mode; `_dbg__largeWorldHlodField.ts`): ruin sites 200 m-1 km out, merged `AUTO`, and the spike's probe (`window.__aekHlod`, `src/app/shared/_dbg__hlodSpike.ts`) in largeWorld and testDebugScene, which the bench reads.

**Changed**

- largeWorld's `createRuins` takes the ground's height as a function and options (`RuinsOptions`: its sites, seed and `merge`), so the far field builds its sites with it; the scene's own ruins are unchanged.

### Project

**Added**

- `devTools/bench/hlodSpike.ts` (`--step simplify`: the proxies' simplification per variant and ratio; `--step frames`: the CPU and GPU frame, draws and triangles with and without proxies, on both backends, with `--field` for the far field), with `hlodSpikeFrames.ts` and `hlodSpikePage.ts`.
- The issue `gpu-timer-webgpu-frame-sum.md`.

**Changed**

- The `debug/`, `lod/` and `merging/` `CLAUDE.md` (p376 not adopted; the GPU timer's negative durations).
- The plans: p376 not adopted, with its Phase 0's results; p377 split from it, its Phase 0 written around draws; the p370 epic's status and tiers follow them.

## 2026-11-12 — p375_batched-mesh-batches

Batched merge groups (p375, the fifth child of the merging epic p370): a merge group's `mode: 'BATCHED'` draws its members as instances of one three.js `BatchedMesh`, for what a baked group can't take: members that move every frame (bodies included), transparent members and members with their own LOD. Each member is drawn where its own mesh would be, culled on its own, at its own LOD level with cross-fades, and the batch keeps each geometry's members together so WebGPU draws it in one draw per geometry (WebGL2 in one multi-draw). Its geometry slots are reused and a member can be rewritten in place, so a decal pool keeps the same buffers however long it churns, and a member can have its own colour and opacity. Measured on the spike scene, a batch takes 35-90 % off the CPU frame of drawing each mesh on its own, with moving bodies, a LOD field and decal pools; static content in view stays the baked group's. Nothing breaks.

### Engine 6.8.0 (Sunset)

**Added**

- `MergeGroupSettings.mode` (`MergeGroupMode`: `'BAKED'`, the default, or `'BATCHED'`) on `createMergeGroup` and a scene's `mergeGroups` group entry, and `MeshMergeOptions.mode` on a mesh's `merge`: a group made on first use takes its scene entry's mode, else the first joining `merge`'s; a `merge` naming the other mode is refused. `AUTO` keeps the modes apart (a `BAKED` key, and so its ids, unchanged) and counts each geometry once per batched group against its cap.
- A batched group (`aekasha/merging`): one `BatchedMesh` built from its members, each geometry added once and each geometry's members a block of instance ids, `sortObjects` off. A system at `APP_RENDER_SYNC` (`APP_RENDER_SYNC_ORDER.MERGE_BATCH_SYNC`, -0.25: after the pose producers) writes the matrix of each member whose transform changed from its own mesh's pose, interpolated bodies included; `DISABLED`, a scene load's hold and the engine's frustum culling hide a member's instance, never the batch. The batch is one entry in the spatial index, its bounds growing with its members. A batched member's own mesh is out of the scene graph while it's batched (three's scene update and a raycast skip it) and back when it leaves. On WebGPU the batch compacts its ids in place once its geometry runs pass twice its geometries; WebGL2 draws it in one multi-draw. Its code is a lazy chunk, loaded with a scene's first batched group.
- `perMemberCulling` (`BATCHED` only, default true): three's per-member frustum culling, in every pass; off for a batch always in view.
- Per-member LOD in a batched group: a member with a `LOD` joins when every level is drawable by the batch (the group's material, the batch's `castShadow`, a geometry agreeing with the group's; impostor levels refused), and a later `LOD` that isn't takes the member out of its group with a warning. The batch holds every level's geometry; a level change swaps the instance's geometry in place, and a cross-fade adds a second instance with the outgoing level, dithered through a per-batch fade texture (shadow passes too); LOD culling hides the instance, its fade included. A batch with a LOD member sorts its draw list by geometry range each pass on WebGPU.
- Geometry slots: a geometry no instance uses frees its slot, which the next geometry takes by best fit. `geometryReserve: { vertices, indices? }` (`MergeGeometryReserve`, `BATCHED` only) gives every slot at least that room, so a pool's buffers stop growing. `updateMergeMember` on a batched member writes its geometry into the batch again (rewritten in its slot, moved to one that fits past the reserve, or a new geometry on its mesh), and puts it last in the join order.
- Transparent batched groups and `transparentOrder` (`MergeTransparentOrder`: `DEPTH`, the default, back to front, or `JOIN`, the order the members joined, the newest on top), sorted every pass on both backends; a batched member's `renderOrder` must be the group's first member's.
- `setMergeMemberColor(entityId, { color?, opacity? }, world?)` and `MergeMemberColorOptions`: a batched member's colour and opacity multiplied into the group's material, written only on a change, without allocating; its own module, so a build carries it only when an app calls it.
- `getMergeMemberAtBatchId(groupEntityId, batchId, world?)`: the member a raycast hit on a batch names by its `batchId`.
- The Merging tab, windows and overlay with batched groups: a `BATCHED` badge, the members visible, the draw runs and compactions or the sort, the batch's geometries, vertices and instances, its slots and reserve, coloured members, its members' LOD levels and fades; a batched member's instance, colour and LOD, its pose fields moving it without an edit session. The LOD tab's window names a batched member's kind "mesh, drawn by its merge batch".

**Changed**

- A `BATCHED` group takes dynamic, kinematic and tier-frozen bodies, transparent materials and members with a `LOD`, which a `BAKED` group still refuses (its transparent and LOD refusals now name `BATCHED`); a `BATCHED` group refuses a mesh not directly under the root scene, a geometry whose index, attribute names, item sizes or normalization differ from the group's, another `renderOrder` and a `palette`. `createMergeGroup` throws for an unknown mode, a `BATCHED` palette group, and `perMemberCulling`, `geometryReserve` or `transparentOrder` without `BATCHED` (the schema refuses them too).
- `object3DSyncSystem` bumps an `OBJECT3D`'s version with each copy in `TYPED_ARRAY` storage, so a system can see a transform written in either storage mode.
- The kernel's LOD mesh draw delegate (`kernel/ecs/LodTargets.ts`, `@internal`): `lod()`'s plain-mesh level, cull and fade calls ask whether something else draws the entity (merging's batch does for a batched member); the `LOD`'s remove and delete hooks go through it.
- The app's first download: three's `BatchedMesh` ships with `merging()` (+4.6 kB gzip of three: its class is a statement of `three.core.js`, whose chunk is the main one; `docs/issues/three-classes-ship-with-their-chunk.md`), and `merging()` is 9.6 kB gzip. The budgets: the initial 387 → 394 KiB, `assets/index.js` 383 → 390 KiB and `merging` 8 → 10 KiB (`sbp.config.ts`).

### App 1.23.0 (Preschooler)

**Added**

- The `batchedMeshSpike` debug scene (p375's spike and each phase's exit): 2 000 members of 20 geometries as separate meshes, a baked group, a hand-built `BatchedMesh` or an engine batched group (`?bmsWay`), with kinematic bodies (`?bmsBodies`), three hand-made LOD levels and a camera dolly (`?bmsLod`, `?bmsDolly`), and a FIFO decal pool on a heightfield (`?bmsDecals=blend|cutout` and its pool size, rate, order and spawn mode), with a probe the bench reads.
- A `lodShowcase` lane, "Batched group": a sphere, a torus and a capsule with hand-made levels, every member of one `BATCHED` group at its own level. The lanes are 8 slots of 7 m.

**Fixed**

- The `lodShowcase` scene's hand-made mesh stands on its lane's line again (x −10.5), without the off-line warning.

### Project

**Added**

- `devTools/bench/batchedMeshSpike.ts`: the spike scene's bench (CPU and GPU frame, draws, the batch's runs and compactions, spawns, buffers over a long churn, pixel checks against separate meshes), and `scenes.config.ts`' `batchedMeshSpike` variants.
- The Hub's Mesh merging page: "Batched groups: members that move" with Per-member LOD, Pools, Which member of a batch a ray hit and When a batch pays; the mode through the page's other sections. The LOD and physics pages' lines on batched groups.
- Issues: `three-classes-ship-with-their-chunk.md` and `merge-update-starves-worker-build.md`.

**Changed**

- The root, `merging/` and `lod/` `CLAUDE.md` and the readme (batched groups in mesh merging, the `lodShowcase` lane).
- The bundle, API and docs baselines.
- The plans: p375 is `_DONE_` (Phases 0-4: the spike, the gate and each phase's measurements); p309's runtime decal pools are `BATCHED` groups (its D4 and Phase 4 rewritten from p375's results); the p370 epic's status follows it.

## 2026-11-11 — p374_multi-material-merging

Multi-material merging (p374, the fourth child of the merging epic p370): meshes of different materials share one merge group and one draw through a palette (`*.mergeMaterial.json`). The asset pipeline builds each map slot of the palette's `STANDARD` materials into one texture array, a layer per material; a merge material reads each vertex's material index, a table of each material's values and the arrays, and draws them all. A scene lists its palettes, and a named group's `palette` or an `AUTO` entry's `palettes` puts their meshes together: on the verification scene's field, 9 groups instead of 36. Measured there, a palette trades pixels for draws (its merge material costs 0.6-1.9 ms more GPU time a frame than the members' own materials, for 27 fewer draws), so the handbook says when it pays. Nothing breaks.

### Engine 6.7.0 (Sunset)

**Added**

- Merge material palettes (`*.mergeMaterial.json`, `MergeMaterialAssetSchema` on `aekasha/schemas`): 2-256 `STANDARD` material JSON ids, the slots `map`, `normalMap`, `orm` (packed from the members' `aoMap`, `roughnessMap` and `metalnessMap`) and `emissiveMap`, each with its `size` and `missing` (`NEUTRAL`, a neutral layer for a member without the map, or `SKIP`, a per-member branch), and `optimize`. The gather checks the members' class: a TSL or non-`STANDARD` material, `transparent`, a map no slot takes and any state the members don't agree on (`side`, `alphaTest`, `flatShading`, …) fail it, naming the material and the property; a slot no member uses and a feature only one member uses warn.
- A scene's `mergeMaterials` list (merging's schema part, so the feature manifest names `merging`): the gather inlines each palette (`SceneMergeMaterial`: its slots, each member's table values and their agreed state) and adds its slot arrays (the textures `<paletteId>.<slot>`) to the scene's `textures`, so a build carries a palette only for a scene that lists it.
- The merge material: `merging()` registers each listed palette's under the palette's id, with its table as the texture `<paletteId>.table`, owned by the scene, before the scene's code runs (a JSON mesh's `mat` can name it). A `MeshStandardNodeMaterial` reading the vertex's `aekMatIndex` through a flat varying, its table entry (an RGBA32F texture, 5 texels a member) and each slot's array (`sampleArrayLayer`), one path on WebGPU and WebGL2. The next scene listing the palette shares it. Its code is a lazy chunk (`MergeMaterialRegister.js`, 2.2 kB gzip) loaded by the first scene with a palette.
- Palette groups: `palette` on `createMergeGroup` (`MergeGroupSettings`) and on a scene's `mergeGroups` group entry, and `palettes` on the `AUTO` entry and a mesh's `merge` options (`MeshMergeOptions`; a mesh's list replaces the scene's, `[]` none). A palette group's material is the merge material, and it takes meshes whose material is the registered instance of one of the palette's materials (each joins with its palette index). `AUTO` keys a palette member by its palette, so a cell's materials of one palette share a group. The gather fails on a group or `AUTO` palette the scene doesn't list; `createMergeGroup` throws for an unregistered palette and for `palette` with `persistent`; a persistent mesh ignores `AUTO`'s palettes.
- `createMergeMaterialAsync(palette, tableId)` on `aekasha/merging`: a merge material made from (a copy of) a listed palette's data, unregistered, for a variant without a second palette JSON. The types `SceneMergeMaterial`, `MergeMaterialEntry` and `MergeMaterialSlotInfo` on `aekasha/merging` and `aekasha/schemas`.
- `MergePart.paletteIndex` (`mergeGeometryParts` and its async and register forms): the merge writes the `aekMatIndex` attribute (`Uint8`, `Uint16` past 255, `gpuType = IntType`) and each `MergePartRange` keeps the index.
- `SceneHooks.assetsLoaded(sceneData)`: a scene hook run, awaited, after the scene's assets loaded and before its code runs.
- `TransferableAttribute.isInteger`, so an integer attribute crosses to the assets worker and back as one.

**Changed**

- A merge keeps an integer attribute (`gpuType` `IntType` on every part) an integer, in the widest of its parts' arrays; it used to become a `Float32` and lose `gpuType`.
- The material array refusal says what to do: split the mesh into one per material, which a palette can merge.
- The app's first download: `merging()` 7.2 → 7.7 kB gzip (within its 8 KiB), the initial budget 386 → 387 KiB and `assets/index.js`' 382 → 383 KiB (`sbp.config.ts`).

**Fixed**

- `createMaterial` makes a `normalScale` or `clearcoatNormalScale` given as `[x, y]` or `{ x, y }` (a material JSON's) a `Vector2`: three's `setValues` left it a plain array, which three's node materials drew with a wrong normal scale.

### App 1.22.0 (Preschooler)

**Added**

- The `mergeMaterials` debug scene (p374's verification): the palette `ruinsPalette` (`ruinStone`, `ruinBrick`, `ruinMoss`, `ruinPlaster`, each building its layers another way; 11 procedural 256² textures from `devTools/assetPipeline/fixtures/mergeMaterialsFiles.ts`, with their outputs) on eight meshes drawn by the members' own materials, as a baked material array (the control), by the merge material and by a `SKIP` variant (`window.__mergeMaterials.show(variant)`), and a field of 1 600 meshes in 3 × 3 `AUTO` cells merged by palette, by palette capped at 65 535 vertices a group, by material or not, seen from above or close (`field(mode)`, `fieldView(view)`), each mode's groups and draws in `results`.

### Project

**Added**

- The asset pipeline builds a palette's slot arrays (a texture array job per slot a member uses, layer by member: its map, a packed ORM or a neutral layer; the slot's textures must agree on their sampler state), records them in `assets.lock.json` and rebuilds them when a member's material or texture JSON changes. The gather registers them, writes the palette's table entries and state, checks a shipped scene's palette outputs, and writes `.schemas/mergeMaterial.schema.json`.
- The Hub's Mesh merging page: "Palettes: several materials in one draw", with "When a palette pays" (the measurements and when not to use one). The asset optimization page: "Texture arrays" and "A palette's arrays". `docs/techniques/terrain-modular-kits.md`: the palette variation. `src/_engine/features/merging/CLAUDE.md`'s Merge materials section.

**Changed**

- The root, `merging/`, `devTools/gather/` and `devTools/assetPipeline/` `CLAUDE.md` and the readme (palettes in mesh merging, texture arrays in asset optimization).
- The bundle, API and docs baselines.
- The plans: p374 is `_DONE_` (its measurements in D5); the p370 epic's status and Branches and PRs follow it.

## 2026-11-11 — p373_merge-debug-and-member-editing

Merge debugging and member editing (p373, the third child of the merging epic p370): in debug mode, a Merging drawer tab lists the merge groups and what they save, a group's and a member's window rebuild, dissolve, remove and move them with undo, an overlay outlines a group's members and a group can be drawn unmerged for an A/B of its image and draw count. Edit sessions, on `aekasha/merging`, move a member over many frames without a write per frame (drawn on its own meanwhile, written back in place at the end), and a raycast hit on a group resolves to its member. A production build carries none of the debugger. Nothing breaks.

### Engine 6.6.0 (Sunset)

**Added**

- Edit sessions: `beginMergeMemberEdit(entityId, world?)` collapses the member's range in its group (in place, no rebuild) and draws its own mesh, which follows its `TRANSFORM`; `endMergeMemberEdit` writes the range where the member is now, draws it merged again and moves its physics body there (a fixed body doesn't follow its mesh); `cancelMergeMemberEdit` puts back the pose at the begin and ends; `isMergeMemberInEdit`. The session is the member's `MERGE_MEMBER._editPose` (`MergeMemberEditPose`), so a removed or deleted member's ends with it; a scene exit cancels the open ones, and a group rebuilt meanwhile keeps the member on its own until the end. The three session functions throw without `merging()`.
- `getMergeMemberAtFace(groupEntityId, faceIndex, world?)`: the member a raycast's face on a group's mesh belongs to (a binary search of the part table, no allocation); undefined for a member removed since the build or an entity that isn't a built group.
- The Merging drawer tab (`mergingControls`, last in `DEFAULT_DEBUG_DRAWER_TAB_ORDER`; the built-in `merge` icon): a summary (groups, members, merged and wasted vertices, each pass's draws now and unmerged, builds and in-place updates in the last second, the last build, the refusals), the group list and the refused entities with their reasons. In every scene of an app that lists `merging()`.
- The group window (state, settings, members, vertices, wasted vertices; Rebuild, which compacts, and Dissolve; its members' rows open their windows) and the member window ("Merged into" its group's window, its state, geometry, material and part, its position, rotation and scale as fields that move it in an edit session, "Remove from group"). Dissolve, remove and each move are undoable within the scene visit they were made in. The profiler's Objects tab opens both, and a group entity's manager links the tab.
- The highlight: each highlighted group's members outlined in view, in a colour per group that's the same on every visit, from the tab ("Highlight all groups", a row's toggle) or the group window; capped at 1 024 boxes a colour, the tab saying how many weren't drawn. It draws with `lines()`, and without it logs once.
- Show unmerged (a group's row or window): the group's mesh hidden and its members drawn on their own, their own culling back, until it's turned off or the scene exits.

**Changed**

- A merge build leaves a member in an edit session drawn on its own (collapsed in the new mesh), and enabling a member doesn't restore its range during a session. The debug env's moved-member check skips a member in a session.
- The app's first download: `merging()` is 7.2 kB gzip (7.0 kB in 6.5.0: the session guards and the debug figures' calls, which fold away), its budget 8 KiB (from 7). `MergeMemberEdit.ts` ships only once an app calls a session function.

### Project

**Added**

- The Hub's Mesh merging page: "Moving a member over many frames", "Which member a ray hit" and a Debugging section with a screenshot of the tab on the merging example. `src/_engine/features/merging/CLAUDE.md`'s Merge debugging section.
- The scene runner's `debugger` configuration shoots the Merging tab in every scene with a `debugger` entry, and largeWorld's group and member windows (`scenes.config.ts`).

**Changed**

- The Hub's debug suite page (the drawer's tabs and edit windows) and the merging example page; the root and `debug/` `CLAUDE.md`, `devTools/verify/CLAUDE.md` and the readme (mesh merging's debugging and edit sessions, the drawer's tab list).
- The bundle, API and docs baselines (the five functions and `MergeMemberEditPose` on `aekasha/merging`; merging 65 → 81 documented exports, 100 %; no debug code in any build).
- The plans: p373 is `_DONE_`; the p370 epic's status, roadmap and Branches and PRs (p372 merged on its own, p373 on its own branch) follow it.

## 2026-11-10 — p372_mesh-merge-groups

Mesh merge groups (p372, the second child of the merging epic p370): the `merging()` feature, the twelfth, on `aekasha/merging`. Static meshes that share a material are drawn as one merged mesh per group, in the main pass and in every shadow pass, while each piece stays an entity with its own transform, physics body and data. A mesh joins a named group or `AUTO`, which groups meshes by material, attributes, shadow flags, layers and a cell of the world. A scene's groups are built during its load, so its first frame is already merged and the pieces' own geometry is never uploaded. A merged piece can still be moved, disabled or removed: only its range in the merged mesh is rewritten. In `largeWorld`, 409 ruin pieces and props in 28 groups take the main camera's draws from 381 to 38 per pass and the CPU frame time down by 30-37 %. Nothing breaks. (p373, the groups' debug tools and member editing, followed on its own branch: the entry above.)

### Engine 6.5.0 (Sunset)

**Added**

- `merging()` (`aekasha/merging`; the template lists it last of the twelve features, after `physics()` so a scene's bodies exist when its groups are built). Without it, a mesh's `merge` warns once and the mesh is drawn on its own, and the functions below throw, naming the feature.
- `createMergeGroup({ id, castShadow?, receiveShadow?, persistent? }, world?)`, `addToMergeGroup(groupId, entityIds, world?)` (makes the group on first use; `'AUTO'` queues the entities as the `merge` prop does), `removeFromMergeGroup`, `updateMergeMember`, `rebuildMergeGroup`, `dissolveMergeGroup` and `getMergeGroupOf`, with the types `CreateMergeGroupOptions`, `MergeGroupData`, `MergeGroupSettings`, `MergeMemberData`, `MeshMergeDef`, `MeshMergeOptions`, `SceneAutoMergeEntry` and `SceneMergeGroupEntry`. A group is an entity (`MANAGED_BY` `MERGE`) that goes with the scene it was made in unless `persistent`. Its mesh sits at the centre of its members' bounds and is in the spatial index in their place.
- Builds: once a frame in `APP_RENDER_SYNC` (`mergeGroupBuildSystem`, at the new `APP_RENDER_SYNC_ORDER.MERGE_BUILD`, 0.5), with p371's merge, which loads with the first build. A group of more than 65 536 vertices merges in the assets worker, its new members drawn on their own until it's in.
- In place: `updateMergeMember` rewrites a moved member's positions, normals and tangents (a mirroring change included) without a rebuild or an allocation. A removed or deleted member's triangles are collapsed in place, and a group whose unused vertices pass a quarter builds again, compact. Disabling a member hides its range and enabling it writes it back. In the debug env, a member moved without `updateMergeMember` warns once.
- A mesh's `merge` (`MeshProps.merge`: `'AUTO'`, a group's id, or `{ group?, cellSize?, maxVertices? }`), in code, a `*.mesh.json` and a scene's inline mesh. It joins at the next build (or the scene load's end), so the checks and `AUTO`'s cell see the final entity, an import's bodies included; a mesh whose physics creation is pending waits for its body.
- `AUTO`: the group is picked by the material, the attributes, both shadow flags, the layers, `PERSISTENT` and a square x/z cell (32 m by default) under a vertex cap (262 144); a full group opens the next one in its cell. The ids (`auto:<key hash>:<cx>,<cz>:<n>`) are the same on every visit.
- A scene's `mergeGroups` (`mergingSchemaPart` on `aekasha/schemas`): an `AUTO` entry sets the scene's cell size and cap, a group's entry its shadow flags. A mesh's `merge` or a `mergeGroups` list names `merging` in the scene's feature manifest. In a scene with `streaming`, an `AUTO` cell size that doesn't divide the streaming cell size and a group spanning two streaming cells warn.
- Imported models: a `merge` custom property on a node (`ParsedCustomProps.merge`) and `spawnImportedAsset`'s `merge` for every visible piece (a node's property and a `meshProps` entry win), which leaves out the pieces of a physics group whose body isn't `FIXED`.
- The scene step: the scene's queued `merge`s and groups are built in its `entered` hook, worker builds awaited, while the loader is shown. A mesh that joins during a load is held from drawing (`TAG_DRAW_HELD`) until then.
- Refused with a warning naming the entity and the reason, the entity then drawn on its own: skinned, morphed and instanced meshes and pool instances, transparent materials, material arrays, another material than the group's, dynamic, kinematic and tier-frozen bodies, managed entities, `LOD`, a group already, a persistent entity in a group that isn't, attributes the group's can't take.
- The kernel's part (in every app): the component types `MERGE_GROUP`, `MERGE_MEMBER` and `TAG_MERGED` (a sixth reason in the visibility reconcile), `MERGE_BUILD`, and the `merge` prop's handler seam: +56 B gzip in an app without `merging()`.

**Changed**

- The app's first download: `merging()` is 6.9 kB gzip with the in-place updates, which ship once an app calls `updateMergeMember` or `removeFromMergeGroup` (6.0 kB without), plus `utils/CellKey.ts`; the merge code stays a lazy chunk. The budgets (`sbp.config.ts`): `merging` 7 KiB, the main chunk 382 KiB (from 380), the initial download 386 KiB (from 385). An app that doesn't list `merging()` carries only the kernel's part.

### App 1.21.2 (Preschooler)

**Added**

- `exampleMerging` (`src/app/examples/merging/`): a ruined courtyard of 282 pieces from a four-piece kit, drawn as five merged meshes (a named floor group and four `AUTO` cells): 16 draw calls, against 423 on their own. Space switches between the two, G swings the gate in place (`updateMergeMember`) and R topples a pillar out of its group.

**Changed**

- `src/index.ts` lists `merging()` last of the twelve features.
- `largeWorld` merges: its static props, resting objects and barbell are `merge: 'AUTO'` (the offscreen frustum culling props and the hovering crate stack stay on their own), and eight ruin sites of 398 walls, pillars, floor tiles and rubble stones (`largeWorldRuins.ts`, seeded) join them, in `AUTO` cells of 50 m: 409 members in 28 groups. Its look and its scene runner baselines changed.
- `testDebugScene` checks the groups: 200 boxes in one named group (`p372_grid`) and 500 `AUTO` boxes in three materials over four cells (12 groups; four of the boxes from the scene JSON).

### Project

**Added**

- The Hub: a Mesh merging feature page (joining a group, `AUTO`, imported models, members are static, scene loads, what can't be merged, when to merge, `largeWorld`'s measurements, streaming) and the mesh merging example page.
- `docs/techniques/terrain-modular-kits.md`: modular kits and tile-chunk worlds, built on merge groups.
- `src/_engine/features/merging/CLAUDE.md`.

**Changed**

- The Hub's asset optimization, scenes and assets, physics, toolkit and spatial index pages link mesh merging, and the architecture guide, the documentation intro (with an `aekasha/merging` row), the quick start and the smallest build page count twelve features. `asset-optimization.md`, the root and `kernel/init/` `CLAUDE.md`, `hub/CLAUDE.md`, `devTools/gather/CLAUDE.md` and the readme (Mesh merging in the Features, the examples) follow.
- The gatherer's schema parts end with `mergingSchemaPart`; the compiled `.schemas/` regenerated. The `aekasha/merging` alias (`devTools/aliases.ts`, `tsconfig.json`).
- The bundle, API and docs baselines (the new entry and its names; no debug code in any build), and the scene runner baselines of `largeWorld`, `testDebugScene` and `exampleMerging`.
- The plans: p372 is `_DONE_`; the p370 epic's status and the plans p372 blocks follow it.

## 2026-11-10 — p371_geometry-merging

Geometry merging (p371, the first child of the merging epic p370): several geometries, each with its transform, become one registered geometry and one draw, with a part table recording which vertex and index range came from which part. It works at three levels: from code (`mergeGeometryParts`, `registerMergedGeometry` and their `*Async` versions, which merge in the assets worker), as a `MERGED` geometry JSON listing parts, merged at scene load, and at build time for a model (an imported asset's `merge`, which joins the GLB's static pieces into `__merged` nodes). The ad hoc `mergeGeometries` calls in the toolkit's foliage, the gym's stairs and `largeWorld` use it now, with unchanged geometry. Nothing breaks.

### Engine 6.4.0 (Sunset)

**Added**

- `mergeGeometryParts(parts, { groups?, attributes?, indexed? })` and `registerMergedGeometry(parts, { id, groups?, attributes?, indexed?, isPersistent?, preWarm?, debugData? })` on `aekasha`. A part (`MergePart`) is a registered geometry id or a `BufferGeometry`, with an optional `matrix`, `materialSlot` and `key`. The merge bakes each part's transform into its positions, normals (normal matrix) and tangents. A mirrored part gets its winding flipped and its tangent `w` negated, so it isn't drawn inside out. `attributes: 'UNION'` (the default) fills a missing attribute (uv 0, colour 1, others 0, and a missing tangent is computed or else dropped with a warning), and `'INTERSECTION'` drops it. Attributes are read as values, so quantized (normalized) and interleaved parts merge with float ones. `groups: 'BY_SLOT'` makes one group per `materialSlot`. The index is `Uint16` up to 65 535 vertices, else `Uint32`, and `indexed: false` gives a non-indexed geometry. Morphed and skinned parts throw. The result's `userData.mergeParts` lists each part's `vertexStart`, `vertexCount`, `indexStart`, `indexCount`, `materialSlot` and `key`. `registerMergedGeometry` returns a taken id's geometry without merging. The types are `MergePart`, `MergeGeometryOptions`, `MergePartRange`, `MergedGeometry` and `RegisterMergedGeometryOptions`.
- `mergeGeometryPartsAsync(parts, opts?)` and `registerMergedGeometryAsync(parts, opts)`: the same merge in the assets worker (job `MERGE_GEOMETRY`, its module `AssetsSwitchMerge` loaded on the worker's first merge). Each geometry is sent once, however many parts name it, and the result comes back transferred. A refused merge rejects on the main thread before anything is sent, and the main-thread fallback (`fallbackToMainThread`) gives the same result. The async register captures the owner scope at its call (a streaming cell's merge stays the cell's), and of two overlapping calls with one id, the first to finish registers. Measured (Chrome on macOS, 4× CPU throttling): a 100k-vertex merge blocks the main thread for 39-61 ms synchronously and leaves no frame gap over 17.7 ms in the worker.
- `AppConfig.assets.mergeWorkerTarget` (env `VITE_ASSETS_MERGE_WORKER_TARGET`, a boot override and a "Geometry merges" row in the Assets tab) defaults to `WORKER_THREAD`, whatever `workerTarget` is.
- The `MERGED` geometry type (`*.geometry.json` and a scene's `geometries`; `GeoAssetPropsSchema` / `GeoAssetProps` on `aekasha/schemas`, `MergedGeoPart` / `MergedGeoProps` on `aekasha`). It takes `parts` (a geometry JSON's id or an imported piece, `<importId>/<nodeName>`, with a mesh's `position`, `rotation` or `quaternion` and `scale`, plus `materialSlot` and `key`) and the merge's options. The scene loader merges a scene's `MERGED` geometries after its other geometries, in parallel in the worker, loading the merge code (a lazy chunk, 3.0 kB gzip) with the first one. A merge that fails is logged and left out, and the load goes on. The parts stay loaded with their scene or cell. A mesh's inline `geo` can't be `MERGED`, and `createGeometry` throws for it, naming `registerMergedGeometry`.
- An imported asset's `merge` (`true` or `{ mode?: 'BY_MATERIAL' | 'ALL', exclude?: string[] }`, `ImportedAssetMerge` / `ImportedAssetMergeSchema` on `aekasha/schemas`). It is build time only, like `optimize`: see Project.
- The geometry info window shows a merged geometry's parts, where it was merged and the merge's time.

**Changed**

- The assets worker's chunk that held `GeometryTransfer` and three's `BufferGeometryUtils` is split in two (0.8 + 1.0 kB gzip), since the merge job needs only the first. The app's first download is unchanged. The embeds' first download grows by 0.1 kB (the scene loader's `MERGED` loop).

### Toolkit 3.0.1 (Gibbous)

**Changed**

- `generateTreeGeometry` merges its trunk and canopy with `mergeGeometryParts` (`groups: 'BY_SLOT'`, the same two groups), and `generateBushGeometry` its seeded spheres, each part placed by matrix. Positions, normals, uvs and the index are bit-identical to before.

### App 1.21.1 (Preschooler)

**Changed**

- `largeWorld`'s merged props and the gym's stairs use the engine's merge. The crates are one box placed twice, the barbell one sphere placed twice, and the stairs one step box placed ten times with `registerMergedGeometry` (`groups: 'NONE'`: the old per-step groups were never read by its single material). The geometry is bit-identical, and `largeWorld` keeps its `computeVertexNormals()` after the merge, so it looks the same.
- `testDebugScene` checks every level of the merge: three primitives merged in code next to the same parts as meshes (`p371_merged`), a `MERGED` JSON of three `aekashaSymbol` pieces on two meshes (one piece mirrored, one tilted), and `p371MergeKit`, a 20-piece GLB merged with `ALL` next to its excluded doors. The sun casts shadows on these rows, and the camera is moved back to frame them.

### Project

**Added**

- The asset pipeline's GLB merge step (`devTools/assetPipeline/gltfMerge.ts`, `mergeGLTFNodes`). It runs before the compression and the LOD chain step, so a `lodChain` is built from the merged mesh. Each piece's transform is baked into the import root's space (mirrored pieces included) and the pieces are joined into a new child of the import root: `__merged` (`ALL`) or `__merged_<material>` (`BY_MATERIAL`, the default). The nodes `exclude` names, physics nodes, joints and animated nodes stay as they are with their subtrees, and skinned, GPU-instanced, morph-target and non-triangle nodes stay with a warning. A file with `merge` is written even with optimization off. The stats (each merged node's parts, vertices and triangles, the kept nodes by reason) go into the lock entry, `last-run.json` and the run's line. The options are in the cache key with `GLTF_MERGE_VERSION`. The fixture generator `fixtures/mergeKitFile.ts` builds `p371MergeKit.glb`.
- The gather checks a `MERGED` geometry's part ids (`devTools/gather/mergedGeometries.ts`). It fails on a part that names neither a geometry JSON nor an import's piece, or that names a `MERGED` geometry, and warns about a part the scene doesn't list. It drops an import's `merge` from the generated data and fails on `merge` with a remote `fileName`. In a streaming scene, a mesh's `MERGED` geometry brings its parts into the cell, and the mesh is placed as a point (a large one needs `streaming.radii`).

**Changed**

- The Hub: the asset optimization page's "Merging a model's pieces", the scenes and assets page's "Merged geometries" (the JSON type, the code API and when to merge in the worker), and the streaming page's `radii` note. The docs: `docs/techniques/asset-optimization.md`'s "Merging pieces", `devTools/gather/CLAUDE.md`, `devTools/assetPipeline/CLAUDE.md`, `kernel/init/CLAUDE.md` (the merge job), `features/streaming/CLAUDE.md`'s limits, and the readme (geometry merging in the Features).
- The bundle, API and docs baselines (the new public names, the lazy `assets/GeometryMerge.js` and `assets/AssetsSwitchMerge.js` chunks; no debug code in any build), the compiled `.schemas/`, and `testDebugScene`'s scene runner baselines.
- The plans: p371 is `_DONE_`. The p370 epic's status and p372's `Blocked by` line follow it.

## 2026-11-10 — p354-phase0-spike

GPU-driven culling and per-instance LOD (p354, a child of the LOD epic p350): instance sets, on `aekasha/instancing`. A set draws an instanced LOD pool's levels for instances that are plain data in buffers, with no entity per instance. On WebGPU, a compute pass selects each instance's level with the CPU path's rules (screen size, hysteresis, cross-fades) and, for each camera that renders the set, frustum-culls the instances into per-level lists drawn by indirect draws. On WebGL2 the same set runs the same rules on the CPU, without entities. The CPU frame stays flat: 0.4-1.5 ms from 20k to 1M trees, against 3.6-166 ms for the pools (a minified build, Apple M2). With the sun's shadow, the GPU frame is 8.6 ms at 100k, against the pools' 13.1. Instanced LOD pools stay the path for content gameplay addresses and below about 20k instances; the Hub's LOD page says which to use. Nothing breaks.

### Engine 6.3.0 (Sunset)

**Added**

- `createInstanceSetAsync({ world, levels, maxInstances, lod?, receiveShadow?, maxVisible?, maxSlots?, preWarm?, entityOpts? })` on `aekasha/instancing`, which resolves an `InstanceSet` (or `null` when its scene exits during the load). The levels and `lod` take the pool's settings (`InstancedLodPoolLevel[]`, `LodDef`). An entity owns the set (`ComponentType.INSTANCE_SET`), and deleting the entity disposes the set. The types are `CreateInstanceSetOptions`, `InstanceSet`, `InstanceSetBackendKind`, `InstanceRange`, `InstanceSetData`, `InstanceSetStats` and `InstanceSetSlotStats`.
- A set's instances, in ranges. `addInstances(placements | matrices)` returns a range, or `null` when the instances don't fit. It takes the first free range they fit in, else appends. `removeInstances(range)` frees a range, and freed neighbours merge. `setInstanceMatrices(range, instances, offset?)` moves live instances, which keep their levels and fades; on WebGPU a frame's moves upload as one range per buffer. A streamed cell's content can add and remove its range: one set serves every cell.
- The GPU backend (WebGPU, a lazy chunk of 5.7 kB gzip). It has the buffers, the select, cull and finalize compute passes, and a draw per (level, material group) with its instance count written by the pass. Cross-fades draw both copies with a packed fade per list entry, on the kernel's dither. Octahedral impostor and cross-quad levels work like mesh levels. The pools' level materials are used through variants (3 node builds and 3 render pipelines for a three-level tree, plus 3 compute pipelines).
- Every camera draws a set from its own slot (`maxSlots`, default 8): the main camera, viewports, the debug camera, snapshots, `compileAsync`, and shadow cameras of every light kind. A slot is taken on a camera's first render and released after 120 frames unused. A shadow slot draws only the levels that cast (`castShadow` per level), and the fade dithers in the shadow pass too. The state advances once a frame, in the first dispatch after `lod()` writes the frame's inputs. Other renders that frame only read it.
- The CPU backend (WebGL2, a lazy chunk of 2.3 kB gzip): the same rules over plain arrays, into an `InstancedMesh` per level, uploading only each mesh's live part. It costs about 12-20 ns an instance, against the pools' 94-195 ns.
- `readInstanceSetStatsAsync(set, { state? })` (debug env and prod test mode): the drawn and overflowed instances per level and per camera slot, the extent, and with `state` the instances selected per level, culled, unselected and fading.
- `preWarm` compiles a set made during play between frames, once its group is added and the running scene load has settled, so it compiles with the scene's lights.
- The LOD tab: an "Instance sets" folder with a field per set (the backend, the copies drawn per level and per camera, culled, fading, overflow and triangles) and a "CPU backend (next sets)" checkbox. "Force level", "Freeze" and the fade time scale apply to sets too. Each set is a GPU memory source of its own (`instanceSet.<entityId>`) with its buffers, owned by its scene.
- The kernel's seams, all `@internal`: `utils/LodRules.ts` (the level selection with its hysteresis, the cull test and the fade step on plain numbers, which the pools' `LodSystem` and `LodFades` now call too), the LOD frame inputs (`setLodFrameInputs` / `getLodFrameInputs`, written by `lodSelectionSystem` once a frame), `getMainLoopFrame()`, the drawing pipeline hook (`kernel/render/DrawingPipeline.ts`' `addDrawingPipelineHook`), the drawn object's nodes (`kernel/render/InstanceMatrix.ts`' `drawnInstanceMatrix`, `LodFade.ts`' `setObjectLodFadeNode`), the LOD tab's content sources (`registerLodContentDebugSource`) and `runWhenSceneLoadSettled`.

**Changed**

- A LOD cross-fade ends at 1 − `LOD_FADE_END_EPSILON`, so a fade whose steps sum to just under 1 in floating point no longer lasts an extra frame: a 0.25 s fade at 60 fps is 15 frames, not 16. No scene runner baseline moved.
- The octahedral impostor material places each instance through `drawnInstanceMatrix`, three's `instanceMatrix` on an `InstancedMesh` or a set's fetched matrix. A pool's impostors draw as before.
- `DEFAULT_LOD_HYSTERESIS` is defined in `utils/LodRules.ts`; `aekasha/lod` still exports it.
- The `instancing` group's first download is 2.8 → 4.7 kB gzip (the set's front, its ranges and the entry; the backends are lazy).

**Fixed**

- A scene's `loadSettled` hook that removed itself skipped the next hook: they now run from a copy of the list.
- The GPU memory tab counted an `InstancedMesh` under the engine's catch-all "Instance buffers (InstancedMesh)" row even when another source named it. The catch-all sources now count last.

### App 1.21.0 (Preschooler)

**Added**

- `instanceStress`: GPU-driven culling's measuring and parity scene. A forest of up to 1M trees, drawn by instanced LOD pools or an instance set (`?stressPath=cpu|gpu`). It takes URL options for the count, the camera (an orbit or `STILL`), the fades, the sun's shadow or a spot or point light, a viewport, moving trees (`?stressMove=`), streamed cells (`?stressStream=`), impostor levels (`?stressImpostor=crossQuads|octahedral`) and `preWarm`. Its readout and `measure()` give the levels, the cull, the backend and the frame times. It runs as `instanceStress@pools` and `instanceStress@set` in the scene runner.
- `lodShowcase`: the "Instance set and cross-quads" lane (`lanes/instanceSetGrove.ts`), `treeGrove`'s trees drawn by an instance set next to the pool's lane, with the same levels and cull. Its description names the backend. The "LOD demo" tab's camera stops and level rows read the set. Both lanes take their trees from `createShowcaseTrees`, and the scene has 7 lane slots.

### Project

**Added**

- The bench tools (`devTools/bench/`): `npx tsx devTools/bench/instanceStress.ts` measures `instanceStress`' paths (`pools`, `set` on the GPU backend, `set-cpu`) at each count on its own dev server or a `yarn build:test` build, and prints the CPU, GPU and compute frame tables. `instanceStressLodTab.ts` drives the LOD tab's controls on both paths and compares them at six checkpoints and in snapshots of a held fade (`--shadow`, `--set-backend cpu`, `--webgl`). Their pure parts are tested. They log to `.cache/bench/progress.log`.
- The scene runner's scene `params` and `variants` (`scenes.config.ts`, `sceneSelect.ts`): a scene runs once per variant, each under its own baseline name (`instanceStress@pools`, `@set`).
- Issues: `scene-runner-hangs-after-a-vite-reload` (new) and `entity-persistent-flag-not-applied` (now also names the pool's gap).

**Changed**

- The bundle, API and docs baselines: `aekasha/instancing` gains the set's names. The new lazy chunks are `InstanceSetGpu.js`, `InstanceSetCpu.js` and `InstanceMatrix.js`. The main chunk is 392.3 → 395.8 kB gzip. Both embeds are unchanged, and no debug code is in any build. The SBP budgets (`sbp.config.ts`): `features/instancing` 4 → 5 KiB (the set's front), and the `app` group 14 → 15 KiB (`instanceStress`' scene data, which every scene's JSON puts in the first download). `lodShowcase`'s scene runner baselines and its Hub picture moved with the new lane.
- The Hub: the LOD page's "Instance sets" (a pool or a set with the measured numbers, the two backends, every camera, ranges and streamed cells, memory, seeing a set work) with a snippet from the lane, `createInstanceSetAsync` in its key APIs, and its intro. The Rendering page covers the drawing pipeline.
- The docs: `features/instancing/CLAUDE.md`'s "Instance sets", `features/lod/CLAUDE.md` (`LodRules.ts`, the frame inputs, the lane), `kernel/render/CLAUDE.md`'s "Drawing pipeline", the root `CLAUDE.md` (the map's instancing line, the bench tools), `devTools/verify/CLAUDE.md` (variants), the notes on GPU memory, the impostor material, streaming's limits and the scene load's settled hook, and the readme (instance sets in the Features and Technical highlights, the lane and `instanceStress`, GPU-driven culling off the Roadmap).
- The plans: p354 is `_DONE_`, and with it the LOD epic p350 (Tiers 0-3). Its Tier 4 research, whether three's `MeshletDrawingPipeline` serves huge single meshes, moved to `p990_follow-ups-from-done-plans.md`. p308's and p370's Related lines name p354.

## 2026-11-07 — p353_macro-streaming-grid

World streaming (p353, a child of the LOD epic p350): the `streaming()` feature, the eleventh, on `aekasha/streaming`. A scene can be larger than what fits in memory at once: it's cut into square cells, and each cell's content loads, shows at reduced detail or unloads by its distance to a focus (the main camera by default), through a per-cell state machine with three rings. A cell's content is near, far or kept (both). Code registers it per cell, and a scene's JSON meshes are cut into cells at build time. A cell reached during play is primed before it's drawn (textures uploaded and shaders compiled under per-frame budgets) and fades in; content leaving fades out. A cell owns its assets, and they're released when it unloads. Its physics bodies take its cell's simulation tier, and a far cell's bodies wait outside the world. Nothing breaks.

### Engine 6.2.0 (Sunset)

**Added**

- `streaming()` (`aekasha/streaming`; the template lists it last of the eleven features): `registerStreamingCellContent({ sceneId, cellKey, loadedAt?, load, unload? })` (`loadedAt`: `NEAR`, `FAR` or `NEAR_AND_FAR`), `unregisterStreamingCellContent`, `getStreamingCellKey` / `getStreamingCellKeyAt`, `setStreamingFocus` / `getStreamingFocus`, `getStreamingCellState`, `setSceneStreamingSettings`, `DEFAULT_STREAMING_RINGS` and `STREAMING_MIN_CELL_SIZE`. A scene's JSON opts in with `streaming: { cellSize, rings?, margin?, nearbyPhysicsTier?, fadeSeconds?, radii? }` (`SceneStreamingSchema` on `aekasha/schemas`).
- Cells, rings and layers. A cell is `RESIDENT`, `NEARBY`, `FAR` or unloaded by ring, with a margin against flicker. Its near, far and kept content are layers with their own loads, priming, fades and asset owner keys, and a layer leaving waits for the one replacing it. Loads and unloads run under `maxConcurrentLoads` and `maxCreateMsPerFrame`, nearest first. A cell no longer wanted cancels its load.
- The build-time manifest (`__streaming`, the gatherer): a streaming scene's JSON meshes are placed into cells, with their cell-only geometries, materials and textures, a far representation from each mesh's `lod` levels (an `InstancedMesh` far group per cell and asset), and oversized meshes kept by every cell they cross. The types are on `aekasha/schemas` (`StreamingManifest`, `StreamingManifestCell`, `StreamingManifestLayer`, `StreamingFarMesh`, `StreamingFarInstance`).
- Priming: a layer streamed in during play is held from drawing (`ComponentType.TAG_DRAW_HELD`), then its textures upload (`AppConfig.streaming.maxPrimeMsPerFrame`), its new materials compile in one pre-warm, and it's shown a few new materials a frame (`maxNewStructuresPerFrame`) and a few objects a frame (`maxShownObjectsPerFrame`, WebGL 2 16, WebGPU not paced). Each object draws its first frame unculled, still invisible, so its first draw never lands later when the camera turns to it.
- Fades: every streamed entity dithers in and out over `fadeSeconds` (the LOD fade's by default). This is a second per-object fade in the kernel's dither, composing exactly with a LOD cross-fade, the shadow pass included.
- Per-cell asset ownership (`kernel/assets/AssetOwners.ts`): what a cell's load registers is the cell's layer's, and it's released when its last owner goes.
- Physics per cell: a body takes its cell's tier (`RESIDENT` `FULL` or the tier policy's, `NEARBY` `nearbyPhysicsTier`, `FAR` `REMOVED`, a jointed group `STATIC`), moves to the cell it rolls into, and is created in its layer's tier. `PhysicsEntityOpts.initialTier` is public; characters pass `FULL`.
- The Streaming debug tab, its cell window and the overlay: cells per state, loads and releases, primings, fades, bodies by tier, GPU memory per layer and cell, far groups, the budgets to edit live, freeze or teleport the focus (`?streamingFocus=x,z`). A built-in icon, `streaming`.

**Fixed**

- A mesh or group entity created after the frame's `object3DSyncSystem` (later in `MAIN`, or in any `APP_*` stage) drew its first frame at the origin: its creation pose went only into its `TRANSFORM`. `createMeshEntity` and `createGroupEntity` now put the Object3D at its pose (and the mesh's scale) at once.
- A deleted mesh entity leaked three's render objects (`disposeMesh` detached the mesh without disposing it).
- A deleted `InstancedMesh`'s `lodFade` buffer stayed in three's GPU memory until it was collected. It's now disposed with its mesh.
- The GPU memory tab lists an asset that only one cell's layers hold under that cell.

### App 1.20.0 (Preschooler)

**Added**

- `streamingGrid`: 16 × 16 cells of 64 m at rings 1 / 2 / 5. Each cell has a terrain block with a coarse LOD level (kept), rocks with a far impostor `InstancedMesh`, crates (near only), and JSON beacons (far groups). A 320 m wall crosses six cells. The camera flies across, hovers on a boundary or stays, and the cells can bring a shader each ("A shader per cell").
- `streamingPhysics`: 12 × 12 cells at rings 1 / 2 / 4, each a ground slab, a crate pile in the tier policy and, on one row, a jointed chain, all kept. A kinematic plough mows the row on fixed steps and pushes crates across the edges, and each crate's tint shows its tier.

### Project

**Changed**

- The bundle, API and docs baselines. The streaming group's first download stays under its 4 KiB budget: the cells' machine, the bodies, the priming, the fades and the JSON content load on demand with the first scene that streams.
- The plans: p353 is `_DONE_`, and p350 tracks it.

## 2026-11-06 — p058-shared-instanced-builds

Shared instanced builds for the LOD fades and impostors (p058, a child of the LOD epic p350). three r187 shares one shader build between `InstancedMesh`es with the same material and attributes, but the fade mask and the octahedral impostor bound a per-mesh buffer when the shader was built, so 6.1.0 made their builds object-specific again: every dithered or impostor `InstancedMesh` built its own shaders. Both now bind per drawn object, and those meshes share builds like every other instanced mesh. The impostor bake also generates its atlas mips once instead of after every frame it copies. Nothing breaks.

### Engine 6.1.1 (Sunset)

**Changed**

- The LOD fade mask binds an `InstancedMesh`'s `lodFade` attribute per drawn object (a `ReferenceAttributeNode` subclass, `kernel/render/LodFade.ts`), and the octahedral impostor reads three's own `referenceAttribute('instanceMatrix', 'mat4')`, so neither marks its builds object-specific. `lodShowcase` loads with 49 shader builds instead of 69 (18 instanced instead of 38, none object-specific), and a forced level switch there builds none instead of 3-5. An InstancedMesh entity's fade copy shares the mesh's build. The impostor's second instance-matrix buffer, its version sync and its `updateBefore` are gone.
- An `InstancedMesh` on a dithered material without a fade of its own binds an opaque one, made once per mesh. It reads the per-object fade (`setLodObjectFade`) too, which an InstancedMesh entity fades by.
- The impostor bakes generate each atlas's mips once, at the last copy into it (`mipmapsAutoUpdate`), instead of after every frame and pass (286 mip chains fewer per 12 × 12 octahedral bake). `lodShowcase`'s rock bake: about 61 → 57 ms of CPU time.

**Fixed**

- `createLodFadeAttribute` called after the mesh's first draw was ignored: the mesh drew whole. The attribute an earlier build bound becomes the mesh's own.
- The LOD tab's impostor export no longer writes a plan citation into the exported JSONs' descriptions (`docs/issues/impostor-export-plan-citation.md`).

### App 1.19.1 (Preschooler)

**Changed**

- The four exported impostors' eight JSONs (`largeWorldRockImpostor`, `largeWorldTreeCross`, `lodShowcaseKnotImpostor`, `lodShowcaseTreeCross`) lose the plan citation from their descriptions, as a new export writes them.

### Project

**Changed**

- The bundle and API baselines: `api.json` gains the impostor bake's `@internal` `finishAtlasMips`, and `OctahedralImpostor.js` is 0.2 kB smaller (gzip). The new `LodFade.test.ts` checks the fade's binding rule.
- The plans: p058 is `_DONE_`, and p350 tracks it. The issue `impostor-export-plan-citation` is fixed.

## 2026-11-06 — upgrade-three-js-to-r187

three r187 (p057): `three` and `@types/three` 0.186.1 → 0.187.0. r187 fixes the two r186 leaks that kept memory after a scene was gone, the disposed lights (p056) and a removed `InstancedMesh`'s instance attributes. It also makes `three/tsl` tree-shakeable, so every first download is smaller. The rendered look moves slightly: the PMREM rewrite changes image-based lighting, and the ACES Filmic fit, physical specular in direct light, GTAO and shadows all changed. The scene runner's probe hashes, system order and character paths are unchanged, in Chromium and in Firefox. Three engine changes were needed for r187, and a fourth came out of re-measuring the pre-warm: it now compiles for the PostFX scene passes. Nothing breaks. `env.size` 64 and 128 are deprecated.

### Engine 6.1.0 (Sunset)

**Changed**

- three r187. PMREMs are cube render targets (#34585), and a face is at least 256. The sky box's environment bake target is allocated as three's generator allocates its own. Lit materials and blurred backgrounds look slightly different (better PMREM quality, upstream says; environment sampling 16-25 % faster).
- The sky box's environment map is 256 by default with or without `dayNight` (128 with it before), and `env.size` 64 and 128 bake at 256, three's smallest face. A day-night bake costs about 1.8× r186's 128 (5.8-6.0 ms against 3.2-3.3 on an Apple M2, frame time with CPU and GPU together). 256 costs the same as on r186, and 512 less (11.4-11.9 ms against 14.6). The re-bake rate doesn't change. A day-night sky's environment map costs ~2.6 MB more (HalfFloat with mips: ~4.2 MB at 256); every other size costs less (~16.8 MB at 512, 25 MB before). A change between 64 / 128 and 256 is no longer a rebuild.
- `getPMREMTexture` returns its source texture until the renderer has initialized: r187's `fromEquirectangular` / `fromCubemap` throw before `renderer.init()`.
- The sky light's forced first shadow render is gone: r187 sets `needsUpdate` in `setupShadow`. The sky box's cube target clears stay, because a `CubeRenderTarget`'s texture has no `renderTarget` link in r187 (`docs/issues/three-cube-render-target-texture-link.md`, not filed yet).
- Smaller first downloads (gzip, the main chunk; the committed bundle baselines): the app 391.6 → 377.1 KiB (its `three` group 254.5 → 239.3), the banner embed 290.6 → 270.3 (251.7 → 231.1), the uiKit embed 289.9 → 269.5 (250.7 → 230.0). The lazy `GLTFLoader` chunk grew 0.2 KiB and `ambientOcclusion.tsl` 0.1 KiB.

**Added**

- `RenderPipelineCompiler` (on `aekasha`) and `FeatureContext.setRenderPipeline(provider, compiler?)`: a render pipeline can compile a mesh in its own scene passes. PostFX's compiles in the scene pass's target, then in the depth / normal pre-pass's with its MRT. It skips the pre-pass when the chain was rebuilt meanwhile.
- A pre-warm compiles through the PostFX scene passes. `createMeshEntity`'s `preWarm` and the LOD pre-warm then cost no hitch on a PostFX scene: 440-640 ms without a pre-warm and ~200 ms with r186's depth-0 compile, on the Gym, measured with fresh shaders. The compile runs in the background, every frame 16-18 ms.
- The engine's compiles run one at a time (`kernel/render/CompileQueue.ts`), and every engine render runs with no render target or MRT held: the frame, `renderScene`, snapshots, the impostor bakes and the PMREM bakes. In r187 a compile in a pass's target and MRT keeps them set across the frames it yields to, so those frames drew into the pass's target (`docs/issues/three-pass-compile-holds-renderer-state.md`, fixed on three's `dev` by #35359).

**Fixed**

- A pre-warm compiled nothing for a mesh outside a default camera's view: `compileAsync` culled it against its own camera at the origin. The mesh is unculled for the call (`preWarmMesh`, and `prewarmGeometry`'s stand-in).
- Instanced meshes with LOD fades or octahedral impostors drew with another mesh's fades or instance matrices. r187 shares a node build between `InstancedMesh`es with the same material and attributes (#35007), and `LodFadeMaskNode` and `ImpostorInstanceMatrixNode` bind a per-mesh buffer in `setup`. In `lodShowcase`, 4 of the 8 fading meshes drew wrong. Both nodes now mark an `InstancedMesh`'s build object-specific (r186's behaviour for these meshes only). p058 plans the fix that keeps the sharing.
- The disposed light leak (p056): fixed by r187 (#34707) and by one PostFX pre-pass MRT for every chain build (`prePassMRT`). A new MRT per build added a render context per Gym visit, and each context kept that visit's camera and, through its render list, the visit's lights. Now the lights of at most two visits stay: the first and the latest (`docs/issues/three-render-list-keeps-lights.md`, not filed yet). The light scene's geometries stay flat across visits.
- The instance attribute leak: fixed by r187 (#34603, #34690). `largeWorld` ↔ `skyShowcase` keeps 62 attributes, 1.51 MB, on all four visits.
- The GPU memory tab's environment bake source reads r187's PMREM generator fields (`_sourceTarget`, `_boxMesh`), so the generator's working set is tracked again.

**Deprecated**

- `env.size` 64 and 128, removed in 7.0.0: they bake at 256. The schema still takes them. In the debug env, `registerSkyBox` and an applied `updateSkyBox` warn once naming them. The Environment folder offers 256 and 512 and shows a deprecated size as 256.

### Project

**Changed**

- The baselines on r187: the scene runner's snapshots (an even IBL shift everywhere; the Gym moved most, mean 4.7 levels on 0.5 % of its pixels, on edges), the about and GPU memory debugger shots, and the bundle and API baselines (`api.json` gains the compile seam's exports and the sky box's `DEPRECATED_ENV_SIZES` and `ENV_BAKE_MIN_SIZE`).
- The SBP budgets lowered to `suggestBudget` of r187's sizes: the app's initial 404 → 385 KiB, `assets/index.js` 401 → 380 and `three` 265 → 249; the banner's 313 / 311 / 262 → 277 / 275 / 241; the uiKit's 298 / 296 / 261 → 276 / 274 / 240.
- `yarn verify:devFiles` checks the `/@fs/` refusal with `/etc/hosts`. macOS has no `/etc/hostname`, and Vite answers a missing file with its SPA fallback (a 200), so the check failed there.
- The Hub: the rendering guide's Known issues (the two r186 leaks fixed, the r187 issues the engine works around) and its pre-warm under PostFX; the sky box guide's `env.size`; the smallest-build guide's floor on r187 (215.5 KiB gzip, 237.7 on r186).
- Issue files: `three-render-list-keeps-lights`, `three-cube-render-target-texture-link` (both not filed yet) and `three-pass-compile-holds-renderer-state` (fixed on three's `dev`), new. `three-bind-group-cache-light-leak` and `three-instanced-node-attribute-leak` are fixed. `renderer-custom-tone-mapping` and `three-animation-classes-in-builds-without-models` have a three r187 section.
- The plans: p057 (this upgrade) and p058 (shared instanced builds for the fades and impostors) and p311 (KTX2 cube sky boxes) are new; r187's features noted in p302, p304, p307, p350, p353, p354, p370, p374, p375, p427 and p990; p056 is `_DONE_`.

## 2026-11-05 — p622_engine-6-major

Engine 6.0.0 "Sunset" and toolkit 3.0.0 "Gibbous", released together with the app's 1.19.0. The major holds four branches: the debugger migration (p806), the stats and profiler graphs (p807) and the game UI components (p808), which merged into `main` ahead of the release with their sections here and no version bump, and p622, which releases them.

The release (p622) removes every API the 5.x minors and toolkit 2.x deprecated, reshapes the functions that took several optional positional parameters to the coding standards' options-object rule (with one written exception: an ECS world comes first when it's required and last when it's optional, and that trailing world is the only optional positional parameter left), and makes the simulation tiers a feature of their own, `physicsTiers()`, so an app that doesn't use them doesn't download them. A codemod, `npx tsx devTools/migrate/migrateEngine6.ts`, migrates an app made from the template (renames, moves, the reshaped calls, the component keys' `typeof`) and reports what needs a person, each report naming its subsection of the Hub's migration guide, "Engine 5 → 6", which lists every change with its replacement. On the template the codemod migrated all 19 modules that needed it (the same rules migrated this branch's app), and the one report, `physicsTiers()` for the tiers scene, was the only fix by hand.

The debugger migration (p806, the debugger UI overhaul epic p800's sixth child) rebuilds the debugger on the UI kit. The drawer, the tab host, the panes, the edit windows, the profiler window's shell, the editor drawer, the material editor, the on-screen tools and the dialogs are on the kit's components and tokens, in the compact density, dark by default with a theme setting. Tweakpane leaves `package.json`. A tab keeps working unless it uses a binding's Tweakpane side, and what a 5.x debugger saved loads in 6.0. The Hub's migration guide gets an "Engine 5 → 6" section.

The stats and profiler graphs (p807, p800's seventh child) replace stats-gl's on-screen panels with the debugger's own on the kit's time series, measured as the profiler measures (checked against stats-gl's on the same frames first), and move the profiler's Overview, Objects and GPU memory tabs from HTML strings to the kit's tables, bars, sparklines and lists, written in place. GPU timing has one owner, with compute and WebGL. `stats-gl` leaves `package.json`. Nothing public breaks.

The game UI components (p808, p800's eighth child) put the pieces games build again and again on `aekasha/ui`, in a new `ui/game/` folder: input prompts that follow the last used device, resource bars, a cooldown, a crosshair, a notification feed, an objective tracker, subtitles, a dialogue box, spatial navigation, a radial menu, a game menu, item slots, a hotbar, an inventory, item details, a settings menu, a controls page, world anchors, a compass and a minimap frame. Each is plain DOM taking plain data, so it works without the engine. Where the engine knows more, the kernel's device tracker and the toolkit's anchor sync feed it. The `exampleGameHud` scene uses every piece and plays with a keyboard, a mouse or a gamepad. Nothing breaks, and none of it is in a first download.

### Engine 6.0.0 (Sunset)

**Breaking** (the Hub's migration guide, "Engine 5 → 6", has each one's before and after and says which the codemod does)

- **`physicsTiers()`** (p622 D8, on `aekasha/physics`, id `physicstiers`, `requires: ['physics']`): the simulation tiers and the tier policy, which `physics()` installed in every app, are a feature of their own, listed right after `physics()` (the template does; every system keeps its order). Without it `requestPhysicsTier`, `setPhysicsTierPolicy` and `setPhysicsTierPolicyMember` throw naming the feature, `createPhysicsEntity`'s `tierPolicy: true` warns once and is ignored, and the getters answer `FULL` and `null`. A scene's JSON can't ask for it. Its exit hook runs before physics', so a scene's policies are deleted before its physics entities (a policy's delete reads no body).
- **`createPhysicsEntity(props, opts?)`** (p622 D3): `props` is the new `PhysicsEntityProps` (`colliders`, `body`, `target`), `opts` the entity's options with `tierPolicy` and the `world`. Was `(colliderParams, rigidBodyParams?, target?, entityOpts?, ecsWorld?)`.
- **The entity creators' world goes into their options** (p622 D4): `createMeshEntity(props, opts?)`, `createCameraEntity`, `createGroupEntity`, `createLightEntity`, `aekasha/lines`' `createLineEntity` and `createEntity(opts?)` take a `CreateEntityOpts` (new on `aekasha`: `CoreEntityOpts` and a code-only `world`), where the world was a third (`createEntity`'s second) parameter. A scene JSON's `entityOpts` don't change.
- **The scene functions** (p622 D4): `getScene(id, { silent?, throwOnError? })` and `createSceneLoader(sceneLoader, { isCurrent? })`, where the flags were positional.
- **A required world comes first** (p622 D2, D4, D5): `setLightEnabled(world, lightId, enabled)`, `getLightTargetId(world, lightId)`, `joinSpatialDomain(world, entityId, domainId)`, `leaveSpatialDomain`, `isInSpatialDomain`, `refreshSpatialRadius(world, entityId)` (the spatial functions' world was optional and last) and `getLodWorldSphere(world, entityId, lod, out)`. The callbacks an app implements (`SpatialRadiusProvider`, `LodTarget`) keep their parameters.
- **The instanced pools' own world** (p622 D5): `spawn(placements, entityOpts?)` and `despawn(entityId)` of `createInstancedMeshPool`'s and `createInstancedLodPool`'s pools take no world; they use the pool's `world`. An instance spawned into another world outlived the mesh's scene there and kept a slot in a disposed mesh.
- **The sky box functions** (p622 D6): `setActiveSkyBox(id, { sceneId? })`, `getSunDirection(out, opts?)`, `getMoonDirection(out, opts?)`, `getSunElevation(opts?)` and `getMoonPhase(opts?)`, the options a new `SkyBodyOpts` (`{ index }`, the sun or moon, 0 by default) on `aekasha/skybox`, where the index and the scene id were positional.
- **Physics** (p622 D7): `WorldAPI.setMaxCcdSubstepsSync` is `setMaxCcdSubsteps` (a setter, now on the worker proxy's type too). `PhysicsHooks` and `SolverFlags` leave `aekasha/physics` and `WorldAPI.step` its `hooks` (no collider could ask for the hooks, so they never ran); the mirrored `ActiveHooks`, `ActiveCollisionTypes`, `ActiveEvents` and `CoefficientCombineRule`, on no entry, went too.
- **`ComponentType` is an `as const` object** (p612, p622): the enum `CoreComponentType` is gone, so a key named as a type is `typeof ComponentType.TRANSFORM`. The values are the same.
- **The 5.x deprecations are gone** (p622 Phase 2), each with its replacement:
  - The kernel (`aekasha`): `CoreComponentType` (`ComponentType`), `registerOnAllSceneEnterings` (`registerOnAllSceneEnters`), `loadTexture` and `loadTextures` (`loadTextureAsync`), `SceneHooks.sceneDeleted` (never called), `removeFromGroupEntity`'s `deleteGeometries`, `deleteMaterials` and `deleteTextures` (never read: `deleteMeshes` releases them), `LoadSceneProps.updateLoaderStatusFn` (never read: the loader's own), `AppConfig.draggableWindows` (`registerDraggableWindow` / `registerDraggableWindowKind`).
  - Physics: `PhysicsState`'s `pausedTime` and `pauseDurationTotal`, with the internal `getPhysGameTime` (count fixed steps, `getPhysicsSubStepIndex()`).
  - Characters (`aekasha/character`): `createDynamicCharacter`'s `input` and `createCharacter`'s `controls` (a brain on an action map), with `CharacterInputOpts`, `CharacterInputCommonOpts`, `CharacterActionMappings`, `TankInputMappings`, `WorldFixedInputMappings` and `CameraRelativeInputMappings`; `CharacterInputHoldMode` (`PlayerBrainHoldMode`); `charData` (`config`); `createCharacter`'s `data`, `CharacterObject.data`, `DynamicCharacter.data` and `CharacterData` (the controller's `state`, `config.values` and `internal`); `CharacterObject.kind` and a body plan's `kind` (`bodyKind`); `keyBindingIds` and `mouseBindingIds`; `initialConfig` (the controller's `config.initial`); `CharacterCastRecord.resolvedAt` (`resolvedAtStep`).
  - The sky box (`aekasha/skybox`): the pre-3.0 `{ type, params }` shape (a JSON in it fails the schema, `createSkyBox` takes a layered definition only) with `LegacySkyBoxProps`, `isLegacySkyBoxProps` and `LEGACY_SKYBOX_WARNING`. A flat pre-3.0 `__saveData` entry parses and is ignored.
  - The debug entry (`aekasha/debug`): the dev files protocol's `DEV_FILES_ROUTE_BASE`, `DEV_FILES_TOKEN_HEADER`, `DEV_FILES_TOKEN_META`, `DEV_FILES_HASH_HEADER`, `AEK_GATHER_EVENT`, `DevFilesStageBody`, `DevFilesSaveDataWrite` and `DevFilesErrorBody`, and the test bridge's `TestBridgeProbeResult`, `TestBridgeSceneReady` and `TestBridgeSnapshot`, are `@internal` (the client API stays: `writeDevFiles`, `readDevFile`, `onDevDataGathered`); `createDebuggerTab`'s second parameter and `DebugGUIOpts` (the drawer's toggler stays in the middle of its edge).
  - The UI kit (`aekasha/ui`): the `T`-prefixed aliases (`TCMP` → `CMPHandle`, `TProps`, `TSettings`, `TListener`, `TListenerCache`, `TListenerCreator`, `TStyle`, `TAttr`, `TClassAction`, `TAnimChain`, `TAnimState`, each its `CMP` name) and `TDropDown` (`DropDown`); `getSvgIcon`'s `'small'` (`'sm'`) and the `uiIcon` / `smallIcon` classes it wrote; the string `kbd` of `ButtonProps`, `SplitButtonProps`, `MenuActionItem` and `MenuCheckboxItem` (a `createKbd`); `AddToastResponse.timeout` (`removeToast`); `CMPSettings.doCheckIsInDom` (never read).

**The debugger's tab types** (p806, on `aekasha/debug`): the functions keep their names and signatures (`createDebuggerTab`, `openDebuggerTab`, `updateDebuggerTab`, `removeDebuggerTab`, `isDebuggerTabOpen`, `persistDebuggerTabValue`, `debuggerListCMP`, the profiler's). So do every field of `DebuggerTabDef`, the sections and the item types' names (`DebuggerPaneBinding`, `DebuggerPaneFolder`, …, now defined over the kit's property grid items), `type: 'binding'`, a folder's `persistExpanded`, and `onChange` on user input only. A tab's `lsKey` values, its `uiLsKey` folder states and `AEK_debugDrawerState` from 5.x load. What breaks:

| 5.x                                                                         | 6.0                                                                                                       |
| --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| A binding's other fields go to Tweakpane's `addBinding` (anything is typed) | The kit's field props only: an unknown one is a type error, and at run time the tab's error line names it |
| `view: 'color'`, or a `color` param, on a number                            | `kind: 'color'`; an `{ r, g, b }` object is always floats, so `color: { type: 'float' }` goes             |
| `onChange(value, { prev, last, api })`, `api` a `BindingApi`                | `onChange(value, { prev, last, source, field })`, `field` the field's handle                              |
| `onCreate(api: BindingApi)`                                                 | `onCreate(field)`                                                                                         |
| `custom.build(parent: Pane \| FolderApi)`                                   | `build(container: CMPHandle)`; a returned function still runs on every refresh                            |
| `prev` on the `last: true` call is the last step's value                    | The value before the gesture                                                                              |
| A `THREE.Euler` is a point in radians                                       | A rotation field in degrees; the bound value stays in radians                                             |
| A typed number reaches the target unrounded (`1.0999999999999999`)          | Rounded to the step's decimals (`1.1`)                                                                    |
| `tweakpane` and `@tweakpane/core` are dependencies                          | Gone: an app that imports Tweakpane itself adds them to its `package.json`                                |

`interval: 0` still reads a monitor only when its tab refreshes, and `view: 'graph'` with `bufferSize` is still a graph monitor. `onChange` also fires on a field's `setValue` (`source: 'api'`), which no debugger code calls.

**Added**

- `DebuggerTabDef`'s `content(ctx)`: `ctx.scheduler` (`DebuggerTabContext`) is the tab's binding scheduler, so kit fields in a CMP section refresh with the tab and pause while it's hidden. `content()` without the parameter still works.
- `keepOnSceneChange` and `onSceneChange()` on a tab: the open tab is kept across a scene change and refreshed, after `onSceneChange`, instead of rebuilt. The engine's Statistics, Loop, Renderer, Physics API, PostFX, ECS, Characters, Cameras, Assets and Lights tabs keep.
- A pane binding (`DebuggerPaneBindingProps`, the kit field item's props) takes any of the kit's bindings (`{ get, set }`, `{ get }`, `{ value }`) besides a state key or a `target`, and `type: 'field'`.
- `uiLsKey` also keeps the label column's width (`labelWidth`, beside 5.x's `folders`). A pane's label column starts at 50 %.
- `DebuggerListDef`'s `label`, the list's accessible name.
- `AppConfig.debugDrawer.theme`: `'dark'` (the default), `'light'`, or `'app'` to follow the app's theme. The Debug tools tab's "Debugger theme" select changes it live and saves it in `AEK_debugTools` (`appearance.theme`).
- On `aekasha/ui`:
  - `interval: 'refresh'` on every field (`FieldOptions.interval`): the field reads only on its scheduler's `refresh()` and when it's revealed, never on a tick.
  - `TabDef`'s `separatorBefore`: a line before a tab in the tab list (no element: a `tablist` owns only tabs).
  - `createButtonGroup`'s `toolbar`: the APG toolbar (one tab stop, the arrows, Home / End) for items that act alone, which may be `createDropDown`s (`ButtonGroupItem`). An `aria-disabled` item is a stop, a `disabled` one is skipped.
  - `focusableWhenDisabled` on `createButton` and `createDropDown` (`aria-disabled` instead of `disabled`: still a tab stop, its clicks ignored), and a reason on `setDisabled(isDisabled, reason?)` shown as the button's tooltip or the trigger's title while disabled. `Button`'s `isDisabled`, `DropDown`'s `setDisabled`.
- The test bridge (`TEST_BRIDGE_VERSION` 6): `getDebuggerTabOrder`, `openDebuggerTab({ host, id })`, `openDebuggerListRow`, `focusDebuggerControl({ root?, name, nth? })`, `markDebuggerWindows`, `closeDebuggerWindows`, `openMaterialEditor({ material })` and `closeMaterialEditor()`, for the scene runner's `debugger` configuration. They name things by tab id, list row and control name, never by the debugger's classes.
- p807: the stats panels' GPU and CPT and the profiler's GPU and TFPS rows read WebGL 2 too (`EXT_disjoint_timer_query_webgl2`), where the profiler's rows were n/a; the Hz line reads any display's rate, where stats-gl's matched a list of rates and read nothing on a 132 Hz display.
- p807, on `aekasha/ui`: `TableTone`'s `'muted'`, the muted text at the regular weight with no mark, for a figure that isn't one (the profiler's n/a).
- p807: the test bridge's `markStatsPanels()` (`TEST_BRIDGE_VERSION` 7).
- p808, on `aekasha`: the last used device. `getLastInputDevice()` returns a `LastInputDevice` (`KEYBOARD_MOUSE`, `GAMEPAD` or `TOUCH`, with a gamepad's `family`), and `onLastInputDeviceChange(fn)` returns its remover. A key, a click, a touch, the wheel, a gamepad button or a stick past its dead zone switches the device. A mouse move alone doesn't switch away from a gamepad. The listeners start with the first read or callback and follow the input scope. The gamepad poll runs only while something listens and a pad is connected. `getGamepadFamily(id)` (`'XBOX' | 'PLAYSTATION' | 'NINTENDO' | 'GENERIC'`, from the vendor id or the name) and `GamepadInfo.family`.
- p808, on `aekasha/ui`: the game UI (`ui/game/`, 25 value names, the Hub's UI kit Game UI page). Its per-frame setters write nothing when a value is unchanged and allocate nothing. Colour is never a piece's only sign, reduced motion is followed, and its decoration (the crosshair, the anchors' arrows, the compass strip) is `aria-hidden`.
  - Input: `createInputPrompt`, which shows the binding of an action for the current device with its label, and `setPromptDevice` / `getPromptDevice`, which switch every prompt at once (`onLastInputDeviceChange(setPromptDevice)` is the wiring). The input glyph draws a gamepad's buttons, sticks and d-pad (`{ device: 'GAMEPAD', … }`) with the labels of the Xbox, PlayStation, Nintendo or generic family (`family`, `setFamily`), its face buttons neutral in colour.
  - The HUD: `createResourceBar` is a meter with a damage trail, a heal flash, segments and thresholds that show a word. `createCooldown` is a CSS sweep over any element, with its seconds and a "Ready in 3 s" description. `createCrosshair` has four shapes, a spread, a ring for a target, a slash for blocked and `showHitMarker` for a hit, a critical or a kill.
  - Text: `createNotificationFeed` merges a repeat by `key` ("×3"), `createObjectiveTracker` has counts, steps and completions, `createSubtitles` takes a speaker and has its size and background as custom properties, and `createDialogueBox` has a typewriter, a portrait and numbered choices.
  - Navigation and menus: `createSpatialNavigation` moves the focus by position, with focus groups and `data-aek-nav-*` overrides. Its `move` (a d-pad's) walks a composite and leaves it at its edge. `createRadialMenu` is picked by the pointer, a stick or the arrows. `createGameMenu` is a modal menu of pages with a back stack (a pause or a title screen).
  - Items: `createItemSlot`, `createHotbar`, `createInventoryGrid` and `createItemDragGroup`, which moves items between grids by a pointer drag or by a pick and a drop (a click, a key or a gamepad's button). `createItemDetails` compares an item's stats with another's, with an arrow, a sign and words.
  - Settings: `createSettingsMenu` has tabs of property grid items, a reset per page and for all, and reports each change for its owner to save. `createControlsPage` rebinds a key, a mouse button or a gamepad button. It captures the input before any action map sees it, offers a swap or a keep on a conflict, and reports the action's whole new list for `map.setBindings`. `setKitPreferences` / `getKitPreferences` write the theme, the UI scale, reduced motion and the density on a kit root: the styling guide's manual writes as one call.
  - The world: `createWorldAnchorLayer` places anchors from world positions. An anchor behind the camera hides, one off the screen can clamp to the edge with an arrow, a far one is culled, and a move is written only when its rounded position changes. `createCompass` scrolls the bearings with markers. `createMinimapFrame` is a frame for a viewport's slot, with a north mark, the player's arrow and zoom buttons.
- p808, on `aekasha/ui`: the loading overlay's `tips` (`tipIntervalMs`, `tipLabel`, `setTips`) and `image`, so it can be a game's loading screen. The tooltip's `content` takes a CMP or a function in place of `text` (an item's details).
- p622: `physicsTiers()`, `PhysicsEntityProps` (on `aekasha/physics`), `CreateEntityOpts` (on `aekasha`) and `SkyBodyOpts` (on `aekasha/skybox`), as above.
- p622: `AppConfig.physics.maxCcdSubsteps` (default 1, Rapier's; 0 turns CCD off) goes to every new world on both worker targets, a scene load's included, like the other world settings. The Physics API tab has a "Max CCD substeps" field, saved and restored before the first world and on the undo history with the solver settings.

**Changed**

- **The debugger's look** (a restyle, not a break): every drawer tab, profiler tab, edit window, dialog and on-screen tool takes the kit's components and tokens in the compact density, dark by default. Its old greys and Tweakpane's rows aren't tokens, so there's no restore. Restyle it by setting the kit's tokens on its roots (`[data-aek-debugger]`), not with its stylesheets' classes, which changed. The kit's own compact density is unchanged: a debugger row is 27 px (Tweakpane's 24), set by the 24 px target floor, so about 12 % fewer rows fit a screen.
- **The drawer:** an icon-only vertical rail of tabs on its outer edge, the scene tabs last after a divider. The toggler shows the drawer key's hint with `CONFIG.ts`' rebinding. A width handle on the inner edge (`role="separator"`, the arrows, Home; 280 px to 70 % of the bounds, default 400) is saved with the drawer's state, which also keeps each tab's scroll position. The toggler's click focuses the open tab, and a close with the focus inside gives it back to the toggler. While a scene loads the drawer is `inert` and `aria-busy`. The editor drawer has the same shell, and the material selector a height handle (Enter collapses it).
- **The debugger lists** are the kit's `createList`: one tab stop with the arrows inside, where every row and toggle was a Tab stop. The open windows show as the selection, and the toggles are row actions.
- **Monitors:** a boolean reads "On" / "Off" ("true" / "false" before), a monitor with `options` the option's label (the value before).
- **A debugger control's keys are the debugger's:** a key whose keydown goes to an element in a debugger root isn't seen by an app's action maps outside `DEBUG` or its key bindings until its keyup. Enter and Space click a focused debugger button, and the gym's player doesn't jump. A click on an on-screen tool doesn't take the focus, so the app's keys keep working after it. It costs the production `kernel/input` group 0.1 kB gzip.
- **The on-screen tools** are four kit toolbars in three rows (the top left "Debugger" and "Views", the top "Play", and a new bottom "Scene and camera" row). Toggles are `aria-pressed` (the accent, where the diamond was), undo and redo `aria-disabled` while there's nothing to do, each tooltip the tool's name and its debug key, and a refresh no longer rebuilds a group, so the focus stays. During a scene load every tool is disabled with "Loading the scene…" (`docs/issues/on-screen-tools-during-scene-load.md`, fixed).
- **The edit windows** (camera, light, physics entity, character, PostFX pass, ECS world, asset info) are property grids with the fields' context menu (Reset, Copy, Paste). A change applies on every write and is saved and recorded for undo at the gesture's end, with the value from before it. Their HTML headers and small icon buttons became rows: the actions, then the entity's info rows as text (5.x put a debug name into `innerHTML`). The camera's and a light's position follow each step. A physics body's or a character's pose is still edited as a copy that "Set position" or "Set rotation" applies, with the rotation in degrees. A light's shadow fields are enabled with "Cast shadow" without a rebuild. The ECS window's max entities and the spatial cell size step from their `min` (1000 and 0.5 now).
- **The panels:** LOD's impostors, the spatial index's domains and occupancy, and the Assets tab's loading figures are folders of one-line monitors, where Tweakpane wrapped text areas. The Assets tab's scope is a segmented control. The asset info window's layers and cells are kit tables, its sections folders whose open state every info window shares. The ray tester's hits are a kit list (at most 20, each copyable as JSON). The Ray cast tab's counters are tables beside a donut. The profiler's Settings tab has two reorderable lists (Alt + arrows or a drag) where 42 ▲ / ▼ buttons were. The day-night speeds are an exclusive button group.
- **The character state window** (480 × 560) has a toolbar (Freeze, Pin the gizmos, Copy as JSON), its groups as folders titled with their counts, and "Show notes" for the keys' notes as hints. Properties are number fields (degrees for an angle) and checkboxes with the kit's reset button, plus "Copy changes" and "Reset all". The freeze copies the values, so a folder opened while frozen shows that moment. Its update reads only the shown fields (about 0.06 ms a frame with every folder open).
- **The dialogs:** About's values are set as text, with kit links and buttons, and "Copy info" announces its result. The key shortcuts dialog is on `createTabs`, each chord a `createKbd`, and an inactive row is struck with a badge saying why (it was at 50 % opacity, below AA).
- **Accessibility:** axe found 660 violations on 68 debugger roots in 5.x (labels, contrast, names, target sizes), and 0 on 69 now.
- **Sizes** (`yarn build:test`): the debugger's lazy JS chunks 221.5 → 204.2 kB gzip (about 8 %; Tweakpane's 30.5 kB chunk gone), their CSS 12.6 → 10.9 kB. Production's first downloads are unchanged (app 384.4, banner 287.4, uiKit 286.6 kB gzip); the kit's `BindingScheduler` chunk is 0.2 kB gzip larger. The frame cost with a window or tab open is within the noise of 5.x's. A tab's click takes longer, since the kit builds its DOM in it, but the time to the next frame is about the same (the sky box tab 2.4 ms longer).
- **The kit's scheduler** keeps each parent's `hidden` and fieldset `disabled` answers for the length of one refresh or tick, so a folder's fields share one walk to the root. A kit write of either clears them. In the character state window `closest()` fell from 7.8 to 1.1 ms/s.
- **The kit's icons:** a button's, tab's or drop-down trigger's SVG is a block in its `1em` slot, and the global `.uiIcon svg` rules (`width: 100%`, inline-block on the baseline) are gone from `kit.scss`, with the debugger's `.aekIcon` reset. The icons box in the Hub's component library is 19 px shorter, and the other pieces' icons moved a few pixels. A kit list's icons in the compact density are 11 px.
- **A static list's disabled row** is drawn in `--aek-text-muted` (its text is content, not an inactive control). An interactive list's keeps `--aek-text-disabled`.
- The big debug modules are split by what they do, so every file and function is within the coding standards' sizes and no p800 header is left: the camera, lights, physics, Debug tools, LOD, spatial index, ray tester, assets, character state window and material editor.
- **The stats panels** (p807) are the debugger's own: one debugger root in the bottom-left corner in its theme and density, a panel per figure (TFPS, FPS, CPU, PHY, GPU, CPT) with its label, the figure written four times a second, the graph's lowest and highest sample and a kit time series (a sample 30 times a second, the worst frame since the last, so a hitch shows). Each figure is the profiler's: CPU is the main loop's CPU time per frame, the render's submission included (stats-gl's "CPU" left it out, 7-15 % of ours), and each panel's tooltip says what it spans. Hz is a line of the FPS panel. The Statistics tab's toggles and Horizontal apply without a reload (PHY still after one), and the GPU timer runs only while something reads it. With "Open from stats panels" the panels are a button (Tab, Enter, the tooltip "Open the profiler (F8)"), else a group named "Frame statistics". The debug toaster sits above them at any height. They cost within stats-gl's main-thread time and allocate about 95 % less.
- **The profiler's Overview, Objects and GPU memory tabs** (p807) are the kit's tables, stacked bar, sparklines, list and segmented control, built once and written in place, so a sort, the focus and the scroll survive a refresh, and their layout and style time per second fell by half or more. The Overview has a header row; an n/a value reads a muted "n/a" with its reason in the detail, and a warning says why in words. Objects' tables have column labels, a bar of the share in view against the Total footer, and an Edit icon button per heaviest object, named by the object. GPU memory's categories, untracked and sources sort by a header; a source's id is on its name's second line, the current scene's owner has a "current" badge, and an empty diff shows its headers and its empty text.
- **A profiler tab hears a scene change** (p807): an app's `createProfilerTab` tab is built again on a scene change unless it has `keepOnSceneChange`, as a drawer tab is (the profiler never heard one before). The built-in tabs keep, and Objects' history starts again.
- **GPU timing** (p807): one timer resolves the render and compute timestamps for every reader (the stats panels, the profiler, the PostFX profiler, the sky box's bake stats), where stats-gl resolved them too.
- **The kit's sparkline** (p807) makes each slot's x text once and takes the area's path from the line's: the same paths, about 40 % less allocated per draw. The table keeps its key sets between renders.
- **Sizes** (p807, a `VITE_APP_ENV=test` build): the debugger's lazy JS chunks 200.4 → 198.8 kB gzip (stats-gl's 10.3 kB gone; the panels, the GPU frame times and GPU memory's views added). Production's first downloads are unchanged.
- p808: in an embed's `CANVAS` input scope the gamepads are read while the focus is anywhere in the mount's container (a HUD menu's button), not only on the canvas, so a gamepad can drive a menu in an embed.
- **Sizes** (p808, production): the game UI and the device tracker are in no first download (`_engine/ui/game/` and `kernel/input/InputDevice.ts` at 0 in every profile). The app's first download is 384.4 → 387.0 KiB gzip. The viewports took 1.2 kB of that: the game HUD's minimap is the first shipping caller of `createViewport`, so its code and slot styles ship with the feature. The loading overlay's tips took 0.4 kB and the gamepad family 0.3 kB. The banner's and the `uiKit` embed's first downloads are unchanged. The `uiKit` embed's game window (a bar, a hotbar with cooldowns, a feed and a prompt) is 7.6 KiB of script and 2.6 KiB of styles, loaded by its button.
- **Sizes** (p622, production): the app's first download is 387.0 → 385.8 kB gzip with `physicsTiers()` listed (the removals: `aekasha/character` 0.7 kB, the sky box's legacy shape 0.6, the input bindings the character no longer imports 0.2; the tiers' feature module and guard +0.3). Without `physicsTiers()` the template's first download is 381.0 kB (−4.7 kB, −1.2 %): the tiers' and the policy's modules move into the chunk of the scene that uses them. The banner's (287.4 kB) and the `uiKit` embed's (286.7 kB) are unchanged; the `uiKit` embed's `Kbd.js` chunk is gone (only the string `kbd`'s `import()` split it off).

**Removed**

- `tweakpane` and `@tweakpane/core`.
- The `--aek-rem` custom property (internal since p801) and `ui/styles/variables.scss`.
- `DraggableWindow.scss`' debugger helper classes `winSmallLabel`, `winSmallIconButton`, `winNotRightPaddedContent`, `winFlexContent` and `winPaddedContent`.
- `stats-gl` (p807): an app that imports it itself adds it to its `package.json`. With it went the `@internal` `getStats` and `getStatsCmp`, `StatsOptions`' stats-gl-only fields and `Stats.scss`.
- p622: the modules of the removed APIs (`kernel/assets/TextureSync.ts`, `features/physics/PhysicsWallClock.ts`, `features/character/CharacterInputSchemes.ts`, `features/skybox/LegacySkyBox.ts`), the debug tab's one-time `AEK_debugSkyBoxStates` migration (a browser that still has the key keeps a dead one), and the drawer toggler's placement classes (`TOP`, `MIDDLE`, `BOTTOM`).

**Fixed**

- The kit's focus trap counted a `tabindex="-1"` control as Tab-reachable, so a window's first focus could land on a roving composite's unselected item.
- A click on the middle of a property grid's folder heading, or a full-width button row, started a drag of the label column's separator.
- A debug window's title icon was drawn as wide as the window (the About dialog's giant Æ).
- The Lights tab read no type for a load's last light (`??` in its row's icon). It refreshes a microtask after the light's tags, once per task.
- An app's action map took Enter from a focused debugger control (`docs/issues/action-map-keys-on-focused-debugger-controls.md`, fixed).
- The profiler's Objects tab mixed two scenes' samples in "Over time" after a scene change (p807).
- `createViewport` called the debugger's GPU memory registration unguarded, so an app that made a viewport shipped `debug/GPUMemory.ts` and `debug/Profiler.ts` in its production build (p808: the game HUD's minimap made `yarn verify:baselines` fail on it).
- A field's `reset()`, and the form's, wrote nothing when the field hadn't read its value since the app changed it (a settings tab never opened). It reads the bound value first now (p808).
- A max CCD substeps value set on the running world was lost at the next scene load, and there was no setting for it (`docs/issues/physics-ccd-substeps-setting.md`, fixed by `maxCcdSubsteps`, p622).
- The physics API mirrored five Rapier enums and a hooks parameter nothing could use (`docs/issues/physics-unused-rapier-enums.md`, fixed by their removal, p622).

### Toolkit 3.0.0 (Gibbous)

**Breaking** (the migration guide's "Toolkit 3.0.0"; the codemod moves and renames the imports and writes the `typeof`)

- `createSeededRandom` leaves `aekasha/toolkit/geometry` (it was a copy): import it from `aekasha`.
- `PhysicsParams` is `MovingPlatformPhysicsParams`.
- `DeleteMeshOptions` and `MovingPlatformOptions.deleteMeshOptions` are gone (never read: the platform's `controls.delete()` deletes its entity, its mesh and its body).
- `HoverToolComponentType`, `FollowToolComponentType`, `SunShadowFitComponentType` and `WorldAnchorComponentType` are `as const` objects, not enums, with the same values. A member named as a type is `typeof HoverToolComponentType.HOVER`, and the key itself as a type (the enum's union) `(typeof HoverToolComponentType)[keyof typeof HoverToolComponentType]`. The `declare module 'aekasha'` blocks' keys work as they are.

**Added**

- p808, on `aekasha/toolkit/ecs`: `registerWorldAnchorSync(world, { layer, compass?, camera?, size? })` and `unregisterWorldAnchorSync(world)` feed the UI kit's world anchor layer. One `LATE_MAIN` system moves the anchor of each entity with a `WORLD_ANCHOR` component (`WorldAnchorComponentType`, `{ anchor, offsetY? }`) to its `OBJECT3D`'s world position. It then updates the layer from the active camera and the canvas size, and turns the compass by the camera's heading. Removing the component or the entity removes its anchor. `getCompassBearing(dx, dz)` gives a direction's bearing (north is -z, east +x). With 200 anchors the layer's update took about 0.12 ms a frame (Chromium on macOS).

**Changed**

- p808: `createFollowObjectCameraRig` with `getMouseMoveInput` starts its orbit from `offset`'s direction, its pitch kept inside the orbit's limits. Before, it started 60° from straight up whatever the offset. The default offset starts at 63°.

### App 1.19.0 (Preschooler)

**Added**

- p808: the game HUD example (`exampleGameHud`, "Example: A game HUD", with its Hub page). It plays with a keyboard, a mouse or a gamepad, and saves its settings and bindings in `localStorage`. A character in a small arena uses every game UI piece:
  - prompts that follow the device, health and stamina bars, a hotbar with cooldowns and a crosshair with hit markers on physics crates (each shot a physics ray, drawn and counted by the debug tools);
  - nameplates and a clamped waypoint, a compass and a minimap viewport;
  - the feed, the tracker, subtitles and a conversation with an NPC;
  - a radial menu, the pause menu, an inventory with a chest and a settings menu with a controls page.
- p808: the `uiKit` embed's game window ("Open the game HUD"): a health bar, a hotbar of two items with cooldowns, an input prompt and a feed. The first window is 220 × 240 for its fourth button.

**Changed**

- The debug tab example's tab gains a CMP section of kit fields on `ctx.scheduler` (the `debug-tab-kit` region the Hub shows): a "Ring" folder with a slider of the boxes' ring radius (persisted, with undo at the gesture's end) and a monitor of their spacing with `interval: 'refresh'`. Its colour binding is `kind: 'color'`.
- The app's other scene tabs (`lodShowcase`'s, `assetCompare`'s, `space`'s) work on the kit unchanged.
- p622: on engine 6.0.0 and toolkit 3.0.0. `src/index.ts` lists `physicsTiers()` right after `physics()` (the `physicsTiers` scene uses the tiers), and the engine 6 codemod migrated 19 app modules (the physics entities, the creators with a world, the light setter, the spatial and LOD calls and the pools' `spawn` in `largeWorld`, `lodShowcase`, `exampleLod` and the other scenes), with every scene's probe hash unchanged.

### Project

**Added**

- The scene runner's `debugger` configuration (in `all`; `devTools/verify/sceneDebugger.ts`, its pure parts `debuggerChecks.ts`). After `mainThread`'s run, on the scenes with `debugger` settings (`testDebugScene`, `thirdPersonGymScene`, `lodShowcase`, `assetCompare`, `space`, `exampleDebugTab`), it records and compares each tab host's tab order, a shot of every tab, profiler tab, window, dialog and the material editor, and axe on each. Any violation fails, a recording run too. It also runs four undo / redo scripts: a declarative slider, a window's field, a list toggle and the day-night row.
- p807: the `debugger` configuration shoots the stats panels (`stats.panels`, on `testDebugScene`, their figures masked) with axe.

**Changed**

- On WSL2, `yarn verify:scenes` and `yarn verify:embed` drive the Windows Chrome (or Edge) headless on the machine's GPU, over CDP, instead of WSL2's Chromium on SwiftShader. They fall back to that with a reason, and `--webgl` or `AEK_VERIFY_WINDOWS_CHROME=false` asks for it.
- The Hub:
  - The debug suite's guide: a pane as a property grid and its binding rules, `onChange`'s `last` and `prev`, `keepOnSceneChange`, the label width, and a new "Kit components in a tab".
  - The debug tab example's walkthrough ("Kit components in the tab").
  - The migration guide's "Engine 5 → 6" section (in progress): what stays, the breaks, what reads differently, what's new.
  - The forms binding guide's last lines point at the debug tabs.
  - The design document: the debugger's theme and density.
  - The component library: a viewport toolbar and a disabled but focusable button and drop-down, the vertical tabs' divider, and a monitor's "Bodies on refresh". The dev library's "Tweakpane parity" box is gone, and its "Debugger parity" box keeps p807's 13 tables, the budget bar, the sparklines and the component types' list.
  - Both pages' `tweakpane` tags are gone.
- `yarn verify:baselines`: `api.json` (the additions above and the `@internal` modules: `ui/overlays/DebuggerRoot.ts`, `ui/forms/binding/AncestorReads.ts`), the bundle baselines and `docs.json`. `yarn verify:ui`'s screenshots re-recorded for the icon slots.
- The root `CLAUDE.md`'s Debug system (on the kit), `src/_engine/debug/CLAUDE.md` (the builder, the host's scheduler, `keepOnSceneChange`, the theme, the density, the styles), `src/_engine/ui/CLAUDE.md` (its "until p806" lines resolved), `src/_engine/debug/editors/CLAUDE.md`, `devTools/verify/CLAUDE.md`, and the readme: the drawer on the UI kit, Tweakpane out of the credits, example 6's `AppConfig` with `debugDrawer: { theme }`.
- The plans: p806 is `_DONE_`; p800, p801, p803, p804, p805, p622, p150 and p373 follow.
- p807: the `debugger` configuration's masks cover the Overview's value and detail cells, Objects' census time and sparklines, and GPU memory's "Reached" times (a wall-clock time whose width made the shot pass or fail).
- p807, the Hub: the debug suite's guide gains "Stats panels" and the profiler's tabs as built; the UI kit's data page "A frame graph in your HUD"; the dev library's "Debugger parity" box is gone (its rows ported), and its notes on the table, stacked bar, sparkline, stat tile, chart and time series say what p807 built.
- p807: `yarn verify:baselines`' `api.json` and `docs.json` (`getStats` and `getStatsCmp` gone, the `@internal` `updateProfilerScene` added); the About dialog's packages lose stats-gl's row; `_dbg__DebugKeyShortcuts.test.ts` pins the key platform (on macOS the hint read `⌃+M`).
- p807: `src/_engine/debug/CLAUDE.md` (the stats panels, GPU timing's one owner, the profiler's and GPU memory's tabs on the kit), the root `CLAUDE.md`'s pointers to it, `devTools/verify/CLAUDE.md` (the stats panels' shot), and the readme: the stats panels in the debug suite, stats-gl out of the credits.
- The plans: p807 is `_DONE_`; p800 and p806 follow.
- p808: `yarn verify:embed`'s kit scenario opens the game window. It checks that the pieces are inside the container, the font sizes match at both host roots, and the potion's use (the meter, the cooldown, a feed line). Its style check now leaves out every `@property` the kit's stylesheets register, not only `tokens.css`'. The cooldown's `--aek-cooldown-progress` stays on the host after an unmount, since CSS has no scoped registration.
- p808, the budgets (`sbp.config.ts`): `_engine/ui/game/` and `kernel/input/InputDevice.ts` are at 0 in the `app`, `banner` and `uiKit` profiles. The app's `index.css` budget is 4 → 6 KiB (the viewports' slot styles). The `uiKit` profile adds its game window (9 KiB, its CSS 4) and the shared `Announcer.js` (3), and the data window goes 21 → 20 KiB (the announcer and the roving focus moved to that shared chunk).
- p808, the Hub (its search index is now 484 KiB gzipped, over `devTools/hub/search.ts`' 450 KiB warning mark: a warning):
  - The UI kit's Game UI page: each piece's demo, rules, keys and reference, and the guide to wiring the engine.
  - The game pieces' 21 boxes in both component library pages, and the loading overlay's "A loading screen with a tip".
  - The game HUD example page.
  - The input page's "The last used device", and the toolkit page's `WorldAnchorSync` and the rig's orbit.
  - The styling guide's `setKitPreferences`, the overlays guide's tooltip `content`, and the In a build notes on the new chunks.
  - The `uiKitEmbed` poster, taken again.
- p808: `yarn verify:baselines`' `api.json` and `docs.json` (the names above) and the bundle baselines: the example's chunks and the shared chunks it split out (`FocusTrap`, `Tabs`, `TextField`, `TimeSeries`, `GraphMonitor`, `Hotbar`), and the `uiKit` embed's game window and `Announcer`. `yarn verify:scenes` records `exampleGameHud`'s baselines.
- p808: `ui/game/` is a `UI_KIT_FOLDERS` layout rule. The docs: the root `CLAUDE.md`'s map, `src/_engine/ui/CLAUDE.md`'s "Game UI", `src/_engine/kernel/input/CLAUDE.md` (the tracker), `hub/CLAUDE.md` (the game page, the HUD screenshot), `devTools/sbp/CLAUDE.md`, `devTools/verify/CLAUDE.md`, and the readme (the game UI, the device tracker, `WorldAnchorSync`, the rig's orbit and the game HUD example).
- The plans: p808 is `_DONE_`; p800, p803, p804 and p805 follow.
- p622: the engine 6 codemod, `npx tsx devTools/migrate/migrateEngine6.ts [--check] [--report] <folder | file>...` (`devTools/migrate/`, with its nested `CLAUDE.md` and a line in the root's map and Commands). It works on the type checker's symbols: renames and moves by import, the call reshapes (by the callee's declaration, with a check that no argument changes its evaluation order), the member rename, the component keys' `typeof`, and reports of what needs a person, each naming its migration guide anchor (a test checks every anchor is a heading of the page). The rules are one table (`engine6Rules.ts`), each with its plan decision; 105 tests on a virtual program with engine 6's stand-in entries, each fixture run twice. Rehearsed on a copy of `main` with this branch's engine, toolkit and tools: what was left after it was exactly its reports.
- p622, the Hub: the migration guide's "Engine 5 → 6" section complete (before you start, the codemod, a subsection per change with its rules, the removals by area), its intro rewritten; the coding standards' options-object rule with the world's exception (D2); the physics page's `physicsTiers()` (installing it, what happens without it) and world settings; the pages and the readme with the new signatures (the code blocks page, the spatial guide, the sky box page, the UI kit's core and icon texts, "ten features" in the architecture guide, the quick start and the SBP table). The search index is 493 KiB gzipped (over the 450 KiB warning mark, as since p808).
- p622: `eslint.config.js`' simulation known-violations block is empty (`PhysicsWallClock.ts`' entry gone), `devTools/hub/api/entries.ts`' `ACCEPTED_LEAKS` is `{}`, `devTools/engineImports.test.ts` lost its `LegacySkyBox.ts` entry, and `devTools/layout/layoutRules.ts` the toolkit's `SeededRandom.ts` rule. `FeatureFactories.test.ts` allows several features per entry.
- p622: `yarn verify:baselines`' `api.json` and `docs.json` (the removals, `physicsTiers`, the three option types, the five keys' kind), and the bundle baselines. The scene runner's hashes are unchanged in every phase; the Physics API tab's `debugger` shots took the new field.
- p622, the docs: the root `CLAUDE.md` (the ten features, the codemod, the world's exception), the nested `CLAUDE.md`s of the kernel's ECS and init, physics, characters, the sky box, spatial, instancing, the UI kit and the debugger (what 6.0.0 removed or reshaped), and the readme (the feature list, the tiers, the `createPhysicsEntity` example, the migration guide line). Both physics issue files are closed.
- The plans: p622 is `_DONE_`.

## 2026-11-04 — p809-project-roadmaps

Project roadmaps and the docs split (p809, the debugger UI overhaul epic p800's ninth and last child, so the epic is done). `docs/` stays Ækasha's, and the app's plans and issues get a folder of their own, `docsApp/`, in the same formats with their own numbers. An app made from the template then keeps its own plans without mixing them with the engine's. The Hub's Project section gets two dev-only roadmap pages, one for Ækasha and one for the app, generated from the plans' header lines: the plans in progress, each open epic with its dependency graph and table, the other open plans, the done ones and the open issues by area. The Issues section reads both folders. Nothing in the engine, the toolkit or the app changed, so no version moves.

### Project

**Added**

- `docsApp/` (`plans/`, `issues/`, and a `CLAUDE.md` pointing at the rules): the app's plans and issues. `docs/plans/CLAUDE.md`'s new "The app's plans and issues" says what goes where, that the app's plans are numbered on their own, that an app plan names an engine plan by its repo path and that an engine plan never names an app plan. `devTools/paths.ts`' `DOCS_DIR` and `DOCS_APP_DIR`, and the Hub's `PLANS_DIR`, `APP_PLANS_DIR` and `APP_ISSUES_DIR` on them. `yarn hub:build --out` refuses `docsApp/`, and `codecat.sh` leaves it out.
- The plan model (`devTools/hub/generated/plans.ts`' `readPlans`, `plans.test.ts`): both plan folders' header lines (`Status`, `Category`, `Blocks` / `Blocked by` with their soft notes, `Epic`), the titles and the phases, an epic's children, and the edges both sides write as one. Its warnings, in `yarn hub:build` and the dev Hub at the plan's line, never errors: a reference to a missing file (naming the `_DONE_` one when it exists), a `_DONE_` name and a `Status` that disagree, no `Status` on line 1, an engine plan naming an app plan, and a `Blocks` / `Blocked by` cycle. The real plans give none (94 files, about 13 ms).
- The dependency graph (`generated/planGraph.ts`, `planGraph.test.ts`): a layered SVG laid out at build time, with no new dependency and no script in the page. Blockers are above, each layer is ordered by barycentre sweeps, a long edge routes between the nodes, and only the transitive reduction is drawn (the tables keep every edge). Done children are muted, open blockers from outside are dashed boxes, and soft edges are dashed. It's `aria-hidden`, with its links out of the tab order, since the table holds the same dependencies. It scrolls in its own box at any width, in both themes (`hub/_assets/scss/_roadmap.scss`, and `.hubStatus_progress` on a new `--hub-info`).
- The roadmap pages (`generated/roadmap.ts`' `createRoadmapSections`, `roadmap.test.ts`), dev only: `project/aekasha/roadmap/` and `project/app/roadmap/`, each with the counts, the plans in progress with their next phase, a section per open epic, the other open plans, the done ones in a closed `<details>`, and the open issues under each area. A row links its plan's file, "Waits on" and "Unblocks" link the rows (soft and done ones marked in words), and a plan in the other folder links the other roadmap's row. The app's page on the template says where its plans go. The homepage's Project links gain both. A plan save rebuilds the Hub and reloads only the roadmap pages. `hub.ts` opens a closed `<details>` around a link's target.
- `devTools/hub/issues.test.ts`: the issue header's parse, both folders, a slug clash across them, a missing folder.

**Changed**

- The Hub's Issues section reads `docs/issues/` and `docsApp/issues/`, with the same `issues/<name>/` URLs for both. When the app has issues, the list has a `##` per folder, and each app issue's page has a `Part: The app` row and the search tag `app`. On the template, without app issues, the page is as before. `parseIssue` and `parseStatus` are exported for the roadmaps. `links.test.ts`' slug clash test passes its folder to the section instead of mocking the path.
- The docs: the root `CLAUDE.md` (the map's `docsApp/CLAUDE.md`, the Workflow's plan folders, the Hub's Project sentence), `docs/plans/CLAUDE.md`, `hub/CLAUDE.md` and `devTools/hub/CLAUDE.md`. In the Hub: `project/`'s intro, `project/aekasha/workflow.md` (both folders, the roadmaps and their warnings, finishing a plan), `project/app/`'s "The app's plans and issues", and the Issues page's intro and description. In the readme: the Roadmap and Documentation point at both folders and the roadmap page (on the dev server), and the project tree has `docsApp/`.
- The public Hub is unchanged apart from the Issues page's text (103 pages, the search index at 485 KiB gzipped).
- The plans: p809 and p800 are `_DONE_` (the epic's children's files kept: open plans still build on them); `_DONE_p600`, `_DONE_p618`, `_DONE_p801` to `_DONE_p808`, p150, p355, p373 and p622 follow.

## 2026-10-28 — p805-data-display

Data display (p805, the debugger UI overhaul epic p800's fifth child): the components that show data, public on `aekasha/ui`. The table, the list, the tree, the graphs (the sparkline, the donut, the stacked bar, static charts, the running time series) and the stat tile, with tabs, the accordion, the splitter, the context menu with the menu's submenus, and the command palette. Each works with live data, a keyboard and a screen reader, in both themes and densities, in an embed. The Hub gets a data page with a guide to live data, a library box per piece, and its ⌘K search on the palette. The debugger keeps its own tables, lists and tab menus until p806 and p807, except the ray cast tab, whose percentage pie is now the donut. Nothing breaks.

### Engine 5.14.0 (Golden Hour)

**Added**

- The collections, `createList`, `createTree` and `createTable`, share one model. The rows are the app's objects, kept by `getKey` (default `row.id`): `setRows` / `setItems` / `setRoots` keep a row's element, focus and selection and write only the text that changed (no `innerHTML` rebuild), and `setCell` / `setItem` / `setNode` write one text node with nothing allocated, for a figure set every frame. With `scheduler` and `interval`, a collection reads `rows` (a function) again on the host's binding scheduler tick while it's shown. Each has `selection: 'none' | 'single' | 'multiple'` (`SelectionMode`; Space selects, Shift and Ctrl / ⌘ extend it; the selection doesn't follow the focus), `onSelectionChange`, `empty`, one tab stop with the arrows inside, and a polite live region per kit root for a sort, a filter's count, a move and a lazy load's end. Strings are written as text; rich content is a renderer returning a CMP. A context menu over a collection is the app's `createContextMenu` with the collection's `getKeyAt(elem)`, so a collection without one carries no menu code.
- `createList` (`ListProps`, `ListAction`, `ListFilter`, `List`): the debugger list's parts as functions of the item (`title`, `subTitle`, `description`, `icon`, `badge`, `suffix`, `tooltip`, `isPlaceholder`, `disabled`) or a `render(item)` CMP, a heading with its count ("12 of 340" while filtered). It's a static `<ul>`, an APG listbox (with a `selection` or `onActivate`), or with `actions` (toggle buttons per row, `pressed`) an APG grid. `filter` matches every word of the query in the row's text (case and accents ignored), marks the matches and, with `field: true`, puts a search field above the list.
- Virtual rows and reorder are values an app passes, not imports: `virtual: createVirtualRows({ rowHeight?, overscan? })` (a list, a tree or a table; rows recycled by key, the focused row kept rendered, `aria-setsize` / `aria-posinset` or `aria-rowcount` / `aria-rowindex`) and `reorder: createListReorder({ onReorder, optimistic? })` (a pointer drag, a handle on touch, Alt+ArrowUp / ArrowDown, each move announced). A list without them carries neither. Types: `VirtualRows`, `VirtualRowsProps`, `ListReorder`, `ListReorderProps`, `ListReorderChange`.
- `createTree` (`TreeProps`, `TreeFilter`, `Tree`): the APG tree as one flat `role="tree"` (the levels as attributes, so virtual rows work as in a list). `getChildren(node)` for known children, `loadChildrenAsync(node)` for lazy ones, with a loading row, an error row that retries on Enter, and a result dropped when the node closed or went before it came; `reloadChildren`. The filter shows the matches with their ancestors open and gives back the expanded keys when it's cleared. `expanded` / `onExpandedChange` (keys of nodes not loaded yet are kept, so a restored lazy subtree opens as it loads).
- `createTable` (`TableProps`, `TableColumn`, `TableGroup`, `TableSort`, `TableTone`, `Table`): a native `<table>` with a caption. Columns with `value`, `format`, `align` (a number column aligned to the end, every figure in tabular figures), `width`, `rowHeader`, `tone` (a status with its mark, never colour alone), `cell(row)` (a CMP), `kind: 'bar'` (a bar of one or several numbers against the column's largest total or `barMax`) and `headerTooltip`. Sorting by a header's button (`aria-sort`, stable, empty values last, the change announced; `sortUnset`, `manualSort` for a server's order), `groups` as `<tbody>`s with a header row, `footer` rows, `sticky: { header?, firstColumn? }`, `striped`, `highlight: 'row' | 'column' | 'cell' | 'cross'`, `stackBelow` (each row a card below a container width). The scroll box is a named region only while it overflows. With a `selection` or `onRowActivate` it's an APG grid (arrows over the cells, Ctrl+Home / End, PageUp / PageDown, Enter or F2 into a cell's control and Escape out). A table of 500 rows refreshes a tenth of its figures in about 5 ms; virtual rows are the answer past that.
- Graphs, each its own module with nothing at load: `createSparkline` (SVG, a ring of `capacity` values, gaps at `NaN`, `area`, `push` / `setValues`), `createDonut` (one value as a `role="meter"`, or parts with a legend; decorative without `label`), `createStackedBar` (parts against their sum or a `total`, over-total marked), `createChart` (SVG `line` or `bar` charts, `stacked` bars, nice ticks, a legend, its values in a table a "Show as table" button shows; `setSeries`) and `createStatTile` (a figure with its unit, a change with its sign, arrow and words, coloured only with `goodDirection`, and an optional `Sparkline` handle). Types: `GraphPart`, `GraphPartFormat`, and each piece's props and handle.
- `createTimeSeries` (`TimeSeriesProps`, `TimeSeriesSeries`, `TimeSeriesThreshold`, `TimeSeries`): a canvas of several series on one clock, `push(value)` or `pushAll(values)` every frame with nothing allocated, drawn at most once a frame while in view by shifting the drawn image by whole pixels and stroking only the new samples. An auto range that grows to a nice ceiling and shrinks only after a whole buffer under it, `thresholds` (a budget line), `ticks`, a text summary per series (latest, min, max) written four times a second, `pause` / `resume`, `setRange`. Its colours follow a theme or density switch.
- `createGraphMonitor` (`GraphMonitorProps`): a number monitor as a time series (Tweakpane's graph view), and the property grid's monitor item with `view: 'graph'` and `bufferSize`, which loads it on first use (a grid without one carries no time series).
- `createTabs` (`TabsProps`, `TabDef`, `TabBadge`, `Tabs`): the APG tabs, automatic or manual activation, horizontal or vertical, icon-only tabs (the label visually hidden and a tooltip), badges, disabled tabs, panels built on first show and kept or removed, and a tab list that scrolls with faded edges when it overflows. `createAccordion` (`AccordionProps`, `AccordionItem`, `Accordion`): the APG accordion, one or several open, headings of a given level, panels built on first open. `createSplitter` (`SplitterProps`, `Splitter`): the APG window splitter in percent or px, side by side or stacked, the arrows (Shift ×10), Home / End, Enter to collapse and restore, a drag; `onSizeChange` and `onCollapsedChange` for the owner to persist.
- Submenus (`MenuSubmenuItem`, `type: 'submenu'`): ArrowRight, Enter or Space opens one on its first item, ArrowLeft or Escape closes one level; a hover opens it after `--aek-submenu-delay` (150 ms) and keeps it open while the pointer heads for it. In every menu, the context menu's included.
- `createContextMenu` (`ContextMenuProps`, `ContextMenuSource`, `ContextMenu`): a menu on the `contextmenu` event, the ContextMenu key, Shift+F10 and a touch long press, `items` an array or a function of the element; the browser's own menu stays on Shift + right click or with no items.
- `createFieldContextMenu` (`FieldContextMenuProps`): one context menu over every field in a container (a grid, a form), opened from a label or by the keys on a control: Reset, Copy, Paste, and "Copy as" for colours (hex, `rgb()`, sRGB floats) and vectors (array, object).
- `createCommandPalette` (`CommandPaletteProps`, `CommandPalette`, `PaletteCommand`, `PaletteSource`, `PaletteSourceResult`, `PaletteRowParts`, `CommandPaletteHints`): a modal APG combobox over a grouped listbox. `commands` ranked by a fuzzy scorer (word starts, letters in order, the label before keywords) with the matches marked, or a `source(query)` returning commands or `{ commands, total }`, at once or as a promise (debounced, with a spinner, an older answer dropped, `errorText` on a rejection). The recent commands first on an empty query (the app keeps the list: `recent`, `onRecentChange`), `href` rows as links, `renderRow` for the app's own row, a footer of key hints, the whole HUD below a width. It reads no key itself: the Hub's overlays page binds Ctrl / ⌘+K through an action map. Generic over the app's command type.
- Tokens: `--aek-chart-1` … `--aek-chart-6` (blue, orange, violet, aqua, yellow, magenta: at least 3:1 on `surface` and `surface-raised` in both themes, adjacent ones told apart under the common colour vision deficiencies; the design document shows them), `--aek-submenu-delay` and `--aek-z-palette` (9000: above an app's dialogs, below the debugger). Each piece documents its own custom properties (`--aek-table-stripe`, `--aek-table-highlight`, `--aek-tabs-fade-size`, `--aek-splitter-gutter`, `--aek-donut-thickness`, …).
- `BadgeValue`, the badge prop's type the tabs and the list share (`TabBadge` is its alias).
- The kit's test DOM (`ui/testing/KitDom.ts`, internal): `stubResizeObserver`, `stubIntersectionObserver`, `stubMatchMedia`, `stubCanvas2d` (a recording 2D context) and `stubClipboard`.

**Changed**

- The menu's code grew with its submenus (5.6 → 9.3 kB minified), in every menu.
- The property grid's label column and the button group's and menu's keys are on the new shared pieces (the splitter's input, the roving focus and typeahead), with no visible or behaviour change.
- Every build's stylesheet carries the new tokens (about 0.1 kB gzip). No first download carries a data display piece: `_engine/ui/data/` is 0 in the `app` and `uiKit` profiles' first download (`sbp.config.ts`).
- In the debug env, the ray cast tab shows a donut per measuring window; the percentage pie (`_dbg__PercentagePie.ts`, `PercentagePie.scss`) is gone.

### App 1.18.0 (Preschooler)

**Added**

- The `uiKit` example's Inspector window: the scene's objects in a tree (kinds as badges, a hidden object muted, a filter field) beside a collapsible splitter, and tabs: Properties (a property grid of the picked object, with the fields' context menu) and Stats (stat tiles of the frame time with a sparkline, the draw calls and the triangles, a frame time series with a 60 fps line, a sortable table of the meshes whose row picks the object). The tree's context menu shows the properties, toggles visibility, sets the colour from a submenu, turns a shape and copies the name.
- The example's command palette on Ctrl / ⌘+K (its own action map context; gameplay input off while it's open): the shapes, the windows, inspecting every object and the scene's actions, the recent ones first.
- The `uiKit` embed's data window, opened by a third button and loaded on its first press: tabs of a sortable, selectable table of shades that colour the box, a list of the box and the light with a visibility toggle each, and a stat tile with its change and a sparkline.

**Changed**

- The example's HUD has Inspector and Commands buttons; the Rename window opens right of the panel.
- The `uiKit` embed's first window is 220 × 230 (was 190 tall) for its third button.

### Project

**Added**

- The Hub's data page (`features/ui-kit/data/`: lists, trees, tables, graphs and stat tiles, each with its demo, parts, custom properties and keys) and its guide "Showing live data" (setting one figure against reading everything again, a panel's scheduler, which piece and which graph for what, long and busy collections, colours on a canvas, the sizes in a build). The tabs, accordion and splitter on the core page; the context menu, submenus and command palette on the overlays page; the fields' context menu and graph monitors on the forms page.
- A component library box per piece on both library pages, with keyboard scripts for `yarn verify:ui`; on the dev page, the "Debugger parity" box (each table, list, tab menu, bar, sparkline and pie of the debugger built from the new pieces, for p806 and p807) and two stress boxes (tables under load, time series under load).
- `sbp.config.ts`: `'_engine/ui/data/': 0` in the `app` and `uiKit` profiles' `modules` (a data piece reaching the first download fails), and the `uiKit` profile's data window chunk (`assets/uiKitEmbedData.js` 21 KiB, its CSS 5 KiB) and the shared `assets/BindingScheduler.js` (2 KiB).
- `yarn verify:ui` steps: `contextClickInBox`, `focusPage`, `type`, `pressToNavigate` and `expectUrl`.

**Changed**

- The Hub's search is the kit's command palette: the same results, groups, breadcrumbs, snippets and stored query, now with the kit's look (the active row a ring, the marks a soft background, key hints as `Kbd`s, no blur behind the backdrop), "50 of 142 results" where it said "50+", and a `verify:ui` keyboard script and a Node test of its results (`devTools/hub/searchResults.ts`). A first search loads about 12 kB more script and 4 kB of CSS (gzip), against the payload's 416 KiB.
- The component library's script is split by group (`hub/_assets/ts/_library/`), with no change to what it draws.
- `src/_engine/ui/CLAUDE.md` (a "Data display" section, the overlay layer's and forms' new pieces), the root `CLAUDE.md`, `hub/CLAUDE.md`, `devTools/hub/`, `devTools/sbp/` and `devTools/verify/CLAUDE.md`, `debug/CLAUDE.md`, `layoutRules.ts` (`ui/data/`), the UI kit overview and its styling page, the design document's chart colours, and the readme.
- The plans: p805 is `_DONE_`; p800, p803 and p804 follow.

**Fixed**

- Every Hub search result linked to `_assets/<page>` (a 404) since the build emitted `hub.js` as a facade over a chunk; the links now resolve against the payload's URL.

## 2026-10-27 — p804-forms-and-bindings

Forms and bindings (p804, the debugger UI overhaul epic p800's fourth child): Tweakpane's replacement as public `aekasha/ui` components. Every field the debugger's panes use, and the ones a game's settings menu or an editor needs, on one binding model and one refresh scheduler, with containers, a validated form and a declarative property grid that takes Tweakpane's names. The Hub gets a forms page, a binding guide and a library box per piece. The debugger's panes stay on Tweakpane until p806; nothing breaks.

### Engine 5.13.0 (Golden Hour)

**Added**

- The binding (`ui/forms/binding/`): every field binds `{ target, key }` (written in place, so a `THREE.Vector3` or `THREE.Euler` stays the same instance), `{ get, set }` (any source; `{ get }` alone for a read-only field), or holds an unbound `value`. `onChange(value, { prev, last, source, field })` fires on every write, Tweakpane's model: each drag or key step with `last: false`, then once with `last: true` on the release, Enter, blur or keyup; a click writes once with `last: true`. `source` is `'user'` or `'api'`, and `setValue(v, { silent: true })` writes without an event (an undo). A refresh from the bound value never fires `onChange`. Types: `BindingSource`, `ReadonlyBindingSource`, `BindingChange`, `NumberRules`.
- `createBindingScheduler` (`BindingScheduler`, `BindingSchedulerProps`): one per host (a window, a panel, a debugger tab later). `refresh()` reads every field and flashes one whose value changed from outside; fields with an `interval` (monitors, or any field following a changing value) are read by one `requestAnimationFrame` tick per scheduler, only while the host is visible, the page isn't hidden and a live field exists, and only the shown ones (a shut folder's are read when it opens). No allocation per tick, the DOM written on a change only (checked with 200 fields). A lone live field shares the page's tick; a field added to a grid, folder or form takes its scheduler.
- The field shell every field shares: a visible label (or `labelHidden`), a reset button shown while the value differs from its `default`, a message line for a `hint` or an error (`setError`, with `aria-invalid` and its icon), `disabled` and `hidden` as values or functions re-read on `refresh()`, `readonly: true` (any field as a monitor), `required` and `validate` (checked by a form). The handle: `getValue`, `setValue`, `refresh`, `reset`, `setDisabled`, `setHidden`, `setError`, `focus`. Types: `Field`, `FieldProps`, `FieldOptions`, `FieldChange`, `FieldDyn`, `FormChild`.
- Value editing on every number part: ArrowUp / ArrowDown step (Shift ×10, Alt ×0.1), PageUp / PageDown, Home / End to `min` / `max`; a horizontal drag on a number field's label scrubs it; typed expressions (`2 * pi`, `90deg`, `50%` where the field declares the unit; the kit's own parser, no `eval`), an invalid one an error that keeps the value; Escape reverts typed text; a value rounded to the shown decimals before it's written; Ctrl/⌘+C and V copy and paste the whole value.
- The fields: `createNumberField` (a spin button, `unit`, `format`, `wrap`), `createSlider` (the spin button with a pointer-only track, ticks and a value bubble; `showInput: false` makes the thumb the slider), `createRangeSlider` (two thumbs, `minGap`, a draggable span with its own stop, a histogram, `showInputs`), `createCheckbox` and `createSwitch` (native inputs, indeterminate), `createRadioGroup` and `createSegmentedControl` (native radios), `createSelectField` (the drop-down on the binding, with Tweakpane's two `options` forms, a getter's list, `searchable`, `placeholder`), `createTextField` (text, `multiline`, a search field with a clear button and a debounced `onSearch`, `live`) and `createMonitor` (a value as text, read on the tick; not a live region).
- The value editors: `createColorField` (a swatch opening a panel with the picker, palette and recent colours and the eyedropper where the browser has one; hex, `rgb()`, `hsl()` or float text; a number, string or `{ r, g, b, a? }` value kept in its form; `colorSpace: 'linear'` for a `THREE.Color`; `alpha`; an `intensity` field beside it), `createVectorField` (2-4 axes, objects or arrays, per-axis rules, a link that scales the axes together), `createRotationField` (an Euler in radians edited in degrees, its order), `createQuaternionField` (as Euler degrees or axis-angle, normalised on write), `createAngleDial` (radians or degrees, the maths or the compass convention), `createPad2D` (with its vector field, the accessible editor), `createGradientEditor` with `evaluateGradient` (CSS `linear-gradient`'s maths, no allocation with `out`) and `createCurveEditor` with `evaluateCurve` and `getCurvePreset` (a CSS `cubic-bezier` easing or Hermite keys with tangents; linear, ease in / out / in-out and smoothstep presets). `getRecentColors`, `setRecentColors` and `onRecentColorsChange` let an owner persist the recent colours.
- The colour picker is `vanilla-colorful` 0.7.2 (MIT, a new dependency; HSVA, three `role="slider"` parts), loaded on the colour panel's first open (2.7 kB gzip) and defined as `aek-color-picker`, so a host page's own `hsva-color-picker` never collides. The swatch, text and panel work without it.
- The containers: `createFolder` (the APG disclosure, animated, nested; `onExpandedChange` reports and the owner persists), `createFieldset` (a native fieldset whose `disabled` reaches every kit field in it), `createPropertyGrid` (the label column layout on CSS subgrids, so controls line up at every folder depth; the column resizable with a `role="separator"`, `onLabelWidthChange`; its own scheduler or a shared one) and `createForm` (`onSubmit` with a busy state for a promise, `onReset`, `required` and `validate` per field checked on submit and then on blur, the errors under the fields and a GOV.UK error summary that takes the focus and links each field, shut folders opened).
- `addPropertyGridItems(grid, items, options)`: a panel as data, the debugger's pane sections' shape with Tweakpane's names (`label`, `min`, `max`, `step`, `format`, `options`, `readonly`, `interval`, `multiline`, `rows`, `hidden`, `disabled`, `expanded`). A field item's `kind` is inferred from the value as Tweakpane infers it (a slider when `min` and `max` are set, a select with `options`, a colour from a `'#rrggbb'` string or an `{ r, g, b }` object, a rotation from an Euler, a vector from `{ x, y, … }`), or said. Folder, button, separator and custom items; folder ids by title path with `folderExpanded` and `onFolderExpandedChange`. Its own module, so a grid of handles carries no field it doesn't use.
- `Kbd`'s handle: `getAriaKeyShortcuts()` and `onKeysChange(fn)` (returns its remover), so an owner's `aria-keyshortcuts` follows `setKeys`.
- `createButton`'s `onUnheldClick`: a hold-to-confirm button clicked with no press (a screen reader's browse mode) calls it, where the app confirms another way; ignored without it, as before.

**Changed**

- **Restyle: normalize is in a layer.** The full page's `normalize.scss` is in `@layer aek.page`, first in the kit's layer order, so the kit's rules beat it on buttons and form controls: the drop-down's trigger takes the kit's line height, and a key hint `Kbd.scss`' font and size (normalize's monospace `kbd` font is gone). An app's unlayered CSS still beats both; to keep a normalize rule, an app puts it in its own unlayered CSS. **The button's font size is on the button again** (was on its parts), so an `em` in an app's rule on a kit button (a `::before` swatch) is its text size, 14 px at the defaults, not the inherited 16 px, and a kit piece put straight in a button (a badge, a key hint) has its own size, no longer the button's. In the debug env the About dialog's, the key shortcuts dialog's and the profiler's kit buttons are a little taller (the kit's line height); no debug drawer tab changed.
- **The button's `kbd` takes a `Kbd` handle** (`kbd: createKbd({ keys: 'Ctrl+S' })`), as do the split button's and a menu item's, so the button and the menu no longer import the key hint and its key names (together about 0.9 kB gzip): a button or menu without a hint carries none of it (the `uiKit` embed's scene chunk 17.9 → 17.5 kB gzip). `aria-keyshortcuts` comes from the handle.
- The menu's key hint keeps the menu's font size whichever stylesheet loads first.
- The kit's test DOM (`ui/testing/KitDom.ts`, internal): form controls (`value` apart from `defaultValue`, `checked`, radios, the selection API), pointer capture with `dispatchPointer`, and events across open shadow roots.

**Deprecated** (removed in engine 6.0.0, p622)

- A string `kbd` on `ButtonProps`, `SplitButtonProps`, `MenuActionItem` and `MenuCheckboxItem` (use a `createKbd` handle). It still works: the hint is drawn after the key hint's chunk loads, a frame later.

### App 1.17.0 (Preschooler)

**Changed**

- The `uiKit` example's Settings window is "Scene settings": a property grid whose rows follow a Shape select, with a slider for the shape's spin, its colour field, its position as a vector, its rotation as a quaternion field following the spin, a wireframe checkbox, and a "Scene" folder with the ground select and a frame-time monitor. A "Rename" button opens a window with a validated form (a required, unique name of at most 12 characters). Each shape now has the ECS example's spin component, at speed 0, so the scene starts still.
- The `uiKit` embed's dialog holds a small form bound to the box (a slider, a number field, a checkbox, a select and a colour field), a module the dialog's first open imports, so the HUD's own chunk stays what a HUD costs; the select replaced the dialog's drop-down. The dialog's open hides the window's tooltip.
- The example's key hints pass `Kbd` handles.

### Project

**Added**

- The Hub's forms page (`features/ui-kit/forms/`: every field, value editor and container with its live demo and its props, parts, states, custom properties, keys and assistive tech; the drop-down moved there from the overview) and its child page "Binding values" (`forms/binding/`: the three bindings, the writes and their order, the scheduler, monitors, panels as data and its inference, and "Coming from Tweakpane").
- A component library box per form piece on both library pages, with keyboard scripts for `yarn verify:ui`; the dev page's "Tweakpane parity" box (a row per binding of the debugger's panes, for p806) and two 200-field stress boxes.
- `sbp.config.ts`: `modules: { '_engine/ui/forms/': 0 }` for the app and the `uiKit` profile (a field reaching the first download fails), and the `uiKit` profile's form chunk (`assets/uiKitEmbedForm.js` 19 KiB, its CSS 5 KiB) and the picker's (`assets/hsva.js` 4 KiB).
- `docs/issues/renderer-custom-tone-mapping.md`: the Renderer tab offers "Custom" tone mapping, which nothing provides.

**Changed**

- `yarn verify:ui`: an infinite animation pauses at 40 % of its duration (a box may name its own, the progress bar 20 %), an open overlay's box is aligned to whole pixels so a Hub text change no longer moves its shot, an `expectValue` step, and the focus checks follow open shadow roots.
- The Hub's Markdown breaks inline code in a table cell after its inner hyphens (`<wbr>`), so a long custom property name wraps (`devTools/hub/code.test.ts`).
- `sbp.config.ts`: the `uiKit` profile's scene chunk 19 → 18 KiB and its CSS 6 → 5 KiB (the drop-down went into the form).
- `src/_engine/ui/CLAUDE.md` (a "Forms and bindings" section, the layout, two style traps in Writing a component), the root `CLAUDE.md`, `hub/CLAUDE.md`, `devTools/sbp/` and `devTools/verify/CLAUDE.md`, `layoutRules.ts`' note, the UI kit overview and its core, overlays and styling pages, and the readme (the forms, vanilla-colorful's credit).
- The plans: p804 is `_DONE_`, and `docs/issues/ui-kit-review-items.md` is closed (its four items settled); p800, p355, p426 and p622 follow.

## 2026-10-26 — p803-ui-kit-structure-and-core

The UI kit's structure and core components (p803, the debugger UI overhaul epic p800's third child). The kit gets its folders, coding style and names, works without the boot, and its windows, dialogs, drop-down, toasts and icons are restyled onto p801's tokens and made accessible. It also gets an overlay layer (Escape, focus return, anchored positioning) and fifteen new components, with a `yarn verify:ui` checking them in a browser. The Hub gets a UI kit section with live demos and a public component library. The debugger keeps its own look except where it uses the kit's pieces; its restyle is p806's.

### Engine 5.12.0 (Golden Hour)

**Added**

- Components on `aekasha/ui`, each a `create…(props)` returning a handle with its `cmp`, disposed by `cmp.remove()`, on the tokens, with its ARIA, keyboard map and an `@example`:
  - actions: `createButton` (the variants `primary`, `secondary`, `ghost`, `danger` and `link`, three sizes, an icon or icon only, a tooltip, a key hint with `aria-keyshortcuts`, loading, a toggle, hold to confirm), `createButtonGroup` (a joined group, or with `exclusive` a toolbar with roving focus that always keeps one pressed), `createSplitButton`, `createLink` (internal or external, or drawn as a button);
  - overlays: `createTooltip` (after `--aek-tooltip-delay` on hover, at once on keyboard focus, hoverable, Escape), `createPopover` (non-modal, the focus in and back), `createMenu` (the APG menu button: actions, checkboxes, a radio group, groups and separators, typeahead);
  - feedback: `createSpinner`, `createProgressBar` (determinate, indeterminate or segmented), `createSkeleton`, `createDivider`, `createEmptyState`, `createLoadingOverlay` (over the HUD's bounds or a parent, a spinner or a progress bar, `showAsync` / `hideAsync` usable as a scene loader's `loadStartFn` / `loadEndFn` as they are);
  - labels: `createKbd` (a key chord, with the macOS symbols and the full names for assistive tech), `createInputGlyph` (a key or a mouse input, from an action binding's shape), `createBadge`, `createTag` (selectable or removable).
- The overlay layer: Escape goes to the innermost open overlay only, and only from inside the HUD root (a dialog's open drop-down list closes first). A closed overlay returns the focus to where it was, and a modal dialog makes the rest of the HUD `inert`, but not the debugger. Tooltips, popovers, menus and the drop-down's list are on the browser's top layer (the Popover API), anchored to their trigger, flipping and shifting to stay in the HUD's bounds, so a window no longer clips them. Without the Popover API they fall back to the HUD root.
- `createHudRoot({ slot? })`, `hasHudRoot()` and `KIT_ROOT_CLASS`: a page uses every piece without `InitEngine` or `mountAekasha`. The kit's stylesheet comes with its modules, and the kit imports no main loop module.
- The windows: `role="dialog"` named by the title (or the new `ariaLabel`), the collapse button a disclosure, labelled close and collapse buttons with tooltips, the title cut with an ellipsis and its tooltip only then. The header moves the window with the arrow keys and resizes it with Alt+arrows (Shift for larger steps), and Enter collapses it. **F6 / Shift+F6 cycle the focus through the open windows** (`setWindowCycleKeys` with `WindowCycleKeys` rebinds or turns them off).
- `openDialog`: `role="dialog"` with `aria-modal`, or `alertdialog` with the new `alert`; a focus trap; the new `initialFocus` (a selector); the focus back on the opener at the close.
- `createDropDown`'s `searchable` and `searchPlaceholder`: a filter field (`role="combobox"`) over the list, the matches marked, "No matches" said.
- The toaster: a `success` toast type, an icon per type drawn in CSS (no built-in icons needed), live regions that read each toast once (`role="status"`, `alert` for an alert), the time paused while a toast is hovered or focused or the page is hidden, Escape closing a focused toast, a long toast scrolling inside its maximum height.
- `getSvgIcon`'s sizes `'sm' | 'md' | 'lg'` (`SvgIconSize`) from the new `--aek-icon-size-*` tokens (12 / 16 / 20 px, smaller in the compact density); without a size an icon is `1em` and follows its text.
- Tokens: `--aek-icon-size-sm / -md / -lg`, `--aek-tooltip-delay` (500 ms; reduced motion keeps it), `--aek-z-loading` (1000) and `--aek-z-debug-dialog` (30000); `color-scheme` in each theme, so native scrollbars and inputs follow it. Each component documents its own custom properties (`--aek-window-header-height`, `--aek-button-radius`, `--aek-progress-color`, …), which an app sets on any ancestor.
- `getMotionFactor()` is public.
- The new type names (below) and the components' props and handle types.

**Changed**

- **Restyle:** the kit's windows, dialogs, drop-downs, toasts and icons take the tokens' colours, spacing, type and radii in both themes and densities: a light system now gets light windows and toasts, and the old greys are gone. To keep a dark look on an app's windows, force `data-aek-theme="dark"` on the HUD root (`getHUDRootCMP().updateAttr({ 'data-aek-theme': 'dark' })`); the old greys aren't tokens, so there's no exact restore.
- **The kit's styles are layered** (`@layer aek.components` with `:where()`): any rule of an app's beats them, and an app's broad unlayered rules (`button { … }`, `a { color }`, `hr`, `p` margins) now win inside the HUD too. Scope such rules to the app's own UI, or put them in a layer after `@layer aek, app;`. The Hub's styling page shows both.
- **The debug key toggling the main loop is Shift+F7** (was F6, now the window cycle key), in the debug env and prodTest; F7 alone still pauses the app loop.
- **A modal dialog stacks at `--aek-z-dialog` 5000** (was 30000: above the app's windows and the loading overlay, below the debugger, whose debug dialogs use `--aek-z-debug-dialog`), so the debugger stays usable over an app's pause menu.
- **The toaster's classes are `aek`-prefixed**: `aekToaster`, `aekToast` with `__icon`, `__content`, `__title`, `__message` and `__close`, the type as `data-type` and the phase as `data-phase` (were `toaster`, `toast`, `toastTitle`, `toastMessage`, `toastCloseBtn`, `toastStart` / `toastEnd`, …, which a host page's own `.toast` matched in an embed). The toaster writes no `<style>` into the page's head any more; its size settings are custom properties on its element (`--aek-toast-max-width`, …), the `ToasterSettings` keys unchanged.
- The windows' styles are global classes (`aekWindow`, `aekWindow__header`, …) with the states as attributes (`data-state="collapsed"`, `data-resizable`), in place of a CSS module.
- A drop-down's list is as wide as its trigger (or its options), not as the drop-down's root, and is no longer capped at `40vh`; the focus ring is on the highlighted option. The trigger, the filter field and the options are at least 24 px tall.
- The kit's folders: `core/`, `components/`, `overlays/` (with `windows/`), `forms/`, `styles/` (a layout rule each); every deep path changed, the entry didn't.
- The control reset: a button, input, select or textarea under a kit root inherits its font and colour, and the kit root sets `color: var(--aek-text)`, so in an embed the buttons' font and the toast's text no longer come from the host page.
- The debug scene loader is the loading overlay ("Loading the scene", the system's theme).
- The debugger's roots force the dark theme (the drawer, the editor drawer, the on-screen tools, the debug windows and the profiler) and carry `data-aek-debugger`. Until p806 a debug window's frame is the kit's navy around the debugger's grey panels; the debug toaster follows the system's theme.

**Deprecated** (removed in engine 6.0.0, p622)

- The `T`-prefixed type names on `aekasha/ui`: `TCMP` (use `CMPHandle`), `TProps` (`CMPProps`), `TSettings` (`CMPSettings`), `TListener`, `TListenerCache`, `TListenerCreator`, `TStyle`, `TAttr`, `TClassAction`, `TAnimChain`, `TAnimState` (each its `CMP…` name) and `TDropDown` (`DropDown`).
- `getSvgIcon`'s size `'small'` (use `'sm'`), and the `uiIcon` / `smallIcon` classes it writes for the debugger next to `aekIcon`.

**Fixed**

- One Escape in a `closeOnEscape` dialog with its drop-down open closed both; now it closes the list.
- In an embed, a `closeOnEscape` dialog closed on an Escape anywhere on the host page.
- A window clipped a drop-down's list that overflowed it.
- The window header clipped its title's descenders.
- A long toast ran past its maximum height under its close button.
- A `down` or `right` toaster's new toast slid in at the start and then jumped to the far end.

### App 1.16.0 (Preschooler)

**Changed**

- The `uiKit` example rebuilt on the components: the panel's buttons with tooltips and key hints, a split button "Turn all" whose menu turns one shape or resets the colours, a segmented progress bar of each shape window's turns, and the pause menu's kit buttons with "Reload the scene".
- The app's scene loader (`src/index.ts`) is the kit's loading overlay, a progress bar when the scene reports its count, with 500 ms fades as before. It adds about 1.3 kB gzip to the first download.
- The `uiKit` embed's scene: its window has a kit button with a tooltip and an "Open the dialog" button; the dialog no longer opens at load, so an embed doesn't take the reader's focus as it mounts.
- The engine's new type names in the examples.

### Project

**Added**

- `yarn verify:ui [--url <hub url>] [--no-build] [--only <piece>[,…]] [--update] [--headed]`: builds the public Hub into `.cache/verify/ui/hub/` and opens its component library page in Chromium. Each demo's states run in both themes and both densities through axe-core (WCAG 2.2 A / AA and best practice; the committed allow list is empty), with keyboard scripts (`hub/_assets/ts/_componentChecks.ts`: the keys, the focus, the ARIA, a visible focus ring after every key) and local screenshots. `axe-core` 4.14.0 is a dev dependency.
- The Hub's UI kit section: the overview (`features/ui-kit/`, with the HUD root and what a HUD costs in a build), Core components, Windows and overlays (with the overlay stack's rules), Styling the UI kit (the tokens, the components' custom properties, the parts, why an app's CSS wins, and a worked "make it look like your game" example), and the public component library (`features/ui-kit/library/`: every piece live with its states, the theme and density switches). Each component section has its live demo and a reference table (props, parts, states, custom properties, keys, assistive tech). `::: embed uiKit` shows the embed on the overview.
- `::: demo <key>` (`devTools/hub/demo.ts`): a component library box on any Hub page; an unknown key fails the build.
- `devTools/hub/previewServer.ts` (`yarn hub:preview`'s request handler, which `verify:ui` serves its build with) and `devTools/verify/devServer.ts` (the scene runner's dev server).
- The design document: icon sizes, a Delays table and the new layers.

**Changed**

- `sbp.config.ts`: the app's `_engine/ui` budget 5 → 7 KiB (the scene loader), the `uiKit` profile's scene chunk 12 → 19 KiB and its CSS 3 → 6 KiB (from `suggestBudget`).
- The component library's chunk is in both Hub builds (was dev only). The dev page keeps the boxes with their internal notes and links each piece's public text, and the Hub's `MainLoop.ts` stand-in is gone.
- The Hub's unlayered `button`, `a`, focus and prose rules skip the kit's pieces, so a demo looks as it does in an app.
- `src/_engine/ui/CLAUDE.md` (the layout, the overlay layer, a new "Writing a component"), the root `CLAUDE.md`, `hub/CLAUDE.md`, `devTools/hub/`, `devTools/verify/` and `devTools/sbp/CLAUDE.md`, the coding standards (a UI kit component follows the kit's style), the Hub authoring guide and the readme.
- The plans: p803 is `_DONE_`; p800 and p622 follow.

## 2026-10-25 — p802-hub-project-section

The Hub's Project section (p802 Phases 2-5, of the debugger UI overhaul epic p800; Phase 1, the dev-only pages, merged as `p802-dev-pages`): the pages for working on Ækasha and the app, which only the dev server's Hub shows. How Ækasha and the app are developed, the code blocks reference, Ækasha's design document with its token tables generated from the UI kit, the app's own design document to fill in, and a component library running the UI kit's pieces without the engine.

### Engine 5.11.1 (Golden Hour)

**Changed**

- `Tokens.test.ts`' parser and contrast pairs moved to `src/_engine/ui/styles/TokenSheet.ts` (`@internal`, imports nothing, in no build), so the test and the Hub's design document compute the same ratios. Nothing that ships changed.
- `src/_engine/ui/CLAUDE.md`: the kit outside the engine (what the Hub stands in for) and what the component library found for p803.

### App 1.15.1 (Preschooler)

**Changed**

- `physicsTest.ts`' `dynamic-box` region note names the code blocks page's new path.

### Project

**Added**

- The Project section's pages (dev only): `project/aekasha/` (Developing Ækasha: the repo's own code conventions, the hooks, ratchets and baselines, and the workflow from a plan to a merge) and `project/app/` (the app's folders, its design and its version), listed by cards on `project/`'s page. They cover the plans, the verify commands and the Hub sections of the CLAUDE.md files, so `hub.config.ts`' `coverageIgnore` is empty.
- Ækasha's design document (`project/aekasha/design/`): colours, type, spacing, elevation, motion, icons, patterns, accessibility and voice, each rule with an example pair. Its tables are generated from `tokens.css`, `fonts.css` and the built-in icons (`devTools/hub/generated/design.ts`): each colour role in both themes over its surface, every contrast pair `Tokens.test.ts` checks with its ratio and a sample, the type and space scales in both densities, radii, shadows, layers, motion, the focus ring and every built-in icon by name. A token in no table warns at its line in `tokens.css`.
- The app's design document (`project/app/design/`): the same headings, each a "To decide" note linking Ækasha's section, for a fork to fill in place.
- The component library (`project/aekasha/components/`): a window, a dialog, a drop-down, toasters and icons running live with every state, theme and density switches (they take effect with p803), each piece's "Used by" list read from `src/` (`devTools/hub/generated/components.ts`), and the kit's size from the SBP report.
- The Hub's scripts can import the `aekasha*` entries: the aliases, the `__AEK_DEBUG__` (false), `__PROJECT_METADATA__` and Hub-only `__HUB_DEV__` defines, the kit's stylesheets, a relative base for the lazy chunks. Two stand-ins (`hub/_assets/ts/_kit/`) replace the engine's main loop module (it pulled three, the renderer and both workers into the bundle) and its storage (a demo window overwrote the app's saved windows, as the dev Hub shares the app's origin). The component library's chunk is dev only: a public build bundling it is an error. A save to a UI kit file the scripts bundle rebuilds them in dev.
- `::: do` and `::: dont` callouts, a rule's example pair, side by side from 720 px.
- In dev, the homepage hero lists the Project section's pages under "Project", the app's design document first.
- `devTools/hub/design.test.ts`, `components.test.ts` and `scripts.test.ts`.

**Changed**

- The code blocks reference moved from `documentation/code-blocks/` to `project/aekasha/code-blocks/`, so the public Hub no longer has it; the Documentation page says so in dev.
- `hub/tsconfig.json` checks the engine files the kit reaches, and `eslint.config.js` lints `hub/_assets/ts/` with the layering rules.
- `hub/CLAUDE.md`, `devTools/hub/CLAUDE.md`, the Hub authoring guide and the root `CLAUDE.md` describe the Project section, the design documents, the component library and the script build.
- The plans: p802 is `_DONE_`; p800 follows.

## 2026-10-24 — p801-design-foundation

The design foundation (p801, the debugger UI overhaul epic p800's first child): the design tokens the UI kit, the debugger and the Hub share, with their themes, units that make the kit work in an embed, motion, a focus ring and a contrast rule, and the kit's own fonts. No new component and no restyle of the kit's or the debugger's colours (p803 and p806 do that); the one visible change on purpose is the font.

### Engine 5.11.0 (Golden Hour)

**Added**

- Design tokens (`src/_engine/ui/styles/tokens.css`, in every build): CSS custom properties on a **kit root**, the class `aekUi`, never on `:root`. The HUD root is one; an app puts the class on a container of its own UI outside the HUD. Colour roles (`--aek-bg`, `--aek-surface`, `--aek-text`, `--aek-accent`, `--aek-border-control`, the status colours and their `-soft` tints, `--aek-backdrop`, …), a type scale with weights and line heights, a space scale, radii, shadows, motion durations and easings, the focus ring and z-layers. All in `:where()` and the cascade layer `aek.tokens`, so any rule of an app's beats them.
- Themes: dark by default, light under `prefers-color-scheme: light`, and `data-aek-theme="dark" | "light"` on any element forces its subtree. `data-aek-density="compact"` gives a subtree smaller type and space scales.
- `--aek-ui-font-size` (default `0.875em`, 14 px at the browser's 16 px) and `--aek-ui-scale` (a factor on every size, for a game's "UI scale" setting) on the kit root. The kit sizes from the browser's default font size, which the player sets, never from the page's root size.
- Motion: `--aek-motion-fast / -base / -slow` are 0 under `prefers-reduced-motion: reduce` or an app's `--aek-motion: 0` on the kit root; the kit's transitions, the toaster's animations and the debug scene loader's fades follow them.
- A focus ring: keyboard focus (`:focus-visible`) under a kit root shows a 2 px accent outline (layer `aek.base`).
- The `aekasha/ui/fonts` entry: `import 'aekasha/ui/fonts'` opts the kit into IBM Plex Sans (variable, weights 100-700) and IBM Plex Mono (400, 500, 600, 400 italic), Latin woff2 with their OFL licences in `src/_engine/ui/fonts/`. It exports nothing (a stylesheet entry; `package.json`'s `sideEffects` lists it). The files are lazy: a browser fetches a face only when text uses it. Without the import the kit uses the system UI stack and downloads nothing.
- `Tokens.test.ts`: every colour pair's WCAG contrast in both themes (4.5:1 for text, the accent and the status colours on every surface, 3:1 for control edges and the ring), every theme token with a pair or a reason, the theme copies matching, the fonts' opt-in and the compact density.

**Changed**

- **Restyle:** the full page's and the debugger's text moves from the Lucida Sans stack to IBM Plex Sans (`InitEngine` and the debugger import the fonts), the debugger's monospace text (the character state window, the key shortcuts' ids, the material editor's ids and values, the LOD entity window's and the Assets tab's JSON) from the system monospace to IBM Plex Mono, and an embed's kit from the host page's font to the system UI stack (IBM Plex with the opt-in). To keep the old look, set the family tokens on the kit root in an unlayered rule, which beats the default and the opt-in: `.aekUi { --aek-font-sans: 'Lucida Sans', 'Lucida Sans Regular', 'Lucida Grande', 'Lucida Sans Unicode', Geneva, Verdana, sans-serif; --aek-font-mono: ui-monospace, 'SF Mono', Menlo, Consolas, monospace; }`.
- `page.scss` (the full-page boot only) no longer sets `html { font-size: 62.5% }` or a font; `body` is `1rem` (16 px, as before). The kit's and the debugger's `rem` sizes (541 values) are now relative to the kit root, so they look the same at the defaults, follow the browser's font size and the UI scale, and ignore the host page's root.
- The kit's and the debugger's transitions take the motion tokens: 0.15 s and 0.17 s become 0.2 s, 0.075 s becomes 0.12 s.
- The kit's and the debugger's styles no longer remove `outline` on focus (six rules, and normalize's `button:-moz-focusring`), so the focus ring shows; the drop-down trigger's own focus shadow gave way to it.
- A draggable window's default max size and the dialog's backdrop are `100%` of the HUD's bounds, not `100vw` × `100vh`. `DraggableWindowUnit`'s JSDoc says `'%'` is of the bounds and `'vw'` / `'vh'` the browser window's.
- Every build's first download carries the tokens: about 1.4 kB gzip (the template's `index.css` 0.9 → 2.6 kB with the fonts' rule, the banner embed's CSS 0.1 → 1.5 kB).

**Fixed**

- The UI kit in an embed (`docs/issues/ui-kit-in-an-embed.md`): a mounted engine's kit rendered at the host page's root size (1.6 × larger at the browser's default), and windows measured and clamped to the browser window. Now the kit's sizes don't depend on the host's root, and the windows, the dialog's backdrop and the drawer are bounded by the mount's container, following it when it resizes.
- In an embed, a window opened at a px position or dragged jumped by the container's offset in the page.

### App 1.15.0 (Preschooler)

**Added**

- The `uiKit` embed profile (`src/app/profiles/uiKit/`, in `sbp.config.ts` with its budgets): one code-made scene, `uiKitEmbed`, no engine feature, that opens a window, a toast and a dialog with an open drop-down over a box, with the kit's fonts. It runs on the full page too (`?startScene=uiKitEmbed`).

### Project

**Added**

- `yarn verify:embed` mounts the `uiKit` profile at a 16 px and at a 62.5 % host root: every piece inside the container, the window at its position, the dialog centred, the backdrop the container's box, the same font sizes at both roots, IBM Plex Sans loaded, a drag of the window, and everything still inside after the container shrinks. The host style check leaves out the two custom properties `tokens.css` registers (`--aek-base`, `--aek-rem`: CSS puts a registered property on every element, and has no scoped registration).
- `devTools/hub/tokens.test.ts` (every `--hub-*` an alias of a kit token or on the Hub-only list, the Hub's colours unchanged but for the listed changes) and `devTools/hub/fonts.test.ts` (the Hub's faces and stacks the same as the engine's).
- The Hub's UI kit page: a Styling section (the kit root, the tokens by group, themes and density, the UI scale and font size, the fonts, reduced motion, focus and layers); the embed warning is gone. The Documentation page lists `aekasha/ui/fonts`, and an entry with no names has an API page saying it's a stylesheet entry.

**Changed**

- The Hub runs on the kit's tokens: its `<html>` is a kit root, each `--hub-*` colour, radius and font is an alias of a `--aek-*` token, and the theme toggle sets `data-aek-theme` in place of `data-theme` (`localStorage.aekHubTheme` stays, so a saved theme carries over). The changes that come with it: the error colour is the kit's danger (`#ff7a85` → `#ff7a6b` dark, `#c0283a` → `#c2361f` light), the light warning is `#8f6300` (4.5:1, was `#9a6a00`), the light search backdrop is `rgb(15 23 38 / 40%)`, and the transitions are 0.2 s (were 0.15 s) and stop under reduced motion. The focus ring reads the ring tokens. `hub.css` 8.6 → 9.6 KiB gzip.
- **Restyle:** the Hub's text from Inter to IBM Plex Sans and its code from the system monospace to IBM Plex Mono, from the engine's font files (`hub/_assets/fonts/`' Inter is gone).
- The dev Hub rebuilds its stylesheet when a file sass loaded changes (the UI kit's `tokens.css`), and copies the engine's fonts again when one changes.
- `aliases.test.ts` allows an entry of `.css` imports only when `package.json`'s `sideEffects` lists it.
- The root `CLAUDE.md`, `src/_engine/ui/CLAUDE.md` (a Tokens and units section), `devTools/sbp/`, `devTools/verify/` and `devTools/hub/CLAUDE.md`, `hub/CLAUDE.md`, the Hub authoring guide and the readme describe the tokens, the fonts and the embed fix.
- The plans: p801 is `_DONE_`; p800, p802 and the issue file follow.

## 2026-10-23 — p802-dev-pages

The Hub's dev-only pages and the Project section's first page (p802 Phase 1, of the debugger UI overhaul epic p800): pages the dev server's Hub shows and `yarn hub:build` never builds, so p801's font study and the design documents have somewhere to live.

### Project

**Added**

- The Hub: `<meta name="aek:dev" content="true">` makes a page and every page under it dev only (`HubPage.isDev`). The dev server's Hub shows them with "Local only" in their breadcrumbs; a public build removes them after the CLAUDE.md coverage check (which counts them), so they have no page, nav item, card or search entry there. A dev homepage, a generated page under a dev page and an `aek:dev` value other than `true` are reported.
- A public page's `hub:` link to a dev page is an error in the dev server and in `yarn hub:build` alike, unless it's inside `::: dev-only`, and so is a `::: cards` of a dev page on a public page.
- The **Project** button: a top-level dev page is a filled accent button between the nav and the search (the shell's `{{devNav}}`), not a nav item; below 1600 px it shows its icon only, and the version pill gives way to it on desktop. The public header has no button.
- The first dev page, `hub/pages/project/`: the brand, the core principles, "user first", and how Ækasha is developed (plans, issues, versions, checks). The Lucide `compass` icon is its icon.
- `devTools/hub/devPages.test.ts` (the pages, the removal and the link rule in both modes) and the dev nav and breadcrumbs in `shell.test.ts`.
  **Fixed**

- The Hub's header no longer pushes the theme toggle (and the GitHub link) off-screen just past its breakpoints (960-1035, 1100-1220 and 1360-1470 px, by up to 113 px): the version pill gives way up to 1099 px (the nav has Version), the nav's icons come back from 1250 px (was 1100) and the full search box from 1500 (was 1360). Measured at every 5 px from 960 to 1800, the nav keeps at least 16 px to spare.

**Changed**

- The plans: p800's first two children, `p801_design-foundation.md` and `p802_hub-project-section.md`, and p800 brought in line with them (the kit root's class, the units, the shared tokens and fonts, the branches).

## 2026-10-23 — hub-docs-readme-and-claude-md-final

The documentation's final pass (p621), which closes the whole-codebase refactoring epic (p600): an Architecture page on the Hub, the readme and the CLAUDE.md files checked against the code, the readme's examples type-checked, and the root CLAUDE.md back to a map.

### Engine 5.10.2 (Golden Hour)

No code change.

**Changed**

- Docs: `createSeededRandom`'s JSDoc links `getRandomStream` by its module (`{@link _engine/utils/RandomStreams!getRandomStream}`; the plain link resolved nowhere and was `yarn hub:build`'s only warning).
- Five new `CLAUDE.md` files next to their code, with the sections that left the root moved verbatim and then checked against the code: `kernel/ecs/` (ECS core), `kernel/init/` (Bootstrap flow, Engine features), `kernel/scene/` (Scene loads), `kernel/render/` (Snapshots, Views) and `features/viewports/` (Viewports). Fixed on the way: `FeatureContext`'s `config` and `isInstalled` were missing, `?startScene`'s scene code comes from `getAppData().sceneFiles`, and the loop starts once the root scene has children.
- The older engine `CLAUDE.md` files: their references to root sections that moved point at the new files, and `kernel/input/`'s test bridge plays the runner's input through `installTestInput` (it named a `playInput` that doesn't exist).

### Toolkit 2.2.1 (Half Moon)

No code change.

**Fixed**

- `ScatterOnSurface.test.ts`' placement hashes round each value to 1e-9: the raw Float64 bits differed in the last place between machines on the same Node (an arm64 Mac failed the `scaleRange` cases), as V8's sin / cos can by build. The four hashes are re-recorded; the placements are unchanged.

### Project

**Added**

- The Hub: an Architecture page (`hub/pages/documentation/architecture/`): the three layers, the kernel and the features, a frame, a scene load, the threads, simulation and presentation, the debug layer, the build, and where a feature of your own goes (with the actor, controller, brain and intent contracts). Its `aek:covers` take "Three-folder split", "Bootstrap flow", "Build config notes", "Layout check" and "Scene loads" (the first three out of `coverageIgnore`). The Documentation and Features intros, the homepage, the quick start's "How the app starts" and the coding standards' Layering link it.
- `yarn test` type-checks the readme's `ts` / `js` blocks with the engine's `@example`s (`collectReadmeExamples` and `extractMarkdownExamples` in `devTools/verify/examples.ts`, a block owned by the heading above it).
- `CLAUDE.md` files for `devTools/gather/` (the data pipeline) and `devTools/layout/` (the layout check and the entry-imports codemod).

**Changed**

- The root `CLAUDE.md`: 75.2 kB → 43.2 kB. The sections with a folder of their own moved into nested files (seven new, see Engine), Commands keeps a line per command (the detail went to the nested file each points at), and the map lists every nested file. Every backticked path and name in the root and the 26 nested files resolves.
- `readme.md`, checked against the code: the Examples (ten Hub examples in nine scenes, and the other scenes as they are), the debug drawer's tabs, the stress tests' places, the ECS item (registered from an install), the frame row (the physics step and the render in their places), the project tree (the nested `CLAUDE.md` files, `.claude/`), Documentation (the Architecture page, the nested files' map), and the Roadmap without "Component query caching" (done in p200 and p612).
- The Hub: the Features intro's Modular infinity and Threaded reality, and the physics card, say what the features and the worker are now; the migration guide's intro names engine 6.0.0 (p622) as the next section, and "Engine 4 → 5" lost its "Not released yet" note (5.0.0 shipped on 2026-10-11).
- The plans: p600 and its last child p621 are `_DONE_`, and the plans naming them follow. p990's "More examples" item says which features have an example scene now.

## 2026-10-23 — review-toolkit-and-app-code

### Engine 5.10.1 (Golden Hour)

No code change: the toolkit and app review (p620) moved and removed app files that engine docs named.

**Changed**

- Docs: `DevFiles.ts`' `@example` writes `scene01Camera` at its new path (`src/app/scenes/scene01/`), the input `CLAUDE.md` no longer cites `scene01`'s `d` key (gone), and `features/lod/CLAUDE.md` says the LOD showcase tab persists the stop and its side.

### Toolkit 2.2.0 (Half Moon)

The toolkit is reviewed (p620): its bugs fixed with a test each, its public surface completed and documented, and `MovingPlatform` split. Nothing is removed from an entry; three names are deprecated until toolkit 3.0.0.

**Added**

- On the entries, the types public names already used or that a copy needs (14):
  - `aekasha/toolkit/ecs`: `MovingPlatformParams` (`createMovingPlatform`'s parameter, an anonymous literal before), `MovingPlatformPoint`, `MovingPlatformOptions`, `MovingPlatformPathOptions` (what `setOptions` takes), `MovingPlatformControls`, `MovingPlatformPhysicsParams`.
  - `aekasha/toolkit/geometry`: `AsteroidNoiseOptions`, `AsteroidCraterOptions`, `TerrainNoiseOctave`.
  - `aekasha/toolkit/materials`: the triplanar helpers `blendProjections`, `blendProjectionGradients`, `readBooleanDefines` and the types `ProjectionPattern`, `TriplanarProjection`, so a triplanar material copied into an app compiles.
- `createFollowObjectCameraRig`'s `sceneId`: the rig is deleted on that scene's exit.
- JSDoc on every toolkit export and member (exports 44 / 63 → 100 %, members 50 / 80 → 100 %), the defaults and traps included, and an `@example` on every entry-point API (ten added).
- Tests in Node for every piece: the platform's path, velocities and validation (`movingPlatform/*.test.ts`), `MutualGravity`, `HoverEffect`, `FollowTool`, `SunShadowFit`, the rig's new cases, `Asteroid`, `Terrain`, `Foliage`, `ScatterOnSurface` (the placements pinned by hash) and `TriplanarGrid`.

**Changed**

- **Behaviour change:** `MovingPlatform`:
  - The user data velocity is zero whenever the platform doesn't play (paused, stopped, at the end of its loops, created paused, `setOptions` while paused) and recomputed on `play()`: a character no longer slides off a resumed platform or gets pushed by a stopped one.
  - `stop()` resets the loops and `playSegment`'s target, and a `play()` after the end starts the loops over (it ran one loop, or nothing).
  - `BACKWARD` counts a loop on each arrival at point 0, as `FORWARD` does, and a backward segment takes the `dur` of the point it runs to (the edge's forward duration).
  - A point without `rot` keeps the rotation before it (it reset to identity as the current point).
  - Flipping `direction` mid-segment turns around where the platform is, at the same speed (it jumped).
  - `dur: 0` jumps in one step and a `speedMultiplier` of 0 holds, both with zero velocities (no `Infinity` or `NaN`); the validation throws on an empty `physicsParams`, no points, a negative or non-finite `dur`, a `loopTimes` that isn't -1 or a whole number, and a negative speed.
  - The caller's rigid body params are copied, not written into; an entity deleted while its body is created throws with its own message.
- **Behaviour change:** `generateTerrain`'s `getHeightAt` is the height of the mesh's own triangle under the point (it interpolated bilinearly, up to 0.12 off at `maxHeight` 5), and the segment counts are rounded, at least 1, and returned as used.
- **Behaviour change:** `MutualGravity` keeps its bodies per world, and `setMutualGravityConfig` skips a key given as `undefined`.
- **Behaviour change:** the rig ticks only in the world it was created for.
- `createMovingPlatform`'s `scene` is optional (a parentless mesh goes into the root scene), `HoverToolData.time` is optional (the phase, default 0), and the rig's `targetMesh` is any `Object3D`.
- `FollowObjectCameraParams`, `MutualGravityConfig`, `MovingPlatformControls`, `MovingPlatformReturn`, `TriplanarProjectionOptions` and `DeleteMeshOptions` are interfaces (they were type aliases), so their members are documented and counted.
- `MovingPlatform` is a folder, `ecs/gameplay/movingPlatform/`: the factory, a pure path state machine (`PlatformPath.ts`) and the velocities (`PlatformVelocity.ts`). The entry's names don't change.
- `scatterOnSurface`'s `minSpacing` check uses a grid: the same placements for a seed, about twice as fast.
- Per-frame reads: `HoverEffect`, `FollowTool` and `SunShadowFit` read their storages once per run and `SunShadowFit` the main camera once per run; the platform reuses its scratch objects.
- The material JSONs lose the params their nodes replace (`color` on both triplanar materials, `color` and `roughness` on `asteroid`), which the material editor showed; the triplanar ones have a name and description.
- `generateTreeGeometry` and `generateBushGeometry` build their parts with three's geometries, never registered (the output is the same).

**Deprecated** (removed in toolkit 3.0.0)

- `PhysicsParams`: `MovingPlatformPhysicsParams`.
- `DeleteMeshOptions` and `MovingPlatformOptions.deleteMeshOptions`: never read.
- `createSeededRandom` on `aekasha/toolkit/geometry`: import it from `aekasha`. It's a declaration of its own now, so the editor and the Hub show the deprecation (a comment on the re-export line attached to nothing).

**Removed**

- Internal (on no entry): the three effect systems are module-private, and `MutualGravity`'s test helpers and the TSL socket functions are `@internal`.

**Fixed**

- `createMovingPlatform` with a `shape.geo` and `shape.mat` threw "must have either a geo or mesh".
- `MutualGravity`: when the 17th, 33rd, … body joined, the bodies already collected pulled with mass 0 for that sub-step.
- The rig let a `NaN` frame time through.
- `spawnScatterAsMeshEntities` lost each placement's scale (the first sync put back the transform's 1).
- `bakeScatterToInstancedMesh` wrote past the mesh's capacity, left `mesh.count` alone (the rest drew at the origin) and wrote world-space placements into a moved mesh's local space.
- `generateBushGeometry({ clusterCount: 0 })` threw; a terrain with 0 or fractional segments was `NaN` or truncated.
- `triplanarGrid`'s `normalNode` didn't check its input.

### App 1.14.0 (Preschooler)

The example app is reviewed (p620): its scene loads can't hang, nothing a scene binds outlives it, the long scene functions are named steps, and the scenes nobody needed are gone.

**Added**

- `src/app/shared/`: `characterVisual.ts` (the gym and the top-down scene), `largeWorldRock.ts` (`largeWorld` and the LOD showcase's rock lane, which must match for its impostor) and `verifyHarness.ts` (the verification scenes' helpers, with a test).

**Changed**

- **Behaviour change:** the start scene, `sceneTestECS`, is a short first scene: its camera, lights, sky box and two meshes from its JSON, a ground and a hovering ball from its code. The second world, the stress keys `K` / `L`, the orthographic camera, three lights and two unused assets are gone.
- **Behaviour change:** `scene01` is `scene01V2` merged in (the sky boxes, the model, a ball with the batch-loaded metal rust maps, a sensor that turns green while bodies are in it). Its camera and lights moved into its folder.
- **Behaviour change:** the gym's sun gets the toolkit's `SunShadowFit` (its own follow system is gone): the whole view is shadowed, at a coarser texel. Its stress test (`J`) is a debug module bound to the gym only, with seeded spawns.
- **Behaviour change:** `physicsTest`'s shape casts run once the scene's first physics step has run (a 200 ms timer before).
- `testDebugScene` keeps its KTX2 / meshopt row only, its camera and lights in its JSON.
- The long scene functions are named steps with their data in tables: the gym, `largeWorld`, `physicsTest` (a function per joint), `scene01`, `physicsTiers`, `assetCompare`'s slot build. Every id, appId and creation order is kept, so the determinism hashes are the same.
- `assetCompare`'s debug tab is four modules; its saved state moved to `AEK_debugAssetCompare` (the old key moved once), and a failed `report.json` load is fetched again.
- The examples: the spin system, the banner and the UI kit example copy the rotation into a scratch quaternion instead of writing into the one `getRotation` returns; the sky box example builds its HUD text only on a change; the character example creates its level together; the geometry ids use `getGeometry(id) ?? saveBufferGeometry(…)`.
- `src/index.ts`, `CONFIG.ts` and `AppECSRegistry.ts`: comments saying what each step does; `CONFIG.ts`' `debugKeys` is empty with a rebind example (its entry was the engine's default).
- Scene and asset descriptions say what the scene does, without plan citations; `physicsTiers.ts` is under the simulation lint.

**Removed**

- The scenes `scene01V2` (merged into `scene01`) and `oneMoreScene` (an empty view), and the unused `p341AlphaCutTest` texture.

**Fixed**

- A scene whose code threw (the gym, `scene01`, `scene01V2`) left its load pending forever, and every later `loadScene` waited behind it.
- The gym's `J` and `scene01`'s `d` stayed bound after their scene: `J` spawned 50 bodies into any later scene, `d` logged on every press.
- Leaving `assetCompare` during "Measure all variants" built its slots into the next scene, and its change listener stayed; the texture array and atlas scenes' checks ran after the scene was left.
- The loader's progress text (`src/index.ts`) checked a field no caller sends; the top-down scene's loader went from 0 / 3 to 2 / 2; `physicsTiers` could fail with its cleanup unregistered.
- `testTexture` had `useHDRLoader` on a JPG, and the start scene's camera `persistent` (which does nothing yet: `docs/issues/entity-persistent-flag-not-applied.md`).

### Project

**Added**

- Six issue files: `create-with-a-taken-id-ignores-props.md`, `no-public-instanced-mesh-entity.md`, `entity-persistent-flag-not-applied.md`, `heightfield-grid-layout.md`, `scene-runner-waits-on-a-failed-load.md`, `impostor-export-plan-citation.md`.

**Changed**

- The Hub: the toolkit page has a section per piece and "Writing a TSL material" (the socket contract, which no page documented); the quick start, embed, LOD, character and sky box walkthroughs follow their code; the engine-5 migration page names the gym's new files.
- `SIMULATION_FILES` (`eslint.config.js`) adds `movingPlatform/` and `physicsTiers.ts`. A layout rule for the toolkit's deprecated `geometry/SeededRandom.ts`.
- `devTools/toolkit/buildAekashaSymbol.ts` builds only when run as the script.
- `readme.md` and the root `CLAUDE.md`: the toolkit and app lines.
- `yarn verify:baselines`: `api.json` (14 names on the toolkit entries, none removed), `docs.json` (the toolkit at 100 %: 2,401 / 2,401 exports and 1,043 / 1,043 members in all), `bundle.json` and `bundle.banner.json`.

## 2026-10-22 — review-schemas-pipeline-devtools-hub

### Engine 5.10.0 (Golden Hour)

The asset JSON schemas and the dev tooling around them are reviewed (p619): the data pipeline, the asset pipeline, the dev file server, the Hub's generator and the verify commands. Every type a public name uses is now exported from an entry, the Hub's API reference has a page per public entry, and every engine export and member is documented. Nothing is removed from an entry. The gather's stricter checks are listed under Project.

**Added**

- On `aekasha/schemas`: `ColorJSON` (a hex string or `{ r, g, b }`, 0-255: lights' colours, `backgroundColor`, the sky box), and `applySkyBoxSaveEntry(def, entry?)`, which merges a sky box's save entry into its definition as the gather does.
- The 79 types and constants that public names already used but no entry exported, each with a summary:
  - `aekasha` (19): `AllowTextureStrings`, `AssetsWorkerTarget`, `CoreComponentData`, `DebugPhysicsWireframeConfig`, `ECSStorageMode`, `EntityDebugData`, `FeatureUnmountHook`, `GeoDebugData`, `ImportPhysicsParams`, `LifetimeData`, `ManagedByData`, `ParsedCustomProps`, `PhysicsWireframeColors`, `QuatLike`, `TextureMapKeys` and the value `textureMapKeys`, `TypedArrayTransformStore`, `Vector3Like`, `ViewCameraRig`.
  - `aekasha/physics` (28): `WorldAPI`, `ColliderAPI`, `JointAPI` and the types they name (the queries' hits, `EventQueue`, `PhysicsHooks`, `TempContactForceEvent`, `ShapeParams`, `HeightFieldData`, `JointMotorModel`, …), the config and state types (`PhysicsState`, `PhysicsEngine`, `PhysicsWorkerTarget`, `PhysicsBackgroundBehavior`, `PhysicsInterpolationMode`), the tier component data, `PoseArray`, `PhysRotation`, and the enums `RigidBodyTypeAPI`, `ShapeType`, `SolverFlags`, `FeatureType`, `QueryFilterFlags` as values.
  - `aekasha/character` (16): the input scheme types (`CharacterInputOpts`, its mappings, `CharacterInputHoldMode`) and the body and probe types (`CharacterBodyPlan`, `CharacterProbes`, `LocomotionState`, …).
  - `aekasha/schemas` (11): `ATLAS_MIP_CHAINS`, `CoreEntityOptsSchema`, `OptimizeObjectSchema`, `SkyBoxDefSchema`, `DebugData`, `ShadowQuality`, `SceneSpatialDomainEntry`, `TextureAtlasSlotInfo`, `FeatureSchemaShape`, `UnionToIntersection`, `PerType`.
  - `aekasha/skybox` (4): `SkyBoxBaseDef`, `SkyBoxBaseInput`, `SkyBoxEnvDef`, `SkyBoxOverrides`. `aekasha/lod` (1): `IMPOSTOR_KINDS`.
- `DevFilesErrorCode.INVALID_IMAGE` (`aekasha/debug`): a staged image that doesn't start with its format's signature (PNG, JPEG, WebP).
- JSDoc on every engine export and member (exports 2,275 / 2,353 → 2,321 / 2,321, members 888 / 890 → 890 / 890). Every shape key of the kernel's schemas has a comment and a `describe`, so an asset JSON's hovers in the editor and the API pages explain each field, its default included.

**Changed**

- **Behaviour change:** the Hub's API reference is a page per public entry (`/hub/documentation/aekasha/physics/`; `aekasha` has a page per kernel area, `/hub/documentation/aekasha/scene/`), listing only what the entry exports. The pages per source module (`/hub/documentation/engine/<module path>/`) are gone, so bookmarks to them break; internal exports have no page.
- The schemas report an error at the field that's wrong. Lights, cameras, geometries and materials are unions on `type`: a bad field is reported at its path (`lightProps.intensity`, not `lightProps`), an unknown type at `type`. The generated JSON Schemas use `oneOf` and write a sub-schema used twice once, under `definitions`.
- Stricter types and data:
  - A light's shadow tuples are tuples, also in the JSON Schemas (`minItems`, `maxItems`), and a spot light's `map` is a texture id.
  - A scene's inline `meshes` and `importedAssets` are validated like their asset JSONs (an inline import without `optimize` or generated fields, its file in `src/public`). They were `unknown`.
  - Camera and light save entries take every variant's fields, and a geometry's `params` every variant's.
  - `MaterialAsset` is one member per material type. `TexOptsSchema` has no `image`. A scene's `comments` and `todo` have `DebugData`'s shapes instead of `any`.
- `FeatureContext.registerImportExtension` and `LodChain.report` are `@internal`: still there, off the documented surface (each import extension member has one provider, physics' or LOD's; `report` is debug information).
- `GLTF_LOD_EXTRAS_KEY` and `GLTFLodChainsExtras` live in `features/lod/LodChainOptions.ts` (still on `aekasha/lod`), so the asset pipeline reads them without loading three.
- `{@link}`s to internal names in public comments are code spans (24 links, 18 names): they now link only to names that have a page.
- Internal: one `stableStringify` (`utils/StableStringify.ts`, tested) for the impostor source hash, the material variants and the asset cache keys. The app's `assets/index.js` is 75 B gzip larger, the banner's entry 80 B.

**Removed**

- Internal (on no entry): 19 schema constants are module-private and 18 schema type aliases are deleted (the save entry types, `Vector3`, `UserData`, the schema-side `LightProps` and `TexOpts`, …), `EntityDebugDataSchema`, and `HALF_PI` and `QUARTER_PI`, which nothing used.

**Fixed**

- The JSON Schemas accepted a light's shadow tuple of any length (zod writes a draft-07 tuple as `items` alone).
- The dev files client sent a write without its hash check when a read had no hash header. Such a write is a `CONFLICT` now.

### App 1.13.2 (Preschooler)

**Changed**

- `assetCompare` and `textureArrays` name their fixture generators at their new paths, `devTools/assetPipeline/fixtures/assetCompareVariants.ts` and `textureArraysFiles.ts`: the scene descriptions, the comments and `assetCompare`'s "not built" message.

### Project

**Added**

- `yarn verify:devFiles`, the dev file server's self-check (61 checks: every route's refusals and writes, the save entries through a real gather). Run it after a change to the dev files: no hook runs it.
- The layout check is a test, `devTools/layout/layout.test.ts` in `yarn test`: every engine, toolkit and app file under a rule of `layoutRules.ts`, the module names, the boundaries and no feature cycle. `npx tsx devTools/layout/layoutReport.ts` writes the report on demand to `.cache/layout/layoutReport.md`.
- `devTools/engineImports.test.ts`: the devTools import the engine only from the schemas entry file, a short list of import-free modules with their reasons, and types with `import type`.
- `devTools/sbp/moduleSizesPlugin.ts`: each module's size after minification, in the main build and the worker builds (`dist-stats/module-sizes.json`), which `yarn sbp`'s groups and the production debug check read.
- Shared helpers: `devTools/paths.ts` (the repo's folders), `devTools/files.ts` (`sha256`, atomic and changed-only writes, the source walk), `devTools/git.ts`, `devTools/workQueue.ts` (the gatherer's and the dev Hub's queue), `devTools/hostCheck.ts` (the Host and Origin check of the dev files and the dev Hub).
- Tests, in Node, for most of the tooling (the gather's moved tests, `systemOrder.test.ts` and `sbp/config.test.ts` gained cases too):
  - The gather: `gather.test.ts` (small trees gathered in a temp folder, both modes).
  - The asset pipeline: `prune.test.ts`, `sources.test.ts`, `settings.test.ts`, `cache.test.ts`, `textureAtlases.test.ts`, `images.test.ts` (a golden hash of the image maths), `ktxEncode.test.ts`, `archives.test.ts`, `gltfJson.test.ts`.
  - The dev files: `security.test.ts`, `config.test.ts`, `commit.test.ts`.
  - The Hub: `buildGuard.test.ts`, `shell.test.ts`, `preview.test.ts`, `search.test.ts`, `devRunner.test.ts`, `snippets.test.ts`, `links.test.ts`, `entries.test.ts`, `publicApi.test.ts`, `extract.test.ts`, `codeThemes.test.ts` (every code colour at WCAG AA on its background).
  - Verify and sbp: `sceneSelect.test.ts`, `sceneBaseline.test.ts`, `baselinesDiff.test.ts`, `bundleKeys.test.ts`, `moduleSizesPlugin.test.ts` (a real `vite build` with a worker), `appBuild.test.ts`.
  - `checkVersions.test.ts`, `workQueue.test.ts`, `StableStringify.test.ts`.

**Changed**

- **Behaviour change:** the gather fails on an asset JSON that doesn't parse or validate, on an id two files of a type give (the first file keeps it), on an id a scene lists that no asset JSON has, and on an invalid inline mesh or import. Each was a log line, and the data was generated anyway. In `yarn dev` the error overlay shows it; `yarn build` stops. No repo data tripped them.
- **Behaviour change:** a mesh save entry's `geo` or `mat` props of the mesh's own type merge over the mesh's key by key (`params`, a TSL material's `nodes`), and the merged props are validated. An id or another type replaces them, so partial props over an id fail the gather. They replaced the whole field before.
- **Behaviour change:** `yarn assets` deletes stale outputs and lock entries only after a run that has an output for every asset: a failed encode, a missing `ktx`, a missing public source or an asset JSON it couldn't read keeps them, and the run lists why.
- **Behaviour change:** `yarn sbp`'s group sizes are minified, the workers' code included. They summed to 832 kB for the app's 379 kB first download (rendered, unminified code) and now to about 388 kB. Every `groups` budget in `sbp.config.ts` is re-set (`three` 642 → 265 KiB, physics 44 → 25, …). A file's key is its name without the hash, with `@<worker>` or `@<source folder>` where two files share one: the old `#2` keys swapped between builds. `'assets/PhysicsWorker.js'` is `'assets/PhysicsWorker.js@PhysicsWorker'` (the plain key is the 0.1 kB `?worker` wrapper). `bundle.json` is format 2, the report format 3.
- **Behaviour change:** a gather writes a generated file only when its content changed, and the dev server reloads the page only when the generated data or a source file changed, so a save that changes nothing reloads nothing.
- The gather: `gatherAppData.ts` is the orchestration (194 lines, from 1,774), its steps in `devTools/gather/`; `gatherSceneData` takes `isProduction`, `srcDir` and `outDir`. The JSON Schemas are written by the commands and the dev server's start, only when changed, never at import. A gather of the repo's data takes about 19 ms.
- The asset pipeline: `runAsset` and the atlas encode split into their steps, the two scenes' fixture generators in `devTools/assetPipeline/fixtures/`, the cache keys memoized across processes (`.cache/asset-pipeline/key-memo.json`), the source walk skipping `src/generated/` and `src/public/aek-assets/`. Every output's key is unchanged.
- The Hub:
  - The search's payload is one file, `hub-search.js`, loaded on the first search: `hub-data.js`, which every page loaded, is gone. 1.70 MiB raw and 394 KiB gzip with `hub-data.js` beside it, now 957 KiB and 256 KiB. The size warning is on gzip, over 450 KiB.
  - The API reference per entry (see Engine): R2's check of the public names' types replaces TypeDoc's validation in the Hub, and an `api:` link to an internal name fails the build with that reason. 84 pages, from 436.
  - A dev rebuild after a page edit takes about 230 ms (840-980 ms before): shiki's output, the search and the styles and scripts are reused when unchanged.
  - `buildHub`, the dev plugin (`createHubDevRunner`) and the API renderer are split into their steps. The Markdown directives are a list `createHubMarkdown` takes, so nothing in the Hub registers at load and `package.json`'s `sideEffects` no longer lists `./devTools/**`.
- The scene runner: split into its CLI, run, baseline and selection modules. Its dev server has its own dependency cache (`node_modules/.vite-verify`) and logs Vite's optimize and reload lines; a page that reloads mid-run runs once more in a fresh context, with a note; a change to the generated data during the run warns. `vite.config.ts` has no `optimizeDeps` (Vite's scan finds the workers' dependencies).
- The production debug check (`yarn verify:baselines`) reads the worker builds' modules too.
- `eslint.config.js`: `no-unused-vars` has `ignoreRestSiblings`, which replaces six disables. Every `eslint-disable` in the tooling has its reason, the `never` helpers are `function` declarations, and the citations of deleted plans are replaced by what they said.
- Docs: the nested `CLAUDE.md` files of the devTools, checked claim by claim against the code, and the root's commands, data pipeline and build notes; the Hub's coding standards (a Dev tools section; the public types check), asset optimization and Smallest build pages; `docs/techniques/hub-authoring.md` and `asset-optimization.md`; `readme.md`.
- `yarn verify:baselines`: `api.json` (2,512 → 2,480 exports, 838 → 919 names on the 16 entries), `docs.json` (exports 2,319 / 2,416 → 2,365 / 2,384 documented, members 938 → 940 / 970), `bundle.json` and `bundle.banner.json` in format 2 with the new keys and sizes.

**Removed**

- `devTools/refactor/`: the dormant move codemod (`applyMoveMap.ts`, `moveApply.ts`, `moveSplit.ts`, `moveText.ts`, `moveEdits.ts`, `moveJson.ts`, `moveTree.ts`), `compareBaselines.ts`, their tests, and the generated `moveMap.json`, `layoutReport.md` and `entryExports.json`. The last commit that has them is `057cbae`. The rest moved to `devTools/layout/`, `migrateToEntries.ts` with it.
- `hub-data.js` (see the Hub, above) and `sbp/`'s unused `buildAppBundle`.

**Fixed**

- Loss:
  - `yarn assets` deleted committed outputs and their lock entries after a run that left assets out (a schema error, a missing `ktx`). A `yarn assets` prune could also delete an output a dev server had just written; both now hold a lock (`.cache/asset-pipeline/run.lock`).
  - A public asset path that decoded outside `src/public` was read.
  - `yarn hub:build --out .` deleted the repo, and a failed build left a half-written `dist-hub/`. `--out` refuses the repo, its parents, the source folders and a non-empty folder that isn't a Hub output, and a build is swapped in only when nothing failed.
- Security (the dev file server):
  - A write of a `package.json` naming a staged image as its Prettier config ran that image as JavaScript in the dev server on the next JSON write. Tool config names are refused, Prettier reads only the root's `.prettierrc`, and a staged image must have its format's signature.
  - A host name like `127.x.example` passed as loopback, and a request through a local proxy (ngrok, a forwarded port) passed as local.
  - A save between the plan and the renames was overwritten (it's a `CONFLICT` now), two dev servers emptied each other's stage folder, a broken symlink folder and the scene id `__proto__` weren't refused.
- The gather: a scene's own latest save entry wasn't applied, and production data kept `__saveData` and `debugData`; `cameras: []` got no auto camera; generated code broke on an id that isn't an identifier; a material without nodes shipped `nodes: {}`.
- The asset pipeline: a GLB's `colliderType` set on its mesh (not its node) was missed; three's version is in a LOD chain's key; `ktx` gets timeouts (15 s, 15 min), and a failed install leaves no staging folder.
- The Hub: `yarn hub:preview` died on a malformed escape or a NUL byte and listened on every interface; the shell's placeholders reached `Object.prototype`; a `%` in a link threw the whole build; two issue files that slugged alike overwrote each other. The dev Hub lost edits made during its first build, reloaded every tab on an editor's temp file and reloaded the Version page on every edit.
- Verify and sbp: an unreadable or old-format baseline read as none, so every run passed as new; a hung page call hung the run; `verify:embed` used a fixed port and fixed waits; a system registered twice didn't show in the system order; a `groups` or `modules` budget key with a typo measured 0 and passed; a failed build's error was masked by the plugins' `closeBundle` or the dev gather.

## 2026-10-21 — review-debug-public-api

### Engine 5.9.0 (Golden Hour)

The debugger's public API and every debug module in the engine are reviewed (p618). An app can now write its own drawer tab, profiler figure and tab, GPU memory source, undoable action and dev files tool from the Hub page alone, through `aekasha/debug`. The entry gets the names its docs told apps to use. Its registrations work at any time, including before the debugger has loaded. An app's stats sources show in the profiler. Seven framework bugs and nineteen in the panels are fixed. The two debug wrappers p608 left are merged into their feature's module. Every export of `debug` is documented. Production builds are the same size as on `main`: debug code still never ships. No export of an entry is removed or renamed.

**Added**

- On `aekasha/debug`:
  - Profiler tabs: `createProfilerTab`, `updateProfilerTab`, `openProfilerTab`, `isProfilerTabOpen`, `removeProfilerTab` (new), `GPU_MEMORY_TAB_ID` and `isProfilerLoadedInThisMode`, the gate the docs name.
  - `markDebugHelper`, and `registerEntityWindowOpener` with `EntityWindowOpener`.
  - `recordOrCoalesceUndoRedoAction`, which a slider binding needs (one undo entry per drag).
  - `onDevDataGathered` and `getDevFilesSaveHistorySize`, with `DevFilesSaveData` and `DevFilesUnavailableReason`.
  - `isDebuggerTabOpen`, and the types `DebuggerTabDef` names: `DebuggerTabSection`, `DebuggerPaneSection`, `DebuggerPaneItem`, `DebuggerPaneBinding`, `DebuggerPaneFolder`, `DebuggerPaneButton`, `DebuggerPaneSeparator`, `DebuggerPaneCustom`, `DebuggerStateKey`, `DebuggerDyn`, `DebuggerListToggle`. A function that returns pane items can be typed now.
  - `GPUMemoryResource` and `DebugKeyBindingConfig` (named by `GPUMemorySource` and `AppConfig.debugKeys`).
- On `aekasha`: `saveTexture`, documented like `saveMaterial` (ownership, an `@example`). In the debug env it warns when the id already holds another texture.
- The profiler's Overview lists every stats source that isn't the engine's in a group of its own, "App", after the engine's rows. Each row shows its value, its reason when n/a, or "measuring…". Its rows can be hidden and moved in the Settings tab. Until now an app's `registerStatsSource` showed nothing. `StatsSource.format` (optional) formats the value; without it a number shows with two decimals.
- JSDoc on every export of `debug` (183 / 183) and on `DevFilesError`'s members. The fields of the types an app writes are documented too: the list items, every pane item, `DebugToolsState`, `StatsSource`, `GPUMemorySource`, `UndoRedoEntry` and the dev files bodies. `@example`s on `createDebuggerTab`, `debuggerListCMP`, `addDebugToast`, `createProfilerTab`, `registerStatsSource`, `markDebugHelper`, `registerGPUMemorySource`, `registerUndoRedoActionHandler` (with `recordOrCoalesceUndoRedoAction`), `writeDevFiles` (with `onDevDataGathered`) and `loadDebugModuleAsync`. The traps are `@remarks`: the profiler's mode gate, the Tweakpane fields in the pane types (p800 replaces them), `updateDebuggerTab` on a hidden tab, undo stopping at an entry without a handler, and when a plain `if (IS_DEBUG_ENV) await import()` does what `loadDebugModuleAsync` does.

**Changed**

- **Behaviour change:** a scene change updates the drawer's title in place instead of rebuilding the whole drawer. The open tab is still rebuilt from its `content()`, since the camera, light, character and ray cast tabs build from the current scene. A tab registration still rebuilds the drawer.
- **Behaviour change:** `initECSStressTest` loads its implementation on demand (debug env only, so a production build drops it). Its `k` / `l` keys are bound a moment after the call, and only while the calling scene is loading or current.
- **Behaviour change:** the camera window's Delete is disabled for the active camera and the main camera, not only for the last one. A tooltip says why.
- **Behaviour change:** the Renderer tab's "Enable alpha (reloads)" reloads the page, as `antialias` does, and isn't recorded to undo. On WebGPU it did nothing visible until a reload.
- Less debug work per frame. The Statistics tab's TFPS panel keeps its samples in a ring buffer: it used `push` / `shift` every frame, and it's on by default. A tab refresh renders a changed section's html once, not twice (the GPU memory tab walked the asset registries and the scene twice per 500 ms). The 3D symbols' and the light helpers' component hooks are registered once, not once per world. The light helpers' `DISABLED` hooks look only at entities with a symbol or a helper.
- Internal (no entry exports them):
  - `debug/Assets.ts` merged into `kernel/assets/AssetsAPI.ts`, and `debug/PostFXProfiler.ts` into `features/postfx/PostFX.ts`.
  - `debug/SceneHelpers.ts` and `debug/PercentagePieHtml.ts` renamed `_dbg__SceneHelpers.ts` and `_dbg__PercentagePie.ts` (debug code is found by its name).
  - The stress test's implementation is `kernel/ecs/debug/_dbg__ECSStressTest.ts`, and `aekasha`'s `initECSStressTest` is a thin wrapper in `kernel/ecs/ECSStressTest.ts`.
  - `PhysicsProbeReport` moved to `features/physics/PhysicsProbeTypes.ts`.
  - Every export in scope that's on no entry is `@internal` (101 names), each naming its user.
  - The three framework functions over 150 lines are split: `registerBuiltInStatsSources`, `createEditorDrawer` and `createTabHost`.
  - The debug files over 800 lines get a header saying p800 replaces them.
  - Six `any` casts in the light and camera helpers are typed.
  - The Debug tools tab's test buttons are gone.

**Deprecated**

- On `aekasha/debug`, names only the dev files client, the dev server and the scene runner use, removed from the entry in engine 6.0.0 (`@internal` then) with no replacement: `DEV_FILES_ROUTE_BASE`, `DEV_FILES_TOKEN_HEADER`, `DEV_FILES_TOKEN_META`, `DEV_FILES_HASH_HEADER`, `AEK_GATHER_EVENT`, `DevFilesStageBody`, `DevFilesSaveDataWrite`, `DevFilesErrorBody`, `TestBridgeProbeResult`, `TestBridgeSceneReady` and `TestBridgeSnapshot`.
- `createDebuggerTab`'s second parameter and `DebugGUIOpts`, removed in engine 6.0.0: it only placed the drawer button for the whole drawer. Move the button with CSS.

**Removed**

- Internal (on no entry, no caller): `isDebugReady`, `PercentagePieHtml`, `PercentagePieOpts.size`, `getStatsConfig`, `StatsOptions.performanceFolderExpanded` and `outlookFolderExpanded` (deprecated, unused), `createDebugGui`, `getDrawerState`, `isDebuggerDisabled` and `handleDebugCameraSwitch` (with their `_dbg__` sides). `TEST_BRIDGE_QUERY_PARAM` and `isProfilerEnabledInProdTest` aren't exported.

**Fixed**

- `registerUndoRedoActionHandler` before the undo module had loaded (in a feature's install, or before `InitEngine`) did nothing and said nothing, so the action was never undoable. The public module keeps the handlers now. `createProfilerTab` and `createDebuggerTab` before the profiler or the drawer had loaded did nothing either. A feature's `onDebug` hook couldn't add a profiler tab. They're kept and created when it loads.
- A tab whose `content()` or `onRefresh` threw took the drawer down. While it was the saved tab, every scene load in the debug env failed until its LS key was cleared. It shows an error line now. In the profiler window the throw also leaked the tab's stats source holds.
- The profiler's PostFX row built the PostFX chain when it polled in an editor view, and showed the last pass times as current there. It reads "not rendered in this view" now and builds nothing.
- On a lost device, the GPU timer's resolve logged an unhandled rejection every frame. It logs once.
- `isDebuggerTabOpen` was true for the drawer's hidden tab during an editor view, so `updateDebuggerTab` refreshed it.
- A malformed value in LS threw where it was read: the drawer's state in the drawer's build, the undo history or its settings in the boot, a tab's saved state in its registration. Each is ignored now, with a warning where it's the boot's.
- `loadDebugModuleAsync(…, true)` and `useDebug(ref, true)` loaded in every mode of a development build, not only in prod test mode.
- The panels:
  - Deleting the active camera from its window stopped rendering.
  - Changing a scene helper's size or colour while it was hidden showed it.
  - The 3D symbols' cloned materials leaked on every scene visit.
  - The About dialog's "Copy info" threw when the dialog closed within 2 s.
  - F9 / F10 pressed before the Debug tools tab existed were lost.
  - The test bridge froze only once per page.
  - The Assets window stayed on "Generating…" after a failed LOD chain.
  - The Ray cast tab missed a physics world created or deleted while it was open.
  - The Assets tab lit "Reload to apply" with nothing changed.
  - The material editor lost its Stage and Preview folders after a failed load, and wrote an undone fov to the wrong material while another loaded. Textures it loaded during a visit kept an owner whose release had run.
  - The ECS stress test's mesh and counts outlived the scene, its instance count overran its buffer, its keys weren't scene-scoped and its proximity system kept the first visit's target.
  - A light helper's first visibility was inverted, and its shadow map rebuild had no catch.
  - Physics wireframes leaked their lines when a build rejected.
  - The physics entity window's shape query left an unhandled rejection and a stale "Loading…".
  - The determinism probe's runs in LS were never pruned, and a full LS skipped its report listeners.

### Toolkit 2.1.3 (Half Moon)

**Changed**

- `bakeScatterToInstancedMesh`'s JSDoc pointed at the ECS stress test's old file. It points at the instancing feature's `createInstancedMeshPool` now, the public pattern for per-instance ECS state.

### App 1.13.1 (Preschooler)

**Changed**

- The debug tab example (`exampleDebugTab`) adds undo for its two settings, one action type coalesced per drag, and a figure in the profiler: the box count, an App row in the Overview, removed on the scene's exit. The scene looks the same.

### Project

**Added**

- Tests, in Node:
  - `UndoRedo.test.ts`: early registration, record and coalesce, the buckets, the LS round trip.
  - `Profiler.test.ts`: stats sources, entity window openers, early tabs, the mode gate.
  - `GPUMemory.test.ts`.
  - `DebuggerGUI.test.ts` (tab state hydration, the toast queue, early tabs) and `_dbg__DebuggerGUI.test.ts` (the title in place, the hidden tab, the LS state, a throwing tab).
  - `_dbg__TabHost.test.ts` (a throwing tab, linkedom) and `profiler/_dbg__ProfilerOverview.test.ts` (the App rows).
  - `DevFiles.test.ts`, `kernel/config/DebugModules.test.ts` (the loaders' modes) and `kernel/assets/Texture.test.ts` (`saveTexture`'s warning).
- `docs/plans/p800_debugger-ui-overhaul.md`, the epic that replaces the debugger's Tweakpane panels with Ækasha's own UI components. Its references go into p150, p355, p373, p600, p622, the two issue files and the prompt it came from.
- `docs/issues/on-screen-tools-during-scene-load.md` (the on-screen tools stay clickable during a scene load; for p800).

**Changed**

- The Hub's Debug suite page has a "Write your own tab" how-to: loading in debug builds, state and persistence, refresh, lists, scene tabs, toasts. It also covers the profiler's figures and tabs, GPU memory sources, `markDebugHelper`, undo / redo with coalescing, and the dev file server with the gather event. Its Key APIs list follows the entry. The debug tab example page has two new walkthrough sections.
- `src/_engine/debug/CLAUDE.md`: the entry's shape and deprecations, the "registrations work at any time" rule, which loader an app uses, the moved and renamed modules, and undo / redo. `readme.md`'s debug drawer line names what an app adds through `aekasha/debug`. `docs/plans/p622_engine-6-major.md` lists the deprecations above. p800's prompt has the guide and Tweakpane's place in the tab types.
- `yarn verify:baselines`: `api.json` (2,526 → 2,512 exports, 808 → 838 names on the 16 entries) and `docs.json` (exports 2,275 / 2,430 → 2,319 / 2,416 documented, members 935 → 938 / 970, `debug` at 100 %). `bundle.json` only swaps two Rapier chunks' names, which trade places between builds. The app's first download (379.2 kB gzip) and the banner's (285.5 kB) are what they were on `main`. The `moveMap.ts` outputs are regenerated.

## 2026-10-20 — review-input-ui-hud

### Engine 5.8.0 (Golden Hour)

Input, the UI kit and the HUD are reviewed file by file (p617). Six CMP bugs and two in the action layer are fixed. The UI kit an app needs is on `aekasha/ui`: windows, dialogs, the drop-down and toasters. The input entry gets the binding types it was missing. A build that binds no key no longer bundles the keyboard module, and debug CSS and a load-time listener are gone from production builds. Every export in `kernel/input` and `ui` is documented, and the UI kit gets its nested `CLAUDE.md` and Hub page. No export of an entry is removed or renamed.

**Added**

- On `aekasha/ui`: the draggable windows (`openDraggableWindow`, `closeDraggableWindow`, `removeDraggableWindow`, `toggleDraggableWindow`, `getDraggableWindow`, `updateDraggableWindow`, `bringDraggableWindowToFront`, `isDraggableWindowOnTop`, `fitDraggableWindowToScreen`, `fitAllDraggableWindowsToScreen`, `registerDraggableWindow`, `registerDraggableWindowKind`, `getKindWindowId`, `getDraggableWindowsOfKind`, `updateDraggableWindowsOfKind`) with their types (`OpenDraggableWindowProps`, `DraggableWindow`, `DraggableWindowConfig`, `DraggableWindowContent`, `DraggableWindowData`, `DraggableWindowKindOpts`, `DraggableWindowUnits`, `DraggableWindowUnit`, `SceneTargetResolver`). Also `openDialog` and `DialogProps`; `createDropDown`, `DropDownProps`, `DropDownOption` and `TDropDown`; `createToaster`, `hasToaster`, `removeToaster`, `ToasterProps`, `ToasterSettings`, `ToastType`, `ToastDirection` and `DEFAULT_TOASTER_SETTINGS`; `KEEP_IN_VIEWS_CLASS`; `classes`; and the types `TProps` and `TCMP` name (`TListener`, `TListenerCreator`, `TListenerCache`, `TStyle`, `TAttr`, `TClassAction`, `TAnimChain`, `TAnimState`, `TSettings`). The root `CLAUDE.md` described the windows as the way to build them, but only engine code could import them.
- On `aekasha`: the types the input bindings name (`KeyChord`, `KeyBindingType`, `KeyBindingBase`, `KeyUpDownBinding`, `KeyHeldBinding`, `MouseButton`, `MouseBindingBase`, `MouseBindingType` and the four mouse binding types, `TouchBindingBase`, `TouchBindingType` and the three touch binding types, `EnabledInDebugCam`, `Modifiers`, `BindingMeta`, `TargetList`, `PickOpts`), and `GAMEPAD_BUTTON_NAMES` and `getKeyChordLabel` for a rebinding screen.
- JSDoc on every export of `kernel/input` (127 / 127) and `ui` (89 / 89), and on the members of the types an app writes: `TCMP`'s methods, every `TProps`, `TSettings`, `TAnimChain`, window prop and window config field, the bindings', the toasts' and the drop-down's. `@example`s on `CMP`, `openDraggableWindow`, `registerDraggableWindowKind`, `openDialog`, `createDropDown`, `createToaster`, `addToast`, `createKeyBinding`, `createMouseBinding` and `createTouchBinding`. The traps are `@remarks`: CMP's capture listeners, `set*BindingEnabled` writing the object the app passed, the touch tap's emulated mouse click, and a context switch made in a callback. The docs say where to register a window kind: in `start` or a feature's install, before the boot restores the saved windows.

**Changed**

- **Behaviour change:** the key listeners start with the first key binding, action map or `isChordHeld`, not at the first step. `MainLoop.ts` no longer imports the keyboard module: the first `KEY_HELD` binding sets a held-key poller hook, which runs at the same two places as before. An app without key bindings or maps doesn't bundle `KeyboardInput.ts` (the banner's input group went from 1.8 kB to 0.1 kB gzip) and adds no key listener.
- **Behaviour change:** a context switch, `setEnabled` or a new action map made in an action's callback applies from the next device event. The maps that take an event are fixed when it arrives. Before, a switch applied to the maps after the caller's in the same event, so a menu that opened on a key in one map and closed on it in the next closed again on the same press.
- **Behaviour change:** a drop-down's trigger re-reads `value` after `onChange` returns, so it shows the pick without a `refresh()` (which stays for a change made elsewhere).
- **Behaviour change:** `DialogWindow.ts` adds its Escape listeners on the first `openDialog` with `closeOnEscape`, not when the module loads.
- **Behaviour change:** a `TOUCH_DRAG` binding's `onMove` gets one delta object, written in place on every `touchmove` (it was a new object per event): read it in the call, or copy it to keep it.
- Less work per key event and step. Key chords are compiled once (lowercased, kept beside the binding), the held keys are also kept lowercased, and a key event is read once for every binding and map that tests it. Polling `KEY_HELD` bindings makes no closure or array. A case-insensitive chord test is two `Set` lookups and makes no string. CMP's update methods write the props in place: CMP copies the props it's given once, at create and at `update()`, so a style constant several CMPs share is never written. A window drag makes one animation-frame callback per session.
- Debug CSS is out of production builds. `styles/index.scss`, which every build loads, forwarded the debugger's styles and the stats rule. Each debug module now imports its own: `banner.css` went from 2,300 B to 120 B, the app's `index.css` from 4,416 B to 2,236 B.
- The wheel's page unit (`deltaMode` 2) in the `CANVAS` input scope is the canvas' height, not the browser window's.
- A registered window content function is kept in the windows module, not written into the app's config. `AppConfig.draggableWindows` is still read as a fallback (see Deprecated).
- CMP's generated ids are a counter (`aekCmp_N`), so `CMP.ts` imports no three.
- Internal (no entry exports them). The debug camera rule is one function (`InputRules.ts`; there were five copies). `CMP.ts` is split into `CMPTypes.ts` and `CMPAnim.ts`, and `DraggableWindow.ts` into `DraggableWindowTypes.ts`, `DraggableWindowStore.ts`, `DraggableWindowGeometry.ts` and `DraggableWindowDrag.ts`, moved as they were. The windows' saved format (`AEK_popupWindows`) didn't change. `createListeners` is one loop over a table. Every export in scope that's on no entry is `@internal`, with who uses it. The UI kit may import four kernel modules (the env flags and the resize, scene and boot hooks), and the layout report knows it.
- Internal, removed (on no entry, no caller): the six `@deprecated` window functions without a removal version (`closeAllDraggableWindowsStartingWith`, `getDraggableWindowsStartingWith`, `addOnCloseToWindow`, `registerDraggableWindowCmp`, `registerDraggableWindowSceneTargetResolver`, `registerDraggableWindowContentFn`), `getDraggableWindowsDefaultZIndexes`, `createNewId`, `addStylesToHead`, and the per-device switches `setKeyInputsEnabled`, `setMouseInputsEnabled` and `setTouchInputsEnabled`. `getCmpById`, `toggleCollapse` and `getGUIContainerElem` aren't exported. `ClassProp` is gone: its fields are `string | string[]`.

**Deprecated**

- `AppConfig.draggableWindows`, removed in engine 6.0.0: register the content with `registerDraggableWindow` or `registerDraggableWindowKind`.
- `AddToastResponse.timeout`, removed in engine 6.0.0: it's the toast's first timer only, which the next phase replaces.
- `TSettings.doCheckIsInDom`, which nothing reads.

**Fixed**

- CMP's `onCreateCmp` ran once per template child, on the parent, before it was in the DOM (and N + 1 times on every `update()`), and a template child never got its own. Each CMP's runs once when it's added (or a template child is put in place) and once after each `update()`.
- A CMP listener's `options` were stored but never passed (`passive` and `once` did nothing). Several listeners of one type also shared one cache entry, so only the last was removed. Listeners are capture by default, as before, which `TProps` now documents.
- An animation chain's phase-end jump ran two timers.
- `focusCmp` threw on a number, checkbox, range or email input (`setSelectionRange`).
- `updateAttr` on a CMP made without `attr` lost the attributes at the next `update()`.
- A custom property in a CMP's style (`--x`) was ignored. It goes through `setProperty` / `removeProperty`.
- The action layer's device listeners weren't added again for a map made after `removeAllInputListeners()` (latent: one mount per page load).

### App 1.13.0 (Preschooler)

**Added**

- The `exampleUiKit` example scene (`src/app/examples/uiKit/`): an app HUD built from the UI kit. It has a panel with a button per shape, a window kind per shape with a colour drop-down, a settings window, the scene's own toaster, and a pause menu dialog. Escape opens the dialog through the `GAMEPLAY` action map, and the dialog's arrow keys are an action map in a `MENU` context.

### Project

**Added**

- Tests, in Node: `ui/CMP.test.ts` (the six bugs, add / update / remove, template children, the in-place props), `DraggableWindow.test.ts` grows (the reopen rules, kinds, scene loads, the LS round trip, the content registry), `DialogWindow.test.ts`, `Toaster.test.ts`, `DropDown.test.ts`, `KeyboardInput.test.ts` (chords, modifiers, case, `KEY_HELD` polling and the hook, yielding), `MouseInput.test.ts` (click vs drag, double-clicks, the wheel, hover) and `TouchInput.test.ts` (tap, drag, pinch). `Actions.test.ts` covers the wheel's page unit, the listeners after their removal and a context switch in a callback.
- `src/_engine/ui/CLAUDE.md`, its line in the root `CLAUDE.md`'s map (the windows paragraph moved there), and the Hub's UI kit feature page and example page.
- `docs/issues/ui-kit-in-an-embed.md` (the kit's `rem` sizes and the windows' measurements in an embed; for p800, whose prompt in `docs/templates/todo-plan-prompts.txt` gets the requirement). `docs/plans/p622_engine-6-major.md`: the two deprecations above and the `T`-prefixed type names, as candidates.

**Changed**

- `moduleSideEffects.test.ts` checks every top-level statement that isn't a declaration (an `if`, a loop, a block or a `try` around a call); it only read expression statements, so the dialog's listeners in an `if` passed.
- `eslint.config.js` ignores `dist-embed/` and `dist-stats/`: a bare `yarn lint` read the minified embed build and ran for 20 minutes.
- The Hub's Input page (a key and a mouse binding, the binding types, `getKeyChordLabel`, `GAMEPAD_BUTTON_NAMES`, the held keys, context switches in callbacks). The input `CLAUDE.md` (the held-key hook, the compiled chords, the removed switches). `readme.md`'s UI kit line. The `moveMap.ts` outputs regenerated.
- `yarn verify:baselines`: `api.json` (the entries' additions, the removals, the splits' moves, the internal names), `docs.json` (exports 2,204 / 2,414 → 2,275 / 2,430 documented, `kernel/input` and `ui` at 100 %) and both bundle baselines. The app's main chunk (`assets/index.js`) is 387,312 B gzip, 491 B more than on `main`. The banner's is 291,970 B, 910 B less. The new example's chunks are `exampleUiKit.js` (12.3 kB gzip) and `exampleUiKit.css` (2.1 kB).

## 2026-10-20 — review-lod-spatial-instancing-lines

### Engine 5.7.0 (Golden Hour)

LOD, the spatial index, instanced mesh pools and lines are reviewed file by file (p616). Three bugs are fixed, the per-frame work of the pool sync, the spatial refresh and light culling is lighter, and the entries carry the names their own docs told apps to call. Every export and member of the four features is documented. Lines get the nested `CLAUDE.md` and the Hub page every other feature has. No public export is removed or renamed.

**Added**

- On `aekasha/lod`: `refreshLodBounds`, `setLodMaxSelectionsPerFrame` with its getter `getLodMaxSelectionsPerFrame`, and `getLodFadeSeconds` (the docs and `AppConfig.lod.maxSelectionsPerFrame` named them). The kernel's `enableLodDither`, `createLodFadeAttribute` and `LOD_FADE_OPAQUE`, which a `LodTarget` that cross-fades needs (the contract was on the entry, the helpers weren't). The types `LodLevelDef`, `LodResolvedLevel`, `LodChainLevel`, `SimplifiedLevel`, `ImpostorShading` and `OctahedralImpostorLayout`, each named by a public signature.
- On `aekasha/spatial`: `DEFAULT_SPATIAL_DOMAIN`, the type `SpatialUpdatePolicy` and `validateSpatialGridQuery`. `SpatialGrid.queryVisit` and `queryAABBVisit` stop when the visitor returns `true`, and return whether one did (a void visitor visits everything, as before).
- On `aekasha/instancing`: the types `InstancePlacement` (what `spawn` takes) and `InstancedLodPoolLevel`.
- On `aekasha/lines`: `createLineEntity`, `bindLineToEntity`, `getLineForEntity` and `isFatLineBackendAvailable`; the allocation-free writers for a per-frame refill, `writeBoxEdges`, `writeBox3Edges`, `writePolyline`, `writeGeometryEdges` and `writeGeometryWireframe`, with `BOX_EDGE_SEGMENT_COUNT` and `polylineSegmentCount`; the types `LineObject` (what `createLines` returns), `LineWriter` (what `beginWrite()` returns), and the ones `LineProps` names (`LineColorStyle`, `LineDash`, `LineAttachment`, `LineBackendChoice`, `LineBackendKind`, `LineGrowth`, `LineLocalTransform`, `LinePulseEasing`, `LinePulseMode`).
- JSDoc on every export and member of `features/lod` (with `impostors` and `worker`), `features/spatial`, `features/instancing` and `features/lines`, and on their debug modules' exports. `@example`s on the additions an app calls. The r186 traps the four features work around are `@remarks` on the functions that guard them (a chain's shared vertex buffers, the fade copy's `dispose`, cross-quads' tangents, the impostor's instance matrix, the widened index uploads, the impostor bake's shadow and `alphaTest` traps, a line's `TAG_IS_MESH` retag). Adding a `LOD` to an entity that has one is a `@remarks` on `LodData`.

**Changed**

- **Behaviour change:** an instanced mesh pool's bounds grow with its instances. A plain pool's bounds were computed at `spawn` and a LOD pool's at the union of its placements, so an instance moved through its `Transform` could leave them, and three culled the whole `InstancedMesh` while it was on screen. The sync now grows them for each instance it bakes (never shrinking, allocation-free), as does the LOD pool's un-cull path. Pools whose instances don't move are unchanged, and no template scene's snapshot moved.
- **Behaviour change:** a spatial query sees a leave at once. Between a removal and the next rebuild it could miss a live member, the one the removal moved into the freed slot, so light culling could cull a light for a frame (a flicker) after any indexed entity was deleted in `APP_LOGIC`. A join or a move is still seen after the rebuild.
- Less work per frame. The pool sync reads the `TRANSFORM` storage once, sets `needsUpdate` where it writes and makes no `Set` a frame: about 25 % cheaper in `largeWorld` with nothing moving (3,500 instances). The spatial refresh reads the storage once and writes by slot (`SpatialGrid.updatePositionAt` / `updateRadiusAt`). Light culling makes no closure per light, stops at the first visible receiver, updates each light's world matrix once and reads its storages once per frame: about 20 % cheaper in `largeWorld`. LOD selection didn't change (0.12-0.17 µs per entity).
- Docs that said the wrong thing: lines aren't pooled (the readme), `LineObject` named the removed `LineManager`, the spatial grid's header said nothing used it, and comments named files and modules from before p608's move (`Lod/`, `ECS/`, `MeshManager`, `LineManager`).
- Internal (no entry exports them). `LodSystem.ts` is split into `LodSettings.ts`, `LodMeasure.ts` and `LodFades.ts`, and `SpatialIndexSystem.ts` into `SpatialDomains.ts` and `SpatialOracle.ts`; the system registrations kept their order. The octahedral impostor's node builder is split into helpers that build the same graph. One path per name: `Lines.ts`, `InstancedMeshPool.ts`, `LodChains.ts`, `LodSimplify.ts` and `LodChainGLTF.ts` re-export nothing, and their importers name the defining module. `ImpostorSchema.ts`' `ImpostorShading` is `ResolvedImpostorShading` (the entry's `ImpostorShading` is the bake option). Every export of the four features not on an entry is `@internal`, with who uses it.
- Internal, removed: `setSpatialGridCellSize` (`registerSpatialDomain` sets it), `disposeAllLines` and `getLodChains`; `getAllLines` isn't exported.

**Fixed**

- In `TYPED_ARRAY` storage mode, pool instances never moved after spawn: the store's dirty flag, which only `object3DSyncSystem` cleared (for entities with an `OBJECT3D`), stood in for the `Transform`'s version, so the sync skipped every later move. The pool sync and the spatial refresh read the store's arrays by slot in that mode, and the pool clears an instance's flag once baked. `MAP`, the default, wasn't affected.

### App 1.12.4 (Preschooler)

**Changed**

- `lodShowcase`'s layout comment names `LodMeasure.ts`, where the LOD's projection moved.

### Project

**Added**

- Tests, in Node: `SpatialGrid.test.ts` (the removal case and the grid's queries, tiers and capacity), `SpatialIndexSystem.test.ts` (the refresh in both storage modes), `InstancedMeshPool.test.ts` (the bounds for both pools, the swap-remove, `TYPED_ARRAY` moves), `LodSystem.test.ts` (level selection), `LodAuto.test.ts`, `LodChainOptions.test.ts` and `LineWriter.test.ts` (the writer, the builders, the pulse phase's spread).
- `src/_engine/features/lines/CLAUDE.md`, its line in the root `CLAUDE.md`'s map, and the Hub's Lines feature page (group World).
- `docs/issues/pool-instances-not-light-receivers.md` (pool instances in `DEFAULT` never count as light receivers; documented on the pools' `spatialDomain`, not fixed) and `docs/issues/spatial-refresh-and-rebuild-cost.md` (a large `DYNAMIC` domain's per-member cost).
- `docs/plans/p622_engine-6-major.md`: the spatial API's argument order, a pool's `spawn` / `despawn` without their `world`, and the line entity functions' positional parameters, as candidates.

**Changed**

- The Hub: the LOD guide (the pool bounds, the receivers, the new Key APIs) and the spatial index guide (when a leave, a join and a move are seen, a visitor that stops, `DEFAULT_SPATIAL_DOMAIN`, `validateSpatialGridQuery`, the receivers, its known issues). The LOD, impostor, spatial and instancing `CLAUDE.md` files say where the split modules are and what changed. `readme.md`'s Lines line.
- `.schemas/impostor.schema.json`: the schema's five undescribed keys have descriptions.
- `yarn verify:baselines`: `api.json` (the entries' additions, the splits' moves, the internal names added and removed, `selectLevel` for its test), `docs.json` (the four features fully documented) and both bundle baselines. The app's main chunk (`assets/index.js`) is 386,821 B gzip, 767 B more than on `main`.

## 2026-10-19 — review-skybox

### Engine 5.6.0 (Golden Hour)

The sky box feature is reviewed file by file (p615). Two bugs are fixed, `skyBox()` stops when a mounted engine unmounts, the clouds move on the engine's clock instead of the browser's, and every export of the feature and its layers is documented. The preset helper the docs sent code to is on the entry now. The scene runner gives every scene the same probe hash as on `main`. The snapshots of the four scenes with clouds changed once (the first behaviour change under Changed). No public export is removed or renamed.

**Added**

- On `aekasha/skybox`: `resolveSkyBoxPreset` (a code definition's `preset` merged under it, typed; an unknown name throws with the list) and `SKYBOX_PRESET_NAMES`, with the types `SkyBoxPresetDef` and `SkyBoxPresetName`. `registerSkyBox`'s warning and the docs told code to use it, but it wasn't on the entry, so an app couldn't. Also the types `SkyBoxState` (`Readonly<{ id, sceneId, def }>`) and `SkyBoxChangeReason`, for the change listener and the three calls' results (see Changed).
- JSDoc on every export of `features/skybox` and `features/skybox/layers` (149 / 173 and 47 / 79 were documented), on every key of the sky box schema and on the debug tab's exports. `@example`s on `createSkyBox`, `updateSkyBox`, `onSkyBoxChange`, `setTimeOfDay`, `getSunDirection`, `getSkyLightIds`, `resolveSkyBoxPreset` and `SkyBoxDef`. The three r186 traps the sky box works around are `@remarks` on the functions that guard them (the env bake, the static layers, the sky lights, the base layer, the stars).

**Changed**

- **Behaviour change:** the clouds move on the engine's clock (the main loop's elapsed time). They keep drifting while only the app is paused, and stop with the master pause, in an editor view and while a scene loads. They start from the same place on every visit to a scene. They read three's `time` before, the browser's clock, so they drifted through all of those, and the env bake's frozen clouds read the renderer's private node frame time. The sky box's bake schedules (the day-night env bake's rate limit, the nebula bake's 150 ms throttle) read the same clock instead of `performance.now()`. The stars' twinkle stays on three's `time`. The four template scenes with clouds (`exampleLod`, `exampleSkyBox`, `lodShowcase`, `skyShowcase`) render other clouds in the scene runner's snapshots (see Project).
- **Behaviour change:** a mounted engine's `unmount()` stops the sky box (`skyBox()` registers a `FeatureContext.onUnmount`). The updates waiting for an activation and an activation still loading settle with `null`. The sky box is cleared: its env bake and nebula cube are disposed, its lights deleted, and the root scene's background, environment and their intensities reset. The change listeners are told `'clear'` one last time, then dropped. It runs before the renderer is disposed. The registered definitions stay.
- `setActiveSkyBox`, `createSkyBox` and `updateSkyBox` resolve with a `SkyBoxState`, and an `onSkyBoxChange` listener gets one. It's the same object as before, typed by what an app may read (`id`, `sceneId`, `def`): code reading the sky box's internals from it (`uniforms`, the nodes, `time`) stops compiling. The template has none.
- Less work per frame while the day-night cycle plays. The atmosphere's sun makes no object per frame. Sun 0 reuses the atmosphere's extinction instead of computing it again. A sun turning with the sky computes the start time's rotation once per definition (two rotations per sun per frame before). The sky lights read the camera's position once per frame from its world matrix: once per light, they updated the camera's matrices up its parents.
- Docs that said the wrong thing: `getSkyLightIds` is public API (it said "debug and tests"). `LEGACY_SKYBOX_WARNING` named migration notes that no longer exist. Comments named the files before their PascalCase renames.
- Internal (no entry exports them). The day-night API, its env bake schedule, the sky clock and `skyBoxSystem` moved from `SkyBox.ts` to `SkyDayNight.ts`. The debug tab's undo / redo edits and "Apply preset" moved from `_dbg__SkyBoxShared.ts` (850 lines) to `_dbg__SkyBoxEdits.ts`. The nebula draws its offsets from `createSeededRandom` (the same numbers). Every sky box export not on the entry is `@internal`, with who uses it (`ActiveSkyBox`, `registerSkyBox`, `getActiveSkyBox`, `clearSkyBox` among them).
- Internal, removed: `SkyBox.ts`' re-exports of the presets, `SkyBoxDef` and `SKYBOX_MANAGER_ID` (one path per name), the four unread `*_STRUCTURAL_KEYS` of the sun, ground, atmosphere and clouds layers, `getFrameTime`, the nebula's own copy of the seeded random, and the debug tab's unused `currentSceneHasOverrides`.

**Deprecated**

- The legacy `{ type, params }` sky box shape, removed in engine 6.0.0: `LegacySkyBoxProps`, `isLegacySkyBoxProps`, `LEGACY_SKYBOX_WARNING` and `createSkyBox`'s legacy form (now an overload of its own, struck through in the editor). The schema's conversion, the gatherer's warning and the save data's pre-p111 migration go with it. Write a layered definition (`base`, `env` and the layers). Nothing in the template uses the shape.

**Fixed**

- An `updateSkyBox` made while an activation was loading a texture was lost when the activation showed. That was a structural update or a `setActiveSkyBox` meanwhile, or in the debug tab a base file change, then a slider before the file had loaded. Updates made meanwhile now wait for that activation, merged in call order (a drag is one update, its last value wins), and apply to what it showed. One for a sky box no longer active changes nothing, as before.
- In the debug env, a sky box texture that failed to load failed the scene load, and `setActiveSkyBox` and `createSkyBox` rejected. In every env now, it's logged (in the debug env also a toast) and the sky shows a black base (a moon, a plain disc). Production shows what it did, without holding an unregistered placeholder texture. A cube texture's failed load wasn't checked for at all.
- A sky colour written as `{ r, g, b }` was read as linear, so it rendered unlike the same colour written `'#rrggbb'`. Both are sRGB now, as in the kernel's colours, and the debug tab's pickers show the object form's own hex. No template sky box writes the object form.

### Project

**Added**

- Tests: `features/skybox/SkyBox.test.ts` drives the sky box in Node with a plain root scene and texture loads the test settles. It covers the update queue, a failed texture, the stop, the sky clock and which updates rebuild the sky. Also `Presets.test.ts` (each template, the merge rules), `SkyComposite.test.ts` (which changes rebuild the composite), `SkyColor.test.ts` (both colour forms equal), and the cached sky rotation in `SkyTime.test.ts`.
- `docs/plans/p622_engine-6-major.md`: the sky box's 6.0.0 removals, and its positional parameters (`setActiveSkyBox`, `getSunDirection` and the like) as candidates for options objects.

**Changed**

- The Hub: the sky box guide (the stop, presets in code, the clouds' clock, `SkyBoxState`, overlapping calls, failed textures; `bakeEnvironment` bakes on the next frame, not now), the sky box example's walkthrough (the clouds' clock), the embed walkthrough (what `unmount()` stops) and the ECS guide (`ctx.onUnmount`).
- `src/_engine/features/skybox/CLAUDE.md`: the feature described once with its stop, the public API, the presets, the update queue, failed textures, the sky clock and the colour reading. The root `CLAUDE.md`'s map line and `onUnmount` sentence name the sky box's stop. `docs/plans/CLAUDE.md`'s "Epic" line covers epics made of plans.
- `lodshowcase-sky-snapshot-drift.md` is fixed (the clouds and the bake schedules off the wall clock). `remount-after-unmount.md` says the sky box stops.
- `yarn verify:baselines`: `api.json` (the day-night functions in `SkyDayNight.ts`, the entry's additions, the internal names added and removed) and both bundle baselines. `docs.json` (every sky box folder fully documented) was recorded with the phases.
- `sbp.config.ts`: the app's sky box group budget raised from 28 to 30 KiB. The group measures 26.4 → 28.4 kB, mostly its new JSDoc, since a group counts its comments. Its code is about 1.1 kB larger: the sky clock, the update queue, the stop, and `SkyDayNight.ts` as a module of its own. The app's main chunk (`assets/index.js`) is 386,054 B gzip, 1,491 B more than on `main`.
- The scene runner's baselines are local: after this merge, `yarn verify:scenes --update --only exampleLod,exampleSkyBox,lodShowcase,skyShowcase` on `main` records the clouds' snapshots.
- `devTools/refactor/`'s layout report, move map and entry exports regenerated.

## 2026-10-18 — review-physics

### Engine 5.5.0 (Golden Hour)

The physics feature is reviewed file by file (p614), along with ray casting and the collider derivation of imported models. The bugs found are fixed, and every export and member is documented. The three largest files of the engine are split into modules of under ~800 lines each. A transport interface now sits in front of the physics worker's messages, and `physics()` stops when a mounted engine unmounts. The scene runner gives every scene the same probe hash and snapshot as on `main`, in all three physics targets and in prod test mode. The exception is the three scenes with `friction: 0` colliders (the first behaviour change under Changed). No public export is removed or renamed.

**Added**

- `FeatureContext.onUnmount(fn)`: a feature's stop, run by `mountAekasha`'s `unmount()` (and its teardown after a failed boot) right after the loop stops, in reverse install order. It's synchronous, and a hook that throws is logged while the others still run. A full-page app (`InitEngine`) never unmounts, so it never runs them. Physics registers one (see Changed).
- On `aekasha`: the type `RayDebugOpts`. On `aekasha/physics`: the type `PhysicsTierPolicyCadence`. On `aekasha/character`: the types `KindSpec` and `PlayerBrainCommonActions`. A public signature names each of them.
- JSDoc on every export and member of `features/physics` (its types, the worker protocol, the backend, the worker, the transport and the proxies), of `kernel/render/Raycast.ts` and of the character types that name physics. `@example`s on `createPhysicsEntity`, `getPhysicsEntityByAppId`, `deriveColliderFromGeometry`, `setPhysicsTierPolicy`, `setPhysicsTierPolicyMember`, `requestPhysicsTier` and `getPhysicsTier`. The four body, collider, joint and world APIs each say which `*Sync` twins answer on `WORKER_THREAD` from the proxy's copy, and which throw.
- The physics transport (`features/physics/transport/`, internal): every message between the main thread and the physics worker goes through one interface, in both directions. Its contract: plain data, delivered in order, one message handled to the end before the next. It's the seam for networked physics (p511).

**Changed**

- **Behaviour change:** a collider's `friction: 0` applies. The backend skipped a friction of 0, so such a collider got Rapier's default of 0.5. In the template, eleven colliders in `scene01`, `scene01V2` and `thirdPersonGymScene` ask for 0, so those scenes' probe hashes changed, and so did the gym's character path hash. The gym's players pass through the same locomotion states and end elsewhere on the floor. The moving platforms and carousels were played by hand in both worker targets, and the scenes keep their `friction: 0`.
- **Behaviour change:** a mounted engine's `unmount()` stops physics. `MAIN_THREAD` deletes the world. `WORKER_THREAD` terminates the worker and rejects every pending request. Both release the stepping hold and the step gates, and remove the visibility listener. After the stop no world is created, so a scene load still running at unmount makes none. It used to leave the worker, its world and the listener running.
- **Behaviour change:** `getPhysicsEntityByAppId` returns `undefined` for an entity that isn't a physics entity. It returned any entity's id, like `getEntityIdByAppId`. An entity counts as a physics entity as soon as `createPhysicsEntity` is called, before its body exists.
- Deleting with no world is a quiet no-op for every delete. Eight of them threw: `deleteRigidBodySync`, `deleteRigidBodies(Sync)`, `deleteCollider(Sync)`, `deleteCollidersSync` and `deleteJoint(Sync)`. A `*Sync` delete still throws on `WORKER_THREAD` (a misuse, not a stale id), now before it forgets the id. The world proxy's `removeRigidBody`, `removeCollider` and `removeJoint` log a rejected delete instead of leaving an unhandled rejection.
- `createRigidBodies([])` and `createColliders([])` resolve `[]` on `WORKER_THREAD` too (they threw). On `WORKER_THREAD`, a rigid body's `isEnabledSync()` answers from the proxy's copy (it threw). `isBeingDeleted` (bodies, colliders, joints) is set by every delete and by a world delete, as `MutualGravity` expects; it was never set.
- `AppConfig.physics.physicsEngine` is typed `'RAPIER'`. It accepted any string.
- Less work per frame. In `MESSAGE_BATCH` mode a transforms push carries only the used body slots: 736 B in the gym instead of 106 kB, and its copy takes a seventh of the time. The worker's write-back walks the slots, not every body. A `WORKER_THREAD` frame whose systems issue no physics command allocates no capture arrays. The tier policy's pass allocates nothing on `MAIN_THREAD` (3 KiB per frame less in `physicsTiers`), and on `WORKER_THREAD` nothing beyond its request. The world proxy's ray queries reuse one Rapier `Ray`, and the interpolation reads its storages once per frame.
- The ray caster and the ray stats are made on first use. The banner embed's main chunk (`assets/banner.embed.js`) is 292,882 B gzip, 414 B less than on `main`. The app's main chunk (`assets/index.js`) is 4.7 kB smaller rendered and 593 B larger gzip (384,563 B): the split's shared state is read through property names the minifier can't shorten.
- Docs that said the wrong thing: `JointAxesMask` names the axes a `GENERIC` joint locks (it said the free ones). `QueryFilterFlags`' `EXCLUDE_KINEMATIC` and `EXCLUDE_DYNAMIC` were swapped. `ColliderParams.density` said "Mass", and its `translation` / `rotation` are relative to the parent body. `ColliderParams.orientation` comes from an imported node's `spineAxis`. A contact force callback gets a copy, so keeping it is fine.
- Internal (no entry exports them). `PhysicsAPI.ts` is split into the facade's modules (`PhysicsState.ts`, `PhysicsRegistry.ts`, `PhysicsMessaging.ts`, `PhysicsStepping.ts`, `PhysicsBodies.ts`, `PhysicsColliders.ts`, `PhysicsJoints.ts`, `PhysicsWorld.ts`, the two stats modules) and `proxies/`. `PhysicsAPITypes.ts` is split into `types/` and `protocol/`, and `EngineRapier.ts` into `backends/rapier/`'s modules and `proxies/`. Each create and delete has one branch per worker target instead of four copies. The render interpolation is in `PhysicsInterpolation.ts`. `kernel/mesh/MeshUserData.ts` is `features/physics/import/ColliderBounds.ts`, a pure function. `deriveColliderDimensionsFromMesh` is in `features/physics/ColliderDimensions.ts`.
- Internal, removed: `RayCastOpts`' six deprecated fields (`helperId`, `helperColor`, `startLength`, `endLength`, `perIntersectFn`, `optionalTargetArr`; nothing passed them) and `resolveDebugOpts`. Also removed: `PhysicsUtils.ts`' `getColliderShapeName`, `getPhysicsEngineKey`, `setPhysicsPauseTime` and `getEngineAPI`; `setMeshCreatePropsToUserData`; `DEFAULT_TIER_POLICY_CADENCE` and `DEFAULT_TIER_POLICY_INTERVAL`; and the export of `disposePhysicsEntity` and `ThreeVector3`. The worker protocol's `RIGID_TRANSLATION`, `RIGID_ROTATION`, `RIGID_LINVEL` and `RIGID_ANGVEL` are removed (nothing sent them), and no other message number moved. Now `@internal`: every physics export not on `aekasha/physics` (`getPhysGameTime` among them, still deprecated), the tier policy's debug getters and setters, every `Raycast.ts` export, and `getBodyKind`.

**Fixed**

- A physics worker request whose call threw in the worker never settled. The facade only logged the worker's `ERROR`, and the rigid body, collider and joint calls threw past the worker's `catch`. So a `createPhysicsEntity` with a bad collider (a `TRIMESH` without indices, a shape the backend refuses) hung its scene load. It now rejects with `Error('Physics worker: …')`, and the scene load resolves `false`.
- A body created with its colliders wasn't all or nothing in either target. A collider that threw left the body in the world (and its transform slot taken), owned by nothing. Now the body and the colliders made before it are deleted. `createColliders` is all or nothing too.
- An entity deleted while its `WORKER_THREAD` create was in flight (a scene exit) got its components and body registered again. The create now deletes what it made and resolves with the dead id.
- `createRigidBodies` with a `THREE.Quaternion` rotation, and a `FIXED` joint's `frame1` / `frame2`, reached the worker without `x` / `y` / `z` / `w`.
- Collider 0 (the page's first collider) got no contact or intersection pairs on `WORKER_THREAD`, and was nobody's pair.
- `createCollider` wrote `parentId` into the caller's params object, so on `MAIN_THREAD` a params object reused for a second collider carried the first's parent.
- Three backend warnings about a body, collider or joint Rapier no longer has were logged only in production builds. They now log only in the debug env.
- Imported `CAPSULE`, `CONE` and `CYLINDER` colliders got the default `halfHeight`, and a cone or cylinder no radius from its mesh. A capsule's `halfHeight` is now its straight part's, and a cone's or cylinder's half its length.
- An imported node's `spineAxis` (`x` / `z`) was ignored, so the shape stayed Y-up. Separately, a collider's `orientation` was replaced by its `rotation` instead of composed with it, so a rotated compound member lost its spine.
- An imported `HEIGHTFIELD` whose vertex count isn't a grid is skipped. It logged "importing failed" and then made a collider without heights, which threw. With only `nrows` or only `ncols` given, the other count was read wrong for an oblong grid.
- On `WORKER_THREAD`, a body's `bodyTypeSync()` was stale after a `REMOVED` tier returned it to the world as `STATIC`.
- On `WORKER_THREAD` with `physics.enabled: false`, `getPhysicsWorld()` returned a worker proxy with no world behind it.

### Toolkit 2.1.2 (Half Moon)

**Changed**

- The comments of `MutualGravity`, `Terrain` and `ScatterOnSurface` name `createPhysicsEntity` (they named `PhysicsManager` or a `PhysicsAPI.ts` still to come). No behaviour change.

### App 1.12.3 (Preschooler)

**Changed**

- Comments only. `physicsTest`'s `GENERIC` joint demo says what its `axesMask` does: it names the axes the joint locks, in the joint's frame. `largeWorld`'s comments name `createPhysicsEntity`. No behaviour change: the scenes with `friction: 0` colliders keep them (see Engine).

### Project

**Added**

- Tests: `PhysicsWorkerRequests.test.ts` runs the real worker module and Rapier in Node behind a fake `Worker`, covering the worker request errors, the stop, plain rotations, collider 0, all-or-nothing creates and the in-flight delete. `PhysicsFacade.test.ts` covers `MAIN_THREAD`: deletes, the stop, `getPhysicsEntityByAppId`, `isBeingDeleted` and the tiers' reattach. `backends/rapier/EngineRapier.test.ts` covers friction 0, the params left alone, the rotation composition, the ray reuse, and every mirrored enum pinned to Rapier's. The other new tests are `PhysicsTransformBuffer.test.ts`, `transport/PhysicsTransport.test.ts`, `import/MeshColliderGeometry.test.ts` (the derivation per shape, the heightfield grids), `kernel/render/Raycast.test.ts`, and the unmount hooks in `Features.test.ts` and `Mount.test.ts`.
- `src/_engine/features/physics/CLAUDE.md`: the physics detail (the layout, the worker targets, the deterministic loads, the tiers, imported physics), moved from the root `CLAUDE.md`, which keeps the rules for simulation code.
- `docs/plans/p622_engine-6-major.md`: every removal the engine's `@deprecated` tags promise for 6.0.0, plus this review's candidates (`physicsTiers()`, `createPhysicsEntity`'s options object).
- Issue files: `ecs-components-on-deleted-entities.md`, `import-physics-second-body-without-index.md`, `physics-ccd-substeps-setting.md`, `physics-unused-rapier-enums.md`, `three-ray-casting-not-public.md` and `three-vector3-store-allocates-in-app.md`.

**Changed**

- The Hub: the physics guide (the stop, the transport, the `*Sync` twins, what a failed create leaves, a new "From imported models" section), the ECS guide (`ctx.onUnmount`), the embed walkthrough (what `unmount()` stops) and the smallest-build guide (`yarn sbp --why physics`).
- The root `CLAUDE.md` (Physics, `onUnmount`, the map line), `docs/techniques/hub-authoring.md`'s `api:` examples, and the readme's physics, threading, embedding and ray casting lines.
- `yarn verify:baselines`: `api.json`, `docs.json` (every physics folder fully documented) and both bundle baselines.
- The scene runner's baselines are local: after this merge, `yarn verify:scenes --update --only scene01,scene01V2,thirdPersonGymScene` on `main` records the friction fix's hashes and snapshots.
- `sbp.config.ts`: the app's physics group budget raised from 36 to 44 KiB. The split took the group from 12 to 30 modules, and a group sums its modules' gzip, so it measures 34.7 → 42.6 kB while its code is 1.4 kB smaller rendered.
- `devTools/refactor/`'s layout report, move map and entry exports regenerated.
- p102, p250, p306, p428, p500, p511 and p619 name the files the physics code is in now. `lodshowcase-sky-snapshot-drift.md` lists the five scenes it shows in, and `remount-after-unmount.md` says physics stops.

## 2026-10-16 — review-rendering-scene-assets

### Engine 5.4.0 (Golden Hour)

The kernel's rendering, scenes, cameras, lights, meshes and assets, the assets worker, the glTF import path, PostFX and the viewports are reviewed file by file (p613): the bugs found are fixed, every export is documented, dead code is removed and two more parts of the engine leave the first download. The scene runner gives every scene the same probe hash and snapshot as on `main`, in all three physics targets and in prod test mode. One behaviour change is on purpose, under Changed. No public export is removed or renamed.

**Added**

- `loadScene` resolves `true` once the scene is current and `false` when the load failed or was replaced (it resolved `void`). It never rejects. The mount handle's `loadScene` returns the same, and `false` after `unmount()` and on a fallback handle.
- `registerOnSceneEnter`, `registerOnSceneExit`, `registerOnAllSceneEnters` and `registerOnAllSceneExits` return a remover, which removes the listener only while it's still the one under its key. Each key still holds one listener: registering again replaces it (a scene file registers on every visit).
- `registerOnAllSceneEnters`: the correct name of `registerOnAllSceneEnterings` (deprecated below).
- On `aekasha`: `decGeometryRef` (the pair of `incGeometryRef`), and the types `TextureArrayInfo` (`getTextureArrayInfo`'s result) and `UpdateLoaderStatusFn` (`SceneLoader` names it).
- On `aekasha/viewports`: `setViewportInteractive`, and the types `ViewportAnchor` and `ViewportRect`. On `aekasha/postfx`: the types `PostFxPassContext`, `PostFxPassApi`, `PostFxLiveParams` and `PostFxPassProps`. On `aekasha/schemas`: the type `PostFxParamMeta`. Each is named by a public signature.
- JSDoc on every export of `kernel/render`, `kernel/scene`, `kernel/camera`, `kernel/light`, `kernel/mesh`, `kernel/assets` (its `import/` and `worker/` too), `features/postfx` and `features/viewports`, with `@example`s on the entry functions (the deprecated loaders aside).

**Changed**

- **Behaviour change:** one scene load runs at a time. A `loadScene` call during a load used to start at once, so both loads ran every step interleaved (both ran the exit hooks, both created cameras and loaded assets, and the later one became current while the earlier one's hooks still ran). Now it waits for the running load, and a later call replaces the waiting one, which resolves `false` without loading. The waiting load starts as soon as the running one settles. Never await `loadScene` from scene code or a scene hook: the call would wait for the load it runs in.
- A failed load keeps the page working: the inputs, the canvas's pointer events, the debugger and the draggable windows are back as before the load, and the scene that was current stays current (torn down if the failure came after the teardown). An unknown scene, scene file or loader now resolves `false` before anything changes; it used to reject and leave the loading state set. A mount whose first scene fails shows its `fallbackImage` instead of a blank canvas.
- The glTF import path (`kernel/assets/import/`) loads with an `import()` the first time a scene's data names an imported asset, or app code calls `importAssetAsync`, instead of being in every first download. A scene file's own imports are still released with its scene.
- The draggable windows (`ui/DraggableWindow.ts`) are no longer in every production build: they add their scene hooks and the restore of their saved states on their first use, the restore as a step after `start` in every build. Their scene-change handling runs at the start of a load (before the exit hooks, so a window goes before the entities it shows) and once the scene has entered.
- The production build's first download is smaller: the app's main chunk (`assets/index.js`) is 383,970 B gzip, 11.1 kB less than on `main`, and its CSS 1.6 kB (was 2.7); the banner embed's main chunk is 293,296 B (12.1 kB less) and its CSS 0.9 kB (was 2.0). The new `ImportRegistry.js` chunk (4.6 kB gzip in the app) loads with the first scene that imports a model.
- `isWebGPURenderer()` and `RendererOptions.currentApi` come from the backend three picked once `createRenderer` has resolved (before, they said WebGPU wherever `navigator.gpu` exists, also when three fell back to WebGL 2 for lack of an adapter). `setRendererOptions` isn't `async`. The shadow map type defaults to PCF (three's own) and is always applied, so the Renderer debug tab's saved type applies in every app.
- `getGeometry(id)` returns `undefined` for an unregistered id (it threw a `TypeError`), so `createMeshEntity`'s own error message shows and a scene's unknown geometry id is skipped.
- Wider types, no caller breaks: `MeshProps.mat` takes a registered material's id (`createMeshEntity` already did), `MeshProps.quaternion` a plain `{ x, y, z, w }`, `ViewportProps.camera`'s resolver may return `undefined` (so `camera: getActiveCamera` works), and `LightProps.shadowPreset` the string `'LOW' | 'MEDIUM' | 'HIGH' | 'ULTRA'` (it was typed with a string enum on no entry, which no literal fits). `Materials` is `THREE.Material` (it listed every material class).
- A light's `color` / `groundColor` and the scene's `backgroundColor` take a `{ r, g, b }` colour (0-255, sRGB, as the asset JSON allows); it rendered white.
- The scene JSON's `backgroundTexture` takes a texture id only. An inline texture object passed validation and reached the scene's background as plain JSON; no scene used it.
- A missing texture input of a TSL material warns and samples one white texel (it sampled three's empty texture).
- A material's last release, and a scene's asset release, keep the textures the scene's background and environment use and those a `retainedTextures` hook names: a texture shared with them was disposed while showing. A light's cookie texture isn't covered.
- The looper indexes don't restart at 0 when a scene's loopers are cleared on its exit, so an index kept from an earlier visit can't delete a looper of the next one, and an index out of range does nothing.
- `loadTexture` and `loadTextures` moved to `kernel/assets/TextureSync.ts` (the same names on `aekasha`).
- Internal (no entry exports them): dead code removed: `Disposal.ts`, `deleteScene`, the scene resizers, `getAllScenes`, `setSceneOpts`, `getCurrentSceneOpts`, the `getScene*Loopers` getters, `getCurrentCamera` / `getCurrentCameraId` (use `getActiveCamera`), `syncCameraHelpersFromLS`, the camera's debug LS types, `getLightTargetTransform`, `setLightTargetPosition`, `aimLightAtEntity`, `setLightShadowEnabled`, the `ShadowQuality` enum, `slerp`, `GRAVITY_DOWN_NORMAL`, `isJPG`, `isPNG`, `freeGeometryGPUMemory`, `getAllGeometries`, the three `set*Persistence`, `incTextureRef` / `decTextureRef`, `updateAllMaterials`, `getMaterials`, `getAllMaterials`, `getTextures`, `togglePostFx`, `togglePostFxPass`, `invalidatePostFxPipeline`, `getCurrentSceneLoaderId`, `setCurrentSceneLoader`. `RENDERER_SHADOW_OPTIONS` moved into the renderer's debug module, `DEBUG_HELPER_USER_DATA_KEY` into `kernel/render/Object3DHelpers.ts` (with `isDebugHelperObject`), and what a load builds from the scene's data into `kernel/scene/SceneDataLoader.ts`. One FNV-1a hash (`utils/Hash.ts`) replaces four copies, with the same values, so the random streams draw the same numbers.

**Fixed**

- A scene revisit reused textures the previous visit's release had disposed: the load wrote the texture objects into the cached scene data's material params.
- `smoothDampVec3` changed the caller's `target` whenever `maxSpeed` clamped.
- A camera's `zoom` applied only from the next resize.
- A camera created in another world could become the active camera, or clear it when deleted; `setCurrentCamera` with an id that isn't a camera threw.
- `removeFromGroupEntity`'s `deleteMeshes` disposed the child's shared geometry; `disposeGroup` and `removeFromGroupEntity` looked a child's entity up in the default world, not the group's; every scene exit deleted persistent groups too.
- `setCurrentScene` ignored `backgroundColor: 0`.
- `loadTexture` without an id registered its texture twice (a release disposed it twice); the synchronous loaders' load errors threw where nobody could catch them (they log now); `loadTextures` didn't register its `EMPTY_TEXTURE` stand-ins and, with `THROW_ERROR`, never counted a failed file.
- `prewarmGeometry` leaked a material; it and `preWarmMesh` made a camera per call and left a failed compile as an unhandled rejection.
- `buildTextureArray` kept the members that had loaded when another failed; `setTextureArrayLayer` wrote into an array deleted while its member loaded.
- A failed chunk load of the KTX2 loader or the meshopt decoder broke KTX2 or meshopt for the rest of the page; the next call now loads again.
- A throw in a viewport's `onBeforeRender` or render left the renderer's target, viewport, tone mapping and colour space changed; a viewport syncing a camera entity's aspect rendered stretched after the canvas was resized; the viewports' `<body>` observer outlived an unmounted engine.

**Deprecated** (removed in engine 6.0.0)

- `registerOnAllSceneEnterings`: use `registerOnAllSceneEnters`.
- `loadTexture` and `loadTextures`: use `loadTextureAsync`, which loads the asset pipeline's output (KTX2 too) in the assets worker; await several with `Promise.all`.
- `SceneHooks.sceneDeleted`: never called, nothing replaces it.
- `LoadSceneProps.updateLoaderStatusFn`: never read; give the loader its own in `createSceneLoader`.
- `removeFromGroupEntity`'s `deleteGeometries`, `deleteMaterials` and `deleteTextures`: never read; `deleteMeshes` releases a mesh entity's geometry, materials and their textures.

### App 1.12.2 (Preschooler)

**Changed**

- `scene01` and `scene01V2` load their textures with `loadTextureAsync` instead of the deprecated `loadTexture(s)`; `scene01`'s batch example awaits them. The character visual of the gym and the top-down scene is `createCharacterVisualAsync`, awaiting its texture.
- The Hub tab of the examples uses `registerOnAllSceneEnters`.

### Project

**Added**

- Tests for the scene loader (the queue, a failed load's cleanup, the cached params over a revisit, the lazy import registry), the scene loopers and listeners, groups, cameras, lights, meshes, geometries, materials, the scene asset release, the synchronous texture loaders, texture arrays, the decoder imports, the viewports, `smoothDampVec3`, `toThreeColor`, the boot's after-start hooks, the draggable windows' lazy hooks and the hash. `schemas/RuntimeTypes.test.ts` checks that each asset JSON's type fits its runtime props type (`tsc`).
- Issue files: `failed-scene-load-keeps-its-assets.md`, `postfx-rebuilds-on-camera-change.md` and `three-animation-classes-in-builds-without-models.md` (what's left of the import path in a build without models).

**Changed**

- The Hub: the rendering, scenes and assets, viewports and smallest-build pages, and the embed walkthrough.
- The root `CLAUDE.md` (Bootstrap flow, the data pipeline's scene loads, Viewports, Snapshots, Engine features' `retainedTextures`), the sky box's `CLAUDE.md` and the readme's scene system line.
- `.schemas/scene.schema.json` regenerated (`backgroundTexture`).
- `yarn verify:baselines`: `api.json`, `docs.json` (the scope fully documented) and both bundle baselines.
- `sbp.config.ts`: six budgets lowered to their new sizes, each with its reason: in both profiles `_engine/kernel/assets` (app 27 → 20 KiB, banner 25 → 16: the import path loads on demand), `_engine/ui` (15 → 7 KiB: the draggable windows load only where used) and the CSS chunk (`index.css` 4 → 3 KiB, `banner.css` 3 → 2: the windows' styles).
- `devTools/refactor/`'s layout report, move map and entry exports regenerated. The layout report's "ui → kernel" lists the draggable windows' imports of the scene hooks and the boot's after-start hooks.
- The scene loopers issue file's "Also seen" (the scene resizers) is closed: they're removed.
- p614, p615, p618 and p619 have this review's findings in their Inputs.

## 2026-10-15 — review-ecs-loop-config-init

### Engine 5.3.0 (Golden Hour)

The kernel's ECS, main loop, config, init and views are reviewed file by file (p612): the bugs found are fixed, every export and member is documented, and the main camera lookup is cached. No public export is removed or renamed. The scene runner gives every scene the same probe hash, snapshot and system order as on `main`, in all three physics targets. Two behaviour changes are on purpose, both under Changed.

**Added**

- `ECSWorld.getEntityIdByAppId(appId)`: the world keeps a map of app ids, so `getEntityIdByAppId` is one lookup instead of a scan of every `APP_ID`. The first entity created with an id keeps it until it's deleted or its `APP_ID` removed or replaced, then the next live entity with that id takes over. A second entity given a fixed id (`isFixed`) logs a warning in the debug env. Changing `APP_ID.id` in place isn't supported: add a new `APP_ID`.
- JSDoc on every export of `kernel/ecs`, `kernel/loop`, `kernel/config` and `kernel/init`, and on every member of `ECSWorld`, `Transform`, `TypedArrayTransformStore`, `IComponentStorage` and `AppConfig` (each `physics` key included), with `@example`s on `ECSWorld`, `getEntitiesWith`, `getEntityIdByAppId`, `setTransform` and `AppConfig`.

**Changed**

- **Behaviour change:** `physics.workerTarget` defaults to `'WORKER_THREAD'`, as `AppConfig` always documented. An app that passed a `physics` section without `workerTarget` ran on `MAIN_THREAD`; it now runs on a worker. Set `workerTarget: 'MAIN_THREAD'` to keep the old behaviour. The template passes it, so no scene changes.
- `loadConfig` keeps no engine defaults: a key the app leaves out keeps the default of the module that reads it (physics in `PhysicsAPI.ts`, assets in `AssetsAPI.ts`, LOD in `LodSystem.ts`). The debug-only defaults (debug camera, drawer tabs, undo / redo, dev files) left the production bundle. The env var and debug overrides go into copies of `physics`, `assets` and `ecs`, no longer into the app's own config objects. One edge changes with it: physics turned on by `VITE_PHYS_ENABLED` alone, with no `physics` section, gets gravity −9.81 (the physics default) instead of 0.
- **Behaviour change:** with a max FPS cap (`VITE_MAX_FPS`, or the Loop controls tab's), a frame that isn't drawn still runs every stage up to `APP_RENDER_SYNC`; only the render, `LATE_MAIN` and the late scene loopers are skipped. A production build used to stop such a frame right after physics, so the app stages lost its time and the `TRANSFORM` sync lagged. A development build without `?isDebug` now honours the cap too.
- The loop is one frame function in every build (it was three variants), and isn't `async`: no promise per frame. `getAllECSWorlds()` returns the world list itself, read-only, instead of a new array each call (four per frame and one per physics sub-step).
- Fixed: a `toggleMainPlay(true)` in the first 100 ms after the start queued a second frame chain, so every frame ran twice from then on. Every frame request now goes through one guard.
- Fixed: `ECSWorld.clearWorld()` cleared the storages without running any hook (leaking Object3Ds, bodies and lines), restarted the ids at 0 and brought stale ids back to life. It now deletes each entity through `deleteEntity`.
- Fixed: `getEntitiesWith(type)` threw for a type no entity had been given yet; it now returns nothing.
- Fixed: `removeComponent` ran the remove hooks for an entity that didn't have the component. It now returns first, and a hook that removes the same component from the same entity again while it runs is ignored, so two entities whose `TARGET_LINK`s point at each other no longer recurse until the stack overflows when disabled, enabled or made persistent.
- `getMainCamera()` and `getMainAppCameraId()` read a cached entity id instead of querying `TAG_IS_MAIN_CAMERA` (p200's cache). Frustum culling, light culling, LOD and the player brains call it every frame.
- Frustum culling of point and spot lights updates each light's world matrix once per frame instead of twice; the lifetime and look-at systems return at once when no entity has their component; `addComponent` runs its hooks without a closure per add.
- The boot: the cameras' and lights' hooks install in `installKernel`, and the debug steps are three functions, each called behind its flags. When `start` resolves with nothing in the root scene and no scene load running, development and test builds log a warning (the loop starts when the first scene is set).
- The features' `onDebug` / `onDebugAfterStart` calls sit behind `IS_DEBUG_ENV`, so their closures leave a production build; physics' wireframe sync no longer registers a scene-enter listener there.
- The production build's main chunk (`assets/index.js`) is 395,092 B gzip, 501 B smaller than on `main`; the banner embed's is 246 B smaller (305,348 B).
- Internal (no entry exports them, and the lint has made deep imports an error since 5.0.0): the env flag functions and duplicates (`isDebugEnvironment`, `isProdTestMode`, `isProductionEnvironment`, `isCurrentEnvironment`, `isNotCurrentEnvironment`, `IS_PROD_TEST_ENV`, `CUR_ENV`, `APP_CONFIG`, which always held the defaults) are removed: read `IS_DEBUG_ENV`, `IS_PROD_TEST_MODE`, `IS_PROD_ENV` and `getCurrentEnvironment()`. The loop's `add*Fn` / `delete*Fn` listener sets are `onVisibilityChange`, `onBeforeUnload` and `onWindowBlur`, each returning its remover; `mainLoop` isn't exported; `initWorker` takes an options object; `registerECSModule` is `registerECSDebugGUI`; `registerCameraManager` and `registerLightManager` are `installCameras` / `registerCameraDebugGUI` and `installLights` / `registerLightDebugGUI`.

**Deprecated** (removed in engine 6.0.0)

- `CoreComponentType`: use `ComponentType`, the same object.

### Toolkit 2.1.1 (Half Moon)

**Changed**

- `FollowTool`, `HoverEffect` and `SunShadowFit` use `ComponentType` instead of the deprecated `CoreComponentType`. No behaviour change.

### App 1.12.1 (Preschooler)

**Changed**

- The asset compare scene uses `ComponentType` instead of the deprecated `CoreComponentType`.

### Project

**Added**

- A lint rule for the kernel's imports of features (`KERNEL_FEATURE_IMPORT` in `eslint.config.js`): only `import type`, for the data the kernel holds or carries for a feature. The rule is in the coding standards (Layering) and the root `CLAUDE.md`.
- `yarn verify:baselines` fails on a feature's `.onDebug(` / `.onDebugAfterStart(` call left in a production build (the app's or an embed's).
- Tests: the ECS world (`clearWorld`, unknown types, removals, the app id map), the link hooks, the main camera cache, the loop's frame cap, elapsed clock and single frame chain, the config without defaults, and `ENGINE_FEATURE_FACTORIES` against the features' entries (`FeatureFactories.test.ts`).
- An issue file for mounting again after `unmount()` (`docs/issues/remount-after-unmount.md`): won't fix until an app needs it, with what a reset would take.

**Changed**

- The Hub's API pages show a `{@link module!Name}` link as `Name`, not as the module path.
- The Hub: the ECS page (the app id lookup, the frame cap, the `onDebug` rule), the quick start (config defaults, the one public env flag) and the coding standards.
- The root `CLAUDE.md` (ECS core, the loop, Bootstrap flow, Engine features), `kernel/input/CLAUDE.md`, `devTools/verify/CLAUDE.md`, `devTools/hub/CLAUDE.md` (the search index is over its 1 MB warning on `main` too) and the readme's config sentence.
- `devTools/refactor/`'s layout report, move map and entry exports regenerated.
- `yarn verify:baselines`: `api.json` with the internal renames above, `docs.json` with the kernel's folders fully documented, and both bundle baselines. The last update moved no file's size, only gzip sizes by a few bytes (chunks name each other's new hashes) and the `#2` keys of two same-named chunk pairs (`EngineRapier.js`, `three.module.js`), which follow the hashed names' order.
- `sbp.config.ts`: the `_engine/kernel/ecs` group's budget is 17 KiB (was 15) in both profiles. A group is measured before minification, so its comments count: the new JSDoc grew it from 14.1 to 16.1 KiB in the app, while its minified code grew about 0.4 KiB.

## 2026-10-14 — sbp-tooling-profiles-and-marketing

### Engine 5.2.0 (Golden Hour)

The engine can be mounted into an element of a page it doesn't own (p611): a site's hero, a banner, a background behind the page's content. `InitEngine` stays the full-page boot: every new seam defaults to how it worked before, so the template app boots as before, and the scene runner gives every scene the same hash and snapshot as on `main`.

**Added**

- `mountAekasha({ target, config, data, features, … })` (on `aekasha`) boots the engine into its own container inside `target` (an element or a selector) and changes nothing else on the page. It resolves with a handle: `loadScene`, `pause`, `resume`, `isPaused`, `unmount`, `container` and `isFallback`. The options:
  - `width` and `height`: any CSS length, set on the container. The canvas and the cameras follow the container's box (a `ResizeObserver`), so `%`, `rem`, `vh` and `calc()` all work.
  - `layout`: `INLINE` (in the target's flow) or `BACKGROUND` (fixed behind the page's content, without pointer events).
  - `sceneId`: the first scene, by default the first one in `data`. The mount has its own scene loader, without UI.
  - `input`: `NONE` (no listeners at all, the default) or `CANVAS` (pointer and touch on the canvas; keys and gamepads while it has focus). The page's own input is never taken.
  - `pauseWhenHidden` (default true): paused while the container is out of the viewport.
  - `reducedMotion`: `RESPECT` (the default) renders the scene once and pauses until `resume()`; `IGNORE` runs either way.
  - `fallbackImage`: shown until the first frame, and instead of the scene when neither WebGPU nor WebGL2 is available or the boot fails. The handle's `isFallback` is then true and its methods do nothing.
  - `assetBaseUrl`: the folder the app's files (`aek-assets/`, `basis/`, `draco/`) load from, in place of the page's. An embed served from its own folder passes its module's URL.
  - `canvas` and `renderer`: the canvas's attributes and `createRenderer`'s options (`alpha: true` lets the page show through).
- Limits: one engine per page load. A second mount throws, also after `unmount()`, since the registrations are static (p612 owns that). `unmount()` stops the loop, removes the listeners, the observers and the container, and disposes the renderer, but doesn't stop a physics worker (p614).
- `getCanvasSize()` (on `aekasha`): the canvas's size, the window's for the full-page boot and the container's for a mount. The renderer's resize and the cameras read it.
- `createRenderer({ parent, canvas: { id, className, style } })`: the element the canvas goes into (default `#mainCanvas`) and the canvas's id, classes and inline styles. New types `CreateRendererOptions` and `RendererCanvasOptions`. Neither is saved with the renderer's debug options.

**Changed**

- The page styles (normalize, the rules on `html`, `body`, `*`, `#mainCanvas` and `#guiContainer`) moved into `ui/styles/page.scss`, which only `InitEngine` imports. A mount loads only the components' styles (2.0 kB gzip). The app's `index.css` holds the same rules in another order, at the same size. The dev server doesn't tree-shake, so a mount served by it still gets the page styles.
- The input devices register a remover each, and the gamepad reads its pads only in scope (always for the full-page boot, never for `NONE`, while the canvas has focus for `CANVAS`).
- `getCanvasParentElem` returns `createRenderer`'s `parent`, and `getCanvasElem` the renderer's canvas.
- The asset URLs (`aek-assets/`, KTX2's transcoder, Draco's decoder, textures, glTF sources) are resolved through one base, which `assetBaseUrl` replaces. The default is the same URL as before.
- A production build no longer ships the 3D symbols' files (`3DSymbols.glb` and `3DSymbolsTextures.png`, 114.5 kB gzip). They were never loaded, but deployed: Vite emits a `?url` import's file when it loads the module, and Rollup loads every `import()`. Their imports moved into the `_dbg__` module, loaded behind `__AEK_DEBUG__ ?` (the trap is in `src/_engine/debug/CLAUDE.md`).
- The production build's main chunk (`assets/index.js`) grew from 394.3 to 395.6 kB gzip: the input scope, the size source and the boot's split.

### App 1.12.0 (Preschooler)

**Added**

- The `banner` embed profile (`src/app/profiles/banner/`), the Smallest Build Possible's floor: one code-made scene, no feature, built as an embed module.
  - The scene: a dodecahedron (Plato's solid of the aether) turned by a scene app looper, one directional light, the camera and no background, so the page shows through.
  - Its material, `bannerAether` (TSL): an indigo-to-teal gradient, a breathing cyan rim and the brand orange on the faces turned upward.
  - The entry, `banner.embed.ts`: `mount(opts)` binds the profile's data, `features: []` and a transparent renderer, and loads its files from its own folder in a build.
  - A transparent Hub image, `banner.hub.png`: the live embed's poster. The banner has the Hub tab (`_dbg__exampleHub.ts`), which saves it without the background.
- Built, it's 300.6 KiB gzip before the first frame, three nearly all of it.

### Project

**Added**

- `yarn sbp` (the Smallest Build Possible report, `devTools/sbp.ts` and `devTools/sbp/`): builds the profiles of `sbp.config.ts` and reports what loads before the first frame and what later, each group's and feature's size, why each feature is in the first download (the shortest import chain from the entry, `--why <group | module path>` for anything), the scenes' feature manifests next to it, and the diff against the committed baseline. `--profile <id>[,<id>…] | all`, `--no-build`, `--no-app-build`, `--json`, `--brief`. Its output goes to `.cache/sbp/progress.log` and `.cache/sbp/report.json`.
- Budgets in `sbp.config.ts`, gzip bytes, per profile: the initial download, chunks, groups and modules. Over a budget fails (exit 1); well under one is reported with a tighter value. The app has 25 (initial 404 KiB), the banner 19, with every feature group at 0.
- `yarn build` runs `yarn sbp --profile all --no-app-build --brief` (the app it just built, and each embed profile built and checked) before the Hub. `AEK_SBP=false` skips it.
- Embed profiles: a profile whose entry is a `.ts` module builds with `vite build` into `dist-embed/<id>/` (gitignored), its entry unhashed at the root, the rest in `assets/`, the CSS linked by the entry. The data's files are copied, and what the entry can't reach (the physics worker and Rapier without `physics()`) is pruned. The gatherer writes each embed profile's data, with only its scenes and their loaders, into `src/generated/profiles/<id>/`. Vite's library mode was compared and not used: it inlines every `new URL` file as base64 and doesn't minify ES output.
- `yarn verify:embed`: mounts each embed profile's build into a plain host page in Chromium, `INLINE` at a size in % and `BACKGROUND`, checks the canvas's size, that something is drawn, the unmount, a second mount rejecting and that no computed style of the host's elements changes, and runs the Hub's embed example page. `--webgl` for WebGL2.
- `yarn verify:baselines` builds and records each embed profile too (`bundle.banner.json`, next to `bundle.json`) and fails on a debug asset in a production build: a file whose source is in a debug folder or which only debug modules import.
- Hub:
  - The Smallest build possible feature page, featured on the homepage in place of the debug suite, so the four featured match the four principles. The banner runs live on it, next to the real numbers.
  - The example page "Embedding a scene": the profile, the entry, building it, a site's page (checked by `yarn verify:embed`), the options, the handle and the limits.
  - The `::: embed <profile> [height]` directive: the profile's Hub image as a poster, the embed imported when it scrolls into view and mounted, a pause button; the poster with a play button for reduced motion, and a line saying why without WebGPU or WebGL2. `yarn hub:build` copies the build into `_assets/embed/<id>/` (`--no-embed` keeps the poster).
  - `{{sbp:<profile>.<measure>}}`: a size from the last `yarn sbp` report, so a page can't state a stale number.
- `devTools/sbp/CLAUDE.md` (the report, the profiles, the budgets, the embed build).
- The lite-renderer study (p611 §7): no lite profile on three's `WebGLRenderer` now. It would save about 110 KiB for a second material path; the engine's own 62.9 KiB over three come first. Those, the manifest fold and a `physicsTiers()` feature are filed in p612, p613, p614 and p617's "From p611" sections.

**Changed**

- The fourth core principle, Smallest Build Possible, in the root `CLAUDE.md`'s brand section, the readme's "Why Ækasha?" and the Hub's Features intro.
- `readme.md`: Features (Smallest build possible, Embedding), a highlight, the commands, the project tree and example 7, "Embed a scene in a site".
- `verify:baselines`' bundle model moved into `devTools/sbp/bundleModel.ts`, which `yarn sbp` shares; the browser launch into `devTools/verify/browser.ts`, which the scene runner and `verify:embed` share.
- `yarn verify:baselines`: `bundle.json` without the 3D symbols' files and with the banner scene's two chunks; `api.json` and `docs.json` with the new exports, every one documented.

## 2026-10-13 — character-and-input-action-architecture

### Engine 5.1.0 (Golden Hour)

Characters are rebuilt on p603's contracts (actors, controllers and brains) over a new input action layer, and simulate identically on every run on `MAIN_THREAD` (p610). Every removal is a `@deprecated` alias until engine 6.0.0 (Deprecated, below), so an app made from 5.0 still compiles and runs. The scene runner gives every scene the same probe hash and snapshot as on `main`, except the gym's (Changed, below). The system order is also the same, except for the new brain system.

**Added**

- The input action layer (`kernel/input/`, on `aekasha`): `createActionMap({ id, context, actions, bindings })` maps devices to named actions of four types: `BUTTON`, `AXIS_1D`, `AXIS_2D` (clamped to length 1, so a keyboard diagonal is no faster) and `DELTA_2D` (summed between samples). Bindings are plain data per device:

  - keyboard: `keys`, and the `negative` / `positive` and `up` / `down` / `left` / `right` composites;
  - mouse: `button`, and `delta: 'MOVE' | 'WHEEL'`;
  - touch: `gesture: 'TAP' | 'DRAG'`;
  - gamepad: `button`, `axis` and `stick` (radial deadzone).

  `createActionMap` has a `const` type parameter, so action ids are typed and each binding is checked against its action's type. Also: `getActionMap`, `getActionMaps` and the types.

- Two ways to read an action:
  - At the step: `map.read(id)`, sampled right before each fixed sub-step. Presses and releases between two samples are counted, so a tap shorter than a step isn't lost, and a jump lands on exactly one step. Simulation code reads this.
  - At the event: `map.onPressed` / `onReleased`, called when the device reports it, also while the loop is paused or an editor view is active. Debug keys and UI use this.
- Action contexts: `GAMEPLAY` (suspended in editor views and, by default, while the debug camera is on), `DEBUG` (every view) and app-defined ones, switched with `setActionContextEnabled` / `isActionContextEnabled`. A map can also be scene-scoped (`sceneId`).
- Action recording, per step as plain data: `recordActions(map).stop()` gives `{ mapId, firstStep, lastStep, frames }`, and `playActionRecording` stands in for the map's devices while it plays.
- An app without action maps bundles none of the layer: the main loop calls its sampler through a hook the first `createActionMap` sets.
- The gamepad (`GamepadInput.ts`, a stub before): the standard mapping's buttons, axes and sticks by name. The pads are polled once per frame while a map has a gamepad binding. Also `getConnectedGamepads`, `onGamepadConnected` and `onGamepadDisconnected`.
- Seeded random streams (`utils/RandomStreams.ts`, on `aekasha`): `getRandomStream(name)` returns a `() => number` seeded from the world seed and the name, so one stream's draws don't depend on another's. Also `setRandomSeed` and `getRandomSeed`. Every `loadScene` restarts the streams right before the physics world is replaced, so a scene draws the same numbers on every visit. `createSeededRandom` moved here from the toolkit, with the same output.
- Actors, controllers and brains (`aekasha/character`):
  - The contracts: `ActorController` (`kind`, `tick(dt, intent, step)`) and `ActorBrain` (`kind`, `think(intent, step, dt)`, `configDefaults`, `dispose`).
  - The registries: `registerBrainKind`, `registerControllerKind`, their `unregister*` and `get*Kinds`. Kinds and their params come by declaration merging (`CharacterBrainKinds`, `CharacterControllerKinds`), so a `{ kind, params }` spec is type-checked per kind.
  - `createCharacterOfKind({ id, visual, controller, brain? })` makes a character from data.
  - `setCharacterBrain(id, spec | null)` switches a brain at runtime.
  - One system runs every brain at `APP_PHYSICS_STEP` order -5, between the app's systems (0) and the controllers (-10).
- Player brains, registered by `character()`: `TANK`, `WORLD_FIXED` and `CAMERA_RELATIVE`. Each owns an action map (`<characterId>:input`, `GAMEPLAY`) built from its `bindings` param, with `runMode` / `crouchMode` (`HOLD` or `TOGGLE`) and `turnToMoveDirection`.
- `turnToLastMoveDirection` (`WORLD_FIXED`, `CAMERA_RELATIVE`): the character keeps turning in place until it faces the last direction it moved in. A short tap of W while facing South turns it all the way North. `releaseGraceMs` (default 80 ms, counted in steps) keeps a diagonal whose keys are let go a step or two apart.
- `createDynamicCharacter` gains three things:

  - Its `brain` option.
  - Its `config` option (`Partial<DynamicCharacterConfig>`, unprefixed keys).
  - The `controller` it returns, which keeps its data as `state`, `config` (`{ values, initial, bakedKeys, onChange, applyDefaults }`) and `internal`.

  New types on the entry: `DynamicCharacterState`, `DynamicCharacterConfig`, `DynamicCharacterInternal`, `DynamicCharacterController`, `CharacterController`, `CharacterControllerConfig`, `CharacterConfigValues`, `CharacterIntent`, the actor types and the player brains' params.

- `bodyKind` on `CharacterObject`, `CharacterBodyPlan` and `CreateCharacterOpts`. `CharacterCastRecord.resolvedAtStep`.
- `bodyTypeSync()` works in `WORKER_THREAD` mode. The worker's body proxy keeps its type, from creation and `setBodyType`.
- `FixedStepDriver.step`'s `onBeforeStep` gets the step index as an optional second argument.
- The test bridge (version 4) adds two things. `getCharacterPaths()` hashes every character's pose and locomotion state per step. A scripted input plays key events right before given steps, from a debug-only pre-step hook in the main loop.

**Changed**

- Characters are deterministic on `MAIN_THREAD`. These behaviour changes are on purpose:
  - Durations are whole steps. The configured values stay in ms and are compared against the steps passed × the fixed timestep, so `jumpCooldown: 100` is 6 steps at 60 Hz. The stamps are step indices (`…Step`, `-1` for "not set").
  - The floor ray and the wall cast are synchronous on `MAIN_THREAD` and used in the step that fires them. Before, the result landed a microtask after the frame, one or more steps later depending on the frame timing.
  - Only the tick writes the body. The wall sensor's tumble start runs in the next tick, not when its promise resolves, and `isNearWall` is set in the event flush of the same sub-step. The floor sensor's tumble start and landing velocity are applied by the tick.
  - The tumble's direction comes from `getRandomStream('character:<id>')`, not `Math.random`.
- The gym's probe hash changed, at its new 600 probe steps.
- Characters stay non-deterministic in the worker targets: the controller ticks on the main thread against the latched snapshot and async casts. `docs/plans/p428_character-determinism-in-worker-targets.md` owns that.
- Player characters no longer move while the debug camera is on: gameplay action maps default to `NOT_ENABLED_IN_DEBUG`.
- The dynamic character is split into `features/character/controllers/dynamic/`: `DynamicCharacter.ts` holds the factory and the tick's order, beside `Floor`, `Wall`, `Platform`, `Jump`, `Tumble`, `Crouch`, `Locomotion`, `Casts` and `DynamicCharacterData`. The player brains are in `brains/`. The `DYNAMIC_CHARACTER` kind `import()`s the controller, so it's a chunk of its own.
- `CharacterBodyData` and the body plans' sizes are unprefixed (`height`, `radius`, …). A custom body plan that read the `_` keys must change; it was never on an entry, so there is no alias.
- The engine's debug keys are three `DEBUG` action maps: `aek:debugKeys` (the defaults with `AppConfig.debugKeys`' overrides), `aek:appDebugKeys` and `aek:prodTestKeys`. `AppConfig.debugKeys` keeps its shape. Behaviour changes:
  - A new keydown of a key that is already down counts as a press, for every action map. On macOS, ⌘Z followed by Z again is a second undo: macOS sends no keyup for Z while ⌘ is held.
  - A debug key's keydown is prevented outside a text field (h, u, i, o, p and § too; no visible effect).
  - A held F key's key-repeats in a text field aren't prevented any more (the press still is).
  - A `CONFIG.ts` debug key's fn no longer gets key-repeats, and `setKeyInputsEnabled` no longer stops the debug keys.
  - A key binding with a debug key's id no longer replaces it: both run, with the reserved-chord warning. That warning now covers action maps' keyboard bindings too.
- The keyboard shortcuts dialog lists the engine keys from the live map (rebound, unbound, disabled) and, under App, each action map's actions next to the key bindings.
- The character state window reads the controller's `state`, `config.values` and `internal`, and shows stamps as "N steps (M ms) ago". "Copy changes" gives a `config` snippet. The saved tuning (`AEK_debugCharConfig`) keeps its format, so values saved before still apply.
- `getPhysGameTime()`'s wall clock (`PhysicsWallClock.ts`) is read by no simulation code. It stays until 6.0.0.
- The production build's main chunk (`assets/index.js`) grew from 386.4 to 394.3 kB gzip, and from 155 to 165 modules:
  - `kernel/input` grew from 3.5 to 11.5 kB, for the action layer: the player brains, registered at install, keep it in the main chunk.
  - `features/character` grew from 2.3 to 5.3 kB, and `utils` from 2.5 to 3.0 kB (the streams).
  - The controller is its own `DynamicCharacter.js` chunk (7.4 kB). The gym's `characterVisual.js` chunk carried it before, and fell from 7.4 to 0.5 kB.
  - The `SeededRandom.js` chunk is gone.

**Deprecated** (removed in engine 6.0.0)

- `getPhysGameTime()`: use the step index (`getPhysicsSubStepIndex()`) times the fixed timestep.
- `CharacterCastRecord.resolvedAt`: use `resolvedAtStep`.
- `DynamicCharacterOpts.input` and its scheme types: use `brain`. `input` still works, mapped to the same kind's player brain with its `mappings` as keyboard bindings, and `brain` wins over it, with a warning.
- `charData`: use `config`, which wins over it.
- `CharacterObject.kind` and `CharacterBodyPlan.kind`: use `bodyKind`.
- `CharacterObject.keyBindingIds` and `mouseBindingIds`, and `CreateCharacterOpts.controls`: use a brain.
- The flat data view, made once at creation, with nothing per frame: `CharacterObject.data` and `initialConfig`, `CreateCharacterOpts.data`, `DynamicCharacter.data` and the `CharacterData` type. Use the controller's `state`, `config.values` / `config.initial` and `internal`.

### Toolkit 2.1.0 (Half Moon)

**Added**

- The follow camera rig's options (`FollowObjectCameraParams`); the defaults keep the old behaviour:
  - `orientation: 'LOOK_AT_TARGET' | 'FIXED'`. `'FIXED'` looks along `-offset` and only moves the camera, so the view never swings while it catches up. It applies only without mouse input.
  - `lookAhead: { distance, smoothingTime?, returnSpeed? }`. The followed point leads the target by `distance` in its horizontal direction of travel, eased in over `smoothingTime` (0.6 s). When the target stops, the lead returns at `returnSpeed` (1 m/s; 0 keeps it where it is).
  - An `@example` on `createFollowObjectCameraRig`.
- The toolkit's first unit tests: `FollowObjectCameraRig.test.ts`.

**Changed**

- The rig's `LERP` and `SMOOTH_DAMP` ticks are one tick, with the smoothing step chosen once. The camera path is the same as before, bit for bit.
- `afterLookAtFn`'s `targetPos` is the followed point, which differs from before only with `lookAhead`. `targetHeight` is documented as mouse-only, which it always was.
- The generators (`Asteroid`, `Foliage`, `Terrain`, `ScatterOnSurface`) import `createSeededRandom` from `aekasha` and draw the same numbers.

**Deprecated**

- `createSeededRandom` on `aekasha/toolkit/geometry`, now a re-export from `aekasha`: import it from there (removed in toolkit 3.0.0). `geometry/SeededRandom.ts` moved to the engine.

### App 1.11.0 (Preschooler)

**Added**

- The character example, `exampleCharacter` (`src/app/examples/character/`). The level:

  - a 30 × 30 ground with a low wall round it;
  - a 17° ramp to a 1.5 m platform, and stairs to a 1 m one;
  - crates and a low block.

  The character runs on a `WORLD_FIXED` brain:

  - W/A/S/D and the arrow keys move it North, West, South and East;
  - Space jumps, Shift (held) runs and C crouches;
  - `turnToLastMoveDirection` is on.

  The camera follows with `orientation: 'FIXED'` and a 1.5 m `lookAhead`. It has a HUD line, a Hub image and Hub regions.

- The gym's dummy is an app brain kind, `GYM_DUMMY` (`scenes/thirdPersonGymScene/GymDummyBrain.ts`), registered in `AppECSPlugins.ts`' install. The scene no longer adds or removes a system for it.

**Changed**

- The gym's players and `topDownTestScene`'s character use `brain` and `config` (not `input` and `charData`). The gym's TANK player is on a gamepad too:
  - the left stick turns and moves;
  - South jumps, East crouches;
  - pressing the left stick runs.
- On action maps: `physicsTiers` and `largeWorld` (C, the camera), `assetCompare` (V, the slot), `examplePhysics` (Space or the gamepad's South drops a shape) and `exampleSkyBox` (Space and the arrows). Changes:

  - The keys do nothing while the debug camera is on.
  - The toggles act on the press, not the release.
  - `exampleSkyBox` ignores key-repeats: holding an arrow moves one hour.
  - Ctrl+C and Ctrl+V don't toggle anything.

  `scene01`'s D (a latency log) and the gym's stress test J stay key bindings.

- `examplePhysics` draws its drops from `getRandomStream('examplePhysics:drops')`, so they come in the same order on every visit. Its Hub walkthrough explains the map and the stream.
- The app imports `createSeededRandom` from `aekasha` (seven modules); the same numbers.

### Project

**Added**

- Recorded runs in the scene runner. A scene's `inputScript` (`devTools/verify/scenes.config.ts`) plays key events right before given steps, and the characters' path hash is compared with its baseline on `MAIN_THREAD`. The gym runs 600 steps of `devTools/verify/inputs/thirdPersonGymScene.json`: two players walking, turning, running, crouching, jumping and tumbling into the props, and the dummy looping. That path hash (`a51d785e`) stayed the same through every phase of the refactor.
- Hub:
  - The Input feature page: action maps, bindings per device, reading at the step or at the event, contexts, the gamepad, recording, and the device bindings as the low-level API.
  - The character example's page.
  - The characters page's scene panel, and in its guide brains, your own brain, controllers and determinism.
  - A line each in the physics and debug suite guides.
- Nested `CLAUDE.md` files for `features/character/` (characters, brains, the dynamic controller, its debugging) and `kernel/input/` (devices, action maps, the gamepad).
- `docs/plans/p428_character-determinism-in-worker-targets.md` (stub): characters in the worker targets. p512 and p421 point at it, and p614 lists it as an input.

**Changed**

- The simulation lint's randomness message names `getRandomStream`. The dynamic character's `Math.random` allow-list entry is gone, and `GymDummyBrain.ts` is on the list.
- `scenes.config.ts`: the gym's `unstableHash` covers only `workerSab` and `workerMsg`, with the reason (p428). The scene baselines are recorded again for the gym (600 probe steps), `topDownTestScene` and `exampleCharacter` (new), and for the system order (`characterBrainSystem`).
- `yarn verify:baselines`: the API, docs and bundle baselines updated for the new exports and the chunks above. `kernel/input`'s documented exports go from 27 of 51 to 99 of 122: every new export is documented.
- `readme.md`'s Features (input, characters, deterministic scene loads, the toolkit's rig), a highlights row ("Input at the step") and the Hub's example list. The root `CLAUDE.md`: physics' determinism and RNG lines, the toolkit's geometry, and the map's two new nested files.
- The Hub's search index is 1.19 MB, still over its 1 MiB budget (p619).

## 2026-10-13 — toolkit-and-app-restructure

### Engine 5.0.2 (Golden Hour)

No code changes.

**Changed**

- The nested `CLAUDE.md` files of the debug system, LOD and impostors name the app's new paths (`app/scenes/lodShowcase/`, `app/scenes/space/_dbg__spaceDemo.ts`), and say where an exported impostor goes when one scene uses it.

### Toolkit 2.0.2 (Half Moon)

The toolkit becomes a catalogue by kind (p609). Only moves and renames: every `aekasha/toolkit/*` entry exports the same names, and every scene's hash and snapshot is the same as before. An app that imports the toolkit through its entries has nothing to change; one that copied a toolkit file keeps its copy.

**Changed**

- `ecs/`: `FollowObjectCameraRig.ts` and `MovingPlatform.ts` move into `ecs/gameplay/`, next to `ecs/effects/`.
- `geometry/`: the generators move into `generate/` and drop their `generate` prefix (`generateAsteroid.ts` → `generate/Asteroid.ts`, `Foliage.ts`, `Terrain.ts`), `scatterOnSurface.ts` → `scatter/ScatterOnSurface.ts`, and `seededRandom.ts` → `SeededRandom.ts`.
- `materials/`: a folder per material, named by its id (`materials/asteroid/asteroid.material.json` and `asteroid.tsl.ts`, `triplanarCheckerboard/`, `triplanarGrid/`); `triplanarProjection.ts` → `TriplanarProjection.ts`.
- `models/`: models sit by category, `models/<category>/<id>/`; the Æ symbol is in `models/brand/aekashaSymbol/`. Its optimized output keeps its bytes under the new path (`aek-assets/toolkit/models/brand/…`), which only the generated data names.
- On a case-insensitive file system (macOS, Windows), a checkout can keep `seededRandom.ts` or `triplanarProjection.ts` under its old name after the pull; `tsc`'s casing check names it.

### App 1.10.2 (Preschooler)

The app gets a folder per scene (p609). Every scene keeps its id, so `__saveData`, `?startScene=`, the debugger's saved state and the scene runner's baselines carry over.

**Changed**

- `src/app/scenes/<sceneId>/` holds each scene's JSON, its scene file, its `_dbg__` module and Hub image, its own modules and the assets only it uses. The files are named after the scene id: `scene01_v2.ts` → `scenes/scene01V2/scene01V2.ts`, `testECS.ts` → `scenes/sceneTestECS/sceneTestECS.ts`, `scene_thirdPersonGym.ts` → `scenes/thirdPersonGymScene/thirdPersonGymScene.ts`, `scene_topDownTest.ts` → `scenes/topDownTestScene/topDownTestScene.ts`, `debugScene.scene.ts` → `scenes/testDebugScene/testDebugScene.ts`, and the scene JSONs the same way.
- The assets only one scene uses move into its folder: the large world's, LOD showcase's, physics test's, physics tiers', sky showcase's, space's, gym's and top-down test's cameras and lights, their impostors, the asset compare's sky box, the texture arrays and atlases (with the atlas sources) and `sceneTestECS`'s camera, light, materials, meshes, geometry and import. `characterVisual.ts` moves into the gym's folder; the top-down test imports it from there.
- The shared assets stay in their type's folder (`cameras/`, `lights/`, `impostors/`, `skyboxes/`, `textures/`, `postFx/`); `materials/`, `meshes/`, `geometries/` and `importedAssets/` are empty and gone. `src/app/shared/` is the place for code several scenes use (none yet). The rule is on the Hub's Scenes and assets page ("Where the files go").
- Every moved asset JSON's `$schema` points at its schema from its new folder; the scene JSONs whose `$schema` was broken (ten of them), `testDebugScene` and `oneMoreScene` (which had none) and `ambientLight` (whose key was misspelled `"$schemas"`) now check and autocomplete in the editor.
- The optimized outputs of the moved textures, atlases and impostors keep their bytes under their new paths (`aek-assets/app/scenes/<id>/…`).

### Project

**Added**

- The move codemod rewrites asset JSONs (`devTools/refactor/moveJson.ts`, tested): a moved or pointed-at file's `$schema`, a scene's `sceneFile` and a TSL material's `tslFile` (both from the JSON's root under `src/`), and every other `./` or `../` path, as text edits on the string values, so formatting and `__saveData` stay byte for byte.
- An issue file for `lodShowcase`'s snapshot, which fails against a baseline recorded earlier because its clouds follow the wall clock (`docs/issues/lodshowcase-sky-snapshot-drift.md`).

**Changed**

- `devTools/refactor/moveRules.ts` describes the toolkit's and the app's layouts as keep rules, like the engine's since p608: `moveMap.ts` fails on a file outside them (app files included now), and its map is all keeps. Its scan for mentions of moved paths no longer matches every position when nothing moves.
- The lint's Prettier rule skips `src/generated/`: `yarn lint --fix` and every gather undid each other's formatting of a generated import the move made longer.
- The root `CLAUDE.md`, the readme and the Hub (Toolkit, Scenes and assets, the quick start, LOD) describe the new layouts. The readme's toolkit list is corrected besides (it named a plain checkerboard material, and missed `MutualGravity`, the gameplay pieces and the asteroids), and the toolkit page lists the gameplay pieces.
- The p450 prompt (`docs/templates/todo-plan-prompts.txt`) records what p300 and p609 decided about the asset locations and the toolkit's folders, and keeps moving the debugger test files out of `public/`.

## 2026-10-12 — engine-folder-restructured

### Engine 5.0.1 (Golden Hour)

The engine's files move into the layout of p602: the folder says what a file is. Only moves and renames: every entry exports the same names, and every scene's hash, snapshot and system order is the same as before (the scene runner ran 96 of 96 against `main`'s baselines, in all four configurations). An app that imports only the `aekasha*` entries (the lint makes anything else an error since 5.0.0) has nothing to change.

**Changed**

- `core/`, `workers/`, `styles/`, `3dModels/` and most of `utils/` move into new folders:
  - `kernel/`: what every app runs, one folder per area (`ecs/`, `loop/`, `config/`, `init/`, `scene/`, `assets/` with `import/` and the assets worker, `render/`, `camera/`, `light/`, `mesh/`, `input/`).
  - `features/<name>/`: each of the nine features, with its entry, its `<Name>Feature.ts`, its worker, its `debug/` modules and its nested `CLAUDE.md`.
  - `ui/`: the UI kit, with the global styles in `ui/styles/`.
  - `debug/`: the debugger framework.
  - `utils/` holds only pure modules. `schemas/` and `types/` stay. The engine root holds only `index.ts` and `ModuleLoad.test.ts`.
- Debug modules sit next to the code they debug: a kernel area's or a feature's own `debug/` folder (`kernel/render/debug/_dbg__Renderer.ts`, `features/skybox/debug/`). `core/Debug/` is gone, and a debug folder holds nothing that ships. `debug/Assets.ts` and `debug/PostFXProfiler.ts` stay wrappers in `debug/` until p618 merges them into their features.
- File names follow one rule: every module is PascalCase, and no file has a `Manager` suffix:
  - PascalCase: the 19 schemas (`sceneSchema.ts` → `SceneSchema.ts`), `assert.ts`, `deepMerge.ts`, `jsIdentifier.ts`, the worker modules (`physicsWorker.ts` → `PhysicsWorker.ts`, `assetsSwitchGLTF.ts` → `AssetsSwitchGLTF.ts`).
  - No `Manager` suffix: `CameraManager.ts` → `kernel/camera/Camera.ts`, `LightManager.ts` → `kernel/light/Light.ts`, `MeshManager.ts` → `kernel/mesh/Mesh.ts`, `GroupManager.ts` → `kernel/scene/Group.ts`, `LineManager.ts` → `features/lines/Lines.ts`, `PhysicsManager.ts` → `features/physics/PhysicsEntity.ts`, `ViewManager.ts` → `kernel/render/Views.ts`, `DebugToolsManager.ts` → `debug/DebugTools.ts`.
  - Also renamed: `InitApp.ts` → `kernel/init/InitEngine.ts` and `core/Helpers.ts` → `debug/SceneHelpers.ts`.
  - On a case-insensitive file system (macOS, Windows), a checkout can keep an old file name after the pull. `tsc`'s casing check names any such file.
- `utils/helpers.ts` and `utils/constants.ts` are split into nine modules by what they hold: `AssetFiles`, `Disposal`, `ThreeMath`, `Numbers`, `MeshUserData`, `Workers`, `DebugModules`, `LightHelpers` and `Constants`. The debug loaders (`loadDebugModule`, `loadDebugModuleAsync`, `useDebug`, `isDebugReady`, `DebugModuleRef`) are now in `kernel/config/DebugModules.ts`, next to `Config.ts`. Shipping code calls them, so they belong to the kernel, not to a debug folder.
- The Hub's API pages are per module path, so every engine API URL moved (`documentation/engine/core/SceneLoader/` → `documentation/engine/kernel/scene/SceneLoader/`). There are no redirects: bookmarks and outside links to engine API pages break, until p619 switches the API reference to the entries.
- The production build: the main chunk (`assets/index.js`) is 4589 B smaller rendered and 403 B smaller gzipped, with 151 → 155 modules (the split parts). `setMeshCreatePropsToUserData` (`kernel/mesh/MeshUserData.ts`) is used only by the physics import's mesh colliders, so it left the main chunk for the lazy `ImportPhysics.js` chunk (2067 → 2549 B gzip). In all, the build is 84 B smaller gzipped. The seven chunks named after a renamed module take its new name (`PhysicsWorker.js`, `AssetsWorker.js`, `AssetsSwitchGLTF.js`, `AssetsSwitchSimplify.js`, `AssetsSwitchTexture.js`).

**Removed**

- `utils/materials/checkerBoardPattern.ts` and `nestedGridPattern.ts`: nothing imported them, and no entry exported them.

### Toolkit 2.0.1 (Half Moon)

**Changed**

- `bakeScatterToInstancedMesh`'s JSDoc names the engine's new path for the ECS stress test (`kernel/ecs/debug/ECSStressTest.ts`).

### App 1.10.1 (Preschooler)

**Changed**

- The comments in `_dbg__lodShowcase.ts` and `examples/_dbg__exampleHub.ts` name the engine's new paths.

### Project

**Added**

- The move codemod, `npx tsx devTools/refactor/applyMoveMap.ts --plan <plan>` (in `refactor/`: `moveApply.ts`, `moveText.ts`, `moveSplit.ts`, `moveEdits.ts`, `moveTree.ts`, each tested on in-memory trees). It applies `moveMap.json`'s entries for a plan:

  - renames, through a temporary name for the case-only ones; deletes; and splits a module per export;
  - rewrites every import specifier (static, `import type`, `export … from`, `import()`, `typeof import`, `vi.mock`, `new URL`, `?raw` / `?url` / `?worker`, `import.meta.glob`) and the SCSS `@use` / `@forward`;
  - rewrites the paths in documents and comments, the Hub's `hub:documentation/engine/…` links and TypeDoc's module links;
  - edits the globs and regexes through a checked table (`MOVE_EDITS`).

  It computes everything before writing anything, and writes nothing on an error. Its other modes:

  - `--dry-run`: applies in a scratch worktree, then runs `tsc`, the tests, the lint and `yarn build` there.
  - `--verify-commit <sha>`: checks that a commit is exactly the tool's output on its parent.
  - `--leftovers <base-sha>`: lists the old paths still named anywhere.

  The move commit (`1d65320`) is its output on `5491035`. p609 moves the toolkit and the app with the same tool.

- `npx tsx devTools/refactor/compareBaselines.ts --plan <plan> <base-sha>`: compares the API, docs and bundle baselines after a move with the base's, mapped through the base's map. The exports may differ only by their modules' paths, `entries` must be the same, the documented and undocumented totals the same, and each chunk within the tolerance under its mapped name. The tolerance rule moved to `devTools/verify/bundleGrowth.ts`.

**Changed**

- The debug rule: the lint's `DEBUG_FILES` and the side-effects test find debug code by the `_dbg__` name alone. `yarn verify:baselines`' production check fails on a `_dbg__` module or on any module in an engine folder named `debug` (in any case), except the entry `src/_engine/debug/index.ts`. This replaces the `core/Debug/` pattern and the wrapper regex.
- `moveRules.ts`' engine rules are nine keep rules for the new layout: `index.ts`, `ModuleLoad.test.ts`, and the folders `kernel/`, `features/`, `ui/`, `debug/`, `utils/`, `schemas/`, `types/`. `moveMap.ts` fails on a file outside them. The layout report shows the same boundary findings as before the move, by their new paths: 23 kernel → feature imports (type-only), 2 ui → kernel, 1 schemas → kernel, and no feature cycle. p609's entries don't change.
- `eslint.config.js`' `SIMULATION_FILES` covers the same files as before: `features/physics/**` and `features/character/**`, with `SIMULATION_IGNORES` leaving out each feature's install, its entry, the physics import extension and the debug modules.
- The baselines are recorded under the new paths: `api.json`, `docs.json`, and `bundle.json`, whose main chunk groups split `kernel/` and `features/` per subfolder.
- The root `CLAUDE.md` (the three-folder split, the debug system, physics), the nested `CLAUDE.md` files, `readme.md`'s tree, the Hub's guides and coding standards, and `docs/issues/` describe the new layout.
- Tests: 305 in all (`moveApply.test.ts`, `moveText.test.ts`, `moveSplit.test.ts`, `moveEdits.test.ts`, `moveTree.test.ts`, `compareBaselines.test.ts`, and the production check's case for each kind of debug folder).

## 2026-10-11 — stage-b

### Engine 5.0.0 (Golden Hour)

The engine stops importing the app, gets public entry points, and installs only the features an app lists: a production bundle holds what the app lists and uses. Apps made from the template migrate with the Hub's guide (Documentation → Migration → "Engine 4 → 5") and the import codemod (Project, below).

**Changed**

- `InitEngine({ config, data, features, start })` (`InitEngineOptions`) takes what it used to import: `config` is `src/CONFIG.ts`'s default export, merged over the defaults as before (`loadConfig(appConfig)`); `data` is the gathered data (`appData` from `src/generated/`); `features` (required) is the engine features to install, in order, and the app's own (Added, below); `start` is the callback `InitEngine` took before. The engine no longer imports `src/AppECSPlugins.ts`: the app's plugins are a feature it lists last.
- Nothing registers at module load. The kernel (the core systems, frustum culling, meshes, groups, raycasting) installs itself right before the first ECS world, and each feature registers its systems, hooks, scene work and debug tools in its install; cameras, lights and input still register in `InitEngine`. `[]` installs the kernel alone. The system order is the same in every scene but for one system: `instancedMeshPoolSync` is in every world from boot (it registered when a scene's code first imported the pools), and `physicsTierPolicyFrameSystem` now has the same place in a build as on the dev server.
- Scene loads run the features' scene hooks (`loadStart`, `exit`, `worldCleared`, `beforeAssets`, `created`, `entered`, `loadSettled`; `exit` in reverse install order). So the sky box's clear, the lines' dispose, the PostFX chain's dispose and the scene's viewports' delete run in `exit`, before characters and physics, and PostFX and viewports before the exited scene's own exit hooks. The PostFX chain is built in `created`, before the scene's JSON objects and enter hooks, so a scene's enter hook sees its chain. The scenes register after the features install. Every hash and snapshot is unchanged.
- Rapier loads with `import()` (`ENGINES.ts`' `loadEngineAPI`): in the physics worker, or on the page in `MAIN_THREAD` mode. The physics and assets workers are imported when they start and are ES module workers, so a build splits them: the worker and the page share one Rapier chunk, and the assets worker loads each job's module (texture, GLTF, simplify) on its first job, LOD's chain reader only while `lod()` is installed. An app without `physics()` loads no Rapier.
- Debug code folds out of a production build: `__AEK_DEBUG__` (a build define, true only when `VITE_APP_ENV` is `development` or `test`) guards `initEnvironment`'s debug flags and both debug loaders, so the `debug/*.ts` wrappers, every `_dbg__` module, Tweakpane, the default debug key bindings, the toaster and the 3D symbols are left out. An app's own Vite config defines it (the migration guide). `InitEngine`'s body runs outside a `try` block (a promise `.catch`, the same error), since Rollup keeps whatever a `try` block calls.
- three's loaders load where used: `GLTFLoader` with the first `loadGLTF`, `DRACOLoader` with the first Draco-compressed file, `HDRLoader` with the first `.hdr` (the synchronous `loadTexture` still returns its `DataTexture` at once and fills it when the file is in).
- TSL material and PostFX files load with their scene: the generated data holds a loader per file, a scene load loads its TSL materials' files with its other assets, and `postFx()` loads its passes' files before building the chain. A TSL material created outside a scene load needs `loadTslMaterialFileAsync` first; `createMaterial` throws naming it. A JSON `nodes` socket its file doesn't export warns at runtime instead of failing `tsc`.
- Icons are a registry: the built-in SVGs are registered only in the debug env and prod test mode, so a production build holds none. An app's own `icon` (a draggable window's, a debug tab's, a view's) needs `registerIcon` in a production build, or shows `??`.
- The scene and mesh schemas are composed from the kernel's fields and each feature's part. The sky box, LOD and impostor schemas moved next to their features (`SkyBox/SkyBoxSchema.ts`, `Lod/LodSchema.ts`, `Lod/Impostors/ImpostorSchema.ts`), still on `aekasha/schemas`. `SceneAsset` / `MeshAsset` are the kernel's fields. The JSON Schemas in `.schemas/` are byte for byte the same.
- Without its feature the API says so: `createLines` and `createViewport` throw naming it; `lod: 'AUTO'`, an import's physics nodes or `lodChain`, and a pool's `spatialDomain` warn once. The debug tools that draw lines or viewports are off without them, with one log line each.
- `registerLodTarget`, `registerSpatialRadiusProvider` and `getConservativeGeometryRadius` moved into the kernel (`core/ECS/LodTargets.ts`, `core/ECS/SpatialMembership.ts`, `core/Geometry.ts`), on the same entries, so the instanced pools need neither `lod()` nor `spatial()`.
- The environment is read when `InitEngine` runs (`initEnvironment({ search?, env? })`, `core/Config.ts`), not when a module loads. `IS_DEBUG_ENV`, `IS_PROD_TEST_MODE`, `IS_PROD_TEST_ENV`, `IS_PROD_ENV` and `CUR_ENV` are live bindings that read as a production build until then. No engine module reads `window` or `import.meta.env` at load. `env` is a copy, so `loadConfig` no longer writes into `import.meta.env`. The `beforeunload` / `blur` listeners `MainLoop.ts` added at load are added by `InitEngine` (`addWindowListeners`).
- `ECSSystemStage` and `APP_RENDER_SYNC_ORDER` moved into the engine (`core/ECS/SystemStages.ts`), with the same names and values. `src/AppECSRegistry.ts` doesn't re-export them.
- Component types use declaration merging. `ComponentDataMap` is an interface that the app and the toolkit extend from their own files (`declare module 'aekasha' { interface ComponentDataMap { … } }`), and `ComponentType` / `ComponentData` are its keys and itself, so `addComponent`, `getComponent` and `getStorage` are typed for every key without `as any`. The `ComponentType` value holds only the engine's keys (it used to spread in the app's and the toolkit's), and the engine no longer has `AppComponentType` / `AppComponentData`.
- The gathered data left the engine: `src/_engine/generatedAppData.json` and `generatedAppFns.ts` are now in `src/generated/`, which the engine never imports. It keeps `InitEngine`'s `data` in `core/AppData.ts` (types `AppData` and `GeneratedAppJson`), and `getGeneratedAppData` / `getGeneratedSceneData` read it from there.
- The ECS stress test no longer borrows the app's and the toolkit's components: it has two core debug keys (`DEBUG_STRESS_TEST_INSTANCE`, `DEBUG_STRESS_TEST_HOVER`) and its own hover system, registered on its first spawn.
- The entity inspector and the profiler list component types by value (`CORE_TRANSFORM`, `APP_SPIN`) instead of by key name. They read `ECSWorld.getComponentTypes()`, the types the world has a storage for. App and toolkit storages are now created on first use.
- `utils/PromiseResolver.ts` imports nothing: `resolveRequest(requestId, value)` returns whether the request was pending, and the physics API logs a missing one in the debug env.
- `Texture.ts`, `ECSCoreComponents.ts` and `MeshColliderGeometry.ts` import three's loaders directly, not through the `Addons.js` barrel (its `TTFLoader` can't load in Node).
- The production build's main chunk (`assets/index.js`, `devTools/verify/baselines/bundle.json`): **1251.3 → 377.2 kB gzip** (3778 → 1396 kB minified), 222 → 151 modules. Rapier (809.8 kB gzip) left it, and so did the debug wrappers (7.5 kB) and 52 of `core/UI`'s 55 modules (29.2 → 7.8 kB, the icons); `three` 674.2 → 616.9 kB (the loaders, `OrbitControls`, the PostFX passes' nodes), `core/Physics` 19.7 → 6.8 kB, `core/Input` 6.3 → 3.4 kB, `toolkit` 12.9 → 8.5 kB. `dist/` holds one Rapier chunk (810 kB) instead of two copies (`physicsWorker.js` 828.2 → 9.2 kB), no `_dbg__` chunk (57 before) and no `tweakpane.js`: its JavaScript is 2703 → 1629 kB gzip. The gathered JSON moved from the main chunk's `_engine` group to `app`, and the camera rig and moving platform from `_engine/utils` to `toolkit`.

**Added**

- The public entries, the only way into the engine from outside it: `aekasha` (`src/_engine/index.ts`), `aekasha/character`, `/instancing`, `/lines`, `/lod`, `/physics`, `/postfx`, `/skybox`, `/spatial`, `/viewports` (`src/_engine/features/<name>/index.ts`), `aekasha/ui`, `aekasha/debug` and `aekasha/schemas`. Each entry is a list of named re-exports from the engine's current paths, so later folder moves don't touch the code that uses it. Every module but the stylesheets is side-effect free (`package.json`'s `sideEffects`), so a chunk takes only the modules it uses.
- The nine engine features, a factory each on its entry: `physics()`, `character()` (requires `physics()`), `skyBox()`, `lod()`, `spatial()` (with light culling), `instancing()`, `lines()`, `postFx()`, `viewports()`. `InitEngine` checks the list before anything installs (a missing list, an id listed twice, a `requires` id not listed earlier) and installs them in list order, each awaited.
- The install contract, on `aekasha`: `EngineFeature` (`{ id, requires?, install(ctx) }`) and `FeatureContext`, a feature's only way into the kernel: the ECS registrations, `addSceneHooks` (`SceneHooks`: the load phases above, plus `sceneRegistered`, `sceneDeleted` and `retainedTextures`), `setFixedStepDriver` (`FixedStepDriver`, `LoopState`), `setRenderPipeline` (`RenderPipelineProvider`), `addAfterRender` (`AfterRenderHook`), `registerImportExtension`, and `onDebug` / `onDebugAfterStart` (`FeatureDebugHook`, kept only in a debug build).
- The feature manifest: each gathered scene lists the features its data needs (`__features`), and `InitEngine` fails the boot on a scene that needs a feature the app doesn't list, naming each scene, feature, factory and entry.
- The icon registry on `aekasha/ui`: `registerIcon(name, svg)` (also restyles a built-in), `registerBuiltInIcons()`, `BuiltInIconName`, and the 49 built-in SVGs as `<name>Icon`. `getSvgIcon` warns once for a name nobody registered.
- `loadTslMaterialFileAsync(materialId)` on `aekasha`.
- On `aekasha/schemas`: `FeatureSchemaPart`, `createSceneAssetSchema(parts)` and `createMeshAssetSchema(parts)`, and the parts `skyBoxSchemaPart`, `lodSchemaPart`, `postFxSchemaPart` and `spatialSchemaPart`.
- `ECSWorld.getComponentTypes()`, `initEnvironment` and its `EnvironmentInput`, `addWindowListeners`, `InitEngineOptions`, `AppData`, `GeneratedAppJson`. `@example`s on `InitEngine` and `ComponentDataMap`.
- The test bridge's `getSystemOrder()` (every world's systems per stage; bridge version 3).

**Removed**

- `utils/cameras/followObjectCameraRig.ts` and `utils/world/movingPlatform.ts` moved to the toolkit (`aekasha/toolkit/ecs`). `utils/commontTypes.ts` is removed: its one type, `XYZObject`, is written out in the camera rig's `offset` option.
- The gym's test code moved to the app (`src/app/scenes/thirdPersonGymScene/`): `utils/PhysicsStressTest.ts`, `utils/world/characterTestObjects.ts`, `characterTestObstacles.ts` and `3dModels/characterObstacles.blend`.
- `SceneAssetSchema` and `MeshAssetSchema` (`aekasha/schemas`): use `createSceneAssetSchema` / `createMeshAssetSchema` with the parts of the features you install.

**Fixed**

- Debug env: the light and camera helpers' sync systems (`LATE_MAIN`, order 0) registered when their debug chunks happened to land, and swapped in about 1 of 6 loads. The light and camera managers and the debug camera now await their debug modules, so the order is fixed.

### Toolkit 2.0.0 (Half Moon)

**Changed**

- `HoverEffect`, `FollowTool` and `SunShadowFit` add their keys to the engine's `ComponentDataMap` themselves, and read their storages typed (no `as any`). Their data types are exported as `HoverToolData`, `FollowToolData` and `SunShadowFitData`. The four effects (`MutualGravity` too) import the system stages from the engine.
- The toolkit imports the engine only through `aekasha` entries, and other toolkit categories only through their entries.
- `createMovingPlatform`'s `deleteMeshOptions` is typed and documented as unread (`controls.delete()` deletes the entity only); the behaviour is the same.
- The TSL materials are their own chunks in a build, loaded with the scenes that use them (the main chunk's `toolkit` group is 12.9 → 8.5 kB gzip). `registerFollowObjectCameraRigSystem`'s JSDoc says why its explicit order still matters now that the app's plugins install after `physics()`.

**Added**

- Entries: `aekasha/toolkit/ecs`, `aekasha/toolkit/geometry`, `aekasha/toolkit/materials`.
- From the engine, with JSDoc: the follow camera rig (`ecs/FollowObjectCameraRig.ts`: `createFollowObjectCameraRig`, `deleteFollowObjectCameraRig`, `registerFollowObjectCameraRigSystem`) and the moving platform (`ecs/MovingPlatform.ts`: `createMovingPlatform`, `registerMovingPlatformSystem`).

**Removed**

- `HoverComponentData`, `FollowComponentData` and `SunShadowFitComponentData`: the toolkit adds its keys itself.
- `ecs/InstancedMeshPool.ts` and `ecs/InstancedMeshPoolTypes.ts`, deprecated re-exports of the engine's pools until this major: use `aekasha/instancing`.

### App 1.10.0 (Preschooler)

**Changed**

- `src/index.ts` passes `config`, `data`, `features` and `start` to `InitEngine`: all nine engine features, then the app's.
- `AppECSPlugins.ts` exports the app's feature, `appECSPlugins` (`id: 'app'`), which registers the app's and the toolkit's systems in its install instead of at import (the Hub region `ecs-register-plugin` moved with it). `createExampleHud` registers its exit hook with its first panel, and `scene01`'s `d` key binding is created in its scene function: no app module runs code at load.
- The app imports the engine and the toolkit only through their entries (57 modules rewritten by the codemod).
- Code uses each module's key object (`HoverToolComponentType.HOVER`, `SpinComponentType.SPIN`, …) instead of `ComponentType`. `AppECSRegistry.ts` keeps only `HEALTH`, added to the component map, with no imports. `SpinComponent.ts` adds its key itself (the region `spin-component-map`, which the ECS walkthrough shows).
- The gym's test code from the engine is under `src/app/scenes/thirdPersonGymScene/`.
- Every scene's snapshots and determinism hashes are the same as on `main`'s commit (the scene runner, 96 of 96 in every phase), in all three physics targets, and so is the system order but for `instancedMeshPoolSync` (Engine, above).

### Project

**Added**

- The entries' import aliases from one list, `devTools/aliases.ts`: `tsconfig.json`'s `paths` (a copy that `aliases.test.ts` checks) and `resolve.alias` in `vite.config.ts` and `vitest.config.ts`. Each alias is exact, so an entry that isn't in the list doesn't resolve.
- `package.json`'s `"sideEffects": ["**/*.scss", "**/*.css", "./devTools/**"]`: every other module is side-effect free, so a build keeps only what's used of a module and drops one none of whose names are used. It replaced the build's `treeshake.moduleSideEffects` for the entries (the same chunks without it), and is what an app's own bundler reads too. `devTools/**` is listed because esbuild reads the field when Vite bundles `vite.config.ts`, and the Hub's Markdown directives register at load.
- The `__AEK_DEBUG__` define (`vite.config.ts`: true when `VITE_APP_ENV` is `development` or `test`; `vitest.config.ts`: true; declared in `src/_engine/types/typings.d.ts`).
- The boundary lint, all errors (`eslint-plugin-import` loaded, `LAYER_ZONES` in `eslint.config.js`): the engine imports no toolkit, app, `src/generated/` or `src/*.ts` file, and the toolkit no app, `src/generated/` or `src/*.ts` file. Nothing outside the engine uses an `_engine/` path, a toolkit category imports no other category's files, and the app imports no toolkit file. The engine imports no `aekasha*` entry, and nothing outside the debug modules imports a `_dbg__` module statically. The paths are resolved, so `import type` and `import()` are checked too.
- The import codemod, `npx tsx devTools/refactor/migrateToEntries.ts [--check] <folder | file>...` (rules in `refactor/entryImports.ts`, tested): deep engine and toolkit imports become entry imports, one value import and one `import type` per entry, formatted with Prettier. On any error it lists them all and writes nothing. It ships with the major for apps made from the template.
- Tests: the physics worker bundles without three, `MainLoop`, `Config` or `PhysicsAPI` (`workers/physicsWorker.test.ts`, esbuild 0.25.12 as a direct dev dependency); every engine module loads in Node without a DOM (`moduleLoad.test.ts`); each entry file holds only named `export … from` (`aliases.test.ts`); every `@example` type-checks against the entries (`devTools/verify/examples.ts`, `examples.test.ts`); plus `Config.test.ts` and `PromiseResolver.test.ts`.
- No module-level side effects, as a test (`devTools/verify/moduleSideEffects.test.ts`): no statement runs at load outside the debug loader's modules, the worker entries and `src/index.ts`. Its allow-list started with 42 statements in 19 files and is empty. More tests: `Features.test.ts`, `SceneHooks.test.ts`, `RenderHooks.test.ts`, `ImportExtensions.test.ts`, `featureSchemas.test.ts`, `devTools/engineSchemas.test.ts`, `systemOrder.test.ts`, `debugInProduction.test.ts` (259 tests in all).
- `yarn verify:scenes` records every world's system order per stage in each baseline entry (`systemOrder`, through the test bridge; Chromium only) and fails on a difference, naming the first position that differs or the systems added and removed.
- `yarn verify:baselines` fails on debug code in the production build it measures (`devTools/verify/debugInProduction.ts`): a `_dbg__` file in `dist/assets/`, or a `_dbg__`, `core/Debug/` or `debug/*.ts` wrapper module with rendered code in any chunk. It builds with `VITE_APP_ENV=production` itself, and `--update` records nothing while there is a finding.
- `api.json` (`yarn verify:baselines`) gains each entry's export list, so the public surface is a baseline.
- Hub: the migration guide (Documentation → Migration, "Engine 4 → 5": `features`, the `__AEK_DEBUG__` define, the app's plugins as a feature and the `sideEffects` trap of a bare `import './AppECSPlugins'`, icons, TSL files loading with their scene, the scene and mesh schemas); the Documentation intro's "Importing the engine" (the 16 entries and the lint, the factories, the icons); the Quick start's "How the app starts" (`src/index.ts`, `InitEngine`'s options, the boot check). Each feature page's guide starts with "Installing it"; the ECS guide has a "Features" section; scenes and assets has the lazy TSL / PostFX loaders and "The feature manifest"; the debug suite guide has the icon registry. The ECS and toolkit walkthroughs and the coding standards' "Smallest build" follow the changes.

**Changed**

- `yarn gatherAppData` writes `src/generated/` (`generatedAppData.json`, `generatedAppFns.ts` and an `index.ts` exporting `appData`), with `aekasha` type imports. `checkVersions` counts `src/generated/` in no part. It composes the scene and mesh schemas from the engine's parts (`devTools/engineSchemas.ts`), writes each scene's `__features` (`[]` included), and a loader per TSL material and PostFX file (`() => import(…)`) instead of namespace imports. `generatedAppData.json` is otherwise byte for byte the same.
- The move map's import graph resolves the aliases, so code that imports through an entry still counts as a consumer. `moveRules.ts` maps the new files. The layout report's "Kernel → feature" has no runtime or dynamic import left (23 type-only), and the assets worker's `import()`s of its feature job modules are listed in their own section; the only feature → feature runtime imports are character → physics.
- TypeDoc and the Hub's API extraction leave the entry files out, so the API pages stay per module (until p619).
- CLAUDE.md (the three-folder split as lint rules, the ECS core, a new "Engine features" section, the data pipeline, the bootstrap flow, physics, the debug system, the build config, the commands and tests, the coding standards' "Smallest build") and `readme.md` (the examples' imports, `InitEngine`'s signature and `features`, the tree, "Public entries", "Feature modules" and "Smallest build" highlights, the icon registry, the migration guide).
- The plans that build on this stage (p608, p611, p612, p510) have a "From p607" section: what it did and left for them.
- The Hub's search index is 1.07 MB, over the build's 1 MiB warning; left for p619.

## 2026-10-10 — coding-standards-and-documentation-tooling

### Engine 4.15.1 (Afternoon)

**Changed**

- Every import used only as a type is an `import type` (`verbatimModuleSyntax`), so a type import can't load a module into the physics worker. The built bundle is the same byte for byte.
- Wall-clock reads in the physics and character code go through two `@internal` clocks: `readStatsClock` (`utils/StatsClock.ts`) for profiling (step timing, write-back latency, step-gate hold time, ray stats) and `readPhysicsWallClock` (`core/Physics/PhysicsWallClock.ts`) for the characters' game time, which p610 replaces. Same values as before.
- Types that public signatures already named are exported with a summary, so the API reference links them: `LoadSceneProps`, the toaster's `ToasterSettings`, `ToasterProps`, `ToastType` and `ToastDirection` (the module-private `Direction` until now), the input bindings' bases, the listener types (`ViewChangeListener`, `ViewFrameListener`, `SkyBoxChangeListener`, `GeometryDeleteListener`, `LSKeyListener`), `RemovalTypes` and 16 more.
- JSDoc: `@param` tags name their parameter, `@internal` is an empty tag with its reason in the summary, type parameters are `@template`, and unresolved `{@link}`s are backticks. `friction` and `restitution` document Rapier's defaults (0.5 and 0).

### Toolkit 1.4.1 (Crescent)

**Changed**

- `import type` for type-only imports, as in the engine.
- `ProjectionPattern` (`materials/triplanarProjection.ts`), the type `blendProjections` takes, is exported with a summary.

### App 1.9.1 (Preschooler)

**Fixed**

- `scene01V2`: the red wireframe sphere's spin follows the physics world's simulated time (`getPhysicsSimClock`, 2 rad/s as before), not the frames counted from the scene's first one. A load spends a varying number of frames with physics held, so the sphere was one frame off on some loads and failed the scene runner's snapshot.

**Changed**

- `import type` for type-only imports, and JSDoc fixes, as in the engine.

### Project

**Added**

- The coding standards (`hub/pages/documentation/coding-standards/`, on the Hub under Documentation): layering, the public API and `@internal`, naming, size, async and disposal, per-frame code, the smallest build, the simulation rules, type hygiene, tests and the JSDoc style, each naming the check that enforces it. CLAUDE.md has one line per rule.
- Lint rules, as errors on a clean tree: `consistent-type-imports` and `no-import-type-side-effects`, with `verbatimModuleSyntax` in `tsconfig.json`; the simulation rules (`SIMULATION_FILES` in `eslint.config.js`: no `Math.random`, `performance.now()`, `Date.now()` or `new Date` in the physics and character code, the known violations allow-listed with the plan that removes them); JSDoc's shape (`eslint-plugin-jsdoc` 63.3.3, pinned: the newest that runs on `.nvmrc`'s Node 22.13.0).
- The documentation ratchet: per folder, the undocumented exports and members may not grow. `docs.json` (format 2) lists them by name, and a failure names each new one with its file and line. `yarn verify:baselines --docs` checks only that, without the bundle build (about 1 s on a cached model), and the Stop hook runs it when the engine or the toolkit changed. `--update` refuses a grown count without `--allow-docs-drop`.
- `yarn verify:scenes --browser firefox`: the debug configurations in Playwright's Firefox (WebGL2), each probe hash compared with the Chromium baseline's; no snapshots, no baseline of its own. The first run: 72 of 72 hashes equal Chromium's, in all three physics targets.
- The Hub's API extraction runs TypeDoc's `notExported` validation (a public signature naming a type the API doesn't export; 56 found, 31 fixed, the rest listed in their review plans), and loads `typedoc-plugin-zod` 1.4.3, so a `z.infer` type shows its fields. A union's object variants get a table each. Stored search summaries are clipped at 120 characters, keeping the index under 1 MB.

**Changed**

- The hooks report lint: the Stop hook and the per-edit lint fix what they can and fail with the errors left, where before they only autofixed.
- CLAUDE.md is split: the subsystems contained in one folder (sky box, LOD, impostors, spatial index, instancing, the debug tooling, the editor views, the Hub, its generator, the asset pipeline, dev files, the verify commands, the plans) have a `CLAUDE.md` next to their code, and the root keeps a map of them. The root went from 123 kB to 44 kB. The Hub reads the nested files' `##` sections like the root's Architecture sections, and the move map scans them for moving paths.
- The move map is regenerated (`RemovalTypes` has its split target).

## 2026-10-09 — architecture-and-gameplay-contracts

### Project

**Added**

- The target architecture for the p600 refactoring (`docs/plans/_DONE_p602_architecture-and-target-structure.md`): a kernel and opt-in features installed explicitly through `InitEngine`, one `aekasha` alias root (`aekasha`, `aekasha/<feature>`, `aekasha/toolkit/*`), debug code next to its feature, a UI kit, a pure `utils/`, PascalCase module names, the generated data out of the engine, and the boundaries as lint rules. Stage B builds on these decisions; nothing in `src/` moves yet.
- The move map, `npx tsx devTools/refactor/moveMap.ts [--check]` (`devTools/refactor/`): the target layout as rules (`moveRules.ts`) applied to the tracked tree. It writes `moveMap.json` (every engine and toolkit file's target, and the app files that move, for p608's codemod), `layoutReport.md` (the import graph checked against the target layout: 101 imports the layout doesn't allow, no cycles between features) and `entryExports.json` (each documented export under its target entry point, with who imports it today). It fails on a file no rule maps; `--check` exits 1 when an output is stale. Its import graph comes from the TypeScript AST.
- The gameplay architecture contracts (`docs/plans/_DONE_p603_gameplay-architecture-contracts.md`): actors, controllers, intents, brains and actions above devices are firm (p610 builds them on the character code), and so is a seeded RNG service with named streams. Animation, game events, missions, the sequencer, weather and save games are recorded as directions. A stub plan each for what comes next: a kinematic character controller, animation and IK, vehicles, AI brains and navigation, game events, missions and save games, a sequencer with splines, and weather and mood (`p421`-`p427`). p420's NPC tiers are rewritten in these terms. Documents only: nothing in `src/` changes.
- The multiplayer viability study (`docs/plans/_DONE_p604_multiplayer-viability-study.md`): viable, with a staged path. The engine's physics worker, run in Node from a message stream recorded in the browser, reproduced 1,200 steps of `physicsTiers` bit for bit, and so did Chromium, Firefox and an Android phone, with Rapier's compat build and its deterministic one alike (which differ from each other; the engine stays on compat). Bandwidth for its 687 bodies: 45-62 kbit/s per client when only the changed bodies are sent, quantized, at 20 Hz. An authoritative server with interpolating clients is a go after the structural stage, client prediction after p500 and p610; lockstep and rollback stay possible later. Nine simulation rules the refactoring adopts now (step-index time, a seeded RNG, intents as the only input, stable ids, a plain-data transport, a headless core with `import type` across its boundary, serializable components, the simulation reading its own state at the step, one Rapier build), written into p600, p605, p606 and p610. Stubs for the network work: a headless simulation runtime, transport and replication, client prediction (`p510`-`p512`). Documents only: nothing in `src/` changes.

## 2026-10-09 — mega-refactoring-safety-net

### Engine 4.15.0 (Afternoon)

**Added**

- A test bridge for the scene runner (`debug/TestBridge.ts` → `core/Debug/_dbg__TestBridge.ts`): `?aekTest=true`, next to `?isDebug=true` or `?isProdTest=true`, installs `window.__AEK_TEST__` before the first scene load (never in a production build). `whenSceneReady()` resolves once the first scene has loaded and the physics hold is released (with the renderer's backend), `whenProbeDone({ freeze? })` with the determinism probe's report (optionally freezing in that frame), `freeze()` pauses the app and master loops and the day-night cycle, and `snapshot({ width, height })` returns a byte-exact PNG of what the canvas shows. It also runs a test clock: every frame advances 1/60 s, TSL's `time` included, so what a page shows depends on how many frames ran, not on how long they took. `TEST_BRIDGE_VERSION` is its protocol version.
- `setFixedFrameDelta(seconds | null)` / `getFixedFrameDelta()` (`core/MainLoop.ts`, debug and test): every loop frame, and physics stepping, uses that delta instead of the measured one.
- `setPhysicsInterpolationPinnedToNewest(world, isPinned)` (`core/PhysicsManager.ts`, debug and test): interpolated bodies are drawn at the newest physics snapshot, with no blend, so a still frame shows the exact step.
- `onPhysicsProbeReport` (`core/Debug/_dbg__PhysicsDeterminism.ts`): the determinism probe's report as data, not only as a log line.

**Fixed**

- ECS: an entity slot reused 4096 times gave entities that were never alive and couldn't be deleted (the stored generation outgrew the id's 12 bits). `deleteEntity` now wraps it at 12 bits; an id repeats after 4096 reuses of its slot (`docs/issues/ecs-generation-wrap-after-4096-reuses.md`).
- Scene loopers and resizers created by scene code without a scene id went nowhere on a first load (`scene01`'s sphere never turned) or to the previous scene after a switch: scene code runs before its scene is current. An omitted scene id now means the loading scene while its code runs (`setLoadingSceneId`, set by `loadScene`), and the running looper lists follow the current scene (`docs/issues/scene-loopers-registered-on-the-previous-scene.md`).

### Project

**Added**

- Unit tests: `yarn test` / `yarn test:watch` (Vitest 5.0.3, `vitest.config.ts`, Node environment). The first tests cover the ECS (entity ids and generations, storages, hooks), `deepMerge`, `CellKey`, `SkyTime`, the octahedral impostor maps, `ImpostorFormat` and the asset schemas (every gathered JSON in `src/` validates through the gatherer, and broken copies of repo assets fail at the expected field). The Stop hook runs them when `src/`, `devTools/` or `vitest.config.ts` changed. Tests are left out of the API docs.
- The scene runner, `yarn verify:scenes [--only <sceneId|glob>] [--config <name|set>] [--update] [--url <url>] [--webgl] [--headed]` (`devTools/verify/scenes.ts`, `scenes.config.ts`): every scene in four configurations (the physics worker with and without `SharedArrayBuffer` and the main thread in debug, plus prod test mode), failing on console or page errors that aren't allowed, a changed determinism hash, a snapshot over the tolerance (with a diff image), or a load that ran in another physics configuration. Its baselines are local, per backend (`.cache/verify/scenes/`); `--update` records the current run. On WSL2 it renders on WebGL2 (SwiftShader) unless `--headed`. New dev dependency `playwright-core` 1.63.0.
- `yarn verify:baselines [--update] [--no-build]` (`devTools/verify/baselines.ts`): bundle sizes per chunk and per main-chunk module group, the documented API's exports and the JSDoc coverage per folder, diffed against the committed `devTools/verify/baselines/*.json`. It fails on a chunk that grew over 1 % or 2 kB gzip, a new chunk, an added, removed or moved export, or a coverage drop.
- Both verify commands log to `.cache/verify/progress.log`, so `tail -f .cache/verify/progress.log` follows a run from any terminal.
- The Hub's `::: dev-only [title]` blocks: content only the dev server's Hub shows, left out of `yarn hub:build` before parsing (no text, TOC entry or search result). A directive gets the same with `devOnly: true`. The Quick start's "Check your changes" (the test and verify commands) and the debug suite page's "Test bridge" use it.
- CLAUDE.md: the test and verify commands, the verification every p600 refactoring plan runs, the watch command, and the test bridge. The run-aekasha-js skill points at the scene runner for checking every scene. The readme lists the new commands and `?aekTest=true`.

## 2026-10-08 — aekasha-hub

### Engine 4.14.0 (Afternoon)

**Added**

- `?startScene=<sceneId>`: next to `?isDebug=true` or `?isProdTest=true`, the page boots into that scene. It wins over the Debug tools' start scene and over the scene `src/index.ts` asks for, on the first load only. An id without its scene data and scene file warns (also as a debug toast) and loads the usual start scene. Production builds never read it. `getStartSceneQueryParam()` (`core/Config.ts`) returns it.
- Snapshots (`core/Snapshot.ts`): `takeSnapshotAsync({ width, height, scene?, camera?, postFx?, hideDebugHelpers?, transparent?, samples? })` renders a scene through a camera off screen and reads it back as RGBA8 (sRGB as the canvas shows it, top row first), for thumbnails, the Hub's scene images and save game pictures. By default it's what the canvas shows (the current view's scene and camera, through the scene's PostFX), without the viewports and with the debug helpers hidden. `snapshotToBlobAsync` encodes one as PNG, WebP or JPEG, and `readRenderTargetRGBA8Async` is its readback.
- `renderFrameNow()` (`core/MainLoop.ts`): draws the current view's frame outside the loop, after something cleared the canvas (a PostFX snapshot resizes the renderer).
- `addDebugToastWhenReady` (`debug/DebuggerGUI.ts`): a debug toast added before the debug toaster exists waits for it, for messages from the boot.

**Fixed**

- `WORKER_THREAD` physics: a `THREE.Quaternion` as a rigid body's or a collider's `rotation` reached the worker without its x / y / z / w (structured clone drops class fields), so the body spawned unrotated. It's sent as a plain object now.

**Changed**

- The texture preview's GPU readback uses `readRenderTargetRGBA8Async`.
- The engine's UI icons (`core/UI/icons/svg/`) all follow one form: a 16 × 16 viewBox, `currentColor`, the `bi bi-<name>` class and no transforms. `runtime-view`, `starttime-view` and `profiler-pulse` had their transforms baked into their paths (they look the same; the two view icons are now square, so they draw at full height), and five icons got their missing class. New `github.svg` and `three-js.svg` (not in the bundle: the Hub's brand marks).
- Bootstrap Icons' MIT licence, which most of those icons are from, is now with them (`core/UI/icons/LICENSE-bootstrap-icons.txt`), and the bundle carries its `@license` comment.

### Toolkit 1.4.0 (Crescent)

**Added**

- The toolkit's first model, the Ækasha symbol (`toolkit/models/aekashaSymbol/`, id `aekashaSymbol`): the Æ glyph of the favicon extruded with a small bevel, 1 unit high, centred and facing +z, Draco-compressed (its asset JSON keeps the pipeline's output Draco). `devTools/toolkit/buildAekashaSymbol.ts` builds the GLB from `src/public/favicon.svg`.

**Removed**

- The `checkerBoard` material (`toolkit/materials/checkerBoard.material.json` and `.tsl.ts`): a placeholder whose node functions never drew a checkerboard. Use `triplanarCheckerboard`, with its `plusSigns` static define off for plain squares (`matOverrides: { staticDefines: { plusSigns: false } }`).

### App 1.9.0 (Preschooler)

**Added**

- Example scenes for the Hub (`src/app/examples/<name>/`, named "Example: …"), each with its own camera, lights and asset ids, and `#region` markers around the code its Hub page shows:
  - `exampleQuickStart`: a hovering cube with the triplanar checkerboard material (a variant without its plus signs), a camera and two lights, the smallest complete scene.
  - `examplePhysics`: a static ground with a box, a sphere, a capsule and a cylinder dropping on it; Space drops more (the oldest go past 80).
  - `exampleToolkit`: the toolkit's Æ symbol, hovering, with the triplanar checkerboard material.
  - `exampleSkyBox`: a `DAY_NIGHT` sky box with a two-minute day; Space plays and pauses it, ← → move the time and ↑ ↓ change the speed.
  - `exampleEcs`: a `SPIN` component and its `APP_LOGIC` system (`examples/ecs/SpinComponent.ts`, `SpinSystem.ts`), registered in `AppECSRegistry.ts` and `AppECSPlugins.ts`.
  - `exampleLod`: 180 torus knots in one instanced LOD pool, the knot's generated chain then a flat octahedral impostor (baked at load).
  - `exampleDebugTab`: a scene-scoped debug tab with persisted settings the scene builds from, and a button.
  - `exampleHubHero`: the Hub homepage's render, a `SPACE` sky box, a large toolkit asteroid in an emissive ring, smaller ones turning beside it, and a bloom PostFX. It has no Hub page.
- `createExampleHud` (`examples/exampleHud.ts`), the examples' HUD line.
- A scene-scoped "Hub" debug tab (`examples/_dbg__exampleHub.ts`) for every scene under `src/app/examples/` and for `lodShowcase`, with **Save Hub image**: a snapshot of what the canvas shows (1600 × 1000, the hero 1560 × 960) written next to the scene as `<sceneId>.hub.png` through the dev files (downloaded, with the path to put it at, without them). The Hub images of every example are saved.

**Changed**

- The `testECS` scene no longer lists the removed `checkerBoard` material.
- `src/app/physicsTest.ts` marks its dynamic box code as the region `dynamic-box` (a comment only), which the Hub's "Code blocks" page includes. Renaming the region breaks that page.

### Project

**Added**

- The Ækasha Hub: the engine's instructions, examples and documentation as a static site, with its sources in `hub/` and its generator in `devTools/hub/`. This first version is the site itself, its code blocks, its search, the API documentation, the examples, the feature pages and the homepage's content.
  - Pages: a folder under `hub/pages/` per URL, with an `index.html` (the title and the `aek:` menu metadata in its `<head>`, the page's markup in its `<body>`) and a Markdown file for each of its slots. The nav is built from the pages' metadata, at build time.
  - Markdown (markdown-it): heading anchors and an "On this page" table of contents, `hub:` links between pages that are checked at build time (a dead link or `#hash` fails the build with its file and line), `::: tip|note|warning|danger` callouts and a directive registry for later ones, and images converted to WebP.
  - The design shell: a top nav with dropdowns, breadcrumbs, a footer, a dark and a light theme (saved, else the system's), a mobile menu, keyboard navigation, self-hosted Inter and Lucide icons, the Hub's own favicons (the Æ in its accent blue, in `hub/_assets/favicons/`; the app's stay as they were), and a homepage with a hero and the slots for its later content.
  - Generated sections: Issues (a page per `docs/issues/*.md`, listed by status) and Version (the engine, toolkit, app and project versions and the build, then the whole `CHANGELOG.md` with an anchor per entry).
  - Code blocks, highlighted by shiki when the Hub is built (no highlighter in the pages), in a dark and a light theme of the Hub's own: line numbers, line highlights (`{3,5-7}`), diff, focus, error and warning lines (shiki's `// [!code …]` comments, removed from the page), a title and language badge, a copy button that copies the clean source, `wrap`, `collapse` (by itself above 30 lines), `::: code-group` tabs, and highlighted inline code (`` `fn()`{ts} ``). The Documentation section's "Code blocks" page is the reference.
  - Snippet includes: `<<< path/from/repo/root.ts#region` shows a file's region (or the whole file, or `#L10-L24`) as a code block, so a page shows the real code. Regions are marked with `#region name` / `#endregion name` comments in the source. A missing file or region fails the build with the page and line, and in dev an edit to an included file reloads the pages that show it.
  - Search (⌘K, Ctrl+K or `/`): a dialog over a minisearch index of every page's sections, built with the Hub, with prefix and typo-tolerant matching, results grouped by section with their breadcrumbs and the matches marked, and the closest page titles when nothing matches. The search code and the index load on first use. `yarn hub:build` prints the index's size, and warns over 1 MB.
  - Documentation: the engine's and the toolkit's API reference, generated from their JSDoc by TypeDoc and rendered in the Hub's own style (`devTools/hub/api/`). A page per folder and per module, each export with its kind, its highlighted signature (its types linked to theirs), its comment, parameter and property tables (object types as nested rows), badges (optional, readonly, deprecated, internal, …), defaults, examples and a link to its source line (GitHub at the build's commit; in dev, the file in your editor). Undocumented exports are listed as "No description", and the landing page shows each folder's coverage, a summary per module and an A-Z index of every export. The `_dbg__*` debug implementations and the generated app data aren't part of it.
  - `api:` links on any Hub page (`[loadScene](api:loadScene)`, `api:ECSWorld.addSystem`, `api:PhysicsAPI.createRigidBody` for a name two modules export), checked at build time: an unknown name fails the build and suggests close ones, an ambiguous one lists the candidates. A JSDoc `{@link X}` lands on the same anchor; one that doesn't resolve is shown as text, with a warning at its line.
  - Search finds every module, export and class or interface member by name, with its kind and module.
  - The TypeDoc model is cached in `.cache/hub/typedoc.json` and reused while the engine's and the toolkit's sources are unchanged. In `yarn dev`, an engine or toolkit save rebuilds nothing: the next API page opened shows "Rebuilding the API documentation…" while TypeDoc runs in a child process, then reloads into the new page. Other Hub pages don't wait for it.
  - Examples: a page per example scene (Quick start with the dev environment set-up, Physics, Toolkit, Sky box & day-night, Custom component & system, LOD & instancing, Your own debug tab), each showing the scene's own code through its regions, and the Examples page listing them as cards.
  - `::: scene <sceneId>` panels: the scene's Hub image, the directive's text, and in `yarn dev` "Open in debug" / "Open in prod test" buttons (`?startScene`); the public Hub shows a note on running it locally instead. An unknown scene id fails the build, a missing image warns.
  - `::: cards <page path>`: a card per child page (its image, else its icon, its label and description). A page's image is `aek:image` in its head, a scene's Hub image (`scene:<sceneId>`) or an image file. Scene images are converted to WebP at the sizes the layout uses, and in `yarn dev` saving one rebuilds the Hub by itself.
  - The homepage hero is the engine's render (`exampleHubHero`'s Hub image), through `<img data-aek-scene="<sceneId>">`.
  - Features: a page per feature (Rendering, ECS, Physics, Scenes and assets, Asset optimization, Sky box and day-night, LOD and impostors, Spatial index, Viewports and views, Debug suite, Characters, Toolkit), each with a summary, how it works with the real code, its key APIs as `api:` links, the issues that affect it, its example scene, and "Read more" links to the technique docs. The Features page lists them in four groups (Core, World, Performance, Tools).
  - `::: cards` filters: `featured` (pages with `aek:featured`) and `group=<name>` (pages with that `aek:group`).
  - `repo:` links (`[budgets](repo:docs/techniques/asset-optimization.md#budgets)`): a file in the repo, checked with its `#heading` or `#L<line>`, linking GitHub at the build's commit (in `yarn dev`, the file in your editor).
  - `aek:covers` names the CLAUDE.md Architecture sections a feature page covers, and `::: claude-md` links them in `yarn dev` only. `yarn hub:build` checks the coverage: a name CLAUDE.md doesn't have fails the build, and an Architecture section without a feature page is a warning, unless `hub.config.ts`'s `coverageIgnore` lists it as not a feature.
  - The homepage's content: the engine's description from `package.json` beside the hero, the four featured features as icon columns and three featured examples (Quick start, Physics, Toolkit) as image cards, "What's new" from `CHANGELOG.md`'s latest entry (its date, branch and each part's version and codename, linked to the entry on the Version page), and quick links to the Documentation, Examples, Issues and GitHub. The quick start is its own page under Examples.
  - The changelog on the Version page is left out of the search index, which was over 1 MB with it.
- `yarn dev` serves the Hub at `/hub/` (`devTools/hubPlugin.ts`, dev server only; `AEK_HUB=false` turns it off). It builds on the first request, rebuilds on every save under `hub/` and in its other sources, and refreshes only the open Hub tabs whose page changed (a stylesheet change without a reload). It never reloads the app's tabs. A page with an error is served as an error page with the file and line, and comes back by itself when it's fixed.
- `yarn hub:build [--out <dir>] [--no-api]` builds the public site into `dist-hub/`: relative links (it works at a domain root and under `/hub/`), a `404.html`, a Netlify `_headers` file, and `?v=<content hash>` on every asset. An error fails it. `--no-api` skips the API documentation (no TypeDoc run, `api:` links and `hub:` links to API pages unchecked) for fast content work. `yarn hub:preview [--base /hub/]` serves the build as a static host would.
- The Hub's GitHub and Three.js marks: a GitHub link in the header's tools, the icons on the footer's GitHub and Three.js links (with Rapier, now links too), and the GitHub mark on the API pages' source links in the public build. The GitHub mark is Bootstrap Icons': the Hub ships its licence (`_assets/icons/LICENSE-bootstrap-icons.txt`) next to Lucide's.
- `docs/techniques/hub-authoring.md`: how to write Hub pages, their code blocks, snippet includes and region markers, `api:` links, scene panels, cards and Hub images, and what search indexes.
- `devTools/toolkit/buildAekashaSymbol.ts` (`npx tsx`): builds the toolkit's Æ symbol GLB from the favicon's glyph. New dev dependency `linkedom` 0.18.13 (its `DOMParser` for three's `SVGLoader` in Node).
- CLAUDE.md: the Hub's section (the feature pages, `aek:covers` and the coverage check among it), the issue-file convention (`**Title:**` on line 1, then `Key: value` lines with `Status:` first), the rule that a change to an engine or toolkit feature or public API updates its Hub content in the same branch, that a `#region` marker in engine, toolkit or app code is a Hub include (renaming it breaks a page), `?startScene`, snapshots, the example scenes and their Hub tab, and the toolkit's model.

**Changed**

- `yarn build` and `yarn build:test` also type-check `hub/` (`tsc -p hub`) and build the Hub into `dist-hub/` at the end. `AEK_HUB=false` skips the Hub build, and `AEK_HUB_IN_DIST=true` also copies it into `dist/hub/` (off by default).
- The project metadata (versions, codenames, packages, build commit and time) is built by `devTools/projectMetadata.ts`, shared by `vite.config.ts` and the Hub. `__PROJECT_METADATA__` and `index.html`'s placeholders are unchanged.
- The Stop hook runs on changes in `hub/`, `devTools/` and `vite.config.ts` too, and type-checks `hub/`. ESLint ignores `dist-hub/`.
- The repository was renamed `JarSeal/aekasha-js`: `package.json`'s `repository` fields, the readme's and the Hub's clone commands and its GitHub links point to it.
- `tsconfig.json`'s `typedocOptions` document `src/_engine/**/*.ts` and `src/toolkit/**/*.ts` without the `_dbg__*` debug implementations and `generatedApp*`, so `yarn docs` lists what the Hub's Documentation does (the bare `**` globs also matched SVGs, SCSS and JSON, a TypeDoc warning each). `yarn docs` itself is unchanged and stays as a fallback.
- New dev dependencies: `markdown-it` 14.3.1, `@types/markdown-it` 14.1.2, `shiki` 4.5.0, `@shikijs/transformers` 4.5.0 and `minisearch` 7.2.0.

## 2026-10-08 — finalize-impostor-billboard-lod

### Engine 4.13.0 (Afternoon)

**Added**

- Exported impostors: an impostor can be baked once in the debug build, written into the repo, and loaded by a scene instead of baked at load. Both kinds export (octahedral and cross-quads).
  - The `*.impostor.json` asset type (`schemas/impostorSchema.ts`, `kind: "OCTAHEDRAL" | "CROSS_QUADS"`): the atlas id, the layout the bake used, `alphaTest`, the resolved shading, `surfaceDepth` (octahedral) or `normals` (cross-quads), a format version and a fingerprint of the source. Written by the export, not by hand.
  - A scene JSON's `impostors: [id]` loads the listed impostors' atlas slots with the scene's textures. `generateOctahedralImpostor` / `generateCrossQuads` called with a listed `id` then build from the export: no bake, and the export's layout, shading and flags win over the call's options. An impostor that isn't listed, or whose export is of another format version or didn't load, bakes as before (with a warning when it's listed).
  - Stale exports: in the debug env, using an export hashes the call's geometry, material and resolved options (`getImpostorSourceHash`) and warns when they no longer match the export's fingerprint. The export is used anyway; re-exporting it is the fix. Production skips the hash.
  - The bake and the build are split: `bakeOctahedralImpostorAtlases` / `bakeCrossQuadsAtlases` bake into unregistered targets, and `buildOctahedralImpostor` / `buildCrossQuads` build the quad (or planes) and the material from a layout and two atlases, with `vOrigin: 'TOP' | 'BOTTOM'` (a bake's render target against a loaded KTX2's v-up atlas).
  - `IMPOSTOR_EXPORT_FORMAT_VERSION`, the kinds and their atlas slots (`getImpostorDefSlots`) in `core/Lod/Impostors/ImpostorFormat.ts`; the impostor registry (`getImpostorRecord`, `getImpostorRecords`: every impostor generated this session, baked or loaded, with its bake time).
  - `AppConfig.lod.impostorExportDir` (default `src/app/impostors`): where a new export is written. A re-export writes where the impostor's files already are.
- Texture atlases: `slots.<name>.image`, a ready-made image of the whole layout (the slot isn't composed from its cells; every cell needs a `rect`), and `mipChain: "FULL"`, every mip level down to 1 × 1 instead of stopping where cells would mix. `TextureAtlasSlotInfo` gets `mipChain` and `fromImage`.
- Alpha-coverage-preserving mips: `optimize.alphaCoverage` on a `*.texture.json` or an atlas slot (the material's `alphaTest`, 0-1) scales each mip level's alpha so the share of it passing that cut stays level 0's, so thin alpha-cut features (an impostor's trunks and edges, leaf cards) don't break up with distance. Refused on a `normal` or `data` slot (their alpha isn't coverage). `AlphaCoverageSchema` and `NON_COVERAGE_SLOTS` in `schemas/assetsConfigSchema.ts`.
- Debug: the LOD tab's Impostors folder lists the impostors generated in the scene (kind, baked or loaded from its export, export state: not exported, up to date, stale or another format; atlas size, bake time) with Export / Re-export and Export all. An export bakes again from the impostor's source, reads the atlases back and writes the `*.impostor.json`, the `*.textureAtlas.json` and the PNGs in one dev files batch, and the gather's result is shown as a toast after the reload. The albedo slot gets `alphaCoverage` at the impostor's `alphaTest`. Without the dev files (a LAN device, `AEK_DEV_FILES=false`, no dev server) it downloads the files and lists the paths to put them at.
- The Assets tab's atlas slot info shows the mip chain and whether the slot is a ready-made image.

### App 1.8.0 (Preschooler)

**Added**

- The `lodShowcase` scene: the LOD system lane by lane, each lane running away from the start camera with an object in every level band (placed from the levels' screen sizes, `lodShowcase/layout.ts`), so every level of every lane is on screen at once, under the `dayNight` sky box held at 15:00. Left to right: an instanced tree pool ending in exported cross-quads and a cull fade; hand-made levels in a `*.mesh.json` (sphere geometries in `*.geometry.json`, the mesh's `lod` and `fadeSeconds`); a 16k-triangle torus knot with an `AUTO` lod, its chain simplified at load; the same knot as an instanced pool, its chain's levels then an exported flat octahedral impostor (cheaper than the chain's 982-triangle last level); largeWorld's rock as a baked and an exported impostor beside the mesh; and static instance cells (one `InstancedMesh` entity per cell) that swap and fade as a whole. A later LOD plan adds a lane with a module and a list entry.
- The scene's "LOD demo" debug tab: camera stops (the start view, overhead, and both sides of every lane's level switches and cull), a dolly down the lanes and back, the time of day, each lane's entities per level and triangles, and buttons to the LOD tab and the profiler. Only the camera stop is saved.
- Exported impostors for the scene: `lodShowcaseTreeCross` and `lodShowcaseKnotImpostor` (`src/app/impostors/`).

**Changed**

- largeWorld loads its rock and tree impostors from their exports (`src/app/impostors/`, listed in `largeWorld.scene.json`'s `impostors`): no bake at load (the scene loads in about 1,385 ms against 1,450 ms), and the atlases take about a quarter of the GPU memory (UASTC KTX2: 1.0 MB against 4.0 MB per rock atlas).
- largeWorld's impostor exports are re-exported with `alphaCoverage` on their albedo atlases: the trees' cross-quads no longer thin out at their switch distance (their area against the mesh they replace went from 0.86 to 0.94 on average; the runtime bake's is 0.99), and the rocks look as before.
- The `textureAtlases` scene gets a third test atlas, `p299TestAtlasImage`: a ready-made two-slot image with a full mip chain, each slot and cell drawn at every level. Its albedo slot uses `alphaCoverage`.
- `p341AlphaCutTest`, a test texture for `alphaCoverage` on a plain texture (thin twigs, a fence and grass blades; in no scene).

### Project

**Added**

- The asset pipeline builds atlas `image` slots (the image's size checked, no composition) and `mipChain: "FULL"` chains (exact 2 × 2 box, then area-filtered past an odd size). The cache key changes only for atlases that set them. A run labels such a slot "N cells in an image, full chain".
- The asset pipeline builds `alphaCoverage` textures and atlas slots (`devTools/assetPipeline/alphaCoverage.ts`): level 0's coverage measured at the cut with 4 × 4 bilinear sub-samples per texel on the 8-bit alpha, then each later level's alpha scale found by bisection, per cell on the levels the padding keeps apart and over the whole image past them. Each level is halved from the unscaled one. A plain texture with it builds its own box-filtered chain (`ktx create --levels`) instead of `--generate-mipmap`, measured on the source before `maxSize`. The cache key changes only for assets that set it (with `ALPHA_COVERAGE_VERSION`), and a run labels them "alpha coverage 0.5".
- The gatherer validates `*.impostor.json` files (their atlas must exist, have the slots the kind reads and be the layout's size) and expands a scene's `impostors` into the definitions on its generated data and the slots into its `textures`. An impostor of another format version is left out with a warning.

## 2026-10-07 — dev-server-implementation

### Engine 4.12.0 (Afternoon)

**Added**

- Dev files (`debug/DevFiles.ts`, implementation `core/Debug/_dbg__DevFiles.ts`): debug tooling writes files into the repo while `yarn dev` runs, through the dev server's file routes (see Project). Debug env with the dev server only; in a build, or with the routes off, it reports itself unavailable.
  - `getDevFilesStatus()`: whether this page can write and why not (`NOT_DEBUG_ENV`, `NO_DEV_SERVER`, `UNREACHABLE`, `NOT_ENABLED`, `NOT_LOCAL`, `NO_TOKEN`), with the server's settings. It never rejects.
  - `writeDevFiles(writes)`: a batch of `{ path, json }`, `{ path, blob }` and `{ path, saveData: { sceneId, entry } }` writes that all land or none does. Each has an optional `expectedHash` (the hash `readDevFile` returned; `null`: the file must not exist yet), and resolves per file with `created`, `updated` or `unchanged`. A refusal rejects with `DevFilesError` and its code (`CONFLICT` with the hashes on disk, `INVALID_SCHEMA` with the gatherer's issues, …).
  - A `saveData` write puts a save entry first in an asset JSON's `__saveData[sceneId]` (the older entries after it), stamped with the engine, toolkit and app versions and the date. It keeps `getDevFilesSaveHistorySize()` entries for that scene, and an entry equal to the latest one is `unchanged`.
  - `readDevFile(path)`: the bytes, the hash and, for a `.json`, the parsed value; `null` for a missing file.
  - `encodePNG(source, { flipY? })`: `ImageData`, an RGBA8 buffer or a canvas to a PNG `Blob`. Its own encoder keeps a fully transparent pixel's colour (a canvas loses it to premultiplied alpha), for atlases read back from render targets.
  - `onDevDataGathered(fn)`: how the gather after a write went (`done` / `failed`, the changed files, asset errors, whether the page reloads), before the reload. The reload waits up to 2 s for `fn`'s promise.
- `AppConfig.devFiles.saveHistorySize` (default 20): the save entries a save keeps per scene; -1 keeps every entry, 0 turns saving into `__saveData` off. Always 0 outside the debug env.
- The Debug tools tab's "File server" folder: whether this page can write files (on, LAN too, off, or unavailable and why), the save history size (overrides the config's in this browser, saved once changed) and what it means.

### App 1.7.0 (Preschooler)

**Added**

- `src/CONFIG.ts` sets `devFiles.saveHistorySize` (20).

### Project

**Added**

- The dev file server (`devTools/devFilesPlugin.ts`, `devTools/devFiles/`), part of `yarn dev` and never in a build. It serves routes under `/__aek/files/`: `status`, `read`, `stage` (a raw upload, kept 10 minutes) and `commit`.
  - Security: a token per server start in `index.html`, a `Host` and `Origin` check, and writes from the server's machine only. `AEK_DEV_FILES_LAN=true` allows the LAN (a phone under `yarn dev:https`); `AEK_DEV_FILES=false` turns the routes off.
  - Paths: only in `src/app/`, `src/toolkit/` and `src/public/` (not the pipeline's `aek-assets/`, `draco/` or `basis/`). No dot folders and no symlinks out; `.json` and image files only, 32 MB per file and 128 MB per batch.
  - JSON is validated against its gathered schema and written Prettier-formatted.
  - A commit writes through temporary files and renames, restores every file on a failure, and keeps the last 20 commits' backups in `.cache/dev-files/backup/`. A file whose bytes don't change isn't written.
  - Save entries are written on the server, which stamps the versions from `package.json` and trims the scene's list.
- `npx tsx devTools/devFiles/selfCheck.ts`: the dev file server's self-check. It starts its own dev server, or runs against one with `--url`, and covers every refusal, rollback (forced rename failures included) and save entry case, the last ones through a real gather.
- The scene gatherer's dev server plugin sends the custom HMR event `aek:gather` before each reload, and ignores a commit's temporary files. `gatherAppData.ts` exports `validateGatheredJson` and `hasGatheredSaveData`.

**Changed**

- `vite.config.ts`: `server.fs.strict: false` is now `server.fs.allow: [<repo root>]`. With the dev server on the LAN, any device could read any file the user can through `/@fs/`; now only the repo is served.

## 2026-10-07 — impostor-billboard-lod

### Engine 4.11.0 (Afternoon)

**Added**

- Cross-quad impostors (`core/Lod/Impostors/CrossQuads.ts`): `generateCrossQuads(geometry, material, opts?)` bakes an object into two or three intersecting alpha-cut planes through its vertical axis, a far LOD level for vegetation. It returns a registered `{ geometry, material, albedo, normal }`, which goes straight into `createInstancedLodPool`'s last level.
  - The bake renders the object (a per-group material array works) from each plane's direction with an orthographic camera fitted to its bounds, into one albedo atlas (sRGB) and one normal atlas, with mipmaps. Transparent texels take the nearest opaque colour, so filtering and mips leave no dark fringes.
  - Nothing is lit in the bake: the impostor material shades with the scene's lights, shadows and environment at runtime, with each texel's baked normal. It uses the shading model of the source material drawing the most triangles (Phong, Lambert, unlit, else standard). The planes are double-sided, cast alpha-cut shadows, and a plane seen from behind is lit correctly.
  - Options: `id` (default `${geometry id}#crossQuads`), `planes` (2 or 3, default 3), `frameSize` (default 128), `gutter`, `alphaTest`, `normals` and `shading`. Its assets are owned by the loading scene and released with it; a later call with the same `id` returns them while they're registered.
  - The bake helpers both kinds of impostor share (bake materials, frame and atlas targets, the dilating copy, the shading model pick) are in `core/Lod/Impostors/ImpostorBake.ts`.
- Octahedral impostors (`core/Lod/Impostors/OctahedralImpostor.ts`): `generateOctahedralImpostor(geometry, material, opts?)` bakes an object from a grid of directions on a sphere into two atlases, and draws it with one quad per instance that faces the camera from any angle, overhead included. A far LOD level for rocks, buildings and anything seen from above. It returns a registered `{ id, layout, geometry, material, albedo, normalDepth }`, which goes into `createInstancedLodPool`'s last level (or onto a plain mesh).
  - The atlases hold albedo and coverage, and the object-space normal with the depth in alpha; never light, so the impostor is lit by the scene's lights, shadows and day-night cycle at runtime. `hemi: true` bakes the upper hemisphere only, for objects never seen from below: twice the frames per direction.
  - The material blends the three frames nearest to the view direction with barycentric weights, each sampled where the pixel's view ray meets the object's surface (a depth parallax), so the frames line up and nothing pops as the camera orbits. A hemi impostor seen from well below the horizon draws its horizon frames flat.
  - Shadows: in the shadow pass the quad faces the light and casts the silhouette seen from it. The impostor writes its surface's depth in both passes and receives shadows on that surface, so it meets the ground and shadows itself like the mesh. `surfaceDepth: false` draws the flat quad and receives no shadows instead: about a quarter of the GPU cost where impostors cover many pixels, for objects standing on the ground.
  - Options: `id` (default `${geometry id}#octahedral`), `frames` (2-32, default 12), `hemi`, `frameSize` (default 64), `gutter`, `alphaTest`, `shading` and `surfaceDepth`. Owned by the loading scene, and a later call with the same `id` returns the registered assets, like cross-quads. It gets `enableLodDither` from the pool like any level material, so switching to and from it cross-fades.
  - The octahedral maps and frame bases, on the CPU and in TSL (`Octahedral.ts`), and the material's nodes (`createOctahedralImpostorNodes`, `createOctahedralImpostorQuad` in `OctahedralImpostorMaterial.ts`) are exported for custom materials.
- Dithered LOD cross-fades (`core/Lod/LodFade.ts`): a level change, and hiding or showing at `cullScreenSize`, no longer pops. For `fadeSeconds` both levels are drawn and dissolve into each other through a screen-space dither. Everything stays opaque, so there's no sorting, and shadows and post effects work as before. Shadows dither with the same split, so they don't darken during a fade.
  - `fadeSeconds` on a `LodDef` (and `lod` in `*.mesh.json`, scene mesh overrides, `AUTO` LODs and `createInstancedLodPool`'s `lod`), else `AppConfig.lod.fadeSeconds` (default 0.25), changed at runtime with `setLodFadeSeconds` / read with `getLodFadeSeconds`. 0 switches at once and leaves the level materials undithered.
  - Instanced LOD pools fade per instance: during a fade the instance is in both level meshes, so a fade adds no draw call. Plain meshes and `InstancedMesh` entities draw the outgoing level through a temporary copy of the mesh for the fade. Skinned meshes don't fade.
  - `lodDither(fade)` (a TSL mask for custom node materials), `enableLodDither(material)` (pools and LOD meshes call it on their level materials; it keeps an existing `maskNode`), `createLodFadeAttribute(mesh)` and `setLodObjectFade` / `clearLodObjectFade`.
  - `TAG_LOD_TRANSITIONING` (runtime only) marks a fading entity, and `lodFadeSystem` runs right after `lodApplySystem`, over the fading entities only (about 0.3 ms for 3,000 fading pool instances). `LodFrameStats` gets `fading` and `fadeMs`.
  - `LodTarget`: `applyLevel` and `setCulled` get a `fade` flag, and a target fades when it has the new optional `setFade(entityId, world, progress)`. Existing targets keep switching at once.
  - Debug: the LOD tab's Fades folder (a global fade seconds override and a time scale for slow motion, `setLodDebugOptions`'s `fadeTimeScale`), the fading count in its stats and rows, and the LOD window's fade state, progress and duration.

**Changed**

- LOD changes cross-fade by default (0.25 s). Set `AppConfig.lod.fadeSeconds: 0` (or a LOD's `fadeSeconds: 0`) for the old instant switch.

### App 1.6.1 (Preschooler)

**Changed**

- largeWorld's trees get a third LOD level, cross-quads, below a screen size of 0.032 (about 180 m from the overview camera); level 1 now ends there.
- largeWorld gets 300 rocks in an instanced LOD pool: a toolkit asteroid (500 triangles), the same rock at 80 triangles from a screen size of 0.05 (about 50 m) and a hemi octahedral impostor below 0.025 (about 100 m), a third of each in the ground.
- largeWorld also lists the `dayNight` sky box (its default stays `basicSkybox`). While a sky box with a sun light is active, the scene's own sun and ambient light are off, so its night falls on the whole scene.

## 2026-10-06 — physics-simulation-tiers

### Engine 4.10.0 (Afternoon)

**Added**

- Physics simulation tiers (`core/PhysicsTiers.ts`, types in `Physics/PhysicsTierTypes.ts`): a dynamic body made by `createPhysicsEntity` can be `FULL` (simulated as created), `STATIC` (switched to `FIXED`: it still collides, but nothing moves or wakes it), `DISABLED` (out of the broad phase, contacts and queries; pose and velocities kept exactly) or `REMOVED` (the body and its colliders leave the physics world and free their transform-buffer slot; the entity and its visual stay).
  - `requestPhysicsTier(entityId, tier, world?)` applies at the start of the next `APP_PHYSICS_STEP` sub-step, so a request from a step system or scene-load code is deterministic; requests made before then collapse into the latest. It returns `false` (with a debug-env warning) for a character, a body not yet created, or one not created `DYNAMIC` by `createPhysicsEntity`. `getPhysicsTier(entityId, world?)` returns `{ tier, pending, inFlight }`.
  - `STATIC` and `DISABLED` move the entity to `BODY_STATIC` (no per-frame sync or interpolation). `REMOVED` takes its bucket and `COLLIDER` components away, and `world.setTransform` moves only its visual until it's back.
  - Bodies connected by impulse joints change tier together; `REMOVED` is refused for a body with joints.
  - A `REMOVED` body keeps its ids and proxies, so app references to it and its colliders, collider event callbacks and later collider changes survive. A body at rest comes back exactly as if it had never left. A moving one keeps its pose, velocities and sleep state, but Rapier's contact and solver state starts over. In `WORKER_THREAD` mode a full transform buffer refuses the return: the entity stays `REMOVED` and a `PhysicsCapacityError` is logged.
  - Engine side: `detachRigidBody` / `reattachRigidBody` (plus `*Sync`, `PhysicsAPI.ts` and `EngineRapier.ts`) and the worker requests `RIGID_DETACH` / `RIGID_REATTACH`.
- The physics tier distance policy (`core/PhysicsTierPolicy.ts`): `setPhysicsTierPolicy({ rings, focus?, hysteresis?, cadence?, interval?, sceneId? } | null, world?)`. Each member gets the tier of the ring around the focus it's in (default focus: the world's main camera; or a position, or an entity id), with hysteresis moving out (default 0.15) and a joint group taking its nearest member's tier. A refused tier isn't requested again until the entity's ring changes.
  - `cadence: 'STEPS'` (default) measures the members and the focus on fixed steps that are multiples of `interval` (default 10) and decides `interval` steps later, so with a deterministic focus a scene plays out the same on every load and in both worker targets. `focus` gets the step index. `'FRAMES'` runs every `interval` frames at `APP_LOGIC` from the members' `TRANSFORM` positions.
  - Members: `createPhysicsEntity`'s `tierPolicy` option (the new `PhysicsEntityOpts`), or `setPhysicsTierPolicyMember(entityId, member, world?)`.
  - `getPhysicsTierPolicy`, `getPhysicsTierPolicyStatus` (cadence, interval, last measured step, pending measurements), `setPhysicsTierPolicyFrozen(frozen, source?, world?)` (each source freezes on its own), `isPhysicsTierPolicyFrozen` and `getPhysicsTierPolicyFreezeSources`. A policy with `sceneId` is removed when that scene exits.
- Step plumbing (`PhysicsAPI.ts`):
  - `getPhysicsSubStepIndex()`: inside an `APP_PHYSICS_STEP` system, the index of the fixed step about to run (a write made in step `k` shows in the snapshot stamped `k + 1`), else -1.
  - `addPhysicsStepGate(step)` returns a release function: no sub-step at or past `step` runs while it's held (several gates: the lowest holds). It also cuts the frame's batch it was added in. Time keeps accumulating while it holds (at most `maxSubSteps` steps of it) and is caught up after. A new physics world drops every gate. `getPhysicsStepGateStats()` counts the holds and their time.
  - `readBodyPositionsAtStep(ids)` / `readBodyPositionsSync(ids, out)`: body positions read right before the current step runs, the same values in both worker targets (also for a `REMOVED` body; NaN for an unknown id). Engine side `readBodyPositions` and the worker request `RIGID_READ_POSITIONS`.
- `getPhysicsBodyCapacity()` (`WORKER_THREAD`: transform-buffer slots used, max and refused creates) and `getLastPhysicsBodyActivity()` (awake and sleeping dynamic bodies, measured with the step stats, in the worker too).
- `getPhysicsBodyOwner(rigidBodyId)` (`PhysicsManager.ts`): the entity, world and created rigid type of a `createPhysicsEntity` body. `hasJoints()` and `forEachJointBodyPair(fn)` (`PhysicsAPI.ts`).
- `setBodyMovedListener` / `setBodyMovedObserver`: told about every `setTranslation` / `setRotation`, so a body moved directly reaches its entity's transform when it isn't synced every frame.
- Physics API debug tab:
  - "Bodies (live)": slots used / max, refused creates, awake and sleeping dynamic bodies.
  - "Simulation tiers (live)": counts per tier, pending and in-flight transitions, the policy's rings, cadence and state, its last measured step, measurements waiting for their step, step gate waits, and a "Freeze tier policy" toggle (its own freeze source, session only).
- Collider wireframes have two more colour states, `tierDisabled` and `tierStatic`, which lead the priority list (`PhysicsWireframeColors` in `AppConfig.debugPhysicsWireframe`, the tab's palette and the per-entity overrides).

**Changed**

- Fixed bodies take no transform-buffer slot in `WORKER_THREAD` mode, and `physicsToTransformSystem` no longer syncs `BODY_STATIC` every frame: a fixed body moved by `world.setTransform` or a direct `setTranslation` / `setRotation` is synced when it moves. A body whose pose didn't change no longer marks its transform dirty, so a sleeping body costs one pose read and compare per frame.
- `ECSWorld.setTransform`, `setVelocity` and `setDisabled` treat an entity with a physics tier as dynamic, and `setDisabled` keeps a `DISABLED`-tier body disabled.
- Determinism probe: an entity in a tier other than `FULL` hashes its tier too (scenes without tiers keep their hashes), and a `REMOVED` one its transform. While armed it freezes `FRAMES` tier policies; a `STEPS` policy keeps running, so the probe tests it.
- The `runtime` view icon is redrawn.

**Fixed**

- A full transform buffer (`maxBodies`) threw in the worker, the create never settled and a scene load hung. A create is now refused: `createPhysicsEntity` removes what it made and rejects with a `PhysicsCapacityError`, and `CREATE_RIGID_BODIES` is all or nothing.

### App 1.6.0 (Preschooler)

**Added**

- The `physicsTiers` demo scene (`physicsTiers.ts`): 686 crates in 49 piles on a 600 m ground, every crate in a `STEPS` tier policy (rings `FULL` 40, `STATIC` 90, `DISABLED` 160, `REMOVED` beyond) around a kinematic plough ball that mows a serpentine through the piles on fixed steps. Crates are tinted by tier and the rings are drawn around the plough. `C` switches between the overview and a chase camera. A visit plays out the same every time, in both worker targets.

## 2026-10-06 — editor-creator-view

### Engine 4.9.0 (Afternoon)

**Added**

- Views (`core/ViewManager.ts`): a view is what the whole canvas shows and what the main loop ticks. The built-in **Runtime** view is the loaded scene; editor views are registered by debug modules with `registerView({ id, title, icon, orderNr?, scene, getCamera, getCameraRig?, onEnter?, onExit?, mainUpdate?, update?, toggleDrawer? })` and switched with `setActiveView(id)` (calls run one after another; a failed `onEnter` returns to the Runtime view and resolves `false`). Also `unregisterView`, `getViews`, `getActiveViewId`, `getActiveView`, `getActiveViewCamera` and `isRuntimeViewActive`.
  - While an editor view is active the scene is suspended: no ECS stage of any world, no scene looper, no held keys and no physics step run, and `getElapsedTime()` stands still. Physics resumes without catching up, so a visit to an editor view keeps a scene deterministic. The loop runs the view's `mainUpdate` and, while it plays, its `update`, then renders its scene and camera (no PostFX) with the viewports on top.
  - `toggleViewPlay()` / `isViewPlaying()`: the active view's own play flag (in the Runtime view, the app loop's). The pause button and F7 call it.
  - `addViewFrameListener(fn, 'BEFORE_UPDATE' | 'AFTER_RENDER')` for debug tools that must run in every view (the axes gizmo, the env ball and the profiler's samplers use it), and `addViewChangeListener`.
  - The active view and each view's play flag are saved (`AEK_debugViews`), and `restoreSavedView()` switches back to the view after a refresh.
  - `renderFrameWhileMasterPaused()` (`MainLoop.ts`) renders one frame, so a switch shows the new view while the master loop is paused.
- A view tools group in the top on-screen row, left of the play group: Runtime, then each editor view, with a toast on every switch. It shows only when an editor view is registered. New icons: `runtime` and `material`.
- Editor view rules for the rest of the debugger:
  - Input: `setAppInputsSuspended` (`Input/InputState.ts`) stops mouse, touch, held keys and every key binding without `isDebugKey`, which the engine's debug keys and the CONFIG.ts `debugKeys` have. A scene load doesn't lift it.
  - HUD: `<body>` gets `aekEditorView` and `aekView_<id>`, and the scene's HUD is hidden as it was. `KEEP_IN_VIEWS_CLASS` (`core/HUD.ts`) keeps an element (the top row, undo/redo, stats, the toaster, the viewports layer, debug dialogs), and a draggable window kind registered with `keepInViews: true` (the profiler) is kept too.
  - The scene drawer keeps its open state while a view is active (`setDrawerSuspendedByView`) and leaves `debugDrawerOpen` to the editor's own drawer.
  - Undo: `perScene` actions recorded in an editor view go to that view's own history.
  - Profiler: in an editor view the census counts the view's scene against its camera, under the view's title.
- Camera rigs (`ViewCameraRig`, `core/Debug/Camera/_dbg__CameraRig.ts`): the axes gizmo follows, aligns and orbits the active view's camera, and the env ball follows it and shows the view scene's own environment.
- `createViewCamera({ viewId, defaultPose, near?, far?, store? })` (`core/Debug/Editors/_dbg__ViewCamera.ts`): every editor view's orbit camera, with its rig and a pose saved per view and per pose key (eg. per material) in `AEK_debugViewCams` or the editor's own store. `createViewCameraLSStore` and `clearViewCameraPoses(viewId)` go with it.
- `createEditorDrawer` (`core/Debug/Editors/_dbg__EditorDrawer.ts`): an editor view's right drawer, built like the scene debug drawer and mounting ordinary debugger tab definitions. Each editor creates its own.
- The **material editor**, the first editor view (`materialEditor`, the `material` icon, `debug/MaterialEditor.ts` → `core/Debug/Editors/Material/`):
  - A stage of its own: a preview ball (points, lines or a sprite for those material types, a notice for types it can't preview), its own lights, a studio environment (`RoomEnvironment`) and a grey background. The scene's sky box and lights aren't used.
  - It shows an editor copy of the material (`__matEditor__<id>`), so the scene's own instance is never changed. The copy lives only while the view is active, and the material's textures are loaded on demand. A material that fails to load shows a toast and a magenta ball.
  - A bottom drawer lists every project material (`*.material.json`) as a card with a swatch, its type and a `TSL` badge, filtered by id and name. Its right edge follows the right drawer.
  - The right drawer's **Params** tab shows the material's info (status, id, name, type, source, description, TSL file and textures) and its editable params, in Base, Surface, Transparency, Rendering and Points / lines folders. One list covers every material type: a param shows only when the material has it. A TSL material's inputs are edited live through their uniforms (numbers, colours, booleans, vectors); its texture inputs and `staticDefines` are read-only, and so are the asset params no binding covers. "Reset params" removes the material's edits.
  - The **Settings** tab holds the material's stage settings (background, studio environment on or off and its intensity, key, fill and hemisphere light intensities), auto-rotation (paused with the view), and the camera's FOV, pose and "Reset camera to default". "Clear editor data of all materials" asks first.
  - Each material keeps its own record (`AEK_debugMatEditorMat_<id>`): its edits, deviation-only in the material JSON's `params` / `nodes` shape (a value set back to the JSON's follows the JSON again), its settings and its camera pose. Both tabs' clear button removes it. A refresh brings everything back, plus the selected material, both drawers, the tab, the filter, the scroll positions (`AEK_debugMatEditorUI`) and the folder states (`AEK_debugMatEditorTabsUI`).
  - Undo and redo for every edited value, in the editor view's own history, with a slider drag as one step. Undoing an edit of another material selects that material first.
- `confirmClearLS({ message, confirmText, onConfirm, note? })` (`core/Debug/_dbg__ClearLSButtons.ts`): a confirm dialog for a clear without a scope to pick. `createClearLSButton`'s `icon` takes any icon.
- `ViewCamera.setFov(fov, save?)`.
- `lsGetKeysWithPrefix(prefix)` (`utils/LocalAndSessionStorage.ts`).

**Changed**

- The play group moved into a centred top row (`onScreenTopRow`) with the view tools; it still shifts with the open drawer.
- In an editor view, `h` toggles the view's own drawer (`toggleActiveViewDrawer()`), F1 and F5 do nothing, and `o` / `p` do nothing (the switch tools aren't built there).
- The debug camera is a camera rig too: the gizmo's align and drag suspend its controls through `setDebugCameraControlsSuspended`, and its pose is saved to `AEK_debugCams` when a gizmo move ends.

## 2026-10-05 — ecs-lod-selection

### Engine 4.8.0 (Afternoon)

**Added**

- LOD selection (`core/Lod/LodSystem.ts`): an entity with the `LOD` component gets a level from its projected screen size (bounding-sphere diameter / viewport height, perspective or orthographic), with hysteresis (default 0.1). Below `cullScreenSize` it's hidden by the new `TAG_LOD_CULLED`, a fourth reason in `reconcileObject3DVisibility`.
  - `lodSelectionSystem` and `lodApplySystem` run at `APP_RENDER_SYNC_ORDER.LOD_SELECTION` (-1.5): after frustum culling, so they skip frustum-culled and disabled entities, before light culling. They use the main camera.
  - Each level has a `screenSize` and optional `geo`, `mat` and `castShadow` (omitted ones come from the previous level). A plain mesh swaps its geometry, material and `castShadow`. The component holds a ref on every level's assets, which are released with it. A mesh with `preWarm` pre-warms every level.
  - Global bias: `AppConfig.lod.bias` (default 1), `setLodBias` / `getLodBias`. A definition has its own `bias`.
  - Selection budget: `AppConfig.lod.maxSelectionsPerFrame` (default Infinity), `setLodMaxSelectionsPerFrame` / `getLodMaxSelectionsPerFrame`. With a cap, the selection walks the `LOD` entities round-robin from where it stopped. Entities that come into view (frustum culling, `DISABLED` removed) or just got their `LOD` are still selected in that frame, past the cap. `getLodFrameStats` has `lapFrames`, the frames the last full walk took.
  - `setLodDebugOptions` / `getLodDebugOptions` (`freeze`, `forceLevel`, `useActiveCamera`) and `getLodFrameStats(world)` (selections, swaps, selection time in the debug environment).
- Mesh LODs: `setMeshLod(entityId, def, world)` / `removeMeshLod(entityId, world)` (`MeshManager.ts`), and `lod` on `createMeshEntity`'s props, in `*.mesh.json` and in a scene's mesh overrides (`schemas/lodSchema.ts`, levels checked to be strictly descending). `setMeshLod` returns `Promise<boolean>`: whether the LOD was set.
  - `lod: 'AUTO'` (or `{ auto: true, maxPixelError?, cullScreenSize?, hysteresis?, bias? }`) reads the geometry's LOD chain: a level is used while its error projects to at most `maxPixelError` pixels (default 1) at 1080 px high. It waits for a chain that is still requested or generating, also one an import has asked for but not started. A geometry without a chain warns and gets no LOD.
  - `setMeshGeometry(mesh, geometry)` moves a mesh's geometry ref, like `setMeshMaterial`. `preWarmMesh(mesh, label)` is `createMeshEntity`'s pre-warm, exported.
  - `getPendingLodChain(baseId)` (`LodChains.ts`).
- Instanced mesh pools are an engine system (`core/Instancing/InstancedMeshPool.ts`, they were in the toolkit). Their component is the core `ComponentType.INSTANCED_MESH_SLOT`, and their sync system registers itself with the module. `spawn` takes `InstancePlacement` (the toolkit's `ScatterPlacement` is one).
  - `despawn(world, entityId)` frees an instance's slot with a swap-remove (the pool's last instance moves into it), as do deleting the entity and removing its slot. Read an instance's `index` from its component, never keep it.
  - `createInstancedLodPool({ world, levels: [{ geometry, material, screenSize, castShadow? }], maxInstances, lod?, ... })`: one `InstancedMesh` per level, each instance an entity with `INSTANCED_MESH_SLOT` and `LOD` that moves to its level's mesh. A LOD-culled instance is in no mesh. Every level mesh gets the bounds of every placement at spawn.
  - `registerLodTarget(componentType, target)` lets `LOD` work on entities without a plain mesh (`LodTarget` in `Lod/LodTypes.ts`): the target resolves and applies the levels and handles LOD culling, and the entity's `Transform` gives its world position and scale.
- An `InstancedMesh` entity (eg. a static instance cell, `OBJECT3D` + `TAG_IS_MESH`) can have a mesh LOD: the whole mesh switches levels, measured by level 0's bounds over all its instances (`Lod/LodBounds.ts`) instead of one instance at the mesh's origin. `refreshLodBounds(entityId, world?)` re-reads them after the instances change. Its levels pre-warm on instanced stand-ins, and `AUTO` thresholds account for the instances' scale.
- "LOD" debug tab (`lodControls`, last in the default tab order): entities per level on screen, LOD culled and out of view, the last frame's stats, and the global bias, selection cap, freeze, force level and "use active camera" controls (runtime only).
  - Level overlay: a wire box per LOD entity in the selection camera's view, coloured by the level it shows, around the sphere the selection measures.
  - LOD window per entity (from the tab's mesh list, "Nearest in view" for pool instances, or the profiler's heaviest objects): the live screen size, distance and state, and each level's threshold as the distance it switches at with the current camera and biases.
  - `getLodSelectionCamera`, `measureLodEntity` and `getLodWorldSphere` (`Lod/LodSystem.ts`) measure an entity the way the selection does.

**Fixed**

- Deleting a pooled instance's entity left its matrix drawn: the pool had no despawn.
- A pool took no registry ref on its geometry and material(s) but released one when its mesh was deleted. It now takes them, and its mesh has `userData.entityId`, so `setMeshGeometry` / `setMeshMaterial` move them and `deleteScene` deletes its mesh entity.
- Pre-warm stand-ins aren't frustum culled: `compileAsync` culls against its own camera, which skipped a mesh far from the origin.

### Toolkit 1.3.1 (Crescent)

**Changed**

- `ecs/InstancedMeshPool.ts` and `ecs/InstancedMeshPoolTypes.ts` are deprecated re-exports of the engine's pool until the toolkit's next major version. `InstancedMeshPoolComponentType.INSTANCED_MESH_SLOT` is the core key, and `registerInstancedMeshPoolEffect` does nothing (the engine registers the sync system).

### App 1.5.1 (Preschooler)

**Changed**

- largeWorld's trees and bushes are instanced LOD pools. Their levels are the same generators at lower segment counts (the default tree and bush are too low-poly for a LOD chain): trees 30 → 18 triangles, bushes 120 → 36, and bushes hidden far away. From the overview camera that cuts the foliage from 285k to 91k triangles.
- `AppECSRegistry.ts` has the `LOD_SELECTION` order and no longer merges the toolkit pool's component, and `AppECSPlugins.ts` no longer registers the pool's effect.
- `testDebugScene` has a sphere with three hand-made levels (`p348LodSphere`, a colour per level) for checking LOD switches, and a static instance cell on the same levels (`p348LodCell`, 25 spheres in one `InstancedMesh` entity).

## 2026-10-05 — lod-chain-generation

### Engine 4.7.0 (Afternoon)

**Added**

- LOD chains (`core/Lod/`): `generateLodChain(geometryId, opts?)` simplifies a registered geometry with meshoptimizer into levels registered as geometries `${baseId}#lod${n}`. Each level records its triangle count and error, relative to the chain's `extent` (the base's largest bounding box side) and including the normal and uv deviation.
  - Levels share the base's vertex attributes (only the index differs) unless `compactVertices` gives each its own. A non-indexed base is welded first. Material groups are simplified per group and rebuilt.
  - Options: `ratios` (default `[0.5, 0.25, 0.1]`), `maxError` (0.05), `attributeWeights`, `compactVertices`, `lockBorder` (tiling geometry) and `permissive` (flat-shaded geometry doesn't simplify without it). A chain without levels warns.
  - Skinned and morph-target geometry is refused. Nothing selects a level yet.
  - Also `getLodChain`, `getLodChains`, `getLodChainOfLevel`, `isLodChainPending` and `releaseLodChain`. The chain holds a ref on each level and is released with its base (`onGeometryDeleted` in `core/Geometry.ts`). Levels take the base's scene owner.
- The simplifier runs in the assets worker (new kind `SIMPLIFY`) or on the main thread. `AppConfig.assets.simplifyWorkerTarget` (env `VITE_ASSETS_SIMPLIFY_WORKER_TARGET`, plus a boot override in the Assets tab) defaults to `WORKER_THREAD`, whatever `workerTarget` is. meshoptimizer loads on first use on both threads.
- `lodChain` (`true` or the options) on `*.importedAsset.json` and `ImportAssetParams`: `importAssetAsync` generates a chain for each rendered geometry after the import, without being awaited.
- Build-time chains: a GLB built by the asset pipeline carries its chains (levels as meshes `<mesh>__lod<n>` that no node uses, described by the root's `aekLodChains` extras). The import registers them (`LodChain.origin: 'BUILD'`) and doesn't simplify on the client. The generated data's `__lodChain` lists each primitive's levels for tooling.
- Assets tab: the geometry info window shows a geometry's chain (per level: triangles, error, bytes, shared or own vertices), with "Generate LOD chain" and release buttons.
- The Ækasha symbol, a black and white Æ with rounded corners: a UI icon (`getSvgIcon('aekasha')`, `core/UI/icons/svg/aekasha.svg`, in `currentColor`) and the favicon: `favicon.svg` (white on a dark browser theme), `favicon.ico` (16, 32, 48, with a white halo for dark tabs) and `apple-touch-icon.png` in `src/public/`, linked from `index.html`.
- About Ækasha dialog (`core/Debug/_dbg__About.ts`, `openAboutDialog()`), opened by the Æ button left of undo / redo (debug mode): the engine, toolkit and app versions, the version checksum and the build (commit, local changes, time), the runtime packages and main build tools, the runtime (environment, renderer, GPU, viewport, browser) and physics (every backend in `ENGINES` with its package version, status, thread, transform transport, SharedArrayBuffer availability, timestep and sub-steps, solver, gravity, interpolation, background behavior, body counts). "Copy info" copies it all as text, for bug reports.
- A physics backend in `Physics/ENGINES.ts` has a display `name` and its npm `packageName`.
- `PROJECT_METADATA` (`__PROJECT_METADATA__`, from `vite.config.ts`) has `license`, `packages` (the runtime dependencies), `buildTools` (vite, typescript) and `build` (`commit`, `hasLocalChanges`, `time`).

**Changed**

- The workers build as ES modules (`worker: { format: 'es' }` in `vite.config.ts`), so they can load chunks on demand.
- `meshoptimizer` is a runtime dependency (it was a dev dependency).

### Project

**Added**

- The asset pipeline builds an imported asset's `lodChain` into its GLB (`devTools/assetPipeline/lodChains.ts`), with the mesh side on. Uses of one file share one output, with the first use's options; a use with other options is warned. The cache key has the resolved options, the simplifier version and the GLB format version, so assets without `lodChain` keep their keys.

## 2026-10-04 — asset-optimization-pipeline

### Engine 4.6.0 (Afternoon)

**Added**

- KTX2 textures: `loadTextureAsync` loads a `.ktx2` file (picked by the resolved URL's extension) through a shared `KTX2Loader` on the main thread (`core/Import/KTX2.ts`). The loader is imported on first use and transcodes in its own workers, into what the device supports (BC7, ASTC, ETC2). It loads the Basis transcoder from `${BASE_URL}basis/`. `getKTX2Loader()` replaces the loader when the renderer has changed, and `disposeKTX2Loader()` disposes it. The sync `loadTexture` / `loadTextures` refuse `.ktx2` with an error that points to `loadTextureAsync`.
- Meshopt and KTX2 in GLBs: `GLTFLoader` gets the meshopt decoder (`MeshoptDecoder.ts`, imported only when a file uses `EXT_meshopt_compression`) and the KTX2 loader for `KHR_texture_basisu`. Both are set per file from its `extensionsUsed` (`GLTFExtensions.ts`), on the main thread and in the asset worker. The worker gets the main thread's transcoder path and detected formats (`KTX2WorkerSettings`), and `TextureTransfer.ts` sends a compressed texture's mip levels back.
- Pipeline outputs at runtime: `loadTextureAsync` and `importAssetAsync` load an asset's generated `__url` instead of its `fileName` (`resolveAssetUrl`, `core/Assets/AssetUrl.ts`). Generated URLs resolve against `BASE_URL`. In dev data, an asset without an output loads its `__sourceUrl`, with a warning. A relative `fileName` with neither is an error that names `yarn assets`. A packed texture (a `__url` and no `fileName`) loads too. An import keeps its id and source key on the declared `fileName`, so scenes still share one import.
- Asset JSON keys:
  - `*.texture.json` and `*.importedAsset.json` take `optimize`: a profile, a slot (textures), texture and mesh settings, a `budget`, or `false`.
  - Their `fileName` can be relative to the JSON (`./`, `../`).
  - `*.texture.json` takes `pack` (channel packing from several sources) in place of `fileName`.
  - The generated data has `__url`, `__sourceUrl`, `__bytes`, `__vramBytes` and, for textures, `__codec`.
  - `assets.config.json`'s schema is `AssetsConfigSchema` (`schemas/assetsConfigSchema.ts`), compiled to `.schemas/assetsConfig.schema.json`.
- `AppConfig.assets.optimization` (`enabled`, `textures`, `meshes`, each default true): the asset pipeline's project switches. Build time only: the runtime never reads them.
- Assets debug tab, Asset loading folder: "Load source files (boot)" loads the source files instead of the pipeline outputs from the next reload (debug env only). A production build ignores it with a warning, and a packed texture keeps its output. The "Resolved" box has a `Files:` line.
- The texture and geometry info windows show the file this page load loaded and what it is: a pipeline output, a pass-through source, a packed output, or the source (the override, or no output). A new "Asset pipeline" section shows the output, the source, the codec, and the download and VRAM estimates as in → out.
- GPU memory: a compressed texture counts its uploaded mip levels in the format the device transcoded it to (`installCompressedTextureSizer`). three r186 counts it as 1 B. This applies to every figure of the GPU memory tab and the profiler, and to the Assets tab's info window.
- `isKTX2(fileName)` (`utils/helpers.ts`).

**Changed**

- Imported HEIGHTFIELD colliders refuse a quantized position attribute (any array other than `Float32Array`) with an error that names the fix (`"optimize": { "mesh": { "quantize": false } }`), and the collider is skipped, as with Draco. Interleaved float attributes now work.
- Scene-inline textures and a scene's `backgroundTexture` have their own schemas (`InlineTextureSchema`, `InlineTextureOverridesSchema`) and take no relative `fileName`: the pipeline reads only `*.texture.json` files.

**Fixed**

- Imported CONVEXHULL colliders sit on their meshes. The derivation centred the hull's vertices on their bounding box while the body stayed at the node's origin, so a hull whose mesh isn't centred on its origin sat off it (57.8 mm on `obstacles`). This moves the hulls in existing scenes (eg. the gym's Suzanne). Hulls made in code (`vertices` given) are unaffected.
- CONVEXHULL colliders from quantized geometry: the hull was built from the raw integer values (32.7 km off). It now reads positions through the attribute getters, like TRIMESH. A quantized HEIGHTFIELD no longer throws in `mergeVertices` (see Changed).

### App 1.5.0 (Preschooler)

**Added**

- The `assetCompare` debug scene and its "Asset compare" tab, where the pipeline's profiles were chosen. It has a tiled ground at grazing angles, a MetalRust sphere and a Poly Haven prop. Two slots each hold one texture variant (PNG, ETC1S, UASTC with RDO λ 0–4, normal mode on or off), and V switches between them instantly. The tab lists each texture's VRAM, file size and encode error. "Measure all variants" and "Copy results" record per-device formats and timings, and "Run collider check" compares colliders from quantized and meshopt geometry with their sources. Its sky box is `assetCompare.skybox.json`.
- `testDebugScene` (`debugScene.scene.ts`) has PNG / KTX2 texture pairs and meshopt / KTX2 GLB copies, which check the decoders.
- `src/CONFIG.ts`: the `assets.optimization` switches, all on. It imports `AppConfig` with `import type`, because the asset pipeline imports the file in Node.

**Changed**

- `testTexture` and `testImport` load their pipeline outputs: a 1K UASTC KTX2 (VRAM 22.4 → 1.4 MB) and a meshopt GLB (46.7 → 14.7 KB).

### Project

**Added**

- The asset optimization pipeline (`devTools/assetPipeline/`, guide in `docs/techniques/asset-optimization.md`). `yarn assets [--only <id|glob>]` encodes the sources of `*.texture.json` / `*.importedAsset.json` into `src/public/aek-assets/`:
  - textures as KTX2 (UASTC or ETC1S) through KTX-Software's `ktx`;
  - GLBs through glTF Transform, with meshopt (lossless for collider sources) or Draco, and their textures as KTX2. Without `importTextures`, a GLB's textures are dropped.
  - Settings come from defaults, profiles and glob rules in `assets.config.json`, then the asset's own `optimize`. Channel packing and resizing use sharp.
  - A content-hash cache: the committed `assets.lock.json` plus `.cache/asset-pipeline/store/`, so a clone needs no encoder. Only a full run removes stale outputs and lock entries. Run stats go to `.cache/asset-pipeline/last-run.json`.
  - Opt-outs: `"optimize": false` (JSON or rule), the `src/CONFIG.ts` switches, and `AEK_ASSETS_OPTIMIZE=false` for one run. A skipped asset is passed through as it is.
- `yarn gatherAppData` and the dev server run the cached pipeline before they gather. The dev server's plugin (`devTools/sceneGathererPlugin.ts`, moved out of `vite.config.ts`) builds only what a change touched and shows a failed asset in the error overlay.
- Production builds:
  - The gather fails when an asset that a shipped scene uses has no output (encoder missing, or a failed encode) or is over its budget. Budgets are a `budget` per profile or asset, plus a per-texture ceiling from the profile's `maxSize` and codec.
  - `AEK_ASSETS_ALLOW_UNOPTIMIZED=true yarn build` ships the assets without `ktx` unoptimized instead.
  - `dist/aek-assets/` gets only the outputs the build loads (`devTools/assetOutputsBuildPlugin.ts`).
- `yarn setupAssetTools [--force]` downloads the pinned KTX-Software 4.4.2 into `.tools/` (Linux incl. WSL2, macOS; x64, arm64), checks its SHA-256 and unpacks it in Node. The pipeline runs the same setup before its first encode. It needs `ktx` ≥ 4.4.0, and names a skipped one that is too old or broken. A download times out after 120 s, and the dev server doesn't retry a failed one for 5 minutes.
- `yarn dev:https` (port 8443, a self-signed certificate through `@vitejs/plugin-basic-ssl`): a phone on the LAN needs a secure context for WebGPU and `SharedArrayBuffer`.
- `.nvmrc` (22.13.0) and `.claude/hooks/use-node.sh`, which the hooks and Claude's commands source.
- `devTools/assetPipeline/phase1Variants.ts` builds the `assetCompare` scene's variants into `src/public/debugger/assets/testOptimized/phase1/`.
- Dev dependencies: `@gltf-transform/core`, `/functions`, `/extensions` and `/cli` 4.5.1, `meshoptimizer` 1.1.1, `draco3dgltf` 1.5.7, `sharp` 0.35.5, `@vitejs/plugin-basic-ssl` 2.3.0.

**Changed**

- `yarn copyDracoDecoders` is now `yarn copyDecoders`. It also copies the Basis transcoder to the gitignored `src/public/basis/`.
- The dev server sets COOP / COEP on every response, 304s included (`crossOriginIsolationPlugin` replaces `server.headers`). With Web Inspector open, Safari revalidated the physics worker and blocked it.
- `tsconfig.json` lists `"types": ["node"]`: yarn 1 installs the stub `@types/wrap-ansi@8.1.0` for `@gltf-transform/cli`, and tsc failed on it (TS2688; `docs/issues/gltf-transform-cli-types-wrap-ansi-stub.md`).

**Fixed**

- A failed production gather stops `yarn build`. Its result was ignored before.

## 2026-10-03 — spatial-domains

### Engine 4.5.0 (Afternoon)

**Added**

- Spatial domains (`core/Spatial/SpatialIndexSystem.ts`): an ECS world can hold several named spatial grids, each with its own cell size, capacity and update policy. `registerSpatialDomain(world, { id, cellSize, maxMembers, update?, oversizedRadiusMultiplier? })`, `getSpatialDomain`, `getSpatialDomainIds`, `getSpatialDomainOptions`. The existing grid is the `DEFAULT` domain (`getSpatialGrid` still returns it); an app can register `DEFAULT` itself to set its settings. Registering an id again with other settings re-creates its grid and re-inserts the members.
- Update policies: `DYNAMIC` (refreshed and rebuilt every frame, as before), `STATIC` (rebuilt only in a frame where a member joined or left) and `MANUAL` (rebuilt only by `rebuildSpatialDomain`). `invalidateSpatialDomain(world, id)` refreshes and rebuilds any domain at the next frame; `rebuildSpatialDomain(world, id)` does it now.
- Membership: `joinSpatialDomain`, `leaveSpatialDomain` and `isInSpatialDomain`. An entity can be in several domains. `DEFAULT`'s membership is still `SPATIAL_INDEXED`; the others' is the new runtime `SPATIAL_DOMAINS` component (a bit mask, at most 31 domains besides `DEFAULT`). A full non-default domain refuses a member with one dev warning, where `DEFAULT` still throws.
- Radius providers: `registerSpatialRadiusProvider(componentType, fn, { scaleIndependent? })` replaces the hard-coded mesh and light radii. `refreshSpatialRadius(entityId)` re-reads a member's radius after what its provider measures changed, and `getConservativeGeometryRadius(geometry)` is the mesh provider's measure.
- `core/Spatial/CellKey.ts`: the cell maths (`worldToCell`, `packCellKey`, `unpackCellKey`, `isCellInRange`, `cellBounds`, the axis constants), shared by every cell-keyed structure so a cell key means the same thing everywhere for a given cell size.
- `SpatialGrid.getRadius(entityId)` and `memberAt(index)` (iterating the members without an allocation).
- Scene-scoped domains: `registerSpatialDomain`'s `sceneId` makes the settings that scene's. They win over the domain's world settings (registered without `sceneId`) until the scene exits, when the domain goes back to its world settings or, without any, is unregistered. `setSpatialGridCellSize(world, cellSize, sceneId?)` and `getSpatialDomainSceneId(world, id)` take and tell the scope. The scene loader releases the previous scene's settings right after its entities are deleted (`releaseSceneSpatialDomains`).
- `unregisterSpatialDomain(world, id)`: every member leaves the domain, its grid is dropped and its bit is reused by the next registration. `DEFAULT` can't be unregistered.
- Scene JSON `spatialDomains`: the domains a scene registers for itself, before any of its entities join one (`registerSceneSpatialDomains`). `DEFAULT` takes a partial entry merged over its world settings; other domains need `cellSize` and `maxMembers`.
- "Spatial index" debug tab: a domain dropdown; stats, histogram, oracle, overlays and the cell size apply to the selected domain, and each domain's overlays have their own colours, so several can be shown at once. New rows show how often the selected domain rebuilds and when it last did, and an "All domains" summary lists every domain's policy, members, rebuilds per frame and rebuild time (`getSpatialDomainRebuildStats`, debug env only). A cell size set in the tab now holds when the app registers the domain again, and "Reset to the app's cell size" goes back to the app's.
- The brute-force oracle works per domain (`setSpatialGridOracleEnabled(world, enabled, domainId?)` and the other oracle functions take a domain id, default `DEFAULT`; `getOracleCheckedQueryCount` is new). While on, it also runs 8 probe queries near random members every frame, so a domain nobody queries yet is checked too.

**Changed**

- A member's radius follows its Transform scale: the provider's local radius is multiplied by the largest scale axis on every refresh (light ranges are scale-independent). Mesh radii are `|center| + radius` of the geometry's bounding sphere, so geometry that isn't centred on its origin is covered (eg. `largeWorld`'s crate stack: 1.885 → 2.667).
- `SpatialGrid.addMember`, `removeMember` and `updateRadius` are O(1): the largest indexed radius is only ever raised between rebuilds and made exact by `rebuild()`. This also removes the O(n²) re-insert when the cell size changes.
- `setSpatialGridCellSize` re-registers `DEFAULT` with the new cell size.
- The tab's saved settings are kept per domain (`AEK_debugSpatialGrid`); the old flat settings become `DEFAULT`'s.
- `DEFAULT`'s grid is per scene: built on demand (by its first `SPATIAL_INDEXED` member, a `getSpatialGrid` call, or the rebuild system when persistent members are left) and freed on every scene change, so a scene that indexes nothing has no grid. Its settings outlive the grid, and registering `DEFAULT` without one only stores them. `getSpatialDomain(world, 'DEFAULT')` can now be undefined after a scene change, where it used to return the session's grid. Light object culling reads it that way and no longer creates the grid.
- The tab's cell size override is saved for the scope it was edited in (the world settings, or one scene's), and a scene's settings don't fall back to the world value. A "Scope" row shows which is in use, the dropdown lists only registered domains (plus unregistered ones with a value saved for the current scene or the world), and `DEFAULT` without a grid shows as `DEFAULT (no grid)`.
- The Lights tab's distance edits refresh the light's radius in the spatial index.

**Fixed**

- A mesh's spatial radius no longer goes stale when its scale changes.
- A query between a member's removal and the next rebuild no longer hands `-1` to the visitor.

### Toolkit 1.3.0 (Crescent)

**Added**

- `InstancedMeshPool`'s `spatialDomain` option: `spawn()` joins every instance to that domain, so pool instances can be indexed. The pool registers a radius provider for `INSTANCED_MESH_SLOT` (the pool geometry's radius, scaled by the instance's Transform).

**Changed**

- `InstancedMeshPool`'s component keys and data moved to `ecs/InstancedMeshPoolTypes.ts`, which `InstancedMeshPool.ts` re-exports, so the pool can import the engine's spatial index without an import cycle.

### App 1.4.1 (Preschooler)

**Changed**

- `largeWorld`'s trees are in their own `STATIC` spatial domain, `FOLIAGE` (cell size 16), apart from `DEFAULT`'s light culling members. It rebuilds once when the trees spawn and when they're deleted, never in between. It belongs to the scene, so leaving `largeWorld` unregisters it.
- `largeWorld.scene.json` sets `DEFAULT`'s cell size to 24 for that scene (`spatialDomains`).
- `AppECSRegistry.ts` imports the pool's component types from `InstancedMeshPoolTypes.ts`.

## 2026-10-03 — small-changes-and-refactorings-20261003

### Engine 4.4.0 (Afternoon)

**Added**

- Debug shortcut: F8 opens and closes the profiler window. In production test mode it does the same when the profiler is enabled there, and gives way to an app binding of the same key. It can be rebound through `AppConfig.debugKeys` (`sc-toggle-profiler`).
- Physics entity and character edit windows: a "Set position and cancel velocities" button under "Set position". It moves the body and zeroes its linear and angular velocity (undo restores the position only).
- Characters tab: each row has a Character state window toggle (lit while the window is open) next to the gizmo pin. It follows the row click rule: opens the window, brings it to the front, or closes it when on top. The edit window's button still opens it too.

**Changed**

- The profiler button in the top on-screen tools uses the small icon size, matching the drawer's tab icons.
- The Character state window's false boolean icon is a light grey (the debug text colour) bold X instead of a red circled X, so it no longer looks like the true icon and doesn't dominate the list. New `xBold` icon; `circleXCutout` removed. `$debugBoolFalse` changed with it; the GPU memory tab's over-budget red is now `$debugAlertLight`.

## 2026-10-03 — profiler-mega-window

### Engine 4.3.0 (Afternoon)

**Added**

- Profiler window (debug builds, and production test mode when it is enabled there): a draggable window with a row of icon tabs. It opens from three places: a click on the on-screen stats panels (a setting can turn this off), the Statistics tab's Profiler folder, and a speedometer button next to pause in the top on-screen tools (shown active while the window is open). It measures only while it is open, and releases every measurement it turned on when it closes.
  - Overview: one table of key figures, refreshed 1, 2, 4 or 10 times a second. Shown by default: TFPS estimate (from CPU and GPU time, or labelled CPU-bound without GPU timing), FPS, frame time (average and worst), CPU, GPU, physics (step, dispatch and write-back, plus sub-steps per frame, flagged at the maximum), draw calls and triangles drawn, triangles / vertices / meshes / entities in view and in total, JS heap, and three's GPU memory estimate. Hidden by default: instances, lights and shadow passes, physics bodies, ray casts, PostFX GPU time, long tasks and the scene. A row that can't be measured says why ("WebGPU only", "Chromium only").
  - Objects: breakdowns by kind and by owner (count, triangles, vertices) with two-tone bars (in view solid, culled faded), measured in triangles, vertices or objects; ECS entities per world and entities per component type; the 10 heaviest objects in view, with an Edit button where the entity has an edit window (debug env only); and sparklines of triangles in view, meshes in view and draw calls.
  - GPU memory: the drawer's GPU memory tab, moved here (see Changed).
  - Settings: the update rate, which Overview rows show and in what order, the stats panel entry point, GPU timing, leaving debug helpers out of the counts, and enabling the profiler in production test mode.
  - "In view" comes from a census that repeats three r186's frustum and layer culling against the active camera (the debug camera when it is active), at the update rate. It costs about 0.2 ms per sample in `largeWorld`. Draw calls and triangles drawn (`renderer.info`) remain the ground truth.
- `debug/Profiler.ts`:
  - Tabs: `createProfilerTab`, `openProfilerTab`, `updateProfilerTab` and `isProfilerTabOpen`, the drawer tab contract without `sceneId`.
  - Window and settings: `toggleProfilerWindow`, `isProfilerWindowOpen`, `isProfilerAvailable`, `isProfilerLoadedInThisMode`, `isProfilerEnabledInProdTest`, `getProfilerSettings` / `setProfilerSettings`.
  - `registerStatsSource({ id, label, acquire?, release?, read, availability? })`: a refcounted figure from engine or app code that the profiler views can show.
  - `markDebugHelper(obj)`: the census counts a debug object in its own row. The engine marks its light and camera helpers, physics wireframes, ray helpers, character gizmos, spatial grid overlays and 3D symbols.
  - `registerEntityWindowOpener`: an edit window the Objects tab's Edit button can open. Characters and physics entities register one.
- `setPhysicsStepStatsEnabled(on)` / `isPhysicsStepStatsEnabled()` (`PhysicsAPI.ts`): physics step stats can be switched on and off at runtime in every worker target, through a new one-way `SET_STEP_STATS` worker message. The `stepStatsEnabled` boot setting is the initial value. The PHY stats panel still follows the boot setting only. The `SharedArrayBuffer` stats buffer is now allocated at every `CREATE_WORLD`.
- `getPhysicsObjectCounts()` (bodies, colliders, joints) and `getPhysicsSubStepTotal()` (fixed sub-steps since boot) in `PhysicsAPI.ts`.
- `setFrameProbe(probe | null)` (`MainLoop.ts`): `begin(now)` and `end(now, rendered)` around every frame, in the debug loop and both production loops. While no probe is set, it costs one null check per frame.
- Draggable windows take an `icon`, shown in the header and persisted.
- `profiler`, `objectsCubes` and `gear` icons.

**Changed**

- The GPU memory tab moved from the debug drawer into the profiler window. Its id is `gpuMemory` (was `gpuMemoryControls`), and its settings are kept. The Statistics tab's "Draw calls, memory" button opens it there. It now also shows in production test mode when the profiler is enabled there, without the budget toast and the links to drawer tabs. `registerGPUMemorySource` registers wherever the profiler loads.
- `DEFAULT_DEBUG_DRAWER_TAB_ORDER` no longer lists `gpuMemoryControls`. An app `tabOrder` that still lists it is unaffected (unknown ids are ignored).
- The drawer's tab lifecycle moved into a tab host (`core/Debug/_dbg__TabHost.ts`) that the profiler uses too. The drawer behaves as before.
- The Physics API tab's "Track physics step time (reloads)" shows the boot setting, not the runtime state the profiler switches.
- While the profiler holds the ray stats, the Raycast tab shows live stats with its checkbox off.

**Fixed**

- Physics step stats in `WORKER_THREAD` mode: `dispatchMs` and `writeBackMs` were off by the worker's start time (about ±1.3 s), because a worker's `performance.now()` counts from the worker's creation. The worker now puts its stamps on the main thread's clock (`INIT_PHYSICS` carries `mainTimeOrigin`).

## 2026-10-03 — gpu-memory-debug-tab

### Engine 4.2.0 (Afternoon)

**Added**

- GPU memory tab in the debug drawer (debug builds only, after Renderer). Its figures are three's own bookkeeping of what it created (`renderer.info`), not a driver measurement, and the tab labels the backend (WebGPU or WebGL2).
  - Totals: `info.memory.total` and one row per category (bytes and count), plus render target and geometry counts. A budget bar against a budget in MB (default 512, persisted in `AEK_debugGPUMemory`), with a debug toast once per scene when it's over. The peak since boot and since the last scene enter, with the time it was reached.
  - Frame: draw calls, triangles, render calls and compute calls of the last frame, with min / avg / max over 500 ms. A debug `LATE_MAIN` system samples them right after the render, so the peaks and the budget toast work while the tab is closed too.
  - By owner: registered textures and geometries, the textures a registered material holds alone (eg. clones) and the sources below, summed per owner with three's per-object bytes, so the owners and "untracked" add up to the total. Owner keys of the form `sceneId#cellKey` are listed as cells under their scene. Untracked has its own table per category.
  - Sources: GPU resources that aren't registered assets. Built in: the renderer's output target (MSAA, output pass), shadow maps (VSM blur targets included), the PostFX chain (every render target reachable from its nodes), instance buffers of every `InstancedMesh` in the scene, the sky box env bake, nebula cube and texture-sky PMREM, each viewport, and the debug 3D symbols. Untracked is under 1 % of the total in `skyShowcase`, `space` and `largeWorld`.
  - Cube textures: three r186 counts a cube's faces as 1×1 each, so the tab estimates what's left out (eg. ~12 MB for `space`'s nebula cube) and shows it per source and under "By owner", outside every total.
  - Snapshot and live diff, for leak hunting across scene switches: changed categories; "Left behind", what earlier scene visits since the snapshot created and is still allocated (grouped by kind, label, scene visit and call site, with how many were garbage collected without being destroyed); and registered assets new, gone or changed. "Log diff to console" logs it all, and "Call sites" records where each allocation was made.
  - The Stats tab's "Draw calls, memory" button opens it.
- `registerGPUMemorySource({ id, label, getResources, owner? })` (`debug/GPUMemory.ts`): names a GPU resource that isn't a registered asset for the GPU memory tab. `getResources` returns the three objects (textures, render targets, geometries, attributes), and the tab counts three's bytes for them. Returns a function that removes the source; a no-op outside the debug env.
- `onRendererCreated(fn)` (`core/Renderer.ts`): runs `fn` once with the renderer, right after it is constructed and before its `init()`, or right away if it exists.
- A `memory` icon.

**Changed**

- `DEFAULT_DEBUG_DRAWER_TAB_ORDER` has `gpuMemoryControls` after `rendererControls`.

**Known issues**

- three r186 never deletes a removed `InstancedMesh`'s instance attributes, so `renderer.info.memory` grows by ~3.7 MB of counted attributes on every `largeWorld` visit (the GPU memory tab's diff names them). Fixed in three r187; see `docs/issues/three-instanced-node-attribute-leak.md`.

## 2026-10-02 — triple-buffered-physics-transform-buffer

### Engine 4.1.0 (Afternoon)

**Added**

- One debug edit window per entity: the Light, Camera, ECS world, PostFX pass, physics entity, asset info and character edit windows open a window per entity, so several can be open at a time.
  - A list row opens its entity's window. A second click brings it to the front when another window covers it, and closes it when it is on top. The list shows every entity with an open window as selected.
  - An edit, an undo/redo or a list toggle rebuilds only its entity's window. A global action (eg. toggling all light helpers) rebuilds every open window of the tab.
  - A new window opens where that tab's last window was moved, resized or closed, offset by one header height per window of the tab that is already open.
  - The windows come back after a reload, and stay open over a scene change when the next scene has their entity.
  - Deleting a light, a camera or an ECS world closes only its window. A sky light that the sky box re-creates under the same id keeps its window.
  - The character edit window now stays open over a scene change like the others (it used to be removed).
- Window kinds (`core/UI/DraggableWindow.ts`), for several windows of one kind: the `kind` open prop, `getKindWindowId(kind, key)`, `registerDraggableWindowKind(kind, { content, onClose, sceneTargetResolver })`, `getDraggableWindowsOfKind`, `updateDraggableWindowsOfKind` and `toggleDraggableWindow` (the list row rule above). A kind's options cover each of its windows, also one restored from LS. Closing a kind window removes it, so closed ones don't pile up in LS.
- `registerDraggableWindow(id, { content, onClose, sceneTargetResolver })`: the same once-at-module-load registration for a single window.
- A real stacking order: each layer (app and debug windows) keeps its windows in click order, and a reload restores it. `bringDraggableWindowToFront(id)` and `isDraggableWindowOnTop(id)`.
- Fit to screen: double-clicking a draggable window's header (not a dialog's) moves it to the top center, and shrinks a resizable one that still overflows, never below its min size. `fitDraggableWindowToScreen(id, cascadeIndex?)`, and `fitAllDraggableWindowsToScreen()`, which fits every open window cascaded so every header stays visible. The Debug tools tab's "Center and fit all windows" button runs it.

**Changed**

- Windows are dragged and resized with per-window pointer events, which write at most once per frame (touch dragging works as a side effect).
- Z-indexes follow the stack: app windows from 100 up (below the loaders' 1000), debug windows from 20000 up, two levels per window (its backdrop sits right below it). `getDraggableWindowsDefaultZIndexes`'s active values are the current top window's.
- A draggable window's position is stored and rendered in px. A non-px position (`%`, `vw`, `vh`, the window's centre) is converted when the window mounts. A non-draggable window with a non-px position, like a dialog, stays CSS-centred. Without a `position`, a window opens at the viewport's centre.
- The default max size is the viewport (`100vw` × `100vh`), not its size when the window opened.
- Windows stay reachable. A drag keeps 80 px of the title and the whole header on screen. A viewport resize, a mount and a restore from LS move a window fully on screen (to the top left when it is larger than the viewport). A manual resize stores that axis in px.
- A closed window keeps no DOM: closing tears its content down, and reopening builds it fresh.
- `updateDraggableWindow` rebuilds only the content: it no longer runs `onClose`, brings the window to the front or resets its scroll.
- `DraggableWindowConfig` is the persisted part of a window, with `geometry: { x, y, w, h }` in place of `position` and `size`. `getDraggableWindow` still returns the live objects too (`windowCMP`, `content`, …). The LS key (`AEK_popupWindows`) is the same and old entries load. A kind's last place is stored in it under `__kindGeometry`.
- The ray tester buttons follow the list row rule (open, bring to front, close).
- One time: a Light, Camera, ECS world, PostFX pass, physics entity or asset info window that was open before this update doesn't reopen. Its saved place becomes where the tab's next window opens.
- `PhysicsTransformBuffer` (internal to the physics transport): `markWritten` is `publish`, `latch()` is new, the constructor and `createPhysicsTransformArrayBuffer` take a bank count (1 or `PHYSICS_TRANSFORM_SHARED_BANKS`), and `getWriteCount()` is gone. `CREATE_WORLD`'s response carries `bankCount`.
- `latchPhysicsSnapshot()` (`PhysicsAPI.ts`), called by every main loop variant right after `timer.update()`. Custom loops that drive `stepPhysics` themselves must call it first in each frame.

**Deprecated**

- `registerDraggableWindowContentFn`, `registerDraggableWindowSceneTargetResolver`, `registerDraggableWindowCmp` and `addOnCloseToWindow`: use `registerDraggableWindow` or `registerDraggableWindowKind`.
- `getDraggableWindowsStartingWith` and `closeAllDraggableWindowsStartingWith`: use window kinds.

**Fixed**

- Physics reads no longer tear in `WORKER_THREAD` mode with the `SharedArrayBuffer` transport (`SHARED_MEMORY`). The worker used to rewrite the one shared transform buffer while the main thread read it, so a snapshot's step stamp could disagree with its poses, two systems in the same frame could see different steps, one pass over the bodies could mix two steps, and a single body could be half old, half new. This showed up as occasional interpolation spikes. The buffer is now a lock-free triple buffer: the worker publishes each finished, stamped write-back by an atomic bank swap, and the main loop latches the newest one at the start of every frame. Every reader in a frame (held keys, `APP_PHYSICS_STEP`, the TRANSFORM sync, interpolation, debug wireframes) sees the same complete snapshot, and a write-back that lands mid-frame is read from the next frame on. Memory: three banks, about 320 KiB at the default 2048 bodies. `MAIN_THREAD` and the `MESSAGE_BATCH` fallback are unchanged.
- Draggable windows:
  - Windows with a non-px position no longer jump by half their size when a drag starts, and come back at the same place after a reload.
  - A window can no longer be lost off screen after a viewport resize or a reload on a smaller screen, or left with only its header buttons on screen (which can't be grabbed).
  - A reopen with `resetPosition` / `resetSize` moves a live window. It used to overwrite the stored position while the window stayed where it was.
  - `onClose` ran twice for a `removeOnClose` window, and on every `updateDraggableWindow`.
  - Array `windowClass` / `backDropClass` values were ignored, and the height was clamped by the min width.
  - The last saveable window removed stayed in LS, and every window lookup parsed LS.
  - The clear-LS scope dialog opened under the debug windows.

## 2026-10-02 — character-definitions-and-refactoring

### Engine 4.0.0 (Afternoon)

**Added**

- Characters are ECS entities: a `CHARACTER` component (`CharacterObject`) and a `TAG_IS_CHARACTER` tag. Deleting the entity (or leaving the scene) removes the character, its key and mouse bindings and its controller. `getCharacterById(id)`, `getCharacters(world?)` and `deleteAllCharacters(world?)`.
- Character intent (`CharacterObject.intent`, `core/Character/CharacterIntent.ts`): what the player or AI wants this sub-step (`moveX`/`moveZ` in world space, `moveForward` along the facing, `turn`, `faceYaw`, `jump`, `run`, `crouch`). Input, AI and game code write it, and only the controller's tick moves the body. Helpers: `createIntent`, `addIntentMove`, `hasMoveIntent`, `yawFromDirection` and `wrapToPi`.
- Input schemes (`createDynamicCharacter`'s `input`, `core/Character/CharacterInputSchemes.ts`): `TANK`, `WORLD_FIXED` (`moveNorth`/`South`/`West`/`East`) and `CAMERA_RELATIVE` (`moveForward`/`Backward`/`Left`/`Right` on screen). The `jump`, `run` and `crouch` mappings are optional, and `runMode`/`crouchMode` are `TOGGLE` (default) or `HOLD`. Binding ids are namespaced per character (`<id>:…`), so several input-driven characters work side by side.
- `_turnToMoveDirection` (default per scheme) turns the character toward its world move direction at `_rotateSpeed`.
- Body plans (`core/Character/CharacterBodyPlans.ts`): `HUMANOID_CAPSULE` derives the colliders by role (`MAIN`, `CROUCH`, `WALL_SENSOR`, `FLOOR_SENSOR`) and the probe dimensions from the size keys. `createDynamicCharacter`'s `body` takes a custom `CharacterBodyPlan`. `CharacterObject.kind` is the plan's kind (`'HUMANOID'`).
- Locomotion state: `data.locomotionState` (`IDLE`, `WALK`, `RUN`, `CROUCH`, `CROUCH_WALK`, `JUMP`, `FALL`, `SLIDE`, `TUMBLE`, `GET_UP`), with `onLocomotionStateChange(id, listener)` (returns the unsubscribe function) or the creator's `onLocomotionStateChange` option.
- Control mode: `setControlMode(id, 'CONTROLLED' | 'PHYSICS_ONLY')`. `PHYSICS_ONLY` leaves the body to physics (state `TUMBLE`). Back to `CONTROLLED`, the character gets up.
- Character config keys that replace hard-coded values, with the same defaults: `_tumblingAngularDamping`, `_gettingUpAngularDamping`, `_gettingUpMaxAngVelo`, `_gettingUpTorque`, `_wallMicroPush`, `_slopeSlideSpeed`, `_jumpCooldown`, `_wallNormalMaxY`, `_wallCastDistance`, `_crouchHeight` and `_fallStateDelay`. Every `CharacterData` field has a JSDoc line.
- `RigidBodyAPI.readVelocitiesInto(out, offset?)`: an allocation-free read of the linear and angular velocity, the twin of `readPoseInto`.
- Character state window (debug), opened from a character's edit window. It replaces the Character data tracker and keeps its window id, so saved positions and sizes still apply. It shows the character's `data` in three collapsible groups by key prefix: State, Properties (`_`) and Internal memory (`__`, closed by default).
  - Rows are built once, and an update writes only the values that changed, in open groups only. The update interval (0 = every rendered frame) is in the header, next to the update's measured cost.
  - Values are formatted for reading: booleans as green/red icons, vectors on one line, fixed-width numbers, timestamps as "ms ago" and angles with degrees.
  - A row flashes when its value changes. Vectors and State numbers don't flash, and the Flash toggle turns it off.
  - Freeze keeps the current values on screen, and Copy JSON copies the live data.
  - Several windows run side by side. A window stays open over a scene change when the next scene has a character with the same id.
  - The interval, flash and group states persist in `AEK_charStateWin`.
- `CharacterController.probes` (`CharacterProbes`): the controller's body plan, dimensions and collider roles, and its last floor ray and wall cast as it used them (`CharacterCastRecord`: origin, direction, stance, length, hit point and normal, and when the result arrived). Read-only diagnostics, written in place with no allocation per cast. Rejected wall hits and misses are kept too.
- Character debug gizmos, toggled in a second header row of the Character state window: velocity, velocity relative to a moving platform, facing, the ground normal (green walkable, red too steep), the floor ray (solid to the hit, dashed past it), the floor sensor (lit while grounded), the last wall cast (its cylinder and sweep, with the hit normal green when used as a wall and red when rejected) and a trail of the last ~2 s.
  - They start from the visual's pose of the frame being drawn, so they don't jitter against an interpolated mesh. Freezing the window freezes them too.
  - Drawn on top by default, with a Depth toggle, and a Scale for the velocity arrows (metres per m/s). The toggles, depth and scale persist in `AEK_charGizmos`.
  - Pin keeps a character's gizmos after its window closes, set from the window or from the character's row in the Characters tab. A pin is kept over a scene change when the next scene has a character with the same id (session only).
- `CharacterObject.initialConfig`: a frozen copy of the character's configuration (the `_` keys of its data) as it was created. `CharacterController.config` (`CharacterConfigHooks`): the keys sized into the body at creation (`bakedKeys`) and `onChange(key)`, which recomputes what is derived from a key written from outside (the dynamic character's `__maxWalkableAngleCos`).
- Live character config editing (debug), in the Character state window's Properties group:
  - Number values are edited in place (Enter or blur commits, ArrowUp/ArrowDown step, Shift ×10, Escape cancels), clamped and stepped per key, with the unit and the key's description in the tooltip. `_maxWalkableAngle` is edited in degrees. Booleans toggle with a click on their icon. Keys typed into an editor don't reach the game's key bindings (the F-keys still do).
  - The keys sized into the body at creation (`_height`, `_radius`, `_crouchHeight`, `_skinThickness`, `_groundDetectorOffset`, `_groundDetectorRadius`) are shown locked.
  - A value that differs from the creation-time one is marked and gets a reset button. The group's header shows the changed count, "Reset all" and "Copy changes" (a `charData` snippet of the changed keys, to paste into the scene's code).
  - Every edit, reset and Reset all is one undo step (`character.config`); a held arrow key is one.
  - Edits are saved per scene and character id in `AEK_debugCharConfig` (only the values that differ from the creation-time ones) and applied when the character is created, in the debug environment only. A saved row has a blue dot, and the window header shows the saved count with a clear button for that character. The Characters tab's clear button clears them for this scene or all scenes. Clearing leaves the live values as they are.
- `applySavedCharacterConfig(character)`: for controllers, applies the character's saved debug config values. Call it once, right after assigning `character.controller` (`createDynamicCharacter` does). A no-op outside the debug environment.
- `confirmClearScope`'s optional `note`, a second paragraph in the clear dialog.
- The character edit window (debug) shows `kind` and `controlMode`.
- The `circleCheckCutout`, `circleXCutout`, `pin` and `lock` icons, and the `$debugBoolTrue`, `$debugBoolFalse` and `$debugValueFlash` Sass colours.

**Changed**

- Breaking: the dynamic character moved from `utils/character/dynamicCharacter.ts` to `core/Character/DynamicCharacter.ts`, with the shared types in `core/Character/CharacterTypes.ts`.
- Breaking: `createDynamicCharacter` takes `DynamicCharacterOpts` (`id`, `name`, `visual`, `body`, `charData`, `input`, `onLocomotionStateChange`) and returns `{ character, data, intent, controlFns }`. `input` replaces `inputMappings`. The `sceneId` option and the `camera` return field are gone.
- Breaking: `CharacterObject`'s `keyControlIds`/`mouseControlIds` are `keyBindingIds`/`mouseBindingIds`, and `meshId` is `visualId`. `createCharacter` takes `visual` (an object with an entity, or its app id; was `meshOrMeshId`) and a required `kind`.
- Breaking: `controlFns` only write the intent. `move(direction)` and `rotate` lost their `delta` argument (the tick applies its sub-step delta).
- Breaking: `getCharacters()` returns an array (was an id → object map).
- Breaking: the character system registers itself (`Character.ts`, order -10 in `APP_PHYSICS_STEP`); `registerDynamicCharacterSystem` is gone.
- The move is a vector: speed holds through turns, with no lag between the velocity and the facing. Diagonals are normalized. Holding W+S cancels out and counts as no move input.
- Jump, run and crouch are applied by the tick, so a jump while moving in `WORKER_THREAD` mode is no longer overwritten by that sub-step's velocity write.
- `CharacterObject.data` is mutated in place: nested objects keep their identity, so re-read `data[key]`.
- The tick makes no `isMoving()` call each sub-step (an RPC per character in `WORKER_THREAD` mode), allocates nothing and doesn't round values. `isAwake` is derived from the velocities.
- The wall cast and the floor ray ignore sensors. The floor ray also runs while idle, with at most one in flight per character.
- `createCharacter` with an id already in use replaces the old character, with a warning.

**Removed**

- `deleteDynamicCharacter`.
- The config keys `_groundedRayMaxDistance`, `_tumblingAngDamping` (now `_tumblingAngularDamping`), `__wasOnMovingPlatformLastFrame` and `_roundVelocitiesScalingFactor`.

**Fixed**

- The capsule was the wrong size for anything but the default height and radius, so the collider didn't match the mesh.
- A second input-mapped character took over the first one's keys, and deleting either one removed both sets.
- `hasMoveInput` cleared when one move key was released while another was still held.
- The get-up torque never eased in after the first minute of a session.
- `CharacterObject.data` was always `{}`, so the debug tracker showed an empty list.
- Holding W+S ran the move twice per sub-step.
- A character could cross or stand on slopes steeper than `_maxWalkableAngle`. It now slides down them, pushed by `_slopeSlideSpeed`.
- A sensor in front of a wall cancelled the wall slide, the wall cast was off-centre while crouching, and all characters shared one wall-hit result.
- `controlFns` kept writing to the body after the character was deleted, which crashed Rapier in `MAIN_THREAD` mode.
- `ShapeCastHitAPI`'s docs had the witness and normal pairs the wrong way round: `witness1`/`normal1` are on the hit collider, in world space.

### Toolkit 1.2.0 (Crescent)

**Added**

- `SunShadowFit` (`ecs/effects/SunShadowFit.ts`, `registerSunShadowFitEffect`): a `SUN_SHADOW_FIT` component on a directional light fits its shadow camera to the main camera's view, up to `maxDistance`, plus `casterExtension` toward the sun. The fit is snapped to shadow texels and written only when it changes. Optional: `cameraEntityId`, `followEntityId`, `direction` (setting it turns the sun), `lightDistance` and `snapToTexels`. It skips non-directional lights and managed ones (like the sky box's sun), with a warning.
- `generateTerrain`'s `heightModifier(x, z, h)` option, applied per vertex so the mesh, `heights` and `getHeightAt` agree.

### App 1.4.0 (Preschooler)

**Added**

- `topDownTest` scene: a `WORLD_FIXED` character on a 300 × 300 ground with hills on the East side (`generateTerrain` with a `heightModifier`, a TRIMESH collider), 15 seeded static obstacles and 25 dynamic props. The follow camera looks from the South, so W moves straight up the screen, and `SunShadowFit` keeps the sun's shadow over the view.
- `characterVisual.ts` (`createCharacterVisual`): the capsule-and-beak character visual, used by the gym and the top-down scene.
- `SunShadowFit` is registered in `AppECSPlugins.ts`, and `AppECSRegistry.ts` has its component and `APP_RENDER_SYNC_ORDER.SHADOW_FIT` (-0.75: after the camera rigs, before frustum culling).

**Changed**

- The gym uses the new character API. The player is `TANK` on WASD. A second character, `arrowKeysChar`, is `CAMERA_RELATIVE` on the arrow keys, with Enter to jump. The dummy writes its intent from an `APP_PHYSICS_STEP` system.
- `AppECSPlugins.ts` no longer registers the character system (the engine does).

## 2026-09-29 — skybox-overhaul

### Engine 3.0.0 (Zenith)

**Added**

- Layered sky box definitions (`SkyBoxDef`): a `base` layer (`COLOR`, `EQUIRECTANGULAR` or `CUBE_TEXTURE`, with `rotate`, cube `flipY` and `intensity`) and an `env` layer (`backgroundRoughness`, `backgroundIntensity`, `environmentIntensity`, and the env bake's `size`, `dynamic`, `updateAngleDeg` and `maxUpdatesPerSec`). `preset` names a template (see Presets below).
- Procedural sky layers: `atmosphere` (Preetham scattering, a port of three's `SkyMesh`, with a sky-only `exposure`, `sunIntensity`, `twilightLength`, `nightSkyColor` and horizon/zenith tints), `suns[]` (disc and halo; `suns[0]` drives the atmosphere), `clouds` (SkyMesh's, with a tint and wind direction; they need the atmosphere) and `ground` (the lower hemisphere's colour, with a `height` and aerial perspective). A layer is on when its key is there, unless it says `enabled: false`.
- Sky boxes with a procedural layer composite every layer into one background node and bake their environment from it (`fromScene` into a fixed target, at most once per frame and never while a scene loads). `env.size` is 64, 128, 256 or 512; `env.dynamic: false` bakes only on activation, rebuilds and `bakeEnvironment()` (new). Texture-only and colour-only sky boxes are unchanged.
- Sky lights: `suns[i].light` adds a directional light that follows the sun (AUTO colour from the atmosphere, fading out below the horizon, shadows following the active camera snapped to shadow texels), and `ambientLight` a hemisphere or ambient light (off by default). Both are ordinary ECS lights.
- Day-night cycle (`dayNight`): the sun and moon are placed from a time of day (latitude, day of year, axial tilt, north offset), and the stars turn with the sky. It advances with the app loop by default (`timeSource: 'APP' | 'MAIN' | 'MANUAL'`) and is driven at runtime with `setTimeOfDay`/`getTimeOfDay`, `playDayNight`, `pauseDayNight`, `isDayNightPlaying`, `setDayNightSpeed`/`getDayNightSpeed` (negative runs it backwards) and `setDayNightCycleDuration`. `getSunDirection`, `getSunElevation`, `getMoonDirection` and `getMoonPhase` read the sky. Nothing is allocated per frame while it plays.
- While the cycle moves, the environment re-bakes once the sun or moon has turned `env.updateAngleDeg` (default 1°), at most `env.maxUpdatesPerSec` (default 1) times a second, and once more when it stops or reverses. `env.size` defaults to 128 with day-night.
- `moons[]`: a disc lit into its `phase` (fixed, or `phaseMode: 'CYCLE'` over `lunarCycleDays`), with earthshine, limb darkening and an optional `texture` (`DISC` or `EQUIRECTANGULAR`). `moons[i].light` is a managed directional light that only shines at night (scaled by the lit fraction; no shadow by default). Clouds get moonlight at night.
- `stars`: procedural stars (cube-projected, two grids, colour temperatures, twinkle), faded in through twilight by `fadeRange` and turning with the sky, with an optional `milkyWay` band. They cost nothing by day and are never baked.
- `isAppPlaying()` in `MainLoop.ts`: a cheap per-frame read of whether the app loop plays.
- Sky box debug tab: a Day-night folder (a runtime transport: play, ×−10…×100 speed buttons, a speed slider, a time scrub that pauses while dragged, and readouts; and the cycle's config), Moons (with a Light subfolder) and Stars folders, and a bakes-per-second readout.
- Managed entities: `CoreEntityOpts.managedBy` (code only) adds the new `MANAGED_BY` component. A managed light gets no saved debug overrides, and the Lights tab shows it read-only with a link to its manager's tab.
- `openDebuggerTab(id)`.
- Sky box debug tab: Suns (with a Light subfolder), Atmosphere, Clouds, Ground and Ambient light folders, and env bake settings and stats (bake count, CPU and GPU ms) in the Environment folder.
- Sky box API in `core/SkyBox/SkyBox.ts`: `registerSkyBox`, `setActiveSkyBox`, `getActiveSkyBox`, `updateSkyBox`, `activateSceneDefaultSkyBox`, `getSceneDefaultSkyBoxId`, `getActiveEnvironmentTexture` and `onSkyBoxChange`, plus the `SkyBoxDef` and `ActiveSkyBox` types.
- `gatherAppData` validates `*.skybox.json` files and inline scene sky boxes, keeps their `debugData` outside production, and deep-merges a scene's save entry into the definition.
- Sky box debug tab: Base and Environment folders (each with "Reset layer"), Copy JSON, and a clear button for the stored edits. Edits persist per scene and sky box, and only the values that differ from the definition are stored. Undo/redo covers every value, layer resets and the selection.
- `utils/deepMerge.ts`.
- `nebulae[]` (up to 8): procedural nebulae (`seed`, `direction`, `size`, `falloff`, `stretch`/`orientation`, 2–3 colour stops, `density`, `octaves`, `warp`, `dust` lanes, `brightness`). They are baked into one HalfFloat cube (`env.nebulaSize`: 256, 512 (default) or 1024 per face, no mipmaps) only when they change, at most once per 150 ms while a value is dragged, and the sky samples it with one lookup. They turn with the sky under day-night, and the env bake samples the same cube, so reflections take their colours. `starBoost` adds live stars inside a nebula.
- Up to 4 suns and 2 moons. An extra sun is a disc and glow with an `AUTO` or hex `color` and an optional managed light (no shadow by default); with day-night, `rotateWithSky` (default true) turns it with the sky from where it stands at the start time. `moons[1]` is a second orbit with its own phase. `suns[0]` still drives the atmosphere, the stars' fade, the clouds, the ground and the ambient light. `getSunDirection`, `getSunElevation`, `getMoonDirection` and `getMoonPhase` take an index (default 0). The debugger warns when more than two sky lights cast shadows.
- Presets: `preset: 'DAY_SKY' | 'NIGHT_SKY' | 'DAY_NIGHT' | 'SPACE'` (template version 1). The definition's keys merge over the template, and its arrays and `base` replace the template's. `gatherAppData` resolves JSON presets at build time, so the runtime only sees plain definitions; code definitions go through `resolveSkyBoxPreset`. `base` is optional with a preset. SPACE is a near-black base, dense always-visible stars, one sun with a light and two nebulae, with no atmosphere, ground or clouds.
- Sky box debug tab: a Nebulae folder (the nebula creator: a list with add at view, duplicate and remove; every param; "Randomize seed"; "Point at view"; and the nebula cube's size, memory and bake stats), Suns and Moons lists, and "Apply preset" (undoable, `skybox.applyPreset`). List edits are one undo step each.
- Scene-scoped debugger tabs: `createDebuggerTab({ sceneId })` removes the tab when that scene exits. If the tab was open, the drawer opens it again when the scene re-creates it, including after a reload.
- `hydrateDebuggerTabState` is exported, for values a module needs before its tab registers.
- Debug environment ball: a reflective sphere left of the axes gizmo that shows the environment map PBR materials sample (not the background) and turns with the active camera. Debug Tools → Helpers: "Show environment ball [F9]", "Show env ball in main camera" and "Env ball roughness" (persisted in `AEK_debugTools`).
- Debug shortcuts: F5 plays in production test mode, F6 toggles the main loop and F7 pauses or plays the app loop (both with a toast), F9 toggles the environment ball. With the main camera active, F9 and F10 on a hidden gizmo also turn on its "in main camera" option, and every gizmo toggle shows a toast. All of them can be rebound through `AppConfig.debugKeys`. Undo/redo toasts show the undo or redo icon.
- Production test mode keys: F5 stops production test mode, F6 toggles the main loop and F7 pauses or plays the app loop (no toasts). Each gives way to an app binding of the same key.
- `yieldToOtherBindings` on `KEY_UP`/`KEY_DOWN` key bindings: the binding doesn't fire for an event another binding also fires for.
- `registerPhysicsAPIDebugGUI()`: loads the Physics API debug module and restores its saved world settings before the first physics world is created (`InitEngine` calls it).

**Changed**

- Breaking: the sky box module moved from `core/SkyBox.ts` to `core/SkyBox/SkyBox.ts`.
- Breaking: `createSkyBox` takes a `SkyBoxDef`. The legacy `{ type, params }` props and JSON still work, with a dev warning. `isCurrent` becomes `isDefault`, `params.roughness` becomes `env.backgroundRoughness`, and `rotate` is in radians (the legacy cube rotate was a multiple of π).
- Sky boxes use three.js's standard orientation, and the background and the environment sample the same direction. Legacy definitions convert to `rotate: π` (equirect) or `flipY: true` (cube), which keeps their look. A cube's `flipY` now turns it upside down (a half turn about X).
- Activating a sky box sets `scene.environmentIntensity`, `backgroundIntensity` and `environmentRotation` from its definition; clearing resets them.
- The debug localStorage key `AEK_debugSkyBoxStates` is replaced by `AEK_debugSkyBox`. A saved background roughness is migrated once, and the old key is removed.
- `deepMerge` merges an index object (`{ "0": { ... } }`) into an array by index instead of replacing the array.
- The PostFX profiler's GPU timing moved to a shared debug timer (`_dbg__GPUTimer.ts`), also used by the env bake stats.
- `createPhysicsAPIDebugGUI()` is synchronous and needs `registerPhysicsAPIDebugGUI()` first.
- The axes gizmo shortcut moved from F8 to F10.
- Debug Tools → Helpers: the environment ball options come before the axes ones.

**Removed**

- `defaultRoughness`, `defaultSkyBoxState`, `SkyBoxState`, `SkyBoxProps` (now `LegacySkyBoxProps`), `LS_KEY_ALL_STATES`, `NO_SKYBOX_ID`, `extractSkyBoxParamsFromState`, `getEnvMapRoughnessBg`, `getCurSceneSkyBoxSceneId`, `deleteCurrentSkyBox` (use `setActiveSkyBox(null)`) and `applySkyBoxForScene`.
- `DebugToolsState.env` (the unused env ball state).
- `PROJECT_METADATA.mergeVersion` (deprecated in 2.1.0).

**Fixed**

- Materials got no view-dependent reflections and ignored their own roughness: the environment was sampled with the background's direction and roughness. Scenes can look more reflective; tune `env.environmentIntensity`.
- Cube sky boxes didn't light materials at all, and equirect lighting came in upside down relative to the background.
- A non-HDR equirect's `path` was dropped, a roughness of `0` was lost, and an empty `colorSpace` wasn't treated as unset.
- An equirect's orientation depended on where its texture loaded (main thread or assets worker).
- Sky box selections in the debugger could race each other.
- `setCurrentScene` didn't reset the root scene's `environmentNode`.
- `createRigidBody` ignored `gravityScale: 0` (a falsy check), so such a body still fell.
- The Physics API tab's saved world settings (gravity, timestep, solver iterations) were pushed into the running world after the start scene had loaded, overwriting what the scene set. They are now restored before the first world is created, and every world is built from them.
- While the drawer showed a fallback tab, its scroll position overwrote the saved tab's.

### Toolkit 1.1.0 (Crescent)

**Added**

- `generateAsteroid` (`geometry/generateAsteroid.ts`): a seeded, semi-low-poly asteroid (`radius`, `detail` 1–10, `seed`, `shape`, `noise` lumps, `craters` with raised rims, `flatShading`). It returns the `geometry`, the `hullVertices` for a `CONVEXHULL` collider, `volume`, `hullVolume` (what Rapier's mass uses) and `boundingRadius`.
- The `asteroid` material (`materials/asteroid.material.json` + `asteroid.tsl.ts`): procedural object-space mottling, pits and speckles, with roughness and a derivative bump from the same field. Every input sits on `colorNode`, so one `seed` override changes the colour, roughness and bump together.
- `MutualGravity` (`ecs/effects/MutualGravity.ts`): N-body gravity between dynamic bodies, in `APP_PHYSICS_STEP`, with Plummer softening, each pair computed once and no per-step allocations. `registerMutualGravityEffect`, `addGravityBody`/`removeGravityBody`/`clearGravityBodies`/`getGravityBodies` and `setMutualGravityConfig`/`getMutualGravityConfig`/`getMutualGravityDefaults` (`G`, `softening`, `enabled`). Its bodies are cleared on scene exit. It isn't deterministic in `WORKER_THREAD` mode.

### App 1.3.0 (Preschooler)

**Added**

- `skyShowcase` scene: a `dayNight` sky box with every procedural layer on a 5-minute day, rows of metal and dielectric PBR spheres (roughness 0 to 1) and a stone gate that casts long shadows. It is the verification scene for the sky box plans.
- `scene01_v2`: a row of PBR spheres (roughness 0 to 1) that show the environment.
- `space` scene: the `space` sky box (SPACE, plus a small blue second sun) around four procedural asteroids with zero world gravity and mutual gravity. Three start on loose orbits round the biggest, and one falls in to hit it. In the debug env, the scene's own "Space demo" tab has the gravity's G, softening and on/off, "Reset asteroids", "Spawn asteroid", the group's energy and an asteroid list.
- The showcase also lists the `space` sky box, to check the nebula reflections on its spheres.
- `MutualGravity` is registered in `AppECSPlugins.ts`.

**Changed**

- The app's sky boxes (`scene01`, `scene01_v2`, the gym and `basicSkybox.skybox.json`) use layered definitions, with the same look.
- `dayNight.skybox.json` uses `"preset": "DAY_NIGHT"` plus its own cycle, with the same look.
- The gym's environment intensity is set in its sky box definitions (`env.environmentIntensity`) instead of by hand on scene enter and exit.

## 2026-09-30 — add-on-screen-tools-disabler-settings

### Engine 2.3.0 (Morning)

**Added**

- "Disable on-screen tools" (debug only): the on-screen tool groups, the debug drawer handle, the stats panel and the axes gizmo become click-through, so clicks and drags reach the canvas under them. All but the gizmo (which renders into the canvas) are dimmed to a configurable opacity. Keyboard shortcuts and the drawer contents keep working. It is applied at boot, before the first scene load, and set with a body class (`aekOnScreenToolsDisabled`) and a CSS variable (`--aek-disabled-on-screen-tools-opacity`), so rebuilt tool groups keep it.
- The `§` debug shortcut (`sc-toggle-on-screen-tools`, rebindable through `AppConfig.debugKeys`) toggles it and shows a toast naming the key that was pressed. It also matches with modifiers held, for layouts where § is a shifted key.
- `toggleOnScreenToolsDisabled()` (`debug/DebugToolsManager.ts`).
- The axes gizmo slot has a global class, `aekAxesGizmoSlot`.

**Changed**

- The Debug Tools Controls tab's "Production test mode" folder is now "On-screen tools". It holds "Disable on-screen tools [§]", "Disabled on-screen tools opacity" and the existing prod test switch.
- `DebugToolsState.prodTestMode` is replaced by `onScreenTools` (`showOnScreenToolsInProdTest`, `disableOnScreenTools`, `disabledOnScreenToolsOpacity`). A saved `prodTestMode` is migrated on load and written back right away.
- The on-screen tool groups, the drawer handle and the stats panel fade their opacity changes (0.2s).

## 2026-09-29 — ray-casting-refactoring

### Engine 2.2.0 (Morning)

**Added**

- `castRayFromDirection(objects, origin, direction, opts?)` (what `castRayFromPoints` used to do).
- `RayCastOpts` (exported): `near`, `far`, `target`, `perIntersect` (return `false` to stop), `countInStats` and `debug` (`RayDebugOpts`: `id`, plus optional `color`, `inactiveColor`, `width`, `holdMs`, `fadeOutMs`, `showHit` and `depthTest`).
- Opt-in screen-space dashes for thick lines: `LineProps.dash` (`{ dashPx, gapPx }`, fixed at creation, FAT backend only) and `LineObject.setDash(dashPx, gapPx)`, a uniform write where a gap of 0 draws solid. The pattern restarts at each segment. Lines without `dash` keep their exact shader.
- Ray cast controls tab: a "Three.js rays" folder with the helper settings (show, show rays without an id, force kind colors, active and inactive color, width, hold, fade out, dash and gap), applied live and persisted.
- Ray cast statistics API, now in the core (it used to live in the debug module): `setRayCastStatsEnabled`, `isRayCastStatsEnabled`, `getRayCastStats` (one reused snapshot object, rays per rendered frame) and `resetRayCastStats`.
- `IntervalCounterStats` (`utils/stats/`): an allocation-free per-frame counter with rolling min/max and average windows.
- `createPercentagePie()`: a pie CMP updated with `set(percentage)`.
- Physics query statistics (`PhysicsAPI.ts`): `setPhysicsRayStatsEnabled`, `isPhysicsRayStatsEnabled`, `getPhysicsRayStats` (one reused `PhysicsRayStats` object: rays and shape casts per rendered frame, counted when issued, plus `pendingQueries` waiting for a worker reply) and `resetPhysicsRayStats`, reset on every scene enter.
- Physics queries can be drawn as `'PHYSICS'` ray helpers (debug only, `setPhysicsRayHelpersEnabled`). The line appears when the query is issued and gets its hit when the result arrives, about a frame later in `WORKER_THREAD` mode.
- An optional trailing `debug?: RayDebugOpts` parameter on `castRay`, `castRayAndGetNormal`, `intersectionsWithRay` and `castShape` (and their `*Sync` forms). It stays on the main thread.
- `PhysicsQueryObserver`/`PhysicsQueryKind`, and `EngineAPIType.setQueryObserver`, which a physics backend must now implement. With nothing observing, a query costs one null check, and the worker's engine never observes.
- Ray cast controls tab: a "Physics rays" folder with the same helper settings, an "Enable physics ray statistics" toggle and the physics stats (rays, shape casts and, in `WORKER_THREAD` mode, pending queries), persisted.
- `RAY_STATS_WINDOWS`: the stats windows shared by the Three.js and physics ray counters.
- A "Respect depth" helper setting per ray kind (Three.js and physics folders, persisted): geometry in front then hides the helpers. Off by default, so they still draw on top. A ray's `debug.depthTest` overrides it.
- `dynamicCharacter`'s floor ray and wall cast carry helper ids (`char_floor_<entityId>`, `char_wall_<entityId>`).
- Ray tester windows (debug only), opened from two new buttons in the Ray cast controls tab. The Three.js ray tester casts through `castRayFromDirection`/`castRayFromPoints` into the current scene or one entity. The physics ray tester runs `castRay`, `castRayAndGetNormal` or `intersectionsWithRay` in either `workerTarget` mode, with filter flags, filter groups and exclude-by-app-id. Each has three aim modes (origin + direction, origin → target point, active camera forward), its own helper settings, and a Fire button. The results list each hit's distance or toi, point, normal and entity/app id, with copy as JSON. The origin and target point can be picked with a click on the scene.
- The ray testers' params are saved per scene (`AEK_debugRayTester`), with a clear button in each window and one for both in the Ray cast controls tab. The tester state holds a list of rays, ready for multi-ray patterns.
- `RAY_TESTER_ID_PREFIX` (`'rayTester_'`): physics queries whose `debug.id` starts with it are drawn but not counted in the physics ray statistics.

**Changed**

- `castRayFromPoints(objects, from, to)` is point-to-point: `to` is the end point (it was treated as a direction), and hits beyond it are left out.
- `near`/`far` (and the deprecated `startLength`/`endLength`) are applied by the raycaster, so they filter the returned hits too, not only the per-hit callback. A passed `target` array is cleared before it is filled.
- The ray cast statistics count rays per rendered frame (frames skipped by the FPS limiter are no longer counted as frames).
- The Ray cast controls tab updates its statistics from cached elements five times a second while the tab is visible, instead of re-rendering the block every frame. The max and min rows are merged into one "max / min" row per window.
- `PercentagePieHtml` renders one element (a CSS conic gradient) instead of seven nested ones.
- `castRayFromAngle` no longer allocates a vector per cast.
- The Ray cast controls tab's Three.js stats heading is "Three.js ray stats:".
- `filterPredicate` on the physics query methods is documented as not supported yet (it was always ignored).
- Ray debug helpers are pooled thick lines with a hit cross, drawn by a shared renderer (`core/Debug/_dbg__RayHelpers.ts`, ready for physics rays). A helper stays solid for a hold time after its last cast, then turns dashed in the inactive color and fades out, instead of being disposed the first frame its ray isn't cast. Rays without an id can be shown too. `deleteAllRayHelpers()` hides and recycles them. The persisted `showAllRayDebugHelpers` toggle is migrated to the new `threeShow` setting.

**Deprecated**

- The `RayCastOpts` aliases `helperId`, `helperColor`, `startLength`, `endLength`, `perIntersectFn` and `optionalTargetArr` (use `debug.id`, `debug.color`, `near`, `far`, `perIntersect` and `target`).
- `PercentagePieHtml`'s `size` option (it has no effect).

**Removed**

- `countRayCastFrames` and `cleanUpRayHelpers` (internal plumbing).

**Fixed**

- `PercentagePieHtml` joined extra classes with a comma.
- The ray helper cleanup ran once per ECS world each frame instead of once.
- `castRayAndGetNormal` in `WORKER_THREAD` mode returned the raw worker message instead of the hit, with an unmapped collider id, and dropped the exclude filters. **Behavior change:** the character controller now really evaluates ground slopes in worker mode (its floor normal was always read as flat) and its floor ray no longer hits its own body.
- `intersectionsWithRay` threw in `WORKER_THREAD` mode (the worker replied with `hits` instead of `intersections`), and it ignored a callback returning `false`.
- The physics `pendingQueries` count was lowered by the results of queries it never counted (eg. issued while the statistics were off, with the physics helpers on).

## 2026-09-29 — spatial-index-system-visualizer

### Engine 2.1.0 (Morning)

**Added**

- Spatial index visualizer in the "Spatial index" debugger tab: wireframe boxes for the occupied grid cells and, separately, for the oversized tier's members, each with its own checkbox and color picker (persisted).
- `SpatialGrid.cellSize`, `SpatialGrid.getOccupiedCellBoundsInto(out)` and `SpatialGrid.getOversizedBoundsInto(out)`.
- `PROJECT_METADATA.toolkit`, the `x-toolkit` meta tag, the `%TOOLKIT_*%` HTML placeholders and a toolkit line in the boot console log.
- Optional `engineVersion`/`toolkitVersion`/`appVersion` in save data `__meta`. `gatherAppData` warns when an applied save entry was stamped under another major version.

**Changed**

- The version checksum also covers the toolkit version and codename, and no longer includes the merge version (existing checksum values change once).
- The boot log no longer writes versions into `#engineVersion`/`#appVersion` DOM elements (they no longer exist).

**Deprecated**

- `PROJECT_METADATA.mergeVersion`, to be removed in the next major version. The `x-merge-version` meta tag is removed.

**Fixed**

- The physics debug wireframe of heightfield colliders was drawn with the wrong layout (sheared and transposed).
- A heightfield collider's column count was read from `nrows`, which broke non-square heightfields.

### Toolkit 1.0.0 (Crescent)

**Added**

- Versioned on its own for the first time (`toolkit_metadata` in `package.json`; it was previously covered by the engine version). Its codenames follow the moon's phases.
- Included in the `yarn docs` TypeDoc output.

### Project

**Added**

- `yarn checkVersions` checks the versioning rules; `--against main` also checks each part's bump. The Stop hook runs the base check whenever `package.json` changes.
- `yarn tagRelease` tags a merge on `main` per part (`engine-v…`, `toolkit-v…`, `app-v…`).
- This changelog.
