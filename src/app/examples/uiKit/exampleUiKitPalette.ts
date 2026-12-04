import {
  existsOrThrow,
  getActionMap,
  isActionContextEnabled,
  setActionContextEnabled,
} from 'aekasha';
import { createCommandPalette } from 'aekasha/ui';
import type { PaletteCommand } from 'aekasha/ui';

/**
 * The UI kit example's command palette (p805 D15): the kit's palette, opened by Ctrl / ⌘ + K
 * through an action map in a context of its own (`exampleUiKitShortcuts.inputMap.json`'s
 * `SHORTCUTS`), with the scene's commands made on each open.
 */

/** The recent commands: kept across visits, in memory (storing them is the app's) */
let recentCommands: string[] = [];

// #region ui-kit-palette (shown in the Hub: hub/pages/examples/ui-kit/)
/**
 * Makes the scene's palette and binds its key. The gameplay's keys are off while it's open (an
 * action map takes the keys typed into its field) and back as they were when it closes: the
 * pause menu may have them off.
 * @param getCommands the commands, made on each open (a renamed shape's new name)
 * @returns the palette's opener and its remover, for the scene's exit
 */
export const createScenePalette = (getCommands: () => PaletteCommand[]) => {
  let wasGameplayOn = true;
  const palette = createCommandPalette({
    label: 'Commands',
    placeholder: 'Type a command or an object’s name',
    recent: recentCommands,
    onRecentChange: (ids) => {
      recentCommands = ids;
    },
    onOpen: () => {
      wasGameplayOn = isActionContextEnabled('GAMEPLAY');
      setActionContextEnabled('GAMEPLAY', false);
    },
    onClose: () => setActionContextEnabled('GAMEPLAY', wasGameplayOn),
  });
  const open = () => {
    palette.setCommands(getCommands());
    palette.open();
  };

  // The scene's input map in a context of its own (SHORTCUTS: on while the gameplay's and the
  // menu's are off), Ctrl+K or ⌘K, which the scene load creates for this scene only
  const shortcuts = existsOrThrow(
    getActionMap('exampleUiKitShortcuts'),
    'No exampleUiKitShortcuts input map'
  );
  shortcuts.onPressed('palette', open);

  return { open, remove: () => palette.cmp.remove() };
};
// #endregion ui-kit-palette
