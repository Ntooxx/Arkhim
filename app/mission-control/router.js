// ARKHIM Choices — 0-Token Deterministic Smart Router & Auto-Escalation Engine
// Routes each prompt to Eco / Balanced / High Reasoning without spending LLM tokens
// on a routing call, and auto-escalates when syntax verification fails repeatedly.

const CHOICE_PROFILES = {
  eco: {
    id: "eco",
    label: "Eco / Free",
    model: "google/gemini-2.5-flash-lite",
    fallbackModel: "deepseek/deepseek-chat-v3-0324",
    reasoningEffort: "off",
    approxPer1kUsd: 0.0004,
    description:
      "Ultra-low-cost models for visual Pick tweaks, CSS, and quick Q&A.",
  },
  balanced: {
    id: "balanced",
    label: "Balanced",
    model: "deepseek/deepseek-chat-v3-0324",
    fallbackModel: "google/gemini-2.5-flash",
    reasoningEffort: "medium",
    approxPer1kUsd: 0.0018,
    description:
      "Best daily coding value for features, dashboards, games, and APIs.",
  },
  high: {
    id: "high",
    label: "High Reasoning",
    model: "anthropic/claude-sonnet-4",
    fallbackModel: "google/gemini-2.5-pro",
    reasoningEffort: "high",
    approxPer1kUsd: 0.009,
    description:
      "Top-tier reasoning for multi-file architecture, Rust, and hard bugs.",
  },
};

const SIMPLE_PICK_RE =
  /\b(color|colour|colore|font|padding|margin|size|text|label|title|glow|border|radius|opacity|hide|show|rename|center|align|hover|shadow|rosso|blu|verde|bianco|nero|sposta|cambia)\b/i;

const COMPLEX_TASK_RE =
  /\b(architect|architecture|refactor|security|auth|oauth|encrypt|stripe|webhook|database|migration|sql|rust|cargo|wasm|webgl|shader|physics|multiplayer|websocket|state.?machine|race.?condition|deadlock|memory.?leak|compiler|benchmark|optimize|audit)\b/i;

function classifyTaskTier({
  prompt = "",
  targetContext = null,
  attachments = [],
  consecutiveErrors = 0,
} = {}) {
  const text = String(prompt || "").trim();
  const len = text.length;

  // 1. Auto-Escalation: if the verifier caught 2+ consecutive errors, escalate immediately
  if (Number(consecutiveErrors) >= 2) {
    return {
      tier: "high",
      reason: "Auto-escalated after repeated verification errors",
      estimatedSavingsPct: 0,
    };
  }

  // 2. High-complexity keywords, long architectural prompts, or multiple media inputs
  if (
    COMPLEX_TASK_RE.test(text) ||
    len > 480 ||
    (Array.isArray(attachments) && attachments.length >= 2)
  ) {
    return {
      tier: "high",
      reason: "Complex architecture, systems, or multi-attachment task",
      estimatedSavingsPct: 0,
    };
  }

  // 3. Surgical visual Pick or short styling/copy tweak -> Eco (huge token savings!)
  if (
    len <= 140 &&
    ((targetContext &&
      targetContext.kind !== "subcore" &&
      SIMPLE_PICK_RE.test(text)) ||
      (SIMPLE_PICK_RE.test(text) &&
        !/\b(build|create|implement|add api|backend)\b/i.test(text)))
  ) {
    return {
      tier: "eco",
      reason: targetContext
        ? "Surgical visual Pick tweak -> Eco tier"
        : "Lightweight UI/copy tweak -> Eco tier",
      estimatedSavingsPct: 85,
    };
  }

  // 4. Default daily coding -> Balanced
  return {
    tier: "balanced",
    reason: "Standard coding task -> Balanced tier",
    estimatedSavingsPct: 65,
  };
}

function resolveChoiceRoute({
  choice = "auto",
  backend = "openrouter",
  customModel = "google/gemini-2.5-flash",
  customEffort = "medium",
  prompt = "",
  targetContext = null,
  attachments = [],
  consecutiveErrors = 0,
} = {}) {
  // Local / CLI backends always use the user's selected local model directly
  if (backend === "local" || backend === "claude" || backend === "codex") {
    return {
      choice,
      tier: "custom",
      model: customModel,
      reasoningEffort: customEffort,
      reason: `Direct ${backend} model`,
      estimatedSavingsPct: 0,
    };
  }

  const mode = String(choice || "auto").toLowerCase();
  if (mode === "custom") {
    return {
      choice: "custom",
      tier: "custom",
      model: customModel,
      reasoningEffort: customEffort,
      reason: "Manual model selection",
      estimatedSavingsPct: 0,
    };
  }

  if (mode === "eco" || mode === "balanced" || mode === "high") {
    const p = CHOICE_PROFILES[mode];
    return {
      choice: mode,
      tier: mode,
      model: p.model,
      fallbackModel: p.fallbackModel,
      reasoningEffort: p.reasoningEffort,
      reason: `ARKHIM Choice: ${p.label}`,
      estimatedSavingsPct: mode === "eco" ? 85 : mode === "balanced" ? 65 : 0,
    };
  }

  // "auto" -> 0-token deterministic classifier
  const cls = classifyTaskTier({
    prompt,
    targetContext,
    attachments,
    consecutiveErrors,
  });
  const p = CHOICE_PROFILES[cls.tier] || CHOICE_PROFILES.balanced;
  const eff =
    cls.tier === "eco"
      ? "off"
      : cls.tier === "high"
        ? "high"
        : customEffort || p.reasoningEffort;
  return {
    choice: "auto",
    tier: cls.tier,
    model: p.model,
    fallbackModel: p.fallbackModel,
    reasoningEffort: eff,
    reason: cls.reason,
    estimatedSavingsPct: cls.estimatedSavingsPct,
  };
}

module.exports = {
  CHOICE_PROFILES,
  classifyTaskTier,
  resolveChoiceRoute,
};
