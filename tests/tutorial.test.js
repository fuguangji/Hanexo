import test from "node:test";
import assert from "node:assert/strict";
import { createWorld, advanceWorld, buildAt, createTransferOrder, getHQ, issueMove } from "../src/simulation/world.js";
import { trainUnit } from "../src/simulation/combat.js";
import { unlockTech } from "../src/simulation/tech.js";
import {
  DUMMY_ID, TUTORIAL_STEPS, advanceTutorial, createTutorial, getTutorialView, reportTutorialEvent, skipTutorialStep
} from "../src/simulation/tutorial.js";

const fresh = () => { const world = createWorld({ enemyAI: true }); createTutorial(world); return world; };
const run = (world, seconds) => { for (let i = 0; i < Math.round(seconds * 10); i++) advanceWorld(world, 0.1); };
const currentId = world => getTutorialView(world).step?.id;

test("tutorial world has no enemy AI and a non-hostile training dummy on open ground", () => {
  const world = fresh();
  assert.equal(world.ai, null);
  const dummy = world.units.find(unit => unit.id === DUMMY_ID);
  assert.ok(dummy, "要有訓練標靶");
  assert.equal(dummy.owner, "enemy");
  assert.equal(world.cells[dummy.y][dummy.x].terrain, "plain");
  assert.equal(currentId(world), "select");
  // 標靶不會還擊：即使我方單位站在旁邊。
  const player = world.units.find(unit => unit.owner === "player");
  const hp = player.hp;
  Object.assign(player, { x: dummy.x - 1, y: dummy.y });
  player.damage = 0;
  run(world, 30);
  assert.equal(player.hp, hp);
});

test("steps are unique, ordered and every step has a target selector and instructions", () => {
  const ids = TUTORIAL_STEPS.map(step => step.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const step of TUTORIAL_STEPS) {
    assert.ok(step.title && step.body, `${step.id} 缺少標題或說明`);
    assert.equal(typeof step.target, "string", `${step.id} 缺少高亮目標`);
    assert.equal(typeof step.done, "function");
  }
});

test("a full run through every step finishes the tutorial", () => {
  const world = fresh();

  world.selectedUnitIds = ["u-1"];
  assert.equal(advanceTutorial(world), true);
  assert.equal(currentId(world), "move");

  assert.equal(issueMove(world, ["u-1"], 9, 12), true);
  run(world, 3);
  advanceTutorial(world);
  assert.equal(currentId(world), "camera");

  reportTutorialEvent(world, "camera");
  assert.equal(currentId(world), "mine");

  const mine = buildAt(world, "commonMine", 6, 12);
  assert.equal(mine.ok, true, mine.reason);
  advanceTutorial(world);
  assert.equal(currentId(world), "tech");

  assert.equal(unlockTech(world, "oil").ok, true);
  advanceTutorial(world);
  assert.equal(currentId(world), "plant");

  const plant = buildAt(world, "thermalPlant", 7, 20);
  assert.equal(plant.ok, true, plant.reason);
  advanceTutorial(world);
  assert.equal(currentId(world), "fuel");

  const transfer = createTransferOrder(world, getHQ(world).id, plant.building.id, "oil", 5);
  assert.equal(transfer.ok, true, transfer.reason);
  advanceTutorial(world);
  assert.equal(currentId(world), "train");

  assert.equal(trainUnit(world, "player").ok, true);
  advanceTutorial(world);
  assert.equal(currentId(world), "pause");

  reportTutorialEvent(world, "paused");
  assert.equal(currentId(world), "fast");
  reportTutorialEvent(world, "fast");
  assert.equal(currentId(world), "slow");
  reportTutorialEvent(world, "slow");
  assert.equal(currentId(world), "combat");

  world.units = world.units.filter(unit => unit.id !== DUMMY_ID);
  advanceTutorial(world);
  const view = getTutorialView(world);
  assert.equal(view.finished, true);
  assert.equal(view.index, view.total);
  assert.equal(view.step, null);
});

test("doing things out of order does not stall the tutorial", () => {
  const world = fresh();
  assert.equal(unlockTech(world, "oil").ok, true);
  assert.equal(buildAt(world, "commonMine", 6, 12).ok, true);
  reportTutorialEvent(world, "camera");
  // 還停在第一步（沒選單位），但選了之後會一路跳到尚未做的那一步。
  assert.equal(currentId(world), "select");
  world.selectedUnitIds = ["u-1"];
  advanceTutorial(world);
  assert.equal(currentId(world), "move");
  issueMove(world, ["u-1"], 9, 12);
  run(world, 3);
  advanceTutorial(world);
  assert.equal(currentId(world), "plant", "鏡頭、礦井、科技都已完成，直接跳到發電廠");
});

test("events are idempotent and skipping advances exactly one step", () => {
  const world = fresh();
  assert.equal(reportTutorialEvent(world, "paused"), false, "目前不是暫停步驟，只記錄不推進");
  assert.equal(reportTutorialEvent(world, "paused"), false);
  assert.equal(world.tutorial.flags.filter(flag => flag === "paused").length, 1);
  assert.equal(skipTutorialStep(world), true);
  assert.equal(currentId(world), "move");
});

test("skipping past the end is a no-op and worlds without a tutorial are unaffected", () => {
  const world = fresh();
  for (let i = 0; i < TUTORIAL_STEPS.length + 3; i++) skipTutorialStep(world);
  // 跳過全部後，只剩被事件旗標或世界狀態擋住的步驟不再前進。
  assert.ok(getTutorialView(world).index <= TUTORIAL_STEPS.length);
  const plain = createWorld({ enemyAI: true });
  assert.equal(getTutorialView(plain), null);
  assert.equal(advanceTutorial(plain), false);
  assert.equal(reportTutorialEvent(plain, "paused"), false);
  assert.equal(skipTutorialStep(plain), false);
  assert.ok(plain.units.every(unit => unit.id !== DUMMY_ID));
});
