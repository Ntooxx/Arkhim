// Real-world hard-task benchmark for Arkhim Dive AgentHarness.
// Measures per-turn OpenRouter usage, tokens, cost, latency, tool calls, and output quality.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { app } = require("electron");
const { MissionStore } = require("../app/mission-control/store");
const { MissionCollector } = require("../app/mission-control/collector");
const { AgentHarness } = require("../app/mission-control/harness");

const HARD_TASK = `Build a complete, playable, dark-mode Cyberpunk Tower Defense web game split cleanly into 4 files:
- index.html (HUD for Credits, Lives, Wave, 3 Tower buttons: Laser / Plasma / EMP, Start Wave, 2x Speed, Pause)
- style.css (crisp obsidian/cyan/violet glassmorphic UI)
- engine.js (grid waypoints, wave spawner with 3 enemy types, tower targeting, projectiles, splash/slow effects, particles)
- game.js (Canvas 2D 60fps loop, tower placement preview with range ring, upgrade on click, Web Audio SFX, game over & restart)

After writing all 4 files:
1. Run "node --check engine.js" and "node --check game.js" using run_command to verify zero syntax errors.
2. Call set_preview({ html_file: "index.html" }).
Keep your final reply concise.`;

app.whenReady().then(async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "arkhim-bench-"));
  const store = new MissionStore();
  const collector = new MissionCollector({ workspaceRoot: tmpDir, port: 0 });
  const turnLogs = [];
  const toolLogs = [];

  try {
    await collector.start();
    const harness = new AgentHarness({
      workspaceRoot: tmpDir,
      collector,
      store,
    });
    const requestedModel = process.argv[2];
    if (requestedModel) harness.configure({ model: requestedModel });

    const cfg = harness.getConfig();
    if (!cfg.hasApiKey) {
      console.error("BENCHMARK_ERROR: No OpenRouter API key found.");
      app.exit(1);
      return;
    }

    let prevTok = 0;
    let prevPrompt = 0;
    let prevComp = 0;
    let prevCost = 0;
    let turnNum = 0;

    harness.on("usage", (u) => {
      turnNum++;
      const dPrompt = (u.promptTokens || 0) - prevPrompt;
      const dComp = (u.completionTokens || 0) - prevComp;
      const dTot = (u.totalTokens || 0) - prevTok;
      const dCost = Number(((u.costUsd || 0) - prevCost).toFixed(6));
      prevPrompt = u.promptTokens || 0;
      prevComp = u.completionTokens || 0;
      prevTok = u.totalTokens || 0;
      prevCost = u.costUsd || 0;
      const row = {
        turn: turnNum,
        promptTokens: dPrompt,
        completionTokens: dComp,
        totalTokens: dTot,
        costUsd: dCost,
        latencyMs: u.lastLatencyMs,
      };
      turnLogs.push(row);
      console.log(
        `[turn ${turnNum}] +${dPrompt}in / +${dComp}out (${dTot} tok) · $${dCost.toFixed(5)} · ${(u.lastLatencyMs / 1000).toFixed(2)}s`,
      );
    });

    const origExec = harness.executeTool.bind(harness);
    harness.executeTool = async (name, args, override) => {
      const t0 = performance.now();
      const target = args?.path || args?.html_file || args?.command || "";
      console.log(`  -> tool ${name}(${String(target).slice(0, 60)})`);
      const r = await origExec(name, args, override);
      toolLogs.push({
        tool: name,
        ok: Boolean(r?.ok),
        target,
        ms: Math.round(performance.now() - t0),
      });
      return r;
    };

    console.log(`=== ARKHIM DIVE BENCHMARK ===`);
    console.log(`Model: ${cfg.model}`);
    const tStart = performance.now();
    const result = await harness.sendPrompt(HARD_TASK);
    const totalMs = Math.round(performance.now() - tStart);

    const createdFiles = [];
    if (fs.existsSync(tmpDir)) {
      for (const name of fs.readdirSync(tmpDir)) {
        const full = path.join(tmpDir, name);
        if (fs.statSync(full).isFile()) {
          const content = fs.readFileSync(full, "utf8");
          let syntaxOk = null;
          if (name.endsWith(".js")) {
            try {
              execFileSync(process.execPath, ["--check", full], {
                stdio: "ignore",
              });
              syntaxOk = true;
            } catch {
              syntaxOk = false;
            }
          }
          createdFiles.push({
            name,
            lines: content.split(/\r?\n/).length,
            bytes: Buffer.byteLength(content, "utf8"),
            syntaxOk,
          });
        }
      }
    }

    console.log("\n=== SUMMARY ===");
    console.log(
      JSON.stringify(
        {
          ok: result.ok,
          error: result.error || null,
          model: cfg.model,
          totalTimeSec: Number((totalMs / 1000).toFixed(2)),
          turns: turnLogs.length,
          turnLogs,
          toolCalls: toolLogs,
          aggregatedUsage: harness.getConfig().usage,
          createdFiles,
          finalReply: String(result.text || "").slice(0, 350),
        },
        null,
        2,
      ),
    );
  } finally {
    await collector.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    app.exit(0);
  }
});
