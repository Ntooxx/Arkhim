// ARKHIM Milestone P8 — 60fps Interactive Behavior & State-Machine Canvas
// Renders discovered + live runtime state machines in pure ARKHIM Monochrome Void:
// - Orbital state nodes with glowing active-state ring
// - Curved directed transition arrows with live traveling photon pulses
// - Exact hover & click hit-testing on BOTH State Nodes and Transition Arrows
//   to lock surgical state-machine targets onto the Command Dock.
(() => {
  const MONO = "Consolas, 'Cascadia Mono', 'JetBrains Mono', monospace";
  const SANS = "'Segoe UI', system-ui, -apple-system, sans-serif";

  function quadPoint(p0, cp, p1, t) {
    const mt = 1 - t;
    return {
      x: mt * mt * p0.x + 2 * mt * t * cp.x + t * t * p1.x,
      y: mt * mt * p0.y + 2 * mt * t * cp.y + t * t * p1.y,
    };
  }

  function quadTangent(p0, cp, p1, t) {
    return {
      x: 2 * (1 - t) * (cp.x - p0.x) + 2 * t * (p1.x - cp.x),
      y: 2 * (1 - t) * (cp.y - p0.y) + 2 * t * (p1.y - cp.y),
    };
  }

  function drawRoundedRect(ctx, x, y, w, h, r) {
    const rad = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
  }

  class BehaviorStateMap {
    constructor(canvas, { onSelectTransition, onSelectState } = {}) {
      this.canvas = canvas;
      this.ctx = canvas.getContext("2d");
      this.onSelectTransition = onSelectTransition;
      this.onSelectState = onSelectState;

      this.width = 640;
      this.height = 420;
      this.machines = [];
      this.activeMachineId = null;
      this.activeStates = new Map(); // machineName -> stateId
      this.pulses = []; // { machine, from, to, trigger, start, duration }
      this.hitStates = [];
      this.hitTransitions = [];
      this.hover = null;
      this.selectedKey = null;
      this.customPos = new Map(); // `${machineId}:${stateId}` -> { x, y }
      this.dragging = null;

      this.bindInput();
    }

    resize() {
      if (!this.canvas || !this.canvas.parentElement) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const r = this.canvas.parentElement.getBoundingClientRect();
      this.width = Math.max(240, r.width);
      this.height = Math.max(220, r.height);
      this.canvas.width = Math.round(this.width * dpr);
      this.canvas.height = Math.round(this.height * dpr);
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    setGraph(graph) {
      this.machines = Array.isArray(graph?.machines) ? graph.machines : [];
      if (
        !this.activeMachineId ||
        !this.machines.some((m) => m.id === this.activeMachineId)
      ) {
        this.activeMachineId = this.machines[0]?.id || null;
      }
      for (const m of this.machines) {
        if (m.activeState && !this.activeStates.has(m.name)) {
          this.activeStates.set(m.name, m.activeState);
        }
      }
    }

    selectMachine(id) {
      this.activeMachineId = id;
      this.selectedKey = null;
    }

    getCurrentMachine() {
      return (
        this.machines.find((m) => m.id === this.activeMachineId) ||
        this.machines[0] ||
        null
      );
    }

    ingestTransition(ev) {
      if (!ev || ev.type !== "state_transition") return;
      const name = ev.machine || "RuntimeFSM";
      this.activeStates.set(name, ev.toState);

      let machine = this.machines.find((m) => m.name === name);
      if (!machine) {
        machine = {
          id: `live:${name}`,
          name,
          kind: "runtime-live",
          file: ev.file || "",
          line: ev.line || 1,
          states: [],
          transitions: [],
        };
        this.machines.unshift(machine);
        if (!this.activeMachineId) this.activeMachineId = machine.id;
      }
      if (ev.fromState && !machine.states.some((s) => s.id === ev.fromState)) {
        machine.states.push({
          id: ev.fromState,
          line: ev.line || 1,
          file: ev.file || machine.file,
        });
      }
      if (ev.toState && !machine.states.some((s) => s.id === ev.toState)) {
        machine.states.push({
          id: ev.toState,
          line: ev.line || 1,
          file: ev.file || machine.file,
        });
      }
      if (
        ev.fromState &&
        ev.toState &&
        !machine.transitions.some(
          (t) => t.from === ev.fromState && t.to === ev.toState,
        )
      ) {
        machine.transitions.push({
          from: ev.fromState,
          to: ev.toState,
          trigger: ev.trigger || "live",
          file: ev.file || machine.file,
          line: ev.line || 1,
        });
      }

      this.pulses.push({
        machine: name,
        from: ev.fromState,
        to: ev.toState,
        trigger: ev.trigger || "",
        start: performance.now(),
        duration: 950,
      });
      if (this.pulses.length > 36) this.pulses.shift();
    }

    hitTest(x, y) {
      // States have priority over arrows
      for (const s of this.hitStates) {
        if (x >= s.x && x <= s.x + s.w && y >= s.y && y <= s.y + s.h) {
          return { kind: "state", ...s };
        }
      }
      for (const tr of this.hitTransitions) {
        const dist = Math.hypot(x - tr.mid.x, y - tr.mid.y);
        if (dist <= 28) {
          return { kind: "transition", ...tr };
        }
      }
      return null;
    }

    bindInput() {
      this.canvas.addEventListener("mousedown", (e) => {
        const rect = this.canvas.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;
        const hit = this.hitTest(x, y);
        const machine = this.getCurrentMachine();
        if (hit?.kind === "state" && machine) {
          const cx = hit.x + hit.w / 2;
          const cy = hit.y + hit.h / 2;
          this.dragging = {
            machineId: machine.id,
            stateId: hit.state.id,
            state: hit.state,
            downX: x,
            downY: y,
            offX: cx - x,
            offY: cy - y,
            moved: false,
          };
          this.canvas.style.cursor = "grabbing";
        }
      });

      window.addEventListener("mousemove", (e) => {
        const rect = this.canvas.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;
        if (this.dragging) {
          if (
            Math.hypot(x - this.dragging.downX, y - this.dragging.downY) >= 5
          ) {
            this.dragging.moved = true;
          }
          if (this.dragging.moved) {
            const nx = Math.max(
              64,
              Math.min(this.width - 64, x + this.dragging.offX),
            );
            const ny = Math.max(
              42,
              Math.min(this.height - 46, y + this.dragging.offY),
            );
            this.customPos.set(
              `${this.dragging.machineId}:${this.dragging.stateId}`,
              { x: nx, y: ny },
            );
          }
          return;
        }
        if (x >= 0 && y >= 0 && x <= rect.width && y <= rect.height) {
          this.hover = this.hitTest(x, y);
          this.canvas.style.cursor =
            this.hover?.kind === "state"
              ? "grab"
              : this.hover
                ? "pointer"
                : "default";
        }
      });

      window.addEventListener("mouseup", (e) => {
        if (this.dragging) {
          const d = this.dragging;
          this.dragging = null;
          this.canvas.style.cursor = "default";
          if (!d.moved) {
            const machine = this.getCurrentMachine();
            if (machine) {
              this.selectedKey = `st:${d.state.id}`;
              this.onSelectState?.({
                kind: "state",
                machine: machine.name,
                state: d.state.id,
                file: d.state.file || machine.file || "",
                line: d.state.line || machine.line || 1,
              });
            }
          }
          return;
        }
      });

      this.canvas.addEventListener("click", (e) => {
        const rect = this.canvas.getBoundingClientRect();
        const hit = this.hitTest(e.clientX - rect.left, e.clientY - rect.top);
        const machine = this.getCurrentMachine();
        if (!hit || !machine || hit.kind !== "transition") return;
        this.selectedKey = `tr:${hit.from}->${hit.to}`;
        this.onSelectTransition?.({
          kind: "transition",
          machine: machine.name,
          fromState: hit.from,
          toState: hit.to,
          trigger: hit.trigger || "",
          file: hit.file || machine.file || "",
          line: hit.line || machine.line || 1,
        });
      });
    }

    render(now) {
      const ctx = this.ctx;
      const w = this.width;
      const h = this.height;
      this.hitStates = [];
      this.hitTransitions = [];

      // Pitch-black ARKHIM cosmic backdrop + radial orbital crosshair
      ctx.fillStyle = "#000000";
      ctx.fillRect(0, 0, w, h);

      const cx = w / 2;
      const cy = h / 2;
      const orbitRx = Math.min(w * 0.34, 230);
      const orbitRy = Math.min(h * 0.31, 145);

      ctx.save();
      ctx.strokeStyle = "rgba(255, 255, 255, 0.05)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.ellipse(cx, cy, orbitRx, orbitRy, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(cx, cy, orbitRx * 0.62, orbitRy * 0.62, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      const machine = this.getCurrentMachine();
      if (!machine || !machine.states.length) {
        ctx.save();
        ctx.font = `500 12px ${MONO}`;
        ctx.fillStyle = "#71717a";
        ctx.textAlign = "center";
        ctx.fillText(
          "NO STATE MACHINES DETECTED YET — CALL window.arkhimTrace() OR ADD switch(state)",
          cx,
          cy,
        );
        ctx.restore();
        return;
      }

      // Compute clean orbital positions for up to 10 states (preserving custom dragged coordinates!)
      const states = machine.states.slice(0, 10);
      const posById = new Map();
      states.forEach((st, idx) => {
        const custom = this.customPos.get(`${machine.id}:${st.id}`);
        if (custom) {
          posById.set(st.id, { x: custom.x, y: custom.y, st });
          return;
        }
        const angle = (idx / states.length) * Math.PI * 2 - Math.PI / 2;
        const x = cx + Math.cos(angle) * orbitRx;
        const y = cy + Math.sin(angle) * orbitRy;
        posById.set(st.id, { x, y, st });
      });

      this.pulses = this.pulses.filter((p) => now - p.start < p.duration);

      // 1. Draw curved directed transition arrows + live pulses
      for (const tr of machine.transitions) {
        const a = posById.get(tr.from);
        const b = posById.get(tr.to);
        if (!a || !b) continue;

        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.max(1, Math.hypot(dx, dy));
        // Offset curve perpendicular so A->B and B->A never overlap!
        const nx = -dy / dist;
        const ny = dx / dist;
        const bend = Math.min(46, dist * 0.22);
        const cp = {
          x: (a.x + b.x) / 2 + nx * bend,
          y: (a.y + b.y) / 2 + ny * bend,
        };
        const mid = quadPoint(a, cp, b, 0.5);
        const isHov =
          this.hover?.kind === "transition" &&
          this.hover.from === tr.from &&
          this.hover.to === tr.to;
        const isSel = this.selectedKey === `tr:${tr.from}->${tr.to}`;
        const activePulse = this.pulses.find(
          (p) =>
            p.machine === machine.name && p.from === tr.from && p.to === tr.to,
        );

        ctx.save();
        ctx.strokeStyle =
          isHov || isSel || activePulse
            ? "#ffffff"
            : "rgba(255, 255, 255, 0.24)";
        ctx.lineWidth = isHov || isSel || activePulse ? 2 : 1.15;
        if (isHov || isSel || activePulse) {
          ctx.shadowColor = "#ffffff";
          ctx.shadowBlur = 12;
        }
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.quadraticCurveTo(cp.x, cp.y, b.x, b.y);
        ctx.stroke();

        // Crisp arrowhead near midpoint/target
        const tipT = 0.72;
        const tip = quadPoint(a, cp, b, tipT);
        const tan = quadTangent(a, cp, b, tipT);
        const ang = Math.atan2(tan.y, tan.x);
        ctx.fillStyle =
          isHov || isSel || activePulse
            ? "#ffffff"
            : "rgba(255, 255, 255, 0.45)";
        ctx.beginPath();
        ctx.moveTo(tip.x, tip.y);
        ctx.lineTo(
          tip.x - Math.cos(ang - 0.45) * 9,
          tip.y - Math.sin(ang - 0.45) * 9,
        );
        ctx.lineTo(
          tip.x - Math.cos(ang + 0.45) * 9,
          tip.y - Math.sin(ang + 0.45) * 9,
        );
        ctx.closePath();
        ctx.fill();

        // Trigger pill on midpoint of curve (clickable target!)
        const trigLabel = isHov
          ? `Edit: ${tr.from} → ${tr.to}`
          : tr.trigger || `${tr.from}→${tr.to}`;
        ctx.shadowBlur = 0;
        ctx.font = `500 9.5px ${MONO}`;
        const tw = Math.min(140, ctx.measureText(trigLabel).width + 14);
        drawRoundedRect(ctx, mid.x - tw / 2, mid.y - 9, tw, 18, 9);
        ctx.fillStyle = isSel
          ? "#ffffff"
          : isHov
            ? "rgba(24, 24, 28, 0.98)"
            : "rgba(6, 6, 8, 0.92)";
        ctx.fill();
        ctx.strokeStyle =
          isHov || isSel ? "#ffffff" : "rgba(255, 255, 255, 0.16)";
        ctx.lineWidth = 0.9;
        ctx.stroke();
        ctx.fillStyle = isSel ? "#000000" : isHov ? "#ffffff" : "#a1a1aa";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(trigLabel.slice(0, 22), mid.x, mid.y + 0.5);
        ctx.restore();

        this.hitTransitions.push({
          ...tr,
          mid,
        });
      }

      // 2. Draw live traveling photons along active transition curves
      for (const p of this.pulses) {
        if (p.machine !== machine.name) continue;
        const a = posById.get(p.from);
        const b = posById.get(p.to);
        if (!a || !b) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.max(1, Math.hypot(dx, dy));
        const nx = -dy / dist;
        const ny = dx / dist;
        const bend = Math.min(46, dist * 0.22);
        const cp = {
          x: (a.x + b.x) / 2 + nx * bend,
          y: (a.y + b.y) / 2 + ny * bend,
        };
        const prog = Math.min(1, (now - p.start) / p.duration);
        const pt = quadPoint(a, cp, b, prog);

        ctx.save();
        ctx.fillStyle = "#ffffff";
        ctx.shadowColor = "#ffffff";
        ctx.shadowBlur = 18;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 4.2 * (1 - prog * 0.35), 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // 3. Draw State Nodes (pure obsidian cards with luminous active ring)
      const currentActive = this.activeStates.get(machine.name);
      for (const { x, y, st } of posById.values()) {
        const isActive = currentActive === st.id;
        const isHov =
          this.hover?.kind === "state" && this.hover.state.id === st.id;
        const isSel = this.selectedKey === `st:${st.id}`;

        ctx.save();
        ctx.font = `600 12px ${SANS}`;
        const label = st.id.length > 18 ? st.id.slice(0, 17) + "…" : st.id;
        const nw = Math.max(92, ctx.measureText(label).width + 28);
        const nh = 34;
        const nx = x - nw / 2;
        const ny = y - nh / 2;

        if (isActive) {
          const glow = ctx.createRadialGradient(x, y, 8, x, y, nw * 0.72);
          glow.addColorStop(0, "rgba(255, 255, 255, 0.28)");
          glow.addColorStop(1, "rgba(0, 0, 0, 0)");
          ctx.fillStyle = glow;
          ctx.beginPath();
          ctx.arc(x, y, nw * 0.72, 0, Math.PI * 2);
          ctx.fill();
        }

        drawRoundedRect(ctx, nx, ny, nw, nh, 8);
        ctx.fillStyle = isActive || isSel ? "#ffffff" : "#09090c";
        ctx.fill();
        ctx.strokeStyle =
          isActive || isHov || isSel ? "#ffffff" : "rgba(255, 255, 255, 0.32)";
        ctx.lineWidth = isActive || isHov || isSel ? 1.8 : 1.1;
        if (isActive) {
          ctx.shadowColor = "#ffffff";
          ctx.shadowBlur = 16;
        }
        ctx.stroke();
        ctx.shadowBlur = 0;

        ctx.fillStyle = isActive || isSel ? "#000000" : "#ffffff";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(label, x, y + 0.5);

        if (isActive) {
          ctx.font = `600 8.5px ${MONO}`;
          ctx.fillStyle = "#d4d4d8";
          ctx.fillText("● ACTIVE", x, ny - 10);
        }
        ctx.restore();

        this.hitStates.push({ state: st, x: nx, y: ny, w: nw, h: nh });
      }

      // Subtle bottom helper caption
      ctx.save();
      ctx.font = `500 10px ${MONO}`;
      ctx.fillStyle = "#52525b";
      ctx.textAlign = "center";
      ctx.fillText(
        `${machine.name} · ${states.length} states · ${machine.transitions.length} transitions · drag nodes or click any arrow to edit`,
        cx,
        h - 14,
      );
      ctx.restore();
    }
  }

  window.BehaviorStateMap = BehaviorStateMap;
})();
