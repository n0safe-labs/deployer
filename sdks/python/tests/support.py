"""In-process fake runtime HTTP server over a Unix socket for unittest."""
from __future__ import annotations

import json
import os
import socketserver
import threading
from typing import Any, Dict, List, Optional, Tuple

from deployer_runtime.errors import STATUS_BY_CODE

WHOAMI = {
    "workloadId": "wl_conformance",
    "serviceId": "svc_conformance",
    "deploymentId": "dep_conformance",
    "projectId": "prj_conformance",
    "environment": "test",
    "node": "node_conformance",
    "scopes": ["identity", "discovery", "logs.read"],
    "protocolVersion": 1,
}

LOG_LINE_1 = {
    "id": "cur_1",
    "containerId": "cid_conformance",
    "containerName": "web",
    "at": "2026-01-01T00:00:01.000Z",
    "stream": "stdout",
    "level": "info",
    "text": "hello world",
}
LOG_LINE_2 = {
    "id": "cur_2",
    "containerId": "cid_conformance",
    "containerName": "web",
    "at": "2026-01-01T00:00:02.000Z",
    "stream": "stdout",
    "level": "warn",
    "text": "warn line",
}


def sse_basic_body() -> bytes:
    frames = [
        ": keepalive\n\n",
        "event: message\nid: cur_1\ndata: %s\n\n" % json.dumps(LOG_LINE_1, sort_keys=True),
        "event: message\nid: cur_2\ndata: %s\n\n" % json.dumps(LOG_LINE_2, sort_keys=True),
        "event: close\n\n\n",
    ]
    return "".join(frames).encode("utf-8")


