# 開發指南（dev.md）

本文件說明如何新增或修改遊戲內容。遊戲內容已從程式邏輯中分離，多數情況只需要改資料檔。

## 檔案地圖

| 檔案 | 內容 | 何時改 |
|---|---|---|
| `src/data/buildings.js` | 全部建築的資料表（成本、用電、產出、耐久、武器、圖示色） | 新增或平衡建築 |
| `src/data/map.js` | 地圖尺寸、地形定義（名稱、說明、移動成本）、地形函式、礦點、起始建築與單位 | 新增礦點、改地圖、改地形資訊 |
| `src/data/ai-plan.js` | 敵方 AI 的建造順序與補強建築 | 改敵方基地佈局、難度 |
| `src/simulation/economy.js` | 資源定義、配方（重新匯出建築資料） | 新增資源或配方 |
| `src/simulation/tech.js` | 科技樹、政策、政策效果 | 新增科技或政策 |
| `src/data/units.js` | 軍事單位資料表（數值、成本、外形） | 新增或調整單位 |
| `src/simulation/combat.js` | 戰鬥規則、單位生產（`startUnitProduction`） | 改傷害公式、生產規則 |
| `src/simulation/ai.js` | 敵方 AI 決策 | 改 AI 行為 |
| `src/simulation/world.js` | 世界狀態與每步模擬順序 | 很少需要改 |
| `src/ui/icons.js` | 介面圖示（SVG 線條） | 新增按鈕圖示 |
| `src/ui/building-icons.js` | 建築圖示（由遊戲繪圖自動產生） | 很少需要改 |
| `src/ui/hotkeys.js` | 快捷鍵登記表 | 新增快捷鍵 |
| `src/ui/build-menu.js` | 建造選單（分類、圖示格） | 改版面 |
| `src/ui/inspector.js` | 懸浮資訊卡的開關、標題、物資調撥 | 改卡片行為 |
| `src/ui/building-info.js` | 建築的資訊區塊（庫存、升級、訓練、採集、發電、攻擊站、生產排程） | 新增建築的顯示欄位 |
| `src/ui/map-info.js` | 礦點與任意地塊的資訊區塊 | 新增地塊或礦點的顯示欄位 |
| `src/render/sprites.js` | 建築與礦點的繪圖函式 | 新增建築外觀 |

## 新增一座建築

1. 在 `src/data/buildings.js` 的 `RAW_DEFINITIONS` 加一筆。最常用的三種寫法：
   - 工廠：`factory(label, glyph, color, cost, recipeIds, { power, look, category })`
   - 攻擊站：`station(label, glyph, color, cost, ammoIds, { range, look, weapons, contact, hp, armor, note })`
   - 採集：直接寫物件，設定 `extractor: { kind: "surface" | "deposit", outputs, inputs?, deposit? }`
2. `category` 必須是 `BUILDING_CATEGORIES` 中的 id（extraction／energy／industry／munitions／aviation／defense／storage）。
3. `look` 對應 `sprites.js` 的 `DETAIL` 鍵，沒有就沿用預設外觀。
4. 在 `src/simulation/tech.js` 的 `TECH_NODES` 中，把建築 type 放進某個科技的 `unlocks`，否則它永遠無法建造（測試會失敗）。
5. 若要敵方 AI 會蓋，把它加進 `src/data/ai-plan.js`。
6. 執行 `node --test`。`tests/buildings.test.js` 會檢查成本、用電、產出與配方是否一致。

數字（成本、速率、耐久、傷害）目前都是原型暫定值。

## 新增一種軍事單位

1. 在 `src/data/units.js` 的 `UNIT_TYPES` 加一筆：血量、傷害、射程、間隔、護甲、速度、`supply`（兵力額度）、`cost`（從總部庫存扣）、`seconds`、`shape`（circle／diamond／square／triangle／hex）與 `glyph`。
2. 把單位 id 放進某個單位工廠的 `units` 清單（`src/data/buildings.js` 的 `unitFactory(...)`）；要新工廠就在那裡加一筆並指定 `look`（`src/render/sprites.js` 的 `DETAIL`）。
2b. 載具可加 `slots`（各欄位可選模組）與 `defaultLoadout`；模組效果寫在 `MODULE_EFFECTS`（`src/data/units.js`），成本與數值用 `unitCost`／`unitStats` 計算。
3. 新工廠需要在 `src/simulation/tech.js` 的 `TECH_NODES` 某節點 `unlocks` 中列出。
4. 要讓敵方 AI 使用：把工廠放進 `src/data/ai-plan.js`；AI 會依序輪流生產工廠的單位。
5. 開火特效顏色在 `src/render/renderer.js` 的 `EFFECT_COLORS`（以單位 id 為鍵）。
6. 補測試（`tests/units.test.js`），並更新 README 的單位表。

## 新增或修改礦點

礦點定義在 `src/data/map.js`：

