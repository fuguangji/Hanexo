import { BUILDING_CATEGORIES, BUILDING_DEFINITIONS, BUILDING_ORDER, RESOURCE_DEFINITIONS } from "../simulation/economy.js";
import { buildingLockReason, isBuildingUnlocked } from "../simulation/tech.js";
import { buildingIcon } from "./building-icons.js";
import { el } from "./dom.js";
import { hotkeyTitle } from "./hotkeys.js";
import { icon } from "./icons.js";

const costText = cost => Object.entries(cost).map(([resource, amount]) => `${RESOURCE_DEFINITIONS[resource]?.label || resource} ${amount}`).join("　") || "免費";

/**
 * 建造選單：分類分頁（圖示）＋建築圖示格。數字鍵 1–9 選分類內第 N 項，Q／E 切換分類。
 * 名稱、成本與鎖定原因顯示在下方的說明列（滑過、聚焦或選取時）。
 */
export function createBuildMenu({ root, onSelect }) {
  const categories = BUILDING_CATEGORIES
    .map(category => ({ ...category, types: BUILDING_ORDER.filter(type => BUILDING_DEFINITIONS[type].category === category.id) }))
    .filter(category => category.types.length);
  let active = 0;
  let hovered = null;
  let lastState = { inventory: {}, activeType: null, world: null };
  const tabs = el("div", "build-tabs");
  tabs.setAttribute("role", "tablist");
  const grid = el("div", "build-grid");
  const detail = el("p", "build-detail");
  detail.setAttribute("aria-live", "polite");
  root.replaceChildren(tabs, grid, detail);

  const tabButtons = categories.map((category, index) => {
    const button = el("button", "build-tab");
    button.type = "button";
    button.setAttribute("role", "tab");
    button.setAttribute("aria-label", category.label);
    button.title = `${category.label}（Q／E 切換分類）`;
    button.append(icon(category.id, 20));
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
      button.setAttribute("aria-pressed", "false");
      button.append(buildingIcon(type), el("kbd", "key-badge", index < 9 ? String(index + 1) : ""));
      const lock = el("span", "lock-badge");
      lock.append(icon("lock", 12));
      button.append(lock);
      button.addEventListener("click", () => onSelect(type));
      const show = () => { hovered = type; renderDetail(); };
      const hide = () => { hovered = null; renderDetail(); };
      button.addEventListener("pointerenter", show);
      button.addEventListener("pointerleave", hide);
      button.addEventListener("focus", show);
      button.addEventListener("blur", hide);
      grid.append(button);
    });
    paint();
  }

  function renderDetail() {
    const type = lastState.activeType || hovered;
    if (!type) { detail.textContent = categories[active].label; detail.classList.remove("locked"); return; }
    const definition = BUILDING_DEFINITIONS[type];
    const locked = lastState.world && !isBuildingUnlocked(lastState.world, type);
    detail.classList.toggle("locked", Boolean(locked));
    detail.textContent = locked
      ? `${definition.label}　${buildingLockReason(lastState.world, type)}`
      : `${definition.label}　${costText(definition.cost)}${definition.power ? `　用電 ${definition.power}` : ""}`;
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
      button.setAttribute("aria-pressed", String(type === lastState.activeType));
    }
    renderDetail();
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
