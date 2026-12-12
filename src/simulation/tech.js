import { BUILDING_DEFINITIONS, RESOURCE_DEFINITIONS, acceptedResources } from "./economy.js";

/**
 * 科技樹與政策。
 * 升級路線取自設計表：
 *   木頭、石頭 → 石油（電）→ 鐵（箭）→ 銅（彈藥）→ 鋼 →（鎢-冷凍技術）／（電池-固態汽油）→ 導彈 → 鈾（研究）
 *   →（核能 → 鈾彈）／（噴射機 → 原子彈）→ 轟炸機 → 高科技飛機（偵察機、高空戰鬥機）
 * 解鎖成本與政策成本皆為原型暫定值。
 */

/** 發電量換算：1 點額定輸出 = 每秒 0.05 單位副產物（政策的「額外產出 X%」以此為基準）。 */
export const ENERGY_UNIT = 0.05;
export const POLICY_SLOTS = 4;
/** 「相鄰」：兩棟建築的格距（Chebyshev）不超過此值。 */
export const ADJACENT_RANGE = 3;

export const TECH_NODES = [
  { id: "base", label: "木頭・石頭", requires: [], cost: {}, unlocks: ["warehouse", "commonMine"], note: "起始科技。" },
  { id: "oil", label: "石油（電）", requires: ["base"], cost: { wood: 60, stone: 40 }, unlocks: ["thermalPlant", "flamethrower"], note: "開始發電與使用石油。" },
  { id: "iron", label: "鐵（箭）", requires: ["oil"], cost: { wood: 80, stone: 60 }, unlocks: ["metalMine", "arrowFactory", "crossbow"], note: "金屬礦井與箭矢。" },
  { id: "copper", label: "銅（彈藥）", requires: ["iron"], cost: { stone: 80, iron: 30 }, unlocks: ["ammoFactory", "gunTurret"], note: "子彈與槍砲。" },
  { id: "drill", label: "軍事訓練", requires: ["copper"], cost: { iron: 50, copper: 20 }, unlocks: ["barracks"], note: "兵工廠：突擊兵與狙擊手。" },
  { id: "steel", label: "鋼", requires: ["copper"], cost: { iron: 60, copper: 30 }, unlocks: ["steelworks"], note: "煉鋼；多數進階建築的基礎。" },
  { id: "armor", label: "裝甲載具", requires: ["steel", "drill"], cost: { iron: 60, copper: 40, steel: 30 }, unlocks: ["tankFactory", "moduleFactory"], note: "戰車工廠、大砲，以及生產引擎、裝甲與武器模組的模組工廠。" },
  { id: "chemistry", label: "石化工業", requires: ["oil", "steel"], cost: { stone: 60, iron: 40, steel: 20 }, unlocks: ["oilRefinery", "chemicalPlant"], note: "汽油、塑膠、推進劑、燃料、炸藥與核燃料。" },
  { id: "electronics", label: "電子工業", requires: ["steel", "battery"], cost: { copper: 40, steel: 30 }, unlocks: ["electronicsFactory"], note: "半導體與雷達。" },
  { id: "ordnance", label: "軍械", requires: ["chemistry", "electronics"], cost: { copper: 40, steel: 40 }, unlocks: ["shellFactory", "ordnanceFactory"], note: "榴彈、航空炸彈、干擾彈，以及導引與攻擊模組。" },
  { id: "cooling", label: "鎢・冷凍技術", requires: ["steel"], cost: { iron: 60, copper: 40, steel: 20 }, unlocks: ["refinery", "coolantFactory", "alloyFactory", "razorWire"], note: "稀有金屬、冷凍劑與合金。" },
  { id: "battery", label: "電池・固態汽油", requires: ["steel"], cost: { copper: 50, steel: 30 }, unlocks: ["batteryFactory", "batteryLauncher", "empGun"], note: "電池與電能武器。" },
  { id: "missile", label: "導彈", requires: ["cooling", "battery"], cost: { copper: 60, steel: 60 }, unlocks: ["samFactory", "aaTower"], note: "需要冷凍技術與電池兩條支線。" },
  { id: "research", label: "鈾（研究）", requires: ["missile"], cost: { copper: 50, steel: 80 }, unlocks: ["researchLab"], note: "研究室可把鈾轉成技術點；之後的科技需要技術點。" },
  { id: "nuclear", label: "核能", requires: ["research"], cost: { techPoints: 10, steel: 80 }, unlocks: ["nuclearPlant"], note: "核電站。" },
  { id: "uraniumShell", label: "鈾彈", requires: ["nuclear"], cost: { techPoints: 10, steel: 60 }, unlocks: ["uraniumShellFactory"], note: "" },
  { id: "jet", label: "噴射機", requires: ["research"], cost: { techPoints: 10, steel: 80 }, unlocks: ["jetFactory", "airMissileFactory", "airfield"], note: "戰機、空戰導彈與機場。" },
  { id: "atomBomb", label: "原子彈", requires: ["jet"], cost: { techPoints: 25, steel: 100, uranium: 5 }, unlocks: ["nuclearWeaponFactory"], note: "" },
  { id: "bomber", label: "轟炸機", requires: ["uraniumShell", "atomBomb"], cost: { techPoints: 30, steel: 120 }, unlocks: ["bomberFactory"], note: "需要核能與噴射機兩條支線。" },
  { id: "hiTech", label: "高科技飛機", requires: ["bomber"], cost: { techPoints: 40, steel: 150 }, unlocks: ["hiTechFactory", "reconFactory"], note: "偵察機與高空戰鬥機。" }
];
const TECH_BY_ID = Object.fromEntries(TECH_NODES.map(node => [node.id, node]));
const TECH_OF_BUILDING = {};
for (const node of TECH_NODES) for (const type of node.unlocks) TECH_OF_BUILDING[type] = node.id;

