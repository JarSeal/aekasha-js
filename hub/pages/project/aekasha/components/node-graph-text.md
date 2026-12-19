## Node graph

[What it is and its states](hub:features/ui-kit/library#node-graph), on the public page.

::: note For a later plan
p387 Phase 4: `data/nodeGraph/`, a module per part (the view, the items, the layout, the keys, the
pointer, the geometry). The animation editor's machine view (p387 Phase 4 section 2) is its first
user, beside the Transition table it mirrors. The component edits nothing by itself but a node's
move: an edge drawn or an item deleted shows when the owner's `setGraph` says so. Left out until
something needs them: several items selected, a box selection, an edge's end dragged to another
node, a minimap, and edges routed around the nodes (they're straight or bowed lines).
:::
