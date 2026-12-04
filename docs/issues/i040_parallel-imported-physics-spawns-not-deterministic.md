**Title:** Imported assets with physics spawned in parallel make their bodies in a random order: the scene load isn't deterministic

Status: open
Category: Physics, Assets
Found: 2026-12-04, p580 Phase 4 (the `exampleBlenderProp` scene's first `yarn verify:scenes` runs)
Our workaround: spawn them one after another (`for … of` with `await spawnImportedAsset(…)`), not with `Promise.all`

## What happens

A scene load is meant to simulate the same way on every visit and in every physics target (the
deterministic scene loads: physics waits for every `createPhysicsEntity` of the load). A scene
that spawns several imported assets with physics nodes in parallel breaks that:

```ts
await Promise.all(
  places.map((position, i) =>
    spawnImportedAsset('crate', { transform: { position }, entityOpts: { appId: `crate${i}` } })
  )
);
```

`exampleBlenderProp` (14 crates, each a `DYNAMIC` box from its node's custom props, spawned this
way) gave a different probe hash in each physics target, and a different one again on the next
run in the same target (`MAIN_THREAD`: `5b3aa497`, then `cb87566d`). Spawned one after another,
all three targets gave the same hash (`a2a3a5e5`). `examplePhysics` makes its bodies in parallel
too, but with `createPhysicsEntity` called directly, and it hashes the same everywhere.

## Why (likely)

The spawn's physics half is a lazy chunk: `physics()`' import extension
(`features/physics/PhysicsFeature.ts`) is `spawnPhysics: async (spawn) => (await import('./import/ImportPhysics')).spawnImportedPhysics(spawn)`.
Each parallel spawn awaits its own `import()` of the chunk while the first one loads it, and the
`createPhysicsEntity` calls run when those resume, which isn't the order the spawns were called
in. The bodies' creation order is then the browser's, and Rapier's result depends on it. Not
checked yet: whether a later visit, with the chunk loaded, keeps the call order.

## A fix

Keep the creation order the calls' own: load the chunk once into one promise and chain each
spawn's physics on the previous one's (a queue in the extension), or have `spawnImportedAsset`
take a ticket at its call and create its bodies in ticket order. A test spawns several in
parallel with the chunk not yet loaded and checks the bodies' order.
