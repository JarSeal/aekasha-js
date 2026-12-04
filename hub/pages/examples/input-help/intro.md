::: scene exampleInputHelp
A yard with a walker. W A S D, the arrow keys or the left stick move it, Shift (the left
shoulder) held runs, Space (SOUTH) hops and E (WEST) spins. C or START opens the controls: every
action is on the page, in sections, and each binding can be rebound there. The rebinds are kept
for your next visit, and the prompts at the top follow them. R puts the walker back at the start,
a key the page doesn't list.
:::

The walker's and the menu's controls are [input map JSONs](hub:features/input#action-maps), not
code: the scene's load creates them, and the same data is the help page's. The page is the UI
kit's [`createInputHelpPage`](api:createInputHelpPage) over
[`getInputHelp`](api:getInputHelp), and a rebind is saved as its map's differences from its JSON
([saved rebinds](hub:features/input#saved-rebinds)), so a binding the game changes later reaches a
player who never rebound it.

![The example's controls dialog over the yard: the Movement section (Move on W A S D and the left stick, Run, Jump), Tricks (Spin), the Menu map's Controls on C or START, each with a keyboard and a gamepad slot, and Reset to defaults; the prompts along the bottom](input-help.png)
