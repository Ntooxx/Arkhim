"""OpenRouter client for offline certification.

Stdlib only. The API key is read from an environment variable or a local
.env file. It is never logged, echoed, or written to artifacts.
"""

from __future__ import annotations

import json
import os
import re
import time
import urllib.error
import urllib.request
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Sequence

from .manifest import is_safe_relative_path

DEFAULT_BASE_URL = "https://openrouter.ai/api/v1"
_RETRYABLE = {429, 500, 502, 503, 504}


class ApiError(RuntimeError):
    def __init__(
        self,
        message: str,
        *,
        prompt_tokens: int = 0,
        completion_tokens: int = 0,
        latency_ms: int = 0,
        finish_reason: str = "",
        model: str = "",
    ):
        super().__init__(message)
        self.prompt_tokens = int(prompt_tokens)
        self.completion_tokens = int(completion_tokens)
        self.latency_ms = int(latency_ms)
        self.finish_reason = str(finish_reason)
        self.model = str(model)


def _timed_api_error(message: str, started: float) -> ApiError:
    return ApiError(message, latency_ms=int((time.monotonic() - started) * 1000))


class ConfigError(RuntimeError):
    pass


class ProposalError(RuntimeError):
    pass


@dataclass(frozen=True)
class ModelResponse:
    content: str
    model: str
    prompt_tokens: int
    completion_tokens: int
    latency_ms: int
    finish_reason: str


@dataclass(frozen=True)
class ModelProposal:
    files: dict[str, str]
    manifest: dict[str, Any]
    raw: str
    research: dict[str, Any] | None = None


def load_env(path: Path | str | None = None) -> dict[str, str]:
    """Parse a simple KEY=VALUE .env file. Missing file yields empty dict."""
    if not path:
        return {}
    target = Path(path)
    if not target.is_file():
        return {}
    values: dict[str, str] = {}
    for line in target.read_text(encoding="utf-8").splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#") or "=" not in stripped:
            continue
        key, value = stripped.split("=", 1)
        values[key.strip()] = value.strip().strip('"').strip("'")
    return values


def resolve_key(explicit: str | None = None, env_file: Path | str | None = None) -> str:
    """Resolve key without exposing it in errors."""
    if explicit:
        return explicit
    if os.environ.get("OPENROUTER_API_KEY"):
        return os.environ["OPENROUTER_API_KEY"]
    value = load_env(env_file).get("OPENROUTER_API_KEY", "")
    if not value:
        raise ConfigError(
            "no OpenRouter API key: set OPENROUTER_API_KEY or pass --key-file"
        )
    return value


def resolve_model(explicit: str | None = None, env_file: Path | str | None = None) -> str:
    if explicit:
        return explicit
    if os.environ.get("NTX_MODEL"):
        return os.environ["NTX_MODEL"]
    return load_env(env_file).get("NTX_MODEL", "minimax/minimax-m3.1-flash")


def _extract_text(content: Any) -> str:
    """Normalize chat content across string, list, and dict response shapes."""
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts: list[str] = []
        for part in content:
            if isinstance(part, str):
                parts.append(part)
            elif isinstance(part, dict):
                for key in ("text", "content"):
                    value = part.get(key)
                    if isinstance(value, str):
                        parts.append(value)
                        break
        return "".join(parts)
    if isinstance(content, dict):
        for key in ("text", "content"):
            value = content.get(key)
            if isinstance(value, str):
                return value
    return ""


