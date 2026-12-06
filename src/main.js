import {
  createWorld, advanceWorld, issueMove, startScoutMission, selectAt, selectUnitsInRect, selectSameKindInBounds,
  assignControlGroup, selectControlGroup, getControlGroupsSummary,
  enableDefaultAutoRoute, buildAt, checkBuild, getWorldStats, getHQ, getBuildingDefinitions, getResourceDefinitions
} from "./simulation/world.js";
import { DEFAULT_SEED, formatSeed, parseSeed } from "./data/map.js";
import { aiDifficultySpec } from "./simulation/ai.js";
import { createSfxEngine } from "./audio/sfx.js";
import { isCellExplored, isCellVisible } from "./simulation/vision.js";
import { createRenderer } from "./render/renderer.js";
import { createMinimap } from "./ui/minimap.js";
import { createInputController } from "./input/controller.js";
import { createInspector } from "./ui/inspector.js";
import { createTechPanel } from "./ui/tech-panel.js";
import { buildingLockReason, isBuildingUnlocked } from "./simulation/tech.js";
import { createBuildMenu } from "./ui/build-menu.js";
import { isHostile, trainUnit, launchSortie } from "./simulation/combat.js";
import { FIXED_STEP_MS, advanceClock, formatSpeed, stepSpeed } from "./simulation/clock.js";
import { createTutorial, reportTutorialEvent } from "./simulation/tutorial.js";
import { createTutorialPanel } from "./ui/tutorial-panel.js";
import { createSettingsDialog } from "./ui/settings-dialog.js";
import { createSaveDialog } from "./ui/save-dialog.js";
import { el, formatAmount, formatTime } from "./ui/dom.js";
import { icon } from "./ui/icons.js";
import { HOTKEYS, PAN_KEYS, matchHotkey, slotFromEvent } from "./ui/hotkeys.js";
import { buildAccountUrl, connectAccount, describeAccount } from "./account/account.js";
import {
  LEVELS, PRESETS, loadSettings, saveSettings, detectLevel, effectiveQuality, pixelRatioFor, createQualityGovernor
} from "./settings/graphics.js";

const HUD_INTERVAL_MS = 400;
const IDLE_REDRAW_MS = 500;

const $ = selector => document.querySelector(selector);
const canvas = $("#game-canvas");
const homeScreen = $("#home-screen");
const gameScreen = $("#game-screen");
const pauseBadge = $("#pause-badge");
const drawerHint = $("#drawer-hint");
const notice = $("#notice");
// 把標記為 data-icon 的占位元素換成 SVG 圖示。
document.querySelectorAll("[data-icon]").forEach(holder => holder.replaceWith(icon(holder.dataset.icon, 20)));
const pauseButton = $("#pause-button");
const clockState = $("#clock-state");
const moveModeButton = $("#move-mode");
const attackMoveButton = $("#attack-move-mode");
const attackAlertButton = $("#attack-alert");
const enemyRadarButton = $("#enemy-radar");
const enemyRadarText = $("#enemy-radar-text");
const sfxToggleButton = $("#sfx-toggle");
const sidePanel = $("#side-panel");
const gameLayout = $(".game-layout");
const moreMenu = $("#more-menu");
const dockMove = $("#dock-move");
const seedInput = $("#seed-input");
const squadBar = $("#squad-bar");
const PANEL_KEY = "hanexo.panelOpen";
const techDialog = $("#tech-dialog");
const helpDialog = $("#help-dialog");
const saveDialogEl = $("#save-dialog");

// ---------- 狀態 ----------
let world = null;
let renderer = null;
let input = null;
let paused = false;
let speed = 1;
let buildMode = null;
let moveMode = false;
let attackMoveMode = false;
let sortieTarget = null;
let resultDismissed = false;
let lastTapUnit = null;
let lastAttackAt = null;
let alertHideTimer = 0;
let hover = null;
const sfx = createSfxEngine();
let session = 0;
let tutorialMode = false;
let multiEnemyMode = false;
let threeWayMode = false;
let endlessMode = false;
let epicMode = false;
let difficultyMode = "normal";
let seedText = formatSeed(DEFAULT_SEED);
let radarIndex = 0;
let lastFrame = 0;
let lastDraw = 0;
let accumulator = 0;
let hudAccumulator = 0;
let noticeTimer = 0;
let resourceSignature = "";
let squadSignature = "";
let lastGroupCall = { slot: 0, at: 0 };
let fpsFrames = 0;
let fpsStamp = 0;
let measuredFps = 0;
let fpsAnimating = false;

const minimap = createMinimap({
  canvas: $("#minimap-canvas"),
  wrap: $("#minimap-wrap"),
  toggleBtn: $("#minimap-toggle"),
  getWorld: () => world,
  getRenderer: () => renderer,
  onUserView,
  onCommand: (x, y) => handleMinimapCommand(x, y)
});

// ---------- 畫質 ----------
let settings = loadSettings();
let autoLevel = detectLevel({ reducedMotion: matchMedia("(prefers-reduced-motion: reduce)").matches });
const governor = createQualityGovernor({
  level: autoLevel,
  onChange: level => { autoLevel = level; applyQuality(); showNotice(`幀率偏低，已自動降為「${PRESETS[level].label}」畫質。`); }
});
let quality = effectiveQuality(settings, autoLevel);

function applyQuality() {
  quality = effectiveQuality(settings, autoLevel);
  if (renderer) { renderer.setQuality(quality); resizeCanvas(); }
  $("#fps-readout").hidden = !quality.showFps;
}

const settingsDialog = createSettingsDialog({
  dialog: $("#settings-dialog"),
  getSettings: () => settings,
  onChange: next => {
    settings = next;
    saveSettings(settings);
    if (settings.preset === "auto") { autoLevel = detectLevel(); governor.reset(autoLevel); }
    applyQuality();
  },
  getLive: () => ({
    levelLabel: settings.preset === "auto" ? `自動（${PRESETS[LEVELS.includes(quality.level) ? quality.level : "high"].label}）` : quality.level === "custom" ? "自訂" : PRESETS[quality.level].label,
    pixelRatio: pixelRatioFor(quality, window.devicePixelRatio || 1),
    fps: world ? measuredFps : 0
  })
});

