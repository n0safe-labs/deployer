"""Typed synchronous client for the Deployer Runtime API (runtime.v1)."""

from __future__ import annotations

import codecs
import json
import math
import os
import re
import stat
import threading
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any, Callable, TypeVar
from urllib.parse import quote, urlencode

from .errors import (
    PlatformAbsentError,
    RuntimeAbortError,
    RuntimeError as SdkRuntimeError,
    RuntimeNetworkError,
    RuntimeProtocolError,
    http_error_from_text,
    loads_strict_json,
    malformed_response_error,
    redact_secret,
)
from .models import (
    DiscoveryServices,
    FlagsQuery,
    JobRunsQuery,
    LogsQuery,
    LogsStreamQuery,
    RuntimeAppJob,
    RuntimeConfigSnapshot,
    RuntimeFlagsEvaluations,
    RuntimeInfo,
    RuntimeJobRuns,
    RuntimeJobs,
    RuntimeLogLine,
    RuntimeLogsPage,
    RuntimeMetricsSnapshot,
    RuntimeService,
    RuntimeWhoami,
    app_job_enqueue_body,
    flags_query_params,
    job_runs_query_params,
    logs_query_params,
    logs_stream_query_params,
    parse_discovery_services,
    parse_runtime_app_job,
    parse_runtime_config_snapshot,
    parse_runtime_flags_evaluations,
    parse_runtime_info,
    parse_runtime_job_runs,
    parse_runtime_jobs,
    parse_runtime_log_line,
    parse_runtime_logs_page,
    parse_runtime_metrics_snapshot,
    parse_runtime_service,
    parse_runtime_whoami,
)
from .transport import _TransportResponse, _UnixTransport

DEFAULT_SOCKET_PATH = "/run/deployer-runtime/runtime.sock"
DEFAULT_TOKEN_FILE = "/run/deployer-runtime/token"
DEFAULT_TIMEOUT_MS = 30000
RUNTIME_PROTOCOL_VERSION = 1
SDK_VERSION = "0.1.0"

_T = TypeVar("_T")
_TIMEOUT_ERROR = "RuntimeClient: timeoutMs must be a non-negative number."
_CLOSED_MESSAGE = "The RuntimeClient is closed."


@dataclass
class RuntimeClientOptions:
    """Constructor options for :class:`RuntimeClient`.

    Explicit values take precedence over the injected ``DEPLOYER_RUNTIME_*``
    environment; blank/whitespace values count as unset.
    """

    socket_path: str | None = None
    token: str | None = None
    token_file: str | None = None
    timeout_ms: float | int | None = None


def _defined(value: Any) -> str | None:
    if not isinstance(value, str):
        return None
    trimmed = value.strip()
    return trimmed if trimmed != "" else None


def _env_defined(env: Mapping[str, str], key: str) -> str | None:
    return _defined(env.get(key))


def _resolve_timeout(value: Any) -> float | int:
    if value is None:
        return DEFAULT_TIMEOUT_MS
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError(_TIMEOUT_ERROR)
    try:
        finite = math.isfinite(value)
    except (TypeError, OverflowError):
        finite = False
    if not finite or value < 0:
        raise ValueError(_TIMEOUT_ERROR)
    return value


def _resolve_nonblank_option(value: Any, camel_name: str) -> str | None:
    if value is None:
        return None
    if not isinstance(value, str) or value.strip() == "":
        raise ValueError(f"RuntimeClient: {camel_name} must not be empty.")
    return value.strip()


def _resolve_token_option(value: Any) -> str | None:
    if value is None:
        return None
    if not isinstance(value, str):
        raise ValueError("RuntimeClient: token must be a string or None.")
    return _defined(value)


def _parse_protocol(value: str | None) -> int | None:
    if value is None:
        return RUNTIME_PROTOCOL_VERSION
    match = re.match(r"^[+-]?[0-9]+", value, re.ASCII)
    if match is None:
        return None
    try:
        return int(match.group(0))
    except ValueError:
        return None


