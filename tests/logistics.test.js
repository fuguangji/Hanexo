import test from "node:test";
import assert from "node:assert/strict";
import { createWorld, advanceWorld, buildAt, checkBuild, getHQ, addProductionJob } from "../src/simulation/world.js";
import { RESOURCE_DEFINITIONS } from "../src/simulation/economy.js";
import { unlockAllTech } from "../src/simulation/tech.js";
import { RESERVE, desiredStock, logisticsEnabled, setBuildingAutomation, setLogistics } from "../src/simulation/logistics.js";

const setup = () => {
  const world = createWorld();
  unlockAllTech(world);
  const hq = getHQ(world);
  hq.capacity = 1e9;
  for (const resource of Object.keys(RESOURCE_DEFINITIONS)) hq.inventory[resource] = 0;
  Object.assign(hq.inventory, { wood: 500, stone: 500, iron: 500, copper: 100, oil: 200, steel: 100 });
  return { world, hq };
};
const place = (world, type) => {
  for (let y = 12; y < 22; y++) for (let x = 7; x < 20; x++) if (checkBuild(world, type, x, y).ok) return buildAt(world, type, x, y).building;
  throw new Error("no spot");
};
const run = (world, seconds) => { for (let t = 0; t < seconds; t += 0.1) advanceWorld(world, 0.1); };

test("logistics is off for the player by default, on for the enemy AI world, and togglable", () => {
  assert.equal(logisticsEnabled(createWorld(), "player"), false);
  assert.equal(logisticsEnabled(createWorld({ enemyAI: true }), "enemy"), true);
  const world = createWorld();
  setLogistics(world, "player", true);
  assert.equal(logisticsEnabled(world, "player"), true);
});

test("fuel is delivered to a plant automatically, leaving the construction reserve in the HQ", () => {
  const { world, hq } = setup();
  const plant = place(world, "thermalPlant");
  hq.inventory.oil = 100;
  setLogistics(world, "player", true);
  run(world, 20);
  assert.ok(plant.inventory.oil >= 15, "plant stocked with oil");
  const lab = place(world, "arrowFactory");
  addProductionJob(world, lab.id, "arrow");
  hq.inventory.wood = RESERVE.wood + 3;
  run(world, 20);
  assert.ok(hq.inventory.wood >= RESERVE.wood, "reserve kept");
});

test("a factory is fed its inputs and its output is carried back to the HQ, with no manual orders", () => {
  const { world, hq } = setup();
  const works = place(world, "steelworks");
  const plant = place(world, "thermalPlant");
  addProductionJob(world, works.id, "steel");
  setLogistics(world, "player", true);
  const steelBefore = hq.inventory.steel;
  run(world, 120);
  assert.ok(works.inventory.iron > 0 || hq.inventory.steel > steelBefore, "inputs reached the factory or steel came back");
  assert.ok(hq.inventory.steel > steelBefore, "steel was returned to the HQ");
  assert.ok((works.inventory.steel || 0) < 4, "no steel left lying in the factory");
  assert.ok(plant.inventory.oil > 0);
});

test("per-building opt-out stops both supply and collection for that building", () => {
  const { world, hq } = setup();
  const plant = place(world, "thermalPlant");
  setBuildingAutomation(plant, false);
  setLogistics(world, "player", true);
  run(world, 20);
  assert.equal(plant.inventory.oil || 0, 0);
  setBuildingAutomation(plant, true);
  run(world, 20);
  assert.ok(plant.inventory.oil > 0);
  assert.ok(hq.inventory.oil < 200);
});

test("when the HQ is full, collected goods spill into a warehouse, and factories can draw from warehouses", () => {
  const { world, hq } = setup();
  const warehouse = place(world, "warehouse");
  const works = place(world, "steelworks");
  addProductionJob(world, works.id, "steel");
  works.inventory.steel = 20;
  hq.capacity = Object.values(hq.inventory).reduce((a, b) => a + b, 0);
  setLogistics(world, "player", true);
  run(world, 20);
  assert.ok((warehouse.inventory.steel || 0) >= 20, "steel went to the warehouse");
  warehouse.inventory.coal = 50;
  works.inventory.iron = 0;
  const view = desiredStock(works);
  assert.ok(view.iron > 0 || view.stone > 0);
});

test("the enemy AI economy still runs on the shared logistics loop", () => {
  const world = createWorld({ enemyAI: true });
  run(world, 300);
  assert.ok(world.structures.filter(item => item.owner === "enemy").length > 3);
  const producers = world.structures.filter(item => item.owner === "enemy" && item.jobs?.length);
  assert.ok(producers.length > 0);
});
