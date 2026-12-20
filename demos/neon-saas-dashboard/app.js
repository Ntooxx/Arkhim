(function initDashboard() {
  const canvas = document.getElementById("telemetry-chart");
  const ctx = canvas.getContext("2d");
  const deployBtn = document.getElementById("deploy-agent-btn");
  const stateChip = document.getElementById("deploy-state");
  const kpiAgents = document.getElementById("kpi-agents");

  const points = Array.from({ length: 48 }, (_, i) => 45 + Math.sin(i * 0.35) * 18);
  let activeAgents = 12;

  function resize() {
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    canvas.width = Math.max(300, Math.round(rect.width * dpr));
    canvas.height = Math.max(160, Math.round(rect.height * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  resize();
  window.addEventListener("resize", resize);

  function renderChart(now) {
    const w = canvas.getBoundingClientRect().width || 600;
    const h = canvas.getBoundingClientRect().height || 210;
    const accent =
      getComputedStyle(document.documentElement)
        .getPropertyValue("--accent")
        .trim() || "#38bdf8";

    ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = "rgba(255,255,255,0.06)";
    ctx.lineWidth = 1;
    for (let i = 1; i <= 3; i++) {
      const y = (h / 4) * i;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    const phase = now * 0.0022;
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2;
    ctx.beginPath();
    points.forEach((p, idx) => {
      const x = (idx / (points.length - 1)) * w;
      const val = p + Math.sin(phase + idx * 0.25) * 12;
      const y = h - (val / 100) * (h - 24) - 12;
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
    requestAnimationFrame(renderChart);
  }
  requestAnimationFrame(renderChart);

  deployBtn.addEventListener("click", () => {
    const sm = window.DeployStateMachine;
    if (!sm || sm.getState() !== "IDLE") return;
    stateChip.textContent = `STATE: ${sm.dispatch("DEPLOY")}`;
    setTimeout(() => {
      stateChip.textContent = `STATE: ${sm.dispatch("PASS")}`;
    }, 450);
    setTimeout(() => {
      stateChip.textContent = `STATE: ${sm.dispatch("LIVE")}`;
      activeAgents += 1;
      kpiAgents.textContent = String(activeAgents);
    }, 950);
    setTimeout(() => {
      stateChip.textContent = `STATE: ${sm.dispatch("RESET")}`;
    }, 2200);
  });
})();