const PENDING_COMBAT = "需要戰鬥系統（M5）";

/**
 * 政策。`implemented: false` 的政策只記錄在此，因為它們作用於尚未存在的系統
 * （戰鬥、運輸機、視野…），不能啟用，介面會標示原因。
 */
export const POLICIES = [
  // —— 已生效 ——（戰鬥系統上線後，下面標「戰鬥」的 3 項也已生效）
  { id: "powerRevolution", label: "電力革命", requires: "oil", cost: 5, implemented: true, description: "發電廠效率 -50%，但額外產出相當於發電量 10% 的技術點。" },
  { id: "steelAge", label: "煉鋼時代", requires: "steel", cost: 6, implemented: true, description: "發電廠效率 -50%，並產出相當於發電量 30% 的鋼。" },
  { id: "biomass", label: "生質能源發電廠", requires: "oil", cost: 5, implemented: true, description: "火力發電廠改名為「生質能電廠」，不再消耗石油，改用 2 倍用量的木頭。" },
  { id: "thermalBoost", label: "溫差加強", requires: "cooling", cost: 8, implemented: true, description: "火力發電廠額外消耗同量冷凍劑，功率 +150%。" },
  { id: "supercritical", label: "超臨界發電廠", requires: "nuclear", cost: 12, implemented: true, description: "核電站額外消耗冷凍劑，功率提升 100%。" },
  { id: "electroplating", label: "電鍍廠", requires: "iron", cost: 5, implemented: true, description: "製箭工廠產量 +50%（耗料不變），用電量 +100%。" },
  { id: "reexplore", label: "再探勘", requires: "iron", cost: 6, implemented: true, description: "金屬礦井額外產出總產量 10% 的石油，但耗電量 +100%。" },
  { id: "slagReuse", label: "熔渣利用", requires: "iron", cost: 6, implemented: true, description: "金屬礦井耗電量 +200%，並額外產出石頭。" },
  { id: "compositeSteel", label: "複合鋼", requires: "steel", cost: 6, implemented: true, description: "普通煉鋼廠改為消耗 2 石頭並產出 3 鋼。" },
  { id: "circuitResearch", label: "電路研究", requires: "research", cost: 8, implemented: true, description: "研究室不消耗鈾，改用 3 倍用量的銅。" },
  { id: "secondRevolution", label: "第二次工業革命", requires: "battery", cost: 10, implemented: true, description: "電池工廠效率 +100% 並額外產出技術點，但耗電量 ×3。" },
  { id: "flightComputer", label: "飛行電腦研究", requires: "hiTech", cost: 15, implemented: true, description: "高科技戰機工廠額外產出技術點，但產能 -50%；若同時啟用「第二次工業革命」，技術點產量 ×4。" },
  { id: "wasteRecovery", label: "廢液回收", requires: "jet", cost: 8, implemented: true, description: "相鄰於戰機工廠的電池工廠產出 ×2，但消耗物資 ×1.2。" },
  { id: "chainBoost", label: "生產鏈加速", requires: "jet", cost: 10, implemented: true, description: "相鄰於機場的戰機工廠與空戰導彈工廠產能 +100%；若同時啟用「廢液回收」，消耗物資 -50%。" },
  // —— 僅記錄（尚無對應系統）——
  { id: "electricAircraft", label: "電動飛機", requires: "jet", cost: 6, implemented: false, pending: "需要運輸機與自動物流（M4）", description: "運輸機消耗電池而非石油。" },
  { id: "cryoRecycle", label: "急速冷凍保存", requires: "cooling", cost: 6, implemented: true, description: "帶有冷凍效果而死亡的敵人，提供其血量 10% 的技術點。" },
  { id: "amateurPlant", label: "業餘發電廠", requires: "oil", cost: 5, implemented: false, pending: PENDING_COMBAT, description: "火焰噴射器攻擊時額外發電，為火力發電廠的 20%。" },
  { id: "coolingChip", label: "致冷晶片", requires: "cooling", cost: 8, implemented: false, pending: PENDING_COMBAT, description: "鐵刺城牆耗電量 +100%，但攻擊傷害及持續時間 +25%。" },
  { id: "bruteForce", label: "物理暴力", requires: "missile", cost: 8, implemented: false, pending: PENDING_COMBAT, description: "導彈耗油量 +100%，但攻擊力 +75%。" },
  { id: "takeoffTest", label: "起飛測試", requires: "jet", cost: 6, implemented: false, pending: PENDING_COMBAT, description: "戰鬥機無需運輸機，但有 1% 機率損壞。" },
  { id: "criticalBullets", label: "臨界子彈", requires: "nuclear", cost: 10, implemented: false, pending: PENDING_COMBAT, description: "鈾彈消耗 2 倍鈾，但子彈輻射效果 +50%。" },
  { id: "nationalNet", label: "全國戰鬥網", requires: "missile", cost: 10, implemented: false, pending: "需要視野系統（M5）", description: "所有瞭望塔及帶有「區域戰鬥網」的單位共享所有資訊。" },
  { id: "empPod", label: "EMP 莢艙", requires: "jet", cost: 8, implemented: false, pending: PENDING_COMBAT, description: "所有戰鬥機在機場安裝鋼和電池以進行 EMP 攻擊。" },
  { id: "spacePhoto", label: "太空攝影", requires: "hiTech", cost: 20, implemented: false, pending: PENDING_COMBAT, description: "高科技戰機工廠不生產偵察機，改以 10 倍物資產出無法攔截的太空梭。" },
  { id: "doping", label: "摻雜", requires: "oil", cost: 5, implemented: true, description: "火焰噴射器耗油量 -50%，改以木頭補足一部分。" },
  { id: "liquidFuel", label: "液化燃料", requires: "oil", cost: 5, implemented: true, description: "火焰噴射器不再消耗木頭，但耗油量 +100%。" },
  { id: "reinforce", label: "加固", requires: "jet", cost: 6, implemented: false, pending: PENDING_COMBAT, description: "戰鬥機工廠耗鋼量 ×2，但掛彈量 ×1.2（四捨五入）。" },
  { id: "physicalGun", label: "物理機炮", requires: "jet", cost: 6, implemented: false, pending: PENDING_COMBAT, description: "戰鬥機不再填裝彈藥而改填石頭，但傷害減半。" }
];
const POLICY_BY_ID = Object.fromEntries(POLICIES.map(policy => [policy.id, policy]));

