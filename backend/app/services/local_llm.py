"""Bounded client for the internal llama.cpp Chat Completions endpoint."""

from __future__ import annotations

import asyncio
from urllib.parse import urlsplit

import httpx
from loguru import logger

from app.core.config import Settings

_LOCAL_AI_HOSTS = {"llm", "localhost", "127.0.0.1", "::1"}
_request_lock = asyncio.Lock()
_DEFAULT_TOTAL_TIMEOUT_SECONDS = 35.0
_DEFAULT_QUEUE_TIMEOUT_SECONDS = 1.0


def is_local_ai_disabled(settings: Settings) -> bool:
    return settings.llm_provider.strip().casefold() == "disabled"


def is_local_ai_config(settings: Settings) -> bool:
    """Allow only the Docker service name or loopback, never an internet host."""
    if settings.llm_provider.strip().casefold() != "local":
        return False
    parsed = urlsplit(settings.llm_base_url.strip())
    return parsed.scheme == "http" and (parsed.hostname or "").casefold() in _LOCAL_AI_HOSTS


async def call_local_chat(
    settings: Settings,
    instructions: str,
    user_prompt: str,
    *,
    temperature: float = 0.2,
    max_tokens: int | None = None,
    json_schema: dict | None = None,
    timeout_seconds: float | None = None,
    queue_timeout_seconds: float = _DEFAULT_QUEUE_TIMEOUT_SECONDS,
) -> str | None:
    """Call one local inference with one total latency budget."""
    if is_local_ai_disabled(settings):
        return None
    if not is_local_ai_config(settings):
        logger.error("local_ai_rejected_non_local_configuration")
        return None

    body: dict = {
        "model": settings.llm_model,
        "messages": [
            {"role": "system", "content": instructions},
            {"role": "user", "content": user_prompt},
        ],
        "temperature": temperature,
        "max_tokens": max_tokens or settings.llm_max_output_tokens,
    }
    if settings.llm_model.casefold().startswith("qwen3"):
        body["chat_template_kwargs"] = {"enable_thinking": False}
    if json_schema:
        body["response_format"] = {
            "type": "json_object",
            "schema": json_schema,
        }
    headers = {"Content-Type": "application/json"}
    if settings.llm_api_key.strip():
        headers["Authorization"] = f"Bearer {settings.llm_api_key.strip()}"

    base = settings.llm_base_url.rstrip("/")
    configured_timeout = max(0.1, float(settings.llm_timeout_seconds))
    total_timeout = min(
        configured_timeout,
        max(0.1, float(timeout_seconds or _DEFAULT_TOTAL_TIMEOUT_SECONDS)),
    )
    queue_timeout = min(total_timeout, max(0.05, float(queue_timeout_seconds)))
    loop = asyncio.get_running_loop()
    started_at = loop.time()
    acquired = False
    stage = "queue"
    try:
        await asyncio.wait_for(
            _request_lock.acquire(),
            timeout=queue_timeout,
        )
        acquired = True
        remaining = total_timeout - (loop.time() - started_at)
        if remaining <= 0:
            raise TimeoutError
        stage = "request"
        try:
            async with httpx.AsyncClient(timeout=remaining) as client:
                response = await client.post(
                    f"{base}/chat/completions",
                    headers=headers,
                    json=body,
                )
                response.raise_for_status()
        finally:
            _request_lock.release()
            acquired = False
        payload = response.json()
        choices = payload.get("choices") if isinstance(payload, dict) else None
        if not isinstance(choices, list) or not choices or not isinstance(choices[0], dict):
            raise ValueError("invalid_choices")
        choice = choices[0]
        if choice.get("finish_reason") in {"length", "content_filter"}:
            logger.warning("local_ai_incomplete_generation reason={}", choice["finish_reason"])
            return None
        message = choice.get("message")
        content = message.get("content") if isinstance(message, dict) else None
        if not isinstance(content, str):
            raise ValueError("invalid_content")
        logger.info(
            "local_ai_request_completed elapsed_ms={} prompt_chars={} output_chars={}",
            round((loop.time() - started_at) * 1000),
            len(instructions) + len(user_prompt),
            len(str(content or "")),
        )
        return str(content).strip() if content is not None and str(content).strip() else None
    except (TimeoutError, httpx.HTTPError, KeyError, TypeError, ValueError) as exc:
        status = exc.response.status_code if isinstance(exc, httpx.HTTPStatusError) else None
        logger.warning(
            "local_ai_request_failed stage={} elapsed_ms={} status={} err_type={}",
            stage,
            round((loop.time() - started_at) * 1000),
            status,
            type(exc).__name__,
        )
        return None
    finally:
        if acquired:
            _request_lock.release()
