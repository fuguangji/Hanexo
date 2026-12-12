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
    hp: 320, damage: 14, range: 5, cooldown: 1.1, armor: 3, speed: 1.3, supply: 2,
    ammoType: "shell", maxAmmo: 12, cost: { iron: 20, steel: 10, engine: 1, lightArmor: 1, cannonModule: 1 }, seconds: 24, note: "機動的裝甲單位，佔 2 個兵力額度。"
  },
  heavyTank: {
    label: "重型戰車", enemyLabel: "敵方重型戰車", glyph: "重", shape: "hex", role: "裝甲",
    hp: 650, damage: 28, range: 6, cooldown: 1.8, armor: 5, speed: 0.7, supply: 4,
    ammoType: "shell", maxAmmo: 8, cost: { iron: 40, steel: 20, engine: 1, heavyPlate: 1, cannonModule: 1, lockSystem: 1 }, seconds: 40, note: "厚重護甲與大口徑主砲，佔 4 個兵力額度。"
  },
  artillery: {
    label: "大砲", enemyLabel: "敵方大砲", glyph: "砲", shape: "circle", role: "火砲",
    hp: 90, damage: 34, range: 10, cooldown: 3.5, armor: 1, speed: 0.6, supply: 3,
    ammoType: "shell", maxAmmo: 6, cost: { iron: 30, steel: 30, engine: 1, howitzerModule: 1, lockSystem: 1 }, seconds: 30, note: "超遠射程的榴彈砲，血量低、移動慢，佔 3 個兵力額度。"
  }
};

export const DEFAULT_UNIT = "infantry";

export const unitType = kind => UNIT_TYPES[kind] ?? UNIT_TYPES[DEFAULT_UNIT];

/** 顯示用名稱：敵方使用 enemyLabel。 */
export const unitLabel = (kind, owner) => (owner === "enemy" ? unitType(kind).enemyLabel : unitType(kind).label);
