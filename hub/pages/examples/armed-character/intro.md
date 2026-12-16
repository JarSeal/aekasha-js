::: scene exampleArmedCharacter
The Ækasha mannequin with a pistol, and three targets round it. W A S D or the arrow keys move it
North, West, South and East, and Shift held runs. F draws the pistol or holsters it, T picks the
next target, the left mouse button or Space fires, R reloads, and G takes a hit from the target's
side. The HUD's last line is the last thing an action did.
:::

The legs and the arms each do their own work: the character walks, strafes and turns on the
toolkit's [humanoid locomotion](hub:features/animation#humanoid-locomotion) graph, while the same
graph's [upper body](hub:features/animation#the-upper-body) holds the gun on its target. No clip was
made for this scene and no graph written. Its code is what a game's would be: which stance, where
the pistol is, where to look, and when to fire.
