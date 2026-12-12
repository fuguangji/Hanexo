import { BUILDING_DEFINITIONS, RECIPES, RESOURCE_DEFINITIONS, canFit, transferDistance } from "./economy.js";
import { acceptsResource } from "./tech.js";

/**
 * 全自動物流：雙方共用（敵方 AI 永遠開啟，玩家可在介面開關，也可逐棟建築關閉）。
 *
 * 每 INTERVAL 秒針對每個陣營掃描一次：
 *  1. 回收：建築庫存中「自己不使用」的產出，送回最近的集散點（總部優先，滿了才送倉庫）。
 *  2. 補給：建築缺少的原料、燃料與彈藥，從最近且有庫存的集散點（總部、倉庫）送來，並替建造與訓練保留一份存量。
 * 運送走既有的調撥訂單，所以距離、運送時間與庫存預留規則都與手動調撥相同。
 */
export const LOGISTICS_INTERVAL = 1;
export const MAX_ORDERS_PER_TICK = 16;
const RETURN_BATCH = 4;
/** 集散點（總部）保留的建造／訓練用量，避免補給把它們抽乾。 */
export const RESERVE = { wood: 40, iron: 15, stone: 40 };
const AMMO_STOCK = { flamethrower: { oil: 20, wood: 12 }, crossbow: { arrow: 30 }, gunTurret: { bullet: 40, steelBullet: 20 } };

const HUB_TYPES = new Set(["hq", "warehouse"]);
const OWNERS = ["player", "enemy"];

/** 玩家預設關閉（由遊戲入口依模式開啟，教學模式要先學手動調撥）；敵方 AI 存在時永遠開啟。 */
export function createLogisticsState({ player = false, enemy = false } = {}) {
  return { player: { enabled: player, timer: 0, orders: 0 }, enemy: { enabled: enemy, timer: 0, orders: 0 } };
}

export function setLogistics(world, owner, enabled) {
  if (world.logistics?.[owner]) world.logistics[owner].enabled = Boolean(enabled);
}
export const logisticsEnabled = (world, owner) => Boolean(world.logistics?.[owner]?.enabled);

export function setBuildingAutomation(building, enabled) {
  building.autoLogistics = Boolean(enabled);
}
export const isAutomated = building => building.autoLogistics !== false;

/** 建築想要保有的原料／燃料／彈藥量（只看正在生產的配方）。 */
export function desiredStock(building) {
  const want = {};
  const definition = BUILDING_DEFINITIONS[building.type];
  if (!definition) return want;
  if (definition.generator) want[definition.generator.fuel] = 30;
  for (const job of building.jobs ?? []) {
    if (!(job.allocation > 0)) continue;
    for (const [resource, amount] of Object.entries(RECIPES[job.recipeId].inputs)) want[resource] = Math.max(want[resource] || 0, amount * 6);
  }
  if (definition.extractor?.inputs) for (const [resource, amount] of Object.entries(definition.extractor.inputs)) want[resource] = amount * 12;
  Object.assign(want, AMMO_STOCK[building.type]);
  return want;
}

const viewFor = (world, owner) => (owner === "player" ? world : world.enemyView ?? world);

function pending(world, buildingId, resource) {
  return world.transferOrders.filter(order => order.toId === buildingId && order.resource === resource).reduce((sum, order) => sum + order.amount, 0);
}

function hubsOf(world, owner) {
  return world.structures.filter(item => item.owner === owner && item.hp > 0 && HUB_TYPES.has(item.type));
}

/** 掃描一次並回傳建立的訂單數。 */
export function runLogistics(world, owner, createOrder) {
  const view = viewFor(world, owner);
  const hubs = hubsOf(world, owner);
  const hq = hubs.find(item => item.type === "hq");
  if (!hq) return 0;
  let orders = 0;
  const send = (from, to, resource, amount) => {
    if (orders >= MAX_ORDERS_PER_TICK || amount < 1) return false;
    if (!createOrder(world, from.id, to.id, resource, Math.floor(amount)).ok) return false;
    orders += 1;
    return true;
  };
  const byDistance = from => (a, b) => transferDistance(from, a) - transferDistance(from, b);

  for (const building of world.structures) {
    if (building.owner !== owner || building.hp <= 0 || HUB_TYPES.has(building.type) || !isAutomated(building)) continue;
    if (orders >= MAX_ORDERS_PER_TICK) break;

    // 1. 回收自己用不到的產出
    for (const [resource, amount] of Object.entries(building.inventory)) {
      if (amount < RETURN_BATCH || acceptsResource(view, building.type, resource) || !RESOURCE_DEFINITIONS[resource]) continue;
      const quantity = Math.floor(amount);
      const sink = [hq, ...hubs.filter(item => item !== hq).sort(byDistance(building))]
        .find(hub => canFit(hub, { [resource]: quantity }));
      if (sink) send(building, sink, resource, quantity);
    }

    // 2. 補給缺少的原料
    for (const [resource, target] of Object.entries(desiredStock(building))) {
      const have = (building.inventory[resource] || 0) + pending(world, building.id, resource);
      if (have >= target * 0.5 || !acceptsResource(view, building.type, resource)) continue;
      const need = Math.ceil(target - have);
      const source = hubs.filter(hub => Math.floor((hub.inventory[resource] || 0) - (hub.type === "hq" ? RESERVE[resource] || 0 : 0)) >= 1)
        .sort(byDistance(building))[0];
      if (!source) continue;
      const available = Math.floor((source.inventory[resource] || 0) - (source.type === "hq" ? RESERVE[resource] || 0 : 0));
      const quantity = Math.min(need, available, Math.floor(building.capacity - (building.reservedIncoming || 0) - Object.values(building.inventory).reduce((a, b) => a + b, 0)));
      if (quantity >= 1) send(source, building, resource, quantity);
    }
  }
  return orders;
}

export function advanceLogistics(world, dt, createOrder) {
  if (!world.logistics) return;
  for (const owner of OWNERS) {
    const state = world.logistics[owner];
    if (!state?.enabled) continue;
    state.timer += dt;
    if (state.timer < LOGISTICS_INTERVAL) continue;
    state.timer -= LOGISTICS_INTERVAL;
    state.orders = runLogistics(world, owner, createOrder);
  }
}
