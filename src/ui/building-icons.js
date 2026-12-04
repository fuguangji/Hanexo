import { drawStructure } from "../render/sprites.js";
import { BUILDING_DEFINITIONS } from "../data/buildings.js";

/** 用遊戲內的繪圖函式產生建築圖示（每種只畫一次並快取成 data URL）。 */
const cache = new Map();
const SIZE = 44;

export function buildingIconUrl(type, color = null) {
  const key = `${type}|${color || ""}`;
  if (cache.has(key)) return cache.get(key);
  const canvas = document.createElement("canvas");
  const ratio = 2;
  canvas.width = canvas.height = SIZE * ratio;
  const ctx = canvas.getContext("2d");
  ctx.scale(ratio, ratio);
  const tile = SIZE * 1.05;
  drawStructure(ctx, { type }, { cx: SIZE / 2, cy: SIZE / 2, tile },
    color || BUILDING_DEFINITIONS[type]?.color || "#c8c8c8", false, { shadows: false, details: true });
  const url = canvas.toDataURL("image/png");
  cache.set(key, url);
  return url;
}

export function buildingIcon(type, className = "building-icon", color = null) {
  const image = document.createElement("img");
  image.className = className;
  image.alt = "";
  image.width = image.height = 40;
  image.src = buildingIconUrl(type, color);
  return image;
}
