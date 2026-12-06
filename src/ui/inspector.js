/**
 * 懸浮資訊卡：選取單位、建築、礦點或任意地塊時自動出現。
 * 內容分檔：建築 → building-info.js，礦點與地塊 → map-info.js。本檔負責開關、標題與物資調撥。
 */
import {
  createAutoRoute, createAutoSupplyFromHQ, createTransferOrder, getSelectedEntities, getSupplyNeeds,
  getResourceDefinitions, removeAutoRoute, toggleAutoRouteAir, toggleAutoRoutePaused
} from "../simulation/world.js";
import { UNIT_TYPES } from "../simulation/combat.js";
import { acceptsResource } from "../simulation/tech.js";
import { RESOURCE_NODE_DEFINITIONS, TERRAIN_DEFINITIONS, terrainAt } from "../data/map.js";
import { isCellExplored } from "../simulation/vision.js";
import { renderBuildingInfo } from "./building-info.js";
import { el } from "./dom.js";
import { renderNodeInfo, renderTileInfo } from "./map-info.js";
import { buildingIcon } from "./building-icons.js";
import { icon } from "./icons.js";

export function createInspector({ root, card, title, transferSection, transferForm, getWorld, notify, onWorldChange = () => {}, onClose = () => {}, onStartTargetSortie = null }) {
  let signature = "";
  const closeButton = card.querySelector("[data-close-card]");
  closeButton?.addEventListener("click", () => onClose());
  const ctx = { root, notify, onWorldChange, onStartTargetSortie, refresh: force => refresh(force), getWorld };

  function refresh(force = false) {
    const world = getWorld();
    if (!world) return;
    const selected = getSelectedEntities(world);
    const hasSelection = Boolean(selected.units.length || selected.building || selected.node || selected.tile);
    card.hidden = !hasSelection;
    if (!hasSelection) {
      transferSection.hidden = true;
      signature = "";
      return;
    }
    const next = signatureOf(world, selected);
    if (force || next !== signature) {
      if (!force && root.contains(document.activeElement) && document.activeElement.tagName === "SELECT") {
        // 使用者正在操作下拉選單時不重建。
      } else {
        signature = next;
        renderCard(world, selected);
      }
    }
    if (selected.building && selected.building.owner === "player") refreshTransfer(world, selected.building, force);
    else transferSection.hidden = true;
  }

  function signatureOf(world, selected) {
    if (selected.units.length) return JSON.stringify(["units", selected.units.map(unit => [unit.id, Math.floor(unit.hp), Math.ceil(unit.shield || 0), Boolean(unit.autoGuard), unit.state, unit.stun > 0, unit.scout?.phase || null])]);
    if (selected.building) {
      const b = selected.building;
      const invSig = Object.entries(b.inventory || {})
        .map(([k, v]) => [k, v > 0 && v < 1 ? 0.1 : Math.floor(v)])
        .sort(([a], [c]) => a.localeCompare(c));
      return JSON.stringify(["building", b.id, b.level, b.quality, invSig, b.reservedIncoming, b.blockedReason, b.output, Math.ceil(b.hp), Math.ceil(b.shield || 0), b.maxShield || 0,
        b.training && [b.training.kind, Math.floor(b.training.progress)], b.autoTrain || null,
        b.cd > 0, Math.round(b.load * 100), (world.powers[b.owner]?.satisfaction ?? 1).toFixed(2), b.jobs.map(job => [job.recipeId, job.allocation, job.state, Math.floor(job.progress * 4)]),
        (world.autoRoutes || []).filter(r => r.fromId === b.id || r.toId === b.id).map(r => [r.id, r.resource, r.status, Boolean(r.paused), Boolean(r.air)]), (world.aircraft || []).length,
        b.type === "hq" ? [world.structures.length, world.units.length, Math.floor(world.elapsedSeconds / 2)] : null]);
    }
    if (selected.node) return JSON.stringify(["node", selected.node.id, Math.floor(selected.node.amount), world.structures.length]);
    return JSON.stringify(["tile", selected.tile.x, selected.tile.y, world.structures.length]);
  }

  function renderCard(world, selected) {
    root.replaceChildren();
    title.replaceChildren();
    if (selected.units.length) {
      const units = selected.units;
      title.append(icon("unit", 20), el("span", "", units.length === 1 ? units[0].name : `${units.length} 支單位`));
      renderUnits(units);
    } else if (selected.building) {
      const building = selected.building;
      title.append(buildingIcon(building.type, "title-icon"), el("span", "", building.label));
      renderBuildingInfo(ctx, world, building);
    } else if (selected.node) {
      title.append(icon("node", 20), el("span", "", RESOURCE_NODE_DEFINITIONS[selected.node.type].label));
      renderNodeInfo(ctx, world, selected.node);
    } else {
      const { x, y } = selected.tile;
      if (world.explored?.size && !isCellExplored(world, x, y)) {
        title.append(icon("help", 20), el("span", "", "未知區域"));
      } else {
        const terrain = TERRAIN_DEFINITIONS[terrainAt(x, y, world.seed)];
        title.append(icon(terrain.icon, 20), el("span", "", terrain.label));
      }
      renderTileInfo(ctx, world, x, y);
    }
  }

  function renderUnits(units) {
    const hp = units.reduce((sum, unit) => sum + unit.hp, 0);
    const maxHp = units.reduce((sum, unit) => sum + unit.maxHp, 0);
    const row = el("p", "stat-line");
    row.title = "生命值";
    row.append(icon("unit", 16), el("span", "", `${Math.ceil(hp)} / ${maxHp}`));
    root.append(row);
    const maxShield = units.reduce((sum, unit) => sum + (unit.maxShield || 0), 0);
    if (maxShield > 0) {
      const shield = units.reduce((sum, unit) => sum + (unit.shield || 0), 0);
      const sRow = el("p", "stat-line");
      sRow.title = "能量防護罩（吸收傷害，未受攻擊自動回充）";
      sRow.append(icon("defense", 16), el("span", "", `護盾 ${Math.ceil(shield)} / ${maxShield}`));
      root.append(sRow);
    }
    const first = units[0];
    const detail = el("p", "stat-line");
    detail.title = "傷害 · 射程 · 間隔";
    detail.append(icon("clock", 16), el("span", "", `${first.damage} · ${first.range} · ${first.cooldown}s`));
    root.append(detail);
    if (units.length > 1) {
      const counts = new Map();
      for (const u of units) {
        const k = u.kind || "infantry";
        counts.set(k, (counts.get(k) || 0) + 1);
      }
      if (counts.size > 1) {
        const bar = el("div", "unit-filter-bar");
        for (const [kind, n] of counts.entries()) {
          const short = UNIT_TYPES[kind]?.short || kind;
          const pill = el("button", "tiny-button wide", `${short} ×${n}`);
          pill.type = "button";
          pill.title = `只選取 ${UNIT_TYPES[kind]?.label || short}`;
          pill.addEventListener("click", () => {
            const w = getWorld();
            w.selectedUnitIds = units.filter(u => (u.kind || "infantry") === kind).map(u => u.id);
            onWorldChange();
            refresh(true);
          });
          bar.append(pill);
        }
        root.append(bar);
      }
    }
    if (units.some(unit => unit.kind === "engineerBot")) root.append(el("p", "status-line", "自動修復附近受損友方建築與城牆"));
    const guardians = units.filter(unit => unit.kind === "guardian");
    if (guardians.length) {
      const active = guardians.some(unit => unit.autoGuard);
      const toggleRow = el("div", "action-row");
      const btn = el("button", `small-button${active ? " active" : ""}`, active ? "自動迎擊：開啟（12 格）" : "自動迎擊：原地堅守");
      btn.type = "button";
      btn.addEventListener("click", () => {
        const next = !active;
        for (const g of guardians) {
          g.autoGuard = next;
          if (!next) g.guardTargetId = null;
        }
        onWorldChange();
        refresh(true);
      });
      toggleRow.append(btn);
      root.append(toggleRow);
      root.append(el("p", "status-line", active ? "會主動衝鋒抵擋 12 格內逼近敵軍" : "僅於原地警戒，不會主動追擊"));
    }
    const scouts = units.filter(unit => unit.kind === "signalScout");
    if (scouts.length) {
      const active = scouts.find(unit => unit.scout);
      root.append(el("p", "status-line", active
        ? (active.scout.phase === "returning" ? "偵察完成：正返航總部回報敵情…" : "偵察任務：正前往目標區域掃描…")
        : "右鍵點擊地圖即可執行「往返偵察並回報敵情」"));
    }
    if (units.some(unit => unit.stun > 0)) root.append(el("p", "status-line warn", "癱瘓中"));
  }

  // ---------- 物資調撥 ----------
  function transferSigOf(world, source, destinations) {
    return JSON.stringify([
      source.id,
      destinations.map(d => [d.id, d.label]),
      Object.entries(source.inventory || {})
        .map(([k, v]) => [k, v > 0 && v < 1 ? 0.1 : Math.floor(v)])
        .sort(([a], [b]) => a.localeCompare(b)),
      (world.autoRoutes || [])
        .filter(r => r.fromId === source.id || r.toId === source.id)
        .map(r => [r.id, r.resource, r.toId, r.status, Boolean(r.paused), Boolean(r.air)])
    ]);
  }

  function refreshTransfer(world, source, force) {
    const destinations = world.structures.filter(item => item.owner === "player" && item.id !== source.id && item.hp > 0);
    if (!destinations.length) { transferSection.hidden = true; return; }
    transferSection.hidden = false;
    const sig = transferSigOf(world, source, destinations);
    if (!force && transferForm.dataset.source === source.id) {
      if (transferForm.dataset.sig === sig || transferForm.contains(document.activeElement)) return;
    }
    renderTransfer(world, source, destinations, sig);
  }

  function renderTransfer(world, source, destinations, sig) {
    const resources = getResourceDefinitions();
    const sameSource = transferForm.dataset.source === source.id;
    const prevTo = sameSource ? transferForm.querySelector('select[aria-label="目的地"]')?.value : null;
    const prevWhat = sameSource ? transferForm.querySelector('select[aria-label="資源"]')?.value : null;
    const prevAmount = sameSource ? transferForm.querySelector('input[aria-label="數量"]')?.value : null;
    transferForm.replaceChildren();
    transferForm.dataset.source = source.id;
    transferForm.dataset.count = String(destinations.length);
    transferForm.dataset.sig = sig || "";
    const to = el("select", "field-control");
    to.setAttribute("aria-label", "目的地");
    to.title = "目的地";
    for (const destination of destinations) {
      const option = el("option", "", `${destination.label} (${destination.x}, ${destination.y})`);
      option.value = destination.id;
      to.append(option);
    }
    if (prevTo && destinations.some(d => d.id === prevTo)) to.value = prevTo;
    const what = el("select", "field-control");
    what.setAttribute("aria-label", "資源");
    const amount = el("input", "field-control");
    amount.type = "number"; amount.min = "1"; amount.step = "1"; amount.inputMode = "numeric";
    amount.setAttribute("aria-label", "數量");
    const submit = el("button", "icon-button small", "");
    submit.type = "button";
    submit.setAttribute("aria-label", "建立調撥");
    submit.title = "建立單次調撥";
    submit.append(icon("send", 18));

    const autoBtn = el("button", "icon-button small", "");
    autoBtn.type = "button";
    autoBtn.setAttribute("aria-label", "建立自動路線");
    autoBtn.title = "建立自動物流路線（定期補貨）";
    autoBtn.append(icon("route", 18));

    const fill = (preserve = false) => {
      const destination = destinations.find(item => item.id === to.value);
      const available = Object.entries(source.inventory).filter(([, value]) => value >= 1).map(([resource]) => resource);
      const acceptableAll = Object.keys(resources).filter(resource => destination && acceptsResource(world, destination.type, resource));
      const usable = available.filter(resource => acceptableAll.includes(resource));
      const routeOptions = usable.length ? usable : acceptableAll.slice(0, 12);
      what.replaceChildren();
      for (const resource of routeOptions) {
        const have = Math.floor(source.inventory[resource] || 0);
        const option = el("option", "", `${resources[resource]?.label || resource}（${have}）`);
        option.value = resource;
        what.append(option);
      }
      if (preserve && prevWhat && routeOptions.includes(prevWhat)) what.value = prevWhat;
      submit.disabled = !usable.length;
      submit.title = usable.length ? "建立單次調撥" : "來源目前無可調撥庫存（仍可設自動路線）";
      autoBtn.disabled = !what.options.length;
      if (preserve && prevAmount && Number(prevAmount) >= 1) {
        amount.value = prevAmount;
      } else {
        amount.value = usable.length ? String(Math.min(10, Math.floor(source.inventory[what.value] || 1))) : "10";
      }
    };
    to.addEventListener("change", () => fill(false));
    what.addEventListener("change", () => {
      const have = Math.floor(source.inventory[what.value] || 0);
      amount.value = have >= 1 ? String(Math.min(10, have)) : "10";
    });
    submit.addEventListener("click", () => {
      const result = createTransferOrder(getWorld(), source.id, to.value, what.value, amount.value);
      if (!result.ok) notify(result.reason);
      onWorldChange();
      refresh(true);
    });
    autoBtn.addEventListener("click", () => {
      const w = getWorld();
      const dest = w.structures.find(item => item.id === to.value);
      const isAir = source.type === "airfield" || dest?.type === "airfield";
      const result = createAutoRoute(w, source.id, to.value, what.value, { batchSize: amount.value, air: isAir });
      if (!result.ok) notify(result.reason);
      else notify(`已建立自動路線：${source.label} → ${dest?.label || ""}`);
      onWorldChange();
      refresh(true);
    });
    const actions = el("div", "transfer-actions");
    actions.append(amount, submit, autoBtn);
    if (source.type !== "hq" && getSupplyNeeds(world, source).length > 0) {
      const autoSupplyBtn = el("button", "icon-button small", "");
      autoSupplyBtn.type = "button";
      autoSupplyBtn.setAttribute("aria-label", "一鍵向總部自動補貨");
      autoSupplyBtn.title = "一鍵向總部建立自動補給路線（原料／燃料／彈藥）";
      autoSupplyBtn.append(icon("supply", 17));
      autoSupplyBtn.addEventListener("click", () => {
        const res = createAutoSupplyFromHQ(getWorld(), source.id);
        notify(res.ok ? `已為 ${source.label} 建立 ${res.count} 條總部自動補給線！` : res.reason);
        onWorldChange();
        refresh(true);
      });
      actions.classList.add("has-supply");
      actions.append(autoSupplyBtn);
    }
    transferForm.append(icon("transfer", 16), to, what, actions);
    fill(true);

    const activeRoutes = (world.autoRoutes || []).filter(r => r.fromId === source.id || r.toId === source.id);
    if (activeRoutes.length) {
      const list = el("div", "route-list");
      for (const route of activeRoutes) {
        const fromB = world.structures.find(s => s.id === route.fromId);
        const toB = world.structures.find(s => s.id === route.toId);
        const item = el("div", `route-item${route.paused ? " paused" : ""}`);
        const tag = `${fromB?.label || "?"} → ${toB?.label || "?"} · ${resources[route.resource]?.label || route.resource} ×${route.batchSize}${route.air ? " (空運)" : ""} · ${route.status}`;
        item.append(el("span", "route-text", tag));

        const routeBtns = el("div", "route-actions");
        const pauseBtn = el("button", "tiny-button", "");
        pauseBtn.type = "button";
        pauseBtn.title = route.paused ? "恢復自動路線" : "暫停自動路線";
        pauseBtn.setAttribute("aria-label", pauseBtn.title);
        pauseBtn.append(icon(route.paused ? "play" : "pause", 13));
        pauseBtn.addEventListener("click", () => {
          toggleAutoRoutePaused(getWorld(), route.id);
          onWorldChange();
          refresh(true);
        });

        const airBtn = el("button", "tiny-button", "");
        airBtn.type = "button";
        airBtn.title = route.air ? "改為地面運輸" : "切換空中運輸";
        airBtn.setAttribute("aria-label", airBtn.title);
        airBtn.append(icon(route.air ? "route" : "aviation", 13));
        airBtn.addEventListener("click", () => {
          const res = toggleAutoRouteAir(getWorld(), route.id);
          if (!res.ok) notify(res.reason);
          onWorldChange();
          refresh(true);
        });

        const del = el("button", "tiny-button danger", "×");
        del.type = "button";
        del.title = "移除自動路線";
        del.setAttribute("aria-label", "移除自動路線");
        del.addEventListener("click", () => {
          removeAutoRoute(getWorld(), route.id);
          onWorldChange();
          refresh(true);
        });
        routeBtns.append(pauseBtn, airBtn, del);
        item.append(routeBtns);
        list.append(item);
      }
      transferForm.append(list);
    }
  }

  return { refresh };
}
