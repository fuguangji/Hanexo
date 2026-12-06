/**
 * 快捷鍵登記表：說明對話框、按鈕提示與實際綁定都從這裡讀取。
 * 新增快捷鍵：在 HOTKEYS 加一筆（id、鍵、說明、分組），再於 main.js 的 actions 提供同名處理函式。
 * code 對應 KeyboardEvent.code（與鍵盤配置無關），key 對應 KeyboardEvent.key（符號鍵）。
 */
export const HOTKEYS = [
  { id: "pause", group: "時間", label: "暫停／繼續", codes: ["Space"], show: "空白" },
  { id: "speedHalf", group: "時間", label: "0.5× 速度（減速）", codes: ["KeyV"], show: "V" },
  { id: "speed1", group: "時間", label: "1× 速度", codes: ["KeyZ"], show: "Z" },
  { id: "speed2", group: "時間", label: "2× 速度", codes: ["KeyX"], show: "X" },
  { id: "speed4", group: "時間", label: "4× 速度", codes: ["KeyC"], show: "C" },
  { id: "speedDown", group: "時間", label: "減速一檔", keys: ["["], show: "[" },
  { id: "speedUp", group: "時間", label: "加速一檔", keys: ["]"], show: "]" },

  { id: "move", group: "地圖", label: "移動模式", codes: ["KeyM"], show: "M" },
  { id: "attackMove", group: "地圖", label: "攻擊移動模式", codes: ["KeyK"], show: "K" },
  { id: "fit", group: "地圖", label: "顯示整張地圖", codes: ["KeyF"], show: "F" },
  { id: "home", group: "地圖", label: "回到總部", codes: ["KeyH"], show: "H" },
  { id: "zoomIn", group: "地圖", label: "放大", keys: ["+", "="], show: "+" },
  { id: "zoomOut", group: "地圖", label: "縮小", keys: ["-", "_"], show: "−" },
  { id: "pan", group: "地圖", label: "移動鏡頭", show: "WASD／方向鍵", display: true },
  { id: "selectAll", group: "選取", label: "全選單位", codes: ["KeyA"], ctrl: true, show: "Ctrl+A" },
  { id: "groupSet", group: "選取", label: "將選取單位設為第 1～9 編隊", show: "Ctrl+1–9", display: true },
  { id: "groupCall", group: "選取", label: "選取編隊（連按兩次跳轉鏡頭）", show: "Alt+1–9", display: true },
  { id: "cancel", group: "選取", label: "取消（建造／移動模式）", codes: ["Escape"], show: "Esc" },

  { id: "categoryPrev", group: "建造", label: "上一個分類", codes: ["KeyQ"], show: "Q" },
  { id: "categoryNext", group: "建造", label: "下一個分類", codes: ["KeyE"], show: "E" },
  { id: "slot", group: "建造", label: "選擇分類內第 1～9 項", show: "1–9", display: true },
  { id: "train", group: "建造", label: "總部訓練步兵", codes: ["KeyR"], show: "R" },

  { id: "tech", group: "面板", label: "科技樹與政策", codes: ["KeyT"], show: "T" },
  { id: "save", group: "面板", label: "存檔／讀檔", codes: ["KeyP"], show: "P" },
  { id: "panel", group: "面板", label: "開關建造面板", codes: ["KeyB"], show: "B" },
  { id: "settings", group: "面板", label: "畫質設定", codes: ["KeyG"], show: "G" },
  { id: "mute", group: "面板", label: "切換音效靜音", codes: ["KeyU"], show: "U" },
  { id: "help", group: "面板", label: "快捷鍵說明", keys: ["?", "/"], codes: ["F1"], show: "?" }
];

const BY_ID = Object.fromEntries(HOTKEYS.map(item => [item.id, item]));

export const hotkeyLabel = id => BY_ID[id]?.show || "";
/** 按鈕提示文字，例如「暫停／繼續（空白）」。 */
export const hotkeyTitle = (id, label = BY_ID[id]?.label) => (BY_ID[id]?.show ? `${label}（${BY_ID[id].show}）` : label);

export function matchHotkey(event) {
  const ctrl = event.ctrlKey || event.metaKey;
  return HOTKEYS.find(item => !item.display
    && Boolean(item.ctrl) === ctrl
    && ((item.codes && item.codes.includes(event.code)) || (item.keys && item.keys.includes(event.key)))) || null;
}

export const PAN_KEYS = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1], KeyA: [1, 0], KeyD: [-1, 0], KeyW: [0, 1], KeyS: [0, -1] };
export const slotFromEvent = event => (/^(Digit|Numpad)[1-9]$/.test(event.code) ? Number(event.code.slice(-1)) : 0);
