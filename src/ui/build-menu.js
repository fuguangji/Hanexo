import { BUILDING_CATEGORIES, BUILDING_DEFINITIONS, BUILDING_ORDER, RESOURCE_DEFINITIONS } from "../simulation/economy.js";
import { buildingLockReason, isBuildingUnlocked } from "../simulation/tech.js";
import { buildingIcon } from "./building-icons.js";
import { el } from "./dom.js";
import { hotkeyTitle } from "./hotkeys.js";
import { icon } from "./icons.js";

const costText = cost => Object.entries(cost).map(([resource, amount]) => `${RESOURCE_DEFINITIONS[resource]?.label || resource} ${amount}`).join("　") || "免費";

/**
 * 建造選單：分類分頁（圖示）＋建築圖示格。數字鍵 1–9 選分類內第 N 項，Q／E 切換分類。
 * 每個按鈕都直接標示名稱；下方說明列顯示最近點選／已選建築的成本、用電與鎖定原因，
 * 觸控裝置沒有滑鼠懸浮，不能把資訊只放在 title。
 */
export function createBuildMenu({ root, onSelect }) {
  const categories = BUILDING_CATEGORIES
    .map(category => ({ ...category, types: BUILDING_ORDER.filter(type => BUILDING_DEFINITIONS[type].category === category.id) }))
    .filter(category => category.types.length);
  let active = 0;
  let lastState = { inventory: {}, activeType: null, world: null };
  let focusType = null;
  const tabs = el("div", "build-tabs");
  tabs.setAttribute("role", "tablist");
  const grid = el("div", "build-grid");
  const hint = el("p", "build-hint");
  hint.setAttribute("aria-live", "polite");
  root.replaceChildren(tabs, grid, hint);

  const tabButtons = categories.map((category, index) => {
    const button = el("button", "build-tab");
    button.type = "button";
    button.setAttribute("role", "tab");
    button.setAttribute("aria-label", category.label);
    button.title = `${category.label}（Q／E 切換分類）`;
    button.append(icon(category.id, 20), el("span", "tab-label", category.label));
    button.addEventListener("click", () => setCategory(index));
    tabs.append(button);
    return button;
  });

  function renderGrid() {
    grid.replaceChildren();
    categories[active].types.forEach((type, index) => {
      const definition = BUILDING_DEFINITIONS[type];
      const button = el("button", "build-button");
      button.type = "button";
      button.dataset.build = type;
      button.setAttribute("aria-label", definition.label);
      button.title = `${definition.label}　${costText(definition.cost)}${definition.power ? `　用電 ${definition.power}` : ""}`;
      button.setAttribute("aria-pressed", "false");
      button.append(buildingIcon(type), el("span", "build-name", definition.label), el("kbd", "key-badge", index < 9 ? String(index + 1) : ""));
      const lock = el("span", "lock-badge");
      lock.append(icon("lock", 12));
      button.append(lock);
      button.addEventListener("click", () => { focusType = type; onSelect(type); paint(); });
      grid.append(button);
    });
    paint();
  }

  function paint() {
    tabButtons.forEach((button, index) => {
      button.classList.toggle("active", index === active);
      button.setAttribute("aria-selected", String(index === active));
    });
    for (const button of grid.children) {
      const type = button.dataset.build;
      const affordable = Object.entries(BUILDING_DEFINITIONS[type].cost).every(([resource, amount]) => (lastState.inventory[resource] || 0) + 1e-9 >= amount);
      const locked = Boolean(lastState.world) && !isBuildingUnlocked(lastState.world, type);
      button.classList.toggle("active", type === lastState.activeType);
      button.classList.toggle("unaffordable", !affordable && !locked);
      button.classList.toggle("locked", locked);
      button.title = locked
        ? `${BUILDING_DEFINITIONS[type].label}：${buildingLockReason(lastState.world, type)}`
        : `${BUILDING_DEFINITIONS[type].label}　${costText(BUILDING_DEFINITIONS[type].cost)}`;
      button.setAttribute("aria-pressed", String(type === lastState.activeType));
    }
    paintHint();
  }

  function paintHint() {
    const type = lastState.activeType || (categories[active].types.includes(focusType) ? focusType : null);
    hint.classList.remove("warn");
    if (!type) { hint.textContent = "點選建築，再點地圖空地放置。"; return; }
    const definition = BUILDING_DEFINITIONS[type];
    if (lastState.world && !isBuildingUnlocked(lastState.world, type)) {
      hint.classList.add("warn");
      hint.textContent = `${definition.label}：${buildingLockReason(lastState.world, type)}`;
      return;
    }
    const lacking = Object.entries(definition.cost).filter(([resource, amount]) => (lastState.inventory[resource] || 0) + 1e-9 < amount);
    hint.classList.toggle("warn", lacking.length > 0);
    hint.textContent = `${definition.label}　${costText(definition.cost)}${definition.power ? `　用電 ${definition.power}` : ""}${lacking.length ? `（缺 ${lacking.map(([resource]) => RESOURCE_DEFINITIONS[resource]?.label || resource).join("、")}）` : ""}`;
  }

  function setCategory(index) {
    active = (index + categories.length) % categories.length;
    renderGrid();
  }

  renderGrid();

  return {
    refresh(inventory, activeType, world = null) {
      lastState = { inventory, activeType, world };
      paint();
    },
    cycleCategory(step) { setCategory(active + step); },
    /** 選擇目前分類的第 n 項（1 起算）；回傳該建築類型。 */
    selectSlot(n) {
      const type = categories[active].types[n - 1];
      if (type) onSelect(type);
      return type || null;
    },
    showCategoryOf(type) {
      const index = categories.findIndex(category => category.types.includes(type));
      if (index >= 0 && index !== active) setCategory(index);
    },
    hotkeyHint: hotkeyTitle("categoryNext")
  };
}
