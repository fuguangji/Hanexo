import { CHUNK_SIZE } from "../data/map.js";
import { computeVisibleSet, isCellExplored } from "../simulation/vision.js";

const TERRAIN_COLORS = {
  plain: "#2a3531",
  rough: "#3b433e",
  water: "#18333a"
};
const OWNER_COLORS = {
  player: "#e8a23c",
  enemy: "#e0624a",
  rival: "#b57edc",
  neutral: "#a39f92"
};

/** 根據已探索／已知實體計算小地圖涵蓋的世界格網範圍，並維持指定長寬比。 */
export function computeMinimapBounds(world, aspect = 176 / 132, viewBounds = null) {
  let minX = 0;
  let maxX = 47;
  let minY = 0;
  let maxY = 31;
  const fogEnabled = Boolean(world.explored?.size);
  for (const s of world.structures || []) {
    if (s.hp <= 0) continue;
    if (fogEnabled && s.owner !== "player" && !s.seenByPlayer) continue;
    if (s.x < minX) minX = s.x;
    if (s.x > maxX) maxX = s.x;
    if (s.y < minY) minY = s.y;
    if (s.y > maxY) maxY = s.y;
  }
  for (const u of world.units || []) {
    if (u.hp <= 0 || u.owner !== "player") continue;
    if (u.x < minX) minX = u.x;
    if (u.x > maxX) maxX = u.x;
    if (u.y < minY) minY = u.y;
    if (u.y > maxY) maxY = u.y;
  }
  if (viewBounds) {
    minX = Math.min(minX, Math.floor(viewBounds.minX));
    maxX = Math.max(maxX, Math.ceil(viewBounds.maxX));
    minY = Math.min(minY, Math.floor(viewBounds.minY));
    maxY = Math.max(maxY, Math.ceil(viewBounds.maxY));
  }
  const pad = 6;
  minX -= pad;
  maxX += pad;
  minY -= pad;
  maxY += pad;
  let width = Math.max(64, maxX - minX + 1);
  let height = Math.max(48, maxY - minY + 1);
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  if (width / height < aspect) width = height * aspect;
  else height = width / aspect;
  return {
    minX: cx - width / 2,
    maxX: cx + width / 2,
    minY: cy - height / 2,
    maxY: cy + height / 2,
    width,
    height
  };
}

/** 依戰爭迷霧規則篩選小地圖可顯示的礦點、建築與單位（未進即時視野絕不洩漏敵軍動態）。 */
export function collectMinimapMarkers(world) {
  const fogEnabled = Boolean(world.explored?.size);
  const visible = fogEnabled ? computeVisibleSet(world, "player") : null;
  const nodes = (world.resourceNodes || []).filter(n => n.amount > 0 && (!fogEnabled || isCellExplored(world, n.x, n.y)));
  const structures = (world.structures || []).filter(s => s.hp > 0 && (
    !fogEnabled || s.owner === "player" || s.seenByPlayer || visible.has(`${s.x},${s.y}`)
  ));
  const units = (world.units || []).filter(u => u.hp > 0 && (
    !fogEnabled || u.owner === "player" || visible.has(`${u.x},${u.y}`)
  ));
  return { nodes, structures, units, visible };
}

function peekExistingCell(world, x, y) {
  const cx = Math.floor(x / CHUNK_SIZE);
  const cy = Math.floor(y / CHUNK_SIZE);
  const chunk = world.chunks?.get(`${cx},${cy}`);
  if (!chunk) return null;
  const lx = x - cx * CHUNK_SIZE;
  const ly = y - cy * CHUNK_SIZE;
  return chunk.cells?.[ly]?.[lx] || null;
}

