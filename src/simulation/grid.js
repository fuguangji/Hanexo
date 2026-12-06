/** 格網與地形的共用小工具（世界、戰鬥、AI 都會用到）。 */
export function inside(world, x, y) {
  return Number.isSafeInteger(x) && Number.isSafeInteger(y);
}

export function isWalkable(world, x, y, ignoreUnitId) {
  if (!inside(world, x, y)) return false;
  const cell = world.cellAt ? world.cellAt(x, y) : world.cells[y][x];
  if (cell.terrain === "water" || cell.blocked) return false;
  return !world.units.some(unit => unit.id !== ignoreUnitId && unit.x === x && unit.y === y);
}

// 玩家控制格數隨所有權變動即時維護，不必每個模擬步長掃描整張地圖。
export function setCellOwner(world, x, y, owner) {
  const cell = world.cellAt ? world.cellAt(x, y) : world.cells[y][x];
  if (cell.owner === owner) return;
  if (cell.owner === "player") world.capturedCells -= 1;
  if (owner === "player") world.capturedCells += 1;
  cell.owner = owner;
}