// ---------- 帳號 ----------
const accountButton = $("#account-button");
const account = connectAccount({
  onChange: state => {
    const view = describeAccount(state);
    accountButton.replaceChildren(icon(view.signedIn ? "user" : "login", 20));
    accountButton.setAttribute("aria-label", view.label);
    accountButton.title = view.title;
    accountButton.disabled = view.busy;
    accountButton.dataset.signedIn = String(view.signedIn);
  }
});
accountButton.addEventListener("click", () => window.location.assign(buildAccountUrl(window.location.href)));
window.addEventListener("pagehide", () => account.stop());

// ---------- 通知與訊息 ----------
function showNotice(text, durationMs = 2800) {
  notice.textContent = text;
  notice.classList.add("visible");
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => notice.classList.remove("visible"), durationMs);
}

// ---------- 建造選單 ----------
const buildMenu = createBuildMenu({ root: $("#build-menu"), onSelect: type => setBuildMode(type) });

// ---------- 檢視器 ----------
const inspector = createInspector({
  root: $("#inspector"),
  card: $("#info-card"),
  title: $("#info-title"),
  transferSection: $("#transfer-section"),
  transferForm: $("#transfer-form"),
  getWorld: () => world,
  notify: showNotice,
  onWorldChange: kind => { if (typeof kind === "string") sfx.play(kind); updateHud(true); renderer?.invalidate(); },
  onStartTargetSortie: (baseId, kind, label) => {
    sortieTarget = { baseId, kind, label };
    buildMode = null;
    moveMode = false;
    updateControls();
    updateBuildPreview();
    showNotice(`請點擊地圖選擇「${label}」出擊／偵察目標（Esc 取消）`);
  },
  onClose: () => clearSelection()
});

const tutorialPanel = createTutorialPanel({
  root: $("#tutorial-card"),
  getWorld: () => world,
  onExit: () => returnHome()
});
const tutorialEvent = event => { if (tutorialMode && reportTutorialEvent(world, event)) tutorialPanel.refresh(); };

const saveDialog = createSaveDialog({
  dialog: saveDialogEl,
  getWorld: () => world,
  onLoadWorld: nextWorld => startGame({ tutorial: Boolean(nextWorld.tutorial), multiEnemy: Boolean(nextWorld.multiEnemy), loadedWorld: nextWorld }),
  notify: showNotice
});

const techPanel = createTechPanel({
  root: $("#tech-root"),
  getWorld: () => world,
  notify: showNotice,
  onWorldChange: kind => { if (typeof kind === "string") sfx.play(kind); updateHud(true); renderer?.invalidate(); },
  isOpen: () => techDialog.open
});
// 科技樹與快捷鍵說明以對話框呈現，不佔用側欄。
function openDialog(dialog) {
  if (!dialog.open) dialog.showModal();
  if (dialog === techDialog) techPanel.refresh(true);
}
$("#tech-open").addEventListener("click", () => openDialog(techDialog));
$("#save-open").addEventListener("click", () => saveDialog.open());
$("#help-open").addEventListener("click", () => openDialog(helpDialog));
document.querySelectorAll("[data-close-dialog]").forEach(button => button.addEventListener("click", () => button.closest("dialog").close()));
[techDialog, helpDialog, saveDialogEl].forEach(dialog => dialog.addEventListener("click", event => { if (event.target === dialog) dialog.close(); }));
$("#help-body").append(...helpContent());
function helpContent() {
  const groups = [...new Set(HOTKEYS.map(item => item.group))];
  return groups.flatMap(group => [
    el("p", "sub-label", group),
    ...HOTKEYS.filter(item => item.group === group).map(item => {
      const row = el("p", "help-row");
      row.append(el("kbd", "key-cap", item.show), el("span", "", item.label));
      return row;
    })
  ]);
}

// ---------- 遊戲流程 ----------
function startGame({ tutorial = false, multiEnemy = false, threeWay = false, endless = false, epic = epicMode, difficulty = difficultyMode, seed = seedInput?.value || DEFAULT_SEED, loadedWorld = null } = {}) {
  session += 1;
  const id = session;
  tutorialMode = tutorial;
  multiEnemyMode = loadedWorld ? Boolean(loadedWorld.multiEnemy) : Boolean(multiEnemy);
  threeWayMode = loadedWorld ? Boolean(loadedWorld.threeWay) : Boolean(threeWay);
  endlessMode = loadedWorld ? Boolean(loadedWorld.endless) : Boolean(endless);
  epicMode = loadedWorld ? Boolean(loadedWorld.epic) : Boolean(epic);
  difficultyMode = loadedWorld ? (loadedWorld.difficulty || "normal") : difficulty;
  const resolvedSeed = loadedWorld ? loadedWorld.seed : parseSeed(seed);
  seedText = formatSeed(resolvedSeed);
  world = loadedWorld || createWorld({ enemyAI: !tutorial, multiEnemy: multiEnemyMode, threeWay: threeWayMode, endless: endlessMode, epic: epicMode, difficulty: difficultyMode, seed: resolvedSeed });
  if (tutorial && !world.tutorial) createTutorial(world);
  renderer = createRenderer(canvas);
  renderer.setQuality(quality);
  paused = false; speed = 1; buildMode = null; moveMode = false; attackMoveMode = false; sortieTarget = null;
  resultDismissed = Boolean(world.sandboxContinue);
  lastTapUnit = null; lastAttackAt = null; hover = null; radarIndex = 0; lastGroupCall = { slot: 0, at: 0 };
  minimap.invalidateBackdrop();
  minimap.setPing(null);
  $("#result-banner").hidden = true;
  attackAlertButton.hidden = true;
  enemyRadarButton.hidden = true;
  $("#world-meta-readout").textContent = tutorial ? "教學訓練場" : `${aiDifficultySpec(world.difficulty).label} · ${formatSeed(world.seed)}`;
  accumulator = hudAccumulator = lastFrame = lastDraw = 0;
  resourceSignature = "";
  squadSignature = "";
  input?.dispose();
  input = createInputController({
    canvas, getRenderer: () => renderer, isMoveMode: () => moveMode || attackMoveMode,
    handlers: {
      onTap: (x, y, additive) => handleTap(x, y, additive),
      onBoxSelect: (rect, additive) => handleBoxSelect(rect, additive),
      onCommand: (x, y, options) => handleCommand(x, y, options),
      onHover: (x, y) => handleHover(x, y),
      onViewChange: onUserView
    }
  });
  homeScreen.hidden = true;
  gameScreen.hidden = false;
  document.body.classList.add("in-game");
  setPanel(isMobileLayout() ? false : readPanelPreference(), { remember: false });
  closeMoreMenu();
  resizeCanvas();
  setStartView();
  // 面板與工具列的版面在下一幀才會穩定，再校正一次起始視角。
  requestAnimationFrame(() => { if (renderer && id === session) { resizeCanvas(); setStartView(); updateZoomReadout(); } });
  updateControls();
  updateHud(true);
  updateSquadBar(true);
  inspector.refresh(true);
  tutorialPanel.refresh(true);
  requestAnimationFrame(timestamp => frame(timestamp, session));
}