/** 建立可點擊跳鏡、拖曳平移與右鍵派兵的互動式小地圖元件。 */
export function createMinimap({ canvas, wrap, toggleBtn, getWorld, getRenderer, onUserView, onCommand }) {
  const ctx = canvas?.getContext("2d");
  const offscreen = typeof document !== "undefined" ? document.createElement("canvas") : null;
  const offCtx = offscreen?.getContext("2d") || null;
  let lastBackdropStamp = 0;
  let lastExploredSize = -1;
  let lastChunksSize = -1;
  let lastSeed = -1;
  let lastBoundsKey = "";
  let currentBounds = null;
  let dragging = false;
  let collapsed = false;
  let ping = null;

  function setCollapsed(next) {
    collapsed = Boolean(next);
    if (wrap) wrap.classList.toggle("is-collapsed", collapsed);
    if (toggleBtn) {
      toggleBtn.textContent = collapsed ? "+" : "−";
      toggleBtn.setAttribute("aria-expanded", String(!collapsed));
      toggleBtn.title = collapsed ? "展開戰術小地圖" : "收合戰術小地圖";
    }
  }

  function redrawBackdrop(world, bounds, w, h) {
    if (!offscreen || !offCtx) return;
    if (offscreen.width !== w || offscreen.height !== h) {
      offscreen.width = w;
      offscreen.height = h;
    }
    offCtx.fillStyle = "#0a0e0d";
    offCtx.fillRect(0, 0, w, h);
    const fogEnabled = Boolean(world.explored?.size);
    const step = Math.max(1, Math.ceil(Math.max(bounds.width / w, bounds.height / h)));
    const sx = w / bounds.width;
    const sy = h / bounds.height;
    const startX = Math.floor(bounds.minX);
    const endX = Math.ceil(bounds.maxX);
    const startY = Math.floor(bounds.minY);
    const endY = Math.ceil(bounds.maxY);

    for (let y = startY; y <= endY; y += step) {
      const py = (y - bounds.minY) * sy;
      const ph = Math.max(1, Math.ceil(step * sy));
      for (let x = startX; x <= endX; x += step) {
        if (fogEnabled && !isCellExplored(world, x, y)) continue;
        const cell = peekExistingCell(world, x, y);
        if (!cell) continue;
        offCtx.fillStyle = TERRAIN_COLORS[cell.terrain] || TERRAIN_COLORS.plain;
        offCtx.fillRect((x - bounds.minX) * sx, py, Math.max(1, Math.ceil(step * sx)), ph);
      }
    }
  }

  function clientToCell(clientX, clientY) {
    if (!canvas || !currentBounds) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const rx = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const ry = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
    return {
      x: Math.round(currentBounds.minX + rx * currentBounds.width),
      y: Math.round(currentBounds.minY + ry * currentBounds.height)
    };
  }

  function panToEvent(event) {
    const renderer = getRenderer?.();
    const cell = clientToCell(event.clientX, event.clientY);
    if (!renderer || !cell) return;
    renderer.centerOn(cell.x + 0.5, cell.y + 0.5);
    onUserView?.();
  }

  if (toggleBtn) {
    toggleBtn.addEventListener("click", () => setCollapsed(!collapsed));
  }

  if (canvas) {
    canvas.addEventListener("pointerdown", event => {
      if (collapsed) return;
      if (event.button === 2) {
        event.preventDefault();
        const cell = clientToCell(event.clientX, event.clientY);
        if (cell) onCommand?.(cell.x, cell.y);
        return;
      }
      if (event.button !== 0) return;
      dragging = true;
      canvas.setPointerCapture?.(event.pointerId);
      panToEvent(event);
    });
    canvas.addEventListener("pointermove", event => {
      if (!dragging) return;
      panToEvent(event);
    });
    const endDrag = event => {
      if (!dragging) return;
      dragging = false;
      if (canvas.hasPointerCapture?.(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    };
    canvas.addEventListener("pointerup", endDrag);
    canvas.addEventListener("pointercancel", endDrag);
    canvas.addEventListener("contextmenu", event => event.preventDefault());
  }

  function draw(world, now = performance.now()) {
    if (!ctx || !canvas || !world || collapsed) return;
    const w = canvas.width;
    const h = canvas.height;
    const renderer = getRenderer?.();
    const viewBounds = renderer?.getViewCellBounds?.() || null;
    const bounds = computeMinimapBounds(world, w / h, viewBounds);
    currentBounds = bounds;
    const boundsKey = `${Math.round(bounds.minX)}:${Math.round(bounds.minY)}:${Math.round(bounds.width)}:${Math.round(bounds.height)}`;
    const exploredSize = world.explored?.size || 0;
    const chunksSize = world.chunks?.size || 0;

    if (
      lastSeed !== world.seed ||
      lastBoundsKey !== boundsKey ||
      lastExploredSize !== exploredSize ||
      lastChunksSize !== chunksSize ||
      now - lastBackdropStamp >= 600
    ) {
      redrawBackdrop(world, bounds, w, h);
      lastSeed = world.seed;
      lastBoundsKey = boundsKey;
      lastExploredSize = exploredSize;
      lastChunksSize = chunksSize;
      lastBackdropStamp = now;
    }

    if (offscreen) ctx.drawImage(offscreen, 0, 0);
    else {
      ctx.fillStyle = "#0a0e0d";
      ctx.fillRect(0, 0, w, h);
    }

    const sx = w / bounds.width;
    const sy = h / bounds.height;
    const { nodes, structures, units } = collectMinimapMarkers(world);

    for (const node of nodes) {
      ctx.fillStyle = node.type === "rareMetal" ? "#d6a24f" : "#80939e";
      const x = (node.x - bounds.minX) * sx;
      const y = (node.y - bounds.minY) * sy;
      ctx.fillRect(x - 1, y - 1, 2.2, 2.2);
    }

    for (const s of structures) {
      const size = s.type === "hq" ? 5 : s.type === "outpost" ? 3.8 : 2.6;
      const x = (s.x + 0.5 - bounds.minX) * sx - size / 2;
      const y = (s.y + 0.5 - bounds.minY) * sy - size / 2;
      ctx.fillStyle = OWNER_COLORS[s.owner] || OWNER_COLORS.neutral;
      ctx.fillRect(x, y, size, size);
      if (s.type === "hq") {
        ctx.strokeStyle = "#0d1210";
        ctx.lineWidth = 1;
        ctx.strokeRect(x, y, size, size);
      }
    }

    for (const u of units) {
      const x = (u.x + 0.5 - bounds.minX) * sx;
      const y = (u.y + 0.5 - bounds.minY) * sy;
      ctx.fillStyle = u.owner === "player" ? "#8fe3a0" : (u.owner === "rival" ? "#d4a6f7" : "#ff755d");
      ctx.fillRect(x - 1.2, y - 1.2, 2.4, 2.4);
    }

    if (ping && ping.until > now) {
      const progress = 1 - (ping.until - now) / 4200;
      const px = (ping.x + 0.5 - bounds.minX) * sx;
      const py = (ping.y + 0.5 - bounds.minY) * sy;
      ctx.strokeStyle = ping.color || "#ee6a2c";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(px, py, 3 + (progress * 10) % 10, 0, Math.PI * 2);
      ctx.stroke();
    } else if (ping && ping.until <= now) {
      ping = null;
    }

    if (viewBounds) {
      const vx = (viewBounds.minX - bounds.minX) * sx;
      const vy = (viewBounds.minY - bounds.minY) * sy;
      const vw = Math.max(6, (viewBounds.maxX - viewBounds.minX) * sx);
      const vh = Math.max(5, (viewBounds.maxY - viewBounds.minY) * sy);
      ctx.strokeStyle = "rgba(255, 240, 196, 0.88)";
      ctx.lineWidth = 1.2;
      ctx.strokeRect(vx, vy, vw, vh);
    }
  }

  return {
    draw,
    setCollapsed,
    setPing(next) { ping = next; },
    invalidateBackdrop() { lastBackdropStamp = 0; lastBoundsKey = ""; }
  };
}
