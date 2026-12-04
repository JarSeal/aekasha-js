/**
 * launch-editor's two internal modules the open route uses (p841 D3): it types only its
 * `launchEditor`, which inherits the dev server's terminal, so a failure's output can't be
 * reported. The package has no `exports` field, so they resolve.
 */
declare module 'launch-editor/guess.js' {
  /** The command a shell would split `specifiedEditor` into, else `LAUNCH_EDITOR`, else an editor
   * among the running processes, else `VISUAL` / `EDITOR`; `[null]` when none. A shell operator
   * (`;`, `|`) is an object entry. */
  const guessEditor: (specifiedEditor?: string) => (string | null | { op: string })[];
  export default guessEditor;
}

declare module 'launch-editor/get-args.js' {
  /** The arguments that open `fileName` at a line and column in `editor` (by its base name:
   * `code -r -g file:line:col`, `idea --line n --column n file`, …) */
  const getArgumentsForFile: (
    editor: string,
    fileName: string,
    lineNumber: number,
    columnNumber?: number
  ) => (string | number)[];
  export default getArgumentsForFile;
}
