# Ækasha

**A high-performance WebGPU game engine framework for the web, built on Three.js and Rapier.**

Ækasha (`aekasha-js`) is the "fifth element" and the invisible medium where complex data turns into immersive, real-time 3D. It pairs Three.js's WebGPU renderer with a bitwise-packed ECS, a threaded Rapier physics core and a data-driven scene pipeline. Scenes are authored as validated JSON and extended with TypeScript, and a full in-browser debug suite tree-shakes out of production builds.

The repository is a template. It holds the engine, a toolkit of reusable modules and an example app, so you can clone it and start building your own game or interactive experience.

---

## Why Ækasha?

Building a serious 3D app on the web usually means gluing together a renderer, a physics engine, an asset loader, a game loop and a pile of debug UI, and then fighting the main thread for every millisecond. Ækasha puts those pieces together around a few principles:

- **Primordial performance.** Built for WebGPU from the ground up, with WebGL as the fallback. The GPU is the main canvas for logic and rendering.
- **Modular infinity.** A small ECS kernel, and the features you list at boot (physics, sky box, LOD, PostFX, …). You only bring in what you need, and nothing else ends up in the bundle.
- **Threaded reality.** Physics runs in a Web Worker by default, and transforms come back through a `SharedArrayBuffer`. Asset decoding can be moved off the main thread too, so the frame keeps flowing.
- **Smallest build possible.** Every byte before the first frame is a wait. A build carries only what the app uses: features opt in, Rapier and the loaders load on first use, and debug code never ships. `yarn sbp` measures every build, says why each part is in it and fails the build over a budget, and a scene is light enough to embed in any page with one call.
- **Data-driven, type-safe content.** Scenes, meshes, cameras, lights, materials, textures, texture sets, skyboxes, fogs, fonts, PostFX passes, characters, rigs, clip sets and animation graphs are JSON files, checked against Zod schemas at build time and autocompleted in your editor.
- **Deterministic by design.** A scene simulates identically on every load, in both physics thread modes, and a built-in probe proves it.
- **Debug everything, ship nothing extra.** A rich debug drawer, a fly camera, undo/redo and physics visualizers load lazily in debug builds only.

---

## Features

Each feature has a page in the Ækasha Hub's Features section (`/hub/features/`: run `yarn dev` and open `http://localhost:8080/hub/features/`), with how it works, its key APIs, the issues that affect it and its example scene.

### Engine (`src/_engine/`)

