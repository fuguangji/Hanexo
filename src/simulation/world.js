import { findPath } from "./pathfinding.js";
import { CHUNK_SIZE, DEFAULT_SEED, ENDLESS_MAX_GROUPS, MAP_NODES, MAP_STRUCTURES, MAP_UNITS, MULTI_ENEMY_BASES, THREE_WAY_STRUCTURES, hash2, parseSeed, terrainAt } from "../data/map.js";
import { inside, isWalkable, setCellOwner } from "./grid.js";
import { UNIT_TYPES, advanceCombat, advanceTraining, buildingMaxHp, createUnit, destroyBuilding, isHostile, unitCapFor } from "./combat.js";
import { advanceAI, aiDifficultySpec, createAIState } from "./ai.js";
import {
  BUILDING_DEFINITIONS, RECIPES, RESOURCE_DEFINITIONS, RESOURCE_NODE_DEFINITIONS,
  canFit, createInventory, hasInputs, inventoryUsed, transferDistance
} from "./economy.js";
import {
  ENERGY_UNIT, acceptsResource, buildingLabel, buildingLockReason, createTechState, extractionExtras,
  generatorSpec, isBuildingUnlocked, policyActive, powerFactor, productionProfile
} from "./tech.js";
import { isCellExplored, updateVision } from "./vision.js";

export const MOVE_INTERVAL = 0.18;
const EXTRACT_RATE = 1.5;
export const MAX_BUILDING_LEVEL = 5;

export function createWorld({ enemyAI = false, multiEnemy = false, threeWay = false, endless = false, epic = false, difficulty = "normal", seed = DEFAULT_SEED } = {}) {
  const resolvedDifficulty = ["normal", "hard", "brutal"].includes(difficulty) ? difficulty : "normal";
  const resolvedSeed = parseSeed(seed);
  const diffSpec = aiDifficultySpec(resolvedDifficulty);
  const baseStructs = (threeWay || endless)
    ? THREE_WAY_STRUCTURES
    : (multiEnemy ? [...MAP_STRUCTURES, ...MULTI_ENEMY_BASES] : MAP_STRUCTURES);
  const world = {
    seed: resolvedSeed,
    difficulty: resolvedDifficulty,
    multiEnemy: Boolean(multiEnemy),
    threeWay: Boolean(threeWay),
    endless: Boolean(endless),
    epic: Boolean(epic),
    endlessRespawnTimer: endless ? 28 : 0,
    endlessWave: 0,
    chunks: new Map(),
    _cellRows: new Map(),
    elapsedSeconds: 0,
    selectedUnitIds: [],
    controlGroups: {},
    selectedBuildingId: null,
    selectedNodeId: null,
    selectedTile: null,
    winner: null,
    nextEntityId: 1,
    cells: null,
    units: MAP_UNITS.map(unit => createUnit(unit.id, unit.name, unit.x, unit.y)),
    aircraft: [],
    structures: baseStructs.map(item => {
      const isHostileHq = (item.owner === "enemy" || item.owner === "rival") && item.type === "hq";
      const sx = isHostileHq && epic ? item.x + 16 : item.x;
      const inventory = isHostileHq && diffSpec.stockScale !== 1
        ? Object.fromEntries(Object.entries(item.inventory || {}).map(([k, v]) => [k, Math.round(v * diffSpec.stockScale)]))
        : (item.inventory || {});
      const b = makeBuilding(item.id, item.type, item.owner, sx, item.y, inventory, item.label || null);
      if (isHostileHq) {
        const baseHp = (multiEnemy || threeWay || endless) ? 2400 : 1800;
        b.hp = epic ? Math.round(baseHp * 1.5) : baseHp;
        b.maxHp = b.hp;
      }
      return b;
    }),
    resourceNodes: [],
    transferOrders: [],
    autoRoutes: [],
    explored: new Set(),
    power: { capacity: 0, demand: 0, satisfaction: 1 },
    powers: {
      player: { capacity: 0, demand: 0, satisfaction: 1 },
      enemy: { capacity: 0, demand: 0, satisfaction: 1 },
      rival: { capacity: 0, demand: 0, satisfaction: 1 }
    },
    tech: createTechState(),
    effects: [],
    ai: enemyAI ? createAIState({ difficulty: resolvedDifficulty }) : null,
    rivalAi: enemyAI && (threeWay || endless) ? createAIState({ waveOffset: 25, difficulty: resolvedDifficulty }) : null,
    capturedCells: 0
  };
  world.cells = createCellView(world);
  world.cellAt = (x, y) => getCell(world, x, y);
  // 敵對陣營只套用基礎規則：不受玩家政策影響。
  world.enemyView = { tech: { unlocked: [], policies: [] }, get structures() { return world.structures; } };
  for (const structure of world.structures) {
    const cell = world.cells[structure.y][structure.x];
    if (cell.terrain === "water") cell.terrain = "plain";
    cell.blocked = true;
    setCellOwner(world, structure.x, structure.y, structure.owner);
  }
  // 起始區域（總部、據點、我方單位附近）預先生成，確保開局就有礦點可見。
  for (let cy = -1; cy <= 2; cy++) for (let cx = -1; cx <= 8; cx++) getChunk(world, cx, cy);
  updateVision(world);
  return world;
}

/** 供存檔還原使用：重建 world.cells Proxy 與 enemyView。 */
export function attachWorldHelpers(world) {
  world.cells = createCellView(world);
  world.cellAt = (x, y) => getCell(world, x, y);
  world.enemyView = { tech: { unlocked: [], policies: [] }, get structures() { return world.structures; } };
  return world;
}

/** 以 world.cells[y][x] 存取格子；區塊依需要延遲生成（地圖無邊界）。 */
function createCellView(world) {
  if (!world._cellRows) world._cellRows = new Map();
  const rowCache = world._cellRows;
  return new Proxy({}, {
    get: (_, yKey) => {
      const y = Number(yKey);
      if (!Number.isInteger(y) || String(y) !== String(yKey)) return undefined;
      let row = rowCache.get(y);
      if (!row) {
        row = new Proxy({}, {
          get: (_, xKey) => {
            const x = Number(xKey);
            return Number.isInteger(x) && String(x) === String(xKey) ? getCell(world, x, y) : undefined;
          }
        });
        rowCache.set(y, row);
      }
      return row;
    }
  });
}

function getChunk(world, cx, cy) {
  const key = `${cx},${cy}`;
  let chunk = world.chunks.get(key);
  if (chunk) return chunk;
  const cells = Array.from({ length: CHUNK_SIZE }, (_, ly) =>
    Array.from({ length: CHUNK_SIZE }, (_, lx) => {
      const x = cx * CHUNK_SIZE + lx, y = cy * CHUNK_SIZE + ly;
      return { terrain: terrainAt(x, y, world.seed), blocked: false, owner: null };
    })
  );
  chunk = { cells, nodes: [] };
  world.chunks.set(key, chunk);
  // 起始區域的保證礦點先放入，隨機礦點之後避開它們。
  for (const fixed of MAP_NODES) {
    if (Math.floor(fixed.x / CHUNK_SIZE) === cx && Math.floor(fixed.y / CHUNK_SIZE) === cy) {
      const node = makeResourceNode(fixed.id, fixed.type, fixed.x, fixed.y);
      chunk.nodes.push(node);
      world.resourceNodes.push(node);
    }
  }
  const hash = hash2(cx, cy, world.seed ^ 0x9e3779b9);
  const count = 4 + (hash % 3);
  for (let i = 0; i < count; i++) {
    const h = hash2(cx * 7 + i * 13, cy * 11 - i * 5, world.seed ^ 0xa511e9b3);
    let x = cx * CHUNK_SIZE + 4 + h % 24;
    let y = cy * CHUNK_SIZE + 4 + (h >>> 8) % 24;
    for (let attempt = 0; attempt < 576; attempt++) {
      const cell = cells[y - cy * CHUNK_SIZE][x - cx * CHUNK_SIZE];
      const nearStartLane = x >= 2 && x <= 16 && y >= 8 && y <= 19;
      const reservedSpot = (Math.abs(x - 20) <= 3 && Math.abs(y - 5) <= 3) || (x === 33 && y === 6);
      const occupied = nearStartLane || reservedSpot || world.structures.some(item => item.x === x && item.y === y) ||
        world.units.some(item => item.x === x && item.y === y) ||
        chunk.nodes.some(item => item.x === x && item.y === y);
      if (cell.terrain !== "water" && !occupied) break;
      const offset = (attempt + 1) % 576;
      x = cx * CHUNK_SIZE + 4 + (offset % 24);
      y = cy * CHUNK_SIZE + 4 + Math.floor(offset / 24);
    }
    const type = h % 3 === 0 ? "rareMetal" : "commonMetal";
    const node = makeResourceNode(`ore-${cx}-${cy}-${i}`, type, x, y);
    chunk.nodes.push(node);
    world.resourceNodes.push(node);
  }
  return chunk;
}

