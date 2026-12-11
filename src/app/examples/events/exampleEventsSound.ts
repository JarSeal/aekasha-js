import { createButton, getHUDRootCMP } from 'aekasha/ui';

// SOUND SYSTEM: replaced by the sound feature. This whole module is the stand-in: the events
// example's footstep blip on WebAudio (no sound asset, no dependency), behind a "Sound on"
// button. Every part the sound feature replaces is marked `// SOUND SYSTEM:` (search for it);
// the listener that calls `playBlip` (`exampleEvents.ts`' `footstep-sound` region) stays: the
// events are what the sound feature hears.

/** The loudest blip's gain (a notify's weight 1) */
const MAX_GAIN = 0.25;
const ATTACK_SECONDS = 0.005;
const DECAY_SECONDS = 0.09;
/** Each foot's pitch, Hz: the left a little higher, so the two are told apart */
const PITCHES: Record<string, number> = { footL: 150, footR: 125 };

/** The blips' sound: its context once the button turned it on, and whether it's on */
export type FootstepBlips = {
  /**
   * Plays a short blip for a foot's notify.
   * @param foot the notify's name (its pitch)
   * @param weight its clip's share of the pose, 0-1: the volume
   */
  playBlip: (foot: string, weight: number) => void;
  /** Closes the context and removes the button (the scene's exit) */
  dispose: () => void;
};

/**
 * Makes the "Sound on" button on the HUD and the blips it turns on: off until pressed, since a
 * browser starts audio only after a user's gesture.
 */
export const createFootstepBlips = (): FootstepBlips => {
  // SOUND SYSTEM: replaced by the sound feature's playback (its context and mixer, a sound asset
  // per footstep instead of an oscillator)
  let context: AudioContext | null = null;
  let isOn = false;

  // SOUND SYSTEM: replaced by the sound feature's autoplay unlock (its context resumed on the
  // page's first gesture), so the example needs no button
  const box = getHUDRootCMP().add({
    style: {
      // #hudRoot is a 0 × 0 box: placed against the viewport, above the example's text
      position: 'fixed',
      bottom: '116px',
      left: '50%',
      transform: 'translateX(-50%)',
    },
  });
  box.add(
    createButton({
      label: 'Sound on',
      size: 'sm',
      pressed: false,
      onPressedChange: (pressed) => {
        isOn = pressed;
        if (!pressed) return;
        context ??= new AudioContext();
        void context.resume();
      },
    }).cmp
  );

  return {
    playBlip: (foot, weight) => {
      if (!isOn || !context) return;
      const now = context.currentTime;
      const oscillator = context.createOscillator();
      oscillator.type = 'triangle';
      oscillator.frequency.value = PITCHES[foot] ?? 140;
      const gain = context.createGain();
      // SOUND SYSTEM: replaced by the sound feature's mixing and attenuation (the volume from the
      // notify's weight, and the listener's distance from the foot)
      gain.gain.setValueAtTime(0, now);
      gain.gain.linearRampToValueAtTime(MAX_GAIN * weight, now + ATTACK_SECONDS);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + ATTACK_SECONDS + DECAY_SECONDS);
      oscillator.connect(gain).connect(context.destination);
      oscillator.start(now);
      oscillator.stop(now + ATTACK_SECONDS + DECAY_SECONDS);
    },
    dispose: () => {
      isOn = false;
      void context?.close();
      context = null;
      box.remove();
    },
  };
};
