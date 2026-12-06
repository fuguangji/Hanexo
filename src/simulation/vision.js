import { BUILDING_DEFINITIONS } from "./economy.js";
import { policyActive } from "./tech.js";

/**
 * 視野與戰爭迷霧（M5）。
 * 每個我方建築、地面單位與空中偵察機都會即時提供視野並永久紀錄探索區域。
 * 啟用政策「全國戰鬥網」後，所有單位與建築共享情報且視野半徑 +50%。
 */
export const VISION_RADIUS = {
  hq: 9,
  outpost: 11,
  wall: 4,
  barracks: 7,
  airfield: 10,
  aaTower: 9,
  researchLab: 7,
  unit: 5,
  infantry: 5,
  signalScout: 9,
  engineerBot: 5,
  vanguard: 6,
  artillery: 6,
  combatRobot: 6,
  jet: 8,
  bomber: 8,
  highAltFighter: 10,
  recon: 12,
  shuttle: 16
};

export function visionRadiusForStructure(world, building) {
  const base = VISION_RADIUS[building.type] ?? (BUILDING_DEFINITIONS[building.type]?.station ? 7 : 5);
  const scale = policyActive(world, "nationalNet") ? 1.5 : 1;
  return Math.round(base * scale);
}

export function visionRadiusForUnit(world, unit) {
  const base = VISION_RADIUS[unit.kind || "unit"] ?? 5;
  const scale = policyActive(world, "nationalNet") ? 1.5 : 1;
  return Math.round(base * scale);
}

export function getVisionSources(world, owner = "player") {
  const sources = [];
  for (const s of world.structures) {
    if (s.owner !== owner || s.hp <= 0) continue;
    sources.push({ x: s.x, y: s.y, r: visionRadiusForStructure(world, s) });
  }
  for (const u of world.units) {
    if (u.owner !== owner || u.hp <= 0) continue;
    sources.push({ x: u.x, y: u.y, r: visionRadiusForUnit(world, u) });
  }
  for (const a of world.aircraft || []) {
    if (a.owner !== owner || a.hp <= 0) continue;
    sources.push({ x: a.x, y: a.y, r: visionRadiusForUnit(world, a) });
  }
  return sources;
}

export function isCellVisible(world, x, y, owner = "player") {
  const sources = getVisionSources(world, owner);
  for (const src of sources) {
    if (Math.hypot(x - src.x, y - src.y) <= src.r + 0.5) return true;
  }
  return false;
}

export function isCellExplored(world, x, y) {
  if (!world.explored) return true;
  return world.explored.has(`${Math.floor(x)},${Math.floor(y)}`);
}

export function computeVisibleSet(world, owner = "player") {
  const visible = new Set();
  const sources = getVisionSources(world, owner);
  for (const src of sources) {
    const r = src.r;
    const minX = Math.floor(src.x - r);
    const maxX = Math.ceil(src.x + r);
    const minY = Math.floor(src.y - r);
    const maxY = Math.ceil(src.y + r);
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        if (Math.hypot(x - src.x, y - src.y) <= r + 0.5) {
          visible.add(`${x},${y}`);
        }
      }
    }
  }
  return visible;
}

export function updateVision(world) {
  if (!world.explored) world.explored = new Set();
  const visible = computeVisibleSet(world, "player");
  for (const key of visible) world.explored.add(key);
  for (const s of world.structures) {
    if (!s.seenByPlayer && visible.has(`${s.x},${s.y}`)) {
      s.seenByPlayer = true;
    }
  }
  return visible;
}
