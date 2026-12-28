"""Minimal HTTP/1.1-over-Unix-socket transport using only the standard library."""

from __future__ import annotations

import errno as errno_module
import http.client
import os
import socket
import stat
import threading
from typing import Any

from .errors import (
    RuntimeAbortError,
    RuntimeError as SdkRuntimeError,
    RuntimeNetworkError,
    RuntimeProtocolError,
    RuntimeTimeoutError,
    redact_secret,
)

_MAX_SOCKET_PATH_BYTES = 100
_CLOSED_MESSAGE = "The RuntimeClient is closed."


def _errno_name(exc: BaseException) -> str | None:
    code = getattr(exc, "errno", None)
    if isinstance(code, int):
        return errno_module.errorcode.get(code)
    return None


def _network_message(
    errno_name: str | None,
    detail: str,
    socket_path: str,
    token: str | None,
) -> str:
    if errno_name == "ENOENT":
        message = f'No Unix socket exists at "{socket_path}" (ENOENT).'
    elif errno_name == "ECONNREFUSED":
        message = (
            f'The Unix socket at "{socket_path}" refused the connection '
            "(ECONNREFUSED)."
        )
    elif errno_name == "EACCES":
        message = (
            "Permission denied connecting to the Unix socket at "
            f'"{socket_path}" (EACCES).'
        )
    elif errno_name == "EPIPE":
        message = (
            f'The Unix socket at "{socket_path}" closed while the request was '
            "being written (EPIPE)."
        )
    else:
        safe_detail = redact_secret(detail or "unknown error", token)
        if errno_name is None:
            message = (
                "Could not reach the runtime API over the Unix socket at "
                f'"{socket_path}": {safe_detail}'
            )
        else:
            message = (
                "Could not reach the runtime API over the Unix socket at "
                f'"{socket_path}" ({errno_name}): {safe_detail}'
            )
    return redact_secret(message, token)


def _network_error_from_exception(
    exc: BaseException,
    token: str | None,
    socket_path: str,
) -> RuntimeNetworkError:
    errno_name: str | None = None
    if isinstance(exc, http.client.RemoteDisconnected):
        detail = "The Unix socket request closed before a response arrived."
    elif isinstance(exc, OSError):
        errno_name = _errno_name(exc)
        detail = exc.strerror if getattr(exc, "strerror", None) else str(exc)
    else:
        detail = str(exc) or "unknown error"
    message = _network_message(errno_name, detail, socket_path, token)
    return RuntimeNetworkError(message, errno_name, socket_path)


def _timeout_error(
    socket_path: str,
    timeout_ms: float | int,
    token: str | None,
) -> RuntimeTimeoutError:
    message = redact_secret(
        f'The runtime API did not answer within {timeout_ms}ms over the Unix '
        f'socket at "{socket_path}".',
        token,
    )
    return RuntimeTimeoutError(message, timeout_ms)


def _validate_socket_path(path: str, token: str | None) -> None:
    def fail(reason: str, errno_name: str) -> None:
        display = path if isinstance(path, str) else str(path)
        message = redact_secret(
            f'Invalid Unix socket path "{display}": {reason} ({errno_name}).',
            token,
        )
        raise RuntimeNetworkError(message, errno_name, path) from None

    if not isinstance(path, str) or path == "":
        fail("the path must not be empty", "EINVAL")
    assert isinstance(path, str)
    if not path.startswith("/"):
        fail("the path must be absolute", "EINVAL")
    if "\x00" in path:
        fail("the path must not contain a NUL byte", "EINVAL")
    if path.endswith("/"):
        fail("the path must not end with '/'", "EINVAL")
    try:
        encoded = path.encode("utf-8")
    except UnicodeEncodeError:
        fail("the path must be valid UTF-8", "EINVAL")
    assert isinstance(encoded, (bytes, bytearray))
    if len(encoded) > _MAX_SOCKET_PATH_BYTES:
        fail(
            f"the path is too long ({len(encoded)} UTF-8 bytes, maximum "
            f"{_MAX_SOCKET_PATH_BYTES})",
            "ENAMETOOLONG",
        )


def _check_socket_exists(path: str, token: str | None) -> None:
    try:
        info = os.stat(path)
    except OSError as exc:
        errno_name = _errno_name(exc)
        detail = exc.strerror if getattr(exc, "strerror", None) else str(exc)
        message = _network_message(errno_name, detail, path, token)
        raise RuntimeNetworkError(message, errno_name, path) from None
    except ValueError as exc:
        message = _network_message("EINVAL", str(exc), path, token)
        raise RuntimeNetworkError(message, "EINVAL", path) from None
    if not stat.S_ISSOCK(info.st_mode):
        message = redact_secret(
            f'The path "{path}" exists but is not a Unix socket (ENOTSOCK).',
            token,
        )
        raise RuntimeNetworkError(message, "ENOTSOCK", path) from None


