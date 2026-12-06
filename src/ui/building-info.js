/**
 * 建築資訊區塊（懸浮卡片內容）：庫存、升級、訓練、採集、發電、攻擊站與生產排程。
 * 新增建築的顯示規則時改這裡；建築本身的數值在 src/data/buildings.js。
 * ctx: { root, notify, onWorldChange, refresh }
 */
import {
  addProductionJob, removeProductionJob, adjustProductionAllocation, setBuildingOutput, getBuildingDefinitions,
  getRecipeDefinitions, getResourceDefinitions, getExtractionInfo, getUpgradeCost, upgradeBuilding,
  getRepairCost, repairBuilding, getResourceFlowSummary, MAX_BUILDING_LEVEL
} from "../simulation/world.js";
import {
  AIRCRAFT_SPECS, STATION_WEAPONS, TRAIN_COST, TRAIN_SECONDS, UNIT_TYPES, WIRE,
  demolishBuilding, getDemolishRefund, isUnitTrainer, launchSortie, setAutoTrain, trainUnit,
  unitCapFor, unitCount, unitLockReason, weaponsFor
} from "../simulation/combat.js";
import { generatorSpec, policyActive, powerFactor } from "../simulation/tech.js";
import { el, formatAmount, inventoryTotal } from "./dom.js";
import { icon } from "./icons.js";

const JOB_STATES = { waiting: "待命", working: "生產中", paused: "已暫停" };
let confirmDemolish = { id: null, until: 0 };

