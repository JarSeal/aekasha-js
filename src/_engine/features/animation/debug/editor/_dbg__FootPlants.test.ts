import { describe, expect, it } from 'vitest';
import {
  createFootTrack,
  findClipPlants,
  FOOT_ROLES,
  findFootContacts,
  findFootPlants,
  getFootPlantFrames,
  isLoopClipName,
  toFootContacts,
  toFootNotifies,
} from './_dbg__FootPlants';

// The heuristic on tracks made by hand; devTools/animation/findSyncMarkers.test.ts runs it on a
// GLB's clips through the script's sampling
describe("the feet's plants", () => {
  it('a contact shorter than 2 frames is none', () => {
    const heights = Float64Array.of(0.1, 0, 0.1, 0.1, 0, 0, 0.1);
    const speeds = Float64Array.of(2, 0, 2, 2, 0, 0, 2);
    const ground = Float64Array.from({ length: 14 }, (_, i) => (i % 2 ? 0 : i * 0.1));
    expect(findFootPlants({ heights, speeds, ground, travel: [0, 0] }, false)).toEqual([4]);
  });

  it("a contact near where the foot's last one ended isn't a step (a heel then toe)", () => {
    const heights = Float64Array.of(0, 0, 0.1, 0, 0, 0.1, 0.1, 0, 0);
    const speeds = Float64Array.of(0, 0, 0.5, 0, 0, 2, 2, 0, 0);
    // x: still at 0 through the brief lift, then a metre on
    const xs = [0, 0, 0.02, 0.02, 0.02, 0.5, 0.8, 1, 1];
    const ground = Float64Array.from(xs.flatMap((x) => [x, 0]));
    expect(findFootPlants({ heights, speeds, ground, travel: [0, 0] }, false)).toEqual([0, 7]);
    // Its contacts: the toe's joined to the heel's, within the gap; past it, one of its own
    const track = { heights, speeds, ground, travel: [0, 0] as [number, number] };
    expect(findFootContacts(track, false, 6)).toEqual([
      [0, 4],
      [7, 8],
    ]);
    expect(findFootContacts(track, false, 1)).toEqual([
      [0, 1],
      [3, 4],
      [7, 8],
    ]);
  });

  it("the plants as notifies, each at its foot's bone", () => {
    const markers = [
      { name: 'footL', time: 0.1 },
      { name: 'footR', time: 0.6 },
    ];
    expect(toFootNotifies(markers, { footL: 'foot_l', footR: 'foot_r' })).toEqual([
      { name: 'footL', time: 0.1, bone: 'foot_l' },
      { name: 'footR', time: 0.6, bone: 'foot_r' },
    ]);
    // --roles: any rig with a role map
    expect(toFootNotifies(markers, FOOT_ROLES).map(({ bone }) => bone)).toEqual([
      'LEFT_FOOT',
      'RIGHT_FOOT',
    ]);
    // --contacts --roles
    expect(toFootContacts([{ name: 'footR', start: 0.6, end: 0.1 }], FOOT_ROLES)).toEqual([
      { foot: 'RIGHT_FOOT', start: 0.6, end: 0.1 },
    ]);
  });

  it("a track from positions: each frame's speed its step to the next, the travel first to last", () => {
    // Three frames and the sample after: x on 0.1 a frame, the last still
    const positions = Float64Array.of(0, 0.2, 0, 0.1, 0.1, 0, 0.2, 0, 0, 0.2, 0, 0);
    const track = createFootTrack(positions, 3, 10);
    expect(Array.from(track.heights)).toEqual([0.2, 0.1, 0]);
    expect(Array.from(track.speeds).map((v) => +v.toFixed(6))).toEqual([1, 1, 0]);
    expect(Array.from(track.ground)).toEqual([0, 0, 0.1, 0, 0.2, 0]);
    expect(track.travel).toEqual([0.2, 0]);
    expect(getFootPlantFrames(1, 60, true)).toBe(60);
    expect(getFootPlantFrames(1, 60, false)).toBe(61);
    expect(getFootPlantFrames(0, 60, true)).toBe(1);
    expect(isLoopClipName('Walk_Fwd_Loop')).toBe(true);
    expect(isLoopClipName('Walk_Stop_L')).toBe(false);
  });

  it("a ONCE clip's standing start isn't a step; the markers and contacts by time, in seconds", () => {
    // 10 frames at 10 fps: the left foot down throughout, the right down for two frames, lifted,
    // and down half a metre on at frame 5
    const still = createFootTrack(new Float64Array(11 * 3), 10, 10);
    const right = new Float64Array(11 * 3);
    for (let f = 0; f <= 10; f++) {
      const isUp = f >= 3 && f < 5;
      right.set([0, isUp ? 0.1 : 0, f < 3 ? 0 : f < 5 ? (f - 2) * 0.2 : 0.5], f * 3);
    }
    const plants = findClipPlants([still, createFootTrack(right, 10, 10)], {
      duration: 1,
      fps: 10,
      isLoop: false,
    });
    expect(plants.markers).toEqual([{ name: 'footR', time: 0.5 }]);
    // Both down at the start: a standing pose, so only the right's landing is a step
    expect(plants.contacts).toEqual([
      { name: 'footL', start: 0, end: 0.9 },
      { name: 'footR', start: 0, end: 0.1 },
      { name: 'footR', start: 0.5, end: 0.9 },
    ]);
  });
});
