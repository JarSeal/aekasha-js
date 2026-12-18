// p387 Phase 2 (section 1), N1, N2
/**
 * The rows every tab that edits a rig, a clip set or a graph shows for it: whether it's edited
 * ("Edits": as its file has it, or edited and not saved), why its save would be refused ("Not
 * saveable", its save source's reason: what the gather would refuse, or a file changed since the
 * draft began) and "Discard the draft" (one undo entry: the whole draft back).
 */
import type { DebuggerPaneItem } from '../../../../debug/DebuggerGUI';
import { discardAssetDraft, hasAssetDraft } from './_dbg__AnimationEditorAssetEdits';
import { getAssetSaveProblem } from './_dbg__AnimationEditorSave';
import type { AssetDraftType } from './_dbg__AssetDraft';

/** The asset a tab edits, null while it edits none. */
export type DraftedAsset = { type: AssetDraftType; id: string };

/** Whether an asset is edited, as the "Edits" row says it. */
export const getAssetDraftStatus = (asset: DraftedAsset) =>
  hasAssetDraft(asset.type, asset.id)
    ? 'edited, not saved (the Æ menu’s Save scene saves it)'
    : 'as its file has it';

/**
 * The rows of an edited asset's draft, read on every refresh: hidden while `getAsset` gives none.
 * @param getAsset the asset the tab edits now
 */
export const getAssetDraftItems = (getAsset: () => DraftedAsset | null): DebuggerPaneItem[] => {
  const getProblem = () => {
    const asset = getAsset();
    return asset ? getAssetSaveProblem(asset.type, asset.id) : null;
  };
  return [
    {
      label: 'Edits',
      hint: 'Edits are kept in this browser until the Æ menu’s Save scene writes them into the file',
      readonly: true,
      interval: 'refresh',
      hidden: () => !getAsset(),
      get: () => {
        const asset = getAsset();
        return asset ? getAssetDraftStatus(asset) : '';
      },
    },
    {
      label: 'Not saveable',
      hint: 'What the gather would refuse in the file with these edits, or the file changed since they began: the save leaves it out',
      readonly: true,
      multiline: true,
      rows: 3,
      interval: 'refresh',
      hidden: () => getProblem() === null,
      get: () => getProblem() ?? '',
    },
    {
      type: 'button',
      title: 'Discard the draft',
      hidden: () => {
        const asset = getAsset();
        return !asset || !hasAssetDraft(asset.type, asset.id);
      },
      onClick: () => {
        const asset = getAsset();
        if (asset) discardAssetDraft(asset.type, asset.id);
      },
    },
  ];
};
