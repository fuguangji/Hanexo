/**
 * 地圖資料：尺寸、地形、礦點、起始建築與單位。新增或修改地圖只改這個檔案，詳見 dev.md。
 * 座標以格為單位，(0,0) 在左上角；地圖無邊界，礦點由種子在各區塊內生成（見 world.js）。
 */
/** 預設世界種子；同一種子產生的地形與礦點完全相同。 */
export const DEFAULT_SEED = 0x48414e45;

/** 將使用者輸入的數字、十六進位或任意字串轉為合法 32 位元無號種子。 */
export function parseSeed(raw) {
  if (raw === null || raw === undefined) return DEFAULT_SEED;
  if (typeof raw === "number") return Number.isFinite(raw) ? ((raw >>> 0) || DEFAULT_SEED) : DEFAULT_SEED;
  const text = String(raw).trim();
  if (!text) return DEFAULT_SEED;
  if (/^0x[0-9a-f]+$/i.test(text) || /^-?\d+$/.test(text)) {
    return (Number(text) >>> 0) || DEFAULT_SEED;
  }
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) || DEFAULT_SEED;
}

/** 將種子格式化為 8 碼十六進位字串（如 0x48414E45）。 */
export const formatSeed = seed => `0x${((seed >>> 0) || DEFAULT_SEED).toString(16).toUpperCase().padStart(8, "0")}`;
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

const SMOOTH_GUARD_POINTS = [
  [4, 16], [10, 15], [43, 16], [56, 4], [56, 28], [58, 28], [52, 4],
  [24, 7], [24, 25], [20, 5], [21, 5], [33, 6], [34, 6], [34, 13], [16, 26],
  [11, 21], [15, 7], [22, 12], [26, 20], [25, 28], [34, 24]
];

function smoothNoise(x, y, scale, seed) {
  const gx = Math.floor(x / scale);
  const gy = Math.floor(y / scale);
  const fx = (x - gx * scale) / scale;
  const fy = (y - gy * scale) / scale;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const v00 = (hash2(gx, gy, seed) & 0xffff) / 65535;
  const v10 = (hash2(gx + 1, gy, seed) & 0xffff) / 65535;
  const v01 = (hash2(gx, gy + 1, seed) & 0xffff) / 65535;
  const v11 = (hash2(gx + 1, gy + 1, seed) & 0xffff) / 65535;
  const top = v00 + (v10 - v00) * ux;
  const bot = v01 + (v11 - v01) * ux;
  return top + (bot - top) * uy;
}

/** 地形由座標與種子決定（純函式）；以雙尺度平滑雜訊產生湖泊、河道、岩脊與平原。 */
export function terrainAt(x, y, seed = DEFAULT_SEED) {
  if (x >= START_ZONE.minX && x <= START_ZONE.maxX && y >= START_ZONE.minY && y <= START_ZONE.maxY) {
    for (const [px, py] of SMOOTH_GUARD_POINTS) {
      if (Math.abs(x - px) <= 3 && Math.abs(y - py) <= 3) return "plain";
    }
  }
  const elevation = smoothNoise(x, y, 7, seed) * 0.65 + smoothNoise(x, y, 3, seed ^ 0x517cc1b7) * 0.35;
  const riverBand = Math.abs(smoothNoise(x, y, 9, seed ^ 0x94d049bb) - 0.5);
  if (elevation < 0.25 || (riverBand < 0.042 && elevation < 0.56)) return "water";
  if (elevation > 0.64) return "rough";
  return "plain";
}

/** 起始區域的保證礦點（生成區塊時優先放入，之後的隨機礦點避開這些位置）。type 必須是下面 RESOURCE_NODE_DEFINITIONS 的鍵。 */
export const MAP_NODES = [
  { id: "node-common-1", type: "commonMetal", x: 21, y: 5 },
  { id: "node-common-2", type: "commonMetal", x: 34, y: 13 },
  { id: "node-common-3", type: "commonMetal", x: 11, y: 21 },
  { id: "node-common-4", type: "commonMetal", x: 15, y: 7 },
  { id: "node-common-5", type: "commonMetal", x: 22, y: 12 },
  { id: "node-common-6", type: "commonMetal", x: 25, y: 28 },
  { id: "node-rare-1", type: "rareMetal", x: 34, y: 6 },
  { id: "node-rare-2", type: "rareMetal", x: 16, y: 26 },
  { id: "node-rare-3", type: "rareMetal", x: 26, y: 20 },
  { id: "node-rare-4", type: "rareMetal", x: 34, y: 24 }
];

/** 礦點種類：儲量、顏色與地圖上的縮寫。 */
export const RESOURCE_NODE_DEFINITIONS = {
  commonMetal: { label: "普通金屬礦", amount: 3200, color: "#9caab4", short: "M" },
  rareMetal: { label: "稀有金屬礦", amount: 2000, color: "#d6a24f", short: "R" }
};

const START_STOCK = { wood: 300, stone: 250, iron: 70, copper: 20, oil: 20 };

/** 起始建築。總部的 id 必須是 hq-player 與 hq-enemy（owner: player / enemy / neutral）。 */
export const MAP_STRUCTURES = [
  { id: "hq-player", type: "hq", owner: "player", x: 4, y: 16, inventory: START_STOCK },
  { id: "hq-enemy", type: "hq", owner: "enemy", x: 43, y: 16, inventory: START_STOCK, label: "敵方總指揮部" },
  { id: "outpost-1", type: "outpost", owner: "neutral", x: 24, y: 7, label: "北部據點" },
  { id: "outpost-2", type: "outpost", owner: "neutral", x: 24, y: 25, label: "南部據點" }
];

/** 多敵營模式額外據點：拉長至遠距北、南兩翼要塞聯防戰場。 */
export const MULTI_ENEMY_BASES = [
  { id: "hq-enemy-north", type: "hq", owner: "enemy", x: 56, y: 4, inventory: START_STOCK, label: "北部敵軍要塞" },
  { id: "hq-enemy-south", type: "hq", owner: "enemy", x: 56, y: 28, inventory: START_STOCK, label: "南部敵軍前哨" }
];

/** 無盡模式場上同時存在的敵營上限。 */
export const ENDLESS_MAX_GROUPS = 4;

/** 三方混戰模式（玩家 vs 赤焰軍團 vs 紫曜軍團，拉大三方戰略縱深）。 */
export const THREE_WAY_STRUCTURES = [
  { id: "hq-player", type: "hq", owner: "player", x: 4, y: 16, inventory: START_STOCK },
  { id: "hq-enemy", type: "hq", owner: "enemy", x: 58, y: 28, inventory: START_STOCK, label: "赤焰軍團總部" },
  { id: "hq-rival", type: "hq", owner: "rival", x: 52, y: 4, inventory: START_STOCK, label: "紫曜軍團總部" },
  { id: "outpost-1", type: "outpost", owner: "neutral", x: 24, y: 7, label: "北部據點" },
  { id: "outpost-2", type: "outpost", owner: "neutral", x: 24, y: 25, label: "南部據點" }
];

/** 我方起始單位。 */
export const MAP_UNITS = [
  { id: "u-1", name: "偵察小隊", x: 6, y: 15 },
  { id: "u-2", name: "防衛小隊", x: 6, y: 17 },
  { id: "u-3", name: "機動小隊", x: 8, y: 16 }
];
