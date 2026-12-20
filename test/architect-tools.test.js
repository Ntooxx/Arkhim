const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  gitInit,
  gitStatus,
  gitSetRemote,
  gitCommit,
} = require("../app/mission-control/git");
const { SkillsManager } = require("../app/mission-control/skills");
const { MissionStore } = require("../app/mission-control/store");
const { MissionCollector } = require("../app/mission-control/collector");
const { AgentHarness } = require("../app/mission-control/harness");

test("Git engine initializes repo, validates GitHub remote URLs, and commits changes cleanly", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "arkhim-git-"));
  try {
    const before = await gitStatus(tmpDir);
    assert.equal(before.isRepo, false);

    const init = await gitInit(tmpDir);
    assert.equal(init.isRepo, true);

    // Reject shell injection / malformed remote URL
    const badRemote = await gitSetRemote(
      tmpDir,
      "https://github.com/a/b; rm -rf /",
    );
    assert.equal(badRemote.ok, false);
    assert.equal(badRemote.error, "INVALID_REMOTE_URL");

    const goodRemote = await gitSetRemote(
      tmpDir,
      "https://github.com/arkhim/demo-app.git",
    );
    assert.equal(goodRemote.ok, true);
    assert.equal(goodRemote.remote, "https://github.com/arkhim/demo-app.git");

    fs.writeFileSync(path.join(tmpDir, "index.html"), "<h1>Hello Git</h1>\n");
    const st = await gitStatus(tmpDir);
    assert.equal(st.changes.length, 1);

    // Configure local git identity for clean test commit
    const { execFileSync } = require("node:child_process");
    execFileSync("git", ["config", "user.email", "test@arkhim.dev"], {
      cwd: tmpDir,
    });
    execFileSync("git", ["config", "user.name", "Arkhim Test"], {
      cwd: tmpDir,
    });

    const commit = await gitCommit(tmpDir, "feat: initial commit");
    assert.equal(commit.ok, true);
    assert.equal(commit.status.changes.length, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Local Models backend, SkillsManager, manual Code Save, and package input validation work end-to-end", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "arkhim-arch-tools-"));
  const storeDir = fs.mkdtempSync(path.join(os.tmpdir(), "arkhim-arch-store-"));
  const skillsDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "arkhim-arch-skills-"),
  );
  const collector = new MissionCollector({ workspaceRoot: tmpDir, port: 0 });
  const calledUrls = [];
  const capturedBodies = [];

  try {
    await collector.start();
    const store = new MissionStore({
      dir: storeDir,
      safeStorageOverride: null,
    });
    const mockFetch = async (url, opts) => {
      calledUrls.push(url);
      if (String(url).endsWith("/models")) {
        return {
          ok: true,
          async json() {
            return {
              data: [{ id: "qwen2.5-coder:14b" }, { id: "llama3.2:latest" }],
            };
          },
        };
      }
      capturedBodies.push(JSON.parse(opts.body));
      return {
        ok: true,
        headers: { get: () => "application/json" },
        async json() {
          return {
            choices: [
              { message: { role: "assistant", content: "Local model ready!" } },
            ],
          };
        },
      };
    };

    const harness = new AgentHarness({
      workspaceRoot: tmpDir,
      collector,
      store,
      fetchImpl: mockFetch,
    });
    harness.skills = new SkillsManager({ store, skillsDir });

    // 1. Install custom skill and verify it injects into system prompt
    const sk = harness.skills.installCustomSkill({
      name: "Tailwind Pro",
      content: "Always use semantic Tailwind utility classes and 8px spacing.",
    });
    assert.equal(sk.ok, true);

    // 2. Local Models auto-detect & run WITHOUT any OpenRouter API key!
    harness.configure({
      backend: "local",
      localBaseUrl: "http://127.0.0.1:11434/v1",
      model: "qwen2.5-coder:14b",
      apiKey: "",
    });
    const listRes = await harness.listLocalModels();
    assert.equal(listRes.ok, true);
    assert.ok(listRes.models.includes("qwen2.5-coder:14b"));

    const promptRes = await harness.sendPrompt("Explain this architecture");
    assert.equal(promptRes.ok, true);
    assert.equal(
      calledUrls.includes("http://127.0.0.1:11434/v1/chat/completions"),
      true,
    );
    const sysPrompt = capturedBodies[0].messages[0].content;
    assert.match(sysPrompt, /Tailwind Pro/);

    // 3. Manual Engineer Code Save + Rewind + .env protection
    const saveOk = harness.saveWorkspaceFile(
      "app.js",
      "export const x = 42;\n",
    );
    assert.equal(saveOk.ok, true);
    assert.equal(
      fs.readFileSync(path.join(tmpDir, "app.js"), "utf8"),
      "export const x = 42;\n",
    );
    const saveBlocked = harness.saveWorkspaceFile(".env", "LEAK=1");
    assert.equal(saveBlocked.ok, false);

    // 4. Package installer rejects shell injection
    const badPkg = await harness.installPackage({
      manager: "npm",
      pkg: "lodash && rm -rf /",
    });
    assert.equal(badPkg.ok, false);
    assert.equal(badPkg.error, "INVALID_PACKAGE_NAME");
  } finally {
    await collector.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.rmSync(storeDir, { recursive: true, force: true });
    fs.rmSync(skillsDir, { recursive: true, force: true });
  }
});
