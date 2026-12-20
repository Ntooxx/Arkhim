const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  analyzeBehavior,
  createEdgeTriggeredTracer,
} = require("../app/mission-control/behavior");
const { MissionCollector } = require("../app/mission-control/collector");
const { AgentHarness } = require("../app/mission-control/harness");

test("P8 0-token analyzer extracts switch(state) machines, declarative XState/transition tables, and API pipelines", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arkhim-p8-ana-"));
  fs.writeFileSync(
    path.join(dir, "enemy.js"),
    `
    let aiState = "Idle";
    function tickEnemy(dist) {
      switch (aiState) {
        case "Idle":
          if (dist < 200) aiState = "Patrol";
          break;
        case "Patrol":
          if (dist < 60) aiState = "Attacking";
          break;
        case "Attacking":
          aiState = "Cooldown";
          break;
        case "Cooldown":
          aiState = "Idle";
          break;
      }
    }
  `,
  );
  fs.writeFileSync(
    path.join(dir, "workflow.js"),
    `
    const ORDER_FSM = {
      draft: { on: { SUBMIT: "pending" } },
      pending: { on: { APPROVE: "shipped", REJECT: "draft" } },
      shipped: { on: { DELIVER: "done" } },
    };
  `,
  );
  fs.writeFileSync(
    path.join(dir, "server.js"),
    `
    app.get("/api/health", () => {});
    app.post("/api/deploy", () => {});
  `,
  );

  const graph = analyzeBehavior(dir);
  assert.ok(graph.totalMachines >= 3);

  const enemy = graph.machines.find((m) => m.file === "enemy.js");
  assert.ok(enemy);
  assert.equal(enemy.states.length, 4);
  assert.ok(
    enemy.transitions.some(
      (t) => t.from === "Attacking" && t.to === "Cooldown",
    ),
  );

  const order = graph.machines.find((m) => m.name === "ORDER_FSM");
  assert.ok(order);
  assert.ok(
    order.transitions.some(
      (t) =>
        t.from === "pending" && t.to === "shipped" && t.trigger === "APPROVE",
    ),
  );

  const pipe = graph.machines.find((m) => m.kind === "pipeline");
  assert.ok(pipe);
  assert.ok(pipe.states.some((s) => s.id === "POST /api/deploy"));

  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  } catch {}
});

test("P8 Edge-triggered tracer drops steady-state 60fps duplicates and enforces rate cap", () => {
  const emitted = [];
  const tracer = createEdgeTriggeredTracer({
    minIntervalMs: 50,
    onEmit: (ev) => emitted.push(ev),
  });

  // First edge fires
  assert.equal(tracer.trace("Player", "Idle", "Run", "keyDown").emitted, true);
  // Steady-state duplicate dropped (simulates 60fps loop staying in "Run")
  assert.equal(
    tracer.trace("Player", "Run", "Run", "tick").reason,
    "DUPLICATE_STATE",
  );
  // Immediate burst within 50ms rate-capped
  assert.equal(
    tracer.trace("Player", "Run", "Jump", "space").reason,
    "RATE_CAPPED",
  );
  assert.equal(emitted.length, 1);
  assert.equal(tracer.stats().droppedDuplicates, 1);
  assert.equal(tracer.stats().droppedRateLimit, 1);
});

