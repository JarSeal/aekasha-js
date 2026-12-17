## Timeline

`createTimeline({ label, range })` shows a time range with a playhead on it: a ruler in seconds or
frames, a playhead the user drags frame by frame, a loop bar over the part that repeats, and a zoom
about the pointer. It shows a time and reports the user's moves; its owner plays, calling `setTime`
every frame.

- **States:** drawn in the page on panels: a clip of 1.6 s at 30 frames a second with its loop
  range narrowed, and a minute-long range counted in frames with no loop bar. The **Play** switch
  runs the clip over its loop range.
