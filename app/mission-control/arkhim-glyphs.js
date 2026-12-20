// ARKHIM Dive — Procedural Kinetic Monochrome Glyph Engine
// Renders crisp 60fps animated monochrome vector instruments for each dashboard
// hero banner: Astrolabe (Runtime), Constellation (Swarm), Strata (Memory),
// Aperture (Tools & Policy), and Vector Flow (Ship / Git & Packages).
(() => {
  class ArkhimGlyphEngine {
    constructor() {
      this.instances = [];
      this.paused = false;
    }

    register(canvas, kind) {
      if (!canvas) return;
      this.instances.push({
        canvas,
        ctx: canvas.getContext("2d"),
        kind,
        dots: Array.from({ length: 42 }, (_, i) => ({
          a: (i / 42) * Math.PI * 2,
          r: 0.2 + ((i * 37) % 100) / 100,
          s: 0.6 + ((i * 19) % 10) * 0.1,
          p: i * 0.7,
        })),
      });
    }

    togglePause() {
      this.paused = !this.paused;
      return this.paused;
    }

    renderAll(now) {
      if (this.paused) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      for (const inst of this.instances) {
        const rect = inst.canvas.getBoundingClientRect();
        if (rect.width < 20 || rect.height < 20) continue; // hidden tab
        const w = rect.width;
        const h = rect.height;
        if (
          inst.canvas.width !== Math.round(w * dpr) ||
          inst.canvas.height !== Math.round(h * dpr)
        ) {
          inst.canvas.width = Math.round(w * dpr);
          inst.canvas.height = Math.round(h * dpr);
        }
        const ctx = inst.ctx;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, w, h);

        if (inst.kind === "astrolabe") this.drawAstrolabe(ctx, w, h, now, inst);
        else if (inst.kind === "constellation")
          this.drawConstellation(ctx, w, h, now, inst);
        else if (inst.kind === "strata") this.drawStrata(ctx, w, h, now, inst);
        else if (inst.kind === "aperture")
          this.drawAperture(ctx, w, h, now, inst);
        else if (inst.kind === "flow") this.drawFlow(ctx, w, h, now, inst);
      }
    }

    drawDotSphere(ctx, cx, cy, rad, rot, alpha = 0.75) {
      ctx.save();
      ctx.strokeStyle = `rgba(255,255,255,${(alpha * 0.55).toFixed(2)})`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(cx, cy, rad, 0, Math.PI * 2);
      ctx.stroke();

      // Dotted stipple lattice rotating inside sphere
      const rings = 5;
      for (let i = 1; i < rings; i++) {
        const lat = (i / rings - 0.5) * Math.PI;
        const ry = Math.sin(lat) * rad;
        const rx = Math.cos(lat) * rad;
        const count = Math.max(6, Math.round(rx * 0.65));
        for (let j = 0; j < count; j++) {
          const lon = (j / count) * Math.PI * 2 + rot;
          const z = Math.sin(lon);
          if (z < -0.15) continue;
          const px = cx + Math.cos(lon) * rx;
          const py = cy + ry;
          ctx.fillStyle = `rgba(255,255,255,${((0.25 + z * 0.65) * alpha).toFixed(2)})`;
          ctx.fillRect(px - 0.7, py - 0.7, 1.4, 1.4);
        }
      }
      ctx.restore();
    }

    drawAstrolabe(ctx, w, h, now, inst) {
      const cx = w * 0.52;
      const cy = h * 0.5;
      const baseR = Math.min(w, h) * 0.44;
      const t = now * 0.0005;

      // Subtle background stardust
      for (const d of inst.dots) {
        const x = cx + Math.cos(d.a + t * 0.15) * d.r * baseR * 1.45;
        const y = cy + Math.sin(d.a + t * 0.15) * d.r * baseR * 1.05;
        ctx.fillStyle = "rgba(255,255,255,0.16)";
        ctx.fillRect(x, y, 1.2, 1.2);
      }

      // 4 counter-rotating graduated orbital rings
      const rings = [
        { r: baseR * 1.0, spd: 0.25, dash: [2, 6], a: 0.22 },
        { r: baseR * 0.8, spd: -0.35, dash: [], a: 0.24 },
        { r: baseR * 0.6, spd: 0.5, dash: [18, 10], a: 0.34 },
        { r: baseR * 0.42, spd: -0.7, dash: [], a: 0.45 },
      ];
      rings.forEach((rg, idx) => {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(t * rg.spd);
        ctx.strokeStyle = `rgba(255,255,255,${rg.a})`;
        ctx.lineWidth = 1;
        ctx.setLineDash(rg.dash);
        ctx.beginPath();
        ctx.arc(0, 0, rg.r, 0, Math.PI * 2);
        ctx.stroke();

        // Orbiting glowing beacon node
        const ba = idx * 1.7 + t * (idx % 2 ? 1.1 : -0.9);
        const bx = Math.cos(ba) * rg.r;
        const by = Math.sin(ba) * rg.r;
        ctx.setLineDash([]);
        ctx.fillStyle = "#ffffff";
        ctx.shadowColor = "#ffffff";
        ctx.shadowBlur = 12;
        ctx.beginPath();
        ctx.arc(bx, by, idx === 0 ? 2.6 : 2.1, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      });

      this.drawDotSphere(ctx, cx, cy, baseR * 0.27, t * 1.1, 0.95);
    }

    drawConstellation(ctx, w, h, now) {
      const cx = w * 0.52;
      const cy = h * 0.52;
      const t = now * 0.00055;

      // Tilted orbital ellipse
      ctx.save();
      ctx.strokeStyle = "rgba(255,255,255,0.14)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.ellipse(cx, cy, w * 0.36, h * 0.34, -0.14, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      const nodes = [0, 1, 2].map((i) => {
        const a = t + (i * Math.PI * 2) / 3 - Math.PI / 2;
        return {
          x: cx + Math.cos(a) * w * 0.25,
          y: cy + Math.sin(a) * h * 0.3,
          r: i === 0 ? 18 : 15,
        };
      });

      // Connecting filaments + traveling energy photons
      ctx.save();
      ctx.strokeStyle = "rgba(255,255,255,0.28)";
      ctx.lineWidth = 1;
      for (let i = 0; i < 3; i++) {
        const a = nodes[i];
        const b = nodes[(i + 1) % 3];
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();

        const p = (now * 0.0006 + i * 0.33) % 1;
        const px = a.x + (b.x - a.x) * p;
        const py = a.y + (b.y - a.y) * p;
        ctx.fillStyle = "#ffffff";
        ctx.shadowColor = "#ffffff";
        ctx.shadowBlur = 10;
        ctx.beginPath();
        ctx.arc(px, py, 2.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;
      }
      ctx.restore();

      nodes.forEach((n, i) => {
        this.drawDotSphere(ctx, n.x, n.y, n.r, t * (1.2 + i * 0.3), 0.9);
      });
    }

    drawStrata(ctx, w, h, now, inst) {
      const cx = w * 0.52;
      const t = now * 0.001;
      const rx = Math.min(w * 0.36, 76);
      const ry = 22;

      for (let i = 0; i < 4; i++) {
        const bob = Math.sin(t + i * 0.7) * 2.5;
        const cy = h * 0.26 + i * 21 + bob;
        const alpha = 0.55 - i * 0.09;

        ctx.save();
        ctx.beginPath();
        ctx.moveTo(cx, cy - ry);
        ctx.lineTo(cx + rx, cy);
        ctx.lineTo(cx, cy + ry);
        ctx.lineTo(cx - rx, cy);
        ctx.closePath();
        ctx.fillStyle = `rgba(255,255,255,${(0.03 + (3 - i) * 0.012).toFixed(3)})`;
        ctx.fill();
        ctx.strokeStyle = `rgba(255,255,255,${alpha.toFixed(2)})`;
        ctx.lineWidth = 1;
        ctx.stroke();

        // Memory particles shimmering inside each plane
        for (let k = 0; k < 7; k++) {
          const d = inst.dots[(i * 7 + k) % inst.dots.length];
          const u = Math.sin(d.a + t * 0.3) * 0.65;
          const v = Math.cos(d.p + t * 0.2) * 0.65;
          const px = cx + (u - v) * rx * 0.52;
          const py = cy + (u + v) * ry * 0.52;
          ctx.fillStyle = "rgba(255,255,255,0.65)";
          ctx.fillRect(px, py, 1.4, 1.4);
        }
        ctx.restore();
      }

      // Vertical retrieval light beam connecting strata
      const beamP = (now * 0.0008) % 1;
      const by = h * 0.22 + beamP * (h * 0.56);
      ctx.save();
      ctx.strokeStyle = "rgba(255,255,255,0.2)";
      ctx.setLineDash([2, 4]);
      ctx.beginPath();
      ctx.moveTo(cx, h * 0.2);
      ctx.lineTo(cx, h * 0.84);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = "#ffffff";
      ctx.shadowColor = "#ffffff";
      ctx.shadowBlur = 12;
      ctx.beginPath();
      ctx.arc(cx, by, 2.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    drawAperture(ctx, w, h, now) {
      const cx = w * 0.52;
      const cy = h * 0.5;
      const R = Math.min(w, h) * 0.43;
      const t = now * 0.00055;
      const open = 0.38 + 0.14 * Math.sin(t * 2.2);

      ctx.save();
      ctx.translate(cx, cy);

      // Outer precision ring + 6 perimeter nodes
      ctx.strokeStyle = "rgba(255,255,255,0.22)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(0, 0, R, 0, Math.PI * 2);
      ctx.stroke();

      ctx.rotate(t * 0.4);
      const blades = 6;
      for (let i = 0; i < blades; i++) {
        const a1 = (i / blades) * Math.PI * 2;
        const a2 = ((i + 1) / blades) * Math.PI * 2;
        const ox = Math.cos(a1) * R;
        const oy = Math.sin(a1) * R;
        const ix = Math.cos(a2 + 0.25) * R * open;
        const iy = Math.sin(a2 + 0.25) * R * open;

        ctx.strokeStyle = "rgba(255,255,255,0.52)";
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(ox, oy);
        ctx.lineTo(ix, iy);
        ctx.stroke();

        ctx.fillStyle = "#ffffff";
        ctx.shadowColor = "#ffffff";
        ctx.shadowBlur = 8;
        ctx.beginPath();
        ctx.arc(ox, oy, 2.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;
      }

      // Inner aperture hexagon
      ctx.strokeStyle = "rgba(255,255,255,0.75)";
      ctx.beginPath();
      for (let i = 0; i <= blades; i++) {
        const a = (i / blades) * Math.PI * 2 + 0.25;
        const x = Math.cos(a) * R * open;
        const y = Math.sin(a) * R * open;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.restore();
    }

    drawFlow(ctx, w, h, now) {
      const t = (now * 0.00055) % 1;
      const yMain = h * 0.68;
      const yFeat = h * 0.3;
      const x0 = w * 0.12;
      const x1 = w * 0.36;
      const x2 = w * 0.68;
      const x3 = w * 0.9;

      ctx.save();
      // Main branch trunk
      ctx.strokeStyle = "rgba(255,255,255,0.38)";
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(x0, yMain);
      ctx.lineTo(x3, yMain);
      ctx.stroke();

      // Feature branch curve
      ctx.strokeStyle = "rgba(255,255,255,0.26)";
      ctx.beginPath();
      ctx.moveTo(x1, yMain);
      ctx.bezierCurveTo(x1 + 22, yMain, x1 + 14, yFeat, x1 + 42, yFeat);
      ctx.lineTo(x2 - 20, yFeat);
      ctx.bezierCurveTo(x2 + 6, yFeat, x2 - 4, yMain, x2 + 24, yMain);
      ctx.stroke();

      // Commit nodes
      const commits = [
        [x0, yMain],
        [x1, yMain],
        [x1 + 52, yFeat],
        [x2 - 20, yFeat],
        [x2 + 24, yMain],
        [x3, yMain],
      ];
      for (const [cx, cy] of commits) {
        ctx.fillStyle = "#09090b";
        ctx.strokeStyle = "rgba(255,255,255,0.75)";
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.arc(cx, cy, 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }

      // Traveling ship packet along main trunk
      const px = x0 + (x3 - x0) * t;
      ctx.fillStyle = "#ffffff";
      ctx.shadowColor = "#ffffff";
      ctx.shadowBlur = 12;
      ctx.beginPath();
      ctx.arc(px, yMain, 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  window.ArkhimGlyphEngine = ArkhimGlyphEngine;
})();
