// ARKHIM Structured Runtime Logger & Hash-Chained Policy Audit Trail
// Never logs API keys, Bearer tokens, or .env secrets.
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");

const SECRET_RE =
  /(sk-or-v1-[A-Za-z0-9_-]{8,}|sk-[A-Za-z0-9_-]{16,}|arkhim_[A-Za-z0-9_-]{8,}|Bearer\s+[A-Za-z0-9._-]{12,})/gi;

function redactSecrets(input) {
  if (typeof input === "string") {
    return input.replace(SECRET_RE, "[REDACTED]");
  }
  if (input && typeof input === "object") {
    try {
      return JSON.parse(JSON.stringify(input).replace(SECRET_RE, "[REDACTED]"));
    } catch {
      return {};
    }
  }
  return input;
}

function defaultLogDir() {
  try {
    const { app } = require("electron");
    if (app && typeof app.getPath === "function") {
      return path.join(
        app.getPath("userData"),
        "arkhim-mission-control",
        "logs",
      );
    }
  } catch {}
  return path.join(os.homedir(), ".arkhim-dive", "logs");
}

class RuntimeLogger {
  constructor({ dir = defaultLogDir(), maxBytes = 512 * 1024 } = {}) {
    this.dir = dir;
    this.maxBytes = maxBytes;
    this.runtimeFile = path.join(dir, "runtime.jsonl");
    this.auditFile = path.join(dir, "policy-audit.jsonl");
    this.lastAuditHash = this.loadLastAuditHash();
  }

  ensureDir() {
    fs.mkdirSync(this.dir, { recursive: true });
  }

  rotateIfNeeded(file) {
    try {
      if (!fs.existsSync(file)) return;
      const st = fs.statSync(file);
      if (st.size >= this.maxBytes) {
        const bak = `${file}.1`;
        if (fs.existsSync(bak)) fs.unlinkSync(bak);
        fs.renameSync(file, bak);
      }
    } catch {}
  }

  log(level, event, meta = {}) {
    try {
      this.ensureDir();
      this.rotateIfNeeded(this.runtimeFile);
      const entry = {
        ts: new Date().toISOString(),
        level: String(level || "info"),
        event: String(event || "log"),
        meta: redactSecrets(meta),
      };
      fs.appendFileSync(this.runtimeFile, JSON.stringify(entry) + "\n", {
        encoding: "utf8",
        mode: 0o600,
      });
      return entry;
    } catch {
      return null;
    }
  }

  loadLastAuditHash() {
    try {
      if (!fs.existsSync(this.auditFile)) return "GENESIS";
      const lines = fs
        .readFileSync(this.auditFile, "utf8")
        .trim()
        .split(/\r?\n/)
        .filter(Boolean);
      if (!lines.length) return "GENESIS";
      const last = JSON.parse(lines[lines.length - 1]);
      return last?.hash || "GENESIS";
    } catch {
      return "GENESIS";
    }
  }

  recordPolicyAudit({ agent, action, detail, decision, workspaceRoot } = {}) {
    try {
      this.ensureDir();
      const payload = {
        ts: new Date().toISOString(),
        agent: String(agent || "Agent"),
        action: redactSecrets(String(action || "")).slice(0, 120),
        detail: redactSecrets(String(detail || "")).slice(0, 240),
        decision: String(decision || "blocked"),
        workspace: workspaceRoot ? path.basename(String(workspaceRoot)) : "",
        prevHash: this.lastAuditHash,
      };
      const hash = crypto
        .createHash("sha256")
        .update(JSON.stringify(payload))
        .digest("hex");
      const record = { ...payload, hash };
      this.lastAuditHash = hash;
      fs.appendFileSync(this.auditFile, JSON.stringify(record) + "\n", {
        encoding: "utf8",
        mode: 0o600,
      });
      return record;
    } catch {
      return null;
    }
  }

  verifyAuditChain() {
    try {
      if (!fs.existsSync(this.auditFile)) {
        return { ok: true, count: 0, intact: true };
      }
      const lines = fs
        .readFileSync(this.auditFile, "utf8")
        .trim()
        .split(/\r?\n/)
        .filter(Boolean);
      let expectedPrev = "GENESIS";
      for (let i = 0; i < lines.length; i++) {
        const rec = JSON.parse(lines[i]);
        if (rec.prevHash !== expectedPrev) {
          return { ok: false, count: lines.length, intact: false, brokenAt: i };
        }
        const { hash, ...body } = rec;
        const computed = crypto
          .createHash("sha256")
          .update(JSON.stringify(body))
          .digest("hex");
        if (computed !== hash) {
          return { ok: false, count: lines.length, intact: false, brokenAt: i };
        }
        expectedPrev = hash;
      }
      return { ok: true, count: lines.length, intact: true };
    } catch (err) {
      return { ok: false, intact: false, error: err?.message || "READ_ERROR" };
    }
  }

  recentLogs(limit = 30) {
    try {
      if (!fs.existsSync(this.runtimeFile)) return [];
      return fs
        .readFileSync(this.runtimeFile, "utf8")
        .trim()
        .split(/\r?\n/)
        .filter(Boolean)
        .slice(-limit)
        .map((l) => {
          try {
            return JSON.parse(l);
          } catch {
            return null;
          }
        })
        .filter(Boolean);
    } catch {
      return [];
    }
  }
}

module.exports = { RuntimeLogger, redactSecrets };
