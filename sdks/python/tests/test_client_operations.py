"""Unary client operations, query validation, errors, and configuration tests."""

from __future__ import annotations

import json
import os
import shutil
import socket
import time
import unittest
from datetime import datetime, timedelta, timezone

from deployer_runtime import (
    DiscoveryServices,
    LogsQuery,
    LogsStreamQuery,
    PlatformAbsentError,
    RuntimeClient,
    RuntimeClientOptions,
    RuntimeHttpError,
    RuntimeInfo,
    RuntimeLogsPage,
    RuntimeMetricsSnapshot,
    RuntimeNetworkError,
    RuntimeProtocolError,
    RuntimeService,
    RuntimeTimeoutError,
    RuntimeWhoami,
)
from fake_server import (
    FakeRuntimeServer,
    make_temp_dir,
    send_json,
    send_response,
    send_text,
)

TOKEN = "test-token"

INFO = {
    "protocolVersion": 1,
    "minProtocolVersion": 1,
    "maxProtocolVersion": 1,
    "features": ["identity", "discovery", "logs", "metrics"],
}
WHOAMI = {
    "workloadId": "svc_01:dep_01",
    "serviceId": "svc_01",
    "deploymentId": "dep_01",
    "projectId": "proj_01",
    "environment": "production",
    "node": "node_01",
    "scopes": ["identity", "discovery", "logs.read", "metrics.read"],
    "protocolVersion": 1,
}
SERVICE = {
    "name": "worker",
    "endpoint": "http://worker:3000",
    "healthy": True,
    "replicas": 2,
    "deploymentId": None,
}
LOGS_PAGE = {
    "lines": [
        {
            "id": "cid123:2026-01-01T00:00:00.000000000Z:0",
            "containerId": "cid123",
            "containerName": "worker.1",
            "at": "2026-01-01T00:00:00.000000000Z",
            "stream": "stdout",
            "level": "info",
            "text": "worker ready",
        }
    ],
    "truncated": False,
}
METRICS = {
    "containers": [
        {
            "containerId": "cid123",
            "containerName": "worker.1",
            "cpuUsage": 12.34,
            "memoryUsage": 52428800,
            "memoryLimit": 134217728,
            "at": "2026-01-01T00:00:00.000Z",
        }
    ],
    "at": "2026-01-01T00:00:00.000Z",
}


def happy_handler(request, conn):
    if request.path == "/api/v1/meta":
        send_json(conn, INFO, request_id="req-info")
    elif request.path == "/api/v1/meta/whoami":
        send_json(conn, WHOAMI, request_id="req-whoami")
    elif request.path == "/api/v1/discovery/services/worker":
        send_json(conn, SERVICE, request_id="req-resolve")
    elif request.path == "/api/v1/discovery/services":
        send_json(conn, {"services": [SERVICE]}, request_id="req-list")
    elif request.path == "/api/v1/logs":
        send_json(conn, LOGS_PAGE, request_id="req-logs")
    elif request.path == "/api/v1/metrics":
        send_json(conn, METRICS, request_id="req-metrics")
    else:
        send_json(conn, {"code": "NOT_FOUND", "message": "no route"}, status=404)


