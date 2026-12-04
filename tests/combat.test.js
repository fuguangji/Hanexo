import test from "node:test";
import assert from "node:assert/strict";
import { createWorld, advanceWorld, buildAt, getHQ, createTransferOrder, issueMove } from "../src/simulation/world.js";
import { RESOURCE_DEFINITIONS, inventoryUsed } from "../src/simulation/economy.js";
import {
  STATION_WEAPONS, TRAIN_COST, TRAIN_SECONDS, UNIT_CAP, UNIT_STATS, WIRE, buildingArmor, buildingMaxHp, createUnit, damageEntity, trainUnit, unitCount
} from "../src/simulation/combat.js";
import { setPolicy, unlockAllTech } from "../src/simulation/tech.js";

const rich = (options = {}) => {
  const world = createWorld(options);
  unlockAllTech(world);
  for (const hq of world.structures.filter(item => item.type === "hq")) {
    hq.capacity = 1e9;
    for (const resource of Object.keys(RESOURCE_DEFINITIONS)) hq.inventory[resource] = 5000;
  }
  world.units = []; // 從乾淨的戰場開始
  return world;
};
const run = (world, seconds) => { for (let i = 0; i < Math.round(seconds * 10); i++) advanceWorld(world, 0.1); };
const place = (world, type, x, y, owner = "player") => {
  const result = buildAt(world, type, x, y, owner);
  assert.equal(result.ok, true, `${type}: ${result.reason}`);
  return result.building;
};
const spawn = (world, owner, x, y) => {
  const unit = createUnit(`t-${world.nextEntityId++}`, owner === "player" ? "我方" : "敵方", x, y, owner);
  world.units.push(unit);
  return unit;
};

test("damage ignores armor only up to the weapon's piercing value and never drops below 1", () => {
  const world = rich();
  const wall = place(world, "warehouse", 12, 6); // 護甲 1
  assert.equal(buildingArmor("warehouse"), 1);
  const before = wall.hp;
  damageEntity(world, wall, 10, 0);
  assert.equal(wall.hp, before - 9);
  damageEntity(world, wall, 10, 3);
  assert.equal(wall.hp, before - 19);
  damageEntity(world, wall, 1, 0);
  assert.equal(wall.hp, before - 20, "最少 1 點");
  const unit = spawn(world, "enemy", 20, 20);
  damageEntity(world, unit, 7);
  assert.equal(unit.hp, UNIT_STATS.hp - 7);
});

test("units shoot the nearest enemy in range and the dead are removed", () => {
  const world = rich();
  const mine = spawn(world, "player", 10, 10);
  const foe = spawn(world, "enemy", 12, 10);
  const far = spawn(world, "enemy", 20, 20);
  run(world, 1);
  assert.ok(foe.hp < UNIT_STATS.hp, "射程內的敵人受傷");
  assert.equal(far.hp, UNIT_STATS.hp, "射程外不受影響");
  assert.ok(mine.hp < UNIT_STATS.hp, "對方也會還擊");
  run(world, 30);
  assert.equal(world.units.includes(foe) && world.units.includes(mine), false, "至少一方陣亡");
  assert.ok(world.units.includes(far));
});

test("selection never includes dead or enemy units", () => {
  const world = rich();
  const mine = spawn(world, "player", 10, 10);
  world.selectedUnitIds = [mine.id];
  damageEntity(world, mine, 999);
  assert.deepEqual(world.selectedUnitIds, []);
  assert.equal(world.units.length, 0);
});

test("a gun turret fires only with ammo, prefers steel bullets, and spends exactly one per shot", () => {
  const world = rich();
  const turret = place(world, "gunTurret", 10, 10);
  const foe = spawn(world, "enemy", 14, 10);
  run(world, 2);
  assert.equal(foe.hp, UNIT_STATS.hp, "沒有彈藥不會開火");
  turret.inventory = { bullet: 10, steelBullet: 10 };
  run(world, 1);
  assert.ok(turret.inventory.steelBullet < 10, "先用鋼子彈");
  assert.equal(turret.inventory.bullet, 10);
  const shots = 10 - turret.inventory.steelBullet;
  assert.equal(foe.hp, UNIT_STATS.hp - shots * STATION_WEAPONS.gunTurret.ammo[0].damage);
});

test("stations ignore targets beyond their range", () => {
  const world = rich();
  const turret = place(world, "gunTurret", 10, 10);
  turret.inventory = { bullet: 10 };
  const foe = spawn(world, "enemy", 17, 10); // 射程 6
  run(world, 3);
  assert.equal(foe.hp, UNIT_STATS.hp);
  assert.equal(turret.inventory.bullet, 10);
});

test("armor-piercing arrows beat steel arrows against armored targets only when armor is high", () => {
  const arrows = STATION_WEAPONS.crossbow.ammo;
  const plain = arrows.find(ammo => ammo.resource === "arrow");
  const piercing = arrows.find(ammo => ammo.resource === "armorPiercingArrow");
  const hqArmor = buildingArmor("hq");
  const effective = ammo => Math.max(1, ammo.damage - Math.max(0, hqArmor - (ammo.pierce || 0)));
  assert.ok(effective(piercing) > effective(plain));
});

