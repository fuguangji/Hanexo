/**
 * 建築資訊區塊（懸浮卡片內容）：庫存、升級、訓練、採集、發電、攻擊站與生產排程。
 * 新增建築的顯示規則時改這裡；建築本身的數值在 src/data/buildings.js。
 * ctx: { root, notify, onWorldChange, refresh }
 */
import {
  addProductionJob, removeProductionJob, adjustProductionAllocation, setBuildingOutput, getBuildingDefinitions,
  getRecipeDefinitions, getResourceDefinitions, getExtractionInfo
} from "../simulation/world.js";
import { STATION_WEAPONS, UNIT_CAP, WIRE, producibleUnits, startUnitProduction, supplyUsed, weaponsFor } from "../simulation/combat.js";
import { isAutomated, setBuildingAutomation, logisticsEnabled } from "../simulation/logistics.js";
import { SLOT_LABELS, SLOT_ORDER, normalizeLoadout, unitCost, unitStats, unitType } from "../data/units.js";

/** 每座工廠、每種載具目前選的模組配置（只存在介面，不進存檔）。 */
const loadoutChoices = new Map();
import { generatorSpec, powerFactor } from "../simulation/tech.js";
import { el, formatAmount, inventoryTotal } from "./dom.js";
import { icon } from "./icons.js";

const JOB_STATES = { waiting: "待命", working: "生產中", paused: "已暫停" };

export function renderBuildingInfo(ctx, world, building) {
  const { root, refresh } = ctx;
  const resources = getResourceDefinitions();
  const used = Math.floor(inventoryTotal(building.inventory) + building.reservedIncoming);
  const meter = el("div", "capacity-meter");
  meter.setAttribute("role", "meter");
  meter.setAttribute("aria-valuemin", "0");
  meter.setAttribute("aria-valuemax", String(building.capacity));
  meter.setAttribute("aria-valuenow", String(used));
  meter.setAttribute("aria-label", "庫存容量");
  const fill = el("span", "capacity-fill");
  fill.style.width = `${Math.min(100, (used / building.capacity) * 100)}%`;
  meter.append(fill);
  root.append(stat("storage", `${used} / ${building.capacity}`, "庫存"), meter);
  root.append(stat("hammer", `Q ${building.quality.toFixed(2)}　HP ${Math.ceil(building.hp)} / ${building.maxHp}`, "品質與耐久"));

  const entries = Object.entries(building.inventory).filter(([, amount]) => amount > 0.001);
  if (entries.length) {
    const list = el("div", "inventory-list");
    for (const [resource, amount] of entries) {
      const line = el("p", "inventory-line");
      const name = resources[resource]?.label || resource;
      line.title = name;
      line.setAttribute("aria-label", name);
      line.append(el("span", "swatch-dot"), el("span", "", name), el("strong", "", formatAmount(amount)));
      list.append(line);
    }
    root.append(list);
  }

  renderUpgrade(ctx, building);
  if (building.owner === "player" && building.type !== "hq" && building.type !== "warehouse" && building.type !== "outpost") {
    const automated = isAutomated(building);
    const toggle = el("button", "small-button logistics-row", "");
    toggle.type = "button";
    toggle.setAttribute("aria-pressed", String(automated));
    toggle.title = logisticsEnabled(world, "player") ? "這座建築是否由自動物流供應原料、回收產出" : "全域自動物流目前關閉（按 L 開啟）";
    toggle.append(icon("transfer", 16), el("span", "", `自動物流：${automated ? "開" : "關"}`));
    toggle.addEventListener("click", () => { setBuildingAutomation(building, !automated); refresh(true); });
    root.append(toggle);
  }
  if (producibleUnits(building.type).length && building.owner === "player") renderTraining(ctx, world, building);
  renderExtraction(ctx, world, building);
  renderBuildingRole(ctx, world, building);
  if (building.recipes.length) renderFactory(ctx, building);
}

const stat = (iconName, text, title) => {
  const row = el("p", "stat-line");
  row.title = title;
  row.append(icon(iconName, 16), el("span", "", text));
  return row;
};

/** 升級：目前只顯示等級與品質；升級規則尚未實作，按鈕停用。 */
function renderUpgrade(ctx, building) {
  const row = el("div", "upgrade-row");
  row.append(icon("upgrade", 18), el("span", "", `Lv ${building.level}`));
  const button = el("button", "icon-button small", "");
  button.type = "button";
  button.disabled = true;
  button.setAttribute("aria-label", "升級（尚未開放）");
  button.title = "升級尚未開放";
  button.append(icon("upgrade", 18));
  row.append(button);
  ctx.root.append(row);
}