const AIRCRAFT_FACTORIES = ["jetFactory", "bomberFactory", "hiTechFactory"];

// ---------- 狀態 ----------
export function createTechState() {
  return { unlocked: ["base"], policies: [] };
}

export function unlockAllTech(world) {
  world.tech.unlocked = TECH_NODES.map(node => node.id);
}

const hqOf = world => world.structures.find(item => item.id === "hq-player");
const costText = cost => Object.entries(cost).map(([resource, amount]) => `${RESOURCE_DEFINITIONS[resource]?.label || resource} ${amount}`).join("、");
const missingOf = (inventory, cost) => Object.entries(cost)
  .filter(([resource, amount]) => (inventory[resource] || 0) + 1e-9 < amount)
  .map(([resource, amount]) => `${RESOURCE_DEFINITIONS[resource]?.label || resource} ${Math.ceil(amount - (inventory[resource] || 0))}`);

export const isTechUnlocked = (world, id) => world.tech.unlocked.includes(id);
export const policyActive = (world, id) => world.tech.policies.includes(id);

export function techStatus(world, id) {
  if (isTechUnlocked(world, id)) return "unlocked";
  return TECH_BY_ID[id].requires.every(req => isTechUnlocked(world, req)) ? "available" : "locked";
}

export function isBuildingUnlocked(world, type) {
  const tech = TECH_OF_BUILDING[type];
  return !tech || isTechUnlocked(world, tech);
}

