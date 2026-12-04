## Command palette

[What it is and its states](hub:features/ui-kit/library#command-palette), on the public page.

::: note For a later plan
p805 Phase 6: `overlays/CommandPalette.ts` (its types in `CommandPaletteTypes.ts`), the scorer in
`data/Filter.ts` (`scoreText`). Phase 7 section 2 moves the Hub's header search onto it (its
`source` MiniSearch's results, `renderRow` the breadcrumb, kind badge and snippet, the page made
inert in `onOpen`), and section 3 binds Ctrl / ⌘ + K in the UI kit example; p806 lists the
debugger's actions in one.
:::

::: note p580 Phase 2
The scopes (`scopes`, `scope`, `onScopeChange`, `getScope` / `setScope`) and `refresh()`, for
the Hub's search split into a Hub and a Documentation scope. The scopes are native radios, so the
focus trap (`getFocusableElements`) now counts a radio group as one tab stop.
:::
