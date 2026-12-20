// ARKHIM Integrated Interactive Terminal Manager (P0.1)
// Spawns persistent workspace shells with sanitized environment and clean process-tree teardown.
const { spawn } = require("node:child_process");
const EventEmitter = require("node:events");
const path = require("node:path");
const { buildSanitizedChildEnv } = require("./harness-tools");

function killTree(pid) {
  if (!pid) return;
  if (process.platform === "win32") {
    try {
      const tk = spawn("taskkill", ["/PID", String(pid), "/T", "/F"], {
        windowsHide: true,
        stdio: "ignore",
      });
      tk.on("error", () => {});
      tk.unref();
    } catch {}
  } else {
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      try {
        process.kill(pid, "SIGKILL");
      } catch {}
    }
  }
}

class TerminalManager extends EventEmitter {
  constructor(workspaceRoot) {
    super();
    this.workspaceRoot = path.resolve(workspaceRoot || process.cwd());
    this.sessions = new Map();
    this.counter = 0;
  }

  setWorkspace(dir) {
    this.workspaceRoot = path.resolve(dir || process.cwd());
  }

  create(cwdOverride) {
    const id = `term_${++this.counter}`;
    const cwd = path.resolve(cwdOverride || this.workspaceRoot);
    const isWin = process.platform === "win32";
    const shell = isWin ? "powershell.exe" : process.env.SHELL || "/bin/bash";
    const args = isWin
      ? ["-NoLogo", "-NoProfile", "-NoExit", "-Command", "-"]
      : [];

    const child = spawn(shell, args, {
      cwd,
      env: buildSanitizedChildEnv(process.env),
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });

    const session = {
      id,
      cwd,
      pid: child.pid,
      shell: path.basename(shell),
      child,
      createdAt: Date.now(),
      alive: true,
    };
    this.sessions.set(id, session);

    const onData = (stream) => (chunk) => {
      const text = chunk.toString("utf8");
      this.emit("data", { id, stream, text });
    };
    child.stdout.on("data", onData("stdout"));
    child.stderr.on("data", onData("stderr"));
    child.on("close", (code) => {
      session.alive = false;
      this.sessions.delete(id);
      this.emit("exit", { id, code: code ?? 0 });
    });
    child.on("error", (err) => {
      this.emit("data", {
        id,
        stream: "stderr",
        text: `[terminal error] ${err.message}\n`,
      });
    });

    return {
      ok: true,
      id,
      cwd,
      pid: child.pid,
      shell: session.shell,
    };
  }

  write(id, input) {
    const session = this.sessions.get(id);
    if (!session || !session.alive) {
      return { ok: false, error: "TERMINAL_NOT_FOUND" };
    }
    const text = String(input ?? "");
    const payload = text.endsWith("\n") ? text : `${text}\n`;
    try {
      session.child.stdin.write(payload);
      return { ok: true, id };
    } catch (err) {
      return { ok: false, error: err.message || "WRITE_FAILED" };
    }
  }

  kill(id) {
    const session = this.sessions.get(id);
    if (!session) return { ok: false, error: "TERMINAL_NOT_FOUND" };
    session.alive = false;
    this.sessions.delete(id);
    try {
      session.child.stdin?.end();
    } catch {}
    try {
      session.child.stdout?.destroy();
    } catch {}
    try {
      session.child.stderr?.destroy();
    } catch {}
    try {
      session.child.kill();
    } catch {}
    try {
      session.child.unref();
    } catch {}
    killTree(session.pid);
    return { ok: true, id };
  }

  list() {
    return Array.from(this.sessions.values()).map((s) => ({
      id: s.id,
      cwd: s.cwd,
      pid: s.pid,
      shell: s.shell,
      alive: s.alive,
    }));
  }

  closeAll() {
    for (const id of Array.from(this.sessions.keys())) {
      this.kill(id);
    }
  }
}

module.exports = { TerminalManager };
