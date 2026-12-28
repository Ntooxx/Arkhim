// ARKHIM Fail-Closed Docker Container Sandbox for Agent Shell Execution
// Isolates workspace shell commands with --cap-drop=ALL, --security-opt=no-new-privileges,
// memory/CPU/PID caps, optional --network=none air-gap, and sanitized host env.
const path = require("node:path");
const { execFile } = require("node:child_process");
const { buildSanitizedChildEnv } = require("./harness-tools");

const DEFAULT_DOCKER_IMAGE = "node:22-alpine";
const ALLOWED_DOCKER_IMAGE_RE = /^[A-Za-z0-9][A-Za-z0-9._/:@-]{1,120}$/;

function validateDockerImage(image) {
  const clean = String(image || DEFAULT_DOCKER_IMAGE).trim();
  if (!ALLOWED_DOCKER_IMAGE_RE.test(clean)) {
    throw new Error("INVALID_DOCKER_IMAGE");
  }
  return clean;
}

function buildDockerRunSpec({
  workspaceRoot,
  command,
  image = DEFAULT_DOCKER_IMAGE,
  networkNone = true,
  memoryLimit = "512m",
  cpuLimit = "1",
  pidsLimit = 128,
} = {}) {
  const cleanImage = validateDockerImage(image);
  const absRoot = path.resolve(workspaceRoot || process.cwd());
  const args = [
    "run",
    "--rm",
    "--init",
    "--cap-drop=ALL",
    "--security-opt=no-new-privileges",
    `--pids-limit=${Math.max(16, Math.min(512, Number(pidsLimit) || 128))}`,
    `--memory=${String(memoryLimit || "512m")}`,
    `--cpus=${String(cpuLimit || "1")}`,
  ];
  if (networkNone !== false) {
    args.push("--network=none");
  }
  args.push(
    "-v",
    `${absRoot}:/workspace`,
    "-w",
    "/workspace",
    cleanImage,
    "sh",
    "-c",
    String(command || ""),
  );
  return {
    bin: "docker",
    args,
    image: cleanImage,
    networkNone: networkNone !== false,
  };
}

async function detectDocker({ execFileImpl = execFile } = {}) {
  return await new Promise((resolve) => {
    try {
      execFileImpl(
        "docker",
        ["info", "--format", "{{.ServerVersion}}"],
        { timeout: 3500, maxBuffer: 64 * 1024, env: buildSanitizedChildEnv() },
        (err, stdout, stderr) => {
          const ver = String(stdout || "").trim();
          if (err || !ver) {
            resolve({
              ok: false,
              available: false,
              version: "",
              detail: String(
                stderr || err?.message || "Docker daemon not running",
              )
                .trim()
                .slice(0, 180),
            });
            return;
          }
          resolve({
            ok: true,
            available: true,
            version: ver,
            detail: `Docker Engine ${ver} ready`,
          });
        },
      );
    } catch (err) {
      resolve({
        ok: false,
        available: false,
        version: "",
        detail: err?.message || "Docker CLI not installed",
      });
    }
  });
}

async function runInDockerSandbox({
  workspaceRoot,
  command,
  image = DEFAULT_DOCKER_IMAGE,
  networkNone = true,
  timeoutMs = 30000,
  execFileImpl = execFile,
} = {}) {
  let spec;
  try {
    spec = buildDockerRunSpec({ workspaceRoot, command, image, networkNone });
  } catch (err) {
    return {
      ok: false,
      sandboxed: true,
      code: -1,
      error: err?.message || "INVALID_DOCKER_IMAGE",
      stdout: "",
      stderr: "Blocked: invalid Docker sandbox image name.",
    };
  }

  return await new Promise((resolve) => {
    try {
      execFileImpl(
        spec.bin,
        spec.args,
        {
          cwd: path.resolve(workspaceRoot || process.cwd()),
          env: buildSanitizedChildEnv(),
          timeout: Math.min(60000, Math.max(3000, Number(timeoutMs) || 30000)),
          maxBuffer: 512 * 1024,
        },
        (err, stdout, stderr) => {
          const errStr = String(stderr || err?.message || "");
          const daemonDown =
            Boolean(err) &&
            /cannot connect|is the docker daemon running|enoent|pipe\/docker_engine/i.test(
              errStr,
            );
          resolve({
            ok: !err,
            sandboxed: true,
            image: spec.image,
            networkNone: spec.networkNone,
            code: err?.code ?? 0,
            error: daemonDown ? "DOCKER_SANDBOX_UNAVAILABLE" : undefined,
            stdout: String(stdout || "").slice(0, 6000),
            stderr: daemonDown
              ? `Fail-closed: Docker sandbox is enabled, but Docker daemon is unavailable (${errStr.slice(0, 180)}). Start Docker Desktop or disable Docker Sandbox in Runtime settings.`
              : String(stderr || "").slice(0, 3000),
          });
        },
      );
    } catch (err) {
      resolve({
        ok: false,
        sandboxed: true,
        image: spec.image,
        code: -1,
        error: "DOCKER_SANDBOX_UNAVAILABLE",
        stdout: "",
        stderr: err?.message || "Failed to spawn Docker container",
      });
    }
  });
}

function buildDockerServerSpec({
  workspaceRoot,
  command,
  readyUrl = "http://127.0.0.1:3000",
  image = DEFAULT_DOCKER_IMAGE,
  memoryLimit = "512m",
  cpuLimit = "1",
  pidsLimit = 128,
} = {}) {
  const cleanImage = validateDockerImage(image);
  const absRoot = path.resolve(workspaceRoot || process.cwd());
  let port = 3000;
  try {
    const parsed = new URL(String(readyUrl || "http://127.0.0.1:3000"));
    port = Number(parsed.port) || (parsed.protocol === "https:" ? 443 : 80);
  } catch {}
  const args = [
    "run",
    "--rm",
    "--init",
    "--cap-drop=ALL",
    "--security-opt=no-new-privileges",
    `--pids-limit=${Math.max(16, Math.min(512, Number(pidsLimit) || 128))}`,
    `--memory=${String(memoryLimit || "512m")}`,
    `--cpus=${String(cpuLimit || "1")}`,
    "-p",
    `127.0.0.1:${port}:${port}`,
    "-v",
    `${absRoot}:/workspace`,
    "-w",
    "/workspace",
    cleanImage,
    "sh",
    "-c",
    String(command || ""),
  ];
  return {
    bin: "docker",
    args,
    image: cleanImage,
    port,
  };
}

module.exports = {
  DEFAULT_DOCKER_IMAGE,
  validateDockerImage,
  buildDockerRunSpec,
  buildDockerServerSpec,
  detectDocker,
  runInDockerSandbox,
};
