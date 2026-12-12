/**
 * 軍事單位資料表。新增單位只需要在 UNIT_TYPES 加一筆，並把它的 id 放進某個單位工廠
 * （data/buildings.js 的 unitFactory 的 units 清單）。模擬、戰鬥、繪製、檢視器與敵方 AI 都從這裡讀取。
 * 成本從總部庫存扣除；所有數值皆為原型暫定值。
 *
 *   shape  地圖上的標記形狀：circle／diamond／square／triangle／hex
 *   speed  移動速度倍率（1 = 每 MOVE_INTERVAL 秒走一格）
 *   supply 佔用的兵力額度（UNIT_CAP 以額度計算）
 *   ammoType／maxAmmo 每次開火消耗 1 發該彈藥；沒有 ammoType 的單位不受彈藥限制。
 *                    彈藥靠近己方庫存有該彈藥的建築（3 格內，如總部、倉庫）時自動補滿。
 */
/** 載具的模組欄位：armor 裝甲、weapon 武器（必選）、sight 導引／鎖定、munition 攻擊模組。 */
const TANK_SLOTS = {
  armor: ["lightArmor", "heavyPlate"],
  weapon: ["cannonModule", "howitzerModule"],
  sight: ["opticalGuide", "radioGuide", "thermalGuide", "lockSystem"],
  munition: ["armorPiercingModule", "thermobaric"]
};
export const SLOT_ORDER = ["armor", "weapon", "sight", "munition"];
export const SLOT_LABELS = { armor: "裝甲", weapon: "武器", sight: "導引", munition: "攻擊" };

/**
 * 模組對單位數值的修正：*Add 加算、*Mul 乘算，pierce 為穿甲（無視護甲點數）。
 * 預設配置（defaultLoadout）加上底盤數值，等於 README 單位表的數字。
 */
export const MODULE_EFFECTS = {
  cannonModule: {},
  howitzerModule: { damageMul: 1.7, rangeAdd: 3, cdMul: 1.5 },
  lightArmor: { armorAdd: 2 },
  heavyPlate: { armorAdd: 4, hpAdd: 150, speedMul: 0.85 },
  opticalGuide: { rangeAdd: 1 },
  radioGuide: { rangeAdd: 2 },
  thermalGuide: { damageMul: 1.15 },
  lockSystem: { cdMul: 0.9 },
  armorPiercingModule: { pierce: 3 },
  thermobaric: { damageMul: 1.25, cdMul: 1.1 }
};

export const UNIT_TYPES = {
  infantry: {
    label: "步兵小隊", enemyLabel: "敵方步兵", glyph: "步", shape: "circle", role: "地面",
    hp: 100, damage: 6, range: 3, cooldown: 0.8, armor: 0, speed: 1, supply: 1,
    cost: { wood: 30, iron: 20 }, seconds: 12, note: "總部訓練的基本單位。"
  },
  assault: {
    label: "突擊兵", enemyLabel: "敵方突擊兵", glyph: "突", shape: "diamond", role: "地面",
    hp: 130, damage: 9, range: 3.5, cooldown: 0.7, armor: 1, speed: 1.1, supply: 1,
    cost: { wood: 20, iron: 35 }, seconds: 14, note: "射速快、略有護甲，前線主力。"
  },
  sniper: {
    label: "狙擊手", enemyLabel: "敵方狙擊手", glyph: "狙", shape: "triangle", role: "地面",
    hp: 60, damage: 22, range: 8, cooldown: 2.2, armor: 0, speed: 0.9, supply: 1,
    cost: { wood: 20, iron: 25, copper: 20 }, seconds: 18, note: "超長射程，但血量低、需要掩護。"
  },
  lightTank: {
    label: "輕型戰車", enemyLabel: "敵方輕型戰車", glyph: "戰", shape: "square", role: "裝甲",
    hp: 320, damage: 14, range: 5, cooldown: 1.1, armor: 1, speed: 1.3, supply: 2,
    ammoType: "shell", maxAmmo: 12, cost: { iron: 20, steel: 10, engine: 1 },
    slots: TANK_SLOTS, defaultLoadout: { armor: "lightArmor", weapon: "cannonModule" }, seconds: 24, note: "機動的裝甲單位，佔 2 個兵力額度。"
  },
  heavyTank: {
    label: "重型戰車", enemyLabel: "敵方重型戰車", glyph: "重", shape: "hex", role: "裝甲",
    hp: 500, damage: 28, range: 6, cooldown: 2, armor: 1, speed: 0.82, supply: 4,
    ammoType: "shell", maxAmmo: 8, cost: { iron: 40, steel: 20, engine: 1 },
    slots: TANK_SLOTS, defaultLoadout: { armor: "heavyPlate", weapon: "cannonModule", sight: "lockSystem" }, seconds: 40, note: "厚重護甲與大口徑主砲，佔 4 個兵力額度。"
  },
  artillery: {
    label: "大砲", enemyLabel: "敵方大砲", glyph: "砲", shape: "circle", role: "火砲",
    hp: 90, damage: 20, range: 7, cooldown: 2.6, armor: 1, speed: 0.6, supply: 3,
    ammoType: "shell", maxAmmo: 6, cost: { iron: 30, steel: 30, engine: 1 },
    slots: { ...TANK_SLOTS, armor: [] }, defaultLoadout: { weapon: "howitzerModule", sight: "lockSystem" }, seconds: 30, note: "超遠射程的榴彈砲，血量低、移動慢，佔 3 個兵力額度。"
  }
};

