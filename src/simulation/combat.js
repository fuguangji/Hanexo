import { BUILDING_DEFINITIONS } from "./economy.js";
import { isWalkable, setCellOwner } from "./grid.js";
import { TECH_NODES, policyActive } from "./tech.js";

/**
 * 地面與空中戰鬥（M5）。
 * 傷害 = max(1, 傷害 - max(0, 護甲 - 穿甲))。
 * 涵蓋：步兵交戰、地面攻擊站、防空塔（aaTower）、機場出擊（airfield）、
 * 空中單位（jet / bomber / highAltFighter / recon / shuttle）及全部戰鬥政策。
 */
export const UNIT_STATS = { hp: 100, damage: 6, range: 3, cooldown: 0.8, armor: 0 };
export const TRAIN_COST = { wood: 30, iron: 20 };
export const TRAIN_SECONDS = 7;
export const UNIT_CAP = 24;
export const BARRACKS_CAP_BONUS = 6;
export const MAX_UNIT_CAP = 48;
export const AIRCRAFT_CAP = 12;

export const UNIT_TYPES = {
  infantry: {
    id: "infantry", label: "步兵小隊", short: "步兵",
    hp: UNIT_STATS.hp, damage: UNIT_STATS.damage, range: UNIT_STATS.range, cooldown: UNIT_STATS.cooldown,
    armor: UNIT_STATS.armor, pierce: 0, splash: 0, speedScale: 1, duration: TRAIN_SECONDS, cost: TRAIN_COST
  },
  signalScout: {
    id: "signalScout", label: "通訊兵", short: "通訊",
    hp: 80, damage: 3, range: 3, cooldown: 0.9,
    armor: 0, pierce: 0, splash: 0, speedScale: 1.85, duration: 5, cost: { wood: 20, iron: 15 }
  },
  engineerBot: {
    id: "engineerBot", label: "工程機器人", short: "工程",
    hp: 150, damage: 2, range: 2.5, cooldown: 1.2,
    armor: 1, pierce: 0, splash: 0, speedScale: 1.15, duration: 7, repairRate: 8, cost: { wood: 25, iron: 30 }
  },
  vanguard: {
    id: "vanguard", label: "突擊裝甲車", short: "裝甲",
    hp: 190, damage: 14, range: 3.5, cooldown: 0.65,
    armor: 2, pierce: 1, splash: 0, speedScale: 1.35, duration: 9, cost: { wood: 20, iron: 45, copper: 20 }, requires: "copper"
  },
  artillery: {
    id: "artillery", label: "遠程火砲隊", short: "火砲",
    hp: 90, damage: 22, range: 5.5, cooldown: 1.8,
    armor: 0, pierce: 2, splash: 1.25, speedScale: 0.82, duration: 11, cost: { wood: 45, iron: 40, copper: 25 }, requires: "steel"
  },
  guardian: {
    id: "guardian", label: "護衛兵", short: "護衛",
    hp: 220, damage: 11, range: 2.8, cooldown: 0.7,
    armor: 3, pierce: 0, splash: 0, speedScale: 1.35, duration: 8,
    maxShield: 90, shieldRegen: 5, autoGuard: true,
    cost: { wood: 25, iron: 40, stone: 20 }, requires: "oil"
  },
  combatRobot: {
    id: "combatRobot", label: "戰鬥機器人", short: "機甲",
    hp: 300, damage: 20, range: 4.5, cooldown: 0.45,
    armor: 3, pierce: 3, splash: 0, speedScale: 1.1, duration: 10,
    maxShield: 70, shieldRegen: 3.5,
    cost: { iron: 40, steel: 35, battery: 15 }, requires: "battery"
  }
};

export const AIRCRAFT_SPECS = {
  jet: { label: "噴射戰鬥機", hp: 90, armor: 1, speed: 8.5, range: 5, damage: 18, cooldown: 0.8, ammo: 5, ttl: 24, targetsAir: true, targetsGround: true },
  bomber: { label: "轟炸機", hp: 140, armor: 2, speed: 5.5, range: 4, damage: 45, splash: 1.5, cooldown: 1.6, ammo: 3, ttl: 28, targetsAir: false, targetsGround: true, preferBuildings: true },
  highAltFighter: { label: "高空戰鬥機", hp: 120, armor: 2, speed: 10, range: 6, damage: 24, cooldown: 0.7, ammo: 6, ttl: 28, targetsAir: true, targetsGround: true },
  recon: { label: "偵察機", hp: 70, armor: 0, speed: 9.5, range: 0, damage: 0, cooldown: 1, ammo: 0, ttl: 30, targetsAir: false, targetsGround: false },
  shuttle: { label: "太空梭", hp: 120, armor: 3, speed: 12, range: 0, damage: 0, cooldown: 1, ammo: 0, ttl: 36, targetsAir: false, targetsGround: false, uninterceptable: true }
};

