const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { verifyFile } = require("../app/mission-control/verifier");
const {
  AgentHarness,
  parseToolArgsResilient,
} = require("../app/mission-control/harness");
const { MissionStore } = require("../app/mission-control/store");

test("P6 Verifier catches JS, JSON, HTML inline <script>, and CSS syntax errors deterministically", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arkhim-p6-ver-"));

  // 1. Broken JS vs Valid JS
  const badJs = path.join(dir, "broken.js");
  fs.writeFileSync(badJs, "const x = 1;\nfunction foo( {\n  return x;\n}\n");
  const rBadJs = await verifyFile(badJs, "broken.js");
  assert.equal(rBadJs.ok, false);
  assert.equal(rBadJs.engine, "node --check");
  assert.ok(rBadJs.line >= 2);

  const goodJs = path.join(dir, "good.js");
  fs.writeFileSync(goodJs, "export const sum = (a, b) => a + b;\n");
  const rGoodJs = await verifyFile(goodJs, "good.js");
  assert.equal(rGoodJs.ok, true);

  // 2. Broken JSON vs Valid JSON
  const badJson = path.join(dir, "bad.json");
  fs.writeFileSync(badJson, '{\n  "a": 1,\n}\n');
  const rBadJson = await verifyFile(badJson, "bad.json");
  assert.equal(rBadJson.ok, false);
  assert.equal(rBadJson.engine, "JSON.parse");

  // 3. Broken HTML inline <script> vs Valid HTML
  const badHtml = path.join(dir, "bad.html");
  fs.writeFileSync(
    badHtml,
    "<html><body>\n<script>\nconst a = [1, 2;\n</script>\n</body></html>\n",
  );
  const rBadHtml = await verifyFile(badHtml, "bad.html");
  assert.equal(rBadHtml.ok, false);
  assert.equal(rBadHtml.engine, "html-inline-js");
  assert.ok(rBadHtml.line >= 3);

  const goodHtml = path.join(dir, "good.html");
  fs.writeFileSync(
    goodHtml,
    "<html><body><script>const ok = { x: 1 };</script></body></html>",
  );
  assert.equal((await verifyFile(goodHtml, "good.html")).ok, true);

  // 4. Unbalanced CSS vs Valid CSS
  const badCss = path.join(dir, "bad.css");
  fs.writeFileSync(badCss, "body {\n  color: #fff;\n.card { padding: 8px; }\n");
  const rBadCss = await verifyFile(badCss, "bad.css");
  assert.equal(rBadCss.ok, false);
  assert.equal(rBadCss.engine, "css-braces");

  const goodCss = path.join(dir, "good.css");
  fs.writeFileSync(
    goodCss,
    '/* comment with { brace */ .btn::after { content: "}"; color: #fff; }\n',
  );
  assert.equal((await verifyFile(goodCss, "good.css")).ok, true);

  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  } catch {}
});

test("P6 parseToolArgsResilient recovers fenced JSON and trailing commas from smaller local models", () => {
  const fenced =
    '```json\n{"path": "app.js", "start_line": 2, "end_line": 4,}\n```';
  const parsed = parseToolArgsResilient(fenced);
  assert.deepEqual(parsed, { path: "app.js", start_line: 2, end_line: 4 });
  assert.deepEqual(parseToolArgsResilient("not json"), {});
});

