// No imports: `hub/hub.config.ts` imports `HubConfig` from here, and `hub/tsconfig.json` checks it
// without Node's types.

/** `public` (`yarn hub:build`) or `dev` (the dev plugin) */
export type HubBuildMode = 'dev' | 'public';

/** `hub/hub.config.ts`'s default export */
export type HubConfig = {
  /** The site's name: the `<title>` suffix, the footer */
  title: string;
  /** The homepage's `<meta name="description">` when its page sets none */
  description: string;
  /**
   * CLAUDE.md sections that aren't features (the root's Architecture sections and the
   * nested files' `## ` ones), by heading without its parenthetical: the coverage check doesn't ask
   * a page's `aek:covers` for them
   */
  coverageIgnore: string[];
  /**
   * The search's scopes, in the palette's order (p580 D1): each its own payload, loaded the first
   * time it's searched. A searchable page is in the scope listing its top-level section
   * (`getPageSection`, so a nav parent's); one in no scope, or in two, is a build error.
   */
  searchScopes: HubSearchScopeConfig[];
};

/** A search scope (`HubConfig.searchScopes`) */
export type HubSearchScopeConfig = {
  /** Its files' and `<meta>`'s name: `hub-search-<key>.js`; letters, digits and `-` */
  key: string;
  /** The palette's tab, and the All tab's group */
  label: string;
  /** The top-level sections' paths (`features/`) */
  sections: string[];
};

/** A heading of a page: the TOC's, the search's */
export type HubHeading = {
  /** 1-6 */
  level: number;
  id: string;
  /** Plain text, without the anchor */
  text: string;
};

/** An empty element with an `id` in a page's body, filled by `<id>.md` */
export type HubSlot = {
  id: string;
  /** The element's opening and closing tags, as written */
  openTag: string;
  closeTag: string;
  /** Its offset and length in the page's body, and its line in `index.html` */
  offset: number;
  length: number;
  line: number;
  /** `<id>.md` in the page's folder, or null when there is none */
  mdFile: string | null;
  /** A generated section's generator fills it, never an `.md` */
  isGenerated: boolean;
};

/** A page of the tree: a hand-written one under `hub/pages/`, or a generated section's */
export type HubPage = {
  /** The URL path from the site root, with a trailing slash: '' (the homepage), 'examples/physics/' */
  path: string;
  /** The page's folder and its `index.html` */
  dir: string;
  file: string;
  /** `<title>` */
  title: string;
  /** `aek:menu`, else the title */
  menu: string;
  /** `aek:order` (default 0): the menu order among siblings, then the title */
  order: number;
  /** `aek:tags` */
  tags: string[];
  /** `aek:description` */
  description: string;
  /** `aek:icon`: a file name in `hub/_assets/icons/` without `.svg` */
  icon: string;
  /** `aek:featured` */
  isFeatured: boolean;
  /**
   * `aek:image` as written: `scene:<sceneId>` (the scene's Hub image) or a path from the repo
   * root. The build checks it and sets `imageFile` (`::: cards` shows it).
   */
  image: string;
  /** The image `aek:image` points to, null without one (or when it isn't there) */
  imageFile: string | null;
  /** `aek:group`: the group a `::: cards <path> group=<name>` shows it in (the Features page's) */
  group: string;
  /**
   * `aek:covers`: the CLAUDE.md sections the page covers (the root's Architecture
   * sections and the nested files' `## ` ones), by heading without its parenthetical (`Debug
   * system`). `::: claude-md` links them in dev.
   */
  covers: string[];
  /**
   * `aek:dev`, or under a page with it (p802 D1): shown by the dev server's Hub only; a `public`
   * build leaves it out (`removeDevPages`), and a public page links it only inside `::: dev-only`
   */
  isDev: boolean;
  /**
   * A generated section's child page (an issue): it has no `index.html`, `dir` and `file` are its
   * source's (`docs/issues/<name>.md`)
   */
  isGenerated: boolean;
  /** Listed in the nav's dropdowns (generated pages can leave themselves out) */
  isInMenu: boolean;
  /**
   * In the search: its sections in the index, and the page in the search payload's `pages` (the
   * dialog's breadcrumbs). The API pages leave themselves out: their symbols are indexed apart.
   */
  isSearchable: boolean;
  /** The `<body>`'s inner HTML and the line it starts on */
  body: string;
  bodyLine: number;
  slots: HubSlot[];
  parent: HubPage | null;
  children: HubPage[];
};

/** A menu item in the search payload (`HubSearchPayload.nav`): the results' labels */
export type HubNavItem = {
  path: string;
  title: string;
  icon: string;
  children: HubNavItem[];
};

/** A page in the search payload (`HubSearchPayload.pages`): the results' groups and breadcrumbs */
export type HubDataPage = {
  path: string;
  title: string;
  tags: string[];
  description: string;
  /** The top-level section's path ('' the homepage) */
  section: string;
  headings: HubHeading[];
};