export function renderBuildingInfo(ctx, world, building) {
  const { root } = ctx;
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
  if ((building.maxShield || 0) > 0) {
    root.append(stat("defense", `護盾 ${Math.ceil(building.shield || 0)} / ${building.maxShield}`, "能量防護罩"));
  }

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

  renderUpgrade(ctx, world, building);
  if (isUnitTrainer(building)) renderTraining(ctx, world, building);
  renderSortie(ctx, world, building);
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

/** 建築等級與品質升級＋受損修復（消耗總部庫存）。 */
function renderUpgrade(ctx, world, building) {
  const { root, notify, onWorldChange, refresh } = ctx;
  const row = el("div", "upgrade-row");
  const isMax = building.level >= MAX_BUILDING_LEVEL;
  row.append(icon("upgrade", 18), el("span", "", isMax ? `Lv ${building.level}（滿級）` : `Lv ${building.level} / ${MAX_BUILDING_LEVEL}`));
  if (building.owner === "player") {
    const cost = getUpgradeCost(building);
    const resources = getResourceDefinitions();
    const button = el("button", "icon-button small", "");
    button.type = "button";
    button.disabled = !cost;
    const costLabel = cost ? Object.entries(cost).map(([r, n]) => `${resources[r]?.label || r} ${n}`).join("、") : "";
    button.setAttribute("aria-label", cost ? `升級至 Lv ${building.level + 1}` : "已達最高等級");
    button.title = cost ? `升級至 Lv ${building.level + 1}（${costLabel}）` : "已達最高等級";
    button.append(icon("upgrade", 18));
    button.addEventListener("click", () => {
      const result = upgradeBuilding(ctx.getWorld(), building.id);
      if (!result.ok) notify(result.reason);
      else { notify(`${building.label} 已升級至 Lv ${result.building.level}！`); onWorldChange("upgrade"); refresh(true); return; }
      onWorldChange();
      refresh(true);
    });
    row.append(button);

    const repairCost = getRepairCost(building);
    if (repairCost) {
      const repairBtn = el("button", "icon-button small", "");
      repairBtn.type = "button";
      const repairLabel = Object.entries(repairCost).map(([r, n]) => `${resources[r]?.label || r} ${n}`).join("、");
      repairBtn.setAttribute("aria-label", "修復建築");
      repairBtn.title = `修復至滿耐久（${repairLabel}）`;
      repairBtn.append(icon("repair", 16));
      repairBtn.addEventListener("click", () => {
        const result = repairBuilding(ctx.getWorld(), building.id);
        if (!result.ok) notify(result.reason);
        else notify(`${building.label} 已修復完畢！`);
        onWorldChange();
        refresh(true);
      });
      row.append(repairBtn);
    }

    if (building.type !== "hq" && building.type !== "outpost") {
      const refund = getDemolishRefund(building);
      const refundLabel = Object.entries(refund).map(([r, n]) => `${resources[r]?.label || r} ${n}`).join("、");
      const activeConfirm = confirmDemolish.id === building.id && Date.now() < confirmDemolish.until;
      const demolishBtn = el("button", `icon-button small${activeConfirm ? " confirming" : ""}`, "");
      demolishBtn.type = "button";
      demolishBtn.setAttribute("aria-label", activeConfirm ? "再點一次確認拆除" : "拆除建築");
      demolishBtn.title = activeConfirm
        ? "再次點擊立即拆除！"
        : (refundLabel ? `拆除建築（回收 50%：${refundLabel}）` : "拆除建築");
      demolishBtn.append(icon("trash", 16));
      demolishBtn.addEventListener("click", () => {
        const now = Date.now();
        if (confirmDemolish.id !== building.id || now >= confirmDemolish.until) {
          confirmDemolish = { id: building.id, until: now + 3500 };
          notify(refundLabel ? `再點一次垃圾桶確認拆除「${building.label}」（回收 ${refundLabel}）` : `再點一次垃圾桶確認拆除「${building.label}」`);
          refresh(true);
          return;
        }
        confirmDemolish = { id: null, until: 0 };
        const result = demolishBuilding(ctx.getWorld(), building.id, "player");
        if (!result.ok) notify(result.reason);
        else {
          const back = Object.entries(result.refund).map(([r, n]) => `${resources[r]?.label || r} ${n}`).join("、");
          notify(back ? `已拆除「${building.label}」，回收 ${back}。` : `已拆除「${building.label}」。`);
        }
        onWorldChange();
        refresh(true);
      });
      row.append(demolishBtn);
    }
  }
  root.append(row);
}

/** 機場或起飛測試工廠之空中出擊介面。 */
function renderSortie(ctx, world, building) {
  if (building.owner !== "player") return;
  const isAirfield = building.type === "airfield";
  const canFactoryTakeoff = policyActive(world, "takeoffTest")
    && ["jetFactory", "bomberFactory", "hiTechFactory"].includes(building.type);
  if (!isAirfield && !canFactoryTakeoff) return;

  const { root, notify, onWorldChange, refresh, onStartTargetSortie } = ctx;
  const kinds = Object.keys(AIRCRAFT_SPECS).filter(k => (building.inventory[k] || 0) >= 1);
  if (!kinds.length) {
    if (isAirfield) root.append(stat("aviation", "尚無停駐飛機（請由工廠調撥）", "出擊單位"));
    return;
  }
  for (const kind of kinds) {
    const count = Math.floor(building.inventory[kind]);
    const spec = AIRCRAFT_SPECS[kind];
    const row = el("div", "action-row");
    row.append(icon("aviation", 18), el("span", "", `${spec.label} ×${count}`));
    if (onStartTargetSortie) {
      const targetBtn = iconButton("crosshair", `指定地點出擊${spec.label}`, "small");
      targetBtn.addEventListener("click", () => onStartTargetSortie(building.id, kind, spec.label));
      row.append(targetBtn);
    }
    const btn = iconButton("aviation", `立即出擊${spec.label}（直撲敵基地）`, "small");
    btn.addEventListener("click", () => {
      const result = launchSortie(ctx.getWorld(), building.id, kind);
      if (!result.ok) notify(result.reason);
      else notify(`${spec.label} 已升空出擊！`);
      onWorldChange();
      refresh(true);
    });
    row.append(btn);
    root.append(row);
  }
}

function renderTraining(ctx, world, building) {
  if (building.owner !== "player") return;
  const { root, notify, onWorldChange, refresh } = ctx;
  const row = el("div", "action-row train-row");
  const count = unitCount(world, "player");
  const resources = getResourceDefinitions();
  const isAuto = Boolean(building.autoTrain);
  const autoKind = building.autoTrain || building.training?.kind || "infantry";

  if (building.training) {
    const spec = UNIT_TYPES[building.training.kind || "infantry"] || UNIT_TYPES.infantry;
    const dur = building.training.duration || TRAIN_SECONDS;
    row.append(icon("train", 18), el("span", "", `訓練${spec.short} ${Math.floor(building.training.progress)} / ${dur}s`));
  } else {
    const group = el("div", "train-unit-grid");
    for (const spec of Object.values(UNIT_TYPES)) {
      const locked = unitLockReason(world, spec.id);
      const btn = el("button", `tiny-button wide unit-train-btn${locked ? " locked" : ""}`, spec.short);
      btn.type = "button";
      const costText = Object.entries(spec.cost).map(([r, n]) => `${resources[r]?.label || r} ${n}`).join("、");
      const speedBoost = (building.type === "barracks" ? 1.5 : 1) * (building.quality || 1);
      const sec = (spec.duration / speedBoost).toFixed(1).replace(/\.0$/, "");
      btn.setAttribute("aria-label", spec.id === "infantry" ? "訓練步兵" : `訓練${spec.label}`);
      btn.title = locked
        ? `${spec.label}（需先解鎖：${locked}）`
        : `${spec.label}（${sec}s · HP ${spec.hp} · 攻 ${spec.damage} · 射程 ${spec.range}｜${costText}）`;
      btn.addEventListener("click", () => {
        const w = ctx.getWorld();
        const result = trainUnit(w, "player", spec.id, building.id);
        if (building.autoTrain && !locked) setAutoTrain(w, building.id, spec.id);
        if (!result.ok) notify(result.reason);
        onWorldChange();
        refresh(true);
      });
      group.append(btn);
    }
    row.append(icon("train", 16), group);
  }

  const autoBtn = el("button", `tiny-button wide auto-train-btn${isAuto ? " active" : ""}`, "連續");
  autoBtn.type = "button";
  autoBtn.setAttribute("aria-pressed", String(isAuto));
  autoBtn.setAttribute("aria-label", "自動連續產兵");
  autoBtn.title = isAuto ? `已開啟連續產兵（${UNIT_TYPES[autoKind]?.short || "步兵"}），點擊關閉` : "開啟後自動連續訓練單位";
  autoBtn.addEventListener("click", () => {
    const w = ctx.getWorld();
    const nextKind = isAuto ? null : autoKind;
    setAutoTrain(w, building.id, nextKind);
    notify(nextKind ? `已開啟${building.label}連續自動產兵（${UNIT_TYPES[nextKind].label}）` : `已關閉${building.label}連續產兵`);
    onWorldChange();
    refresh(true);
  });
  row.append(autoBtn, el("span", "muted-copy", `${count} / ${unitCapFor(world, "player")}`));
  root.append(row);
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
  if (building.type === "outpost") {
    root.append(stat("flag", "佔領後提供廣域視野，每 5 秒補給總部木頭、鐵與技術點", "前哨據點"));
  }
  if (building.type === "hq" && building.owner === "player") {
    const flow = getResourceFlowSummary(world, "player");
    const items = Object.entries(flow.rates)
      .filter(([, v]) => Math.abs(v) >= 0.5)
      .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
      .slice(0, 4)
      .map(([r, v]) => `${resources[r]?.label || r} ${v > 0 ? "+" : ""}${Math.round(v)}/分`);
    if (items.length) root.append(stat("route", items.join(" · "), "預估資源淨收支（/分）"));
    if (flow.drains.length) {
      const top = flow.drains.slice(0, 2).map(d => `${d.label} ${resources[d.resource]?.label || d.resource} -${Math.round(d.perMin)}/分`);
      root.append(stat("power", `耗源：${top.join("；")}`, "主要消耗來源"));
    }
  }
  if (!definition) {
    if (building.blockedReason) root.append(el("p", "status-line warn", building.blockedReason));
    return;
  }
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
    const sat = world.powers[building.owner]?.satisfaction ?? 1;
    root.append(stat("power", `${power} · ${Math.round(sat * 100)}%`, "用電 · 電網滿足率"));
  }
  if (definition.station || definition.weapons) renderWeapons(ctx, world, building);
  if (definition.shield) {
    const r = (definition.shield.radius + ((building.level || 1) - 1) * 0.6).toFixed(1);
    root.append(stat("defense", `力場半徑 ${r} 格 · 建築護盾 ${building.maxShield || definition.shield.maxBuildingShield}`, "防護罩力場"));
  }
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
  const resources = getResourceDefinitions();
  const act = fn => () => { fn(); onWorldChange(); refresh(true); };
  for (const job of building.jobs) {
    const recipe = recipes[job.recipeId];
    if (!recipe) continue;
    const row = el("div", "job-row");
    const info = el("div", "job-info");
    const need = Object.entries(recipe.inputs || {})
      .map(([res, qty]) => `${resources[res]?.label || res}×${qty}`)
      .join(" + ");
    info.append(el("strong", "", recipe.label));
    info.append(el("small", "", `${job.allocation}% · ${JOB_STATES[job.state] || job.state} · ${Math.floor(job.progress / recipe.duration * 100)}%${need ? ` · 需 ${need}` : ""}`));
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
  const addRow = el("div", "action-row factory-add-row");
  addRow.append(select, add);
  root.append(addRow);
}

function iconButton(iconName, label, className) {
  const button = el("button", `icon-button ${className}`, "");
  button.type = "button";
  button.setAttribute("aria-label", label);
  button.title = label;
  button.append(icon(iconName, 16));
  return button;
}
