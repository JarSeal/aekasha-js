::: scene exampleEvents
A mannequin walks, runs and jumps round a loop on a sand ground, the same 16-second script every
time. Each footstep stamps a footprint under the foot, each landing raises a puff of dust, and the
HUD counts both. **Sound on**, above the HUD's line, plays a blip per footstep: the run's are
quieter, its clip being only part of the pose.
:::

Three listeners hear the character, each with no import of the code that tells it: the
footprints and the sound listen to the animation's footstep notifies on `animation.notify`, the
dust to the character's landings on `character.stepEvent`. The footprints then tell a channel of
the app's own, `app.footstepCount`, which the HUD hears. See [Events](hub:features/events) for
how channels work.

::: note The sound feature's example too
The footstep blip is a stand-in: a few lines of WebAudio in the example's own code, behind a
button. When Ækasha's sound feature lands, it replaces them with a sound asset played at the
foot, and this scene becomes its example. Every part it replaces is marked `// SOUND SYSTEM:` in
the code; the events and their listeners stay as they are.
:::
