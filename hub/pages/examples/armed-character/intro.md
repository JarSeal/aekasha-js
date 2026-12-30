::: scene exampleArmedCharacter
The Ækasha mannequin with a pistol on its hip and a rifle on its back, three targets round it and
an orb circling them. W A S D or the arrow keys move it North, West, South and East, and Shift held
runs. F draws the gun or holsters it, Q picks the pistol or the rifle, T picks the next target,
the left mouse button or Space fires, R reloads, G takes a hit from the target's side, and L turns
the head's look at the orb off and on. A laser runs from the muzzle to
the target. The HUD's last line is the last thing an action did.
:::

The legs and the arms each do their own work: the character walks, strafes and turns on the
toolkit's [humanoid locomotion](hub:features/animation#humanoid-locomotion) graph, while the same
graph's [upper body](hub:features/animation#the-upper-body) holds the gun on its target, its barrel
exactly on it and both hands on the gun, and turns the head to the orb. No clip was made for this
scene and no graph written. Its code is what a game's would be: which stance, where each gun is and
where the hands hold it, where to aim and look, and when to fire.
