**Title:** A foot planted over a step's edge floats: `FOOT_IK`'s casts lift the whole foot onto the upper step

Status: open
Category: Animation
Found: 2026-12-30, p402 Phase 4 section 4 (Phase 0's spike run again on the real casts)
Our workaround: none

## What happens

The toolkit graph's `FOOT_IK` on `floor: 'CASTS'` casts three rays a foot (heel, ball, toe tip)
and takes the highest hit as the foot's support. A foot the clip plants across a step's nosing
(going down: the heel over the upper tread, the toes over the lower; going up: the toe tip on the
next nosing, the rest over the tread below) is lifted onto the upper step, level, and the rest of
its sole hangs over the lower tread by up to a riser.

Measured on the spike course (the Ækasha mannequin on the gym's player, a walk, `MAIN_THREAD`; the
sole's lowest clearance over the ground under it, cm, p50 / p95 / max (mean)):

| Flight | `CASTS` | `RAY` |
|---|---|---|
| down 0.15 / 0.30 m steps | 8.6 / 12.9 / 12.9 (+7.7) | 6.0 / 10.3 / 10.3 (+4.4) |
| down 0.20 / 0.35 m steps | 8.4 / 11.3 / 11.3 (+8.7) | 7.7 / 11.9 / 11.9 (+7.0) |
| up 0.20 / 0.35 m steps | 5.4 / 13.6 / 13.6 (+6.4) | 1.9 / 4.3 / 4.3 (-1.7) |

The flat ground reads 2-4 cm p50 and 5-6 cm p95 by the same measure (its noise), so these rows
are the floats. `WORKER_THREAD` floats 2-4 cm more there (a frame late at the edge). Every
floating frame the spike logged was a foot straddling a nosing.

It isn't the leg's reach: with `drift.ground: 'FEET'` (the visual stood on the lower foot's floor)
the feet float the same going down. Over the rest of the course the casts are better than the
floor ray: up the 0.15 m steps (the ray sinks the toes into the riser, p95 16 cm) and on rubble
(the ray's p95 17-22 cm, worst 57 cm).

## Where

`src/_engine/features/animation/graph/FootModifiers.ts` (`FOOT_IK`: one plane a foot through its
support, the foot tilted only by the plane's normal) and `FootCasts.ts` (the support: the highest
hit of the foot's rays).

## What a fix could be

- **The foot pitched onto the edge** in `FOOT_IK`: when the heel's and the toe tip's hits differ by
  more than a few centimetres, take the two hits as the sole's line and pitch the foot along it
  (heel down to the lower tread with the toes on the nosing, or the reverse), within the ankle's
  limit, the foot's height from the lower contact. A real foot either rests on the nosing on its
  ball or steps fully onto a tread, so the pitch is bounded and short.
- **The plant moved off the edge:** shift the predicted landing forward or back onto one tread
  (p400's procedural steps, a non-goal of p402).
- **Accept it** for a ramp-less flight walked by a clip made on flat ground, and document it as a
  known limit.
