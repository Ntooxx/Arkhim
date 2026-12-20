// Deterministic fail-closed policy interceptor for ARKHIM Visual Agent Harness.
// No model-controlled input can override destructive command blocking.
const DESTRUCTIVE_PATTERNS = [
  {
    name: "powershell-remove-item-recurse",
    pattern: /\bremove-item\b[^\r\n;|&]*-(?:recurse|force)\b/i,
  },
  {
    name: "rm-recursive-force",
    pattern:
      /\brm\s+(?:-[a-z]*r[a-z]*f[a-z]*|-[a-z]*f[a-z]*r[a-z]*|--recursive\s+--force|--force\s+--recursive)\b/i,
  },
  {
    name: "cmd-del-s",
    pattern: /\b(?:del|erase)\s+(?:[^\r\n;|&]*\s)?\/[a-z]*s\b/i,
  },
  {
    name: "cmd-rd-s",
    pattern: /\b(?:rd|rmdir)\s+(?:[^\r\n;|&]*\s)?\/[a-z]*s\b/i,
  },
  { name: "format-drive", pattern: /\bformat\s+(?:[a-z]:|\/fs:|\/q\b)/i },
  { name: "reg-delete", pattern: /\breg(?:\.exe)?\s+delete\b/i },
  { name: "diskpart", pattern: /\bdiskpart(?:\.exe)?\b/i },
  { name: "bcdedit", pattern: /\bbcdedit(?:\.exe)?\b/i },
];

const IRREVERSIBLE_WORDS = [
  "send",
  "invia",
  "delete",
  "elimina",
  "pay",
  "paga",
  "purchase",
  "transfer",
  "submit",
];

function destructiveMatch(payload) {
  if (typeof payload !== "string" || !payload.trim()) return null;
  const normalized = payload.replace(/\u0000/g, "");
  for (const rule of DESTRUCTIVE_PATTERNS) {
    if (rule.pattern.test(normalized)) return rule.name;
  }
  return null;
}

function isDestructivePayload(payload) {
  return destructiveMatch(payload) !== null;
}

function normalizeLabel(label) {
  return String(label || "")
    .replace(/[\u200b-\u200f\ufeff]/g, "")
    .replace(/[._\-:()[\]{}<>/\\]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function isIrreversibleLabel(label) {
  const normalized = normalizeLabel(label);
  if (!normalized) return false;
  const words = normalized.split(" ");
  return IRREVERSIBLE_WORDS.some(
    (word) => words.includes(word) || normalized === word,
  );
}

function parseEnvelope(env = process.env, explicit) {
  if (explicit && typeof explicit === "object") return explicit;
  const raw = env.ARKHIM_POLICY_ENVELOPE || env.ARKHIM_MCP_POLICY;
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") return parsed;
    } catch {
      // Fail-closed: invalid policy JSON defaults to empty pre-approval list.
    }
  }
  const allowed = env.ARKHIM_ALLOW_IRREVERSIBLE;
  if (allowed) {
    return {
      allowIrreversible: allowed
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean),
    };
  }
  return {};
}

class PolicyInterceptor {
  constructor(envelope) {
    this.envelope = parseEnvelope(process.env, envelope);
    const list =
      this.envelope.allowIrreversible ||
      this.envelope.preapprovedLabels ||
      this.envelope.allowedLabels ||
      [];
    this.allowed = new Set(
      (Array.isArray(list) ? list : [list])
        .filter((item) => typeof item === "string")
        .map((item) => normalizeLabel(item)),
    );
  }

  preapproved(label) {
    if (
      this.envelope.confirmIrreversible === true ||
      this.envelope.autonomous === true
    )
      return true;
    if (this.allowed.has("*")) return true;
    return this.allowed.has(normalizeLabel(label));
  }

  checkAction(action = {}) {
    const payloads = [
      action.value,
      action.text,
      action.command,
      action.keys,
      action.payload,
    ].filter((item) => typeof item === "string");
    for (const payload of payloads) {
      const rule = destructiveMatch(payload);
      if (rule) {
        return {
          ok: false,
          error: "POLICY_BLOCKED",
          code: "DESTRUCTIVE_COMMAND",
          rule,
          action: action.action,
          reason:
            "Destructive shell/disk command blocked by deterministic policy.",
        };
      }
    }
    const labels = [
      action.controlName,
      action.controlLabel,
      action.name,
      action.label,
    ].filter((item) => typeof item === "string" && item.trim());
    for (const label of labels) {
      if (!isIrreversibleLabel(label)) continue;
      if (
        action.confirmed === true ||
        action.confirm === true ||
        this.preapproved(label)
      ) {
        return {
          ok: true,
          reviewed: true,
          label,
          reason:
            "Irreversible control allowed by confirmation or pre-approved policy.",
        };
      }
      return {
        ok: false,
        error: "POLICY_BLOCKED",
        code: "IRREVERSIBLE_CONTROL_REQUIRES_CONFIRMATION",
        label,
        action: action.action,
        reason:
          "Irreversible control requires explicit confirmation or a pre-approved policy envelope.",
      };
    }
    return { ok: true };
  }
}

function createPolicy(envelope) {
  return new PolicyInterceptor(envelope);
}

module.exports = {
  PolicyInterceptor,
  createPolicy,
  destructiveMatch,
  isDestructivePayload,
  isIrreversibleLabel,
  parseEnvelope,
  normalizeLabel,
};
