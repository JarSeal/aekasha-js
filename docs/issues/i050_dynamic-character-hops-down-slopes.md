**Title:** A dynamic character walking down a slope or steps hops: off the ground most of the way, in FALL half of it

Status: open
Category: Characters
Found: 2026-12-13, p385 Phase 4 section 1 (`FloorMotionRapier.test.ts`, measuring the floor the locomotion graph's feet read)
Our workaround: none in the controller. The animation reads the floor ray instead of the state where it matters (p385 L35, L36: the visual stands on the floor the ray sees, and the toolkit graph's walk-offs wait for the floor to be far)

## What happens

The gym's character (1.6 × 0.5 m, its config; friction 2 on the slopes, 1 on the steps) walking
down a 25° slope, the gym's 26.5° ramp stairs, or 0.2 m steps with no ramp, on `MAIN_THREAD`:

- **At the walk (3.7 m/s):** off the ground 47-56 of the 65-70 steps on the way down, `FALL`
  for 29-38 of them in runs of up to 11-17 steps (`FALL` comes 100 ms off the ground), 2-3 `LAND`
  events. Its bottom is up to 0.30-0.45 m over the face.
- **At the run (5.55 m/s):** `FALL` runs up to 24-34 steps (0.57 s), 0-1 `LAND`s on the way down,
  the bottom up to 0.6-0.84 m over the face.

Up the same slopes it rides the face (0.05-0.06 m over it: the capsule's rounded bottom), and it
stands on them.

## Why

The move writes the horizontal velocity and keeps the body's vertical one (`Locomotion.ts`'
`applyMove`), so nothing gives the body the face's downward speed: at the walk the face drops
1.73 m/s while the body's fall starts from 0, and it leaves the face. Each landing stops its fall
(the contact), and it flies off again. The figures move by several centimetres with the other
bodies in the world (Rapier's rounding); the pattern doesn't.

## What it means

- **For a game:** `locomotionState` reads `FALL` on every slope down; the step events and
  `isGrounded` follow; a jump within the hop needs the grace time.
- **For the animation:** a graph reading the state would play its air and landings down every
  slope.

## What would fix it

Snapping to the ground on the way down (a cast below the capsule while grounded the step before,
the body moved onto the face within a step height), as the kinematic controller (p421) plans.
It changes the bodies' paths, so the gym's, the top-down scene's and the course's path hashes
(the course's `StairSide` and the gym's stairs go down).
