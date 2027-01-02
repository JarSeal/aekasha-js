**Title:** After the toolkit graph's front get-up, the character stands in the clip's wider stance until it moves (FOOT_LOCK holds it)

Status: open
Category: Animation, Toolkit
Found: 2027-01-02, p406 Phase 4 section 4 (the gym's `?ragdollSpike=character`)
Our workaround: none (a move lets the feet go)

## What happens

The toolkit's `humanoidLocomotion` graph ends `getUpFront` (`GetUp_Front`, a gap clip made by
script from the library's clips) in `idle` at its end (`exitPhase` 1, a 0.3 s `INERTIALIZE`). The
clip's last frame stands with its feet 57.1 cm apart. `Idle_Loop` stands with them 46.8 cm apart,
and `getUpBack` (`LayToIdle`) ends in it (46.8 cm). After the front get-up the feet stay 57.1 cm
apart: the same 1.5 s later in `idle`, on the Ækasha mannequin (`MAIN_THREAD`; the get-up's end the same on both worker targets). The idle's
upper body over the held legs reads as a lean with one foot back, until the character moves.

It's the same after a tumble's front get-up (the same row), and after a ragdoll's (p406's
hand-over into it). The gym's `?ragdollSpike=character&gymCharacters=off` shows it at each front
get-up's end. Its `[RagdollSpike] character` lines give the spread at the end, 1.5 s later, and
the idle's.

## Why

`FOOT_LOCK` takes a foot where it shows once its planted share (the active AnimStates' contacts)
reaches 0.5, and holds it while the share stays up (`FootModifiers.ts`' `updateFootLock`). Its
weight in the graph is off in `GET_UP`, but the controller leaves `GET_UP` after its 1000 ms, at
1.5 s of the clip's 2.8 (1.5×), and `humanoidLocomotion.clipSet.json`'s `getUpFront` has both feet
down to its end (the right from 1.4 s, the left from 1.9 s). So the lock takes the clip's wide
stance in the get-up itself. `Idle_Loop`'s contacts (both feet, its whole length) keep the share
at 1 through the 0.3 s switch and after, and the idle's feet are about 5 cm from the get-up's each,
inside `maxDistance` (0.15 m): the lock never lets go. `LayToIdle` ends in the idle's stance, so
the back get-up's lock holds the right feet.

## What would fix it

Any of:

- the gap clip's end in the idle's stance (`ualHumanoid_gapClips.blend`, `GetUp_Front`'s last
  frames), as `LayToIdle` ends: the lock then holds the idle's feet;
- the lock letting a held foot go where a new AnimState's clip puts it more than a few cm off
  (a re-plant: a small step into the new stance);
- the lock's weight off in the get-up AnimStates by state, not by the controller's `GET_UP` (a
  condition on the AnimState, as the ragdoll's `!ragdoll`), so it locks only in the idle's own
  frames; the inertialization's first frames still show the get-up's feet, so this alone may
  lock part of the gap.

The first fixes it for this row alone and is the clip's fault; the second changes `FOOT_LOCK`
for every graph.