export const buildingMaxHp = type => BUILDING_DEFINITIONS[type]?.hp ?? 160;
export const buildingArmor = type => BUILDING_DEFINITIONS[type]?.armor ?? 1;

/** 各攻擊站的武器（資料在 data/buildings.js 的 weapons 欄位）。 */
export const STATION_WEAPONS = Object.fromEntries(
  Object.entries(BUILDING_DEFINITIONS).filter(([, definition]) => definition.weapons).map(([type, definition]) => [type, definition.weapons])
);
/** 鐵刺城牆：接觸傷害與減速（資料在 contact 欄位）。 */
export const WIRE = BUILDING_DEFINITIONS.razorWire.contact;

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
export const isHostile = (a, b) => Boolean(a && b && a !== "neutral" && b !== "neutral" && a !== b);
const HOSTILE_OWNERS = new Set(["player", "enemy", "rival"]);

export function createUnit(id, name, x, y, owner = "player", kind = "infantry") {
  const spec = UNIT_TYPES[kind] || UNIT_TYPES.infantry;
  return {
    id, kind: spec.id, name, x, y, prevX: x, prevY: y, facing: 0, stepAge: 1,
    owner, hp: spec.hp, maxHp: spec.hp,
    shield: spec.maxShield || 0, maxShield: spec.maxShield || 0, shieldRegen: spec.shieldRegen || 0, shieldCd: 0,
    autoGuard: Boolean(spec.autoGuard), guardTargetId: null,
    state: "idle", path: [], moveProgress: 0,
    damage: spec.damage, range: spec.range, cooldown: spec.cooldown, armor: spec.armor,
    pierce: spec.pierce || 0, splash: spec.splash || 0, speedScale: spec.speedScale || 1, repairRate: spec.repairRate || 0,
    cd: 0, repairFxCd: 0, stun: 0, slow: 0, frozen: 0, radiation: 0, mission: null, targetId: null,
    attackMove: false, attackDest: null, scout: null
  };
}

function addEffect(world, from, to, kind) {
  if (world.effects.length < 75) world.effects.push({ x1: from.x, y1: from.y, x2: to.x, y2: to.y, kind, ttl: 0.18 });
}

function addBurst(world, x, y, radius = 0.8, color = "#ee6a2c") {
  if (world.effects.length < 75) world.effects.push({ kind: "burst", x, y, radius, color, ttl: 0.28, maxTtl: 0.28 });
}

function pushCombatEvent(world, event) {
  if (!world.combatEvents) world.combatEvents = [];
  if (world.combatEvents.length < 24) world.combatEvents.push(event);
}

function nearestTarget(world, owner, origin, range, unitsOnly = false) {
  let best = null;
  let bestDistance = Infinity;
  for (const unit of world.units) {
    if (!isHostile(owner, unit.owner) || unit.hp <= 0) continue;
    const d = distance(origin, unit);
    if (d <= range + 1e-9 && d < bestDistance) { best = unit; bestDistance = d; }
  }
  if (best || unitsOnly) return best;
  for (const structure of world.structures) {
    if (!isHostile(owner, structure.owner) || structure.hp <= 0) continue;
    const d = distance(origin, structure);
    if (d <= range + 1e-9 && d < bestDistance) { best = structure; bestDistance = d; }
  }
  return best;
}

const isUnit = target => "path" in target;
const isAircraft = target => "kind" in target && "homeId" in target;

/** 對單位、飛機或建築造成傷害，護盾優先吸收再依護甲扣血；回傳是否被摧毀。 */
export function damageEntity(world, target, amount, pierce = 0, attackerOwner = null) {
  let remaining = amount;
  if ((target.maxShield || 0) > 0) target.shieldCd = 2.0;
  if ((target.shield || 0) > 0) {
    const absorbed = Math.min(target.shield, remaining);
    target.shield = Math.max(0, target.shield - absorbed);
    remaining -= absorbed;
    if (absorbed > 0) {
      addBurst(world, target.x, target.y, isUnit(target) ? 0.5 : 0.72, "#6be8ff");
    }
  }
  if (target.owner === "player" && !isUnit(target) && !isAircraft(target)) {
    pushCombatEvent(world, { kind: "underAttack", x: target.x, y: target.y });
  }
  if (remaining <= 0) return false;

  const armor = isUnit(target) || isAircraft(target) ? (target.armor || 0) : buildingArmor(target.type);
  const dmg = Math.max(1, remaining - Math.max(0, armor - pierce));
  target.hp -= dmg;
  addBurst(world, target.x, target.y, isUnit(target) ? 0.45 : 0.65,
    target.owner === "player" ? "#e0624a" : target.owner === "rival" ? "#b57edc" : "#ff9d52");
  if (target.hp > 0) return false;
  target.hp = 0;
  addBurst(world, target.x, target.y, isUnit(target) ? 0.95 : 1.35, "#ffd066");
  pushCombatEvent(world, { kind: "explode", x: target.x, y: target.y });
  if (isAircraft(target)) killAircraft(world, target);
  else if (isUnit(target)) killUnit(world, unitOrTarget(target), attackerOwner);
  else destroyBuilding(world, target, attackerOwner);
  return true;
}

