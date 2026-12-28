// Hardened local zero-SDK event collector (loopback HTTP with Bearer token auth,
// dotfile/secret protection, recursive Workspace FS Watcher, and live git diff).
const http = require("node:http");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { EventEmitter } = require("node:events");
const { normalizeEvent, normalizePath } = require("./classifier");

const IGNORED_SEGMENTS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  ".next",
  "out",
  "coverage",
  ".cache",
  ".turbo",
]);

const SENSITIVE_FILE_RE =
  /(^|\/)(\.env(\..+)?|\.git(\/|$)|\.npmrc|\.pypirc|id_rsa.*|id_ed25519.*|.*credentials.*|.*\.pem$|.*\.key$|.*\.p12$|.*\.pfx$)/i;

function shouldIgnore(relPath) {
  if (!relPath) return true;
  const parts = relPath.replace(/\\/g, "/").split("/");
  return parts.some(
    (p) => IGNORED_SEGMENTS.has(p) || p.endsWith(".tmp") || p.endsWith(".log"),
  );
}

function isSensitivePath(relPath) {
  const norm = String(relPath || "").replace(/\\/g, "/");
  if (!norm || norm.includes("..")) return true;
  return SENSITIVE_FILE_RE.test(norm);
}

function getGitDiff(workspaceRoot, relFile) {
  if (!workspaceRoot || !relFile) return { diff: "", added: 0, removed: 0 };
  const clean = normalizePath(relFile, workspaceRoot);
  if (!clean || clean.startsWith("..") || isSensitivePath(clean)) {
    return { diff: "", added: 0, removed: 0 };
  }
  try {
    const diff = execFileSync("git", ["diff", "--no-color", "--", clean], {
      cwd: workspaceRoot,
      encoding: "utf8",
      timeout: 2500,
      stdio: ["ignore", "pipe", "ignore"],
    });
    let added = 0;
    let removed = 0;
    for (const line of diff.split(/\r?\n/)) {
      if (line.startsWith("+") && !line.startsWith("+++")) added++;
      else if (line.startsWith("-") && !line.startsWith("---")) removed++;
    }
    return { diff: diff.slice(0, 16000), added, removed };
  } catch {
    return { diff: "", added: 0, removed: 0 };
  }
}

class MissionCollector extends EventEmitter {
  constructor({ workspaceRoot = process.cwd(), port = 4789, token } = {}) {
    super();
    this.workspaceRoot = path.resolve(workspaceRoot);
    this.requestedPort = port;
    this.token = token || crypto.randomBytes(24).toString("hex");
    this.port = null;
    this.server = null;
    this.watcher = null;
    this.debounceTimers = new Map();
    this.history = [];
    this.maxHistory = 250;
    this.liveTransitions = [];
    this.maxTransitions = 120;
    this.lastMachineState = new Map();
    this.lastMachineEmitAt = new Map();
  }

  ingest(rawEvent) {
    // Milestone P8: Edge-triggered & rate-capped handling for state_transition events
    if (
      rawEvent &&
      String(rawEvent.type || "").toLowerCase() === "state_transition"
    ) {
      const m = String(rawEvent.machine || "RuntimeFSM").slice(0, 48);
      const to = String(rawEvent.toState || "").slice(0, 48);
      const from =
        rawEvent.fromState != null && String(rawEvent.fromState).trim()
          ? String(rawEvent.fromState).slice(0, 48)
          : this.lastMachineState.get(m) || "Init";
      if (!to) return null;
      if (from === to && !rawEvent.force) return null;
      const now = performance.now();
      const lastAt = this.lastMachineEmitAt.get(m) ?? -1e9;
      if (now - lastAt < 50 && !rawEvent.force) {
        this.lastMachineState.set(m, to);
        return null;
      }
      this.lastMachineState.set(m, to);
      this.lastMachineEmitAt.set(m, now);
      const ev = normalizeEvent(
        {
          ...rawEvent,
          type: "state_transition",
          agent: rawEvent.agent || m,
          machine: m,
          fromState: from,
          toState: to,
          label: `${m}: ${from} → ${to}`,
          detail: rawEvent.trigger
            ? `${from} → ${to} (${rawEvent.trigger})`
            : `${from} → ${to}`,
          zone: rawEvent.zone || "backend",
        },
        this.workspaceRoot,
      );
      this.liveTransitions.unshift(ev);
      if (this.liveTransitions.length > this.maxTransitions) {
        this.liveTransitions.length = this.maxTransitions;
      }
      this.history.push(ev);
      if (this.history.length > this.maxHistory) this.history.shift();
      this.emit("event", ev);
      return ev;
    }

    const ev = normalizeEvent(rawEvent, this.workspaceRoot);
    this.history.push(ev);
    if (this.history.length > this.maxHistory) this.history.shift();
    this.emit("event", ev);
    return ev;
  }

