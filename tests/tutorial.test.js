import { test } from "node:test";
import assert from "node:assert/strict";
import { createWorld } from "../src/simulation/world.js";
import { TUTORIAL_STEPS, createTutorialProgress, advanceTutorial, markTutorial, skipTutorialStep } from "../src/simulation/tutorial.js";
import { createUnit } from "../src/simulation/combat.js";

test("tutorial starts at the select step and advances as the player acts", () => {
  const world = createWorld({ enemyAI: true });
  const progress = createTutorialProgress(world);
  assert.equal(advanceTutorial(progress, world).id, "select");

  world.selectedUnitIds = [world.units[0].id];
  assert.equal(advanceTutorial(progress, world).id, "move");

  world.units[0].x += 1;
  assert.equal(advanceTutorial(progress, world).id, "economy");
});

test("produce step completes once a new player unit exists", () => {
  const world = createWorld({ enemyAI: true });
  const progress = createTutorialProgress(world);
  progress.step = TUTORIAL_STEPS.findIndex(step => step.id === "produce");
  world.units.push(createUnit("u-test", "步兵", 1, 1, "player"));
  assert.equal(advanceTutorial(progress, world).id, "time");
});

test("time step needs both pause and speed to be used", () => {
  const world = createWorld({ enemyAI: true });
  const progress = createTutorialProgress(world);
  progress.step = TUTORIAL_STEPS.findIndex(step => step.id === "time");
  markTutorial(progress, "pause");
  assert.equal(advanceTutorial(progress, world).id, "time");
  markTutorial(progress, "speed");
  assert.equal(advanceTutorial(progress, world).id, "enemy");
});

test("skipping moves forward and stops at the final step", () => {
  const world = createWorld({ enemyAI: true });
  const progress = createTutorialProgress(world);
  for (let i = 0; i < 50; i++) skipTutorialStep(progress);
  assert.equal(progress.step, TUTORIAL_STEPS.length - 1);
  assert.equal(advanceTutorial(progress, world).id, "finish");
});