export const DEFAULT_UNIT = "infantry";

export const unitType = kind => UNIT_TYPES[kind] ?? UNIT_TYPES[DEFAULT_UNIT];

/** 顯示用名稱：敵方使用 enemyLabel。 */
export const unitLabel = (kind, owner) => (owner === "enemy" ? unitType(kind).enemyLabel : unitType(kind).label);

/** 檢查並補齊配置：未指定欄位使用預設；回傳 { ok, loadout, reason }。 */
export function normalizeLoadout(kind, requested) {
  const type = unitType(kind);
  if (!type.slots) return { ok: true, loadout: {} };
  const loadout = {};
  for (const slot of SLOT_ORDER) {
    const choice = requested && slot in requested ? requested[slot] : type.defaultLoadout?.[slot];
    if (!choice) { if (slot === "weapon") return { ok: false, reason: "必須選擇武器模組。" }; continue; }
    if (!type.slots[slot]?.includes(choice)) return { ok: false, reason: `${type.label}不能裝這個${SLOT_LABELS[slot]}模組。` };
    loadout[slot] = choice;
  }
  return { ok: true, loadout };
}

/** 含模組的總成本（底盤成本＋各模組各 1 個）。 */
export function unitCost(kind, loadout) {
  const cost = { ...unitType(kind).cost };
  for (const module of Object.values(loadout ?? normalizeLoadout(kind).loadout)) cost[module] = (cost[module] ?? 0) + 1;
  return cost;
}

/** 套用模組後的單位數值。 */
export function unitStats(kind, loadout) {
  const base = unitType(kind);
  const result = { hp: base.hp, damage: base.damage, range: base.range, cooldown: base.cooldown, armor: base.armor, speed: base.speed, pierce: 0 };
  const modules = Object.values(loadout ?? normalizeLoadout(kind).loadout ?? {});
  let damageMul = 1, cdMul = 1, speedMul = 1;
  for (const module of modules) {
    const effect = MODULE_EFFECTS[module] ?? {};
    result.hp += effect.hpAdd ?? 0; result.armor += effect.armorAdd ?? 0; result.range += effect.rangeAdd ?? 0;
    result.pierce += effect.pierce ?? 0;
    damageMul *= effect.damageMul ?? 1; cdMul *= effect.cdMul ?? 1; speedMul *= effect.speedMul ?? 1;
  }
  result.damage = Math.round(result.damage * damageMul);
  result.cooldown = Math.round(result.cooldown * cdMul * 100) / 100;
  result.speed = Math.round(result.speed * speedMul * 100) / 100;
  return result;
}
