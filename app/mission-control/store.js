// Encrypted persistent settings & API key store for Arkhim Dive Mission Control.
// Uses Electron safeStorage (Windows DPAPI / macOS Keychain / Linux libsecret)
// when available so API keys never touch disk in plaintext.
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");

function defaultConfigDir() {
  try {
    const { app } = require("electron");
    if (app && typeof app.getPath === "function") {
      return path.join(app.getPath("userData"), "arkhim-mission-control");
    }
  } catch {}
  return path.join(os.homedir(), ".arkhim-dive");
}

function getSafeStorage() {
  try {
    const { safeStorage } = require("electron");
    if (safeStorage && safeStorage.isEncryptionAvailable?.()) {
      return safeStorage;
    }
  } catch {}
  return null;
}

class MissionStore {
  constructor({ dir = defaultConfigDir(), safeStorageOverride } = {}) {
    this.dir = dir;
    this.file = path.join(dir, "config.json");
    this.safeStorageOverride = safeStorageOverride;
    this.data = this.load();
  }

  storage() {
    if (this.safeStorageOverride !== undefined) return this.safeStorageOverride;
    return getSafeStorage();
  }

  load() {
    try {
      if (!fs.existsSync(this.file)) return this.defaults();
      const raw = JSON.parse(fs.readFileSync(this.file, "utf8"));
      return { ...this.defaults(), ...raw };
    } catch {
      return this.defaults();
    }
  }

  defaults() {
    return {
      version: 1,
      backend: "openrouter",
      model: "google/gemini-2.5-flash",
      arkhimChoice: "custom",
      arkhimCloudUrl: "https://api.arkhim.dev/v1",
      maxRunSpendUsd: 0.3,
      localBaseUrl: "http://127.0.0.1:11434/v1",
      enabledSkills: ["visual-craft"],
      maxTurns: 14,
      reasoningEffort: "medium",
      temperature: 0.7,
      maxTokens: 16000,
      memoryEnabled: true,
      autoVerify: true,
      dockerSandbox: false,
      dockerImage: "node:22-alpine",
      dockerNetworkNone: true,
      concurrencyLimit: 3,
      projectsBaseDir: "",
      encryptedApiKey: null,
      fallbackApiKeyObfuscated: null,
      recentProjects: [],
    };
  }

  save() {
    fs.mkdirSync(this.dir, { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), {
      encoding: "utf8",
      mode: 0o600,
    });
    fs.renameSync(tmp, this.file);
  }

  setApiKey(plainKey) {
    const clean = String(plainKey || "").trim();
    if (!clean) {
      this.data.encryptedApiKey = null;
      this.data.fallbackApiKeyObfuscated = null;
      this.save();
      return { encrypted: false, saved: false };
    }
    const ss = this.storage();
    if (ss) {
      const buf = ss.encryptString(clean);
      this.data.encryptedApiKey = buf.toString("base64");
      this.data.fallbackApiKeyObfuscated = null;
      this.save();
      return { encrypted: true, saved: true };
    }
    // Headless Node fallback (non-Electron test environment)
    this.data.fallbackApiKeyObfuscated = Buffer.from(clean, "utf8").toString(
      "base64",
    );
    this.data.encryptedApiKey = null;
    this.save();
    return { encrypted: false, saved: true };
  }

  getApiKey() {
    if (this.data.encryptedApiKey) {
      const ss = this.storage();
      if (ss) {
        try {
          return ss.decryptString(
            Buffer.from(this.data.encryptedApiKey, "base64"),
          );
        } catch {
          return "";
        }
      }
    }
    if (this.data.fallbackApiKeyObfuscated) {
      try {
        return Buffer.from(
          this.data.fallbackApiKeyObfuscated,
          "base64",
        ).toString("utf8");
      } catch {
        return "";
      }
    }
    return process.env.OPENROUTER_API_KEY || "";
  }

  getMaskedApiKey() {
    const raw = this.getApiKey();
    if (!raw) return "";
    if (raw.length <= 10) return "Saved: ••••";
    return `Saved: ${raw.slice(0, 6)}...${raw.slice(-4)}`;
  }

