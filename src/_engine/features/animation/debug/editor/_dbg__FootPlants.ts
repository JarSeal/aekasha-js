// p384 Phase 3's sync marker heuristic, p385 L32's contacts; moved here from
// devTools/animation/findSyncMarkers.ts by p383 Phase 4 (section 3), so the script and the
// animation editor's "Find the plants" share it
/**
 * Where a clip's feet plant and how long each is down, pure (import-free): from each foot's
 * positions over the clip, sampled at a frame rate with the root's travel in them, the markers of a
 * clip set (`footL`, `footR`) at each plant, and each foot's contacts. `findSyncMarkers.ts` samples
 * a GLB's clips for it, the animation editor a clip on the shown model.
 *
 * A foot is down where its height comes within a band of its lowest and its ground speed falls
 * under a share of its fastest (or a floor), for 2 frames or more. A contact is a plant (a step)
 * when the foot lands 10 cm or more from where its last contact ended, so a heel then toe, or a
 * settling shuffle, isn't one: its marker is the contact's first frame (a heel strike). A foot that
 * lifts under 3 cm over the clip never steps. A looping clip (named `…_Loop`) wraps: a contact
 * across its end starts where it starts, its root motion's travel taken off; the others don't, a
 * foot down at their start marked at 0 unless both are (a standing pose: a start's first step is
 * the lead foot's landing). Each contact runs from a plant's first frame to the last frame it's
 * down, a contact that isn't a plant extending the one before it when it starts within 0.1 s of its
 * end (else a contact of its own: a foot lifted and put back); a foot down throughout has one
 * contact over the whole clip, a loop's across its end where it runs on past it (its end before its
 * start). Test quality: look at the times and correct them by hand where the heuristic is off.
 */

/** A foot's height (m), ground speed (m/s) and ground position (x, z a frame, m) at each sampled
 * frame, and its travel over the clip (x, z: a loop's root motion). */
export type FootTrack = {
  heights: Float64Array;
  speeds: Float64Array;
  ground: Float64Array;
  travel: [number, number];
};

/** A marker of a clip set: a name at a time of the clip. */
export type FoundMarker = { name: string; time: number };

/** A foot's contact: its marker's name (`footL`, `footR`), and the seconds it's down from and
 * lifts at (a loop's end before its start: across its end). */
export type FoundContact = { name: string; start: number; end: number };

/** A contact of a clip set: its foot's bone (or role), and the seconds it's down from and lifts
 * at. */
export type FoundClipContact = { foot: string; start: number; end: number };

/** A notify of a clip set: a marker's name and time, at its foot's bone. */
export type FoundNotify = FoundMarker & { bone: string };

/** A clip's plants as markers, and its feet's contacts. */
export type ClipPlants = { markers: FoundMarker[]; contacts: FoundContact[] };

/** The feet's roles, for notifies and contacts that serve any rig with the roles. */
export const FOOT_ROLES = { footL: 'LEFT_FOOT', footR: 'RIGHT_FOOT' } as const;

/** The frame rate the heuristic samples at by default. */
export const FOOT_PLANTS_FPS = 60;

/** A contact that isn't a plant joins the one before within this gap (seconds). */
export const MAX_JOIN_GAP = 0.1;

/** A contact's height band over the foot's lowest: this share of its lift, at least 2 cm */
const HEIGHT_BAND = 0.2;
const MIN_HEIGHT_BAND = 0.02;
/** A contact's speed: under this share of the foot's fastest, or this floor (m/s) */
const SPEED_SHARE = 0.25;
const MIN_CONTACT_SPEED = 0.15;
/** A plant lands this far (m) or more from where the foot's last contact ended */
const MIN_STEP = 0.1;
/** A foot lifting less (m) over a clip never steps */
const MIN_LIFT = 0.03;
/** A contact's frames at least */
const MIN_CONTACT_FRAMES = 2;

/** Whether a clip loops, by its name (`…_Loop`): the heuristic's only way to tell. */
export const isLoopClipName = (name: string) => name.endsWith('_Loop');

