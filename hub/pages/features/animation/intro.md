A rigged glTF model spawns as an animated instance: its skinned meshes, a skeleton and the clips
of its file, or of a clip library it shares a skeleton with. The engine plays them with its own
evaluator, not three.js' `AnimationMixer`: several clips at once with weights, crossfades, loops,
ping-pong, reverse, speed and seeking, clip events and timed notifies, and nothing allocated
from one frame to the next. A model animated without a skeleton (a chest's lid, a lever) plays
the same way, and its colliders can follow the clip as kinematic bodies a character rides.

Your code can play the clips one by one, or hand an instance to an **animation graph**, which
picks and blends them itself from what the game knows (a speed, a landing, a stance): body
layers, state machines, blend spaces, feet kept in step and switches that react at once,
written as JSON or in code. Its [IK](#reaching-with-ik) bends the pose to reach for what the game
points at: a limb by an exact two-bone solve, a chain of any length by FABRIK or CCD within the
rig's joint limits, a head and its eyes that [look at](#pose-modifiers) something, and a gun whose
barrel [lands on its aim](#the-barrel-on-the-point). Its [springs](#secondary-motion) swing what
follows the motion (a tail, a tentacle, an ear, a lantern in a hand) with no physics bodies, and a
run [leans into its curves](#leaning-into-turns).

A crowd costs less with the opt-in [animation LOD](#animation-lod): distant characters are posed
every 2nd or 4th frame and stop posing their fingers and faces, off-screen ones only advance, and
a model can bring a [distant mesh level](#a-distant-mesh-level) with fewer triangles and draws.

The debugger's [animation editor](#the-animation-editor) plays any clip on any model it fits, on a
timeline with its skeleton, root motion and footsteps, runs a graph by hand, and makes and edits
the data: a rig's roles and sockets, a clip set's slots and times, and a graph's layers,
AnimStates, Bone masks and Transition tables, as tables or as a state machine, live as you type.

This page is the reference. The [Animation guides](hub:techniques#animation) in Techniques are
the workflow: a character rigged and animated in Blender, its clips imported, a locomotion graph
built a step at a time, a weapon stance over it, and what to do when it looks wrong.

::: scene animationShowcase
Every test model in a row of its own, each copy playing one clip, and a row showing the clip
player: a crossfade cycle, ping-pong, reverse, half and double speed, a 50/50 blend, a chain of
one-shot clips and notifies. In front, the animation graph's row: mannequins on one walk and run
graph, given the same speed, switching by crossfade, inertialization and a frozen pose, one out
of step, one swapping its clips, and a character running its own circle on the graph; in front
of it, two humans on the toolkit's locomotion graph running every direction, jumping, dropping,
sliding and crouching while their upper bodies draw, aim and fire a pistol, carry a crate and take
hits. Nearer still: every stance over every gait side by side, every head following an orb, six
characters dropped from 1, 3 and 5.5 m landing together, tentacles and horses swinging on their
springs, and a crowd of sixty on the animation LOD, each tinted by how often it's posed. The image is the overview, from over the landings. Keys 1-9 and - move the camera
to a row (1 the locomotion row, 2 the graph's), u, l, s and c to the stances, the landings, the
creatures and the crowd, 0 back to the overview.
:::