/** 單位生產：總部（步兵）與單位工廠共用；一次生產一個，成本由總部庫存支付。 */
function renderTraining(ctx, world, building) {
  const { root, notify, onWorldChange, refresh } = ctx;
  const resources = getResourceDefinitions();
  const costText = cost => Object.entries(cost).map(([r, n]) => `${resources[r]?.label || r} ${n}`).join("、");
  const head = el("div", "action-row");
  head.append(icon("train", 18), el("span", "muted-copy", `兵力 ${supplyUsed(world, "player")} / ${UNIT_CAP}`));
  root.append(head);

  if (building.training) {
    const stats = unitType(building.training.kind);
    const row = el("div", "unit-progress");
    row.append(el("span", "unit-glyph", stats.glyph), el("span", "", `${stats.label}　${Math.floor(building.training.progress)} / ${building.training.duration}s`));
    const bar = el("span", "capacity-meter");
    const fill = el("span", "capacity-fill");
    fill.style.width = `${(building.training.progress / building.training.duration) * 100}%`;
    bar.append(fill);
    row.append(bar);
    if (building.blockedReason) row.append(el("span", "status-line warn", building.blockedReason));
    root.append(row);
    return;
  }
  const list = el("div", "unit-list");
  for (const kind of producibleUnits(building.type)) {
    const type = unitType(kind);
    const key = `${building.id}:${kind}`;
    const choice = loadoutChoices.get(key) ?? {};
    const fitted = normalizeLoadout(kind, choice);
    const loadout = fitted.ok ? fitted.loadout : normalizeLoadout(kind).loadout;
    const stats = { ...type, ...unitStats(kind, loadout) };
    const cost = unitCost(kind, loadout);
    const card = el("div", "unit-card");
    const button = el("button", "unit-button", "");
    button.type = "button";
    button.title = `${type.label}（${costText(cost)}，${type.seconds} 秒）\n${type.note}`;
    button.setAttribute("aria-label", `生產${type.label}`);
    button.append(
      el("span", "unit-glyph", type.glyph),
      el("span", "unit-name", type.label),
      el("span", "unit-stats", `HP ${stats.hp}・攻 ${stats.damage}・射 ${stats.range}・甲 ${stats.armor}${stats.pierce ? `（穿 ${stats.pierce}）` : ""}・速 ${stats.speed}`),
      el("span", "unit-cost", `${costText(cost)}・${type.seconds}s・額度 ${type.supply}`)
    );
    button.addEventListener("click", () => {
      const result = startUnitProduction(ctx.getWorld(), building.id, kind, loadout);
      if (!result.ok) notify(result.reason);
      onWorldChange();
      refresh(true);
    });
    card.append(button);
    if (type.slots) {
      const slots = el("div", "loadout");
      for (const slot of SLOT_ORDER) {
        const options = type.slots[slot] ?? [];
        if (!options.length) continue;
        const label = el("label", "loadout-slot", "");
        label.append(el("span", "", SLOT_LABELS[slot]));
        const select = el("select", "");
        select.setAttribute("aria-label", `${type.label}${SLOT_LABELS[slot]}模組`);
        if (slot !== "weapon") select.append(new Option("（無）", ""));
        for (const module of options) select.append(new Option(resources[module]?.label || module, module));
        select.value = loadout[slot] ?? "";
        select.addEventListener("change", () => {
          loadoutChoices.set(key, { ...loadout, [slot]: select.value || null });
          refresh(true);
        });
        label.append(select);
        slots.append(label);
      }
      card.append(slots);
    }
    list.append(card);
  }
  root.append(list);
}

function renderExtraction(ctx, world, building) {
  const info = getExtractionInfo(world, building);
  if (!info) return;
  const resources = getResourceDefinitions();
  const { root } = ctx;
  root.append(stat("clock", `${info.perMinute.toFixed(1)} / 分　${resources[building.output]?.label || ""}`, "產能"));
  root.append(stat("power", `${Math.round(info.satisfaction * 100)}%`, "電網滿足率"));
  if (info.kind === "deposit") {
    root.append(stat("node", info.node ? `${Math.floor(info.node.amount)}` : "—", "鄰近礦點剩餘"));
  }
}