/** The plants as a clip set's notifies, each with its foot's bone (or role). */
export const toFootNotifies = (
  markers: readonly FoundMarker[],
  feet: { footL: string; footR: string }
): FoundNotify[] =>
  markers.map(({ name, time }) => ({
    name,
    time,
    bone: name === 'footL' ? feet.footL : feet.footR,
  }));

/** The contacts as a clip set's, each with its foot's bone (or role). */
export const toFootContacts = (
  contacts: readonly FoundContact[],
  feet: { footL: string; footR: string }
): FoundClipContact[] =>
  contacts.map(({ name, start, end }) => ({
    foot: name === 'footL' ? feet.footL : feet.footR,
    start,
    end,
  }));

/**
 * A foot's track from its positions (x, y, z a sample; y up) at `frames + 1` samples `1 / fps`
 * apart: each frame's speed is its step to the next (a landing frame's the foot's stillness, not the
 * swing's last step into it), the travel the last sample's from the first.
 */
export const createFootTrack = (
  positions: Float64Array,
  frames: number,
  fps: number
): FootTrack => {
  const heights = new Float64Array(frames);
  const speeds = new Float64Array(frames);
  const ground = new Float64Array(frames * 2);
  const p = positions;
  for (let f = 0; f < frames; f++) {
    heights[f] = p[f * 3 + 1];
    ground[f * 2] = p[f * 3];
    ground[f * 2 + 1] = p[f * 3 + 2];
    const dx = p[(f + 1) * 3] - p[f * 3];
    const dz = p[(f + 1) * 3 + 2] - p[f * 3 + 2];
    speeds[f] = Math.sqrt(dx * dx + dz * dz) * fps;
  }
  const travel: [number, number] = [p[frames * 3] - p[0], p[frames * 3 + 2] - p[2]];
  return { heights, speeds, ground, travel };
};

/** A clip's frames sampled at a frame rate: its duration × the rate, rounded (1 at least), and one
 * more for a clip that doesn't loop (a loop's last is its first). */
export const getFootPlantFrames = (duration: number, fps: number, isLoop: boolean) =>
  Math.max(1, Math.round(duration * fps)) + (isLoop ? 0 : 1);

/** A foot's frames down as runs (each its first and last frame, a loop's last past its end when
 * it runs on past it), whether each is a plant (see the file comment), and the frames sampled */
const findContactRuns = (track: FootTrack, isLoop: boolean) => {
  const { heights, speeds, ground, travel } = track;
  const frames = heights.length;
  let low = Infinity;
  let high = -Infinity;
  let fastest = 0;
  for (let f = 0; f < frames; f++) {
    low = Math.min(low, heights[f]);
    high = Math.max(high, heights[f]);
    fastest = Math.max(fastest, speeds[f]);
  }
  const band = Math.max(MIN_HEIGHT_BAND, (high - low) * HEIGHT_BAND);
  const slow = Math.max(MIN_CONTACT_SPEED, fastest * SPEED_SHARE);
  const contact = Array.from(
    { length: frames },
    (_, f) => high - low < MIN_LIFT || (heights[f] <= low + band && speeds[f] <= slow)
  );
  if (!contact.some(Boolean)) return { runs: [], plants: [], frames };
  // Down throughout: a loop's (an idle) has no step, a ONCE clip's is down at its start
  if (contact.every(Boolean)) {
    return {
      runs: [[0, isLoop ? frames : frames - 1]] as [number, number][],
      plants: [!isLoop],
      frames,
    };
  }
  // The contacts: each its first and last frame (a loop's last may run on past its end)
  const runs: [number, number][] = [];
  for (let f = 0; f < frames; f++) {
    const before = isLoop ? contact[(f + frames - 1) % frames] : f > 0 && contact[f - 1];
    if (!contact[f] || before) continue;
    let length = 0;
    while (length < frames && contact[(f + length) % frames] && (isLoop || f + length < frames)) {
      length++;
    }
    if (length >= MIN_CONTACT_FRAMES) runs.push([f, f + length - 1]);
  }
  // A plant lands a step from where the last contact ended (a loop's last contact, before its
  // first, a travel back unless it ran on past the end)
  const plants = runs.map(([start], r) => {
    if (r === 0 && !isLoop) return true;
    const [, end] = runs[(r + runs.length - 1) % runs.length];
    const back = r === 0 && end < frames ? 1 : 0;
    const e = end % frames;
    const dx = ground[start * 2] - (ground[e * 2] - back * travel[0]);
    const dz = ground[start * 2 + 1] - (ground[e * 2 + 1] - back * travel[1]);
    return Math.sqrt(dx * dx + dz * dz) >= MIN_STEP;
  });
  return { runs, plants, frames };
};