const unitOrTarget = t => t;

function killAircraft(world, craft) {
  if (!world.aircraft) return;
  world.aircraft = world.aircraft.filter(item => item !== craft);
}

function killUnit(world, unit, attackerOwner = null) {
  world.units = world.units.filter(item => item !== unit);
  world.selectedUnitIds = world.selectedUnitIds.filter(id => id !== unit.id);
  const hq = world.structures.find(item => item.id === "hq-player");
  // 以戰養戰：擊敗敵軍單位可回收戰場物資
  if (isHostile("player", unit.owner) && (!attackerOwner || attackerOwner === "player") && hq && hq.hp > 0) {
    hq.inventory.wood = (hq.inventory.wood || 0) + 5;
    hq.inventory.iron = (hq.inventory.iron || 0) + 4;
  }
  // 政策「急速冷凍保存」：帶冷凍效果而死亡的敵人提供其血量 10% 的技術點。
  if (isHostile("player", unit.owner) && (!attackerOwner || attackerOwner === "player") && unit.frozen > 0 && policyActive(world, "cryoRecycle") && hq) {
    hq.inventory.techPoints = (hq.inventory.techPoints || 0) + unit.maxHp * 0.1;
  }
}

export function destroyBuilding(world, building, attackerOwner = null) {
  if (building.type === "hq" && building.owner === "player") {
    world.winner = attackerOwner || "enemy";
    return;
  }
  if (isHostile("player", building.owner) && (!attackerOwner || attackerOwner === "player")) {
    const hq = world.structures.find(item => item.id === "hq-player" && item.hp > 0);
    if (hq) {
      const bonus = building.type === "hq"
        ? { wood: 80, stone: 60, iron: 40, techPoints: 5 }
        : { wood: 15, stone: 10, iron: 8 };
      for (const [r, amt] of Object.entries(bonus)) hq.inventory[r] = (hq.inventory[r] || 0) + amt;
    }
  }
  world.structures = world.structures.filter(item => item !== building);
  const cell = world.cells[building.y][building.x];
  cell.blocked = false;
  setCellOwner(world, building.x, building.y, null);
  world.transferOrders = world.transferOrders.filter(order => order.fromId !== building.id && order.toId !== building.id);
  if (world.autoRoutes) {
    world.autoRoutes = world.autoRoutes.filter(route => route.fromId !== building.id && route.toId !== building.id);
  }
  if (world.selectedBuildingId === building.id) world.selectedBuildingId = null;
  if (building.type === "hq" && isHostile("player", building.owner)) {
    const remaining = world.structures.filter(item => item.type === "hq" && isHostile("player", item.owner) && item.hp > 0);
    if (!remaining.length && !world.endless) world.winner = "player";
    else {
      if (world.endless && !remaining.length) world.endlessRespawnTimer = Math.min(world.endlessRespawnTimer ?? 12, 12);
      pushCombatEvent(world, { kind: "hqDown", label: building.label, remaining: remaining.length, endless: Boolean(world.endless) });
    }
  }
}

export function getDemolishRefund(building) {
  if (!building || building.type === "hq" || building.type === "outpost") return {};
  const cost = BUILDING_DEFINITIONS[building.type]?.cost || {};
  const refund = {};
  for (const [resource, amount] of Object.entries(cost)) {
    const back = Math.floor(amount * 0.5);
    if (back > 0) refund[resource] = back;
  }
  return refund;
}

