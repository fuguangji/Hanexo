import { advanceTutorial, getTutorialView, skipTutorialStep } from "../simulation/tutorial.js";
import { el } from "./dom.js";
import { icon } from "./icons.js";

const GLOW_CLASS = "tutorial-glow";

/**
 * 教學卡片：顯示目前步驟、進度燈條與「略過／離開」。
 * 只在步驟改變時重建 DOM；高亮目標是步驟資料裡的 CSS 選擇器。
 */
export function createTutorialPanel({ root, getWorld, onExit, onSkip }) {
  let shownIndex = -2;
  let glowing = null;
  let collapsed = false;

  // 目標可以是以逗號分隔的多個選擇器（桌面與手機各有不同按鈕）；取第一個「真的看得到」的。
  function findVisible(selector) {
    for (const candidate of document.querySelectorAll(selector)) {
      const rect = candidate.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.right > 0 && rect.top < innerHeight && rect.left < innerWidth) return candidate;
    }
    return null;
  }

  function setGlow(selector) {
    const next = selector ? findVisible(selector) : null;
    if (next === glowing) return;
    glowing?.classList.remove(GLOW_CLASS);
    glowing = next;
    glowing?.classList.add(GLOW_CLASS);
  }

  function render(view) {
    const head = el("header", "tutorial-head");
    head.append(icon("book", 18), el("strong", "tutorial-title", view.finished ? "教學完成" : view.step.title));
    const counter = el("span", "lcd tutorial-counter", `${Math.min(view.index + 1, view.total)}/${view.total}`);
    counter.setAttribute("aria-label", `教學進度 ${Math.min(view.index + 1, view.total)} / ${view.total}`);
    head.append(counter);
    head.append(button(collapsed ? "chevronDown" : "chevronUp", collapsed ? "展開教學" : "收合教學", () => { collapsed = !collapsed; refresh(true); }));

    const meter = el("div", "tutorial-meter");
    meter.setAttribute("role", "progressbar");
    meter.setAttribute("aria-valuemin", "0");
    meter.setAttribute("aria-valuemax", String(view.total));
    meter.setAttribute("aria-valuenow", String(view.index));
    for (let i = 0; i < view.total; i++) meter.append(el("i", i < view.index ? "done" : i === view.index ? "current" : ""));

    const body = el("p", "tutorial-body", view.finished
      ? "你已經學會選取、移動、建造、發電、訓練、暫停變速與戰鬥。回主選單開始「個人模式」，面對真正的敵方 AI。"
      : view.step.body);

    const actions = el("div", "tutorial-actions");
    if (!view.finished) actions.append(button("skip", "略過這一步", () => { skipTutorialStep(getWorld()); onSkip?.(); refresh(true); }));
    actions.append(button(view.finished ? "back" : "close", view.finished ? "回主選單" : "離開教學", () => onExit()));
    root.classList.toggle("collapsed", collapsed);
    root.replaceChildren(head, meter, body, actions);
  }

  function button(iconName, label, onClick) {
    const control = el("button", "icon-button small");
    control.type = "button";
    control.setAttribute("aria-label", label);
    control.title = label;
    control.append(icon(iconName, 18));
    control.addEventListener("click", onClick);
    return control;
  }

  function refresh(force = false) {
    const world = getWorld();
    const view = getTutorialView(world);
    if (!view) { hide(); return; }
    if (advanceTutorial(world) || force) force = true;
    const current = getTutorialView(world);
    root.hidden = false;
    if (force || current.index !== shownIndex) {
      shownIndex = current.index;
      render(current);
      root.dataset.finished = String(current.finished);
    }
    setGlow(current.finished ? null : current.step.target === "#game-canvas" ? null : current.step.target);
  }

  function hide() {
    root.hidden = true;
    root.replaceChildren();
    shownIndex = -2;
    setGlow(null);
  }

  return { refresh, hide };
}
