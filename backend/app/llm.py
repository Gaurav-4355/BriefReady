"""Single-function LLM adapter for BriefReady.

Default provider is xAI Grok (`LLM_PROVIDER=grok`), easily swappable to
`gemini` or `openai` via environment variables.
"""

import os
import re
import time

import httpx

DEFAULT_MODELS = {
    "grok": "grok-3-mini",
    "groq": "openai/gpt-oss-120b",
    "openai": "gpt-4o-mini",
    "gemini": "gemini-2.5-flash",
}

OPENAI_COMPATIBLE_URLS = {
    "grok": "https://api.x.ai/v1/chat/completions",
    "groq": "https://api.groq.com/openai/v1/chat/completions",
    "openai": "https://api.openai.com/v1/chat/completions",
}


class LLMError(RuntimeError):
    """Raised when the configured LLM provider is unavailable or returns an error."""


def _strip_code_fences(text: str) -> str:
    """Remove optional ```json ... ``` markdown wrappers around JSON."""
    cleaned = text.strip()
    match = re.match(r"^```(?:json)?\s*(.*?)\s*```$", cleaned, flags=re.DOTALL | re.IGNORECASE)
    return match.group(1).strip() if match else cleaned


def _resolve_api_key(provider: str) -> str:
    """Resolve API key from LLM_API_KEY or provider-specific fallback env vars."""
    key = os.getenv("LLM_API_KEY", "").strip()
    if key:
        return key

    fallbacks = {
        "grok": ("XAI_API_KEY", "GROK_API_KEY"),
        "groq": ("GROQ_API_KEY",),
        "gemini": ("GEMINI_API_KEY", "GOOGLE_API_KEY"),
        "openai": ("OPENAI_API_KEY",),
    }
    for env_name in fallbacks.get(provider, ()):
        candidate = os.getenv(env_name, "").strip()
        if candidate:
            return candidate
    return ""


def _get_timeout_seconds() -> float:
    raw = os.getenv("LLM_TIMEOUT_SECONDS", "30").strip()
    try:
        val = float(raw)
        return max(1.0, min(val, 120.0))
    except ValueError:
        return 30.0


def _retry_delay(attempt: int) -> float:
    """Exponential backoff delay in seconds (0.5s, 1.0s)."""
    return 0.5 * (2 ** attempt)


def _post_with_retry(
    url: str,
    headers: dict[str, str],
    payload: dict,
    provider_label: str,
) -> httpx.Response:
    """POST to an LLM endpoint with max 2 retries (exponential backoff) on 429/5xx/timeouts."""
    timeout = _get_timeout_seconds()
    max_retries = 2

    for attempt in range(max_retries + 1):
        try:
            with httpx.Client(timeout=timeout) as client:
                response = client.post(url, headers=headers, json=payload)
        except httpx.HTTPError as exc:
            if attempt < max_retries:
                time.sleep(_retry_delay(attempt))
                continue
            raise LLMError(f"Network error contacting {provider_label}: {type(exc).__name__}") from exc

        if response.status_code in (429, 500, 502, 503, 504) and attempt < max_retries:
            time.sleep(_retry_delay(attempt))
            continue
        return response

    raise LLMError(f"Failed contacting {provider_label} after retries.")


def _call_openai_compatible(url: str, api_key: str, model: str, system: str, user: str) -> str:
    """Call an OpenAI-compatible chat completions endpoint (xAI Grok, Groq, or OpenAI)."""
    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
    }
    payload = {
        "model": model,
        "messages": [
            {"role": "system", "content": system},
            {"role": "user", "content": user},
        ],
        "temperature": 0.1,
        "response_format": {"type": "json_object"},
    }

    response = _post_with_retry(url, headers, payload, "LLM provider")

    if response.status_code != 200:
        detail = ""
        try:
            body = response.json()
            err = body.get("error") if isinstance(body, dict) else None
            if isinstance(err, dict):
                detail = str(err.get("message", ""))
            elif isinstance(err, str):
                detail = err
            elif isinstance(body, dict) and "message" in body:
                detail = str(body["message"])
        except ValueError:
            detail = ""
        suffix = f" ({detail[:120]})" if detail else ""
        raise LLMError(f"LLM provider returned HTTP {response.status_code}{suffix}.")

    try:
        data = response.json()
        content = data["choices"][0]["message"]["content"]
    except (ValueError, KeyError, IndexError, TypeError) as exc:
        raise LLMError("LLM provider returned an unexpected response structure.") from exc

    if not isinstance(content, str) or not content.strip():
        raise LLMError("LLM provider returned empty content.")

    return _strip_code_fences(content)


def _call_gemini(api_key: str, model: str, system: str, user: str) -> str:
    """Call Google Gemini generateContent REST API."""
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
    headers = {
        "x-goog-api-key": api_key,
        "Content-Type": "application/json",
    }
    payload = {
        "system_instruction": {"parts": [{"text": system}]},
        "contents": [{"role": "user", "parts": [{"text": user}]}],
        "generationConfig": {
            "temperature": 0.1,
            "responseMimeType": "application/json",
        },
    }

    response = _post_with_retry(url, headers, payload, "Gemini API")

    if response.status_code != 200:
        raise LLMError(f"Gemini API returned HTTP {response.status_code}.")

    try:
        data = response.json()
        text = data["candidates"][0]["content"]["parts"][0]["text"]
    except (ValueError, KeyError, IndexError, TypeError) as exc:
        raise LLMError("Gemini API returned an unexpected response structure.") from exc

    if not isinstance(text, str) or not text.strip():
        raise LLMError("Gemini API returned empty content.")

    return _strip_code_fences(text)


def call_llm(system: str, user: str) -> str:
    """Send system and user prompts to the configured LLM and return raw JSON text."""
    provider = os.getenv("LLM_PROVIDER", "grok").strip().lower() or "grok"
    model = os.getenv("LLM_MODEL", "").strip() or DEFAULT_MODELS.get(provider, "")
    api_key = _resolve_api_key(provider)

    if not api_key:
        raise LLMError(f"Missing API key for provider '{provider}'. Set LLM_API_KEY in .env.")

    # Auto-route Groq keys (gsk_...) when LLM_PROVIDER was left as 'grok'
    if provider == "grok" and api_key.startswith("gsk_"):
        provider = "groq"
        if not os.getenv("LLM_MODEL", "").strip() or model.startswith("grok-"):
            model = DEFAULT_MODELS["groq"]

    if provider in OPENAI_COMPATIBLE_URLS:
        base_url = os.getenv("LLM_BASE_URL", "").strip() or OPENAI_COMPATIBLE_URLS[provider]
        return _call_openai_compatible(base_url, api_key, model, system, user)

    if provider == "gemini":
        return _call_gemini(api_key, model, system, user)

    raise LLMError(f"Unsupported LLM_PROVIDER '{provider}'. Expected one of: grok, groq, gemini, openai.")