- `RESOURCE_NODE_DEFINITIONS`：礦點種類（儲量、顏色、縮寫）。新增種類後，還要在 `buildings.js` 的礦井 `extractor.deposit` 指定它。
- `MAP_NODES`：起始區域的保證礦點（生成區塊時優先放入，id 固定）。`type` 必須是上面的鍵，`x`、`y` 為格座標。
- 其餘礦點由 `world.js` 的 `getChunk` 依種子在每個 32 × 32 區塊內程序生成；同種子結果固定。

礦井必須建在礦點 3 格（曼哈頓距離）內。檢視器點擊礦點會顯示剩餘量、正在開採的礦井與產能。

## 修改地圖

- 地圖無邊界，沒有尺寸常數。起始區域 `START_ZONE`（0–47, 0–31）沿用固定地形；區域外由 `terrainAt(x, y, seed)` 依種子程序生成。
- 地形：`terrainAt(x, y, seed)` 是純函式，回傳 `plain`、`rough` 或 `water`。
- 起始建築：`MAP_STRUCTURES`。總部的 id 必須維持 `hq-player` 與 `hq-enemy`，程式會以它們判斷勝負。
- 起始單位：`MAP_UNITS`。

修改後請確認 `src/data/ai-plan.js` 的敵方座標仍在敵方基地附近。敵方總部在 (43, 16)，據點在 (24, 7) 與 (24, 25)，皆位於起始區域內。

## 懸浮資訊卡

選取單位、建築、礦點或任意地塊時，地圖上會自動出現資訊卡（`#info-card`，由 `inspector.js` 控制）。

- 建築：`building-info.js` 的 `renderBuildingInfo`。升級區塊目前只顯示等級，按鈕停用，待升級規則實作後接上。
- 礦點與地塊：`map-info.js`。地塊資訊來自 `src/data/map.js` 的 `TERRAIN_DEFINITIONS`，新增地形時在這裡加一筆（`label`、`icon`、`description`、`moveCost`、`passable`），再於 `icons.js` 加對應圖示，並在 `terrainAt` 回傳新值。
- 物資調撥表單直接放在建築卡片底部，只在我方建築且有其他我方建築時出現。

卡片關閉：按卡片右上角的 ×，或按 Esc（清除選取）。

原則：畫面本身不顯示操作說明文字，所有按鈕都是圖示，文字資訊用 `title` 懸浮提示或放在資訊卡中。

## 新增快捷鍵

1. 在 `src/ui/hotkeys.js` 的 `HOTKEYS` 加一筆：`id`、`group`、`label`、`show`（顯示文字），並提供 `codes`（KeyboardEvent.code，與鍵盤配置無關）或 `keys`（符號鍵）。`ctrl: true` 表示需要 Ctrl。
2. 在 `src/main.js` 的 `ACTIONS` 物件加入同名的處理函式。
3. 說明對話框（按 `?`）會自動列出新快捷鍵。
4. 按鈕的 `title` 可用 `hotkeyTitle(id, label)` 生成「名稱（鍵）」。

按鍵處理順序：對話框開啟時不攔截；輸入框內不攔截；數字鍵 1–9 選擇建造項目；WASD／方向鍵移動鏡頭；其餘由 `HOTKEYS` 比對。

目前快捷鍵：

| 鍵 | 功能 |
|---|---|
| 空白 | 暫停／繼續 |
| Z／X／C | 1×／2×／4× 速度 |
| M | 移動模式 |
| F | 顯示整張地圖 |
| H | 回到總部 |
| +／− | 縮放 |
| WASD／方向鍵 | 移動鏡頭 |
| Ctrl+A | 全選單位 |
| Esc | 取消建造、移動模式或選取 |
| Q／E | 上一個／下一個建造分類 |
| 1–9 | 選擇分類內第 N 項建築 |
| R | 總部訓練步兵 |
| T | 科技樹與政策 |
| G | 畫質設定 |
| ? | 快捷鍵說明 |

## 新增介面圖示

在 `src/ui/icons.js` 的 `ICONS` 加一筆 SVG path（24×24 座標，線條 2px）。在 HTML 中寫 `<span data-icon="名稱"></span>`，`main.js` 啟動時會自動替換成 SVG；在 JS 中用 `icon("名稱", size)`。按鈕一律使用 `icon-button` 類別，並設定 `aria-label` 與 `title`。

建築圖示不需要手畫：`building-icons.js` 直接呼叫 `sprites.js` 的繪圖函式並快取成圖片，所以新增建築後圖示會自動出現。

## 測試

```
node --test
```

- `tests/buildings.test.js`：建築與配方一致性
- `tests/tech.test.js`：科技與政策
- `tests/combat.test.js`：戰鬥與敵方 AI
- `tests/units.test.js`：軍事單位與單位工廠
- `tests/simulation.test.js`、`tests/graphics.test.js`、`tests/account.test.js`
