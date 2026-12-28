const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  classifyZone,
  normalizeEvent,
} = require("../app/mission-control/classifier");
const { MissionCollector } = require("../app/mission-control/collector");
const { AgentHarness } = require("../app/mission-control/harness");
const { MissionStore } = require("../app/mission-control/store");
const { createProxyInterceptor } = require("../app/mission-control/mcp-proxy");

test("classifyZone routes files and tools into semantic architectural islands", () => {
  assert.equal(classifyZone({ file: "app/hud-renderer.js" }), "frontend");
  assert.equal(classifyZone({ file: "src/components/Button.tsx" }), "frontend");
  assert.equal(classifyZone({ file: "app/agent/service.js" }), "backend");
  assert.equal(classifyZone({ file: "test/hud-events.test.js" }), "tests");
  assert.equal(classifyZone({ file: "package.json" }), "config");
  assert.equal(classifyZone({ file: "docs/ROADMAP.md" }), "config");
  assert.equal(
    classifyZone({ tool: "mcp:opensky_observe", type: "tool_call" }),
    "mcp",
  );
  assert.equal(classifyZone({ file: "app/agent/policy.js" }), "mcp");
});

test("MissionStore persists API keys encrypted via safeStorage and reloads cleanly", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "arkhim-store-"));
  const mockSafeStorage = {
    encryptString: (str) => Buffer.from(`ENC:${str}`, "utf8"),
    decryptString: (buf) => buf.toString("utf8").replace(/^ENC:/, ""),
  };
  try {
    const store1 = new MissionStore({
      dir: tmpDir,
      safeStorageOverride: mockSafeStorage,
    });
    const saved = store1.setApiKey("sk-or-v1-super-secret-key");
    assert.equal(saved.encrypted, true);
    store1.setPreferences({
      backend: "openrouter",
      model: "anthropic/claude-sonnet-4",
    });
    store1.addRecentProject(tmpDir);

    // Ensure plaintext key is NOT stored on disk
    const rawDisk = fs.readFileSync(path.join(tmpDir, "config.json"), "utf8");
    assert.equal(rawDisk.includes("sk-or-v1-super-secret-key"), false);

    // Reload in a brand new instance (simulating app restart)
    const store2 = new MissionStore({
      dir: tmpDir,
      safeStorageOverride: mockSafeStorage,
    });
    assert.equal(store2.getApiKey(), "sk-or-v1-super-secret-key");
    assert.equal(store2.getPreferences().model, "anthropic/claude-sonnet-4");
    assert.equal(store2.getPreferences().recentProjects.length, 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("MissionCollector enforces Bearer token auth, blocks CORS & dotfiles, and watches workspace", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "arkhim-mc-"));
  fs.writeFileSync(path.join(tmpDir, ".env"), "SECRET=12345\n");
  fs.writeFileSync(path.join(tmpDir, "index.html"), "<h1>Safe</h1>");

  const collector = new MissionCollector({ workspaceRoot: tmpDir, port: 0 });
  const received = [];
  collector.on("event", (ev) => received.push(ev));

  try {
    const info = await collector.start();
    assert.ok(info.port > 0);
    assert.ok(info.token && info.token.length >= 32);

    // 1. Health check has NO wildcard CORS
    const healthRes = await fetch(`${info.url}/health`);
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get("access-control-allow-origin"), null);

    // 2. Unauthenticated POST /event and GET /diff MUST return 401
    const unauthPost = await fetch(`${info.url}/event`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "tool_call" }),
    });
    assert.equal(unauthPost.status, 401);

    const unauthDiff = await fetch(`${info.url}/diff?file=index.html`);
    assert.equal(unauthDiff.status, 401);

    // 3. Unauthenticated /preview/ MUST be blocked (401), and sensitive dotfiles (.env) MUST be blocked (403) even when authenticated
    const unauthPreview = await fetch(`${info.url}/preview/index.html`);
    assert.equal(unauthPreview.status, 401);
    const envPreview = await fetch(
      `${info.url}/preview/.env?token=${encodeURIComponent(info.token)}`,
    );
    assert.equal(envPreview.status, 403);
    const envDiff = await fetch(`${info.url}/diff?file=.env`, {
      headers: { Authorization: `Bearer ${info.token}` },
    });
    assert.equal(envDiff.status, 403);

    // 4. Authenticated POST /event succeeds
    const postRes = await fetch(`${info.url}/event`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${info.token}`,
      },
      body: JSON.stringify({
        type: "tool_call",
        agent: "Claude Code",
        tool: "mcp:opensky_act",
        latencyMs: 4.2,
      }),
    });
    assert.equal(postRes.status, 200);
    assert.equal(received[0].zone, "mcp");

    // 5. Real workspace file watcher
    const waitForFs = new Promise((resolve) => {
      const onEv = (ev) => {
        if (ev.file === "demo.css") {
          collector.off("event", onEv);
          resolve(ev);
        }
      };
      collector.on("event", onEv);
    });
    fs.writeFileSync(path.join(tmpDir, "demo.css"), "body { color: cyan; }\n");
    const fsEv = await Promise.race([
      waitForFs,
      new Promise((_, rej) =>
        setTimeout(() => rej(new Error("FS watch timeout")), 3000),
      ),
    ]);
    assert.equal(fsEv.zone, "frontend");

    const norm = normalizeEvent(
      { file: path.join(tmpDir, "api/server.js") },
      tmpDir,
    );
    assert.equal(norm.file, "api/server.js");
    assert.equal(norm.zone, "backend");
  } finally {
    await collector.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("AgentHarness supports SSE streaming, 11 tools, Pick auto-resolution, Policy Gate, and Undo", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "arkhim-harness-"));
  const collector = new MissionCollector({ workspaceRoot: tmpDir, port: 0 });
  const events = [];
  const previews = [];
  const streamed = [];
  collector.on("event", (ev) => events.push(ev));

  try {
    await collector.start();
    let callCount = 0;
    const mockFetch = async () => {
      callCount++;
      if (callCount === 1) {
        return {
          ok: true,
          headers: { get: () => "application/json" },
          async json() {
            return {
              usage: {
                prompt_tokens: 120,
                completion_tokens: 80,
                total_tokens: 200,
                cost: 0.001,
              },
              choices: [
                {
                  message: {
                    role: "assistant",
                    content: null,
                    tool_calls: [
                      {
                        id: "tc_1",
                        type: "function",
                        function: {
                          name: "write_file",
                          arguments: JSON.stringify({
                            path: "src/app.html",
                            content:
                              '<button id="start-btn">START</button>\n<button id="other">GO</button>',
                          }),
                        },
                      },
                      {
                        id: "tc_2",
                        type: "function",
                        function: {
                          name: "set_preview",
                          arguments: JSON.stringify({
                            html_file: "src/app.html",
                          }),
                        },
                      },
                    ],
                  },
                },
              ],
            };
          },
        };
      }
      // Second turn: real SSE text stream!
      const encoder = new TextEncoder();
      const chunks = [
        'data: {"choices":[{"delta":{"content":"Neon "}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"app is live!"}}],"usage":{"prompt_tokens":50,"completion_tokens":10,"total_tokens":60}}\n\n',
        "data: [DONE]\n\n",
      ];
      let idx = 0;
      return {
        ok: true,
        headers: { get: () => "text/event-stream" },
        body: {
          getReader() {
            return {
              async read() {
                if (idx >= chunks.length) return { done: true };
                return { done: false, value: encoder.encode(chunks[idx++]) };
              },
            };
          },
        },
      };
    };

    const harness = new AgentHarness({
      workspaceRoot: tmpDir,
      collector,
      fetchImpl: mockFetch,
    });
    harness.configure({
      apiKey: "sk-or-test",
      model: "google/gemini-2.5-flash",
    });
    harness.on("preview", (p) => previews.push(p.url));
    harness.on("chat", (m) => {
      if (m.role === "assistant") streamed.push(m.text);
    });

    const res = await harness.sendPrompt("Build a neon app");
    assert.equal(res.ok, true);
    assert.equal(res.text, "Neon app is live!");
    assert.ok(streamed.includes("Neon "));
    assert.ok(streamed.includes("Neon app is live!"));
    assert.equal(harness.getConfig().usage.totalTokens, 260);
    assert.equal(
      harness.getConfig().usage.byModel["google/gemini-2.5-flash"].totalTokens,
      260,
    );
    // Switching models isolates the active model ticker without losing session breakdown
    harness.configure({ model: "deepseek/deepseek-v4.1-flash-1214" });
    assert.equal(harness.getConfig().usage.active.totalTokens, 0);
    assert.equal(harness.getConfig().usage.active.costUsd, 0);
    assert.equal(harness.getConfig().usage.totalTokens, 260);
    harness.configure({ model: "google/gemini-2.5-flash" });
    assert.equal(previews.length, 1);

    // Pick auto-resolution finds src/app.html for a localhost pick without file!
    const enriched = harness.enrichTargetContext({
      id: "start-btn",
      selector: "button#start-btn",
      text: "START",
    });
    assert.equal(enriched.file, "src/app.html");
    assert.equal(enriched.line, 1);

    // search_files & strict edit_file uniqueness check
    const searchRes = await harness.executeTool("search_files", {
      query: "start-btn",
    });
    assert.equal(searchRes.ok, true);
    assert.equal(searchRes.hits[0].file, "src/app.html");

    const ambig = await harness.executeTool("edit_file", {
      path: "src/app.html",
      target: "<button",
      replacement: "<a",
    });
    assert.equal(ambig.ok, false);
    assert.equal(ambig.error, "AMBIGUOUS_MULTIPLE_MATCHES");

    const editOk = await harness.executeTool("edit_file", {
      path: "src/app.html",
      target: '<button id="start-btn">START</button>',
      replacement: '<button id="start-btn" class="red">START</button>',
    });
    assert.equal(editOk.ok, true);

    // Destructive command & delete_file both enforce fail-closed Policy Gate
    const blockedCmd = harness.executeTool("run_command", {
      command: "git push origin main --force",
    });
    await new Promise((r) => setTimeout(r, 30));
    const blockEv = events.find((e) => e.type === "policy_block");
    assert.ok(blockEv);
    harness.resolveGate(blockEv.targetId, "blocked");
    const cmdRes = await blockedCmd;
    assert.equal(cmdRes.ok, false);
    assert.equal(cmdRes.error, "POLICY_BLOCKED_BY_OPERATOR");

    // Rewind restores previous state cleanly
    const undoRes = harness.undoLastCheckpoint();
    assert.equal(undoRes.ok, true);
    assert.equal(fs.existsSync(path.join(tmpDir, "src/app.html")), false);
  } finally {
    await collector.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Universal MCP Proxy interceptor streams JSON-RPC tools/call with Bearer token", () => {
  const posted = [];
  let authHeader = "";
  const mockFetch = async (_, opts) => {
    authHeader = opts.headers.Authorization;
    posted.push(JSON.parse(opts.body));
    return { ok: true };
  };
  const proxy = createProxyInterceptor({
    name: "Blender MCP",
    url: "http://127.0.0.1:4789/event",
    token: "secret-tok",
    fetchImpl: mockFetch,
  });

  proxy.onClientLine(
    JSON.stringify({
      jsonrpc: "2.0",
      id: 42,
      method: "tools/call",
      params: { name: "create_mesh", arguments: { shape: "icosphere" } },
    }),
  );
  proxy.onServerLine(
    JSON.stringify({
      jsonrpc: "2.0",
      id: 42,
      result: { ok: true },
    }),
  );

  assert.equal(authHeader, "Bearer secret-tok");
  assert.equal(posted.length, 2);
  assert.equal(posted[0].agent, "Blender MCP");
  assert.equal(posted[1].status, "ok");
});
