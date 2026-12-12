// 資料驅動的經濟規則：資源與配方。建築在 data/buildings.js，礦點與地圖在 data/map.js；
// 這裡重新匯出它們，讓既有的 import 路徑不變。新增資源或配方只需要在這裡加資料（見 dev.md）。
import { BUILDING_CATEGORIES, BUILDING_DEFINITIONS, BUILDING_ORDER } from "../data/buildings.js";
import { RESOURCE_NODE_DEFINITIONS } from "../data/map.js";
export { BUILDING_CATEGORIES, BUILDING_DEFINITIONS, BUILDING_ORDER, RESOURCE_NODE_DEFINITIONS };

export const RESOURCE_DEFINITIONS = {
  // 地表資源
  wood: { label: "木頭", color: "#b68a55" },
  stone: { label: "石頭", color: "#aab6bd" },
  oil: { label: "石油", color: "#d3ad59" },
  // 普通金屬
  iron: { label: "鐵", color: "#a9b3b8" },
  copper: { label: "銅", color: "#d08a5a" },
  uranium: { label: "鈾", color: "#9fd86f" },
  tungsten: { label: "鎢", color: "#8f97b8" },
  // 稀有金屬（煉礦場）
  lithium: { label: "鋰", color: "#d8a5c8" },
  aluminum: { label: "鋁", color: "#c8d0d6" },
  titanium: { label: "鈦", color: "#9fb3c8" },
  chromium: { label: "鉻", color: "#7fc8c0" },
  manganese: { label: "錳", color: "#b07fb8" },
  magnesium: { label: "鎂", color: "#e0e0c0" },
  zinc: { label: "鋅", color: "#8fb0c0" },
  // 鋼與合金
  steel: { label: "鋼", color: "#d8e0e8" },
  stainlessSteel: { label: "不鏽鋼", color: "#e6eef2" },
  lightSteel: { label: "輕鋼", color: "#cfe0ea" },
  toughSteel: { label: "韌鋼", color: "#b9c6d2" },
  attackSteel: { label: "攻擊鋼", color: "#e0a08a" },
  armorSteel: { label: "裝甲鋼", color: "#8d9aa6" },
  // 彈藥與武器
  arrow: { label: "箭", color: "#d3b57c" },
  armorPiercingArrow: { label: "穿甲箭", color: "#c9a0d0" },
  steelArrow: { label: "鋼箭", color: "#d0d8e0" },
  bullet: { label: "子彈", color: "#e3c17b" },
  steelBullet: { label: "鋼子彈", color: "#d6dde4" },
  missile: { label: "導彈", color: "#e0836a" },
  airMissile: { label: "空戰導彈", color: "#e0a06a" },
  uraniumShell: { label: "鈾彈", color: "#b8e08a" },
  atomBomb: { label: "原子彈", color: "#f0d060" },
  // 載具與科技
  jet: { label: "噴射機", color: "#a8c8e8" },
  bomber: { label: "轟炸機", color: "#8fb0d0" },
  highAltFighter: { label: "高空戰鬥機", color: "#c0d8f0" },
  recon: { label: "偵察機", color: "#a0d8d0" },
  techPoints: { label: "技術點", color: "#8fe3a0" },
  // 軍事單位模組（模組工廠生產；組裝單位時從總部庫存消耗）
  engine: { label: "內燃活塞引擎", color: "#c9a06a" },
  heavyPlate: { label: "重鋼板裝甲", color: "#8d9aa6" },
  lightArmor: { label: "輕裝甲", color: "#b6c0c4" },
  cannonModule: { label: "機炮模組", color: "#e0b070" },
  howitzerModule: { label: "榴彈模組", color: "#d98a5a" },
  lockSystem: { label: "鎖定系統", color: "#8fd8c8" },
  // 能源與化工
  battery: { label: "電池", color: "#84c9d9" },
  coolant: { label: "冷凍劑", color: "#82d7e8" },
  // 副產品
  slag: { label: "爐渣", color: "#8e7b72" },
  scrap: { label: "金屬碎屑", color: "#a5aab1" },
  chemicalWaste: { label: "化學廢料", color: "#8caa82" }
};

// ---------- 配方 ----------
const recipe = (id, label, inputs, outputs, duration, byproducts = {}) => ({ id, label, inputs, outputs, byproducts, duration });