/** 取得座標所在的格子（必要時生成區塊）；非安全整數座標回傳不可通行的水域。 */
export function getCell(world, x, y) {
  if (!Number.isSafeInteger(x) || !Number.isSafeInteger(y)) return { terrain: "water", blocked: true, owner: null };
  const cx = Math.floor(x / CHUNK_SIZE), cy = Math.floor(y / CHUNK_SIZE);
  return getChunk(world, cx, cy).cells[y - cy * CHUNK_SIZE][x - cx * CHUNK_SIZE];
}

/** 確保座標所在區塊已生成，讓該處礦點出現在 world.resourceNodes 中。 */
function ensureChunkAt(world, x, y) {
  getCell(world, x, y);
}

function makeBuilding(id, type, owner, x, y, inventory = {}, customLabel = null) {
  const definition = BUILDING_DEFINITIONS[type] || { label: type, capacity: 1000, color: "#aaa", productionCapacity: 1 };
  return {
    id, type, owner, x, y, label: customLabel || definition.label || type,
    inventory: createInventory(inventory), capacity: definition.capacity || 1000,
    reservedIncoming: 0, jobs: [], recipes: definition.recipes || [], productionCapacity: definition.productionCapacity || 0,
    output: definition.extractor ? Object.keys(definition.extractor.outputs)[0] : null,
    load: 0, extractProgress: 0, level: 1, quality: 1, blockedReason: null, node: null,
    hp: buildingMaxHp(type), maxHp: buildingMaxHp(type),
    shield: definition.shield ? definition.shield.maxBuildingShield : 0,
    maxShield: definition.shield ? definition.shield.maxBuildingShield : 0,
    shieldCd: 0,
    cd: 0, training: null
  };
}

function makeResourceNode(id, type, x, y) {
  const definition = RESOURCE_NODE_DEFINITIONS[type];
  return { id, type, label: definition.label, x, y, amount: definition.amount, maxAmount: definition.amount };
}

export function selectAt(world, x, y, additive = false) {
  world.selectedTile = null;
  const unit = world.units.find(item => item.owner === "player" && item.x === x && item.y === y);
  if (unit) {
    world.selectedBuildingId = null;
    world.selectedNodeId = null;
    if (additive) {
      world.selectedUnitIds = world.selectedUnitIds.includes(unit.id)
        ? world.selectedUnitIds.filter(id => id !== unit.id)
        : [...world.selectedUnitIds, unit.id];
    } else {
      world.selectedUnitIds = [unit.id];
    }
    return { type: "unit", entity: unit };
  }
  if (world.explored?.size && !isCellExplored(world, x, y)) {
    world.selectedUnitIds = additive ? world.selectedUnitIds : [];
    world.selectedBuildingId = null;
    world.selectedNodeId = null;
    world.selectedTile = { x, y };
    return { type: "tile", entity: { x, y } };
  }
  const building = world.structures.find(item => item.x === x && item.y === y && item.owner !== "neutral");
  if (building) {
    world.selectedUnitIds = [];
    world.selectedNodeId = null;
    world.selectedBuildingId = building.id;
    return { type: "building", entity: building };
  }
  ensureChunkAt(world, x, y);
  const node = world.resourceNodes.find(item => item.x === x && item.y === y);
  if (node) {
    world.selectedUnitIds = [];
    world.selectedBuildingId = null;
    world.selectedNodeId = node.id;
    return { type: "node", entity: node };
  }
  // 其餘地塊（空地、崎嶇地、水域、中立據點）都有資訊可看。
  world.selectedUnitIds = additive ? world.selectedUnitIds : [];
  world.selectedBuildingId = null;
  world.selectedNodeId = null;
  world.selectedTile = { x, y };
  return { type: "tile", entity: { x, y } };
}

export function selectUnitsInRect(world, bounds, additive = false) {
  const selected = world.units.filter(unit => unit.owner === "player" &&
    unit.x >= bounds.minX && unit.x <= bounds.maxX && unit.y >= bounds.minY && unit.y <= bounds.maxY
  ).map(unit => unit.id);
  world.selectedBuildingId = null;
  world.selectedNodeId = null;
  world.selectedTile = null;
  world.selectedUnitIds = additive
    ? [...new Set([...world.selectedUnitIds, ...selected])]
    : selected;
  return selected.length;
}

export function selectSameKindInBounds(world, kind, bounds) {
  const selected = world.units.filter(unit => unit.owner === "player" && (unit.kind || "infantry") === (kind || "infantry") &&
    unit.x >= bounds.minX && unit.x <= bounds.maxX && unit.y >= bounds.minY && unit.y <= bounds.maxY
  ).map(unit => unit.id);
  if (!selected.length) return 0;
  world.selectedBuildingId = null;
  world.selectedNodeId = null;
  world.selectedTile = null;
  world.selectedUnitIds = selected;
  return selected.length;
}

/** 清理編隊中已陣亡或消失的單位 ID。 */
export function pruneControlGroups(world) {
  if (!world?.controlGroups) return;
  const alive = new Set(world.units.filter(u => u.owner === "player" && u.hp > 0).map(u => u.id));
  for (const key of Object.keys(world.controlGroups)) {
    const kept = (world.controlGroups[key] || []).filter(id => alive.has(id));
    if (kept.length) world.controlGroups[key] = kept;
    else delete world.controlGroups[key];
  }
}

/** 將目前選取的我方單位指派到第 1～9 編隊；無選取時清除該編隊。 */
export function assignControlGroup(world, slot) {
  const key = String(slot);
  if (!/^[1-9]$/.test(key)) return { ok: false, action: "invalid", count: 0 };
  if (!world.controlGroups) world.controlGroups = {};
  const alive = new Set(world.units.filter(u => u.owner === "player" && u.hp > 0).map(u => u.id));
  const ids = (world.selectedUnitIds || []).filter(id => alive.has(id));
  if (!ids.length) {
    delete world.controlGroups[key];
    return { ok: true, action: "clear", slot: Number(key), count: 0 };
  }
  world.controlGroups[key] = [...new Set(ids)];
  return { ok: true, action: "set", slot: Number(key), count: world.controlGroups[key].length };
}

/** 選取第 1～9 編隊的存活單位並回傳質心座標（供雙擊／連按跳轉鏡頭）。 */
export function selectControlGroup(world, slot) {
  const key = String(slot);
  pruneControlGroups(world);
  const ids = world.controlGroups?.[key] || [];
  if (!ids.length) return { ok: false, slot: Number(key), ids: [], center: null };
  const units = world.units.filter(u => ids.includes(u.id) && u.hp > 0);
  if (!units.length) {
    delete world.controlGroups[key];
    return { ok: false, slot: Number(key), ids: [], center: null };
  }
  world.selectedBuildingId = null;
  world.selectedNodeId = null;
  world.selectedTile = null;
  world.selectedUnitIds = units.map(u => u.id);
  const cx = units.reduce((sum, u) => sum + u.x, 0) / units.length;
  const cy = units.reduce((sum, u) => sum + u.y, 0) / units.length;
  return { ok: true, slot: Number(key), ids: world.selectedUnitIds, center: { x: cx + 0.5, y: cy + 0.5 } };
}

/** 回傳各有效編隊摘要（編號、人數、重心座標）供畫布列顯示。 */
export function getControlGroupsSummary(world) {
  pruneControlGroups(world);
  const byId = new Map(world.units.map(u => [u.id, u]));
  const out = [];
  for (let slot = 1; slot <= 9; slot++) {
    const ids = world.controlGroups?.[String(slot)];
    if (!ids?.length) continue;
    const members = ids.map(id => byId.get(id)).filter(Boolean);
    if (!members.length) continue;
    const cx = members.reduce((sum, u) => sum + u.x, 0) / members.length;
    const cy = members.reduce((sum, u) => sum + u.y, 0) / members.length;
    out.push({ slot, count: members.length, ids: members.map(u => u.id), center: { x: cx + 0.5, y: cy + 0.5 } });
  }
  return out;
}

function approachSpot(world, unit, foe) {
  let best = null;
  let bestDist = Infinity;
  const reach = Math.max(1, Math.floor(unit.range || 2));
  for (let dy = -reach; dy <= reach; dy++) {
    for (let dx = -reach; dx <= reach; dx++) {
      if (Math.hypot(dx, dy) > (unit.range || 2)) continue;
      const x = foe.x + dx;
      const y = foe.y + dy;
      if (!isWalkable(world, x, y, unit.id)) continue;
      const d = Math.hypot(x - unit.x, y - unit.y);
      if (d < bestDist) { best = { x, y }; bestDist = d; }
    }
  }
  return best;
}

