**Title:** A collider shape given a size of 0 in code is made at its default size instead

Status: open
Category: Physics
Found: 2027-01-01, p406 Phase 3 section 1 (a ragdoll's abdomen, a capsule with no cylinder)
Our workaround: the ragdoll makes a body whose half height is 0 a `BALL` of its radius (`RagdollRuntime.ts`' `startBodyCreates`)

## What happens

The Rapier backend builds a collider's shape from its params with `||` fallbacks to default sizes
(`paramsToShape`), so a size of 0 counts as missing. A `CAPSULE` with `halfHeight: 0` (a sphere,
which Rapier's capsule allows) is made with a half height of 0.25 m. Nothing is warned, and the
collider's mass and inertia come from the longer shape.

Found with the ring figure's ragdoll plan, whose abdomen plans as a capsule with `halfHeight` 0: its
body weighed 37.28 kg, not the plan's 9.82 kg (the density was worked out for a sphere).

The same `||` is on every size of every shape in `paramsToShape`: a `BOX`'s `hx` / `hy` / `hz`, a
`BALL`'s `radius`, a `CAPSULE`'s, `CONE`'s and `CYLINDER`'s `halfHeight` and `radius`. For most of
them 0 is degenerate anyway (a box with no depth, a ball of no radius); the capsule's half height is
the one where 0 is a real shape.

The JSON schema (`PhysicsSchema.ts`) refuses a size that isn't positive, so only code reaches it:
`createPhysicsEntity`'s `colliders`, an import's `physicsParams`, `ColliderDimensions.ts`' sizes.

## Where

`src/_engine/features/physics/backends/rapier/RapierShapes.ts` (`paramsToShape`). The same code
runs in both worker targets.

## What a fix could be

- **`??` for the sizes,** as `maxCcdSubsteps` is passed (0 is a value): a capsule's half height 0
  makes a sphere-capsule, and a degenerate size (a box's 0, a ball's 0) reaches Rapier, which makes
  the shape it says.
- **Plus a refusal** of a degenerate size (a box side, a radius, a cone's or cylinder's half height
  of 0 or less) with the collider's create rejecting, as the backend refuses other bad params: a
  collider that can't collide is then an error, not a silent shape.
- Either way, check the callers passing 0 to mean "the default" first (the derivations fill missing
  sizes with `undefined`, as far as p406 saw, but none was checked for a 0).
- Then the ragdoll's `BALL` workaround can go (a `CAPSULE` with `halfHeight` 0 for every body).
