#!/usr/bin/env node
// Direct CLI launcher for Arkhim Dive Spatial Mission Control.
// Usage:
//   arkhim-dive [workspacePath] [--demo]
//   arkhim-dive run --task "..." [--workspace <dir>] [--sandbox docker|host] [--verify full|syntax|none] [--allow-path <prefix>] [--max-cost <usd>] [--worktree] [--evidence <dir>]
const path = require("node:path");
const { spawn } = require("node:child_process");

const rawArgs = process.argv.slice(2);

if (rawArgs[0] === "run") {
  const { parseHeadlessArgs, runHeadlessTask } = require("./headless");
  const parsed = parseHeadlessArgs(rawArgs.slice(1));
  if (!parsed.task) {
    console.error(
      'Usage: arkhim-dive run --task "<prompt>" [--workspace <dir>] [--sandbox docker|host] [--verify full|syntax|none] [--allow-path <prefix>] [--max-cost <usd>] [--worktree]',
    );
    process.exit(2);
  }
  runHeadlessTask({
    task: parsed.task,
    workspaceRoot: parsed.workspace,
    worktree: parsed.worktree,
    evidenceDir: parsed.evidenceDir,
    model: parsed.model,
    backend: parsed.backend,
    capabilities: {
      sandbox: parsed.sandbox,
      verify: parsed.verify,
      maxCostUsd: parsed.maxCostUsd,
      allowedWritePaths: parsed.allowedWritePaths,
      allowShell: parsed.allowShell,
      networkNone: parsed.networkNone,
    },
  })
    .then((result) => {
      console.log(
        JSON.stringify(
          {
            ok: result.ok,
            runId: result.runId,
            branch: result.branch,
            evidenceFile: result.evidenceFile,
            replayFile: result.replayFile,
            dodOk: result.evidence?.dodReport?.ok ?? true,
            costUsd: result.evidence?.usage?.costUsd ?? 0,
          },
          null,
          2,
        ),
      );
      process.exitCode = result.ok ? 0 : 1;
    })
    .catch((err) => {
      console.error(err?.message || String(err));
      process.exitCode = 1;
    });
} else {
  const electronBin = require("electron");
  const entry = path.join(
    __dirname,
    "..",
    "..",
    "scripts",
    "mission-control.js",
  );
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;

  const child = spawn(electronBin, [entry, ...rawArgs], {
    env,
    stdio: "inherit",
  });
  child.on("exit", (code) => {
    process.exitCode = code ?? 0;
  });
}