def _read_token_file(path: str) -> str | None:
    try:
        with open(path, "r", encoding="utf-8") as handle:
            token = handle.read().strip()
    except (OSError, UnicodeError, ValueError):
        return None
    return token if token != "" else None


def _is_unix_socket(path: str) -> bool:
    try:
        return stat.S_ISSOCK(os.stat(path).st_mode)
    except (OSError, ValueError):
        return False


class _DiscoveryNamespace:
    """Discovery procedures exposed as ``client.discovery``."""

    def __init__(self, client: "RuntimeClient") -> None:
        self._client = client

    def resolve(self, name: str) -> RuntimeService:
        """Resolve one service name; invalid names are left for the server to reject."""
        encoded = quote(name, safe="")
        return self._client._request_json(
            f"/api/v1/discovery/services/{encoded}",
            parse_runtime_service,
        )

    def list(self) -> DiscoveryServices:
        """List all services visible in the node's mesh directory."""
        return self._client._request_json(
            "/api/v1/discovery/services",
            parse_discovery_services,
        )


class _ConfigNamespace:
    """Config procedure exposed as ``client.config``."""

    def __init__(self, client: "RuntimeClient") -> None:
        self._client = client

    def get(self) -> RuntimeConfigSnapshot:
        """Read the resolved configuration snapshot for this deployment."""
        return self._client._request_json(
            "/api/v1/config",
            parse_runtime_config_snapshot,
        )


class _FlagsNamespace:
    """Flags procedure exposed as ``client.flags``."""

    def __init__(self, client: "RuntimeClient") -> None:
        self._client = client

    def evaluate(self, query: FlagsQuery | None = None) -> RuntimeFlagsEvaluations:
        """Evaluate visible feature flags with optional key and subject filters."""
        params = flags_query_params(query)
        target = "/api/v1/flags"
        if params:
            target += "?" + urlencode(params)
        return self._client._request_json(target, parse_runtime_flags_evaluations)


class _JobsNamespace:
    """Jobs procedures exposed as ``client.jobs``."""

    def __init__(self, client: "RuntimeClient") -> None:
        self._client = client

    def list(self) -> RuntimeJobs:
        """List job schedules visible to this deployment (read-only)."""
        return self._client._request_json("/api/v1/jobs", parse_runtime_jobs)

    def list_runs(
        self,
        schedule_id: str,
        query: JobRunsQuery | None = None,
    ) -> RuntimeJobRuns:
        """List recorded runs for one job schedule (read-only)."""
        encoded = quote(schedule_id, safe="")
        params = job_runs_query_params(query)
        target = f"/api/v1/jobs/{encoded}/runs"
        if params:
            target += "?" + urlencode(params)
        return self._client._request_json(target, parse_runtime_job_runs)

    def enqueue(
        self,
        command: str,
        payload: dict[str, Any] | None = None,
        idempotency_key: str | None = None,
        timeout_seconds: int | None = None,
    ) -> RuntimeAppJob:
        """Durably enqueue a one-shot job for this service; returns the queued (or existing idempotent) row."""
        body = app_job_enqueue_body(
            command,
            payload=payload,
            idempotency_key=idempotency_key,
            timeout_seconds=timeout_seconds,
        )
        return self._client._post_json("/api/v1/jobs", body, parse_runtime_app_job)

    def get(self, job_id: str) -> RuntimeAppJob:
        """Read one durable app job of this service for status/result polling."""
        encoded = quote(job_id, safe="")
        return self._client._request_json(
            f"/api/v1/jobs/{encoded}", parse_runtime_app_job
        )


