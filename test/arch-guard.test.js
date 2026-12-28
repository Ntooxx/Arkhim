const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { analyzeWorkspace } = require("../app/mission-control/analyzer");
const {
  saveArchitectureContract,
  loadArchitectureContract,
  evaluateArchitectureDrift,
  computeImpactRadius,
  computeSemanticDiff,
} = require("../app/mission-control/arch-guard");
const { AgentHarness } = require("../app/mission-control/harness");

function makeTmpDir(prefix = "arkhim-arch-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeMockStore() {
  const prefs = {
    backend: "openrouter",
    model: "google/gemini-2.5-flash",
    dockerSandbox: false,
    autoVerify: true,
    dodEnabled: true,
    maxRunSpendUsd: 0.5,
  };
  return {
    getApiKey: () => "sk-or-v1-mock-arch-key-1234567890",
    getMaskedApiKey: () => "Saved: sk-or-...7890",
    getPreferences: () => ({ ...prefs }),
    setPreferences: (patch) => Object.assign(prefs, patch),
    getRecentProjects: () => [],
    loadChat: () => [],
    saveChat: () => {},
  };
}

function sseResponse(chunks) {
  const body = chunks.join("") + "data: [DONE]\n\n";
  return {
    ok: true,
    status: 200,
    headers: { get: () => "text/event-stream" },
    body: new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(body));
        controller.close();
      },
    }),
  };
}

test("Architecture Guardrail catches forbidden cross-layer imports, circular dependencies, and computes Impact Radius + Semantic Diff", () => {
  const ws = makeTmpDir();
  fs.mkdirSync(path.join(ws, "src", "ui"), { recursive: true });
  fs.mkdirSync(path.join(ws, "src", "api"), { recursive: true });
  fs.mkdirSync(path.join(ws, "src", "db"), { recursive: true });
  fs.mkdirSync(path.join(ws, "test"), { recursive: true });

  fs.writeFileSync(
    path.join(ws, "src", "db", "client.js"),
    "function query() { return []; }\nmodule.exports = { query };\n",
    "utf8",
  );
  fs.writeFileSync(
    path.join(ws, "src", "api", "service.js"),
    'const { query } = require("../db/client");\nfunction getUsers() { return query(); }\nmodule.exports = { getUsers };\n',
    "utf8",
  );
  fs.writeFileSync(
    path.join(ws, "src", "ui", "view.js"),
    'const { getUsers } = require("../api/service");\nfunction render() { return getUsers(); }\nmodule.exports = { render };\n',
    "utf8",
  );
  fs.writeFileSync(
    path.join(ws, "test", "service.test.js"),
    'const { getUsers } = require("../src/api/service");\nconsole.log(getUsers);\n',
    "utf8",
  );

  // 1. Save architecture contract forbidding UI -> DB and cycles
  const before = analyzeWorkspace(ws);
  const saved = saveArchitectureContract(ws, {
    analysis: before,
    forbidCycles: true,
    forbidEdges: [
      {
        from: "src/ui/",
        to: "src/db/",
        reason: "UI layer must go through API service",
      },
    ],
  });
  assert.equal(saved.ok, true);
  const contract = loadArchitectureContract(ws);
  assert.equal(evaluateArchitectureDrift(before, contract).ok, true);

  // 2. Impact Radius of src/db/client.js must reach api, ui, and test
  const impact = computeImpactRadius(before, "src/db/client.js");
  assert.deepEqual(impact.directDependents, ["src/api/service.js"]);
  assert.ok(impact.transitiveDependents.includes("src/ui/view.js"));
  assert.ok(impact.affectedTests.includes("test/service.test.js"));

  // 3. Introduce forbidden UI -> DB import + circular DB -> UI import + new public symbol
  fs.writeFileSync(
    path.join(ws, "src", "ui", "view.js"),
    'const { query } = require("../db/client");\nfunction render() { return query(); }\nfunction renderModal() { return null; }\nmodule.exports = { render, renderModal };\n',
    "utf8",
  );
  fs.writeFileSync(
    path.join(ws, "src", "db", "client.js"),
    'const { render } = require("../ui/view");\nfunction query() { return render; }\nmodule.exports = { query };\n',
    "utf8",
  );

  const after = analyzeWorkspace(ws);
  const drift = evaluateArchitectureDrift(after, contract);
  assert.equal(drift.ok, false);
  assert.ok(drift.cycles.length >= 1, "Must detect circular dependency");
  assert.ok(
    drift.forbiddenEdges.some(
      (e) => e.from === "src/ui/view.js" && e.to === "src/db/client.js",
    ),
    "Must detect forbidden cross-layer import",
  );

  // 4. Semantic Diff summarizes added public symbol & new edges
  const diff = computeSemanticDiff(before, after);
  assert.ok(
    diff.addedExports.some(
      (x) => x.file === "src/ui/view.js" && x.symbol === "renderModal",
    ),
  );
  assert.ok(
    diff.summaryLines.some((l) => l.includes("renderModal")),
    "Summary lines must mention new public symbol",
  );

  fs.rmSync(ws, { recursive: true, force: true });
});