// 寬螢幕直接顯示整張地圖；窄螢幕整張地圖會小到看不清單位，改為聚焦總部並放大。
function setStartView() {
  renderer.fitToView(world);
  if (renderer.getZoom() < 0.6) {
    const hq = getHQ(world);
    renderer.focusOn(hq.x + 4, hq.y, 0.75);
  }
}

function returnHome() {
  session += 1;
  input?.dispose();
  input = null;
  world = null; renderer = null; buildMode = null; moveMode = false; attackMoveMode = false; sortieTarget = null; resultDismissed = false; lastTapUnit = null; lastAttackAt = null; tutorialMode = false;
  minimap.setPing(null);
  squadBar.hidden = true;
  squadBar.replaceChildren();
  $("#result-banner").hidden = true;
  attackAlertButton.hidden = true;
  enemyRadarButton.hidden = true;
  tutorialPanel.hide();
  gameScreen.hidden = true;
  homeScreen.hidden = false;
  document.body.classList.remove("in-game");
  closeMoreMenu();
}

function resizeCanvas() {
  if (!renderer) return;
  renderer.resize(pixelRatioFor(quality, window.devicePixelRatio || 1));
}

function frame(timestamp, id) {
  if (id !== session || !world || !renderer) return;
  const delta = lastFrame ? Math.min(timestamp - lastFrame, 250) : 0;
  lastFrame = timestamp;

  if (!paused) {
    // 落後太多時（切分頁、低階裝置）丟棄多餘時間，避免越追越慢。
    const tick = advanceClock(accumulator, delta, speed);
    accumulator = tick.accumulator;
    for (let i = 0; i < tick.steps; i++) advanceWorld(world, FIXED_STEP_MS / 1000);
    if (world.combatEvents?.length) {
      for (const ev of world.combatEvents) {
        if (ev.kind === "shoot" || ev.kind === "heavy" || ev.kind === "explode") sfx.play(ev.kind);
        else if (ev.kind === "scoutReport" && ev.report) {
          sfx.play("upgrade");
          const r = ev.report;
          const hp = r.hqHpPct !== null ? `、總部耐久 ${r.hqHpPct}%` : "";
          showNotice(`【偵察回報】座標 (${r.x}, ${r.y})：敵營建築 ${r.buildings} 座（防禦 ${r.defenses}）、敵軍 ${r.units} 支${hp}｜+3 技術點！`, 6500);
        } else if (ev.kind === "hqDown") {
          sfx.play("explode");
          showNotice(ev.endless
            ? `已擊破「${ev.label}」！剩餘 ${ev.remaining} 組（敵軍正從他處東山再起）｜+5 技術點！`
            : `已摧毀「${ev.label}」！剩餘敵方指揮部：${ev.remaining}｜+5 技術點！`, 4800);
        } else if (ev.kind === "hqRespawn") {
          sfx.play("alert");
          showNotice(`警報！「${ev.label}」於 (${ev.x}, ${ev.y}) 東山再起（場上敵營 ${ev.count}/${ev.max} 組）！`, 5200);
        } else if (ev.kind === "underAttack") {
          sfx.play("alert");
          lastAttackAt = { x: ev.x, y: ev.y };
          minimap.setPing({ x: ev.x, y: ev.y, color: "#e0624a", until: performance.now() + 4200 });
          attackAlertButton.hidden = false;
          clearTimeout(alertHideTimer);
          alertHideTimer = setTimeout(() => { attackAlertButton.hidden = true; }, 6500);
        }
      }
      world.combatEvents.length = 0;
    }
  }

  const frameBudget = quality.fpsCap ? 1000 / quality.fpsCap - 1 : 0;
  const due = timestamp - lastDraw >= frameBudget;
  const animating = !paused && (world.units.some(unit => unit.path.length || (unit.stepAge ?? 1) < 0.25) || (world.aircraft?.length > 0) || (world.transferOrders?.length > 0) || world.effects.length > 0 || renderer.hasActivePing?.() || renderer.hasParticles?.());
  const idleDue = timestamp - lastDraw >= IDLE_REDRAW_MS;
  if (due && (renderer.consumeDirty() || animating || idleDue)) {
    if (lastDraw && animating) governor.sample(timestamp - lastDraw, quality.fpsCap);
    lastDraw = timestamp;
    renderer.draw(world);
    minimap.draw(world, timestamp);
    fpsFrames += 1;
    fpsAnimating = fpsAnimating || animating;
  }
  if (timestamp - fpsStamp >= 1000) {
    // 閒置時只做低頻重繪，此時的數字沒有意義，改顯示待機。
    measuredFps = fpsAnimating ? Math.round(fpsFrames * 1000 / Math.max(1, timestamp - fpsStamp)) : 0;
    fpsFrames = 0; fpsStamp = timestamp; fpsAnimating = false;
    if (quality.showFps) $("#fps-readout").textContent = measuredFps ? `${measuredFps} FPS` : "待機";
  }

  hudAccumulator += delta;
  if (hudAccumulator >= HUD_INTERVAL_MS) {
    hudAccumulator = 0;
    updateHud();
    inspector.refresh();
    if (tutorialMode) tutorialPanel.refresh();
  }
  if (world.winner && !paused && !resultDismissed) {
    paused = true;
    updateControls();
  }
  const resultBanner = $("#result-banner");
  if (world.winner && !resultDismissed) {
    resultBanner.hidden = false;
    resultBanner.dataset.winner = world.winner;
    $("#result-title").textContent = world.winner === "player" ? "任務勝利！敵方總部已摧毀" : "戰線潰敗！我方總部已摧毀";
  } else if (!world.winner && !resultBanner.hidden) {
    resultBanner.hidden = true;
  }
  requestAnimationFrame(next => frame(next, id));
}

