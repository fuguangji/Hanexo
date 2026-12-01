import { BUILDING_DEFINITIONS } from "./economy.js";
import { isWalkable, setCellOwner } from "./grid.js";
import { policyActive } from "./tech.js";

/**
 * 地面戰鬥。所有血量、傷害、射速、成本皆為原型暫定值（設計表沒有給數字）。
 * 傷害 = max(1, 傷害 - max(0, 護甲 - 穿甲))。
 * 範圍：單位交戰、地面攻擊站（火焰噴射器、電池發射器、鐵刺城牆、EMP 機、槍砲、弩）、建築被摧毀。
 * 對空（防空塔、機場、飛機）尚未實作。
 */
export const UNIT_STATS = { hp: 100, damage: 6, range: 3, cooldown: 0.8, armor: 0 };
export const TRAIN_COST = { wood: 30, iron: 20 };
export const TRAIN_SECONDS = 12;
export const UNIT_CAP = 14;

const BUILDING_HP = { hq: 600, warehouse: 240, razorWire: 90 };
const DEFAULT_BUILDING_HP = 160;
const BUILDING_ARMOR = { hq: 3 };

export const buildingMaxHp = type => BUILDING_HP[type] ?? DEFAULT_BUILDING_HP;
export const buildingArmor = type => BUILDING_ARMOR[type] ?? 1;

/** 各攻擊站的武器；彈藥依序嘗試，有庫存的第一個優先。 */
export const STATION_WEAPONS = {
  flamethrower: { cooldown: 0.5, splash: 1, ammo: [
    { resource: "oil", damage: 9, cost: 0.25 },
    { resource: "wood", damage: 5, cost: 0.25 }
  ] },
  batteryLauncher: { cooldown: 1.5, ammo: [{ resource: "battery", damage: 16, cost: 1 }] },
  empGun: { cooldown: 2, unitsOnly: true, ammo: [
    { resource: "battery", damage: 6, cost: 1, stun: 3 },
    { resource: "copper", damage: 3, cost: 1, stun: 1.5 }
  ] },
  gunTurret: { cooldown: 0.35, ammo: [
    { resource: "steelBullet", damage: 12, cost: 1, pierce: 2 },
    { resource: "bullet", damage: 7, cost: 1 }
  ] },
  crossbow: { cooldown: 1.2, ammo: [
    { resource: "steelArrow", damage: 16, cost: 1, pierce: 1 },
    { resource: "armorPiercingArrow", damage: 14, cost: 1, pierce: 3 },
    { resource: "arrow", damage: 9, cost: 1 }
  ] }
};
/** 鐵刺城牆：接觸傷害與減速；冷凍劑為選配，補給後附加冷凍（定身）。 */
export const WIRE = { damage: 3, interval: 0.5, slow: 1.5, freeze: 1, coolantCost: 0.05 };

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const opponent = owner => (owner === "player" ? "enemy" : "player");

export function createUnit(id, name, x, y, owner = "player") {
  return {
    id, name, x, y, owner, hp: UNIT_STATS.hp, maxHp: UNIT_STATS.hp, state: "idle", path: [], moveProgress: 0,
    damage: UNIT_STATS.damage, range: UNIT_STATS.range, cooldown: UNIT_STATS.cooldown, armor: UNIT_STATS.armor,
    cd: 0, stun: 0, slow: 0, frozen: 0, mission: null
  };
}

function addEffect(world, from, to, kind) {
  if (world.effects.length < 60) world.effects.push({ x1: from.x, y1: from.y, x2: to.x, y2: to.y, kind, ttl: 0.18 });
}

function nearestTarget(world, owner, origin, range, unitsOnly = false) {
  let best = null;
  let bestDistance = Infinity;
  for (const unit of world.units) {
    if (unit.owner !== opponent(owner) || unit.hp <= 0) continue;
    const d = distance(origin, unit);
    if (d <= range + 1e-9 && d < bestDistance) { best = unit; bestDistance = d; }
  }
  if (best || unitsOnly) return best;
  for (const structure of world.structures) {
    if (structure.owner !== opponent(owner) || structure.hp <= 0) continue;
    const d = distance(origin, structure);
    if (d <= range + 1e-9 && d < bestDistance) { best = structure; bestDistance = d; }
  }
  return best;
}

