// p383 Phase 5 (section 2)
/**
 * The animation editor's Graph tab, its Body folder: the stick, the speeds, the turn, the crouch,
 * the jump and the drop of the stub character the graph runs on (`_dbg__BodyMotion.ts`), and what
 * it's doing.
 */
import type { DebuggerPaneItem } from '../../../../debug/DebuggerGUI';
import {
  type BodyControls,
  createBodyControls,
  MAX_BODY_SPEED,
  MAX_DROP_HEIGHT,
  type SandboxBody,
} from './_dbg__BodyControls';
import type { BodyMotion } from './_dbg__BodyMotion';

export type AnimationEditorBodyCtx = {
  getControls: () => BodyControls;
  /** Changes the controls; saved with `last` (a gesture's end). */
  setControls: (changes: Partial<BodyControls>, last: boolean) => void;
  getBody: () => SandboxBody | null;
  getMotion: () => Pick<BodyMotion, 'state' | 'place' | 'jump' | 'drop'> | null;
  /** Starts the graph again, its body where it began. */
  restart: () => void;
};

/** "WALK · 1.40 m/s": what the body does now */
const getBodyText = ({ getMotion }: AnimationEditorBodyCtx) => {
  const state = getMotion()?.state;
  if (!state) return 'No body: no graph runs, or one AnimState alone.';
  const { velocity, locomotionState } = state;
  return `${locomotionState} · ${Math.hypot(velocity.x, velocity.z).toFixed(2)} m/s`;
};

/** How far its feet are over the floor */
const getHeightText = ({ getMotion, getBody }: AnimationEditorBodyCtx) => {
  const y = getMotion()?.place.y;
  const height = getBody()?.config.height;
  return y === undefined || height === undefined ? '–' : `${(y - height / 2).toFixed(2)} m`;
};

/** Whose body it is, and what it turns a speed into */
const getSourceText = ({ getBody }: AnimationEditorBodyCtx) => {
  const body = getBody();
  if (!body) return '';
  const { height, runningMultiplier, crouchingMultiplier } = body.config;
  const from = body.characterId ?? 'the controller’s defaults';
  return `${from} · ${height.toFixed(2)} m · run ×${runningMultiplier} · crouch ×${crouchingMultiplier}`;
};

/** The body's folder: what it does now, and its controls. */
export const getBodyFolder = (ctx: AnimationEditorBodyCtx): DebuggerPaneItem => {
  const defaults = createBodyControls();
  const hasNoBody = () => !ctx.getMotion();
  const getSwitch = (key: 'isRunning' | 'isCrouching', label: string, hint: string) => ({
    label,
    hint,
    kind: 'switch' as const,
    default: defaults[key],
    get: () => ctx.getControls()[key],
    set: () => {},
    onChange: (value: unknown) => ctx.setControls({ [key]: value === true }, true),
  });
  const getSlider = (
    key: 'speed' | 'turnRate' | 'dropHeight',
    label: string,
    hint: string,
    range: { min: number; max: number; step: number; unit: string }
  ) => ({
    label,
    hint,
    kind: 'slider' as const,
    ...range,
    default: defaults[key],
    get: () => ctx.getControls()[key],
    set: () => {},
    onChange: (value: unknown, { last }: { last: boolean }) =>
      ctx.setControls({ [key]: Number(value) }, last),
  });
  return {
    type: 'folder',
    title: 'Body',
    content: [
      { label: 'Now', readonly: true, interval: 100, get: () => getBodyText(ctx) },
      { label: 'Height', readonly: true, interval: 100, get: () => getHeightText(ctx) },
      { label: 'As', readonly: true, multiline: true, rows: 3, get: () => getSourceText(ctx) },
      {
        label: 'Move',
        hint: 'A stick: ahead and to the right of the body, or of the stage’s front while it turns to its move. W A S D move while held.',
        kind: 'pad2d',
        default: defaults.stick,
        get: () => ctx.getControls().stick,
        set: () => {},
        onChange: (value, { last }) =>
          ctx.setControls({ stick: { ...(value as BodyControls['stick']) } }, last),
      },
      {
        type: 'button',
        title: 'Stand still',
        disabled: () => {
          const { stick, turnRate } = ctx.getControls();
          return !stick.x && !stick.y && !turnRate;
        },
        onClick: () => ctx.setControls({ stick: { x: 0, y: 0 }, turnRate: 0 }, true),
      },
      getSlider('speed', 'Speed', 'At the stick’s full length, walking', {
        min: 0,
        max: MAX_BODY_SPEED,
        step: 0.05,
        unit: 'm/s',
      }),
      getSlider(
        'turnRate',
        'Turn rate',
        'Positive left, as yawRate. Q and E turn at the character’s own speed while held.',
        { min: -360, max: 360, step: 5, unit: '°/s' }
      ),
      {
        label: 'Turns to its move',
        hint: 'The body turns to face where it goes, else it strafes (the Fact turnsToMove)',
        kind: 'switch',
        get: () =>
          ctx.getControls().turnsToMove ?? ctx.getBody()?.config.turnToMoveDirection ?? false,
        set: () => {},
        onChange: (value) => {
          const turnsToMove = value === true;
          const own = ctx.getBody()?.config.turnToMoveDirection;
          ctx.setControls({ turnsToMove: turnsToMove === own ? null : turnsToMove }, true);
        },
      },
      getSwitch('isRunning', 'Run', 'The character’s run. Shift runs while held.'),
      getSwitch('isCrouching', 'Crouch', 'C crouches and stands up'),
      {
        type: 'button',
        title: 'Jump (J)',
        disabled: hasNoBody,
        onClick: () => ctx.getMotion()?.jump(),
      },
      getSlider(
        'dropHeight',
        'Drop from',
        'A landing’s speed: 6.5 m/s from 2.2 m, 9 m/s from 4.1 m',
        {
          min: 0.1,
          max: MAX_DROP_HEIGHT,
          step: 0.1,
          unit: 'm',
        }
      ),
      {
        type: 'button',
        title: 'Drop',
        disabled: hasNoBody,
        onClick: () => ctx.getMotion()?.drop(ctx.getControls().dropHeight),
      },
      { type: 'button', title: 'Start again', disabled: hasNoBody, onClick: ctx.restart },
    ],
  };
};
