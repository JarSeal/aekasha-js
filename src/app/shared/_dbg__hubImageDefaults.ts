import { setHubImageDefaults } from 'aekasha/debug';

// p105 D5
/**
 * The scenes whose Hub image isn't a card with the scene's background: the snapshot window's Hub
 * image destination starts from these in those scenes. Every other scene's is a card. Called once
 * from `src/index.ts` in the debug env, through a dynamic import.
 */
export const registerHubImageDefaults = () => {
  // The embed's poster: no background, which the page shows through as it does the live embed
  setHubImageDefaults({ sceneId: 'banner', transparent: true });
  // The homepage hero's image column (hub/pages/index.html): the placeholder's 585 × 360
  setHubImageDefaults({ sceneId: 'exampleHubHero', size: 'HERO' });
};
