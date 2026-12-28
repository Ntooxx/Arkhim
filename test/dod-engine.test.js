const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");

const { AgentHarness } = require("../app/mission-control/harness");
const {
  discoverProjectChecks,
  runDefinitionOfDone,
} = require("../app/mission-control/dod");

function makeTmpDir(prefix = "arkhim-dod-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeMockStore(overrides = {}) {
  const prefs = {
    backend: "openrouter",
    model: "google/gemini-2.5-flash",
    dockerSandbox: false,
    autoVerify: true,
    dodEnabled: true,
    maxRunSpendUsd: 0.5,
    ...overrides,
  };
  return {
    getApiKey: () => "sk-or-v1-mock-dod-key-1234567890",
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

test("Executable DoD Gate blocks premature finish on failing unit tests and drives auto-repair to green", async () => {
  const ws = makeTmpDir();
  fs.writeFileSync(
    path.join(ws, "package.json"),
    JSON.stringify(
      {
        name: "dod-demo",
        scripts: { test: "node --test" },
      },
      null,
      2,
    ),
    "utf8",
  );
  fs.writeFileSync(
    path.join(ws, "math.test.js"),
    `const test = require("node:test");
const assert = require("node:assert/strict");
const { add } = require("./math");
test("add sums two numbers", () => {
  assert.equal(add(2, 3), 5);
});
`,
    "utf8",
  );

  let turn = 0;
  let sawDodBlockedPrompt = false;
  const mockFetch = async (_url, init) => {
    const reqBody = JSON.parse(init.body);
    if (
      reqBody.messages.some(
        (m) =>
          m.role === "user" &&
          JSON.stringify(m.content || "").includes(
            "DEFINITION OF DONE GATE BLOCKED",
          ),
      )
    ) {
      sawDodBlockedPrompt = true;
    }
    turn++;

    if (turn === 1) {
      // Write syntactically valid but semantically buggy math.js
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
                        path: "math.js",
                        content:
                          "function add(a, b) { return a - b; }\nmodule.exports = { add };\n",
                      }),
                    },
                  },
                ],
              },
            },
          ],
          usage: { prompt_tokens: 80, completion_tokens: 30, cost: 0.001 },
        })}\n\n`,
      ]);
    }

    if (turn === 2) {
      // Model prematurely declares done even though npm test fails!
      return sseResponse([
        `data: ${JSON.stringify({
          choices: [{ delta: { content: "All done!" } }],
          usage: { prompt_tokens: 90, completion_tokens: 10, cost: 0.0005 },
        })}\n\n`,
      ]);
    }

    if (turn === 3) {
      // Model repairs math.js after DoD Gate blocks finish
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
                        path: "math.js",
                        content:
                          "function add(a, b) { return a + b; }\nmodule.exports = { add };\n",
                      }),
                    },
                  },
                ],
              },
            },
          ],
          usage: { prompt_tokens: 100, completion_tokens: 30, cost: 0.001 },
        })}\n\n`,
      ]);
    }

    // Turn 4: finish cleanly now that tests pass
    return sseResponse([
      `data: ${JSON.stringify({
        choices: [{ delta: { content: "Fixed add() and all tests pass." } }],
        usage: { prompt_tokens: 100, completion_tokens: 12, cost: 0.0005 },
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
  harness.on("dod", (r) => dodReports.push(r));

  await harness.sendPrompt("Implement add(a, b) in math.js");

  assert.equal(
    dodReports.length,
    2,
    `DoD should run twice (turns=${turn}), got: ${JSON.stringify(dodReports)}`,
  );
  assert.equal(
    sawDodBlockedPrompt,
    true,
    "DoD Gate must inject failure prompt",
  );
  assert.equal(
    dodReports[0].ok,
    false,
    "First DoD check must fail on npm test",
  );
  assert.equal(
    dodReports[1].ok,
    true,
    "Second DoD check must pass after repair",
  );
  assert.equal(harness.lastDodReport.ok, true);
  assert.ok(
    fs.readFileSync(path.join(ws, "math.js"), "utf8").includes("return a + b"),
    "math.js repaired",
  );

  fs.rmSync(ws, { recursive: true, force: true });
});

test("DoD contract (.arkhim/dod.json) runs Tier 3 preview smoke + DOM assertions and detects project checks", async () => {
  const ws = makeTmpDir();
  fs.writeFileSync(
    path.join(ws, "package.json"),
    JSON.stringify({
      name: "app",
      scripts: {
        typecheck: "echo ok",
        lint: "echo ok",
        test: "echo ok",
      },
    }),
    "utf8",
  );

  const discovered = discoverProjectChecks(ws);
  assert.deepEqual(
    discovered.map((c) => c.id),
    ["npm:typecheck", "npm:lint", "npm:test"],
  );

  // Spin up tiny local HTTP server for Tier 3 preview smoke check
  let htmlBody = "<html><body><h1>ARKHIM LIVE</h1></body></html>";
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/html" });
    res.end(htmlBody);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();

  try {
    fs.mkdirSync(path.join(ws, ".arkhim"), { recursive: true });
    fs.writeFileSync(
      path.join(ws, ".arkhim", "dod.json"),
      JSON.stringify({
        checks: [],
        preview: {
          url: `http://127.0.0.1:${port}/`,
          assertText: ["ARKHIM LIVE"],
          forbidText: ["ReferenceError"],
        },
      }),
      "utf8",
    );

    const passReport = await runDefinitionOfDone({ workspaceRoot: ws });
    assert.equal(passReport.ok, true);
    assert.equal(passReport.matrix[0].id, "tier3:preview-smoke");

    // Inject a runtime error banner into preview HTML -> Tier 3 must fail
    htmlBody = "<html><body><h1>ReferenceError: boom</h1></body></html>";
    const failReport = await runDefinitionOfDone({ workspaceRoot: ws });
    assert.equal(failReport.ok, false);
    assert.match(failReport.matrix[0].detail, /DOM\/content assertion failed/);
  } finally {
    await new Promise((r) => server.close(r));
    fs.rmSync(ws, { recursive: true, force: true });
  }
});
