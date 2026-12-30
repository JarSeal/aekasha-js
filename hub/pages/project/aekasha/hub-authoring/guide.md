The Ækasha Hub is the engine's instructions, examples and documentation as a static site. The dev server serves it at `/hub/` next to the app, and `yarn hub:build` builds it into `dist-hub/` for any static host. A page is a folder with an HTML layout and Markdown for its text. The generator puts each page into a shared shell (nav, breadcrumbs, table of contents, footer), checks its links, and refreshes open tabs when you save.

## How it works

```text
hub/pages/examples/physics/index.html ──┐  (layout, title, menu metadata, slots)
hub/pages/examples/physics/intro.md ────┤  (fills <div id="intro">)
hub/_layout/shell.html ─────────────────┤  (nav, breadcrumbs, TOC, footer)
hub/_assets/ (SCSS, TS, icons, fonts) ──┘
                                        │   yarn dev (/hub/)  ·  yarn hub:build
                                        ▼
            .cache/hub/dev/ or dist-hub/
              examples/physics/index.html
              _assets/hub.css?v=…, hub.js?v=…, hub-search-<scope>.js?v=…
```

- **Sources** are in `hub/` at the repo root, outside Vite's root. The app's dev server never serves them raw, and nothing can import them into the app's bundle.
- **The generator** is `devTools/hub/`. `yarn hub:build` and the dev plugin (`devTools/hubPlugin.ts`) both run it.
- **Every link it writes is relative** (`../../features/`), so the same build works at a domain root and under `/hub/`.

## Run it