test("flamethrower burns the target and its neighbours, using oil before wood", () => {
  const world = rich();
  const flame = place(world, "flamethrower", 10, 10);
  flame.inventory = { oil: 5, wood: 5 };
  const a = spawn(world, "enemy", 12, 10);
  const b = spawn(world, "enemy", 13, 10);
  const c = spawn(world, "enemy", 12, 14);
  run(world, 1);
  assert.ok(a.hp < UNIT_STATS.hp);
  assert.ok(b.hp < UNIT_STATS.hp, "範圍傷害");
  assert.ok(flame.inventory.oil < 5);
  assert.equal(flame.inventory.wood, 5);
  assert.equal(c.hp, UNIT_STATS.hp, "範圍外不受影響");
});

test("EMP stuns units so they stop moving and shooting", () => {
  const world = rich();
  const emp = place(world, "empGun", 10, 10);
  emp.inventory = { battery: 3 };
  const mine = spawn(world, "player", 30, 10);
  const foe = spawn(world, "enemy", 14, 10);
  issueMove(world, [foe.id], 14, 20);
  foe.path = [{ x: 14, y: 11 }, { x: 14, y: 12 }, { x: 14, y: 13 }];
  run(world, 0.3);
  assert.ok(foe.stun > 0, "被癱瘓");
  const spot = { x: foe.x, y: foe.y };
  run(world, 1);
  assert.deepEqual({ x: foe.x, y: foe.y }, spot, "癱瘓期間不能移動");
  assert.equal(mine.hp, UNIT_STATS.hp);
});

test("razor wire cuts and slows adjacent enemies; coolant adds a freeze and is consumed", () => {
  const world = rich();
  const wire = place(world, "razorWire", 10, 10);
  const foe = spawn(world, "enemy", 11, 10);
  const far = spawn(world, "enemy", 13, 10);
  run(world, 1);
  assert.ok(foe.hp <= UNIT_STATS.hp - WIRE.damage);
  assert.ok(foe.slow > 0);
  assert.equal(foe.stun, 0, "沒有冷凍劑就不會定身");
  assert.equal(far.hp, UNIT_STATS.hp);
  wire.inventory.coolant = 1;
  run(world, 1);
  assert.ok(foe.frozen > 0 || foe.stun > 0);
  assert.ok(wire.inventory.coolant < 1);
});

test("destroyed buildings vanish, free their cell and cancel their transfers", () => {
  const world = rich();
  const depot = place(world, "warehouse", 12, 6);
  const other = place(world, "warehouse", 14, 6);
  depot.inventory.wood = 10;
  assert.equal(createTransferOrder(world, depot.id, other.id, "wood", 5).ok, true);
  world.selectedBuildingId = depot.id;
  damageEntity(world, depot, 9999);
  assert.equal(world.structures.includes(depot), false);
  assert.equal(world.cells[6][12].blocked, false);
  assert.equal(world.cells[6][12].owner, null);
  assert.equal(world.transferOrders.length, 0);
  assert.equal(world.selectedBuildingId, null);
  assert.equal(buildAt(world, "warehouse", 12, 6).ok, true, "可以在廢墟上重建");
});

test("destroying a headquarters ends the game for its owner", () => {
  const enemy = rich();
  damageEntity(enemy, enemy.structures.find(item => item.id === "hq-enemy"), 99999);
  assert.equal(enemy.winner, "player");
  const mine = rich();
  damageEntity(mine, getHQ(mine), 99999);
  assert.equal(mine.winner, "enemy");
});

test("enemy stations shoot our units and buildings", () => {
  const world = rich();
  const turret = place(world, "gunTurret", 30, 10, "enemy");
  turret.inventory = { bullet: 30 };
  const mine = spawn(world, "player", 33, 10);
  const depot = place(world, "warehouse", 30, 14);
  run(world, 3);
  assert.ok(mine.hp < UNIT_STATS.hp);
  mine.hp = 0; world.units = [];
  turret.inventory.bullet = 30;
  const stand = place(world, "warehouse", 31, 12);
  run(world, 3);
  assert.ok(stand.hp < buildingMaxHp("warehouse") || depot.hp < buildingMaxHp("warehouse"));
});

test("training costs resources, takes time, spawns at the HQ and respects the cap", () => {
  const world = createWorld();
  const hq = getHQ(world);
  const before = { ...hq.inventory };
  assert.equal(trainUnit(world, "player").ok, true);
  for (const [resource, amount] of Object.entries(TRAIN_COST)) assert.equal(hq.inventory[resource], before[resource] - amount);
  assert.equal(trainUnit(world, "player").ok, false, "一次只訓練一個");
  const units = unitCount(world, "player");
  run(world, TRAIN_SECONDS - 1);
  assert.equal(unitCount(world, "player"), units);
  run(world, 2);
  assert.equal(unitCount(world, "player"), units + 1);
  assert.equal(hq.training, null);

  const poor = createWorld();
  getHQ(poor).inventory = {};
  const refused = trainUnit(poor, "player");
  assert.equal(refused.ok, false);

  const capped = rich();
  for (let i = 0; i < UNIT_CAP; i++) spawn(capped, "player", 20 + (i % 10), 20 + Math.floor(i / 10));
  assert.match(trainUnit(capped, "player").reason, /上限/);
});