export function demolishBuilding(world, buildingId, owner = "player") {
  const building = world.structures.find(item => item.id === buildingId && item.owner === owner && item.hp > 0);
  if (!building) return { ok: false, reason: "找不到可拆除的我方建築。" };
  if (building.type === "hq" || building.type === "outpost") {
    return { ok: false, reason: "總部與前哨據點無法拆除。" };
  }
  const hq = world.structures.find(item => item.id === `hq-${owner}` && item.hp > 0);
  const refund = getDemolishRefund(building);
  if (hq) {
    for (const [resource, amount] of Object.entries(refund)) {
      hq.inventory[resource] = (hq.inventory[resource] || 0) + amount;
    }
  }
  destroyBuilding(world, building);
  return { ok: true, building, refund };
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
  const levelBoost = 1 + ((building.level || 1) - 1) * 0.15;
  const range = BUILDING_DEFINITIONS[building.type].station.range;
  const ammo = chooseAmmo(building, weapons);
  if (!ammo) return;
  const target = nearestTarget(world, building.owner, building, range, weapons.unitsOnly);
  if (!target) return;
  building.inventory[ammo.resource] -= ammo.cost;
  for (const [resource, amount] of Object.entries(ammo.extra || {})) building.inventory[resource] -= amount;
  building.cd = weapons.cooldown;
  // 政策「業餘發電廠」：火焰噴射器攻擊時額外發電（火力發電廠 20% = 2.4）。
  if (building.owner === "player" && building.type === "flamethrower" && policyActive(world, "amateurPlant")) {
    building.surgeTimer = 1.5;
  }
  addEffect(world, building, target, building.type);
  const victims = [target];
  if (weapons.splash) {
    for (const unit of world.units) {
      if (unit !== target && unit.owner === target.owner && distance(unit, target) <= weapons.splash + 1e-9) victims.push(unit);
    }
  }
  for (const victim of victims) {
    if (ammo.stun && isUnit(victim)) victim.stun = Math.max(victim.stun, ammo.stun);
    damageEntity(world, victim, ammo.damage * levelBoost, ammo.pierce || 0, building.owner);
  }
}

function advanceWire(world, building, dt) {
  building.cd -= dt;
  if (building.cd > 0) return;
  const targets = world.units.filter(unit => isHostile(building.owner, unit.owner) && Math.max(Math.abs(unit.x - building.x), Math.abs(unit.y - building.y)) <= 1);
  if (!targets.length) return;
  building.cd = WIRE.interval;
  const chip = building.owner === "player" && policyActive(world, "coolingChip") && (world.powers?.[building.owner]?.satisfaction ?? 1) > 0.25;
  const mult = chip ? 1.25 : 1;
  const levelBoost = 1 + ((building.level || 1) - 1) * 0.15;
  const freezing = (building.inventory.coolant || 0) + 1e-9 >= WIRE.coolantCost;
  if (freezing) building.inventory.coolant -= WIRE.coolantCost;
  for (const unit of targets) {
    unit.slow = Math.max(unit.slow, WIRE.slow * mult);
    if (freezing) {
      unit.frozen = Math.max(unit.frozen, WIRE.freeze * mult);
      unit.stun = Math.max(unit.stun, WIRE.freeze * mult);
    }
    addEffect(world, building, unit, "razorWire");
    damageEntity(world, unit, WIRE.damage * mult * levelBoost, 0, building.owner);
  }
}

function advanceAntiAir(world, building, dt) {
  building.cd = Math.max(0, (building.cd || 0) - dt);
  if (building.cd > 0) return;
  if ((building.inventory.missile || 0) + 1e-9 < 1) return;
  const brute = building.owner === "player" && policyActive(world, "bruteForce");
  if (brute && (building.inventory.oil || 0) + 1e-9 < 1) return;
  const range = BUILDING_DEFINITIONS.aaTower.station.range;
  let best = null;
  let bestDist = Infinity;
  for (const craft of world.aircraft || []) {
    if (!isHostile(building.owner, craft.owner) || craft.hp <= 0 || craft.uninterceptable) continue;
    const d = distance(building, craft);
    if (d <= range + 1e-9 && d < bestDist) { best = craft; bestDist = d; }
  }
  if (!best) return;
  building.inventory.missile -= 1;
  if (brute) building.inventory.oil -= 1;
  building.cd = 1.4;
  const baseDmg = 36 * (1 + ((building.level || 1) - 1) * 0.15);
  const dmg = brute ? baseDmg * 1.75 : baseDmg;
  addEffect(world, building, best, "aaTower");
  damageEntity(world, best, dmg, 1, building.owner);
}

