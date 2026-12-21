const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  AgentHarness,
  compactMessagesForTurn,
} = require("../app/mission-control/harness");

function estimateTokens(messages) {
  return Math.ceil(JSON.stringify(messages).length / 4);
}

test("Cache-friendly compactor preserves Prompt Caching under 45k tokens and compacts old turns above threshold", () => {
  const sysPrompt = {
    role: "system",
    content: "ARKHIM Spatial IDE Agent. ".repeat(120),
  };
  const userPrompt = {
    role: "user",
    content:
      "Build AETHERIA 3D Gravitational Eclipse visualizer with 5 modular files and __ARKHIM_PARAMS__.",
  };

  const history = [sysPrompt, userPrompt];
  const fakeCodeChunk =
    "export function step(dt) { /* orbital physics */ }\n".repeat(160); // ~8KB per file
  const fakeVisionB64 = "data:image/png;base64," + "A".repeat(48000); // ~48KB screenshot

  let rawCumulativeTokens = 0;
  let compactedCumulativeTokens = 0;

  for (let turn = 1; turn <= 20; turn++) {
    rawCumulativeTokens += estimateTokens(history);
    const compacted = compactMessagesForTurn(history, {
      keepRecentTurns: 6,
      minTokensToCompact: 45000,
    });
    compactedCumulativeTokens += estimateTokens(compacted);

    // During short debug sessions (< 45k tokens), NEVER mutate earlier read_file results (prevents cache misses & read ping-pong!)
    if (turn <= 4) {
      assert.deepEqual(compacted, history);
    }

    history.push({
      role: "assistant",
      content: `Step ${turn}: updating module ${turn}`,
      tool_calls: [
        {
          id: `tc_${turn}`,
          function: {
            name: "write_file",
            arguments: JSON.stringify({
              path: `src/module_${turn}.js`,
              content: fakeCodeChunk,
            }),
          },
        },
      ],
    });
    history.push({
      role: "tool",
      tool_call_id: `tc_${turn}`,
      content: JSON.stringify({
        ok: true,
        file: `src/module_${turn}.js`,
        lines: 160,
        content: fakeCodeChunk,
      }),
    });
    if (turn === 8 || turn === 14) {
      history.push({
        role: "user",
        content: [
          { type: "text", text: "Live preview screenshot attached" },
          { type: "image_url", image_url: { url: fakeVisionB64 } },
        ],
      });
    }
  }

  // Regression check: 6 parallel read_file tool results from the latest turn MUST ALL stay 100% intact!
  history.push({
    role: "assistant",
    content: "Reading all 6 files in parallel",
    tool_calls: Array.from({ length: 6 }, (_, i) => ({
      id: `read_${i}`,
      function: { name: "read_file", arguments: `{"path":"src/f${i}.js"}` },
    })),
  });
  for (let i = 0; i < 6; i++) {
    history.push({
      role: "tool",
      tool_call_id: `read_${i}`,
      content: JSON.stringify({
        ok: true,
        file: `src/f${i}.js`,
        content: fakeCodeChunk,
      }),
    });
  }

  const afterParallel = compactMessagesForTurn(history, {
    keepRecentTurns: 6,
    minTokensToCompact: 45000,
  });
  const latestSixTools = afterParallel.slice(-6);
  for (let i = 0; i < 6; i++) {
    assert.ok(
      latestSixTools[i].content.includes("orbital physics"),
      `Parallel read_file #${i} was wrongly compacted before the model could read it!`,
    );
  }

  const savingsPct = Math.round(
    ((rawCumulativeTokens - compactedCumulativeTokens) / rawCumulativeTokens) *
      100,
  );
  assert.ok(
    savingsPct >= 40,
    `Expected >=40% token reduction on long 20-turn run, got ${savingsPct}% (${rawCumulativeTokens} -> ${compactedCumulativeTokens})`,
  );
  console.log(
    `[AETHERIA 20-turn benchmark] Raw: ${rawCumulativeTokens.toLocaleString()} tok -> Compacted: ${compactedCumulativeTokens.toLocaleString()} tok (-${savingsPct}%)`,
  );
});

test("Loop Breaker stops repeated read_file loops early and auto-emits index.html preview", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "arkhim-loop-"));
  let calls = 0;
  let previewUrl = "";
  try {
    const mockFetch = async () => {
      calls++;
      if (calls === 1) {
        return {
          ok: true,
          headers: { get: () => "application/json" },
          json: async () => ({
            choices: [
              {
                message: {
                  role: "assistant",
                  tool_calls: [
                    {
                      id: "w1",
                      function: {
                        name: "write_file",
                        arguments: JSON.stringify({
                          path: "index.html",
                          content:
                            "<!doctype html><html><body>OK</body></html>",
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
      // Simulate stuck model calling the exact same read_file forever
      return {
        ok: true,
        headers: { get: () => "application/json" },
        json: async () => ({
          choices: [
            {
              message: {
                role: "assistant",
                tool_calls: [
                  {
                    id: `r_${calls}`,
                    function: {
                      name: "read_file",
                      arguments: JSON.stringify({ path: "index.html" }),
                    },
                  },
                ],
              },
            },
          ],
        }),
      };
    };

    const h = new AgentHarness({ workspaceRoot: tmpDir, fetchImpl: mockFetch });
    h.configure({ apiKey: "sk-test", maxTurns: 14 });
    h.on("preview", (p) => {
      previewUrl = p.url;
    });

    const res = await h.sendPrompt("Build a page");
    assert.equal(res.ok, true);
    assert.ok(
      calls <= 5,
      `Loop Breaker should stop stuck read_file loop in <=5 calls, got ${calls}`,
    );
    assert.match(
      previewUrl,
      /\/preview\/index\.html/,
      "Should auto-emit index.html preview into Live Visual Viewport",
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