  setPreferences({
    backend,
    model,
    arkhimChoice,
    arkhimCloudUrl,
    maxRunSpendUsd,
    localBaseUrl,
    enabledSkills,
    maxTurns,
    reasoningEffort,
    temperature,
    maxTokens,
    memoryEnabled,
    autoVerify,
    dodEnabled,
    dockerSandbox,
    dockerImage,
    dockerNetworkNone,
    concurrencyLimit,
    projectsBaseDir,
  } = {}) {
    if (["openrouter", "arkhim", "local", "claude", "codex"].includes(backend))
      this.data.backend = backend;
    if (typeof model === "string" && model.trim())
      this.data.model = model.trim();
    if (["auto", "eco", "balanced", "high", "custom"].includes(arkhimChoice))
      this.data.arkhimChoice = arkhimChoice;
    if (typeof arkhimCloudUrl === "string" && arkhimCloudUrl.trim())
      this.data.arkhimCloudUrl = arkhimCloudUrl.trim().replace(/\/+$/, "");
    if (Number.isFinite(Number(maxRunSpendUsd))) {
      this.data.maxRunSpendUsd = Math.min(
        25,
        Math.max(0.05, Math.round(Number(maxRunSpendUsd) * 100) / 100),
      );
    }
    if (typeof localBaseUrl === "string" && localBaseUrl.trim())
      this.data.localBaseUrl = localBaseUrl.trim().replace(/\/+$/, "");
    if (Array.isArray(enabledSkills))
      this.data.enabledSkills = enabledSkills.slice(0, 30);
    if (Number.isFinite(Number(maxTurns))) {
      this.data.maxTurns = Math.min(
        30,
        Math.max(4, Math.round(Number(maxTurns))),
      );
    }
    if (["off", "low", "medium", "high"].includes(reasoningEffort)) {
      this.data.reasoningEffort = reasoningEffort;
    }
    if (Number.isFinite(Number(temperature))) {
      this.data.temperature = Math.min(
        2,
        Math.max(0, Math.round(Number(temperature) * 100) / 100),
      );
    }
    if (Number.isFinite(Number(maxTokens))) {
      this.data.maxTokens = Math.min(
        64000,
        Math.max(1024, Math.round(Number(maxTokens))),
      );
    }
    if (typeof memoryEnabled === "boolean") {
      this.data.memoryEnabled = memoryEnabled;
    }
    if (typeof autoVerify === "boolean") {
      this.data.autoVerify = autoVerify;
    }
    if (typeof dodEnabled === "boolean") {
      this.data.dodEnabled = dodEnabled;
    }
    if (typeof dockerSandbox === "boolean") {
      this.data.dockerSandbox = dockerSandbox;
    }
    if (typeof dockerImage === "string" && dockerImage.trim()) {
      this.data.dockerImage = dockerImage.trim();
    }
    if (typeof dockerNetworkNone === "boolean") {
      this.data.dockerNetworkNone = dockerNetworkNone;
    }
    if (Number.isFinite(Number(concurrencyLimit))) {
      this.data.concurrencyLimit = Math.min(
        6,
        Math.max(1, Math.round(Number(concurrencyLimit))),
      );
    }
    if (typeof projectsBaseDir === "string" && projectsBaseDir.trim()) {
      this.data.projectsBaseDir = path.resolve(projectsBaseDir.trim());
    }
    this.save();
  }

  getPreferences() {
    return {
      backend: this.data.backend || "openrouter",
      model: this.data.model || "google/gemini-2.5-flash",
      arkhimChoice: this.data.arkhimChoice || "auto",
      arkhimCloudUrl: this.data.arkhimCloudUrl || "https://api.arkhim.dev/v1",
      maxRunSpendUsd: Number.isFinite(Number(this.data.maxRunSpendUsd))
        ? Number(this.data.maxRunSpendUsd)
        : 0.3,
      localBaseUrl: this.data.localBaseUrl || "http://127.0.0.1:11434/v1",
      enabledSkills: Array.isArray(this.data.enabledSkills)
        ? this.data.enabledSkills
        : ["visual-craft"],
      maxTurns: Number.isFinite(Number(this.data.maxTurns))
        ? Number(this.data.maxTurns)
        : 14,
      reasoningEffort: ["off", "low", "medium", "high"].includes(
        this.data.reasoningEffort,
      )
        ? this.data.reasoningEffort
        : "medium",
      temperature: Number.isFinite(Number(this.data.temperature))
        ? Number(this.data.temperature)
        : 0.7,
      maxTokens: Number.isFinite(Number(this.data.maxTokens))
        ? Number(this.data.maxTokens)
        : 16000,
      memoryEnabled: this.data.memoryEnabled !== false,
      autoVerify: this.data.autoVerify !== false,
      dodEnabled: this.data.dodEnabled !== false,
      dockerSandbox: Boolean(this.data.dockerSandbox),
      dockerImage: this.data.dockerImage || "node:22-alpine",
      dockerNetworkNone: this.data.dockerNetworkNone !== false,
      concurrencyLimit: Number.isFinite(Number(this.data.concurrencyLimit))
        ? Number(this.data.concurrencyLimit)
        : 3,
      projectsBaseDir:
        this.data.projectsBaseDir || path.join(os.homedir(), "ArkhimProjects"),
      recentProjects: Array.isArray(this.data.recentProjects)
        ? this.data.recentProjects
        : [],
    };
  }

