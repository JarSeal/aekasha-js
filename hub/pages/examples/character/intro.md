::: scene exampleCharacter
A character on a small course of crates, stairs and a ramp, a ledge across a gap to jump to a
moment late, a trampoline pad and a low tunnel to crouch through. W A S D or the arrow keys move
it North, West, South and East, Space jumps, Shift held runs and C crouches. V, or the switch
under the HUD's line, shows the animated Ækasha mannequin in place of the capsule.
:::

The character is a dynamic [character](hub:features/characters): a physics body its controller
pushes around, so slopes, steps and bumps are the physics engine's. A player brain reads the
keys through an action map and tells the controller what the player wants, once per physics
step. The camera is the toolkit's follow rig, set to keep its view direction and to look a little
ahead of where the character is going. The same character can wear a second look, an animated
model on the toolkit's locomotion graph, without its body knowing.
