Status: stub — not-implemented
Category: Weather, Rendering, Gameplay
Related: p420_npc-simulation-tiers.md (The gameplay contracts: C7, weather and mood, the time-of-day clock), `src/_engine/features/surface/CLAUDE.md` (the surface conditions state, p307, which this plan drives; the how-to is `hub/pages/techniques/wet-dry-surfaces/guide.md`), `src/_engine/features/skybox/CLAUDE.md` (the sky box's day-night time and its sky clock, which read the world clock from here once it moves), p425_game-events-missions-and-save-games.md (the world state is saved), p990_follow-ups-from-done-plans.md (volumetric clouds and weather; the surface query for wet friction), `src/_engine/features/fog/CLAUDE.md` (the fog, p106, which this plan drives through `updateFog`; the how-to is the Hub's Fog page)

# Weather and Mood — Stub

**This is a stub.** The gameplay contracts (p420) leave weather and mood as a direction (C7). This
plan decides the world state and moves the time-of-day clock into it.

## Goal

One world state (wetness and rain, snow, wind, fog, the time of day, a mood or colour grade), owned
by a weather system and read by the sky box, materials (p307), PostFX and audio, with transitions
between weather presets.

## The direction it starts from (C7)

- **The time-of-day clock leaves the sky box.** Gameplay (NPC schedules, missions, saves) needs it
  without an active sky box, which today resets it on every activation, and it advances by frame
  time (`getElapsedTime()`), not by step. This plan moves it into the world state, advanced by the
  step clock, and the sky box reads it.
- Until then the clock stays the sky box's day-night cycle (`ActiveSkyBox.time`, `setTimeOfDay` /
  `getTimeOfDay` in `features/skybox/SkyDayNight.ts`), and the world state reads it there.

## Grounding (2026-11-04)

- **p307 built the materials' half** (2026-11-18, `src/_engine/features/surface/CLAUDE.md`): the
  `surfaceConditions()` feature on `aekasha/surface`, one global state (`wetness`, `rain`,
  `puddleLevel`, `waterLevel`, `snowCoverage`, `temperature`, `dryingRate`, `wind`, `mode`) that
  wet materials read through stable uniforms (`getSurfaceConditionNodes()`), simulated in
  `SIMULATED` mode (rain wets, the sun and the wind dry, snow melts) or set by the app in `MANUAL`.
  This plan drives it through the public API (`setSurfaceConditions(values, { transitionSec })`,
  `startRain`, `stopRain`), most likely in `MANUAL` mode with its own presets; it doesn't own a
  second copy of wetness. Its `wind` is the one vector open question 4 asks about, and
  `rainOcclusion()` (a depth map from above, same entry) keeps the ground under roofs dry.
- **The sun source:** the drying reads the sun's elevation through `setSurfaceSunSource(fn)`, which
  the template's `appECSPlugins` points at the sky box's `getSunElevation()`. When this plan owns
  the time of day, that one line points at the world clock's sun instead.
- **A third clock:** the surface clock (`getSurfaceTime()`, the rain rings' and the streaks'
  time and the simulation's) advances by `getElapsedTime()`'s change like the sky clock, stands
  still while a scene loads and restarts at every scene. It's visual, so it can stay on frame
  time; anything gameplay reads from the weather (wet friction, p307 T14) can't (open question 5).
- No audio in the engine. Fog is p106's `fog()` feature (`aekasha/fog`: `LINEAR`, `EXP2` and
  `HEIGHT` modes on one stable fog node, `updateFog(partial, { transitionSec })`), which this plan
  drives; its colour can already follow the sky box (p106 D5).
- PostFX passes are TSL files with `params` (`schemas/PostFxSchema.ts`, the `postFx()` feature);
  there is no colour grade or LUT pass. A mood drives a pass's params. three r187 adds a lens dirt
  TSL function (`lensDirt`, #34715, a small addon for the bloom input): rain on the lens as a PostFX
  TSL file a weather state drives.
- The sky box's clouds are a layer of the composite (`clouds`, needing the atmosphere;
  `features/skybox/layers/Clouds.ts`), with `coverage`, `speed` and `windDirection` in its
  definition: the cover and wind a weather state would drive. They drift on the sky clock
  (`skyClockSec`, `SkyDayNight.ts`: frame time, stopped in editor views and loads, restarted at a
  scene's exit), a second clock beside the day-night time; this plan says whether both follow the
  world clock.
- Two clocks to reconcile: the day-night time advances in `skyBoxSystem` by `getElapsedTime()`'s
  change per `dayNight.timeSource`, and stands still while a scene loads; the world clock this
  plan adds advances by the step clock (`getPhysicsSubStepIndex()`).
- p990's deferred sky ideas list volumetric clouds, a weather driver and day-night events
  (`onSunrise` / `onSunset`); the last would be game events (p425) fired from the clock.

## Open questions

1. **Clock ownership in practice:** what `dayNight.timeSource` (`APP` / `MAIN` / `MANUAL`) becomes,
   how the sky box's debug tab (its day-night transport) drives the world clock, and a world
   without physics (no step clock: frame time then?).
2. **Presets and transitions:** weather presets as data (`*.weather.json`), blended over time; a
   transition's curves per value.
3. **Fog:** answered by p106 (height and distance fog as one node every material shares, its
   interactions with impostors and PostFX in `features/fog/CLAUDE.md`'s "What it fogs"). What's
   left here: which weather values set which fog parameters, and the transitions' curves.
4. **Wind:** one vector for foliage sway in the materials (nothing sways today: static instance cells and instance sets are static by design, `src/_engine/features/instancing/CLAUDE.md`), clouds, particles and maybe physics (forces on light
   bodies), and its gusts. The animation's springs are a consumer too (p405): `SPRING_CHAIN`'s `wind` is a constant or a Fact today, which the app writes, and should read the world's wind through a kernel seam once there is one, unchanged without it (p405's Phase 3 Decided, "Wind and the weather", and the "Weather system" prompt's note in `docs/templates/todo-plan-prompts.txt`).
5. **Determinism:** weather that changes gameplay (wet friction, p307 T14: physics friction by the ground's wetness, read through a surface query that doesn't exist yet, p990's Terrain) changes by the step clock
   and the seeded RNG; purely visual weather can run at frame time.
6. **Regional weather:** one global state, or zones (spatial domains) blended around the camera.
