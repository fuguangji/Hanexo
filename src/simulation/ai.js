import { BUILDING_DEFINITIONS, RECIPES } from "./economy.js";
import { UNIT_TYPES, isHostile, launchSortie, trainUnit, unitCapFor, unitCount } from "./combat.js";
import { isWalkable } from "./grid.js";
import { EXTRA, EXTRA_INTERVAL, PLAN } from "../data/ai-plan.js";
import { acceptsResource } from "./tech.js";
import {
  addProductionJob, buildAt, checkBuild, createTransferOrder, getUpgradeCost,
  issueMove, repairBuilding, setBuildingOutput, spawnEndlessEnemyBase, upgradeBuilding
} from "./world.js";

/**
 * 智慧型多陣營 AI（支援紅軍 enemy 與三方混戰紫軍 rival）。
 * 依實際礦脈自動找點、損毀重建、修護建築、多兵種混編、搶佔中立據點、遇襲回防與集火推進。
 */
const TICK = 2;
const FIRST_WAVE = 300;
const MIN_WAVE_GAP = 65;
const AI_MAX_UPGRADE_LEVEL = 4;

export const AI_DIFFICULTIES = {
  normal: { label: "標準", stockScale: 1, firstWave: FIRST_WAVE, minWaveGap: MIN_WAVE_GAP, baseWaveGap: 110, extraScale: 1, upgradeTimer: 90, maxLevel: AI_MAX_UPGRADE_LEVEL, capBonus: 0 },
  hard: { label: "強襲", stockScale: 1.35, firstWave: 245, minWaveGap: 55, baseWaveGap: 92, extraScale: 0.78, upgradeTimer: 65, maxLevel: 5, capBonus: 3 },
  brutal: { label: "夢魘", stockScale: 1.75, firstWave: 195, minWaveGap: 45, baseWaveGap: 76, extraScale: 0.6, upgradeTimer: 45, maxLevel: 5, capBonus: 6 }
};

export const aiDifficultySpec = difficulty => AI_DIFFICULTIES[difficulty] || AI_DIFFICULTIES.normal;

const JOBS = {
  arrowFactory: ["arrow"], steelworks: ["steel"], ammoFactory: ["bullet", "steelBullet"],
  samFactory: ["missile"], jetFactory: ["jet"]
};
const AMMO_STOCK = {
  flamethrower: { oil: 20, wood: 12 }, crossbow: { arrow: 30 }, gunTurret: { bullet: 40, steelBullet: 20 },
  aaTower: { missile: 12 }, airfield: { oil: 10, jet: 3 }
};
const PRODUCT_CAP = { arrow: 80, steel: 60, bullet: 100, steelBullet: 60, missile: 20, jet: 6 };
const RESERVE = { wood: 40, iron: 15, stone: 40 };
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

export function createAIState({ waveOffset = 0, difficulty = "normal" } = {}) {
  const spec = aiDifficultySpec(difficulty);
  return {
    timer: 0, wave: 0, waveTimer: spec.firstWave + waveOffset,
    planIndex: 0, extraIndex: 0, extraTimer: Math.round(EXTRA_INTERVAL * spec.extraScale),
    builtExtra: 0, upgradeTimer: spec.upgradeTimer, outpostTimer: 45
  };
}

const hqsOf = (world, owner) => world.structures.filter(item => item.type === "hq" && item.owner === owner && item.hp > 0);
const primaryHqOf = (world, owner) => world.structures.find(item => item.id === `hq-${owner}` && item.hp > 0) || hqsOf(world, owner)[0] || null;

export function advanceAI(world, dt) {
  if (world.winner) return;
  if (world.endless) {
    const hostileHqs = world.structures.filter(s => s.type === "hq" && isHostile("player", s.owner) && s.hp > 0);
    if (hostileHqs.length < 4) {
      world.endlessRespawnTimer = (world.endlessRespawnTimer ?? 32) - dt;
      if (world.endlessRespawnTimer <= 0) {
        if (!spawnEndlessEnemyBase(world)) world.endlessRespawnTimer = 8;
      }
    }
  }
  if (world.ai) stepFactionAI(world, world.ai, "enemy", dt);
  if (world.rivalAi) stepFactionAI(world, world.rivalAi, "rival", dt);
}