| Command                                                | What it does                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `yarn dev`, then open `/hub/`                          | Builds the Hub on the first `/hub` request, then rebuilds it on every save (see [Refreshing in dev](#refreshing-in-dev)).                                                                                                                                                                                                                                                                                         |
| `yarn hub:build [--out <dir>] [--no-api] [--no-embed]` | Builds the public site into `dist-hub/`. An error prints its file and line, writes nothing and exits 1. `yarn build` runs it last. `--no-api` leaves out the API docs, for fast content work: TypeDoc doesn't run, the Documentation page says they aren't built, and neither `api:` links nor `hub:` links to API pages are checked (one warning). `--no-embed` leaves out the live embeds (their posters stay). |
| `yarn hub:preview [--base /hub/]`                      | Serves `dist-hub/` on port 8090 the way a static host does: directory URLs, and `404.html` for a missing path. `--base /hub/` serves it under a path, as the app's site does with `AEK_HUB_IN_DIST`.                                                                                                                                                                                                              |
| `AEK_HUB=false`                                        | Turns off the dev server's `/hub/`, and `yarn build` skips the Hub build.                                                                                                                                                                                                                                                                                                                                         |
| `AEK_HUB_IN_DIST=true yarn build`                      | Also copies the Hub into `dist/hub/`, so the app's site serves it at `/hub/`. It's off by default, so the Hub isn't in production unless you ask for it.                                                                                                                                                                                                                                                          |

## Add a page

A page is a folder under `hub/pages/` with an `index.html`. Its URL is its folder's path:

```text
hub/pages/index.html                       → /hub/
hub/pages/examples/index.html              → /hub/examples/
hub/pages/examples/physics/index.html      → /hub/examples/physics/
```

Every page needs its parent page: `examples/physics/` needs `examples/index.html`. Folders starting with `_` or `.` are skipped.

```html
<!-- hub/pages/examples/physics/index.html -->
<!doctype html>
<html lang="en">
  <head>
    <title>Example: Physics</title>
    <meta name="aek:menu" content="Physics" />
    <meta name="aek:order" content="20" />
    <meta name="aek:tags" content="physics, rapier, rigid bodies, colliders" />
    <meta
      name="aek:description"
      content="A static ground plane with primitive shapes dropping onto it, simulated by Rapier."
    />
  </head>
  <body>
    <h1>Example: Physics</h1>
    <div id="intro"></div>
  </body>
</html>
```

The `<head>` is for metadata only. Nothing else in it reaches the built page, because the shell has its own `<head>`.

| Head tag          | Meaning                                                                                                                                                                      |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `<title>`         | Required. The page's title, in the browser tab (`Example: Physics · Ækasha Hub`) and the breadcrumbs.                                                                        |
| `aek:menu`        | The label in the nav and the breadcrumbs. Defaults to the title.                                                                                                             |
| `aek:order`       | The position among its siblings in the nav. Lower comes first, and ties are sorted by label. Defaults to 0.                                                                  |
| `aek:tags`        | Comma-separated search terms.                                                                                                                                                |
| `aek:description` | One sentence. It becomes `<meta name="description">`, and it's used for search and cards.                                                                                    |
| `aek:icon`        | An icon name from `hub/_assets/icons/` (without `.svg`). Only top-level sections show it in the nav.                                                                         |
| `aek:featured`    | `true` to feature the page on the homepage: `::: cards <path> featured` shows only those ([Cards](#cards)).                                                                  |
| `aek:image`       | The page's picture on its card ([Cards](#cards)): `scene:<sceneId>` for a scene's Hub image, or an image path from the repo root.                                            |
| `aek:group`       | The group a `::: cards <path> group=<name>` shows the page in: the Features page's `Core`, `World`, `Performance` and `Tools`, the Techniques page's `Assets` and `Terrain`. |
| `aek:covers`      | A feature page's CLAUDE.md sections, comma-separated, by heading without its parenthetical (`Debug system`).                                                                 |
| `aek:dev`         | `true`: the page and every page under it are in the dev server's Hub only ([Dev pages](#dev-pages)).                                                                         |

The nav is built from these tags alone, so there's no separate menu list to keep in sync. A misspelt `aek:` name gives a warning.

The `<body>` is the page's own markup, and it goes into the shell's main column. Write the page's `<h1>` there, then the slots for its text.

## Slots and Markdown

Every **empty element with an `id`** in the body is a slot. The generator fills it with the `.md` file of the same name in the page's folder:

```html
<h1>Quick start</h1>
<!-- Filled by intro.md -->
<div id="intro"></div>
<!-- Filled by setup.md -->
<section id="setup"></section>
```

- The element stays as you wrote it, with its tag, classes and attributes, so a slot can be styled or placed in a layout (the homepage's hero is a slot inside a grid).
- **An `.md` without a slot fails the build**, and so does an `.md` in a folder without an `index.html`. Rename one or the other.
- **A slot without an `.md` is a warning**, and the slot stays empty.
- Start an `.md` with `##`. The page's `<h1>` is in its markup.

Markdown is [markdown-it](https://github.com/markdown-it/markdown-it) (CommonMark plus tables and strikethrough), with raw HTML allowed and bare URLs turned into links when they start with their scheme (`https://…`): a bare domain stays text, so a file name such as `CLAUDE.md` never links a site. Tables scroll on their own on narrow screens.

### Headings and the table of contents

Every heading gets an id from its text (`### Install and run` → `#install-and-run`) and a `#` link that shows on hover. An id is never one that the page's markup already uses: on a page with a `setup` slot, a "Setup" heading gets `setup-2`, and `#setup` still reaches the slot.

The "On this page" table of contents lists the `##` and `###` headings of every slot, in page order. It's shown when there are at least 3 of them, from 1200 px wide, and never on the homepage.

## Links

Link to another Hub page with `hub:` and its path from `hub/pages/`:

```md
Drop some shapes in the [physics example](hub:examples/physics).
See the [requirements](hub:examples#requirements).
Back to the [Hub](hub:).
```

- The generator turns each one into a relative URL and **checks it**. A missing page, or a `#hash` that isn't an id on that page, fails the build with the file and line. Renaming a heading that something links to shows up straight away.
- A trailing slash is optional: `hub:examples/physics` and `hub:examples/physics/` are the same.
- `hub:` works in a page's markup too: `<a href="hub:features">` and `src="hub:…"`.
- A plain `#hash` link to the same page isn't checked. Use `hub:<this page>#hash` when you want it checked.
- Write external links as full URLs. Never write a root-relative `/hub/…` link: it breaks the site on a domain root.

### API links

Link to a public name's entry in the Documentation section with `api:` and its name (the pages hold what the entries export: `documentation/aekasha/physics/`, and `aekasha`'s names by source folder):

```md
Start a scene with [`loadScene`](api:loadScene).
Systems run in stages: see [`addSystem`](api:ECSWorld.addSystem).
Bodies are made through [the facade](api:PhysicsBodies.createRigidBody).
```

- **A bare name is a public name:** `api:loadScene`. A class's or an interface's member needs its owner: `api:ECSWorld.addSystem`.
- **A name two declarations share needs its module:** `api:PhysicsBodies.createRigidBody`, or more of the path when the file name isn't enough (`api:physics/PhysicsBodies.createRigidBody`, `api:toolkit/…`). Re-exports don't count: they point at the original.
- **An internal export has no page.** `api:` to a name no entry exports fails the build, saying it's internal: link the public API, or put the name on its entry.
- **Every `api:` link is checked as it's rendered.** An unknown name fails the build and suggests close ones (`Unknown api:createPhysicEntity (did you mean api:createPhysicsEntity?)`), and an ambiguous one lists each candidate as a link you can copy.
- `api:` works in a page's markup too: `<a href="api:loadScene">`.
- In the engine's and the toolkit's JSDoc, `{@link loadScene}` links the same way. TypeDoc resolves it from the file's imports. In a public name's comment, one to an internal export or to nothing is shown as code, with a warning at its file and line: write an internal name in backticks. A link to three's own classes is shown as code, without a warning.

### Repo links

Link to a file in the repo (a CLAUDE.md, a plan, a source file) with `repo:` and its path from the repo root:

```md
Read [the asset pipeline's notes](repo:devTools/assetPipeline/CLAUDE.md).
The renderer is created in [src/index.ts](repo:src/index.ts#L10).
```

- **The file and its `#hash` are checked.** A Markdown file's `#heading` is GitHub's anchor for it (lower case, punctuation dropped, spaces to `-`). Any file takes `#L<line>`.
- In `yarn hub:build`, it links GitHub at the build's commit. In dev, it opens the file in your editor at the heading or line, as the API pages' source links do.
- Link to Hub pages with `hub:`, never `repo:`: only `hub:` stays inside the Hub.

### CLAUDE.md sections

A feature page (or a [Project page](#the-project-section)) names the CLAUDE.md sections it covers in its head, and `::: claude-md` links them. The sections are the root file's (`.claude/CLAUDE.md`) `###` headings under `## Architecture`, and the `##` headings of every nested `CLAUDE.md` (a subsystem's notes next to its code, `src/_engine/features/skybox/CLAUDE.md`). A name can be in both: the root keeps a section's rules that apply everywhere, its nested file the detail.

```html
<meta name="aek:covers" content="Physics" />
```

```md
::: claude-md
:::
```

- In dev, it renders a line with a link to each section, opening the editor at its heading (a nested file's link names the file). In `yarn hub:build`, it renders nothing: CLAUDE.md is the contributors' notes, not the public's.
- The directive takes no content.

The build checks the coverage both ways (when it runs in the repo, where CLAUDE.md is):

- A name in `aek:covers` that CLAUDE.md doesn't have fails the build, so a renamed section fails it until `aek:covers` follows.
- A section that no page covers is a warning at its line in its CLAUDE.md. Every section has a page today: the ones that aren't features (the plans, the verify commands, the Hub itself) are covered by `project/aekasha/`, a dev page (the check counts dev pages in both builds), so `hub.config.ts`'s `coverageIgnore` is empty. A new subsystem section goes into a feature page's `aek:covers`, a section about how the repo is worked on into a Project page's, and one that's neither into `coverageIgnore`.
- Only those sections count. The root file's other `##` sections (Coding standards, Versioning, Workflow) can't be named: a page that explains one says which file it comes from instead.

## Local-only content

```md
::: dev-only

## Check your changes

`yarn test` runs the unit tests.
:::
```

- What's inside shows only in the dev server's Hub (`yarn dev`, `/hub/`), in a dashed box marked "Local only". `yarn hub:build` skips its lines before parsing them, so nothing of it is in the built Hub: no text, heading, "On this page" entry, search result or image.
- Use it for what only people working on the repo need: its test and verify commands, the test bridge.
- The text after the name is the box's title (inline Markdown, default "Working on the repo").
- `yarn hub:build` doesn't check the links inside it. The dev server does, and shows their errors on the page.
- Another directive gets the same behaviour with `devOnly: true` in its `HubDirective`.

## Dev pages

```html
<head>
  <title>Project</title>
  <meta name="aek:dev" content="true" />
  <meta name="aek:icon" content="compass" />
</head>
```

- A page with `aek:dev` and every page under it are dev pages: the dev server's Hub shows them,
  with "Local only" at the end of their breadcrumbs, and `yarn hub:build` leaves them out (no
  page, nav item, card or search result). Use them for whole pages only people working on the
  repo need: the Project section (`hub/pages/project/`) is one. For a part of a public page, use
  [`::: dev-only`](#local-only-content).
- A page under a dev page can't be public: it would lose its parent in the built Hub.
- A top-level dev page isn't in the nav: it's a filled button between the nav and the search, with
  its `aek:icon`.
- A public page links a dev page only inside `::: dev-only`; anywhere else the link is an error, in
  the dev server too, so it shows before `yarn hub:build`. So is a `::: cards` of a dev page's
  children on a public page. A dev page links anything.
- The CLAUDE.md coverage check counts a dev page's `aek:covers` in both builds.

### The Project section

The **Project** button opens `hub/pages/project/`: the pages for working on Ækasha and on the app, which the public Hub doesn't build.

| Page                             | What it holds                                                                                                                                                    |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `project/`                       | The philosophy: the brand and the core principles, how Ækasha is developed, what the section holds.                                                              |
| `project/aekasha/`               | Developing Ækasha: the code conventions that are only the repo's (the hooks, the ratchets, the baselines) and the plan and issue workflow.                       |
| `project/aekasha/design/`        | Ækasha's design document: written rules with their do / don't pairs, and token tables generated from the UI kit ([Design document](#design-document)).           |
| `project/aekasha/components/`    | The component library's dev page: the public one's demos, the files that use each piece and the notes for later plans ([Component library](#component-library)). |
| `project/aekasha/roadmap/`       | Ækasha's roadmap: generated from the plans' header lines and the open issues.                                                                                    |
| `project/aekasha/hub-authoring/` | This page.                                                                                                                                                       |
| `project/aekasha/code-blocks/`   | Every code block feature rendered ([Code blocks](#code-blocks)).                                                                                                 |
| `project/app/`                   | The app's conventions: what goes in `src/app/`, the scene folder rule, its version.                                                                              |
| `project/app/design/`            | The app's design document: Ækasha's headings, each with a "To decide" note. A fork replaces the notes with its own decisions, in place.                          |
| `project/app/roadmap/`           | The app's roadmap, from `docsApp/plans/` and `docsApp/issues/`.                                                                                                  |

- **The prose is rewritten, not copied.** It comes from the root `CLAUDE.md`, `docs/plans/CLAUDE.md` and the coding standards page, which stay the source. Each page says which file it explains, and `aek:covers` ties the sections it can, so a change to one of those files is a reason to read its page.
- In dev, the homepage hero lists the section's main pages under "Project", the app's design document first.

## Callouts

```md
::: tip The debug suite
Open `http://localhost:8080/?isDebug=true`, then press `h` to open the drawer.
:::
```

- The kinds are `tip`, `note`, `warning` and `danger`, and `do` and `dont` for a rule's example pair (the design document's). The text after the kind is the title, written as inline Markdown. Without it, the title is the kind ("Tip").
- The content is ordinary Markdown: lists, code blocks and links all work.
- A callout without its closing `:::` fails the build, and so does an unknown name.
- To put a directive inside another, give the outer one a longer marker:

```md
:::: note
Some text.

::: warning
Nested.
:::
::::
```

The other directives are `code-group` ([Code groups](#code-groups)), `scene` ([Scene panels](#scene-panels)), `cards` ([Cards](#cards)), `claude-md` ([CLAUDE.md sections](#claude-md-sections)), `demo` ([Component library](#component-library)), `embed` (a live embed profile: `devTools/hub/CLAUDE.md`) and `dev-only` ([Local-only content](#local-only-content)). A new one is a `HubDirective` (`{ open, close }`) exported by its module and added to `HUB_DIRECTIVES` in `devTools/hub/build.ts`, without touching the parser.

## Code blocks

Code is highlighted by [shiki](https://shiki.style/) when the Hub is built (`devTools/hub/code.ts`), so a page carries highlighted HTML and no highlighter. The two themes (`devTools/hub/codeThemes.ts`) follow the Hub's dark and light theme. The Hub's own [Code blocks page](hub:project/aekasha/code-blocks) (`/hub/project/aekasha/code-blocks/`, a dev page: the dev server's Hub only) shows every feature rendered, and its "All together" block uses them all at once.

Write a fence with a language, and put options after the language (the fence's _meta_):

````md
```ts title="src/app/scenes/myScene/myScene.ts" {3,5-7}
// The code
```
````

| Meta                               | What it does                                                                               |
| ---------------------------------- | ------------------------------------------------------------------------------------------ |
| `title="…"`                        | A header with the file name. The header also has the language badge and the copy button.   |
| `{3,5-7}`                          | Highlights those lines, counted from the block's first line (whatever `startLine` is).     |
| `showLineNumbers`, `noLineNumbers` | Line numbers are on from 4 lines. These override it.                                       |
| `startLine=40`                     | Numbers the lines from 40, for an excerpt.                                                 |
| `wrap`                             | Wraps long lines. Without it, they scroll sideways.                                        |
| `collapse`                         | Shows the first 15 lines and a "Show all N lines" button. It's on by itself from 31 lines. |

An unknown meta word is a warning.

- **Languages:** `ts`, `tsx`, `js`, `json`, `jsonc`, `bash` (and `sh`, `shell`), `scss`, `css`, `html`, `wgsl`, `glsl`, `diff`, `yaml`, `python` (and `py`) and `md`. A fence without a language, or with `text`, `txt` or `plain`, is plain. An unknown language is plain too, with a warning.
- **Inline code** with a language after it is highlighted: `` `createMeshEntity(props)`{ts} ``. Plain inline code stays as it is.
- **Copy** copies the code as a reader would type it. The line numbers, the notation comments and the `--` lines aren't in it.
- **Without JS**, every line shows, and the copy buttons and the code group tabs are hidden.

### Notation comments

A comment at the end of a line marks that line. On a line of its own, it marks the next one. `focus:4` (and `highlight:4`, …) marks that many lines. The comments are removed from the page and from what copy copies.

| Comment                                  | Marks the line as                                                          |
| ---------------------------------------- | -------------------------------------------------------------------------- |
| `// [!code highlight]`                   | highlighted                                                                |
| `// [!code ++]`, `// [!code --]`         | added or removed, with a + or − gutter. Copy leaves the removed lines out. |
| `// [!code focus]`                       | focused: the other lines are dimmed until the reader points at the block   |
| `// [!code error]`, `// [!code warning]` | an error or a warning                                                      |

Use the language's own comment: `/* [!code ++] */` in CSS, `# [!code ++]` in bash and YAML.

### Code groups

Fences inside `::: code-group` become tabs, labelled by their titles (else their languages). Use them for things a reader picks one of, or for the scene JSON next to its TS:

````md
::: code-group

```bash title="yarn"
yarn dev
```

```bash title="yarn (HTTPS)"
yarn dev:https
```

:::
````

A group holds only code blocks, two or more. Anything else in it is a warning.

## Snippet includes

Show the real code instead of a copy of it. `<<<` on a line of its own includes a file, or part of it, as a code block (`devTools/hub/snippets.ts`). The page can't drift from the code, and a renamed region fails the build instead of going stale.

| Include                                | What it shows                           |
| -------------------------------------- | --------------------------------------- |
| `<<< path/from/repo/root.ts`           | The whole file                          |
| `<<< path/from/repo/root.ts#name`      | The region `name`, numbered from 1      |
| `<<< path/from/repo/root.json#L10-L24` | Lines 10 to 24, numbered as in the file |

- **The path is from the repo root** and must stay inside it, symlinks included. Only text files can be included. The extension picks the language (`.ts`, `.json`, `.scss`, `.wgsl`, `.vert` / `.frag`, `.md`, …: the table in `snippets.ts`).
- **The title is the path.** After the path, the fence meta works as on a fence and can replace the title: `<<< src/app/scenes/space/space.ts#asteroids {3-5} title="space.ts" wrap`.
- **An include is an ordinary code block**, so it works inside `::: code-group` and takes notation comments from the source.
- **The code is dedented**, and blank lines around it are dropped.

### Regions

Mark a region in the source with `#region` and `#endregion` in a comment:

```ts
// #region dynamic-box (shown in the Hub: hub/pages/project/aekasha/code-blocks/)
const createDynamicBox = async (id: string, position: PhysVector, color: number) => {
  // …
};
// #endregion dynamic-box
```

- **Use the language's own comment:** `/* #region name */` in CSS, `<!-- #region name -->` in HTML and Markdown, `# #region name` in bash and YAML.
- **The first word after `#region` is the name.** Text after it is a note. Use the note to say which page shows the region, so whoever edits the code knows a page depends on it.
- **The marker lines are left out of the page**, and so are the markers of regions nested inside it. A bare `#endregion` closes the innermost region.
- **JSON has no comments,** so a `.json` file is included whole or by lines. A `.jsonc` file can have regions.
- **A region name must be unique in its file.** A duplicate, an unclosed region and an empty one are errors.

::: warning A region is part of a page
Renaming or removing a region that a page includes fails `yarn hub:build`, and so does moving the file. The error names the page and line. Fix the include in the same change.
:::

## Search

The search box (⌘K, Ctrl+K or `/`) searches every page except the homepage. `yarn hub:build` builds the index (`devTools/hub/search.ts`) from each page's rendered body: its markup, its Markdown and the generated sections. The browser loads the search code and a scope's files only when someone first searches it: a page itself loads neither.

- **A heading with an id is a search result.** Each section from a heading to the next is one result, with the headings above it as the breadcrumb. The text before a page's first heading is the page's own result, along with its `<title>`, `aek:tags` and `aek:description`. Headings make a long page easier to search as well as to read.
- **The title, headings and tags weigh the most.** Put the words a reader would search for in `aek:tags`, especially those the page doesn't spell out (`rapier` on the physics page).
- **Code blocks add their identifiers, not their keywords.** Identifiers are split at camelCase too, so `mesh` finds `createMeshEntity`.
- **The API is searched by name.** Every entry, public name and class or interface member is a result of its own, weighted like a title and split at camelCase, with its kind and its summary's first sentence (clipped to 120 characters). Only the name is searched: the summary is shown, not indexed, which keeps the index small.
- **Content with the class `hubSearchSkip` is left out**, headings included: the cards, the API lists (indexed their own way) and the changelog, which the browser's own find searches on its page.
- **The search is split into scopes** (`hub.config.ts`' `searchScopes`: Features, Hub (Examples, Versions & Issues and Project), Techniques and Documentation), a page's scope its top-level section's. Each scope is two files, its index and its sections' text (for the snippets), loaded the first time a tab that searches it opens: All every scope, a scope's tab its own. A top-level section in no scope, or in two, fails the build at its page.
- **`yarn hub:build` prints each file's size**, and warns over 400 KiB gzipped for an index or a text file: split a scope when one grows past it.

No Hub file needs to change for a new page to be found: it's indexed on the next build. A new top-level section goes into a scope first.

## Images

### In Markdown

Put the image in the page's folder (a subfolder is fine) and refer to it with a relative path:

```md
![The crates at rest](./images/crates.png)
```

- It's copied to `_assets/images/pages/<page path>/…`. PNG and JPEG are converted to WebP by sharp, and other formats are copied as they are.
- It gets `?v=<content hash>`, `loading="lazy"` and `decoding="async"`.
- **It must be inside the page's folder.** A path out of it (`../other/x.png`), or a missing file, fails the build.
- Only Markdown images are processed. A raw `<img src="./x.png">` is left as it is and won't load.

### In a page's markup

For images shared between pages, put them in `hub/_assets/images/` and use the `{{asset:…}}` helper:

```html
<img
  class="hubHeroImage"
  src="{{asset:images/hero-placeholder.webp}}"
  alt=""
  width="585"
  height="360"
/>
```

For a scene's render, see [Scene images in a page's markup](#scene-images-in-a-page-s-markup).

## Scenes and examples

A page can show the app's scenes: a render of the scene, saved from the engine, and in dev the buttons that open it. The example scenes in `src/app/examples/` and their pages under `hub/pages/examples/` are built this way.

### Scene panels

```md
::: scene examplePhysics
A static ground with a box, a sphere, a capsule and a cylinder dropping onto it.
:::
```

- The panel shows the scene's Hub image, then the directive's content (ordinary Markdown).
- In dev, it ends with **Open in debug** and **Open in prod test** buttons. They open `/?isDebug=true&startScene=<sceneId>` and `/?isProdTest=true&startScene=<sceneId>` in a new tab.
- In `yarn hub:build`, it ends with a note on running the scene locally instead. The public Hub runs no engine.
- The id is checked against the app's generated data (`src/generated/generatedAppData.json`), the same data `?startScene` reads. An unknown id fails the build in both modes. Any app scene works, not only the examples: the LOD page ends with `::: scene lodShowcase`.
- A scene without a saved image gives a warning. In dev, the panel says how to save one.

### Hub images

A scene's Hub image is a PNG beside its scene file, `src/app/<scene file's folder>/<sceneId>.hub.png`, and it's committed. The build converts it to WebP at the widths the page shows it.

To save one:

1. Open the scene in debug (its panel's **Open in debug** button, or `?isDebug=true&startScene=<sceneId>`).
2. Press `Ctrl+Enter` (`⌘Enter` on a Mac), or pick **Take snapshot…** in the Æ menu, to open the snapshot window, and set its **Destination** to **Hub image**.
3. Frame the shot with the scene's own camera. The image is what the canvas shows through the active camera, with PostFX, and without the HUD, viewports or debug helpers. When the image's aspect isn't the canvas's, the window's framing guide shows the part of the canvas it covers.
4. Press **Take snapshot** (or `Ctrl+Enter` again).

- The size starts as the card's, 1600 × 1000, for a card and a scene panel. A scene whose image is something else says so with `setHubImageDefaults` (`aekasha/debug`): the app's `src/app/shared/_dbg__hubImageDefaults.ts` gives the homepage hero (`exampleHubHero`) 1560 × 960 and the banner a transparent background. A change in the window lasts the session.
- Every app scene can save one, in the Runtime view (not in an editor view).
- The PNG is written through the dev file server, and a PNG with the same pixels isn't written ("Hub image unchanged"). The app doesn't reload, and the dev Hub rebuilds the pages that show it.
- Where the dev files can't write (another device on the LAN, `AEK_DEV_FILES=false`), the PNG is downloaded and a toast names the path to put it at.

### Scene images in a page's markup

In a page's `index.html`, `data-aek-scene` shows a scene's Hub image:

```html
<img
  class="hubHeroImage"
  data-aek-scene="exampleHubHero"
  src="{{asset:images/hero-placeholder.webp}}"
  sizes="(max-width: 64rem) 100vw, 45vw"
  alt=""
  width="585"
  height="360"
/>
```

The build replaces `src`, `srcset`, `width` and `height` with the scene's WebP image, and adds the class `hubSceneRender`, which fades the opaque render's edges. Your other attributes stay. Until the PNG is saved, the `src` you wrote is used, with a warning.

### Cards

```md
::: cards examples
:::
```

- It renders a card for each child page of the page at that path, in nav order. A card links its page and shows its `aek:image` (or its `aek:icon` without one), its nav label and its `aek:description`.
- After the path, `featured` keeps the pages with `aek:featured`, and `group=<name>` the pages with that `aek:group`: `::: cards features group=Core`. Both together keep the pages that match both.
- The text comes from each page's head, so there's nothing to keep in sync. Write a description that reads well on its own.
- The directive takes no content.
- The cards are left out of the search: each page they link has its own results.

### Adding an example

1. Make the scene in `src/app/examples/<name>/`: `<id>.scene.json` with `name: "Example: …"` and a `description`, the scene file and its own camera, lights and assets. Give the assets ids of their own: `createGeometry` and `createMaterial` return an id that's already registered with its old params (the debug env warns when they differ).
2. Mark the code the page shows with `// #region <name> (shown in the Hub: hub/pages/examples/<slug>/)`. Keep debug code out of the regions: a region can't leave lines out.
3. Add the page, `hub/pages/examples/<slug>/index.html`, with `aek:image` set to `scene:<id>`, a `::: scene <id>` panel and the code included with `<<<`.
4. Open the scene in debug and save its Hub image.
5. Run `yarn hub:build`.

The page's card on the Examples page comes from its head.

## Markup helpers

A page's markup (its `index.html` body, not its Markdown) has these placeholders:

| Helper           | Gives                                                                                                               |
| ---------------- | ------------------------------------------------------------------------------------------------------------------- |
| `{{icon:name}}`  | The SVG from `hub/_assets/icons/<name>.svg`, inlined. It takes `currentColor`, so it follows the text colour.       |
| `{{asset:path}}` | A static asset's URL under `_assets/` (`images/…`, `icons/…`; `fonts/…` is the engine's fonts) with its `?v=` hash. |
| `{{root}}`       | The relative path from the page to the site root (`../../`).                                                        |

The shell (`hub/_layout/shell.html`) also has `{{link:path}}`, a checked URL to a page. Pages use `hub:` instead.

`\{{sbp:<profile>.<measure>}}` works in a page's markup and its Markdown, code blocks included: a gzip size from the last `yarn sbp` report (`banner.initial`, `app.group:three`: `devTools/hub/sbp.ts` lists the measures), so a page never states a size by hand. An unknown profile or measure fails the build. To show the placeholder itself, put a backslash in front, `\\{{sbp:…}}`: the Markdown writes it out unfilled, without the backslash.

An unknown icon, asset or helper fails the build. **Always reference a static asset through `{{asset:…}}`.** The built site caches `_assets/*` as immutable, so a bare path would stay stale in browsers after the file changes.

The icons are [Lucide](https://lucide.dev/) line icons (ISC, `hub/_assets/icons/LICENSE-lucide.txt`) plus three brand marks: the Æ (`aekasha.svg`), `github.svg` (from [Bootstrap Icons](https://icons.getbootstrap.com/), MIT, `hub/_assets/icons/LICENSE-bootstrap-icons.txt`) and `three-js.svg`. To add an icon, copy its SVG from `lucide-static` into `hub/_assets/icons/`. The brand marks are copies of the engine's icons (`src/_engine/ui/icons/svg/`, 16 × 16), so a change to one goes into both. Where an icon would repeat many times on a page, draw it from its file with a CSS `mask: url('icons/<name>.svg')` instead of inlining it (the API pages' GitHub source links do).

## Generated sections

Some pages are filled from files outside `hub/`. They're ordinary hand-written pages, and a generator (`devTools/hub/generated/`) fills their `generated-*` slots: Issues and Version add child pages too, and the design document and the component library are dev pages whose generated slots sit between their Markdown ones. An `.md` for a `generated-*` slot is an error. (The homepage's hero and "What's new" and the API Documentation are generated the same way.)

### Issues

`/hub/issues/` lists every `docs/issues/*.md` and `docsApp/issues/*.md` (the app's), grouped by status, with a summary from each one. Each issue gets its own page at `/hub/issues/<name>/`: the file name without its `i<priority>_` and `_DONE_` prefixes, so closing or re-prioritizing an issue never moves its page. Issue pages aren't in the nav, so their sentence-long titles don't crowd it.

To add an issue, add a file to `docs/issues/` (or the app's `docsApp/issues/`), named `i<priority>_<name>.md` (`docs/plans/CLAUDE.md` has the numbering), with this header:

```md
**Title:** Some library: what goes wrong, in one sentence

Status: open | fixed upstream, not in a release yet
Category: Bug, Rendering
Found: 2026-10-08, while building …, three 0.186.1, Chrome, macOS
File at: https://github.com/…/issues/new
Our workaround: what we do until it's fixed

## Summary

What happens, and how to reproduce it …
```

- **`**Title:**` goes on line 1.** It becomes the page's title. Without it, the first heading or the file name is used, with a warning.
- **The `Key: value` lines start on line 3, `Status:` first.** The status becomes a badge, and the text after a `|` is shown next to it. Issues are grouped by the badge text: `open` first, then the others, and `fixed`, `closed`, `resolved`, `done` and `won't fix` last. Without `Status:`, the badge reads "Status not stated". The other keys are shown as a list under the badge.
- **The summary** in the list is the first paragraph of the first section (after a heading or a bold label line like `**Describe the bug**`), so a template's preamble is skipped.

### Version

`/hub/version/` shows the engine, toolkit, app and project versions with their codenames, and the build's commit (marked when there were local changes) and time, then cards for its two children, Issues and the Changelog. The Changelog (`/hub/version/changelog/`) is the whole `CHANGELOG.md`, with each entry's heading as an anchor (`/hub/version/changelog/#2026-10-07-impostor-billboard-lod`). The newest entry is also the homepage's "What's new". Nothing to write here: keep `package.json` and `CHANGELOG.md` current, as the versioning rules ask.

### Design document

`/hub/project/aekasha/design/` (a dev page) is Ækasha's design document. You write the rules, and the generator (`devTools/hub/generated/design.ts`) writes what the UI kit ships:

- **The prose** is in `<topic>-text.md` slots (`colours-text.md`, `motion-text.md`, …: the `-text` keeps a slot's id apart from its heading's). Give each rule a pair of examples with `::: do` and `::: dont` ([Callouts](#callouts)). From 720 px wide, a "do" followed by a "don't" sits beside it.
- **The tables** are eight `generated-design-*` slots (colours, type, space, elevation, motion, focus, icons, scrollbars), read from `src/_engine/ui/styles/tokens.css`, `fonts.css` and `BuiltInIcons.ts` on every build. Each colour shows in both themes with its value and its contrast on each surface, worked out as `Tokens.test.ts` does. Never write a token's value, a ratio or an icon's name in the prose: change `tokens.css`, and the page follows.
- **A new token** that no table shows is a warning at its line in `tokens.css`. Give its prefix a group in `design.ts`.

The app's design document (`/hub/project/app/design/`) has the same headings, each with a "To decide" note and a link to the same section of Ækasha's. It's a page to fill in, not a template to copy.

### Component library

The UI kit's pieces working, without the engine, on two pages with the same demos:

- **`/hub/features/ui-kit/library/`** (public): every piece in every state, for an app's developer. `yarn verify:ui` checks this page, as the public Hub builds it.
- **`/hub/project/aekasha/components/`** (a dev page): the same boxes with what developing the kit needs: which files use each piece, notes for the plans that change it, and what the kit adds to a build.

The script is `hub/_assets/ts/_components.ts`, with a module per group of the UI kit section's pages in `hub/_assets/ts/_library/` (`core.ts`, `overlays.ts`, `palette.ts`, `fields.ts`, `data.ts`, `game.ts`, …: `hub/CLAUDE.md` lists them) and their checks beside them (`coreChecks.ts`). `hub.ts` loads it on any page with a demo box, in both modes. Each piece has its text slot and its box in both pages' `index.html`, inside the `data-hub-components` element, and the dev page adds its "Used by" slot:

```html
<div id="dialog-text"></div>
<div class="hubComponentDemo" data-hub-demo="dialog"></div>
<div id="generated-components-dialog"></div>
```

- **`dialog-text.md`**, one per page: the public one says what the piece is, what its states show and what the page can't show (what needs the engine's boot); the dev one links it and holds the notes for later plans.
- **The demo box**: the group module's map (`overlays.ts`' `OVERLAYS_DEMOS`, which `_components.ts`' `DEMOS` merges) maps `dialog` to the function that fills it with the buttons.
- **"Used by"** (dev page): the generator (`devTools/hub/generated/components.ts`) lists the files outside the kit that call the piece's functions, grouped by where they are, each linked. List a new piece's functions in `COMPONENT_USES`.
- **Its checks**: the states its buttons don't open and its keyboard scripts, in the group's checks module (`overlaysChecks.ts`, which `hub/_assets/ts/_componentChecks.ts` merges; `devTools/verify/CLAUDE.md`).

To add a component, add the elements to both pages, its two `.md` files, a demo in its group module's map, its entry in `COMPONENT_USES` and its checks in the group's checks module.

Any other page shows a piece's live demo with `::: demo <key>` (no content), the box of that key: the UI kit section's pages do, next to each component's text. The key must be a box of the public library page, so the build fails on one `yarn verify:ui` doesn't check.

The settings at the top switch the theme and density of everything the demos open or draw. The dev page's "In a build" section gives the kit's size with `\{{sbp:…}}` numbers.

::: note The storage stand-in
The page makes the HUD root with `createHudRoot`, as any page without the engine does. The Hub's script build replaces one engine module with its own (`hub/_assets/ts/_kit/`): the storage, kept in memory, since the dev Hub shares the app's `localStorage`. When the kit starts using another storage function, the script build fails until the stand-in exports it. `devTools/hub/CLAUDE.md` (Scripts) has the detail.
:::

## Refreshing in dev

While `yarn dev` runs, every save under `hub/` rebuilds the whole Hub (tens of milliseconds) and compares it with the last build. Only the tabs that need it refresh:

| You save                                                     | Open Hub tabs                                                                                                                                                                                                                                                                                                                                  |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| An `.md` or a page's `index.html`                            | The tabs of every page whose HTML changed reload (a nav label change reaches them all).                                                                                                                                                                                                                                                        |
| The SCSS                                                     | The stylesheet is swapped in place, without a reload.                                                                                                                                                                                                                                                                                          |
| The Hub's TS, an icon, a font or an image in `hub/_assets/`  | Every Hub tab reloads.                                                                                                                                                                                                                                                                                                                         |
| `CHANGELOG.md`, `package.json`, an issue or a plan           | The Version, Changelog, Issues or roadmap pages reload (a new engine version also reaches every page's footer).                                                                                                                                                                                                                                |
| A file a page includes with `<<<`                            | The pages that include it reload.                                                                                                                                                                                                                                                                                                              |
| The UI kit's `tokens.css`                                    | The stylesheet is swapped in place, and the design document reloads with its tables.                                                                                                                                                                                                                                                           |
| `fonts.css`, `BuiltInIcons.ts` or a built-in icon's SVG      | The design document reloads.                                                                                                                                                                                                                                                                                                                   |
| A UI kit module the component library bundles                | Every Hub tab reloads (the scripts changed).                                                                                                                                                                                                                                                                                                   |
| A scene's Hub image, or a gather that changes the scene list | The pages that show the scene (its panel, card or `data-aek-scene` image) reload.                                                                                                                                                                                                                                                              |
| `hub/hub.config.ts` or the generator (`devTools/hub/`)       | Vite restarts the dev server, and open Hub tabs reload once it's back.                                                                                                                                                                                                                                                                         |
| An engine or toolkit `.ts`, `tsconfig.json`                  | Nothing is rebuilt: the API docs are only marked out of date. The next API page you open (the Documentation page, the A-Z index and the entries' pages) shows "Rebuilding the API documentation…" while TypeDoc reads the sources in a child process (about 6 s), then reloads into the updated page. Other Hub pages load as usual meanwhile. |
| Anything else in the app                                     | Nothing: the Hub isn't rebuilt.                                                                                                                                                                                                                                                                                                                |

App tabs are never reloaded by a Hub save, and Hub tabs aren't reloaded by a scene gather. The Hub's dev client listens only to its own event (`aek:hub`).

**A page with an error** is served as an error page that lists each error with its file and line, and the terminal prints the same. Fix it and save, and the page comes back by itself. An error that isn't any page's (the shell, the SCSS, the TS) shows on every page. While the SCSS or TS is broken, the last good build of it is kept, so error pages keep their styles.

## Errors and warnings

The same checks run in dev and in `yarn hub:build`. In dev, an error shows the error page. In `yarn hub:build`, an error fails the build, and so `yarn build` fails too.

| Message (shortened)                                      | Fix                                                    |
| -------------------------------------------------------- | ------------------------------------------------------ |
| `Dead link hub:…: no page at hub/pages/…`                | Fix the path, or add the page.                         |
| `Dead link hub:…#x: "<page>" has no #x`                  | The heading was renamed, or the id is misspelt.        |
| `No slot for it: add an empty element with id="…"`       | An `.md` has no matching slot in its `index.html`.     |
| `Its folder has no index.html, so it's no page's`        | An `.md` is in a folder that isn't a page.             |
| `No parent page: hub/pages/…/index.html is missing`      | Add the parent page, so the nav can reach this one.    |
| `No <title>`                                             | Every page needs one.                                  |
| `Image not found` / `Image outside its page's folder`    | Move the image into the page's folder.                 |
| `":::name" has no closing ":::"` / `Unknown directive`   | Close the directive, or fix its name.                  |
| `Unknown icon` / `{{asset:…}}: no such file`             | Check the name against `hub/_assets/`.                 |
| `No such file: …` (an include)                           | The included file moved. Fix the path after `<<<`.     |
| `No "#region x" in it (it has: …)`                       | The region was renamed or removed. Use one listed.     |
| `"#region x" … has no "#endregion x"`                    | Close the region in the source.                        |
| `#L…: … has lines 1-N`                                   | The file got shorter. Fix the range, or use a region.  |
| `Unknown api:x (did you mean …)`                         | A misspelt or renamed export. Use a suggested name.    |
| `Ambiguous api:x: api:A.x, api:B.x`                      | Two modules export it. Use one of the listed names.    |
| `api:x is internal (…)`                                  | No entry exports it. Link a public name instead.       |
| `Unknown scene "x": …generatedAppData.json has …`        | A misspelt or renamed scene id. Use a listed one.      |
| `The app's scenes can't be read from …`                  | Run `yarn gatherAppData`.                              |
| `::: cards: no page at hub/pages/…`                      | Fix the page path after `cards`.                       |
| `::: cards: unknown argument "…"`                        | Use `featured` or `group=<name>`.                      |
| `Dead link repo:…: no such file from the repo root`      | The file moved. Fix the path after `repo:`.            |
| `Dead link repo:…: no heading #x in …`                   | The heading was renamed. Use one listed.               |
| `aek:covers: no CLAUDE.md has a section …`               | The section was renamed. Use one listed.               |
| `hub:… is a dev-only page (aek:dev): …`                  | Wrap the link in `::: dev-only`, or drop it.           |
| `::: cards: hub/pages/…/ is a dev-only page (aek:dev)`   | Show it from a dev page, or list public pages.         |
| `The generated page /… is under a dev-only page`         | A generated section's pages are public: move it.       |
| Warning: `aek:dev is "true" or left out, not "…"`        | Write `content="true"`, or remove the meta.            |
| `A dev-only script module is in the public build`        | Import it only behind `if (__HUB_DEV__)`.              |
| `"x" is not exported by "…/_kit/…"`                      | The UI kit imports a new name: add it to the stand-in. |
| `The design document can't read it: …` (`tokens.css`)    | Fix `tokens.css`: it doesn't parse.                    |
| Warning: `--aek-… is in no table of the design document` | Give its prefix a group in `generated/design.ts`.      |
| `aek:image: no such file from the repo root: …`          | Fix the path, or use `scene:<sceneId>`.                |
| `aek:image: not a PNG, JPEG or WebP: …`                  | Convert the image to one of those.                     |
| Warning: `Slot "…" has no ….md: it stays empty`          | Add the `.md`, or remove the slot.                     |
| Warning: `Unknown <meta name="aek:…">`                   | A misspelt metadata name.                              |
| Warning: `Unknown code language "…"`                     | Use a listed language, or `text`.                      |
| Warning: `Unknown "…" in the code block's meta`          | A misspelt fence option.                               |
| Warning: `The scene "x" has no Hub image yet (…)`        | Save it from the snapshot window (Hub image).          |
| Warning: `::: cards takes no content`                    | Move the text out of the directive.                    |
| Warning: `The search file … is … gzipped, over 400 KiB`  | Index less, or split the scope (`searchScopes`).       |
| Warning: `{@link X} links nowhere (…)`                   | In the JSDoc: fix the name, export it, or use code.    |
| Warning: `X … is on no entry, but Y … names it`          | Put `X` on its entry, or change `Y`'s signature.       |

## Publishing

`yarn hub:build` writes a self-contained site into `dist-hub/`: the pages, `404.html`, `_assets/` and the Hub's favicons (`hub/_assets/favicons/`: the app's Æ in the Hub's accent, separate from the app's own in `src/public/`). It loads nothing from another origin.

- **Netlify** reads the generated `_headers`, which caches `_assets/*` for a year as immutable. Every reference carries `?v=<content hash>`, so a deploy is picked up straight away. If a host's CDN ignores query strings in its cache key, that breaks: check the first real deploy.
- **Any other static host** works too. Serve `404.html` for missing paths, and give it its own caching headers.
- **Under a path:** the pages work at any depth. Only the 404 page needs to know its base URL. `AEK_HUB_IN_DIST` and `hub:preview --base` set it for `/hub/`.

## Keeping it current

A change that adds, changes or removes an engine or toolkit feature or public API updates its Hub content in the same branch: the feature page, the example page and its scene, and the snippets they include. A `#region` marker in engine, toolkit or app code means a page includes that code, so renaming or removing it breaks the page. Run `yarn hub:build` before you commit. It catches the links and includes your change broke, and warns about a new CLAUDE.md section that no feature page covers. When a change makes an example scene look different, save its Hub image again.