export function issueMove(world, unitIds, x, y, options = {}) {
  const units = world.units.filter(unit => unitIds.includes(unit.id));
  if (!units.length || !inside(world, x, y)) return false;
  const { attackMove = false, targetId = null } = options;
  const targetEntity = targetId ? ([...world.units, ...world.structures].find(e => e.id === targetId && e.hp > 0) || null) : null;
  if (!targetEntity && !isWalkable(world, x, y, null)) return false;

  let assigned = 0;
  const claimed = new Set();
  for (const unit of units) {
    unit.scout = null;
    unit.guardTargetId = null;
    if (targetEntity) {
      unit.targetId = targetEntity.id;
      unit.attackMove = false;
      unit.attackDest = null;
      if (Math.hypot(targetEntity.x - unit.x, targetEntity.y - unit.y) <= (unit.range || 3) + 1e-9) {
        unit.path = [];
        unit.state = "idle";
        assigned += 1;
        continue;
      }
      const spot = approachSpot(world, unit, targetEntity) || findFormationSlot(world, targetEntity.x, targetEntity.y, unit.id, claimed);
      if (!spot) continue;
      const path = findPath(world, unit, spot);
      if (path.length) {
        unit.path = path;
        unit.state = "moving";
        unit.moveProgress = 0;
        assigned += 1;
      }
      continue;
    }

    unit.targetId = null;
    unit.attackMove = Boolean(attackMove);
    unit.attackDest = attackMove ? { x, y } : null;
    const target = findFormationSlot(world, x, y, unit.id, claimed);
    if (!target) continue;
    const path = findPath(world, unit, target);
    if (path.length || (unit.x === target.x && unit.y === target.y)) {
      unit.path = path;
      unit.state = path.length ? "moving" : "idle";
      unit.moveProgress = 0;
      assigned += 1;
    }
  }
  return assigned > 0;
}

/** 通訊兵專屬往返偵察任務：奔赴目標掃描敵營，再自動跑回總部回報並賺取技術點。 */
export function startScoutMission(world, unitIds, x, y) {
  const scouts = world.units.filter(u => unitIds.includes(u.id) && u.kind === "signalScout" && u.hp > 0);
  if (!scouts.length || !inside(world, x, y)) return false;
  let started = 0;
  const claimed = new Set();
  for (const unit of scouts) {
    const dest = findFormationSlot(world, x, y, unit.id, claimed);
    if (!dest) continue;
    const path = findPath(world, unit, dest);
    if (!path.length && (unit.x !== dest.x || unit.y !== dest.y)) continue;
    unit.targetId = null;
    unit.attackMove = false;
    unit.attackDest = null;
    unit.scout = { phase: "toTarget", target: { x: dest.x, y: dest.y }, report: null };
    unit.path = path;
    unit.state = path.length ? "moving" : "idle";
    unit.moveProgress = 0;
    started += 1;
  }
  return started > 0;
}

export function scanAreaReport(world, cx, cy, radius = 12) {
  const structures = world.structures.filter(s => isHostile("player", s.owner) && s.hp > 0 && Math.hypot(s.x - cx, s.y - cy) <= radius);
  const defenses = structures.filter(s => {
    const def = BUILDING_DEFINITIONS[s.type];
    return Boolean(def?.weapons || s.type === "aaTower" || s.type === "wall" || s.type === "razorWire");
  });
  const units = world.units.filter(u => isHostile("player", u.owner) && u.hp > 0 && Math.hypot(u.x - cx, u.y - cy) <= radius);
  const hqs = structures.filter(s => s.type === "hq");
  return {
    x: cx, y: cy,
    buildings: structures.length,
    defenses: defenses.length,
    units: units.length,
    hqs: hqs.length,
    hqHpPct: hqs.length ? Math.round((hqs[0].hp / hqs[0].maxHp) * 100) : null
  };
}

function findFormationSlot(world, x, y, unitId, claimed) {
  const offsets = [{ x: 0, y: 0 }];
  for (let radius = 1; radius <= 5; radius++) {
    for (let dx = -radius; dx <= radius; dx++) {
      offsets.push({ x: dx, y: -radius }, { x: dx, y: radius });
    }
    for (let dy = -radius + 1; dy < radius; dy++) {
      offsets.push({ x: -radius, y: dy }, { x: radius, y: dy });
    }
  }
  for (const offset of offsets) {
    const target = { x: x + offset.x, y: y + offset.y };
    const key = `${target.x},${target.y}`;
    if (claimed.has(key) || !isWalkable(world, target.x, target.y, unitId)) continue;
    claimed.add(key);
    return target;
  }
  return null;
}

export function setBuildingPlacement(world, type) {
  return Boolean(BUILDING_DEFINITIONS[type] && type !== "hq" && !BUILDING_DEFINITIONS[type].hidden);
}

export function checkBuild(world, type, x, y, owner = "player", hqId = null) {
  const definition = BUILDING_DEFINITIONS[type];
  if (!definition || type === "hq" || definition.hidden || !inside(world, x, y)) return { ok: false, reason: "無效的建築類型或位置。" };
  if (owner === "player" && !isBuildingUnlocked(world, type)) return { ok: false, reason: `尚未解鎖：${buildingLockReason(world, type)}。` };
  ensureChunkAt(world, x, y);
  if (!isWalkable(world, x, y, null) || world.resourceNodes.some(node => node.x === x && node.y === y)) {
    return { ok: false, reason: "該位置無法建造。" };
  }
  if (world.units.some(unit => unit.x === x && unit.y === y)) return { ok: false, reason: "請先移開該位置的單位。" };
  const extractor = definition.extractor;
  if (extractor?.kind === "deposit" && !findNearbyDeposit(world, extractor.deposit, x, y)) {
    return { ok: false, reason: `${definition.label}必須建在${RESOURCE_NODE_DEFINITIONS[extractor.deposit].label}附近（3 格內）。` };
  }
  const hq = (hqId && world.structures.find(item => item.id === hqId))
    || world.structures.find(item => item.id === `hq-${owner}`)
    || world.structures.find(item => item.type === "hq" && item.owner === owner);
  if (!hq) return { ok: false, reason: "找不到總部。" };
  const missing = Object.entries(definition.cost)
    .filter(([resource, amount]) => (hq.inventory[resource] || 0) < amount)
    .map(([resource, amount]) => `${RESOURCE_DEFINITIONS[resource]?.label || resource} ${Math.ceil(amount - (hq.inventory[resource] || 0))}`);
  if (missing.length) return { ok: false, reason: `總部庫存不足，缺少：${missing.join("、")}。` };
  return { ok: true, hq, definition };
}

export function buildAt(world, type, x, y, owner = "player", hqId = null) {
  const check = checkBuild(world, type, x, y, owner, hqId);
  if (!check.ok) return check;
  for (const [resource, amount] of Object.entries(check.definition.cost)) check.hq.inventory[resource] -= amount;
  const id = `building-${world.nextEntityId++}`;
  const building = makeBuilding(id, type, owner, x, y, {});
  building.label = owner === "player" ? buildingLabel(world, type) : BUILDING_DEFINITIONS[type].label;
  world.structures.push(building);
  world.cells[y][x].blocked = true;
  setCellOwner(world, x, y, owner);
  if (owner === "player") {
    world.selectedBuildingId = id;
    world.selectedNodeId = null;
    world.selectedTile = null;
    world.selectedUnitIds = [];
  }
  return { ok: true, building };
}

function findNearbyDeposit(world, deposit, x, y) {
  for (let cy = Math.floor((y - 3) / CHUNK_SIZE); cy <= Math.floor((y + 3) / CHUNK_SIZE); cy++) {
    for (let cx = Math.floor((x - 3) / CHUNK_SIZE); cx <= Math.floor((x + 3) / CHUNK_SIZE); cx++) getChunk(world, cx, cy);
  }
  return world.resourceNodes
    .filter(node => node.type === deposit && node.amount > 0 && Math.abs(node.x - x) + Math.abs(node.y - y) <= 3)
    .sort((a, b) => Math.abs(a.x - x) + Math.abs(a.y - y) - Math.abs(b.x - x) - Math.abs(b.y - y))[0] || null;
}

/** 選擇礦井／煉礦場要開採的資源。 */
export function setBuildingOutput(world, buildingId, resource) {
  const building = world.structures.find(item => item.id === buildingId && OWNERS.includes(item.owner));
  const outputs = building && BUILDING_DEFINITIONS[building.type]?.extractor?.outputs;
  if (!outputs || !(resource in outputs)) return { ok: false, reason: "此建築無法開採該資源。" };
  const previous = building.output;
  building.output = resource;
  building.extractProgress = 0;
  if (previous && previous !== resource && Array.isArray(world.autoRoutes)) {
    const kept = [];
    for (const route of world.autoRoutes) {
      if (route.fromId === building.id && route.resource === previous) {
        const dest = world.structures.find(item => item.id === route.toId && item.hp > 0);
        const dup = world.autoRoutes.some(other => other !== route && other.fromId === route.fromId && other.toId === route.toId && other.resource === resource);
        if (dup) continue;
        if (dest && acceptsResource(viewOf(world, dest), dest.type, resource)) {
          route.resource = resource;
          route.status = "運行中";
          route.cooldown = 0;
        }
      }
      kept.push(route);
    }
    world.autoRoutes = kept;
  }
  return { ok: true };
}

