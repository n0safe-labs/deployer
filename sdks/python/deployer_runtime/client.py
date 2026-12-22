"""Typed, standard-library client for the Deployer Runtime API v1."""
from __future__ import annotations

import json
import os
from typing import Any, Dict, Iterator, Mapping, Optional
from urllib.parse import urlencode

from .errors import (
    PlatformAbsentError,
    RuntimeError,
    RUNTIME_PROTOCOL_VERSION,
    parse_http_error,
)
from .sse import SseEvent, iter_response_sse
from .transport import (
    RawResponse,
    UnixHTTPConnection,
    is_unix_socket,
    raw_request,
    read_token_file,
    request_json,
)

DEFAULT_SOCKET_PATH = "/run/deployer-runtime/runtime.sock"
DEFAULT_TOKEN_FILE = "/run/deployer-runtime-token/token"
DEFAULT_TIMEOUT_SECONDS = 30.0


def _defined(value: Optional[str]) -> Optional[str]:
    if value is None:
        return None
    trimmed = value.strip()
    return trimmed or None


class RuntimeClient(object):
    """Runtime API client bound to one Unix socket and workload credential.

    Token precedence: explicit ``token``, then the token file (explicit
    ``token_file``, ``DEPLOYER_RUNTIME_TOKEN_FILE``, or fallback
    ``/run/deployer-runtime-token/token``), then ``DEPLOYER_RUNTIME_TOKEN`` only
    when the token file is unreadable or empty. Deployer mounts the token
    directory read-only at ``/run/deployer-runtime-token`` and sets
    ``DEPLOYER_RUNTIME_TOKEN_FILE=/run/deployer-runtime-token/token`` (rotation
    overlap ``_PREVIOUS`` is writer-side; this client reads only the current
    file). The token file is re-read for every request so credential rotation
    is picked up without rebuilding the client.
    """

    def __init__(
        self,
        socket_path: Optional[str] = None,
        *,
        token: Optional[str] = None,
        token_file: Optional[str] = None,
        timeout: float = DEFAULT_TIMEOUT_SECONDS,
        env: Optional[Mapping[str, str]] = None,
        auto_negotiate: bool = True,
    ) -> None:
        source = os.environ if env is None else env
        configured_socket = _defined(socket_path) or _defined(
            source.get("DEPLOYER_RUNTIME_SOCKET")
        )
        self.socket_path = configured_socket or DEFAULT_SOCKET_PATH
        self._socket_configured = configured_socket is not None
        self._token = _defined(token)
        self._environment_token = _defined(
            source.get("DEPLOYER_RUNTIME_TOKEN")
        )
        self.token_file = (
            _defined(token_file)
            or _defined(source.get("DEPLOYER_RUNTIME_TOKEN_FILE"))
            or DEFAULT_TOKEN_FILE
        )
        if timeout < 0:
            raise ValueError("timeout must be non-negative")
        self.timeout = timeout
        self.auto_negotiate = auto_negotiate
        self._closed = False
        self._info_cache: Optional[Dict[str, Any]] = None

    # -- lifecycle ---------------------------------------------------------
    def close(self) -> None:
        self._closed = True

    def __enter__(self) -> "RuntimeClient":
        return self

    def __exit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        self.close()

    def __del__(self) -> None:
        # Nothing to close: each request owns its connection.
        pass

    # -- environment / availability ---------------------------------------
    def current_token(self) -> Optional[str]:
        if self._token is not None:
            return self._token
        file_token = read_token_file(self.token_file)
        if file_token is not None:
            return file_token
        return self._environment_token

    def is_available(self) -> bool:
        """Synchronous, no network: configured socket, live socket, token."""
        if self._closed:
            return False
        if not self._socket_configured:
            return False
        if not is_unix_socket(self.socket_path):
            return False
        return self.current_token() is not None

    def _ensure_ready(self) -> str:
        if self._closed:
            raise PlatformAbsentError("closed", "The runtime client is closed.")
        if not self._socket_configured:
            raise PlatformAbsentError(
                "missing-socket",
                "DEPLOYER_RUNTIME_SOCKET is not set and no socket_path was provided.",
            )
        if not is_unix_socket(self.socket_path):
            raise PlatformAbsentError(
                "missing-socket",
                "Runtime socket %s does not exist or is not a Unix socket."
                % self.socket_path,
            )
        token = self.current_token()
        if token is None:
            raise PlatformAbsentError(
                "missing-token",
                "No workload token: set DEPLOYER_RUNTIME_TOKEN, pass token, or mount %s."
                % self.token_file,
            )
        return token

    # -- low level request ------------------------------------------------
    def _headers(
        self,
        token: str,
        extra: Optional[Mapping[str, str]] = None,
        *,
        content_type: Optional[str] = None,
    ) -> Dict[str, str]:
        headers = {
            "authorization": "Bearer %s" % token,
            "x-deployer-runtime-version": str(RUNTIME_PROTOCOL_VERSION),
            "accept": "application/json",
        }
        if content_type is not None:
            headers["content-type"] = content_type
        if extra:
            for key, value in extra.items():
                headers[key.lower()] = value
        return headers

    def raw_request(
        self,
        method: str,
        path: str,
        *,
        query: Optional[Mapping[str, Any]] = None,
        body: Any = None,
        headers: Optional[Mapping[str, str]] = None,
        timeout: Optional[float] = None,
    ) -> RawResponse:
        """Send one authenticated runtime request, returning the raw response."""
        token = self._ensure_ready()
        target = path
        if query:
            encoded = urlencode(
                {key: value for key, value in query.items() if value is not None}
            )
            if encoded:
                target = "%s?%s" % (target, encoded)
        payload: Optional[bytes] = None
        request_headers = {
            key.lower(): value for key, value in (headers or {}).items()
        }
        if body is not None:
            payload = json.dumps(body).encode("utf-8")
            request_headers.setdefault("content-type", "application/json")
        prepared = self._headers(
            token,
            request_headers,
        )
        effective_timeout = (
            self.timeout if timeout is None else timeout
        )
        return raw_request(
            self.socket_path,
            method.upper(),
            target,
            headers=prepared,
            body=payload,
            timeout=effective_timeout,
        )

    def call(
        self,
        method: str,
        path: str,
        *,
        query: Optional[Mapping[str, Any]] = None,
        body: Any = None,
        headers: Optional[Mapping[str, str]] = None,
        timeout: Optional[float] = None,
    ) -> Any:
        """Generic procedure call returning parsed JSON (``None`` for 204)."""
        token = self._ensure_ready()
        target = path if path.startswith("/api/") else "/api" + path
        if query:
            encoded = urlencode(
                {key: value for key, value in query.items() if value is not None}
            )
            if encoded:
                target = "%s?%s" % (target, encoded)
        payload: Optional[bytes] = None
        request_headers = {
            key.lower(): value for key, value in (headers or {}).items()
        }
        if body is not None:
            payload = json.dumps(body).encode("utf-8")
            request_headers.setdefault("content-type", "application/json")
        prepared = self._headers(token, request_headers)
        effective_timeout = self.timeout if timeout is None else timeout
        _, parsed = request_json(
            self.socket_path,
            method.upper(),
            target,
            headers=prepared,
            body=payload,
            timeout=effective_timeout,
            token=token,
        )
        return parsed

    # -- typed helpers ----------------------------------------------------
    def info(self, *, use_cache: bool = True) -> Dict[str, Any]:
        """``GET /api/v1/meta``: protocol range and advertised features."""
        if use_cache and self._info_cache is not None:
            return self._info_cache
        result = self.call("GET", "/api/v1/meta")
        if not isinstance(result, dict):
            raise RuntimeError(
                "meta.info did not return an object",
                code="MALFORMED_RESPONSE",
                reason="invalid-json",
            )
        if self._closed:
            return result
        self._info_cache = result
        return result

    def has_feature(self, feature: str) -> bool:
        features = self.info().get("features")
        return isinstance(features, list) and feature in features

    def whoami(self) -> Dict[str, Any]:
        """``GET /api/v1/meta/whoami``: the calling workload identity."""
        if self.auto_negotiate:
            self._assert_feature("identity")
        result = self.call("GET", "/api/v1/meta/whoami")
        if not isinstance(result, dict):
            raise RuntimeError(
                "meta.whoami did not return an object",
                code="MALFORMED_RESPONSE",
                reason="invalid-json",
            )
        return result

    def deployment(self) -> Dict[str, Any]:
        """``GET /api/v1/meta/deployment``: current deployment metadata."""
        if self.auto_negotiate:
            self._assert_feature("identity")
        result = self.call("GET", "/api/v1/meta/deployment")
        if not isinstance(result, dict):
            raise RuntimeError(
                "meta.deployment did not return an object",
                code="MALFORMED_RESPONSE",
                reason="invalid-json",
            )
        return result

    def _assert_feature(self, feature: str) -> None:
        info = self.info()
        version = info.get("protocolVersion")
        min_version = info.get("minProtocolVersion", version)
        max_version = info.get("maxProtocolVersion", version)
        if (
            isinstance(min_version, int)
            and isinstance(max_version, int)
            and not (min_version <= RUNTIME_PROTOCOL_VERSION <= max_version)
        ):
            raise RuntimeError(
                "Runtime API accepts protocol %s..%s; this SDK requires %s"
                % (min_version, max_version, RUNTIME_PROTOCOL_VERSION),
                code="FAILED_PRECONDITION",
                reason="version-mismatch",
                details={
                    "minVersion": min_version,
                    "maxVersion": max_version,
                },
            )
        if not self.has_feature(feature):
            raise RuntimeError(
                "Runtime API does not advertise feature %s" % feature,
                code="FAILED_PRECONDITION",
                reason="feature-unsupported",
                details={
                    "feature": feature,
                    "supportedFeatures": info.get("features", []),
                },
            )

    # -- SSE --------------------------------------------------------------
    def stream_sse(
        self,
        path: str,
        *,
        query: Optional[Mapping[str, Any]] = None,
        last_event_id: Optional[str] = None,
        headers: Optional[Mapping[str, str]] = None,
        timeout: Optional[float] = None,
    ) -> Iterator[SseEvent]:
        """Open an SSE procedure and yield parsed events as they arrive."""
        token = self._ensure_ready()
        target = path if path.startswith("/api/") else "/api" + path
        if query:
            encoded = urlencode(
                {key: value for key, value in query.items() if value is not None}
            )
            if encoded:
                target = "%s?%s" % (target, encoded)
        prepared = self._headers(token, headers)
        prepared["accept"] = "text/event-stream"
        if last_event_id is not None:
            prepared["last-event-id"] = last_event_id
        effective_timeout = self.timeout if timeout is None else timeout
        connection = UnixHTTPConnection(self.socket_path, timeout=effective_timeout)
        try:
            connection.request("GET", target, headers=prepared)
            response = connection.getresponse()
            if response.status < 200 or response.status >= 300:
                payload = response.read()
                raise parse_http_error(
                    response.status,
                    {k.lower(): v for k, v in response.getheaders()},
                    payload,
                    token=token,
                )
                return
            for event in iter_response_sse(response):
                yield event
        finally:
            connection.close()

    def stream(
        self,
        procedure: str,
        *,
        query: Optional[Mapping[str, Any]] = None,
        last_event_id: Optional[str] = None,
        timeout: Optional[float] = None,
    ) -> Iterator[SseEvent]:
        """Alias of ``stream_sse`` accepting a path or ``/api/v1/...`` target."""
        return self.stream_sse(
            procedure,
            query=query,
            last_event_id=last_event_id,
            timeout=timeout,
        )
