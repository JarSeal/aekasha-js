import type { HubConfig } from '../devTools/hub/types';

/**
 * The Ækasha Hub's site settings. The menu comes from the pages themselves: each page's
 * `aek:menu`, `aek:order` and `aek:icon`. The GitHub links are `package.json`'s
 * repository.
 */
const hubConfig: HubConfig = {
  title: 'Ækasha Hub',
  description:
    'Instructions, examples and API documentation for Ækasha, the WebGPU framework built on Three.js, Rapier and its own ECS.',
  coverageIgnore: [],
  // Project is a dev section: in no public build, in the dev server's search. Techniques is a
  // scope of its own: in the Hub scope it took both its files over their 400 KiB marks (p580).
  // Features too: its text took the Hub scope's file to 401 KiB (p404); the Hub scope keeps its
  // key, so a session's saved tab still opens it
  searchScopes: [
    { key: 'features', label: 'Features', sections: ['features/'] },
    { key: 'hub', label: 'Hub', sections: ['examples/', 'version/', 'project/'] },
    { key: 'techniques', label: 'Techniques', sections: ['techniques/'] },
    { key: 'docs', label: 'Documentation', sections: ['documentation/'] },
  ],
};

export default hubConfig;
