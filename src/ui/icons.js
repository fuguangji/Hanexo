/**
 * 介面圖示（24×24、線條風格）。新增圖示：在 ICONS 加一筆 path 字串，
 * 以 icon("名稱") 取得 <svg>。建築圖示不在這裡，由 building-icons.js 用遊戲內的繪圖產生。
 */
const SVG_NS = "http://www.w3.org/2000/svg";

const ICONS = {
  play: "M7 5l12 7-12 7z",
  pause: "M8 5v14M16 5v14",
  speedHalf: "M11 8l4 4-4 4M6 12h.01",
  speed1: "M9 6l6 6-6 6",
  speed2: "M5 6l6 6-6 6M12 6l6 6-6 6",
  speed4: "M3 6l5 6-5 6M10 6l5 6-5 6M17 6l5 6-5 6",
  zoomIn: "M11 4a7 7 0 100 14 7 7 0 000-14zM21 21l-5-5M8 11h6M11 8v6",
  zoomOut: "M11 4a7 7 0 100 14 7 7 0 000-14zM21 21l-5-5M8 11h6",
  fit: "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5M9 9h6v6H9z",
  hq: "M12 3v4M12 17v4M3 12h4M17 12h4M12 8a4 4 0 100 8 4 4 0 000-8z",
  move: "M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3",
  settings: "M12 9a3 3 0 100 6 3 3 0 000-6zM19 12a7 7 0 00-.1-1.2l2-1.5-2-3.4-2.3 1a7 7 0 00-2-1.2L14.2 3h-4l-.4 2.7a7 7 0 00-2 1.2l-2.3-1-2 3.4 2 1.5a7 7 0 000 2.4l-2 1.5 2 3.4 2.3-1a7 7 0 002 1.2l.4 2.7h4l.4-2.7a7 7 0 002-1.2l2.3 1 2-3.4-2-1.5c.1-.4.1-.8.1-1.2z",
  tech: "M9 3h6M10 3v6l-5 9a2 2 0 002 3h10a2 2 0 002-3l-5-9V3M8 15h8",
  help: "M9.5 9a2.5 2.5 0 114 2c-.9.6-1.5 1.1-1.5 2.2M12 17v.5M12 3a9 9 0 100 18 9 9 0 000-18z",
  back: "M15 5l-7 7 7 7",
  close: "M6 6l12 12M18 6L6 18",
  skip: "M6 6l8 6-8 6zM18 6v12",
  book: "M4 5a2 2 0 012-2h13v16H6a2 2 0 00-2 2zM4 19a2 2 0 012-2h13M9 7h6",
  train: "M9 8a3 3 0 106 0 3 3 0 00-6 0zM5 20a7 7 0 0114 0M19 4v6M16 7h6",
  unit: "M12 5a3 3 0 100 6 3 3 0 000-6zM6 20a6 6 0 0112 0",
  building: "M4 20V9l8-5 8 5v11zM9 20v-6h6v6",
  minus: "M6 12h12",
  plus: "M12 6v12M6 12h12",
  lock: "M7 11V8a5 5 0 0110 0v3M6 11h12v9H6z",
  more: "M5 12h.01M12 12h.01M19 12h.01",
  chevronLeft: "M15 6l-6 6 6 6",
  chevronRight: "M9 6l6 6-6 6",
  chevronUp: "M6 15l6-6 6 6",
  chevronDown: "M6 9l6 6 6-6",
  // 建造分類
  extraction: "M4 20l9-9M13 11l-3-5 5-2 4 4-2 5-4-2M6 18l-2 2",
  energy: "M13 3L5 14h6l-1 7 8-11h-6z",
  industry: "M12 9a3 3 0 100 6 3 3 0 000-6zM12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1",
  munitions: "M9 20V9l3-5 3 5v11zM9 14h6",
  aviation: "M12 3l2 7 8 3v2l-8-1-1 5 3 2v1l-5-1-5 1v-1l3-2-1-5-8 1v-2l8-3z",
  defense: "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z",
  storage: "M4 8l8-4 8 4v10l-8 4-8-4zM4 8l8 4 8-4M12 12v10",
  // 介面與資訊
  hammer: "M14 4l6 6-3 3-6-6zM11 7l-7 7 3 3 7-7M4 20l2-2",
  clock: "M12 3a9 9 0 100 18 9 9 0 000-18zM12 7v5l3 2",
  flag: "M5 21V4M5 4h11l-2 4 2 4H5",
  user: "M12 12a4 4 0 100-8 4 4 0 000 8zM4 21a8 8 0 0116 0",
  login: "M10 17l5-5-5-5M15 12H3M14 4h5a2 2 0 012 2v12a2 2 0 01-2 2h-5",
  transfer: "M4 8h13l-3-3M20 16H7l3 3",
  upgrade: "M12 19V5M6 11l6-6 6 6",
  send: "M4 12l16-8-6 16-2-7z",
  plain: "M3 17c3-3 6 3 9 0s6 3 9 0M3 9c3-3 6 3 9 0s6 3 9 0",
  rough: "M2 20l7-12 4 6 2-3 5 9z",
  water: "M3 9c2.5-2 4.5 2 7 0s4.5 2 7 0 4.5 2 4 0M3 15c2.5-2 4.5 2 7 0s4.5 2 7 0 4.5 2 4 0",
  tile: "M4 4h16v16H4zM4 12h16M12 4v16",
  node: "M12 3l8 6-8 12L4 9z",
  power: "M13 3L5 14h6l-1 7 8-11h-6z",
  save: "M5 3h11l3 3v15H5zM8 3v5h8V3M8 14h8v7H8z",
  route: "M4 6h7a3 3 0 013 3v6a3 3 0 003 3h3M17 15l3 3-3 3",
  repair: "M14.7 6.3a1 1 0 000 1.4l1.6 1.6a1 1 0 001.4 0l3.77-3.77a6 6 0 01-7.94 7.94l-6.91 6.91a2.12 2.12 0 01-3-3l6.91-6.91a6 6 0 017.94-7.94l-3.76 3.76z",
  crosshair: "M12 2v4M12 18v4M2 12h4M18 12h4M12 7a5 5 0 100 10 5 5 0 000-10z",
  sound: "M11 5L6 9H2v6h4l5 4V5zM15.5 8.5a5 5 0 010 7M19 5a10 10 0 010 14",
  soundOff: "M11 5L6 9H2v6h4l5 4V5zM23 9l-6 6M17 9l6 6",
  attackMove: "M5 19L19 5M14 5h5v5M7 9l8 8M9 17l-2-2",
  supply: "M12 3v12M8 11l4 4 4-4M4 17v2a2 2 0 002 2h12a2 2 0 002-2v-2",
  trash: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6"
};

export function icon(name, size = 20) {
  const path = ICONS[name];
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  svg.classList.add("icon");
  if (path) {
    const shape = document.createElementNS(SVG_NS, "path");
    shape.setAttribute("d", path);
    shape.setAttribute("fill", name === "play" ? "currentColor" : "none");
    shape.setAttribute("stroke", "currentColor");
    shape.setAttribute("stroke-width", "2");
    shape.setAttribute("stroke-linecap", "round");
    shape.setAttribute("stroke-linejoin", "round");
    svg.append(shape);
  }
  return svg;
}

export const iconNames = () => Object.keys(ICONS);