function renderBuildingRole(ctx, world, building) {
  const { root, notify, onWorldChange, refresh } = ctx;
  const definition = getBuildingDefinitions()[building.type];
  const resources = getResourceDefinitions();
  const extractor = definition.extractor;
  if (extractor) {
    const select = el("select", "field-control");
    select.setAttribute("aria-label", "開採資源");
    for (const [resource, rate] of Object.entries(extractor.outputs)) {
      const option = el("option", "", `${resources[resource].label}（×${rate}）`);
      option.value = resource;
      option.selected = resource === building.output;
      select.append(option);
    }
    select.addEventListener("change", () => {
      const result = setBuildingOutput(ctx.getWorld(), building.id, select.value);
      if (!result.ok) notify(result.reason);
      onWorldChange();
      refresh(true);
    });
    root.append(select);
    if (extractor.inputs) root.append(stat("storage", Object.entries(extractor.inputs).map(([r, n]) => `${resources[r].label} ${n}`).join("、"), "每產出 1 單位消耗"));
  }
  if (definition.generator) {
    const spec = generatorSpec(world, building.type, definition.generator);
    const fuels = [resources[spec.fuel].label, spec.coolant ? resources.coolant.label : null].filter(Boolean).join("＋");
    root.append(stat("power", `${Number(spec.output.toFixed(1))} · ${Math.round(building.load * 100)}% · ${fuels}`, "發電：額定 · 負載 · 燃料"));
  } else if (definition.power) {
    const power = Number((definition.power * powerFactor(world, building.type)).toFixed(1));
    root.append(stat("power", `${power} · ${Math.round(world.powers[building.owner].satisfaction * 100)}%`, "用電 · 電網滿足率"));
  }
  if (definition.station || definition.weapons) renderWeapons(ctx, world, building);
  if (building.blockedReason) root.append(el("p", "status-line warn", building.blockedReason));
}

function renderWeapons(ctx, world, building) {
  const { root } = ctx;
  if (building.type === "razorWire") {
    root.append(stat("tile", `${WIRE.damage} / ${WIRE.interval}s`, "接觸傷害／間隔"));
    return;
  }
  if (STATION_WEAPONS[building.type]) {
    const weapons = weaponsFor(world, building);
    const names = weapons.ammo.map(ammo => getResourceDefinitions()[ammo.resource].label).join(" › ");
    root.append(stat("unit", `${weapons.cooldown}s${weapons.splash ? ` · 範圍 ${weapons.splash}` : ""}${weapons.unitsOnly ? " · 只影響單位" : ""}`, "射擊間隔"));
    root.append(stat("storage", names, "彈藥優先序"));
  }
}

function renderFactory(ctx, building) {
  const { root, notify, onWorldChange, refresh } = ctx;
  const recipes = getRecipeDefinitions();
  const act = fn => () => { fn(); onWorldChange(); refresh(true); };
  for (const job of building.jobs) {
    const recipe = recipes[job.recipeId];
    if (!recipe) continue;
    const row = el("div", "job-row");
    const info = el("div", "job-info");
    info.append(el("strong", "", recipe.label));
    info.append(el("small", "", `${job.allocation}% · ${JOB_STATES[job.state] || job.state} · ${Math.floor(job.progress / recipe.duration * 100)}%`));
    const controls = el("div", "job-controls");
    const minus = iconButton("minus", `降低${recipe.label}產能`, "tiny-button");
    const plus = iconButton("plus", `提高${recipe.label}產能`, "tiny-button");
    const remove = iconButton("close", `移除${recipe.label}`, "tiny-button danger");
    minus.addEventListener("click", act(() => adjustProductionAllocation(ctx.getWorld(), building.id, job.recipeId, -10)));
    plus.addEventListener("click", act(() => adjustProductionAllocation(ctx.getWorld(), building.id, job.recipeId, 10)));
    remove.addEventListener("click", act(() => removeProductionJob(ctx.getWorld(), building.id, job.recipeId)));
    controls.append(minus, plus, remove);
    row.append(info, controls);
    root.append(row);
  }
  const addable = building.recipes.map(id => recipes[id]).filter(recipe => !building.jobs.some(job => job.recipeId === recipe.id));
  if (!addable.length) return;
  const select = el("select", "field-control");
  select.setAttribute("aria-label", "新增配方");
  for (const recipe of addable) {
    const option = el("option", "", recipe.label);
    option.value = recipe.id;
    select.append(option);
  }
  const add = iconButton("plus", "加入生產排程", "small");
  add.addEventListener("click", () => {
    const result = addProductionJob(ctx.getWorld(), building.id, select.value);
    if (!result.ok) notify(result.reason);
    onWorldChange();
    refresh(true);
  });
  root.append(el("div", "action-row", ""), select, add);
}

function iconButton(iconName, label, className) {
  const button = el("button", `icon-button ${className}`, "");
  button.type = "button";
  button.setAttribute("aria-label", label);
  button.title = label;
  button.append(icon(iconName, 16));
  return button;
}