/** The frames a foot's contacts start (see the file comment). */
export const findFootPlants = (track: FootTrack, isLoop: boolean) => {
  const { runs, plants } = findContactRuns(track, isLoop);
  return runs.filter((_, r) => plants[r]).map(([start]) => start);
};

/**
 * A foot's contacts as frames: each from a plant's first frame to its last down, the runs that
 * aren't plants after it within `maxGap` frames of its end joined to it (a loop's counted on from
 * its first plant, across its end; its ends may pass the frames sampled); a foot down throughout
 * one contact over the whole clip (a loop's to its frame count: its end).
 */
export const findFootContacts = (
  track: FootTrack,
  isLoop: boolean,
  maxGap: number
): [number, number][] => {
  const { runs, plants, frames } = findContactRuns(track, isLoop);
  if (!runs.length) return [];
  const first = Math.max(0, plants.indexOf(true));
  const contacts: [number, number][] = [];
  for (let k = 0; k < runs.length; k++) {
    const r = (first + k) % runs.length;
    // A run counted on past the loop's end, after the first plant
    const shift = isLoop && r < first ? frames : 0;
    const start = runs[r][0] + shift;
    const end = runs[r][1] + shift;
    const last = contacts[contacts.length - 1];
    if (plants[r] || !last || start - last[1] > maxGap) contacts.push([start, end]);
    else last[1] = end;
  }
  // Joined round a whole loop: down throughout
  for (const contact of contacts) {
    if (isLoop && contact[1] - contact[0] >= frames - 1) {
      contact[0] = 0;
      contact[1] = frames;
    }
  }
  return contacts;
};

/**
 * A clip's plants and contacts from its feet's tracks (the left foot's, then the right's), sampled
 * at `fps` over `duration` seconds: the markers and contacts named `footL` and `footR`, by time,
 * their times in seconds to 3 places.
 */
export const findClipPlants = (
  tracks: readonly [FootTrack, FootTrack],
  { duration, fps, isLoop }: { duration: number; fps: number; isLoop: boolean }
): ClipPlants => {
  const plants = tracks.map((track) => findFootPlants(track, isLoop));
  const frames = Math.round(duration * fps);
  // A frame's time, a loop's past its end wrapped (its last, the whole clip's end, kept)
  const toTime = (frame: number) =>
    +((isLoop && frame > frames ? frame - frames : frame) / fps).toFixed(3);
  const contacts = tracks
    .flatMap((track, foot) =>
      findFootContacts(track, isLoop, Math.round(MAX_JOIN_GAP * fps)).map(([start, end]) => ({
        name: foot ? 'footR' : 'footL',
        start: toTime(start),
        end: toTime(end),
      }))
    )
    .sort((a, b) => a.start - b.start);
  // Both feet down at a ONCE clip's start: a standing pose, not a step
  if (!isLoop && plants.every((frames) => frames[0] === 0)) {
    for (const frames of plants) frames.shift();
  }
  const markers = plants
    .flatMap((frames, foot) =>
      frames.map((frame) => ({ name: foot ? 'footR' : 'footL', time: +(frame / fps).toFixed(3) }))
    )
    .sort((a, b) => a.time - b.time);
  return { markers, contacts };
};
