// Arkhim Dive — Modular Skills Manager
// Ships built-in architect skills and loads/installs custom markdown skills (.md)
// from ~/.arkhim-dive/skills/ or <workspace>/.arkhim/skills/.
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

const BUILTIN_SKILLS = [
  {
    id: "visual-craft",
    name: "Flagship Visual Craft",
    description:
      "Enforces rich dark-mode obsidian glassmorphism, crisp typography, micro-animations, and responsive layouts.",
    builtin: true,
    enabledByDefault: true,
    prompt:
      "Design every UI with flagship industrial polish: layered obsidian surfaces, crisp 1px glowing borders, refined typography, smooth transitions, and clear visual hierarchy. Never output bare unstyled HTML.",
  },
  {
    id: "game-3d-vfx",
    name: "Real-Time 3D & Game VFX",
    description:
      "Optimizes Canvas/WebGL/Three.js games with 60fps loops, particle systems, Web Audio SFX, and __ARKHIM_PARAMS__ sliders.",
    builtin: true,
    enabledByDefault: false,
    prompt:
      "Build real-time games and 3D/VFX scenes with delta-time 60fps loops, responsive DPR-scaled canvas, procedural Web Audio SFX, juicy hit feedback, and live window.__ARKHIM_PARAMS__ tuning sliders.",
  },
  {
    id: "rust-systems",
    name: "Zero-Deps Rust Systems",
    description:
      "Writes clean, modular, idiomatic Rust servers and engines with cargo tests and clean module separation.",
    builtin: true,
    enabledByDefault: false,
    prompt:
      "Write idiomatic, modular Rust split cleanly across src/ modules with unit tests (cargo test), safe error handling, and minimal or zero external crates for instant compile speed.",
  },
  {
    id: "security-audit",
    name: "Security & Fail-Closed Guard",
    description:
      "Enforces input validation, zero shell injection, strict CORS/auth, and secret hygiene on all generated code.",
    builtin: true,
    enabledByDefault: false,
    prompt:
      "Audit every endpoint and file operation you write: prevent path traversal, avoid shell string interpolation, never hardcode secrets, and return structured fail-closed errors.",
  },
];

function globalSkillsDir() {
  return path.join(os.homedir(), ".arkhim-dive", "skills");
}

function loadMarkdownSkillsFrom(dir, source = "global") {
  const out = [];
  if (!dir || !fs.existsSync(dir)) return out;
  try {
    for (const name of fs.readdirSync(dir)) {
      if (!name.toLowerCase().endsWith(".md")) continue;
      const full = path.join(dir, name);
      if (!fs.statSync(full).isFile()) continue;
      const content = fs.readFileSync(full, "utf8").trim();
      if (!content) continue;
      const firstHeading = content.match(/^#\s+(.+)$/m);
      const id = `custom:${name
        .replace(/\.md$/i, "")
        .toLowerCase()
        .replace(/[^a-z0-9-_]+/g, "-")}`;
      out.push({
        id,
        name: firstHeading
          ? firstHeading[1].trim()
          : name.replace(/\.md$/i, ""),
        description: content.replace(/^#.*$/m, "").trim().slice(0, 110),
        builtin: false,
        source,
        requiresApproval: source === "workspace",
        file: full,
        prompt: content.slice(0, 3000),
      });
    }
  } catch {}
  return out;
}

class SkillsManager {
  constructor({ store = null, skillsDir = globalSkillsDir() } = {}) {
    this.store = store;
    this.skillsDir = skillsDir;
    const saved = store?.getPreferences?.()?.enabledSkills;
    this.enabledIds = new Set(
      Array.isArray(saved)
        ? saved
        : BUILTIN_SKILLS.filter((s) => s.enabledByDefault).map((s) => s.id),
    );
  }

  list(workspaceRoot = "") {
    const customGlobal = loadMarkdownSkillsFrom(this.skillsDir, "global");
    const customWorkspace = workspaceRoot
      ? loadMarkdownSkillsFrom(
          path.join(workspaceRoot, ".arkhim", "skills"),
          "workspace",
        )
      : [];
    const merged = [
      ...BUILTIN_SKILLS.map((s) => ({ ...s, source: "builtin" })),
      ...customGlobal,
      ...customWorkspace,
    ];
    const dedup = new Map();
    for (const s of merged) {
      dedup.set(s.id, { ...s, enabled: this.enabledIds.has(s.id) });
    }
    return Array.from(dedup.values());
  }

  toggle(id, enabled) {
    if (enabled) this.enabledIds.add(id);
    else this.enabledIds.delete(id);
    this.store?.setPreferences?.({
      enabledSkills: Array.from(this.enabledIds),
    });
    return Array.from(this.enabledIds);
  }

  installCustomSkill({ name, content }) {
    const cleanName = String(name || "").trim();
    const body = String(content || "").trim();
    if (!cleanName || !body) {
      return { ok: false, error: "NAME_AND_CONTENT_REQUIRED" };
    }
    const slug =
      cleanName
        .toLowerCase()
        .replace(/[^a-z0-9-_]+/g, "-")
        .replace(/^-+|-+$/g, "") || `skill-${Date.now()}`;
    fs.mkdirSync(this.skillsDir, { recursive: true });
    const full = path.join(this.skillsDir, `${slug}.md`);
    const md = body.startsWith("#") ? body : `# ${cleanName}\n\n${body}\n`;
    fs.writeFileSync(full, md, "utf8");
    const id = `custom:${slug}`;
    this.toggle(id, true);
    return { ok: true, id, file: full };
  }

  uninstallCustomSkill(idOrName) {
    const raw = String(idOrName || "").trim();
    if (!raw) return { ok: false, error: "SKILL_ID_REQUIRED" };
    const cleanSlug = raw
      .replace(/^custom:/i, "")
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, "-")
      .replace(/^-+|-+$/g, "");
    const all = this.list();
    const match = all.find(
      (s) =>
        s.id === raw ||
        s.id === `custom:${cleanSlug}` ||
        s.name.toLowerCase() === raw.toLowerCase(),
    );
    if (!match) return { ok: false, error: `SKILL_NOT_FOUND: ${raw}` };
    if (match.builtin) {
      // Built-in skills are disabled rather than deleted from code
      this.toggle(match.id, false);
      return { ok: true, id: match.id, action: "disabled_builtin" };
    }
    this.toggle(match.id, false);
    if (match.file && fs.existsSync(match.file)) {
      try {
        fs.unlinkSync(match.file);
      } catch (err) {
        return { ok: false, error: err?.message || "DELETE_FAILED" };
      }
    }
    return { ok: true, id: match.id, action: "uninstalled" };
  }

  buildActivePromptBlock(workspaceRoot = "") {
    const active = this.list(workspaceRoot).filter((s) => s.enabled);
    if (!active.length) return "";
    const lines = ["\nActive Architect Skills:"];
    for (const s of active) {
      lines.push(`- [${s.name}]: ${s.prompt}`);
    }
    return lines.join("\n");
  }
}

module.exports = { SkillsManager, BUILTIN_SKILLS };