export function addProductionJob(world, buildingId, recipeId) {
  const building = world.structures.find(item => item.id === buildingId && item.owner !== "neutral" && item.recipes.length > 0);
  const recipe = RECIPES[recipeId];
  if (!building || !recipe) return { ok: false, reason: "找不到工廠或配方。" };
  if (!building.recipes.includes(recipeId)) return { ok: false, reason: `${building.label}無法生產${recipe.label}。` };
  if (building.jobs.some(job => job.recipeId === recipeId)) return { ok: false, reason: "此配方已在生產排程中。" };
  const allocated = building.jobs.reduce((sum, job) => sum + job.allocation, 0);
  if (allocated >= 100) return { ok: false, reason: "產能已全部分配，請先調整其他產品。" };
  building.jobs.push({ id: `${building.id}-${recipeId}`, recipeId, allocation: Math.min(25, 100 - allocated), progress: 0, state: "waiting" });
  return { ok: true };
}

export function removeProductionJob(world, buildingId, recipeId) {
  const building = world.structures.find(item => item.id === buildingId);
  if (!building) return false;
  const before = building.jobs.length;
  building.jobs = building.jobs.filter(job => job.recipeId !== recipeId);
  return building.jobs.length !== before;
}

export function adjustProductionAllocation(world, buildingId, recipeId, delta) {
  const building = world.structures.find(item => item.id === buildingId);
  const job = building?.jobs.find(item => item.recipeId === recipeId);
  if (!job) return false;
  const others = building.jobs.filter(item => item !== job).reduce((sum, item) => sum + item.allocation, 0);
  job.allocation = Math.max(0, Math.min(100 - others, job.allocation + delta));
  return true;
}
export function getUpgradeCost(building) {
  if (!building || building.level >= MAX_BUILDING_LEVEL) return null;
  const raw = BUILDING_DEFINITIONS[building.type]?.cost;
  const base = raw && Object.keys(raw).length > 0 ? raw : (building.type === "hq" ? { wood: 80, stone: 80, iron: 40 } : { wood: 30, stone: 30 });
  const scale = building.level;
  return Object.fromEntries(Object.entries(base).map(([resource, amount]) => [resource, Math.ceil(amount * scale)]));
}

export function upgradeBuilding(world, buildingId, owner = "player") {
  const building = world.structures.find(item => item.id === buildingId && item.owner === owner && item.hp > 0);
  if (!building) return { ok: false, reason: "找不到可升級的我方建築。" };
  if (building.level >= MAX_BUILDING_LEVEL) return { ok: false, reason: `已達最高等級（Lv ${MAX_BUILDING_LEVEL}）。` };
  const cost = getUpgradeCost(building);
  const hq = world.structures.find(item => item.id === `hq-${owner}` && item.hp > 0);
  if (!hq) return { ok: false, reason: "找不到總部。" };
  const missing = Object.entries(cost)
    .filter(([resource, amount]) => (hq.inventory[resource] || 0) + 1e-9 < amount)
    .map(([resource, amount]) => `${RESOURCE_DEFINITIONS[resource]?.label || resource} ${Math.ceil(amount - (hq.inventory[resource] || 0))}`);
  if (missing.length) return { ok: false, reason: `總部庫存不足，缺少：${missing.join("、")}。` };
  for (const [resource, amount] of Object.entries(cost)) hq.inventory[resource] -= amount;

  building.level += 1;
  building.quality = Number((1 + (building.level - 1) * 0.25).toFixed(2));
  const baseCap = BUILDING_DEFINITIONS[building.type]?.capacity || 1000;
  building.capacity = Math.round(baseCap * building.quality);
  const nextMaxHp = Math.round(buildingMaxHp(building.type) * building.quality);
  building.hp = Math.min(nextMaxHp, building.hp + Math.max(0, nextMaxHp - building.maxHp));
  building.maxHp = nextMaxHp;
  return { ok: true, building };
}

export function getRepairCost(building) {
  if (!building || building.hp <= 0 || building.hp >= building.maxHp) return null;
  const missing = building.maxHp - building.hp;
  return {
    wood: Math.max(2, Math.ceil((missing / 40) * 5)),
    stone: Math.max(2, Math.ceil((missing / 40) * 3))
  };
}

export function repairBuilding(world, buildingId, owner = "player") {
  const building = world.structures.find(item => item.id === buildingId && item.owner === owner && item.hp > 0);
  if (!building) return { ok: false, reason: "找不到可修復的我方建築。" };
  const cost = getRepairCost(building);
  if (!cost) return { ok: false, reason: "建築目前耐久已滿。" };
  const hq = world.structures.find(item => item.id === `hq-${owner}` && item.hp > 0);
  if (!hq) return { ok: false, reason: "找不到總部。" };
  const missing = Object.entries(cost)
    .filter(([resource, amount]) => (hq.inventory[resource] || 0) + 1e-9 < amount)
    .map(([resource, amount]) => `${RESOURCE_DEFINITIONS[resource]?.label || resource} ${Math.ceil(amount - (hq.inventory[resource] || 0))}`);
  if (missing.length) return { ok: false, reason: `總部庫存不足，缺少：${missing.join("、")}。` };
  for (const [resource, amount] of Object.entries(cost)) hq.inventory[resource] -= amount;
  building.hp = building.maxHp;
  return { ok: true, building };
}

export function createTransferOrder(world, fromId, toId, resource, amount, options = {}) {
  const from = world.structures.find(item => item.id === fromId && OWNERS.includes(item.owner));
  const to = world.structures.find(item => item.id === toId);
  if (to && from && to.owner !== from.owner) return { ok: false, reason: "只能在同一陣營的建築之間調撥。" };
  const quantity = Math.floor(Number(amount));
  if (!from || !to || from === to || !RESOURCE_DEFINITIONS[resource] || !Number.isFinite(quantity) || quantity <= 0) {
    return { ok: false, reason: "調撥資料不正確。" };
  }
  if (!acceptsResource(viewOf(world, to), to.type, resource)) return { ok: false, reason: `${to.label}不接收${RESOURCE_DEFINITIONS[resource].label}。` };
  if ((from.inventory[resource] || 0) < quantity) return { ok: false, reason: "來源庫存不足。" };
  if (!canFit(to, { [resource]: quantity })) return { ok: false, reason: "目的地庫存空間不足。" };
  from.inventory[resource] -= quantity;
  to.reservedIncoming += quantity;
  const distance = transferDistance(from, to);
  const speedScale = Math.max(1, Number(options.speedScale) || 1);
  const travel = Math.max(0.5, (distance * 0.45) / speedScale);
  world.transferOrders.push({
    id: `transfer-${world.nextEntityId++}`, fromId, toId, resource, amount: quantity,
    remaining: travel, duration: travel, air: Boolean(options.air), state: "moving"
  });
  return { ok: true };
}

export function createAutoRoute(world, fromId, toId, resource, options = {}) {
  const from = world.structures.find(item => item.id === fromId && OWNERS.includes(item.owner));
  const to = world.structures.find(item => item.id === toId && item.hp > 0);
  if (!from || !to || from === to || from.owner !== to.owner || !RESOURCE_DEFINITIONS[resource]) {
    return { ok: false, reason: "自動路線來源、目的地或資源無效。" };
  }
  if (!acceptsResource(viewOf(world, to), to.type, resource)) {
    return { ok: false, reason: `${to.label}不接收${RESOURCE_DEFINITIONS[resource].label}。` };
  }
  if (!world.autoRoutes) world.autoRoutes = [];
  if (world.autoRoutes.some(r => r.fromId === fromId && r.toId === toId && r.resource === resource)) {
    return { ok: false, reason: "已存在相同的自動物流路線。" };
  }
  const air = Boolean(options.air);
  if (air && !world.structures.some(s => s.owner === from.owner && s.type === "airfield" && s.hp > 0)) {
    return { ok: false, reason: "空運路線需要至少一座我方機場。" };
  }
  const route = {
    id: `route-${world.nextEntityId++}`,
    owner: from.owner,
    fromId,
    toId,
    resource,
    batchSize: Math.max(1, Math.floor(Number(options.batchSize) || 10)),
    minSourceReserve: Math.max(0, Number(options.minSourceReserve) || 0),
    interval: Math.max(0.5, Number(options.interval) || 2),
    cooldown: 0,
    air,
    status: "運行中"
  };
  world.autoRoutes.push(route);
  return { ok: true, route };
}

export function enableDefaultAutoRoute(world, buildingId) {
  const b = world.structures.find(item => item.id === buildingId && item.hp > 0);
  if (!b || b.owner !== "player") return { ok: false };
  const hq = getHQ(world);
  if (!hq || hq.id === b.id || !b.output) return { ok: false };
  return createAutoRoute(world, b.id, hq.id, b.output, { batchSize: 10 });
}

