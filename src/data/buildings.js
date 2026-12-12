/**
 * 建築資料表。新增建築只需要在 RAW_DEFINITIONS 加一筆：世界模擬、建造選單、檢視器、
 * 戰鬥與圖示都從這裡讀取。詳見 dev.md。
 * 所有成本、用電、容量、耐久與武器數值皆為原型暫定值。
 */

export const BUILDING_CATEGORIES = [
  { id: "extraction", label: "採集" },
  { id: "energy", label: "能源" },
  { id: "industry", label: "工業" },
  { id: "munitions", label: "軍火" },
  { id: "aviation", label: "航空" },
  { id: "military", label: "軍事" },
  { id: "defense", label: "攻擊站" },
  { id: "storage", label: "儲存" }
];

const MINE_BASE = { size: 1, capacity: 600 };

// 工廠：工廠耗材由配方決定，這裡只定義成本、用電與外觀。
const factory = (label, glyph, color, cost, recipes, options = {}) => ({
  label, glyph, color, cost, recipes, size: 1, capacity: options.capacity ?? 1200,
  productionCapacity: 1, power: options.power ?? 4, category: options.category ?? "industry",
  look: options.look ?? "factory", note: options.note
});

// 單位工廠：生產 data/units.js 裡的軍事單位，成本從總部庫存扣除，生產期間耗電。
const unitFactory = (label, glyph, color, cost, units, options = {}) => ({
  label, glyph, color, cost, units, size: 1, capacity: 200, power: options.power ?? 5, category: "military",
  look: options.look ?? "barracks", note: options.note
});

// 攻擊站：ammo 是可補給的資源；weapons 定義地面戰鬥（彈藥依序嘗試，有庫存的第一個優先）。
// 沒有 weapons 的攻擊站（防空塔、機場）只顯示彈藥就緒狀態，等空戰系統實作。
const station = (label, glyph, color, cost, ammo, options = {}) => ({
  label, glyph, color, cost, size: 1, capacity: options.capacity ?? 300, category: "defense",
  look: options.look ?? "turret", station: { ammo, range: options.range ?? 5, optionalAmmo: options.optionalAmmo ?? false, aircraft: options.aircraft ?? false },
  weapons: options.weapons, contact: options.contact, hp: options.hp, armor: options.armor,
  note: options.note
});

