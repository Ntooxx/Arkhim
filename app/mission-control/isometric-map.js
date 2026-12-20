// Arkhim Dive — 60fps True 3D Isometric Spatial Neural Map Engine
// Renders extruded isometric platforms (Frontend, Backend, MCP/TOOLS, Tests),
// volumetric Agent Core Hub with 3D gyroscope rings, comet-tail specialist orbs,
// luminous energy conduits, floating Policy Gate shield, and exact screen-space hit-testing.
(() => {
  const MONO = "Consolas, 'Cascadia Mono', 'JetBrains Mono', monospace";
  const SANS = "'Segoe UI', system-ui, -apple-system, sans-serif";

  const PLATFORMS = {
    frontend: {
      label: "Frontend",
      color: "#ffffff",
      accent: "#e4e4e7",
      rgb: "255, 255, 255",
      gx: -245,
      gy: -125,
      badge: ["99.8% HEALTH", "12ms SYNC"],
      badgeSide: "right",
    },
    backend: {
      label: "Backend",
      color: "#e4e4e7",
      accent: "#ffffff",
      rgb: "228, 228, 231",
      gx: 245,
      gy: -125,
      badge: null,
      badgeSide: "left",
    },
    mcp: {
      label: "MCP / Tools",
      color: "#d4d4d8",
      accent: "#ffffff",
      rgb: "212, 212, 216",
      gx: -245,
      gy: 135,
      badge: ["99.8% HEALTH"],
      badgeSide: "left",
    },
    tests: {
      label: "Tests",
      color: "#a1a1aa",
      accent: "#ffffff",
      rgb: "228, 228, 231",
      gx: 245,
      gy: 135,
      badge: ["12ms SYNC"],
      badgeSide: "right",
    },
  };

  // Slots on top of each isometric diamond platform (in local iso offsets)
  const TOWER_SLOTS = [
    { u: 0, v: -36 },
    { u: -42, v: -6 },
    { u: 42, v: -6 },
    { u: 0, v: 22 },
    { u: -44, v: 24 },
    { u: 44, v: 24 },
  ];

  const TYPE_COLOR = {
    file_read: "#d4d4d8",
    file_edit: "#ffffff",
    tool_call: "#e4e4e7",
    test_run: "#e4e4e7",
    policy_block: "#f43f5e",
    agent_spawn: "#ffffff",
    agent_stop: "#71717a",
  };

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

  // Draw a true 3D extruded isometric diamond box centered at (cx, cy)
  function drawIsoPrism(
    ctx,
    cx,
    cy,
    rx,
    ry,
    height,
    { topFill, leftFill, rightFill, stroke, glow = 0, lineWidth = 1.2 },
  ) {
    const topY = cy - height;
    const ptsTop = [
      [cx, topY - ry],
      [cx + rx, topY],
      [cx, topY + ry],
      [cx - rx, topY],
    ];
    const ptsBot = [
      [cx, cy - ry],
      [cx + rx, cy],
      [cx, cy + ry],
      [cx - rx, cy],
    ];

    ctx.save();
    // Left extruded wall
    ctx.beginPath();
    ctx.moveTo(ptsTop[3][0], ptsTop[3][1]);
    ctx.lineTo(ptsTop[2][0], ptsTop[2][1]);
    ctx.lineTo(ptsBot[2][0], ptsBot[2][1]);
    ctx.lineTo(ptsBot[3][0], ptsBot[3][1]);
    ctx.closePath();
    ctx.fillStyle = leftFill;
    ctx.fill();
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth * 0.7;
    ctx.stroke();

    // Right extruded wall
    ctx.beginPath();
    ctx.moveTo(ptsTop[2][0], ptsTop[2][1]);
    ctx.lineTo(ptsTop[1][0], ptsTop[1][1]);
    ctx.lineTo(ptsBot[1][0], ptsBot[1][1]);
    ctx.lineTo(ptsBot[2][0], ptsBot[2][1]);
    ctx.closePath();
    ctx.fillStyle = rightFill;
    ctx.fill();
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth * 0.7;
    ctx.stroke();

    // Top diamond face
    ctx.beginPath();
    ctx.moveTo(ptsTop[0][0], ptsTop[0][1]);
    ctx.lineTo(ptsTop[1][0], ptsTop[1][1]);
    ctx.lineTo(ptsTop[2][0], ptsTop[2][1]);
    ctx.lineTo(ptsTop[3][0], ptsTop[3][1]);
    ctx.closePath();
    ctx.fillStyle = topFill;
    ctx.fill();
    if (glow > 0) {
      ctx.shadowColor = stroke;
      ctx.shadowBlur = glow;
    }
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
    ctx.restore();

    return { topY, ptsTop };
  }

  class IsometricNeuralMap {
    constructor(
      canvas,
      {
        onSelectNode,
        onSelectPolicyGate,
        onDiveCore,
        onSelectSubCore,
        onSelectFileSatellite,
      } = {},
    ) {
      this.canvas = canvas;
      this.ctx = canvas.getContext("2d");
      this.onSelectNode = onSelectNode;
      this.onSelectPolicyGate = onSelectPolicyGate;
      this.onDiveCore = onDiveCore;
      this.onSelectSubCore = onSelectSubCore;
      this.onSelectFileSatellite = onSelectFileSatellite;

      this.dpr = window.devicePixelRatio || 1;
      this.width = 800;
      this.height = 600;
      this.cam = { x: 0, y: -12, zoom: 1, dragging: false, lastX: 0, lastY: 0 };
      this.camTarget = null;
      this.diveMode = true;
      this.diveLerp = 1;
      this.parallaxX = 0;
      this.parallaxY = 0;
      this.hoverHit = null;

      this.architecture = null;
      this.focusedCore = null; // null = Root Macro View, or "frontend"|"backend"|"mcp"|"tests"
      this.focusedSubCore = null; // Level 2: File Satellites inside a Sub-Core
      this.selectedSubCoreId = null;

      this.agents = new Map();
      this.nodes = new Map();
      this.orbs = []; // Flying comet-tail orbs along conduits
      this.sparks = [];
      this.ripples = [];
      this.hitBoxes = []; // exact screen-space hit targets rebuilt each frame
      this.policyAlert = null; // { nodeId, label, detail, start, active }
      this.selectedNodeId = null;
      this.stars = Array.from({ length: 65 }, () => ({
        x: Math.random(),
        y: Math.random(),
        r: 0.6 + Math.random() * 1.3,
        phase: Math.random() * Math.PI * 2,
      }));

      this.resize();
      this.bindInput();
    }

    resize() {
      this.dpr = window.devicePixelRatio || 1;
      const r = this.canvas.parentElement.getBoundingClientRect();
      this.width = Math.max(200, r.width);
      this.height = Math.max(200, r.height);
      this.canvas.width = Math.round(this.width * this.dpr);
      this.canvas.height = Math.round(this.height * this.dpr);
      this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    }

    flyTo(x, y, zoom) {
      this.camTarget = { x, y, zoom };
    }

    resetCamera(immediate = false) {
      const targetZoom = Math.min(1.04, Math.max(0.72, this.width / 820));
      if (immediate) {
        this.camTarget = null;
        this.cam.x = 0;
        this.cam.y = -12;
        this.cam.zoom = targetZoom;
      } else {
        this.flyTo(0, -12, targetZoom);
      }
    }

    clear() {
      this.agents.clear();
      this.nodes.clear();
      this.orbs = [];
      this.sparks = [];
      this.ripples = [];
      this.policyAlert = null;
      this.selectedNodeId = null;
    }

    setDiveMode(enabled) {
      this.diveMode = Boolean(enabled);
    }

    setArchitecture(arch) {
      this.architecture = arch || null;
    }

    diveIntoCore(coreKey) {
      if (!PLATFORMS[coreKey]) return;
      this.focusedCore = coreKey;
      this.focusedSubCore = null;
      this.selectedSubCoreId = null;
      const subCount = Math.min(
        12,
        this.architecture?.cores?.[coreKey]?.subCores?.length || 1,
      );
      const cols = subCount <= 2 ? subCount : subCount <= 6 ? 3 : 4;
      const rows = Math.max(1, Math.ceil(subCount / Math.max(1, cols)));
      const neededW = cols * 300 + 120;
      const neededH = rows * 210 + 120;
      const fitZoom = Math.min(this.width / neededW, this.height / neededH);
      this.flyTo(0, -8, Math.min(1.02, Math.max(0.56, fitZoom)));
      this.onDiveCore?.(coreKey, null);
    }

    diveIntoSubCore(subCore) {
      if (!subCore) return;
      this.focusedSubCore = subCore;
      this.selectedSubCoreId = subCore.id;
      const fitZoom = Math.min(this.width / 760, this.height / 520);
      this.flyTo(0, -6, Math.min(1.06, Math.max(0.62, fitZoom)));
      this.onDiveCore?.(this.focusedCore, subCore);
    }

    surfaceOneLevel() {
      if (this.focusedSubCore && this.focusedCore) {
        this.diveIntoCore(this.focusedCore);
        return;
      }
      this.surfaceToRoot();
    }

    surfaceToRoot() {
      this.focusedCore = null;
      this.focusedSubCore = null;
      this.selectedSubCoreId = null;
      this.resetCamera(false);
      this.onDiveCore?.(null, null);
    }

    focusSubCore(subCoreId) {
      this.selectedSubCoreId = subCoreId;
      const coreData = this.architecture?.cores?.[this.focusedCore];
      const subCores = coreData?.subCores || [];
      const visible = subCores.slice(0, 12);
      const idx = visible.findIndex((s) => s.id === subCoreId);
      if (idx < 0) return;
      const cols =
        visible.length <= 2 ? visible.length : visible.length <= 6 ? 3 : 4;
      const rows = Math.ceil(visible.length / cols);
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const wx = (col - (cols - 1) / 2) * 300;
      const wy = (row - (rows - 1) / 2) * 205 - 12;
      const targetZoom = Math.max(this.cam.zoom, 0.92);
      this.flyTo(-wx * targetZoom, -wy * targetZoom, targetZoom);
      this.spawnSparks(wx, wy, "#ffffff", 18);
      this.ripples.push({
        x: wx,
        y: wy,
        color: "#ffffff",
        start: performance.now(),
        duration: 900,
        maxR: 96,
      });
    }

    mapZoneKey(zone) {
      if (PLATFORMS[zone]) return zone;
      if (zone === "config") return "backend";
      return "backend";
    }

    pruneDeletedFiles(removedFiles = []) {
      const removedSet = new Set(
        (removedFiles || []).map((f) => String(f || "").replace(/\\/g, "/")),
      );
      if (!removedSet.size) return;
      for (const [id, node] of this.nodes.entries()) {
        const nf = String(node.file || "").replace(/\\/g, "/");
        if (nf && removedSet.has(nf)) {
          this.nodes.delete(id);
          if (this.selectedNodeId === id) this.selectedNodeId = null;
        }
      }
      this.pulses = this.pulses.filter(
        (p) => !p.targetId || this.nodes.has(p.targetId),
      );
    }

    ingestEvent(ev) {
      if (!ev || typeof ev !== "object") return;
      const now = performance.now();
      const zone = this.mapZoneKey(ev.zone);
      const plat = PLATFORMS[zone];
      const color =
        ev.status === "blocked" || ev.type === "policy_block"
          ? "#ff2e5b"
          : ev.status === "error"
            ? "#ff2e5b"
            : TYPE_COLOR[ev.type] || plat.color;

      if (!this.agents.has(ev.agent || "Agent")) {
        this.agents.set(ev.agent || "Agent", {
          name: ev.agent || "Agent",
          color,
          lastActive: now,
        });
      } else {
        this.agents.get(ev.agent || "Agent").lastActive = now;
      }

      if (ev.type === "agent_spawn" || ev.type === "agent_stop") return;

      let node = this.nodes.get(ev.targetId);
      if (!node) {
        node = {
          id: ev.targetId,
          zone,
          rawZone: ev.zone || zone,
          label: ev.label || ev.file || ev.tool || "node",
          file: ev.file || "",
          tool: ev.tool || "",
          added: ev.added,
          removed: ev.removed,
          status: ev.status || "ok",
          lastActive: now,
          lastColor: color,
          events: [],
          blockedGate: null,
        };
        this.nodes.set(ev.targetId, node);
      }

      node.lastActive = now;
      node.lastColor = color;
      node.status = ev.status || node.status;
      if (ev.added != null) node.added = ev.added;
      if (ev.removed != null) node.removed = ev.removed;
      node.events.unshift(ev);
      if (node.events.length > 24) node.events.length = 24;

      if (ev.type === "policy_block") {
        node.status = "blocked";
        node.blockedGate = {
          eventId: ev.id,
          label: ev.label,
          detail: ev.detail || "Destructive action blocked by Policy Gate",
          resolved: null,
        };
        this.policyAlert = {
          nodeId: node.id,
          label: ev.label,
          detail: ev.detail,
          start: now,
          active: true,
        };
      }

      // Launch flying comet-tail specialist orb from Core Hub → Platform!
      const orbLabel =
        zone === "frontend"
          ? "Frontend Orb"
          : zone === "backend"
            ? "Backend Orb"
            : zone === "tests"
              ? "QA Orb"
              : "MCP Orb";
      this.orbs.push({
        zone,
        targetId: node.id,
        label: ev.agent?.includes("Orb") ? ev.agent : orbLabel,
        color,
        start: now,
        duration: ev.type === "policy_block" ? 2100 : 1450,
        isBlock: ev.type === "policy_block",
        impacted: false,
      });
    }

    spawnSparks(wx, wy, color, count = 14) {
      const now = performance.now();
      for (let i = 0; i < count; i++) {
        const a = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.45;
        const spd = 1.1 + Math.random() * 2.4;
        this.sparks.push({
          x: wx,
          y: wy,
          vx: Math.cos(a) * spd,
          vy: Math.sin(a) * spd * 0.65 - 0.4,
          color,
          start: now,
          life: 480 + Math.random() * 320,
          size: 1.4 + Math.random() * 1.8,
        });
      }
    }

    worldToScreen(wx, wy) {
      const z = this.cam.zoom;
      const px = this.parallaxX * 14 * this.diveLerp;
      const py = this.parallaxY * 9 * this.diveLerp;
      return {
        x: this.width / 2 + this.cam.x + px + wx * z,
        y: this.height / 2 + this.cam.y + py + wy * z,
      };
    }

    bindInput() {
      let downX = 0;
      let downY = 0;
      this.canvas.addEventListener("mousedown", (e) => {
        this.camTarget = null;
        this.cam.dragging = true;
        this.cam.lastX = e.clientX;
        this.cam.lastY = e.clientY;
        downX = e.clientX;
        downY = e.clientY;
      });
      window.addEventListener("mousemove", (e) => {
        const rect = this.canvas.getBoundingClientRect();
        const lx = e.clientX - rect.left;
        const ly = e.clientY - rect.top;
        if (lx >= 0 && ly >= 0 && lx <= rect.width && ly <= rect.height) {
          this.parallaxX = (lx / rect.width - 0.5) * 2;
          this.parallaxY = (ly / rect.height - 0.5) * 2;
          this.hoverHit = this.hitTest(lx, ly);
          this.canvas.style.cursor = this.cam.dragging
            ? "grabbing"
            : this.hoverHit
              ? "pointer"
              : "grab";
        }
        if (!this.cam.dragging) return;
        this.cam.x += e.clientX - this.cam.lastX;
        this.cam.y += e.clientY - this.cam.lastY;
        this.cam.lastX = e.clientX;
        this.cam.lastY = e.clientY;
      });
      window.addEventListener("mouseup", (e) => {
        if (!this.cam.dragging) return;
        this.cam.dragging = false;
        const moved = Math.hypot(e.clientX - downX, e.clientY - downY);
        if (moved < 6) {
          const rect = this.canvas.getBoundingClientRect();
          const hit = this.hitTest(e.clientX - rect.left, e.clientY - rect.top);
          if (hit) {
            if (hit.kind === "dive") {
              this.diveIntoCore(hit.coreKey);
            } else if (hit.kind === "subcore") {
              this.selectedSubCoreId = hit.subCore.id;
              if (hit.subCore.files && hit.subCore.files.length > 0) {
                this.diveIntoSubCore(hit.subCore);
              } else {
                this.onSelectSubCore?.(hit.subCore);
              }
            } else if (hit.kind === "subcore-hub") {
              this.onSelectSubCore?.(hit.subCore);
            } else if (hit.kind === "file-satellite") {
              this.onSelectFileSatellite?.(hit.file, hit.subCore);
            } else if (hit.kind === "policy" && this.policyAlert?.nodeId) {
              const node = this.nodes.get(this.policyAlert.nodeId);
              if (node) this.onSelectNode?.(node);
              else this.onSelectPolicyGate?.();
            } else if (hit.kind === "node") {
              const node = this.nodes.get(hit.nodeId);
              if (node) this.onSelectNode?.(node);
            }
          }
        }
      });
      this.canvas.addEventListener("dblclick", (e) => {
        if (this.focusedCore) return;
        const rect = this.canvas.getBoundingClientRect();
        const hit = this.hitTest(e.clientX - rect.left, e.clientY - rect.top);
        if (hit?.coreKey) this.diveIntoCore(hit.coreKey);
      });
      this.canvas.addEventListener(
        "wheel",
        (e) => {
          e.preventDefault();
          this.camTarget = null;
          const factor = e.deltaY < 0 ? 1.08 : 0.92;
          this.cam.zoom = Math.max(0.55, Math.min(1.8, this.cam.zoom * factor));
        },
        { passive: false },
      );
    }

    hitTest(sx, sy) {
      for (let i = this.hitBoxes.length - 1; i >= 0; i--) {
        const h = this.hitBoxes[i];
        if (sx >= h.x && sx <= h.x + h.w && sy >= h.y && sy <= h.y + h.h) {
          return h;
        }
      }
      return null;
    }

    drawBackdrop(now) {
      const ctx = this.ctx;
      const w = this.width;
      const h = this.height;
      // Pitch-black ARKHIM void with subtle top-center eclipse corona mist
      const bg = ctx.createRadialGradient(
        w * 0.5,
        h * 0.44,
        24,
        w * 0.5,
        h * 0.48,
        Math.max(w, h) * 0.72,
      );
      bg.addColorStop(0, "#121216");
      bg.addColorStop(0.45, "#060608");
      bg.addColorStop(1, "#000000");
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);

      // Subtle monochrome isometric diamond hairline grid
      ctx.save();
      ctx.strokeStyle = "rgba(255, 255, 255, 0.032)";
      ctx.lineWidth = 1;
      const step = 52 * this.cam.zoom;
      const ox = (w / 2 + this.cam.x) % (step * 2);
      const oy = (h / 2 + this.cam.y) % step;
      ctx.beginPath();
      for (let i = -24; i <= 24; i++) {
        const sx = ox + i * step * 2;
        ctx.moveTo(sx - h * 2, oy - h);
        ctx.lineTo(sx + h * 2, oy + h);
        ctx.moveTo(sx + h * 2, oy - h);
        ctx.lineTo(sx - h * 2, oy + h);
      }
      ctx.stroke();

      // Whisper-fine silver star dust
      for (const s of this.stars) {
        const a = 0.12 + 0.22 * (0.5 + 0.5 * Math.sin(now * 0.0014 + s.phase));
        ctx.fillStyle = `rgba(255, 255, 255, ${a.toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(s.x * w, s.y * h, s.r * 0.85, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    drawConduit(from, to, color, now, active = false) {
      const ctx = this.ctx;
      ctx.save();
      ctx.strokeStyle = active ? color : "rgba(255, 255, 255, 0.14)";
      ctx.lineWidth = active ? 2.4 : 1.2;
      ctx.shadowColor = color;
      ctx.shadowBlur = active ? 14 : 0;
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      ctx.lineTo(to.x, to.y);
      ctx.stroke();

      const t = (now * (active ? 0.00085 : 0.0003)) % 1;
      const px = from.x + (to.x - from.x) * t;
      const py = from.y + (to.y - from.y) * t;
      ctx.fillStyle = active ? "#ffffff" : "rgba(255,255,255,0.55)";
      ctx.shadowColor = "#ffffff";
      ctx.shadowBlur = active ? 10 : 4;
      ctx.beginPath();
      ctx.arc(px, py, active ? 2.8 : 1.7, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    drawPlatform(key, plat, zoneNodes, now) {
      const ctx = this.ctx;
      const cx = plat.gx;
      const cy = plat.gy;
      const rx = 112;
      const ry = 60;
      const elev = 14 * this.diveLerp + 5;
      const hot = zoneNodes.some((n) => now - n.lastActive < 2800);

      // Soft floor ambient glow beneath floating slab
      ctx.save();
      const shadowGrad = ctx.createRadialGradient(
        cx,
        cy + 16,
        12,
        cx,
        cy + 16,
        rx * 1.15,
      );
      shadowGrad.addColorStop(0, `rgba(${plat.rgb}, ${hot ? 0.26 : 0.13})`);
      shadowGrad.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = shadowGrad;
      ctx.beginPath();
      ctx.ellipse(cx, cy + 16, rx * 1.1, ry * 1.05, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // Main 3D matte-obsidian slab with ARKHIM silver-white rim light
      drawIsoPrism(ctx, cx, cy, rx, ry, elev, {
        topFill: "rgba(10, 10, 13, 0.96)",
        leftFill: "rgba(5, 5, 7, 0.98)",
        rightFill: "rgba(16, 16, 20, 0.97)",
        stroke: hot ? "#ffffff" : "rgba(255, 255, 255, 0.34)",
        glow: hot ? 18 : 6,
        lineWidth: hot ? 1.6 : 1.1,
      });

      // Inner recessed circuit diamond border
      const topCenterY = cy - elev;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(cx, topCenterY - ry * 0.78);
      ctx.lineTo(cx + rx * 0.78, topCenterY);
      ctx.lineTo(cx, topCenterY + ry * 0.78);
      ctx.lineTo(cx - rx * 0.78, topCenterY);
      ctx.closePath();
      ctx.strokeStyle = `rgba(${plat.rgb}, 0.25)`;
      ctx.lineWidth = 1;
      ctx.stroke();

      // Decorative circuit crosshairs
      ctx.strokeStyle = `rgba(${plat.rgb}, 0.18)`;
      ctx.beginPath();
      ctx.moveTo(cx - rx * 0.55, topCenterY);
      ctx.lineTo(cx + rx * 0.55, topCenterY);
      ctx.moveTo(cx, topCenterY - ry * 0.55);
      ctx.lineTo(cx, topCenterY + ry * 0.55);
      ctx.stroke();
      ctx.restore();

      // Render 3D Isometric Structures on top of the slab!
      // If real files exist in this zone, render glowing file towers;
      // otherwise render sleek idle architectural cubes (server racks / UI blocks / API core / test pads)
      const visibleNodes = zoneNodes.slice(0, 6);
      const count = Math.max(visibleNodes.length, 3);
      for (let i = 0; i < count; i++) {
        const slot = TOWER_SLOTS[i % TOWER_SLOTS.length];
        const tx = cx + slot.u;
        const ty = topCenterY + slot.v;
        const realNode = visibleNodes[i] || null;
        const isHot = realNode && now - realNode.lastActive < 2500;
        const isSelected = realNode && this.selectedNodeId === realNode.id;
        const isHovered =
          realNode &&
          this.hoverHit?.kind === "node" &&
          this.hoverHit.nodeId === realNode.id;
        const isBlocked = realNode?.status === "blocked";
        const towerColor = isBlocked
          ? "#ff2e5b"
          : realNode
            ? realNode.lastColor || plat.color
            : `rgba(${plat.rgb}, 0.45)`;

        const towerH = realNode
          ? (18 + Math.min(20, (realNode.events?.length || 1) * 3)) *
              this.diveLerp +
            8
          : (key === "backend" ? 22 : i === 0 ? 18 : 11) * this.diveLerp + 5;

        drawIsoPrism(ctx, tx, ty, 20, 11, towerH, {
          topFill: isBlocked
            ? "rgba(80, 14, 34, 0.92)"
            : isHot || isSelected || isHovered
              ? "rgba(255, 255, 255, 0.22)"
              : "rgba(18, 18, 22, 0.94)",
          leftFill: "rgba(8, 8, 10, 0.96)",
          rightFill: "rgba(24, 24, 28, 0.94)",
          stroke: towerColor,
          glow: isHot || isSelected || isHovered || isBlocked ? 12 : 2,
          lineWidth: isSelected || isHovered ? 1.8 : 1.05,
        });

        // Backend server rack LED stripes OR MCP API badge (pure monochrome)
        if (!realNode && key === "backend") {
          ctx.save();
          ctx.strokeStyle = "rgba(255, 255, 255, 0.36)";
          ctx.lineWidth = 1.1;
          for (let s = 4; s < towerH - 3; s += 6) {
            ctx.beginPath();
            ctx.moveTo(tx - 15, ty - s + 2);
            ctx.lineTo(tx - 3, ty - s + 8);
            ctx.stroke();
          }
          ctx.restore();
        } else if (!realNode && key === "mcp" && i === 0) {
          ctx.save();
          ctx.font = `700 8px ${MONO}`;
          ctx.fillStyle = "#e4e4e7";
          ctx.textAlign = "center";
          ctx.fillText("API", tx, ty - towerH + 3);
          ctx.textAlign = "left";
          ctx.restore();
        }

        if (realNode) {
          // Compact filename tag above active 3D tower
          ctx.save();
          ctx.font = `600 9px ${MONO}`;
          const shortName =
            realNode.label.length > 13
              ? realNode.label.slice(0, 12) + "…"
              : realNode.label;
          const tw = ctx.measureText(shortName).width;
          const tagY = ty - towerH - 22;
          drawRoundedRect(ctx, tx - tw / 2 - 5, tagY, tw + 10, 15, 4);
          ctx.fillStyle = isBlocked
            ? "rgba(45, 7, 19, 0.94)"
            : "rgba(6, 6, 8, 0.92)";
          ctx.fill();
          ctx.strokeStyle = towerColor;
          ctx.lineWidth = 0.9;
          ctx.stroke();
          ctx.fillStyle = isBlocked ? "#ffd6df" : "#f4f4f5";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(shortName, tx, tagY + 7.5);
          ctx.textAlign = "left";
          ctx.restore();

          // Register exact screen-space hit-box for 100% accurate clicks!
          const scr = this.worldToScreen(tx, ty - towerH * 0.6);
          const pad = 26 * this.cam.zoom;
          this.hitBoxes.push({
            kind: "node",
            nodeId: realNode.id,
            label: realNode.file || realNode.label,
            x: scr.x - pad,
            y: scr.y - pad,
            w: pad * 2,
            h: pad * 1.9,
          });
        }
      }

      // Platform title pill below slab + clickable ↘ Dive badge
      ctx.save();
      ctx.font = `600 12px ${SANS}`;
      const archCore = this.architecture?.cores?.[key];
      const subCount = archCore?.subCores?.length || 0;
      const diveLabel =
        subCount > 0 ? `${plat.label}  ↘ ${subCount}` : plat.label;
      const lw = ctx.measureText(diveLabel).width;
      const pillW = lw + 24;
      const pillX = cx - pillW / 2;
      const pillY = cy + ry + 10;
      const isDiveHover =
        this.hoverHit?.kind === "dive" && this.hoverHit.coreKey === key;
      drawRoundedRect(ctx, pillX, pillY, pillW, 24, 6);
      ctx.fillStyle = isDiveHover
        ? "rgba(255, 255, 255, 0.16)"
        : "rgba(8, 8, 10, 0.94)";
      ctx.fill();
      ctx.strokeStyle = isDiveHover ? "#ffffff" : "rgba(255, 255, 255, 0.28)";
      ctx.lineWidth = isDiveHover ? 1.5 : 1;
      ctx.stroke();
      ctx.fillStyle = "#f4f4f5";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(diveLabel, cx, pillY + 12.5);
      ctx.textAlign = "left";

      // Register click target covering the ENTIRE platform slab + Dive pill
      // so clicking anywhere on Backend / Frontend / MCP / Tests dives straight inside!
      const slabScr = this.worldToScreen(cx, cy + 6);
      this.hitBoxes.unshift({
        kind: "dive",
        coreKey: key,
        x: slabScr.x - rx * this.cam.zoom,
        y: slabScr.y - (ry + 24) * this.cam.zoom,
        w: rx * 2 * this.cam.zoom,
        h: (ry * 2 + 54) * this.cam.zoom,
      });

      // Overflow indicator if > 6 active files
      if (zoneNodes.length > 6) {
        const more = `+${zoneNodes.length - 6}`;
        ctx.font = `700 9.5px ${MONO}`;
        ctx.fillStyle = plat.color;
        ctx.fillText(more, pillX + pillW + 6, pillY + 12.5);
      }

      // Floating telemetry badges (real file/subcore counts when analyzed!)
      const badges = archCore
        ? [`${archCore.fileCount} FILES`, `${subCount} SUB-CORES`]
        : plat.badge;
      if (badges) {
        const bx = plat.badgeSide === "right" ? cx + rx * 0.72 : cx - rx * 1.35;
        const by = cy - ry * 0.95;
        ctx.font = `600 9px ${MONO}`;
        badges.forEach((txt, idx) => {
          const bw = ctx.measureText(txt).width + 14;
          const yy = by + idx * 20;
          drawRoundedRect(ctx, bx, yy, bw, 16, 4);
          ctx.fillStyle = "rgba(8, 8, 10, 0.92)";
          ctx.fill();
          ctx.strokeStyle = "rgba(255, 255, 255, 0.22)";
          ctx.lineWidth = 0.9;
          ctx.stroke();
          ctx.fillStyle = "#d4d4d8";
          ctx.textBaseline = "middle";
          ctx.fillText(txt, bx + 7, yy + 8.5);
        });
      }
      ctx.restore();
    }

    renderFocusedSubCore(now) {
      const ctx = this.ctx;
      const sc = this.focusedSubCore;
      if (!sc) return;
      const files = (sc.files || []).slice(0, 12);

      // Subtle orbital ring around the Sub-Core Hub
      const orbitRx = 265;
      const orbitRy = 152;
      ctx.save();
      ctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 6]);
      ctx.beginPath();
      ctx.ellipse(0, -6, orbitRx, orbitRy, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();

      const satPositions = files.map((f, idx) => {
        const angle =
          (Math.PI * 2 * idx) / Math.max(1, files.length) - Math.PI / 2;
        return {
          file: f,
          x: Math.cos(angle) * orbitRx,
          y: Math.sin(angle) * orbitRy - 6,
        };
      });

      // Hairline conduits from central Sub-Core Hub to each File Satellite
      for (const s of satPositions) {
        const sPath = s.file.file || s.file.path || "";
        const hPath =
          this.hoverHit?.file?.file || this.hoverHit?.file?.path || "";
        const isHov =
          this.hoverHit?.kind === "file-satellite" && hPath === sPath;
        this.drawConduit(
          { x: 0, y: -6 },
          { x: s.x, y: s.y },
          isHov ? "rgba(255, 255, 255, 0.72)" : "rgba(255, 255, 255, 0.2)",
          now,
          false,
        );
      }

      // Central Sub-Core Hub
      const hubHov = this.hoverHit?.kind === "subcore-hub";
      drawIsoPrism(ctx, 0, -6, 68, 34, 14 * this.diveLerp + 5, {
        topFill: hubHov ? "rgba(255,255,255,0.16)" : "rgba(12,12,16,0.96)",
        leftFill: "rgba(6,6,8,0.98)",
        rightFill: "rgba(22,22,26,0.96)",
        stroke: hubHov ? "#ffffff" : "rgba(255,255,255,0.45)",
        glow: hubHov ? 18 : 6,
        lineWidth: hubHov ? 1.6 : 1.1,
      });
      ctx.save();
      ctx.font = `600 11px ${SANS}`;
      ctx.fillStyle = "#ffffff";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const hubTitle =
        sc.name.length > 18 ? sc.name.slice(0, 17) + "…" : sc.name;
      ctx.fillText(hubTitle, 0, -6 - (14 * this.diveLerp + 5));
      ctx.font = `500 9px ${MONO}`;
      ctx.fillStyle = "#a1a1aa";
      ctx.fillText(`${sc.fileCount} FILES · CLICK FOR MODULE INFO`, 0, 38);
      ctx.restore();

      const hubScr = this.worldToScreen(0, -6);
      this.hitBoxes.push({
        kind: "subcore-hub",
        subCore: sc,
        x: hubScr.x - 68 * this.cam.zoom,
        y: hubScr.y - 44 * this.cam.zoom,
        w: 136 * this.cam.zoom,
        h: 88 * this.cam.zoom,
      });

      // Orbiting File Satellites
      for (const s of satPositions) {
        const f = s.file;
        const fPath = String(f.file || f.path || "file");
        const base = fPath.split("/").pop();
        const hPath =
          this.hoverHit?.file?.file || this.hoverHit?.file?.path || "";
        const isHov =
          this.hoverHit?.kind === "file-satellite" && hPath === fPath;
        const elev =
          Math.min(22, 8 + Math.round((f.loc || 20) / 40)) * this.diveLerp + 4;

        drawIsoPrism(ctx, s.x, s.y, 32, 16, elev, {
          topFill: isHov ? "rgba(255,255,255,0.22)" : "rgba(14,14,18,0.96)",
          leftFill: "rgba(7,7,9,0.98)",
          rightFill: "rgba(24,24,29,0.96)",
          stroke: isHov ? "#ffffff" : "rgba(255,255,255,0.38)",
          glow: isHov ? 14 : 3,
          lineWidth: isHov ? 1.5 : 1,
        });

        // File name pill
        ctx.save();
        ctx.font = `600 10.5px ${MONO}`;
        const label = base.length > 20 ? base.slice(0, 19) + "…" : base;
        const lw = Math.max(ctx.measureText(label).width + 18, 86);
        const py = s.y + 18;
        drawRoundedRect(ctx, s.x - lw / 2, py, lw, 20, 5);
        ctx.fillStyle = isHov ? "#ffffff" : "rgba(6, 6, 8, 0.94)";
        ctx.fill();
        ctx.strokeStyle = isHov ? "#ffffff" : "rgba(255,255,255,0.22)";
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = isHov ? "#000000" : "#ffffff";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(label, s.x, py + 10.5);

        // LOC badge
        const meta = `${f.loc || 0} LOC`;
        ctx.font = `500 8.5px ${MONO}`;
        ctx.fillStyle = "#71717a";
        ctx.fillText(meta, s.x, py + 28);
        ctx.restore();

        const scr = this.worldToScreen(s.x, s.y);
        this.hitBoxes.push({
          kind: "file-satellite",
          file: f,
          subCore: sc,
          x: scr.x - 52 * this.cam.zoom,
          y: scr.y - 34 * this.cam.zoom,
          w: 104 * this.cam.zoom,
          h: 76 * this.cam.zoom,
        });
      }
    }

    renderFocusedCore(now) {
      if (this.focusedSubCore) {
        this.renderFocusedSubCore(now);
        return;
      }
      const ctx = this.ctx;
      const coreKey = this.focusedCore;
      const plat = PLATFORMS[coreKey] || PLATFORMS.backend;
      const coreData = this.architecture?.cores?.[coreKey];
      let subCores = coreData?.subCores || [];

      if (!subCores.length) {
        const liveNodes = Array.from(this.nodes.values()).filter(
          (n) => (n.zone || "backend") === coreKey,
        );
        if (liveNodes.length) {
          subCores = liveNodes.slice(0, 12).map((n) => ({
            id: `live:${n.id}`,
            core: coreKey,
            name: n.label || n.tool || n.file || "Runtime Activity",
            fileCount: n.file ? 1 : 0,
            loc: (n.events || []).length,
            files: n.file ? [{ file: n.file, name: n.label, loc: 0 }] : [],
            exports: [],
            routes: [],
            outgoing: [],
            summary: `${(n.events || []).length} live runtime event(s) — ${n.events?.[0]?.detail || n.label || ""}`,
            _liveNode: n,
          }));
        }
      }

      if (!subCores.length) {
        ctx.save();
        ctx.font = `600 13px ${MONO}`;
        ctx.fillStyle = "#94a3b8";
        ctx.textAlign = "center";
        ctx.fillText(
          `NO FILES DISCOVERED IN ${plat.label.toUpperCase()} CORE YET`,
          0,
          0,
        );
        ctx.textAlign = "left";
        ctx.restore();
        return;
      }

      // Compute clean, non-overlapping grid formation for up to 12 sub-cores
      const visible = subCores.slice(0, 12);
      const cols =
        visible.length <= 2 ? visible.length : visible.length <= 6 ? 3 : 4;
      const rows = Math.ceil(visible.length / cols);
      const spacingX = 300;
      const spacingY = 205;
      const posById = new Map();

      visible.forEach((sc, idx) => {
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        const x = (col - (cols - 1) / 2) * spacingX;
        const y = (row - (rows - 1) / 2) * spacingY - 12;
        posById.set(sc.id, { x, y, sc });
      });

      // Draw real dependency conduits between Sub-Cores inside this Core
      const edges = (this.architecture?.edges || []).filter(
        (e) => posById.has(e.from) && posById.has(e.to),
      );
      for (const e of edges) {
        const a = posById.get(e.from);
        const b = posById.get(e.to);
        this.drawConduit(a, b, "rgba(255, 255, 255, 0.34)", now, false);
      }

      // Draw each 3D Isometric Sub-Core platform (pure monochrome obsidian & silver)
      for (const { x, y, sc } of posById.values()) {
        const isSel = this.selectedSubCoreId === sc.id;
        const isHov =
          this.hoverHit?.kind === "subcore" &&
          this.hoverHit.subCore.id === sc.id;
        const rx = 86;
        const ry = 44;
        const elev = 12 * this.diveLerp + 5;

        // Subtle silver ambient glow
        ctx.save();
        const sg = ctx.createRadialGradient(
          x,
          y + 12,
          10,
          x,
          y + 12,
          rx * 1.15,
        );
        sg.addColorStop(
          0,
          `rgba(255, 255, 255, ${isSel || isHov ? 0.2 : 0.07})`,
        );
        sg.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = sg;
        ctx.beginPath();
        ctx.ellipse(x, y + 12, rx * 1.1, ry * 1.05, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        drawIsoPrism(ctx, x, y, rx, ry, elev, {
          topFill: isSel
            ? "rgba(255, 255, 255, 0.14)"
            : "rgba(12, 12, 15, 0.96)",
          leftFill: "rgba(6, 6, 8, 0.98)",
          rightFill: "rgba(20, 20, 24, 0.96)",
          stroke: isSel || isHov ? "#ffffff" : "rgba(255, 255, 255, 0.34)",
          glow: isSel || isHov ? 16 : 4,
          lineWidth: isSel || isHov ? 1.8 : 1.1,
        });

        // Mini file towers sitting on top of the Sub-Core slab
        const topY = y - elev;
        const fileShow = sc.files.slice(0, 4);
        const offsets = [
          { u: 0, v: -18 },
          { u: -30, v: 2 },
          { u: 30, v: 2 },
          { u: 0, v: 16 },
        ];
        fileShow.forEach((f, i) => {
          const o = offsets[i];
          const th =
            Math.min(26, 10 + Math.round(f.loc / 45)) * this.diveLerp + 5;
          drawIsoPrism(ctx, x + o.u, topY + o.v, 14, 7.5, th, {
            topFill: "rgba(255, 255, 255, 0.14)",
            leftFill: "rgba(8, 8, 10, 0.97)",
            rightFill: "rgba(24, 24, 28, 0.95)",
            stroke: "rgba(255, 255, 255, 0.45)",
            glow: 2,
            lineWidth: 0.9,
          });
        });

        // Sub-Core Name Pill (crisp white on pitch black)
        ctx.save();
        ctx.font = `600 11.5px ${SANS}`;
        const title =
          sc.name.length > 22 ? sc.name.slice(0, 21) + "…" : sc.name;
        const tw = ctx.measureText(title).width;
        const pw = Math.max(tw + 24, 126);
        const py = y + ry + 8;
        drawRoundedRect(ctx, x - pw / 2, py, pw, 24, 6);
        ctx.fillStyle = isSel ? "#ffffff" : "rgba(8, 8, 10, 0.96)";
        ctx.fill();
        ctx.strokeStyle =
          isSel || isHov ? "#ffffff" : "rgba(255, 255, 255, 0.28)";
        ctx.lineWidth = isSel ? 1.5 : 1;
        ctx.stroke();
        ctx.fillStyle = isSel ? "#000000" : "#ffffff";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(title, x, py + 12.5);

        // High-contrast stats badge below pill (opaque dark backdrop so lines never cut text)
        const statText = `${sc.fileCount} files · ${sc.loc} LOC · ${sc.outgoing.length} deps`;
        ctx.font = `500 9.5px ${MONO}`;
        const sw = ctx.measureText(statText).width + 16;
        drawRoundedRect(ctx, x - sw / 2, py + 28, sw, 18, 4);
        ctx.fillStyle = "rgba(0, 0, 0, 0.92)";
        ctx.fill();
        ctx.strokeStyle = "rgba(255, 255, 255, 0.12)";
        ctx.lineWidth = 0.8;
        ctx.stroke();
        ctx.fillStyle = "#a1a1aa";
        ctx.fillText(statText, x, py + 37.5);
        ctx.textAlign = "left";
        ctx.restore();

        // Screen-space hit-box for clicking this Sub-Core
        const scr = this.worldToScreen(x, y);
        const hw = rx * this.cam.zoom;
        const hh = (ry + 26) * this.cam.zoom;
        this.hitBoxes.push({
          kind: "subcore",
          subCore: sc,
          x: scr.x - hw,
          y: scr.y - hh,
          w: hw * 2,
          h: hh * 2.1,
        });
      }
    }

    drawCoreHub(now) {
      const ctx = this.ctx;
      const cx = 0;
      const cy = -4;
      const bob = Math.sin(now * 0.002) * 3;
      const y = cy + bob;

      ctx.save();
      // Floor silver reflection beneath Eclipse Core
      const floorGlow = ctx.createRadialGradient(0, 50, 4, 0, 50, 74);
      floorGlow.addColorStop(0, "rgba(255, 255, 255, 0.16)");
      floorGlow.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = floorGlow;
      ctx.beginPath();
      ctx.ellipse(0, 50, 72, 22, 0, 0, Math.PI * 2);
      ctx.fill();

      // Luminous ARKHIM Eclipse Corona Halo (pure monochrome silver-white)
      const aura = ctx.createRadialGradient(cx, y - 6, 20, cx, y, 70);
      aura.addColorStop(0, "rgba(255, 255, 255, 0.42)");
      aura.addColorStop(0.42, "rgba(255, 255, 255, 0.12)");
      aura.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = aura;
      ctx.beginPath();
      ctx.arc(cx, y, 70, 0, Math.PI * 2);
      ctx.fill();

      // Fine silver gyroscope orbital hairlines
      const rings = [
        { rx: 56, ry: 20, rot: now * 0.0009, alpha: 0.45 },
        { rx: 56, ry: 20, rot: -now * 0.0011 + Math.PI / 3, alpha: 0.3 },
        { rx: 48, ry: 16, rot: now * 0.0014 + (Math.PI * 2) / 3, alpha: 0.24 },
      ];
      for (const r of rings) {
        ctx.save();
        ctx.translate(cx, y);
        ctx.rotate(r.rot);
        ctx.strokeStyle = `rgba(255, 255, 255, ${r.alpha})`;
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.ellipse(0, 0, r.rx, r.ry, 0, 0, Math.PI * 2);
        ctx.stroke();

        const a = now * 0.0024;
        ctx.fillStyle = "#ffffff";
        ctx.shadowColor = "#ffffff";
        ctx.shadowBlur = 8;
        ctx.beginPath();
        ctx.arc(Math.cos(a) * r.rx, Math.sin(a) * r.ry, 2, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Pitch-black Eclipse Sphere with blazing top silver-white rim-light
      ctx.beginPath();
      ctx.arc(cx, y, 30, 0, Math.PI * 2);
      ctx.fillStyle = "#020203";
      ctx.fill();

      // Top rim-light arc (signature ARKHIM Eclipse look!)
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, y, 30, Math.PI * 1.05, Math.PI * 1.95);
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 2.4;
      ctx.shadowColor = "#ffffff";
      ctx.shadowBlur = 18;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(cx, y, 30, 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(255, 255, 255, 0.24)";
      ctx.lineWidth = 1;
      ctx.shadowBlur = 0;
      ctx.stroke();
      ctx.restore();

      // Centered tracked A R K H I M mark inside Eclipse
      ctx.font = `600 9px ${SANS}`;
      ctx.fillStyle = "rgba(255, 255, 255, 0.9)";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("A R K H I M", cx, y + 1);

      // Minimalist pill below
      ctx.font = `500 10.5px ${SANS}`;
      const label = "CORE HUB";
      const lw = ctx.measureText(label).width;
      drawRoundedRect(ctx, cx - lw / 2 - 12, y + 50, lw + 24, 22, 6);
      ctx.fillStyle = "rgba(6, 6, 8, 0.94)";
      ctx.fill();
      ctx.strokeStyle = "rgba(255, 255, 255, 0.25)";
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = "#d4d4d8";
      ctx.fillText(label, cx, y + 61.5);
      ctx.textAlign = "left";
      ctx.restore();
    }

    drawPolicyGate(now) {
      const ctx = this.ctx;
      const cx = 0;
      const cy = 148;
      const alertActive = Boolean(this.policyAlert?.active);
      const pulse = alertActive ? 0.65 + 0.35 * Math.sin(now * 0.014) : 0.7;

      // Bottom energy rails connecting MCP <-> Policy Gate <-> Tests
      this.drawConduit(
        { x: PLATFORMS.mcp.gx + 82, y: PLATFORMS.mcp.gy + 22 },
        { x: cx - 32, y: cy + 4 },
        alertActive ? "#f43f5e" : "rgba(255, 255, 255, 0.3)",
        now,
        alertActive,
      );
      this.drawConduit(
        { x: cx + 32, y: cy + 4 },
        { x: PLATFORMS.tests.gx - 82, y: PLATFORMS.tests.gy + 22 },
        alertActive ? "#f43f5e" : "rgba(255, 255, 255, 0.3)",
        now,
        alertActive,
      );

      ctx.save();
      // Crimson radial aura
      const glow = ctx.createRadialGradient(cx, cy, 4, cx, cy, 48);
      glow.addColorStop(
        0,
        `rgba(255, 46, 91, ${(alertActive ? 0.55 : 0.25) * pulse})`,
      );
      glow.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(cx, cy, 48, 0, Math.PI * 2);
      ctx.fill();

      // Vector crimson shield
      ctx.beginPath();
      ctx.moveTo(cx, cy - 26);
      ctx.lineTo(cx + 22, cy - 17);
      ctx.lineTo(cx + 19, cy + 6);
      ctx.quadraticCurveTo(cx + 12, cy + 20, cx, cy + 27);
      ctx.quadraticCurveTo(cx - 12, cy + 20, cx - 19, cy + 6);
      ctx.lineTo(cx - 22, cy - 17);
      ctx.closePath();
      ctx.fillStyle = alertActive
        ? "rgba(110, 14, 38, 0.92)"
        : "rgba(56, 12, 26, 0.88)";
      ctx.fill();
      ctx.strokeStyle = "#ff2e5b";
      ctx.lineWidth = alertActive ? 2.4 : 1.6;
      ctx.shadowColor = "#ff2e5b";
      ctx.shadowBlur = alertActive ? 22 : 10;
      ctx.stroke();
      ctx.shadowBlur = 0;

      // Warning triangle + exclamation inside shield
      ctx.strokeStyle = "#ffd6df";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(cx, cy - 11);
      ctx.lineTo(cx + 9.5, cy + 6);
      ctx.lineTo(cx - 9.5, cy + 6);
      ctx.closePath();
      ctx.stroke();
      ctx.fillStyle = "#ffd6df";
      ctx.fillRect(cx - 1, cy - 5, 2, 6);
      ctx.fillRect(cx - 1, cy + 2.5, 2, 2);

      // Policy Gate pill label
      const label = alertActive ? "Policy Gate · REVIEW" : "Policy Gate";
      ctx.font = `600 11px ${SANS}`;
      const lw = ctx.measureText(label).width;
      drawRoundedRect(ctx, cx - lw / 2 - 11, cy + 33, lw + 22, 22, 6);
      ctx.fillStyle = alertActive
        ? "rgba(56, 10, 24, 0.95)"
        : "rgba(16, 10, 20, 0.92)";
      ctx.fill();
      ctx.strokeStyle = "#ff2e5b";
      ctx.lineWidth = 1.1;
      ctx.stroke();
      ctx.fillStyle = "#ffe4ea";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(label, cx, cy + 44.5);
      ctx.textAlign = "left";
      ctx.restore();

      const scr = this.worldToScreen(cx, cy + 6);
      const pad = 34 * this.cam.zoom;
      this.hitBoxes.push({
        kind: "policy",
        x: scr.x - pad,
        y: scr.y - pad,
        w: pad * 2,
        h: pad * 2.2,
      });
    }

    drawFlyingOrbs(now) {
      const ctx = this.ctx;
      this.orbs = this.orbs.filter((o) => now - o.start < o.duration);

      for (const o of this.orbs) {
        const plat = PLATFORMS[o.zone] || PLATFORMS.backend;
        const p = (now - o.start) / o.duration;
        const moveP = Math.min(1, p / 0.55);
        const eased = 1 - Math.pow(1 - moveP, 3);
        const fade = p > 0.72 ? Math.max(0, 1 - (p - 0.72) / 0.28) : 1;

        const targetX = o.isBlock ? 0 : plat.gx;
        const targetY = o.isBlock ? 148 : plat.gy - 18;
        const ox = targetX * eased;
        const oy = -4 + (targetY + 4) * eased;

        if (moveP >= 1 && !o.impacted) {
          o.impacted = true;
          this.spawnSparks(targetX, targetY, o.color, o.isBlock ? 22 : 14);
          this.ripples.push({
            x: targetX,
            y: targetY,
            color: o.color,
            start: now,
            duration: 750,
            maxR: o.isBlock ? 64 : 42,
          });
        }

        ctx.save();
        ctx.globalAlpha = fade;

        // Comet plasma tail behind orb
        const tailX = ox * 0.45;
        const tailY = -4 + (oy + 4) * 0.45;
        const grad = ctx.createLinearGradient(tailX, tailY, ox, oy);
        grad.addColorStop(0, "rgba(0, 0, 0, 0)");
        grad.addColorStop(0.6, o.color);
        grad.addColorStop(1, "#ffffff");
        ctx.strokeStyle = grad;
        ctx.lineWidth = 4;
        ctx.shadowColor = o.color;
        ctx.shadowBlur = 16;
        ctx.beginPath();
        ctx.moveTo(tailX, tailY);
        ctx.lineTo(ox, oy);
        ctx.stroke();

        // Glowing orb head
        const orbGrad = ctx.createRadialGradient(ox, oy, 2, ox, oy, 18);
        orbGrad.addColorStop(0, "#ffffff");
        orbGrad.addColorStop(0.4, o.color);
        orbGrad.addColorStop(1, "rgba(0, 0, 0, 0)");
        ctx.fillStyle = orbGrad;
        ctx.beginPath();
        ctx.arc(ox, oy, 18, 0, Math.PI * 2);
        ctx.fill();

        // Floating orb label ("Frontend Orb", "Backend Orb", "QA Orb")
        ctx.shadowBlur = 0;
        ctx.font = `600 10.5px ${SANS}`;
        ctx.fillStyle = "#f1f5f9";
        ctx.textAlign = "center";
        ctx.fillText(o.label, ox, oy - 22);
        ctx.textAlign = "left";
        ctx.restore();
      }
    }

    drawEffects(now) {
      const ctx = this.ctx;
      this.ripples = this.ripples.filter((r) => now - r.start < r.duration);
      for (const r of this.ripples) {
        const p = (now - r.start) / r.duration;
        ctx.save();
        ctx.globalAlpha = Math.max(0, 1 - p);
        ctx.strokeStyle = r.color;
        ctx.lineWidth = 2 * (1 - p * 0.4);
        ctx.beginPath();
        ctx.ellipse(
          r.x,
          r.y,
          10 + r.maxR * p,
          (10 + r.maxR * p) * 0.56,
          0,
          0,
          Math.PI * 2,
        );
        ctx.stroke();
        ctx.restore();
      }

      this.sparks = this.sparks.filter((s) => now - s.start < s.life);
      for (const s of this.sparks) {
        const p = (now - s.start) / s.life;
        s.x += s.vx * (1 - p * 0.55);
        s.y += s.vy * (1 - p * 0.55);
        ctx.save();
        ctx.globalAlpha = Math.max(0, 1 - p);
        ctx.fillStyle = s.color;
        ctx.shadowColor = s.color;
        ctx.shadowBlur = 8;
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.size * (1 - p * 0.4), 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    render(now) {
      this.hitBoxes = [];
      this.diveLerp += ((this.diveMode ? 1 : 0) - this.diveLerp) * 0.1;
      if (this.camTarget) {
        this.cam.x += (this.camTarget.x - this.cam.x) * 0.16;
        this.cam.y += (this.camTarget.y - this.cam.y) * 0.16;
        this.cam.zoom += (this.camTarget.zoom - this.cam.zoom) * 0.16;
        if (
          Math.abs(this.camTarget.x - this.cam.x) < 0.4 &&
          Math.abs(this.camTarget.y - this.cam.y) < 0.4 &&
          Math.abs(this.camTarget.zoom - this.cam.zoom) < 0.002
        ) {
          this.cam.x = this.camTarget.x;
          this.cam.y = this.camTarget.y;
          this.cam.zoom = this.camTarget.zoom;
          this.camTarget = null;
        }
      }

      this.drawBackdrop(now);

      const ctx = this.ctx;
      ctx.save();
      const px = this.parallaxX * 14 * this.diveLerp;
      const py = this.parallaxY * 9 * this.diveLerp;
      ctx.translate(
        this.width / 2 + this.cam.x + px,
        this.height / 2 + this.cam.y + py,
      );
      ctx.scale(this.cam.zoom, this.cam.zoom);

      if (this.focusedCore) {
        this.renderFocusedCore(now);
        ctx.restore();
        return;
      }

      // Group live nodes by platform
      const grouped = { frontend: [], backend: [], mcp: [], tests: [] };
      for (const node of this.nodes.values()) {
        const k = this.mapZoneKey(node.zone);
        grouped[k].push(node);
      }
      for (const list of Object.values(grouped)) {
        list.sort((a, b) => b.lastActive - a.lastActive);
      }

      // Draw conduits from Core Hub to all 4 platforms first (behind slabs)
      for (const [key, plat] of Object.entries(PLATFORMS)) {
        const active = grouped[key].some((n) => now - n.lastActive < 2600);
        this.drawConduit(
          { x: 0, y: -4 },
          { x: plat.gx * 0.72, y: plat.gy * 0.72 },
          plat.color,
          now,
          active,
        );
      }

      // Draw 4 extruded 3D isometric platforms
      for (const [key, plat] of Object.entries(PLATFORMS)) {
        this.drawPlatform(key, plat, grouped[key], now);
      }

      // Policy Gate shield + bottom conduits
      this.drawPolicyGate(now);

      // Central volumetric Agent Core Hub
      this.drawCoreHub(now);

      // Flying specialist orbs + impact sparks/ripples
      this.drawEffects(now);
      this.drawFlyingOrbs(now);

      ctx.restore();
    }
  }

  window.IsometricNeuralMap = IsometricNeuralMap;
})();
