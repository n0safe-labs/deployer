"""Reusable fake Unix-domain-socket HTTP/1.1 server for SDK tests."""

from __future__ import annotations

import http
import json
import os
import shutil
import socket
import tempfile
import threading
from dataclasses import dataclass
from typing import Any, Callable
from urllib.parse import parse_qs, urlsplit


def make_temp_dir() -> str:
    """Create a short temporary directory usable for AF_UNIX paths."""
    return tempfile.mkdtemp(prefix="dr-", dir="/tmp")


@dataclass
class Request:
    """A request captured by the fake server."""

    method: str
    target: str
    path: str
    query: str
    query_params: dict[str, list[str]]
    headers: dict[str, str]
    raw_headers: list[tuple[str, str]]
    body: bytes
    version: str


def _reason(status: int) -> str:
    try:
        return http.HTTPStatus(status).phrase
    except ValueError:
        return "Error"


def _compose_headers(
    defaults: dict[str, str],
    extra: dict[str, str | None] | None,
) -> list[tuple[str, str]]:
    merged: dict[str, tuple[str, str]] = {}
    order: list[str] = []
    for name, value in defaults.items():
        lower = name.lower()
        merged[lower] = (name, value)
        order.append(lower)
    if extra:
        for name, value in extra.items():
            lower = name.lower()
            if lower not in merged:
                order.append(lower)
            if value is None:
                merged.pop(lower, None)
            else:
                merged[lower] = (name, str(value))
    return [merged[lower] for lower in order if lower in merged]


def _head_bytes(
    status: int,
    headers: list[tuple[str, str]],
    reason: str | None = None,
) -> bytes:
    lines = [f"HTTP/1.1 {status} {reason or _reason(status)}"]
    for name, value in headers:
        lines.append(f"{name}: {value}")
    lines.append("")
    lines.append("")
    return "\r\n".join(lines).encode("latin-1")


def build_response_bytes(
    status: int = 200,
    body: bytes | str = b"",
    *,
    headers: dict[str, str | None] | None = None,
    content_type: str | None = "application/json",
    request_id: str | None = "req-1",
    version: str | None = "1",
    connection: str | None = "close",
    reason: str | None = None,
    send_content_length: bool = True,
) -> bytes:
    """Build a complete HTTP/1.1 response; None header values omit a header."""
    if isinstance(body, str):
        body = body.encode("utf-8")
    defaults: dict[str, str] = {}
    if content_type is not None:
        defaults["Content-Type"] = content_type
    if version is not None:
        defaults["x-deployer-runtime-version"] = version
    if request_id is not None:
        defaults["x-request-id"] = request_id
    if connection is not None:
        defaults["Connection"] = connection
    if send_content_length:
        defaults["Content-Length"] = str(len(body))
    pairs = _compose_headers(defaults, headers)
    return _head_bytes(status, pairs, reason) + body


def send_response(
    conn: socket.socket,
    body: bytes | str = b"",
    status: int = 200,
    *,
    headers: dict[str, str | None] | None = None,
    content_type: str | None = "application/json",
    request_id: str | None = "req-1",
    version: str | None = "1",
    connection: str | None = "close",
    reason: str | None = None,
    send_content_length: bool = True,
) -> None:
    """Send a complete HTTP/1.1 response on *conn*."""
    conn.sendall(
        build_response_bytes(
            status,
            body,
            headers=headers,
            content_type=content_type,
            request_id=request_id,
            version=version,
            connection=connection,
            reason=reason,
            send_content_length=send_content_length,
        )
    )


def send_json(
    conn: socket.socket,
    payload: Any,
    status: int = 200,
    **kwargs: Any,
) -> None:
    """Serialize *payload* as JSON and send it as a response."""
    body = json.dumps(payload, separators=(",", ":")).encode("utf-8")
    send_response(conn, body, status, **kwargs)


def send_text(
    conn: socket.socket,
    text: str,
    status: int = 200,
    *,
    content_type: str = "text/plain",
    **kwargs: Any,
) -> None:
    """Send a plain-text response."""
    send_response(conn, text.encode("utf-8"), status, content_type=content_type, **kwargs)


def start_chunked_response(
    conn: socket.socket,
    *,
    status: int = 200,
    content_type: str | None = "text/event-stream",
    headers: dict[str, str | None] | None = None,
    request_id: str | None = "req-1",
    version: str | None = "1",
    connection: str | None = "close",
    reason: str | None = None,
) -> None:
    """Send response headers with Transfer-Encoding: chunked."""
    defaults: dict[str, str] = {"Transfer-Encoding": "chunked"}
    if content_type is not None:
        defaults["Content-Type"] = content_type
    if version is not None:
        defaults["x-deployer-runtime-version"] = version
    if request_id is not None:
        defaults["x-request-id"] = request_id
    if connection is not None:
        defaults["Connection"] = connection
    pairs = _compose_headers(defaults, headers)
    conn.sendall(_head_bytes(status, pairs, reason))


def write_chunk(conn: socket.socket, data: bytes | str) -> None:
    """Write one HTTP chunk and flush it immediately via sendall."""
    if isinstance(data, str):
        data = data.encode("utf-8")
    if not data:
        return
    conn.sendall(f"{len(data):x}\r\n".encode("ascii") + data + b"\r\n")


def end_chunks(conn: socket.socket) -> None:
    """Write the terminating zero-length HTTP chunk."""
    conn.sendall(b"0\r\n\r\n")


