/**
 * 地圖資料：尺寸、地形、礦點、起始建築與單位。新增或修改地圖只改這個檔案，詳見 dev.md。
 * 座標以格為單位，(0,0) 在左上角；地圖無邊界，礦點由種子在各區塊內生成（見 world.js）。
 */
/** 預設世界種子；同一種子產生的地形與礦點完全相同。 */
export const DEFAULT_SEED = 0x48414e45;
/** 地圖以 CHUNK_SIZE × CHUNK_SIZE 的區塊延伸，無邊界。 */
export const CHUNK_SIZE = 32;

/** 地形資訊（檢視器與移動成本共用）。moveCost 是每格移動的相對成本。 */
export const TERRAIN_DEFINITIONS = {
  plain: { label: "平原", icon: "plain", moveCost: 1, passable: true, description: "一般地形，單位移動速度正常。可建造。" },
  rough: { label: "崎嶇地", icon: "rough", moveCost: 1.35, passable: true, description: "移動較慢，單位會傾向繞行。可建造。" },
  water: { label: "水域", icon: "water", moveCost: Infinity, passable: false, description: "不可通行，也不能建造。" }
};

/** 座標與種子的雜湊（純函式，32 位元無號整數）。 */
export function hash2(x, y, seed = DEFAULT_SEED) {
  let h = Math.imul(x | 0, 0x45d9f3b) ^ Math.imul(y | 0, 0x119de1f3) ^ seed;
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  return (h ^ (h >>> 16)) >>> 0;
}

/** 起始區域（原 48 × 32 戰場）保留手工調校過的固定地形，讓開局平衡與路線可預期；區域外全部程序生成。 */
export const START_ZONE = { minX: 0, maxX: 47, minY: 0, maxY: 31 };

/** 地形由座標與種子決定（純函式）；回傳 "plain" | "rough"（移動成本較高）| "water"（不可通行）。 */
export function terrainAt(x, y, seed = DEFAULT_SEED) {
  if (x >= START_ZONE.minX && x <= START_ZONE.maxX && y >= START_ZONE.minY && y <= START_ZONE.maxY) {
    const fixed = (x * 17 + y * 31 + x * y * 7) % 23;
    if (fixed === 0 || fixed === 1 || fixed === 2) return "rough";
    if (fixed === 9) return "water";
    return "plain";
  }
  const value = hash2(x, y, seed) % 100;
  if (value < 14) return "rough";
  if (value < 23) return "water";
  return "plain";
}

/** 起始區域的保證礦點（生成區塊時優先放入，之後的隨機礦點避開這些位置）。type 必須是下面 RESOURCE_NODE_DEFINITIONS 的鍵。 */
export const MAP_NODES = [
  { id: "node-common-1", type: "commonMetal", x: 21, y: 5 },
  { id: "node-common-2", type: "commonMetal", x: 34, y: 13 },
  { id: "node-rare-1", type: "rareMetal", x: 34, y: 6 },
  { id: "node-rare-2", type: "rareMetal", x: 16, y: 26 }
];

/** 礦點種類：儲量、顏色與地圖上的縮寫。 */
export const RESOURCE_NODE_DEFINITIONS = {
  commonMetal: { label: "普通金屬礦", amount: 2400, color: "#9caab4", short: "M" },
  rareMetal: { label: "稀有金屬礦", amount: 1200, color: "#d6a24f", short: "R" }
};

const START_STOCK = { wood: 300, stone: 250, iron: 70, copper: 20, oil: 20 };

/** 起始建築。總部的 id 必須是 hq-player 與 hq-enemy（owner: player / enemy / neutral）。 */
export const MAP_STRUCTURES = [
  { id: "hq-player", type: "hq", owner: "player", x: 4, y: 16, inventory: START_STOCK },
  { id: "hq-enemy", type: "hq", owner: "enemy", x: 43, y: 16, inventory: START_STOCK, label: "敵方總指揮部" },
  { id: "outpost-1", type: "outpost", owner: "neutral", x: 24, y: 7, label: "北部據點" },
  { id: "outpost-2", type: "outpost", owner: "neutral", x: 24, y: 25, label: "南部據點" }
];

/** 多敵營模式額外據點：提供北、南兩翼完整敵方指揮體系與長線戰場。 */
export const MULTI_ENEMY_BASES = [
  { id: "hq-enemy-north", type: "hq", owner: "enemy", x: 41, y: 5, inventory: START_STOCK, label: "北部敵軍要塞" },
  { id: "hq-enemy-south", type: "hq", owner: "enemy", x: 41, y: 27, inventory: START_STOCK, label: "南部敵軍前哨" }
];

/** 我方起始單位。 */
export const MAP_UNITS = [
  { id: "u-1", name: "偵察小隊", x: 6, y: 15 },
  { id: "u-2", name: "防衛小隊", x: 6, y: 17 },
  { id: "u-3", name: "機動小隊", x: 8, y: 16 }
];
