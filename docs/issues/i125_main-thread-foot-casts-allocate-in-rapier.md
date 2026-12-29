**Title:** The feet's casts allocate on `MAIN_THREAD`: Rapier makes an object per ray

Status: open
Category: Animation, Physics
Found: 2026-12-30, p402 Phase 5 (the animation bench's `--feet casts,ray`)
Our workaround: none; physics on a worker (the default) keeps it off the main thread

## What happens

With physics on `MAIN_THREAD`, a graph whose `FOOT_IK` (or `LIMB_CLAMP`) has `floor: 'CASTS'`
allocates about 3.7 KB a character a frame. The engine's code doesn't allocate:
`EngineWorldProxyAPI.castRayBatchSync` reuses one Rapier ray and writes into the caller's
`Float32Array`. But each ray goes through Rapier's `world.castRayAndGetNormal`, whose JS side
makes a new answer (a `RayColliderIntersection` and its normal) and registers the wasm-bindgen
object with a `FinalizationRegistry`, every call.

Measured (Windows Chrome on an AMD RDNA 3 machine, 100 Ækasha mannequins on the toolkit's
`humanoidLocomotion` graph, on bodies walking circles; the dev server's sampling heap profile for
the bytes, a minified build for the times, the median of three runs):

| `MAIN_THREAD`                      | `floor: 'CASTS'`            | `floor: 'RAY'` |
| ---------------------------------- | --------------------------- | -------------- |
| The animation allocates, a frame   | 375 KB (3.7 KB a character) | 3.2 KB         |
| Garbage collections in 300 frames  | 7                           | 3              |
| The animation, a character a frame | 30.0 µs                     | 21.5 µs        |

The heap profile's sites over the window: `castRayAndGetNormal` 48 MB, `register` (the finalizer
registry) 38 MB, `__wbg_call_…` 15 MB, `castRayBatchSync` 11 MB. On `WORKER_THREAD` the same rays
are cast in the worker, and the main thread's collections are the floor ray's (3-4).

Phase 2's no-allocation tests (`FootModifiers.test.ts`, `LimbClamp.test.ts`) run on a stub physics
world, so they can't see it; `FootCastsRapier.test.ts` (real Rapier) doesn't measure the heap.

## What could fix it

- **Cast fewer rays.** A foot `FOOT_LOCK` holds doesn't move, so its support from the frame it
  locked is exact while the lock holds (and the world doesn't move under it): cast it once, at the
  lock. Planted feet are most of a walk's frames. Likewise the predicted landing's second set only
  while it can change the support (its ray count is the most a foot casts: six).
- **A query that doesn't make an object per ray.** Rapier's raw world (`world.raw`) returns a
  wasm object per hit too; an allocation-free batch needs Rapier's side: a batch query writing into
  a typed array, asked of rapier.js upstream, or a build of our own.
- **Fewer rays a foot** on the cheapest path: two (heel and toe tip) where a game's ground allows
  it. p402 Phase 0's figures: heel and tip reached 6.2 cm at worst on rubble against three rays'
  2.9.

The Hub's Animation page (Performance, What the casts cost) states the figures and suggests a graph
on `'RAY'` for the characters far from the camera when physics is on the main thread.