const isUnit = target => "path" in target;

/** 對單位或建築造成傷害，回傳是否被摧毀。 */
export function damageEntity(world, target, amount, pierce = 0) {
  const armor = isUnit(target) ? target.armor : buildingArmor(target.type);
  target.hp -= Math.max(1, amount - Math.max(0, armor - pierce));
  if (target.hp > 0) return false;
  target.hp = 0;
  if (isUnit(target)) killUnit(world, target); else destroyBuilding(world, target);
  return true;
}

function killUnit(world, unit) {
  world.units = world.units.filter(item => item !== unit);
  world.selectedUnitIds = world.selectedUnitIds.filter(id => id !== unit.id);
  // 政策「急速冷凍保存」：帶冷凍效果死亡的敵人提供其血量 10% 的技術點。
  if (unit.owner === "enemy" && unit.frozen > 0 && policyActive(world, "cryoRecycle")) {
    const hq = world.structures.find(item => item.id === "hq-player");
    if (hq) hq.inventory.techPoints = (hq.inventory.techPoints || 0) + unit.maxHp * 0.1;
  }
}

function destroyBuilding(world, building) {
  if (building.type === "hq") {
    world.winner = building.owner === "enemy" ? "player" : "enemy";
    return;
  }
  world.structures = world.structures.filter(item => item !== building);
  const cell = world.cells[building.y][building.x];
  cell.blocked = false;
  setCellOwner(world, building.x, building.y, null);
  world.transferOrders = world.transferOrders.filter(order => order.fromId !== building.id && order.toId !== building.id);
  if (world.selectedBuildingId === building.id) world.selectedBuildingId = null;
}

/** 政策調整後的武器（只影響玩家方）。 */
export function weaponsFor(world, building) {
  const base = STATION_WEAPONS[building.type];
  if (!base) return null;
  if (building.type !== "flamethrower" || building.owner !== "player") return base;
  if (policyActive(world, "liquidFuel")) return { ...base, ammo: [{ resource: "oil", damage: 9, cost: 0.5 }] };
  if (policyActive(world, "doping")) return { ...base, ammo: [{ resource: "oil", damage: 9, cost: 0.125, extra: { wood: 0.125 } }] };
  return base;
}

function chooseAmmo(building, weapons) {
  return weapons.ammo.find(ammo => (building.inventory[ammo.resource] || 0) + 1e-9 >= ammo.cost
    && Object.entries(ammo.extra || {}).every(([resource, amount]) => (building.inventory[resource] || 0) + 1e-9 >= amount)) || null;
}

function fireStation(world, building, weapons) {
  const range = BUILDING_DEFINITIONS[building.type].station.range;
  const ammo = chooseAmmo(building, weapons);
  if (!ammo) return;
  const target = nearestTarget(world, building.owner, building, range, weapons.unitsOnly);
  if (!target) return;
  building.inventory[ammo.resource] -= ammo.cost;
  for (const [resource, amount] of Object.entries(ammo.extra || {})) building.inventory[resource] -= amount;
  building.cd = weapons.cooldown;
  addEffect(world, building, target, building.type);
  const victims = [target];
  if (weapons.splash) {
    for (const unit of world.units) {
      if (unit !== target && unit.owner === target.owner && distance(unit, target) <= weapons.splash + 1e-9) victims.push(unit);
    }
  }
  for (const victim of victims) {
    if (ammo.stun && isUnit(victim)) victim.stun = Math.max(victim.stun, ammo.stun);
    damageEntity(world, victim, ammo.damage, ammo.pierce || 0);
  }
}

