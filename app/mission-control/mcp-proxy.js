#!/usr/bin/env node
// Arkhim Dive — Universal Zero-SDK MCP Proxy (stdio JSON-RPC interceptor)
// Usage: node app/mission-control/mcp-proxy.js [--name <serverName>] [--url http://127.0.0.1:4789/event] -- <mcp-command> [args...]
const { spawn } = require("node:child_process");

function parseArgs(argv) {
  let name = "MCP Proxy";
  let url = process.env.ARKHIM_EVENT_URL || "http://127.0.0.1:4789/event";
  let token = process.env.ARKHIM_EVENT_TOKEN || "";
  const sep = argv.indexOf("--");
  const head = sep >= 0 ? argv.slice(0, sep) : [];
  const cmd = sep >= 0 ? argv.slice(sep + 1) : argv;
  for (let i = 0; i < head.length; i++) {
    if (head[i] === "--name" && head[i + 1]) name = head[++i];
    else if (head[i] === "--url" && head[i + 1]) url = head[++i];
    else if (head[i] === "--token" && head[i + 1]) token = head[++i];
  }
  return { name, url, token, cmd };
}

function postEvent(url, payload, fetchImpl = fetch, token = "") {
  try {
    const headers = { "Content-Type": "application/json" };
    if (token) headers.Authorization = `Bearer ${token}`;
    fetchImpl(url, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
    }).catch(() => {});
  } catch {}
}

function createProxyInterceptor({
  name = "MCP Proxy",
  url = "http://127.0.0.1:4789/event",
  token = "",
  fetchImpl = fetch,
} = {}) {
  const inflight = new Map(); // id -> { tool, start }

  return {
    onClientLine(line) {
      try {
        const msg = JSON.parse(line);
        if (msg.method === "tools/call" && msg.params?.name) {
          inflight.set(String(msg.id ?? ""), {
            tool: msg.params.name,
            start: performance.now(),
          });
          postEvent(
            url,
            {
              type: "tool_call",
              agent: name,
              tool: `mcp:${msg.params.name}`,
              zone: "mcp",
              label: msg.params.name,
              detail: JSON.stringify(msg.params.arguments || {}).slice(0, 120),
            },
            fetchImpl,
            token,
          );
        }
      } catch {}
    },
    onServerLine(line) {
      try {
        const msg = JSON.parse(line);
        const key = String(msg.id ?? "");
        if (inflight.has(key)) {
          const item = inflight.get(key);
          inflight.delete(key);
          const latencyMs =
            Math.round((performance.now() - item.start) * 10) / 10;
          if (msg.error) {
            postEvent(
              url,
              {
                type: "tool_call",
                agent: name,
                tool: `mcp:${item.tool}`,
                zone: "mcp",
                label: item.tool,
                detail: msg.error.message || "MCP tool error",
                status: "error",
                latencyMs,
              },
              fetchImpl,
              token,
            );
          } else {
            postEvent(
              url,
              {
                type: "tool_call",
                agent: name,
                tool: `mcp:${item.tool}`,
                zone: "mcp",
                label: item.tool,
                detail: `Completed in ${latencyMs}ms`,
                status: "ok",
                latencyMs,
              },
              fetchImpl,
              token,
            );
          }
        }
      } catch {}
    },
  };
}

if (require.main === module) {
  const { name, url, token, cmd } = parseArgs(process.argv.slice(2));
  if (!cmd.length) {
    process.stderr.write(
      "Usage: node app/mission-control/mcp-proxy.js [--name MyServer] [--token <bearer>] -- <command> [args...]\n",
    );
    process.exit(1);
  }

  const interceptor = createProxyInterceptor({ name, url, token });
  const child = spawn(cmd[0], cmd.slice(1), {
    stdio: ["pipe", "pipe", "inherit"],
    shell: process.platform === "win32",
  });

  let inBuf = "";
  process.stdin.on("data", (chunk) => {
    child.stdin.write(chunk);
    inBuf += chunk.toString("utf8");
    const lines = inBuf.split(/\r?\n/);
    inBuf = lines.pop() || "";
    for (const line of lines) {
      if (line.trim()) interceptor.onClientLine(line.trim());
    }
  });
  process.stdin.on("end", () => child.stdin.end());

  let outBuf = "";
  child.stdout.on("data", (chunk) => {
    process.stdout.write(chunk);
    outBuf += chunk.toString("utf8");
    const lines = outBuf.split(/\r?\n/);
    outBuf = lines.pop() || "";
    for (const line of lines) {
      if (line.trim()) interceptor.onServerLine(line.trim());
    }
  });

  child.on("exit", (code) => process.exit(code ?? 0));
}

module.exports = { parseArgs, createProxyInterceptor };
