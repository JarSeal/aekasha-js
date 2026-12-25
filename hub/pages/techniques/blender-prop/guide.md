::: scene exampleBlenderProp
A crate modelled in Blender: each one a dynamic box collider and a member of one batched merge
group, both from the crate's custom properties. A heap of them falls onto a floor; Space drops
another one.
:::

This tutorial takes one prop from an empty Blender file to a running scene. Its steps:

1. [Model the prop](#1-model-the-prop) in Blender.
2. [Give it custom properties](#2-give-it-custom-properties): a collider, a body and a merge group.
3. [Export the GLB](#3-export-the-glb) and write its `*.importedAsset.json`.
4. [Encode it](#4-encode-it) with `yarn assets`.
5. [Spawn it in a scene](#5-spawn-it-in-a-scene) with [`spawnImportedAsset`](api:spawnImportedAsset).
6. [Check it](#6-check-it) in the running app.

The prop is the crate of the example scene above, `exampleBlenderProp`. Its files are in
`src/app/examples/blenderProp/`: the Blender file `exampleBlenderPropCrate.blend` is the finished
model to compare yours with. You need Blender 5.1 or newer and the dev server (`yarn dev`).

## 1. Model the prop

Blender is +Z up; glTF and Ækasha are +Y up, and the exporter turns the model for you. A unit is a
metre in both. Three things decide how the model arrives:

- **The origin** is where the engine's transform pivots, and the centre of a primitive collider.
  Put it at the middle of the crate.
- **The front** is Blender's −Y (the Front view, numpad 1), which faces the engine's +z.
- **Rotation and scale applied** (Object → Apply → All Transforms, Ctrl+A), so the node's
  transform is plain: the spawn's transform is then the crate's place and turn.

The crate is 0.8 m on a side, a dark frame round three planks on each face:

1. Start a new General file and keep the default cube (2 m, origin at its centre). In Edit Mode,
   select all and scale it by 0.4 (`S 0.4`): the mesh is 0.8 m and the object's scale stays 1.
2. Bevel every edge (Ctrl+B) by 0.012 m, 1 segment, so the edges catch the light.
3. In Face select, pick the six large faces and inset them one by one (I, then I again for
   Individual) by 0.085 m: the frame.
4. With the same faces selected, inset again with Thickness 0 and Depth −0.022 (the Adjust Last
   Operation panel): the panels sink in.
5. On each panel, select the two edges across the planks' run and subdivide them with 2 cuts
   (Edge → Subdivide): three planks. Upright on the sides, across on the top and bottom.
6. Select the planks and inset them individually by 0.006 m: the grooves between them.

### Its colours

Ækasha doesn't import glTF materials: a scene draws a model with an engine material. The crate's
colours are a colour attribute instead, which an engine material multiplies in:

1. Object Data properties → Color Attributes → +, Domain **Face Corner**, Data Type **Byte
   Color**. Each face then keeps its own colour, with hard edges between them.
2. In Vertex Paint mode, turn on the face selection mask, select faces and fill them (Paint → Set
   Color, Shift+K): the frame and bevels dark brown, the planks a lighter brown each, the grooves
   darker.

A prop with textures instead gives its mesh UVs and its maps a texture JSON each, which its
material names ([Add a texture](hub:techniques/asset-optimization#add-a-texture)).

## 2. Give it custom properties

A node's custom properties are exported as its glTF `extras`, and `spawnImportedAsset` reads
them: they make the crate a physics body and a merge group member without any code. In Object
properties → Custom Properties, add each with New, then set its name, type and value with the
gear icon:

| Property       | Type    | Value                      | What it does                                                                |
| -------------- | ------- | -------------------------- | --------------------------------------------------------------------------- |
| `isPhysObj`    | Integer | `1`                        | Makes the node a physics node.                                              |
| `keepMesh`     | Integer | `1`                        | Keeps it drawn too (a physics node is a collider only without it).          |
| `rigidType`    | String  | `DYNAMIC`                  | The body: `FIXED`, `DYNAMIC`, `POS_BASED` or `VELO_BASED`.                  |
| `colliderType` | String  | `BOX`                      | The collider's shape: `BOX`, `BALL`, `CAPSULE`, `CYLINDER`, `CONVEXHULL`, … |
| `friction`     | Float   | `0.6`                      | Defaults to 0.2, as do `density` and `restitution`.                         |
| `restitution`  | Float   | `0.1`                      | A little bounce.                                                            |
| `merge`        | String  | `exampleBlenderPropCrates` | The merge group that draws it (a group's id, or `AUTO`).                    |

- **The box's size** comes from the mesh's bounds and the node's scale: 0.8 m. Properties such as
  `hx`, `hy` and `hz` (half sizes) set it yourself. Every property and the compound bodies (an
  `index` per body) are in the physics guide's
  [From imported models](hub:features/physics#from-imported-models).
- **A dynamic body joins only a batched group.** A baked merge group's members are static, so it
  refuses one that moves; a `BATCHED` group draws each member as an instance that follows its
  body ([Batched groups](hub:features/mesh-merging#batched-groups-members-that-move)). The scene
  declares the group's mode (step 5).
- Integer `1` or a Boolean ticked both work for the flags. A typo in a value warns at the spawn,
  naming the node: an unknown `colliderType`, a `rigidType` without a `colliderType`.

## 3. Export the GLB

Select the crate, then File → Export → glTF 2.0 (.glb/.gltf), with:

- **Format:** glTF Binary (`.glb`).
- **Include:** Selected Objects, and **Custom Properties** (without it there are no `extras`, and
  no physics).
- **Transform:** +Y Up.
- **Data → Mesh:** Apply Modifiers, Normals. UVs off when, as here, nothing samples a texture.
- **Data → Mesh → Vertex Color:** Use Vertex Color **Active** (the default, Material, exports it
  only when a material's node tree uses it).
- **Data → Material:** Materials **No Export**.
- **Compression:** off. The asset pipeline compresses the file (step 4).

Save it next to the import JSON, `exampleBlenderPropCrate.glb`. The JSON names the file and the
import's id, the prefix of its geometries' ids (`exampleBlenderPropCrate/crate`, after the
Blender object's name):

<<< src/app/examples/blenderProp/exampleBlenderPropCrate.importedAsset.json

A scene's assets that only that scene uses go in its folder; one a second scene uses moves to the
type's folder (`src/app/importedAssets/`), keeping its id
([Where the files go](hub:features/scenes-and-assets#where-the-files-go)). Keep the `.blend` next to
it as the model's source: saved compressed, without packed images.

## 4. Encode it

```bash
yarn assets --only exampleBlenderPropCrate
```

The asset pipeline writes the GPU-ready copy into `src/public/aek-assets/` (meshopt-compressed and
quantized: the crate's 17 KB became 5 KB), records it in `assets.lock.json` and gathers the scene
data. Commit the GLB, the JSON, the output and the lock file together. The `colliderType` keeps
the mesh from being simplified, so the collider keeps its shape
([Collider sources](hub:techniques/asset-optimization#collider-sources)). The defaults suit a
prop; the JSON's `optimize` changes them
([Add a model](hub:techniques/asset-optimization#add-a-model)).

## 5. Spawn it in a scene

The scene JSON lists the import, the material that draws it and the merge group:

<<< src/app/examples/blenderProp/exampleBlenderProp.scene.json

- `importedAssets` loads the GLB with the scene and registers its geometry.
- The material is a `STANDARD` one with `vertexColors`, which multiplies the crate's colour
  attribute into its white.
- `mergeGroups` makes `exampleBlenderPropCrates` a `BATCHED` group that casts and receives
  shadows. The custom property `merge` names it, so every crate joins it.

Then the scene file spawns a crate per call:

<<< src/app/examples/blenderProp/exampleBlenderProp.ts#blender-prop-spawn

The code gives each crate only its place, turn, material, shadows and an app id; its body,
collider and group come from Blender. Each spawn needs its own `entityOpts.appId` (the prefix of
its entities' ids, `<appId>/crate`): a second spawn with the import's own id warns and gets
generated ids.

<<< src/app/examples/blenderProp/exampleBlenderProp.ts#blender-prop-scene

::: warning Spawn physics props one after another
Spawned in parallel (`Promise.all`), imported assets with physics create their bodies in an order
that changes from load to load, so the heap falls differently on every visit
([the issue](hub:issues/parallel-imported-physics-spawns-not-deterministic)). Awaited one after
another, as here, they fall the same way every time.
:::

## 6. Check it

With `yarn dev` running, open `http://localhost:8080/?isDebug=true&startScene=exampleBlenderProp`
(the panel's "Open in debug" button), and look at it in the debugger (h):

- **Merging:** `exampleBlenderPropCrates`, `BATCHED`, its members counting up as Space drops
  crates.
- **Physics API:** the wireframes show a box round each crate; the entity list has the bodies.
- **Assets:** the crate's geometry, `exampleBlenderPropCrate/crate`.

`yarn verify:scenes --only exampleBlenderProp` loads it in every physics target and checks that
they simulate the same.

### When it doesn't look right

- **Grey crates:** the colour attribute isn't in the GLB (Use Vertex Color isn't Active), or the
  material has no `vertexColors`.
- **Crates hanging in the air, no warning:** Custom Properties wasn't ticked in the export, so the
  node has no `extras`.
- **A collider bigger than the crate:** the box is the mesh's bounds, so a stray vertex outside it
  grows it; or `hx` / `hy` / `hz` give other sizes.
- **Facing away:** the model's front wasn't Blender's −Y.
- **A merge warning naming a crate:** its group isn't `BATCHED` (it has a dynamic body), or its
  material isn't the group's. It's then drawn on its own.

::: dev-only In this repo
Claude Code can build a prop like this one through the Blender MCP server: the `blender-assets`
skill (`.claude/skills/blender-assets/SKILL.md`) has the setup and the rules, and built this crate.
:::

## Read next

- [Asset optimization](hub:techniques/asset-optimization): the pipeline's profiles, LOD chains
  built at encode time, and joining a model's static pieces.
- The physics guide's [From imported models](hub:features/physics#from-imported-models): compound
  bodies, every shape, heightfields.
- [Mesh merging](hub:features/mesh-merging#imported-models): the `merge` property, `AUTO`, baked
  and batched groups.
- [Rig and animate a character in Blender](hub:techniques/animation-blender-rigging): a character
  of your own on the toolkit's humanoid skeleton, and clips of your own.
