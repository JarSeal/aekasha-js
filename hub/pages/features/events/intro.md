An event channel carries one kind of event, typed by its name: `animation.notify` a clip's
footstep, `character.stepEvent` a landing, `app.footstepCount` your own. The code that tells it
and the code that hears it import only the channel, never each other, so a footstep can stamp a
footprint, play a sound and count on the HUD while the animation knows nothing of decals, sounds
or HUDs. The engine's features tell theirs, and the toolkit and your app add their own.

Channels cost nothing while nobody listens: an emitter checks one field before it fills or sends
anything, and an app whose code emits nothing doesn't download the channels at all.

::: scene exampleEvents
A mannequin walks, runs and jumps round a loop. Each of its footsteps, an animation notify on the
foot's bone, stamps a footprint and plays a blip, each landing raises a puff of dust, and the app's
own channel carries the footprint count to the HUD. The [events example](hub:examples/events)
walks through its code.
:::