function stepFactionAI(world, ai, owner, dt) {
  ai.waveTimer -= dt;
  ai.extraTimer -= dt;
  ai.upgradeTimer = (ai.upgradeTimer ?? 95) - dt;
  ai.outpostTimer = (ai.outpostTimer ?? 45) - dt;
  ai.timer += dt;
  if (ai.timer < TICK) return;
  ai.timer -= TICK;

  const hqs = hqsOf(world, owner);
  if (!hqs.length) return;
  const primary = hqs[0];

  build(world, ai, owner, primary, hqs);
  setupJobs(world, owner, primary);
  for (const hq of hqs) supply(world, owner, hq);
  maintainBase(world, ai, owner, primary);
  train(world, ai, owner, hqs);
  commandForces(world, ai, owner, hqs);
}

function findSpotNear(world, type, anchorX, anchorY, owner, anchorHqId, maxRadius = 6) {
  for (let radius = 0; radius <= maxRadius; radius++) {
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
        const x = anchorX + dx;
        const y = anchorY + dy;
        if (checkBuild(world, type, x, y, owner, anchorHqId).ok) return { x, y };
      }
    }
  }
  return null;
}

function findSpot(world, entry, owner, anchorHq = null) {
  const def = BUILDING_DEFINITIONS[entry.type];
  if (def?.extractor?.kind === "deposit" && anchorHq) {
    // 依真實礦脈座標放置金屬礦井／煉礦場，不依賴固定寫死座標。
    const veins = world.resourceNodes
      .filter(n => n.type === def.extractor.deposit && n.amount > 0 && distance(n, anchorHq) <= 22)
      .sort((a, b) => distance(a, anchorHq) - distance(b, anchorHq));
    for (const vein of veins.slice(0, 3)) {
      const spot = findSpotNear(world, entry.type, vein.x, vein.y, owner, anchorHq.id, 3);
      if (spot) return spot;
    }
  }
  const ox = anchorHq ? anchorHq.x - 43 : 0;
  const oy = anchorHq ? anchorHq.y - 16 : 0;
  return findSpotNear(world, entry.type, entry.at[0] + ox, entry.at[1] + oy, owner, anchorHq?.id, 6);
}

function place(world, entry, owner, anchorHq = null) {
  const hq = anchorHq || primaryHqOf(world, owner);
  if (!hq) return "skip";
  const affordable = Object.entries(BUILDING_DEFINITIONS[entry.type].cost).every(([resource, amount]) => (hq.inventory[resource] || 0) >= amount);
  if (!affordable) return "wait";
  const spot = findSpot(world, entry, owner, anchorHq);
  if (!spot) return "skip";
  const result = buildAt(world, entry.type, spot.x, spot.y, owner, hq.id);
  if (!result.ok) return "wait";
  if (entry.output) setBuildingOutput(world, result.building.id, entry.output);
  return "ok";
}

function rebuildCoreIfLost(world, ai, owner, primary) {
  if (ai.planIndex < 4) return false;
  const owned = world.structures.filter(s => s.owner === owner && s.hp > 0);
  if (!owned.some(s => s.type === "thermalPlant")) {
    return place(world, { type: "thermalPlant", at: [45, 13] }, owner, primary) === "ok";
  }
  if (!owned.some(s => s.type === "commonMine" && s.output === "wood")) {
    return place(world, { type: "commonMine", output: "wood", at: [41, 13] }, owner, primary) === "ok";
  }
  if (!owned.some(s => s.type === "commonMine" && s.output === "oil")) {
    return place(world, { type: "commonMine", output: "oil", at: [41, 19] }, owner, primary) === "ok";
  }
  if (ai.planIndex >= 8 && !owned.some(s => s.type === "barracks")) {
    return place(world, { type: "barracks", at: [40, 16] }, owner, primary) === "ok";
  }
  return false;
}

function build(world, ai, owner, primary, hqs) {
  if (rebuildCoreIfLost(world, ai, owner, primary)) return;
  for (const hq of hqs) {
    if (hq.aiPlanIndex === undefined) hq.aiPlanIndex = hq === primary ? ai.planIndex : 0;
    if (hq.aiPlanIndex < PLAN.length) {
      const outcome = place(world, PLAN[hq.aiPlanIndex], owner, hq);
      if (outcome !== "wait") hq.aiPlanIndex += 1;
      if (hq === primary) ai.planIndex = hq.aiPlanIndex;
    } else if (hq === primary && ai.extraTimer <= 0) {
      const entry = EXTRA[ai.extraIndex % EXTRA.length];
      const outcome = place(world, entry, owner, primary);
      if (outcome !== "wait") {
        ai.extraIndex += 1;
        ai.extraTimer = Math.round(EXTRA_INTERVAL * aiDifficultySpec(world.difficulty).extraScale);
      }
    }
  }
}

