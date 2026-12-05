import { MAP_UNITS } from "../data/map.js";
import { createUnit, unitCount } from "./combat.js";
import { isWalkable } from "./grid.js";
import { isTechUnlocked } from "./tech.js";

/**
 * 教學模式：一串由世界狀態判定完成的步驟。
 * - 大部分步驟直接檢查世界（有沒有蓋出礦井、解鎖科技…），所以玩家不照順序做也不會卡住：
 *   目前這一步完成後，後面已經達成的步驟會立刻一起跳過。
 * - 無法從世界狀態判斷的操作（鏡頭、暫停、變速）由介面呼叫 reportTutorialEvent 記錄。
 * 教學世界沒有敵方 AI，只有一個不會還擊的訓練標靶。
 */
export const DUMMY_ID = "tutorial-dummy";
const DUMMY_NAME = "訓練標靶";
const DUMMY_HOME = { x: 14, y: 16 };

const isPlayerBuilding = type => building => building.owner === "player" && building.type === type;
const hasBuilding = (world, type) => world.structures.some(isPlayerBuilding(type));
const hasFlag = (world, flag) => world.tutorial.flags.includes(flag);

export const TUTORIAL_STEPS = [
  {
    id: "select", title: "選取單位", target: "#game-canvas",
    body: "點擊地圖上的我方小隊；想一次選全部，按 Ctrl+A。",
    done: world => world.selectedUnitIds.length > 0
  },
  {
    id: "move", title: "下達移動命令", target: "#move-mode, #dock-move",
    body: "選著單位時按滑鼠右鍵（觸控：長按）下令；也可以按「移動」按鈕或 M 鍵，再點擊地圖。",
    done: world => MAP_UNITS.some(start => {
      const unit = world.units.find(item => item.id === start.id);
      return Boolean(unit) && (unit.x !== start.x || unit.y !== start.y);
    })
  },
  {
    id: "camera", title: "移動與縮放鏡頭", target: "#zoom-in, #dock-hq",
    body: "用 WASD／方向鍵、滑鼠中鍵拖曳（觸控：單指拖曳）平移；滾輪或 +／− （觸控：雙指）縮放。按 H 回到總部。",
    done: world => hasFlag(world, "camera")
  },
  {
    id: "mine", title: "建造普通礦井", target: "#build-menu .build-button[data-build=commonMine], #dock-build",
    body: "左側建造選單的「採集」分類，選擇普通礦井（快捷鍵 1），再點擊地圖空地。礦井會把木頭、石頭或石油存進自己的庫存。",
    done: world => hasBuilding(world, "commonMine")
  },
  {
    id: "tech", title: "解鎖「石油」科技", target: "#tech-open, #dock-tech",
    body: "按 T 開啟科技樹，解鎖「石油（電）」。建築依升級路線解鎖，費用從總部庫存扣除。",
    done: world => isTechUnlocked(world, "oil")
  },
  {
    id: "plant", title: "建造火力發電廠", target: "#build-menu .build-tab:nth-child(2), #dock-build",
    body: "按 E 切到「能源」分類，建造火力發電廠。電網供電不足時，礦井與工廠會依滿足率減速。",
    done: world => hasBuilding(world, "thermalPlant")
  },
  {
    id: "fuel", title: "調撥石油當燃料", target: "#game-canvas",
    body: "發電廠只燒自己庫存裡的石油。點選發電廠，在資訊卡底部的「物資調撥」把總部的石油送過去。",
    done: world => world.structures.some(building => isPlayerBuilding("thermalPlant")(building)
      && ((building.inventory.oil || 0) > 0 || world.transferOrders.some(order => order.toId === building.id)))
  },
  {
    id: "train", title: "訓練步兵小隊", target: "#game-canvas",
    body: "按 R 讓總部訓練步兵（30 木頭、20 鐵，約 12 秒，一次一支）。",
    done: world => {
      const hq = world.structures.find(item => item.id === "hq-player");
      return Boolean(hq?.training) || unitCount(world, "player") > MAP_UNITS.length;
    }
  },
  {
    id: "pause", title: "暫停遊戲", target: "#pause-button",
    body: "按空白鍵暫停。暫停中仍可選取、移動鏡頭、建造與下令，適合慢慢規劃。",
    done: world => hasFlag(world, "paused")
  },
  {
    id: "fast", title: "加速", target: ".speed-group, #speed-cycle",
    body: "按 X 切 2×、C 切 4×，或用 ] 逐檔加速。等待生產或訓練時很好用。",
    done: world => hasFlag(world, "fast")
  },
  {
    id: "slow", title: "減速", target: ".speed-group, #speed-cycle",
    body: "按 V 切 0.5×，或用 [ 逐檔減速。戰鬥吃緊時可以放慢來指揮；Z 回到 1×。",
    done: world => hasFlag(world, "slow")
  },
  {
    id: "combat", title: "戰鬥：擊倒訓練標靶", target: "#game-canvas",
    body: "標靶站在總部東側，不會還擊。選取小隊並移動到 3 格內，單位會自動開火；傷害＝攻擊力－（護甲－穿甲）。",
    done: world => !world.units.some(unit => unit.id === DUMMY_ID)
  }
];

const clampIndex = (index, length) => Math.min(Math.max(index, 0), length);

function findDummySpot(world) {
  for (let radius = 0; radius <= 8; radius++) {
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
        const x = DUMMY_HOME.x + dx, y = DUMMY_HOME.y + dy;
        if (world.cells[y][x].terrain === "plain" && isWalkable(world, x, y, null)) return { x, y };
      }
    }
  }
  return DUMMY_HOME;
}

/** 把世界設定成教學世界：沒有敵方 AI，放一個永遠不會開火的訓練標靶。 */
export function createTutorial(world) {
  world.ai = null;
  world.tutorial = { index: 0, flags: [] };
  const spot = findDummySpot(world);
  const dummy = createUnit(DUMMY_ID, DUMMY_NAME, spot.x, spot.y, "enemy");
  dummy.hp = dummy.maxHp = 60;
  dummy.cooldown = dummy.cd = 1e9;
  world.units.push(dummy);
  advanceTutorial(world);
  return world.tutorial;
}

/** 記錄無法從世界狀態判斷的操作（camera、paused、fast、slow）。 */
export function reportTutorialEvent(world, event) {
  const tutorial = world?.tutorial;
  if (!tutorial || tutorial.flags.includes(event)) return false;
  tutorial.flags.push(event);
  return advanceTutorial(world);
}

/** 依目前世界狀態推進步驟；回傳是否有變化。 */
export function advanceTutorial(world) {
  const tutorial = world?.tutorial;
  if (!tutorial) return false;
  const start = tutorial.index;
  while (tutorial.index < TUTORIAL_STEPS.length && TUTORIAL_STEPS[tutorial.index].done(world)) tutorial.index += 1;
  return tutorial.index !== start;
}

export function skipTutorialStep(world) {
  const tutorial = world?.tutorial;
  if (!tutorial || tutorial.index >= TUTORIAL_STEPS.length) return false;
  tutorial.index = clampIndex(tutorial.index + 1, TUTORIAL_STEPS.length);
  advanceTutorial(world);
  return true;
}

/** 介面用的唯讀快照。沒有教學時回傳 null。 */
export function getTutorialView(world) {
  const tutorial = world?.tutorial;
  if (!tutorial) return null;
  const total = TUTORIAL_STEPS.length;
  const finished = tutorial.index >= total;
  return { index: tutorial.index, total, finished, step: finished ? null : TUTORIAL_STEPS[tutorial.index] };
}