// ---------- 輸入意圖 ----------
function dispatchSortieAt(clientX, clientY) {
  if (!sortieTarget) return false;
  const cell = renderer.screenToCell(clientX, clientY);
  const res = launchSortie(world, sortieTarget.baseId, sortieTarget.kind, { x: cell.x, y: cell.y });
  const label = sortieTarget.label;
  sortieTarget = null;
  updateControls();
  if (!res.ok) showNotice(res.reason);
  else showNotice(`${label} 已升空飛往 (${cell.x}, ${cell.y})！`);
  renderer.invalidate();
  updateHud(true);
  inspector.refresh(true);
  return true;
}

function handleTap(clientX, clientY, additive) {
  if (dispatchSortieAt(clientX, clientY)) return;
  if (buildMode) return placeBuilding(clientX, clientY);
  const cell = renderer.screenToCell(clientX, clientY);
  const selected = selectAt(world, cell.x, cell.y, additive);
  if (!additive && selected?.type === "unit") {
    const now = performance.now();
    if (lastTapUnit && lastTapUnit.id === selected.entity.id && now - lastTapUnit.at < 380) {
      const n = selectSameKindInBounds(world, selected.entity.kind, renderer.getViewCellBounds());
      if (n > 1) showNotice(`已全選視窗內 ${n} 支同型單位`);
      lastTapUnit = null;
    } else {
      lastTapUnit = { id: selected.entity.id, at: now };
    }
  } else {
    lastTapUnit = null;
  }
  renderer.invalidate();
  inspector.refresh(true);
  updateSquadBar();
  syncTutorial();
}

function handleBoxSelect(rect, additive) {
  selectUnitsInRect(world, renderer.screenRectToCellBounds(rect), additive);
  renderer.invalidate();
  inspector.refresh(true);
  updateSquadBar();
  syncTutorial();
}

function handleMinimapCommand(cellX, cellY) {
  if (!world || world.winner) return;
  if (!world.selectedUnitIds.length) { showNotice("請先選取單位再從小地圖右鍵派兵。"); return; }
  const selectedUnits = world.units.filter(u => world.selectedUnitIds.includes(u.id));
  if (selectedUnits.length && selectedUnits.every(u => u.kind === "signalScout")) {
    if (startScoutMission(world, world.selectedUnitIds, cellX, cellY)) {
      sfx.play("click");
      showNotice(`通訊兵已出發偵察 (${cellX}, ${cellY})，掃描完成後將自動返航回報！`);
    } else showNotice("無法前往該偵察位置。");
  } else if (issueMove(world, world.selectedUnitIds, cellX, cellY, { attackMove: attackMoveMode })) {
    sfx.play("click");
    showNotice(`部隊正由小地圖調動至 (${cellX}, ${cellY})`);
  } else {
    showNotice("無法抵達該位置。");
  }
  renderer?.invalidate();
  syncTutorial();
}

function updateSquadBar(force = false) {
  if (!world) {
    squadBar.hidden = true;
    squadBar.replaceChildren();
    return;
  }
  const summary = getControlGroupsSummary(world);
  const sig = `${summary.map(g => `${g.slot}:${g.count}`).join("|")}|sel:${world.selectedUnitIds.join(",")}`;
  if (!force && sig === squadSignature) return;
  squadSignature = sig;
  if (!summary.length) {
    squadBar.hidden = true;
    squadBar.replaceChildren();
    return;
  }
  squadBar.hidden = false;
  const selectedSet = new Set(world.selectedUnitIds);
  const nodes = summary.map(group => {
    const active = selectedSet.size === group.ids.length && group.ids.every(id => selectedSet.has(id));
    const btn = el("button", `squad-pill${active ? " active" : ""}`);
    btn.type = "button";
    btn.title = `第 ${group.slot} 編隊（${group.count} 支）：左鍵選取、雙擊跳鏡、右鍵解除`;
    btn.append(el("kbd", "", String(group.slot)), el("span", "", `×${group.count}`));
    btn.addEventListener("click", () => activateControlGroup(group.slot));
    btn.addEventListener("contextmenu", event => {
      event.preventDefault();
      if (world?.controlGroups) delete world.controlGroups[String(group.slot)];
      updateSquadBar(true);
      showNotice(`已清除第 ${group.slot} 編隊`);
    });
    return btn;
  });
  squadBar.replaceChildren(...nodes);
}

