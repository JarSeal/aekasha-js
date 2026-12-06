import { getCharacterById, registerBrainKind } from 'aekasha/character';
import type { DynamicCharacterController } from 'aekasha/character';

// The character course's scripted brain (p072 D1): each station's character replays a table of
// intents, so its run is the same on every visit and a fix shows in its own path hash only.

/** One entry of a {@link CourseScriptBrainParams} script. An entry fires once both of its
 * conditions hold, then the next one starts waiting; what it sets is held until an entry changes
 * it (the jump lasts its step). */
export type CourseScriptEntry = {
  /** Wait this long after the previous entry fired (ms, counted in steps; default 0). */
  afterMs?: number;
  /** And wait until the character's centre is at or North of this z (its z ≤ `atZ`). */
  atZ?: number;
  /** The world move from here on: [x (East), z (South)], eg. [0, -1] goes North. */
  move?: [number, number];
  /** The turn from here on (positive turns left). */
  turn?: number;
  run?: boolean;
  crouch?: boolean;
  /** Jumps on the step this entry fires. */
  jump?: boolean;
  /** Fires this entry this many times in a row, each waiting its own `afterMs` and `atZ`
   * (default 1): `{ afterMs: 100, jump: true, repeat: 60 }` jumps every 0.1 s for 6 s. */
  repeat?: number;
};

/** `COURSE_SCRIPT`'s params. */
export type CourseScriptBrainParams = {
  /** The entries, in order. After the last one, what it set is held. */
  script: CourseScriptEntry[];
};

declare module 'aekasha/character' {
  interface CharacterBrainKinds {
    /** The character course's scripted station character: replays its script's entries. */
    COURSE_SCRIPT: CourseScriptBrainParams;
  }
}

/** The character's centre z as the previous step left it, or null before it exists. */
const getCharacterZ = (characterId: string) => {
  const controller = getCharacterById(characterId)?.controller as
    | DynamicCharacterController
    | undefined;
  return controller ? controller.state.position.z : null;
};

/**
 * Registers the course's brain kind (`COURSE_SCRIPT`, the app feature's install): a character
 * that replays its script from its first think, counting steps, and reads only its own position
 * as the previous step left it, so it acts the same way on every visit.
 */
export const registerCourseScriptBrain = () => {
  registerBrainKind('COURSE_SCRIPT', (params, characterId) => {
    // The repeated entries spelled out: the steps count the same as a script that lists them
    const script = params.script.flatMap((entry) =>
      Array.from({ length: entry.repeat ?? 1 }, () => entry)
    );
    let next = 0;
    let firstStep = -1;
    let lastFireStep = -1;
    let moveX = 0;
    let moveZ = 0;
    let turn = 0;
    let run = false;
    let crouch = false;
    return {
      kind: 'COURSE_SCRIPT',
      think: (intent, step, dt) => {
        if (firstStep < 0) firstStep = lastFireStep = step;
        let jump = false;
        while (next < script.length) {
          const entry = script[next];
          const waitSteps = Math.round((entry.afterMs ?? 0) / (dt * 1000));
          if (step - lastFireStep < waitSteps) break;
          if (entry.atZ !== undefined) {
            // The state's position is the default until the controller's first tick wrote it
            if (step <= firstStep) break;
            const z = getCharacterZ(characterId);
            if (z === null || z > entry.atZ) break;
          }
          if (entry.move) [moveX, moveZ] = entry.move;
          if (entry.turn !== undefined) turn = entry.turn;
          if (entry.run !== undefined) run = entry.run;
          if (entry.crouch !== undefined) crouch = entry.crouch;
          if (entry.jump) jump = true;
          lastFireStep = step;
          next++;
        }
        // The move, the turn and the jump last one step (the controller clears them)
        intent.moveX += moveX;
        intent.moveZ += moveZ;
        intent.turn += turn;
        intent.run = run;
        intent.crouch = crouch;
        if (jump) intent.jump = true;
      },
    };
  });
};
