// The Create dialog's question before its typed values are dropped for another type or a preset.
import { CMP } from '../../ui/core/CMP';
import { createButton } from '../../ui/components/Button';
import { openDialog } from '../../ui/overlays/windows/DialogWindow';
import { closeDraggableWindow } from '../../ui/overlays/windows/DraggableWindow';
import styles from './CreateDialog.module.scss';

/** The question's dialog id */
const DISCARD_DIALOG_ID = 'aekCreateDiscard';

/**
 * Asks whether the open dialog's values go, for another type or a preset.
 * @param label the open form's label
 * @param onDiscard Discard's: the open dialog replaced
 * @param onKeep Keep editing's: the open dialog brought back
 */
export const askCreateDiscard = (label: string, onDiscard: () => void, onKeep: () => void) => {
  const close = () => closeDraggableWindow(DISCARD_DIALOG_ID);
  openDialog({
    id: DISCARD_DIALOG_ID,
    title: `Discard the new ${label.toLowerCase()}?`,
    size: { w: 420, h: 200 },
    isDebugWindow: true,
    alert: true,
    closeOnEscape: true,
    removeOnClose: true,
    initialFocus: `.${styles.keepButton}`,
    content: () => {
      const root = CMP({ class: styles.dialogContent });
      root.add({
        tag: 'p',
        class: styles.panel,
        text: 'The Create dialog has values you typed. Discard them and start another?',
      });
      const footer = root.add({ class: styles.footer });
      footer.add({ class: styles.footerGap });
      footer.add(
        createButton({
          label: 'Keep editing',
          class: styles.keepButton,
          onClick: () => {
            close();
            onKeep();
          },
        }).cmp
      );
      footer.add(
        createButton({
          label: 'Discard',
          variant: 'danger',
          onClick: () => {
            close();
            onDiscard();
          },
        }).cmp
      );
      return root;
    },
  });
};