function assignGroupHotkey(slot) {
  if (!world) return;
  const res = assignControlGroup(world, slot);
  updateSquadBar(true);
  showNotice(res.action === "set"
    ? `已將 ${res.count} 支單位設為第 ${slot} 編隊（Alt+${slot} 快速呼叫）`
    : `已清除第 ${slot} 編隊`);
}

function activateControlGroup(slot) {
  if (!world || !renderer) return;
  const res = selectControlGroup(world, slot);
  if (!res.ok) {
    showNotice(`第 ${slot} 編隊目前沒有單位。`);
    updateSquadBar(true);
    return;
  }
  const now = performance.now();
  if (lastGroupCall.slot === slot && now - lastGroupCall.at < 380 && res.center) {
    renderer.centerOn(res.center.x, res.center.y);
    onUserView();
  }
  lastGroupCall = { slot, at: now };
  renderer.invalidate();
  inspector.refresh(true);
  updateSquadBar(true);
  syncTutorial();
}

function handleCommand(clientX, clientY, options = {}) {
  if (!world || world.winner) return;
  if (options.cancel && (sortieTarget || buildMode)) {
    if (sortieTarget) {
      sortieTarget = null;
      updateControls();
      showNotice("已取消空襲指定。");
    } else if (buildMode) {
      setBuildMode(null);
      showNotice("已取消建造模式。");
    }
    renderer.invalidate();
    return;
  }
  if (dispatchSortieAt(clientX, clientY)) return;
  if (buildMode) { placeBuilding(clientX, clientY); return; }
  if (!world.selectedUnitIds.length) { showNotice("請先選取單位。"); return; }
  const cell = renderer.screenToCell(clientX, clientY);
  const selectedUnits = world.units.filter(u => world.selectedUnitIds.includes(u.id));
  if (selectedUnits.length && selectedUnits.every(u => u.kind === "signalScout")) {
    if (startScoutMission(world, world.selectedUnitIds, cell.x, cell.y)) {
      sfx.play("click");
      showNotice(`通訊兵已出發偵察 (${cell.x}, ${cell.y})，掃描完成後將自動返航回報！`);
    } else showNotice("無法前往該偵察位置。");
    renderer.invalidate();
    syncTutorial();
    return;
  }
  const enemyUnit = world.units.find(u => isHostile("player", u.owner) && u.x === cell.x && u.y === cell.y && isCellVisible(world, u.x, u.y));
  const enemyBuilding = !enemyUnit && world.structures.find(s => isHostile("player", s.owner) && s.x === cell.x && s.y === cell.y && (s.seenByPlayer || isCellVisible(world, s.x, s.y)));
  const foe = enemyUnit || enemyBuilding || null;
  if (foe) {
    if (issueMove(world, world.selectedUnitIds, cell.x, cell.y, { targetId: foe.id })) {
      sfx.play("click");
      showNotice(`鎖定集火：${foe.name || foe.label}！`);
    } else showNotice("無法接近該目標。");
  } else if (!issueMove(world, world.selectedUnitIds, cell.x, cell.y, { attackMove: attackMoveMode })) {
    showNotice("無法抵達該位置。");
  } else {
    sfx.play("click");
  }
  renderer.invalidate();
  syncTutorial();
}

function handleHover(clientX, clientY) {
  if (!renderer) return;
  hover = clientX === null ? null : renderer.screenToCell(clientX, clientY);
  renderer.setHoverCell(hover);
  updateBuildPreview();
}

function placeBuilding(clientX, clientY) {
  const cell = renderer.screenToCell(clientX, clientY);
  if (world.explored?.size && !isCellExplored(world, cell.x, cell.y)) {
    showNotice("只能建造在已探索的區域內！");
    return;
  }
  const result = buildAt(world, buildMode, cell.x, cell.y);
  if (!result.ok) { showNotice(result.reason); return; }
  sfx.play("build");
  if (!world.tutorial && enableDefaultAutoRoute(world, result.building.id).ok) {
    showNotice(`已建置「${result.building.label}」，並自動建立回送總部補給線！`);
  }
  setBuildMode(null);
  renderer.invalidate();
  updateHud(true);
  inspector.refresh(true);
  syncTutorial();
}

function updateBuildPreview() {
  if (!renderer) return;
  if (!buildMode || !hover) { renderer.setBuildPreview(null); return; }
  const explored = !world?.explored?.size || isCellExplored(world, hover.x, hover.y);
  renderer.setBuildPreview({ x: hover.x, y: hover.y, type: buildMode, valid: explored && checkBuild(world, buildMode, hover.x, hover.y).ok });
}

function setBuildMode(type) {
  if (world && type && !isBuildingUnlocked(world, type)) {
    showNotice(buildingLockReason(world, type));
    return;
  }
  buildMode = buildMode === type ? null : type;
  if (buildMode) { moveMode = false; attackMoveMode = false; sortieTarget = null; closePanelOnMobile(); }
  updateControls();
  updateBuildPreview();
}

function updateSfxButton() {
  const muted = sfx.isMuted();
  sfxToggleButton.querySelector("svg")?.replaceWith(icon(muted ? "soundOff" : "sound", 20));
  sfxToggleButton.setAttribute("aria-pressed", String(muted));
  sfxToggleButton.title = muted ? "目前靜音，點擊開啟音效（U）" : "音效開啟，點擊靜音（U）";
}

