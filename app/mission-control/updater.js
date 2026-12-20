// ARKHIM Desktop Auto-Updater (backed by electron-updater + GitHub Releases)
// Explicit operator control: never auto-restarts mid-session, degrades cleanly in dev mode.
const { EventEmitter } = require("node:events");
const pkg = require("../../package.json");

class UpdateManager extends EventEmitter {
  constructor({
    appRef = null,
    autoUpdaterOverride = null,
    logger = null,
  } = {}) {
    super();
    this.logger = logger;
    this.appRef = appRef;
    this.currentVersion = pkg.version || "1.0.0";
    this.packaged = Boolean(appRef?.isPackaged);
    this.updater = autoUpdaterOverride || this.loadAutoUpdater();
    this.state = {
      status: this.packaged ? "idle" : "dev-mode",
      currentVersion: this.currentVersion,
      availableVersion: "",
      progressPct: 0,
      detail: this.packaged
        ? `Running ARKHIM v${this.currentVersion}. Click Check for Updates to query GitHub Releases.`
        : `Running unpacked dev build (v${this.currentVersion}). Auto-updates activate in installed ARKHIM Setup builds.`,
      packaged: this.packaged,
      checkedAt: null,
    };
    this.bindEvents();
  }

  loadAutoUpdater() {
    if (!this.packaged) return null;
    try {
      const mod = require("electron-updater");
      return mod?.autoUpdater || null;
    } catch {
      return null;
    }
  }

  setState(patch) {
    this.state = { ...this.state, ...patch };
    this.emit("status", this.getState());
  }

  getState() {
    return { ...this.state };
  }

  bindEvents() {
    if (!this.updater || typeof this.updater.on !== "function") return;
    this.updater.autoDownload = false;
    this.updater.autoInstallOnAppQuit = true;

    this.updater.on("checking-for-update", () => {
      this.setState({
        status: "checking",
        detail: "Checking GitHub Releases for a newer ARKHIM build...",
      });
    });

    this.updater.on("update-available", (info) => {
      const ver = String(info?.version || "");
      this.logger?.log("info", "update_available", { version: ver });
      this.setState({
        status: "available",
        availableVersion: ver,
        checkedAt: Date.now(),
        detail: `ARKHIM v${ver} is available. Click Download Update when ready.`,
      });
    });

    this.updater.on("update-not-available", () => {
      this.setState({
        status: "up-to-date",
        availableVersion: "",
        checkedAt: Date.now(),
        detail: `ARKHIM v${this.currentVersion} is up to date.`,
      });
    });

    this.updater.on("download-progress", (p) => {
      const pct = Math.min(
        100,
        Math.max(0, Math.round(Number(p?.percent) || 0)),
      );
      this.setState({
        status: "downloading",
        progressPct: pct,
        detail: `Downloading ARKHIM v${this.state.availableVersion || "latest"}... ${pct}%`,
      });
    });

    this.updater.on("update-downloaded", (info) => {
      const ver = String(info?.version || this.state.availableVersion || "");
      this.logger?.log("info", "update_downloaded", { version: ver });
      this.setState({
        status: "downloaded",
        availableVersion: ver,
        progressPct: 100,
        detail: `ARKHIM v${ver} downloaded and verified. Click Restart & Install to apply.`,
      });
    });

    this.updater.on("error", (err) => {
      const msg = String(err?.message || err || "Update check failed").slice(
        0,
        180,
      );
      this.logger?.log("warn", "update_error", { message: msg });
      this.setState({
        status: "error",
        checkedAt: Date.now(),
        detail: msg,
      });
    });
  }

  async checkForUpdates() {
    if (!this.packaged || !this.updater) {
      this.setState({
        status: "dev-mode",
        checkedAt: Date.now(),
        detail: `Unpacked build (v${this.currentVersion}). Install ARKHIM Setup.exe from GitHub Releases to receive live auto-updates.`,
      });
      return { ok: true, ...this.getState() };
    }
    try {
      this.setState({ status: "checking", detail: "Checking for updates..." });
      await this.updater.checkForUpdates();
      return { ok: true, ...this.getState() };
    } catch (err) {
      const msg = String(err?.message || "Update check failed").slice(0, 180);
      this.setState({ status: "error", checkedAt: Date.now(), detail: msg });
      return { ok: false, error: msg, ...this.getState() };
    }
  }

  async downloadUpdate() {
    if (!this.packaged || !this.updater) {
      return { ok: false, error: "UPDATER_UNAVAILABLE_IN_DEV" };
    }
    try {
      this.setState({
        status: "downloading",
        progressPct: 0,
        detail: "Starting update download...",
      });
      await this.updater.downloadUpdate();
      return { ok: true, ...this.getState() };
    } catch (err) {
      const msg = String(err?.message || "Download failed").slice(0, 180);
      this.setState({ status: "error", detail: msg });
      return { ok: false, error: msg, ...this.getState() };
    }
  }

  quitAndInstall() {
    if (!this.packaged || !this.updater) {
      return { ok: false, error: "UPDATER_UNAVAILABLE_IN_DEV" };
    }
    this.logger?.log("info", "update_quit_and_install", {
      version: this.state.availableVersion,
    });
    this.updater.quitAndInstall(false, true);
    return { ok: true };
  }
}

module.exports = { UpdateManager };