export function getSupplyNeeds(world, building) {
  if (!building || building.owner !== "player" || building.type === "hq") return [];
  const def = BUILDING_DEFINITIONS[building.type];
  if (!def) return [];
  const needs = new Set();
  if (def.generator) {
    const spec = generatorSpec(world, building.type, def.generator);
    if (spec.fuel) needs.add(spec.fuel);
    if (spec.coolant > 0) needs.add("coolant");
  }
  if (def.extractor?.inputs) {
    for (const r of Object.keys(def.extractor.inputs)) needs.add(r);
  }
  if (building.jobs?.length) {
    for (const job of building.jobs) {
      const rec = RECIPES[job.recipeId];
      if (rec) for (const r of Object.keys(rec.inputs)) needs.add(r);
    }
  } else if (def.recipes?.length) {
    const first = RECIPES[def.recipes[0]];
    if (first) for (const r of Object.keys(first.inputs)) needs.add(r);
  }
  if (def.station?.ammo?.length) {
    for (const r of def.station.ammo) {
      if (!def.station.aircraft) needs.add(r);
    }
  }
  return [...needs].filter(r => acceptsResource(world, building.type, r));
}

export function createAutoSupplyFromHQ(world, buildingId) {
  const b = world.structures.find(item => item.id === buildingId && item.owner === "player" && item.hp > 0);
  const hq = getHQ(world);
  if (!b || !hq || b === hq) return { ok: false, count: 0, reason: "找不到可補給的建築。" };
  const needs = getSupplyNeeds(world, b);
  if (!needs.length) return { ok: false, count: 0, reason: `${b.label}目前沒有可自動補給的物料項目。` };
  let added = 0;
  for (const resource of needs) {
    const exists = (world.autoRoutes || []).some(r => r.fromId === hq.id && r.toId === b.id && r.resource === resource);
    if (!exists && createAutoRoute(world, hq.id, b.id, resource, { batchSize: 10 }).ok) added += 1;
  }
  if (!added) return { ok: false, count: 0, reason: "所需物資皆已建立自動補給路線。" };
  return { ok: true, count: added };
}

export function removeAutoRoute(world, routeId) {
  if (!world.autoRoutes) return false;
  const before = world.autoRoutes.length;
  world.autoRoutes = world.autoRoutes.filter(r => r.id !== routeId);
  return world.autoRoutes.length !== before;
}

export function toggleAutoRoutePaused(world, routeId) {
  const route = world.autoRoutes?.find(r => r.id === routeId);
  if (!route) return { ok: false, reason: "找不到自動路線。" };
  route.paused = !route.paused;
  route.status = route.paused ? "已暫停" : "運行中";
  return { ok: true, route };
}

export function toggleAutoRouteAir(world, routeId) {
  const route = world.autoRoutes?.find(r => r.id === routeId);
  if (!route) return { ok: false, reason: "找不到自動路線。" };
  const nextAir = !route.air;
  if (nextAir && !world.structures.some(s => s.owner === route.owner && s.type === "airfield" && s.hp > 0)) {
    return { ok: false, reason: "切換為空運需要至少一座我方機場。" };
  }
  route.air = nextAir;
  return { ok: true, route };
}

function advanceAutoRoutes(world, dt) {
  if (!world.autoRoutes || !world.autoRoutes.length) return;
  const surviving = [];
  for (const route of world.autoRoutes) {
    const from = world.structures.find(item => item.id === route.fromId && item.hp > 0);
    const to = world.structures.find(item => item.id === route.toId && item.hp > 0);
    if (!from || !to || from.owner !== to.owner) continue;
    surviving.push(route);

    if (route.paused) {
      route.status = "已暫停";
      continue;
    }

    if (!acceptsResource(viewOf(world, to), to.type, route.resource)) {
      route.status = "目標已停收";
      continue;
    }
    route.cooldown = Math.max(0, route.cooldown - dt);
    if (route.cooldown > 0) continue;

    const inFlight = world.transferOrders.some(
      order => order.fromId === route.fromId && order.toId === route.toId && order.resource === route.resource && order.state === "moving"
    );
    if (inFlight) continue;

    const available = Math.floor((from.inventory[route.resource] || 0) - route.minSourceReserve);
    if (available < 1) {
      route.status = "待補料";
      continue;
    }
    const freeSpace = Math.floor(to.capacity - inventoryUsed(to.inventory) - (to.reservedIncoming || 0));
    if (freeSpace < 1) {
      route.status = "目標已滿";
      continue;
    }

    let fuelSource = null;
    let fuelKind = null;
    if (route.air) {
      const airfield = world.structures.find(s => s.owner === from.owner && s.type === "airfield" && s.hp > 0);
      if (!airfield) {
        route.status = "缺少機場";
        continue;
      }
      fuelKind = from.owner === "player" && policyActive(world, "electricAircraft") ? "battery" : "oil";
      fuelSource = [airfield, from].find(s => (s.inventory[fuelKind] || 0) >= 1) || null;
      if (!fuelSource) {
        route.status = `缺少運輸燃料（${RESOURCE_DEFINITIONS[fuelKind].label}）`;
        continue;
      }
    }

    const sendAmount = Math.min(route.batchSize, available, freeSpace);
    if (sendAmount < 1) continue;
    const res = createTransferOrder(world, from.id, to.id, route.resource, sendAmount, {
      speedScale: route.air ? 3 : 1,
      air: route.air
    });
    if (res.ok) {
      if (fuelSource && fuelKind) fuelSource.inventory[fuelKind] -= 1;
      route.cooldown = route.interval;
      route.status = "運行中";
    }
  }
  world.autoRoutes = surviving;
}

export function advanceWorld(world, dt) {
  if (!Number.isFinite(dt) || dt <= 0) return;
  world.elapsedSeconds += dt;
  advanceAI(world, dt);
  advanceUnits(world, dt);
  advanceCombat(world, dt);
  advanceTraining(world, dt);
  advancePower(world, dt);
  advanceExtraction(world, dt);
  advanceProduction(world, dt);
  advanceStations(world);
  advanceAutoRoutes(world, dt);
  advanceTransfers(world, dt);
  updateCaptures(world, dt);
  updateVision(world);
}

function enemyInUnitRange(world, unit) {
  const range = (unit.range || 3) + 1e-9;
  for (const u of world.units) {
    if (isHostile(unit.owner, u.owner) && u.hp > 0 && Math.hypot(u.x - unit.x, u.y - unit.y) <= range) return u;
  }
  for (const s of world.structures) {
    if (isHostile(unit.owner, s.owner) && s.hp > 0 && Math.hypot(s.x - unit.x, s.y - unit.y) <= range) return s;
  }
  return null;
}

