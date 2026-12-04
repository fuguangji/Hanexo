import test from "node:test";
import assert from "node:assert/strict";
import { createWorld, advanceWorld, buildAt, checkBuild, addProductionJob, adjustProductionAllocation, getHQ, createTransferOrder } from "../src/simulation/world.js";
import { BUILDING_ORDER, RECIPES, RESOURCE_DEFINITIONS } from "../src/simulation/economy.js";
import {
  POLICIES, POLICY_SLOTS, TECH_NODES, acceptsResource, buildingLockReason, generatorSpec, isBuildingUnlocked,
  policyStatus, powerFactor, productionProfile, setPolicy, techStatus, unlockAllTech, unlockTech
} from "../src/simulation/tech.js";

const rich = (unlock = true) => {
  const world = createWorld();
  if (unlock) unlockAllTech(world);
  const hq = getHQ(world);
  hq.capacity = 1e9;
  for (const resource of Object.keys(RESOURCE_DEFINITIONS)) hq.inventory[resource] = 5000;
  return world;
};
const place = (world, type, x, y) => {
  const result = buildAt(world, type, x, y);
  assert.equal(result.ok, true, `${type}: ${result.reason}`);
  return result.building;
};
const run = (world, seconds) => { for (let i = 0; i < seconds * 10; i++) advanceWorld(world, 0.1); };

test("every buildable building is unlocked by exactly one tech node", () => {
  const owners = {};
  for (const node of TECH_NODES) for (const type of node.unlocks) owners[type] = (owners[type] || 0) + 1;
  for (const type of BUILDING_ORDER) assert.equal(owners[type], 1, type);
  assert.equal(Object.keys(owners).length, BUILDING_ORDER.length);
});

test("a new game only has warehouses and common mines", () => {
  const world = createWorld();
  const open = BUILDING_ORDER.filter(type => isBuildingUnlocked(world, type));
  assert.deepEqual(open.sort(), ["commonMine", "warehouse"]);
  const blocked = checkBuild(world, "thermalPlant", 10, 6);
  assert.equal(blocked.ok, false);
  assert.match(blocked.reason, /石油（電）/);
  assert.match(buildingLockReason(world, "hiTechFactory"), /高科技飛機/);
});

test("the upgrade route follows the design table order", () => {
  const world = rich(false);
  assert.equal(unlockTech(world, "copper").ok, false); // 跳關
  const order = ["oil", "iron", "copper", "steel"];
  for (const id of order) assert.equal(unlockTech(world, id).ok, true, id);
  assert.equal(techStatus(world, "missile"), "locked");
  assert.equal(unlockTech(world, "missile").ok, false);
  assert.equal(unlockTech(world, "cooling").ok, true);
  assert.equal(unlockTech(world, "missile").ok, false, "導彈需要冷凍與電池兩條支線");
  assert.equal(unlockTech(world, "battery").ok, true);
  assert.equal(techStatus(world, "missile"), "available");
  for (const id of ["missile", "research", "nuclear", "jet", "uraniumShell", "atomBomb"]) assert.equal(unlockTech(world, id).ok, true, id);
  assert.equal(unlockTech(world, "hiTech").ok, false, "高科技飛機需要先有轟炸機");
  assert.equal(unlockTech(world, "bomber").ok, true);
  assert.equal(unlockTech(world, "hiTech").ok, true);
  assert.equal(isBuildingUnlocked(world, "reconFactory"), true);
});

test("bomber needs both the nuclear and the jet branch", () => {
  const world = rich(false);
  for (const id of ["oil", "iron", "copper", "steel", "cooling", "battery", "missile", "research", "jet", "atomBomb"]) unlockTech(world, id);
  assert.equal(unlockTech(world, "bomber").ok, false);
  unlockTech(world, "nuclear"); unlockTech(world, "uraniumShell");
  assert.equal(unlockTech(world, "bomber").ok, true);
});

