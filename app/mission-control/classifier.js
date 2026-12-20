// Semantic workspace classifier & unified event normalizer for Arkhim Dive Mission Control.
const path = require("node:path");

const ZONES = ["frontend", "backend", "mcp", "tests", "config"];

function normalizePath(filePath, workspaceRoot = "") {
  if (!filePath) return "";
  let raw = String(filePath).trim();
  if (workspaceRoot && path.isAbsolute(raw)) {
    const rel = path.relative(workspaceRoot, raw);
    if (rel && !rel.startsWith("..") && !path.isAbsolute(rel)) raw = rel;
  }
  return raw.replace(/\\/g, "/").replace(/^\.\//, "");
}

function classifyZone({ file = "", tool = "", type = "" } = {}) {
  const f = String(file || "")
    .toLowerCase()
    .replace(/\\/g, "/");
  const t = String(tool || "").toLowerCase();
  const kind = String(type || "").toLowerCase();

  if (
    kind === "tool_call" ||
    t.startsWith("mcp") ||
    t.includes("opensky_") ||
    t.includes("arkhim_") ||
    f.includes("mcp") ||
    f.includes("policy.js") ||
    f.includes("stagnation.js") ||
    /(^|\/)tools\//.test(f) ||
    /-tools\.[cm]?[jt]s$/.test(f)
  ) {
    return "mcp";
  }

  if (
    kind === "test_run" ||
    /(^|\/)(test|tests|__tests__|spec|specs|e2e|fixtures?|benchmark|benchmarks)\//.test(
      f,
    ) ||
    /\.(test|spec)\.[cm]?[jt]sx?$/.test(f) ||
    /smoke\.js$/.test(f)
  ) {
    return "tests";
  }

  if (
    /\.(html|css|scss|sass|less|jsx|tsx|vue|svelte|svg)$/.test(f) ||
    /(^|\/)(ui|components|pages|views|styles|public|assets|frontend|client|renderer|mission-control)\//.test(
      f,
    ) ||
    /(overlay|hud-renderer|bar|setup|label|review)\.(js|html|css)$/.test(f)
  ) {
    return "frontend";
  }

  if (
    /(^|\/)(docs|scripts|packaging|config|\.github)\//.test(f) ||
    /\.(md|json|ya?ml|toml|ini|env|lock|txt|ps1|sh)$/.test(f) ||
    /(dockerfile|makefile|license|readme)/i.test(f)
  ) {
    return "config";
  }

  return "backend";
}

function normalizeEvent(input = {}, workspaceRoot = "") {
  const type = String(input.type || "file_edit").toLowerCase();
  const file = normalizePath(input.file || input.path || "", workspaceRoot);
  const tool = input.tool ? String(input.tool) : "";
  const zone =
    input.zone && ZONES.includes(String(input.zone).toLowerCase())
      ? String(input.zone).toLowerCase()
      : classifyZone({ file, tool, type });

  const targetId =
    input.targetId ||
    (file ? `file:${file}` : tool ? `tool:${tool}` : `node:${zone}`);
  const label =
    input.label ||
    (file ? path.posix.basename(file) : tool || type.toUpperCase());

  return {
    id:
      input.id ||
      `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    ts: Number(input.ts) || Date.now(),
    type, // agent_spawn | file_read | file_edit | tool_call | test_run | policy_block | agent_stop
    agent: String(input.agent || "Workspace Agent"),
    agentRole: String(input.agentRole || ""),
    zone,
    targetId,
    file,
    tool,
    label,
    detail: String(input.detail || ""),
    added: Number.isFinite(Number(input.added)) ? Number(input.added) : null,
    removed: Number.isFinite(Number(input.removed))
      ? Number(input.removed)
      : null,
    latencyMs: Number.isFinite(Number(input.latencyMs))
      ? Number(input.latencyMs)
      : null,
    status: String(input.status || "ok"), // ok | warn | error | blocked
    skipReload: Boolean(input.skipReload),
    diff: typeof input.diff === "string" ? input.diff : null,
    previewStage: Number.isFinite(Number(input.previewStage))
      ? Number(input.previewStage)
      : null,
    // Milestone P8: Runtime State-Machine Transition metadata
    machine: input.machine ? String(input.machine) : null,
    fromState: input.fromState ? String(input.fromState) : null,
    toState: input.toState ? String(input.toState) : null,
    trigger: input.trigger ? String(input.trigger) : null,
    line: Number.isFinite(Number(input.line)) ? Number(input.line) : null,
  };
}

module.exports = { ZONES, normalizePath, classifyZone, normalizeEvent };
