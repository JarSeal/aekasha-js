import { afterEach, expect, test } from 'vitest';
import { getSimulationStepIndex, setSimulationStepSource } from './SimulationStep';

afterEach(() => setSimulationStepSource(null));

test("the simulation's step index: its source's, else -1", () => {
  expect(getSimulationStepIndex()).toBe(-1);
  let index = 41;
  setSimulationStepSource(() => index);
  expect(getSimulationStepIndex()).toBe(41);
  index = -1;
  expect(getSimulationStepIndex()).toBe(-1);
});
