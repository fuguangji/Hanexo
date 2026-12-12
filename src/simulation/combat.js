import { BUILDING_DEFINITIONS } from "./economy.js";
import { isWalkable, setCellOwner } from "./grid.js";
import { policyActive } from "./tech.js";
import { DEFAULT_UNIT, UNIT_TYPES, normalizeLoadout, unitCost, unitLabel, unitStats, unitType } from "../data/units.js";

/**
 * 地面戰鬥。所有血量、傷害、射速、成本皆為原型暫定值（設計表沒有給數字）。
 * 傷害 = max(1, 傷害 - max(0, 護甲 - 穿甲))。
 * 範圍：單位交戰、地面攻擊站（火焰噴射器、電池發射器、鐵刺城牆、EMP 機、槍砲、弩）、建築被摧毀。
 * 對空（防空塔、機場、飛機）尚未實作。
 */
export { UNIT_TYPES };
/** 基本步兵（總部訓練）的數值與成本，保留給既有程式與測試使用。 */
export const UNIT_STATS = UNIT_TYPES[DEFAULT_UNIT];
export const TRAIN_COST = UNIT_STATS.cost;
export const TRAIN_SECONDS = UNIT_STATS.seconds;
/** 兵力上限：以單位的 supply 額度計算（步兵 1、輕型戰車 2、重型戰車 4）。 */
export const UNIT_CAP = 24;

export const buildingMaxHp = type => BUILDING_DEFINITIONS[type]?.hp ?? 160;
export const buildingArmor = type => BUILDING_DEFINITIONS[type]?.armor ?? 1;

/** 各攻擊站的武器（資料在 data/buildings.js 的 weapons 欄位）。 */
export const STATION_WEAPONS = Object.fromEntries(
  Object.entries(BUILDING_DEFINITIONS).filter(([, definition]) => definition.weapons).map(([type, definition]) => [type, definition.weapons])
);
/** 鐵刺城牆：接觸傷害與減速（資料在 contact 欄位）。 */
export const WIRE = BUILDING_DEFINITIONS.razorWire.contact;

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const opponent = owner => (owner === "player" ? "enemy" : "player");

