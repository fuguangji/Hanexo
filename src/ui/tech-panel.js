import { RESOURCE_DEFINITIONS } from "../simulation/economy.js";
import {
  POLICIES, POLICY_SLOTS, TECH_NODES, policyStatus, setPolicy, techCostText, techStatus, unlockTech
} from "../simulation/tech.js";
import { BUILDING_DEFINITIONS } from "../simulation/economy.js";
import { el } from "./dom.js";

const TECH_STATE = { unlocked: "已解鎖", available: "可解鎖", locked: "鎖定中" };
const POLICY_STATE = { active: "生效中", available: "可啟用", locked: "科技未解鎖", pending: "尚未生效" };
const techLabel = id => TECH_NODES.find(node => node.id === id).label;

/** 科技樹與政策面板：內容沒有變就不重建 DOM。 */
export function createTechPanel({ root, getWorld, notify, onWorldChange = () => {}, isOpen }) {
  let signature = "";

  function refresh(force = false) {
    const world = getWorld();
    if (!world || !isOpen()) return;
    const hq = world.structures.find(item => item.id === "hq-player");
    const stock = Object.entries(hq.inventory).map(([key, amount]) => [key, Math.floor(amount)]);
    const next = JSON.stringify([world.tech, stock]);
    if (!force && next === signature) return;
    signature = next;
    render(world, hq);
  }

  function act(fn) {
    return () => {
      const result = fn(getWorld());
      if (!result.ok) notify(result.reason);
      onWorldChange();
      refresh(true);
    };
  }

  function render(world, hq) {
    root.replaceChildren();
    const points = Math.floor(hq.inventory.techPoints || 0);
    const head = el("div", "tech-head");
    head.append(el("span", "", "總部技術點"), el("strong", "lcd", String(points)));
    root.append(head);
    root.append(el("p", "sub-label", "升級路線"));
    for (const node of TECH_NODES) {
      if (node.id === "base") continue;
      const status = techStatus(world, node.id);
      const row = el("div", `tech-row ${status}`);
      const info = el("div", "tech-info");
      info.append(el("strong", "", node.label));
      const unlocks = node.unlocks.map(type => BUILDING_DEFINITIONS[type].label).join("、");
      info.append(el("small", "", `解鎖：${unlocks}`));
      if (status !== "unlocked") {
        const need = node.requires.length ? `前置：${node.requires.map(techLabel).join("、")}　` : "";
        info.append(el("small", "", `${need}成本：${techCostText(node)}`));
      }
      row.append(info);
      if (status === "unlocked") row.append(el("span", "tech-state", TECH_STATE.unlocked));
      else {
        const button = el("button", "tiny-button wide", status === "available" ? "解鎖" : TECH_STATE.locked);
        button.type = "button";
        button.disabled = status === "locked";
        button.setAttribute("aria-label", `解鎖${node.label}`);
        button.addEventListener("click", act(current => unlockTech(current, node.id)));
        row.append(button);
      }
      root.append(row);
    }

    root.append(el("p", "sub-label", `政策（欄位 ${world.tech.policies.length} / ${POLICY_SLOTS}，啟用時消耗技術點）`));
    for (const policy of POLICIES) {
      const status = policyStatus(world, policy.id);
      const row = el("div", `tech-row policy ${status}`);
      const info = el("div", "tech-info");
      info.append(el("strong", "", policy.label), el("small", "", policy.description));
      if (status === "pending") info.append(el("small", "warn-text", `${policy.pending}，暫時無法啟用。`));
      else if (status === "locked") info.append(el("small", "", `需先解鎖：${techLabel(policy.requires)}`));
      else if (status === "available") info.append(el("small", "", `啟用成本：技術點 ${policy.cost}`));
      row.append(info);
      const active = status === "active";
      const button = el("button", "tiny-button wide", active ? "停用" : status === "pending" ? "待開放" : "啟用");
      button.type = "button";
      button.disabled = status === "pending" || status === "locked";
      button.setAttribute("aria-label", `${active ? "停用" : "啟用"}${policy.label}`);
      button.setAttribute("aria-pressed", String(active));
      button.title = POLICY_STATE[status];
      button.addEventListener("click", act(current => setPolicy(current, policy.id, !active)));
      row.append(button);
      root.append(row);
    }
  }

  return { refresh };
}
