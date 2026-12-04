import { addToast, createToaster, hasToaster, type ToastProps } from 'aekasha/ui';
import { getKitRoot } from './_kitRoot';

/**
 * The dev client's toasts (a failed open in the editor): a chunk of its own, loaded on the first
 * one, in the Hub's HUD root (`_kitRoot.ts`). Dev builds only, as the dev client.
 */

const TOASTER_ID = 'hubDevToaster';

/** Adds a toast to the dev client's toaster, made on first use */
export const addDevToast = (props: Omit<ToastProps, 'toasterId'>) => {
  if (!hasToaster(TOASTER_ID)) {
    getKitRoot().add(createToaster({ id: TOASTER_ID }));
  }
  return addToast({ ...props, toasterId: TOASTER_ID });
};
