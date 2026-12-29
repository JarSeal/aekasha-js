**Title:** A FABRIK `CHAIN_IK` with tight cone limits stalls short of targets its joints can reach

Status: open
Category: Animation
Found: 2026-12-29, p401 Phase 6 section 3 (`devTools/bench/ikBench.ts`, the tentacle's cases)
Our workaround: none in the engine; the Animation page says to solve a tightly limited chain with `CCD` and more iterations, and FABRIK for free or loosely limited chains (`hub/pages/features/animation/guide.md`, `CHAIN_IK` and What IK costs)

## What happens

A `CHAIN_IK` with `solver: 'FABRIK'` on the toolkit's tentacle (`tentacle_01` to `tentacle_12`,
the tip 0.125 m along the last: a 1.5 m chain), a 30° swing cone at each joint (a rig JSON's
`limits` by bone name, `{ swing: 30 }`), solved from its `Idle_Loop` toward 100 seeded targets
0.3-0.9 of its reach above its base, stops centimetres short of many of them however many
iterations it gets. CCD with the same limits reaches every one, so they are reachable. Nothing
warns: the modifier's `IK_MISS` (the Animation section's row) is the only sign.

The miss in mm (mean, p95, max) and the iterations used on average, AMD Ryzen 7 7800X3D, Node
22.13.0, 1 mm tolerance:

| Cone | Iterations allowed | FABRIK              | CCD                  |
| ---- | -----------------: | ------------------- | -------------------- |
| 30°  |                 10 | 25, 152, 584 · 8.1  | 11, 74, 102 · 7.7    |
| 30°  |                 30 | 24, 164, 333 · 13.1 | 2.2, 12, 29 · 12.6   |
| 30°  |                100 | 27, 187, 422 · 26.4 | 0.7, 1.0, 1.4 · 17.4 |
| 45°  |                 10 | 3.9, 9.3, 130 · 6.6 | 8.4, 57, 83 · 7.0    |
| 45°  |                100 | 2.0, 1.0, 64 · 10.5 | 0.6, 1.0, 1.0 · 13.4 |
| 60°  |                100 | 0.7, 1.0, 1.0 · 7.0 | 0.7, 1.0, 1.0 · 16.4 |
| free |                 10 | 1.2, 6.3, 9.3 · 5.2 |                      |

At 30° FABRIK's miss doesn't fall with the iterations: it settles, not slowly converges. At 45° a
few targets still stall (up to 6.4 cm at 100 iterations); from 60° it converges as on a free chain
(and does better than CCD at 10 iterations, which curls the chain).

Reproduce: `npx tsx devTools/bench/ikBench.ts --no-browser --cases tentacleCones,tentacleCcd
--targets 100 --cone 30 --iterations 100` (`--cone 45`, `60` for the other rows).

## Why (a hypothesis, not checked)

`PoseIK.ts`' `solveFabrik` limits only in its forward pass: each bone is turned the shortest way
onto its new segment, limited there, and the next point put where the limited bone puts it. The
backward pass is plain FABRIK and places the points with no regard for the cones. With tight
cones the forward pass undoes most of what the backward pass did, and the two reach a fixed point
short of the target: the backward pass keeps asking for bends the cones refuse, and nothing moves
the chain toward bends they'd allow (a joint further up turning more instead).

## What might fix it

- Limit in the backward pass too (each point placed within the cone of the segment after it, as
  constrained FABRIK variants do), so both passes agree on what the joints can do.
- When an iteration no longer reduces the miss (a stall), finish with CCD sweeps from the
  FABRIK pose: CCD's per-joint turns do find these targets.
- Or measure and document only: keep FABRIK for loose chains and leave the choice to the graph.

Whichever: check it on `ikBench.ts`' tentacle cases at 30°, 45° and 60° (the miss and the µs a
solve; FABRIK with cones costs 21 µs at 10 iterations today, CCD 22), and that
`PoseIK.test.ts`' FABRIK cases and its no-allocation test still pass.