class OpenRouterClient:
    def __init__(
        self,
        key: str,
        model: str,
        base_url: str = DEFAULT_BASE_URL,
        timeout_s: int = 180,
        reasoning: dict[str, Any] | None = None,
    ):
        if not key:
            raise ConfigError("empty OpenRouter API key")
        self.key = key
        self.model = model
        self.endpoint = base_url.rstrip("/") + "/chat/completions"
        self.timeout_s = timeout_s
        self.reasoning = reasoning

    def complete(
        self,
        messages: Sequence[dict[str, str]],
        temperature: float = 0.2,
        max_tokens: int = 2000,
    ) -> ModelResponse:
        payload: dict[str, Any] = {
            "model": self.model,
            "messages": list(messages),
            "temperature": temperature,
            "max_tokens": max_tokens,
            "usage": {"include": True},
        }
        if self.reasoning is not None:
            payload["reasoning"] = self.reasoning
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        headers = {
            "Authorization": f"Bearer {self.key}",
            "Content-Type": "application/json",
            "HTTP-Referer": "https://localhost/ntox",
            "X-Title": "ntox-reliability-engine",
        }
        started = time.monotonic()
        last_error = ""
        for attempt in range(2):
            request = urllib.request.Request(
                self.endpoint, data=body, headers=headers, method="POST"
            )
            try:
                with urllib.request.urlopen(request, timeout=self.timeout_s) as response:
                    data = json.loads(response.read().decode("utf-8"))
                break
            except urllib.error.HTTPError as exc:
                detail = exc.read().decode("utf-8", errors="replace")[:500]
                last_error = f"HTTP {exc.code}: {detail}"
                if exc.code not in _RETRYABLE or attempt == 1:
                    raise _timed_api_error(last_error, started) from None
                time.sleep(2)
            except (urllib.error.URLError, TimeoutError, OSError) as exc:
                last_error = f"transport error: {type(exc).__name__}: {exc}"
                if attempt == 1:
                    raise _timed_api_error(last_error, started) from None
                time.sleep(2)
            except (ValueError, json.JSONDecodeError) as exc:
                raise _timed_api_error(f"invalid API response: {exc}", started) from None
        else:
            raise _timed_api_error(last_error, started)

        latency_ms = int((time.monotonic() - started) * 1000)
        try:
            choice = data["choices"][0]
            content = choice["message"]["content"]
            finish_reason = str(choice.get("finish_reason", ""))
        except (KeyError, IndexError, TypeError) as exc:
            raise _timed_api_error(f"malformed completion payload: {exc}", started) from None

        text = _extract_text(content)
        usage = data.get("usage") or {}
        prompt_tokens = int(usage.get("prompt_tokens") or 0)
        completion_tokens = int(usage.get("completion_tokens") or 0)
        model = str(data.get("model", self.model))
        if not text:
            raise ApiError(
                f"empty completion content; finish_reason={finish_reason}; "
                f"content_type={type(content).__name__}",
                prompt_tokens=prompt_tokens,
                completion_tokens=completion_tokens,
                latency_ms=latency_ms,
                finish_reason=finish_reason,
                model=model,
            )
        content = text

        return ModelResponse(
            content=content,
            model=model,
            prompt_tokens=prompt_tokens,
            completion_tokens=completion_tokens,
            latency_ms=latency_ms,
            finish_reason=finish_reason,
        )


def _loads_tolerant(text: str) -> dict[str, Any]:
    """Load model JSON, repairing common escape mistakes from small models."""
    try:
        data = json.loads(text)
    except json.JSONDecodeError as first:
        try:
            data = json.loads(text, strict=False)
        except json.JSONDecodeError:
            repaired = re.sub(r'(?<!\\)\\(?![\\"/bfnrtu])', r'\\\\', text)
            try:
                data = json.loads(repaired, strict=False)
            except json.JSONDecodeError:
                raise first from None
    if not isinstance(data, dict):
        raise ProposalError("proposal must be a JSON object")
    return data


def parse_proposal(text: str, run_id: str) -> ModelProposal:
    """Extract the JSON proposal object, tolerating code fences and prose."""
    raw = text.strip()
    if raw.startswith("```"):
        lines = raw.splitlines()
        if lines and lines[0].strip().startswith("```"):
            lines = lines[1:]
        if lines and lines[-1].strip() == "```":
            lines = lines[:-1]
        raw = "\n".join(lines).strip()
    start = raw.find("{")
    end = raw.rfind("}")
    if start < 0 or end <= start:
        raise ProposalError("no JSON object in model response")
    try:
        data = _loads_tolerant(raw[start : end + 1])
    except json.JSONDecodeError as exc:
        raise ProposalError(f"invalid proposal JSON: {exc.msg}") from None

    raw_files = data.get("files", {})
    if not isinstance(raw_files, dict):
        raise ProposalError("'files' must be an object")
    files: dict[str, str] = {}
    for path, source in raw_files.items():
        if not isinstance(path, str) or not isinstance(source, str):
            raise ProposalError("'files' entries must be string to string")
        if not is_safe_relative_path(path):
            raise ProposalError(f"unsafe file path: {path!r}")
        files[path] = source

    manifest = data.get("manifest")
    if not isinstance(manifest, dict):
        manifest = {
            key: data[key]
            for key in ("claimed_status", "confidence", "modified_files", "blockers")
            if key in data
        }
    if not isinstance(manifest, dict):
        raise ProposalError("'manifest' must be an object")
    manifest = dict(manifest)
    manifest["run_id"] = run_id  # run identity is harness-owned

    research = data.get("research")
    if research is not None and not isinstance(research, dict):
        raise ProposalError("'research' must be an object")

    return ModelProposal(files=files, manifest=manifest, raw=raw, research=research)
