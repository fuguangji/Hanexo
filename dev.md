# 開發指南（dev.md）

本文件說明如何新增或修改遊戲內容。遊戲內容已從程式邏輯中分離，多數情況只需要改資料檔。

## 檔案地圖

| 檔案 | 內容 | 何時改 |
|---|---|---|
| `src/data/buildings.js` | 全部建築的資料表（成本、用電、產出、耐久、武器、圖示色） | 新增或平衡建築 |
| `src/data/map.js` | 地圖尺寸、地形函式、礦點、起始建築與單位 | 新增礦點、改地圖 |
| `src/data/ai-plan.js` | 敵方 AI 的建造順序與補強建築 | 改敵方基地佈局、難度 |
| `src/simulation/economy.js` | 資源定義、配方（重新匯出建築資料） | 新增資源或配方 |
| `src/simulation/tech.js` | 科技樹、政策、政策效果 | 新增科技或政策 |
| `src/simulation/combat.js` | 戰鬥規則、單位訓練 | 改傷害公式、單位數值 |
| `src/simulation/ai.js` | 敵方 AI 決策 | 改 AI 行為 |
| `src/simulation/world.js` | 世界狀態與每步模擬順序 | 很少需要改 |
| `src/ui/icons.js` | 介面圖示（SVG 線條） | 新增按鈕圖示 |
| `src/ui/building-icons.js` | 建築圖示（由遊戲繪圖自動產生） | 很少需要改 |
| `src/ui/hotkeys.js` | 快捷鍵登記表 | 新增快捷鍵 |
| `src/ui/build-menu.js` | 建造選單（分類、圖示格） | 改版面 |
| `src/ui/inspector.js` | 選取資訊（單位、建築、礦點） | 新增資訊欄位 |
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

## 新增或修改礦點

礦點定義在 `src/data/map.js`：

- `RESOURCE_NODE_DEFINITIONS`：礦點種類（儲量、顏色、縮寫）。新增種類後，還要在 `buildings.js` 的礦井 `extractor.deposit` 指定它。
- `MAP_NODES`：每個礦點的位置。`type` 必須是上面的鍵，`x`、`y` 為格座標。

礦井必須建在礦點 3 格（曼哈頓距離）內。檢視器點擊礦點會顯示剩餘量、正在開採的礦井與產能。

## 修改地圖

- 尺寸：`MAP_WIDTH`、`MAP_HEIGHT`。
- 地形：`terrainAt(x, y)` 是純函式，回傳 `plain`、`rough` 或 `water`。
- 起始建築：`MAP_STRUCTURES`。總部的 id 必須維持 `hq-player` 與 `hq-enemy`，程式會以它們判斷勝負。
- 起始單位：`MAP_UNITS`。

修改後請確認 `src/data/ai-plan.js` 的敵方座標仍在敵方基地附近。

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

在 `src/ui/icons.js` 的 `ICONS` 加一筆 SVG path（24×24 座標，線條 2px）。在 HTML 中寫 `<span data-icon="名稱"></span>`，`main.js` 啟動時會自動替換成 SVG；在 JS 中用 `icon("名稱", size)`。

建築圖示不需要手畫：`building-icons.js` 直接呼叫 `sprites.js` 的繪圖函式並快取成圖片，所以新增建築後圖示會自動出現。

## 測試

```
node --test
```

- `tests/buildings.test.js`：建築與配方一致性
- `tests/tech.test.js`：科技與政策
- `tests/combat.test.js`：戰鬥與敵方 AI
- `tests/simulation.test.js`、`tests/graphics.test.js`、`tests/account.test.js`