export function launchSortie(world, baseBuildingId, kind, target = null, { randomFn = Math.random } = {}) {
  const base = world.structures.find(item => item.id === baseBuildingId && item.hp > 0);
  const spec = AIRCRAFT_SPECS[kind];
  if (!base || !spec) return { ok: false, reason: "無效的出擊基地或機種。" };
  const isPlayer = base.owner === "player";
  const isAirfield = base.type === "airfield";
  const canFactoryTakeoff = isPlayer && policyActive(world, "takeoffTest")
    && ["jetFactory", "bomberFactory", "hiTechFactory"].includes(base.type);
  if (!isAirfield && !canFactoryTakeoff) {
    return { ok: false, reason: "需要由機場出擊（或啟用「起飛測試」從戰機工廠直接出擊）。" };
  }
  if ((base.inventory[kind] || 0) < 1) {
    return { ok: false, reason: `${base.label}沒有足夠的${spec.label}。` };
  }
  if (!world.aircraft) world.aircraft = [];
  const activeCount = world.aircraft.filter(c => c.owner === base.owner).length;
  if (activeCount >= AIRCRAFT_CAP) {
    return { ok: false, reason: `空中出擊數量已達上限（${AIRCRAFT_CAP}）。` };
  }

  // 消耗出擊燃料（有油／電池才耗用，若均無仍可緊急無油短距起飛或依電動飛機判斷）
  const useElectric = isPlayer && policyActive(world, "electricAircraft");
  const fuelType = useElectric ? "battery" : "oil";
  if ((base.inventory[fuelType] || 0) >= 1) base.inventory[fuelType] -= 1;

  base.inventory[kind] -= 1;

  // 掛載加成與政策檢查
  let ammo = spec.ammo;
  if (isPlayer && policyActive(world, "reinforce") && (kind === "jet" || kind === "highAltFighter" || kind === "bomber")) {
    ammo = Math.round(ammo * 1.2);
  }
  let empLoaded = false;
  if (isPlayer && policyActive(world, "empPod") && (kind === "jet" || kind === "highAltFighter")) {
    if ((base.inventory.steel || 0) >= 1 && (base.inventory.battery || 0) >= 1) {
      base.inventory.steel -= 1;
      base.inventory.battery -= 1;
      empLoaded = true;
    }
  }
  const physicalGun = isPlayer && policyActive(world, "physicalGun") && (kind === "jet" || kind === "highAltFighter");
  const radiationDmg = (isPlayer && kind === "bomber" && (base.inventory.uraniumShell || 0) >= 1)
    ? (() => {
      base.inventory.uraniumShell -= 1;
      return policyActive(world, "criticalBullets") ? 6 * 1.5 : 6;
    })()
    : 0;

  let hp = spec.hp;
  // 起飛測試：無需機場直接工廠起飛時，有 1% 機率損壞。
  if (!isAirfield && canFactoryTakeoff && randomFn() < 0.01) {
    hp = Math.max(10, Math.round(hp * 0.75));
  }

  const dest = target || defaultAirTarget(world, base);
  const craft = {
    id: `air-${world.nextEntityId++}`,
    kind,
    label: spec.label,
    owner: base.owner,
    homeId: base.id,
    x: base.x,
    y: base.y,
    targetX: dest.x,
    targetY: dest.y,
    hp,
    maxHp: spec.hp,
    armor: spec.armor,
    speed: spec.speed,
    range: spec.range,
    damage: physicalGun ? Math.round(spec.damage * 0.5) : spec.damage,
    splash: spec.splash || 0,
    cooldown: spec.cooldown,
    cd: 0,
    ammo,
    maxAmmo: ammo,
    ttl: spec.ttl,
    targetsAir: spec.targetsAir,
    targetsGround: spec.targetsGround,
    preferBuildings: Boolean(spec.preferBuildings),
    uninterceptable: Boolean(spec.uninterceptable),
    empLoaded,
    radiationDmg,
    returning: false
  };
  world.aircraft.push(craft);
  return { ok: true, aircraft: craft };
}

function defaultAirTarget(world, base) {
  const enemyHq = world.structures
    .filter(s => s.type === "hq" && isHostile(base.owner, s.owner) && s.hp > 0)
    .sort((a, b) => distance(base, a) - distance(base, b))[0]
    || world.structures.find(s => isHostile(base.owner, s.owner) && s.hp > 0);
  if (enemyHq) return { x: enemyHq.x, y: enemyHq.y };
  return { x: base.x + (base.owner === "player" ? 12 : -12), y: base.y };
}

function nearestAirMissionTarget(world, craft) {
  let best = null;
  let bestDist = Infinity;
  if (craft.targetsAir) {
    for (const enemyAir of world.aircraft || []) {
      if (!isHostile(craft.owner, enemyAir.owner) || enemyAir.hp <= 0 || enemyAir.uninterceptable) continue;
      const d = distance(craft, enemyAir);
      if (d <= craft.range + 1e-9 && d < bestDist) { best = enemyAir; bestDist = d; }
    }
    if (best) return best;
  }
  if (!craft.targetsGround) return null;
  if (craft.preferBuildings) {
    for (const s of world.structures) {
      if (!isHostile(craft.owner, s.owner) || s.hp <= 0) continue;
      const d = distance(craft, s);
      if (d <= craft.range + 1e-9 && d < bestDist) { best = s; bestDist = d; }
    }
    if (best) return best;
  }
  return nearestTarget(world, craft.owner, craft, craft.range);
}

