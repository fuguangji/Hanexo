import { STATION_WEAPONS, TRAIN_COST, TRAIN_SECONDS, UNIT_CAP, WIRE, trainUnit, unitCount, weaponsFor } from "../simulation/combat.js";
import {
  addProductionJob, removeProductionJob, adjustProductionAllocation, createTransferOrder, setBuildingOutput,
  getSelectedEntities, getRecipeDefinitions, getResourceDefinitions, getBuildingDefinitions
} from "../simulation/world.js";
import { acceptsResource, generatorSpec, powerFactor } from "../simulation/tech.js";
import { getExtractionInfo, getNodeInfo } from "../simulation/world.js";
import { RESOURCE_NODE_DEFINITIONS } from "../data/map.js";
import { el, formatAmount, inventoryTotal } from "./dom.js";


/**
 * 檢視器與調撥表單。每次更新先算「簽章」，內容沒變就完全不動 DOM，
 * 這樣輸入框、下拉選單不會被打斷，也省去每 400 毫秒重建一次節點。
 */
const JOB_STATES = { waiting: "待命", working: "生產中", paused: "已暫停" };

export function createInspector({ root, transferSection, transferForm, hint, getWorld, notify, onWorldChange = () => {}, isInspectorOpen, isLogisticsOpen }) {
  let inspectorSignature = "";
  let transferSignature = "";

  function refresh(force = false) {
    const world = getWorld();
    if (!world) return;
    const selected = getSelectedEntities(world);
    hint.textContent = selectionSummary(selected);
    if (isLogisticsOpen()) refreshTransfer(world, selected.building, force);
    if (isInspectorOpen()) refreshInspector(world, selected, force);
  }

  function selectionSummary({ units, building }) {
    if (units.length) return units.length === 1 ? units[0].name : `已選 ${units.length} 支單位`;
    return building ? building.label : "未選取";
  }

  function refreshInspector(world, selected, force) {
    const signature = JSON.stringify(selected.units.length
      ? selected.units.map(unit => [unit.id, unit.hp, unit.state, unit.stun > 0])
      : selected.building ? [selected.building.id, selected.building.inventory, selected.building.reservedIncoming, selected.building.blockedReason, selected.building.output, selected.building.hp, selected.building.training && Math.floor(selected.building.training.progress), selected.building.cd > 0, Math.round(selected.building.load * 100), world.power.satisfaction.toFixed(2),
        selected.building.jobs.map(job => [job.recipeId, job.allocation, job.state, Math.floor(job.progress * 4)])] : null);
    const nodeSignature = selected.node && !selected.units.length && !selected.building ? JSON.stringify([selected.node.id, Math.floor(selected.node.amount)]) : "";
    const full = signature + nodeSignature;
    if (!force && full === inspectorSignature) return;
    inspectorSignature = full;
    // 使用者正在操作下拉選單時不重建，避免選項被收起。
    if (!force && root.contains(document.activeElement) && document.activeElement.tagName === "SELECT") return;
    root.replaceChildren();

    if (selected.units.length) return renderUnits(selected.units);
    if (selected.node && !selected.building) return renderNode(world, selected.node);
    if (!selected.building) return root.append(el("p", "muted-copy", "點擊單位、建築或礦點以查看資訊。"));
    renderBuilding(world, selected.building);
  }

  function renderUnits(units) {
    root.append(el("p", "inspector-title", units.length === 1 ? units[0].name : `已選取 ${units.length} 支單位`));
    const hp = units.reduce((sum, unit) => sum + unit.hp, 0);
    const maxHp = units.reduce((sum, unit) => sum + unit.maxHp, 0);
    root.append(el("p", "muted-copy", `總生命值 ${hp} / ${maxHp}`));
    const first = units[0];
    root.append(el("p", "muted-copy", `傷害 ${first.damage}　射程 ${first.range} 格　間隔 ${first.cooldown} 秒${units.some(unit => unit.stun > 0) ? "　（被癱瘓）" : ""}`));
    root.append(el("p", "muted-copy", units.some(unit => unit.state === "moving") ? "狀態：移動中" : "狀態：待命"));
  }

  function renderNode(world, node) {
    const info = getNodeInfo(world, node);
    const definition = RESOURCE_NODE_DEFINITIONS[node.type];
    root.append(el("p", "inspector-title", definition.label));
    root.append(el("p", "muted-copy", `剩餘 ${Math.floor(node.amount)} / ${node.maxAmount}　（${node.type === "commonMetal" ? "普通金屬礦井" : "煉礦場"}需在 3 格內）`));
    const meter = el("div", "capacity-meter");
    const fill = el("span", "capacity-fill");
    fill.style.width = `${Math.max(0, info.ratio * 100)}%`;
    meter.append(fill);
    root.append(meter);
    if (info.miners.length) {
      root.append(el("p", "sub-label", "開採中"));
      for (const miner of info.miners) {
        const extraction = getExtractionInfo(world, miner);
        const line = el("p", "inventory-line");
        const resource = resourcesLabel(miner.output);
        line.append(el("span", "", `${miner.label} (${miner.x}, ${miner.y})`), el("strong", "", `${resource} ${extraction ? extraction.perMinute.toFixed(1) : "0"}/分`));
        root.append(line);
      }
    } else {
      root.append(el("p", "muted-copy", "附近沒有我方採集建築。"));
    }
    root.append(el("p", "muted-copy", "可建造：" + info.buildable.map(type => getBuildingDefinitions()[type].label).join("、")));
  }

  function resourcesLabel(resource) { return getResourceDefinitions()[resource]?.label || resource; }

  function renderExtraction(world, building) {
    const info = getExtractionInfo(world, building);
    if (!info) return;
    const perMinute = info.perMinute;
    root.append(el("p", "sub-label", "產能"));
    root.append(el("p", "muted-copy", `目前 ${perMinute.toFixed(1)}/分　（滿速 ${info.nominalPerMinute.toFixed(1)}/分，電網 ${Math.round(info.satisfaction * 100)}%）`));
    if (info.kind === "deposit") {
      root.append(el("p", "muted-copy", info.node ? `鄰近礦點剩餘 ${Math.floor(info.node.amount)}` : "3 格內沒有可用礦點。"));
    }
  }

  function renderBuilding(world, building) {
    const resources = getResourceDefinitions();
    root.append(el("p", "inspector-title", building.label));
    const used = Math.floor(inventoryTotal(building.inventory) + building.reservedIncoming);
    root.append(el("p", "muted-copy", `等級 ${building.level} · 品質 ${building.quality.toFixed(2)} · 耐久 ${Math.ceil(building.hp)} / ${building.maxHp}`));
    const meter = el("div", "capacity-meter");
    meter.setAttribute("role", "meter");
    meter.setAttribute("aria-valuemin", "0");
    meter.setAttribute("aria-valuemax", String(building.capacity));
    meter.setAttribute("aria-valuenow", String(used));
    meter.setAttribute("aria-label", "庫存容量");
    const fill = el("span", "capacity-fill");
    fill.style.width = `${Math.min(100, (used / building.capacity) * 100)}%`;
    meter.append(fill);
    root.append(meter, el("p", "muted-copy", `庫存 ${used} / ${building.capacity}`));

    root.append(el("p", "sub-label", "獨立庫存"));
    const entries = Object.entries(building.inventory).filter(([, amount]) => amount > 0.001);
    if (entries.length) {
      for (const [resource, amount] of entries) {
        const line = el("p", "inventory-line");
        line.append(el("span", "", resources[resource]?.label || resource), el("strong", "", formatAmount(amount)));
        root.append(line);
      }
    } else {
      root.append(el("p", "muted-copy", "目前沒有庫存。"));
    }
    if (building.type === "hq") renderTraining(world, building);
    renderExtraction(world, building);
    renderBuildingRole(world, building);
    if (building.recipes.length) renderFactory(building);
  }

  function renderBuildingRole(world, building) {
    const definition = getBuildingDefinitions()[building.type];
    const resources = getResourceDefinitions();
    const extractor = definition.extractor;
    if (extractor) {
      root.append(el("p", "sub-label", extractor.kind === "deposit" ? "礦點採集" : "地表開採"));
      const select = el("select", "field-control");
      select.setAttribute("aria-label", "開採資源");
      for (const [resource, rate] of Object.entries(extractor.outputs)) {
        const option = el("option", "", `${resources[resource].label}（速率 ${rate}×）`);
        option.value = resource;
        option.selected = resource === building.output;
        select.append(option);
      }
      select.addEventListener("change", () => {
        const result = setBuildingOutput(getWorld(), building.id, select.value);
        if (!result.ok) notify(result.reason);
        onWorldChange();
        refresh(true);
      });
      root.append(select);
      if (extractor.inputs) root.append(el("p", "muted-copy", `每產出 1 單位消耗：${Object.entries(extractor.inputs).map(([r, n]) => `${resources[r].label} ${n}`).join("、")}`));
    }
    if (definition.generator) {
      const spec = generatorSpec(world, building.type, definition.generator);
      root.append(el("p", "sub-label", "發電"));
      const fuels = [resources[spec.fuel].label, spec.coolant ? resources.coolant.label : null].filter(Boolean).join("＋");
      root.append(el("p", "muted-copy", `額定 ${Number(spec.output.toFixed(1))}　負載 ${Math.round(building.load * 100)}%　燃料：${fuels}`));
    } else if (definition.power) {
      const power = Number((definition.power * powerFactor(world, building.type)).toFixed(1));
      root.append(el("p", "muted-copy", `用電 ${power}　電網滿足率 ${Math.round(world.power.satisfaction * 100)}%`));
    }
    if (definition.station) {
      const { ammo, range, optionalAmmo } = definition.station;
      root.append(el("p", "sub-label", "攻擊站"));
      root.append(el("p", "muted-copy", `射程 ${range} 格　${optionalAmmo ? "可選補給" : "彈藥"}：${ammo.map(r => resources[r].label).join("、")}`));
      renderWeapons(world, building);
    }
    if (definition.note && !definition.station) root.append(el("p", "muted-copy", definition.note));
    if (building.blockedReason) root.append(el("p", "status-line warn", building.blockedReason));
    else if (extractor || definition.generator || definition.station) root.append(el("p", "status-line", definition.station ? "就緒" : "正常運作中。"));
  }

  function renderWeapons(world, building) {
    if (building.type === "razorWire") {
      root.append(el("p", "muted-copy", `接觸傷害 ${WIRE.damage}／${WIRE.interval} 秒，並使敵人減速；補給冷凍劑可附加定身。`));
    } else if (STATION_WEAPONS[building.type]) {
      const weapons = weaponsFor(world, building);
      root.append(el("p", "muted-copy", `彈藥優先序：${weapons.ammo.map(ammo => `${getResourceDefinitions()[ammo.resource].label}（傷害 ${ammo.damage}${ammo.pierce ? `，穿甲 ${ammo.pierce}` : ""}）`).join(" › ")}`));
      root.append(el("p", "muted-copy", `射擊間隔 ${weapons.cooldown} 秒${weapons.splash ? `，範圍 ${weapons.splash} 格` : ""}${weapons.unitsOnly ? "，只影響單位（癱瘓）" : ""}。`));
    } else {
      root.append(el("p", "muted-copy", "對空與飛機尚未實作，目前只顯示彈藥就緒狀態。"));
    }
  }

  function renderTraining(world, building) {
    root.append(el("p", "sub-label", "訓練單位"));
    const cost = Object.entries(TRAIN_COST).map(([resource, amount]) => `${getResourceDefinitions()[resource].label} ${amount}`).join("、");
    const count = unitCount(world, "player");
    if (building.training) {
      root.append(el("p", "muted-copy", `訓練中… ${Math.floor(building.training.progress)} / ${TRAIN_SECONDS} 秒`));
    } else {
      const button = el("button", "small-button full-width", "訓練步兵小隊");
      button.type = "button";
      button.addEventListener("click", () => {
        const result = trainUnit(getWorld(), "player");
        if (!result.ok) notify(result.reason);
        onWorldChange();
        refresh(true);
      });
      root.append(button);
    }
    root.append(el("p", "muted-copy", `成本：${cost}（${TRAIN_SECONDS} 秒）　單位 ${count} / ${UNIT_CAP}`));
  }

  function renderFactory(building) {
    const recipes = getRecipeDefinitions();
    const allocated = building.jobs.reduce((sum, job) => sum + job.allocation, 0);
    root.append(el("p", "sub-label", `生產排程（已分配 ${allocated}%）`));
    const act = (fn) => () => { fn(); onWorldChange(); refresh(true); };
    for (const job of building.jobs) {
      const recipe = recipes[job.recipeId];
      if (!recipe) continue;
      const row = el("div", "job-row");
      const info = el("div", "job-info");
      info.append(el("strong", "", recipe.label));
      info.append(el("small", "", `${job.allocation}% · ${JOB_STATES[job.state] || job.state} · ${Math.floor(job.progress / recipe.duration * 100)}%`));
      const controls = el("div", "job-controls");
      const minus = el("button", "tiny-button", "−");
      const plus = el("button", "tiny-button", "+");
      const remove = el("button", "tiny-button danger", "×");
      minus.type = plus.type = remove.type = "button";
      minus.setAttribute("aria-label", `降低${recipe.label}產能`);
      plus.setAttribute("aria-label", `提高${recipe.label}產能`);
      remove.setAttribute("aria-label", `移除${recipe.label}`);
      minus.addEventListener("click", act(() => adjustProductionAllocation(getWorld(), building.id, job.recipeId, -10)));
      plus.addEventListener("click", act(() => adjustProductionAllocation(getWorld(), building.id, job.recipeId, 10)));
      remove.addEventListener("click", act(() => removeProductionJob(getWorld(), building.id, job.recipeId)));
      controls.append(minus, plus, remove);
      row.append(info, controls);
      root.append(row);
    }
    const select = el("select", "field-control");
    select.setAttribute("aria-label", "新增配方");
    for (const recipe of building.recipes.map(id => recipes[id])) {
      if (building.jobs.some(job => job.recipeId === recipe.id)) continue;
      const option = el("option", "", recipe.label);
      option.value = recipe.id;
      select.append(option);
    }
    const add = el("button", "small-button full-width", "加入生產排程");
    add.type = "button";
    add.disabled = !select.options.length;
    add.addEventListener("click", () => {
      const result = addProductionJob(getWorld(), building.id, select.value);
      if (!result.ok) notify(result.reason);
      onWorldChange();
      refresh(true);
    });
    root.append(el("p", "sub-label", "新增配方"), select, add);
  }

  function refreshTransfer(world, source, force) {
    const destinations = source ? world.structures.filter(item => item.owner === "player" && item.id !== source.id) : [];
    if (!source || !destinations.length) {
      transferSection.hidden = true;
      transferSignature = "";
      return;
    }
    const available = Object.entries(source.inventory).filter(([, amount]) => amount >= 1).map(([resource]) => resource);
    const signature = JSON.stringify([source.id, destinations.map(item => item.id), available]);
    if (!force && signature === transferSignature && !transferSection.hidden) return;
    if (!force && transferSection.contains(document.activeElement) && signature !== transferSignature) return;
    transferSignature = signature;
    transferSection.hidden = false;
    renderTransfer(source, destinations, available);
  }

  function renderTransfer(source, destinations, available) {
    const resources = getResourceDefinitions();
    transferForm.replaceChildren();
    const to = el("select", "field-control");
    to.id = "transfer-to";
    for (const destination of destinations) {
      const option = el("option", "", `${destination.label} (${destination.x}, ${destination.y})`);
      option.value = destination.id;
      to.append(option);
    }
    const what = el("select", "field-control");
    what.id = "transfer-resource";
    const amount = el("input", "field-control");
    amount.id = "transfer-amount";
    amount.type = "number"; amount.min = "1"; amount.step = "1"; amount.inputMode = "numeric";
    const submit = el("button", "small-button full-width", "建立運輸訂單");
    submit.type = "button";
    const note = el("p", "muted-copy", "");

    // 只列出目的地會接收的資源。
    const fillResources = () => {
      const destination = destinations.find(item => item.id === to.value);
      const usable = available.filter(resource => destination && acceptsResource(getWorld(), destination.type, resource));
      what.replaceChildren();
      for (const resource of usable) {
        const option = el("option", "", `${resources[resource]?.label || resource}（${Math.floor(source.inventory[resource])}）`);
        option.value = resource;
        what.append(option);
      }
      submit.disabled = !usable.length;
      note.textContent = usable.length ? "物資會先從來源扣除，抵達後才加入目的地庫存。" : `${destination?.label || "目的地"}不接收來源庫存中的任何資源。`;
      amount.value = usable.length ? String(Math.min(10, Math.floor(source.inventory[what.value] || 1))) : "1";
    };
    to.addEventListener("change", fillResources);
    what.addEventListener("change", () => { amount.value = String(Math.min(10, Math.floor(source.inventory[what.value] || 1))); });
    fillResources();

    submit.addEventListener("click", () => {
      const result = createTransferOrder(getWorld(), source.id, to.value, what.value, amount.value);
      notify(result.ok ? "物資已裝載，運輸途中。" : result.reason);
      onWorldChange();
      refresh(true);
    });
    const label = (text, forId) => { const l = el("label", "field-label", text); l.htmlFor = forId; return l; };
    transferForm.append(label("目的地", "transfer-to"), to, label("資源", "transfer-resource"), what, label("數量", "transfer-amount"), amount, submit, note);
  }

  return { refresh };
}