class FakeRuntimeServer(object):
    def __init__(self, directory: str, token: str = "test-token") -> None:
        self.socket_path = os.path.join(directory, "runtime.sock")
        self.token = token
        self.requests: List[Dict[str, Any]] = []
        self.auth_headers: List[Optional[str]] = []
        self._server: Optional[socketserver.ThreadingUnixStreamServer] = None
        self._thread: Optional[threading.Thread] = None

    def start(self) -> "FakeRuntimeServer":
        owner = self

        class Handler(socketserver.StreamRequestHandler):
            def handle(self) -> None:
                request_line = self.rfile.readline().decode("latin-1").strip()
                if not request_line:
                    return
                parts = request_line.split(" ")
                method = parts[0]
                path = parts[1] if len(parts) > 1 else "/"
                headers: Dict[str, str] = {}
                while True:
                    line = self.rfile.readline().decode("latin-1")
                    if line in ("\r\n", "\n", ""):
                        break
                    if ":" in line:
                        key, value = line.split(":", 1)
                        headers[key.strip().lower()] = value.strip()
                length = int(headers.get("content-length", "0") or "0")
                body = self.rfile.read(length) if length > 0 else b""
                owner.requests.append(
                    {
                        "method": method,
                        "path": path,
                        "headers": headers,
                        "body": body,
                        "authorization": headers.get("authorization"),
                        "socket_path": path,
                    }
                )
                owner.auth_headers.append(headers.get("authorization"))
                self.wfile.write(owner.respond(method, path, headers, body))
                self.wfile.flush()

        class Server(socketserver.ThreadingUnixStreamServer):
            daemon_threads = True
            allow_reuse_address = True

        if os.path.exists(self.socket_path):
            os.unlink(self.socket_path)
        self._server = Server(self.socket_path, Handler)
        self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)
        self._thread.start()
        return self

    def stop(self) -> None:
        if self._server is not None:
            self._server.shutdown()
            self._server.server_close()
        if self._thread is not None:
            self._thread.join(timeout=2)
        if os.path.exists(self.socket_path):
            os.unlink(self.socket_path)

    def _response(
        self,
        status: int,
        body: bytes = b"",
        content_type: str = "application/json",
        extra_headers: Optional[Dict[str, str]] = None,
    ) -> bytes:
        reasons = {
            200: "OK",
            204: "No Content",
            400: "Bad Request",
            401: "Unauthorized",
            403: "Forbidden",
            404: "Not Found",
            409: "Conflict",
            412: "Precondition Failed",
            413: "Payload Too Large",
            426: "Upgrade Required",
            429: "Too Many Requests",
            500: "Internal Server Error",
            503: "Service Unavailable",
            504: "Gateway Timeout",
        }
        headers = {
            "x-deployer-runtime-version": "1",
            "x-request-id": "req_python_test",
            "connection": "close",
        }
        if status != 204:
            headers["content-type"] = content_type
            headers["content-length"] = str(len(body))
        if extra_headers:
            headers.update(extra_headers)
        lines = ["HTTP/1.1 %d %s" % (status, reasons.get(status, "OK"))]
        for key, value in headers.items():
            lines.append("%s: %s" % (key, value))
        return ("\r\n".join(lines) + "\r\n\r\n").encode("latin-1") + body

    def _json(self, status: int, payload: Any, **kwargs: Any) -> bytes:
        return self._response(status, json.dumps(payload).encode("utf-8"), **kwargs)

    def _error(
        self,
        status: int,
        code: str,
        message: str,
        *,
        reason: Optional[str] = None,
        details: Any = None,
        retry_after: Optional[str] = None,
    ) -> bytes:
        payload: Dict[str, Any] = {"code": code, "message": message}
        if reason is not None:
            payload["reason"] = reason
        if details is not None:
            payload["details"] = details
        extra = {"retry-after": retry_after} if retry_after is not None else None
        return self._json(status, payload, extra_headers=extra)

    def respond(
        self,
        method: str,
        raw_path: str,
        headers: Dict[str, str],
        body: bytes,
    ) -> bytes:
        path = raw_path.split("?", 1)[0]
        if headers.get("x-deployer-runtime-version") != "1":
            return self._error(
                426,
                "FAILED_PRECONDITION",
                "runtime protocol version required",
                reason="version-mismatch",
            )
        if path == "/api/v1/conformance/no-content" and method == "GET":
            return self._response(204)
        if path.startswith("/api/v1/conformance/errors/") and method == "GET":
            code = path.rsplit("/", 1)[1]
            status = STATUS_BY_CODE.get(code, 500)
            return self._json(
                status,
                {"code": code, "message": "%s fixture" % code, "reason": "fixture"},
            )
        if path == "/api/v1/conformance/sse/basic" and method == "GET":
            return self._response(
                200,
                sse_basic_body(),
                content_type="text/event-stream",
            )
        if path == "/api/v1/conformance/error-details":
            return self._error(
                429,
                "RESOURCE_EXHAUSTED",
                "quota exhausted for %s" % self.token,
                reason="quota",
                details={"limit": 1, "token": self.token},
                retry_after="2",
            )
        auth = headers.get("authorization")
        if auth is None or not auth.startswith("Bearer "):
            return self._error(401, "UNAUTHENTICATED", "A valid workload token is required")
        token = auth[len("Bearer ") :]
        if token not in (self.token, "rotated-token", "tok_limited"):
            return self._error(401, "UNAUTHENTICATED", "token rejected", reason="invalid_token")
        if path == "/api/v1/meta" and method == "GET":
            return self._json(
                200,
                {
                    "protocolVersion": 1,
                    "minProtocolVersion": 1,
                    "maxProtocolVersion": 1,
                    "features": ["identity", "discovery", "logs", "config", "flags"],
                },
            )
        if path == "/api/v1/meta/whoami" and method == "GET":
            if token == "tok_limited":
                return self._error(403, "PERMISSION_DENIED", "scope required")
            return self._json(200, WHOAMI)
        if path == "/api/v1/discovery/services" and method == "GET":
            if token == "tok_limited":
                return self._error(403, "PERMISSION_DENIED", "scope required")
            return self._json(200, {"services": []})
        if path == "/api/v1/meta/deployment" and method == "GET":
            return self._json(
                200,
                {
                    "deploymentId": "dep_conformance",
                    "environment": "test",
                    "serviceId": "svc_conformance",
                    "projectId": "prj_conformance",
                    "release": "2026.12.15-conformance",
                    "image": "ghcr.io/deployer/conformance:1",
                    "replicas": 1,
                    "startedAt": "2026-01-01T00:00:00.000Z",
                },
            )
        if path == "/api/v1/logs/emit" and method == "POST":
            try:
                parsed = json.loads(body.decode("utf-8"))
            except ValueError:
                return self._error(400, "INVALID_ARGUMENT", "invalid json")
            return self._json(201, {"accepted": 1, "echo": parsed})
        if path.startswith("/api/v1/conformance/errors/"):
            code = path.rsplit("/", 1)[1]
            return self._json(
                STATUS_BY_CODE.get(code, 500),
                {"code": code, "message": "%s fixture" % code},
            )
        return self._error(404, "NOT_FOUND", "Not found")
