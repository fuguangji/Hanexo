import {
  deleteSaveFromStorage, deserializeWorld, listSaveSlots, loadGameFromStorage, saveGameToStorage, serializeWorld
} from "../simulation/save.js";
import { el, formatTime } from "./dom.js";

export function createSaveDialog({ dialog, getWorld, onLoadWorld, notify }) {
  const slotList = dialog.querySelector("#save-slots");
  const jsonArea = dialog.querySelector("#save-json-input");
  const saveNowBtn = dialog.querySelector("#save-new-slot");
  const slotNameInput = dialog.querySelector("#save-slot-name");
  const exportBtn = dialog.querySelector("#save-export-json");
  const importBtn = dialog.querySelector("#save-import-json");

  function renderSlots() {
    slotList.replaceChildren();
    const slots = listSaveSlots();
    if (!slots.length) {
      slotList.append(el("p", "setting-note", "尚無本機存檔。"));
      return;
    }
    for (const meta of slots) {
      const row = el("div", "tech-row");
      const info = el("div", "tech-info");
      const dt = new Date(meta.savedAt || Date.now()).toLocaleString("zh-TW", { hour12: false });
      info.append(
        el("strong", "", meta.name),
        el("small", "", `時間 ${formatTime(meta.elapsedSeconds || 0)} · 建築 ${meta.buildings || 0} · 單位 ${meta.units || 0} · ${dt}`)
      );
      const actions = el("div", "job-controls");
      const loadBtn = el("button", "tiny-button wide", "讀取");
      loadBtn.type = "button";
      loadBtn.addEventListener("click", () => {
        const res = loadGameFromStorage(meta.name);
        if (!res.ok) { notify(res.reason); return; }
        onLoadWorld(res.world);
        dialog.close();
        notify(`已讀取存檔「${meta.name}」`);
      });
      const delBtn = el("button", "tiny-button danger", "×");
      delBtn.type = "button";
      delBtn.setAttribute("aria-label", `刪除存檔 ${meta.name}`);
      delBtn.addEventListener("click", () => {
        deleteSaveFromStorage(meta.name);
        renderSlots();
      });
      actions.append(loadBtn, delBtn);
      row.append(info, actions);
      slotList.append(row);
    }
  }

  saveNowBtn?.addEventListener("click", () => {
    const world = getWorld();
    if (!world) { notify("請先進入遊戲再儲存。"); return; }
    const name = (slotNameInput?.value || "").trim() || `存檔-${new Date().toTimeString().slice(0, 5)}`;
    const res = saveGameToStorage(world, name);
    if (!res.ok) notify(res.reason);
    else {
      notify(`已儲存至「${name}」`);
      if (slotNameInput) slotNameInput.value = "";
      renderSlots();
    }
  });

  exportBtn?.addEventListener("click", () => {
    const world = getWorld();
    if (!world) { notify("請先進入遊戲再匯出。"); return; }
    const json = serializeWorld(world);
    if (jsonArea) jsonArea.value = json;
    navigator.clipboard?.writeText?.(json).catch(() => {});
    notify("已匯出存檔 JSON（並嘗試複製到剪貼簿）。");
  });

  importBtn?.addEventListener("click", () => {
    const raw = (jsonArea?.value || "").trim();
    if (!raw) { notify("請先貼上存檔 JSON。"); return; }
    try {
      const world = deserializeWorld(raw);
      onLoadWorld(world);
      dialog.close();
      notify("已從 JSON 還原戰局！");
    } catch (err) {
      notify(err?.message || "JSON 存檔格式無效。");
    }
  });

  return {
    open() {
      renderSlots();
      if (!dialog.open) dialog.showModal();
    }
  };
}
