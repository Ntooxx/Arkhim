const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { TerminalManager } = require("../app/mission-control/terminal");
const {
  listWorkspaceFiles,
  globalSearchReplace,
  DiffReviewStore,
} = require("../app/mission-control/workbench-ops");
const {
  gitInit,
  gitSetIdentity,
  gitCommit,
  gitStatus,
  gitBranches,
  gitCheckout,
  gitLog,
  gitFileDiff,
} = require("../app/mission-control/git");

test("P0.1 TerminalManager spawns workspace shell, executes command, and streams output", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "arkhim-p0-term-"));
  const tm = new TerminalManager(tmp);
  try {
    const created = tm.create();
    assert.equal(created.ok, true);
    assert.ok(created.id.startsWith("term_"));

    const outputPromise = new Promise((resolve, reject) => {
      let buf = "";
      const timer = setTimeout(
        () => reject(new Error(`Terminal timeout; got: ${buf}`)),
        8000,
      );
      tm.on("data", (d) => {
        if (d.id !== created.id) return;
        buf += d.text;
        if (buf.includes("ARKHIM_TERM_OK_42")) {
          clearTimeout(timer);
          resolve(buf);
        }
      });
    });

    const wrote = tm.write(created.id, "echo ARKHIM_TERM_OK_42");
    assert.equal(wrote.ok, true);
    const out = await outputPromise;
    assert.ok(out.includes("ARKHIM_TERM_OK_42"));
  } finally {
    tm.closeAll();
    try {
      fs.rmSync(tmp, {
        recursive: true,
        force: true,
        maxRetries: 10,
        retryDelay: 100,
      });
    } catch {}
  }
});

test("P0.2 DiffReviewStore tracks edits, builds unified diffs, accepts and rejects cleanly", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "arkhim-p0-diff-"));
  try {
    const fileA = path.join(tmp, "app.js");
    const fileB = path.join(tmp, "new-file.js");
    fs.writeFileSync(fileA, "const x = 1;\n", "utf8");

    const store = new DiffReviewStore();
    fs.writeFileSync(fileA, "const x = 2;\nconst y = 3;\n", "utf8");
    store.recordChange(
      "app.js",
      "const x = 1;\n",
      "const x = 2;\nconst y = 3;\n",
    );

    fs.writeFileSync(fileB, "export const fresh = true;\n", "utf8");
    store.recordChange("new-file.js", null, "export const fresh = true;\n");

    const list = store.list();
    assert.equal(list.length, 2);
    assert.ok(list[0].added >= 1);

    // Reject app.js -> restores original content
    const rejA = store.reject(tmp, "app.js");
    assert.equal(rejA.ok, true);
    assert.equal(fs.readFileSync(fileA, "utf8"), "const x = 1;\n");

    // Reject newly created file -> removes file from disk
    const rejB = store.reject(tmp, "new-file.js");
    assert.equal(rejB.ok, true);
    assert.equal(fs.existsSync(fileB), false);
    assert.equal(store.list().length, 0);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("P0.3 listWorkspaceFiles skips secrets and globalSearchReplace finds & replaces safely", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "arkhim-p0-search-"));
  try {
    fs.writeFileSync(
      path.join(tmp, ".env"),
      "SECRET_TOKEN=helloWorld\n",
      "utf8",
    );
    fs.writeFileSync(
      path.join(tmp, "main.js"),
      "const greeting = 'helloWorld';\nconsole.log(greeting);\n",
      "utf8",
    );

    const files = listWorkspaceFiles(tmp);
    assert.deepEqual(files, ["main.js"]);

    const found = globalSearchReplace(tmp, { query: "helloWorld" });
    assert.equal(found.ok, true);
    assert.equal(found.matches.length, 1);
    assert.equal(found.matches[0].file, "main.js");
    assert.equal(found.matches[0].line, 1);

    const replaced = globalSearchReplace(tmp, {
      query: "helloWorld",
      replaceWith: "arkhimSpatial",
    });
    assert.equal(replaced.ok, true);
    assert.equal(replaced.filesChanged, 1);
    assert.equal(replaced.totalReplaced, 1);
    assert.ok(
      fs
        .readFileSync(path.join(tmp, "main.js"), "utf8")
        .includes("arkhimSpatial"),
    );
    // Secret file must remain untouched
    assert.ok(
      fs.readFileSync(path.join(tmp, ".env"), "utf8").includes("helloWorld"),
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("P0.4 Git engine supports branches, selective staging, file diffs, and commit history", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "arkhim-p0-git-"));
  try {
    await gitInit(tmp);
    await gitSetIdentity(tmp, { name: "Arkhim", email: "arkhim@example.com" });
    fs.writeFileSync(path.join(tmp, "a.js"), "const a = 1;\n", "utf8");
    fs.writeFileSync(path.join(tmp, "b.js"), "const b = 1;\n", "utf8");

    // Selective commit: commit ONLY a.js, leaving b.js untracked!
    const c1 = await gitCommit(tmp, "feat: add a.js only", ["a.js"]);
    assert.equal(c1.ok, true, c1.error || "");
    const st1 = await gitStatus(tmp);
    assert.ok(st1.changes.some((c) => c.file === "b.js"));
    assert.ok(!st1.changes.some((c) => c.file === "a.js"));

    // Create & switch branch
    const br = await gitCheckout(tmp, "feat/spatial-p0", { create: true });
    assert.equal(br.ok, true, br.error || "");
    assert.equal(br.branch, "feat/spatial-p0");

    const listBr = await gitBranches(tmp);
    assert.equal(listBr.ok, true);
    assert.ok(listBr.branches.includes("feat/spatial-p0"));

    // Modify tracked file and check file diff
    fs.writeFileSync(path.join(tmp, "a.js"), "const a = 2;\n", "utf8");
    const diff = await gitFileDiff(tmp, "a.js");
    assert.equal(diff.ok, true);
    assert.ok(diff.diff.includes("+const a = 2;"));

    // Commit history
    const log = await gitLog(tmp, 5);
    assert.equal(log.ok, true);
    assert.equal(log.commits.length, 1);
    assert.equal(log.commits[0].subject, "feat: add a.js only");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