test("AgentHarness DoD blocks forbidden cross-layer import until repaired and emits Semantic Diff", async () => {
  const ws = makeTmpDir();
  fs.mkdirSync(path.join(ws, "src", "ui"), { recursive: true });
  fs.mkdirSync(path.join(ws, "src", "db"), { recursive: true });
  fs.writeFileSync(
    path.join(ws, "src", "db", "repo.js"),
    "module.exports = { findAll: () => [] };\n",
    "utf8",
  );
  saveArchitectureContract(ws, {
    forbidCycles: true,
    forbidEdges: [
      {
        from: "src/ui/",
        to: "src/db/",
        reason: "UI cannot import DB directly",
      },
    ],
  });

  let turn = 0;
  const mockFetch = async () => {
    turn++;
    if (turn === 1) {
      return sseResponse([
        `data: ${JSON.stringify({
          choices: [
            {
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    id: "tc_1",
                    function: {
                      name: "write_file",
                      arguments: JSON.stringify({
                        path: "src/ui/page.js",
                        content:
                          'const { findAll } = require("../db/repo");\nfunction renderPage() { return findAll(); }\nmodule.exports = { renderPage };\n',
                      }),
                    },
                  },
                ],
              },
            },
          ],
          usage: { prompt_tokens: 60, completion_tokens: 30, cost: 0.001 },
        })}\n\n`,
      ]);
    }
    if (turn === 2) {
      // Premature finish with architecture violation
      return sseResponse([
        `data: ${JSON.stringify({
          choices: [{ delta: { content: "Page ready." } }],
          usage: { prompt_tokens: 60, completion_tokens: 10, cost: 0.0005 },
        })}\n\n`,
      ]);
    }
    if (turn === 3) {
      // Repair by removing forbidden DB import
      return sseResponse([
        `data: ${JSON.stringify({
          choices: [
            {
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    id: "tc_2",
                    function: {
                      name: "write_file",
                      arguments: JSON.stringify({
                        path: "src/ui/page.js",
                        content:
                          "function renderPage() { return []; }\nmodule.exports = { renderPage };\n",
                      }),
                    },
                  },
                ],
              },
            },
          ],
          usage: { prompt_tokens: 70, completion_tokens: 25, cost: 0.001 },
        })}\n\n`,
      ]);
    }
    return sseResponse([
      `data: ${JSON.stringify({
        choices: [{ delta: { content: "Removed DB import from UI." } }],
        usage: { prompt_tokens: 70, completion_tokens: 10, cost: 0.0005 },
      })}\n\n`,
    ]);
  };

  const harness = new AgentHarness({
    workspaceRoot: ws,
    store: makeMockStore(),
    fetchImpl: mockFetch,
    skipDockerAutoDetect: true,
  });

  const dodReports = [];
  let emittedSemDiff = null;
  harness.on("dod", (r) => dodReports.push(r));
  harness.on("semanticDiff", (d) => {
    emittedSemDiff = d;
  });

  await harness.sendPrompt("Create src/ui/page.js");

  assert.equal(dodReports.length, 2, "DoD must block once then pass");
  assert.equal(dodReports[0].ok, false);
  assert.ok(
    dodReports[0].matrix.some((m) => m.id === "tier1:arch-guard" && !m.ok),
    "tier1:arch-guard must fail on forbidden UI -> DB import",
  );
  assert.equal(dodReports[1].ok, true);
  assert.ok(emittedSemDiff, "Semantic diff must be emitted");
  assert.ok(
    emittedSemDiff.summaryLines.some((l) => l.includes("renderPage")),
    "Semantic diff must include new exported symbol renderPage",
  );

  fs.rmSync(ws, { recursive: true, force: true });
});
