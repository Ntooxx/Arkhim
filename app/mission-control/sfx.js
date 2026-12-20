// Procedural sci-fi micro-SFX engine (Web Audio API — zero external audio files).
(() => {
  let ctx = null;
  let enabled = false;

  function audio() {
    if (!ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) ctx = new AudioCtx();
    }
    if (ctx && ctx.state === "suspended") ctx.resume().catch(() => {});
    return ctx;
  }

  function tone(freq, endFreq, duration, type = "sine", gainPeak = 0.045) {
    if (!enabled) return;
    const c = audio();
    if (!c) return;
    const now = c.currentTime;
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq !== freq) {
      osc.frequency.exponentialRampToValueAtTime(
        Math.max(40, endFreq),
        now + duration,
      );
    }
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(c.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  window.arkhimSfx = {
    isEnabled: () => enabled,
    setEnabled: (v) => {
      enabled = Boolean(v);
      if (enabled) tone(520, 780, 0.12, "sine", 0.04);
      return enabled;
    },
    playForEvent: (type) => {
      if (!enabled) return;
      switch (type) {
        case "file_read":
          return tone(740, 920, 0.09, "sine", 0.03);
        case "file_edit":
          return tone(440, 660, 0.14, "triangle", 0.04);
        case "tool_call":
          return tone(580, 720, 0.1, "sine", 0.035);
        case "test_run":
          tone(523, 659, 0.14, "sine", 0.04);
          setTimeout(() => tone(659, 880, 0.18, "sine", 0.04), 80);
          return;
        case "policy_block":
          return tone(190, 95, 0.28, "sawtooth", 0.055);
        case "dive":
          return tone(260, 620, 0.22, "sine", 0.045);
        case "undo":
          return tone(620, 280, 0.18, "triangle", 0.04);
      }
    },
  };
})();
