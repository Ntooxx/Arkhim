<div align="center">

# A R K H I M &nbsp; I D E

**Stop reading code you didn't write.**

*A new generation of open-source IDE, built for AI and programmers.*

[![Version](https://img.shields.io/badge/release-v0.2.0-ffffff?style=flat-square&labelColor=0a0a0d)](https://github.com/Ntooxx/Arkhim/releases)
[![License](https://img.shields.io/badge/license-Apache%202.0-ffffff?style=flat-square&labelColor=0a0a0d)](./LICENSE)
[![Tests](https://img.shields.io/badge/tests-56%20unit%20%2B%2017%20E2E-ffffff?style=flat-square&labelColor=0a0a0d)](#verification--testing)
[![Website](https://img.shields.io/badge/site-arkhim.dev-ffffff?style=flat-square&labelColor=0a0a0d)](https://arkhim.dev)
[![Download](https://img.shields.io/badge/Windows-Installer%20.exe-ffffff?style=flat-square&labelColor=0a0a0d)](https://github.com/Ntooxx/Arkhim/releases/latest/download/ARKHIM-0.2.0-win-x64-Setup.exe)

<br />

**[Watch 1-Minute Live Demo Video](https://arkhim.dev/screenshots/demo.mp4)** · **[Download Windows Installer](https://github.com/Ntooxx/Arkhim/releases/latest/download/ARKHIM-0.2.0-win-x64-Setup.exe)** · **[Visit arkhim.dev](https://arkhim.dev)**

<br />

![ARKHIM IDE — Local-First Spatial Agent Runtime](./docs/screenshots/01-hero-splash.jpg)

<br />

https://github.com/user-attachments/assets/e76867fc-3d8b-4686-8151-7c1316b2fdf3

</div>

---

## Why ARKHIM IDE?

Traditional IDEs were built around a **file tree + text buffer** loop. AI was bolted on later as a chat sidebar.

**ARKHIM IDE** flips the workflow for AI-native engineers and systems architects:

| Classic IDE | **ARKHIM Spatial IDE** |
| :--- | :--- |
| 40 open text tabs &amp; nested folder trees | **Spatial Neural Map**: `Core → Sub-Core → File Satellites` with real dependency conduits |
| Describe UI bugs in prose &amp; hope the agent finds the file | **Surgical Pick**: click any DOM node or `<canvas>` region to lock exact file, selector &amp; styles (or capture a `220×220px` crop) |
| Burn 50k tokens tweaking speeds, colors &amp; physics by prompt | **60 FPS Live Tuner (`0 tokens`)**: drag live sliders &amp; **Sync to Code** deterministically |
| Guess how runtime state machines behave | **Behavior Graph**: 0-token FSM extraction + live edge-triggered state tracing (`window.arkhimTrace`) |
| Cloud vendor lock-in &amp; opaque billing | **Zero Lock-In**: OpenRouter, Ollama, LM Studio, or any OpenAI-compatible endpoint with live per-model cost telemetry |

---

## Visual Tour

<table>
  <tr>
    <td width="50%" align="center">
      <img src="./website/screenshots/09-subcores-grid.jpg" alt="ARKHIM Isometric Sub-Cores Grid" /><br />
      <sub><b>Isometric Sub-Cores</b> — real-time subsystem breakdown with LOC &amp; dependency counts</sub>
    </td>
    <td width="50%" align="center">
      <img src="./website/screenshots/08-module-orbit.jpg" alt="ARKHIM Radial Module File Orbit" /><br />
      <sub><b>Radial Module Orbit</b> — click any file satellite for 0-token breakdown, edit, or scoped chat</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/screenshots/05-runs-swarm.png" alt="ARKHIM Runs and Swarm Activity" /><br />
      <sub><b>Runs &amp; Swarm Activity</b> — parallel subagent telemetry, cost breakdown &amp; instant checkpoints</sub>
    </td>
    <td width="50%" align="center">
      <img src="./docs/screenshots/06-memory-skills.png" alt="ARKHIM Memory and Skills" /><br />
      <sub><b>Memory &amp; Skills</b> — persistent workspace context &amp; architectural skill packs</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/screenshots/07-ship-packages.png" alt="ARKHIM Ship and Packages" /><br />
      <sub><b>Ship &amp; Packages</b> — GitHub publishing, MCP bridge &amp; multi-language package manager</sub>
    </td>
    <td width="50%" align="center">
      <img src="./docs/screenshots/04-tuner-3d.png" alt="ARKHIM 60 FPS 0-Token Live Parameter Tuner" /><br />
      <sub><b>0-Token 60 FPS Live Tuner</b> — morph 3D/CSS parameters live &amp; patch code deterministically</sub>
    </td>
  </tr>
</table>

---

## Core Capabilities

- **0-Token Fractal Architecture Dive (`Core → Sub-Core → File Satellites`)** — Static analyzer maps JS, TS, Rust (`mod` / `use crate::`), and Python codebases into semantic cores with real dependency edges. Click any node to scope the agent strictly to that module or edit in the embedded **CodeMirror 5** inspector.
- **Surgical `Pick` &amp; Live Console Error Radar** — Target any DOM element or `<canvas>` region directly from the running Chromium viewport (extracts file, selector, computed styles, or a `220×220px` vision crop at 0 tokens), plus 1-click **`⚡ Fix Error`** straight from live console exceptions.
- **60 FPS Live Parameter Tuner (`0 Tokens`)** — Auto-discovers CSS `:root` custom properties, `CONFIG` constants, GLSL `uniform`s, and `window.__ARKHIM_PARAMS__`. Morph parameters at 60 FPS and deterministically **Sync to Code** with 1-click **Rewind**.
- **Behavior State-Machine Graph** — Extracts `switch(state)` machines, transition tables, and API pipelines at 0 tokens; traces live runtime state transitions via `window.arkhimTrace()` and lets you click any transition edge to edit its handler.
- **17+ Agent Tools, Swarm Mode &amp; MCP Proxy** — Zero-dep symbol lookup &amp; reference tracing across JS/TS/Rust/Python, `capture_preview` PNG self-checks, managed dev servers (`▶ Run Dev`), parallel specialist **Swarm Mode**, `install_skill` / `uninstall_skill`, and a stdio-to-HTTP MCP Proxy (`npm run mcp-proxy`).
- **Multi-Model &amp; Local-First Routing** — Works with **OpenRouter**, **Ollama**, **LM Studio**, or any OpenAI-compatible gateway, using **ARKHIM Choices** 0-token routing (`Eco` for Pick tweaks, `Balanced` for coding, `High` for complex debugging) and hard per-run spend caps.
- **3-Column Provenance Strata Memory** — Interactive provenance map (`01 · PROMPTS → 02 · MODULES / FILES → 03 · DECISIONS`) to trace why every architectural change happened.
- **Executable Definition of Done (`v0.2.0`)** — Deterministic, 0-token multi-tier verification gate (Tier 0 syntax, Tier 1 typecheck/lint + architecture guardrail, Tier 2 `npm test`/`pytest`/`cargo test`, Tier 3 preview smoke & DOM assertions, plus optional `.arkhim/dod.json`). Finish stays blocked and routes into a bounded repair loop until the matrix is green.
- **Active Spatial Architecture Guardrail (`v0.2.0`)** — Save declared architecture contracts in `arkhim.arch.json` to block circular dependencies and forbidden cross-layer imports (`src/ui/ -x-> src/db/`), preview pre-flight **Impact Radius** before edits, and get **Semantic Diffs** (public symbols, routes, dependency edges) per run.
- **Time-Travel Replay, Green Checkpoint Rollback &amp; Kill-Switch (`v0.2.0`)** — Unified `TimelineRecorder` (`replay.jsonl`), `verifiedGreen` checkpoints with post-run snapshots, 1-click rollback to the last verified green state, and immediate process/stream kill-switch.
- **Headless Autonomous CLI Runner (`v0.2.0`)** — Run `arkhim-dive run --task "..." --sandbox docker --verify full --allow-path src/ --max-cost 0.30 --worktree` without Electron GUI, governed by a **Capability Manifest** and emitting an **Evidence Bundle** (`evidence.json` + `replay.jsonl`).

---

## Security, Threat Model &amp; Engineering Reliability

- **Docker Sandbox (Real Isolation Boundary)** — Automatically enabled when Docker Engine is detected on the host. Routes both `run_command` and `start_server` through hardened containers (`--cap-drop=ALL`, `--security-opt=no-new-privileges`, memory/PID limits, `--network=none` for commands, loopback-only port binding for servers) and fails closed if Docker is offline.
- **Policy Gate (UX Guard, Not a Security Boundary)** — Regex-based command blocking (`policy.js`) catches common destructive commands and logs every decision to a tamper-evident **SHA-256 hash-chained audit trail** (`policy-audit.jsonl`). Because shell aliases, encoded commands, and interpreters can bypass regex matching, treat the policy gate as an operator UX guard and use the **Docker Sandbox** whenever running untrusted or model-generated commands.
- **Authenticated Loopback Preview &amp; Bridge Isolation** — `/preview/` requires a session Bearer token, `?token=` query parameter, or `SameSite=Strict` preview cookie (blocking drive-by cross-site reads). The `<webview>` warns before opening external URLs and disables `__ARKHIM_TRACE__` / `__ARKHIM_PICK__` bridges for non-localhost origins.
- **Skill Approval Gate &amp; XSS-Safe Rendering** — Custom skills installed by models require explicit operator gate approval, workspace skills (`.arkhim/skills/*.md`) are disabled until explicitly enabled, and skill metadata is rendered with `textContent` (zero `innerHTML` interpolation).
- **Deterministic Multi-Language Verifier** — Validates JS, TS, JSON, HTML inline `<script>`, CSS, Rust, and Python syntax before saving or completing a turn, paired with 1-click **Rewind** snapshots.
- **Encrypted Key Storage &amp; Secret Redaction** — API keys are encrypted on disk via Electron `safeStorage` when available (if OS `safeStorage` is unavailable, prefer passing `OPENROUTER_API_KEY` via environment variable rather than persisting on disk). Rotating runtime logs automatically redact OpenRouter keys, `arkhim_` tokens, and Bearer tokens.

---

## Quickstart

### Prerequisites

- **Node.js 22.13+**
- An **OpenRouter** API key *or* a local model runtime (**Ollama** / **LM Studio**)

### Run in Development

```bash
git clone https://github.com/Ntooxx/Arkhim.git
cd Arkhim
npm install
npm start
```

### Build Windows Desktop App (`ARKHIM.exe`)

```bash
# Unpacked portable folder (dist/win-unpacked/ARKHIM.exe)
npm run dist:win:dir

# Full Windows NSIS installer
npm run dist:win
```

---

## Built-in Demos

Open **`Projects → Showcase Demos`** inside ARKHIM IDE to try two ready-to-run apps immediately:

1. **`demos/neon-saas-dashboard`** — Dark-mode SaaS AI Telemetry dashboard with a 60 FPS canvas chart, CSS `:root` tuner variables, and a `DeployPipeline` state machine (`IDLE → VALIDATING → DEPLOYING → RUNNING`).
2. **`demos/orbital-3d-synth`** — 60 FPS 3D Orbital Particle Synth wired to `window.__ARKHIM_PARAMS__` for zero-token live slider morphing and deterministic source patching.

---

## Verification &amp; Testing

```bash
# Prettier format check + 41 automated unit & integration tests
npm run check

# Live Electron GUI E2E smoke suite (17 GUI/IPC assertions, 0 console errors)
npm run test:e2e
```

---

## Project Structure

```text
app/mission-control/   # Renderer UI, Spatial Map, Behavior Graph, CodeMirror Inspector, Harness & Tools
scripts/               # Electron main process, IPC bridge, E2E runner & CLI entrypoints
demos/                 # Built-in demo apps (SaaS Dashboard & Orbital 3D Synth)
docs/screenshots/      # Live Electron screenshots for documentation
test/                  # 41 automated unit & integration tests
packaging/             # electron-builder Windows packaging config
website/               # Public beta landing page
gateway/               # Optional Cloudflare Worker + Stripe pay-as-you-go proxy
```

---

## License

Licensed under the **Apache License 2.0** — see [`LICENSE`](./LICENSE) for details.  
Copyright © 2026 [Arkhim](https://github.com/Ntooxx).
