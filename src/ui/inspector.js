/**
 * 懸浮資訊卡：選取單位、建築、礦點或任意地塊時自動出現。
 * 內容分檔：建築 → building-info.js，礦點與地塊 → map-info.js。本檔負責開關、標題與物資調撥。
 */
import { createTransferOrder, getSelectedEntities, getResourceDefinitions } from "../simulation/world.js";
import { acceptsResource } from "../simulation/tech.js";
import { RESOURCE_NODE_DEFINITIONS, TERRAIN_DEFINITIONS, terrainAt } from "../data/map.js";
import { renderBuildingInfo } from "./building-info.js";
import { el } from "./dom.js";
import { renderNodeInfo, renderTileInfo } from "./map-info.js";
import { buildingIcon } from "./building-icons.js";
import { icon } from "./icons.js";
import { unitType } from "../data/units.js";

export function createInspector({ root, card, title, transferSection, transferForm, getWorld, notify, onWorldChange = () => {}, onClose = () => {} }) {
  let signature = "";
  const closeButton = card.querySelector("[data-close-card]");
  closeButton?.addEventListener("click", () => onClose());
  const ctx = { root, notify, onWorldChange, refresh: force => refresh(force), getWorld };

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
    if (selected.units.length) return JSON.stringify(["units", selected.units.map(unit => [unit.id, Math.floor(unit.hp), unit.state, unit.stun > 0, unit.ammo])]);
    if (selected.building) {
      const b = selected.building;
      return JSON.stringify(["building", b.id, b.inventory, b.reservedIncoming, b.blockedReason, b.output, Math.ceil(b.hp), b.training && [b.training.kind, Math.floor(b.training.progress)],
        b.cd > 0, Math.round(b.load * 100), world.powers[b.owner].satisfaction.toFixed(2), b.jobs.map(job => [job.recipeId, job.allocation, job.state, Math.floor(job.progress * 4)])]);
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
      title.append(icon(TERRAIN_DEFINITIONS[terrainAt(x, y, world.seed)].icon, 20), el("span", "", TERRAIN_DEFINITIONS[terrainAt(x, y)].label));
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
    const first = units[0];
    const detail = el("p", "stat-line");
    detail.title = "傷害 · 射程 · 間隔";
    detail.append(icon("clock", 16), el("span", "", `${first.damage} · ${first.range} · ${first.cooldown}s`));
    root.append(detail);
    if (units.length === 1 && first.kind) {
      const stats = unitType(first.kind);
      const extra = el("p", "stat-line");
      extra.title = "護甲 · 速度 · 兵力額度";
      extra.append(icon("defense", 16), el("span", "", `${stats.role}　甲 ${first.armor} · 速 ${first.speed} · 額度 ${first.supply}`));
      root.append(extra);
    }
    const shooters = units.filter(unit => unit.ammoType && unit.owner !== "enemy");
    if (shooters.length) {
      const have = shooters.reduce((sum, unit) => sum + unit.ammo, 0);
      const max = shooters.reduce((sum, unit) => sum + unit.maxAmmo, 0);
      const ammo = el("p", have === 0 ? "stat-line status-line warn" : "stat-line");
      ammo.title = "彈藥：靠近存有榴彈的總部或倉庫（3 格內）會自動補給";
      ammo.append(icon("munitions", 16), el("span", "", `榴彈 ${have} / ${max}${have === 0 ? "　需補給" : ""}`));
      root.append(ammo);
    }
    if (units.some(unit => unit.stun > 0)) root.append(el("p", "status-line warn", "癱瘓中"));
  }

  // ---------- 物資調撥 ----------
  function refreshTransfer(world, source, force) {
    const destinations = world.structures.filter(item => item.owner === "player" && item.id !== source.id && item.hp > 0);
    if (!destinations.length) { transferSection.hidden = true; return; }
    transferSection.hidden = false;
    if (!force && transferForm.dataset.source === source.id && transferForm.dataset.count === String(destinations.length)
      && (transferForm.contains(document.activeElement))) return;
    renderTransfer(world, source, destinations);
  }

  function renderTransfer(world, source, destinations) {
    const resources = getResourceDefinitions();
    transferForm.replaceChildren();
    transferForm.dataset.source = source.id;
    transferForm.dataset.count = String(destinations.length);
    const to = el("select", "field-control");
    to.setAttribute("aria-label", "目的地");
    to.title = "目的地";
    for (const destination of destinations) {
      const option = el("option", "", `${destination.label} (${destination.x}, ${destination.y})`);
      option.value = destination.id;
      to.append(option);
    }
    const what = el("select", "field-control");
    what.setAttribute("aria-label", "資源");
    const amount = el("input", "field-control");
    amount.type = "number"; amount.min = "1"; amount.step = "1"; amount.inputMode = "numeric";
    amount.setAttribute("aria-label", "數量");
    const submit = el("button", "icon-button small", "");
    submit.type = "button";
    submit.setAttribute("aria-label", "建立調撥");
    submit.title = "建立調撥";
    submit.append(icon("send", 18));

    const fill = () => {
      const destination = destinations.find(item => item.id === to.value);
      const available = Object.entries(source.inventory).filter(([, value]) => value >= 1).map(([resource]) => resource);
      const usable = available.filter(resource => destination && acceptsResource(world, destination.type, resource));
      what.replaceChildren();
      for (const resource of usable) {
        const option = el("option", "", `${resources[resource]?.label || resource}（${Math.floor(source.inventory[resource])}）`);
        option.value = resource;
        what.append(option);
      }
      submit.disabled = !usable.length;
      submit.title = usable.length ? "建立調撥" : "此建築不接收來源的任何資源";
      amount.value = usable.length ? String(Math.min(10, Math.floor(source.inventory[what.value] || 1))) : "1";
    };
    to.addEventListener("change", fill);
    what.addEventListener("change", () => { amount.value = String(Math.min(10, Math.floor(source.inventory[what.value] || 1))); });
    submit.addEventListener("click", () => {
      const result = createTransferOrder(getWorld(), source.id, to.value, what.value, amount.value);
      if (!result.ok) notify(result.reason);
      onWorldChange();
      refresh(true);
    });
    transferForm.append(icon("transfer", 16), to, what, amount, submit);
    fill();
  }

  return { refresh };
}
