// The engine events' debug GUI's thin loader (p379 Phase 3), apart from `EventChannel.ts` so the
// boot imports none of the events core (E1): the Events tab and its recorder load in the debug env
// only, and a production build folds this away.
import { IS_DEBUG_ENV } from '../config/Config';
import { loadDebugModuleAsync, useDebug } from '../config/DebugModules';

/**
 * Loads and creates the Events drawer tab (the boot's debug step).
 * @internal
 */
export const registerEventsDebugGUI = async () => {
  if (!IS_DEBUG_ENV) return;
  const debug = await loadDebugModuleAsync(() => import('./debug/_dbg__EventsTab'));
  useDebug(debug)?._createEventsTab();
};
