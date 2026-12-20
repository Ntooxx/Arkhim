// ARKHIM LLM Transport — OpenRouter & Local OpenAI-Compatible SSE Streaming Client
// Handles ephemeral prompt caching, HTTP 400 fallback, live reasoning/code streaming,
// provider connection tests, and Ollama / LM Studio / llama.cpp runtime auto-discovery.

async function testProviderConnection({
  fetchImpl,
  backend,
  apiKey,
  localBaseUrl,
  arkhimCloudUrl = "https://api.arkhim.dev/v1",
}) {
  const t0 = performance.now();
  const isLocal = backend === "local";
  const isArkhim = backend === "arkhim";
  if (!isLocal && !apiKey) {
    return {
      ok: false,
      latencyMs: 0,
      detail: isArkhim
        ? "No ARKHIM Credits token configured. Sign in or paste your arkhim_ token."
        : "No API key configured for OpenRouter.",
    };
  }
  const url = isLocal
    ? `${String(localBaseUrl || "http://127.0.0.1:11434/v1").replace(/\/+$/, "")}/models`
    : isArkhim
      ? `${String(arkhimCloudUrl || "https://api.arkhim.dev/v1").replace(/\/+$/, "")}/balance`
      : "https://openrouter.ai/api/v1/models";
  const headers = {};
  if (!isLocal) headers.Authorization = `Bearer ${apiKey}`;
  else if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  try {
    const res = await fetchImpl(url, {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(6000),
    });
    const latencyMs = Math.round(performance.now() - t0);
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      return {
        ok: false,
        status: res.status,
        latencyMs,
        detail: `HTTP ${res.status}: ${body.slice(0, 120) || "Authentication failed"}`,
      };
    }
    const data = await res.json().catch(() => ({}));
    const modelCount = Array.isArray(data?.data) ? data.data.length : 0;
    return {
      ok: true,
      status: res.status,
      latencyMs,
      modelCount,
      detail: isLocal
        ? `Connected to Local Runtime (${modelCount} models · ${latencyMs}ms)`
        : `OpenRouter key verified (${modelCount} models · ${latencyMs}ms)`,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Math.round(performance.now() - t0),
      detail: err?.message || "Connection failed",
    };
  }
}

