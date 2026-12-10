A rigged glTF model spawns as an animated instance: its skinned meshes, a skeleton and the clips
of its file, or of a clip library it shares a skeleton with. The engine plays them with its own
evaluator, not three.js' `AnimationMixer`: several clips at once with weights, crossfades, loops,
ping-pong, reverse, speed and seeking, clip events and timed notifies, and nothing allocated
from one frame to the next. A model animated without a skeleton (a chest's lid, a lever) plays
the same way, and its colliders can follow the clip as kinematic bodies a character rides.

::: scene animationShowcase
Every test model in a row of its own, each copy playing one clip, and a row showing the clip
player: a crossfade cycle, ping-pong, reverse, half and double speed, a 50/50 blend, a chain of
one-shot clips and notifies. Keys 1-8 move the camera to a row, 0 back to the overview.
:::
