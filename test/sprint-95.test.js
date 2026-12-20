const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  lookupSymbol,
  findSymbolReferences,
} = require("../app/mission-control/analyzer");
const { verifyFile } = require("../app/mission-control/verifier");
const { AgentHarness } = require("../app/mission-control/harness");

test("0-dep Symbol Index & findSymbolReferences trace definitions and call sites across JS, TS, Rust, and Python", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arkhim-sym-"));
  fs.writeFileSync(
    path.join(dir, "engine.ts"),
    [
      "export class PhysicsEngine {",
      "  stepSimulation(dt: number) {",
      "    return dt * 60;",
      "  }",
      "}",
      "export function computeOrbit(radius: number) {",
      "  return radius * Math.PI;",
      "}",
    ].join("\n"),
  );
  fs.writeFileSync(
    path.join(dir, "app.ts"),
    [
      'import { computeOrbit } from "./engine";',
      "const val = computeOrbit(42);",
      "console.log(val);",
    ].join("\n"),
  );
  fs.writeFileSync(
    path.join(dir, "worker.py"),
    "def compute_metrics(items):\n    return len(items)\n",
  );
  fs.writeFileSync(
    path.join(dir, "lib.rs"),
    "pub struct StarField { pub count: usize }\npub fn tick_stars() {}\n",
  );

  const defs = lookupSymbol(dir, "computeOrbit");
  assert.equal(defs.length, 1);
  assert.equal(defs[0].file, "engine.ts");
  assert.equal(defs[0].line, 6);
  assert.equal(defs[0].kind, "function");

  const rustDefs = lookupSymbol(dir, "StarField");
  assert.equal(rustDefs[0].kind, "struct");
  assert.equal(rustDefs[0].file, "lib.rs");

  const pyDefs = lookupSymbol(dir, "compute_metrics");
  assert.equal(pyDefs[0].kind, "def");
  assert.equal(pyDefs[0].file, "worker.py");

  const refs = findSymbolReferences(dir, "computeOrbit");
  assert.ok(refs.length >= 3);
  assert.ok(refs.some((r) => r.file === "engine.ts" && r.isDefinition));
  assert.ok(refs.some((r) => r.file === "app.ts" && !r.isDefinition));

  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  } catch {}
});

test("Prompt Caching sends ephemeral cache_control, tracks cachedTokens, and capture_preview injects live PNG into next turn", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arkhim-vision-"));
  const requests = [];
  let turn = 0;

  const mockFetch = async (_url, opts) => {
    const body = JSON.parse(opts.body);
    requests.push(body);
    turn++;
    if (turn === 1) {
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
                    id: "tc_cap",
                    type: "function",
                    function: {
                      name: "capture_preview",
                      arguments: JSON.stringify({
                        reason: "Check hero alignment",
                      }),
                    },
                  },
                ],
              },
            },
          ],
          usage: {
            prompt_tokens: 1000,
            completion_tokens: 40,
            total_tokens: 1040,
            prompt_tokens_details: { cached_tokens: 800 },
            cost: 0.001,
          },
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
              content: "Screenshot looks crisp and balanced.",
            },
          },
        ],
        usage: {
          prompt_tokens: 1200,
          completion_tokens: 20,
          total_tokens: 1220,
          prompt_tokens_details: { cached_tokens: 950 },
          cost: 0.001,
        },
      }),
    };
  };

  const harness = new AgentHarness({
    workspaceRoot: dir,
    fetchImpl: mockFetch,
    capturePreviewImpl: async () => ({
      ok: true,
      dataUrl: "data:image/png;base64,iVBORw0KGgo=",
      width: 1280,
      height: 720,
      url: "http://127.0.0.1:4789/preview/index.html",
    }),
  });
  harness.configure({
    apiKey: "sk-or-v1-test1234567890",
    backend: "openrouter",
    model: "anthropic/claude-sonnet-4",
  });

  const res = await harness.sendPrompt("Check how the live preview looks");
  assert.equal(res.ok, true);
  assert.equal(requests.length, 2);

  // Verify Prompt Caching breakpoint on static system prompt
  assert.equal(
    requests[0].messages[0].content[0].cache_control.type,
    "ephemeral",
  );

  // Verify Turn 2 received the live viewport PNG injected as a multimodal image_url
  const visionMsg = requests[1].messages.find(
    (m) =>
      m.role === "user" &&
      Array.isArray(m.content) &&
      m.content.some((p) => p.type === "image_url"),
  );
  assert.ok(visionMsg);
  assert.equal(
    visionMsg.content.find((p) => p.type === "image_url").image_url.url,
    "data:image/png;base64,iVBORw0KGgo=",
  );

  // Verify cached tokens tracked in usage snapshot
  assert.equal(harness.usage.cachedTokens, 1750);

  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  } catch {}
});

test("Multi-language verifier checks TypeScript, Rust, and Python cleanly without crashing when toolchains are absent", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arkhim-multiver-"));

  const badTs = path.join(dir, "broken.ts");
  fs.writeFileSync(badTs, "export function broken() {\n  const x = 1;\n");
  const rTs = await verifyFile(badTs, "broken.ts");
  assert.equal(rTs.ok, false);
  assert.equal(rTs.engine, "ts-braces");

  const goodTs = path.join(dir, "ok.ts");
  fs.writeFileSync(
    goodTs,
    "export const add = (a: number, b: number) => a + b;\n",
  );
  assert.equal((await verifyFile(goodTs, "ok.ts")).ok, true);

  const badRs = path.join(dir, "bad.rs");
  fs.writeFileSync(badRs, "fn main() {\n  let x = 1;\n");
  const rRs = await verifyFile(badRs, "bad.rs");
  assert.equal(rRs.ok, false);

  const goodPy = path.join(dir, "ok.py");
  fs.writeFileSync(goodPy, "def greet(name):\n    return f'hi {name}'\n");
  const rPy = await verifyFile(goodPy, "ok.py");
  assert.equal(rPy.ok, true);

  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  } catch {}
});