  isTokenMatch(candidate) {
    const val = String(candidate || "");
    if (!val || val.length !== this.token.length) return false;
    try {
      return crypto.timingSafeEqual(
        Buffer.from(val, "utf8"),
        Buffer.from(this.token, "utf8"),
      );
    } catch {
      return false;
    }
  }

  isPreviewAuthorized(req, url) {
    const origin = String(req.headers?.origin || "");
    if (
      origin &&
      !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(origin)
    ) {
      return { ok: false, setCookie: false };
    }
    if (this.isAuthorized(req)) return { ok: true, setCookie: false };
    const queryToken = url.searchParams.get("token") || "";
    if (this.isTokenMatch(queryToken)) return { ok: true, setCookie: true };
    const cookieHeader = String(req.headers?.cookie || "");
    const match = cookieHeader.match(/(?:^|;\s*)arkhim_preview_token=([^;]+)/);
    if (match && this.isTokenMatch(decodeURIComponent(match[1]))) {
      return { ok: true, setCookie: false };
    }
    return { ok: false, setCookie: false };
  }

  isAuthorized(req) {
    const header = String(req.headers?.authorization || "");
    const expected = `Bearer ${this.token}`;
    if (header.length !== expected.length) return false;
    try {
      return crypto.timingSafeEqual(
        Buffer.from(header, "utf8"),
        Buffer.from(expected, "utf8"),
      );
    } catch {
      return false;
    }
  }

  info() {
    return {
      port: this.port,
      url: `http://127.0.0.1:${this.port}`,
      workspaceRoot: this.workspaceRoot,
      token: this.token,
    };
  }

  async start() {
    await this.startHttp();
    this.startWatcher();
    return this.info();
  }