// ---------- 介面更新 ----------
function updateControls() {
  pauseButton.replaceChildren(icon(paused ? "play" : "pause", 20));
  pauseButton.setAttribute("aria-pressed", String(paused));
  pauseButton.setAttribute("aria-label", paused ? "繼續" : "暫停");
  pauseButton.title = paused ? "繼續（空白）" : "暫停（空白）";
  clockState.textContent = paused ? "已暫停" : "運行中";
  clockState.dataset.state = paused ? "paused" : "running";
  pauseBadge.hidden = !paused || Boolean(world?.winner);
  $("#speed-value").textContent = formatSpeed(speed);
  $("#speed-cycle-value").textContent = formatSpeed(speed);
  document.querySelectorAll("[data-speed]").forEach(button => {
    const active = Number(button.dataset.speed) === speed;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  });
  buildMenu.refresh(world ? (getHQ(world)?.inventory || {}) : {}, buildMode, world);
  $("#cancel-build").hidden = !buildMode;
  moveModeButton.classList.toggle("active", moveMode);
  moveModeButton.setAttribute("aria-pressed", String(moveMode));
  attackMoveButton.classList.toggle("active", attackMoveMode);
  attackMoveButton.setAttribute("aria-pressed", String(attackMoveMode));
  dockMove.classList.toggle("active", moveMode || attackMoveMode);
  dockMove.setAttribute("aria-pressed", String(moveMode || attackMoveMode));
  canvas.classList.toggle("building-cursor", Boolean(buildMode));
  canvas.classList.toggle("move-cursor", moveMode);
  canvas.classList.toggle("target-cursor", Boolean(sortieTarget) || attackMoveMode);
}

function updateZoomReadout() {
  if (renderer) $("#zoom-value").textContent = `${Math.round(renderer.getZoom() * 100)}%`;
}
/** 使用者主動操作鏡頭（拖曳、滾輪、按鈕、快捷鍵）；程式內部的視角校正不走這裡。 */
function onUserView() {
  updateZoomReadout();
  tutorialEvent("camera");
}
function syncTutorial() { if (tutorialMode) tutorialPanel.refresh(); }

function updateHud(force = false) {
  if (!world) return;
  const stats = getWorldStats(world);
  $("#unit-value").textContent = String(stats.playerUnits);
  const unitCell = $("#unit-value").closest(".stat-cell");
  if (unitCell) {
    unitCell.title = `我方單位（${stats.playerUnits} / 上限 ${stats.unitCap}，每座兵工廠 +6）`;
    const small = unitCell.querySelector("small");
    if (small) small.textContent = `單位 /${stats.unitCap}`;
  }
  $("#building-value").textContent = String(stats.buildings);
  $("#territory-value").textContent = String(stats.capturedCells);
  $("#strip-time").textContent = formatTime(stats.elapsedSeconds);
  updateZoomReadout();
  drawerHint.textContent = selectionSummary();

  const hostileHqs = !world.tutorial && !world.winner
    ? world.structures.filter(s => s.type === "hq" && isHostile("player", s.owner) && s.hp > 0)
    : [];
  enemyRadarButton.hidden = hostileHqs.length === 0;
  if (hostileHqs.length) {
    const red = hostileHqs.filter(h => h.owner === "enemy").length;
    const purple = hostileHqs.filter(h => h.owner === "rival").length;
    enemyRadarText.textContent = world.endless
      ? `無盡敵營 ${hostileHqs.length}/4（紅${red}·紫${purple}）`
      : (purple > 0 ? `敵營 紅${red} · 紫${purple}` : `敵營 ${hostileHqs.length}`);
  }

  const entries = Object.entries(stats.hqInventory).filter(([, amount]) => amount > 0.001);
  const { capacity, demand, satisfaction } = stats.power;
  const signature = entries.map(([key, amount]) => `${key}:${formatAmount(amount)}`).join("|") + `|P${capacity}/${demand}/${satisfaction.toFixed(2)}`;
  buildMenu.refresh(stats.hqInventory, buildMode, world);
  techPanel.refresh(force);
  updateSquadBar();
  if (!force && signature === resourceSignature) return;
  resourceSignature = signature;
  const strip = $("#resource-strip");
  strip.replaceChildren();
  const definitions = getResourceDefinitions();
  const power = el("div", `resource-chip power-chip ${demand <= 0 ? "idle" : satisfaction >= 0.999 ? "ok" : satisfaction > 0 ? "low" : "out"}`);
  power.title = "電網：供電容量 / 用電需求";
  power.setAttribute("aria-label", `電力 ${formatAmount(Math.min(capacity, demand))}/${formatAmount(capacity)}`);
  power.append(icon("power", 16), el("strong", "", `${formatAmount(Math.min(capacity, demand))}/${formatAmount(capacity)}`));
  strip.append(power);
  for (const [resource, amount] of entries) {
    const chip = el("div", "resource-chip");
    const swatch = el("i", "swatch");
    swatch.style.background = definitions[resource]?.color || "#999";
    chip.title = definitions[resource]?.label || resource;
    chip.setAttribute("aria-label", `${definitions[resource]?.label || resource} ${formatAmount(amount)}`);
    chip.append(swatch, el("strong", "", formatAmount(amount)));
    strip.append(chip);
  }

}

/** 收起面板時顯示在抽屜把手上的選取摘要，讓手機玩家不必展開也知道選了什麼。 */
function selectionSummary() {
  if (world.selectedUnitIds.length) return `已選 ${world.selectedUnitIds.length}`;
  const building = world.structures.find(item => item.id === world.selectedBuildingId);
  return building ? building.label : "";
}

// ---------- 可收合的建造面板 ----------
// 桌面：左側欄開／收，收起後地圖滿版；手機：底部面板，開啟時蓋在地圖上。偏好只在桌面記憶。
const isMobileLayout = () => matchMedia("(max-width: 900px)").matches;
function readPanelPreference() {
  try { return globalThis.localStorage?.getItem(PANEL_KEY) !== "0"; } catch { return true; }
}
function setPanel(open, { remember = true } = {}) {
  sidePanel.dataset.open = String(open);
  gameLayout.dataset.panel = open ? "open" : "closed";
  document.querySelectorAll("[data-toggle-panel]").forEach(button => {
    button.setAttribute("aria-expanded", String(open));
    button.classList.toggle("active", open && button.classList.contains("dock-button"));
  });
  $("#panel-toggle").setAttribute("aria-label", open ? "收合面板" : "展開面板");
  if (open) closeMoreMenu();
  if (remember && !isMobileLayout()) { try { globalThis.localStorage?.setItem(PANEL_KEY, open ? "1" : "0"); } catch { /* 無法儲存時略過 */ } }
}
const togglePanel = () => setPanel(sidePanel.dataset.open !== "true");
const closePanelOnMobile = () => { if (isMobileLayout()) setPanel(false); };
document.querySelectorAll("[data-toggle-panel]").forEach(button => button.addEventListener("click", togglePanel));

