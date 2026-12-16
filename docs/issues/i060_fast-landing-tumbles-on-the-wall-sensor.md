**Title:** A character landing on flat ground faster than 6 m/s horizontally tumbles: its wall sensor takes the floor for a wall

Status: open
Category: Characters
Found: 2026-12-13, p385 Phase 3 section 5 (the showcase's locomotion row: a jump at the sprint's 8.25 m/s)
Our workaround: the row's characters raise `tumblingWallSpeedThreshold` to 13 m/s (past their 12 m/s top speed; the row has no walls)

## What happens

A dynamic character jumping at 8.25 m/s on flat ground (`animationShowcaseLocomotion.character.json`'s
config, `jumpAmount` 2.3: a 5.08 m/s take-off) lands at 5.05 m/s and walks on for 8 steps, then
tumbles. Measured in a Rapier test on `MAIN_THREAD` (a scratch test, the gym's ground):

- `tumblingGroundSpeedThreshold` 9 (the default): it tumbles at the landing, by the ground tumble
  (`Floor.ts`: the whole `relVelocity`, √(8.25² + 5.05²) = 9.67 m/s). That one is the rule as
  written.
- 10: it lands, then tumbles 8 steps later: the wall sensor's (`Wall.ts`' handler, the horizontal
  speed over `tumblingWallSpeedThreshold`, 6 m/s by default). Nothing but the floor is near it.
- 10, and the wall threshold 13: it lands and walks on.

So any character running faster than 6 m/s that lands a jump or a drop on flat ground tumbles. The
gym's (run 5.55 m/s) never does, which is why it hasn't shown.

## Why (likely)

p250 Phase 0 found Rapier 0.21.0 reporting the wall sensor (lifted 5 cm, `WALL_SENSOR_LIFT`)
touching the floor on a hard landing, a few cm before it does, and made the wall tumble read the
horizontal speed only: a landing is vertical. A fast run's landing has the horizontal speed, so the
same floor touch counts as a wall hit. The touch comes a few steps after the floor sensor's
(the capsule settling after the impact).

## What a fix needs

The wall sensor's touch start should not count a body the floor sensor touches (or a contact
under the capsule's step clearance) as a wall for the tumble. It changes behaviour only where a
character lands faster than the wall threshold: the gym's and the course's path hashes should hold
(check), and the showcase's row could drop its workaround.