  addRecentProject(projectPath) {
    const resolved = path.resolve(projectPath);
    const name = path.basename(resolved) || resolved;
    const list = (this.data.recentProjects || []).filter(
      (p) => p.path !== resolved,
    );
    list.unshift({ name, path: resolved, lastOpened: Date.now() });
    this.data.recentProjects = list.slice(0, 10);
    this.save();
    return this.data.recentProjects;
  }

  chatFileFor(workspaceRoot) {
    const hash = crypto
      .createHash("sha256")
      .update(path.resolve(workspaceRoot || "").toLowerCase())
      .digest("hex")
      .slice(0, 16);
    return path.join(this.dir, "chats", `${hash}.json`);
  }

  loadChat(workspaceRoot) {
    try {
      const f = this.chatFileFor(workspaceRoot);
      if (!fs.existsSync(f)) return [];
      const parsed = JSON.parse(fs.readFileSync(f, "utf8"));
      return Array.isArray(parsed) ? parsed.slice(-40) : [];
    } catch {
      return [];
    }
  }

  saveChat(workspaceRoot, entries = []) {
    try {
      const f = this.chatFileFor(workspaceRoot);
      fs.mkdirSync(path.dirname(f), { recursive: true });
      const clean = (Array.isArray(entries) ? entries : [])
        .filter((e) => e && (e.role === "user" || e.role === "assistant"))
        .map((e) => ({
          role: e.role,
          text: String(e.text || "").slice(0, 8000),
          ts: Number(e.ts) || Date.now(),
        }))
        .slice(-40);
      const tmp = `${f}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(clean, null, 2), {
        encoding: "utf8",
        mode: 0o600,
      });
      fs.renameSync(tmp, f);
    } catch {}
  }

  clearChat(workspaceRoot) {
    try {
      const f = this.chatFileFor(workspaceRoot);
      if (fs.existsSync(f)) fs.unlinkSync(f);
    } catch {}
  }

  getMemoryStats() {
    const chatsDir = path.join(this.dir, "chats");
    let totalBytes = 0;
    let totalRecords = 0;
    const recentRecords = [];
    const sessions = [];
    try {
      if (fs.existsSync(chatsDir)) {
        const files = fs
          .readdirSync(chatsDir)
          .filter((f) => f.endsWith(".json"));
        for (const f of files) {
          const full = path.join(chatsDir, f);
          const stat = fs.statSync(full);
          totalBytes += stat.size;
          const sid = f.replace(/\.json$/, "");
          let entries = [];
          try {
            entries = JSON.parse(fs.readFileSync(full, "utf8"));
          } catch {
            entries = [];
          }
          if (!Array.isArray(entries)) continue;
          totalRecords += entries.length;
          sessions.push({ id: sid, count: entries.length, bytes: stat.size });
          for (const e of entries) {
            recentRecords.push({
              sessionId: sid,
              role: e.role || "user",
              kind: e.role === "user" ? "episodic" : "fact",
              text: String(e.text || "").slice(0, 180),
              ts: Number(e.ts) || stat.mtimeMs,
            });
          }
        }
      }
    } catch {}
    recentRecords.sort((a, b) => b.ts - a.ts);
    return {
      enabled: this.data.memoryEnabled !== false,
      totalRecords,
      totalBytes,
      sizeKb: Math.round((totalBytes / 1024) * 10) / 10,
      sessions: sessions.slice(0, 20),
      recentRecords: recentRecords.slice(0, 60),
    };
  }
}

module.exports = { MissionStore };