function setupJobs(world, owner, hq) {
  for (const building of world.structures) {
    if (building.owner !== owner || building.jobs.length || !JOBS[building.type]) continue;
    const recipes = JOBS[building.type];
    for (const id of recipes) addProductionJob(world, building.id, id);
    for (const job of building.jobs) job.allocation = Math.floor(100 / recipes.length);
  }
  for (const building of world.structures) {
    if (building.owner !== owner || !JOBS[building.type]) continue;
    const base = Math.floor(100 / JOBS[building.type].length);
    for (const job of building.jobs) {
      const product = Object.keys(RECIPES[job.recipeId].outputs)[0];
      job.allocation = (hq?.inventory[product] || 0) >= PRODUCT_CAP[product] ? 0 : base;
    }
  }
}

function maintainBase(world, ai, owner, hq) {
  if (!hq) return;
  // 受損建築優先修補（保留基礎儲備）
  const damaged = world.structures
    .filter(s => s.owner === owner && s.hp > 0 && s.hp < s.maxHp * 0.85)
    .sort((a, b) => (a.hp / a.maxHp) - (b.hp / b.maxHp))[0];
  if (damaged && (hq.inventory.wood || 0) > RESERVE.wood + 12 && (hq.inventory.stone || 0) > RESERVE.stone + 8) {
    repairBuilding(world, damaged.id, owner);
  }
  if (ai.planIndex < 8 || ai.upgradeTimer > 0) return;
  const spec = aiDifficultySpec(world.difficulty);
  const maxLevel = Math.max(world.epic ? 5 : AI_MAX_UPGRADE_LEVEL, spec.maxLevel);
  const targets = world.structures
    .filter(s => s.owner === owner && s.hp > 0 && s.level < maxLevel && ["hq", "aaTower", "gunTurret", "thermalPlant", "barracks"].includes(s.type))
    .sort((a, b) => a.level - b.level);
  for (const target of targets) {
    const cost = getUpgradeCost(target);
    if (!cost) continue;
    const spare = Object.entries(cost).every(([r, n]) => (hq.inventory[r] || 0) >= n + (RESERVE[r] || 0));
    if (spare && upgradeBuilding(world, target.id, owner).ok) {
      ai.upgradeTimer = spec.upgradeTimer;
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

function supply(world, owner, hq) {
  for (const building of world.structures) {
    if (building.owner !== owner || building.type === "hq" || building.hp <= 0) continue;
    if ((world.multiEnemy || world.endless) && distance(building, hq) > 18) continue;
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

function chooseUnitKind(world, owner, hq, army) {
  const hasDamaged = world.structures.some(s => s.owner === owner && s.hp > 0 && s.hp < s.maxHp * 0.9);
  const engineers = army.filter(u => u.kind === "engineerBot").length;
  if (hasDamaged && engineers < 1 && (hq.inventory.wood || 0) >= 25 && (hq.inventory.iron || 0) >= 30) {
    return "engineerBot";
  }
  const copper = hq.inventory.copper || 0;
  const arties = army.filter(u => u.kind === "artillery").length;
  const vanguards = army.filter(u => u.kind === "vanguard").length;
  if (copper >= 25 && arties < Math.max(1, Math.floor(army.length / 4)) && (hq.inventory.wood || 0) >= 45 && (hq.inventory.iron || 0) >= 40) {
    return "artillery";
  }
  if (copper >= 20 && vanguards < Math.max(1, Math.floor(army.length / 3)) && (hq.inventory.wood || 0) >= 20 && (hq.inventory.iron || 0) >= 45) {
    return "vanguard";
  }
  return "infantry";
}

function train(world, ai, owner, hqs) {
  const maxCap = unitCapFor(world, owner);
  const spec = aiDifficultySpec(world.difficulty);
  const epicBonus = (world.epic ? 4 : 0) + spec.capBonus;
  const cap = ai.wave === 0
    ? 4
    : Math.min(maxCap, (world.multiEnemy || world.threeWay || world.endless ? 7 : 5) + ai.wave * 2 + (world.endless ? hqs.length * 2 : 0) + epicBonus);
  if ((ai.planIndex < 7 && !hqs.some(h => (h.aiPlanIndex || 0) >= 7)) || unitCount(world, owner) >= cap) return;
  const army = world.units.filter(u => u.owner === owner && u.hp > 0);
  const trainers = world.structures.filter(s => s.owner === owner && s.hp > 0 && (s.type === "barracks" || s.type === "hq"));
  const primary = hqs[0];
  for (const trainer of trainers) {
    if (trainer.training || unitCount(world, owner) >= cap) continue;
    const kind = ai.wave >= 1 ? chooseUnitKind(world, owner, primary, army) : "infantry";
    if (!trainUnit(world, owner, kind, trainer.id).ok && kind !== "infantry") {
      trainUnit(world, owner, "infantry", trainer.id);
    }
  }
}

function pickBestTarget(world, owner, unit) {
  let best = null;
  let bestScore = Infinity;
  const preferArtilleryTargets = unit.kind === "artillery";
  for (const entity of [...world.units, ...world.structures]) {
    if (!isHostile(owner, entity.owner) || entity.hp <= 0) continue;
    let score = distance(unit, entity);
    if (entity.type === "hq") score -= 3;
    else if (preferArtilleryTargets && BUILDING_DEFINITIONS[entity.type]?.station) score -= 4;
    else if (entity.type === "wall" || entity.type === "razorWire") score += 4;
    if (score < bestScore) { best = entity; bestScore = score; }
  }
  return best;
}

function commandForces(world, ai, owner, hqs) {
  const army = world.units.filter(unit => unit.owner === owner && unit.hp > 0);

  // 1. 基地遭敵襲時優先調動閒置與就近單位回防清剿
  const intruder = world.units.find(u => u.hp > 0 && isHostile(owner, u.owner) && hqs.some(hq => distance(u, hq) <= 12));
  if (intruder) {
    for (const unit of army) {
      if (unit.kind === "engineerBot" || unit.stun > 0 || unit.path.length) continue;
      if (unit.mission !== "attack" || distance(unit, intruder) <= 18) {
        const spot = approachCell(world, unit, intruder);
        if (spot) issueMove(world, [unit.id], spot.x, spot.y, { targetId: intruder.id });
      }
    }
  }

  // 2. 定期派小隊搶佔中立／敵對野外據點
  if (ai.wave >= 1 && ai.outpostTimer <= 0 && !intruder) {
    const outposts = world.structures
      .filter(s => s.type === "outpost" && s.owner !== owner && s.hp > 0)
      .sort((a, b) => distance(hqs[0], a) - distance(hqs[0], b));
    const idleSquad = army.filter(u => !u.mission && !u.path.length && u.kind !== "engineerBot").slice(0, 2);
    if (outposts.length && idleSquad.length) {
      ai.outpostTimer = 45;
      for (const u of idleSquad) {
        const spot = approachCell(world, u, outposts[0]);
        if (spot) issueMove(world, [u.id], spot.x, spot.y);
      }
    }
  }

  // 3. 集結成波次進攻＋空中出擊
  if (ai.waveTimer <= 0) {
    const combatReady = army.filter(u => u.kind !== "engineerBot");
    if (combatReady.length < 2) ai.waveTimer = 22;
    else {
      const spec = aiDifficultySpec(world.difficulty);
      ai.wave += 1;
      ai.waveTimer = Math.max(spec.minWaveGap, spec.baseWaveGap - ai.wave * 6);
      for (const unit of combatReady) unit.mission = "attack";
      const airfield = world.structures.find(s => s.owner === owner && s.type === "airfield" && s.hp > 0 && (s.inventory.jet || 0) >= 1);
      if (airfield) launchSortie(world, airfield.id, "jet");
    }
  }

  for (const unit of army) {
    if (unit.aiMoveCd > 0) unit.aiMoveCd = Math.max(0, unit.aiMoveCd - TICK);
    if (unit.mission !== "attack" || unit.path.length || unit.stun > 0 || unit.aiMoveCd > 0) continue;
    const target = pickBestTarget(world, owner, unit);
    if (!target || distance(unit, target) <= unit.range) continue;
    const spot = approachCell(world, unit, target);
    if (spot && issueMove(world, [unit.id], spot.x, spot.y, target.type ? { targetId: target.id } : {})) continue;
    let routed = false;
    const blockers = world.structures.filter(s => isHostile(owner, s.owner) && s.hp > 0).sort((a, b) => distance(unit, a) - distance(unit, b)).slice(0, 4);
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
  const reach = Math.max(1, Math.floor((unit.range || 3) - 0.5));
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
