import { BUILDING_DEFINITIONS, RECIPES } from "./economy.js";
import { UNIT_CAP, trainUnit, unitCount } from "./combat.js";
import { isWalkable } from "./grid.js";
import { acceptsResource } from "./tech.js";
import {
  addProductionJob, buildAt, checkBuild, createTransferOrder, issueMove, setBuildingOutput
} from "./world.js";

/**
 * 敵方 AI：和玩家走同一套規則經營工業（礦井、發電、工廠、攻擊站、訓練單位），
 * 但不受科技樹與政策限制。決策每 2 秒一次；所有數字皆為原型暫定值。
 */
const TICK = 2;
const FIRST_WAVE = 240;
const MIN_WAVE_GAP = 50;

// 建造順序：依序、前一項買得起才建下一項。
const PLAN = [
  { type: "commonMine", output: "wood", at: [41, 13] },
  { type: "commonMine", output: "oil", at: [41, 19] },
  { type: "thermalPlant", at: [45, 13] },
  { type: "metalMine", output: "iron", at: [34, 13] },
  { type: "commonMine", output: "stone", at: [45, 19] },
  { type: "arrowFactory", at: [45, 16] },
  { type: "metalMine", output: "copper", at: [34, 13] },
  { type: "crossbow", at: [38, 14] },
  { type: "steelworks", at: [46, 10] },
  { type: "commonMine", output: "wood", at: [43, 11] },
  { type: "ammoFactory", at: [46, 22] },
  { type: "gunTurret", at: [38, 18] },
  { type: "razorWire", at: [36, 16] },
  { type: "flamethrower", at: [37, 16] },
  { type: "gunTurret", at: [38, 11] },
  { type: "crossbow", at: [38, 21] }
];
// 計畫完成後，每隔一段時間補強的防禦建築。
const EXTRA = [
  { type: "gunTurret", at: [38, 16] }, { type: "crossbow", at: [37, 13] }, { type: "flamethrower", at: [37, 19] },
  { type: "razorWire", at: [35, 14] }, { type: "razorWire", at: [35, 18] }
];
const EXTRA_INTERVAL = 70;

const JOBS = {
  arrowFactory: ["arrow"], steelworks: ["steel"], ammoFactory: ["bullet", "steelBullet"]
};
const AMMO_STOCK = { flamethrower: { oil: 20, wood: 12 }, crossbow: { arrow: 30 }, gunTurret: { bullet: 40, steelBullet: 20 } };

export function createAIState() {
  return { timer: 0, wave: 0, waveTimer: FIRST_WAVE, planIndex: 0, extraIndex: 0, extraTimer: EXTRA_INTERVAL, builtExtra: 0 };
}

const hqOf = world => world.structures.find(item => item.id === "hq-enemy" && item.hp > 0);

export function advanceAI(world, dt) {
  const ai = world.ai;
  if (!ai || world.winner) return;
  ai.waveTimer -= dt;
  ai.extraTimer -= dt;
  ai.timer += dt;
  if (ai.timer < TICK) return;
  ai.timer -= TICK;
  const hq = hqOf(world);
  if (!hq) return;
  build(world, ai);
  setupJobs(world);
  supply(world, hq);
  train(world, ai);
  attack(world, ai);
}

function findSpot(world, entry) {
  const [ax, ay] = entry.at;
  for (let radius = 0; radius <= 6; radius++) {
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
        const x = ax + dx;
        const y = ay + dy;
        if (checkBuild(world, entry.type, x, y, "enemy").ok) return { x, y };
      }
    }
  }
  return null;
}

function place(world, entry) {
  const hq = hqOf(world);
  const affordable = Object.entries(BUILDING_DEFINITIONS[entry.type].cost).every(([resource, amount]) => (hq.inventory[resource] || 0) >= amount);
  if (!affordable) return "wait";
  const spot = findSpot(world, entry);
  if (!spot) return "skip";
  const result = buildAt(world, entry.type, spot.x, spot.y, "enemy");
  if (!result.ok) return "wait";
  if (entry.output) setBuildingOutput(world, result.building.id, entry.output);
  return "ok";
}

function build(world, ai) {
  if (ai.planIndex < PLAN.length) {
    const outcome = place(world, PLAN[ai.planIndex]);
    if (outcome !== "wait") ai.planIndex += 1; // 放不下的項目直接跳過，避免卡死
    return;
  }
  if (ai.extraTimer > 0) return;
  const entry = EXTRA[ai.extraIndex % EXTRA.length];
  const outcome = place(world, entry);
  if (outcome !== "wait") { ai.extraIndex += 1; ai.extraTimer = EXTRA_INTERVAL; }
}