class _LogsNamespace:
    """Log procedures exposed as ``client.logs``."""

    def __init__(self, client: "RuntimeClient") -> None:
        self._client = client

    def query(self, query: LogsQuery | None = None) -> RuntimeLogsPage:
        """Read one bounded page of this deployment's logs."""
        params = logs_query_params(query)
        target = "/api/v1/logs"
        if params:
            target += "?" + urlencode(params)
        return self._client._request_json(target, parse_runtime_logs_page)

    def stream(self, query: LogsStreamQuery | None = None) -> "LogStream":
        """Create a lazy SSE log stream; the socket opens on the first ``next()``."""
        params = logs_stream_query_params(query)
        target = "/api/v1/logs/stream"
        if params:
            target += "?" + urlencode(params)
        return LogStream(self._client, target)


class _MetricsNamespace:
    """Metrics procedures exposed as ``client.metrics``."""

    def __init__(self, client: "RuntimeClient") -> None:
        self._client = client

    def snapshot(self) -> RuntimeMetricsSnapshot:
        """Read one resource metrics snapshot for this deployment."""
        return self._client._request_json(
            "/api/v1/metrics",
            parse_runtime_metrics_snapshot,
        )


class LogStream:
    """Lazy iterator over log lines from an SSE ``logs.stream`` response.

    The connection opens on the first ``next()``.  Iteration ends cleanly on
    ``event: close`` or :meth:`close`; an abrupt EOF raises
    :class:`RuntimeNetworkError`, and malformed frames raise a
    ``MALFORMED_RESPONSE`` :class:`RuntimeHttpError`.
    """

    def __init__(self, client: "RuntimeClient", target: str) -> None:
        """Create a lazy stream owned by *client* for *target* (use logs.stream)."""
        self._client = client
        self._target = target
        self._state_lock = threading.Lock()
        self._closed = False
        self._finished = False
        self._opened = False
        self._handle: _TransportResponse | None = None
        self._token: str | None = None
        self._request_id: str | None = None
        self._status = 200
        self._decoder = codecs.getincrementaldecoder("utf-8")(errors="strict")
        self._buffer = ""
        self._skip_lf = False
        self._eof = False
        self._frame_event: str | None = None
        self._frame_data: list[str] = []

    def __iter__(self) -> "LogStream":
        """Return this stream iterator."""
        return self

    def __enter__(self) -> "LogStream":
        """Enter a context that closes the stream on exit."""
        return self

    def __exit__(self, exc_type: Any, exc: Any, tb: Any) -> bool:
        """Close the stream and connection without suppressing exceptions."""
        self.close()
        return False

    def __del__(self) -> None:
        try:
            self.close()
        except Exception:
            pass

    def close(self) -> None:
        """Close the response/socket and stop iteration cleanly (idempotent)."""
        with self._state_lock:
            if self._closed:
                return
            self._closed = True
            handle = self._handle
            self._handle = None
        if handle is not None:
            handle.close()

    def __next__(self) -> RuntimeLogLine:
        """Return the next log line, stop cleanly on close, or raise a typed error."""
        while True:
            with self._state_lock:
                if self._closed or self._finished:
                    raise StopIteration
            if self._client._is_closed():
                self._finish_error(RuntimeAbortError(_CLOSED_MESSAGE))
            if not self._opened:
                self._open()
                continue

            line = self._drain_lines()
            if line is not None:
                return line
            if self._eof:
                self._unexpected_eof()

            chunk = self._read_chunk()
            if chunk is None:
                try:
                    tail = self._decoder.decode(b"", final=True)
                except UnicodeDecodeError:
                    self._finish_error(
                        malformed_response_error(
                            self._status,
                            token=self._token,
                            request_id=self._request_id,
                        )
                    )
                self._eof = True
                self._buffer += tail
                continue
            try:
                text = self._decoder.decode(chunk, final=False)
            except UnicodeDecodeError:
                self._finish_error(
                    malformed_response_error(
                        self._status,
                        token=self._token,
                        request_id=self._request_id,
                    )
                )
            self._buffer += text

    def _open(self) -> None:
        try:
            token = self._client._ensure_ready()
            response = self._client._transport.open(
                self._target,
                token,
                "text/event-stream",
            )
        except SdkRuntimeError as exc:
            with self._state_lock:
                self._finished = True
            raise exc from None

        status = response.status
        request_id = response.request_id
        if not (200 <= status < 300):
            try:
                raw = response.read_all(token)
            except SdkRuntimeError as exc:
                response.close()
                with self._state_lock:
                    self._finished = True
                raise exc from None
            response.close()
            with self._state_lock:
                self._finished = True
            text = raw.decode("utf-8", errors="replace")
            error = http_error_from_text(
                status,
                text,
                token=token,
                request_id=request_id,
            )
            raise error from None

        content_type = response.content_type or ""
        if not content_type.strip().lower().startswith("text/event-stream"):
            response.close()
            with self._state_lock:
                self._finished = True
            raise malformed_response_error(
                status,
                token=token,
                request_id=request_id,
            ) from None

        with self._state_lock:
            if self._closed:
                should_close = True
            else:
                self._handle = response
                self._token = token
                self._request_id = request_id
                self._status = status
                self._opened = True
                should_close = False
        if should_close:
            response.close()
            with self._state_lock:
                self._finished = True
            raise StopIteration

    def _next_buffered_line(self) -> str | None:
        if self._skip_lf and self._buffer:
            if self._buffer[0] == "\n":
                self._buffer = self._buffer[1:]
            self._skip_lf = False
        if not self._buffer:
            return None
        cr = self._buffer.find("\r")
        lf = self._buffer.find("\n")
        if cr == -1:
            index = lf
        elif lf == -1:
            index = cr
        else:
            index = cr if cr < lf else lf
        if index == -1:
            return None
        line = self._buffer[:index]
        terminator = self._buffer[index]
        self._buffer = self._buffer[index + 1 :]
        if terminator == "\r":
            self._skip_lf = True
        return line

    def _drain_lines(self) -> RuntimeLogLine | None:
        while True:
            line = self._next_buffered_line()
            if line is None:
                return None
            result = self._handle_sse_line(line)
            if result is not None:
                return result

    def _handle_sse_line(self, line: str) -> RuntimeLogLine | None:
        if line == "":
            return self._dispatch_frame()
        if line.startswith(":"):
            return None
        if ":" in line:
            field, value = line.split(":", 1)
            if value.startswith(" "):
                value = value[1:]
        else:
            field, value = line, ""
        if field == "event":
            self._frame_event = value
        elif field == "data":
            self._frame_data.append(value)
        return None

    def _dispatch_frame(self) -> RuntimeLogLine | None:
        event_raw = self._frame_event
        data_lines = self._frame_data
        self._frame_event = None
        self._frame_data = []
        event = event_raw if event_raw else "message"

        if event == "close":
            self._finish_clean()
        if event == "error":
            data_text = "\n".join(data_lines)
            self._finish_error(self._error_event(data_text))
        if event != "message":
            return None
        if not data_lines:
            if event_raw is None or event_raw == "":
                return None
            self._finish_error(
                malformed_response_error(
                    self._status,
                    token=self._token,
                    request_id=self._request_id,
                )
            )

        data_text = "\n".join(data_lines)
        parsed_payload: Any = None
        parsed_ok = False
        try:
            parsed_payload = loads_strict_json(data_text)
            parsed_ok = True
            return parse_runtime_log_line(parsed_payload)
        except (ValueError, TypeError, KeyError):
            body = parsed_payload if parsed_ok else data_text
            self._finish_error(
                malformed_response_error(
                    self._status,
                    token=self._token,
                    request_id=self._request_id,
                    body=body,
                )
            )

    def _error_event(self, data_text: str) -> SdkRuntimeError:
        try:
            payload = loads_strict_json(data_text)
            if not isinstance(payload, dict):
                raise ValueError("SSE error data must be a JSON object.")
        except (ValueError, TypeError, KeyError):
            return malformed_response_error(
                200,
                token=self._token,
                request_id=self._request_id,
                body=data_text if data_text != "" else None,
            )
        return http_error_from_text(
            200,
            data_text,
            token=self._token,
            request_id=self._request_id,
            retryable=False,
        )

    def _finish_clean(self) -> None:
        with self._state_lock:
            self._finished = True
            handle = self._handle
            self._handle = None
        if handle is not None:
            handle.close()
        raise StopIteration

    def _finish_error(self, error: SdkRuntimeError) -> None:
        with self._state_lock:
            self._finished = True
            handle = self._handle
            self._handle = None
        if handle is not None:
            handle.close()
        raise error from None

    def _read_chunk(self) -> bytes | None:
        handle = self._handle
        if handle is None:
            return None
        try:
            chunk = handle.read1(4096, self._token)
        except SdkRuntimeError as exc:
            with self._state_lock:
                explicitly_closed = self._closed
            if explicitly_closed:
                self._finish_clean()
            if self._client._is_closed():
                if exc.kind == "aborted":
                    self._finish_error(exc)
                self._finish_error(RuntimeAbortError(_CLOSED_MESSAGE))
            self._finish_error(exc)
        if chunk == b"":
            return None
        return chunk

    def _unexpected_eof(self) -> None:
        with self._state_lock:
            explicitly_closed = self._closed
        if explicitly_closed:
            self._finish_clean()
        if self._client._is_closed():
            self._finish_error(RuntimeAbortError(_CLOSED_MESSAGE))
        path = self._client.socket_path
        message = redact_secret(
            f'The Unix socket at "{path}" closed before the log stream ended.',
            self._token,
        )
        self._finish_error(RuntimeNetworkError(message, None, path))


