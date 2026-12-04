/**
 * 地圖資料：尺寸、地形、礦點、起始建築與單位。新增或修改地圖只改這個檔案，詳見 dev.md。
 * 座標以格為單位，(0,0) 在左上角。
 */
export const MAP_WIDTH = 48;
export const MAP_HEIGHT = 32;

/** 地形資訊（檢視器與移動成本共用）。moveCost 是每格移動的相對成本。 */
export const TERRAIN_DEFINITIONS = {
  plain: { label: "平原", icon: "plain", moveCost: 1, passable: true, description: "一般地形，單位移動速度正常。可建造。" },
  rough: { label: "崎嶇地", icon: "rough", moveCost: 1.35, passable: true, description: "移動較慢，單位會傾向繞行。可建造。" },
  water: { label: "水域", icon: "water", moveCost: Infinity, passable: false, description: "不可通行，也不能建造。" }
};

/** 地形由座標決定（純函式）；回傳 "plain" | "rough"（移動成本較高）| "water"（不可通行）。 */
export function terrainAt(x, y) {
  const value = (x * 17 + y * 31 + x * y * 7) % 23;
  if (value === 0 || value === 1 || value === 2) return "rough";
  if (value === 9) return "water";
  return "plain";
}

/** 礦點種類：儲量、顏色與地圖上的縮寫。 */
export const RESOURCE_NODE_DEFINITIONS = {
  commonMetal: { label: "普通金屬礦", amount: 2400, color: "#9caab4", short: "M" },
  rareMetal: { label: "稀有金屬礦", amount: 1200, color: "#d6a24f", short: "R" }
};

/** 地圖上的礦點。type 必須是上面 RESOURCE_NODE_DEFINITIONS 的鍵。 */
export const MAP_NODES = [
  { id: "node-common-1", type: "commonMetal", x: 21, y: 5 },
  { id: "node-common-2", type: "commonMetal", x: 34, y: 13 },
  { id: "node-rare-1", type: "rareMetal", x: 34, y: 6 },
  { id: "node-rare-2", type: "rareMetal", x: 16, y: 26 }
];

const START_STOCK = { wood: 300, stone: 250, iron: 70, copper: 20, oil: 20 };

/** 起始建築。總部的 id 必須是 hq-player 與 hq-enemy（owner: player / enemy / neutral）。 */
export const MAP_STRUCTURES = [
  { id: "hq-player", type: "hq", owner: "player", x: 4, y: 16, inventory: START_STOCK },
  { id: "hq-enemy", type: "hq", owner: "enemy", x: 43, y: 16, inventory: START_STOCK, label: "敵方總指揮部" },
  { id: "outpost-1", type: "outpost", owner: "neutral", x: 24, y: 7, label: "北部據點" },
  { id: "outpost-2", type: "outpost", owner: "neutral", x: 24, y: 25, label: "南部據點" }
];

/** 我方起始單位。 */
export const MAP_UNITS = [
  { id: "u-1", name: "偵察小隊", x: 6, y: 15 },
  { id: "u-2", name: "防衛小隊", x: 6, y: 17 },
  { id: "u-3", name: "機動小隊", x: 8, y: 16 }
];
