::: scene exampleIkReach
The toolkit's robot arm, three blocks and a yellow ring on the floor. The pointer, W A S D, the
arrow keys or a stick move the ring within the arm's reach, the lighter band. A click, a tap, Space
or a pad's bottom button picks up the block under the ring, or sets the one held down there. In
debug mode G draws the arm's IK. The HUD's last line says what the arm is doing, or why it won't.
:::

No clip of the arm reaches for anything: its clips are an idle drift and a grab. The arm's
[animation graph](hub:features/animation#the-animation-graph) plays the idle and bends it with
[IK](hub:features/animation#reaching-with-ik) toward two targets, and the scene's code says where
they are each frame. The graph, the arm's limits and its grip are the toolkit's, beside the model,
so a scene of yours gets the same arm by listing it.