class _UnixHTTPConnection(http.client.HTTPConnection):
    """HTTP/1.1 connection whose connect() dials an AF_UNIX path."""

    def __init__(self, socket_path: str, timeout: float | None) -> None:
        super().__init__("deployer", timeout=timeout)
        self._socket_path = socket_path

    def connect(self) -> None:
        sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        try:
            if self.timeout is not None:
                sock.settimeout(self.timeout)
            sock.connect(self._socket_path.encode("utf-8"))
        except BaseException:
            sock.close()
            raise
        self.sock = sock


class _TransportHandle:
    """Owns one connection/socket so close() can interrupt a blocking read."""

    def __init__(
        self,
        transport: "_UnixTransport",
        conn: _UnixHTTPConnection,
        sock: socket.socket,
        response: http.client.HTTPResponse | None = None,
    ) -> None:
        self._transport = transport
        self._conn = conn
        self._sock = sock
        self._lock = threading.Lock()
        self._closed = False
        self._response = response

    @property
    def closed(self) -> bool:
        with self._lock:
            return self._closed

    def attach_response(self, response: http.client.HTTPResponse) -> bool:
        with self._lock:
            if self._closed:
                return False
            self._response = response
            return True

    def close(self) -> None:
        with self._lock:
            if self._closed:
                return
            self._closed = True
            response = self._response
            self._response = None
            try:
                self._sock.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass
            if response is not None:
                try:
                    response.close()
                except Exception:
                    pass
            try:
                self._sock.close()
            except OSError:
                pass
            try:
                self._conn.close()
            except Exception:
                pass
        self._transport._discard(self)


class _TransportResponse:
    """An open response whose lifetime is tied to a tracked transport handle."""

    def __init__(
        self,
        transport: "_UnixTransport",
        handle: _TransportHandle,
        response: http.client.HTTPResponse,
        status: int,
        request_id: str | None,
        content_type: str | None,
    ) -> None:
        self._transport = transport
        self._handle = handle
        self.response = response
        self.status = status
        self.request_id = request_id
        self.content_type = content_type

    def read_all(self, token: str | None) -> bytes:
        """Read the full unary body without an SDK deadline."""
        return self._transport._read_all(self, token)

    def read1(self, size: int, token: str | None) -> bytes:
        """Read one chunk of a streaming body without an SDK deadline."""
        return self._transport._read1(self, size, token)

    def close(self) -> None:
        """Close the response, socket, and remove it from active tracking."""
        self._handle.close()


