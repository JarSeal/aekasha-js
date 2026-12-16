// p385 L11, L15: a character's visual mounted on its body. The body's origin is its capsule's
// centre and its forward +x at yaw 0; a rig by the rig standard (p381) stands on its feet and
// faces +z. So the rig goes down half the body's height, turns a quarter left (+z to +x) and
// scales from its rest height to the body's height. Read from the controller's config by name
// (`height`): the animation feature imports no character code.
import type { CharacterObject } from '../../character/CharacterTypes';
import { applyAnimationMount } from '../AnimationMount';
import type { AnimationData, AnimationMount } from '../AnimationTypes';

const derived = new Float64Array(5);

/**
 * Mounts an instance on its character's body: `mount`'s fields over the body's (down half the
 * controller's `height`, a quarter turn, scaled from the instance's rest height to it; without a
 * `height`, the turn alone).
 * @internal
 */
export const mountOnCharacter = (
  data: AnimationData,
  character: CharacterObject,
  mount: AnimationMount | undefined
) => {
  const height = character.controller?.config?.values.height;
  const hasHeight = typeof height === 'number' && height > 0;
  derived[0] = 0;
  derived[1] = hasHeight ? -height / 2 : 0;
  derived[2] = 0;
  derived[3] = Math.PI / 2;
  derived[4] = hasHeight && data.restHeight > 0 ? height / data.restHeight : 1;
  applyAnimationMount(data, mount, derived);
};
