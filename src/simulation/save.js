import { attachWorldHelpers } from "./world.js";
import { updateVision } from "./vision.js";

export const SAVE_VERSION = 1;
export const SAVE_INDEX_KEY = "hanexo.saves.v1";

/**
 * 將遊戲世界序列化為可存檔的 JSON 字串（含已生成區塊、建築、單位、空中出擊、自動路線、科技與探索視野）。
 */
export function serializeWorld(world) {
  const chunks = [];
  for (const [key, chunk] of world.chunks.entries()) {
    chunks.push([key, chunk]);
  }
  const payload = {
    version: SAVE_VERSION,
    savedAt: Date.now(),
    seed: world.seed,
    difficulty: world.difficulty || "normal",
    multiEnemy: Boolean(world.multiEnemy),
    threeWay: Boolean(world.threeWay),
    endless: Boolean(world.endless),
    epic: Boolean(world.epic),
    endlessRespawnTimer: Number(world.endlessRespawnTimer) || 0,
    endlessWave: Number(world.endlessWave) || 0,
    sandboxContinue: Boolean(world.sandboxContinue),
    elapsedSeconds: world.elapsedSeconds,
    nextEntityId: world.nextEntityId,
    winner: world.winner,
    capturedCells: world.capturedCells,
    selectedUnitIds: world.selectedUnitIds || [],
    controlGroups: world.controlGroups || {},
    selectedBuildingId: world.selectedBuildingId || null,
    selectedNodeId: world.selectedNodeId || null,
    selectedTile: world.selectedTile || null,
    chunks,
    structures: world.structures,
    units: world.units,
    aircraft: world.aircraft || [],
    transferOrders: world.transferOrders || [],
    autoRoutes: world.autoRoutes || [],
    explored: world.explored ? [...world.explored] : [],
    power: world.power,
    powers: world.powers,
    tech: world.tech,
    ai: world.ai,
    rivalAi: world.rivalAi ?? null,
    tutorial: world.tutorial || null
  };
  return JSON.stringify(payload);
}

/**
 * 從 JSON 字串或物件還原為完整的模擬世界。
 */
export function deserializeWorld(raw) {
  const data = typeof raw === "string" ? JSON.parse(raw) : raw;
  if (!data || data.version !== SAVE_VERSION || !Array.isArray(data.structures)) {
    throw new Error("存檔格式不正確或版本不相容。");
  }
  const chunks = new Map(data.chunks || []);
  const resourceNodes = [];
  for (const chunk of chunks.values()) {
    for (const node of chunk.nodes || []) resourceNodes.push(node);
  }
  const world = {
    seed: (data.seed >>> 0) || 1,
    difficulty: ["normal", "hard", "brutal"].includes(data.difficulty) ? data.difficulty : "normal",
    multiEnemy: Boolean(data.multiEnemy),
    threeWay: Boolean(data.threeWay),
    endless: Boolean(data.endless),
    epic: Boolean(data.epic),
    endlessRespawnTimer: Number(data.endlessRespawnTimer) || 0,
    endlessWave: Number(data.endlessWave) || 0,
    sandboxContinue: Boolean(data.sandboxContinue),
    chunks,
    _cellRows: new Map(),
    elapsedSeconds: Number(data.elapsedSeconds) || 0,
    selectedUnitIds: data.selectedUnitIds || [],
    controlGroups: data.controlGroups && typeof data.controlGroups === "object" ? data.controlGroups : {},
    selectedBuildingId: data.selectedBuildingId || null,
    selectedNodeId: data.selectedNodeId || null,
    selectedTile: data.selectedTile || null,
    winner: data.winner || null,
    nextEntityId: Number(data.nextEntityId) || 1,
    cells: null,
    units: data.units || [],
    aircraft: data.aircraft || [],
    structures: data.structures || [],
    resourceNodes,
    transferOrders: data.transferOrders || [],
    autoRoutes: data.autoRoutes || [],
    explored: new Set(data.explored || []),
    power: data.power || { capacity: 0, demand: 0, satisfaction: 1 },
    powers: {
      player: data.powers?.player || { capacity: 0, demand: 0, satisfaction: 1 },
      enemy: data.powers?.enemy || { capacity: 0, demand: 0, satisfaction: 1 },
      rival: data.powers?.rival || { capacity: 0, demand: 0, satisfaction: 1 }
    },
    tech: data.tech || { unlocked: ["base"], policies: [] },
    effects: [],
    ai: data.ai ?? null,
    rivalAi: data.rivalAi ?? null,
    tutorial: data.tutorial ?? undefined,
    capturedCells: Number(data.capturedCells) || 0
  };
  attachWorldHelpers(world);
  updateVision(world);
  return world;
}

function readAllSlots(storage) {
  if (!storage) return {};
  try {
    const raw = storage.getItem(SAVE_INDEX_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export function saveGameToStorage(world, slotName = "autosave", storage = globalThis.localStorage) {
  if (!storage) return { ok: false, reason: "目前環境不支援本機儲存空間。" };
  try {
    const slots = readAllSlots(storage);
    const snapshot = serializeWorld(world);
    slots[slotName] = {
      name: slotName,
      savedAt: Date.now(),
      elapsedSeconds: world.elapsedSeconds,
      buildings: world.structures.filter(s => s.owner === "player").length,
      units: world.units.filter(u => u.owner === "player").length,
      snapshot
    };
    storage.setItem(SAVE_INDEX_KEY, JSON.stringify(slots));
    return { ok: true, slot: slots[slotName] };
  } catch (err) {
    return { ok: false, reason: `寫入存檔失敗：${err?.message || err}` };
  }
}

export function loadGameFromStorage(slotName = "autosave", storage = globalThis.localStorage) {
  if (!storage) return { ok: false, reason: "目前環境不支援本機儲存空間。" };
  try {
    const slots = readAllSlots(storage);
    const entry = slots[slotName];
    if (!entry?.snapshot) return { ok: false, reason: `找不到存檔「${slotName}」。` };
    const world = deserializeWorld(entry.snapshot);
    return { ok: true, world, meta: entry };
  } catch (err) {
    return { ok: false, reason: `讀取存檔失敗：${err?.message || err}` };
  }
}

export function deleteSaveFromStorage(slotName, storage = globalThis.localStorage) {
  if (!storage) return false;
  try {
    const slots = readAllSlots(storage);
    if (!slots[slotName]) return false;
    delete slots[slotName];
    storage.setItem(SAVE_INDEX_KEY, JSON.stringify(slots));
    return true;
  } catch {
    return false;
  }
}

export function listSaveSlots(storage = globalThis.localStorage) {
  const slots = readAllSlots(storage);
  return Object.values(slots).sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
}
