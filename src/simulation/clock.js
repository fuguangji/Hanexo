/**
 * 時間控制：固定步長累加器與速度檔位。純函式、不含 DOM，方便測試。
 * 速度檔位含減速（0.5×），加速最高 4×。
 */
export const FIXED_STEP_MS = 100;
export const SPEEDS = [0.5, 1, 2, 4];
/** 單一畫面幀最多推進的模擬步數；超過代表裝置跟不上，多餘的時間直接丟棄，避免越追越慢（死亡螺旋）。 */
export const MAX_STEPS_PER_FRAME = 12;

export const isValidSpeed = value => SPEEDS.includes(value);
export const formatSpeed = speed => `${speed}×`;

/** 往較快（direction = 1）或較慢（-1）切換一檔，到頭就停在原處。 */
export function stepSpeed(speed, direction) {
  const index = SPEEDS.indexOf(speed);
  const from = index < 0 ? SPEEDS.indexOf(1) : index;
  return SPEEDS[Math.min(SPEEDS.length - 1, Math.max(0, from + Math.sign(direction)))];
}

/**
 * 累加真實經過時間並換算成要執行的固定步數。
 * 回傳 { steps, accumulator }；達到步數上限時 accumulator 歸零（丟棄落後的時間）。
 */
export function advanceClock(accumulator, deltaMs, speed, maxSteps = MAX_STEPS_PER_FRAME) {
  let pending = accumulator + Math.max(0, deltaMs) * speed;
  let steps = Math.floor(pending / FIXED_STEP_MS);
  pending -= steps * FIXED_STEP_MS;
  if (steps > maxSteps) { steps = maxSteps; pending = 0; }
  return { steps, accumulator: pending };
}
