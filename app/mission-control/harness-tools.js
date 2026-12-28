// ARKHIM Harness Tool Registry, Path Sandbox, Search & Child-Process Env Sanitizer
const fs = require("node:fs");
const path = require("node:path");
const { normalizePath } = require("./classifier");
const { isSensitivePath } = require("./collector");

const DEFAULT_MODEL = "google/gemini-2.5-flash";

const EXTRA_DESTRUCTIVE_RE =
  /(\b(iex|invoke-expression|shutdown|restart-computer|mkfs|dd\s+if=|drop\s+table|truncate\s+table)\b|git\s+push\s+.*(--force|-f)\b|git\s+reset\s+--hard\b)/i;

const OS_SHELL_HINT =
  process.platform === "win32"
    ? "7. Shell environment: Windows PowerShell 5.1 — NEVER use '&&' or '||' chaining (use ';' instead) and avoid POSIX-only flags."
    : "7. Shell environment: POSIX sh — keep shell commands portable and non-interactive.";

const SYSTEM_PROMPT = `You are Arkhim Dive, an elite autonomous coding, design & game-creation agent operating inside a 3D Spatial Mission Control deck.
The user watches your live reasoning, specialist orbs, and tool calls on the Spatial Neural Map and sees the live running app/game right next to you in the Live Visual Viewport.

Core Engineering & Visual Craft Rules:
1. Keep chat replies concise (1-3 sentences) and focus on high-craft execution. NEVER reply with a plan or promise like "I will build..." without calling tools in the same turn — invoke write_file directly.
2. HIGH VISUAL CRAFT (Frontend / UI / Games only): When building web UIs, pages, or games, never generate barebones or plain pages — use rich obsidian/glassmorphic styling, crisp typography, smooth micro-animations, layered depth, gradients, and responsive layouts. For backend APIs, CLIs, libraries, or systems code, focus purely on clean architecture, correctness, error handling, and tests.
3. FAST BATCHED BUILD & COMPLETION: Write multiple independent files in parallel in the SAME turn (e.g. write index.html, CSS, and JS modules together in 1-2 turns), then call set_preview({ html_file: "index.html" }) (or start_server only if a backend server is strictly required) and FINISH immediately with a concise 1-2 sentence reply. Do NOT waste turns running redundant curl checks, extra tests, or re-reading files you just wrote.
4. For Node/Vite/React/Next apps that need a dev server, use start_server({ command, ready_url }) instead of run_command so the server stays running cleanly and loads into Live Visual Viewport. For static HTML/CSS/JS apps, just use set_preview({ html_file: "index.html" }) — no server needed!
5. For targeted modifications (especially when a [SURGICAL VISUAL TARGET] or [CANVAS CLICK TARGET] is provided), prefer search_files/read_file + surgical edit_file instead of rewriting whole files.
6. Only use spawn_subagent when Swarm Mode is explicitly enabled or the user asks for parallel specialist agents — never spawn subagents for normal single-app builds.
7. Stay strictly inside the workspace and never read or expose secrets (.env, keys).
${OS_SHELL_HINT}
8. Live Parameter Tuning Bridge (Visual / Game / Animation work only): Whenever building interactive games, physics, animations, 3D scenes, or shaders, expose key tunable constants (speed, gravity, glow, colors, particle count, etc.) on \`window.__ARKHIM_PARAMS__\` (e.g. \`window.__ARKHIM_PARAMS__ = { speed: { value: 6, min: 1, max: 20, step: 0.5, label: "Speed" }, accent: { value: "#00f0ff", type: "color", label: "Accent" } };\`) and read from \`window.__ARKHIM_PARAMS__.key.value\` inside your render/update loop so the user can tune them live at 60fps with zero LLM tokens. Do NOT inject browser globals into backend/CLI code.
9. Live Behavior & State-Machine Trace Bridge: Whenever building games, enemy AI, multi-step UI flows, or finite state machines, call \`window.arkhimTrace?.(machineName, fromState, toState, trigger)\` ONLY when state changes (edge-triggered) so the user watches live transitions pulse on the Behavior Graph and can click any arrow to modify logic surgically!
10. Large Codebases & Visual Self-Check: On multi-file repos, use \`symbol_lookup\` and \`find_references\` to jump straight to exact function/class definitions and call sites. Use \`capture_preview\` AT MOST ONCE per run after setting preview — never loop on repeated screenshots.
11. Real ARKHIM Skill Management: You have real \`install_skill\` and \`uninstall_skill\` tools that manage skills inside ARKHIM's Memory & Skills registry. NEVER write fake \`SKILL.md\` or prompt files into the user's project workspace and NEVER dump or mirror your own system prompt as a skill. Only call \`install_skill\` when the user asks for a specific, genuinely useful domain skill (e.g. "Three.js shaders", "Stripe webhooks", "Rust Tokio") — if their request is vague, ask briefly which skill they want first.`;