  startHttp() {
    return new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => {
        // Strict security headers — NEVER expose wildcard CORS on loopback!
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Referrer-Policy", "no-referrer");

        const url = new URL(req.url || "/", "http://127.0.0.1");

        if (req.method === "GET" && url.pathname === "/health") {
          res.writeHead(200, { "Content-Type": "application/json" });
          return res.end(
            JSON.stringify({
              ok: true,
              service: "arkhim-mission-control",
              port: this.port,
              events: this.history.length,
            }),
          );
        }

        // Preview route serves safe static web files inside workspace only (blocks dotfiles/secrets).
        // Requires Bearer token, ?token=<sessionToken>, or SameSite=Strict preview cookie.
        if (req.method === "GET" && url.pathname.startsWith("/preview/")) {
          const auth = this.isPreviewAuthorized(req, url);
          if (!auth.ok) {
            res.writeHead(401, { "Content-Type": "text/plain" });
            return res.end("Unauthorized preview request");
          }
          const rel = decodeURIComponent(
            url.pathname.slice("/preview/".length),
          );
          const safeRel = normalizePath(rel, this.workspaceRoot);
          if (isSensitivePath(safeRel) || shouldIgnore(safeRel)) {
            res.writeHead(403, { "Content-Type": "text/plain" });
            return res.end("Forbidden path");
          }
          const full = path.resolve(this.workspaceRoot, safeRel);
          const root = path.resolve(this.workspaceRoot);
          if (
            !full.startsWith(root + path.sep) ||
            !fs.existsSync(full) ||
            fs.statSync(full).isDirectory()
          ) {
            res.writeHead(404, { "Content-Type": "text/plain" });
            return res.end("Preview file not found");
          }
          const ext = path.extname(full).toLowerCase();
          const mime =
            {
              ".html": "text/html; charset=utf-8",
              ".js": "application/javascript; charset=utf-8",
              ".mjs": "application/javascript; charset=utf-8",
              ".css": "text/css; charset=utf-8",
              ".json": "application/json; charset=utf-8",
              ".svg": "image/svg+xml",
              ".png": "image/png",
              ".jpg": "image/jpeg",
              ".webp": "image/webp",
              ".wasm": "application/wasm",
            }[ext] || "application/octet-stream";
          const headers = {
            "Content-Type": mime,
            "Cache-Control": "no-store",
          };
          if (auth.setCookie) {
            headers["Set-Cookie"] =
              `arkhim_preview_token=${encodeURIComponent(this.token)}; HttpOnly; SameSite=Strict; Path=/preview/`;
          }
          res.writeHead(200, headers);
          return fs.createReadStream(full).pipe(res);
        }

        // All API endpoints (/diff, /event) require Bearer session token
        if (!this.isAuthorized(req)) {
          res.writeHead(401, { "Content-Type": "application/json" });
          return res.end(
            JSON.stringify({
              ok: false,
              error: "UNAUTHORIZED",
              detail: "Valid Bearer token required.",
            }),
          );
        }

        if (req.method === "GET" && url.pathname === "/diff") {
          const file = url.searchParams.get("file") || "";
          if (isSensitivePath(file)) {
            res.writeHead(403, { "Content-Type": "application/json" });
            return res.end(JSON.stringify({ ok: false, error: "FORBIDDEN" }));
          }
          const result = getGitDiff(this.workspaceRoot, file);
          res.writeHead(200, { "Content-Type": "application/json" });
          return res.end(JSON.stringify({ ok: true, file, ...result }));
        }

        if (req.method === "POST" && url.pathname === "/event") {
          let body = "";
          req.on("data", (chunk) => {
            body += chunk;
            if (body.length > 512 * 1024) req.destroy();
          });
          req.on("end", () => {
            try {
              const parsed = JSON.parse(body || "{}");
              const items = Array.isArray(parsed) ? parsed : [parsed];
              const ingested = items.map((item) => this.ingest(item));
              res.writeHead(200, { "Content-Type": "application/json" });
              res.end(
                JSON.stringify({
                  ok: true,
                  count: ingested.length,
                  events: ingested,
                }),
              );
            } catch (err) {
              res.writeHead(400, { "Content-Type": "application/json" });
              res.end(
                JSON.stringify({
                  ok: false,
                  error: "INVALID_JSON",
                  detail: err.message,
                }),
              );
            }
          });
          return;
        }

        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: false, error: "NOT_FOUND" }));
      });

      const onError = (err) => {
        if (err.code === "EADDRINUSE" && this.requestedPort !== 0) {
          this.requestedPort = 0;
          server.listen(0, "127.0.0.1");
          return;
        }
        reject(err);
      };

      server.on("error", onError);
      server.listen(this.requestedPort, "127.0.0.1", () => {
        server.off("error", onError);
        const addr = server.address();
        this.port =
          typeof addr === "object" && addr ? addr.port : this.requestedPort;
        this.server = server;
        resolve();
      });
    });
  }

  startWatcher() {
    if (!fs.existsSync(this.workspaceRoot)) return;
    try {
      this.watcher = fs.watch(
        this.workspaceRoot,
        { recursive: true },
        (eventType, filename) => {
          if (!filename) return;
          const rel = normalizePath(String(filename), this.workspaceRoot);
          if (shouldIgnore(rel) || isSensitivePath(rel)) return;
          if (this.debounceTimers.has(rel)) {
            clearTimeout(this.debounceTimers.get(rel));
          }
          const timer = setTimeout(() => {
            this.debounceTimers.delete(rel);
            const full = path.join(this.workspaceRoot, rel);
            if (!fs.existsSync(full)) return;
            try {
              if (fs.statSync(full).isDirectory()) return;
            } catch {
              return;
            }
            const { diff, added, removed } = getGitDiff(
              this.workspaceRoot,
              rel,
            );
            this.ingest({
              type: "file_edit",
              agent: "Workspace Watcher",
              agentRole: "Live FS",
              file: rel,
              detail:
                added || removed
                  ? `Modified (+${added} / -${removed})`
                  : `File ${eventType}`,
              added,
              removed,
              diff,
            });
          }, 160);
          this.debounceTimers.set(rel, timer);
        },
      );
    } catch {
      this.watcher = null;
    }
  }

  getDiff(relFile) {
    return getGitDiff(this.workspaceRoot, relFile);
  }

  setWorkspace(newRoot) {
    for (const t of this.debounceTimers.values()) clearTimeout(t);
    this.debounceTimers.clear();
    if (this.watcher) {
      try {
        this.watcher.close();
      } catch {}
      this.watcher = null;
    }
    this.workspaceRoot = path.resolve(newRoot);
    fs.mkdirSync(this.workspaceRoot, { recursive: true });
    this.history = [];
    this.startWatcher();
    return this.info();
  }

  async stop() {
    for (const t of this.debounceTimers.values()) clearTimeout(t);
    this.debounceTimers.clear();
    if (this.watcher) {
      try {
        this.watcher.close();
      } catch {}
      this.watcher = null;
    }
    if (this.server) {
      await new Promise((resolve) => this.server.close(() => resolve()));
      this.server = null;
    }
  }
}

module.exports = {
  MissionCollector,
  getGitDiff,
  shouldIgnore,
  isSensitivePath,
};