test("unlocking spends the cost from the HQ and refuses when short", () => {
  const world = createWorld();
  const hq = getHQ(world);
  const before = { wood: hq.inventory.wood, stone: hq.inventory.stone };
  assert.equal(unlockTech(world, "oil").ok, true);
  assert.equal(hq.inventory.wood, before.wood - 60);
  assert.equal(hq.inventory.stone, before.stone - 40);
  unlockTech(world, "iron"); unlockTech(world, "copper");
  const poor = unlockTech(world, "steel");
  assert.equal(poor.ok, false);
  assert.match(poor.reason, /銅/);
  assert.equal(techStatus(world, "steel"), "available");
});

test("unlocked buildings can be placed, locked ones are refused with the tech name", () => {
  const world = createWorld();
  assert.equal(buildAt(world, "thermalPlant", 10, 6).ok, false);
  unlockTech(world, "oil");
  assert.equal(buildAt(world, "thermalPlant", 10, 6).ok, true);
});

test("all 28 policies are listed: 17 take effect, 11 are recorded as pending", () => {
  assert.equal(POLICIES.length, 28);
  assert.equal(POLICIES.filter(policy => policy.implemented).length, 17);
  for (const policy of POLICIES.filter(item => !item.implemented)) assert.ok(policy.pending, policy.id);
  assert.equal(new Set(POLICIES.map(policy => policy.id)).size, 28);
});

test("policies cost tech points, need the tech, respect the slot limit and can be turned off", () => {
  const world = createWorld();
  const hq = getHQ(world);
  assert.equal(setPolicy(world, "powerRevolution", true).ok, false, "科技未解鎖");
  unlockTech(world, "oil");
  assert.equal(setPolicy(world, "powerRevolution", true).ok, false, "技術點不足");
  hq.inventory.techPoints = 100;
  assert.equal(setPolicy(world, "powerRevolution", true).ok, true);
  assert.equal(hq.inventory.techPoints, 95);
  assert.equal(policyStatus(world, "powerRevolution"), "active");
  assert.equal(setPolicy(world, "bruteForce", true).ok, false, "尚未生效的政策不能啟用");
  assert.equal(policyStatus(world, "bruteForce"), "pending");
  assert.equal(setPolicy(world, "powerRevolution", false).ok, true);
  assert.equal(world.tech.policies.length, 0);
  assert.equal(hq.inventory.techPoints, 95, "停用不退還");

  const full = rich();
  const ids = POLICIES.filter(policy => policy.implemented).slice(0, POLICY_SLOTS + 1).map(policy => policy.id);
  ids.slice(0, POLICY_SLOTS).forEach(id => assert.equal(setPolicy(full, id, true).ok, true, id));
  const over = setPolicy(full, ids[POLICY_SLOTS], true);
  assert.equal(over.ok, false);
  assert.match(over.reason, /欄位已滿/);
});

test("generator policies change output, fuel and coolant", () => {
  const world = rich();
  const thermal = { output: 12, fuel: "oil", rate: 0.4 };
  const nuclear = { output: 48, fuel: "uranium", rate: 0.05 };
  assert.deepEqual(generatorSpec(world, "thermalPlant", thermal), { output: 12, fuel: "oil", rate: 0.4, coolant: 0, tech: 0, steel: 0 });
  setPolicy(world, "powerRevolution", true);
  assert.equal(generatorSpec(world, "thermalPlant", thermal).output, 6);
  setPolicy(world, "steelAge", true);
  assert.equal(generatorSpec(world, "thermalPlant", thermal).output, 3, "兩項 -50% 相乘");
  setPolicy(world, "biomass", true);
  const biomass = generatorSpec(world, "thermalPlant", thermal);
  assert.equal(biomass.fuel, "wood");
  assert.equal(biomass.rate, 0.8);
  assert.equal(generatorSpec(world, "nuclearPlant", nuclear).fuel, "uranium");
  setPolicy(world, "powerRevolution", false); setPolicy(world, "steelAge", false);
  setPolicy(world, "thermalBoost", true);
  const boosted = generatorSpec(world, "thermalPlant", thermal);
  assert.equal(boosted.output, 12 * 2.5);
  assert.equal(boosted.coolant, boosted.rate);
  setPolicy(world, "supercritical", true);
  const hot = generatorSpec(world, "nuclearPlant", nuclear);
  assert.equal(hot.output, 96);
  assert.equal(hot.coolant, 0.05);
});

