// ARKHIM Phase 2 — Time-Travel Replay Timeline & Evidence Recorder
// Unifies tool calls, file snapshots, DoD verification gates, state-machine traces,
// screenshots, kill-switch events, and green checkpoints into one scrubbable timeline.

const fs = require("node:fs");
const path = require("node:path");

class TimelineRecorder {
  constructor({ maxEntries = 300 } = {}) {
    this.maxEntries = maxEntries;
    this.entries = [];
    this.seq = 0;
  }

  record({
    kind = "event",
    label = "",
    detail = "",
    ok = true,
    checkpointId = null,
    meta = null,
  } = {}) {
    const entry = {
      seq: ++this.seq,
      ts: Date.now(),
      kind: String(kind),
      label: String(label || "").slice(0, 120),
      detail: String(detail || "").slice(0, 500),
      ok: Boolean(ok),
      checkpointId: checkpointId || null,
      meta: meta && typeof meta === "object" ? meta : undefined,
    };
    this.entries.push(entry);
    if (this.entries.length > this.maxEntries) {
      this.entries.shift();
    }
    return entry;
  }

  list({ kind = null, limit = 150 } = {}) {
    let out = this.entries;
    if (kind) out = out.filter((e) => e.kind === kind);
    return out.slice(-Math.max(1, Number(limit) || 150));
  }

  getAt(seq) {
    return this.entries.find((e) => e.seq === Number(seq)) || null;
  }

  clear() {
    this.entries = [];
    this.seq = 0;
  }

  exportToFile(filePath) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const lines = this.entries.map((e) => JSON.stringify(e)).join("\n");
    fs.writeFileSync(filePath, lines ? lines + "\n" : "", "utf8");
    return { ok: true, file: filePath, count: this.entries.length };
  }
}

module.exports = { TimelineRecorder };
