## Combobox field

`createComboboxField({ label, options, … })` is a text input that filters a list of options as you
type, on a binding like the other fields: the editable combobox for a long list (ids, paths, asset
names) where a drop-down would be a scroll. Each word of the query is matched in an option's
label, its value or its `keywords`, whole or as its letters in order (`mcam` finds "Main camera"),
the best first within each `group`. An option can have a `description` line and a `preview`, a
picture drawn in a 32 px slot, asked for when the option first shows and kept. `allowCustom` keeps
a typed value no option has, marked "not found"; `multiple: true` makes the value a list, each
pick a row above the input that moves up, down or goes.

- **Keys:** typing filters and opens the list, the first match active (with `allowCustom` none,
  until the arrows move); Down and Up open it on the value and move through it, wrapping; Enter
  picks, and in a single field so does Tab; Escape closes the list, then puts the value's text back.
  Enter on a typed text writes the option whose label or value it is, or with `allowCustom` the
  text itself. A multiple field adds on Enter and keeps the list open for the next pick; its rows'
  Move up, Move down and Remove buttons are in the Tab order. The button after the input opens the
  list with a pointer.
- **States:** drawn in the page, in a kit root of its own, bound to one object: texture ids in
  three groups with previews, a custom id the list doesn't know, a multiple field's layers, an
  error and a disabled field. The status line says what each write was.

The input is `role="combobox"`, its open list named by the label, its active option followed by
`aria-activedescendant` (the focus stays in the input), and the list's status line says how many
options match. A multiple field's adds, moves and removes are announced.
