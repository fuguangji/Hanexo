const MUTE_KEY = "hanexo.sfx.muted";

/**
 * 零外部素材 Web Audio 合成音效引擎：
 * 在測試環境或未互動瀏覽器中安全降級為靜音，並以節流避免大量開火爆音。
 */
export function createSfxEngine() {
  let ctx = null;
  let muted = false;
  const lastAt = new Map();

  try {
    muted = globalThis.localStorage?.getItem(MUTE_KEY) === "1";
  } catch {
    muted = false;
  }

  function ensureContext() {
    if (muted) return null;
    if (ctx) {
      if (ctx.state === "suspended") ctx.resume?.().catch(() => {});
      return ctx;
    }
    const Ctor = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!Ctor) return null;
    try {
      ctx = new Ctor();
    } catch {
      ctx = null;
    }
    return ctx;
  }

  function canPlay(kind, minGapMs) {
    const now = globalThis.performance?.now?.() ?? Date.now();
    const prev = lastAt.get(kind) || 0;
    if (now - prev < minGapMs) return false;
    lastAt.set(kind, now);
    return true;
  }

  function tone(audio, { freq = 440, endFreq = freq, duration = 0.08, type = "triangle", gain = 0.06, delay = 0 }) {
    const t0 = audio.currentTime + delay;
    const osc = audio.createOscillator();
    const amp = audio.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (endFreq !== freq) osc.frequency.exponentialRampToValueAtTime(Math.max(30, endFreq), t0 + duration);
    amp.gain.setValueAtTime(gain, t0);
    amp.gain.exponentialRampToValueAtTime(0.001, t0 + duration);
    osc.connect(amp);
    amp.connect(audio.destination);
    osc.start(t0);
    osc.stop(t0 + duration + 0.01);
  }

  function play(kind) {
    if (muted) return;
    const audio = ensureContext();
    if (!audio) return;

    if (kind === "shoot" && canPlay("shoot", 95)) {
      tone(audio, { freq: 580, endFreq: 210, duration: 0.055, type: "square", gain: 0.035 });
    } else if (kind === "heavy" && canPlay("heavy", 150)) {
      tone(audio, { freq: 180, endFreq: 55, duration: 0.16, type: "sawtooth", gain: 0.07 });
    } else if (kind === "explode" && canPlay("explode", 130)) {
      tone(audio, { freq: 130, endFreq: 36, duration: 0.22, type: "sawtooth", gain: 0.085 });
      tone(audio, { freq: 240, endFreq: 70, duration: 0.14, type: "triangle", gain: 0.05, delay: 0.02 });
    } else if (kind === "build" && canPlay("build", 80)) {
      tone(audio, { freq: 320, endFreq: 480, duration: 0.07, type: "triangle", gain: 0.06 });
      tone(audio, { freq: 520, endFreq: 660, duration: 0.09, type: "sine", gain: 0.05, delay: 0.06 });
    } else if (kind === "upgrade" && canPlay("upgrade", 100)) {
      tone(audio, { freq: 440, duration: 0.07, type: "triangle", gain: 0.06 });
      tone(audio, { freq: 660, duration: 0.08, type: "triangle", gain: 0.06, delay: 0.07 });
      tone(audio, { freq: 880, duration: 0.12, type: "sine", gain: 0.07, delay: 0.14 });
    } else if (kind === "alert" && canPlay("alert", 2500)) {
      tone(audio, { freq: 720, duration: 0.09, type: "square", gain: 0.045 });
      tone(audio, { freq: 540, duration: 0.11, type: "square", gain: 0.045, delay: 0.12 });
    } else if (kind === "click" && canPlay("click", 45)) {
      tone(audio, { freq: 480, endFreq: 320, duration: 0.035, type: "sine", gain: 0.03 });
    }
  }

  function isMuted() { return muted; }

  function setMuted(next) {
    muted = Boolean(next);
    try { globalThis.localStorage?.setItem(MUTE_KEY, muted ? "1" : "0"); } catch { /* ignore */ }
    if (!muted) play("click");
    return muted;
  }

  function toggleMuted() {
    return setMuted(!muted);
  }

  return { play, isMuted, setMuted, toggleMuted };
}
