## The character

The scene's JSON places the character from its asset, so its body, its brain, its model and its
graph are all made in the scene's load:

<<< src/app/examples/armedCharacter/exampleArmedCharacterHero.character.json

- **`clipSets` has three:** the locomotion's clips, the pistol's and the rifle's. This character
  always has both guns, so it has their stances' sets from the start. One that finds a gun later
  gets its set then, with [`setAnimationClipSet`](api:setAnimationClipSet) (see
  [Stances](hub:features/animation#stances)).
- The brain, `WORLD_FIXED`, moves it in world directions from an input map JSON, as the
  [Character example](hub:examples/character#the-character)'s does. The map has the guns' keys
  too: the brain reads its own actions, the scene's code the rest.
- **`groundDetectorOffset: 0.18`** goes with the radius of 0.3. The sensor that finds the ground is
  sized by the radius but placed by this offset, whose default (0.3) suits the default radius of 0.5:
  on a slim body it hangs above the floor, and the character slides and never jumps. Until
  [that's fixed](hub:issues/small-character-never-grounded), set it to 0.6 × the radius.

The scene lists what its code spawns, the pistol and the rifle, next to the character:

<<< src/app/examples/armedCharacter/exampleArmedCharacter.scene.json collapse

The gather adds the rest to the scene's data: the mannequin, the graph, the three clip sets and the
clip files they name.

## The guns

The two guns are data: each one's asset, stance, where it rests, its draw's and its holster's clips,
its muzzle and where the left hand holds it.

<<< src/app/examples/armedCharacter/exampleArmedCharacter.ts#gun-data collapse

Both are spawned on their rests, and each moves to the hand and back at its clips' `grip`:

<<< src/app/examples/armedCharacter/exampleArmedCharacter.ts#guns

- **Three sockets.** `holsterR`, `rifleBack` and `weaponR` are named places in the mannequin's rig
  JSON: on its hip, across its back and in its right hand. [`attachToBone`](api:attachToBone) puts
  a gun on one, and attaching it again moves it. Any model with those sockets can carry these guns,
  and both guns are held by `weaponR`: each one's origin is its grip.
- **The `grip` notify** comes in the frame the hand takes a gun or leaves it, so the swap doesn't
  show. Each gun's draw and holster tell it.
- **The clip says which gun, and which way.** Press F again during the holster, and it plays to its
  end before the next draw. The `armed` flag is true again by then, so asking it at the holster's
  `grip` would keep the gun in a hand that has let go.
- **The barrel is the gun in the hand.** At each draw's `grip` the graph's `barrel` target moves to
  that gun at its muzzle, for the `AIM_IK` (see [Aiming](#aiming)).
- An attachment is only for what's shown: an entity with a physics body is refused. A dropped gun
  gets its body once it's [detached](hub:features/animation#bones-sockets-and-attachments).

## The hands

Two targets a gun, set once in `spawnAsync`, put the mannequin's hands on it through the graph's
[`HAND_IK`s](hub:features/animation#the-hands):

- **Where it rests:** `holster` or `rifleSling`, the same socket the gun rests in. Over the draw
  and the holster the right hand's `weaponR` goes onto it, so it takes the gun where the gun is and
  leaves it there. On the Ækasha mannequin the clips' hand is within 2 cm of it already; on a model
  whose clips were made for another skeleton, such as the toolkit's MPFB human, it's what keeps the
  gun from jumping at the swap.
- **Where the left hand holds it:** `supportGrip` on the pistol, `handguard` on the rifle, each the
  gun with an offset in its own frame (`hold` above). Through the idle and the shots the left hand
  stays on it, whatever the aim's poses and the `AIM_IK` do to the arms: without it, the left hand
  comes up to 5 cm off the pistol at the aim's ends.
- **The rifle's reload** takes the left hand off the handguard to the magazine and back. The clip's
  curves say when, so the hand goes where the clip puts it there, and back onto the handguard after.

## The keys

<<< src/app/examples/armedCharacter/exampleArmedCharacter.ts#keys

- **The stance is a Fact.** `setArmed` writes the picked gun's stance (`'PISTOL'` or `'RIFLE'`) or
  `'UNARMED'`, and the graph plays the draw or the holster over whatever the legs do. Nothing here
  waits for it.
- **Q picks the other gun.** With a gun out it writes the other's stance at once: the graph
  holsters the one, then draws the other.
- **Firing and reloading are actions:** asked for once, and the graph plays them when it can.
  `wait: 0.3` keeps a request for 0.3 s, so a press just before the draw or a reload ends still
  counts. A shot during a shot needs no wait: the graph starts it again at once. With no gun out
  nothing takes a request, and it's refused (below).
- The `armed` object is all the two systems below share with the keys.

<<< src/app/examples/armedCharacter/exampleArmedCharacterPlayer.inputMap.json collapse

## Facing the target

An aim has two halves. The body's is the simulation's:

<<< src/app/examples/armedCharacter/exampleArmedCharacter.ts#turn

- **In the physics step**, since the facing is the body's: it changes how the character moves and
  what it bumps into. It reads the body's own position there, never the one that's drawn.
- With `faceYaw` set, the character keeps facing the target whichever way it moves, so the graph
  plays the moves as strafes and walks backward.
- `null` gives the facing back to the brain, which turns the character to its move.
- The graph never turns the body. Without this system the spine would follow a target to 90° either
  side, and stop there.

## Aiming

The gun's half is for what's shown, once a frame:

<<< src/app/examples/armedCharacter/exampleArmedCharacter.ts#aim

- [`getAimAngles`](api:getAimAngles) gives the yaw and the pitch to a point in the world, and the two
  Facts pass them to the graph. The spine takes the yaw, the aim's poses the pitch.
- **From the right hand**, not the chest: the pistol runs beside the line from the chest, and would
  miss by about 25 cm.
- **The two halves meet.** The yaw is against the body's facing, so while the body is still turning
  the spine takes what's left, and the gun gets there first. Press T with the next target behind the
  character to see it.
- **Then exactly on it.** The poses and the yaw get the barrel within a degree or two of the target,
  most of a degree level and more steeply up or down. The graph's `AIM_IK` turns the spine by the
  rest: `aim` is the target, set beside the Facts, and `barrel` the gun in the hand, set at its
  draw's `grip` with its muzzle as the offset ([The guns](#the-guns)).
- **The barrel follows the gun.** It's read where the gun is attached, so it's in the hand after the
  draw's `grip` and on its rest after the holster's, where it corrects nothing. A shot's kick and a
  reload's tip stay the clips': the graph turns the correction off while they play.
- `angles`, `fromHand` and `aimAt` are made once, not each frame: the calls copy what they read.

The [Aiming](hub:features/animation#aiming) guide has how the graph does its part, and
[The barrel on the point](hub:features/animation#the-barrel-on-the-point) what the correction
measured.

## The laser

<<< src/app/examples/armedCharacter/exampleArmedCharacter.ts#laser

- **A line on each gun:** [`createLines`](api:createLines) with `attach: { to: 'ENTITY' }` follows
  the gun, and its `localTransform` puts its start at the muzzle. Its one segment runs along +z, the
  barrel, a metre long, and the system stretches it to the target's distance.
- **It ends on the target** only when the barrel points at it. Aim at the low target or the high
  one, and it does: the `AIM_IK` has closed what the poses missed.
- **After the sockets:** the system runs in `APP_RENDER_SYNC` at
  `APP_RENDER_SYNC_ORDER.POSE_CONSUMERS`, after the animation and the bone sockets placed the
  gun this frame. Earlier, the laser would trail the gun by a frame.
- Shown only while its gun is out and in the hand: from the draw's `grip` to the holster's.

## The look

<<< src/app/examples/armedCharacter/exampleArmedCharacter.ts#look

- **The graph's target `lookAt`** turns the spine, the neck and the head toward the orb
  ([The look](hub:features/animation#the-look)). Set each frame, as the orb moves; `null` lets go,
  and the head eases back to its clip over 0.3 s. Press L.
- **In front only:** past 100° off the character's forward the head lets go of the orb and eases
  back, and picks it up again as it comes round.
- **With a gun out** the chest stays on the aim, and the neck and the head turn to the orb.
  Holstered, the chest takes its share of the look too.
- **The orb's place is the physics' step clock's,** [`getPhysicsSimClock`](api:getPhysicsSimClock),
  not the frame's: at a given step it's in the same place on every run, so a test sees the same
  look.
- `position` is made once and written in place: the orb's transform and the target read it.

## The muzzle flash

<<< src/app/examples/armedCharacter/exampleArmedCharacter.ts#flash

- The flash is on the hand's socket too, `weaponR`, with the muzzle of the gun in the hand as its
  `offset`: the one the barrel and the laser use. The `shot` notify moves it there and shows it for
  50 ms; the rest of the time it's hidden.
- **It's only the look of a shot.** Nothing is hit in this scene. A game casts the shot's ray in the
  simulation, at the step the shot was asked for, and never from a notify: a notify comes on the
  frame's clock, at another step on every run.

## A hit

<<< src/app/examples/armedCharacter/exampleArmedCharacter.ts#hit

- `hitYaw` is where the hit came from, against the body's facing. Here that's the target, so with a
  gun out the chest is thrown straight back. Holster it, walk so that the target is at the
  character's side or back, and press G: the same clip leans the other way.
- `hitArea` picks the clip: the head, the stomach and the shoulders have their own
  ([Hits and breath](hub:features/animation#hits-and-breath)).
- **A hit is only the flinch.** It doesn't stop a reload or push the body. What a hit costs is your
  game's to decide.

## What became of an action

<<< src/app/examples/armedCharacter/exampleArmedCharacter.ts#action-events

The channel `animation.action` tells each action's `START`, then its `END` or its `CUT`, or that it
was `REFUSED`. Press R with no gun out: after 0.3 s the line says `reload REFUSED`. A
game does its counting here: the ammunition goes in at `reload END`, not at a `CUT`. See
[Actions](hub:features/animation#actions).

## Try it

- `?isDebug=true&startScene=exampleArmedCharacter&exampleArmedCharacterDrawn=true` starts with the
  pistol drawn; add `&exampleArmedCharacterGun=rifle` for the rifle.
- In debug mode, open the drawer's **Animation** tab and click the character's row: its window shows
  each layer with its AnimState and weight, and the Facts as they change. Draw, fire and turn with it
  open. Its **Pose modifiers** show the `AIM_IK`'s miss before and after its turn, the `LOOK_AT`'s
  angle to the orb and each `HAND_IK`'s gap, how far the clip's hand was from its target; each
  one's **Draw** draws it.
- In the **Events** tab, press **Record** on `animation.action` and `animation.notify`, then draw and
  fire. The `shot` comes between `fire`'s `START` and `END`; the draw tells only its `grip`, being a
  change of stance and no action.
- Comment out `startTurning(armed)` and draw on a target, then walk past it: the spine follows to
  90° and stays there.
- Comment out the `setAnimationTarget(hero, 'barrel', …)` line and draw on the high target: the
  laser ends a little beside it, where the poses alone point.
- Comment out the `setAnimationTarget(hero, gun.hold.target, …)` line, draw the pistol and aim at
  the high target: the left hand comes off the grip.
- Change `'CHEST'` to `'HEAD'` or `'STOMACH'` in `takeHit`.

For a crate in both arms or a lantern in one, the graph has the stances: see
[The upper body](hub:features/animation#the-upper-body). For a weapon of your own,
[Add a weapon stance to the upper body](hub:techniques/animation-upper-body) makes its clips and
puts it in the hands.

Back to the [examples](hub:examples).
