import test from "node:test";
import assert from "node:assert/strict";
import { createWorld, advanceWorld, buildAt, checkBuild, getHQ } from "../src/simulation/world.js";
import { BUILDING_DEFINITIONS, RECIPES, RESOURCE_DEFINITIONS } from "../src/simulation/economy.js";
import { UNIT_CAP, createUnit, damageEntity, producibleUnits, startUnitProduction, supplyUsed, unitCount } from "../src/simulation/combat.js";
import { UNIT_TYPES, normalizeLoadout, unitCost, unitLabel, unitStats } from "../src/data/units.js";
import { unlockAllTech, isBuildingUnlocked } from "../src/simulation/tech.js";
import { PLAN, EXTRA } from "../src/data/ai-plan.js";

const rich = () => {
  const world = createWorld();
  unlockAllTech(world);
  const hq = getHQ(world);
  hq.capacity = 1e9;
  for (const resource of Object.keys(RESOURCE_DEFINITIONS)) hq.inventory[resource] = 5000;
  return world;
};
const placeFree = (world, type) => {
  for (let y = 20; y < 30; y++) for (let x = 10; x < 40; x++) if (checkBuild(world, type, x, y).ok) return buildAt(world, type, x, y).building;
  throw new Error("no free cell");
};
const run = (world, seconds) => { for (let t = 0; t < seconds - 1e-9; t += 0.1) advanceWorld(world, 0.1); };
const powered = world => { const plant = placeFree(world, "thermalPlant"); plant.inventory.oil = 5000; return plant; };

test("unit table is complete and unit factories only reference known units", () => {
  for (const [kind, unit] of Object.entries(UNIT_TYPES)) {
    assert.ok(unit.hp > 0 && unit.damage > 0 && unit.range > 0 && unit.cooldown > 0 && unit.speed > 0 && unit.supply >= 1 && unit.seconds > 0, kind);
    for (const resource of Object.keys(unit.cost)) assert.ok(RESOURCE_DEFINITIONS[resource], `${kind} cost ${resource}`);
  }
  const factories = Object.entries(BUILDING_DEFINITIONS).filter(([, definition]) => definition.units);
  assert.ok(factories.length >= 2);
  for (const [type, definition] of factories) {
    assert.equal(definition.category, "military");
    for (const kind of definition.units) assert.ok(UNIT_TYPES[kind], `${type} → ${kind}`);
  }
  assert.deepEqual(producibleUnits("hq"), ["infantry"]);
  assert.equal(unitLabel("assault", "enemy"), UNIT_TYPES.assault.enemyLabel);
});

test("createUnit takes its stats from the unit kind", () => {
  const tank = createUnit("t", "戰車", 1, 1, "player", "heavyTank");
  assert.equal(tank.hp, 650, "500 chassis + heavy plate 150");
  assert.equal(tank.armor, 5);
  assert.equal(tank.supply, 4);
  assert.equal(createUnit("i", "步兵", 1, 1).kind, "infantry");
});

test("unit factories need tech, and the new tech nodes gate them", () => {
  const world = createWorld();
  assert.equal(isBuildingUnlocked(world, "barracks"), false);
  assert.equal(isBuildingUnlocked(world, "tankFactory"), false);
  unlockAllTech(world);
  assert.equal(isBuildingUnlocked(world, "barracks"), true);
  assert.equal(isBuildingUnlocked(world, "tankFactory"), true);
});

test("a factory builds the unit it is asked for, paid from HQ stock, and the unit spawns next to it", () => {
  const world = rich();
  powered(world);
  const barracks = placeFree(world, "barracks");
  const hq = getHQ(world);
  const before = { ...hq.inventory };
  const stats = UNIT_TYPES.sniper;
  assert.equal(startUnitProduction(world, barracks.id, "sniper").ok, true);
  for (const [resource, amount] of Object.entries(stats.cost)) assert.equal(hq.inventory[resource], before[resource] - amount);
  assert.equal(startUnitProduction(world, barracks.id, "assault").ok, false, "one at a time");
  const units = unitCount(world, "player");
  run(world, stats.seconds + 2);
  assert.equal(unitCount(world, "player"), units + 1);
  const made = world.units.at(-1);
  assert.equal(made.kind, "sniper");
  assert.equal(made.range, stats.range);
  assert.equal(barracks.training, null);
  assert.ok(Math.abs(made.x - barracks.x) <= 4 && Math.abs(made.y - barracks.y) <= 4);
});