test("P6 Gate: Local Ollama 3-file build auto-detects syntax error, auto-repairs via replace_lines, and completes Pick edit", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arkhim-p6-gate-"));
  const store = new MissionStore({
    dir: path.join(dir, ".store"),
    safeStorageOverride: null,
  });

  const collectorEvents = [];
  const mockCollector = {
    port: 4789,
    url: "http://127.0.0.1:4789",
    ingest: (ev) => {
      collectorEvents.push(ev);
      return ev;
    },
  };

  let turn = 0;
  let sawVerificationFailureFeedback = false;
  let sawLocalDisciplineHint = false;

  const mockFetch = async (url, opts) => {
    // Support detectLocalRuntimes probe
    if (String(url).endsWith("/models")) {
      if (String(url).includes("11434")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: [{ id: "qwen2.5-coder:14b" }, { id: "deepseek-r1:8b" }],
          }),
        };
      }
      throw new Error("ECONNREFUSED");
    }

    const body = JSON.parse(opts.body);
    if (body.messages?.[0]?.content?.includes("[LOCAL-MODEL DISCIPLINE]")) {
      sawLocalDisciplineHint = true;
    }

    // Check whether the tool feedback from turn 1 included the deterministic syntax failure
    for (const m of body.messages || []) {
      if (m.role === "tool" && String(m.content).includes('"verified":false')) {
        sawVerificationFailureFeedback = true;
      }
    }

    turn++;
    if (turn === 1) {
      // Turn 1: Local model writes 3 files, intentionally introducing a syntax error in app.js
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
                    id: "tc_html",
                    type: "function",
                    function: {
                      name: "write_file",
                      arguments: JSON.stringify({
                        path: "index.html",
                        content:
                          '<!doctype html><html><link rel="stylesheet" href="style.css"><body><button id="cta">Deploy</button><script src="app.js"></script></body></html>',
                      }),
                    },
                  },
                  {
                    id: "tc_css",
                    type: "function",
                    function: {
                      name: "write_file",
                      arguments: JSON.stringify({
                        path: "style.css",
                        content:
                          "#cta { color: #ffffff; background: #000000; }\n",
                      }),
                    },
                  },
                  {
                    id: "tc_js_bad",
                    type: "function",
                    function: {
                      name: "write_file",
                      arguments: JSON.stringify({
                        path: "app.js",
                        content:
                          "const btn = document.getElementById('cta');\nfunction onClick( {\n  btn.textContent = 'Live';\n}\n",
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

    if (turn === 2) {
      // Turn 2: Local model receives verified:false and auto-repairs line 2 using replace_lines (even with trailing comma JSON!)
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
                    id: "tc_repair",
                    type: "function",
                    function: {
                      name: "replace_lines",
                      arguments:
                        '```json\n{"path": "app.js", "start_line": 2, "end_line": 2, "replacement": "function onClick() {",}\n```',
                    },
                  },
                ],
              },
            },
          ],
        }),
      };
    }

    if (turn === 3) {
      return {
        ok: true,
        status: 200,
        headers: { get: () => "application/json" },
        json: async () => ({
          choices: [
            {
              message: {
                role: "assistant",
                content: "Built 3-file app and auto-repaired app.js syntax.",
              },
            },
          ],
        }),
      };
    }

    if (turn === 4) {
      // Turn 4 (second prompt with Pick target): surgical replace_lines on style.css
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
                    id: "tc_pick_edit",
                    type: "function",
                    function: {
                      name: "replace_lines",
                      arguments: JSON.stringify({
                        path: "style.css",
                        start_line: 1,
                        end_line: 1,
                        replacement:
                          "#cta { color: #ff2e5b; background: #000000; }",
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
          { message: { role: "assistant", content: "Updated CTA color." } },
        ],
      }),
    };
  };

  const harness = new AgentHarness({
    workspaceRoot: dir,
    collector: mockCollector,
    store,
    fetchImpl: mockFetch,
  });
  harness.configure({
    backend: "local",
    localBaseUrl: "http://127.0.0.1:11434/v1",
    model: "qwen2.5-coder:14b",
    autoVerify: true,
  });

  // 1. Multi-endpoint local discovery
  const discovery = await harness.detectLocalRuntimes();
  assert.equal(discovery.ok, true);
  assert.equal(discovery.models.length, 2);
  assert.equal(discovery.models[0].runtime, "Ollama");

  // 2. 3-file build with deliberate syntax error + automatic repair
  const buildRes = await harness.sendPrompt("Build a 3-file Deploy button app");
  assert.equal(buildRes.ok, true);
  assert.equal(sawLocalDisciplineHint, true);
  assert.equal(sawVerificationFailureFeedback, true);

  // Confirm broken edit emitted skipReload: true so viewport didn't flash broken page
  const brokenEditEv = collectorEvents.find(
    (e) =>
      e.type === "file_edit" && e.file === "app.js" && e.skipReload === true,
  );
  assert.ok(brokenEditEv);

  // Confirm final app.js passes verification cleanly
  const finalJs = fs.readFileSync(path.join(dir, "app.js"), "utf8");
  assert.ok(finalJs.includes("function onClick() {"));
  assert.equal((await verifyFile(path.join(dir, "app.js"), "app.js")).ok, true);

  // 3. Pick edit completes cleanly & Rewind works on replace_lines
  const pickRes = await harness.sendPrompt("Make CTA red", {
    selector: "button#cta",
    id: "cta",
    file: "style.css",
  });
  assert.equal(pickRes.ok, true);
  assert.ok(
    fs.readFileSync(path.join(dir, "style.css"), "utf8").includes("#ff2e5b"),
  );

  // Confirm Auto-Verify telemetry recorded passed, failed, and autoRepaired === 1
  const dash = harness.getDashboardState();
  assert.equal(dash.verification.enabled, true);
  assert.equal(dash.verification.failed, 1);
  assert.equal(dash.verification.autoRepaired, 1);
  assert.ok(dash.verification.passed >= 4);

  // Verify 1-click Rewind rolls back the replace_lines edit cleanly
  const undo = harness.undoLastCheckpoint();
  assert.equal(undo.ok, true);
  assert.ok(
    fs.readFileSync(path.join(dir, "style.css"), "utf8").includes("#ffffff"),
  );

  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  } catch {}
});
