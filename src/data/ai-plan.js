/**
 * 敵方 AI 的建造計畫（座標對應 data/map.js 的敵方基地，在地圖右側）。
 * PLAN 依序執行：前一項買得起才建下一項；EXTRA 在計畫完成後每隔 EXTRA_INTERVAL 秒循環補強。
 * type 是 data/buildings.js 的建築；at 是希望的位置（放不下會在 6 格內找空位）；
 * output 是採集建築的產出。金屬礦井的 at 要靠近礦點（3 格內）。
 */
export const PLAN = [
  { type: "commonMine", output: "wood", at: [41, 13] },
  { type: "commonMine", output: "oil", at: [41, 19] },
  { type: "thermalPlant", at: [45, 13] },
  { type: "commonMine", output: "stone", at: [45, 19] },
  { type: "metalMine", output: "iron", at: [34, 13] },
  { type: "barracks", at: [40, 15] },
  { type: "metalMine", output: "copper", at: [34, 13] },
  { type: "thermalPlant", at: [46, 14] },
  { type: "wall", at: [37, 14] },
  { type: "wall", at: [37, 15] },
  { type: "crossbow", at: [38, 14] },
  { type: "arrowFactory", at: [45, 16] },
  { type: "steelworks", at: [46, 10] },
  { type: "commonMine", output: "wood", at: [43, 11] },
  { type: "barracks", at: [41, 17] },
  { type: "ammoFactory", at: [46, 22] },
  { type: "gunTurret", at: [38, 13] },
  { type: "gunTurret", at: [38, 18] },
  { type: "wall", at: [37, 17] },
  { type: "wall", at: [37, 18] },
  { type: "batteryFactory", at: [46, 17] },
  { type: "shieldGen", at: [39, 16] },
  { type: "empGun", at: [38, 16] },
  { type: "razorWire", at: [36, 16] },
  { type: "flamethrower", at: [37, 16] },
  { type: "gunTurret", at: [38, 11] },
  { type: "crossbow", at: [38, 21] },
  { type: "samFactory", at: [46, 14] },
  { type: "aaTower", at: [39, 15] },
  { type: "jetFactory", at: [45, 20] },
  { type: "bomberFactory", at: [46, 20] },
  { type: "airfield", at: [43, 18] }
];
export const EXTRA = [
  { type: "gunTurret", at: [38, 16] }, { type: "shieldGen", at: [39, 14] }, { type: "empGun", at: [37, 15] },
  { type: "crossbow", at: [37, 13] }, { type: "flamethrower", at: [37, 19] }, { type: "aaTower", at: [41, 16] },
  { type: "razorWire", at: [35, 14] }, { type: "razorWire", at: [35, 18] }
];
export const EXTRA_INTERVAL = 48;