test("factories refuse foreign units, missing stock and a full army", () => {
  const world = rich();
  const barracks = placeFree(world, "barracks");
  assert.match(startUnitProduction(world, barracks.id, "heavyTank").reason, /無法生產/);
  const hq = getHQ(world);
  hq.inventory.copper = 0;
  const poor = startUnitProduction(world, barracks.id, "sniper");
  assert.equal(poor.ok, false);
  assert.match(poor.reason, /庫存不足/);
  hq.inventory.copper = 100;
  for (let i = 0; i < UNIT_CAP; i++) world.units.push(createUnit(`f-${i}`, "x", 20, 20, "player"));
  assert.match(startUnitProduction(world, barracks.id, "assault").reason, /上限/);
});

test("heavier units take more of the supply cap, including while being built", () => {
  const world = rich();
  const tanks = placeFree(world, "tankFactory");
  const before = supplyUsed(world, "player");
  startUnitProduction(world, tanks.id, "heavyTank");
  assert.equal(supplyUsed(world, "player"), before + 4);
});

test("production stalls without power and speeds up as power returns", () => {
  const world = rich();
  const barracks = placeFree(world, "barracks");
  startUnitProduction(world, barracks.id, "assault");
  run(world, 3);
  assert.equal(world.powers.player.satisfaction <= 1, true);
  const idle = barracks.training.progress;
  assert.ok(idle > 0, "no demand yet, so the grid is not short");
  const plant = powered(world);
  plant.inventory.oil = 0;
  run(world, 2);
  assert.ok(world.powers.player.demand > 0 && world.powers.player.satisfaction === 0, "demand with no fuel");
  const stalled = barracks.training.progress;
  run(world, 2);
  assert.equal(barracks.training.progress, stalled);
  assert.equal(barracks.blockedReason, "電力不足");
  plant.inventory.oil = 100;
  run(world, 2);
  assert.ok(barracks.training.progress > stalled);
});

test("combat respects unit kind: armor blunts weak hits and long range outreaches short", () => {
  const world = rich();
  const tank = createUnit("a", "戰車", 20, 20, "player", "heavyTank");
  world.units.push(tank);
  damageEntity(world, tank, 6, 0);
  assert.equal(tank.hp, 650 - 1, "6 damage vs armor 5 leaves the minimum 1");
  const sniper = createUnit("b", "狙擊手", 10, 25, "player", "sniper");
  const grunt = createUnit("c", "敵", 17, 25, "enemy");
  world.units.push(sniper, grunt);
  run(world, 3);
  assert.ok(grunt.hp < UNIT_TYPES.infantry.hp, "the sniper hits from 7 tiles");
  assert.equal(sniper.hp, sniper.maxHp, "the infantry cannot reply from 7 tiles");
});

test("enemy AI plan includes unit factories and the enemy fields them", () => {
  const types = new Set([...PLAN, ...EXTRA].map(entry => entry.type));
  assert.ok(types.has("barracks"));
  const world = createWorld({ enemyAI: true });
  const hq = world.structures.find(item => item.id === "hq-enemy");
  hq.capacity = 1e9;
  for (const resource of Object.keys(RESOURCE_DEFINITIONS)) hq.inventory[resource] = 3000;
  world.ai.waveTimer = 1e9;
  run(world, 400);
  const factory = world.structures.find(item => item.owner === "enemy" && item.type === "barracks");
  assert.ok(factory, "AI built a barracks");
  assert.ok(world.units.some(unit => unit.owner === "enemy" && unit.kind !== "infantry"), "enemy has a non-infantry unit");
});

test("vehicles need modules from the module factory, which are consumed on assembly", () => {
  const world = rich();
  const tanks = placeFree(world, "tankFactory");
  const hq = getHQ(world);
  hq.inventory.engine = 0;
  const refused = startUnitProduction(world, tanks.id, "artillery");
  assert.equal(refused.ok, false);
  assert.ok(refused.missing.some(([resource]) => resource === "engine"));
  hq.inventory.engine = 1;
  assert.equal(startUnitProduction(world, tanks.id, "artillery").ok, true);
  assert.equal(hq.inventory.engine, 0);
  assert.ok(BUILDING_DEFINITIONS.moduleFactory.recipes.includes("lockSystem"));
  assert.ok(producibleUnits("tankFactory").includes("artillery"));
});

test("second-tier industrial goods chain from raw resources (coal from mines, gas = oil)", () => {
  assert.ok("coal" in BUILDING_DEFINITIONS.metalMine.extractor.outputs);
  assert.equal("gas" in RESOURCE_DEFINITIONS, false);
  const made = new Set(Object.values(RECIPES).flatMap(recipe => Object.keys(recipe.outputs)));
  for (const item of ["nuclearFuel", "gasoline", "plastic", "propellant", "fuel", "explosive", "semiconductor", "radar", "aviationSteel", "steel"]) assert.ok(made.has(item), item);
  assert.deepEqual(RECIPES.radar.inputs, { semiconductor: 2, battery: 1 });
  assert.deepEqual(RECIPES.explosive.inputs, { fuel: 1 });
  assert.ok(RECIPES.steelCoal.inputs.coal && RECIPES.steelCoal.inputs.iron);
});

