// p401 Phase 0's spike under Vitest's bench
// (`npx vitest bench --run --reporter=verbose devTools/bench/ikSpike.bench.ts`, the tables verbose):
// a solve of the robot arm's chain toward each of the seeded targets, ours against three's
// `CCDIKSolver` on a copy of the bones (`ikSpikeCases.ts`). Not in `yarn test`.
import { test } from 'vitest';
import {
  IK_SPIKE_DEFAULTS,
  createIkSpikeTargets,
  createOurSolver,
  createThreeSolver,
} from './ikSpikeCases';
import { readArmRigAsync } from './ikSpikeRig';

const rig = await readArmRigAsync();
const targets = createIkSpikeTargets(IK_SPIKE_DEFAULTS);
const ours = createOurSolver(rig);
const three = createThreeSolver(rig);
let next = 0;
/** The next target's offset, round the list */
const nextTarget = () => {
  next = (next + 1) % IK_SPIKE_DEFAULTS.targets;
  return next * 3;
};

for (const iterations of [4, 10, 20]) {
  test(`the robot arm, ${iterations} iterations`, async ({ bench }) => {
    await bench.compare(
      bench('ours (solveCcd)', () => ours.run(targets, nextTarget(), iterations, 0)),
      bench("three's CCDIKSolver (TRS in and out)", () =>
        three.run(targets, nextTarget(), iterations)
      )
    );
  });
}

test('ours to 1 mm (at most 100 iterations)', async ({ bench }) => {
  await bench('ours (solveCcd)', () => ours.run(targets, nextTarget(), 100, 0.001)).run();
});