function advanceUnits(world, dt) {
  for (const unit of world.units) {
    unit.stepAge = (unit.stepAge ?? 1) + dt;
    if (unit.repathCd > 0) unit.repathCd = Math.max(0, unit.repathCd - dt);
    if (unit.stun > 0) continue;
    // 通訊兵往返偵察流程
    if (unit.scout) {
      if (unit.scout.phase === "toTarget") {
        const distToTarget = Math.hypot(unit.x - unit.scout.target.x, unit.y - unit.scout.target.y);
        if (!unit.path.length && distToTarget > 3.5 && !unit.scout.retried) {
          unit.scout.retried = true;
          const retrySpot = findFormationSlot(world, unit.scout.target.x, unit.scout.target.y, unit.id, new Set());
          if (retrySpot) unit.path = findPath(world, unit, retrySpot);
        }
        if (distToTarget <= 2.5 || !unit.path.length) {
          unit.scout.report = scanAreaReport(world, unit.x, unit.y);
          unit.scout.phase = "returning";
          const home = world.structures.find(s => s.id === "hq-player" && s.hp > 0)
            || world.structures.find(s => s.owner === unit.owner && s.hp > 0);
          if (home) {
            const spot = findFormationSlot(world, home.x, home.y, unit.id, new Set());
            unit.path = spot ? findPath(world, unit, spot) : [];
          }
        }
      } else if (unit.scout.phase === "returning") {
        const home = world.structures.find(s => s.id === "hq-player" && s.hp > 0)
          || world.structures.find(s => s.owner === unit.owner && s.hp > 0);
        if (!home || Math.hypot(unit.x - home.x, unit.y - home.y) <= 2.6 || !unit.path.length) {
          const hq = world.structures.find(s => s.id === "hq-player" && s.hp > 0);
          if (hq) hq.inventory.techPoints = (hq.inventory.techPoints || 0) + 3;
          if (!world.combatEvents) world.combatEvents = [];
          world.combatEvents.push({ kind: "scoutReport", report: unit.scout.report });
          unit.scout = null;
          unit.path = [];
          unit.state = "idle";
          continue;
        }
      }
    }
    // 工程機器人自動巡邏前往附近受損友方建築維修
    if (unit.repairRate > 0 && !unit.path.length && !unit.targetId && !unit.attackMove && !(unit.repathCd > 0)) {
      const adjacentDamaged = world.structures.some(s => s.owner === unit.owner && s.hp > 0 && s.hp < s.maxHp && Math.hypot(s.x - unit.x, s.y - unit.y) <= 2.8);
      if (!adjacentDamaged) {
        const damaged = world.structures
          .filter(s => s.owner === unit.owner && s.hp > 0 && s.hp < s.maxHp && Math.hypot(s.x - unit.x, s.y - unit.y) <= 14)
          .sort((a, b) => Math.hypot(a.x - unit.x, a.y - unit.y) - Math.hypot(b.x - unit.x, b.y - unit.y))[0];
        if (damaged) {
          const spot = approachSpot(world, unit, damaged) || findFormationSlot(world, damaged.x, damaged.y, unit.id, new Set());
          const p = spot ? findPath(world, unit, spot) : [];
          if (p.length) { unit.path = p; unit.state = "moving"; }
          else unit.repathCd = 0.8;
        }
      }
    }
    // 護衛兵自動衝鋒攔截 12 格內逼近敵軍
    if (unit.guardTargetId && !world.units.some(u => u.id === unit.guardTargetId && u.hp > 0)) {
      unit.guardTargetId = null;
    }
    if (unit.autoGuard && unit.kind === "guardian" && !unit.path.length && !unit.targetId && !unit.attackMove && !(unit.repathCd > 0)) {
      const threat = world.units
        .filter(u => isHostile(unit.owner, u.owner) && u.hp > 0 && Math.hypot(u.x - unit.x, u.y - unit.y) <= 12)
        .sort((a, b) => Math.hypot(a.x - unit.x, a.y - unit.y) - Math.hypot(b.x - unit.x, b.y - unit.y))[0];
      if (threat && Math.hypot(threat.x - unit.x, threat.y - unit.y) > (unit.range || 2.8) + 1e-9) {
        const spot = approachSpot(world, unit, threat) || findFormationSlot(world, threat.x, threat.y, unit.id, new Set());
        const p = spot ? findPath(world, unit, spot) : [];
        if (p.length) {
          unit.guardTargetId = threat.id;
          unit.path = p;
          unit.state = "moving";
        } else unit.repathCd = 0.8;
      }
    }
    if (unit.targetId) {
      const tgt = [...world.units, ...world.structures].find(e => e.id === unit.targetId && e.hp > 0);
      if (!tgt) {
        unit.targetId = null;
      } else {
        const d = Math.hypot(tgt.x - unit.x, tgt.y - unit.y);
        if (d <= (unit.range || 3) + 1e-9) {
          unit.path = [];
          unit.state = "idle";
          continue;
        }
        if (!unit.path.length && !(unit.repathCd > 0)) {
          const spot = approachSpot(world, unit, tgt);
          unit.path = spot ? findPath(world, unit, spot) : [];
          if (!unit.path.length) unit.repathCd = 0.8;
        }
      }
    }
    if (unit.attackMove && enemyInUnitRange(world, unit)) {
      unit.state = "idle";
      continue;
    }
    if (!unit.path.length && unit.attackMove && unit.attackDest) {
      if (Math.hypot(unit.attackDest.x - unit.x, unit.attackDest.y - unit.y) <= 1.5) {
        unit.attackMove = false;
        unit.attackDest = null;
      } else if (!(unit.repathCd > 0)) {
        const spot = findFormationSlot(world, unit.attackDest.x, unit.attackDest.y, unit.id, new Set());
        unit.path = spot ? findPath(world, unit, spot) : [];
        if (!unit.path.length) unit.repathCd = 0.8;
      }
    }
    if (!unit.path.length) {
      unit.state = "idle";
      continue;
    }
    unit.moveProgress += (unit.slow > 0 ? dt * 0.5 : dt) * (unit.speedScale || 1);
    while (unit.moveProgress >= MOVE_INTERVAL && unit.path.length) {
      unit.moveProgress -= MOVE_INTERVAL;
      const next = unit.path[0];
      const blocker = world.units.find(other => other.id !== unit.id && other.x === next.x && other.y === next.y);
      if (blocker?.path?.length > 0 && (unit.waitTicks || 0) < 4) {
        unit.waitTicks = (unit.waitTicks || 0) + 1;
        break;
      }
      if (!isWalkable(world, next.x, next.y, unit.id) || blocker) {
        const destination = unit.path[unit.path.length - 1];
        const replacement = findPath(world, unit, destination);
        if (!replacement.length) {
          if (blocker && (unit.waitTicks || 0) < 8 && findPath(world, unit, destination, { ignoreUnits: true }).length) {
            unit.waitTicks = (unit.waitTicks || 0) + 1;
            break;
          }
          unit.path = [];
          unit.waitTicks = 0;
          unit.state = "idle";
          break;
        }
        unit.waitTicks = 0;
        unit.path = replacement;
        continue;
      }
      unit.waitTicks = 0;
      unit.prevX = unit.x;
      unit.prevY = unit.y;
      unit.facing = Math.atan2(next.y - unit.y, next.x - unit.x);
      unit.stepAge = 0;
      unit.x = next.x;
      unit.y = next.y;
      unit.path.shift();
    }
    if (!unit.path.length) {
      unit.state = "idle";
      if (unit.attackMove && unit.attackDest && Math.hypot(unit.attackDest.x - unit.x, unit.attackDest.y - unit.y) <= 1.5) {
        unit.attackMove = false;
        unit.attackDest = null;
      }
    }
  }
}

// 沿用上一次的礦點；耗盡時才重新搜尋最近的礦點。
function resolveNode(world, building, deposit) {
  if (building.node && building.node.amount > 0) return building.node;
  building.node = findNearbyDeposit(world, deposit, building.x, building.y);
  return building.node;
}

const OWNERS = ["player", "enemy", "rival"];
/** 玩家適用政策；敵方只套用基礎規則。 */
const viewOf = (world, building) => (building.owner === "player" ? world : world.enemyView);

// ---------- 電網：每個陣營各一張全域電網 ----------
// 發電廠燃燒自身庫存的燃料；耗電建築依「供電 / 需求」比例運轉。
function powerDemand(world, building, definition) {
  if (!OWNERS.includes(building.owner)) return 0;
  if (building.type === "razorWire") {
    const factor = powerFactor(viewOf(world, building), building.type);
    return factor > 0 ? factor : 0;
  }
  if (!definition?.power) return 0;
  if (definition.shield) return definition.power * powerFactor(viewOf(world, building), building.type);
  const extractor = definition.extractor;
  if (extractor) {
    if (extractor.kind === "deposit" && !resolveNode(world, building, extractor.deposit)) return 0;
    if (inventoryUsed(building.inventory) >= building.capacity) return 0;
    if (extractor.inputs && !hasInputs(building.inventory, extractor.inputs)) return 0;
    return definition.power * powerFactor(viewOf(world, building), building.type);
  }
  const active = building.jobs.some(job => job.allocation > 0 && job.state !== "缺少原料" && job.state !== "庫存空間不足");
  return active ? definition.power * powerFactor(viewOf(world, building), building.type) : 0;
}

function advancePower(world, dt) {
  for (const owner of OWNERS) advanceOwnerPower(world, dt, owner);
  world.power = world.powers.player;
}

function advanceOwnerPower(world, dt, owner) {
  let capacity = 0;
  let demand = 0;
  const running = [];
  for (const building of world.structures) {
    if (building.owner !== owner) continue;
    const definition = BUILDING_DEFINITIONS[building.type];
    if (definition?.generator) {
      const spec = generatorSpec(viewOf(world, building), building.type, definition.generator);
      const need = spec.rate * dt;
      const coolantNeed = spec.coolant * dt;
      if ((building.inventory[spec.fuel] || 0) + 1e-9 < need) {
        building.load = 0;
        building.blockedReason = `缺少燃料（${RESOURCE_DEFINITIONS[spec.fuel].label}）`;
      } else if ((building.inventory.coolant || 0) + 1e-9 < coolantNeed) {
        building.load = 0;
        building.blockedReason = "缺少冷凍劑";
      } else {
        const qualityBoost = building.quality || 1;
        capacity += spec.output * qualityBoost;
        running.push({ building, spec: { ...spec, output: spec.output * qualityBoost }, need, coolantNeed });
        building.blockedReason = null;
      }
    }
    if (owner === "player" && building.type === "flamethrower" && building.surgeTimer > 0 && policyActive(world, "amateurPlant")) {
      capacity += BUILDING_DEFINITIONS.thermalPlant.generator.output * 0.2;
    }
    demand += powerDemand(world, building, definition);
  }
  const load = capacity > 0 ? Math.min(1, demand / capacity) : 0;
  for (const { building, spec, need, coolantNeed } of running) {
    building.inventory[spec.fuel] = Math.max(0, building.inventory[spec.fuel] - need * load);
    if (coolantNeed) building.inventory.coolant = Math.max(0, building.inventory.coolant - coolantNeed * load);
    building.load = load;
    // 政策副產物：以實際發電量換算，放進發電廠自己的庫存（滿了就捨棄）。
    const produced = spec.output * load * ENERGY_UNIT * dt;
    const extras = { techPoints: spec.tech * produced, steel: spec.steel * produced };
    for (const [resource, amount] of Object.entries(extras)) {
      if (amount > 0 && canFit(building, { [resource]: amount })) building.inventory[resource] = (building.inventory[resource] || 0) + amount;
    }
  }
  world.powers[owner] = { capacity, demand, satisfaction: demand <= 0 ? 1 : Math.min(1, capacity / demand) };
}