// ---------- 手機「更多」選單與按鈕代理 ----------
function closeMoreMenu() {
  moreMenu.hidden = true;
  $("#dock-more").setAttribute("aria-expanded", "false");
}
$("#dock-more").addEventListener("click", () => {
  const open = moreMenu.hidden;
  moreMenu.hidden = !open;
  $("#dock-more").setAttribute("aria-expanded", String(open));
  if (open) setPanel(false);
});
// 底部列與更多選單的按鈕只是轉發，真正的邏輯仍在原本的按鈕上，避免兩套行為不一致。
document.querySelectorAll("[data-proxy]").forEach(button => button.addEventListener("click", () => {
  closeMoreMenu();
  document.querySelector(button.dataset.proxy)?.click();
}));
$("#dock-move").addEventListener("click", () => moveModeButton.click());
$("#dock-hq").addEventListener("click", () => $("#view-hq").click());
document.addEventListener("pointerdown", event => {
  if (!moreMenu.hidden && !event.target.closest("#more-menu, #dock-more")) closeMoreMenu();
});
$("#speed-cycle").addEventListener("click", () => setSpeed(speed >= 4 ? 0.5 : stepSpeed(speed, 1)));

// ---------- 事件綁定 ----------
document.querySelectorAll("[data-pace]").forEach(button => button.addEventListener("click", () => {
  epicMode = button.dataset.pace === "epic";
  document.querySelectorAll("[data-pace]").forEach(btn => {
    const active = btn === button;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-pressed", String(active));
  });
}));
document.querySelectorAll("[data-difficulty]").forEach(button => button.addEventListener("click", () => {
  difficultyMode = button.dataset.difficulty || "normal";
  document.querySelectorAll("[data-difficulty]").forEach(btn => {
    const active = btn === button;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-pressed", String(active));
  });
}));
$("#seed-random")?.addEventListener("click", () => {
  const randomSeed = ((Math.random() * 0xffffffff) >>> 0) || 1;
  seedText = formatSeed(randomSeed);
  if (seedInput) seedInput.value = seedText;
});
$("#home-load-save")?.addEventListener("click", () => saveDialog.open());
document.querySelectorAll("[data-mode]").forEach(button => button.addEventListener("click", () => {
  const chosenSeed = parseSeed(seedInput?.value);
  if (button.dataset.mode === "personal") startGame({ epic: epicMode, difficulty: difficultyMode, seed: chosenSeed });
  else if (button.dataset.mode === "multi") startGame({ multiEnemy: true, epic: epicMode, difficulty: difficultyMode, seed: chosenSeed });
  else if (button.dataset.mode === "threeway") startGame({ threeWay: true, epic: epicMode, difficulty: difficultyMode, seed: chosenSeed });
  else if (button.dataset.mode === "endless") startGame({ endless: true, epic: epicMode, difficulty: difficultyMode, seed: chosenSeed });
  else if (button.dataset.mode === "tutorial") startGame({ tutorial: true, epic: false, difficulty: "normal", seed: DEFAULT_SEED });
  else showNotice(button.dataset.mode === "server" ? "官方公服尚未開放。" : "私人聯機尚未開放。");
}));
document.querySelectorAll("[data-open-settings]").forEach(button => button.addEventListener("click", () => settingsDialog.open()));
$("#back-home").addEventListener("click", returnHome);

pauseButton.addEventListener("click", togglePause);
document.querySelectorAll("[data-speed]").forEach(button => button.addEventListener("click", () => setSpeed(Number(button.dataset.speed))));
$("#cancel-build").addEventListener("click", () => setBuildMode(null));
$("#result-continue").addEventListener("click", () => {
  resultDismissed = true;
  if (world) world.sandboxContinue = true;
  $("#result-banner").hidden = true;
  if (world?.winner === "player") {
    paused = false;
    updateControls();
    showNotice("已進入無盡沙盒建設模式，可繼續研發全部後期科技！", 4000);
  }
});
$("#result-load").addEventListener("click", () => saveDialog.open());
$("#result-restart").addEventListener("click", () => startGame({ tutorial: tutorialMode, multiEnemy: multiEnemyMode, threeWay: threeWayMode, endless: endlessMode, epic: epicMode, difficulty: difficultyMode, seed: world?.seed || parseSeed(seedInput?.value) }));
// 建造模式的提示改由選單下方說明列顯示，這裡只保留畫布游標。
moveModeButton.addEventListener("click", () => {
  moveMode = !moveMode;
  if (moveMode) { buildMode = null; attackMoveMode = false; sortieTarget = null; }
  updateControls(); updateBuildPreview();
});
attackMoveButton.addEventListener("click", () => {
  attackMoveMode = !attackMoveMode;
  if (attackMoveMode) { buildMode = null; moveMode = false; sortieTarget = null; }
  updateControls(); updateBuildPreview();
});
attackAlertButton.addEventListener("click", () => {
  if (renderer && lastAttackAt) { renderer.centerOn(lastAttackAt.x + 0.5, lastAttackAt.y + 0.5); onUserView(); }
  attackAlertButton.hidden = true;
});
function directionLabel(dx, dy) {
  const ns = Math.abs(dy) > 4 ? (dy < 0 ? "北" : "南") : "";
  const ew = Math.abs(dx) > 4 ? (dx > 0 ? "東" : "西") : "";
  return `${ew}${ns}方` || "近處";
}
enemyRadarButton.addEventListener("click", () => {
  if (!world || !renderer) return;
  const hqs = world.structures.filter(s => s.type === "hq" && isHostile("player", s.owner) && s.hp > 0);
  if (!hqs.length) return;
  const target = hqs[radarIndex % hqs.length];
  radarIndex = (radarIndex + 1) % hqs.length;
  const hq = getHQ(world);
  const dx = hq ? target.x - hq.x : 0;
  const dy = hq ? target.y - hq.y : 0;
  const dist = Math.round(Math.hypot(dx, dy));
  const ping = { x: target.x, y: target.y, color: target.owner === "rival" ? "#b57edc" : "#e0624a", until: performance.now() + 4200 };
  renderer.setRadarPing(ping);
  minimap.setPing(ping);
  renderer.centerOn(target.x + 0.5, target.y + 0.5);
  onUserView();
  showNotice(`雷達掃描：「${target.label}」位於${directionLabel(dx, dy)}（距離總部約 ${dist} 格 · (${target.x}, ${target.y})，按 H 回總部）`, 4500);
});
sfxToggleButton.addEventListener("click", () => { sfx.toggleMuted(); updateSfxButton(); });
updateSfxButton();
$("#zoom-in").addEventListener("click", () => { renderer?.zoomCenter(1.25); onUserView(); });
$("#zoom-out").addEventListener("click", () => { renderer?.zoomCenter(0.8); onUserView(); });
$("#view-fit").addEventListener("click", () => { if (renderer) { renderer.fitToView(world); onUserView(); } });
$("#view-hq").addEventListener("click", () => { const hq = getHQ(world); if (hq) { renderer.centerOn(hq.x + 0.5, hq.y + 0.5); onUserView(); } });