function nearestFriendlyAirfield(world, owner, origin) {
  let best = null;
  let bestDist = Infinity;
  for (const s of world.structures) {
    if (s.owner !== owner || s.type !== "airfield" || s.hp <= 0) continue;
    const d = distance(origin, s);
    if (d < bestDist) { best = s; bestDist = d; }
  }
  return best;
}

export function advanceAircraft(world, dt) {
  if (!world.aircraft || !world.aircraft.length) return;
  for (const craft of [...world.aircraft]) {
    if (craft.hp <= 0) continue;
    craft.ttl -= dt;
    craft.cd = Math.max(0, craft.cd - dt);
    let home = world.structures.find(s => s.id === craft.homeId && s.hp > 0);
    if (craft.ttl <= 0 || (craft.targetsGround && craft.ammo <= 0 && craft.maxAmmo > 0)) {
      craft.returning = true;
    }
    if (craft.returning && !home) {
      home = nearestFriendlyAirfield(world, craft.owner, craft);
      if (home) craft.homeId = home.id;
      else {
        // 原機場與任何備援機場皆已不存在：燃料耗盡後退出戰場並釋放空間
        killAircraft(world, craft);
        continue;
      }
    }

    const goal = craft.returning && home ? { x: home.x, y: home.y } : { x: craft.targetX, y: craft.targetY };
    const dx = goal.x - craft.x;
    const dy = goal.y - craft.y;
    const dist = Math.hypot(dx, dy);
    if (dist > 0.2) {
      const step = Math.min(dist, craft.speed * dt);
      craft.x += (dx / dist) * step;
      craft.y += (dy / dist) * step;
    } else if (craft.returning) {
      // 返航停回基地庫存
      if (home && !craft.uninterceptable) {
        home.inventory[craft.kind] = (home.inventory[craft.kind] || 0) + 1;
      }
      killAircraft(world, craft);
      continue;
    }

    if (!craft.returning && (craft.targetsGround || craft.targetsAir) && craft.cd <= 0 && (craft.maxAmmo === 0 || craft.ammo > 0)) {
      const target = nearestAirMissionTarget(world, craft);
      if (target) {
        if (craft.maxAmmo > 0) craft.ammo -= 1;
        craft.cd = craft.cooldown;
        addEffect(world, craft, target, craft.empLoaded ? "empGun" : craft.kind);
        const victims = [target];
        if (craft.splash > 0) {
          for (const unit of world.units) {
            if (unit !== target && unit.owner === target.owner && distance(unit, target) <= craft.splash + 1e-9) victims.push(unit);
          }
        }
        for (const victim of victims) {
          if (craft.empLoaded && isUnit(victim)) victim.stun = Math.max(victim.stun, 2.5);
          if (craft.radiationDmg > 0 && isUnit(victim)) victim.radiation = Math.max(victim.radiation || 0, 4);
          damageEntity(world, victim, craft.damage, 2, craft.owner);
        }
      }
    }
  }
}

export function advanceCombat(world, dt) {
  world.effects = world.effects.filter(effect => (effect.ttl -= dt) > 0);
  for (const unit of [...world.units]) {
    unit.cd = Math.max(0, unit.cd - dt);
    unit.stun = Math.max(0, unit.stun - dt);
    unit.slow = Math.max(0, unit.slow - dt);
    unit.frozen = Math.max(0, unit.frozen - dt);
    if (unit.radiation > 0) {
      unit.radiation = Math.max(0, unit.radiation - dt);
      const radDps = policyActive(world, "criticalBullets") ? 4.5 : 3;
      unit.hp -= radDps * dt;
      if (unit.hp <= 0) { unit.hp = 0; killUnit(world, unit); continue; }
    }
    if (unit.hp <= 0 || unit.stun > 0 || unit.cd > 0) continue;
    let target = unit.targetId
      ? ([...world.units, ...world.structures].find(e => e.id === unit.targetId && isHostile(unit.owner, e.owner) && e.hp > 0) || null)
      : null;
    if (unit.targetId && !target) unit.targetId = null;
    if (target && distance(unit, target) > unit.range + 1e-9) target = null;
    if (!target) target = nearestTarget(world, unit.owner, unit, unit.range);
    if (!target) continue;
    unit.cd = unit.cooldown;
    if (target.x !== unit.x || target.y !== unit.y) {
      unit.facing = Math.atan2(target.y - unit.y, target.x - unit.x);
    }
    addEffect(world, unit, target, unit.kind === "artillery" ? "artillery" : "unit");
    pushCombatEvent(world, { kind: unit.kind === "artillery" ? "heavy" : "shoot", x: unit.x, y: unit.y });
    const victims = [target];
    if (unit.splash > 0) {
      for (const foe of world.units) {
        if (foe !== target && isHostile(unit.owner, foe.owner) && foe.hp > 0 && distance(foe, target) <= unit.splash + 1e-9) {
          victims.push(foe);
        }
      }
    }
    for (const victim of victims) {
      const amt = victim === target ? unit.damage : Math.max(1, unit.damage * 0.55);
      damageEntity(world, victim, amt, unit.pierce || 0, unit.owner);
    }
  }
  for (const building of [...world.structures]) {
    if (building.surgeTimer > 0) building.surgeTimer = Math.max(0, building.surgeTimer - dt);
    if (building.hp <= 0 || !HOSTILE_OWNERS.has(building.owner)) continue;
    if (building.type === "razorWire") { advanceWire(world, building, dt); continue; }
    if (building.type === "aaTower") { advanceAntiAir(world, building, dt); continue; }
    const weapons = weaponsFor(world, building);
    if (!weapons) continue;
    building.cd = Math.max(0, (building.cd || 0) - dt);
    if (building.cd <= 0) fireStation(world, building, weapons);
  }
  advanceEngineers(world, dt);
  advanceAircraft(world, dt);
  advanceShields(world, dt);
}

