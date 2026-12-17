## Timeline

`createTimeline({ label, range })` shows a time range with a playhead on it: a ruler in seconds or
frames, a playhead the user drags frame by frame, a loop bar over the part that repeats, lanes of
points and spans, and a zoom about the pointer. It shows a time and reports what the user does; its
owner plays, calling `setTime` every frame.

- **States:** drawn in the page on panels: a clip of 1.6 s at 30 frames a second with its loop range
  narrowed and four lanes to read (the left foot's span runs across the clip's end, drawn as its two
  parts; **Zoom to the loop range** and **Show all of it** move the view), and a minute counted in
  frames without a loop bar, its lanes scrolling under the ruler, the last one with a colour and a
  mark of its own. In the second box, the clip's lanes `editable`, with the last edit's report under
  them and an **Undo** that takes a gesture back.
- **What the page can't show:** playing is the **Play** switch, off at the start: an item lights up
  as the playhead passes it, and zoomed in the view turns a page with the playhead.
