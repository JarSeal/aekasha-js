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
  // scope of its own: in the Hub scope it took both its files over their 400 KiB marks (p580)
  searchScopes: [
    { key: 'hub', label: 'Hub', sections: ['features/', 'examples/', 'version/', 'project/'] },
    { key: 'techniques', label: 'Techniques', sections: ['techniques/'] },
    { key: 'docs', label: 'Documentation', sections: ['documentation/'] },
  ],
};

export default hubConfig;
