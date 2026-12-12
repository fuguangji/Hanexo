import { findPath } from "./pathfinding.js";
import { CHUNK_SIZE, DEFAULT_SEED, MAP_NODES, MAP_STRUCTURES, MAP_UNITS, hash2, terrainAt } from "../data/map.js";
import { inside, isWalkable, setCellOwner } from "./grid.js";
import { advanceLogistics, createLogisticsState } from "./logistics.js";
import { advanceCombat, advanceTraining, buildingMaxHp, createUnit } from "./combat.js";
import { advanceAI, createAIState } from "./ai.js";
import {
  BUILDING_DEFINITIONS, RECIPES, RESOURCE_DEFINITIONS, RESOURCE_NODE_DEFINITIONS,
  canFit, createInventory, hasInputs, inventoryUsed, transferDistance
} from "./economy.js";
import {
  ENERGY_UNIT, acceptsResource, buildingLabel, buildingLockReason, createTechState, extractionExtras,
  generatorSpec, isBuildingUnlocked, powerFactor, productionProfile
} from "./tech.js";

const MOVE_INTERVAL = 0.18;
const EXTRACT_RATE = 1.5;

export function createWorld({ enemyAI = false, seed = DEFAULT_SEED } = {}) {
  const world = {
    seed: seed >>> 0,
    chunks: new Map(),
    _cellRows: new Map(),
    elapsedSeconds: 0,
    selectedUnitIds: [],
    selectedBuildingId: null,
    selectedNodeId: null,
    selectedTile: null,
    winner: null,
    nextEntityId: 1,
    cells: null,
    units: MAP_UNITS.map(unit => createUnit(unit.id, unit.name, unit.x, unit.y, "player", unit.kind)),
    structures: MAP_STRUCTURES.map(item => makeBuilding(item.id, item.type, item.owner, item.x, item.y, item.inventory || {}, item.label || null)),
    resourceNodes: [],
    transferOrders: [],
    logistics: createLogisticsState({ enemy: enemyAI }),
    power: { capacity: 0, demand: 0, satisfaction: 1 },
    powers: { player: { capacity: 0, demand: 0, satisfaction: 1 }, enemy: { capacity: 0, demand: 0, satisfaction: 1 } },
    tech: createTechState(),
    effects: [],
    ai: enemyAI ? createAIState() : null,
    capturedCells: 0
  };
  world.cells = createCellView(world);
  // 敵方只套用基礎規則：不受玩家政策影響。
  world.enemyView = { tech: { unlocked: [], policies: [] }, get structures() { return world.structures; } };
  for (const structure of world.structures) {
    world.cells[structure.y][structure.x].blocked = true;
    setCellOwner(world, structure.x, structure.y, structure.owner);
  }
  // 起始區域（總部、據點、我方單位附近）預先生成，確保開局就有礦點可見。
  for (let cy = -1; cy <= 2; cy++) for (let cx = -1; cx <= 8; cx++) getChunk(world, cx, cy);
  return world;
}