test("P8 Gate: 10 live state transitions run <2ms/transition and clicked transition edits via scoped chat", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arkhim-p8-gate-"));
  fs.writeFileSync(
    path.join(dir, "boss.js"),
    [
      'let phase = "Idle";',
      "function updateBoss() {",
      "  switch (phase) {",
      '    case "Idle":',
      '      phase = "Attacking";',
      "      break;",
      '    case "Attacking":',
      '      phase = "Idle";',
      "      break;",
      "  }",
      "}",
    ].join("\n"),
  );

  const collector = new MissionCollector({ workspaceRoot: dir, port: 0 });
  const received = [];
  collector.on("event", (ev) => {
    if (ev.type === "state_transition") received.push(ev);
  });

  // Fire 10 live state transitions and measure overhead (<2ms/transition gate)
  const states = [
    ["Idle", "Patrol", "timer"],
    ["Patrol", "Alert", "seen"],
    ["Alert", "Attacking", "range"],
    ["Attacking", "Cooldown", "combo"],
    ["Cooldown", "Idle", "recovered"],
    ["Idle", "Patrol", "timer"],
    ["Patrol", "Alert", "seen"],
    ["Alert", "Attacking", "range"],
    ["Attacking", "Staggered", "parried"],
    ["Staggered", "Idle", "recovered"],
  ];

  const t0 = performance.now();
  for (const [fromState, toState, trigger] of states) {
    collector.ingest({
      type: "state_transition",
      machine: "BossAI",
      fromState,
      toState,
      trigger,
      file: "boss.js",
      line: 8,
      force: true,
    });
  }
  const avgMs = (performance.now() - t0) / states.length;
  assert.equal(received.length, 10);
  assert.ok(
    avgMs < 2,
    `Expected <2ms average transition overhead, got ${avgMs.toFixed(3)}ms`,
  );

  // Edit one clicked transition via scoped chat
  let capturedPrompt = "";
  let turn = 0;
  const mockFetch = async (_url, opts) => {
    const body = JSON.parse(opts.body);
    turn++;
    if (turn === 1) {
      capturedPrompt =
        body.messages.find((m) => m.role === "user")?.content || "";
      return {
        ok: true,
        status: 200,
        headers: { get: () => "application/json" },
        json: async () => ({
          choices: [
            {
              message: {
                role: "assistant",
                content: "",
                tool_calls: [
                  {
                    id: "tc_tr_edit",
                    type: "function",
                    function: {
                      name: "replace_lines",
                      arguments: JSON.stringify({
                        path: "boss.js",
                        start_line: 8,
                        end_line: 8,
                        replacement:
                          '      setTimeout(() => { phase = "Idle"; window.arkhimTrace?.("BossAI", "Attacking", "Idle", "cooldown2s"); }, 2000);',
                      }),
                    },
                  },
                ],
              },
            },
          ],
        }),
      };
    }
    return {
      ok: true,
      status: 200,
      headers: { get: () => "application/json" },
      json: async () => ({
        choices: [
          {
            message: {
              role: "assistant",
              content: "Added 2s cooldown before Attacking → Idle.",
            },
          },
        ],
      }),
    };
  };

  const harness = new AgentHarness({
    workspaceRoot: dir,
    collector,
    fetchImpl: mockFetch,
  });
  harness.configure({
    backend: "local",
    model: "qwen2.5-coder:14b",
  });

  // Verify Behavior Graph merges static + live BossAI machine
  const graph = harness.getBehaviorGraph();
  const bossLive = graph.machines.find((m) => m.name === "BossAI");
  assert.ok(bossLive);
  assert.ok(bossLive.states.some((s) => s.id === "Staggered"));
  assert.equal(graph.recentTransitions.length, 10);

  // Send scoped prompt targeting the clicked transition Attacking -> Idle
  const res = await harness.sendPrompt(
    "Add a 2s cooldown before Attacking → Idle",
    {
      kind: "transition",
      machine: "BossAI",
      fromState: "Attacking",
      toState: "Idle",
      trigger: "combo",
      file: "boss.js",
      line: 8,
    },
  );
  assert.equal(res.ok, true);
  assert.ok(capturedPrompt.includes("[SURGICAL STATE-MACHINE BEHAVIOR TARGET"));
  assert.ok(capturedPrompt.includes("Attacking → Idle"));
  assert.ok(
    fs.readFileSync(path.join(dir, "boss.js"), "utf8").includes("2000"),
  );

  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  } catch {}
});
