const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { analyzeWorkspace } = require("../app/mission-control/analyzer");
const { AgentHarness } = require("../app/mission-control/harness");
const { MissionCollector } = require("../app/mission-control/collector");

test("analyzeWorkspace discovers sub-cores, resolves real dependency edges, extracts routes/exports, and blocks secrets", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "arkhim-arch-"));
  try {
    fs.mkdirSync(path.join(tmpDir, "src/auth"), { recursive: true });
    fs.mkdirSync(path.join(tmpDir, "src/billing"), { recursive: true });
    fs.mkdirSync(path.join(tmpDir, "src/ui"), { recursive: true });
    fs.mkdirSync(path.join(tmpDir, "test"), { recursive: true });

    fs.writeFileSync(path.join(tmpDir, ".env"), "STRIPE_KEY=sk_live_secret\n");
    fs.writeFileSync(
      path.join(tmpDir, "src/auth/tokens.js"),
      `// Issues and verifies cryptographic session tokens.\nfunction verifyToken(t) { return Boolean(t); }\nmodule.exports = { verifyToken };\n`,
    );
    fs.writeFileSync(
      path.join(tmpDir, "src/billing/checkout.js"),
      `// Handles Stripe checkout sessions.\nconst { verifyToken } = require("../auth/tokens");\napp.post("/checkout", () => verifyToken("x"));\nexport async function createCheckout() {}\n`,
    );
    fs.writeFileSync(
      path.join(tmpDir, "src/ui/PayButton.tsx"),
      `import { createCheckout } from "../billing/checkout";\nexport function PayButton() { return createCheckout; }\n`,
    );
    fs.writeFileSync(
      path.join(tmpDir, "test/billing.test.js"),
      `const { verifyToken } = require("../src/auth/tokens");\n`,
    );

    const arch = analyzeWorkspace(tmpDir);
    assert.equal(arch.totalFiles, 4, "Secret .env must be excluded");
    assert.ok(arch.analyzeMs < 500, "0-token static analysis must be fast");

    const backendSubs = arch.cores.backend.subCores;
    const authSub = backendSubs.find((s) => s.name === "Auth");
    const billingSub = backendSubs.find((s) => s.name === "Billing");
    assert.ok(authSub, "Should discover Auth sub-core");
    assert.ok(billingSub, "Should discover Billing sub-core");
    assert.match(authSub.summary, /cryptographic session tokens/i);
    assert.ok(authSub.exports.includes("verifyToken"));
    assert.ok(billingSub.routes.includes("/checkout"));
    assert.ok(billingSub.exports.includes("createCheckout"));

    // Verify real cross-sub-core dependency edge: Billing -> Auth
    const billingToAuth = billingSub.outgoing.find((d) => d.id === authSub.id);
    assert.ok(billingToAuth, "Billing sub-core must depend on Auth sub-core");
    assert.equal(billingToAuth.weight, 1);

    // Verify Frontend UI sub-core depends on Backend Billing
    const uiSub = arch.cores.frontend.subCores.find((s) => s.name === "Ui");
    assert.ok(uiSub);
    assert.ok(uiSub.outgoing.some((d) => d.id === billingSub.id));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("analyzeWorkspace proves real Fractal Core discovery on this actual skyarkhim repository", () => {
  const repoRoot = path.resolve(__dirname, "..");
  const arch = analyzeWorkspace(repoRoot);

  assert.ok(
    arch.totalFiles >= 20,
    `Expected >= 20 files, got ${arch.totalFiles}`,
  );
  assert.ok(arch.cores.backend.subCores.length >= 3);
  assert.ok(arch.cores.frontend.subCores.length >= 1);
  assert.ok(arch.cores.mcp.subCores.length >= 1);
  assert.ok(arch.cores.tests.subCores.length >= 2);
  assert.ok(arch.edges.length >= 5, "Must resolve real cross-sub-core edges");
  assert.ok(arch.analyzeMs < 1500, `Analysis took ${arch.analyzeMs}ms`);

  // Verify no sensitive files appear anywhere in the architecture graph
  for (const core of Object.values(arch.cores)) {
    for (const sc of core.subCores) {
      for (const f of sc.files) {
        assert.equal(/\.env/i.test(f.file), false);
      }
    }
  }
});

test("AgentHarness Scoped Sub-Core Chat injects exact module context and caches AI Explain by contentHash", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "arkhim-scope-"));
  const collector = new MissionCollector({ workspaceRoot: tmpDir, port: 0 });
  const capturedBodies = [];

  try {
    await collector.start();
    const mockFetch = async (_, opts) => {
      capturedBodies.push(JSON.parse(opts.body));
      return {
        ok: true,
        headers: { get: () => "application/json" },
        async json() {
          return {
            usage: {
              prompt_tokens: 40,
              completion_tokens: 15,
              total_tokens: 55,
            },
            choices: [
              {
                message: {
                  role: "assistant",
                  content: "Handles OpenRouter streaming and model routing.",
                },
              },
            ],
          };
        },
      };
    };

    const harness = new AgentHarness({
      workspaceRoot: tmpDir,
      collector,
      fetchImpl: mockFetch,
    });
    harness.configure({ apiKey: "sk-or-test" });

    // 1. Scoped Sub-Core Chat injects exact files/exports/dependencies
    const res = await harness.sendPrompt("Add retry logic with backoff", {
      kind: "subcore",
      core: "backend",
      subCoreName: "LLM Providers & Gateways",
      summary: "Connects to OpenRouter and Gemini APIs",
      files: ["app/openrouter.js", "app/providers.js"],
      exports: ["OpenRouter", "catalog"],
      routes: [],
      outgoing: ["Core Runtime"],
    });
    assert.equal(res.ok, true);
    const sentUserMsg = capturedBodies[0].messages.find(
      (m) => m.role === "user",
    );
    assert.match(sentUserMsg.content, /SCOPED ARCHITECTURE SUB-CORE/);
    assert.match(sentUserMsg.content, /app\/openrouter\.js/);
    assert.match(sentUserMsg.content, /OpenRouter, catalog/);

    // 2. Cached AI Explain calls OpenRouter only ONCE per contentHash
    const subCore = {
      id: "backend:llm-providers",
      core: "backend",
      name: "LLM Providers",
      contentHash: "abc123def456",
      files: [{ file: "app/openrouter.js" }],
      exports: ["OpenRouter"],
      routes: [],
      outgoing: [],
    };
    const e1 = await harness.explainSubCore(subCore);
    assert.equal(e1.ok, true);
    assert.equal(e1.cached, false);
    assert.equal(capturedBodies.length, 2);

    const e2 = await harness.explainSubCore(subCore);
    assert.equal(e2.ok, true);
    assert.equal(e2.cached, true);
    assert.equal(e2.summary, e1.summary);
    assert.equal(
      capturedBodies.length,
      2,
      "Second explain must hit cache (0 tokens)",
    );
  } finally {
    await collector.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
