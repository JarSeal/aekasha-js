## Node graph

`createNodeGraph({ label, nodes, edges })` draws boxes joined by arrows: a state machine, a flow, a
dependency graph. The nodes without a position are laid out in columns from the graph's roots; a
pan, a zoom and a fit move the view. It shows a graph and reports what the user does: a selection,
an open, a node moved, an edge drawn, a delete. Its owner changes the graph with `setGraph`.

- **States:** drawn in the page: a character's movement states laid out from `idle`, the "any"
  node in its own column, `idle` current and `walk` beside it with their weights, the edge between
  them being taken, a muted edge and a disabled node, and a loop on `run`. **Select an edge** and
  **Show a problem** open their states. In the second box a small graph to edit, with the last
  edit under it and an **Undo**: drag a node, drag from a node's port to another, or select and
  press Delete.
- **What the page can't show:** running is the **Run** switch, off at the start: the current
  node goes round the loop, each edge lighting up as it's taken and the weights crossfading.