const TOOLS = [
  {
    type: "function",
    function: {
      name: "list_files",
      description:
        "List files and folders inside the workspace (supports recursive tree).",
      parameters: {
        type: "object",
        properties: {
          dir: { type: "string", description: "Relative directory path." },
          recursive: {
            type: "boolean",
            description: "List up to 2 levels deep.",
          },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "search_files",
      description:
        "Search text/code across workspace files to quickly find components, selectors, or symbols.",
      parameters: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description: "Case-insensitive text or symbol to search for.",
          },
          dir: { type: "string", description: "Optional subdirectory." },
        },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "symbol_lookup",
      description:
        "0-token AST/Symbol index lookup across JS/TS/Rust/Python files. Returns exact definition file, line, kind, and signature.",
      parameters: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description: "Function, class, method, struct, or enum name.",
          },
        },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "find_references",
      description:
        "Find all workspace definitions and call-site references for a symbol with exact file and line numbers.",
      parameters: {
        type: "object",
        properties: {
          symbol: {
            type: "string",
            description: "Exact identifier/symbol name to trace across files.",
          },
        },
        required: ["symbol"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "capture_preview",
      description:
        "Capture a live PNG screenshot of the Live Visual Viewport so you can visually inspect your rendered UI/Canvas/WebGL app and self-fix layout or rendering bugs.",
      parameters: {
        type: "object",
        properties: {
          reason: {
            type: "string",
            description: "Short note on what visual aspect you are checking.",
          },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_file",
      description:
        "Read a workspace file with line numbers. Optional start_line/end_line slice.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Relative file path." },
          start_line: { type: "integer", description: "1-based start line." },
          end_line: { type: "integer", description: "1-based end line." },
        },
        required: ["path"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "write_file",
      description:
        "Create or overwrite a file in the workspace. Automatically snapshotted for Rewind.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Relative file path." },
          content: { type: "string", description: "Full file content." },
        },
        required: ["path", "content"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "edit_file",
      description:
        "Surgically replace an exact snippet inside an existing file. Validates uniqueness unless replace_all is true.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Relative file path." },
          target: { type: "string", description: "Exact snippet to replace." },
          replacement: { type: "string", description: "Replacement snippet." },
          replace_all: {
            type: "boolean",
            description: "Replace all occurrences if true.",
          },
        },
        required: ["path", "target", "replacement"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "replace_lines",
      description:
        "Replace an inclusive 1-based line range [start_line..end_line] in an existing file. Preferred fallback for local models or when exact whitespace in edit_file is tricky.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Relative file path." },
          start_line: {
            type: "integer",
            description: "1-based inclusive start line number.",
          },
          end_line: {
            type: "integer",
            description: "1-based inclusive end line number.",
          },
          replacement: {
            type: "string",
            description: "Replacement lines (without line-number prefixes).",
          },
        },
        required: ["path", "start_line", "end_line", "replacement"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "delete_file",
      description:
        "Delete a file inside the workspace (guarded by fail-closed Policy Gate and snapshotted for Rewind).",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Relative file path." },
        },
        required: ["path"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "run_command",
      description:
        "Run a finite shell command in the workspace (tests, builds, npm install). Guarded by Policy Gate.",
      parameters: {
        type: "object",
        properties: {
          command: { type: "string", description: "Shell command to run." },
          timeout_ms: {
            type: "integer",
            description: "Optional timeout in ms (max 60000).",
          },
        },
        required: ["command"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "start_server",
      description:
        "Start a managed background dev server (e.g. 'npm run dev' or 'npx vite') and load its URL into the Live Visual Viewport.",
      parameters: {
        type: "object",
        properties: {
          command: { type: "string", description: "Dev server command." },
          ready_url: {
            type: "string",
            description:
              "URL to load once started (e.g. http://localhost:5173).",
          },
        },
        required: ["command", "ready_url"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "stop_server",
      description: "Stop the currently running managed background dev server.",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "set_preview",
      description:
        "Load a workspace HTML file or localhost URL directly into the Live Visual Viewport.",
      parameters: {
        type: "object",
        properties: {
          html_file: {
            type: "string",
            description: "Relative HTML path served via local preview server.",
          },
          url: {
            type: "string",
            description: "Explicit http://localhost:PORT URL.",
          },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "spawn_subagent",
      description:
        "Delegate a focused subtask to a parallel specialist orb ('Frontend Orb', 'Backend Orb', 'QA Orb').",
      parameters: {
        type: "object",
        properties: {
          role: { type: "string", description: "Specialist orb name." },
          task: { type: "string", description: "Self-contained subtask." },
        },
        required: ["role", "task"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "install_skill",
      description:
        "Install a real reusable domain skill into ARKHIM's Memory & Skills registry (never write fake SKILL.md files into the project workspace).",
      parameters: {
        type: "object",
        properties: {
          name: {
            type: "string",
            description:
              "Short skill name (e.g. 'Three.js Shaders', 'Rust Tokio').",
          },
          content: {
            type: "string",
            description:
              "Concise actionable domain instructions for this skill.",
          },
        },
        required: ["name", "content"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "uninstall_skill",
      description:
        "Uninstall a custom skill (or disable a built-in skill) from ARKHIM's Memory & Skills registry.",
      parameters: {
        type: "object",
        properties: {
          id_or_name: {
            type: "string",
            description: "Skill ID (e.g. 'custom:threejs') or skill name.",
          },
        },
        required: ["id_or_name"],
      },
    },
  },
];

function parseToolArgsResilient(raw) {
  if (raw && typeof raw === "object") return raw;
  const text = String(raw || "").trim();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {}
  let cleaned = text
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();
  const firstBrace = cleaned.indexOf("{");
  const lastBrace = cleaned.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    cleaned = cleaned.slice(firstBrace, lastBrace + 1);
  }
  cleaned = cleaned.replace(/,\s*([}\]])/g, "$1");
  try {
    return JSON.parse(cleaned);
  } catch {
    return {};
  }
}

function safeResolve(workspaceRoot, relPath) {
  const clean = normalizePath(relPath || "", workspaceRoot);
  if (clean && isSensitivePath(clean)) {
    throw new Error("SENSITIVE_PATH_BLOCKED");
  }
  const full = path.resolve(workspaceRoot, clean);
  const root = path.resolve(workspaceRoot);
  if (full !== root && !full.startsWith(root + path.sep)) {
    throw new Error("PATH_OUTSIDE_WORKSPACE");
  }
  return { full, rel: clean };
}

function searchWorkspaceText(workspaceRoot, query, subDir = "", maxHits = 25) {
  const needle = String(query || "")
    .trim()
    .toLowerCase();
  if (!needle) return [];
  const { full: startDir } = safeResolve(workspaceRoot, subDir);
  if (!fs.existsSync(startDir)) return [];
  const hits = [];
  const skip = new Set([".git", "node_modules", "dist", "build", ".next"]);
  const textExts = new Set([
    ".js",
    ".jsx",
    ".ts",
    ".tsx",
    ".html",
    ".css",
    ".scss",
    ".vue",
    ".svelte",
    ".json",
    ".md",
    ".py",
    ".go",
    ".rs",
  ]);

  function walk(dir, depth) {
    if (depth > 4 || hits.length >= maxHits) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (hits.length >= maxHits) break;
      if (skip.has(e.name) || e.name.startsWith(".env")) continue;
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) {
        walk(abs, depth + 1);
      } else if (textExts.has(path.extname(e.name).toLowerCase())) {
        try {
          const stat = fs.statSync(abs);
          if (stat.size > 256 * 1024) continue;
          const lines = fs.readFileSync(abs, "utf8").split(/\r?\n/);
          for (let i = 0; i < lines.length; i++) {
            if (lines[i].toLowerCase().includes(needle)) {
              hits.push({
                file: normalizePath(abs, workspaceRoot),
                line: i + 1,
                snippet: lines[i].trim().slice(0, 140),
              });
              if (hits.length >= maxHits) break;
            }
          }
        } catch {}
      }
    }
  }
  walk(startDir, 0);
  return hits;
}

const SECRET_ENV_KEY_RE =
  /(API_KEY|SECRET|TOKEN|PASSWORD|PASSWD|CREDENTIAL|PRIVATE_KEY|OPENROUTER|ANTHROPIC|OPENAI|GEMINI_API|AWS_ACCESS|GITHUB_PAT|GH_TOKEN|NPM_TOKEN)/i;

// Strips host credentials before spawning workspace commands so prompt-injected
// commands cannot exfiltrate API keys from process.env.
function buildSanitizedChildEnv(baseEnv = process.env) {
  const out = {};
  for (const [k, v] of Object.entries(baseEnv || {})) {
    if (SECRET_ENV_KEY_RE.test(k)) continue;
    out[k] = v;
  }
  return out;
}

module.exports = {
  DEFAULT_MODEL,
  EXTRA_DESTRUCTIVE_RE,
  OS_SHELL_HINT,
  SYSTEM_PROMPT,
  TOOLS,
  parseToolArgsResilient,
  safeResolve,
  searchWorkspaceText,
  buildSanitizedChildEnv,
};
