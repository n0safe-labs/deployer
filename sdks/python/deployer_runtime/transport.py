"""Unix-domain-socket HTTP transport using only the Python standard library."""
from __future__ import annotations

import errno as errno_module
import http.client
import os
import socket
from typing import Dict, Mapping, Optional, Tuple

from .errors import (
    RuntimeHttpError,
    RuntimeNetworkError,
    RuntimeTimeoutError,
    parse_http_error,
)


class UnixHTTPConnection(http.client.HTTPConnection):
    """``http.client.HTTPConnection`` that connects to an ``AF_UNIX`` path."""

    def __init__(self, socket_path: str, timeout: float = 30.0) -> None:
        super().__init__("localhost", timeout=timeout)
        self.socket_path = socket_path
        self._timeout = timeout

    def connect(self) -> None:
        sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        sock.settimeout(self._timeout)
        try:
            sock.connect(self.socket_path)
        except OSError:
            sock.close()
            raise
        self.sock = sock


def _errno_name(error: OSError) -> str:
    if error.errno is None:
        return "UNKNOWN"
    try:
        return errno_module.errorcode[error.errno]
    except KeyError:
        return str(error.errno)


class RawResponse(object):
    """Low-level response used by the vector runner and the typed client."""

    def __init__(
        self,
        status: int,
        headers: Dict[str, str],
        body: bytes,
    ) -> None:
        self.status = status
        self.headers = headers
        self.body = body

    def json(self) -> object:
        import json

        if not self.body:
            return None
        return json.loads(self.body.decode("utf-8"))


def raw_request(
    socket_path: str,
    method: str,
    path: str,
    headers: Optional[Mapping[str, str]] = None,
    body: Optional[bytes] = None,
    timeout: float = 30.0,
) -> RawResponse:
    """Perform one HTTP/1.1 request over a Unix socket without raising on HTTP status.

    Transport failures raise ``RuntimeNetworkError`` / ``RuntimeTimeoutError``.
    """
    outgoing_headers = dict(headers or {})
    if body is not None:
        outgoing_headers.setdefault("content-length", str(len(body)))
    connection = UnixHTTPConnection(socket_path, timeout=timeout)
    try:
        connection.request(method, path, body=body, headers=outgoing_headers)
        response = connection.getresponse()
        payload = response.read()
        response_headers = {
            key.lower(): value for key, value in response.getheaders()
        }
        return RawResponse(response.status, response_headers, payload)
    except socket.timeout:
        raise RuntimeTimeoutError(
            "Runtime request to %s timed out after %ss" % (path, timeout),
            timeout,
        )
    except OSError as error:
        name = _errno_name(error)
        raise RuntimeNetworkError(
            "Cannot reach runtime socket %s for %s %s (%s: %s)"
            % (socket_path, method, path, name, error),
            errno=name,
            socket_path=socket_path,
        )
    except http.client.HTTPException as error:
        raise RuntimeNetworkError(
            "Malformed HTTP response from runtime socket %s: %s"
            % (socket_path, error),
            errno="EPROTO",
            socket_path=socket_path,
        )
    finally:
        connection.close()


def request_json(
    socket_path: str,
    method: str,
    path: str,
    headers: Optional[Mapping[str, str]] = None,
    body: Optional[bytes] = None,
    timeout: float = 30.0,
    token: Optional[str] = None,
) -> Tuple[RawResponse, object]:
    response = raw_request(
        socket_path, method, path, headers=headers, body=body, timeout=timeout
    )
    if response.status < 200 or response.status >= 300:
        raise parse_http_error(
            response.status, response.headers, response.body, token=token
        )
    if response.status == 204 or len(response.body) == 0:
        return response, None
    content_type = response.headers.get("content-type", "")
    if "json" not in content_type:
        # Protocol procedures return JSON; a non-JSON success is a protocol error.
        from .errors import RuntimeError as RuntimeSDKError

        raise RuntimeSDKError(
            "Runtime API answered %d with non-JSON content-type %r"
            % (response.status, content_type),
            code="MALFORMED_RESPONSE",
            status=response.status,
            reason="invalid-content-type",
        )
    try:
        return response, response.json()
    except ValueError as error:
        from .errors import RuntimeError as RuntimeSDKError

        raise RuntimeSDKError(
            "Runtime API answered %d with invalid JSON: %s"
            % (response.status, error),
            code="MALFORMED_RESPONSE",
            status=response.status,
            reason="invalid-json",
        )


def is_unix_socket(path: str) -> bool:
    try:
        import stat

        return stat.S_ISSOCK(os.stat(path).st_mode)
    except OSError:
        return False


def read_token_file(path: str) -> Optional[str]:
    try:
        with open(path, "r", encoding="utf-8") as handle:
            token = handle.read().strip()
    except OSError:
        return None
    return token or None
