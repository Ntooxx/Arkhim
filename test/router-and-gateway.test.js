const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  CHOICE_PROFILES,
  classifyTaskTier,
  resolveChoiceRoute,
} = require("../app/mission-control/router");
const { AgentHarness } = require("../app/mission-control/harness");

test("ARKHIM Choices 0-token router routes Pick tweaks to Eco, coding to Balanced, and complex/errors to High", () => {
  const pickEco = classifyTaskTier({
    prompt: "make this button red with subtle glow",
    targetContext: { tag: "button", selector: "#cta" },
  });
  assert.equal(pickEco.tier, "eco");
  assert.ok(pickEco.estimatedSavingsPct >= 80);

  const normalCoding = classifyTaskTier({
    prompt: "Build a dashboard page with 4 KPI cards and a live table",
  });
  assert.equal(normalCoding.tier, "balanced");

  const complexArch = classifyTaskTier({
    prompt: "Refactor the Rust state machine and add OAuth2 security audit",
  });
  assert.equal(complexArch.tier, "high");

  const escalated = classifyTaskTier({
    prompt: "change color to blue",
    consecutiveErrors: 2,
  });
  assert.equal(escalated.tier, "high");

  const routeEco = resolveChoiceRoute({
    choice: "eco",
    backend: "arkhim",
  });
  assert.equal(routeEco.model, CHOICE_PROFILES.eco.model);
  assert.equal(routeEco.reasoningEffort, "off");
});

test("AgentHarness enforces Safety Spend Cap per run and routes arkhim backend to gateway URL", async () => {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "arkhim-cap-"));
  let capturedUrl = "";
  let capturedTierHeader = "";
  let calls = 0;

  const mockFetch = async (url, opts) => {
    calls++;
    capturedUrl = String(url);
    capturedTierHeader = opts?.headers?.["X-ARKHIM-Tier"] || "";
    return {
      ok: true,
      status: 200,
      headers: { get: () => "application/json" },
      json: async () => ({
        usage: {
          prompt_tokens: 1000,
          completion_tokens: 200,
          total_tokens: 1200,
          cost: 0.12, // exceeds 0.10 cap after turn 1
        },
        choices: [
          {
            message: {
              role: "assistant",
              content: "",
              tool_calls: [
                {
                  id: `tc_${calls}`,
                  type: "function",
                  function: { name: "list_files", arguments: "{}" },
                },
              ],
            },
          },
        ],
      }),
    };
  };

  const harness = new AgentHarness({ workspaceRoot: ws, fetchImpl: mockFetch });
  harness.configure({
    backend: "arkhim",
    arkhimCloudUrl: "https://api.arkhim.dev/v1",
    arkhimChoice: "auto",
    apiKey: "arkhim_test_user_token",
    maxRunSpendUsd: 0.1,
  });

  const chats = [];
  harness.on("chat", (m) => chats.push(m));
  await harness.sendPrompt("make button color red", {
    tag: "button",
    selector: "#btn",
  });

  assert.equal(capturedUrl, "https://api.arkhim.dev/v1/chat/completions");
  assert.equal(capturedTierHeader, "eco");
  assert.equal(calls, 1, "Spend cap must halt before turn 2");
  assert.ok(
    chats.some((c) => /Safety Spend Cap reached/i.test(c.text || "")),
    "Expected Spend Cap notice in chat",
  );

  fs.rmSync(ws, { recursive: true, force: true });
});
