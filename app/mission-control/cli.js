#!/usr/bin/env node
// Direct CLI launcher for Arkhim Dive Spatial Mission Control.
// Usage: arkhim-dive [workspacePath] [--demo]
const path = require("node:path");
const { spawn } = require("node:child_process");

const electronBin = require("electron");
const entry = path.join(__dirname, "..", "..", "scripts", "mission-control.js");
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

const child = spawn(electronBin, [entry, ...process.argv.slice(2)], {
  env,
  stdio: "inherit",
});
child.on("exit", (code) => {
  process.exitCode = code ?? 0;
});
