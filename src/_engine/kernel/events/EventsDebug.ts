// The engine events' debug tools' thin loader (p379 Phase 3), apart from `EventChannel.ts` so the
// boot imports none of the events core (E1): the Events tab, its recorder and the profiler's row
// load in the debug env only, and a production build folds this away.
import { IS_DEBUG_ENV } from '../config/Config';
import { loadDebugModuleAsync, useDebug } from '../config/DebugModules';

/**
 * Loads the engine events' debug tools: the Events drawer tab, the profiler's `events` row (the
 * boot's debug step).
 * @internal
 */
export const registerEventsDebugGUI = async () => {
  if (!IS_DEBUG_ENV) return;
  const debug = await loadDebugModuleAsync(() => import('./debug/_dbg__EventsDebug'));
  useDebug(debug)?._registerEventsDebug();
};
