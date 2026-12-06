/**
 * 地圖資訊區塊（懸浮卡片內容）：礦點與任意地塊。
 * 地形定義在 src/data/map.js（TERRAIN_DEFINITIONS），礦點定義也在同檔。
 * ctx: { root }
 */
import { getNodeInfo, getResourceNodeAt, getBuildingDefinitions } from "../simulation/world.js";
import { RESOURCE_NODE_DEFINITIONS, TERRAIN_DEFINITIONS, terrainAt } from "../data/map.js";
import { isCellExplored } from "../simulation/vision.js";
import { el, formatAmount } from "./dom.js";
import { icon } from "./icons.js";

const line = (iconName, text, title) => {
  const row = el("p", "stat-line");
  row.title = title;
  row.append(icon(iconName, 16), el("span", "", text));
  return row;
};

export function renderNodeInfo(ctx, world, node) {
  const { root } = ctx;
  const info = getNodeInfo(world, node);
  const definition = RESOURCE_NODE_DEFINITIONS[node.type];
  root.append(line("node", `${formatAmount(node.amount)} / ${node.maxAmount}`, definition.label));
  const meter = el("div", "capacity-meter");
  const fill = el("span", "capacity-fill");
  fill.style.width = `${Math.max(0, info.ratio * 100)}%`;
  meter.append(fill);
  root.append(meter);
  if (info.miners.length) {
    for (const miner of info.miners) {
      root.append(line("building", `${miner.label} · ${miner.x}, ${miner.y}`, "開採中的建築"));
    }
  } else {
    root.append(el("p", "muted-copy", "3 格內沒有我方採集建築。"));
  }
  const buildable = info.buildable.map(type => getBuildingDefinitions()[type]?.label).filter(Boolean);
  root.append(line("hammer", buildable.join("、"), "可建造"));
}

export function renderTileInfo(ctx, world, x, y) {
  const { root } = ctx;
  if (world.explored?.size && !isCellExplored(world, x, y)) {
    root.append(el("p", "muted-copy", "尚未探索的戰爭迷霧區域，可派遣單位、通訊兵或偵察機前往探勘。"));
    root.append(line("tile", `${x}, ${y}`, "座標"));
    return;
  }
  const terrain = TERRAIN_DEFINITIONS[terrainAt(x, y, world.seed)];
  root.append(el("p", "muted-copy", terrain.description));
  root.append(line("tile", `${x}, ${y}`, "座標"));
  const outpost = world.structures.find(item => item.x === x && item.y === y);
  if (outpost) root.append(line("building", outpost.label || getBuildingDefinitions()[outpost.type]?.label || outpost.type, "中立據點"));
  const node = getResourceNodeAt(world, x, y);
  if (node) root.append(line("node", `${formatAmount(node.amount)}`, RESOURCE_NODE_DEFINITIONS[node.type].label));
  root.append(line(terrain.passable ? "hammer" : "close", terrain.passable ? "可建造" : "不可建造", "建造條件"));
}
