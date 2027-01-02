// A death's end (p406 Phase 5, T7): a leaf the API, the death and the runtime share (no cycle
// through the API's module).
import type { AnimationData } from '../AnimationTypes';
import { setRagdollCharacterMode } from './RagdollCharacter';
import { writeRagdollDeadFact } from './RagdollFacts';

/**
 * Ends an instance's death (a stop's revive, a delete, a start that failed, a scene's exit): its
 * listener removed, its call resolved with `isStarted` if it wasn't, the Fact `dead` false, and a
 * character its clip held (before its ragdoll went) given back where it stands.
 * @internal
 */
export const endRagdollDeath = (data: AnimationData, isStarted: boolean) => {
  const death = data.ragdollDeath;
  if (!death) return;
  data.ragdollDeath = null;
  death.removeListener?.();
  death.removeListener = null;
  death.settle?.(isStarted);
  death.settle = null;
  const character = death.character;
  if (character && death.state !== 'DEAD') {
    const mode = character.controlMode;
    if (mode === 'HELD' || mode === 'DETACHED') setRagdollCharacterMode(character, 'CONTROLLED');
  }
  writeRagdollDeadFact(data);
};
