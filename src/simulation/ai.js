import { BUILDING_DEFINITIONS, RECIPES } from "./economy.js";
import { UNIT_CAP, launchSortie, trainUnit, unitCount } from "./combat.js";
import { isWalkable } from "./grid.js";
import { EXTRA, EXTRA_INTERVAL, PLAN } from "../data/ai-plan.js";
import { acceptsResource } from "./tech.js";
import {
  addProductionJob, buildAt, checkBuild, createTransferOrder, getUpgradeCost, issueMove, setBuildingOutput, upgradeBuilding
} from "./world.js";

/**
 * 敵方 AI：和玩家走同一套規則經營工業（礦井、發電、工廠、攻擊站、防空、機場與訓練單位），
 * 但不受科技樹與政策限制。決策每 2 秒一次；所有數字皆為原型暫定值。
 */
const TICK = 2;
const FIRST_WAVE = 300;
const MIN_WAVE_GAP = 75;
const AI_MAX_UPGRADE_LEVEL = 2;

const JOBS = {
  arrowFactory: ["arrow"], steelworks: ["steel"], ammoFactory: ["bullet", "steelBullet"],
  samFactory: ["missile"], jetFactory: ["jet"]
};
const AMMO_STOCK = {
  flamethrower: { oil: 20, wood: 12 }, crossbow: { arrow: 30 }, gunTurret: { bullet: 40, steelBullet: 20 },
  aaTower: { missile: 12 }, airfield: { oil: 10, jet: 3 }
};

export function createAIState() {
  return { timer: 0, wave: 0, waveTimer: FIRST_WAVE, planIndex: 0, extraIndex: 0, extraTimer: EXTRA_INTERVAL, builtExtra: 0, upgradeTimer: 110 };
}

const hqOf = world => world.structures.find(item => item.id === "hq-enemy" && item.hp > 0)
  || world.structures.find(item => item.type === "hq" && item.owner === "enemy" && item.hp > 0);
const enemyHqsOf = world => world.structures.filter(item => item.type === "hq" && item.owner === "enemy" && item.hp > 0);

export function advanceAI(world, dt) {
  const ai = world.ai;
  if (!ai || world.winner) return;
  ai.waveTimer -= dt;
  ai.extraTimer -= dt;
  ai.upgradeTimer = (ai.upgradeTimer ?? 110) - dt;
  ai.timer += dt;
  if (ai.timer < TICK) return;
  ai.timer -= TICK;
  const hqs = enemyHqsOf(world);
  if (!hqs.length) return;
  const primary = hqs[0];
  build(world, ai, primary);
  setupJobs(world);
  for (const hq of hqs) supply(world, hq);
  maybeUpgrade(world, ai, primary);
  train(world, ai, hqs);
  attack(world, ai);
}

function findSpot(world, entry, anchorHq = null) {
  const ox = anchorHq ? anchorHq.x - 43 : 0;
  const oy = anchorHq ? anchorHq.y - 16 : 0;
  const ax = entry.at[0] + ox;
  const ay = entry.at[1] + oy;
  for (let radius = 0; radius <= 6; radius++) {
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
        const x = ax + dx;
        const y = ay + dy;
        if (checkBuild(world, entry.type, x, y, "enemy", anchorHq?.id).ok) return { x, y };
      }
    }
  }
  return null;
}

function place(world, entry, anchorHq = null) {
  const hq = anchorHq || hqOf(world);
  const affordable = Object.entries(BUILDING_DEFINITIONS[entry.type].cost).every(([resource, amount]) => (hq.inventory[resource] || 0) >= amount);
  if (!affordable) return "wait";
  const spot = findSpot(world, entry, anchorHq);
  if (!spot) return "skip";
  const result = buildAt(world, entry.type, spot.x, spot.y, "enemy", hq.id);
  if (!result.ok) return "wait";
  if (entry.output) setBuildingOutput(world, result.building.id, entry.output);
  return "ok";
}