function setupJobs(world) {
  for (const building of world.structures) {
    if (building.owner !== "enemy" || building.jobs.length || !JOBS[building.type]) continue;
    const recipes = JOBS[building.type];
    for (const id of recipes) addProductionJob(world, building.id, id);
    for (const job of building.jobs) job.allocation = Math.floor(100 / recipes.length);
  }
  // 成品庫存夠多就暫停，避免把木頭、鐵耗光。
  const hq = hqOf(world);
  for (const building of world.structures) {
    if (building.owner !== "enemy" || !JOBS[building.type]) continue;
    const base = Math.floor(100 / JOBS[building.type].length);
    for (const job of building.jobs) {
      const product = Object.keys(RECIPES[job.recipeId].outputs)[0];
      job.allocation = (hq?.inventory[product] || 0) >= PRODUCT_CAP[product] ? 0 : base;
    }
  }
}
const PRODUCT_CAP = { arrow: 80, steel: 60, bullet: 100, steelBullet: 60 };

function desiredStock(building) {
  const want = {};
  const definition = BUILDING_DEFINITIONS[building.type];
  if (definition.generator) want[definition.generator.fuel] = 30;
  for (const job of building.jobs) {
    for (const [resource, amount] of Object.entries(RECIPES[job.recipeId].inputs)) want[resource] = Math.max(want[resource] || 0, amount * 6);
  }
  Object.assign(want, AMMO_STOCK[building.type]);
  return want;
}

function pending(world, buildingId, resource) {
  return world.transferOrders.filter(order => order.toId === buildingId && order.resource === resource)
    .reduce((sum, order) => sum + order.amount, 0);
}

/** 以總部為集散點：多餘的產出送回總部，缺少的原料與彈藥從總部補給。 */
function supply(world, hq) {
  for (const building of world.structures) {
    if (building.owner !== "enemy" || building === hq || building.hp <= 0) continue;
    for (const [resource, amount] of Object.entries(building.inventory)) {
      if (amount >= 4 && !acceptsResource(world.enemyView, building.type, resource)) {
        createTransferOrder(world, building.id, hq.id, resource, Math.floor(amount));
      }
    }
    for (const [resource, target] of Object.entries(desiredStock(building))) {
      const have = (building.inventory[resource] || 0) + pending(world, building.id, resource);
      const available = Math.floor((hq.inventory[resource] || 0) - (RESERVE[resource] || 0));
      if (have >= target * 0.5 || available < 1) continue;
      createTransferOrder(world, hq.id, building.id, resource, Math.min(Math.ceil(target - have), available));
    }
  }
}
// 總部保留的建造／訓練用量，避免補給把它們抽乾。
const RESERVE = { wood: 40, iron: 15, stone: 40 };

function train(world, ai) {
  if (ai.planIndex < 7 || unitCount(world, "enemy") >= Math.min(UNIT_CAP, 3 + ai.wave * 2)) return;
  trainUnit(world, "enemy");
}

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function nearestPlayerTarget(world, unit) {
  let best = null;
  let bestDistance = Infinity;
  for (const entity of [...world.units, ...world.structures]) {
    if (entity.owner !== "player" || entity.hp <= 0) continue;
    const d = distance(unit, entity);
    if (d < bestDistance) { best = entity; bestDistance = d; }
  }
  return best;
}

function attack(world, ai) {
  const army = world.units.filter(unit => unit.owner === "enemy");
  if (ai.waveTimer <= 0) {
    if (army.length < 2) ai.waveTimer = 20;
    else {
      ai.wave += 1;
      ai.waveTimer = Math.max(MIN_WAVE_GAP, 90 - ai.wave * 5);
      for (const unit of army) unit.mission = "attack";
    }
  }
  for (const unit of army) {
    if (unit.mission !== "attack" || unit.path.length || unit.stun > 0) continue;
    const target = nearestPlayerTarget(world, unit);
    if (!target || distance(unit, target) <= unit.range) continue; // 已在射程內，原地交戰
    // 建築格本身不可通行，所以往目標「靠敵方這一側」的空格前進。
    const spot = approachCell(world, unit, target);
    if (spot) issueMove(world, [unit.id], spot.x, spot.y);
  }
}

function approachCell(world, unit, target) {
  let best = null;
  let bestDistance = Infinity;
  const reach = Math.max(1, unit.range - 1);
  for (let dy = -reach; dy <= reach; dy++) {
    for (let dx = -reach; dx <= reach; dx++) {
      const x = target.x + dx;
      const y = target.y + dy;
      if (!isWalkable(world, x, y, unit.id)) continue;
      const d = Math.hypot(x - unit.x, y - unit.y);
      if (d < bestDistance) { best = { x, y }; bestDistance = d; }
    }
  }
  return best;
}
