(function initOrbitalSynth() {
  const canvas = document.getElementById("orbital-canvas");
  const ctx = canvas.getContext("2d");

  const particles = Array.from({ length: 220 }, (_, i) => ({
    angle: (Math.PI * 2 * i) / 220 + Math.random() * 0.4,
    radiusFactor: 0.32 + Math.random() * 0.72,
    speedFactor: 0.5 + Math.random() * 0.9,
    size: 1.0 + Math.random() * 2.1,
    zOffset: (Math.random() - 0.5) * 44,
  }));

  function resize() {
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(300, Math.round(window.innerWidth * dpr));
    canvas.height = Math.max(200, Math.round(window.innerHeight * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  resize();
  window.addEventListener("resize", resize);

  function frame(now) {
    const P = window.__ARKHIM_PARAMS__ || {};
    const speed = P.orbitSpeed?.value ?? 1.15;
    const tilt = P.ringTilt?.value ?? 0.42;
    const glow = P.glowRadius?.value ?? 14;
    const spread = P.particleSpread?.value ?? 180;
    const color = P.accentColor?.value ?? "#ffffff";
    const pulse = P.autoPulse?.value ?? true;

    const w = window.innerWidth;
    const h = window.innerHeight;
    const cx = w / 2;
    const cy = h / 2;
    const t = now * 0.001 * speed;

    ctx.fillStyle = "rgba(2, 2, 4, 0.28)";
    ctx.fillRect(0, 0, w, h);

    // Central eclipse core
    const coreR = 36 + (pulse ? Math.sin(t * 2.4) * 3 : 0);
    ctx.save();
    ctx.shadowBlur = glow * 2.2;
    ctx.shadowColor = color;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(cx, cy, coreR, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = "#000000";
    ctx.fill();
    ctx.restore();

    // 3D projected orbital particles
    ctx.save();
    ctx.shadowBlur = glow;
    ctx.shadowColor = color;
    ctx.fillStyle = color;
    for (const p of particles) {
      const a = p.angle + t * p.speedFactor;
      const r = spread * p.radiusFactor;
      const x = cx + Math.cos(a) * r;
      const y = cy + Math.sin(a) * r * tilt + p.zOffset * Math.cos(a * 0.5);
      const depth = 0.45 + 0.55 * ((Math.sin(a) + 1) / 2);
      ctx.globalAlpha = depth;
      ctx.beginPath();
      ctx.arc(x, y, p.size * depth, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();
