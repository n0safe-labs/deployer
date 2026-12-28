"""Typed errors and credential redaction for the Deployer Runtime SDK.

The base class is intentionally named :class:`RuntimeError` to match the
cross-language SDK taxonomy.  Everything thrown by this package derives from it,
and no error retains the original upstream exception as a cause.
"""

from __future__ import annotations

import json
import re
from typing import Any


def redact_secret(value: str, token: str | None = None) -> str:
    """Return *value* with the exact token, bearer credentials and auth headers removed."""
    redacted = value
    if token:
        redacted = redacted.replace(token, "[REDACTED]")
    redacted = re.sub(
        r"\b(Bearer|Basic)\s+[^\s,;]+",
        r"\1 [REDACTED]",
        redacted,
        flags=re.IGNORECASE,
    )
    redacted = re.sub(
        r"\b(x-api-key|authorization)([\"']?\s*[:=]\s*[\"']?)[^\s\"',;}]+",
        r"\1\2[REDACTED]",
        redacted,
        flags=re.IGNORECASE,
    )
    return redacted


def redact_value(value: Any, token: str | None = None) -> Any:
    """Recursively redact strings in decoded response data without mutating it."""
    if isinstance(value, str):
        return redact_secret(value, token)
    if isinstance(value, list):
        return [redact_value(item, token) for item in value]
    if isinstance(value, tuple):
        return [redact_value(item, token) for item in value]
    if isinstance(value, dict):
        return {
            (redact_secret(key, token) if isinstance(key, str) else key): redact_value(
                item, token
            )
            for key, item in value.items()
        }
    return value


class RuntimeError(Exception):
    """Base class for every error raised by the Deployer Runtime SDK."""

    is_runtime_error = True

    def __init__(
        self,
        kind: str,
        message: str,
        *,
        status: int | None = None,
        code: str | None = None,
        details: Any = None,
        orpc_code: str | None = None,
        request_id: str | None = None,
        retryable: bool | None = None,
        body: Any = None,
    ) -> None:
        self.kind = kind
        self.message = message
        self.status = status
        self.code = code
        self.details = details
        self.orpc_code = orpc_code
        self.request_id = request_id
        self.body = body
        if retryable is None:
            retryable = (
                kind == "network"
                or status == 429
                or (status is not None and status >= 500 and status != 501)
            )
        self.retryable = bool(retryable)
        super().__init__(message)

    def __str__(self) -> str:
        return self.message


class RuntimeHttpError(RuntimeError):
    """An HTTP refusal, malformed successful response, or mid-stream SSE error."""

    def __init__(
        self,
        status: int,
        message: str,
        *,
        code: str | None = None,
        details: Any = None,
        orpc_code: str | None = None,
        request_id: str | None = None,
        retryable: bool | None = None,
        body: Any = None,
    ) -> None:
        super().__init__(
            "http",
            message,
            status=status,
            code=code,
            details=details,
            orpc_code=orpc_code,
            request_id=request_id,
            retryable=retryable,
            body=body,
        )


class RuntimeNetworkError(RuntimeError):
    """A socket, path, or connection failure distinct from an HTTP answer."""

    def __init__(
        self,
        message: str,
        errno: str | None = None,
        socket_path: str | None = None,
    ) -> None:
        super().__init__("network", message)
        self.errno = errno
        self.socket_path = socket_path


class RuntimeTimeoutError(RuntimeError):
    """No response headers arrived before the configured header deadline."""

    def __init__(self, message: str, timeout_ms: float | int | None = None) -> None:
        super().__init__("timeout", message, retryable=False)
        self.timeout_ms = timeout_ms


class RuntimeAbortError(RuntimeError):
    """The client or request lifetime ended before the call completed."""

    def __init__(self, message: str = "The Deployer Runtime API request was aborted.") -> None:
        super().__init__("aborted", message, retryable=False)


class RuntimeProtocolError(RuntimeError):
    """The declared or server runtime protocol version is not supported."""

    def __init__(
        self,
        expected_version: str = "1",
        actual_version: str | None = None,
        message: str | None = None,
    ) -> None:
        if message is None:
            if actual_version is None:
                message = (
                    "The Deployer Runtime API did not declare a protocol version; "
                    f"this SDK requires {expected_version}."
                )
            else:
                message = (
                    f"The Deployer Runtime API declared protocol {actual_version}; "
                    f"this SDK requires {expected_version}."
                )
        super().__init__("protocol", message, retryable=False)
        self.expected_version = expected_version
        self.actual_version = actual_version


