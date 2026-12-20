const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { AgentHarness } = require("../app/mission-control/harness");
const { MissionCollector } = require("../app/mission-control/collector");

test("readWorkspaceFile reads real source files and blocks secrets & path traversal", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "arkhim-read-"));
  try {
    fs.writeFileSync(
      path.join(tmpDir, "style.css"),
      "body {\n  color: cyan;\n}\n",
    );
    fs.writeFileSync(path.join(tmpDir, ".env"), "API_KEY=secret\n");

    const harness = new AgentHarness({ workspaceRoot: tmpDir });
    const ok = harness.readWorkspaceFile("style.css");
    assert.equal(ok.ok, true);
    assert.equal(ok.lines, 4);
    assert.match(ok.content, /color: cyan/);

    const blockedEnv = harness.readWorkspaceFile(".env");
    assert.equal(blockedEnv.ok, false);

    const blockedEscape = harness.readWorkspaceFile("../../Windows/win.ini");
    assert.equal(blockedEscape.ok, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("AgentHarness streams live reasoning, toolStream code chunks, and Canvas Pick visual crops", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "arkhim-stream-"));
  const collector = new MissionCollector({ workspaceRoot: tmpDir, port: 0 });
  const reasoningEvents = [];
  const toolStreams = [];
  const capturedBodies = [];

  try {
    await collector.start();
    let call = 0;
    const mockFetch = async (_, opts) => {
      capturedBodies.push(JSON.parse(opts.body));
      call++;
      if (call === 1) {
        const encoder = new TextEncoder();
        const chunks = [
          'data: {"choices":[{"delta":{"reasoning":"Planning the sun radius update..."}}]}\n\n',
          'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"tc1","function":{"name":"write_file","arguments":"{\\"path\\":\\"game.js\\",\\"content\\":\\"const sunR = 64;\\\\nconsole.log(sunR);\\"}"}}]}}]}\n\n',
          'data: {"choices":[],"usage":{"prompt_tokens":80,"completion_tokens":30,"total_tokens":110,"cost":0.0001}}\n\n',
          "data: [DONE]\n\n",
        ];
        let i = 0;
        return {
          ok: true,
          headers: { get: () => "text/event-stream" },
          body: {
            getReader() {
              return {
                async read() {
                  if (i >= chunks.length) return { done: true };
                  return { done: false, value: encoder.encode(chunks[i++]) };
                },
              };
            },
          },
        };
      }
      return {
        ok: true,
        headers: { get: () => "application/json" },
        async json() {
          return {
            choices: [
              {
                message: { role: "assistant", content: "Updated sun radius!" },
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
    harness.on("reasoning", (r) => reasoningEvents.push(r));
    harness.on("toolStream", (t) => toolStreams.push(t));

    const res = await harness.sendPrompt(
      "Make this sun bigger",
      {
        kind: "canvas",
        selector: "canvas#stage",
        x: 210,
        y: 150,
        xPct: 42,
        yPct: 30,
        width: 500,
        height: 500,
        file: "index.html",
      },
      [
        {
          name: "canvas-crop-42x30.png",
          kind: "image",
          dataUrl: "data:image/png;base64,iVBORw0KGgo=",
        },
      ],
    );

    assert.equal(res.ok, true);
    assert.ok(reasoningEvents.length >= 1);
    assert.match(reasoningEvents[0].text, /Planning the sun radius/);
    assert.ok(
      toolStreams.some((t) => t.path === "game.js" && t.tail.includes("sunR")),
    );

    // Verify multimodal canvas pick payload includes coordinates + vision image
    const userMsg = capturedBodies[0].messages.find((m) => m.role === "user");
    assert.ok(Array.isArray(userMsg.content));
    assert.match(userMsg.content[0].text, /CANVAS CLICK TARGET/);
    assert.match(userMsg.content[0].text, /42%, 30%/);
    assert.equal(userMsg.content[1].type, "image_url");
  } finally {
    await collector.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