function anyDialogOpen() { return Boolean(document.querySelector("dialog[open]")); }

function togglePause() {
  paused = !paused;
  updateControls();
  if (paused) tutorialEvent("paused");
}
function setSpeed(value) {
  speed = value;
  updateControls();
  if (value > 1) tutorialEvent("fast");
  if (value < 1) tutorialEvent("slow");
}
function clearSelection() { world.selectedUnitIds = []; world.selectedBuildingId = null; world.selectedNodeId = null; world.selectedTile = null; renderer.invalidate(); inspector.refresh(true); updateSquadBar(); }

const ACTIONS = {
  pause: togglePause,
  speedHalf: () => setSpeed(0.5),
  speed1: () => setSpeed(1),
  speed2: () => setSpeed(2),
  speed4: () => setSpeed(4),
  speedDown: () => setSpeed(stepSpeed(speed, -1)),
  speedUp: () => setSpeed(stepSpeed(speed, 1)),
  move: () => moveModeButton.click(),
  attackMove: () => attackMoveButton.click(),
  fit: () => $("#view-fit").click(),
  home: () => $("#view-hq").click(),
  zoomIn: () => { renderer.zoomCenter(1.15); onUserView(); },
  zoomOut: () => { renderer.zoomCenter(0.87); onUserView(); },
  selectAll: () => {
    world.selectedUnitIds = world.units.filter(unit => unit.owner === "player").map(unit => unit.id);
    world.selectedBuildingId = null; world.selectedNodeId = null; world.selectedTile = null;
    renderer.invalidate(); inspector.refresh(true); syncTutorial();
  },
  panel: togglePanel,
  cancel: () => { if (!moreMenu.hidden) closeMoreMenu(); else if (sortieTarget) { sortieTarget = null; updateControls(); } else if (buildMode) setBuildMode(null); else if (moveMode) moveModeButton.click(); else if (attackMoveMode) attackMoveButton.click(); else clearSelection(); },
  categoryPrev: () => buildMenu.cycleCategory(-1),
  categoryNext: () => buildMenu.cycleCategory(1),
  train: () => { const result = trainUnit(world, "player"); if (!result.ok) showNotice(result.reason); updateHud(true); inspector.refresh(true); syncTutorial(); },
  tech: () => openDialog(techDialog),
  save: () => saveDialog.open(),
  mute: () => { sfx.toggleMuted(); updateSfxButton(); },
  settings: () => settingsDialog.open(),
  help: () => openDialog(helpDialog)
};

window.addEventListener("keydown", event => {
  if (!world || anyDialogOpen()) return;
  if (event.target.matches?.("input, select, textarea")) return;
  const slot = slotFromEvent(event);
  if (slot && (event.ctrlKey || event.metaKey) && !event.altKey) {
    event.preventDefault();
    assignGroupHotkey(slot);
    return;
  }
  if (slot && event.altKey && !event.ctrlKey && !event.metaKey) {
    event.preventDefault();
    activateControlGroup(slot);
    return;
  }
  if (slot && !event.ctrlKey && !event.metaKey && !event.altKey) {
    event.preventDefault();
    buildMenu.selectSlot(slot);
    return;
  }
  if (PAN_KEYS[event.code] && !event.ctrlKey && !event.metaKey) {
    event.preventDefault();
    const [dx, dy] = PAN_KEYS[event.code];
    renderer.panBy(dx * 56, dy * 56);
    onUserView();
    return;
  }
  const hotkey = matchHotkey(event);
  if (!hotkey) return;
  event.preventDefault();
  ACTIONS[hotkey.id]?.();
});

// 手機上點地圖時順手收起底部面板與更多選單，避免它們蓋住戰場。
canvas.addEventListener("pointerdown", () => { if (isMobileLayout()) { closeMoreMenu(); closePanelOnMobile(); } });
new ResizeObserver(() => resizeCanvas()).observe(canvas);
window.addEventListener("resize", resizeCanvas);
document.addEventListener("visibilitychange", () => { if (!document.hidden) { lastFrame = 0; resizeCanvas(); } });
matchMedia("(prefers-reduced-motion: reduce)").addEventListener?.("change", event => {
  if (event.matches && settings.preset === "auto") { autoLevel = "low"; governor.reset("low"); applyQuality(); }
});
applyQuality();