test("biomass renames the thermal plant, swaps its fuel and burns wood", () => {
  const world = rich();
  const plant = place(world, "thermalPlant", 10, 6);
  const mine = place(world, "metalMine", 20, 5);
  assert.equal(plant.label, "火力發電廠");
  setPolicy(world, "biomass", true);
  assert.equal(plant.label, "生質能電廠");
  assert.equal(place(world, "thermalPlant", 11, 6).label, "生質能電廠");
  assert.equal(acceptsResource(world, "thermalPlant", "oil"), false);
  assert.equal(acceptsResource(world, "thermalPlant", "wood"), true);
  assert.equal(createTransferOrder(world, "hq-player", plant.id, "oil", 5).ok, false);
  assert.equal(createTransferOrder(world, "hq-player", plant.id, "wood", 50).ok, true);
  run(world, 30);
  plant.inventory.wood = 50;
  mine.inventory = {};
  run(world, 5);
  assert.ok(plant.inventory.wood < 50, "木頭被燃燒");
  assert.ok(world.power.capacity >= 12);
});

test("power revolution and steel age turn generation into tech points and steel", () => {
  const world = rich();
  const plant = place(world, "thermalPlant", 10, 6);
  const mine = place(world, "metalMine", 20, 5);
  plant.inventory.oil = 300;
  setPolicy(world, "powerRevolution", true);
  setPolicy(world, "steelAge", true);
  run(world, 60);
  assert.ok(mine.inventory.iron > 0 || mine.inventory.copper > 0 || mine.blockedReason !== undefined);
  assert.ok((plant.inventory.techPoints || 0) > 0, "技術點");
  assert.ok((plant.inventory.steel || 0) > 0, "鋼");
  assert.ok(plant.inventory.steel > plant.inventory.techPoints, "30% > 10%");
});

test("thermal boost needs coolant and reports it when missing", () => {
  const world = rich();
  const plant = place(world, "thermalPlant", 10, 6);
  plant.inventory.oil = 100;
  setPolicy(world, "thermalBoost", true);
  run(world, 1);
  assert.equal(plant.blockedReason, "缺少冷凍劑");
  plant.inventory.coolant = 50;
  run(world, 1);
  assert.equal(plant.blockedReason, null);
  assert.equal(world.power.capacity, 30);
});

test("extraction policies: re-exploration adds oil, slag reuse adds stone, both raise power use", () => {
  const world = rich();
  assert.equal(powerFactor(world, "metalMine"), 1);
  setPolicy(world, "reexplore", true);
  assert.equal(powerFactor(world, "metalMine"), 2);
  setPolicy(world, "slagReuse", true);
  assert.equal(powerFactor(world, "metalMine"), 4);
  const plant = place(world, "thermalPlant", 10, 6);
  plant.inventory.oil = 300;
  const mine = place(world, "metalMine", 20, 5);
  run(world, 40);
  assert.ok((mine.inventory.iron || 0) > 5);
  assert.ok((mine.inventory.oil || 0) > 0, "額外石油");
  assert.ok((mine.inventory.stone || 0) > 0, "額外石頭");
  assert.ok(mine.inventory.oil < mine.inventory.iron * 0.2, "約為產量 10%");
});