class ClientOperationsTest(unittest.TestCase):
    def start_server(self, handler):
        server = FakeRuntimeServer(handler).start()
        self.addCleanup(server.close)
        return server

    def make_client(self, server, *, token=TOKEN, token_file=None, timeout_ms=None, env=None):
        options = RuntimeClientOptions(
            socket_path=server.socket_path,
            token=token,
            token_file=token_file,
            timeout_ms=timeout_ms,
        )
        client = RuntimeClient(options, env={} if env is None else env)
        self.addCleanup(client.close)
        return client

    def test_happy_operations_headers_and_paths(self) -> None:
        server = self.start_server(happy_handler)
        client = self.make_client(server)

        info = client.info()
        self.assertEqual(
            info,
            RuntimeInfo(1, 1, 1, ["identity", "discovery", "logs", "metrics"]),
        )
        whoami = client.whoami()
        self.assertEqual(
            whoami,
            RuntimeWhoami(
                "svc_01:dep_01",
                "svc_01",
                "dep_01",
                "proj_01",
                "production",
                "node_01",
                ["identity", "discovery", "logs.read", "metrics.read"],
                1,
            ),
        )
        service = client.discovery.resolve("worker")
        self.assertEqual(
            service,
            RuntimeService("worker", "http://worker:3000", True, 2, None),
        )
        services = client.discovery.list()
        self.assertEqual(services, DiscoveryServices([service]))
        page = client.logs.query(LogsQuery(limit=10))
        self.assertEqual(page.lines[0].container_id, "cid123")
        self.assertEqual(page.lines[0].text, "worker ready")
        self.assertFalse(page.truncated)
        self.assertIsInstance(page, RuntimeLogsPage)
        snapshot = client.metrics.snapshot()
        self.assertEqual(snapshot.at, "2026-01-01T00:00:00.000Z")
        self.assertEqual(snapshot.containers[0].cpu_usage, 12.34)
        self.assertEqual(snapshot.containers[0].memory_usage, 52428800)
        self.assertEqual(snapshot.containers[0].memory_limit, 134217728)
        self.assertIsInstance(snapshot, RuntimeMetricsSnapshot)

        targets = [request.target for request in server.requests]
        self.assertEqual(
            targets,
            [
                "/api/v1/meta",
                "/api/v1/meta/whoami",
                "/api/v1/discovery/services/worker",
                "/api/v1/discovery/services",
                "/api/v1/logs?limit=10",
                "/api/v1/metrics",
            ],
        )
        for request in server.requests:
            self.assertEqual(request.method, "GET")
            self.assertEqual(request.version, "HTTP/1.1")
            self.assertEqual(request.headers.get("host"), "deployer")
            self.assertEqual(request.headers.get("authorization"), f"Bearer {TOKEN}")
            self.assertEqual(request.headers.get("x-deployer-runtime-version"), "1")
            self.assertEqual(request.headers.get("accept"), "application/json")
            self.assertEqual(request.headers.get("connection"), "close")
            self.assertNotIn("cookie", request.headers)
            self.assertNotIn("content-length", request.headers)

    def test_discovery_resolve_encodes_name_and_does_not_client_validate(self) -> None:
        def handler(request, conn):
            if request.target.endswith("/INVALID_NAME"):
                send_json(
                    conn,
                    {
                        "defined": False,
                        "code": "BAD_REQUEST",
                        "message": "Input validation failed",
                        "data": {"issues": []},
                    },
                    status=400,
                    request_id="req-invalid",
                )
            else:
                send_json(conn, SERVICE)

        server = self.start_server(handler)
        client = self.make_client(server)

        with self.assertRaises(RuntimeHttpError) as ctx:
            client.discovery.resolve("INVALID_NAME")
        self.assertEqual(ctx.exception.status, 400)
        self.assertEqual(ctx.exception.code, "BAD_REQUEST")
        self.assertEqual(ctx.exception.request_id, "req-invalid")

        service = client.discovery.resolve("bad name/slash?x#y")
        self.assertEqual(service.name, "worker")
        self.assertEqual(
            server.requests[-1].target,
            "/api/v1/discovery/services/bad%20name%2Fslash%3Fx%23y",
        )

    def test_logs_query_since_formats_and_omitted_params(self) -> None:
        server = self.start_server(lambda request, conn: send_json(conn, LOGS_PAGE))
        client = self.make_client(server)

        client.logs.query()
        self.assertEqual(server.requests[-1].target, "/api/v1/logs")
        client.logs.query(LogsQuery())
        self.assertEqual(server.requests[-1].target, "/api/v1/logs")

        expected = "2026-01-01T00:00:00.000Z"
        variants = [
            datetime(2026, 1, 1, 0, 0, 0),
            datetime(2026, 1, 1, 2, 0, 0, tzinfo=timezone(timedelta(hours=2))),
            "2026-01-01T00:00:00Z",
            "2026-01-01T02:00:00+02:00",
            1767225600,
            1767225600.0,
        ]
        for value in variants:
            with self.subTest(since=value):
                client.logs.query(LogsQuery(since=value))
                request = server.requests[-1]
                self.assertEqual(request.query_params.get("since"), [expected])
                self.assertIn("since=2026-01-01T00%3A00%3A00.000Z", request.target)

        client.logs.query(LogsQuery(limit=2000, since=1767225600.5))
        request = server.requests[-1]
        self.assertEqual(request.query_params.get("limit"), ["2000"])
        self.assertEqual(
            request.query_params.get("since"), ["2026-01-01T00:00:00.500Z"]
        )
        self.assertEqual(
            request.target,
            "/api/v1/logs?limit=2000&since=2026-01-01T00%3A00%3A00.500Z",
        )

        client.logs.query(LogsQuery(limit=1))
        self.assertEqual(server.requests[-1].target, "/api/v1/logs?limit=1")

    def test_query_validation_happens_before_io(self) -> None:
        server = self.start_server(lambda request, conn: send_json(conn, LOGS_PAGE))
        client = self.make_client(server)

        for bad_limit in (0, -1, 2001, True, False, 1.5, "10"):
            with self.subTest(limit=bad_limit):
                with self.assertRaises(ValueError):
                    client.logs.query(LogsQuery(limit=bad_limit))

        for bad_since in (
            True,
            False,
            float("nan"),
            float("inf"),
            float("-inf"),
            "not-a-date",
            "",
            "2026-13-01T00:00:00Z",
            object(),
        ):
            with self.subTest(since=bad_since):
                with self.assertRaises(ValueError):
                    client.logs.query(LogsQuery(since=bad_since))

        for bad_tail in (-1, 2001, True, False, 1.5, "1"):
            with self.subTest(tail=bad_tail):
                with self.assertRaises(ValueError):
                    client.logs.stream(LogsStreamQuery(tail=bad_tail))

        with self.assertRaises(ValueError):
            client.logs.stream(LogsStreamQuery(since="bad-date"))

        self.assertEqual(server.requests, [])

        # Boundary values are accepted at call time.
        stream = client.logs.stream(LogsStreamQuery(tail=0))
        stream.close()
        stream = client.logs.stream(LogsStreamQuery(tail=2000))
        stream.close()

    def test_401_transport_envelope(self) -> None:
        body = {
            "code": "UNAUTHENTICATED",
            "message": "A valid workload token is required.",
            "requestId": "body-request-id",
        }
        server = self.start_server(
            lambda request, conn: send_json(
                conn, body, status=401, request_id="header-request-id"
            )
        )
        client = self.make_client(server)
        with self.assertRaises(RuntimeHttpError) as ctx:
            client.info()
        err = ctx.exception
        self.assertEqual(err.kind, "http")
        self.assertEqual(err.status, 401)
        self.assertEqual(err.code, "UNAUTHENTICATED")
        self.assertFalse(err.retryable)
        self.assertEqual(err.request_id, "body-request-id")
        self.assertIsNone(err.details)
        self.assertIsNone(err.orpc_code)
        self.assertEqual(err.body, body)
        self.assertIn("401", err.message)
        self.assertIn("UNAUTHENTICATED", err.message)
        self.assertIn("A valid workload token is required.", err.message)

    def test_403_scope_contract_error(self) -> None:
        body = {
            "defined": True,
            "code": "FORBIDDEN",
            "message": "Workload token lacks required scope: logs.read",
            "data": {
                "statusCode": 403,
                "code": "FORBIDDEN",
                "message": "Workload token lacks required scope: logs.read",
                "orpcCode": "FORBIDDEN",
            },
        }
        server = self.start_server(
            lambda request, conn: send_json(
                conn, body, status=403, request_id="hdr-403"
            )
        )
        client = self.make_client(server)
        with self.assertRaises(RuntimeHttpError) as ctx:
            client.logs.query()
        err = ctx.exception
        self.assertEqual(err.status, 403)
        self.assertEqual(err.code, "FORBIDDEN")
        self.assertFalse(err.retryable)
        self.assertEqual(err.orpc_code, "FORBIDDEN")
        self.assertEqual(err.details, body["data"])
        self.assertEqual(err.request_id, "hdr-403")
        self.assertEqual(err.body, body)
        self.assertIn("logs.read", err.message)

    def test_404_unknown_service_contract_error(self) -> None:
        body = {
            "defined": True,
            "code": "NOT_FOUND",
            "message": "Unknown service: 'missing'",
            "data": {
                "statusCode": 404,
                "code": "NOT_FOUND",
                "message": "Unknown service: 'missing'",
                "orpcCode": "NOT_FOUND",
            },
        }
        server = self.start_server(
            lambda request, conn: send_json(conn, body, status=404)
        )
        client = self.make_client(server)
        with self.assertRaises(RuntimeHttpError) as ctx:
            client.discovery.resolve("missing")
        err = ctx.exception
        self.assertEqual(err.status, 404)
        self.assertEqual(err.code, "NOT_FOUND")
        self.assertFalse(err.retryable)
        self.assertEqual(err.orpc_code, "NOT_FOUND")
        self.assertEqual(err.details, body["data"])
        self.assertEqual(err.request_id, "req-1")

    def test_400_validation_error_and_missing_version_header_not_masking(self) -> None:
        body = {
            "defined": False,
            "code": "BAD_REQUEST",
            "message": "Input validation failed",
            "data": {"issues": [{"path": ["limit"], "message": "too small"}]},
        }
        server = self.start_server(
            lambda request, conn: send_json(
                conn, body, status=400, request_id="hdr-400", version=None
            )
        )
        client = self.make_client(server)
        with self.assertRaises(RuntimeHttpError) as ctx:
            client.logs.query(LogsQuery(limit=1))
        err = ctx.exception
        self.assertEqual(err.status, 400)
        self.assertEqual(err.code, "BAD_REQUEST")
        self.assertFalse(err.retryable)
        self.assertEqual(err.details, body["data"])
        self.assertIsNone(err.orpc_code)
        self.assertEqual(err.request_id, "hdr-400")
        self.assertEqual(err.body, body)

    def test_502_retryable_contract_error(self) -> None:
        body = {
            "defined": True,
            "code": "BAD_GATEWAY",
            "message": "Could not read logs for deployment 'dep_1': docker down",
            "data": {
                "statusCode": 502,
                "code": "BAD_GATEWAY",
                "message": "Could not read logs for deployment 'dep_1': docker down",
                "orpcCode": "BAD_GATEWAY",
            },
        }
        server = self.start_server(
            lambda request, conn: send_json(conn, body, status=502)
        )
        client = self.make_client(server)
        with self.assertRaises(RuntimeHttpError) as ctx:
            client.logs.query()
        err = ctx.exception
        self.assertEqual(err.status, 502)
        self.assertEqual(err.code, "BAD_GATEWAY")
        self.assertTrue(err.retryable)
        self.assertEqual(err.orpc_code, "BAD_GATEWAY")
        self.assertEqual(err.details, body["data"])

    def test_500_secret_unavailable_and_501_status_flags(self) -> None:
        secret = {
            "code": "WORKLOAD_TOKEN_SECRET_UNAVAILABLE",
            "message": "The workload runtime door cannot verify tokens: this node has no platform secret.",
            "requestId": "req-secret",
        }
        server = self.start_server(
            lambda request, conn: send_json(conn, secret, status=500)
        )
        client = self.make_client(server)
        with self.assertRaises(RuntimeHttpError) as ctx:
            client.info()
        err = ctx.exception
        self.assertEqual(err.status, 500)
        self.assertEqual(err.code, "WORKLOAD_TOKEN_SECRET_UNAVAILABLE")
        self.assertTrue(err.retryable)  # default for status 500; inspect code
        self.assertEqual(err.request_id, "req-secret")

        server501 = self.start_server(
            lambda request, conn: send_json(
                conn, {"code": "NOT_IMPLEMENTED", "message": "no"}, status=501
            )
        )
        client501 = self.make_client(server501)
        with self.assertRaises(RuntimeHttpError) as ctx:
            client501.info()
        self.assertFalse(ctx.exception.retryable)

        server429 = self.start_server(
            lambda request, conn: send_json(
                conn, {"code": "RATE_LIMITED", "message": "slow"}, status=429
            )
        )
        client429 = self.make_client(server429)
        with self.assertRaises(RuntimeHttpError) as ctx:
            client429.info()
        self.assertTrue(ctx.exception.retryable)
        self.assertEqual(ctx.exception.request_id, "req-1")

    def test_non_json_and_empty_error_bodies(self) -> None:
        server = self.start_server(
            lambda request, conn: send_text(
                conn,
                f"upstream exploded with {TOKEN}",
                status=500,
                content_type="text/plain",
                request_id="hdr-text",
                version=None,
            )
        )
        client = self.make_client(server)
        with self.assertRaises(RuntimeHttpError) as ctx:
            client.info()
        err = ctx.exception
        self.assertEqual(err.status, 500)
        self.assertIsNone(err.code)
        self.assertTrue(err.retryable)
        self.assertIsNone(err.details)
        self.assertIsNone(err.orpc_code)
        self.assertEqual(err.request_id, "hdr-text")
        self.assertIn("500", err.message)
        self.assertIn("upstream exploded", err.message)
        self.assertNotIn(TOKEN, err.message)
        self.assertNotIn(TOKEN, str(err.body))
        self.assertIn("[REDACTED]", err.message)

        empty_server = self.start_server(
            lambda request, conn: send_response(
                conn,
                b"",
                status=404,
                content_type=None,
                version=None,
                request_id="hdr-empty",
            )
        )
        empty_client = self.make_client(empty_server)
        with self.assertRaises(RuntimeHttpError) as ctx:
            empty_client.info()
        err = ctx.exception
        self.assertEqual(err.status, 404)
        self.assertIsNone(err.code)
        self.assertFalse(err.retryable)
        self.assertIsNone(err.body)
        self.assertEqual(err.request_id, "hdr-empty")
        self.assertIn("404", err.message)
        self.assertIn("answered 404", err.message)

    def test_413_hybrid_error_shape(self) -> None:
        body = {
            "defined": False,
            "code": "PAYLOAD_TOO_LARGE",
            "message": "Payload Too Large",
        }
        server = self.start_server(
            lambda request, conn: send_json(
                conn, body, status=413, request_id="hdr-413", version=None
            )
        )
        client = self.make_client(server)
        with self.assertRaises(RuntimeHttpError) as ctx:
            client.info()
        err = ctx.exception
        self.assertEqual(err.status, 413)
        self.assertEqual(err.code, "PAYLOAD_TOO_LARGE")
        self.assertFalse(err.retryable)
        self.assertIsNone(err.details)
        self.assertIsNone(err.orpc_code)
        self.assertEqual(err.request_id, "hdr-413")
        self.assertEqual(err.body, body)
        self.assertIn("Payload Too Large", err.message)

    def test_malformed_success_responses_raise_malformed_response(self) -> None:
        cases = [
            ("not json at all", "application/json"),
            ("", "application/json"),
            (json.dumps({"protocolVersion": 1}), "application/json"),
            (
                json.dumps(
                    {
                        "protocolVersion": 1,
                        "minProtocolVersion": 1,
                        "maxProtocolVersion": 1,
                        "features": "logs",
                    }
                ),
                "application/json",
            ),
            (
                json.dumps(
                    {
                        "protocolVersion": True,
                        "minProtocolVersion": 1,
                        "maxProtocolVersion": 1,
                        "features": [],
                    }
                ),
                "application/json",
            ),
        ]
        for body, content_type in cases:
            with self.subTest(body=body):
                server = self.start_server(
                    lambda request, conn, body=body, content_type=content_type: send_response(
                        conn,
                        body,
                        status=200,
                        content_type=content_type,
                        request_id="hdr-malformed",
                    )
                )
                client = self.make_client(server)
                with self.assertRaises(RuntimeHttpError) as ctx:
                    client.info()
                err = ctx.exception
                self.assertEqual(err.status, 200)
                self.assertEqual(err.code, "MALFORMED_RESPONSE")
                self.assertFalse(err.retryable)
                self.assertEqual(err.request_id, "hdr-malformed")
                self.assertIn("could not read", err.message)

        token_server = self.start_server(
            lambda request, conn: send_response(
                conn,
                f"not json {TOKEN}",
                status=200,
                content_type="application/json",
            )
        )
        token_client = self.make_client(token_server)
        with self.assertRaises(RuntimeHttpError) as ctx:
            token_client.info()
        self.assertNotIn(TOKEN, ctx.exception.message)
        self.assertNotIn(TOKEN, json.dumps(ctx.exception.body))

    def test_response_version_header_mismatch_and_missing(self) -> None:
        mismatch_server = self.start_server(
            lambda request, conn: send_json(conn, INFO, version="2")
        )
        mismatch_client = self.make_client(mismatch_server)
        with self.assertRaises(RuntimeProtocolError) as ctx:
            mismatch_client.info()
        err = ctx.exception
        self.assertEqual(err.expected_version, "1")
        self.assertEqual(err.actual_version, "2")
        self.assertFalse(err.retryable)
        self.assertEqual(
            err.message,
            "The Deployer Runtime API declared protocol 2; this SDK requires 1.",
        )

        missing_server = self.start_server(
            lambda request, conn: send_json(conn, INFO, version=None)
        )
        missing_client = self.make_client(missing_server)
        with self.assertRaises(RuntimeProtocolError) as ctx:
            missing_client.info()
        err = ctx.exception
        self.assertEqual(err.expected_version, "1")
        self.assertIsNone(err.actual_version)
        self.assertEqual(
            err.message,
            "The Deployer Runtime API did not declare a protocol version; "
            "this SDK requires 1.",
        )

    def test_error_redaction_in_message_details_and_body(self) -> None:
        full_token = "tok_live_secret_123"
        body = {
            "defined": True,
            "code": f"BAD_GATEWAY-{full_token}",
            "message": (
                f"failed with Bearer {full_token} and Basic Zm9v "
                f"AUTHORIZATION: hunter2 x-api-key=key_123 secret={full_token}"
            ),
            "data": {
                "statusCode": 502,
                "code": f"BAD_GATEWAY-{full_token}",
                "message": f"inner {full_token}",
                "orpcCode": f"FORBIDDEN-{full_token}",
                "nested": {
                    "echo": full_token,
                    "authorization": "Bearer other-secret",
                    "values": [full_token, 42, None],
                },
            },
            "requestId": f"req-{full_token}",
        }
        server = self.start_server(
            lambda request, conn: send_json(conn, body, status=502)
        )
        client = self.make_client(server, token=full_token)
        with self.assertRaises(RuntimeHttpError) as ctx:
            client.info()
        err = ctx.exception
        self.assertEqual(err.status, 502)
        self.assertEqual(err.code, "BAD_GATEWAY-[REDACTED]")
        self.assertEqual(err.orpc_code, "FORBIDDEN-[REDACTED]")
        self.assertNotIn(full_token, err.code)
        self.assertNotIn(full_token, err.orpc_code)
        self.assertNotIn(full_token, err.message)
        self.assertNotIn(full_token, json.dumps(err.details))
        self.assertNotIn(full_token, json.dumps(err.body))
        self.assertNotIn("other-secret", json.dumps(err.details))
        self.assertIn("[REDACTED]", err.message)
        self.assertEqual(err.details["nested"]["echo"], "[REDACTED]")
        self.assertEqual(err.details["nested"]["values"][0], "[REDACTED]")
        self.assertEqual(err.details["nested"]["values"][1], 42)
        self.assertEqual(
            err.details["nested"]["authorization"], "Bearer [REDACTED]"
        )
        self.assertEqual(err.body["message"], err.message.split(": ", 1)[1])
        self.assertNotIn(full_token, err.request_id)

    def test_token_file_fallback_rotation_and_precedence(self) -> None:
        server = self.start_server(lambda request, conn: send_json(conn, INFO))
        token_path = os.path.join(server.temp_dir, "token")

        with open(token_path, "w", encoding="utf-8") as handle:
            handle.write("  file-token-1\n")
        client = self.make_client(server, token=None, token_file=token_path)
        client.info()
        self.assertEqual(
            server.requests[-1].headers["authorization"], "Bearer file-token-1"
        )
        with open(token_path, "w", encoding="utf-8") as handle:
            handle.write("file-token-2\n")
        client.info()
        self.assertEqual(
            server.requests[-1].headers["authorization"], "Bearer file-token-2"
        )

        env_client = RuntimeClient(
            RuntimeClientOptions(socket_path=server.socket_path, token_file=token_path),
            env={"DEPLOYER_RUNTIME_TOKEN": " env-token "},
        )
        self.addCleanup(env_client.close)
        env_client.info()
        self.assertEqual(
            server.requests[-1].headers["authorization"], "Bearer env-token"
        )

        explicit_client = RuntimeClient(
            RuntimeClientOptions(
                socket_path=server.socket_path,
                token="  explicit-token  ",
                token_file=token_path,
            ),
            env={"DEPLOYER_RUNTIME_TOKEN": "env-token"},
        )
        self.addCleanup(explicit_client.close)
        explicit_client.info()
        self.assertEqual(
            server.requests[-1].headers["authorization"], "Bearer explicit-token"
        )

        with open(token_path, "w", encoding="utf-8") as handle:
            handle.write(" \n")
        self.assertFalse(client.is_available())
        count = len(server.requests)
        with self.assertRaises(PlatformAbsentError) as ctx:
            client.info()
        self.assertEqual(ctx.exception.env_var, "DEPLOYER_RUNTIME_TOKEN")
        self.assertEqual(len(server.requests), count)
        os.unlink(token_path)
        with self.assertRaises(PlatformAbsentError) as ctx:
            client.info()
        self.assertEqual(ctx.exception.env_var, "DEPLOYER_RUNTIME_TOKEN")
        self.assertEqual(len(server.requests), count)

    def test_socket_and_protocol_environment_precedence_before_io(self) -> None:
        handler = lambda request, conn: send_json(conn, INFO)
        env_server = self.start_server(handler)
        option_server = self.start_server(handler)

        env_client = RuntimeClient(
            env={
                "DEPLOYER_RUNTIME_SOCKET": f"  {env_server.socket_path}  ",
                "DEPLOYER_RUNTIME_TOKEN": "env-token",
            }
        )
        self.addCleanup(env_client.close)
        self.assertEqual(env_client.socket_path, env_server.socket_path)
        env_client.info()
        self.assertEqual(len(env_server.requests), 1)
        self.assertEqual(len(option_server.requests), 0)

        explicit_client = RuntimeClient(
            RuntimeClientOptions(
                socket_path=option_server.socket_path,
                token="opt-token",
            ),
            env={
                "DEPLOYER_RUNTIME_SOCKET": env_server.socket_path,
                "DEPLOYER_RUNTIME_TOKEN": "env-token",
            },
        )
        self.addCleanup(explicit_client.close)
        explicit_client.info()
        self.assertEqual(len(option_server.requests), 1)
        self.assertEqual(len(env_server.requests), 1)
        self.assertEqual(
            option_server.requests[-1].headers["authorization"], "Bearer opt-token"
        )

        no_io_client = RuntimeClient(
            RuntimeClientOptions(socket_path=env_server.socket_path, token="tok"),
            env={"DEPLOYER_RUNTIME_PROTOCOL": "2"},
        )
        self.addCleanup(no_io_client.close)
        count = len(env_server.requests)
        with self.assertRaises(RuntimeProtocolError):
            no_io_client.info()
        self.assertEqual(len(env_server.requests), count)

        blank_socket = RuntimeClient(
            env={
                "DEPLOYER_RUNTIME_SOCKET": "   ",
                "DEPLOYER_RUNTIME_TOKEN": "env-token",
            }
        )
        with self.assertRaises(PlatformAbsentError) as ctx:
            blank_socket.info()
        self.assertEqual(ctx.exception.env_var, "DEPLOYER_RUNTIME_SOCKET")

    def test_socket_path_validation_and_special_errors(self) -> None:
        temp_dir = make_temp_dir()
        self.addCleanup(shutil.rmtree, temp_dir, ignore_errors=True)

        missing = os.path.join(temp_dir, "missing.sock")
        missing_client = RuntimeClient(
            RuntimeClientOptions(socket_path=missing, token=TOKEN),
            env={},
        )
        with self.assertRaises(RuntimeNetworkError) as ctx:
            missing_client.info()
        err = ctx.exception
        self.assertEqual(err.errno, "ENOENT")
        self.assertEqual(err.socket_path, missing)
        self.assertEqual(err.message, f'No Unix socket exists at "{missing}" (ENOENT).')
        self.assertTrue(err.retryable)

        regular = os.path.join(temp_dir, "regular")
        with open(regular, "w", encoding="utf-8") as handle:
            handle.write("not a socket")
        regular_client = RuntimeClient(
            RuntimeClientOptions(socket_path=regular, token=TOKEN),
            env={},
        )
        with self.assertRaises(RuntimeNetworkError) as ctx:
            regular_client.info()
        err = ctx.exception
        self.assertEqual(err.errno, "ENOTSOCK")
        self.assertEqual(err.socket_path, regular)
        self.assertIn("not a Unix socket", err.message)
        self.assertIn(regular, err.message)

        too_long = "/tmp/" + ("a" * 101)
        too_long_client = RuntimeClient(
            RuntimeClientOptions(socket_path=too_long, token=TOKEN),
            env={},
        )
        with self.assertRaises(RuntimeNetworkError) as ctx:
            too_long_client.info()
        err = ctx.exception
        self.assertEqual(err.errno, "ENAMETOOLONG")
        self.assertIn("too long", err.message)
        self.assertIn(too_long, err.message)

        for bad_path in ("relative.sock", "/tmp/dr-trailing/", "/tmp/dr-\x00-nul"):
            with self.subTest(path=bad_path):
                bad_client = RuntimeClient(
                    RuntimeClientOptions(socket_path=bad_path, token=TOKEN),
                    env={},
                )
                with self.assertRaises(RuntimeNetworkError) as ctx:
                    bad_client.info()
                self.assertEqual(ctx.exception.errno, "EINVAL")
                self.assertNotIn(TOKEN, ctx.exception.message)

        stale_path = os.path.join(temp_dir, "stale.sock")
        stale = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        stale.bind(stale_path)
        stale.listen(1)
        stale.close()
        stale_client = RuntimeClient(
            RuntimeClientOptions(socket_path=stale_path, token=TOKEN),
            env={},
        )
        with self.assertRaises(RuntimeNetworkError) as ctx:
            stale_client.info()
        err = ctx.exception
        self.assertEqual(err.errno, "ECONNREFUSED")
        self.assertEqual(
            err.message,
            f'The Unix socket at "{stale_path}" refused the connection (ECONNREFUSED).',
        )

    def test_timeout_before_headers_and_zero_disables_timeout(self) -> None:
        def slow_handler(request, conn):
            time.sleep(0.3)
            try:
                send_json(conn, INFO)
            except OSError:
                pass

        server = self.start_server(slow_handler)
        client = self.make_client(server, timeout_ms=50)
        start = time.monotonic()
        with self.assertRaises(RuntimeTimeoutError) as ctx:
            client.info()
        elapsed = time.monotonic() - start
        err = ctx.exception
        self.assertEqual(err.kind, "timeout")
        self.assertEqual(err.timeout_ms, 50)
        self.assertFalse(err.retryable)
        self.assertIn("50ms", err.message)
        self.assertLess(elapsed, 0.25)

        zero_client = self.make_client(server, timeout_ms=0)
        result = zero_client.info()
        self.assertEqual(result.protocol_version, 1)

    def test_client_context_manager_closes(self) -> None:
        server = self.start_server(lambda request, conn: send_json(conn, INFO))
        with RuntimeClient(
            RuntimeClientOptions(socket_path=server.socket_path, token=TOKEN),
            env={},
        ) as client:
            self.assertEqual(client.info().protocol_version, 1)
        self.assertFalse(client.is_available())
        with self.assertRaises(Exception) as ctx:
            client.info()
        self.assertEqual(ctx.exception.kind, "aborted")


if __name__ == "__main__":
    unittest.main()
