const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const {
  scanTunableParams,
  applyTunedParamsToSource,
} = require("../app/mission-control/tuner");
const { MissionCollector } = require("../app/mission-control/collector");
const { AgentHarness } = require("../app/mission-control/harness");

test("P7 tuner scans __ARKHIM_PARAMS__, flat CONFIG, and GLSL uniforms, and patches deterministically at 0 tokens", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "arkhim-tuner-"));
  try {
    fs.writeFileSync(path.join(tmpDir, ".env"), "SECRET_NUM=999\n");

    const gameJs = path.join(tmpDir, "game.js");
    fs.writeFileSync(
      gameJs,
      `window.__ARKHIM_PARAMS__ = {
  gravity: { value: 0.45, min: 0, max: 2, step: 0.05, label: "Gravity" },
  accentColor: { value: "#00f0ff", type: "color", label: "Accent" },
  showGrid: { value: true, type: "boolean", label: "Grid" }
};
const CONFIG = {
  enemySpeed: 3.5,
  maxParticles: 120
};
`,
    );

    const shaderFrag = path.join(tmpDir, "bloom.frag");
    fs.writeFileSync(
      shaderFrag,
      `precision highp float;
uniform float uBloom = 1.2;
void main() {}
`,
    );

    const params = scanTunableParams(tmpDir);
    const keys = params.map((p) => p.key);
    assert.ok(keys.includes("gravity"));
    assert.ok(keys.includes("accentColor"));
    assert.ok(keys.includes("showGrid"));
    assert.ok(keys.includes("enemySpeed"));
    assert.ok(keys.includes("maxParticles"));
    assert.ok(keys.includes("uBloom"));
    assert.equal(keys.includes("SECRET_NUM"), false);

    // Patch all types deterministically (0 LLM tokens)
    const patchRes = applyTunedParamsToSource(tmpDir, [
      { key: "gravity", value: 1.15 },
      { key: "accentColor", value: "#ff2e5b" },
      { key: "showGrid", value: false },
      { key: "enemySpeed", value: 7.2 },
      { key: "uBloom", value: 2.4 },
    ]);
    assert.equal(patchRes.ok, true);
    assert.equal(patchRes.applied.length, 5);
    assert.equal(patchRes.modifiedFiles.length, 2);

    const updatedJs = fs.readFileSync(gameJs, "utf8");
    assert.match(updatedJs, /gravity:\s*\{\s*value:\s*1\.15/);
    assert.match(updatedJs, /accentColor:\s*\{\s*value:\s*"#ff2e5b"/);
    assert.match(updatedJs, /showGrid:\s*\{\s*value:\s*false/);
    assert.match(updatedJs, /enemySpeed:\s*7\.2/);

    // Verify patched JS is still 100% syntactically valid
    execFileSync(process.execPath, ["--check", gameJs], { stdio: "ignore" });

    const updatedFrag = fs.readFileSync(shaderFrag, "utf8");
    assert.match(updatedFrag, /uniform float uBloom = 2\.4;/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("P7 AgentHarness.applyTunedParams emits Spatial Map events and supports 1-click Rewind", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "arkhim-tuner-h-"));
  const collector = new MissionCollector({ workspaceRoot: tmpDir, port: 0 });
  const events = [];
  collector.on("event", (ev) => events.push(ev));

  try {
    await collector.start();
    const file = path.join(tmpDir, "physics.js");
    const original = `window.__ARKHIM_PARAMS__ = {\n  speed: { value: 5, min: 1, max: 20, step: 1 }\n};\n`;
    fs.writeFileSync(file, original);

    const harness = new AgentHarness({ workspaceRoot: tmpDir, collector });
    const res = harness.applyTunedParams([{ key: "speed", value: 14 }]);
    assert.equal(res.ok, true);
    assert.equal(res.checkpoints, 1);
    assert.match(fs.readFileSync(file, "utf8"), /value:\s*14/);
    assert.ok(events.some((e) => e.agent === "Live Tuner (0 tok)"));

    // 1-click Rewind restores exact original file!
    const undo = harness.undoLastCheckpoint();
    assert.equal(undo.ok, true);
    assert.equal(fs.readFileSync(file, "utf8"), original);
  } finally {
    await collector.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("P7 tuner auto-discovers and patches standard CSS custom properties without __ARKHIM_PARAMS__", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "arkhim-tuner-css-"));
  try {
    const cssPath = path.join(tmpDir, "theme.css");
    fs.writeFileSync(
      cssPath,
      `:root {\n  --accent: #00f0ff;\n  --card-radius: 12px;\n}\n`,
    );
    const params = scanTunableParams(tmpDir);
    const accent = params.find((p) => p.key === "--accent");
    const radius = params.find((p) => p.key === "--card-radius");
    assert.ok(accent && accent.type === "color");
    assert.ok(radius && radius.value === 12 && radius.unit === "px");

    const res = applyTunedParamsToSource(tmpDir, [
      { key: "--accent", value: "#ffffff", file: "theme.css" },
      { key: "--card-radius", value: 20, file: "theme.css" },
    ]);
    assert.equal(res.ok, true);
    const updated = fs.readFileSync(cssPath, "utf8");
    assert.match(updated, /--accent:\s*#ffffff;/);
    assert.match(updated, /--card-radius:\s*20px;/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