export function buildingLockReason(world, type) {
  const tech = TECH_OF_BUILDING[type];
  return tech && !isTechUnlocked(world, tech) ? `需先解鎖科技「${TECH_BY_ID[tech].label}」` : null;
}

export function unlockTech(world, id) {
  const node = TECH_BY_ID[id];
  if (!node) return { ok: false, reason: "找不到這項科技。" };
  if (isTechUnlocked(world, id)) return { ok: false, reason: "已經解鎖。" };
  const missingTech = node.requires.filter(req => !isTechUnlocked(world, req));
  if (missingTech.length) return { ok: false, reason: `需先解鎖：${missingTech.map(req => TECH_BY_ID[req].label).join("、")}。` };
  const hq = hqOf(world);
  const missing = missingOf(hq.inventory, node.cost);
  if (missing.length) return { ok: false, reason: `總部庫存不足，缺少：${missing.join("、")}。` };
  for (const [resource, amount] of Object.entries(node.cost)) hq.inventory[resource] -= amount;
  world.tech.unlocked.push(id);
  return { ok: true, node };
}

export function policyStatus(world, id) {
  const policy = POLICY_BY_ID[id];
  if (policyActive(world, id)) return "active";
  if (!policy.implemented) return "pending";
  return isTechUnlocked(world, policy.requires) ? "available" : "locked";
}

/** 啟用政策會從總部扣技術點；停用不退還。 */
export function setPolicy(world, id, on) {
  const policy = POLICY_BY_ID[id];
  if (!policy) return { ok: false, reason: "找不到這項政策。" };
  if (!on) {
    world.tech.policies = world.tech.policies.filter(item => item !== id);
    refreshLabels(world);
    return { ok: true };
  }
  if (policyActive(world, id)) return { ok: true };
  if (!policy.implemented) return { ok: false, reason: `${policy.label}尚未生效：${policy.pending}。` };
  if (!isTechUnlocked(world, policy.requires)) return { ok: false, reason: `需先解鎖科技「${TECH_BY_ID[policy.requires].label}」。` };
  if (world.tech.policies.length >= POLICY_SLOTS) return { ok: false, reason: `政策欄位已滿（${POLICY_SLOTS} 項），請先停用一項。` };
  const hq = hqOf(world);
  if ((hq.inventory.techPoints || 0) + 1e-9 < policy.cost) return { ok: false, reason: `總部技術點不足，需要 ${policy.cost}。` };
  hq.inventory.techPoints -= policy.cost;
  world.tech.policies.push(id);
  refreshLabels(world);
  return { ok: true, policy };
}

export function techCostText(node) { return costText(node.cost) || "免費"; }

// ---------- 政策效果 ----------
export function buildingLabel(world, type) {
  if (type === "thermalPlant" && policyActive(world, "biomass")) return "生質能電廠";
  return BUILDING_DEFINITIONS[type]?.label || type;
}

function refreshLabels(world) {
  for (const building of world.structures) {
    if (building.owner === "player" && building.type === "thermalPlant") building.label = buildingLabel(world, building.type);
  }
}