test("tanks and artillery spend shells, run dry, and resupply near a depot holding shells", () => {
  const world = rich();
  const hq = getHQ(world);
  hq.inventory.shell = 0;
  const gun = createUnit("g", "大砲", 30, 25, "player", "artillery");
  const dummy = createUnit("d", "敵", 36, 25, "enemy");
  dummy.hp = dummy.maxHp = 100000;
  world.units.push(gun, dummy);
  run(world, 30);
  assert.equal(gun.ammo, 0, "fired all 6 shells");
  assert.equal(dummy.hp, 100000 - 6 * (gun.damage - 0));
  assert.equal(gun.damage, 34);
  const hpAfter = dummy.hp;
  run(world, 10);
  assert.equal(dummy.hp, hpAfter, "no shells, no fire");
  gun.x = hq.x + 1; gun.y = hq.y;
  hq.inventory.shell = 4;
  run(world, 0.2);
  assert.equal(gun.ammo, 4);
  assert.equal(hq.inventory.shell, 0);
});

test("infantry never needs ammo and enemy units are exempt", () => {
  assert.equal(createUnit("a", "x", 1, 1).ammoType, null);
  const world = rich();
  const foe = createUnit("e", "敵方戰車", 30, 25, "enemy", "lightTank");
  const target = createUnit("p", "我", 33, 25, "player");
  target.hp = target.maxHp = 100000;
  world.units.push(foe, target);
  run(world, 30);
  assert.ok(target.hp < 100000 - 12 * 5, "more than 12 shots fired");
});

test("ammo and module recipes exist and chain from second-tier goods", () => {
  assert.deepEqual(Object.keys(RECIPES.shell.inputs).sort(), ["highExplosive", "propellant", "steel"]);
  const factories = ["shellFactory", "ordnanceFactory"].map(type => BUILDING_DEFINITIONS[type]);
  assert.ok(factories.every(Boolean));
  const made = new Set(Object.values(RECIPES).flatMap(recipe => Object.keys(recipe.outputs)));
  for (const item of ["shell", "airBomb", "decoy", "highExplosive", "thermobaric", "empModule", "radioGuide", "commsModule"]) assert.ok(made.has(item), item);
});

test("vehicles are assembled from chosen modules: stats, cost and validation follow the loadout", () => {
  assert.deepEqual(unitCost("lightTank"), { iron: 20, steel: 10, engine: 1, lightArmor: 1, cannonModule: 1 });
  const plated = unitStats("lightTank", { armor: "heavyPlate", weapon: "cannonModule", munition: "armorPiercingModule" });
  assert.equal(plated.armor, 5);
  assert.equal(plated.hp, 470);
  assert.equal(plated.pierce, 3);
  assert.ok(plated.speed < unitStats("lightTank").speed);
  const sniperish = unitStats("lightTank", { weapon: "cannonModule", sight: "radioGuide" });
  assert.equal(sniperish.range, 7);
  assert.equal(normalizeLoadout("lightTank", { weapon: null }).ok, false, "weapon is mandatory");
  assert.equal(normalizeLoadout("artillery", { armor: "heavyPlate" }).ok, false, "artillery has no armor slot");
  assert.equal(normalizeLoadout("sniper", {}).loadout && Object.keys(normalizeLoadout("sniper", {}).loadout).length, 0);
});

test("a custom loadout is paid for, built and carried by the finished unit; armor piercing ignores armor", () => {
  const world = rich();
  const tanks = placeFree(world, "tankFactory");
  const hq = getHQ(world);
  const before = { ...hq.inventory };
  const loadout = { armor: "lightArmor", weapon: "howitzerModule", sight: "opticalGuide", munition: "armorPiercingModule" };
  assert.equal(startUnitProduction(world, tanks.id, "lightTank", loadout).ok, true);
  for (const module of Object.values(loadout)) assert.equal(hq.inventory[module], before[module] - 1);
  assert.equal(startUnitProduction(world, placeFree(world, "tankFactory").id, "lightTank", { weapon: "radioGuide" }).ok, false);
  powered(world);
  run(world, UNIT_TYPES.lightTank.seconds + 2);
  const made = world.units.at(-1);
  assert.deepEqual(made.loadout, loadout);
  assert.equal(made.pierce, 3);
  assert.equal(made.range, 5 + 3 + 1);
  const armored = createUnit("hv", "敵", 1, 1, "enemy", "heavyTank");
  damageEntity(world, armored, 6, 3);
  assert.equal(armored.hp, armored.maxHp - 4, "armor 5 − pierce 3 = 2 → 6 − 2");
});