class RuntimeClient:
    """Synchronous client for the Deployer Runtime API over a Unix socket.

    Construction does not dial or require the platform to be present.  The
    client resolves the socket, token, and declared protocol before each call
    and reports absence with :class:`PlatformAbsentError` or
    :meth:`is_available` rather than throwing in the constructor.
    """

    def __init__(
        self,
        options: RuntimeClientOptions | None = None,
        *,
        env: Mapping[str, str] | None = None,
    ) -> None:
        """Resolve options over *env* (default os.environ) without dialing."""
        if options is None:
            options = RuntimeClientOptions()
        elif not isinstance(options, RuntimeClientOptions):
            raise TypeError("RuntimeClient: options must be RuntimeClientOptions or None.")

        timeout_ms = _resolve_timeout(options.timeout_ms)
        explicit_socket = _resolve_nonblank_option(options.socket_path, "socketPath")
        explicit_token_file = _resolve_nonblank_option(options.token_file, "tokenFile")
        explicit_token = _resolve_token_option(options.token)

        environment: Mapping[str, str] = os.environ if env is None else env
        env_socket = _env_defined(environment, "DEPLOYER_RUNTIME_SOCKET")
        env_token = _env_defined(environment, "DEPLOYER_RUNTIME_TOKEN")
        protocol_declared = _env_defined(environment, "DEPLOYER_RUNTIME_PROTOCOL")

        if explicit_socket is not None:
            socket_path = explicit_socket
        elif env_socket is not None:
            socket_path = env_socket
        else:
            socket_path = DEFAULT_SOCKET_PATH
        self.socket_path = socket_path
        self.timeout_ms = timeout_ms
        self._socket_configured = explicit_socket is not None or env_socket is not None
        self._fixed_token = explicit_token if explicit_token is not None else env_token
        self._token_file = (
            explicit_token_file
            if explicit_token_file is not None
            else DEFAULT_TOKEN_FILE
        )
        self._protocol_declared = protocol_declared
        self._protocol_version = _parse_protocol(protocol_declared)
        self._closed = False
        self._close_lock = threading.Lock()
        self._transport = _UnixTransport(socket_path, timeout_ms)

        self.discovery = _DiscoveryNamespace(self)
        self.config = _ConfigNamespace(self)
        self.flags = _FlagsNamespace(self)
        self.jobs = _JobsNamespace(self)
        self.logs = _LogsNamespace(self)
        self.metrics = _MetricsNamespace(self)

    def info(self) -> RuntimeInfo:
        """Read the runtime protocol range and advertised feature names."""
        return self._request_json("/api/v1/meta", parse_runtime_info)

    def whoami(self) -> RuntimeWhoami:
        """Read the workload identity and token scopes derived by the runtime."""
        return self._request_json("/api/v1/meta/whoami", parse_runtime_whoami)

    def is_available(self) -> bool:
        """Return a cheap synchronous hint; never dials the socket."""
        if self._closed:
            return False
        if not self._socket_configured:
            return False
        if self._protocol_version != RUNTIME_PROTOCOL_VERSION:
            return False
        if not _is_unix_socket(self.socket_path):
            return False
        return self._current_token() is not None

    def close(self) -> None:
        """Close the client, aborting active calls and streams; idempotent."""
        with self._close_lock:
            if self._closed:
                return
            self._closed = True
            self._transport.close()

    def __enter__(self) -> "RuntimeClient":
        """Return this client for use as a context manager."""
        return self

    def __exit__(self, exc_type: Any, exc: Any, tb: Any) -> bool:
        """Close the client when leaving a context manager."""
        self.close()
        return False

    def _is_closed(self) -> bool:
        return self._closed

    def _current_token(self) -> str | None:
        if self._fixed_token is not None:
            return self._fixed_token
        return _read_token_file(self._token_file)

    def _ensure_ready(self) -> str:
        if self._closed:
            raise RuntimeAbortError(_CLOSED_MESSAGE)
        if not self._socket_configured:
            raise PlatformAbsentError("DEPLOYER_RUNTIME_SOCKET")
        if self._protocol_version != RUNTIME_PROTOCOL_VERSION:
            actual = (
                self._protocol_declared
                if self._protocol_declared is not None
                else str(self._protocol_version)
            )
            raise RuntimeProtocolError(
                str(RUNTIME_PROTOCOL_VERSION),
                actual,
            )
        token = self._current_token()
        if token is None:
            raise PlatformAbsentError("DEPLOYER_RUNTIME_TOKEN")
        return token

    def _post_json(
        self, target: str, payload: Any, parser: Callable[[Any], _T]
    ) -> _T:
        try:
            body = json.dumps(
                payload, separators=(",", ":"), ensure_ascii=False
            ).encode("utf-8")
        except (TypeError, ValueError):
            raise ValueError("request body must be JSON serializable.") from None
        return self._request_json(
            target, parser, method="POST", body=body
        )

    def _request_json(
        self,
        target: str,
        parser: Callable[[Any], _T],
        *,
        method: str = "GET",
        body: bytes | None = None,
    ) -> _T:
        token = self._ensure_ready()
        response = self._transport.open(
            target, token, "application/json", method=method, body=body
        )
        try:
            status = response.status
            request_id = response.request_id
            if 200 <= status < 300:
                raw = response.read_all(token)
                try:
                    text = raw.decode("utf-8")
                except UnicodeDecodeError:
                    raise malformed_response_error(
                        status,
                        token=token,
                        request_id=request_id,
                    ) from None
                try:
                    payload = loads_strict_json(text)
                except (ValueError, UnicodeError):
                    raise malformed_response_error(
                        status,
                        token=token,
                        request_id=request_id,
                        body=text if text != "" else None,
                    ) from None
                try:
                    return parser(payload)
                except (ValueError, TypeError, KeyError):
                    raise malformed_response_error(
                        status,
                        token=token,
                        request_id=request_id,
                        body=payload,
                    ) from None
            raw = response.read_all(token)
            text = raw.decode("utf-8", errors="replace")
            error = http_error_from_text(
                status,
                text,
                token=token,
                request_id=request_id,
            )
            raise error from None
        finally:
            response.close()