/** 政策調整後的發電規格。 */
export function generatorSpec(world, type, base) {
  const on = id => policyActive(world, id);
  let { output, fuel, rate } = base;
  let coolant = 0, tech = 0, steel = 0;
  if (on("powerRevolution")) { output *= 0.5; tech += 0.1; }
  if (on("steelAge")) { output *= 0.5; steel += 0.3; }
  if (type === "thermalPlant") {
    if (on("biomass")) { fuel = "wood"; rate *= 2; }
    if (on("thermalBoost")) { output *= 2.5; coolant = rate; }
  }
  if (type === "nuclearPlant" && on("supercritical")) { output *= 2; coolant = rate; }
  return { output, fuel, rate, coolant, tech, steel };
}

/** 用電量倍率（百分比加成相加）。 */
export function powerFactor(world, type) {
  const on = id => policyActive(world, id);
  let bonus = 0;
  if (type === "metalMine") bonus += (on("reexplore") ? 1 : 0) + (on("slagReuse") ? 2 : 0);
  if (type === "arrowFactory" && on("electroplating")) bonus += 1;
  if (type === "batteryFactory" && on("secondRevolution")) bonus += 2;
  return 1 + bonus;
}

/** 採集建築每產出 1 單位時的額外產物。 */
export function extractionExtras(world, type) {
  const extras = {};
  if (type !== "metalMine") return extras;
  if (policyActive(world, "reexplore")) extras.oil = 0.1;
  if (policyActive(world, "slagReuse")) extras.stone = 0.5;
  return extras;
}

function isNear(world, building, types) {
  return world.structures.some(item => item !== building && item.owner === "player" && types.includes(item.type)
    && Math.max(Math.abs(item.x - building.x), Math.abs(item.y - building.y)) <= ADJACENT_RANGE);
}

/** 套用政策後，某工廠實際執行某配方的速度倍率、原料與產出。 */
export function productionProfile(world, building, recipe) {
  const on = id => policyActive(world, id);
  const type = building.type;
  let speed = 1, inputScale = 1, outputScale = 1;
  let inputs = { ...recipe.inputs };
  let outputs = { ...recipe.outputs };
  const byproducts = { ...recipe.byproducts };
  const addTech = amount => { outputs.techPoints = (outputs.techPoints || 0) + amount; };

  if (type === "arrowFactory" && on("electroplating")) speed *= 1.5;
  if (type === "batteryFactory" && on("secondRevolution")) { speed *= 2; addTech(0.5); }
  if (type === "hiTechFactory" && on("flightComputer")) {
    speed *= 0.5;
    addTech(0.5 * (on("secondRevolution") ? 4 : 1));
  }
  if (type === "researchLab" && recipe.id === "research" && on("circuitResearch")) inputs = { copper: 3 };
  if (type === "steelworks" && recipe.id === "steel" && on("compositeSteel")) { inputs.stone = 2; outputs.steel = 3; }

  const nearAircraft = on("wasteRecovery") && type === "batteryFactory" && isNear(world, building, AIRCRAFT_FACTORIES);
  if (nearAircraft) { outputScale *= 2; inputScale *= 1.2; }
  if (on("chainBoost") && (AIRCRAFT_FACTORIES.includes(type) || type === "airMissileFactory") && isNear(world, building, ["airfield"])) {
    speed *= 2;
    if (on("wasteRecovery")) inputScale *= 0.5;
  }

  if (inputScale !== 1) for (const resource of Object.keys(inputs)) inputs[resource] *= inputScale;
  if (outputScale !== 1) for (const resource of Object.keys(recipe.outputs)) outputs[resource] *= outputScale;
  return { speed, inputs, outputs, byproducts };
}

/** 建築目前是否接收某資源（政策會改變燃料與耗材）。 */
export function acceptsResource(world, type, resource) {
  const base = acceptedResources(type);
  if (base === null) return true;
  const accepted = new Set(base);
  const on = id => policyActive(world, id);
  if (type === "thermalPlant") {
    if (on("biomass")) { accepted.delete("oil"); accepted.add("wood"); }
    if (on("thermalBoost")) accepted.add("coolant");
  }
  if (type === "nuclearPlant" && on("supercritical")) accepted.add("coolant");
  if (type === "researchLab" && on("circuitResearch")) { accepted.delete("uranium"); accepted.add("copper"); }
  return accepted.has(resource);
}
