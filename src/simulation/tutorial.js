import { UNIT_STATS, unitCount } from "./combat.js";

/**
 * 教學模式的步驟。每一步完成條件由遊戲狀態判斷；玩家也可以隨時按「下一步」略過。
 * 新增步驟：在 TUTORIAL_STEPS 加一筆（title、text、done）。done 收到 (world, progress)。
 * text 只寫一句操作指示，說明文字由 ui/tutorial.js 顯示。
 */
export const TUTORIAL_STEPS = [
  {
    id: "select",
    title: "選取單位",
    text: "點擊一支藍色的我方單位，或拖曳框選多支單位。",
    done: world => world.selectedUnitIds.length > 0
  },
  {
    id: "move",
    title: "下達移動命令",
    text: "選取單位後，在地圖上按右鍵（觸控：長按）指定目的地。",
    done: (world, progress) => world.units.some(unit => unit.owner === "player" && movedFrom(unit, progress))
  },
  {
    id: "economy",
    title: "建造礦井",
    text: "靠近金屬礦點（地圖上的礦石方塊）建造礦井。建造選單在左側，或按 1–9 選擇建築。",
    done: world => world.structures.some(item => item.owner === "player" && item.type !== "hq" && item.type !== "outpost")
  },
  {
    id: "produce",
    title: "訓練部隊",
    text: "點擊總部後按 R（或點擊總部的訓練按鈕）訓練步兵，需要木材與鐵。",
    done: (world, progress) => unitCount(world, "player") > progress.startUnitCount
  },
  {
    id: "time",
    title: "控制時間",
    text: "按空白鍵暫停；按 Z、X、C、V 切換 1×、2×、4×、0.5× 速度。",
    done: (world, progress) => progress.seen.has("pause") && progress.seen.has("speed")
  },
  {
    id: "enemy",
    title: "認識敵軍",
    text: "紅色是敵方。敵方基地在地圖右側，敵軍會經營工業並定期進攻。",
    done: world => world.units.some(unit => unit.owner === "enemy")
  },
  {
    id: "combat",
    title: "戰鬥",
    text: "選取單位後，對敵軍按右鍵（觸控：長按）即可前往交戰；單位進入射程會自動攻擊。",
    done: world => world.units.some(unit => unit.owner === "enemy" && unit.hp < UNIT_STATS.hp)
      || world.units.some(unit => unit.owner === "player" && unit.hp < UNIT_STATS.hp)
  },
  {
    id: "finish",
    title: "教學完成",
    text: "你已掌握基本操作。現在可以自由遊玩，或按 ? 查看所有快捷鍵。",
    done: () => false
  }
];

/** 建立一局教學的進度；startPositions 記錄開局位置，用來判斷單位是否已移動。 */
export function createTutorialProgress(world) {
  return {
    step: 0,
    startPositions: new Map(world.units.filter(unit => unit.owner === "player").map(unit => [unit.id, { x: unit.x, y: unit.y }])),
    startUnitCount: unitCount(world, "player"),
    seen: new Set()
  };
}

function movedFrom(unit, progress) {
  const start = progress.startPositions.get(unit.id);
  return !start || start.x !== unit.x || start.y !== unit.y;
}

/** 記錄玩家做過的操作（例如 "pause"、"speed"）。 */
export function markTutorial(progress, key) {
  progress.seen.add(key);
}

/** 目前步驟；已完成的步驟會依序前進。回傳步驟物件。 */
export function advanceTutorial(progress, world) {
  while (progress.step < TUTORIAL_STEPS.length - 1 && TUTORIAL_STEPS[progress.step].done(world, progress)) {
    progress.step += 1;
  }
  return TUTORIAL_STEPS[progress.step];
}

/** 玩家按「下一步」時呼叫。 */
export function skipTutorialStep(progress) {
  progress.step = Math.min(progress.step + 1, TUTORIAL_STEPS.length - 1);
  return TUTORIAL_STEPS[progress.step];
}