class _UnixTransport:
    """One-connection-per-request Unix-socket HTTP transport."""

    def __init__(self, socket_path: str, timeout_ms: float | int) -> None:
        self.socket_path = socket_path
        self.timeout_ms = timeout_ms
        self._lock = threading.Lock()
        self._closed = False
        self._active: set[_TransportHandle] = set()

    def is_closed(self) -> bool:
        """Return whether close() has been called."""
        return self._closed

    def close(self) -> None:
        """Idempotently shut down every active connection/socket."""
        with self._lock:
            if self._closed:
                return
            self._closed = True
            active = list(self._active)
        for handle in active:
            handle.close()

    def _register(self, handle: _TransportHandle) -> bool:
        with self._lock:
            if self._closed:
                return False
            self._active.add(handle)
            return True

    def _discard(self, handle: _TransportHandle) -> None:
        with self._lock:
            self._active.discard(handle)

    def _map_exception(
        self,
        exc: BaseException,
        token: str | None,
    ) -> SdkRuntimeError:
        if isinstance(exc, SdkRuntimeError):
            return exc
        if self._closed:
            return RuntimeAbortError(_CLOSED_MESSAGE)
        if isinstance(exc, (socket.timeout, TimeoutError)):
            return _timeout_error(self.socket_path, self.timeout_ms, token)
        return _network_error_from_exception(exc, token, self.socket_path)

    def open(
        self,
        target: str,
        token: str,
        accept: str,
        *,
        method: str = "GET",
        body: bytes | None = None,
        content_type: str | None = None,
    ) -> _TransportResponse:
        """Open one request (GET by default, optional POST body), validate 2xx version header."""
        if self._closed:
            raise RuntimeAbortError(_CLOSED_MESSAGE) from None
        _validate_socket_path(self.socket_path, token)
        _check_socket_exists(self.socket_path, token)

        timeout_seconds: float | None = None
        if self.timeout_ms > 0:
            timeout_seconds = float(self.timeout_ms) / 1000.0
        conn = _UnixHTTPConnection(self.socket_path, timeout_seconds)
        handle: _TransportHandle | None = None
        try:
            try:
                conn.connect()
            except Exception as exc:
                raise self._map_exception(exc, token) from None

            sock = conn.sock
            if sock is None:
                raise RuntimeNetworkError(
                    _network_message(
                        None,
                        "The Unix socket did not provide a connection.",
                        self.socket_path,
                        token,
                    ),
                    None,
                    self.socket_path,
                )
            handle = _TransportHandle(self, conn, sock)
            if not self._register(handle):
                handle.close()
                raise RuntimeAbortError(_CLOSED_MESSAGE) from None

            try:
                conn.putrequest(
                    method,
                    target,
                    skip_host=True,
                    skip_accept_encoding=True,
                )
                conn.putheader("Host", "deployer")
                conn.putheader("Authorization", f"Bearer {token}")
                conn.putheader("X-Deployer-Runtime-Version", "1")
                conn.putheader("Accept", accept)
                conn.putheader("Connection", "close")
                if body is not None:
                    conn.putheader(
                        "Content-Type", content_type or "application/json"
                    )
                    conn.putheader("Content-Length", str(len(body)))
                conn.endheaders(body)
            except Exception as exc:
                mapped = self._map_exception(exc, token)
                handle.close()
                raise mapped from None

            try:
                response = conn.getresponse()
            except Exception as exc:
                mapped = self._map_exception(exc, token)
                handle.close()
                raise mapped from None

            # Headers arrived: the deadline is spent. Clear the socket timeout so
            # a followed SSE body or slow unary body is never cut by timeout_ms.
            try:
                sock.settimeout(None)
            except OSError as exc:
                if self._closed or handle.closed:
                    try:
                        response.close()
                    except Exception:
                        pass
                    handle.close()
                    raise RuntimeAbortError(_CLOSED_MESSAGE) from None
                mapped = self._map_exception(exc, token)
                try:
                    response.close()
                except Exception:
                    pass
                handle.close()
                raise mapped from None

            if not handle.attach_response(response):
                try:
                    response.close()
                except Exception:
                    pass
                handle.close()
                raise RuntimeAbortError(_CLOSED_MESSAGE) from None
            if self._closed:
                handle.close()
                raise RuntimeAbortError(_CLOSED_MESSAGE) from None

            status = response.status
            request_id = response.getheader("x-request-id")
            content_type = response.getheader("Content-Type")
            version_header = response.getheader("x-deployer-runtime-version")
            if 200 <= status < 300 and version_header != "1":
                handle.close()
                expected = "1"
                if version_header is None:
                    message = (
                        "The Deployer Runtime API did not declare a protocol "
                        f"version; this SDK requires {expected}."
                    )
                    actual: str | None = None
                else:
                    message = (
                        f"The Deployer Runtime API declared protocol {version_header}; "
                        f"this SDK requires {expected}."
                    )
                    actual = version_header
                raise RuntimeProtocolError(
                    expected,
                    actual,
                    redact_secret(message, token),
                ) from None

            return _TransportResponse(
                self,
                handle,
                response,
                status,
                request_id,
                content_type,
            )
        except BaseException:
            if handle is not None and not handle.closed:
                handle.close()
            else:
                try:
                    conn.close()
                except Exception:
                    pass
            raise

    def _read_all(self, response: _TransportResponse, token: str | None) -> bytes:
        try:
            data = response.response.read()
        except Exception as exc:
            # client.close() may race a blocked read and close the response
            # from under it; that is cancellation, not a network failure.
            if self._closed:
                raise RuntimeAbortError(_CLOSED_MESSAGE) from None
            raise _network_error_from_exception(exc, token, self.socket_path) from None
        if self._closed:
            raise RuntimeAbortError(_CLOSED_MESSAGE) from None
        return data

    def _read1(
        self,
        response: _TransportResponse,
        size: int,
        token: str | None,
    ) -> bytes:
        try:
            chunk = response.response.read1(size)
        except Exception as exc:
            # client.close() may race a blocked read and close the response
            # from under it; that is cancellation, not a network failure.
            if self._closed:
                raise RuntimeAbortError(_CLOSED_MESSAGE) from None
            raise _network_error_from_exception(exc, token, self.socket_path) from None
        if chunk is None:
            return b""
        return chunk