test("combat policies: liquid fuel, doping and cryo recycling", () => {
  const world = rich();
  const flame = place(world, "flamethrower", 10, 10);
  flame.inventory = { oil: 10, wood: 10 };
  setPolicy(world, "liquidFuel", true);
  spawn(world, "enemy", 12, 10);
  run(world, 1);
  assert.equal(flame.inventory.wood, 10, "不消耗木頭");
  assert.ok(flame.inventory.oil < 9.6, "耗油量 ×2");
  setPolicy(world, "liquidFuel", false);
  flame.cd = 0; flame.inventory = { oil: 10, wood: 10 };
  setPolicy(world, "doping", true);
  run(world, 1);
  assert.ok(flame.inventory.wood < 10 && flame.inventory.oil < 10, "油與木頭混用");

  const cryo = rich();
  const wire = place(cryo, "razorWire", 10, 10);
  wire.inventory.coolant = 5;
  setPolicy(cryo, "cryoRecycle", true);
  const hq = getHQ(cryo);
  const before = hq.inventory.techPoints;
  const foe = spawn(cryo, "enemy", 11, 10);
  foe.hp = 2;
  run(cryo, 1);
  assert.equal(cryo.units.includes(foe), false);
  assert.ok(Math.abs(hq.inventory.techPoints - before - UNIT_STATS.hp * 0.1) < 1e-9);
});

test("each side has its own power grid", () => {
  const world = rich();
  const ours = place(world, "thermalPlant", 10, 6);
  ours.inventory.oil = 100;
  place(world, "metalMine", 20, 5);
  const theirs = place(world, "thermalPlant", 40, 6, "enemy");
  run(world, 1);
  assert.equal(world.powers.player.capacity, 12);
  assert.equal(world.powers.enemy.capacity, 0, "敵方電廠沒有燃料");
  theirs.inventory.oil = 100;
  run(world, 1);
  assert.equal(world.powers.enemy.capacity, 12);
  assert.equal(world.power, world.powers.player);
});

test("transfers cannot cross factions", () => {
  const world = rich();
  const ours = place(world, "warehouse", 12, 6);
  const theirs = place(world, "warehouse", 40, 6, "enemy");
  ours.inventory.wood = 10;
  const result = createTransferOrder(world, ours.id, theirs.id, "wood", 5);
  assert.equal(result.ok, false);
});

test("the enemy AI is off by default and builds a working economy when on", () => {
  const quiet = createWorld();
  for (let i = 0; i < 600; i++) advanceWorld(quiet, 0.1);
  assert.equal(quiet.structures.filter(item => item.owner === "enemy").length, 1);

  const world = createWorld({ enemyAI: true });
  world.units = [];
  run(world, 200);
  const mine = world.structures.filter(item => item.owner === "enemy" && item.type !== "hq");
  assert.ok(mine.length >= 6, `AI built ${mine.length}`);
  assert.ok(mine.some(item => item.type === "thermalPlant"));
  assert.ok(mine.some(item => item.type === "metalMine"));
  assert.ok(world.powers.enemy.capacity >= 12, "敵方有發電");
  const hq = world.structures.find(item => item.id === "hq-enemy");
  const minerOutput = world.structures.filter(item => item.owner === "enemy" && item.type === "metalMine").reduce((sum, item) => sum + inventoryUsed(item.inventory), 0);
  assert.ok((hq.inventory.iron || 0) > 0 || minerOutput > 0, "金屬礦井有產出（送回總部或仍在礦井庫存）");
  assert.ok(world.units.filter(unit => unit.owner === "enemy").length >= 2, "敵方會訓練單位");
});

test("enemy waves march on the player's base and fight", () => {
  const world = createWorld({ enemyAI: true });
  run(world, 420);
  const enemyUnits = world.units.filter(unit => unit.owner === "enemy");
  const ours = world.units.filter(unit => unit.owner === "player");
  const hq = getHQ(world);
  const contact = enemyUnits.some(unit => Math.hypot(unit.x - hq.x, unit.y - hq.y) < 14) || hq.hp < hq.maxHp || ours.length < 3;
  assert.equal(contact, true, "第一波已抵達我方基地附近並開火");
  assert.ok(world.ai.wave >= 1);
});

test("the enemy ignores our tech tree and policies", () => {
  const world = createWorld({ enemyAI: true });
  assert.deepEqual(world.tech.policies, []);
  run(world, 100);
  assert.ok(world.structures.some(item => item.owner === "enemy" && item.type === "thermalPlant"));
  assert.equal(world.tech.unlocked.length, 1, "我方科技不受影響");
});
