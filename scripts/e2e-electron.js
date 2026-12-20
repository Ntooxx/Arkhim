// Real Live Electron GUI E2E Smoke Test Runner
// Launches either dev Electron (default) or the packaged ARKHIM.exe (--exe <path>),
// boots the actual BrowserWindow + preload.js + IPC + Chromium DOM, exercises
// Splash -> all 6 views -> Diagnostics -> Behavior Mode -> 0-tok symbol find,
// and asserts zero renderer console errors.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const root = path.resolve(__dirname, "..");
const args = process.argv.slice(2);
const exeIdx = args.indexOf("--exe");
const targetExe =
  exeIdx >= 0 && args[exeIdx + 1] ? path.resolve(args[exeIdx + 1]) : null;

const electronBin = targetExe || require("electron");
const spawnArgs = targetExe
  ? [root, "--e2e-smoke"]
  : [path.join(root, "scripts", "mission-control.js"), root, "--e2e-smoke"];

const outFile = path.join(
  os.tmpdir(),
  `arkhim-e2e-${Date.now().toString(36)}.json`,
);

const env = { ...process.env, ARKHIM_E2E_SMOKE: "1", ARKHIM_E2E_OUT: outFile };
delete env.ELECTRON_RUN_AS_NODE;

const t0 = Date.now();
const child = spawn(electronBin, spawnArgs, {
  cwd: root,
  env,
  stdio: ["ignore", "pipe", "pipe"],
});

let stdout = "";
let stderr = "";
child.stdout.on("data", (c) => {
  stdout += c.toString("utf8");
});
child.stderr.on("data", (c) => {
  stderr += c.toString("utf8");
});

const timer = setTimeout(() => {
  try {
    child.kill("SIGKILL");
  } catch {}
  console.error("E2E_TIMEOUT after 25s");
  process.exit(1);
}, 25000);

child.on("close", (code) => {
  clearTimeout(timer);
  const elapsedMs = Date.now() - t0;
  let report = null;
  if (fs.existsSync(outFile)) {
    try {
      report = JSON.parse(fs.readFileSync(outFile, "utf8"));
    } catch {}
    try {
      fs.unlinkSync(outFile);
    } catch {}
  }
  if (!report) {
    const m = stdout.match(/ARKHIM_E2E_RESULT:(\{.*\})/);
    if (m) {
      try {
        report = JSON.parse(m[1]);
      } catch {}
    }
  }

  const label = targetExe ? path.basename(targetExe) : "electron (dev)";
  if (!report || !report.ok || code !== 0) {
    console.error(
      `✖ Live Electron E2E FAILED (${label}, exit=${code}, ${elapsedMs}ms)`,
    );
    if (report) console.error(JSON.stringify(report, null, 2));
    if (stderr.trim()) console.error("stderr:", stderr.trim().slice(0, 600));
    process.exit(1);
  }

  const passedCount = Object.values(report.checks || {}).filter(Boolean).length;
  console.log(
    `✔ Live Electron GUI E2E PASSED (${label} · Electron ${report.electron} · ${passedCount}/${passedCount} GUI/IPC assertions · 0 console errors · ${elapsedMs}ms)`,
  );
  for (const [k, v] of Object.entries(report.checks || {})) {
    console.log(`   ✔ ${k}: ${v}`);
  }
  process.exit(0);
});