def write_raw(conn: socket.socket, data: bytes | str) -> None:
    """Write raw bytes/string to the client socket."""
    if isinstance(data, str):
        data = data.encode("utf-8")
    conn.sendall(data)


def _read_request(conn: socket.socket) -> Request | None:
    conn.settimeout(5.0)
    buffer = b""
    while b"\r\n\r\n" not in buffer:
        chunk = conn.recv(4096)
        if not chunk:
            return None
        buffer += chunk
    head, rest = buffer.split(b"\r\n\r\n", 1)
    lines = head.split(b"\r\n")
    if not lines or not lines[0]:
        return None
    request_line = lines[0].decode("latin-1")
    parts = request_line.split(" ", 2)
    if len(parts) != 3:
        return None
    method, target, version = parts
    headers: dict[str, str] = {}
    raw_headers: list[tuple[str, str]] = []
    for raw_line in lines[1:]:
        if b":" not in raw_line:
            continue
        raw_name, raw_value = raw_line.split(b":", 1)
        name = raw_name.decode("latin-1").strip()
        value = raw_value.decode("latin-1").strip()
        raw_headers.append((name, value))
        lower = name.lower()
        if lower in headers:
            headers[lower] = headers[lower] + ", " + value
        else:
            headers[lower] = value

    body = rest
    length_header = headers.get("content-length")
    if length_header is not None:
        try:
            length = int(length_header)
        except ValueError:
            length = 0
        while len(body) < length:
            chunk = conn.recv(min(4096, length - len(body)))
            if not chunk:
                break
            body += chunk
    conn.settimeout(None)
    split = urlsplit(target)
    return Request(
        method=method,
        target=target,
        path=split.path,
        query=split.query,
        query_params=parse_qs(split.query, keep_blank_values=True),
        headers=headers,
        raw_headers=raw_headers,
        body=body,
        version=version,
    )


class FakeRuntimeServer:
    """Threaded fake HTTP/1.1 server listening on a Unix socket."""

    def __init__(
        self,
        handler: Callable[[Request, socket.socket], None],
        socket_path: str | None = None,
    ) -> None:
        self.handler = handler
        if socket_path is None:
            self.temp_dir = make_temp_dir()
            self.socket_path = os.path.join(self.temp_dir, "runtime.sock")
            self._owns_dir = True
        else:
            self.temp_dir = os.path.dirname(socket_path)
            self.socket_path = socket_path
            self._owns_dir = False
        self._lock = threading.Lock()
        self._requests: list[Request] = []
        self._errors: list[BaseException] = []
        self._stop = threading.Event()
        self._conns: set[socket.socket] = set()
        self._threads: set[threading.Thread] = set()
        self._listener: socket.socket | None = None
        self._accept_thread: threading.Thread | None = None
        self._closed = False

    @property
    def requests(self) -> list[Request]:
        """Snapshot of requests captured so far."""
        with self._lock:
            return list(self._requests)

    @property
    def errors(self) -> list[BaseException]:
        """Snapshot of unexpected handler/connection errors."""
        with self._lock:
            return list(self._errors)

    def start(self) -> "FakeRuntimeServer":
        """Bind, listen, and start the accept thread."""
        try:
            os.unlink(self.socket_path)
        except FileNotFoundError:
            pass
        listener = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        listener.bind(self.socket_path)
        listener.listen(32)
        listener.settimeout(0.1)
        self._listener = listener
        self._accept_thread = threading.Thread(
            target=self._accept_loop,
            name="fake-runtime-accept",
            daemon=True,
        )
        self._accept_thread.start()
        return self

    def _accept_loop(self) -> None:
        listener = self._listener
        if listener is None:
            return
        while not self._stop.is_set():
            try:
                conn, _ = listener.accept()
            except socket.timeout:
                continue
            except OSError:
                break
            with self._lock:
                self._conns.add(conn)
            thread = threading.Thread(
                target=self._serve,
                args=(conn,),
                name="fake-runtime-conn",
                daemon=True,
            )
            with self._lock:
                self._threads.add(thread)
            thread.start()

    def _serve(self, conn: socket.socket) -> None:
        try:
            try:
                request = _read_request(conn)
            except OSError:
                return
            if request is None:
                return
            with self._lock:
                self._requests.append(request)
            try:
                self.handler(request, conn)
            except (BrokenPipeError, ConnectionResetError):
                pass
            except Exception as exc:
                with self._lock:
                    self._errors.append(exc)
        finally:
            with self._lock:
                self._conns.discard(conn)
                self._threads.discard(threading.current_thread())
            try:
                conn.close()
            except OSError:
                pass

    def close(self) -> None:
        """Stop the server and unblock any handlers; safe to call repeatedly."""
        if self._closed:
            return
        self._closed = True
        self._stop.set()
        listener = self._listener
        self._listener = None
        if listener is not None:
            try:
                listener.close()
            except OSError:
                pass
        with self._lock:
            conns = list(self._conns)
            accept_thread = self._accept_thread
        for conn in conns:
            try:
                conn.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass
            try:
                conn.close()
            except OSError:
                pass
        if accept_thread is not None:
            accept_thread.join(timeout=2.0)
        with self._lock:
            threads = list(self._threads)
        for thread in threads:
            if thread is not threading.current_thread():
                thread.join(timeout=0.5)
        try:
            os.unlink(self.socket_path)
        except OSError:
            pass
        if self._owns_dir:
            shutil.rmtree(self.temp_dir, ignore_errors=True)