/** 以 world.cells[y][x] 存取格子；區塊依需要延遲生成（地圖無邊界）。 */
function createCellView(world) {
  return new Proxy({}, {
    get: (_, yKey) => {
      const y = Number(yKey);
      if (!Number.isInteger(y) || String(y) !== String(yKey)) return undefined;
      return new Proxy({}, {
        get: (_, xKey) => {
          const x = Number(xKey);
          return Number.isInteger(x) && String(x) === String(xKey) ? getCell(world, x, y) : undefined;
        }
      });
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
  const count = 1 + (hash % 3 === 0 ? 1 : 0);
  for (let i = 0; i < count; i++) {
    const h = hash2(cx * 7 + i * 13, cy * 11 - i * 5, world.seed ^ 0xa511e9b3);
    let x = cx * CHUNK_SIZE + 4 + h % 24;
    let y = cy * CHUNK_SIZE + 4 + (h >>> 8) % 24;
    for (let attempt = 0; attempt < 576; attempt++) {
      const cell = cells[y - cy * CHUNK_SIZE][x - cx * CHUNK_SIZE];
      const occupied = world.structures.some(item => item.x === x && item.y === y) ||
        world.units.some(item => item.x === x && item.y === y) ||
        chunk.nodes.some(item => item.x === x && item.y === y);
      if (cell.terrain !== "water" && !occupied) break;
      const offset = (attempt + 1) % 576;
      x = cx * CHUNK_SIZE + 4 + (offset % 24);
      y = cy * CHUNK_SIZE + 4 + Math.floor(offset / 24);
    }
    const type = h % 5 === 0 ? "rareMetal" : "commonMetal";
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
    hp: buildingMaxHp(type), maxHp: buildingMaxHp(type), cd: 0, training: null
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

export function issueMove(world, unitIds, x, y) {
  const units = world.units.filter(unit => unitIds.includes(unit.id));
  if (!units.length || !inside(world, x, y) || !isWalkable(world, x, y, null)) return false;
  let assigned = 0;
  const claimed = new Set();
  for (const unit of units) {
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
  return Boolean(BUILDING_DEFINITIONS[type] && type !== "hq");
}

export function checkBuild(world, type, x, y, owner = "player") {
  const definition = BUILDING_DEFINITIONS[type];
  if (!definition || type === "hq" || !inside(world, x, y)) return { ok: false, reason: "無效的建築類型或位置。" };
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
  const hq = world.structures.find(item => item.id === `hq-${owner}`);
  if (!hq) return { ok: false, reason: "找不到總部。" };
  const missing = Object.entries(definition.cost)
    .filter(([resource, amount]) => (hq.inventory[resource] || 0) < amount)
    .map(([resource, amount]) => `${RESOURCE_DEFINITIONS[resource]?.label || resource} ${Math.ceil(amount - (hq.inventory[resource] || 0))}`);
  if (missing.length) return { ok: false, reason: `總部庫存不足，缺少：${missing.join("、")}。` };
  return { ok: true, hq, definition };
}

export function buildAt(world, type, x, y, owner = "player") {
  const check = checkBuild(world, type, x, y, owner);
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
  const building = world.structures.find(item => item.id === buildingId && (item.owner === "player" || item.owner === "enemy"));
  const outputs = building && BUILDING_DEFINITIONS[building.type].extractor?.outputs;
  if (!outputs || !(resource in outputs)) return { ok: false, reason: "此建築無法開採該資源。" };
  building.output = resource;
  building.extractProgress = 0;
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
export function createTransferOrder(world, fromId, toId, resource, amount) {
  const from = world.structures.find(item => item.id === fromId && (item.owner === "player" || item.owner === "enemy"));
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
  world.transferOrders.push({
    id: `transfer-${world.nextEntityId++}`, fromId, toId, resource, amount: quantity,
    remaining: Math.max(1, distance * 0.45), duration: Math.max(1, distance * 0.45), state: "moving"
  });
  return { ok: true };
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
  advanceLogistics(world, dt, createTransferOrder);
  advanceTransfers(world, dt);
  updateCaptures(world);
}

function advanceUnits(world, dt) {
  for (const unit of world.units) {
    if (!unit.path.length) {
      unit.state = "idle";
      continue;
    }
    if (unit.stun > 0) continue;
    unit.moveProgress += dt * (unit.speed ?? 1) * (unit.slow > 0 ? 0.5 : 1);
    while (unit.moveProgress >= MOVE_INTERVAL && unit.path.length) {
      unit.moveProgress -= MOVE_INTERVAL;
      const next = unit.path[0];
      const occupied = world.units.some(other => other.id !== unit.id && other.x === next.x && other.y === next.y);
      if (!isWalkable(world, next.x, next.y, unit.id) || occupied) {
        const destination = unit.path[unit.path.length - 1];
        const replacement = findPath(world, unit, destination);
        if (!replacement.length) {
          unit.path = [];
          unit.state = "idle";
          break;
        }
        unit.path = replacement;
        continue;
      }
      unit.x = next.x;
      unit.y = next.y;
      unit.path.shift();
    }
    if (!unit.path.length) unit.state = "idle";
  }
}

// 沿用上一次的礦點；耗盡時才重新搜尋最近的礦點。
function resolveNode(world, building, deposit) {
  if (building.node && building.node.amount > 0) return building.node;
  building.node = findNearbyDeposit(world, deposit, building.x, building.y);
  return building.node;
}

const OWNERS = ["player", "enemy"];
/** 玩家適用政策；敵方只套用基礎規則。 */
const viewOf = (world, building) => (building.owner === "player" ? world : world.enemyView);

// ---------- 電網：每個陣營各一張全域電網 ----------
// 發電廠燃燒自身庫存的燃料；耗電建築依「供電 / 需求」比例運轉。
function powerDemand(world, building, definition) {
  if (!definition?.power || !OWNERS.includes(building.owner)) return 0;
  const extractor = definition.extractor;
  if (extractor) {
    if (extractor.kind === "deposit" && !resolveNode(world, building, extractor.deposit)) return 0;
    if (inventoryUsed(building.inventory) >= building.capacity) return 0;
    if (extractor.inputs && !hasInputs(building.inventory, extractor.inputs)) return 0;
    return definition.power * powerFactor(viewOf(world, building), building.type);
  }
  const active = building.jobs.some(job => job.allocation > 0 && job.state !== "缺少原料" && job.state !== "庫存空間不足")
    || Boolean(definition.units && building.training);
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
        capacity += spec.output;
        running.push({ building, spec, need, coolantNeed });
        building.blockedReason = null;
      }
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
      building.extractProgress += dt * EXTRACT_RATE * (extractor.outputs[resource] ?? 1) * powered;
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
    const powerNeeded = BUILDING_DEFINITIONS[building.type].power > 0;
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

function updateCaptures(world) {
  for (const structure of world.structures) {
    if (structure.type !== "outpost" || structure.owner === "player") continue;
    if (world.units.some(unit => unit.owner === "player" && Math.abs(unit.x - structure.x) + Math.abs(unit.y - structure.y) <= 1)) {
      structure.owner = "player";
      setCellOwner(world, structure.x, structure.y, "player");
    }
  }
  const enemyHQ = world.structures.find(item => item.id === "hq-enemy");
  if (!world.winner && enemyHQ && enemyHQ.owner === "enemy" && world.units.some(unit => unit.owner === "player" && Math.abs(unit.x - enemyHQ.x) + Math.abs(unit.y - enemyHQ.y) <= 1)) {
    enemyHQ.owner = "player";
    setCellOwner(world, enemyHQ.x, enemyHQ.y, "player");
    world.winner = "player";
  }
}

export function getWorldStats(world) {
  const hq = world.structures.find(item => item.id === "hq-player");
  return {
    elapsedSeconds: world.elapsedSeconds,
    playerUnits: world.units.filter(unit => unit.owner === "player").length,
    capturedCells: world.capturedCells,
    buildings: world.structures.filter(item => item.owner === "player").length,
    hqInventory: hq?.inventory || {},
    power: world.power
  };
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
  const satisfaction = definition.power ? world.powers[building.owner].satisfaction : 1;
  const multiplier = extractor.outputs[building.output] ?? 1;
  const perSecond = building.blockedReason ? 0 : EXTRACT_RATE * multiplier * satisfaction;
  return {
    kind: extractor.kind,
    resource: building.output,
    multiplier,
    perMinute: perSecond * 60,
    nominalPerMinute: EXTRACT_RATE * multiplier * 60,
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