/** 更新防護罩產生器投射力場與單位／建築護盾自動回充。 */
export function advanceShields(world, dt) {
  const activeGens = [];
  for (const b of world.structures) {
    if (b.type !== "shieldGen" || b.hp <= 0) continue;
    const def = BUILDING_DEFINITIONS.shieldGen?.shield;
    const sat = world.powers?.[b.owner]?.satisfaction ?? 1;
    if (!def || sat < 0.2) {
      b.blockedReason = "電力不足";
      continue;
    }
    b.blockedReason = null;
    const level = b.level || 1;
    const quality = b.quality || 1;
    activeGens.push({
      owner: b.owner,
      x: b.x,
      y: b.y,
      radius: def.radius + (level - 1) * 0.6,
      maxBuildingShield: Math.round(def.maxBuildingShield * (1 + (level - 1) * 0.25)),
      maxUnitShield: Math.round(def.maxUnitShield * (1 + (level - 1) * 0.25)),
      regen: def.regenPerSec * quality * sat
    });
  }

  for (const b of world.structures) {
    if (b.hp <= 0) continue;
    let bestCap = 0;
    let bestRegen = 0;
    for (const g of activeGens) {
      if (g.owner !== b.owner) continue;
      if (Math.hypot(b.x - g.x, b.y - g.y) <= g.radius + 0.05) {
        bestCap = Math.max(bestCap, g.maxBuildingShield);
        bestRegen = Math.max(bestRegen, g.regen);
      }
    }
    b.maxShield = bestCap;
    if (bestCap <= 0) {
      if ((b.shield || 0) > 0) b.shield = Math.max(0, b.shield - dt * 15);
      continue;
    }
    b.shieldCd = Math.max(0, (b.shieldCd || 0) - dt);
    if ((b.shield || 0) > bestCap) b.shield = Math.max(bestCap, b.shield - dt * 15);
    else if (b.shieldCd <= 0 && (b.shield || 0) < bestCap) {
      b.shield = Math.min(bestCap, (b.shield || 0) + bestRegen * dt);
    }
  }

  for (const u of world.units) {
    if (u.hp <= 0) continue;
    const spec = UNIT_TYPES[u.kind] || UNIT_TYPES.infantry;
    let bestCap = spec.maxShield || 0;
    let regen = spec.shieldRegen || 0;
    for (const g of activeGens) {
      if (g.owner !== u.owner) continue;
      if (Math.hypot(u.x - g.x, u.y - g.y) <= g.radius + 0.05) {
        bestCap = Math.max(bestCap, g.maxUnitShield);
        regen = Math.max(regen, g.regen * 0.85);
      }
    }
    u.maxShield = bestCap;
    if (bestCap <= 0) {
      if ((u.shield || 0) > 0) u.shield = Math.max(0, u.shield - dt * 12);
      continue;
    }
    u.shieldCd = Math.max(0, (u.shieldCd || 0) - dt);
    if ((u.shield || 0) > bestCap) u.shield = Math.max(bestCap, u.shield - dt * 12);
    else if (u.shieldCd <= 0 && (u.shield || 0) < bestCap) {
      u.shield = Math.min(bestCap, (u.shield || 0) + regen * dt);
    }
  }
}

