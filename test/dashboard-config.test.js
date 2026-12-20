const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { MissionStore } = require("../app/mission-control/store");
const { AgentHarness } = require("../app/mission-control/harness");

test("Zero-JSON runtime knobs persist, clamp, and power OpenRouter request body", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "arkhim-dash-"));
  const store = new MissionStore({
    dir: path.join(tmpDir, "store"),
    safeStorageOverride: null,
  });

  let capturedBody = null;
  const mockFetch = async (url, opts) => {
    if (String(url).endsWith("/models")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ data: [{ id: "m1" }, { id: "m2" }] }),
      };
    }
    capturedBody = JSON.parse(opts.body);
    return {
      ok: true,
      status: 200,
      headers: { get: () => "application/json" },
      json: async () => ({
        choices: [{ message: { role: "assistant", content: "Done." } }],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      }),
    };
  };

  const harness = new AgentHarness({
    workspaceRoot: tmpDir,
    store,
    fetchImpl: mockFetch,
  });

  const cfg = harness.configure({
    apiKey: "sk-or-v1-abcdef12345658e1",
    backend: "openrouter",
    model: "deepseek/deepseek-v4.1-flash-1214",
    maxTurns: 22,
    reasoningEffort: "high",
    temperature: 0.3,
    maxTokens: 24000,
    memoryEnabled: true,
    concurrencyLimit: 5,
  });

  assert.equal(cfg.maxTurns, 22);
  assert.equal(cfg.reasoningEffort, "high");
  assert.equal(cfg.temperature, 0.3);
  assert.equal(cfg.maxTokens, 24000);
  assert.equal(cfg.memoryEnabled, true);
  assert.equal(cfg.concurrencyLimit, 5);
  assert.equal(cfg.apiKeyPreview, "Saved: sk-or-...58e1");

  // Verify testConnection works
  const ping = await harness.testConnection();
  assert.equal(ping.ok, true);
  assert.equal(ping.modelCount, 2);

  // Verify sendPrompt forwards reasoning effort, temperature, max_tokens and records agentRun
  await harness.sendPrompt("Say hello");
  assert.equal(capturedBody.temperature, 0.3);
  assert.equal(capturedBody.max_tokens, 24000);
  assert.deepEqual(capturedBody.reasoning, { effort: "high" });

  const dash = harness.getDashboardState();
  assert.equal(dash.tools.length, 17);
  assert.equal(dash.policyGatedCount, 3);
  assert.equal(dash.agentRuns.length, 1);
  assert.equal(dash.agentRuns[0].status, "Succeeded");
  assert.ok(dash.memory.totalRecords >= 1);

  // Verify removeApiKey clears stored key cleanly
  const afterRm = harness.removeApiKey();
  assert.equal(afterRm.hasApiKey, false);
  assert.equal(afterRm.apiKeyPreview, "");

  try {
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5 });
  } catch {}
});

test("Runtime auto-retries HTTP 400 when a model rejects reasoning param and detects project stack", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "arkhim-fallback-"));
  fs.writeFileSync(
    path.join(tmpDir, "Cargo.toml"),
    '[package]\nname = "demo"\n',
  );

  let attempts = 0;
  let secondBody = null;
  const mockFetch = async (_url, opts) => {
    attempts++;
    const body = JSON.parse(opts.body);
    if (attempts === 1) {
      assert.deepEqual(body.reasoning, { effort: "high" });
      return {
        ok: false,
        status: 400,
        text: async () =>
          '{"error":"reasoning parameter is unsupported for this model"}',
      };
    }
    secondBody = body;
    return {
      ok: true,
      status: 200,
      headers: { get: () => "application/json" },
      json: async () => ({
        choices: [
          { message: { role: "assistant", content: "Recovered cleanly!" } },
        ],
        usage: { prompt_tokens: 12, completion_tokens: 6, total_tokens: 18 },
      }),
    };
  };

  const harness = new AgentHarness({
    workspaceRoot: tmpDir,
    fetchImpl: mockFetch,
  });
  harness.configure({
    apiKey: "sk-or-v1-test1234567890",
    backend: "openrouter",
    reasoningEffort: "high",
  });

  const res = await harness.sendPrompt("Test fallback");
  assert.equal(res.ok, true);
  assert.equal(attempts, 2);
  assert.equal(secondBody.reasoning, undefined);

  const dash = harness.getDashboardState();
  assert.equal(dash.projectStack.defaultManager, "cargo");
  assert.equal(dash.projectStack.hasCargoToml, true);
  assert.equal(dash.agentRuns[0].tokens, 18);

  try {
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5 });
  } catch {}
});

test("Every static DOM ID referenced by renderer scripts exists in index.html", () => {
  const html = fs.readFileSync(
    path.join(__dirname, "..", "app", "mission-control", "index.html"),
    "utf8",
  );
  const rendererFiles = [
    "mission.js",
    "inspector-view.js",
    "dashboard-views.js",
  ];
  const js = rendererFiles
    .map((f) =>
      fs.readFileSync(
        path.join(__dirname, "..", "app", "mission-control", f),
        "utf8",
      ),
    )
    .join("\n");
  const dynamic = new Set([
    "sc-summary",
    "subcore-chat-input",
    "btn-scope-subcore",
    "btn-subcore-send",
    "btn-ai-explain",
    "tab-code",
    "tab-edit",
    "tab-diff",
    "pane-code",
    "pane-edit",
    "pane-diff",
    "code-editor-area",
    "btn-save-code",
    "gate-block",
    "gate-allow",
    "btn-mem-reuse",
  ]);
  const ids = [...js.matchAll(/getElementById\(["']([^"']+)["']\)/g)].map(
    (m) => m[1],
  );
  const missing = [...new Set(ids)].filter(
    (id) => !dynamic.has(id) && !html.includes(`id="${id}"`),
  );
  assert.deepEqual(missing, []);
});
