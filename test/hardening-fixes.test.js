const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { analyzeWorkspace } = require("../app/mission-control/analyzer");
const { MissionStore } = require("../app/mission-control/store");
const { MissionCollector } = require("../app/mission-control/collector");
const { AgentHarness } = require("../app/mission-control/harness");

test("analyzer resolves Rust (mod / use crate::) and Python dependency edges across Sub-Cores", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "arkhim-lang-"));
  try {
    fs.mkdirSync(path.join(tmpDir, "src/sim"), { recursive: true });
    fs.mkdirSync(path.join(tmpDir, "src/api"), { recursive: true });
    fs.mkdirSync(path.join(tmpDir, "py/auth"), { recursive: true });
    fs.mkdirSync(path.join(tmpDir, "py/worker"), { recursive: true });

    fs.writeFileSync(
      path.join(tmpDir, "src/sim/mod.rs"),
      `// N-body Rust physics engine\npub struct Engine {}\npub fn step() {}\n`,
    );
    fs.writeFileSync(
      path.join(tmpDir, "src/api/server.rs"),
      `// Rust HTTP API server\nuse crate::sim::Engine;\npub fn start_http() {}\n`,
    );
    fs.writeFileSync(
      path.join(tmpDir, "py/auth/tokens.py"),
      `# Python auth module\ndef verify():\n    return True\n`,
    );
    fs.writeFileSync(
      path.join(tmpDir, "py/worker/jobs.py"),
      `from py.auth.tokens import verify\ndef run():\n    return verify()\n`,
    );

    const arch = analyzeWorkspace(tmpDir);
    const backend = arch.cores.backend.subCores;
    const simSub = backend.find((s) => s.name === "Sim");
    const apiSub = backend.find((s) => s.name === "Api");
    assert.ok(simSub, "Rust Sim sub-core should exist");
    assert.ok(apiSub, "Rust Api sub-core should exist");
    assert.ok(simSub.exports.includes("Engine"));
    assert.ok(simSub.exports.includes("step"));
    assert.ok(
      apiSub.outgoing.some((d) => d.id === simSub.id),
      "Rust Api sub-core must link to Sim sub-core via use crate::sim",
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("AgentHarness persists per-project chat history, injects Swarm Mode, and streams/stops dev server cleanly", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "arkhim-fix-"));
  const storeDir = fs.mkdtempSync(path.join(os.tmpdir(), "arkhim-fix-store-"));
  const collector = new MissionCollector({ workspaceRoot: tmpDir, port: 0 });
  const capturedBodies = [];
  const serverLogs = [];
  let h1 = null;

  try {
    await collector.start();
    const store = new MissionStore({
      dir: storeDir,
      safeStorageOverride: null,
    });
    const mockFetch = async (_, opts) => {
      capturedBodies.push(JSON.parse(opts.body));
      return {
        ok: true,
        headers: { get: () => "application/json" },
        async json() {
          return {
            choices: [
              {
                message: {
                  role: "assistant",
                  content: "Swarm plan executed cleanly.",
                },
              },
            ],
          };
        },
      };
    };

    h1 = new AgentHarness({
      workspaceRoot: tmpDir,
      collector,
      store,
      fetchImpl: mockFetch,
    });
    h1.configure({ apiKey: "sk-or-test", swarmMode: true });
    h1.on("serverLog", (l) => serverLogs.push(l));

    // 1. Swarm Mode directive injected + chat persisted
    const res = await h1.sendPrompt("Build fullstack Rust + Web dashboard");
    assert.equal(res.ok, true);
    const userMsg = capturedBodies[0].messages.find((m) => m.role === "user");
    assert.match(userMsg.content, /SWARM MODE ENABLED/);

    // 2. Reopen in a fresh harness instance -> chat history restored!
    const h2 = new AgentHarness({
      workspaceRoot: tmpDir,
      collector,
      store,
      fetchImpl: mockFetch,
    });
    const restored = h2.getConfig().chatHistory;
    assert.equal(restored.length, 2);
    assert.equal(restored[0].role, "user");
    assert.equal(restored[1].text, "Swarm plan executed cleanly.");

    // 3. Managed start_server streams stdout & stopDevServer terminates cleanly
    fs.writeFileSync(
      path.join(tmpDir, "srv.js"),
      "console.log('READY_ON_PORT'); setTimeout(() => process.exit(0), 10000);\n",
    );
    const srvRes = await h1.executeTool("start_server", {
      command: "node srv.js",
      ready_url: "http://127.0.0.1:19876",
    });
    assert.equal(srvRes.ok, true);
    // Allow PowerShell cold-start on Windows CI runners up to 10s to flush stdout
    for (let i = 0; i < 100; i++) {
      if (serverLogs.some((l) => l.text.includes("READY_ON_PORT"))) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.ok(
      serverLogs.some((l) => l.text.includes("READY_ON_PORT")),
      `Expected READY_ON_PORT in logs, got: ${JSON.stringify(serverLogs)}`,
    );

    h1.stopDevServer();
    assert.equal(h1.getConfig().serverRunning, false);
    assert.ok(
      serverLogs.some((l) => l.text.includes("process tree terminated")),
    );
  } finally {
    h1?.stopDevServer?.();
    await collector.stop();
    try {
      fs.rmSync(tmpDir, {
        recursive: true,
        force: true,
        maxRetries: 5,
        retryDelay: 80,
      });
    } catch {}
    try {
      fs.rmSync(storeDir, {
        recursive: true,
        force: true,
        maxRetries: 5,
        retryDelay: 80,
      });
    } catch {}
  }
});