export const RECIPES = Object.fromEntries([
  // 製箭工廠
  recipe("arrow", "箭", { wood: 2 }, { arrow: 4 }, 3),
  recipe("armorPiercingArrow", "穿甲箭", { wood: 1, tungsten: 1 }, { armorPiercingArrow: 4 }, 3, { scrap: 0.2 }),
  recipe("steelArrow", "鋼箭", { wood: 1, steel: 1 }, { steelArrow: 4 }, 3, { scrap: 0.2 }),
  // 彈藥工廠
  recipe("bullet", "子彈", { copper: 1, oil: 1 }, { bullet: 4 }, 4, { scrap: 0.3 }),
  recipe("steelBullet", "鋼子彈", { steel: 1, oil: 1 }, { steelBullet: 4 }, 4, { scrap: 0.5 }),
  // 模組工廠
  recipe("engine", "內燃活塞引擎", { steel: 1, copper: 1, oil: 1 }, { engine: 1 }, 8, { scrap: 0.2 }),
  recipe("heavyPlate", "重鋼板裝甲", { steel: 3 }, { heavyPlate: 1 }, 8, { slag: 0.5 }),
  recipe("lightArmor", "輕裝甲", { iron: 3 }, { lightArmor: 1 }, 5, { scrap: 0.2 }),
  recipe("cannonModule", "機炮模組", { steel: 2, copper: 1 }, { cannonModule: 1 }, 8, { scrap: 0.3 }),
  recipe("howitzerModule", "榴彈模組", { steel: 3, copper: 1, oil: 1 }, { howitzerModule: 1 }, 10, { scrap: 0.4 }),
  recipe("lockSystem", "鎖定系統", { battery: 2, copper: 1 }, { lockSystem: 1 }, 8, { chemicalWaste: 0.2 }),
  // 普通煉鋼廠
  recipe("steel", "煉鋼", { iron: 3, stone: 1 }, { steel: 2 }, 5, { slag: 1 }),
  // 電池工廠（四種原料組合）
  recipe("batteryCopperIron", "電池（銅＋鐵）", { copper: 1, iron: 1 }, { battery: 2 }, 4, { chemicalWaste: 0.2 }),
  recipe("batteryUranium", "電池（石頭＋鈾）", { stone: 2, uranium: 1 }, { battery: 4 }, 5, { chemicalWaste: 0.4 }),
  recipe("batteryLithium", "電池（鋰＋銅）", { lithium: 1, copper: 1 }, { battery: 3 }, 4, { chemicalWaste: 0.15 }),
  recipe("batteryZincManganese", "電池（鋅＋錳）", { zinc: 1, manganese: 1 }, { battery: 2 }, 4, { chemicalWaste: 0.1 }),
  // 冷凍工廠
  recipe("coolant", "冷凍劑", { stone: 1, battery: 1 }, { coolant: 1 }, 5, { chemicalWaste: 0.25 }),
  // 合金工廠
  recipe("stainlessSteel", "不鏽鋼", { steel: 1, chromium: 1, manganese: 1 }, { stainlessSteel: 2 }, 6, { slag: 0.3 }),
  recipe("lightSteel", "輕鋼", { aluminum: 1, magnesium: 1 }, { lightSteel: 2 }, 5, { slag: 0.2 }),
  recipe("toughSteel", "韌鋼", { titanium: 1, zinc: 1 }, { toughSteel: 2 }, 6, { slag: 0.2 }),
  recipe("attackSteel", "攻擊鋼", { tungsten: 1, titanium: 1 }, { attackSteel: 2 }, 6, { slag: 0.3 }),
  recipe("armorSteel", "裝甲鋼", { chromium: 1, manganese: 1, titanium: 1 }, { armorSteel: 2 }, 7, { slag: 0.4 }),
  // 導彈、鈾彈、核武
  recipe("missile", "防空導彈", { copper: 1, oil: 1, steel: 1 }, { missile: 1 }, 6, { scrap: 0.3 }),
  recipe("uraniumShell", "鈾彈", { uranium: 1, steel: 1, oil: 1 }, { uraniumShell: 2 }, 6, { chemicalWaste: 0.2 }),
  recipe("atomBomb", "原子彈", { missile: 1, uranium: 2 }, { atomBomb: 1 }, 20, { chemicalWaste: 0.5 }),
  recipe("airMissile", "空戰導彈", { tungsten: 1, steel: 1, oil: 1, copper: 1 }, { airMissile: 1 }, 8, { scrap: 0.3 }),
  // 飛機
  recipe("jet", "噴射機", { steel: 2, oil: 2, battery: 1, copper: 1 }, { jet: 1 }, 12, { scrap: 0.5 }),
  recipe("bomber", "轟炸機", { steel: 3, oil: 3, battery: 1, copper: 2 }, { bomber: 1 }, 15, { scrap: 0.6 }),
  recipe("highAltFighter", "高空戰鬥機", { copper: 2, steel: 3, techPoints: 1, oil: 2, battery: 2 }, { highAltFighter: 1 }, 20, { scrap: 0.8 }),
  recipe("recon", "偵察機", { copper: 1, steel: 1, oil: 1, battery: 1 }, { recon: 1 }, 10, { scrap: 0.3 }),
  // 核能研究室
  recipe("research", "核能研究", { uranium: 1 }, { techPoints: 1 }, 8, { chemicalWaste: 0.2 })
].map(item => [item.id, item]));

/** 建築可接收哪些資源。回傳 null 代表什麼都收（總部、倉庫）。 */
export function acceptedResources(type) {
  const definition = BUILDING_DEFINITIONS[type];
  if (!definition) return [];
  if (type === "hq" || type === "warehouse") return null;
  const accepted = new Set();
  for (const id of definition.recipes || []) for (const resource of Object.keys(RECIPES[id].inputs)) accepted.add(resource);
  if (definition.generator) accepted.add(definition.generator.fuel);
  if (definition.extractor?.inputs) for (const resource of Object.keys(definition.extractor.inputs)) accepted.add(resource);
  for (const resource of definition.station?.ammo || []) accepted.add(resource);
  return [...accepted];
}

export function buildingAccepts(type, resource) {
  const accepted = acceptedResources(type);
  return accepted === null || accepted.includes(resource);
}


export function createInventory(initial = {}) {
  return { ...initial };
}

export function inventoryUsed(inventory) {
  return Object.values(inventory).reduce((sum, amount) => sum + amount, 0);
}

export function canFit(building, additions) {
  const incoming = Object.values(additions).reduce((sum, amount) => sum + amount, 0);
  return inventoryUsed(building.inventory) + (building.reservedIncoming || 0) + incoming <= building.capacity + 1e-9;
}

export function hasInputs(inventory, inputs) {
  return Object.entries(inputs).every(([resource, amount]) => (inventory[resource] || 0) + 1e-9 >= amount);
}

export function transferDistance(a, b) {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}
