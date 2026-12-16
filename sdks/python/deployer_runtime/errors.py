"""Canonical runtime protocol v1 errors and wire-body parsing.

The class named ``RuntimeError`` intentionally mirrors the TypeScript SDK's
``RuntimeError``; Python callers that also use the builtin can still refer to
``builtins.RuntimeError`` or catch ``deployer_runtime.RuntimeAPIError`` (an
alias for this class).
"""
from __future__ import annotations

import json
from typing import Any, Dict, Mapping, Optional

RUNTIME_PROTOCOL_VERSION = 1

STATUS_BY_CODE = {
    "INVALID_ARGUMENT": 400,
    "UNAUTHENTICATED": 401,
    "PERMISSION_DENIED": 403,
    "NOT_FOUND": 404,
    "CONFLICT": 409,
    "FAILED_PRECONDITION": 412,
    "RESOURCE_EXHAUSTED": 429,
    "UNAVAILABLE": 503,
    "DEADLINE_EXCEEDED": 504,
    "INTERNAL": 500,
    "ABORTED": 408,
}

CANONICAL_CODE_ALIASES = {
    "FORBIDDEN": "PERMISSION_DENIED",
    "UNAUTHORIZED": "UNAUTHENTICATED",
    "BAD_REQUEST": "INVALID_ARGUMENT",
    "PAYLOAD_TOO_LARGE": "RESOURCE_EXHAUSTED",
    "INTERNAL_SERVER_ERROR": "INTERNAL",
}

RETRYABLE_CODES = {"RESOURCE_EXHAUSTED", "UNAVAILABLE", "INTERNAL"}


class RuntimeError(Exception):
    """Base error raised by the Python runtime SDK; fields mirror the wire."""

    def __init__(
        self,
        message: str,
        *,
        code: Optional[str] = None,
        status: Optional[int] = None,
        reason: Optional[str] = None,
        details: Any = None,
        body: Any = None,
        request_id: Optional[str] = None,
        retryable: Optional[bool] = None,
        errno: Optional[str] = None,
        socket_path: Optional[str] = None,
    ) -> None:
        super().__init__(message)
        self.message = message
        self.code = code
        self.status = status
        self.reason = reason
        self.details = details
        self.body = body
        self.request_id = request_id
        self.errno = errno
        self.socket_path = socket_path
        if retryable is None:
            retryable = bool(
                code in RETRYABLE_CODES
                or (status is not None and status >= 500 and status != 501)
            )
        self.retryable = retryable

    def __str__(self) -> str:
        return self.message

    def to_dict(self) -> Dict[str, Any]:
        payload: Dict[str, Any] = {
            "message": self.message,
            "code": self.code,
            "status": self.status,
            "reason": self.reason,
            "details": self.details,
            "retryable": self.retryable,
        }
        if self.request_id is not None:
            payload["requestId"] = self.request_id
        if self.errno is not None:
            payload["errno"] = self.errno
        if self.socket_path is not None:
            payload["socketPath"] = self.socket_path
        return payload


class RuntimeHttpError(RuntimeError):
    """Non-2xx HTTP answer with the parsed canonical error body."""


class RuntimeNetworkError(RuntimeError):
    """Unix socket failure (ENOENT, ECONNREFUSED, ECONNRESET, ...)."""

    def __init__(
        self,
        message: str,
        *,
        errno: Optional[str] = None,
        socket_path: Optional[str] = None,
    ) -> None:
        super().__init__(
            message,
            code=errno or "NETWORK_ERROR",
            reason="network-error",
            retryable=True,
            errno=errno,
            socket_path=socket_path,
        )


class RuntimeTimeoutError(RuntimeError):
    """The call or stream did not finish before its local deadline."""

    def __init__(self, message: str, timeout: Optional[float] = None) -> None:
        super().__init__(
            message,
            code="DEADLINE_EXCEEDED",
            reason="timeout",
            retryable=False,
        )
        self.timeout = timeout


class PlatformAbsentError(RuntimeError):
    """The workload is not running on a Deployer runtime (socket/token absent)."""

    def __init__(self, reason: str, message: Optional[str] = None) -> None:
        super().__init__(
            message or "Deployer runtime is unavailable: %s" % reason,
            code="UNAVAILABLE",
            reason=reason,
            retryable=False,
        )


# Convenience alias for callers that do not want to shadow the builtin name.
RuntimeAPIError = RuntimeError


def canonical_code(code: Optional[str]) -> Optional[str]:
    if code is None:
        return None
    return CANONICAL_CODE_ALIASES.get(code, code)


def _redact(value: Any, token: Optional[str]) -> Any:
    if token is None or token == "":
        return value
    if isinstance(value, str):
        return value.replace(token, "[REDACTED]")
    if isinstance(value, list):
        return [_redact(item, token) for item in value]
    if isinstance(value, dict):
        return {key: _redact(item, token) for key, item in value.items()}
    return value


def _parse_body(body: bytes) -> Any:
    if not body:
        return None
    try:
        return json.loads(body.decode("utf-8"))
    except (ValueError, UnicodeDecodeError):
        return body.decode("utf-8", errors="replace")


def parse_http_error(
    status: int,
    headers: Mapping[str, str],
    body: bytes,
    *,
    token: Optional[str] = None,
) -> RuntimeHttpError:
    """Build a canonical error from an HTTP refusal body."""
    parsed = _parse_body(body)
    records = []
    current = parsed
    depth = 0
    while isinstance(current, dict) and depth < 4:
        records.append(current)
        data = current.get("data")
        if isinstance(data, dict):
            current = data
            depth += 1
        else:
            break
    if isinstance(parsed, dict) and "code" not in parsed and isinstance(parsed.get("json"), dict):
        records.insert(0, parsed["json"])

    def first(key: str) -> Any:
        for record in records:
            if key in record and record[key] is not None:
                return record[key]
        return None

    raw_code = first("code")
    code = canonical_code(raw_code if isinstance(raw_code, str) else None)
    message = first("message")
    if not isinstance(message, str) or message == "":
        message = "Runtime API answered %d" % status
    reason = first("reason")
    details = first("details")
    request_id = first("requestId")
    if not isinstance(request_id, str):
        request_id = headers.get("x-request-id")
    retryable = first("retryable")
    if not isinstance(retryable, bool):
        retryable = status == 429 or (status >= 500 and status not in (501, 505))
    code_part = " (%s)" % code if code else ""
    redacted_message = _redact(
        "Runtime API answered %d%s: %s" % (status, code_part, message), token
    )
    return RuntimeHttpError(
        redacted_message,
        code=code,
        status=status,
        reason=reason if isinstance(reason, str) else None,
        details=_redact(details, token),
        body=_redact(parsed, token),
        request_id=request_id if isinstance(request_id, str) else None,
        retryable=retryable,
    )
