**Title:** A dynamic character with a radius of 0.375 m or less never stands on the ground: the default floor sensor hangs above it

Status: open
Category: Characters
Found: 2026-12-16, p386 Phase 6 section 4 (the armed character example: a 1.8 m mannequin of radius 0.3 slid on after every move)
Our workaround: the app's slim characters set `groundDetectorOffset` to 0.6 × their radius (0.18 for a radius of 0.3)

## What happens

A dynamic character made with a small `radius` and no `groundDetectorOffset` stands on the floor
and looks right, but its controller never finds the ground: `isGrounded` stays false and its state
is `FALL` from the start. Nothing warns. Once it has moved, it keeps sliding at full speed, and it
can't jump.

Measured in a Rapier test on `MAIN_THREAD` (a scratch test: flat ground with friction 2, each
character at rest for 3 s, moved along +x for 2 s, let go for 2 s, then told to jump):

| `height` | `radius` | `groundDetectorOffset` | At rest | Slides after the move, in 2 s | Jumps |
| -------- | -------- | ---------------------- | ------- | ----------------------------- | ----- |
| 1.6      | 0.5      | 0.3 (default)          | `IDLE`  | 0.56 m                        | yes   |
| 1.8      | 0.4      | 0.3 (default)          | `IDLE`  | 0.56 m                        | yes   |
| 1.8      | 0.38     | 0.3 (default)          | `IDLE`  | 0.56 m                        | yes   |
| 1.8      | 0.37     | 0.3 (default)          | `FALL`  | 7.40 m, never slowing         | no    |
| 1.8      | 0.3      | 0.3 (default)          | `FALL`  | 7.40 m, never slowing         | no    |
| 1        | 0.15     | 0.3 (default)          | `FALL`  | 7.40 m, never slowing         | no    |
| 1.8      | 0.3      | 0.18                   | `IDLE`  | 0.56 m                        | yes   |
| 1        | 0.15     | 0.09                   | `IDLE`  | 0.56 m                        | yes   |

## Why

The floor sensor is a ball whose size follows the body and whose place doesn't
(`CharacterBodyPlans.ts`' `HUMANOID_CAPSULE`):

- its radius is `radius × groundDetectorRadius` (0.8 by default);
- its centre is `groundDetectorOffset` above the body's bottom, in metres (0.3 by default).

So its lowest point is `groundDetectorOffset − 0.8 × radius` above the body's bottom. At the default
radius of 0.5 that's 0.1 m below it, into the floor. At 0.375 it's level with the floor, and at 0.3
it's 0.06 m above it, so it never touches.

The option's descriptions (the config schema's, the state window's hint) give its default and its
unit, not that it has to follow the radius.

## What a fix needs

A default that follows the body: 0.6 × `radius` when the config gives no `groundDetectorOffset`. It's
0.3 at the default radius of 0.5, so a character of that radius doesn't change, and it's the value
every slim character in the app already sets by hand (0.18 at 0.3, 0.09 at 0.15).

- A character of another radius that leaves the offset out does change: under 0.5 its sensor reaches
  further below its bottom than today (0.08 m instead of 0.02 at 0.4), over 0.5 less far. The path
  hashes of the gym, `topDownTestScene` and the character course (`yarn verify:scenes`) show which
  of the app's move.
- The default is a plain number in `DEFAULT_CONFIG`, which the Create form, the JSON schema's text
  and the debugger's "Copy changes" read: each needs the resolved value or the rule.
- An offset given by hand can still leave the sensor above the floor, so the debug environment
  should warn when `groundDetectorOffset` is at least `radius × groundDetectorRadius`.

Then the app's characters can drop their own `groundDetectorOffset`.