export function createUnit(id, name, x, y, owner = "player", kind = DEFAULT_UNIT, loadout = null) {
  const type = unitType(kind);
  const fitted = normalizeLoadout(kind, loadout).loadout ?? {};
  const stats = { ...type, ...unitStats(kind, fitted) };
  return {
    id, name, kind, loadout: fitted, x, y, owner, hp: stats.hp, maxHp: stats.hp, state: "idle", path: [], moveProgress: 0,
    damage: stats.damage, range: stats.range, cooldown: stats.cooldown, armor: stats.armor, pierce: stats.pierce ?? 0, speed: stats.speed, supply: stats.supply,
    ammoType: stats.ammoType ?? null, ammo: stats.maxAmmo ?? 0, maxAmmo: stats.maxAmmo ?? 0,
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

/** 需要彈藥的單位；敵方 AI 暫不受彈藥限制（它還不會自己經營彈藥生產線）。 */
export function isAmmoLimited(unit) {
  return Boolean(unit.ammoType) && unit.owner !== "enemy";
}

export const RESUPPLY_RANGE = 3;

/** 靠近己方存有該彈藥的建築時，從其庫存補滿彈藥。 */
function resupplyUnit(world, unit) {
  if (!isAmmoLimited(unit) || unit.ammo >= unit.maxAmmo) return;
  for (const building of world.structures) {
    if (building.owner !== unit.owner || building.hp <= 0) continue;
    const stock = Math.floor(building.inventory?.[unit.ammoType] || 0);
    if (stock < 1 || Math.max(Math.abs(building.x - unit.x), Math.abs(building.y - unit.y)) > RESUPPLY_RANGE) continue;
    const take = Math.min(stock, unit.maxAmmo - unit.ammo);
    building.inventory[unit.ammoType] -= take;
    unit.ammo += take;
    if (unit.ammo >= unit.maxAmmo) return;
  }
}

export function advanceCombat(world, dt) {
  world.effects = world.effects.filter(effect => (effect.ttl -= dt) > 0);
  for (const unit of [...world.units]) {
    unit.cd = Math.max(0, unit.cd - dt);
    unit.stun = Math.max(0, unit.stun - dt);
    unit.slow = Math.max(0, unit.slow - dt);
    unit.frozen = Math.max(0, unit.frozen - dt);
    if (unit.hp <= 0) continue;
    resupplyUnit(world, unit);
    if (unit.stun > 0 || unit.cd > 0) continue;
    const limited = isAmmoLimited(unit);
    if (limited && unit.ammo < 1) continue;
    const target = nearestTarget(world, unit.owner, unit, unit.range);
    if (!target) continue;
    if (limited) unit.ammo -= 1;
    unit.cd = unit.cooldown;
    addEffect(world, unit, target, unit.kind && unit.kind !== DEFAULT_UNIT ? unit.kind : "unit");
    damageEntity(world, target, unit.damage, unit.pierce ?? 0);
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

// ---------- 單位生產（總部訓練步兵；單位工廠生產軍事單位） ----------
export function unitCount(world, owner) {
  return world.units.filter(unit => unit.owner === owner).length;
}

/** 已佔用的兵力額度（含正在生產中的單位）。 */
export function supplyUsed(world, owner) {
  const fielded = world.units.filter(unit => unit.owner === owner).reduce((sum, unit) => sum + (unit.supply ?? 1), 0);
  const queued = world.structures.filter(item => item.owner === owner && item.training)
    .reduce((sum, item) => sum + unitType(item.training.kind).supply, 0);
  return fielded + queued;
}

/** 這座建築能生產哪些單位（總部：步兵；單位工廠：定義裡的 units）。 */
export function producibleUnits(type) {
  if (type === "hq") return [DEFAULT_UNIT];
  return BUILDING_DEFINITIONS[type]?.units ?? [];
}

/** 在指定建築開始生產一個單位；成本由所屬陣營的總部庫存支付。 */
export function startUnitProduction(world, buildingId, kind, requestedLoadout = null) {
  const building = world.structures.find(item => item.id === buildingId);
  if (!building || building.hp <= 0) return { ok: false, reason: "找不到建築。" };
  if (!producibleUnits(building.type).includes(kind)) return { ok: false, reason: "這座建築無法生產該單位。" };
  const hq = world.structures.find(item => item.id === `hq-${building.owner}`);
  if (!hq || hq.hp <= 0) return { ok: false, reason: "找不到總部。" };
  if (building.training) return { ok: false, reason: building.type === "hq" ? "總部正在訓練單位。" : "工廠正在生產單位。" };
  const stats = unitType(kind);
  const fitted = normalizeLoadout(kind, requestedLoadout);
  if (!fitted.ok) return { ok: false, reason: fitted.reason };
  const cost = unitCost(kind, fitted.loadout);
  if (supplyUsed(world, building.owner) + stats.supply > UNIT_CAP) return { ok: false, reason: `單位數量已達上限（${UNIT_CAP}）。` };
  const missing = Object.entries(cost).filter(([resource, amount]) => (hq.inventory[resource] || 0) + 1e-9 < amount);
  if (missing.length) return { ok: false, reason: "總部庫存不足。", missing };
  for (const [resource, amount] of Object.entries(cost)) hq.inventory[resource] -= amount;
  building.training = { kind, loadout: fitted.loadout, progress: 0, duration: stats.seconds };
  return { ok: true };
}

/** 總部訓練基本步兵（舊介面，教學與敵方 AI 使用）。 */
export function trainUnit(world, owner) {
  return startUnitProduction(world, `hq-${owner}`, DEFAULT_UNIT);
}

/** 單位工廠的生產進度；電網供電不足時依比例變慢，完全斷電則停工。 */
export function advanceTraining(world, dt) {
  for (const building of world.structures) {
    const training = building.training;
    if (!training) continue;
    const powered = BUILDING_DEFINITIONS[building.type]?.power;
    const satisfaction = powered ? (world.powers?.[building.owner]?.satisfaction ?? 1) : 1;
    building.blockedReason = powered && satisfaction <= 1e-9 ? "電力不足" : null;
    training.progress = Math.min(training.duration, training.progress + dt * satisfaction);
    if (training.progress < training.duration) continue;
    const spot = freeSpotNear(world, building);
    if (!spot) { building.blockedReason = "出口被堵住"; continue; }
    const id = `unit-${world.nextEntityId++}`;
    world.units.push(createUnit(id, unitLabel(training.kind, building.owner), spot.x, spot.y, building.owner, training.kind, training.loadout));
    building.training = null;
    building.blockedReason = null;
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