function build(world, ai, primary) {
  const hqs = enemyHqsOf(world);
  if (ai.planIndex < PLAN.length) {
    const outcome = place(world, PLAN[ai.planIndex], primary);
    if (outcome !== "wait") ai.planIndex += 1; // 放不下的項目直接跳過，避免卡死
  } else if (ai.extraTimer <= 0) {
    const entry = EXTRA[ai.extraIndex % EXTRA.length];
    const outcome = place(world, entry, primary);
    if (outcome !== "wait") { ai.extraIndex += 1; ai.extraTimer = EXTRA_INTERVAL; }
  }
  // 多敵營模式：北、南要塞各自依自身進度獨立擴張基地
  for (const hq of hqs) {
    if (hq === primary) continue;
    const idx = hq.aiPlanIndex || 0;
    if (idx < PLAN.length) {
      const outcome = place(world, PLAN[idx], hq);
      if (outcome !== "wait") hq.aiPlanIndex = idx + 1;
    }
  }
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
const PRODUCT_CAP = { arrow: 80, steel: 60, bullet: 100, steelBullet: 60, missile: 20, jet: 6 };

function maybeUpgrade(world, ai, hq) {
  if (ai.planIndex < 8 || ai.upgradeTimer > 0) return;
  const targets = world.structures
    .filter(s => s.owner === "enemy" && s.hp > 0 && s.level < AI_MAX_UPGRADE_LEVEL && ["hq", "aaTower", "gunTurret", "thermalPlant"].includes(s.type))
    .sort((a, b) => a.level - b.level);
  for (const target of targets) {
    const cost = getUpgradeCost(target);
    if (!cost) continue;
    const spare = Object.entries(cost).every(([r, n]) => (hq.inventory[r] || 0) >= n + (RESERVE[r] || 0));
    if (spare && upgradeBuilding(world, target.id, "enemy").ok) {
      ai.upgradeTimer = 110;
      return;
    }
  }
}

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
    if (building.owner !== "enemy" || building.type === "hq" || building.hp <= 0) continue;
    if (world.multiEnemy && Math.hypot(building.x - hq.x, building.y - hq.y) > 16) continue;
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

function train(world, ai, hqs = enemyHqsOf(world)) {
  const cap = world.multiEnemy ? Math.min(16, 4 + ai.wave * 2) : Math.min(10, 2 + ai.wave);
  if (ai.planIndex < 7 || unitCount(world, "enemy") >= cap) return;
  for (const hq of hqs) {
    if (!hq.training && unitCount(world, "enemy") < cap) trainUnit(world, "enemy", "infantry", hq.id);
  }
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
    if (army.length < 2) ai.waveTimer = 25;
    else {
      ai.wave += 1;
      ai.waveTimer = Math.max(MIN_WAVE_GAP, 115 - ai.wave * 5);
      for (const unit of army) unit.mission = "attack";
      const airfield = world.structures.find(s => s.owner === "enemy" && s.type === "airfield" && s.hp > 0 && (s.inventory.jet || 0) >= 1);
      if (airfield) launchSortie(world, airfield.id, "jet");
    }
  }
  for (const unit of army) {
    if (unit.aiMoveCd > 0) unit.aiMoveCd = Math.max(0, unit.aiMoveCd - TICK);
    if (unit.mission !== "attack" || unit.path.length || unit.stun > 0 || unit.aiMoveCd > 0) continue;
    const target = nearestPlayerTarget(world, unit);
    if (!target || distance(unit, target) <= unit.range) continue; // 已在射程內，原地交戰
    // 建築格本身不可通行，所以往目標「靠敵方這一側」的空格前進。
    const spot = approachCell(world, unit, target);
    if (spot && issueMove(world, [unit.id], spot.x, spot.y)) continue;
    // 若目標被防禦城牆完全圍住無路可達，就近攻打外圍城牆或可接近的我方防線（限制最多檢查 4 座最近建築，避免大量尋路卡頓）
    let routed = false;
    const blockers = world.structures.filter(s => s.owner === "player" && s.hp > 0).sort((a, b) => distance(unit, a) - distance(unit, b)).slice(0, 4);
    for (const blocker of blockers) {
      const edge = approachCell(world, unit, blocker);
      if (edge && issueMove(world, [unit.id], edge.x, edge.y, { targetId: blocker.id })) { routed = true; break; }
    }
    if (!routed) unit.aiMoveCd = 4;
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