class PlatformAbsentError(RuntimeError):
    """The app is not running with the injected Deployer Runtime configuration."""

    def __init__(self, env_var: str = "DEPLOYER_RUNTIME_SOCKET") -> None:
        super().__init__(
            "platform-absent",
            (
                f"This app is not running on Deployer: {env_var} is not set; "
                f"set {env_var} to the value the runtime injects, or pass "
                "socketPath/token to RuntimeClient."
            ),
            retryable=False,
        )
        self.env_var = env_var


def is_runtime_error(value: Any) -> bool:
    """Return True when *value* is an SDK :class:`RuntimeError`."""
    return isinstance(value, RuntimeError)


def _reject_json_constant(value: str) -> None:
    raise ValueError(f"invalid JSON constant: {value}")


def loads_strict_json(text: str) -> Any:
    """Parse JSON while rejecting NaN and Infinity constants."""
    return json.loads(text, parse_constant=_reject_json_constant)


def _snippet(text: str, token: str | None) -> str | None:
    cleaned = redact_secret(text.strip(), token)
    if not cleaned:
        return None
    cleaned = re.sub(r"\s+", " ", cleaned)
    if len(cleaned) > 200:
        return cleaned[:197] + "..."
    return cleaned


def _http_message(
    status: int,
    code: str | None,
    server_message: str | None,
    snippet: str | None,
) -> str:
    code_part = f" ({code})" if code else ""
    if server_message is not None and server_message.strip() != "":
        detail = server_message
    elif snippet is not None:
        detail = snippet
    else:
        detail = None
    if detail is None:
        return f"The Deployer Runtime API answered {status}{code_part}."
    return f"The Deployer Runtime API answered {status}{code_part}: {detail}"


def _redact_code(value: Any, token: str | None) -> str | None:
    if not isinstance(value, str):
        return None
    if value == "":
        return value
    return redact_secret(value, token)


def http_error_from_text(
    status: int,
    raw_text: str,
    *,
    token: str | None = None,
    request_id: str | None = None,
    retryable: bool | None = None,
) -> RuntimeHttpError:
    """Normalize a transport, OpenAPI/oRPC, or 413 body into a redacted error."""
    parsed: Any = None
    parsed_ok = False
    if raw_text != "":
        try:
            parsed = loads_strict_json(raw_text)
            parsed_ok = True
        except (ValueError, UnicodeError):
            parsed_ok = False

    code: str | None = None
    server_message: str | None = None
    details: Any = None
    orpc_code: str | None = None
    effective_request_id = request_id

    if parsed_ok and isinstance(parsed, dict):
        data = parsed.get("data")
        data_is_dict = isinstance(data, dict)
        top_code = parsed.get("code")
        top_message = parsed.get("message")
        if isinstance(top_code, str):
            code = _redact_code(top_code, token)
        elif data_is_dict:
            code = _redact_code(data.get("code"), token)
        if isinstance(top_message, str):
            server_message = top_message
        elif data_is_dict and isinstance(data.get("message"), str):
            server_message = data["message"]
        if data_is_dict:
            details = redact_value(data, token)
            orpc_code = _redact_code(data.get("orpcCode"), token)
        body_request_id = parsed.get("requestId")
        if isinstance(body_request_id, str) and body_request_id != "":
            effective_request_id = body_request_id
        body = redact_value(parsed, token)
    elif parsed_ok:
        body = redact_value(parsed, token)
    else:
        body = redact_secret(raw_text, token) if raw_text != "" else None

    if isinstance(effective_request_id, str):
        effective_request_id = redact_secret(effective_request_id, token)

    snippet = _snippet(raw_text, token)
    message = redact_secret(
        _http_message(status, code, server_message, snippet),
        token,
    )
    return RuntimeHttpError(
        status,
        message,
        code=code,
        details=details,
        orpc_code=orpc_code,
        request_id=effective_request_id,
        retryable=retryable,
        body=body,
    )


def malformed_response_error(
    status: int,
    *,
    token: str | None = None,
    request_id: str | None = None,
    body: Any = None,
) -> RuntimeHttpError:
    """Build the stable MALFORMED_RESPONSE error for an unreadable 2xx answer."""
    if isinstance(request_id, str):
        request_id = redact_secret(request_id, token)
    message = (
        "The Deployer Runtime API returned a response the SDK could not read "
        f"(status {status})."
    )
    return RuntimeHttpError(
        status,
        redact_secret(message, token),
        code="MALFORMED_RESPONSE",
        request_id=request_id,
        retryable=False,
        body=redact_value(body, token) if body is not None else None,
    )