function advanceExtraction(world, dt) {
  for (const building of world.structures) {
    const definition = BUILDING_DEFINITIONS[building.type];
    const extractor = definition?.extractor;
    if (!extractor || !OWNERS.includes(building.owner)) continue;
    const satisfaction = world.powers[building.owner].satisfaction;
    const resource = building.output;
    const node = extractor.kind === "deposit" ? (building.node = resolveNode(world, building, extractor.deposit)) : null;
    const powered = definition.power ? satisfaction : 1;
    let reason = null;
    if (extractor.kind === "deposit" && !node) reason = "附近礦點已耗盡或不存在";
    else if (inventoryUsed(building.inventory) >= building.capacity) reason = "庫存已滿";
    else if (extractor.inputs && !hasInputs(building.inventory, extractor.inputs)) {
      reason = `缺少${Object.keys(extractor.inputs).map(item => RESOURCE_DEFINITIONS[item].label).join("、")}`;
    } else if (powered <= 1e-9) reason = "電力不足";

    if (!reason) {
      building.extractProgress += dt * EXTRACT_RATE * (extractor.outputs[resource] ?? 1) * (building.quality || 1) * powered;
      while (building.extractProgress >= 1) {
        const unitInputs = extractor.inputs || {};
        if (!canFit(building, { [resource]: 1 - Object.values(unitInputs).reduce((a, b) => a + b, 0) }) || !hasInputs(building.inventory, unitInputs)) {
          building.extractProgress = Math.min(building.extractProgress, 0.999);
          break;
        }
        for (const [input, amount] of Object.entries(unitInputs)) building.inventory[input] -= amount;
        if (node) node.amount = Math.max(0, node.amount - 1);
        building.inventory[resource] = (building.inventory[resource] || 0) + 1;
        for (const [extra, amount] of Object.entries(extractionExtras(viewOf(world, building), building.type))) {
          if (canFit(building, { [extra]: amount })) building.inventory[extra] = (building.inventory[extra] || 0) + amount;
        }
        building.extractProgress -= 1;
      }
    }
    building.blockedReason = reason;
  }
}

// 攻擊站：彈藥就緒狀態。傷害與射擊在戰鬥系統（M5）實作後接上。
function advanceStations(world) {
  for (const building of world.structures) {
    const station = BUILDING_DEFINITIONS[building.type]?.station;
    if (!station || !OWNERS.includes(building.owner)) continue;
    const stock = station.ammo.reduce((sum, resource) => sum + (building.inventory[resource] || 0), 0);
    building.ready = station.optionalAmmo || stock >= 1;
    building.blockedReason = building.ready ? null : (station.aircraft ? "沒有停放飛機" : "缺少彈藥");
  }
}

function advanceProduction(world, dt) {
  for (const building of world.structures) {
    if (!building.recipes.length || !OWNERS.includes(building.owner)) continue;
    const powerNeeded = BUILDING_DEFINITIONS[building.type]?.power > 0;
    const satisfaction = world.powers[building.owner].satisfaction;
    for (const job of building.jobs) {
      const recipe = RECIPES[job.recipeId];
      if (!recipe || job.allocation <= 0) {
        job.state = "paused";
        continue;
      }
      if (powerNeeded && satisfaction <= 1e-9) {
        job.state = "電力不足";
        continue;
      }
      const profile = productionProfile(viewOf(world, building), building, recipe);
      const work = dt * profile.speed * building.productionCapacity * (job.allocation / 100) * building.quality * (powerNeeded ? satisfaction : 1);
      job.progress = Math.min(recipe.duration, job.progress + work);
      if (job.progress + 1e-9 < recipe.duration) {
        job.state = "working";
        continue;
      }
      const outputs = { ...profile.outputs };
      for (const [resource, amount] of Object.entries(profile.byproducts)) outputs[resource] = (outputs[resource] || 0) + amount;
      if (!hasInputs(building.inventory, profile.inputs)) {
        job.progress = recipe.duration;
        job.state = "缺少原料";
        continue;
      }
      if (!canFitAfterInputs(building, profile.inputs, outputs)) {
        job.progress = recipe.duration;
        job.state = "庫存空間不足";
        continue;
      }
      for (const [resource, amount] of Object.entries(profile.inputs)) building.inventory[resource] = (building.inventory[resource] || 0) - amount;
      for (const [resource, amount] of Object.entries(outputs)) building.inventory[resource] = (building.inventory[resource] || 0) + amount;
      job.progress = 0;
      job.state = "working";
    }
  }
}

function canFitAfterInputs(building, inputs, outputs) {
  const usedAfterInputs = inventoryUsed(building.inventory) - Object.values(inputs).reduce((a, b) => a + b, 0);
  const outputTotal = Object.values(outputs).reduce((a, b) => a + b, 0);
  return usedAfterInputs + (building.reservedIncoming || 0) + outputTotal <= building.capacity + 1e-9;
}

function advanceTransfers(world, dt) {
  for (const order of world.transferOrders) {
    if (order.state !== "moving") continue;
    order.remaining -= dt;
    if (order.remaining > 0) continue;
    const destination = world.structures.find(item => item.id === order.toId);
    if (!destination) {
      order.state = "失敗";
      continue;
    }
    destination.reservedIncoming = Math.max(0, destination.reservedIncoming - order.amount);
    destination.inventory[order.resource] = (destination.inventory[order.resource] || 0) + order.amount;
    order.state = "完成";
  }
  if (world.transferOrders.some(order => order.state !== "moving")) {
    world.transferOrders = world.transferOrders.filter(order => order.state === "moving");
  }
}

function updateCaptures(world, dt = 0) {
  for (const structure of world.structures) {
    if (structure.type !== "outpost") continue;
    const adjOwners = new Set();
    for (const unit of world.units) {
      if (unit.hp > 0 && OWNERS.includes(unit.owner) && Math.abs(unit.x - structure.x) + Math.abs(unit.y - structure.y) <= 1) {
        adjOwners.add(unit.owner);
      }
    }
    if (adjOwners.size === 1) {
      const capturer = [...adjOwners][0];
      if (structure.owner !== capturer) {
        structure.owner = capturer;
        structure.outpostTimer = 0;
        setCellOwner(world, structure.x, structure.y, capturer);
      }
    }
    if (dt > 0 && OWNERS.includes(structure.owner)) {
      const ownerHq = world.structures.find(item => item.id === `hq-${structure.owner}` && item.hp > 0);
      if (ownerHq) {
        // 已佔領前哨每 5 秒穩定支援所屬總部木頭、石頭與技術點
        structure.outpostTimer = (structure.outpostTimer || 0) + dt;
        if (structure.outpostTimer >= 5) {
          structure.outpostTimer -= 5;
          if (canFit(ownerHq, { wood: 3, stone: 2, techPoints: 1 })) {
            ownerHq.inventory.wood = (ownerHq.inventory.wood || 0) + 3;
            ownerHq.inventory.stone = (ownerHq.inventory.stone || 0) + 2;
            ownerHq.inventory.techPoints = (ownerHq.inventory.techPoints || 0) + 1;
          }
        }
      }
    }
  }
  for (const hq of [...world.structures]) {
    if (hq.type !== "hq" || !isHostile("player", hq.owner) || hq.hp <= 0) continue;
    if (world.winner) break;
    const invader = world.units.find(u => u.hp > 0 && isHostile(u.owner, hq.owner) && Math.abs(u.x - hq.x) + Math.abs(u.y - hq.y) <= 1);
    if (!invader) continue;
    if (invader.owner === "player" && !world.endless) {
      hq.owner = "player";
      setCellOwner(world, hq.x, hq.y, "player");
      if (!world.structures.some(item => item.type === "hq" && isHostile("player", item.owner) && item.hp > 0)) {
        world.winner = "player";
      }
    } else {
      destroyBuilding(world, hq, invader.owner);
    }
  }
}

const ENDLESS_SECTORS = [
  [1, 0], [1, -1], [0, -1], [-1, -1], [-1, 0], [-1, 1], [0, 1], [1, 1]
];