async function fetchLocalModels({ fetchImpl, baseUrl }) {
  const clean = String(baseUrl || "http://127.0.0.1:11434/v1").replace(
    /\/+$/,
    "",
  );
  try {
    const res = await fetchImpl(`${clean}/models`, {
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return { ok: false, error: `HTTP_${res.status}`, models: [] };
    const data = await res.json();
    const models = (Array.isArray(data?.data) ? data.data : [])
      .map((m) => m.id)
      .filter(Boolean);
    return { ok: true, baseUrl: clean, models };
  } catch (err) {
    return {
      ok: false,
      error: err?.message || "LOCAL_ENDPOINT_UNREACHABLE",
      models: [],
    };
  }
}

async function probeLocalRuntimes({ fetchImpl, customBaseUrl }) {
  const candidates = [
    { name: "Ollama", baseUrl: "http://127.0.0.1:11434/v1" },
    { name: "LM Studio", baseUrl: "http://127.0.0.1:1234/v1" },
    { name: "llama.cpp / vLLM", baseUrl: "http://127.0.0.1:8080/v1" },
  ];
  const customClean = String(customBaseUrl || "").replace(/\/+$/, "");
  if (customClean && !candidates.some((c) => c.baseUrl === customClean)) {
    candidates.unshift({ name: "Custom Local", baseUrl: customClean });
  }
  const results = await Promise.all(
    candidates.map(async (c) => {
      const t0 = performance.now();
      const r = await fetchLocalModels({ fetchImpl, baseUrl: c.baseUrl });
      return {
        name: c.name,
        baseUrl: c.baseUrl,
        online: Boolean(r.ok),
        models: r.models || [],
        latencyMs: Math.round(performance.now() - t0),
        error: r.ok ? null : r.error,
      };
    }),
  );
  const allModels = results.flatMap((ep) =>
    ep.models.map((m) => ({
      model: m,
      runtime: ep.name,
      baseUrl: ep.baseUrl,
    })),
  );
  return { ok: true, endpoints: results, models: allModels };
}

function extractPartialCodePreview(rawArgs) {
  const pathMatch = rawArgs.match(/"path"\s*:\s*"([^"]+)"/);
  const contentIdx = rawArgs.indexOf('"content"');
  let snippet = "";
  if (contentIdx >= 0) {
    const colon = rawArgs.indexOf(":", contentIdx);
    const quote = rawArgs.indexOf('"', colon + 1);
    if (quote >= 0) {
      snippet = rawArgs
        .slice(quote + 1)
        .replace(/\\n/g, "\n")
        .replace(/\\t/g, "  ")
        .replace(/\\"/g, '"');
    }
  }
  return {
    path: pathMatch ? pathMatch[1] : "",
    tail: snippet.split("\n").slice(-8).join("\n"),
  };
}

async function streamChatTurn({
  fetchImpl,
  signal,
  backend,
  localBaseUrl,
  arkhimCloudUrl = "https://api.arkhim.dev/v1",
  apiKey,
  model,
  temperature,
  maxTokens,
  reasoningEffort,
  arkhimTier = "",
  messages,
  tools,
  streamChat = false,
  emit = () => {},
}) {
  const reqStart = performance.now();
  const isLocal = backend === "local";
  const isArkhim = backend === "arkhim";
  const endpoint = isLocal
    ? `${String(localBaseUrl || "http://127.0.0.1:11434/v1").replace(/\/+$/, "")}/chat/completions`
    : isArkhim
      ? `${String(arkhimCloudUrl || "https://api.arkhim.dev/v1").replace(/\/+$/, "")}/chat/completions`
      : "https://openrouter.ai/api/v1/chat/completions";
  const headers = { "Content-Type": "application/json" };
  if (!isLocal) {
    headers.Authorization = `Bearer ${apiKey}`;
    headers["X-Title"] = "Arkhim Dive Mission Control";
    if (isArkhim && arkhimTier) headers["X-ARKHIM-Tier"] = String(arkhimTier);
  } else if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  // Prompt Caching: attach ephemeral cache_control breakpoint on static system prompt
  // for OpenRouter (cuts multi-turn input token costs 50-75% on Claude/Gemini).
  const wireMessages =
    !isLocal &&
    Array.isArray(messages) &&
    messages[0]?.role === "system" &&
    typeof messages[0].content === "string"
      ? [
          {
            role: "system",
            content: [
              {
                type: "text",
                text: messages[0].content,
                cache_control: { type: "ephemeral" },
              },
            ],
          },
          ...messages.slice(1),
        ]
      : messages;

  const payloadBody = {
    model,
    messages: wireMessages,
    tools,
    tool_choice: "auto",
    stream: streamChat,
    temperature,
    max_tokens: maxTokens,
  };
  if (!isLocal && ["low", "medium", "high"].includes(reasoningEffort)) {
    payloadBody.reasoning = { effort: reasoningEffort };
  }

  let res = await fetchImpl(endpoint, {
    method: "POST",
    signal,
    headers,
    body: JSON.stringify(payloadBody),
  });

  // Resilient runtime fallback: if provider rejects cache_control, reasoning, or max_tokens with 400, retry cleanly
  if (res.status === 400) {
    const errText = await res.text().catch(() => "");
    if (
      /reasoning|max_tokens|cache_control|content|unsupported|invalid/i.test(
        errText,
      )
    ) {
      const retryBody = { ...payloadBody, messages };
      delete retryBody.reasoning;
      if (/max_tokens/i.test(errText)) delete retryBody.max_tokens;
      res = await fetchImpl(endpoint, {
        method: "POST",
        signal,
        headers,
        body: JSON.stringify(retryBody),
      });
    } else {
      throw new Error(`OpenRouter HTTP 400: ${errText.slice(0, 240)}`);
    }
  }

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(
      `${isLocal ? "Local Runtime" : "OpenRouter"} HTTP ${res.status}: ${body.slice(0, 240)}`,
    );
  }

  const contentType = String(res.headers?.get?.("content-type") || "");
  const isSse =
    streamChat &&
    res.body &&
    typeof res.body.getReader === "function" &&
    contentType.includes("text/event-stream");

  let message = { role: "assistant", content: "", tool_calls: [] };
  let usage = null;

  if (isSse) {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    const tcMap = new Map();
    let buf = "";
    const streamId = `s-${Date.now().toString(36)}`;
    const reasonId = `r-${Date.now().toString(36)}`;
    let emittedStart = false;
    let reasoningText = "";
    let toolArgBytes = 0;
    let lastStreamStatusAt = -1000;
    let lastReasonEmitAt = -1000;
    let lastToolStreamAt = -1000;

    const emitStreamProgress = (text) => {
      const now = performance.now();
      if (now - lastStreamStatusAt < 220) return;
      lastStreamStatusAt = now;
      emit("status", { running: true, text });
    };

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() || "";
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (payload === "[DONE]") continue;
        let chunk;
        try {
          chunk = JSON.parse(payload);
        } catch {
          continue;
        }
        if (chunk.usage) usage = chunk.usage;
        const delta = chunk?.choices?.[0]?.delta;
        if (!delta) continue;
        const reasonDelta = delta.reasoning || delta.reasoning_content || "";
        if (reasonDelta) {
          reasoningText += String(reasonDelta);
          const k =
            reasoningText.length >= 1000
              ? `${(reasoningText.length / 1000).toFixed(1)}k`
              : `${reasoningText.length}`;
          emitStreamProgress(`REASONING · ${k} chars`);
          const now = performance.now();
          if (now - lastReasonEmitAt >= 120) {
            lastReasonEmitAt = now;
            emit("reasoning", {
              id: reasonId,
              text: reasoningText,
              streaming: true,
              ts: Date.now(),
            });
          }
        }
        if (delta.content) {
          message.content += delta.content;
          emit("chat", {
            id: streamId,
            role: "assistant",
            text: message.content,
            streaming: true,
            ts: Date.now(),
          });
          emittedStart = true;
        }
        if (Array.isArray(delta.tool_calls)) {
          for (const tc of delta.tool_calls) {
            const idx = tc.index ?? 0;
            if (!tcMap.has(idx)) {
              tcMap.set(idx, {
                id: tc.id || `tc_${idx}_${Date.now()}`,
                type: "function",
                function: { name: "", arguments: "" },
              });
            }
            const acc = tcMap.get(idx);
            if (tc.id) acc.id = tc.id;
            if (tc.function?.name) acc.function.name += tc.function.name;
            if (tc.function?.arguments) {
              acc.function.arguments += tc.function.arguments;
              toolArgBytes += tc.function.arguments.length;
              const kb = (toolArgBytes / 1024).toFixed(1);
              emitStreamProgress(
                `STREAMING ${acc.function.name || "tool"} · ${kb} KB`,
              );
              const now = performance.now();
              if (
                now - lastToolStreamAt >= 180 &&
                ["write_file", "edit_file"].includes(acc.function.name)
              ) {
                lastToolStreamAt = now;
                const preview = extractPartialCodePreview(
                  acc.function.arguments,
                );
                emit("toolStream", {
                  tool: acc.function.name,
                  path: preview.path,
                  tail: preview.tail,
                  bytes: toolArgBytes,
                  streaming: true,
                });
              }
            }
          }
        }
      }
    }
    if (reasoningText) {
      emit("reasoning", {
        id: reasonId,
        text: reasoningText,
        streaming: false,
        ts: Date.now(),
      });
    }
    if (toolArgBytes > 0) {
      emit("toolStream", { streaming: false, bytes: toolArgBytes });
    }
    if (emittedStart) {
      emit("chat", {
        id: streamId,
        role: "assistant",
        text: message.content,
        streaming: false,
        ts: Date.now(),
      });
    }
    message.tool_calls = Array.from(tcMap.values());
  } else {
    const data = await res.json();
    usage = data?.usage || null;
    const choice = data?.choices?.[0]?.message;
    if (!choice) throw new Error("Empty response from OpenRouter");
    message = {
      role: "assistant",
      content: choice.content || "",
      tool_calls: Array.isArray(choice.tool_calls) ? choice.tool_calls : [],
    };
    if (streamChat && message.content.trim()) {
      emit("chat", {
        role: "assistant",
        text: message.content.trim(),
        ts: Date.now(),
      });
    }
  }

  return {
    message,
    usage,
    latencyMs: Math.round(performance.now() - reqStart),
  };
}

module.exports = {
  testProviderConnection,
  fetchLocalModels,
  probeLocalRuntimes,
  streamChatTurn,
};
