const test = require("node:test");
const assert = require("node:assert/strict");
const { compactMessagesForTurn } = require("../app/mission-control/harness");

function estimateTokens(messages) {
  return Math.ceil(JSON.stringify(messages).length / 4);
}

test("Caveman context compactor cuts 20-turn AETHERIA session tokens by >70% while keeping recent turns intact", () => {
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
    const compacted = compactMessagesForTurn(history, { keepRecent: 4 });
    compactedCumulativeTokens += estimateTokens(compacted);

    // Recent 4 messages must stay 100% untouched
    if (history.length > 6) {
      assert.deepEqual(compacted.slice(-4), history.slice(-4));
    }

    history.push({
      role: "assistant",
      content: `Step ${turn}: updating module ${turn}`,
      tool_calls: [
        { id: `tc_${turn}`, function: { name: "write_file", arguments: "{}" } },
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

  const savingsPct = Math.round(
    ((rawCumulativeTokens - compactedCumulativeTokens) / rawCumulativeTokens) *
      100,
  );
  assert.ok(
    savingsPct >= 70,
    `Expected >=70% token reduction, got ${savingsPct}% (${rawCumulativeTokens} -> ${compactedCumulativeTokens})`,
  );
  console.log(
    `[AETHERIA 20-turn benchmark] Raw: ${rawCumulativeTokens.toLocaleString()} tok -> Compacted: ${compactedCumulativeTokens.toLocaleString()} tok (-${savingsPct}%)`,
  );
});