- **Feature modules**: `InitEngine({ features })` installs the kernel (ECS, meshes, cameras, lights, input, scenes) and then only the features the app lists, each from its entry (`physics()`, `physicsTiers()`, `skyBox()`, `lod()`, `merging()`, …), plus the app's own. A feature reaches the kernel through one install context (ECS registrations, scene load phases, the fixed-step driver, the render pipeline, import extensions, debug hooks). Nothing registers itself on import, and a scene whose JSON needs a feature the app left out fails at boot with its name.
- **Smallest build possible**: `yarn sbp` reports each build's first download and what loads later, each feature's size and the import chain that put it there, and checks the budgets in `sbp.config.ts` (`yarn build` fails over one). A profile is a build to measure: the template app, and embeds like the banner, one scene made in code with no engine feature, the measured floor.
- **Embedding**: `mountAekasha({ target, width, height, layout })` mounts the engine into an element of a page it doesn't own (a hero, a product view, a background behind the content), without touching the page's styles or input. The canvas follows its container, the scene pauses out of view and respects reduced motion, and the handle loads scenes, pauses and unmounts (which stops the workers, physics' with its world). An embed profile builds as an ES module a site imports.
- **Rendering**: Three.js `WebGPURenderer` with automatic WebGL fallback, configurable tone mapping, color space and shadow maps. A mesh's `renderOrder` (in its JSON or `createMeshEntity`'s props, kept through its LOD's swaps and fades) orders it within its pass: terrain 0, decals 10, other transparents 20 and up.
- **Device capabilities**: `runDeviceCapabilityCheckAsync`, or `AppConfig.deviceCapabilities.runAtInit` before the app's start, measures the device once: the WebGPU adapter, memory, cores and display, and a GPU and CPU benchmark of about 1.5 s. It rates the GPU, CPU, memory and GPU memory `LOW` to `ULTRA` (the shadow presets' scale), checks them against targets you set (a frame rate at the canvas's resolution, memory, WebGPU, least levels) and suggests settings (the pixel ratio that holds the frame rate, antialias, shadow quality, PostFX). It's advisory: the app applies what it wants. The measurements stay in localStorage until the device, browser or display changes, so later boots skip the benchmark (and its download), and the debug drawer's tab forces levels to try the low end on a strong machine. With `observe` on it then watches the game's own scenes once they run: when the GPU holds them clearly slower than predicted, it corrects the prediction (stored with the measurements, so later boots start corrected) and reports lower suggestions with `isSuggestionLowered`, for the app to offer lower settings.
- **ECS**: entity ids pack an index and a generation. Plugins and component hooks register from a feature's install and apply to every world, systems run in fixed stages, and transform storage is either a `Map` or a typed-array (SoA) store.
- **Engine events**: typed event channels in the kernel, so one system tells others what happened without either importing the other: `onEvent(getEventChannel('animation.notify'), listener, { entityId, untilSceneExit })`, `emitEvent` and `hasEventListeners`. The engine's channels are animation's clip events and footstep notifies (with the clip's weight and the foot's bone) and the character's locomotion state changes and landings (told as they're shown); the toolkit and the app declare their own by declaration merging (`app.<event>`). Listeners are told at once, in the order added, one entity's apart from the rest; an event object is reused, and a channel nobody listens to costs one check. An app whose code emits nothing doesn't download them.
- **Physics in the scene JSON**: a mesh's `physics` gives it a body and colliders (their sizes from its geometry, a triangle mesh or convex hull built from it), a scene's `physicsBodies` are bodies without a mesh (invisible walls, triggers), and its `joints` join bodies named by app id (impulse joints with limits and motors, multibody chains). Colliders take collision and solver groups, in JSON and in code (`packInteractionGroups`). It's all made inside the scene load, before its first step: the `physicsJson` scene and its code-made twin give the same determinism probe hash.
- **Physics API**: an engine-agnostic facade with Rapier as the backend. It covers rigid bodies, colliders (including heightfields, read by position from an imported grid or made from a row-major height grid with `toHeightfieldColliderParams`, and the bodies and colliders an imported glTF node's custom properties describe), impulse joints (with motors and limits) and multibody joints (reduced-coordinate chains that never drift apart, their trees checked before Rapier sees them), ray casts (one at a time, or many as one batch) and shape casts, collision groups (the top three the engine's: a character's colliders, steps only a character's feet stand on, and ramps only the bodies walk, so a body walks up a smooth ramp while its feet find the steps under it), contact and collision events, and fixed-timestep stepping with render interpolation.
- **Threaded physics**: `WORKER_THREAD` or `MAIN_THREAD` mode. The worker syncs every body's transform through one shared buffer per frame, never one message per body. The buffer is a lock-free triple buffer, so every system in a frame reads the same complete physics step. Every message between the threads goes through one transport, as plain data and in order: the seam a network channel will plug into.
- **Deterministic scene loads**: physics is held during a scene load, the world is recreated fresh, and stepping resumes only after every body exists. Simulation code draws its random numbers from named, seeded streams (`getRandomStream`) that every load restarts, so a scene draws the same numbers on every visit.
- **Physics snapshots**: `takePhysicsSnapshot` takes the physics world's state at a step, and `restorePhysicsSnapshot` puts it back as often as you like, on either thread: every body and velocity, and the step clock, with the entities created since deleted. Stepping on from a restore replays bit for bit when the app replays its own inputs. The Physics API debug tab takes, restores and measures one.
- **Physics world bounds**: a scene sets a box its dynamic bodies must stay in, in its JSON (`worldBounds`) or its code (`setSceneWorldBounds`; the app's default in `AppConfig`). A body that falls through a floor or off the level is taken out of the simulation on the step it left, the same step on every visit, and its entity deleted, disabled or handed to a callback (a player's respawn); an entity can have its own box or be exempt. `getWorldBoundsStats` and the Physics API debug tab show the bounds and the latest exits, and the tab draws the boxes.
- **Physics simulation tiers** (`physicsTiers()`, a feature of their own: an app without it doesn't download them): a large world doesn't keep every body simulated. A dynamic body can be frozen in place but still collidable, disabled, or taken out of the physics world with its state kept, and comes back where it left off. A distance policy picks each body's tier from rings around a focus (the camera, an entity or a point), on fixed physics steps, so a scene driven by it stays deterministic in both thread modes.
- **World streaming** (`streaming()`): a scene larger than what fits in memory at once is cut into square cells, and the ones around a focus (the camera, the player) load a ring ahead and unload behind it, a little each frame, without thrashing on a boundary. The scene JSON's meshes and lights go into their cells when it's gathered, with the textures, materials and models only they use, and a long bridge or wall into every cell it reaches; code adds content per cell too. A cell reached during play is held unseen until its textures are uploaded and its new shaders compiled, and the cells around the focus are part of the scene load, so a scene starts the same on every visit. Further out, cells show cheap stand-ins (a mesh's coarsest LOD level, or a kit piece itself, alike ones one instanced draw, as cheap as the cell merged into one mesh; impostors; a terrain block's coarse level) while keeping their ground, and whatever a cell shows or takes down during play dithers in or out. A cell's physics bodies take its simulation tier (full near the focus, frozen or disabled a ring out, out of the physics world with their state kept far away, created so), and one that rolled into the next cell stays with that cell.
- **Scene system**: JSON scenes with per-scene overrides (`__saveData`), a customizable scene loader with progress callbacks that runs one load at a time and leaves the current scene running when a load fails, and persistent or scene-scoped entities.
- **Assets**: glTF/GLB import (with meshopt and Draco; a node of GPU instances, `EXT_mesh_gpu_instancing`, spawns as static instances in cells), textures (including KTX2), HDR environment maps, per-scene asset ownership and release, and optional worker-thread loading.
- **Geometry merging**: several geometries, each with its transform, become one registered geometry and one draw, with a table of which vertex and index range came from which part. From code (`registerMergedGeometry`, or `registerMergedGeometryAsync` in the assets worker for a large merge), as a `MERGED` geometry JSON of other geometries and imported pieces (a kit-bashed wall section), merged in the worker at scene load, or at build time for a model: an imported asset's `merge` joins its static pieces into one node per material or one in all, keeping its doors, colliders and animated nodes as they are. Mirrored parts aren't drawn inside out, and quantized and float parts merge together.
- **Mesh merging** (`merging()`): static meshes that share a material are drawn as one merged mesh per group, in the main pass and every shadow pass, while each piece stays an entity with its own transform, physics body and data. A mesh joins a named group or `AUTO`, which groups meshes by material, shadow flags and a cell of the world (a scene sets the cell size and a vertex cap), from code, a mesh or scene JSON, a Blender custom property or an imported asset's spawn. A scene's groups are built during its load, so its first frame is already merged and the pieces' own geometry is never uploaded; large groups merge in the asset worker. A piece can still be moved, disabled or removed: its range in the merged mesh is rewritten in place, and the group compacts itself once a quarter of it is unused. While merged, a piece's own mesh is out of the scene graph, so three doesn't walk it: on a far field of 20,000 pieces that took the CPU frame from 9.5-13.2 ms to 5.7-6.5 ms. In `largeWorld`, 409 ruin pieces and props in 28 groups take the main camera's draws from 381 to 38 per pass and the CPU frame time down by about a third. Skinned, transparent, moving and LOD meshes are refused with a warning naming the reason, but a batched group (`mode: 'BATCHED'`) takes the last three, for pieces that move, fade, come and go or have their own LOD: one `BatchedMesh` whose members are each drawn where they are now (moving bodies included) and culled on their own, at their own LOD level with cross-fades, transparent ones sorted back to front or in the order they joined, with a colour and opacity each. Its geometry slots are reused, so a pool of decals rewritten for ten minutes keeps the same buffers; measured with moving bodies, a LOD field and decal pools, a batch takes 35-90 % off the CPU frame of drawing each mesh on its own. Meshes of different materials can share a group through a palette (`*.mergeMaterial.json`): its `STANDARD` materials' maps are built into one texture array per slot and drawn by one merge material, each vertex carrying its material's index, so a cell of stone, brick and moss pieces is one draw (it trades pixels for draws: the Hub's Mesh merging page has when it pays). A member can be moved without a write per frame (an edit session draws it on its own until it's merged back in place), and a raycast hit on a group resolves to its member. In debug mode a Merging tab lists the groups and what they save, with windows for a group and a member (rebuild, dissolve, remove and move them, with undo), outlines a group's members and draws a group unmerged for an A/B of image and draw count.
- **Decals** (`decals()`, `aekasha/decals`): footprints, impacts, cracks, leaks and stamps on any mesh, three ways. A pool stamps decals during play, each the target's surface clipped to the decal's box (three's `DecalGeometry`, or a surface provider's own patch: a terrain block's grid), all of a pool one batched render object, faded by lifetime and recycled when full, with no allocation per spawn (`createDecalPool`, `spawnDecal`). A placed decal stays on its target as it moves, from code (`createDecalEntityAsync`) or a scene JSON's `decals`. A material's `decals` are placed in its meshes' UV space and composed into its colour, normal, roughness and emissive, each decal's placement a uniform, with no mesh, draw or CPU of their own; a material without them builds the same shader as before. Decals draw cells of `DECAL` texture atlases, or a font's text: a `TEXT` source painted on any of the three (FRAGILE on a crate, a number round a barrel, a serial number on every crate of a material), a quad per glyph on a flat surface and the surface's own patch with a per-pixel glyph lookup on a curved one, with an outline, worn paint, a raised paint edge lit by a normal from the distance field, stencil gaps and a glow, and no normal map. A material's decals bake into textures in its mesh's UV space, drawn as one decal with a fetch per texture whatever their number (`bakeMaterialDecalsAsync`, or the debugger's bake and export). In the debug env the material editor's Decals tab places a material's decals with a click on its preview, a placed decal has an edit window, and both save into the scene. Sources and surfaces are registries an app can extend.
- **LOD chains**: `generateLodChain` simplifies a registered geometry into a chain of lighter levels with meshoptimizer, in the asset worker. Each level records its triangle count and error, and shares the base's vertex buffer (only its index differs) unless asked for its own. Material groups are kept, and the chain is released with its base geometry. An imported asset asks for chains with `"lodChain": true` in its JSON: the asset pipeline builds them into the optimized GLB, so the client loads them instead of simplifying (and generates them after the load when the mesh isn't optimized). A mesh with `lod: "AUTO"` uses its chain's levels.
- **LOD selection**: a mesh (`lod` in its JSON or `createMeshEntity`'s props), an instanced-pool instance or a whole `InstancedMesh` (a cell of static instances) gets a level of detail from its projected screen size, so it holds its detail when the camera zooms in, perspective or orthographic. Each level can swap the geometry, the material and shadow casting, and the entity hides past its last level. Hysteresis keeps an entity on a boundary from flipping, and a global bias trades detail for speed. Levels are hand-made, or `"AUTO"`, from the geometry's LOD chain within a pixel error you choose. Nothing pops: every level change, and hiding or showing, cross-fades with a screen-space dither (0.25 s by default, 0 for an instant switch). The fade stays opaque, so shadows and post effects work through it. The example app's `lodShowcase` scene shows each kind of LOD in its own lane, every level on screen at once.
- **Impostors**: far LOD levels for instanced LOD pools that draw an object with a few textured quads. `generateCrossQuads` bakes it (a tree, a bush) onto two or three intersecting alpha-cut planes. `generateOctahedralImpostor` bakes it from a grid of directions on a sphere (or the upper half, for objects never seen from below) and draws one quad that faces the camera from any angle, overhead included, blending the three nearest views with a depth parallax so nothing pops as the camera moves. Only albedo, normals and depth are baked, never light, so impostors are lit by the scene's sun, shadows and day-night cycle like the real mesh, and they cast their silhouette's shadow. An octahedral impostor also writes its surface's depth, so it meets the ground and shadows itself like the mesh (`surfaceDepth: false` trades that for a cheaper flat quad). Impostors bake at load, or are exported once from the LOD debug tab into the repo (an `*.impostor.json`, its atlas and PNGs) and encoded as KTX2 by the asset pipeline: a scene that lists them in its `impostors` loads them instead of baking, at about a quarter of the GPU memory, and the debug build warns when the source mesh has changed since the export.
- **Asset optimization**: a build-time pipeline that turns the textures and models your asset JSONs point at into KTX2 textures, which stay block-compressed on the GPU (about a quarter of the VRAM of a PNG), and meshopt-compressed GLBs (a model's static pieces merged into one mesh on request), texture arrays (`*.textureArray.json`, and a palette's per slot), each layer resized to one size, and cube textures (a `*.texture.json`'s six `faces`) as one KTX2 cube, a sky box's in ETC1S at 1024 per face by default (scene01's desert dunes: 22.6 MB of PNGs to 0.64 MB). Profiles and per-asset settings live in the JSONs, it can pack channels (eg. ORM maps from separate images), it keeps alpha-cut textures (leaf cards, impostors) from thinning out in their mip levels, and it gets colliders right (collider meshes are never simplified). A content-hash cache and a committed lock file mean a clone runs and builds without the encoder, and per-asset VRAM and download budgets fail the build when an asset grows past them. Optimization can be switched off for the whole project or one asset.
- **Texture arrays and atlases**: many textures behind one binding, for materials that would run out of the 16 a shader stage gets. A texture array (`*.textureArray.json`) is built by the asset pipeline from texture assets or images, each layer resized to one size, wrapping and mipping on its own, so tiling ground layers stay tileable; textures that already share a size and codec are built into one at runtime (`buildTextureArray`), with a layer swappable later. An atlas (`*.textureAtlas.json`) packs images of any size into one layout, a texture per map slot (albedo, normal, mask) with a cell table, for decals, cards and sprites: its cells are packed or placed, their edges extended into a padding, and its mip chain stops where neighbouring cells would mix, every level kept clear of shared compression blocks. In a node material, `sampleArrayLayer` samples a layer by name or index and `sampleAtlasCell` a cell (clamped inside it), and `remapUVsToAtlasCell` maps a geometry's UVs into a cell for a plain material; a material JSON does both without code (`{ "textureArray", "layer" }`, `{ "atlas", "slot", "cell" }`), the gather loading what it names and failing on a layer or cell the asset doesn't have. The debugger's Assets tab shows an array's layers and an atlas's cells at each mip level.
- **Texture sets** (`textureSets()`): a surface (dry sand, a grey cliff, lake ice) as one asset, `*.textureSet.json`: its packed PBR maps in up to three packings (`FULL`, three textures; `LITE`, two, the AO baked into the albedo, the terrain default; `MINIMAL`, one, the normal a bump from the height) with the metres one tile covers, the metres of relief its height stands for and surface defaults (tint, normal strength, roughness, AO, the wet response). A material input `{ "textureSet": "sand01" }` gets the packing's textures and the set's fields as uniforms, the gather loading what it names; several sets of one packing become one array texture per slot (`{ "textureSetArray": [...] }` or `buildTextureSetArray`), so a terrain material binds two textures for up to 16 layers, with a layer swappable at runtime. The asset pipeline packs each set's maps from its source images (an AO derived from the height when a scan has none) and measures its average colour. A **procedural set** names a generator, its params, a seed and a size instead of maps, and is baked on load into the same textures, so a material can't tell it from an imported one.
- **Terrain blocks** (`terrain()`): a square heightfield grid of the ground as one asset, `*.terrainBlock.json`: its geometry (an imported node, or a registered generator with its params and seed), its terrain material with the block's own inputs (a splat map, a colour map), its place on the world grid, its collider (`HEIGHTFIELD`, `TRIMESH` or none), its shadows, its scatters and its decal sets. A scene lists its blocks and the gather brings their assets; `await spawnTerrainBlock(id)` places the mesh and its body, both released with the scene. Neighbours share their edge vertices, so blocks tile a world by their grid coordinates, the unit a world streamer can load. The collider's code loads with the first block that has one, so a landscape without physics loads no Rapier. A decal set, `*.decalSet.json`, is an import's meshes drawn as decals (planes UV'd into a decal atlas's cells, conformed to the block in Blender) in a decal material, after the ground and without physics: a block spawns its own (`decals`), or a scene's code calls `spawnDecalSet(id)`.
- **Cameras and lights**: ECS-managed perspective and orthographic cameras, all Three.js light types, frustum culling for objects and lights, and a follow-camera rig.
- **PostFX**: an ordered, per-scene chain of TSL passes (`*.postFx.json` + `*.tsl.ts`), switchable per pass at runtime, with ambient occlusion (GTAO) included.
- **Viewports**: extra render rectangles with their own scene and camera (picture-in-picture, minimaps, item previews), placed by the DOM and working with or without PostFX.
- **Snapshots**: render any scene through any camera into an image off screen, at any size (thumbnails, example images, save game pictures); by default what the canvas shows, through its PostFX, without the HUD, viewports or debug helpers.
- **Texture baker**: `bakeTexture` renders a TSL node graph once into a mipmapped texture, so a material pays one fetch a pixel instead of the graph's noise maths every frame. A bake writes up to four textures in one render and up to 256 array layers, renders during a scene load (the loader shows its progress) or, at runtime, one bake a frame with a throttled rebake, so a slider can rebake on every change. Its textures are registered and owned like any other, and in debug builds each bake's GPU time is measured and `exportBakedTexture` writes an output as a PNG into the repo, ready to be encoded to KTX2 by the asset pipeline.
- **Instanced mesh pools**: one `InstancedMesh` draws many instances, each of them an ECS entity with its own `Transform`. Instances can be moved, despawned (their slot is reused) and indexed in a spatial domain. An instanced LOD pool keeps one `InstancedMesh` per level and moves each instance to its level's, one draw call per level. **Instance sets** draw the same levels for instances that are plain data, with no entity per instance and no ECS world size to fit in, for static content in the hundreds of thousands: on WebGPU a compute pass frustum-culls every instance for each camera that renders it (shadows, viewports and the debug camera included) and picks its level with the pool's rules and cross-fades, and each level is an indirect draw. On WebGL2 the same set runs the same rules on the CPU without entities, at about a tenth of a pool's cost. Instances are added and removed in ranges, so one set serves every cell of a streamed world.
- **Static instances and scatters** (`instancing()`): instances that never move (pebbles, rocks, leaf litter) with no entity each and no per-frame cost: `createStaticInstances` splits them into cells on the ground's grid, each cell one `InstancedMesh` entity culled, switched and hidden by its LOD as a whole. A scatter, `*.scatter.json`, names its items (a geometry and a material each, with a weight, shadows and an optional collider per instance) and the source that places them: a registered generator, Blender's Geometry Nodes exported as GPU instances or a point cloud, or a list. A terrain block spawns its own, seeded by the world seed and its grid place, so every block gets its own placements and every visit the same.
- **Lines**: line segments drawn 1px or at any pixel width (the thick-line backend loads on first use), in a colour or a pulse, solid or with screen-space dashes. A line is built once or refilled every frame without allocating, and lives on its own (gone with its scene unless persistent) or with an entity.
- **Spatial index**: uniform grids with an oversized tier for "what's near this point/volume" queries. Each ECS world can hold several named domains, each with its own cell size, capacity and update policy (rebuilt every frame, only when its members change, or on demand), and an entity can join several of them. A scene can register its own domains and settings (in code or in its scene JSON), dropped when it exits, and the default grid is built per scene only when something is indexed. Instanced-pool instances can be indexed too.
- **Ray casting**: physics ray and shape casts with per-frame statistics and debug helpers; the input picking casts Three.js rays the same way.
- **Input**: action maps bind named actions (buttons, 1D and 2D axes, mouse and drag deltas) to the keyboard, mouse, touch and gamepad, as plain data a settings screen can rebind. A map is an asset, `*.inputMap.json`, checked by the gather against its actions' types and created by the scene that names it, its action ids typed in code; the same data is a help page of the game's controls (the UI kit's `createInputHelpPage`, rebinding through the live maps), and a player's rebinds are kept as their differences from the defaults, so a default changed in an update reaches whoever didn't rebind it. The simulation reads them once per fixed physics step, so a tap shorter than a step still lands on exactly one, while UI and debug keys get a callback at the press itself, also while the game is paused. Contexts switch whole sets of maps on and off (gameplay, debug, a menu), and a map's input can be recorded and replayed step by step (a ghost, a demo, a test). Gamepads use the standard mapping, with buttons named by position and radial stick deadzones. The engine tracks the device the player last used, with a gamepad's family, so button prompts can follow it. Actions and bindings sort into groups, for a list of the controls. Under the action layer, the device bindings stay: key chords, picking on mouse clicks and hovers, touch gestures.
- **The browser's own shortcuts**: `AppConfig.defaultBrowserBehavior` chooses, per mode (production, prod test, debug), which of the browser's keys and gestures stay: F5's reload, Ctrl+wheel and pinch zoom, the canvas's context menu, Ctrl+S, the scrolling keys in an embed: 122 in all. They come from a catalogue of what each browser lets a page prevent, tried by hand in Chromium, Firefox and Safari and shown as a table on the Hub's Input page. Text fields keep their keys, an embed prevents only on its own canvas, and an app that sets nothing loads none of it. The tab and window keys a page can't block are taken through Chromium's Keyboard Lock while fullscreen (`browserKeyboardLock`), and a desktop shell (Electron) reads the same config for the rest.
- **Fullscreen**: `setFullscreenAsync` and its siblings take the page (in an embed, the mount's container) fullscreen with its HUD, and `fullscreenOnFirstInput` does it on the player's first click or key press, per mode.
- **Characters**: a dynamic, physics-driven character controller that handles slopes, ledges and moving platforms, with swappable body plans (a humanoid capsule built in). Its movement settings are shared by every controller: coyote time (a jump a moment after walking off a ledge), air control, and a crouch that leans the capsule forward over a set time and waits to stand up until there's room, its pose given to the visual to follow. A jump is the same height every time, and higher off a trampoline (a body's `jumpMultiplier`). Characters are driven through an intent object, which a brain writes once per physics step: the player brains (tank, world-fixed in 8 directions, camera-relative) read an action map, your own kinds (an AI, a script, a network peer) register by name, and code can write it too. Controllers are registered kinds as well, so a character can be rebuilt from data, and a character is an asset too, `*.character.json` (its controller and configuration, brain, visual and world bounds), which a scene JSON places in its `characters`: made inside the scene's load, in order, before its first step. Its visual is a mesh, an imported model or a registered visual factory, and the debugger creates one and saves its tuned configuration into it. On the main thread a character simulates the same way on every run: step-index time, a seeded random stream and synchronous probes. A locomotion state (idle, walk, run, jump, fall, slide, tumble, …) and motion facts (its turn rate, the step's intent, a ring of take-off, landing and state change events) report what each one is doing, and a physics-only control mode hands the body to physics, eg. for a ragdoll.
- **Animation** (`animation()`, `aekasha/animation`): rigged and animated glTF models play their clips through the engine's own pose evaluator instead of three's `AnimationMixer`. A spawned model is an animated instance whose clips come from its own file or from a clip library on the same skeleton (matched by bone name): `playClip` with loop, ping-pong, once, reverse, speed, seeking and weights, `crossFadeTo`, clip events at a loop or an end, and named notifies at a clip's times (footsteps). Nothing allocates per frame, the bones skip three's scene graph traversal (their matrices written straight from the pose), `attachToBone` puts an item on a bone by a rig's named socket (one pistol in the right hand of any humanoid, each rig's offset in its `*.rig.json`), and `getBoneWorldMatrix` gives any bone's place. Skinned meshes get bounds from their rest pose, so culling and shadows stay cheap. A prop animated without a skeleton (a chest's lid) plays the same way, and its colliders are kinematic bodies that follow the clip at the physics step, deterministic in both worker targets, which a character rides. An animation graph picks and blends the poses from what the game knows (Facts: the character's speed, its landing, a stance), in layers with bone masks, each a machine of states with transitions that crossfade, inertialize or freeze, blend spaces, sync groups that keep the feet in step and phrases (a start, a loop and a stop by the planted foot). The upper body does its own work over the legs: a gun stays on its target while the character strafes (up and down from poses, left and right by turning the spine, so no clips for the yaw), a shot or a reload is an action the code asks for once, with a wait, and hears the start, the end or the refusal of (`requestAnimationAction`), and one hit clip answers a hit from any side. It's written in code or as data: `*.animGraph.json`, its clips in `*.clipSet.json`s (with their sync markers, notifies and variants) and a model's bones by role in its `*.rig.json`, checked by the gather (the graph compiled, the clips against the model's), and a character asset's `animation` names its graph and clip sets, its facts filled from its controller. The graph times its clips to a physics-driven capsule: a state matches its playback to the body's speed, to the distance left to stop or turn, or to a value (the crouch's depth), and the visual lags, tilts and stands on the floor apart from the body (a turn in place, a get-up, a slide down a slope, stairs). Pose modifiers then warp the stride and the hips to the move, lock the feet where they planted and set them on the floor. With `floor: 'CASTS'` each foot casts its own rays (heel, ball and toe tip), so on stairs, a kerb or a rock it stands on its own step, turned to its ground, the pelvis lowered for the lower foot, and a foot in the air comes down onto the step its next contact lands on; `LIMB_CLAMP` keeps the head, the hands and the feet over the floor in a tumble, a hard landing or a get-up. IK reaches for what the game points at: `TWO_BONE_IK` bends a limb toward a target with a pole for its knee or elbow, and `CHAIN_IK` turns a chain (FABRIK or CCD, its tip at a socket) toward one. Targets are set with `setAnimationTarget` (a world point, an entity, another character's bone), within joint limits in the rig JSON (swing-twist cones and hinges, with defaults for every humanoid bone), the bones named by role or, on a rig without roles, by name. A character looks at things: `LOOK_AT` turns the spine, the neck, the head and the eyes toward a target within their limits, eased in and out, the chest kept on a gun's aim; and a gun hits what it aims at: `AIM_IK` turns the spine by the last degrees the poses miss, so the barrel of the item in the hand lands exactly on the point. The hands hold what they hold: `HAND_IK` puts a hand's grip socket on an item (the off hand on a rifle's handguard, a hand on a crate's handle), weighted by the AnimStates or by curves in a clip, so a hand meets the item it takes and nothing jumps at the swap on a rig its clips weren't made for, and with `wall` a palm goes flat on a wall its own casts find. The motion that follows the motion is simulated on the animation clock, with no physics bodies: `SPRING_CHAIN` swings a tail, a tentacle or a strap behind the body under gravity and a wind your code writes, kept out of spheres and capsules on its bones (a tail out of the hind legs), at a fixed rate so it moves the same at 30 or 144 frames a second; `JIGGLE` springs one bone, an ear or a soft part, within an angle; and an item hung from a socket swings on it (`attachToBone`'s `jiggle`: a lantern on its handle), no graph needed. A running character leans into its curves (the `LEAN` tilt, about the feet's line, its feet kept on the floor), and a turn on the spot leans none. `setPoseModifierDebugDraw` draws what each modifier did: its chain, target, limits and miss. A crowd opts in to an animation LOD (`AppConfig.animation.lod`, `setAnimationLod`, `ANIMATION_LOD_PRESET`): a character is posed every 2nd or 4th frame by its size on screen, its pose held between, stops posing its fingers and face far away, and off screen only advances its graph, so its notifies and actions still come; the player's stays at every frame (`'NONE'`). A skinned model's `<mesh>__lod1` in its GLB is its distant level, one draw in the base's place. Its code loads on first use. The Hub's Animation page is the reference, and the Techniques section's five Animation guides take a character from Blender to the game: rigging and keying it on the toolkit's skeleton, importing clips and retargeting a library onto another skeleton, building a locomotion graph a step at a time, adding a weapon stance to the upper body, and debugging what looks wrong.
- **Sky box**: a layered sky that is both the background and the scene's environment lighting, so reflections match what you see. The base is a colour, an equirectangular (including HDR) or a cube map (six images, one KTX2 cube file or a cube texture asset the pipeline encodes), and procedural layers go on top: a physically based atmosphere, up to four suns and two phased moons (each can drive a shadow-casting light), stars with a Milky Way, baked nebulae, clouds, a ground and ambient light. A day/night cycle moves the suns, moons and stars from a time of day you can play, pause, speed up or set from code. Presets (`DAY_SKY`, `NIGHT_SKY`, `DAY_NIGHT`, `SPACE`) give a starting point for a definition.
- **Surface conditions** (`surfaceConditions()`): the weather on the ground as one global state that every wet material reads: wetness, rain, how full the puddles are, a water level for shorelines, snow cover, temperature and wind. Rain wets what it reaches, the sun (tied to the sky box's) and the wind dry it, puddles lag behind, snow melts into wetness; or the game sets every value itself, with smooth transitions. A scene's JSON gives its starting weather, `startRain` and `setSurfaceConditions` change it, and materials bind its uniforms once and follow it. `rainOcclusion()` adds a depth map rendered from above around the camera, so the ground under roofs, trees and bridges stays dry and unsnowed.
- **Fog** (`fog()`): one fog per scene, a `*.fog.json` (or inline in the scene JSON): linear, exponential, or an analytic height fog that lies thick in the valleys and thins over the hills. Its colour is the sky box's horizon colour by default, so on a day-night cycle the far fog meets the sky at every hour, and it glows toward the sun. Every material reads it through one graph whose uniforms the engine writes in place, so switching the mode, the glow or the whole fog, and `updateFog`'s smooth transitions (what a weather system drives), never recompile a material.
- **Text** (`text()`, `aekasha/text`): text in the 3D world, sharp from a few pixels to filling the screen and at grazing angles: signs, labels, nameplates, counters. `createText` makes one from code (`createTextEntity` as an entity, `bindTextToEntity` to go with one) and a scene JSON's `texts` lists them; it's sized in metres or in screen pixels, lies in its own plane or faces the camera (`BILLBOARD`, `BILLBOARD_Y`), wraps at a width, aligns and anchors (its baseline too), and follows an entity or any Object3D. Its setters change it in place, and only a changed string is laid out again. It can wear an outline, a glow, a drop shadow, a soft edge, a colour pulse or a gradient, drawn from the font's own distance field and built into the shader only for the texts that use them, and fade in when it's made and out when it's disposed. Labels (`createLabel`) put one over a thing on a plate, fading with distance, hidden behind walls or drawn over them, with a leader line down to it; screen text pools (`createTextPool`) spawn damage numbers and pickups that rise, pop and fade in the shader, by the hundred and without allocating. The texts of a font are drawn as a few instanced draws, world texts batched by the ground cell they stand in and culled with it; the renderer is a chunk of its own, downloaded with the first text. The fonts are assets, `*.font.json`, beside a static TTF, OTF or WOFF: the asset pipeline encodes each into a lossless distance field atlas (`MTSDF` by default: sharp corners from three channels, and the true distance in alpha for soft outlines and glows) and a layout with the glyphs' metrics and kerning, holding only the characters you ask for: charset presets (ASCII, Latin-1, Latin Extended-A, Greek, Cyrillic, digits, punctuation), your own strings and strings files, and optionally every character your scenes write. `yarn importFont` starts one, with its licence note; a scene lists its fonts and they load with its assets. For text nobody can know at build time (a player's name, a chat line), a dynamic font also ships a subset of its font file for the scripts it names (Latin, Greek, Cyrillic, kana and Japan's kanji lists): a character its atlas lacks is drawn as the fallback for a frame or two, then as itself, made in the assets worker and added to the font's pages, where the glyphs no text draws make room for new ones once the pages are full. An app whose fonts are all static downloads none of it.
- **UI kit** (`aekasha/ui`): the DOM UI the debug tools are built from, for the app's own HUD: a lightweight component helper (`CMP`) that updates in place, a HUD layer over the canvas, and components that each return a handle whose setters write in place: buttons (toggles, loading, hold to confirm, groups and toolbars, split buttons), links, badges, tags, key hints and input glyphs, spinners, progress bars (a segmented health bar), skeletons, dividers, empty states, a loading overlay a scene loader plugs into as it is, tabs, accordions and resizable split panes. Over the HUD: draggable windows (one per entity or item as a window kind, kept over reloads and scene changes), modal dialogs, menus with submenus, context menus, a command palette that ranks the app's commands as the player types (with scope tabs, eg. where to search), tooltips, popovers, keyboard-driven and searchable drop-downs and toasts, on one overlay stack where Escape closes the topmost overlay before any key binding sees it and the focus comes back. Forms: fields bound to the app's own values (an object's key, or a getter and a setter) that write in place and refresh from them on one scheduler, reading only what shows: number fields (typed expressions, a drag on the label), sliders and range sliders, radio groups and segmented controls, selects, comboboxes that filter a long list as you type (one value or several, with previews), text and search fields, checkboxes and switches, and read-only monitors (as text or a running graph), with a context menu to reset, copy and paste a field's value; value editors for colours (a picker loaded on first use), vectors, rotations and quaternions, angles, 2D points, gradients and curves; and folders, fieldsets, a property grid a panel can be described for as data, and forms that check their fields and show an error summary. Data display: lists, trees and tables of the app's objects, kept by key so a refresh writes only the text that changed and a figure set every frame writes one text node (selection, filtering with the matches marked, sortable columns, row actions, lazy children, virtual rows for long ones, reordering by drag or keys), sparklines, donuts, stacked bars, charts with their values as a table, a time series drawn on a canvas every frame without allocating, stat tiles, a timeline (a playhead to drag, a loop range, zoom, and lanes of events the user edits) and a node graph (boxes and arrows laid out by themselves, a state machine's live states on them, panned, zoomed and edited by pointer or keys: nodes moved, edges drawn, deleted). Game UI, the pieces games build again and again: input prompts that show the binding for the device the player last used (the keyboard and mouse, an Xbox, PlayStation, Nintendo or other pad, which the engine tracks), resource bars with damage trails, cooldowns, a crosshair with hit markers; a notification feed, an objective tracker, subtitles and a dialogue box with choices; spatial navigation so a gamepad's d-pad moves through any menu, a radial menu, a pause menu, a settings menu and a controls page that rebinds an action map; item slots, a hotbar, inventory grids with drag and drop by pointer, keys or gamepad, and item details that compare stats; and world anchors (nameplates, waypoints kept on the screen's edge) the toolkit moves with their entities, a compass and a minimap frame for a viewport. Every piece works with the keyboard and assistive tech (roles, labels, focus rings, windows moved and cycled with the keys, reduced motion), checked with axe-core in a real browser. It works without the engine too (`createHudRoot`), its styles are layered on design tokens shared with the Hub (colour roles in a dark and a light theme, a compact density, type, space, motion and a focus ring), so an app's CSS always wins, and it sizes itself from the player's browser font size and a UI scale setting, stays inside the mount's container in an embed whatever the host page's root size, and has its own fonts, IBM Plex Sans and Mono, behind `import 'aekasha/ui/fonts'`. A build keeps only the pieces the app imports. The Hub has a section for it (the components with live demos, the windows and overlays, the game UI, a styling guide), a component library with every piece in every state, and two example scenes: an app HUD and a game HUD.

### Toolkit (`src/toolkit/`)

These are ready-made modules you can import as they are, or copy into your app and change. They're sorted by kind: the code through four entries (`aekasha/toolkit/ecs`, `aekasha/toolkit/geometry`, `aekasha/toolkit/materials`, `aekasha/toolkit/terrain`), the assets by id like the app's.

- **ECS effects** (`ecs/effects/`): `HoverEffect` (bobbing), `FollowTool` (follow a target), `SunShadowFit` (fits a directional light's shadow to the camera's view), `MutualGravity` (gravity between bodies, for zero-g scenes) and `WorldAnchorSync` (keeps the UI kit's world anchors on their entities and turns its compass with the camera).
- **Gameplay** (`ecs/gameplay/`): a camera rig that follows an object (looking at it, keeping a fixed view direction, or orbiting it with the mouse or a stick, with an optional look-ahead in the direction of travel), and kinematic moving platforms that characters ride.
- **TSL materials** (`materials/<id>/`): triplanar checkerboard, triplanar grid and asteroid materials, `textureSetSurface` (one texture set tiled in world space, or at UVs in metres for walls: the terrain baseline) and `terrain` (the terrain material's JSON route, below), each a material JSON with its TSL file.
- **Terrain texture library** (`textures/<setId>/`): 16 CC0 texture sets from ambientCG and Poly Haven, two each of sand, mud, rocks, cliffs, snow, ice and grass ground and two concretes, at 1K in KTX2 (`LITE`, three of them in every packing), each with its real-world size and relief measured against its normal map and a tint where its scan needed one. `yarn fetchTextureSources` downloads their source maps (only needed to re-encode them), and `aekasha/toolkit/terrain` decodes any packing in a material of your own (`sampleTextureSet`), its normal lit from the right side at world UVs.
- **Procedural textures** (`terrain/`): a noise library that tiles (value and gradient noise, fbm, domain warp, Worley cells, height to normal and cavity), each periodic for a bake or not for live use, and hashed with integers, so it's safe on software WebGL and agrees across backends up to float precision; ten surface generators (`sandRipples`, `sandFlat`, `mudCracked`, `mudSmooth`, `rockyGround`, `cliffStrata`, `snowDrift`, `iceSheet`, `grassGround`, `concretePores`), each baked into any packing (`bakeSurfaceGenerator`, or a procedural texture set) or evaluated live in a material (`createLiveSurface`: it never repeats, and costs per pixel); and two shared generated textures, a macro noise for breaking up tiling and a rain ripple atlas, both bakeable and committed as KTX2 (`textures/macroNoise/`, `textures/rippleAtlas/`).
- **Terrain materials** (`terrain/material/`): `createTerrainMaterial` builds one material from a declarative config of up to 16 texture set layers, and compiles only what the config turns on: weights from vertex colours, one or two splat maps, or rules of slope, height, facing and noise (alone or over the paint), with height blending; dual-scale or hex anti-tiling and a macro variation; biplanar, triplanar and slope-gated projection for cliffs; sparse sampling of the few layers that matter at each pixel from a set array; a block's baked colour map under tiled detail (`bakeTerrainColorMap`), and a far surface that stops sampling the layers in the distance; object space for structures (`createStructureMaterial`); layers that run a procedural surface live; a wet response to the surface conditions (`wet`, or `applySurfaceWetness` in a TSL material of your own): each layer darkening and glossing by its texture set's response to water, puddles in the low spots with rain rings, rivulets down steep faces, a shoreline's wash, snow cover turning to slush, and frost; quality tiers (`getTerrainQualityPreset`); and debug views (texel density, weights, projection, fetches a pixel, layers a pixel, wetness). Its numbers are uniforms, its texture budget checked, and the JSON route (`terrain`) lets a mesh swap a block's sets and splat maps without another shader. The Hub's Techniques section has a page per technique: [`hub/pages/techniques/`](hub/pages/techniques/guide.md).
- **Procedural geometry** (`geometry/`): seeded noise terrain, foliage, asteroids, scatter rocks (pebbles, rocks and boulders within their triangle budgets), leaf litter cards and scattering on surfaces: the same seed gives the same world. The terrain generator samples its noise at the world place, so blocks of one seed continue each other, with normals that agree across their edges; it takes a height function or a raw heightmap (`R16`, `R32F`) instead, lays the terrain material's rules into the vertex colours on the CPU, bakes a horizon AO and returns the heightfield collider, and `generateTerrainAsync` runs it on a worker.
- **Terrain blocks** (`terrain/blocks/`, `terrain/blender/`): the block generators `noiseTerrain` and `rulesTerrain` for JSON blocks, and a Blender add-on (one file, Blender 5.3) that adds, validates, paints (vertex colours, or one or two splat maps for up to eight painted layers), bakes AO and colour maps, splits a large terrain into neighbours and exports blocks with locked glTF settings and their JSON stubs, lays decals and decal strips onto a block and exports them as a decal set, with nine templates for the block and each technique, scatter and decals included.
- **Terrain scatter** (`terrain/scatter/`): the `terrainScatter` generator places a block's scatter by Poisson-disk sampling, kept by the block's painted layers, slope, height and a clustering noise, on the block's own mesh. The `rockScatter` material draws rocks in the ground's own texture set (no texture memory of their own), triplanar in each rock's space, wet with the ground; `leafLitter` draws a leaf of its atlas per card. Its Techniques page: [`hub/pages/techniques/terrain-scatter/guide.md`](hub/pages/techniques/terrain-scatter/guide.md).
- **Terrain decals** (`terrain/decals/`, `textures/decalsGround/`, `textures/decalsStructure/`): two decal atlases (tyre tracks, cracks, stains, scorch marks, footprints, wet patches, leaks, formwork marks: ambientCG scans and cells baked by nine decal generators, whose data is their recipe) and their decal material, alpha-blended or cut out, faded at its edges, wet with the ground, its ruts and prints filling with water first: what the engine's decals draw. On terrain blocks, a decal of the engine's pools follows a block's own grid (`registerTerrainDecalSurface()`), and tyre ribbons and trails follow a moving point (`spawnRibbonDecal`, `createDecalTrail`). Handbook pages: [`hub/pages/techniques/terrain-decals/guide.md`](hub/pages/techniques/terrain-decals/guide.md) and [`hub/pages/techniques/decals/guide.md`](hub/pages/techniques/decals/guide.md).
- **Fonts** (`fonts/<id>/`): four fonts of IBM Plex (SIL Open Font License) with their licences, encoded as `MTSDF` atlases: `plexSans` (Plex Sans Medium, ASCII and Latin-1 with typographic punctuation), `plexMono` (Plex Mono Regular, ASCII), `digitsDisplay` (Plex Sans Bold, digits only: a 256² atlas for damage numbers and timers) and `plexSansDisplay` (Plex Sans Bold, ASCII, encoded with twice the distance range for wide glows and soft shadows on titles).
- **Models** (`models/<category>/<id>/`): the Ækasha symbol, the Æ glyph extruded with a soft bevel, as a Draco-compressed GLB with its asset JSON, ready for `importAssetAsync`; and scatter rocks (`nature/`): Poly Haven's Namaqualand stones and boulder, decimated to the scatter's budgets, each with its own maps as a texture set. And the test models of the animation work: three humanoids (Quaternius' mannequin, a low-poly Ækasha mannequin and a high-poly MPFB 2 human with fingers, toes and face bones), a robotic arm with a claw (rigid skinning; with an IK graph that points the claw down at a target, and its joint limits and grip socket in its rig JSON), a tentacle creature (soft skinning and a morph target; with a graph that swings it on a spring over its sway, strikes, leans in the wind and reaches for a target), a horse (Quaternius' quadruped, re-rigged; with a graph that swings its tail clear of its hind legs and flicks its ears) and a treasure chest with a hinged lid (node animation), each with its clips, and a pistol and a rifle a hand holds by a rig's socket, all CC0 and rebuilt from scripts in Blender.
- **Animation clips** (`animations/<setId>/`): `ualHumanoid`, 74 clips of Quaternius' Universal Animation Library (CC0: idles, walks and jogs in eight directions, sprint, crouch, turns, jumps, landings, slides, hits, pistol, carry, interactions and a death) with root motion, in one clip GLB that every character on its skeleton plays, and 31 clips it lacks (starts and stops, pivots, crouch turns, a running take-off, a tumble as a log roll with its start, a get-up, the pistol's draw and holster, a two-hand carry idle, and the pick-ups and put-downs of a crate and a lantern), the rifle stance's eight made by script for the toolkit's rifle, and the MPFB human's retargeted copies beside them. The asset pipeline keeps the clips you list, drops the tracks that don't move and the keys it can interpolate, and every clip still plays within a millimetre of its source: the library's 11.3 MB of every-frame clips download as 292 KiB gzipped. The `humanoidLocomotion` graph plays them on any character with the humanoid bone roles: starts, stops on the planted foot, pivots, turns in place, a lean into its curves, jumps, landings by impact, slides, tumbles, get-ups and the crouch, with the upper body in a stance over any of them (the pistol drawn, aimed and holstered, the rifle drawn from the back and shouldered, both hands on either, a two-hand or a one-hand carry held by the handles, the free arm swinging with the legs) on a Fact, a hand on a wall at a stop, actions (fire, reload, pick up and put down, interact, throw), hits by where they came from and what they struck, and a breath by exertion, with clip sets for the library and the MPFB human (sync markers, footstep notifies and foot contacts) and per stance. A character asset naming it is a walking, running mannequin.

### Debug suite (debug builds only)

- A tabbed **debug drawer** (`h`) built on the UI kit (its property grid's fields, lists and tabs, in the compact density, dark or light), with tabs for stats, main loop, renderer, cameras, lights, physics, ECS, assets, PostFX (with a per-pass CPU and GPU profiler), sky box, surface conditions, fog, spatial index, LOD, world streaming, mesh merging, decals, text, ray casting, characters, animation (each instance's clips or its graph's AnimStates, and its skeleton drawn over it; an instance's window shows its graph live: each layer's AnimState, transition and weights, its Facts, a force, slow motion and a step, and its Transition table) and the debug tools. Its state is saved to localStorage. An app adds its own tabs, entity window sections, profiler figures and tabs, GPU memory sources and undoable actions through `aekasha/debug` (the Hub's Debug suite page has the guide, and an example scene does each).
- On-screen **stats panels** (FPS, main loop CPU, GPU and compute time, physics step, theoretical FPS and the display's refresh rate), each a figure with a graph of the last seconds, measured as the profiler measures them, on WebGPU and WebGL 2. Their settings apply without a reload, and a click or Enter opens the profiler.
- A **profiler window**, opened from the stats panels, the stats tab, the top on-screen tools or `F8`. Its tabs: an overview of frame, GPU, physics and memory figures; an objects breakdown (in view and total, with bars and short history); GPU memory (memory by category and owner, draw calls, a budget and leak-hunting snapshots); and settings. Its figures update in place, so a sort, the focus and the scroll stay. It measures only while it is open, and it can be enabled in production test mode.
- A **debug fly camera** (`F1`), an axes gizmo (`F10`), an environment ball (`F9`), a debug scene loader and a fullscreen button.
- A **snapshot window** (`Ctrl+Enter` / `⌘Enter`): an image of the scene or an editor view at any size, through any camera, with or without PostFX, the background or the debug helpers, as PNG, WebP or JPEG, saved to the downloads, a folder picked on disk (kept as the default), the scene's Hub image or only the clipboard, or just shown; a framing guide shows on the canvas what an image of another aspect covers.
- **Debug keys per view**: the game's Runtime view, the material editor, the animation editor and an editor view of your own each have their own grouped list of debug keys, and only the active view's run. `AppConfig.debugKeyBindings` rebinds, turns off, adds or replaces a list's keys. The **key shortcuts dialog** (`i`) opens on the active view's tab, and `i` again moves through a tab per view and one for the current scene's own bindings, listed by their groups.
- **Editor views**, switched from the top on-screen tools: an editor takes over the whole canvas with its own scene, orbit camera and drawers, while the game scene is suspended and resumes exactly where it was. The first is the **material editor**: every project material on a preview ball in a studio stage, picked from a filterable list. Its params and TSL inputs are edited live with undo/redo, a feature adds a tab for a material key of its own (the decals' Decals tab: placing, editing and baking a material's decals), the preview takes a ball, a rounded box, a plane or a cylinder, and each material's edits, stage settings and camera pose, and the editor's layout, are kept over reloads. The second is the **animation editor**, the animation feature's: every animated model of the project on a stage, playing its own clips and those of every clip library that fits its rig. A clip is scrubbed on a timeline (loop, ping-pong, reverse, speed, frame step, a loop range) over its skeleton, its root motion in place or travelling and its feet's curves, or crossfaded into a second one. A clip set's sync markers, footstep notifies and contacts are edited on that timeline, or found by the feet's motion, and saved into its JSON. A whole animation graph runs there too, its Facts and a stand-in character's moves set by hand, one blend space or Bone mask looked at alone, an item put at a rig's socket. And the animation data is made and edited there: a rig's bone roles and sockets on the skeleton, a clip set's slots and variants, and a graph's Facts, layers, AnimStates, pose modifiers and Bone masks (painted on the bones), its Transition tables as a table or as a state machine drawn as nodes and arrows, its conditions checked and completed as they're typed, a rename carried through the whole graph. Every edit is undoable and runs at once in the graph playing, which goes on where it was. A scene's animated instance opens in it from its window, in the pose of that moment.
- **Undo/redo** for changes made in the debugger.
- **Saving debug edits into the repo**: the Æ menu's "Save scene" (`Ctrl+S` / `⌘S`) writes the current scene's edits (sky boxes, fogs, PostFX passes and the scene's PostFX switch, cameras, lights, the material editor's materials and their decals, spatial domain cell sizes, a scene's JSON texts and placed decals) into their asset JSONs as the scene's save entries, and the animation editor's rigs, clip sets and graphs into their own JSONs (never over a file changed by hand since), in one write, holding only what differs from the file; "Save specific data…" (`Ctrl+Shift+S`) picks changes from every scene with a checkbox each. A camera, light, sky box or fog written inline in a scene JSON moves into a file of its own. A debug tool of your own joins in with `registerSaveSource`.
- **Creating assets from the debugger**: the Plus menu ("Create…", next to the Æ menu), the drawer tabs' Create buttons and the material editor's "New material" card open a form that writes a new asset JSON into the repo, for every asset type: scenes (their folder, JSON and an empty scene file, starting empty, with a camera, lights and a ground, or with another scene's lists, and the page reloads into the new scene), cameras, lights, fogs, sky boxes and PostFX passes; textures, texture arrays, texture sets, materials and merge materials; geometries (primitives or merged parts), meshes and imported models; fonts; decal sets, scatters and terrain blocks; rigs (their bone roles found by the bones' names), clip sets and animation graphs; physics mesh objects (a mesh with a body and its collider, its shape and sizes from the geometry). Each form asks for its id (checked against the app's ids), its folder (suggested, and kept to the project's layout rules), its type's fields and, checked by default, adding the id to the current scene's JSON, with the assets a mesh names. Asset ids are picked from a searchable list with a preview per row: the texture itself (a KTX2 one drawn on the GPU), a texture set's or material's colour, a font's sample. The server checks the files against their schemas (a font file as `yarn importFont` would) before anything is written, a new PostFX pass or TSL material gets a working `.tsl.ts` from a template, a new texture, material or font is encoded by the dev server, "Create and open" opens the new JSON in your editor, and the page reloads on the same scene. "Add to scene…" adds assets that exist to a scene JSON's lists, or takes them out. Bodies without a mesh and joints are added as entries of the current scene JSON's `physicsBodies` and `joints`, from the Physics API tab or the Plus menu. An app's own asset type, or its own preset of a scene entry, joins with `registerCreateForm`.
- A **dev file server** in `yarn dev`, so debug tools can write files into the repo (new assets, exported impostors and textures, scene save entries in an asset JSON's `__saveData`, stamped with the versions and the git author; code only from its templates, and a new file only where the layout rules allow it): token-protected, limited to the asset folders and to the server's machine (`AEK_DEV_FILES_LAN=true` allows the LAN, `AEK_DEV_FILES=false` turns it off), all or nothing per batch, with backups of the last 20 writes (`AEK_DEV_FILES_BACKUPS`). A write reloads the page with the regenerated data; a toast tells how its gather went, and an optional dialog confirms every write first.
- **Open files in your editor**: an edit window or tab that knows its entity's or asset's JSON shows it as a file link (a camera, light, text, placed decal or physics body, the sky box, the fog, a PostFX pass, a material, a texture), which opens the file in your editor at the line that holds it, an inline entry's scene JSON at its id; the dev Hub's source links and Vite's error overlay open the same way, and `openInEditorAsync` opens any repo file from your own debug code. The Debug tools tab's Editor folder sets how: the dev server runs the editor's command, or the browser opens an editor URL (VS Code, Cursor, Windsurf, JetBrains, Sublime Text, Zed or a template of your own). It works on macOS, Linux and WSL2, where it opens through VS Code's WSL remote. The setting is yours: a gitignored `aekasha.local.json`, over the project's default in `AppConfig.devFiles.editor`. Files open only from the dev server's machine, and Vite's own `/__open-in-editor` is answered in its place with the same guard.
- An **Events tab**: every event channel with its listeners (where each was added, an editor link), its rate and its listeners' time; a recorder of the last 256 events as copies (filtered, copied as JSON), world marks drawing each event where it happened, a listener's throw logged with its channel and site, a profiler row, and `registerEventChannelDebug` for an app's own channels.
- **Physics visualizers**: collider wireframes colored by body state and simulation tier, ray helpers, query statistics, and live body, slot and tier counts.
- **Debug text**: `drawDebugText` writes at a world point for one frame from debug code (screen-sized, on a dark plate, over everything or hidden behind walls), and the ECS, physics and spatial index tabs draw entity names, bodies' names and sleep states, and cell member counts with it. Debug builds only, like the rest.
- **Edit windows per entity** (lights, cameras, ECS worlds, PostFX passes, physics entities, assets, characters, texts, placed decals), several open at a time, kept over reloads and scene changes, each showing where its values come from and, from JSON, its file. Double-clicking a window's header (or the Debug tools tab's "Center and fit all windows") brings windows back to the top of the screen, fitted to it.
- **Ray tester windows** for firing Three.js or physics rays at the scene.
- A **character state window** per character, showing its live data grouped and formatted, with freeze and copy. Its configuration values can be **edited live** (with undo, reset, copy-out as code, saving across reloads and, for a character from JSON, into its asset). It also toggles in-world **character gizmos** for the vectors and probes its controller decides from (velocity, facing, ground normal, floor ray and sensor, wall cast, trail) and its body capsule as the crouch poses it, which can be pinned to stay after the window closes.
- A **determinism probe** (`?physicsProbe=N`) that hashes and diffs the physics state after N fixed steps.
- **Production test mode** (`?isProdTest=true`), which runs a production build with a subset of the debug tools.
- **Stress tests** for the ECS (in its tab) and physics (in the character gym scene).

---

## Technical highlights

| Area                   | How it works                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Frame pipeline         | Fixed stage order every frame: `MAIN → APP_PRE_PHYSICS → [APP_PHYSICS_STEP → physics step] × N → APP_POST_PHYSICS → APP_LOGIC → APP_RENDER_SYNC → render → LATE_MAIN`. `APP_PHYSICS_STEP` runs right before each fixed sub-step, in lockstep with the simulation.                                                                                                                                                                                                                                                                     |
| Physics ↔ render sync | A physics-owned transform buffer, which is a real `SharedArrayBuffer` when the page is cross-origin isolated (the dev server sends COOP/COEP headers) and falls back to one batched message per frame otherwise.                                                                                                                                                                                                                                                                                                                      |
| Worker commands        | The commands issued in `APP_PHYSICS_STEP` are captured per sub-step, carried in that frame's single STEP message, and replayed in order in the worker.                                                                                                                                                                                                                                                                                                                                                                                |
| Input at the step      | Action maps are sampled right before each fixed physics sub-step, with the presses and releases since the last sample counted, so brains and `APP_PHYSICS_STEP` systems read the same input whatever the frame rate, and a recording replays step for step. The layer installs its loop hook on the first map, so an app without one bundles none of it.                                                                                                                                                                              |
| Content pipeline       | `devTools/gatherAppData.ts` walks `src/`, validates every asset JSON file with Zod (an invalid file, an id given twice or a scene naming an unknown one fails it), generates typed runtime data and emits JSON Schema for editor autocomplete. It runs on every file save through a Vite plugin.                                                                                                                                                                                                                                      |
| Asset pipeline         | Textures are encoded to KTX2 (Basis UASTC or ETC1S) and transcoded at load to whatever the device reads (BC7, ASTC, ETC2), in the transcoder's own workers. GLBs get meshopt geometry. Outputs are content-hashed, cached and committed.                                                                                                                                                                                                                                                                                              |
| LOD selection          | One distance and one multiply per entity (the camera terms are computed once per frame), after frustum culling. Only an entity whose level changed is touched; a pool instance moves between level meshes by a swap-remove. An optional cap spreads the selection over frames. A cross-fade keeps a pool instance in both level meshes, so it adds no draw call, and its per-frame work touches only the fading entities.                                                                                                             |
| Text                   | A glyph is an instanced quad drawn from its font's distance field atlas, so a text stays sharp at any size and angle. A font's texts share a few draws (world texts one per 32 m ground cell, culled with it), and an effect (outline, glow, shadow, …) is built into the shader only for the texts that use it. On an AMD RDNA 3 GPU, 10,000 texts in view with all six effects cost 0.2 ms of GPU frame or less, and HTML world anchors cost the main thread about 4 times what the same MSDF labels do.                            |
| Animation              | A clip is sampled straight into a weighted pose (key lookup by a frame table, no cursor), and the bones' world matrices are written from the pose into memory the skeleton reads, with no copy and no scene graph walk. 100 characters: 7-10 µs each a frame, 1 to 6 clips, nothing allocated (three's mixer: 12-31 µs and 833 KB a frame). On a MacBook Air M2, 100 characters on the full locomotion graph in a third-person crowd take 2.7 ms a frame, and 0.8 ms with the animation LOD's preset. IK: a two-bone leg 0.35 µs a solve, the robot arm's three CCD chains 4 µs (desktop, Node). Each foot on its own ground (three rays a foot): 30 µs of animation a character against 21.5 on the floor ray's plane with physics on the main thread, 26 against 24 on its worker (desktop, 100 on bodies, a minified build). A look and an aim by IK on the toolkit graph: 4 µs more a mannequin, 7 a 164-bone human (desktop, 100 characters, a minified build). A 12-bone spring chain (the toolkit's tentacle): 5.6 µs a frame (desktop, 100 tentacles, a minified build).                                 |
| Instance sets          | A flat CPU cost whatever the count: about 0.5-1.5 ms of frame from 20k to a million trees, where pools take 3.6 ms at 20k and 166 ms at a million. For each camera that renders a set, one compute dispatch (select the levels, cull, append to per-level lists) and one indirect draw per level and material group, whose counts the dispatch wrote. It dispatches inside three's drawing pipeline, after a render's list is known and before it's drawn, so a render that doesn't reach the set costs it nothing.                   |
| Editor views           | An editor view takes over the frame: no ECS stage, scene looper or physics step runs, and physics resumes without catching up, so a visit to an editor keeps a scene deterministic. The editor renders its own scene and camera, with the viewports on top.                                                                                                                                                                                                                                                                           |
| Public entries         | The app and the toolkit reach the engine through 27 named entries (`aekasha`, `aekasha/<feature>`, `aekasha/toolkit/<category>`), and the engine takes the app's config and data through `InitEngine` instead of importing them. The lint makes a deep path an error, and the entries are side-effect free, so a build keeps only what the app uses.                                                                                                                                                                                  |
| Tree-shaking           | Debug implementations live in `_dbg__*` files that are loaded only through a dynamic `import()` behind `IS_DEBUG_ENV`, which a production build folds to `false` (`__AEK_DEBUG__`), so its bundle has no debug code, and `yarn verify:baselines` fails if any is left.                                                                                                                                                                                                                                                                |
| Smallest build         | A production bundle holds what the app lists and uses: features install only when listed, nothing registers at module load (a unit test checks it), `package.json`'s `sideEffects` lets the bundler drop unused modules, and Rapier, the glTF / Draco / HDR loaders, each TSL material and PostFX file, and the assets worker's jobs load on demand. `yarn sbp` measures it against per-profile budgets in `sbp.config.ts` on every `yarn build`; the Hub's Smallest build page shows the current numbers, generated from its report. |
| Save data              | Each asset file stores per-scene override history stamped with the engine, toolkit and app versions, and the gatherer warns when an entry comes from another major version.                                                                                                                                                                                                                                                                                                                                                           |
| Versioning             | Engine, toolkit and app are versioned independently, with release tags and a checksum meta tag in the built HTML.                                                                                                                                                                                                                                                                                                                                                                                                                     |

### Terrain, from Blender to a measured frame

![The terrain showcase: a coast, an alpine slope, wetlands with a concrete bunker and a generated block, as islands in the sea](src/app/scenes/terrainShowcase/terrainShowcase.hub.png)

The `terrainShowcase` scene puts the terrain work together: a coast, an alpine slope and wetlands shaped and painted in Blender with the toolkit's add-on, a block generated from rules beside them and a concrete bunker, each with its scatter and decals, under a day-night sky and weather that rains, dries and snows, walked by the Ækasha mannequin, each foot on its own rock, leaving a footprint at each footstep. Each technique has its own row in `terrainGallery`, measured from a camera per game type: at 1920 × 1080 on an AMD RDNA 3 GPU, a block's ground costs 0.15-1.3 ms from its game type's camera, the wettest weather nothing measurable and snow 0.04-0.27 ms. The Hub's Techniques section's decision matrix ([`hub/pages/techniques/`](hub/pages/techniques/guide.md)) picks the techniques for each game type with those figures.

### Animation, from Blender to a crowd

![The animation showcase from above: six characters in the air over the landings row, every weapon and carry stance over every gait, the locomotion row and the model rows behind them](src/app/scenes/animationShowcase/animationShowcase.hub.png)

The `animationShowcase` scene is the animation work in one place, a row per part: every test model on its clips (two mannequins on one clip library and an MPFB human on its retargeted copy, a horse, a robotic arm, a tentacle, a chest), the clip player, a walk and run graph switching by crossfade, inertialization and a frozen pose, and two characters on the toolkit's locomotion graph running every direction, starting, stopping, turning, jumping, sliding and crouching, leaning round a circle at a jog and a sprint, and over a hill of steps with each foot on its own step, while their upper bodies draw, aim and fire a pistol (its barrel on the target by IK), carry a crate and take hits. In front of them, every stance over every gait side by side, every head following an orb, six characters dropped from 1, 3 and 5.5 m landing in the same frame, a row of creatures on springs (tentacles standing, carried, striking, in a gusting wind and reaching for an orb, and horses whose tails swing clear of their legs), and a crowd of sixty on the animation LOD, each tinted by how often it's posed. On a MacBook Air M2 a mannequin on the full locomotion graph with its upper body costs 28.5 µs of animation a frame, and 100 in a third-person crowd take 2.7 ms, 0.8 ms with the LOD's preset. The Hub's Techniques section has its five guides: [rigging and animating in Blender](hub/pages/techniques/animation-blender-rigging/guide.md), [importing clips](hub/pages/techniques/animation-importing-clips/guide.md), [a locomotion graph](hub/pages/techniques/animation-locomotion-graph/guide.md), [a weapon stance on the upper body](hub/pages/techniques/animation-upper-body/guide.md) and [debugging animation](hub/pages/techniques/animation-debugging/guide.md), each pointing at the row that shows its part done right.

---

## Getting started

### Requirements

- Node.js `>= 22.13.0` and Yarn `>= 1.22.15`
- A browser with WebGPU (recent Chrome, Edge or Safari; Firefox with WebGPU enabled). Other browsers fall back to WebGL 2.
- Only to add or change optimized assets: the `ktx` encoder (KTX-Software ≥ 4.4.0), which the pipeline downloads by itself on Linux, WSL2 and macOS. Running and building the committed assets doesn't need it.

### Install and run

```bash
git clone https://github.com/JarSeal/aekasha-js.git my-game
cd my-game
yarn
yarn dev            # http://localhost:8080
```

Open `http://localhost:8080/?isDebug=true` to get the full debug suite, then press `h` to open the drawer.

### Commands

| Command                                                                          | Description                                                                                                                                                                                                                                                                                                                                                                                  |
| -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `yarn dev`                                                                       | Dev server (development env) with hot scene/asset regeneration.                                                                                                                                                                                                                                                                                                                              |
| `yarn dev:https`                                                                 | `yarn dev` over HTTPS (self-signed) on port 8443, for testing on a phone.                                                                                                                                                                                                                                                                                                                    |
| `yarn dev:test`                                                                  | Dev server with `VITE_APP_ENV=test`.                                                                                                                                                                                                                                                                                                                                                         |
| `yarn dev:production`                                                            | Dev server with production env vars.                                                                                                                                                                                                                                                                                                                                                         |
| `yarn build`                                                                     | Type-check and production build to `dist/` (bundle treemap in `dist-stats/`). Fails on a shipped asset with no optimized output or over its budget.                                                                                                                                                                                                                                          |
| `yarn build:test`                                                                | Production build with `VITE_APP_ENV=test`.                                                                                                                                                                                                                                                                                                                                                   |
| `yarn lint`                                                                      | ESLint with Prettier.                                                                                                                                                                                                                                                                                                                                                                        |
| `yarn test` / `yarn test:watch`                                                  | Unit tests (Vitest): the engine's pure modules, the asset schemas, the dev tooling, and the repo's structural checks (the folder layout, the imports between layers, no code run at module load, every `@example` compiling).                                                                                                                                                                |
| `yarn verify:scenes [--only <id>] [--update]`                                    | Loads every scene in every physics configuration and compares console errors, determinism hashes and snapshots with the last good run (kept locally). Runs for up to an hour; `--config quick` is one configuration, and `--browser firefox` checks the determinism hashes in Firefox against Chromium's.                                                                                    |
| `yarn verify:baselines [--update]`                                               | Diffs bundle sizes, the API surface and JSDoc coverage against the committed baselines in `devTools/verify/baselines/`. A folder's undocumented exports may not grow; `--docs` checks only that, without the build.                                                                                                                                                                          |
| `yarn docs`                                                                      | TypeDoc's own HTML API docs for the engine and toolkit, written to `docs-api/`.                                                                                                                                                                                                                                                                                                              |
| `yarn sbp [--profile <id>,… \| all]`                                             | The Smallest Build Possible report: builds the profiles in `sbp.config.ts`, reports what loads before the first frame and later, each feature's size and why it's in the build (`--why <x>`), and fails over a budget. `yarn build` runs it (`AEK_SBP=false` skips it).                                                                                                                      |
| `yarn verify:embed [--profile <id>]`                                             | Mounts each embed profile's build into a plain page in Chromium, inline and as a background, and checks its size, the page's styles and errors.                                                                                                                                                                                                                                              |
| `yarn verify:ui [--only <piece>] [--update]`                                     | Builds the public Hub and opens the UI kit's demos on its component library page in Chromium, in both themes and densities, and checks each state with axe-core and against its last good screenshot (kept locally), and each keyboard script.                                                                                                                                               |
| `yarn verify:blender`                                                            | Runs every operator of the Blender terrain add-on in a background Blender (5.3+, found on PATH or the Windows install from WSL2) and checks the GLBs it exports as the engine reads them. Not in `yarn test`: Blender isn't a dependency.                                                                                                                                                    |
| `yarn verify:devFiles`                                                           | Starts its own dev server and checks the dev file server: every refusal (host, origin, token, device, path), the all-or-nothing writes, the save entries through a real gather, template writes, the layout check, folder listings, and the settings file and opening files (Vite's `/__open-in-editor` included).                                                                           |
| `yarn hub:build`                                                                 | Builds the Ækasha Hub (guides, examples, API reference, issues, changelog) into `dist-hub/`. `yarn build` runs it too.                                                                                                                                                                                                                                                                       |
| `yarn hub:preview [--base /hub/]`                                                | Serves `dist-hub/` locally (port 8090) the way a static host would.                                                                                                                                                                                                                                                                                                                          |
| `yarn gatherAppData`                                                             | Runs the JSON → generated data pipeline by hand.                                                                                                                                                                                                                                                                                                                                             |
| `yarn setupAssetTools [--force]`                                                 | Downloads the KTX2 texture encoder into `.tools/` (Linux, WSL2, macOS).                                                                                                                                                                                                                                                                                                                      |
| `yarn setupBlenderMcp [--force]`                                                 | Sets up the Blender MCP server (Blender Lab's) in `.tools/` for Claude Code (`.mcp.json`), so an agent can model, bake and render in your running Blender 5.1+. The Blender side: `.claude/skills/blender-assets/SKILL.md`.                                                                                                                                                                  |
| `yarn assets [--only <id\|glob>]`                                                | Optimizes the asset JSONs' textures and models (KTX2, meshopt), with a cache. Stale outputs are removed only after a run that has an output for every asset.                                                                                                                                                                                                                                 |
| `yarn fetchTextureSources [--only <setId>]`                                      | Downloads a texture set's source maps from ambientCG or Poly Haven (named by its `source.json`, cached), `--scaffold` writes its pack recipes, and the toolkit's `CREDITS.md` is regenerated. Only needed to encode a set: a clone uses the committed outputs.                                                                                                                               |
| `yarn importFont <file> [--charset …]`                                           | Starts a font asset from a TTF, OTF or WOFF: copies it into `src/app/fonts/<id>/` (or the toolkit's), writes its `*.font.json` and a licence note, shows what it covers and encodes it.                                                                                                                                                                                                      |
| `npx tsx devTools/animation/findSyncMarkers.ts <file.glb> --rig <file.rig.json>` | Prints the times each foot of a GLB's clips plants, as the sync markers (`footL`, `footR`) of an animation graph's clip set, so a walk-to-run blend keeps the feet in step and a transition lands on the same foot; `--notifies` as footstep notifies too (`--roles`: by bone role), `--contacts` each foot's contacts. Test quality: check the times on the animation showcase's graph row. |
| `npx tsx devTools/animation/jointLimitsReport.ts [--rigs …]`                     | Prints how far each toolkit rig's joint limits (the humanoid defaults under its `*.rig.json`'s `limits`) move its clips' bone rotations, per bone, so a default or a rig's own limit can be tuned to leave the clips' poses alone. |
| `yarn checkVersions [--against main]`                                            | Checks the versioning rules (run it with `--against main` before opening a PR).                                                                                                                                                                                                                                                                                                              |
| `yarn tagRelease`                                                                | Tags the engine, toolkit and app versions after a merge to `main`.                                                                                                                                                                                                                                                                                                                           |

### URL flags (development and test builds)

| Flag                    | Effect                                                                                                                           |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `?isDebug=true`         | Full debug tooling.                                                                                                              |
| `?isProdTest=true`      | Production behavior with a subset of the debug tools.                                                                            |
| `?startScene=<sceneId>` | With either of the above, starts in that scene instead of the usual start scene (eg. `?isDebug=true&startScene=examplePhysics`). |
| `?physicsProbe=N`       | Freezes physics N steps after each scene load and logs a state hash diff.                                                        |
| `?streamingFocus=x,z`   | With either of the first two, holds a streaming scene's focus at that point (metres) from its first load.                        |
| `?aekTest=true`         | Installs the test bridge (`window.__AEK_TEST__`) that `yarn verify:scenes` drives, and a fixed 1/60 s frame clock.               |

---

## Project structure

```text
.
├── src/
│   ├── _engine/            # The engine: stable library code, with a CLAUDE.md next to
│   │   │                   # each subsystem (kernel/ecs/, features/physics/, …)
│   │   ├── index.ts        # The aekasha entry: the kernel's public API
│   │   ├── kernel/         # What every app runs, a folder per area: ECS, loop, config,
│   │   │                   # init, scenes, assets (and their worker), rendering, cameras,
│   │   │                   # lights, meshes, input
│   │   ├── features/       # A folder per opt-in feature, with its entry (aekasha/physics,
│   │   │                   # …), worker and debug/: physics, character, animation,
│   │   │                   # skybox, surface, fog, lod, spatial, instancing, lines,
│   │   │                   # postfx, viewports, streaming, merging, decals,
│   │   │                   # texturesets, terrain, text
│   │   ├── ui/             # The UI kit (aekasha/ui): core/ (CMP, HUD, icons), components/,
│   │   │                   # overlays/ (windows, dialogs, toasts, tooltips, menus, the
│   │   │                   # command palette), forms/ (fields, value editors, property
│   │   │                   # grid, form), data/ (lists, trees, tables, graphs), game/
│   │   │                   # (prompts, bars, menus, items, world anchors), the design
│   │   │                   # tokens (styles/) and fonts (aekasha/ui/fonts)
│   │   ├── debug/          # The debugger framework (aekasha/debug); the kernel's and the
│   │   │                   # features' own _dbg__* modules sit in their debug/ folders
│   │   ├── schemas/        # Zod schemas for every asset JSON type
│   │   ├── utils/          # Pure helpers: logging, storage, asserts, hashes, seeded random
│   │   └── types/          # Global type declarations
│   ├── toolkit/            # Reusable modules by kind, each code kind an entry
│   │   ├── ecs/            # (aekasha/toolkit/ecs) effects/ and gameplay/
│   │   ├── geometry/       # (aekasha/toolkit/geometry) generate/, scatter/
│   │   ├── materials/      # (aekasha/toolkit/materials) a TSL material per folder
│   │   ├── terrain/        # (aekasha/toolkit/terrain) material/: the terrain material
│   │   │                   # generator; nodes/: the texture set decode, the material's
│   │   │                   # techniques, the wet response and the noise library; procedural/: the surface
│   │   │                   # generators; textures/: the shared generated textures' bakes;
│   │   │                   # blocks/: the terrain block generators; blender/: the
│   │   │                   # Blender add-on and its .blend templates; scatter/: the
│   │   │                   # terrain scatter generator; decals/: the decal material,
│   │   │                   # decals on blocks and the decal generators
│   │   ├── fonts/          # Fonts: plexSans, plexMono, digitsDisplay, plexSansDisplay, with their licences
│   │   ├── animations/     # Clip libraries: ualHumanoid/ (Quaternius' clips and the gap clips),
│   │   │                   # humanoidLocomotion/ (the locomotion graph and its clip sets)
│   │   ├── models/         # Models by category: brand/aekashaSymbol/, nature/ (scatter rocks),
│   │   │                   # the animation tests: characters/, machines/, creatures/, props/
│   │   └── textures/       # The terrain texture library: a texture set per folder,
│   │                       # the shared generated textures' committed copies, the leaf and
│   │                       # decal atlases
│   ├── app/                # Your game
│   │   ├── scenes/         # A folder per scene: its JSON, code and the assets only it uses
│   │   ├── examples/       # The Hub's example scenes
│   │   ├── shared/         # Code several scenes use
│   │   ├── profiles/       # An embed profile per folder: its entry and scene (banner/, uiKit/)
│   │   └── textures/, skyboxes/, fonts/, …  # The assets several scenes use, by type
│   ├── generated/          # The gathered scene and asset data, handed to InitEngine
│   │                       # (written by yarn gatherAppData, committed); profiles/<id>/
│   │                       # holds each embed profile's
│   ├── AppECSPlugins.ts    # The app's own feature: wires app and toolkit systems into the ECS
│   ├── AppECSRegistry.ts   # The app's own component keys (added to the engine's component map)
│   ├── CONFIG.ts           # App configuration (physics, debug keys, debug camera…)
│   ├── index.ts            # App entry: renderer, scene loader, first scene
│   ├── public/aek-assets/  # Optimized asset outputs (generated, committed)
│   └── index.html
├── hub/                    # The Ækasha Hub's sources: pages (HTML + Markdown), shell, styles
├── devTools/               # Data gatherer, asset pipeline, dev file server, Hub generator,
│                           # yarn sbp, the verify commands, the layout check, version checks,
│                           # release tagging, the toolkit's model builds; a tool's folder
│                           # holds its CLAUDE.md (gather/, verify/, …)
├── docs/
│   ├── issues/             # Known issues and their workarounds (also on the Hub)
│   ├── plans/              # Feature plans and specs (priority-ordered)
│   └── techniques/         # A pointer from the old guide files to the Hub's Techniques pages
├── docsApp/                # The app's own plans/ and issues/ (empty in the template)
├── .claude/                # CLAUDE.md (the contributor and agent guide), hooks, agents
├── .schemas/               # Generated JSON Schemas for editor autocomplete
├── aekasha.local.json      # Your own settings: the editor files open in (gitignored)
├── assets.config.json      # Asset optimization defaults, profiles and rules
├── assets.lock.json        # Asset pipeline cache index (generated, committed)
├── sbp.config.ts           # The builds yarn sbp measures and their budgets
├── CHANGELOG.md
└── vite.config.ts
```

The engine stays stable, the toolkit ships with it, and `app` is yours to change. The split is a lint rule: the engine imports neither the toolkit nor the app, and everything outside the engine imports it through its public entries (`aekasha`, `aekasha/physics`, …, `aekasha/toolkit/ecs`), never by a path into `src/_engine/`.

---

## Examples

### 1. Boot the engine

```ts
// src/index.ts
import * as THREE from 'three/webgpu';
import { InitEngine, createRenderer, createSceneLoader, loadScene } from 'aekasha';
import { physics } from 'aekasha/physics';
import { skyBox } from 'aekasha/skybox';
import { postFx } from 'aekasha/postfx';
import config from './CONFIG';
import { appData } from './generated'; // written by yarn gatherAppData
import { appECSPlugins } from './AppECSPlugins';

InitEngine({
  config,
  data: appData,
  // Installed after the kernel, in this order; a feature not listed isn't in the build
  features: [physics(), skyBox(), postFx(), appECSPlugins],
  start: async () => {
    await createRenderer({
      antialias: true,
      toneMapping: THREE.ACESFilmicToneMapping,
      enableShadows: true,
      shadowMapType: THREE.VSMShadowMap,
    });
    createSceneLoader({ id: 'main-scene-loader' /* loader UI callbacks… */ });
    await loadScene({ sceneId: 'myScene' });
  },
});
```

### 2. Author a scene in JSON

Each file is validated against its schema, and the `$schema` line gives you autocomplete in the editor.

```jsonc
// src/app/scenes/myScene/myScene.scene.json
{
  "$schema": "../../../../.schemas/scene.schema.json",
  "id": "myScene",
  "sceneFile": "./scenes/myScene/myScene.ts",
  "name": "My scene",
  "cameras": ["mainCamera"],
  "lights": ["ambientLight"],
  "materials": ["triplanarCheckerboard"],
  "meshes": ["testMesh"],
  "skyboxes": ["basicSkybox"],
}
```

```jsonc
// src/app/scenes/myScene/testMesh.mesh.json
{
  "$schema": "../../../../.schemas/mesh.schema.json",
  "props": {
    "appId": "testMesh",
    "geo": "testSphere",
    "mat": "triplanarCheckerboard",
    "castShadow": true,
    "position": { "x": 4, "y": 1, "z": 2 },
  },
}
```

A mesh can have levels of detail. Each level starts at a screen size (the mesh's bounding-sphere diameter over the viewport height) and can swap the geometry, the material and shadow casting. Below `cullScreenSize` the mesh is hidden. Changes cross-fade over `fadeSeconds` (default 0.25, 0 switches at once). `"lod": "AUTO"` reads the levels from the geometry's LOD chain instead.

To see it all at work, load the `lodShowcase` scene (`src/app/scenes/lodShowcase/lodShowcase.ts`). Its lanes run away from the start camera with an object in every level band: hand-made levels in a `*.mesh.json`, a generated chain with `AUTO`, three shapes with hand-made levels drawn by one batched merge group (each member at its own level), an instanced tree pool ending in cross-quads and the same trees as an instance set, an instanced pool ending in an octahedral impostor, a baked and an exported impostor side by side, and a static instance cell. In a debug build its "LOD demo" tab has camera stops on both sides of every switch, a dolly down the lanes, the time of day and each lane's levels and triangles.

```jsonc
// in testMesh.mesh.json's "props"
"lod": {
  "levels": [
    { "screenSize": 0.1 },
    { "screenSize": 0.03, "geo": "testSphereLow", "castShadow": false },
  ],
  "cullScreenSize": 0.005,
},
```

### 3. Optimize textures and models

Put the source next to its asset JSON and choose a profile. On save, the dev server encodes it into `src/public/aek-assets/`, and the scene loads the KTX2 instead of the PNG. Commit the output and `assets.lock.json` with the source.

```jsonc
// src/app/textures/rock.texture.json
{
  "$schema": "../../../.schemas/texture.schema.json",
  "id": "rock",
  "fileName": "./source/rock_albedo.png",
  "texOpts": { "colorSpace": "srgb" },
  "optimize": { "profile": "hero", "slot": "baseColor" },
}
```

`*.importedAsset.json` files take the same `optimize` key. See [`hub/pages/techniques/asset-optimization/guide.md`](hub/pages/techniques/asset-optimization/guide.md) for profiles, channel packing, cube textures, texture arrays and atlases, merging a model's pieces, budgets, colliders and opting out.

### 4. Texture a terrain

The toolkit's terrain material blends texture sets by rules, paint or both, in one shader holding only what its config turns on. Here grass, rocks by slope, snow by height and projected cliffs, with the suggested quality tiers:

```ts
// src/app/scenes/highlands/highlands.ts: its scene JSON lists macroNoise and the four sets as a
// textureSetArrays entry (the tiers sample the layers from a set array)
import { createMeshEntity } from 'aekasha';
import {
  createTerrainMaterial,
  getTerrainMaterialVariant,
  getTerrainQualityPreset,
} from 'aekasha/toolkit/terrain';

export const scene = async () => {
  createTerrainMaterial({
    id: 'highlands',
    layers: [
      { set: 'grass01' },
      { set: 'rocks02' },
      { set: 'snow01' },
      { set: 'cliffs01', projection: { mode: 'TRIPLANAR', slopeGate: [35, 50] } },
    ],
    blend: {
      source: 'RULES',
      rules: [
        { layer: 1, slope: { min: 26 }, noise: { scale: 18, amount: 0.35, channel: 'A' } },
        { layer: 2, height: { min: 40 }, slope: { max: 38 } },
        { layer: 3, slope: { min: 46 } },
      ],
    },
    antiTiling: { mode: 'DUAL_SCALE' },
    macro: { texture: 'macroNoise', scale: 64 },
    quality: getTerrainQualityPreset({ cliffLayers: [3] }),
  });
  // Each tier is its own shader, compiled on first use
  createMeshEntity({ geo: 'highlandsGround', mat: getTerrainMaterialVariant('highlands', 'HIGH') });
};
```

A scene's JSON reaches the same generator through the material `terrain`, a mesh's `matOverrides` giving a block its sets and splat maps. Which technique suits which game, and what each costs: the Hub's Techniques section ([`hub/pages/techniques/`](hub/pages/techniques/guide.md)), starting from [single-layer terrain](hub/pages/techniques/terrain-single-layer/guide.md).

### 5. Place a terrain block

A terrain block is a square of ground as one asset: its geometry (a Blender export, or a generator with its params and seed), its terrain material, its place on the world grid, its collider and its scatter. This one is generated: seeded noise heights, the rules laid into its vertex colours, rocks on its scree.

```jsonc
// src/app/examples/terrain/exampleTerrainBlock.terrainBlock.json (abridged)
{
  "$schema": "../../../../.schemas/terrainBlock.schema.json",
  "geometry": {
    "generator": "rulesTerrain", // the toolkit's, registered by registerTerrainGenerators()
    "params": {
      "maxHeight": 14,
      "layout": "RGB_AO", // three layer weights over the base layer, a horizon AO in A
      "rules": [
        { "layer": 1, "slope": { "min": 32, "softness": 6 } }, // scree
        {
          "layer": 2, // snow
          "height": { "min": 7, "softness": 3 },
          "slope": { "max": 35, "softness": 8 },
        },
        { "layer": 3, "slope": { "min": 45 } }, // cliffs
      ],
    },
    "seed": 2,
  },
  "material": "exampleTerrainGround",
  "grid": { "x": 0, "z": 0, "size": 64, "resolution": 129 },
  "collider": { "type": "HEIGHTFIELD", "friction": 1.0 },
  "scatter": ["exampleTerrainRocks"],
}
```

The scene JSON lists it (`"terrainBlocks": ["exampleTerrainBlock"]`), and the gather brings its material, texture sets and scatter. The scene file spawns it:

```ts
import { spawnTerrainBlock } from 'aekasha/terrain';
import { saveRockGeometries } from 'aekasha/toolkit/geometry';

export const scene = async () => {
  saveRockGeometries({ kinds: ['ROCK'] }); // the procedural rocks its scatter names
  // The mesh, its material, its heightfield collider and its scatter, released with the scene
  const block = await spawnTerrainBlock('exampleTerrainBlock');
  if (!block) return; // the scene was left while it spawned
};
```

Blocks shaped and painted in Blender come from the toolkit's add-on, which exports the GLB and these JSONs: [`hub/pages/techniques/terrain-blocks-blender/guide.md`](hub/pages/techniques/terrain-blocks-blender/guide.md). The Hub's terrain example walks through this one.

### 6. Add code-driven content and physics

The `sceneFile` exports a `scene` function that runs while the scene loads.

```ts
// src/app/scenes/myScene/myScene.ts
import { createGeometry, createMaterial, createMeshEntity } from 'aekasha';
import { createPhysicsEntity } from 'aekasha/physics';

export const scene = async () => {
  const position = { x: 0, y: 5, z: 0 };
  const geo = createGeometry({ id: 'ball', type: 'SPHERE', params: { radius: 0.4 } });
  const mat = createMaterial({ id: 'ball', type: 'STANDARD', params: { color: 0xff5533 } });

  const ballId = createMeshEntity({ geo, mat, position, castShadow: true }, { appId: 'ball' });

  // Attach a dynamic rigid body. Its transform syncs back to the mesh every frame.
  await createPhysicsEntity({
    colliders: { type: 'BALL', radius: 0.4, restitution: 0.6 },
    body: { rigidType: 'DYNAMIC', translation: position },
    target: ballId,
  });
};
```

Physics can be data too. The same kind of ball, as `testMesh` from example 2 (its size comes from its geometry), and a post without a mesh with the ball on a rope tied to its top:

```jsonc
// in testMesh.mesh.json's "props"
"physics": {
  "body": { "rigidType": "DYNAMIC" },
  "colliders": [{ "type": "BALL", "restitution": 0.6 }],
},
```

```jsonc
// in myScene.scene.json
"physicsBodies": [
  {
    "id": "post",
    "position": { "x": 4, "y": 1, "z": 0 },
    "colliders": [{ "type": "BOX", "hx": 0.1, "hy": 1, "hz": 0.1 }],
  },
],
"joints": [
  {
    "kind": "IMPULSE",
    "type": "ROPE",
    "body1": "post",
    "body2": "testMesh",
    "anchor1": { "x": 0, "y": 1, "z": 0 },
    "length": 3,
  },
],
```

The scene load makes them before the first physics step, as it waits for the code's `createPhysicsEntity` calls. The `physicsJson` scene declares a whole playground this way (boxes, a ramp, a convex hull on a triangle mesh, collision groups, a motorised door, a multibody rope), and `physicsJsonCode` builds it in code with the same determinism probe hash.

### 7. Write your own component and system

```ts
// src/app/shared/Spin.ts
import * as THREE from 'three/webgpu';
import { ComponentType, ECSSystemStage } from 'aekasha';
import type { ECSWorld } from 'aekasha';

// The component's key, and its data's type added to the engine's component map
export const SpinComponentType = { SPIN: 'APP_SPIN' } as const;
declare module 'aekasha' {
  interface ComponentDataMap {
    [SpinComponentType.SPIN]: { speed: number };
  }
}

const UP = new THREE.Vector3(0, 1, 0);
const step = new THREE.Quaternion(); // reused scratch, no per-frame allocation

const spinSystem = (world: ECSWorld, dt: number) => {
  for (const [entityId, { speed }] of world.getStorage(SpinComponentType.SPIN)) {
    const transform = world.getComponent(entityId, ComponentType.TRANSFORM);
    if (!transform) continue;
    transform.quaternion.multiply(step.setFromAxisAngle(UP, speed * dt));
    transform.setDirty();
    world.commitTransform(entityId, transform); // needed in both storage modes
  }
};

export const registerSpinSystem = (world: ECSWorld) =>
  world.addSystem(ECSSystemStage.APP_LOGIC, 'spinSystem', spinSystem);
```

```ts
// src/AppECSPlugins.ts: the app's own feature, listed last in InitEngine's features
export const appECSPlugins: EngineFeature = {
  id: 'app',
  install: (ctx) => {
    ctx.registerPlugin((world) => registerSpinSystem(world));
  },
};

// Anywhere in scene code:
ecsWorld.addComponent(ballId, SpinComponentType.SPIN, { speed: 2 });
```

> Anything that moves physics bodies (poses, velocities, impulses, kinematic targets) goes in an `APP_PHYSICS_STEP` system, so it stays in lockstep with the simulation and deterministic.

### 8. Configure the app

`InitEngine`'s `config` (example 1): every key is optional, and one you leave out keeps its default, set by the part of the engine that reads it (`physics.workerTarget`: `'WORKER_THREAD'`).

```ts
// src/CONFIG.ts
const config: AppConfig = {
  physics: {
    enabled: true,
    gravity: { x: 0, y: -9.81, z: 0 },
    timestep: 60,
    workerTarget: 'WORKER_THREAD', // or 'MAIN_THREAD'
    useSAB: true,
    interpolationMode: 'RENDERER',
  },
  debugKeyBindings: {
    runtimeView: { keys: [{ id: 'sc-toggle-debug-drawer', chord: { key: 'j' } }] }, // the drawer on j, not h
  },
  defaultBrowserBehavior: { RIGHT_CLICK_CANVAS: false, MOD_WHEEL_ZOOM: false }, // no canvas menu or page zoom
  debugDrawer: { theme: 'light' }, // the debugger light, not dark ('app': your app's theme)
  deviceCapabilities: { runAtInit: true }, // measure the device first: getDeviceCapabilityReport() in start
};
```

### 9. Embed a scene in a site

An embed profile (`sbp.config.ts`) builds into `dist-embed/<id>/` with `yarn sbp --profile <id>`. Its entry binds the profile's data and features; the site copies the folder and mounts it into any element:

```ts
// src/app/profiles/banner/banner.embed.ts: the profile's entry
export const mount = (opts: BannerMountOptions) =>
  mountAekasha({
    data: appData, // src/generated/profiles/banner/: only the profile's scenes
    features: [],
    assetBaseUrl: new URL('.', import.meta.url).href,
    ...opts,
  });
```

```html
<!-- The site's page, with the build copied to /aekasha/ -->
<div id="heroScene"></div>
<script type="module">
  import { mount } from '/aekasha/banner.embed.js';
  const scene = await mount({ target: '#heroScene', height: '28rem' });
</script>
```

The page keeps its own styles and input; the scene pauses out of view, and `scene.pause()`, `resume()`, `loadScene()` and `unmount()` drive it.

The Ækasha Hub's Examples section (`/hub/examples/`) walks through eighteen examples: sixteen scenes, each in [`src/app/examples/`](src/app/examples/) and named "Example: …" in the scene dropdowns (the quick start, physics, a keyboard-driven character with a look-ahead follow camera (a trampoline, a ledge to reach with coyote time and a tunnel to crouch through), an armed character (a pistol drawn and holstered over the walk, kept on its target while it strafes, its barrel exactly on it by IK with a laser to show it, fired and reloaded, a flinch at a hit, and its head following an orb), a robotic arm reaching with IK (a ring moved by the pointer or the keys, the claw pointed down by three CCD chains, blocks picked up through a bone socket and set down), engine events (a character's footstep notifies stamping footprints at its feet and playing a sound, its landings raising dust, and an app channel counting the steps on the HUD), the toolkit's model and materials, a generated terrain block with its collider and scattered rocks, the sky box and day-night, a component and system of your own, LOD and instancing, mesh merging (a ruined courtyard of about 280 kit pieces drawn as five merged meshes, a gate swung in place and pillars toppled out of their group), a debug tab of your own, an app HUD from the UI kit with a settings grid, a form, an inspector of the scene's objects and a command palette, a game HUD played with a keyboard and mouse or a gamepad, with prompts that follow the device, world anchors, a compass, a minimap, a conversation, an inventory and a controls page, and input help: a help page of two input maps declared as JSON, its rebinds kept in the browser; each page opens its scene with `?startScene`), embedding the banner in a site, which runs live on its page, and a tour of the text showcase (`textShowcase`, in [`src/app/scenes/`](src/app/scenes/textShowcase/)): fourteen stations of text along an avenue, walked by a player (sizing, orientation, layout, sharpness, texts from the scene JSON, effects and fades, labels, damage numbers, decals placed, painted with text and baked, the same labels as HTML world anchors styled with CSS, and your name typed in any script into a dynamic font), with a day and a night for the glowing decals. The Techniques section's first tutorial models a prop in Blender and brings it into a scene; its scene, `exampleBlenderProp` (crates with box colliders from their custom props, merged into one draw, falling onto a floor), is in [`src/app/examples/blenderProp/`](src/app/examples/blenderProp/).

The other scenes, a folder each in [`src/app/scenes/`](src/app/scenes/), cover more: the start scene (`sceneTestECS`: JSON meshes, a TSL material, an imported GLB and the toolkit's hover effect), a physics and joints test, a physics simulation tiers demo (686 crates and a plough), a large procedural world with instancing and culling, an instance stress test (instanced LOD pools against an instance set, up to a million trees), a third-person character gym (with stairs whose steps only the feet stand on, under a ramp the body walks), a top-down character scene (world-fixed controls, hills, and sun shadows fitted to the view), a character course (a lane per behaviour, ledges, steep slopes, a box stack, a trampoline, gaps and crouch tunnels, each run by a scripted character), the LOD showcase, the animation showcase (every animated test model on its clips, the clip player, the animation graph's switches, two characters on the toolkit's locomotion graph with their upper bodies, every stance over every gait, landings from three heights, creatures on springs and a crowd on the animation LOD), a sky showcase with day-night, a zero-g space scene with asteroids under mutual gravity, the KTX2 codecs next to their uncompressed sources, texture arrays and atlases (built and runtime arrays, an atlas at each mip level, and a layer and a cell sampled from a material JSON), texture sets in each packing and as set arrays, the terrain gallery (every set of the toolkit's library on its own block of generated terrain, a row per technique of the terrain material (anti-tiling, splatting, rules, cliffs, colour maps, structures, a live procedural layer) with its quality tiers and debug views, and a row of the procedural generators, baked, live or as the library's sets, with their frame cost; the packings side by side, scatter, decals and the weather, camera presets per game type, and a measurement mode that times each block's GPU cost and draws), the terrain showcase (three blocks built in Blender, a coast, an alpine slope and wetlands, a generated block and a concrete bunker, with their scatter and decals, the weather's scenarios and the Ækasha mannequin stamping footprints), and the procedural textures' verification scenes (`noiseLibrary`: every noise function baked and tiled next to its live variant, and the shared textures; `proceduralSurfaces`: the ten generators in every packing, baked, live and from a set JSON).

---

## Roadmap

Planned work is specified in [`docs/plans/`](docs/plans/), and the app's own in [`docsApp/plans/`](docsApp/plans/) (empty in the template), where a lower number means a higher priority. The roadmap pages are generated from them, with each epic's dependency graph, the plans in progress and the open issues by area: run `yarn dev` and open `http://localhost:8080/hub/project/aekasha/roadmap/` (the app's at `/hub/project/app/roadmap/`). Highlights:

- Saving the material editor's edits to the material JSON, and editing textures and more material properties there

---

## Versioning and changelog

The engine, toolkit and example app each have their own semantic version and codename in `package.json`. The engine's codenames follow the sun's path, the toolkit's follow the moon's phases, and the app's follow life stages. The project version always matches the engine version. See [`CHANGELOG.md`](CHANGELOG.md) for the release history.

## Documentation

- **Ækasha Hub**: run `yarn dev` and open `http://localhost:8080/hub/` for the getting-started guide, a page per feature, examples, how-to guides and tutorials (Techniques), known issues and the changelog, all searchable (⌘K / Ctrl+K: all of it, or only the Hub, the techniques or the API docs, each loaded on its first search), or build it as a static site with `yarn hub:build`. To add or edit its pages, see [writing Hub pages](hub/pages/project/aekasha/hub-authoring/guide.md) (in the dev server's Hub: Project → Developing Ækasha).
- **API reference**: the Hub's Documentation section (`/hub/documentation/`): a page per public entry (`aekasha`, `aekasha/physics`, …, at `/hub/documentation/aekasha/physics/`) with every name it exports, its signature, JSDoc and source link, searchable and linked from the other Hub pages. `yarn docs` still writes TypeDoc's own HTML to `docs-api/`.
- **Architecture**: the Hub's `/hub/documentation/architecture/`: how the engine fits together (the layers, the kernel and the features, a frame, a scene load, the threads, simulation and presentation, debug code, the build) and where a feature of your own goes.
- **Migration guide**: the Hub's `/hub/documentation/migration/`: what changes for an app in each major version, with its codemods: `migrateToEntries.ts` for engine 5's entry imports, `devTools/migrate/migrateEngine6.ts` for engine 6.
- **Guides**: the Hub's Techniques section ([`hub/pages/techniques/`](hub/pages/techniques/)), starting from [its page](hub/pages/techniques/guide.md), eg. [asset optimization](hub/pages/techniques/asset-optimization/guide.md), [fonts for 3D text](hub/pages/techniques/text-fonts/guide.md), [texture sets](hub/pages/techniques/texture-sets/guide.md), [procedural textures](hub/pages/techniques/procedural-textures/guide.md), the terrain material's techniques (from [single-layer terrain](hub/pages/techniques/terrain-single-layer/guide.md)), terrain blocks ([from Blender](hub/pages/techniques/terrain-blocks-blender/guide.md) and [generated](hub/pages/techniques/terrain-procedural-meshes/guide.md)), their [scatter](hub/pages/techniques/terrain-scatter/guide.md) and [decals](hub/pages/techniques/terrain-decals/guide.md), [decals on any mesh](hub/pages/techniques/decals/guide.md), [modular kits and tile-chunk worlds](hub/pages/techniques/terrain-modular-kits/guide.md), and the animation guides (from [rigging and animating a character in Blender](hub/pages/techniques/animation-blender-rigging/guide.md) to [debugging animation](hub/pages/techniques/animation-debugging/guide.md)).
- **Design docs**: [`docs/plans/`](docs/plans/), and the app's in [`docsApp/plans/`](docsApp/plans/). Files prefixed `_DONE_` describe features that are already implemented. Known issues are in [`docs/issues/`](docs/issues/) (the app's in [`docsApp/issues/`](docsApp/issues/)) and on the Hub's Issues page.
- **Contributor and agent guide**: [`.claude/CLAUDE.md`](.claude/CLAUDE.md), with a map of the `CLAUDE.md` next to each subsystem.

## Built with

[Three.js](https://threejs.org/) (WebGPU + TSL) · [Rapier](https://rapier.rs/) · [Vite](https://vitejs.dev/) · [TypeScript](https://www.typescriptlang.org/) · [Zod](https://zod.dev/) · [glTF Transform](https://gltf-transform.dev/) · [KTX-Software](https://github.com/KhronosGroup/KTX-Software) · [vanilla-colorful](https://github.com/web-padawan/vanilla-colorful)

## License

[Apache License 2.0](LICENSE) © Kai Forsman (JarSeal); see [`NOTICE`](NOTICE).

Some files have terms of their own, each stated next to it:

- **Our own assets dedicated to the public domain (CC0 1.0):** the animation test models `aekashaMannequin`, `roboticArm`, `tentacle`, `treasureChest`, `pistol` and `rifle` (`src/toolkit/models/`) the clip set `ualHumanoid_gapClips` and the locomotion graph `humanoidLocomotion` with its clip sets (`src/toolkit/animations/`), the robotic arm's graph, clip set and rig JSON, and the tentacle's and the horse's graphs and clip sets, as their import JSONs and `CREDITS.md` say.
- **Third-party assets:** the models, clip libraries and texture sets in [`src/toolkit/models/CREDITS.md`](src/toolkit/models/CREDITS.md), [`src/toolkit/animations/CREDITS.md`](src/toolkit/animations/CREDITS.md) and [`src/toolkit/textures/CREDITS.md`](src/toolkit/textures/CREDITS.md) (CC0 1.0).
- **Fonts:** IBM Plex (SIL OFL 1.1), each font's `LICENSE.txt` and `OFL.txt` beside it in `src/toolkit/fonts/<id>/` (and [`src/toolkit/fonts/CREDITS.md`](src/toolkit/fonts/CREDITS.md)), the UI kit's in `src/_engine/ui/fonts/`, the text showcase's Japanese subset in `src/app/scenes/textShowcase/plexSansJpDynamic/`.
- **Third-party code:** Bootstrap Icons (MIT, `src/_engine/ui/core/icons/LICENSE-bootstrap-icons.txt`), Lucide icons in the Hub (ISC, `hub/_assets/icons/LICENSE-lucide.txt`), normalize.css (MIT, its header) and the sky box layers ported from three.js (MIT, their headers).

The Ækasha name and the Æ symbol identify the project; the licence doesn't grant their use for other products (its section 6).