test("factory policies change speed, power, recipes and yields", () => {
  const world = rich();
  const arrow = place(world, "arrowFactory", 10, 6);
  const steel = place(world, "steelworks", 12, 6);
  const lab = place(world, "researchLab", 14, 6);
  const battery = place(world, "batteryFactory", 16, 6);
  const base = id => RECIPES[id];
  assert.equal(productionProfile(world, arrow, base("arrow")).speed, 1);
  setPolicy(world, "electroplating", true);
  assert.equal(productionProfile(world, arrow, base("arrow")).speed, 1.5);
  assert.deepEqual(productionProfile(world, arrow, base("arrow")).inputs, base("arrow").inputs, "耗料不變");
  assert.equal(powerFactor(world, "arrowFactory"), 2);

  setPolicy(world, "compositeSteel", true);
  const composite = productionProfile(world, steel, base("steel"));
  assert.equal(composite.inputs.stone, 2);
  assert.equal(composite.outputs.steel, 3);

  assert.deepEqual(productionProfile(world, lab, base("research")).inputs, { uranium: 1 });
  setPolicy(world, "circuitResearch", true);
  assert.deepEqual(productionProfile(world, lab, base("research")).inputs, { copper: 3 });
  assert.equal(acceptsResource(world, "researchLab", "uranium"), false);
  assert.equal(acceptsResource(world, "researchLab", "copper"), true);

  setPolicy(world, "secondRevolution", true);
  const second = productionProfile(world, battery, base("batteryCopperIron"));
  assert.equal(second.speed, 2);
  assert.equal(second.outputs.techPoints, 0.5);
  assert.equal(powerFactor(world, "batteryFactory"), 3);
});

test("a research lab with circuit research turns copper into tech points", () => {
  const world = rich();
  const plant = place(world, "thermalPlant", 10, 6);
  plant.inventory.oil = 300;
  const lab = place(world, "researchLab", 14, 6);
  setPolicy(world, "circuitResearch", true);
  lab.inventory = { copper: 9 };
  addProductionJob(world, lab.id, "research");
  for (let i = 0; i < 8; i++) adjustProductionAllocation(world, lab.id, "research", 10);
  run(world, 60);
  assert.ok((lab.inventory.techPoints || 0) >= 2);
  assert.ok((lab.inventory.copper || 0) < 9);
  assert.equal(lab.inventory.uranium || 0, 0);
});

test("flight computer halves capacity and multiplies tech output with the second revolution", () => {
  const world = rich();
  const hiTech = place(world, "hiTechFactory", 10, 6);
  const recipe = RECIPES.highAltFighter;
  setPolicy(world, "flightComputer", true);
  const alone = productionProfile(world, hiTech, recipe);
  assert.equal(alone.speed, 0.5);
  assert.equal(alone.outputs.techPoints, 0.5);
  setPolicy(world, "secondRevolution", true);
  assert.equal(productionProfile(world, hiTech, recipe).outputs.techPoints, 2);
});

test("waste recovery and production chain boost only apply to adjacent buildings", () => {
  const world = rich();
  const near = place(world, "batteryFactory", 10, 6);
  const far = place(world, "batteryFactory", 30, 6);
  const jet = place(world, "jetFactory", 12, 6);
  const farJet = place(world, "jetFactory", 36, 22);
  const airfield = place(world, "airfield", 12, 8);
  const missile = place(world, "airMissileFactory", 13, 9);
  const battery = RECIPES.batteryCopperIron;

  setPolicy(world, "wasteRecovery", true);
  const boosted = productionProfile(world, near, battery);
  assert.equal(boosted.outputs.battery, battery.outputs.battery * 2);
  assert.ok(Math.abs(boosted.inputs.copper - 1.2) < 1e-9);
  const alone = productionProfile(world, far, battery);
  assert.equal(alone.outputs.battery, battery.outputs.battery);
  assert.equal(alone.inputs.copper, 1);

  setPolicy(world, "chainBoost", true);
  assert.equal(productionProfile(world, jet, RECIPES.jet).speed, 2);
  assert.equal(productionProfile(world, missile, RECIPES.airMissile).speed, 2);
  assert.equal(productionProfile(world, farJet, RECIPES.jet).speed, 1);
  assert.ok(Math.abs(productionProfile(world, jet, RECIPES.jet).inputs.steel - 1) < 1e-9, "與廢液回收同開：消耗 -50%");
});