const RAW_DEFINITIONS = {
  // 中立據點：地圖預置、可佔領，不可建造。
  outpost: { label: "據點", glyph: "據", cost: {}, capacity: 1000, color: "#a39f92", size: 1, look: "outpost", category: "storage", hidden: true },
  hq: { label: "總部", glyph: "部", cost: {}, capacity: 3000, color: "#e8a23c", size: 1, look: "hq", category: "storage", hidden: true, hp: 600, armor: 3 },
  warehouse: { label: "倉庫", glyph: "倉", cost: { wood: 65, stone: 55 }, capacity: 3000, color: "#b8c6d0", size: 1, look: "warehouse", category: "storage", hp: 240 },

  // 採集
  commonMine: {
    ...MINE_BASE, label: "普通礦井", glyph: "礦", color: "#7aa979", cost: { wood: 35, stone: 15 }, capacity: 500, look: "surface", category: "extraction",
    extractor: { kind: "surface", outputs: { wood: 1, stone: 1, oil: 1 } },
    note: "可直接建在空白地塊；選擇開採木頭、石頭或石油。"
  },
  metalMine: {
    ...MINE_BASE, label: "普通金屬礦井", glyph: "金", color: "#c58c69", cost: { wood: 40, stone: 30 }, power: 2, look: "mine", category: "extraction",
    extractor: { kind: "deposit", deposit: "commonMetal", outputs: { iron: 1, copper: 1, coal: 1, tungsten: 0.5, uranium: 0.4 } },
    note: "須在普通金屬礦 3 格內；選擇開採鐵、銅、煤炭、鈾或鎢。"
  },
  refinery: {
    ...MINE_BASE, label: "煉礦場", glyph: "煉", color: "#c8a0d0", cost: { wood: 60, stone: 60, iron: 20 }, power: 3, look: "refinery", category: "extraction",
    extractor: { kind: "deposit", deposit: "rareMetal", inputs: { stone: 1 }, outputs: { lithium: 0.5, aluminum: 1, titanium: 0.5, chromium: 0.6, manganese: 0.8, magnesium: 0.8, zinc: 0.8, tungsten: 0.4 } },
    note: "須在稀有金屬礦 3 格內；每產出 1 單位消耗 1 石頭，可選鋰、鋁、鈦、鉻、錳、鎂、鋅或鎢。"
  },

  // 能源（單一全域電網）
  thermalPlant: {
    label: "火力發電廠", glyph: "火", color: "#d9884a", cost: { wood: 60, stone: 50 }, capacity: 400, size: 1, look: "plant", category: "energy",
    generator: { output: 12, fuel: "oil", rate: 0.4 }, note: "燃燒自身庫存的石油發電；需先把石油調撥進來。"
  },
  nuclearPlant: {
    label: "核電站", glyph: "核", color: "#9fd86f", cost: { stone: 150, iron: 60, copper: 40, steel: 80 }, capacity: 400, size: 1, look: "nuclear", category: "energy",
    generator: { output: 48, fuel: "uranium", rate: 0.05 }, note: "燃燒自身庫存的鈾發電，輸出是火力發電廠的 4 倍。"
  },

  // 工業
  steelworks: factory("普通煉鋼廠", "鋼", "#86b9d4", { wood: 90, stone: 90 }, ["steel", "steelCoal"]),
  batteryFactory: factory("電池工廠", "池", "#84c9d9", { wood: 80, stone: 70, iron: 30, copper: 20 }, ["batteryCopperIron", "batteryUranium", "batteryLithium", "batteryZincManganese"]),
  coolantFactory: factory("冷凍工廠", "冷", "#82d7e8", { wood: 70, stone: 70, iron: 20, steel: 10 }, ["coolant"]),
  alloyFactory: factory("合金工廠", "合", "#b9c6d2", { wood: 60, stone: 80, iron: 40, steel: 40 }, ["stainlessSteel", "aviationSteel", "lightSteel", "toughSteel", "attackSteel", "armorSteel"], { power: 6 }),
  oilRefinery: factory("煉油廠", "油", "#d3ad59", { wood: 80, stone: 90, iron: 30, steel: 20 }, ["gasoline", "plastic"], { power: 5 }),
  chemicalPlant: factory("化工廠", "化", "#c8a890", { wood: 70, stone: 90, iron: 30, steel: 30 }, ["propellantGasoline", "propellantOil", "fuelGasoline", "fuelOil", "explosive", "nuclearFuel"], { power: 6 }),
  electronicsFactory: factory("電子工廠", "電", "#80c8a8", { stone: 80, iron: 30, copper: 40, steel: 30 }, ["semiconductorCopper", "semiconductorIron", "radar"], { power: 6 }),
  researchLab: factory("核能研究室", "研", "#8fe3a0", { stone: 100, iron: 40, copper: 40, steel: 60 }, ["research"], { power: 6, look: "lab", capacity: 800 }),

  // 軍火
  arrowFactory: factory("製箭工廠", "箭", "#d3b57c", { wood: 70, stone: 50, iron: 15 }, ["arrow", "armorPiercingArrow", "steelArrow"], { category: "munitions" }),
  ammoFactory: factory("彈藥工廠", "彈", "#e3c17b", { wood: 70, stone: 60, iron: 25, copper: 10 }, ["bullet", "steelBullet"], { category: "munitions" }),
  shellFactory: factory("榴彈工廠", "榴", "#d8a060", { stone: 70, iron: 30, copper: 20, steel: 30 }, ["shell", "airBomb", "decoy"], { category: "munitions", power: 5 }),
  ordnanceFactory: factory("軍械工廠", "械", "#b0a8c8", { stone: 80, iron: 30, copper: 40, steel: 40 },
    ["opticalGuide", "radioGuide", "thermalGuide", "delayFuse", "commsModule", "highExplosive", "armorPiercingModule", "fragmentation", "thermobaric", "empModule"], { category: "munitions", power: 6, capacity: 1500 }),
  samFactory: factory("防空導彈工廠", "導", "#e0836a", { stone: 60, iron: 30, copper: 30, steel: 40 }, ["missile"], { category: "munitions", power: 6 }),
  uraniumShellFactory: factory("鈾彈工廠", "鈾", "#b8e08a", { stone: 80, copper: 20, steel: 50 }, ["uraniumShell"], { category: "munitions", power: 6 }),
  airMissileFactory: factory("空戰導彈工廠", "空", "#e0a06a", { stone: 80, copper: 30, steel: 50 }, ["airMissile"], { category: "munitions", power: 6 }),
  nuclearWeaponFactory: factory("核武工廠", "武", "#f0d060", { stone: 120, copper: 50, steel: 100, uranium: 5 }, ["atomBomb"], { category: "munitions", power: 10, look: "silo" }),

  // 航空
  jetFactory: factory("普通噴射戰鬥機工廠", "噴", "#a8c8e8", { stone: 80, copper: 40, steel: 80, battery: 10 }, ["jet"], { category: "aviation", power: 8, look: "hangar" }),
  bomberFactory: factory("轟炸機工廠", "炸", "#8fb0d0", { stone: 80, copper: 40, steel: 80, battery: 10 }, ["bomber"], { category: "aviation", power: 8, look: "hangar" }),
  reconFactory: factory("偵察機工廠", "偵", "#a0d8d0", { stone: 70, copper: 30, steel: 60, battery: 10 }, ["recon"], { category: "aviation", power: 6, look: "hangar" }),
  hiTechFactory: factory("高科技戰機工廠", "高", "#c0d8f0", { stone: 120, copper: 60, steel: 120, battery: 20, techPoints: 20 }, ["highAltFighter"], { category: "aviation", power: 10, look: "hangar" }),

  // 軍事（單位工廠）
  barracks: unitFactory("兵工廠", "兵", "#c9a96a", { wood: 80, stone: 60, iron: 40 }, ["assault", "sniper"], {
    note: "生產突擊兵與狙擊手。"
  }),
  tankFactory: unitFactory("戰車工廠", "車", "#9fb08a", { stone: 100, iron: 80, copper: 30, steel: 60 }, ["lightTank", "heavyTank", "artillery"], {
    power: 8, look: "garage", note: "生產輕型、重型戰車與大砲；需要模組工廠的引擎、裝甲與武器模組。"
  }),
  moduleFactory: factory("模組工廠", "模", "#b9a27a", { stone: 90, iron: 50, copper: 30, steel: 40 },
    ["engine", "heavyPlate", "lightArmor", "cannonModule", "howitzerModule", "lockSystem"], { category: "military", power: 6, capacity: 1500 }),

  // 攻擊站
  flamethrower: station("火焰噴射器", "焰", "#e07a3a", { wood: 40, stone: 20, iron: 10 }, ["wood", "oil"], {
    range: 3, look: "flame", note: "消耗木頭與石油。",
    weapons: { cooldown: 0.5, splash: 1, ammo: [{ resource: "oil", damage: 9, cost: 0.25 }, { resource: "wood", damage: 5, cost: 0.25 }] }
  }),
  batteryLauncher: station("電池發射器", "電", "#84c9d9", { stone: 20, iron: 30, copper: 20 }, ["battery"], {
    range: 6, look: "bolt", note: "消耗電池。",
    weapons: { cooldown: 1.5, ammo: [{ resource: "battery", damage: 16, cost: 1 }] }
  }),
  razorWire: station("鐵刺城牆", "網", "#b0b8b0", { wood: 15, iron: 10 }, ["coolant"], {
    range: 1, optionalAmmo: true, look: "wire", capacity: 100, hp: 90, note: "冷凍劑非必需；補給後可附加冷凍效果。",
    // 接觸型：不射擊，鄰格的敵方單位每隔 interval 秒受傷並減速；有冷凍劑時額外定身。
    contact: { damage: 3, interval: 0.5, slow: 1.5, freeze: 1, coolantCost: 0.05 }
  }),
  empGun: station("EMP機", "磁", "#c0a0e8", { copper: 30, steel: 20, battery: 10 }, ["copper", "battery"], {
    range: 7, look: "emp", note: "消耗銅與電池。",
    weapons: { cooldown: 2, unitsOnly: true, ammo: [{ resource: "battery", damage: 6, cost: 1, stun: 3 }, { resource: "copper", damage: 3, cost: 1, stun: 1.5 }] }
  }),
  gunTurret: station("槍砲", "砲", "#a8a090", { stone: 20, iron: 30, steel: 15 }, ["bullet", "steelBullet"], {
    range: 6, look: "turret", note: "消耗各類子彈。",
    weapons: { cooldown: 0.35, ammo: [{ resource: "steelBullet", damage: 12, cost: 1, pierce: 2 }, { resource: "bullet", damage: 7, cost: 1 }] }
  }),
  crossbow: station("弩", "弩", "#c8a870", { wood: 40, stone: 10, iron: 10 }, ["arrow", "armorPiercingArrow", "steelArrow"], {
    range: 5, look: "crossbow", note: "消耗各類箭。",
    weapons: { cooldown: 1.2, ammo: [
      { resource: "steelArrow", damage: 16, cost: 1, pierce: 1 }, { resource: "armorPiercingArrow", damage: 14, cost: 1, pierce: 3 }, { resource: "arrow", damage: 9, cost: 1 }
    ] }
  }),
  aaTower: station("防空塔", "防", "#e0836a", { stone: 40, copper: 20, steel: 30 }, ["missile"], { range: 9, look: "aa", note: "消耗防空導彈。" }),
  airfield: station("機場", "機", "#a8c8e8", { stone: 100, iron: 40, copper: 20, steel: 60 }, ["jet", "bomber", "highAltFighter", "recon"], { range: 12, look: "airfield", aircraft: true, capacity: 200, note: "停放各類飛機。" })
};

// 每棟建築的耐久（hp）與護甲（armor）預設值；個別建築可在定義內覆寫。
const DEFAULT_STATS = { hp: 160, armor: 1 };
export const BUILDING_DEFINITIONS = Object.fromEntries(Object.entries(RAW_DEFINITIONS).map(([type, definition]) => [
  type,
  { ...DEFAULT_STATS, ...Object.fromEntries(Object.entries(definition).filter(([, value]) => value !== undefined)) }
]));

/** 建造選單的顯示順序（隱藏的建築不列出）。 */
export const BUILDING_ORDER = Object.keys(BUILDING_DEFINITIONS).filter(type => !BUILDING_DEFINITIONS[type].hidden);
