const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { AgentHarness } = require("../app/mission-control/harness");
const {
  parseHeadlessArgs,
  runHeadlessTask,
} = require("../app/mission-control/headless");

function makeTmpDir(prefix = "arkhim-p34-") {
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
    getApiKey: () => "sk-or-v1-mock-p34-key-1234567890",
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

test("Replay timeline tracks green checkpoints and killSwitch rolls back broken runs to last green state", async () => {
  const ws = makeTmpDir();
  fs.writeFileSync(path.join(ws, "app.js"), "const v = 0;\n", "utf8");

  let callCount = 0;
  const mockFetch = async () => {
    callCount++;
    // Run 1: write valid green v1, then finish
    if (callCount === 1) {
      return sseResponse([
        `data: ${JSON.stringify({
          choices: [
            {
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    id: "r1_1",
                    function: {
                      name: "write_file",
                      arguments: JSON.stringify({
                        path: "app.js",
                        content:
                          "const v = 'GREEN_V1';\nmodule.exports = { v };\n",
                      }),
                    },
                  },
                ],
              },
            },
          ],
          usage: { prompt_tokens: 50, completion_tokens: 20, cost: 0.001 },
        })}\n\n`,
      ]);
    }
    if (callCount === 2) {
      return sseResponse([
        `data: ${JSON.stringify({
          choices: [{ delta: { content: "Green v1 saved." } }],
          usage: { prompt_tokens: 50, completion_tokens: 8, cost: 0.0005 },
        })}\n\n`,
      ]);
    }
    // Run 2: break app.js and create stray bad.js, then refuse to fix
    if (callCount === 3) {
      return sseResponse([
        `data: ${JSON.stringify({
          choices: [
            {
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    id: "r2_1",
                    function: {
                      name: "write_file",
                      arguments: JSON.stringify({
                        path: "app.js",
                        content: "function broken( {\n",
                      }),
                    },
                  },
                  {
                    index: 1,
                    id: "r2_2",
                    function: {
                      name: "write_file",
                      arguments: JSON.stringify({
                        path: "bad.js",
                        content: "const stray = true;\n",
                      }),
                    },
                  },
                ],
              },
            },
          ],
          usage: { prompt_tokens: 60, completion_tokens: 25, cost: 0.001 },
        })}\n\n`,
      ]);
    }
    // Keep finishing without repairing so Run 2 ends unverified/red
    return sseResponse([
      `data: ${JSON.stringify({
        choices: [{ delta: { content: "Cannot fix." } }],
        usage: { prompt_tokens: 60, completion_tokens: 5, cost: 0.0005 },
      })}\n\n`,
    ]);
  };

  const harness = new AgentHarness({
    workspaceRoot: ws,
    store: makeMockStore(),
    fetchImpl: mockFetch,
    skipDockerAutoDetect: true,
  });

  // Run 1 -> Green Checkpoint
  await harness.sendPrompt("Write green v1");
  assert.equal(harness.checkpoints.length, 1);
  assert.equal(harness.checkpoints[0].verifiedGreen, true);

  // Run 2 -> Broken / Unverified Checkpoint
  await harness.sendPrompt("Break everything");
  assert.equal(harness.checkpoints.length, 2);
  assert.equal(harness.checkpoints[1].verifiedGreen, false);
  assert.equal(fs.existsSync(path.join(ws, "bad.js")), true);

  // 1-click Kill-Switch + Rollback to Last Verified Green Checkpoint
  const ks = harness.killSwitch({ rollbackToGreen: true });
  assert.equal(ks.ok, true);
  assert.equal(ks.rollback.ok, true);
  assert.equal(ks.rollback.undoneCount, 1);
  assert.ok(
    fs.readFileSync(path.join(ws, "app.js"), "utf8").includes("GREEN_V1"),
    "app.js must be restored to exact green v1 content",
  );
  assert.equal(
    fs.existsSync(path.join(ws, "bad.js")),
    false,
    "Stray bad.js from failed run must be deleted",
  );

  const timeline = harness.getTimeline();
  assert.ok(timeline.some((e) => e.kind === "checkpoint" && e.ok));
  assert.ok(timeline.some((e) => e.kind === "kill_switch"));
  assert.ok(timeline.some((e) => e.kind === "rollback"));

  fs.rmSync(ws, { recursive: true, force: true });
});

test("Headless autonomous runner enforces capability manifest and emits evidence bundle + replay.jsonl", async () => {
  const parsed = parseHeadlessArgs([
    "--task",
    "Fix bug",
    "--sandbox",
    "docker",
    "--verify",
    "full",
    "--allow-path",
    "src/",
    "--max-cost",
    "0.25",
    "--no-shell",
    "--worktree",
  ]);
  assert.equal(parsed.task, "Fix bug");
  assert.equal(parsed.sandbox, "docker");
  assert.equal(parsed.verify, "full");
  assert.deepEqual(parsed.allowedWritePaths, ["src/"]);
  assert.equal(parsed.maxCostUsd, 0.25);
  assert.equal(parsed.allowShell, false);
  assert.equal(parsed.worktree, true);

  const ws = makeTmpDir();
  fs.mkdirSync(path.join(ws, "src"), { recursive: true });

  let turn = 0;
  const toolResponsesSeen = [];
  const mockFetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    for (const m of body.messages.filter((x) => x.role === "tool")) {
      toolResponsesSeen.push(m.content);
    }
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
                    id: "h_1",
                    function: {
                      name: "write_file",
                      arguments: JSON.stringify({
                        path: "outside.txt",
                        content: "nope",
                      }),
                    },
                  },
                  {
                    index: 1,
                    id: "h_2",
                    function: {
                      name: "run_command",
                      arguments: JSON.stringify({ command: "echo hi" }),
                    },
                  },
                  {
                    index: 2,
                    id: "h_3",
                    function: {
                      name: "write_file",
                      arguments: JSON.stringify({
                        path: "src/hello.js",
                        content:
                          "function greet() { return 'hi'; }\nmodule.exports = { greet };\n",
                      }),
                    },
                  },
                ],
              },
            },
          ],
          usage: { prompt_tokens: 70, completion_tokens: 30, cost: 0.001 },
        })}\n\n`,
      ]);
    }
    return sseResponse([
      `data: ${JSON.stringify({
        choices: [{ delta: { content: "Created src/hello.js cleanly." } }],
        usage: { prompt_tokens: 70, completion_tokens: 10, cost: 0.0005 },
      })}\n\n`,
    ]);
  };

  const result = await runHeadlessTask({
    task: "Create src/hello.js",
    workspaceRoot: ws,
    store: makeMockStore(),
    fetchImpl: mockFetch,
    capabilities: {
      sandbox: "host",
      verify: "full",
      allowedWritePaths: ["src/"],
      allowShell: false,
      maxCostUsd: 0.2,
    },
  });

  assert.equal(result.ok, true);
  assert.ok(
    toolResponsesSeen.some((r) => r.includes("CAPABILITY_PATH_DENIED")),
    "Write outside allowedWritePaths must be denied",
  );
  assert.ok(
    toolResponsesSeen.some((r) => r.includes("CAPABILITY_SHELL_DISABLED")),
    "Shell command must be denied when allowShell is false",
  );
  assert.equal(fs.existsSync(path.join(ws, "outside.txt")), false);
  assert.equal(fs.existsSync(path.join(ws, "src", "hello.js")), true);
  assert.equal(fs.existsSync(result.evidenceFile), true);
  assert.equal(fs.existsSync(result.replayFile), true);

  const evidence = JSON.parse(fs.readFileSync(result.evidenceFile, "utf8"));
  assert.equal(evidence.ok, true);
  assert.equal(evidence.dodReport.ok, true);
  assert.equal(evidence.auditChain.intact, true);
  assert.equal(evidence.greenCheckpoints, 1);

  fs.rmSync(ws, { recursive: true, force: true });
});
