const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const {
  buildDockerRunSpec,
  validateDockerImage,
  runInDockerSandbox,
} = require("../app/mission-control/sandbox");
const { UpdateManager } = require("../app/mission-control/updater");
const { AgentHarness } = require("../app/mission-control/harness");

test("Docker sandbox spec enforces strict container hardening and blocks invalid image names", () => {
  const spec = buildDockerRunSpec({
    workspaceRoot: process.cwd(),
    command: "npm test",
    image: "node:22-alpine",
    networkNone: true,
  });
  assert.equal(spec.bin, "docker");
  assert.ok(spec.args.includes("--cap-drop=ALL"));
  assert.ok(spec.args.includes("--security-opt=no-new-privileges"));
  assert.ok(spec.args.includes("--network=none"));
  assert.ok(spec.args.includes("--memory=512m"));
  assert.ok(spec.args.includes("--pids-limit=128"));
  assert.ok(spec.args.includes("node:22-alpine"));

  assert.throws(
    () => validateDockerImage("node:22; rm -rf /"),
    /INVALID_DOCKER_IMAGE/,
  );
  assert.throws(() => validateDockerImage("$(whoami)"), /INVALID_DOCKER_IMAGE/);
});

test("AgentHarness run_command routes through Docker sandbox when enabled and fails closed when daemon is offline", async () => {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "arkhim-docker-"));
  let capturedBin = null;
  let capturedArgs = null;

  const mockExecOk = (bin, args, _opts, cb) => {
    capturedBin = bin;
    capturedArgs = args;
    cb(null, "hello-from-container\n", "");
  };

  const harness = new AgentHarness({
    workspaceRoot: ws,
    dockerExecImpl: mockExecOk,
  });
  harness.configure({
    dockerSandbox: true,
    dockerImage: "node:22-alpine",
    dockerNetworkNone: true,
  });

  const okRes = await harness.executeTool("run_command", {
    command: "node -v",
  });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.sandboxed, true);
  assert.equal(capturedBin, "docker");
  assert.ok(capturedArgs.includes("--network=none"));
  assert.ok(okRes.stdout.includes("hello-from-container"));

  // Fail-closed test: if Docker daemon is offline, must return error and NOT run on host
  const failRes = await runInDockerSandbox({
    workspaceRoot: ws,
    command: "echo hi",
    execFileImpl: (_bin, _args, _opts, cb) => {
      const err = new Error("pipe/docker_engine not found");
      err.code = 1;
      cb(err, "", "error during connect: is the docker daemon running?");
    },
  });
  assert.equal(failRes.ok, false);
  assert.equal(failRes.sandboxed, true);
  assert.equal(failRes.error, "DOCKER_SANDBOX_UNAVAILABLE");
  assert.ok(failRes.stderr.includes("Fail-closed"));

  fs.rmSync(ws, { recursive: true, force: true });
});

test("UpdateManager handles full packaged update lifecycle and degrades cleanly in dev mode", async () => {
  // Dev mode (unpacked)
  const devMgr = new UpdateManager({ appRef: { isPackaged: false } });
  assert.equal(devMgr.getState().status, "dev-mode");
  const devCheck = await devMgr.checkForUpdates();
  assert.equal(devCheck.ok, true);
  assert.equal(devCheck.status, "dev-mode");
  assert.equal(devMgr.quitAndInstall().ok, false);

  // Packaged mode with mock electron-updater
  const mockUpdater = new EventEmitter();
  let installCalled = false;
  mockUpdater.checkForUpdates = async () => {
    mockUpdater.emit("checking-for-update");
    mockUpdater.emit("update-available", { version: "1.2.0" });
  };
  mockUpdater.downloadUpdate = async () => {
    mockUpdater.emit("download-progress", { percent: 65 });
    mockUpdater.emit("update-downloaded", { version: "1.2.0" });
  };
  mockUpdater.quitAndInstall = () => {
    installCalled = true;
  };

  const prodMgr = new UpdateManager({
    appRef: { isPackaged: true },
    autoUpdaterOverride: mockUpdater,
  });
  await prodMgr.checkForUpdates();
  assert.equal(prodMgr.getState().status, "available");
  assert.equal(prodMgr.getState().availableVersion, "1.2.0");

  await prodMgr.downloadUpdate();
  assert.equal(prodMgr.getState().status, "downloaded");
  assert.equal(prodMgr.getState().progressPct, 100);

  const inst = prodMgr.quitAndInstall();
  assert.equal(inst.ok, true);
  assert.equal(installCalled, true);
});

test("Packaging config & GitHub release workflow include updater publish and Windows SHA-256 signing hooks", () => {
  const builderCfg = JSON.parse(
    fs.readFileSync(
      path.join(__dirname, "..", "packaging", "arkhim-dive-builder.json"),
      "utf8",
    ),
  );
  assert.ok(Array.isArray(builderCfg.publish) && builderCfg.publish.length > 0);
  assert.equal(builderCfg.publish[0].provider, "github");
  assert.deepEqual(builderCfg.win.signtoolOptions.signingHashAlgorithms, [
    "sha256",
  ]);
  assert.ok(
    builderCfg.win.signtoolOptions.rfc3161TimeStampServer.includes("timestamp"),
  );

  const wf = fs.readFileSync(
    path.join(__dirname, "..", ".github", "workflows", "release-win.yml"),
    "utf8",
  );
  assert.ok(wf.includes("WIN_CSC_LINK"));
  assert.ok(wf.includes("latest.yml"));
  assert.ok(wf.includes("npm run test:e2e"));
});
