## Help page

`createInputHelpPage({ help, getMap?, onRebind? })` is a controls page over the engine's
`getInputHelp`: the controls the input map JSONs declare, a section per group, then one per map
for its actions in no group. A map `getMap` returns shows its live bindings and is rebound
through it; one it doesn't (none given, another scene's) shows its defaults, read-only. The demo
stands in for the engine with the data `getInputHelp` returns and maps of its own.

- **States:** in the page: the Movement and Tricks groups (an icon, a description), the Boat's and
  the Menu's map sections, the Boat read-only; the Boat's map arriving (`refresh`), and another
  help (`setHelp`). A rebind through a map is the keyboard script's.