/** 無盡模式：於不同象限動態空降新的敵方指揮部（場上最多維持 ENDLESS_MAX_GROUPS = 4 組）。 */
export function spawnEndlessEnemyBase(world) {
  if (!world.endless || world.winner) return null;
  const hostileHqs = world.structures.filter(s => s.type === "hq" && isHostile("player", s.owner) && s.hp > 0);
  if (hostileHqs.length >= ENDLESS_MAX_GROUPS) return null;

  const enemyCount = hostileHqs.filter(s => s.owner === "enemy").length;
  const rivalCount = hostileHqs.filter(s => s.owner === "rival").length;
  const owner = enemyCount <= rivalCount ? "enemy" : "rival";
  const wave = (world.endlessWave || 0) + 1;
  const anchor = getHQ(world) || { x: 4, y: 16 };
  const playerStructs = world.structures.filter(s => s.owner === "player" && s.hp > 0);

  let chosen = null;
  for (let i = 0; i < ENDLESS_SECTORS.length && !chosen; i++) {
    const [sx, sy] = ENDLESS_SECTORS[(wave * 3 + i) % ENDLESS_SECTORS.length];
    const dist = (world.epic ? 48 : 38) + ((wave * 7 + i * 5) % 18);
    const cx = Math.round(anchor.x + sx * dist);
    const cy = Math.round(anchor.y + sy * dist);
    for (let r = 0; r <= 6 && !chosen; r++) {
      for (let dy = -r; dy <= r && !chosen; dy++) {
        for (let dx = -r; dx <= r && !chosen; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const x = cx + dx;
          const y = cy + dy;
          const cell = getCell(world, x, y);
          if (cell.terrain === "water" || cell.blocked) continue;
          if (world.resourceNodes.some(n => n.x === x && n.y === y)) continue;
          if (playerStructs.some(s => Math.hypot(s.x - x, s.y - y) < 22)) continue;
          if (hostileHqs.some(h => Math.hypot(h.x - x, h.y - y) < 16)) continue;
          chosen = { x, y };
        }
      }
    }
  }
  if (!chosen) return null;

  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const c = getCell(world, chosen.x + dx, chosen.y + dy);
      if (c.terrain === "water") c.terrain = "plain";
    }
  }
  const scale = Math.min(2.4, 1 + wave * 0.14) * aiDifficultySpec(world.difficulty).stockScale;
  const stock = {
    wood: Math.round(300 * scale), stone: Math.round(250 * scale),
    iron: Math.round(70 * scale), copper: Math.round(20 * scale), oil: Math.round(20 * scale)
  };
  const factionName = owner === "rival" ? "紫曜" : "赤焰";
  const hq = makeBuilding(`hq-endless-${world.nextEntityId++}`, "hq", owner, chosen.x, chosen.y, stock, `${factionName}第${wave}據點`);
  const respawnBase = Math.min(3800, Math.round(1800 + wave * 180));
  hq.hp = world.epic ? Math.round(respawnBase * 1.35) : respawnBase;
  hq.maxHp = hq.hp;
  hq.aiPlanIndex = 0;
  world.structures.push(hq);
  getCell(world, hq.x, hq.y).blocked = true;
  setCellOwner(world, hq.x, hq.y, owner);

  const guards = [[1, 0], [0, 1], [-1, 0]];
  for (let i = 0; i < (wave >= 3 ? 3 : 2); i++) {
    const gx = hq.x + guards[i][0];
    const gy = hq.y + guards[i][1];
    if (isWalkable(world, gx, gy, null)) {
      const kind = wave >= 2 && i === 0 ? "vanguard" : "infantry";
      const label = owner === "rival" ? `紫軍${UNIT_TYPES[kind].short}` : `敵方${UNIT_TYPES[kind].short}`;
      world.units.push(createUnit(`unit-${world.nextEntityId++}`, label, gx, gy, owner, kind));
    }
  }

  world.endlessWave = wave;
  world.endlessRespawnTimer = 32;
  if (!world.combatEvents) world.combatEvents = [];
  world.combatEvents.push({
    kind: "hqRespawn",
    label: hq.label,
    owner,
    x: hq.x,
    y: hq.y,
    count: hostileHqs.length + 1,
    max: ENDLESS_MAX_GROUPS
  });
  return hq;
}

export function getWorldStats(world) {
  const hq = world.structures.find(item => item.id === "hq-player");
  return {
    elapsedSeconds: world.elapsedSeconds,
    playerUnits: world.units.filter(unit => unit.owner === "player").length,
    unitCap: unitCapFor(world, "player"),
    capturedCells: world.capturedCells,
    buildings: world.structures.filter(item => item.owner === "player").length,
    hqInventory: hq?.inventory || {},
    power: world.power
  };
}

/** 統計各資源每分鐘預估淨產出與主要消耗來源（供總部收支診斷顯示）。 */
export function getResourceFlowSummary(world, owner = "player") {
  const rates = {};
  const drains = [];
  const addRate = (resource, delta) => {
    if (!resource || !delta) return;
    rates[resource] = (rates[resource] || 0) + delta;
  };
  const sat = world.powers[owner]?.satisfaction ?? 1;
  for (const building of world.structures) {
    if (building.owner !== owner || building.hp <= 0) continue;
    const def = BUILDING_DEFINITIONS[building.type];
    const ext = getExtractionInfo(world, building);
    if (ext && ext.perMinute > 0) {
      addRate(ext.resource, ext.perMinute);
      if (def?.extractor?.inputs) {
        for (const [r, n] of Object.entries(def.extractor.inputs)) addRate(r, -n * ext.perMinute);
      }
    }
    if (def?.generator && building.load > 0 && !building.blockedReason) {
      const spec = generatorSpec(viewOf(world, building), building.type, def.generator);
      const fuelDrain = spec.rate * building.load * 60;
      addRate(spec.fuel, -fuelDrain);
      if (spec.coolant > 0) addRate("coolant", -(spec.coolant * building.load * 60));
      drains.push({ label: building.label, resource: spec.fuel, perMin: fuelDrain });
    }
    if ((building.type === "hq" || building.type === "barracks") && (building.training || building.autoTrain)) {
      const kind = building.training?.kind || building.autoTrain;
      const spec = UNIT_TYPES[kind] || UNIT_TYPES.infantry;
      const boost = (building.type === "barracks" ? 1.5 : 1) * (building.quality || 1);
      const dur = building.training?.duration || Math.max(0.5, spec.duration / boost);
      const mult = 60 / dur;
      for (const [r, amt] of Object.entries(spec.cost || {})) {
        const use = amt * mult;
        addRate(r, -use);
        drains.push({ label: `${building.label}(${spec.short}${building.autoTrain ? "·自動" : ""})`, resource: r, perMin: use });
      }
    }
    if (building.recipes?.length && building.jobs?.length) {
      const powerNeeded = def?.power > 0;
      const factor = powerNeeded ? sat : 1;
      for (const job of building.jobs) {
        if (job.allocation <= 0 || job.state === "paused" || job.state === "電力不足") continue;
        const recipe = RECIPES[job.recipeId];
        if (!recipe) continue;
        const profile = productionProfile(viewOf(world, building), building, recipe);
        const cyclesPerMin = (60 / recipe.duration) * profile.speed * (building.productionCapacity || 1) * (job.allocation / 100) * (building.quality || 1) * factor;
        for (const [r, n] of Object.entries(recipe.inputs || {})) addRate(r, -n * cyclesPerMin);
        for (const [r, n] of Object.entries(recipe.outputs || {})) addRate(r, n * profile.yieldScale * cyclesPerMin);
      }
    }
  }
  return { rates, drains: drains.sort((a, b) => b.perMin - a.perMin) };
}

export function getSelectedEntities(world) {
  return {
    units: world.units.filter(unit => world.selectedUnitIds.includes(unit.id)),
    building: world.structures.find(item => item.id === world.selectedBuildingId) || null,
    node: world.resourceNodes.find(item => item.id === world.selectedNodeId) || null,
    tile: world.selectedTile
  };
}

export function getHQ(world) { return world.structures.find(item => item.id === "hq-player") || null; }
export function getBuildingDefinitions() { return BUILDING_DEFINITIONS; }
export function getRecipeDefinitions() { return RECIPES; }
export function getResourceDefinitions() { return RESOURCE_DEFINITIONS; }
export function getResourceNodeDefinitions() { return RESOURCE_NODE_DEFINITIONS; }

export function getResourceNodeAt(world, x, y) {
  ensureChunkAt(world, x, y);
  return world.resourceNodes.find(item => item.x === x && item.y === y) || null;
}

/** 採集建築的即時狀態：產出、速率、對應礦點與阻塞原因（檢視器使用）。 */
export function getExtractionInfo(world, building) {
  const definition = BUILDING_DEFINITIONS[building.type];
  const extractor = definition?.extractor;
  if (!extractor) return null;
  const satisfaction = definition.power ? (world.powers[building.owner]?.satisfaction ?? 1) : 1;
  const multiplier = extractor.outputs[building.output] ?? 1;
  const quality = building.quality || 1;
  const perSecond = building.blockedReason ? 0 : EXTRACT_RATE * multiplier * quality * satisfaction;
  return {
    kind: extractor.kind,
    resource: building.output,
    multiplier,
    perMinute: perSecond * 60,
    nominalPerMinute: EXTRACT_RATE * multiplier * quality * 60,
    satisfaction,
    node: extractor.kind === "deposit" ? (building.node && building.node.amount > 0 ? building.node : findNearbyDeposit(world, extractor.deposit, building.x, building.y)) : null,
    deposit: extractor.deposit || null,
    blockedReason: building.blockedReason
  };
}

/** 礦點資訊：剩餘量，以及附近正在開採它的礦井與可蓋的礦井種類。 */
export function getNodeInfo(world, node) {
  const miners = world.structures.filter(item => item.owner === "player" && BUILDING_DEFINITIONS[item.type]?.extractor?.deposit === node.type
    && Math.abs(item.x - node.x) + Math.abs(item.y - node.y) <= 3);
  const buildable = Object.entries(BUILDING_DEFINITIONS).filter(([, definition]) => definition.extractor?.deposit === node.type).map(([type]) => type);
  return { miners, buildable, ratio: node.amount / node.maxAmount };
}
