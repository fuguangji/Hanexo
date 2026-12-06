import { BUILDING_DEFINITIONS, RESOURCE_NODE_DEFINITIONS } from "../simulation/economy.js";
import { hash2 } from "../data/map.js";
import { MOVE_INTERVAL } from "../simulation/world.js";
import { getVisionSources, isCellExplored } from "../simulation/vision.js";
import { isHostile } from "../simulation/combat.js";
import { policyActive } from "../simulation/tech.js";
import { PALETTE, drawStructure, drawResourceNode } from "./sprites.js";

const TILE_SIZE = 28;
const MIN_ZOOM = 0.3;
const MAX_ZOOM = 2.5;
const COLORS = {
  background: "#101614", grid: "rgba(190, 200, 192, 0.12)",
  plain: "#2b3431", rough: "#363d39", water: "#1b3438"
};
const DEFAULT_QUALITY = { maxPixelRatio: 1, resolution: 1, shadows: true, terrainTexture: false, paths: true, details: true, lighting: true, particles: false };

export function createRenderer(canvas) {
  const ctx = canvas.getContext("2d");
  let pixelRatio = 1;
  let cssWidth = 0;
  let cssHeight = 0;
  let quality = { ...DEFAULT_QUALITY };
  const camera = { x: 0, y: 0, zoom: 1, initialized: false };
  let selectionRect = null;
  let hoverCell = null;
  let buildPreview = null;
  let radarPing = null;
  let dirty = true;
  let lastParticleStamp = 0;
  const particles = [];
  const seenEffects = new WeakSet();
  const MAX_PARTICLES = 180;
  let cachedVisionWorld = null;
  let cachedVisionSources = null;
  let cachedVisionNet = false;
  let cachedVisible = null;

  function visibleSetFor(world) {
    const net = policyActive(world, "nationalNet");
    const sources = getVisionSources(world, "player");
    if (cachedVisionWorld === world && cachedVisible && cachedVisionNet === net
      && cachedVisionSources && cachedVisionSources.length === sources.length) {
      let same = true;
      for (let i = 0; i < sources.length; i++) {
        const a = sources[i], b = cachedVisionSources[i];
        if (a.x !== b.x || a.y !== b.y || a.r !== b.r) { same = false; break; }
      }
      if (same) return cachedVisible;
    }
    const visible = new Set();
    for (const src of sources) {
      const r = src.r;
      const rr = (r + 0.5) * (r + 0.5);
      const minX = Math.floor(src.x - r);
      const maxX = Math.ceil(src.x + r);
      const minY = Math.floor(src.y - r);
      const maxY = Math.ceil(src.y + r);
      for (let y = minY; y <= maxY; y++) {
        const dy = y - src.y;
        for (let x = minX; x <= maxX; x++) {
          const dx = x - src.x;
          if (dx * dx + dy * dy <= rr) visible.add(`${x},${y}`);
        }
      }
    }
    cachedVisionWorld = world;
    cachedVisionSources = sources;
    cachedVisionNet = net;
    cachedVisible = visible;
    return visible;
  }

  const invalidate = () => { dirty = true; };
  const consumeDirty = () => { const was = dirty; dirty = false; return was; };

  function setQuality(next) {
    quality = { ...DEFAULT_QUALITY, ...next };
    invalidate();
  }

  /** 依 CSS 尺寸與像素比重設畫布；尺寸沒變就不動，避免清空畫布。 */
  function resize(ratio) {
    const rect = canvas.getBoundingClientRect();
    const width = Math.max(1, Math.round(rect.width));
    const height = Math.max(1, Math.round(rect.height));
    const pixelWidth = Math.max(1, Math.floor(width * ratio));
    const pixelHeight = Math.max(1, Math.floor(height * ratio));
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight || ratio !== pixelRatio) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
    }
    pixelRatio = ratio;
    if (camera.initialized && (width !== cssWidth || height !== cssHeight)) {
      // 版面改變（旋轉螢幕、開關抽屜）時維持畫面中心對應的地圖位置。
      const centerX = (cssWidth / 2 - camera.x) / camera.zoom;
      const centerY = (cssHeight / 2 - camera.y) / camera.zoom;
      camera.x = width / 2 - centerX * camera.zoom;
      camera.y = height / 2 - centerY * camera.zoom;
    }
    cssWidth = width;
    cssHeight = height;
    clampCamera();
    invalidate();
  }

  // 地圖無邊界；初始取景使用的參考尺寸（一個起始區域）。
  const VIEW_CELLS = { width: 48, height: 32 };

  const tileSize = () => TILE_SIZE * camera.zoom;

  function fitToView(world) {
    const fit = Math.min(cssWidth / (VIEW_CELLS.width * TILE_SIZE), cssHeight / (VIEW_CELLS.height * TILE_SIZE));
    camera.zoom = Math.max(MIN_ZOOM, Math.min(1.25, fit * 0.96));
    centerOn(VIEW_CELLS.width / 2, VIEW_CELLS.height / 2);
    camera.initialized = true;
  }

  function focusOn(cellX, cellY, zoom) {
    camera.zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom));
    camera.initialized = true;
    centerOn(cellX, cellY);
  }

  function centerOn(cellX, cellY) {
    camera.x = cssWidth / 2 - cellX * tileSize();
    camera.y = cssHeight / 2 - cellY * tileSize();
    clampCamera();
    invalidate();
  }

  // 地圖無邊界，平移不做範圍限制；保留函式以維持既有呼叫點。
  function clampCamera() {}

  /** 只繪製視野內的格子（支援微地形噪點色階、海岸漸層、崎嶇岩坡與極致動態波紋）。 */
  function drawTerrain(world, cellAt, minX, minY, maxX, maxY, tile, timeSec) {
    const texture = quality.terrainTexture && tile >= 16;
    const lighting = quality.lighting && tile >= 14;
    const seed = world.seed || 0x48414e45;
    ctx.fillStyle = COLORS.plain;
    ctx.fillRect(camera.x + minX * tile, camera.y + minY * tile, (maxX - minX) * tile + 0.5, (maxY - minY) * tile + 0.5);
    const roughCells = [];
    const waterCells = [];
    for (let y = minY; y < maxY; y++) {
      for (let x = minX; x < maxX; x++) {
        const terrain = cellAt(x, y).terrain;
        if (terrain === "rough") roughCells.push(x, y);
        else if (terrain === "water") waterCells.push(x, y);
        else if (texture) {
          const h = hash2(x, y, seed) & 7;
          ctx.fillStyle = h < 3 ? "rgba(210, 200, 170, 0.04)" : h > 5 ? "rgba(12, 18, 16, 0.075)" : "rgba(180, 198, 178, 0.025)";
          ctx.fillRect(camera.x + x * tile + tile * 0.08, camera.y + y * tile + tile * 0.08, tile * 0.84, tile * 0.84);
        }
      }
    }
    if (roughCells.length) {
      ctx.fillStyle = COLORS.rough;
      for (let i = 0; i < roughCells.length; i += 2) {
        ctx.fillRect(camera.x + roughCells[i] * tile, camera.y + roughCells[i + 1] * tile, tile + 0.5, tile + 0.5);
      }
      if (lighting) {
        ctx.fillStyle = "rgba(255, 245, 220, 0.06)";
        for (let i = 0; i < roughCells.length; i += 2) {
          const sx = camera.x + roughCells[i] * tile, sy = camera.y + roughCells[i + 1] * tile;
          ctx.fillRect(sx + tile * 0.06, sy + tile * 0.06, tile * 0.88, tile * 0.14);
        }
      }
      if (texture) {
        ctx.strokeStyle = "rgba(8, 12, 14, 0.34)";
        ctx.lineWidth = Math.max(1, tile * 0.04);
        ctx.beginPath();
        for (let i = 0; i < roughCells.length; i += 2) {
          const sx = camera.x + roughCells[i] * tile, sy = camera.y + roughCells[i + 1] * tile;
          for (let j = 0; j < 3; j++) {
            ctx.moveTo(sx + tile * (0.14 + j * 0.25), sy + tile * 0.78);
            ctx.lineTo(sx + tile * (0.44 + j * 0.25), sy + tile * 0.22);
          }
        }
        ctx.stroke();
      }
    }
    if (waterCells.length) {
      ctx.fillStyle = COLORS.water;
      for (let i = 0; i < waterCells.length; i += 2) {
        ctx.fillRect(camera.x + waterCells[i] * tile, camera.y + waterCells[i + 1] * tile, tile + 0.5, tile + 0.5);
      }
      if (lighting) {
        const shoreWidth = Math.max(2, tile * 0.16);
        for (let i = 0; i < waterCells.length; i += 2) {
          const wx = waterCells[i], wy = waterCells[i + 1];
          const sx = camera.x + wx * tile, sy = camera.y + wy * tile;
          ctx.fillStyle = "rgba(86, 174, 186, 0.24)";
          if (cellAt(wx, wy - 1).terrain !== "water") ctx.fillRect(sx, sy, tile + 0.5, shoreWidth);
          if (cellAt(wx, wy + 1).terrain !== "water") ctx.fillRect(sx, sy + tile - shoreWidth, tile + 0.5, shoreWidth);
          if (cellAt(wx - 1, wy).terrain !== "water") ctx.fillRect(sx, sy, shoreWidth, tile + 0.5);
          if (cellAt(wx + 1, wy).terrain !== "water") ctx.fillRect(sx + tile - shoreWidth, sy, shoreWidth, tile + 0.5);
        }
      }
      if (texture) {
        const shift = quality.particles ? Math.sin(timeSec * 1.8) * tile * 0.06 : 0;
        ctx.strokeStyle = quality.particles ? "rgba(170, 224, 234, 0.24)" : "rgba(150, 200, 210, 0.16)";
        ctx.lineWidth = Math.max(1, tile * 0.032);
        ctx.beginPath();
        for (let i = 0; i < waterCells.length; i += 2) {
          const wx = waterCells[i], wy = waterCells[i + 1];
          const phase = quality.particles ? Math.sin(timeSec * 2.1 + wx * 0.7 + wy * 0.5) * tile * 0.04 : 0;
          const sx = camera.x + wx * tile + shift + phase, sy = camera.y + wy * tile;
          ctx.moveTo(sx + tile * 0.2, sy + tile * 0.38); ctx.lineTo(sx + tile * 0.8, sy + tile * 0.38);
          ctx.moveTo(sx + tile * 0.28, sy + tile * 0.64); ctx.lineTo(sx + tile * 0.72, sy + tile * 0.64);
        }
        ctx.stroke();
      }
    }
  }

  function draw(world) {
    if (!camera.initialized) fitToView(world);
    ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    ctx.fillStyle = COLORS.background;
    ctx.fillRect(0, 0, cssWidth, cssHeight);

    const tile = tileSize();
    const minX = Math.floor(-camera.x / tile);
    const minY = Math.floor(-camera.y / tile);
    const maxX = Math.ceil((cssWidth - camera.x) / tile);
    const maxY = Math.ceil((cssHeight - camera.y) / tile);
    if (maxX <= minX || maxY <= minY) return;

    const cellAt = world.cellAt || ((x, y) => world.cells[y][x]);
    const now = typeof performance !== "undefined" ? performance.now() : 0;
    const frameDt = lastParticleStamp ? Math.min(0.05, Math.max(0, (now - lastParticleStamp) / 1000)) : 0.016;
    lastParticleStamp = now;
    ctx.imageSmoothingEnabled = true;
    drawTerrain(world, cellAt, minX, minY, maxX, maxY, tile, now / 1000);

    ctx.fillStyle = "rgba(96, 188, 150, 0.13)";
    for (let y = minY; y < maxY; y++) {
      for (let x = minX; x < maxX; x++) {
        if (cellAt(x, y).owner === "player") ctx.fillRect(camera.x + x * tile, camera.y + y * tile, tile, tile);
      }
    }

    if (tile >= 12) drawGrid(minX, minY, maxX, maxY, tile);

    const visible = (x, y) => x >= minX - 1 && x <= maxX && y >= minY - 1 && y <= maxY;
    const fogEnabled = Boolean(world.explored && world.explored.size);
    const liveVisible = fogEnabled ? visibleSetFor(world) : null;
    const cellExplored = (x, y) => !fogEnabled || isCellExplored(world, x, y);
    const cellLive = (x, y) => !fogEnabled || liveVisible.has(`${Math.floor(x)},${Math.floor(y)}`);
    const structureSeen = s => s.owner === "player" || cellLive(s.x, s.y) || (cellExplored(s.x, s.y) && Boolean(s.seenByPlayer));
    const geometryOf = (x, y) => ({ cx: camera.x + (x + 0.5) * tile, cy: camera.y + (y + 0.5) * tile, tile });
    const showLabel = quality.details && camera.zoom >= 0.85;

    for (const node of world.resourceNodes) {
      if (visible(node.x, node.y) && cellExplored(node.x, node.y)) {
        drawResourceNode(ctx, node, RESOURCE_NODE_DEFINITIONS[node.type], geometryOf(node.x, node.y), quality, showLabel);
      }
    }
    for (const structure of world.structures) {
      if (!visible(structure.x, structure.y) || !structureSeen(structure)) continue;
      const definition = BUILDING_DEFINITIONS[structure.type];
      const ownerColor = structure.owner === "player" ? (definition?.color || PALETTE.player)
        : structure.owner === "rival" ? PALETTE.rival
        : structure.owner === "enemy" ? PALETTE.enemy : PALETTE.neutral;
      drawStructure(ctx, structure, geometryOf(structure.x, structure.y), ownerColor, world.selectedBuildingId === structure.id, quality);
      if ((structure.shield || 0) > 0 && tile >= 12) {
        const g = geometryOf(structure.x, structure.y);
        ctx.strokeStyle = "rgba(110, 232, 255, 0.72)";
        ctx.lineWidth = Math.max(1.2, tile * 0.055);
        ctx.strokeRect(g.cx - tile * 0.45, g.cy - tile * 0.45, tile * 0.9, tile * 0.9);
      }
      if (structure.type === "shieldGen" && !structure.blockedReason) {
        const radius = (definition?.shield?.radius || 4) + ((structure.level || 1) - 1) * 0.6;
        const g = geometryOf(structure.x, structure.y);
        ctx.save();
        ctx.beginPath();
        ctx.arc(g.cx, g.cy, radius * tile, 0, Math.PI * 2);
        ctx.fillStyle = structure.owner === "enemy" ? "rgba(224, 98, 74, 0.05)" : structure.owner === "rival" ? "rgba(181, 126, 220, 0.06)" : "rgba(96, 226, 255, 0.075)";
        ctx.fill();
        ctx.setLineDash([tile * 0.2, tile * 0.14]);
        ctx.strokeStyle = structure.owner === "enemy" ? "rgba(224, 130, 110, 0.42)" : structure.owner === "rival" ? "rgba(195, 148, 235, 0.45)" : "rgba(110, 232, 255, 0.48)";
        ctx.lineWidth = 1.4;
        ctx.stroke();
        ctx.restore();
      }
    }
    drawStationRange(world, tile);
    const selected = new Set(world.selectedUnitIds);
    for (const structure of world.structures) {
      if (!visible(structure.x, structure.y) || !structureSeen(structure)) continue;
      if (structure.hp < structure.maxHp) {
        drawHealthBar(structure.x, structure.y, structure.hp / structure.maxHp, tile, 0.9);
      }
      if ((structure.maxShield || 0) > 0 && (structure.shield || 0) > 0) {
        drawShieldBar(structure.x, structure.y - 0.14, structure.shield / structure.maxShield, tile, 0.9);
      }
    }
    for (const unit of world.units) {
      if (visible(unit.x, unit.y) && (unit.owner === "player" || cellLive(unit.x, unit.y))) {
        drawUnit(unit, tile, selected.has(unit.id));
      }
    }
    if (quality.paths) drawLogisticsPaths(world, tile);
    drawTransferCarriers(world, tile, cellLive);
    if (fogEnabled) drawFog(world, minX, minY, maxX, maxY, tile, liveVisible);
    for (const craft of world.aircraft || []) {
      if (visible(craft.x, craft.y) && (craft.owner === "player" || cellLive(craft.x, craft.y))) {
        drawAircraft(world, craft, tile);
      }
    }
    for (const effect of world.effects || []) {
      const seen = !fogEnabled || (effect.kind === "burst"
        ? cellLive(effect.x, effect.y)
        : (cellLive(effect.x1, effect.y1) || cellLive(effect.x2, effect.y2)));
      if (seen) drawEffect(effect, tile);
    }
    if (quality.lighting && tile >= 12) {
      drawLightingLayer(world, visible, structureSeen, cellLive, fogEnabled, tile);
    }
    if (quality.particles && tile >= 12) {
      stepAndDrawParticles(world, visible, structureSeen, cellLive, fogEnabled, tile, frameDt);
    }
    if (hoverCell && !buildPreview && tile >= 12) drawCellOutline(hoverCell.x, hoverCell.y, tile, "rgba(255, 240, 196, .35)");
    if (buildPreview) drawBuildPreview(tile);
    drawEnemyCompass(world, tile, cellLive, fogEnabled);
    if (selectionRect) {
      ctx.fillStyle = "rgba(238, 106, 44, .12)";
      ctx.strokeStyle = PALETTE.signal;
      ctx.lineWidth = 1;
      ctx.fillRect(selectionRect.x, selectionRect.y, selectionRect.width, selectionRect.height);
      ctx.strokeRect(selectionRect.x, selectionRect.y, selectionRect.width, selectionRect.height);
    }
  }

  // 所有格線合併成一條路徑，只描邊一次。
  function drawGrid(minX, minY, maxX, maxY, tile) {
    ctx.strokeStyle = COLORS.grid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    const left = camera.x + minX * tile;
    const right = camera.x + maxX * tile;
    const top = camera.y + minY * tile;
    const bottom = camera.y + maxY * tile;
    for (let x = minX; x <= maxX; x++) { const px = Math.round(camera.x + x * tile) + 0.5; ctx.moveTo(px, top); ctx.lineTo(px, bottom); }
    for (let y = minY; y <= maxY; y++) { const py = Math.round(camera.y + y * tile) + 0.5; ctx.moveTo(left, py); ctx.lineTo(right, py); }
    ctx.stroke();
  }

  // 選取攻擊站時顯示射程環。
  function drawStationRange(world, tile) {
    const building = world.structures.find(item => item.id === world.selectedBuildingId);
    const station = building && BUILDING_DEFINITIONS[building.type]?.station;
    if (!station) return;
    ctx.beginPath();
    ctx.arc(camera.x + (building.x + 0.5) * tile, camera.y + (building.y + 0.5) * tile, station.range * tile, 0, Math.PI * 2);
    ctx.fillStyle = building.ready ? "rgba(238, 106, 44, .08)" : "rgba(160, 160, 160, .06)";
    ctx.fill();
    ctx.setLineDash([tile * 0.25, tile * 0.18]);
    ctx.strokeStyle = building.ready ? "rgba(238, 130, 70, .75)" : "rgba(170, 170, 170, .5)";
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.setLineDash([]);
  }

  function drawCellOutline(x, y, tile, color) {
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.strokeRect(camera.x + x * tile + 1, camera.y + y * tile + 1, tile - 2, tile - 2);
  }

  function drawBuildPreview(tile) {
    const { x, y, valid, type } = buildPreview;
    ctx.fillStyle = valid ? "rgba(143, 227, 160, .28)" : "rgba(214, 90, 70, .32)";
    ctx.fillRect(camera.x + x * tile, camera.y + y * tile, tile, tile);
    drawCellOutline(x, y, tile, valid ? "#8fe3a0" : "#e0624a");
    if (BUILDING_DEFINITIONS[type]?.shield?.radius) {
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = "rgba(110, 232, 255, .75)";
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(camera.x + (x + 0.5) * tile, camera.y + (y + 0.5) * tile, BUILDING_DEFINITIONS[type].shield.radius * tile, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (BUILDING_DEFINITIONS[type]?.extractor?.kind === "deposit") {
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = "rgba(226, 181, 58, .55)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(camera.x + (x + 0.5) * tile, camera.y + (y - 2.5) * tile);
      ctx.lineTo(camera.x + (x + 3.5) * tile, camera.y + (y + 0.5) * tile);
      ctx.lineTo(camera.x + (x + 0.5) * tile, camera.y + (y + 3.5) * tile);
      ctx.lineTo(camera.x + (x - 2.5) * tile, camera.y + (y + 0.5) * tile);
      ctx.closePath();
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  function unitVisualPos(unit) {
    if (!quality.lighting || unit.prevX === undefined || unit.prevY === undefined) {
      return { vx: unit.x, vy: unit.y };
    }
    const speedMult = (unit.slow > 0 ? 0.5 : 1) * (unit.speedScale || 1);
    const stepDur = MOVE_INTERVAL / Math.max(0.2, speedMult);
    const t = Math.min(1, Math.max(0, (unit.stepAge ?? stepDur) / stepDur));
    return {
      vx: unit.prevX + (unit.x - unit.prevX) * t,
      vy: unit.prevY + (unit.y - unit.prevY) * t
    };
  }

  function drawUnit(unit, tile, selected) {
    const { vx, vy } = unitVisualPos(unit);
    const cx = camera.x + (vx + 0.5) * tile;
    const cy = camera.y + (vy + 0.5) * tile;
    if (selected && quality.paths && unit.path.length) {
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      for (const point of unit.path) ctx.lineTo(camera.x + (point.x + 0.5) * tile, camera.y + (point.y + 0.5) * tile);
      ctx.strokeStyle = unit.attackMove ? "rgba(224, 98, 74, .65)" : "rgba(238, 160, 100, .5)";
      ctx.lineWidth = Math.max(1, tile * 0.07);
      ctx.stroke();
    }
    if (quality.shadows && tile >= 12) {
      ctx.fillStyle = "rgba(0, 0, 0, .36)";
      ctx.beginPath();
      ctx.ellipse(cx + tile * 0.05, cy + tile * 0.14, tile * 0.28, tile * 0.18, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    const baseFill = unit.stun > 0 ? "#9fd0e0" : unit.owner === "rival" ? PALETTE.rival : unit.owner === "enemy" ? PALETTE.enemy : PALETTE.player;
    const kind = unit.kind || "infantry";
    const scale = selected ? 1.15 : 1;
    const angle = quality.lighting ? (unit.facing || 0) : 0;
    ctx.fillStyle = baseFill;
    ctx.strokeStyle = selected ? "#ffffff" : "#221a0c";
    ctx.lineWidth = selected ? 2.5 : 1.5;

    if (kind === "vanguard") {
      const s = tile * 0.31 * scale;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(angle);
      ctx.fillRect(-s, -s * 0.78, s * 2, s * 1.56);
      ctx.strokeRect(-s, -s * 0.78, s * 2, s * 1.56);
      ctx.fillStyle = "#2b3431";
      ctx.fillRect(-s * 0.45, -s * 0.35, s * 0.9, s * 0.7);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(s * 0.15, -s * 0.12, s * 0.9, s * 0.24);
      ctx.restore();
    } else if (kind === "artillery") {
      const r = tile * 0.32 * scale;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(angle);
      ctx.beginPath();
      ctx.moveTo(0, -r); ctx.lineTo(r, 0); ctx.lineTo(0, r); ctx.lineTo(-r, 0);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = "#f5ecd8";
      ctx.lineWidth = Math.max(2, tile * 0.09);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(r * 1.02, 0);
      ctx.stroke();
      ctx.restore();
    } else if (kind === "signalScout") {
      const r = tile * 0.28 * scale;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(angle);
      ctx.beginPath();
      ctx.moveTo(r, 0); ctx.lineTo(-r * 0.8, -r * 0.72);
      ctx.lineTo(-r * 0.35, 0); ctx.lineTo(-r * 0.8, r * 0.72);
      ctx.closePath();
      ctx.fillStyle = unit.stun > 0 ? "#9fd0e0" : "#5ed8d0";
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    } else if (kind === "engineerBot") {
      const s = tile * 0.27 * scale;
      ctx.fillStyle = unit.stun > 0 ? "#9fd0e0" : "#7fd87a";
      ctx.beginPath(); ctx.arc(cx, cy, s, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = "#162018";
      ctx.fillRect(cx - s * 0.55, cy - s * 0.16, s * 1.1, s * 0.32);
      ctx.fillRect(cx - s * 0.16, cy - s * 0.55, s * 0.32, s * 1.1);
    } else if (kind === "guardian") {
      const s = tile * 0.31 * scale;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(angle);
      ctx.fillStyle = unit.stun > 0 ? "#9fd0e0" : baseFill;
      ctx.beginPath();
      ctx.arc(0, 0, s * 0.85, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      // 前弧重裝護盾板
      ctx.strokeStyle = "#8fe8ff";
      ctx.lineWidth = Math.max(2.5, tile * 0.13);
      ctx.beginPath();
      ctx.arc(s * 0.15, 0, s * 0.95, -Math.PI * 0.42, Math.PI * 0.42);
      ctx.stroke();
      ctx.restore();
    } else if (kind === "combatRobot") {
      const s = tile * 0.34 * scale;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(angle);
      ctx.fillStyle = unit.stun > 0 ? "#9fd0e0" : "#7fb6f0";
      ctx.beginPath();
      ctx.moveTo(s, 0); ctx.lineTo(s * 0.3, -s * 0.9); ctx.lineTo(-s * 0.85, -s * 0.65);
      ctx.lineTo(-s * 0.85, s * 0.65); ctx.lineTo(s * 0.3, s * 0.9);
      ctx.closePath();
      ctx.fill(); ctx.stroke();
      ctx.fillStyle = "#ffe98a";
      ctx.fillRect(s * 0.12, -s * 0.38, s * 0.24, s * 0.76);
      ctx.restore();
    } else {
      ctx.beginPath();
      ctx.arc(cx, cy, tile * (selected ? 0.34 : 0.27), 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    if (unit.scout) {
      ctx.strokeStyle = unit.scout.phase === "returning" ? "#8fe3a0" : "#5ed8d0";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(cx, cy, tile * 0.45, 0, Math.PI * 2);
      ctx.stroke();
    }
    if ((unit.shield || 0) > 0 && tile >= 12) {
      ctx.strokeStyle = "rgba(110, 232, 255, .82)";
      ctx.lineWidth = Math.max(1.2, tile * 0.055);
      ctx.beginPath();
      ctx.arc(cx, cy, tile * 0.42, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (selected && unit.targetId) {
      ctx.strokeStyle = "rgba(224, 98, 74, .75)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(cx, cy, tile * 0.44, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (unit.hp < unit.maxHp) drawHealthBar(vx, vy + 0.15, unit.hp / unit.maxHp, tile, 0.7);
    if ((unit.maxShield || 0) > 0 && (unit.shield || 0) > 0) drawShieldBar(vx, vy + 0.02, unit.shield / unit.maxShield, tile, 0.7);
  }

  function drawHealthBar(cellX, cellY, ratio, tile, width) {
    if (tile < 12) return;
    const w = tile * width;
    const x = camera.x + (cellX + 0.5) * tile - w / 2;
    const y = camera.y + cellY * tile - Math.max(3, tile * 0.1);
    ctx.fillStyle = "rgba(0,0,0,.65)";
    ctx.fillRect(x, y, w, Math.max(3, tile * 0.09));
    ctx.fillStyle = ratio > 0.5 ? "#6fcf7f" : ratio > 0.25 ? "#e2b53a" : "#d9503a";
    ctx.fillRect(x, y, w * Math.max(0, ratio), Math.max(3, tile * 0.09));
  }

  function drawShieldBar(cellX, cellY, ratio, tile, width) {
    if (tile < 12) return;
    const w = tile * width;
    const x = camera.x + (cellX + 0.5) * tile - w / 2;
    const y = camera.y + cellY * tile - Math.max(3, tile * 0.1);
    ctx.fillStyle = "rgba(8, 22, 28, .72)";
    ctx.fillRect(x, y, w, Math.max(2.5, tile * 0.075));
    ctx.fillStyle = "#6be8ff";
    ctx.fillRect(x, y, w * Math.max(0, Math.min(1, ratio)), Math.max(2.5, tile * 0.075));
  }

  const EFFECT_COLORS = { unit: "#ffe9a8", artillery: "#ff9d42", repair: "#6fcf7f", flamethrower: "#ff8a3c", batteryLauncher: "#8fe6ff", empGun: "#c9a6ff", gunTurret: "#ffe9a8", crossbow: "#d8c08a", razorWire: "#d9503a", aaTower: "#ff6b4a", jet: "#a8c8e8", bomber: "#f0b050", highAltFighter: "#d0e8ff" };
  function drawLogisticsPaths(world, tile) {
    for (const route of world.autoRoutes || []) {
      if (route.owner !== "player") continue;
      if (world.selectedBuildingId && route.fromId !== world.selectedBuildingId && route.toId !== world.selectedBuildingId) continue;
      const from = world.structures.find(s => s.id === route.fromId);
      const to = world.structures.find(s => s.id === route.toId);
      if (!from || !to) continue;
      ctx.save();
      ctx.setLineDash([tile * 0.25, tile * 0.2]);
      ctx.strokeStyle = route.paused
        ? "rgba(162, 170, 164, .45)"
        : route.air ? "rgba(168, 200, 232, .72)" : "rgba(111, 207, 127, .65)";
      ctx.lineWidth = Math.max(1.5, tile * 0.08);
      ctx.beginPath();
      ctx.moveTo(camera.x + (from.x + 0.5) * tile, camera.y + (from.y + 0.5) * tile);
      ctx.lineTo(camera.x + (to.x + 0.5) * tile, camera.y + (to.y + 0.5) * tile);
      ctx.stroke();
      ctx.restore();
    }
  }
  function drawTransferCarriers(world, tile, cellLive) {
    for (const order of world.transferOrders || []) {
      if (order.state !== "moving") continue;
      const from = world.structures.find(s => s.id === order.fromId);
      const to = world.structures.find(s => s.id === order.toId);
      if (!from || !to) continue;
      const t = Math.max(0, Math.min(1, 1 - order.remaining / Math.max(0.1, order.duration || 1)));
      const gx = from.x + (to.x - from.x) * t;
      const gy = from.y + (to.y - from.y) * t;
      if (from.owner !== "player" && !cellLive(gx, gy)) continue;
      const px = camera.x + (gx + 0.5) * tile;
      const py = camera.y + (gy + 0.5) * tile;
      const r = Math.max(3, tile * (order.air ? 0.22 : 0.16));
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(Math.atan2(to.y - from.y, to.x - from.x));
      ctx.beginPath();
      if (order.air) {
        ctx.moveTo(r, 0); ctx.lineTo(-r * 0.7, -r * 0.7); ctx.lineTo(-r * 0.3, 0); ctx.lineTo(-r * 0.7, r * 0.7);
      } else {
        ctx.rect(-r * 0.85, -r * 0.55, r * 1.7, r * 1.1);
      }
      ctx.closePath();
      ctx.fillStyle = order.air ? "#9fd8ff" : "#8fe3a0";
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = "#0e1210";
      ctx.stroke();
      ctx.restore();
    }
  }
  function drawAircraft(world, craft, tile) {
    const cx = camera.x + (craft.x + 0.5) * tile;
    const cy = camera.y + (craft.y + 0.5) * tile;
    const r = Math.max(4, tile * 0.36);
    if (quality.shadows) {
      ctx.fillStyle = "rgba(0, 0, 0, .35)";
      ctx.beginPath();
      ctx.ellipse(cx + tile * 0.14, cy + tile * 0.22, r * 0.8, r * 0.45, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    const home = craft.returning ? world.structures.find(s => s.id === craft.homeId) : null;
    const goalX = home ? home.x : craft.targetX;
    const goalY = home ? home.y : craft.targetY;
    const angle = Math.atan2(goalY - craft.y, goalX - craft.x);
    ctx.save();
    ctx.translate(cx, cy);
    if (Math.hypot(goalX - craft.x, goalY - craft.y) > 0.2) ctx.rotate(angle);
    ctx.beginPath();
    ctx.moveTo(r, 0);
    ctx.lineTo(-r * 0.7, -r * 0.65);
    ctx.lineTo(-r * 0.35, 0);
    ctx.lineTo(-r * 0.7, r * 0.65);
    ctx.closePath();
    ctx.fillStyle = craft.uninterceptable ? "#f6e58d" : craft.owner === "rival" ? PALETTE.rival : craft.owner === "enemy" ? PALETTE.enemy : "#a8d8ff";
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = "#101614";
    ctx.stroke();
    ctx.restore();
    if (craft.hp < craft.maxHp) drawHealthBar(craft.x, craft.y - 0.15, craft.hp / craft.maxHp, tile, 0.8);
  }
  function drawFog(world, minX, minY, maxX, maxY, tile, liveVisible) {
    const soft = quality.lighting && tile >= 14;
    for (let y = minY; y < maxY; y++) {
      let runStart = minX;
      let runKind = 0;
      const sy = camera.y + y * tile;
      for (let x = minX; x <= maxX; x++) {
        const kind = x === maxX ? 0 : (!isCellExplored(world, x, y) ? 2 : (!liveVisible.has(`${x},${y}`) ? 1 : 0));
        if (kind !== runKind) {
          if (runKind > 0) {
            ctx.fillStyle = runKind === 2 ? "rgba(8, 12, 11, 0.86)" : "rgba(8, 12, 11, 0.42)";
            ctx.fillRect(camera.x + runStart * tile, sy, (x - runStart) * tile + 0.5, tile + 0.5);
            if (soft && runKind === 2) {
              ctx.fillStyle = "rgba(8, 12, 11, 0.18)";
              ctx.fillRect(camera.x + (runStart - 0.18) * tile, sy - tile * 0.18, (x - runStart + 0.36) * tile, tile * 1.36);
            }
          }
          runStart = x;
          runKind = kind;
        }
      }
    }
  }

  function drawEffect(effect, tile) {
    if (effect.kind === "burst") {
      const progress = 1 - Math.max(0, effect.ttl) / Math.max(0.01, effect.maxTtl || 0.28);
      const px = camera.x + (effect.x + 0.5) * tile;
      const py = camera.y + (effect.y + 0.5) * tile;
      const radius = tile * (effect.radius || 0.8) * (0.35 + progress * 0.85);
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - progress);
      if (quality.lighting) {
        const glow = ctx.createRadialGradient(px, py, 0, px, py, radius * 1.35);
        glow.addColorStop(0, effect.color || "#ffd066");
        glow.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(px, py, radius * 1.35, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.strokeStyle = effect.color || "#ffd066";
      ctx.lineWidth = Math.max(1.5, tile * 0.1 * (1 - progress * 0.5));
      ctx.beginPath();
      ctx.arc(px, py, radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
      return;
    }
    const color = EFFECT_COLORS[effect.kind] || "#ffffff";
    const x1 = camera.x + (effect.x1 + 0.5) * tile;
    const y1 = camera.y + (effect.y1 + 0.5) * tile;
    const x2 = camera.x + (effect.x2 + 0.5) * tile;
    const y2 = camera.y + (effect.y2 + 0.5) * tile;
    const alpha = Math.min(1, effect.ttl / 0.12);
    const baseWidth = effect.kind === "flamethrower" || effect.kind === "artillery"
      ? Math.max(2, tile * 0.16)
      : Math.max(1, tile * 0.07);
    if (quality.lighting) {
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = alpha * 0.36;
      ctx.strokeStyle = color;
      ctx.lineWidth = baseWidth * 2.4;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      ctx.restore();
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = baseWidth;
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  function drawLightingLayer(world, visible, structureSeen, cellLive, fogEnabled, tile) {
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    const GLOW_SPEC = {
      thermalPlant: { r: 1.45, inner: "rgba(255, 146, 56, 0.22)", activeOnly: true },
      nuclearPlant: { r: 1.75, inner: "rgba(130, 240, 165, 0.24)", activeOnly: true },
      researchLab:  { r: 1.2,  inner: "rgba(128, 225, 195, 0.18)", activeOnly: false },
      empGun:       { r: 1.25, inner: "rgba(195, 160, 255, 0.2)",  activeOnly: false },
      shieldGen:    { r: 1.5,  inner: "rgba(96, 226, 255, 0.22)",  activeOnly: true },
      hq:           { r: 1.35, inner: "rgba(240, 190, 95, 0.12)",  activeOnly: false }
    };
    for (const s of world.structures) {
      const spec = GLOW_SPEC[s.type];
      if (!spec || s.hp <= 0 || !visible(s.x, s.y) || !structureSeen(s)) continue;
      if (spec.activeOnly && s.blockedReason) continue;
      const gx = camera.x + (s.x + 0.5) * tile;
      const gy = camera.y + (s.y + 0.5) * tile;
      const radius = tile * spec.r;
      const grad = ctx.createRadialGradient(gx, gy, 0, gx, gy, radius);
      grad.addColorStop(0, s.type === "hq" && s.owner === "rival" ? "rgba(181, 126, 220, 0.16)" : s.type === "hq" && s.owner === "enemy" ? "rgba(224, 98, 74, 0.16)" : spec.inner);
      grad.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(gx, gy, radius, 0, Math.PI * 2);
      ctx.fill();
    }
    for (const e of world.effects || []) {
      const seen = !fogEnabled || (e.kind === "burst" ? cellLive(e.x, e.y) : cellLive(e.x2, e.y2));
      if (!seen) continue;
      const ex = e.kind === "burst" ? e.x : e.x2;
      const ey = e.kind === "burst" ? e.y : e.y2;
      const gx = camera.x + (ex + 0.5) * tile;
      const gy = camera.y + (ey + 0.5) * tile;
      const radius = tile * (e.kind === "burst" ? 1.5 : 0.75);
      const grad = ctx.createRadialGradient(gx, gy, 0, gx, gy, radius);
      grad.addColorStop(0, "rgba(255, 200, 110, 0.25)");
      grad.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(gx, gy, radius, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function stepAndDrawParticles(world, visible, structureSeen, cellLive, fogEnabled, tile, dt) {
    // 1. 運作中工廠／電廠煙囪冒出淡淡飄煙
    const SMOKE_TYPES = new Set(["thermalPlant", "nuclearPlant", "steelworks", "batteryFactory", "alloyFactory"]);
    if (particles.length < MAX_PARTICLES && Math.random() < 0.35) {
      for (const s of world.structures) {
        if (particles.length >= MAX_PARTICLES) break;
        if (!SMOKE_TYPES.has(s.type) || s.hp <= 0 || s.blockedReason || !visible(s.x, s.y) || !structureSeen(s)) continue;
        if (Math.random() > 0.22) continue;
        particles.push({
          kind: "smoke",
          x: s.x + 0.65 + (Math.random() - 0.5) * 0.14,
          y: s.y + 0.18,
          vx: 0.12 + Math.random() * 0.18,
          vy: -0.45 - Math.random() * 0.35,
          r: 0.12 + Math.random() * 0.12,
          ttl: 1.15,
          maxTtl: 1.15,
          color: s.type === "nuclearPlant" ? "#b7f0c7" : "#b8c2be"
        });
      }
    }
    // 2. 新戰火與爆炸生成火花破片
    for (const e of world.effects || []) {
      if (seenEffects.has(e)) continue;
      seenEffects.add(e);
      const seen = !fogEnabled || (e.kind === "burst" ? cellLive(e.x, e.y) : cellLive(e.x2, e.y2));
      if (!seen) continue;
      const sx = e.kind === "burst" ? e.x + 0.5 : e.x2 + 0.5;
      const sy = e.kind === "burst" ? e.y + 0.5 : e.y2 + 0.5;
      const count = e.kind === "burst" ? 5 : 2;
      for (let i = 0; i < count && particles.length < MAX_PARTICLES; i++) {
        const ang = Math.random() * Math.PI * 2;
        const spd = 0.8 + Math.random() * 2.2;
        particles.push({
          kind: "spark",
          x: sx, y: sy,
          vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd,
          r: 0.08 + Math.random() * 0.07,
          ttl: 0.38, maxTtl: 0.38,
          color: e.color || EFFECT_COLORS[e.kind] || "#ffd066"
        });
      }
    }
    // 3. 更新並繪製粒子
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.ttl -= dt;
      if (p.ttl <= 0) {
        particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.kind === "smoke") p.r += dt * 0.14;
      if (fogEnabled && !cellLive(Math.floor(p.x), Math.floor(p.y)) && p.kind === "spark") continue;
      const ratio = p.ttl / p.maxTtl;
      const px = camera.x + p.x * tile;
      const py = camera.y + p.y * tile;
      ctx.save();
      ctx.globalAlpha = p.kind === "smoke" ? ratio * 0.32 : ratio * 0.9;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(px, py, Math.max(1.2, p.r * tile), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  function drawEnemyCompass(world, tile, cellLive, fogEnabled) {
    const now = performance.now();
    if (radarPing && radarPing.until > now) {
      const progress = 1 - (radarPing.until - now) / 4200;
      const px = camera.x + (radarPing.x + 0.5) * tile;
      const py = camera.y + (radarPing.y + 0.5) * tile;
      const pulse = (progress * 3) % 1;
      ctx.save();
      ctx.strokeStyle = radarPing.color || "#ff7355";
      ctx.globalAlpha = Math.max(0.15, 1 - pulse);
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(px, py, tile * (0.7 + pulse * 2.2), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    } else if (radarPing) {
      radarPing = null;
    }

    if (world.tutorial || world.winner) return;
    const hqs = world.structures.filter(s => s.type === "hq" && isHostile("player", s.owner) && s.hp > 0);
    if (!hqs.length) return;
    const playerHq = world.structures.find(s => s.id === "hq-player" && s.hp > 0);
    const cx0 = cssWidth / 2;
    const cy0 = cssHeight / 2;
    const padLeft = 28;
    const padRight = Math.max(padLeft + 40, cssWidth - 82);
    const padTop = 44;
    const padBottom = Math.max(padTop + 40, cssHeight - 36);

    for (const hq of hqs) {
      const hx = camera.x + (hq.x + 0.5) * tile;
      const hy = camera.y + (hq.y + 0.5) * tile;
      const hidden = fogEnabled && !cellLive(hq.x, hq.y);
      const offscreen = hx < padLeft || hx > padRight || hy < padTop || hy > padBottom;
      if (!hidden && !offscreen) continue;
      const dx = hx - cx0;
      const dy = hy - cy0;
      const len = Math.hypot(dx, dy);
      if (len < 1) continue;
      const ux = dx / len;
      const uy = dy / len;
      let t = Infinity;
      if (ux > 1e-6) t = Math.min(t, (padRight - cx0) / ux);
      else if (ux < -1e-6) t = Math.min(t, (padLeft - cx0) / ux);
      if (uy > 1e-6) t = Math.min(t, (padBottom - cy0) / uy);
      else if (uy < -1e-6) t = Math.min(t, (padTop - cy0) / uy);
      const px = Math.max(padLeft, Math.min(padRight, cx0 + ux * t));
      const py = Math.max(padTop, Math.min(padBottom, cy0 + uy * t));
      const color = hq.owner === "rival" ? PALETTE.rival : "#e0624a";
      const refX = playerHq ? playerHq.x : hq.x;
      const refY = playerHq ? playerHq.y : hq.y;
      const dist = Math.round(Math.hypot(hq.x - refX, hq.y - refY));
      const ang = Math.atan2(dy, dx);

      ctx.save();
      ctx.translate(px, py);
      ctx.save();
      ctx.rotate(ang);
      ctx.beginPath();
      ctx.moveTo(9, 0);
      ctx.lineTo(-6, -6);
      ctx.lineTo(-3, 0);
      ctx.lineTo(-6, 6);
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = "#0e1210";
      ctx.stroke();
      ctx.restore();

      ctx.font = '700 11px "Noto Sans TC", sans-serif';
      ctx.textAlign = ux > 0.25 ? "right" : ux < -0.25 ? "left" : "center";
      ctx.textBaseline = "middle";
      const labelX = ux > 0.25 ? -13 : ux < -0.25 ? 13 : 0;
      const labelY = uy > 0.5 ? -13 : uy < -0.5 ? 13 : 0;
      ctx.fillStyle = "rgba(10,14,12,0.78)";
      ctx.fillText(String(dist), labelX + 1, labelY + 1);
      ctx.fillStyle = color;
      ctx.fillText(String(dist), labelX, labelY);
      ctx.restore();
    }
  }

  function screenToCell(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const tile = tileSize();
    return { x: Math.floor((clientX - rect.left - camera.x) / tile), y: Math.floor((clientY - rect.top - camera.y) / tile) };
  }

  function screenRectToCellBounds(rect) {
    const a = screenToCell(rect.left, rect.top);
    const b = screenToCell(rect.right, rect.bottom);
    return { minX: Math.min(a.x, b.x), maxX: Math.max(a.x, b.x), minY: Math.min(a.y, b.y), maxY: Math.max(a.y, b.y) };
  }

  function panBy(dx, dy) {
    camera.x += dx;
    camera.y += dy;
    clampCamera();
    invalidate();
  }

  function zoomAt(clientX, clientY, factor) {
    const rect = canvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const beforeX = (sx - camera.x) / camera.zoom;
    const beforeY = (sy - camera.y) / camera.zoom;
    camera.zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, camera.zoom * factor));
    camera.x = sx - beforeX * camera.zoom;
    camera.y = sy - beforeY * camera.zoom;
    clampCamera();
    invalidate();
  }

  function zoomCenter(factor) {
    const rect = canvas.getBoundingClientRect();
    zoomAt(rect.left + rect.width / 2, rect.top + rect.height / 2, factor);
  }

  return {
    draw, resize, setQuality, invalidate, consumeDirty, screenToCell, screenRectToCellBounds,
    panBy, zoomAt, zoomCenter, centerOn, focusOn,
    fitToView: world => { fitToView(world); invalidate(); },
    setSelectionRect(rect) { selectionRect = rect; invalidate(); },
    clearSelectionRect() { if (selectionRect) { selectionRect = null; invalidate(); } },
    setHoverCell(cell) {
      if (hoverCell?.x === cell?.x && hoverCell?.y === cell?.y) return;
      hoverCell = cell; invalidate();
    },
    setBuildPreview(preview) { buildPreview = preview; invalidate(); },
    setRadarPing(ping) { radarPing = ping; invalidate(); },
    hasActivePing: () => Boolean(radarPing && radarPing.until > performance.now()),
    hasParticles: () => particles.length > 0 || Boolean(quality.particles),
    getZoom: () => camera.zoom,
    getPixelRatio: () => pixelRatio,
    getViewCellBounds: () => {
      const tile = tileSize();
      return {
        minX: Math.floor(-camera.x / tile),
        maxX: Math.ceil((cssWidth - camera.x) / tile),
        minY: Math.floor(-camera.y / tile),
        maxY: Math.ceil((cssHeight - camera.y) / tile)
      };
    }
  };
}