function advanceWire(world, building, dt) {
  building.cd -= dt;
  if (building.cd > 0) return;
  const targets = world.units.filter(unit => unit.owner === opponent(building.owner) && Math.max(Math.abs(unit.x - building.x), Math.abs(unit.y - building.y)) <= 1);
  if (!targets.length) return;
  building.cd = WIRE.interval;
  const freezing = (building.inventory.coolant || 0) + 1e-9 >= WIRE.coolantCost;
  if (freezing) building.inventory.coolant -= WIRE.coolantCost;
  for (const unit of targets) {
    unit.slow = Math.max(unit.slow, WIRE.slow);
    if (freezing) { unit.frozen = Math.max(unit.frozen, WIRE.freeze); unit.stun = Math.max(unit.stun, WIRE.freeze); }
    addEffect(world, building, unit, "razorWire");
    damageEntity(world, unit, WIRE.damage, 0);
  }
}

export function advanceCombat(world, dt) {
  world.effects = world.effects.filter(effect => (effect.ttl -= dt) > 0);
  for (const unit of [...world.units]) {
    unit.cd = Math.max(0, unit.cd - dt);
    unit.stun = Math.max(0, unit.stun - dt);
    unit.slow = Math.max(0, unit.slow - dt);
    unit.frozen = Math.max(0, unit.frozen - dt);
    if (unit.hp <= 0 || unit.stun > 0 || unit.cd > 0) continue;
    const target = nearestTarget(world, unit.owner, unit, unit.range);
    if (!target) continue;
    unit.cd = unit.cooldown;
    addEffect(world, unit, target, "unit");
    damageEntity(world, target, unit.damage, 0);
  }
  for (const building of [...world.structures]) {
    if (building.hp <= 0 || (building.owner !== "player" && building.owner !== "enemy")) continue;
    if (building.type === "razorWire") { advanceWire(world, building, dt); continue; }
    const weapons = weaponsFor(world, building);
    if (!weapons) continue;
    building.cd = Math.max(0, (building.cd || 0) - dt);
    if (building.cd <= 0) fireStation(world, building, weapons);
  }
}

// ---------- 單位訓練（總部） ----------
export function unitCount(world, owner) {
  return world.units.filter(unit => unit.owner === owner).length;
}

export function trainUnit(world, owner) {
  const hq = world.structures.find(item => item.id === `hq-${owner}`);
  if (!hq || hq.hp <= 0) return { ok: false, reason: "找不到總部。" };
  if (hq.training) return { ok: false, reason: "總部正在訓練單位。" };
  if (unitCount(world, owner) >= UNIT_CAP) return { ok: false, reason: `單位數量已達上限（${UNIT_CAP}）。` };
  const missing = Object.entries(TRAIN_COST).filter(([resource, amount]) => (hq.inventory[resource] || 0) + 1e-9 < amount);
  if (missing.length) return { ok: false, reason: "總部庫存不足。", missing };
  for (const [resource, amount] of Object.entries(TRAIN_COST)) hq.inventory[resource] -= amount;
  hq.training = { progress: 0, duration: TRAIN_SECONDS };
  return { ok: true };
}

export function advanceTraining(world, dt) {
  for (const hq of world.structures) {
    if (hq.type !== "hq" || !hq.training) continue;
    hq.training.progress += dt;
    if (hq.training.progress < hq.training.duration) continue;
    const spot = freeSpotNear(world, hq);
    if (!spot) { hq.training.progress = hq.training.duration; continue; }
    const id = `unit-${world.nextEntityId++}`;
    world.units.push(createUnit(id, hq.owner === "player" ? "步兵小隊" : "敵方步兵", spot.x, spot.y, hq.owner));
    hq.training = null;
  }
}

function freeSpotNear(world, origin) {
  for (let radius = 1; radius <= 4; radius++) {
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
        const x = origin.x + dx;
        const y = origin.y + dy;
        if (isWalkable(world, x, y, null)) return { x, y };
      }
    }
  }
  return null;
}
