import test from "node:test";
import assert from "node:assert/strict";
import { FIXED_STEP_MS, MAX_STEPS_PER_FRAME, SPEEDS, advanceClock, formatSpeed, stepSpeed } from "../src/simulation/clock.js";
import { HOTKEYS, matchHotkey } from "../src/ui/hotkeys.js";
import { iconNames } from "../src/ui/icons.js";

test("speed ladder includes slow-down and speed-up, sorted ascending", () => {
  assert.ok(SPEEDS.some(speed => speed < 1), "必須有減速檔位");
  assert.ok(SPEEDS.some(speed => speed > 1), "必須有加速檔位");
  assert.deepEqual([...SPEEDS], [...SPEEDS].sort((a, b) => a - b));
  assert.equal(formatSpeed(0.5), "0.5×");
});

test("stepSpeed moves one notch and stops at both ends", () => {
  assert.equal(stepSpeed(1, 1), 2);
  assert.equal(stepSpeed(2, 1), 4);
  assert.equal(stepSpeed(4, 1), 4);
  assert.equal(stepSpeed(1, -1), 0.5);
  assert.equal(stepSpeed(0.5, -1), 0.5);
  assert.equal(stepSpeed(3, 1), 2, "未知速度視為 1× 再移動");
});

test("advanceClock converts real time to fixed steps scaled by speed", () => {
  assert.deepEqual(advanceClock(0, FIXED_STEP_MS, 1), { steps: 1, accumulator: 0 });
  assert.deepEqual(advanceClock(0, FIXED_STEP_MS, 4), { steps: 4, accumulator: 0 });
  // 0.5× 時 100ms 真實時間只累積半步，兩幀才跑一步。
  const first = advanceClock(0, FIXED_STEP_MS, 0.5);
  assert.equal(first.steps, 0);
  assert.equal(advanceClock(first.accumulator, FIXED_STEP_MS, 0.5).steps, 1);
});

test("advanceClock keeps the remainder and ignores negative time", () => {
  const result = advanceClock(30, 150, 1);
  assert.equal(result.steps, 1);
  assert.equal(result.accumulator, 80);
  assert.equal(advanceClock(10, -500, 1).steps, 0);
});

test("advanceClock drops the backlog instead of spiralling when the device cannot keep up", () => {
  const result = advanceClock(0, 10_000, 4);
  assert.equal(result.steps, MAX_STEPS_PER_FRAME);
  assert.equal(result.accumulator, 0);
});

test("every hotkey has a unique binding", () => {
  const seen = new Map();
  for (const hotkey of HOTKEYS.filter(item => !item.display)) {
    const bindings = [...(hotkey.codes || []).map(code => `code:${code}`), ...(hotkey.keys || []).map(key => `key:${key}`)];
    assert.ok(bindings.length, `${hotkey.id} 沒有綁定任何按鍵`);
    for (const binding of bindings) {
      const id = `${hotkey.ctrl ? "ctrl+" : ""}${binding}`;
      assert.ok(!seen.has(id), `${id} 同時綁給 ${seen.get(id)} 與 ${hotkey.id}`);
      seen.set(id, hotkey.id);
    }
  }
});

test("time hotkeys resolve to the speed actions", () => {
  const press = (code, key = "") => matchHotkey({ code, key, ctrlKey: false, metaKey: false })?.id;
  assert.equal(press("KeyV"), "speedHalf");
  assert.equal(press("KeyZ"), "speed1");
  assert.equal(press("BracketLeft", "["), "speedDown");
  assert.equal(press("BracketRight", "]"), "speedUp");
});

test("icons referenced by the time controls exist", () => {
  const names = iconNames();
  for (const name of ["speedHalf", "speed1", "speed2", "speed4", "pause", "play", "skip", "book"]) assert.ok(names.includes(name), name);
});