function advanceEngineers(world, dt) {
  for (const unit of world.units) {
    if (!unit.repairRate || unit.hp <= 0 || unit.stun > 0) continue;
    unit.repairFxCd = Math.max(0, (unit.repairFxCd || 0) - dt);
    const damaged = world.structures
      .filter(s => s.owner === unit.owner && s.hp > 0 && s.hp < s.maxHp && distance(unit, s) <= 2.8)
      .sort((a, b) => (a.hp / a.maxHp) - (b.hp / b.maxHp))[0];
    if (!damaged) continue;
    damaged.hp = Math.min(damaged.maxHp, damaged.hp + unit.repairRate * dt);
    if (unit.repairFxCd <= 0) {
      addEffect(world, unit, damaged, "repair");
      unit.repairFxCd = 0.45;
    }
  }
}

// ---------- 單位訓練（總部與兵工廠） ----------
export function unitCount(world, owner) {
  return world.units.filter(unit => unit.owner === owner).length;
}

export function unitCapFor(world, owner = "player") {
  const barracks = world.structures.filter(s => s.owner === owner && s.hp > 0 && s.type === "barracks").length;
  return Math.min(MAX_UNIT_CAP, UNIT_CAP + barracks * BARRACKS_CAP_BONUS);
}

export const isUnitTrainer = building => Boolean(building && (building.type === "hq" || building.type === "barracks"));

export function unitLockReason(world, kind) {
  const spec = UNIT_TYPES[kind];
  if (!spec?.requires) return null;
  if ((world.tech?.unlocked || []).includes(spec.requires)) return null;
  return TECH_NODES.find(n => n.id === spec.requires)?.label || spec.requires;
}

export function trainUnit(world, owner, kind = "infantry", trainerId = null) {
  const hq = world.structures.find(item => item.id === `hq-${owner}` && item.hp > 0);
  if (!hq) return { ok: false, reason: "找不到總部。" };
  const trainer = trainerId
    ? world.structures.find(item => item.id === trainerId && item.owner === owner && item.hp > 0 && isUnitTrainer(item))
    : hq;
  if (!trainer) return { ok: false, reason: "找不到可訓練單位的建築。" };
  const spec = UNIT_TYPES[kind] || UNIT_TYPES.infantry;
  if (owner === "player") {
    const locked = unitLockReason(world, spec.id);
    if (locked) return { ok: false, reason: `${spec.label}需先解鎖科技：${locked}。` };
  }
  if (trainer.training) return { ok: false, reason: `${trainer.label}正在訓練單位。` };
  const cap = unitCapFor(world, owner);
  if (unitCount(world, owner) >= cap) return { ok: false, reason: `單位數量已達上限（${cap}）。` };
  const missing = Object.entries(spec.cost).filter(([resource, amount]) => (hq.inventory[resource] || 0) + 1e-9 < amount);
  if (missing.length) return { ok: false, reason: "總部庫存不足。", missing };
  for (const [resource, amount] of Object.entries(spec.cost)) hq.inventory[resource] -= amount;
  const speedBoost = (trainer.type === "barracks" ? 1.5 : 1) * (trainer.quality || 1);
  const duration = Number((spec.duration / speedBoost).toFixed(2));
  trainer.training = { progress: 0, duration, kind: spec.id };
  return { ok: true, kind: spec.id, trainerId: trainer.id, duration };
}

export function setAutoTrain(world, buildingId, kind = null) {
  const trainer = world.structures.find(item => item.id === buildingId && item.hp > 0 && isUnitTrainer(item));
  if (!trainer) return { ok: false, reason: "找不到可自動訓練的建築。" };
  trainer.autoTrain = kind && UNIT_TYPES[kind] ? kind : null;
  return { ok: true, autoTrain: trainer.autoTrain };
}

export function advanceTraining(world, dt) {
  for (const trainer of world.structures) {
    if (!isUnitTrainer(trainer) || trainer.hp <= 0) continue;
    if (!trainer.training) {
      if (trainer.autoTrain) trainUnit(world, trainer.owner, trainer.autoTrain, trainer.id);
      continue;
    }
    trainer.training.progress += dt;
    if (trainer.training.progress < trainer.training.duration) continue;
    const spot = freeSpotNear(world, trainer);
    if (!spot) { trainer.training.progress = trainer.training.duration; continue; }
    const id = `unit-${world.nextEntityId++}`;
    const kind = trainer.training.kind || "infantry";
    const spec = UNIT_TYPES[kind] || UNIT_TYPES.infantry;
    const label = trainer.owner === "player" ? spec.label : `${trainer.owner === "rival" ? "紫軍" : "敵方"}${spec.short}`;
    world.units.push(createUnit(id, label, spot.x, spot.y, trainer.owner, kind));
    trainer.training = null;
    if (trainer.autoTrain) trainUnit(world, trainer.owner, trainer.autoTrain, trainer.id);
  }
}

function freeSpotNear(world, origin) {
  for (let radius = 1; radius <= 8; radius++) {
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
