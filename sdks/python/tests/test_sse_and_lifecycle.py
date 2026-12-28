"""SSE streaming, framing, early-close, and client lifecycle tests."""

from __future__ import annotations

import json
import select
import threading
import time
import unittest

from deployer_runtime import (
    LogStream,
    LogsStreamQuery,
    RuntimeAbortError,
    RuntimeClient,
    RuntimeClientOptions,
    RuntimeHttpError,
    RuntimeLogLine,
    RuntimeNetworkError,
    RuntimeProtocolError,
    RuntimeTimeoutError,
)
from fake_server import (
    FakeRuntimeServer,
    end_chunks,
    send_json,
    send_response,
    start_chunked_response,
    write_chunk,
)

STREAM_TOKEN = "stream-token-123"

LINE_1 = {
    "id": "line_1",
    "containerId": "cid1",
    "containerName": "worker.1",
    "at": "2026-01-01T00:00:00.000000000Z",
    "stream": "stdout",
    "level": "info",
    "text": "hello",
}
LINE_2 = {
    "id": "line_2",
    "containerId": "cid1",
    "containerName": "worker.1",
    "at": "2026-01-01T00:00:01.000000000Z",
    "stream": "stderr",
    "level": "warn",
    "text": "retrying",
}


def frame_for(line: dict, *, event: str | None = None, ending: str = "\n") -> bytes:
    payload = json.dumps(line, ensure_ascii=False, separators=(",", ":"))
    prefix = f"event: {event}{ending}" if event is not None else ""
    return f"{prefix}data: {payload}{ending}{ending}".encode("utf-8")


def wait_until(predicate, timeout: float = 2.0) -> bool:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if predicate():
            return True
        time.sleep(0.005)
    return predicate()


def watch_disconnect(conn, event: threading.Event) -> None:
    ready, _, _ = select.select([conn], [], [], 3.0)
    if not ready:
        return
    try:
        data = conn.recv(1)
    except OSError:
        data = b""
    if data == b"":
        event.set()


class SseStreamingTest(unittest.TestCase):
    def start_server(self, handler):
        server = FakeRuntimeServer(handler).start()
        self.addCleanup(server.close)
        return server

    def make_client(self, server, *, token=STREAM_TOKEN, timeout_ms=None):
        client = RuntimeClient(
            RuntimeClientOptions(
                socket_path=server.socket_path,
                token=token,
                timeout_ms=timeout_ms,
            ),
            env={},
        )
        self.addCleanup(client.close)
        return client

    def test_stream_incremental_parsing_utf8_crlf_comments_and_multiple_frames(self) -> None:
        line1 = dict(LINE_1, text="héllo ✓")
        line2 = dict(LINE_2)

        def handler(request, conn):
            start_chunked_response(conn, request_id="req-stream")
            write_chunk(conn, b": \n\n")
            time.sleep(0.01)
            payload1 = json.dumps(
                line1, ensure_ascii=False, separators=(",", ":")
            ).encode("utf-8")
            frame1 = b"id: 7\r\nretry: 500\r\ndata: " + payload1 + b"\r\n\r\n"
            check = "✓".encode("utf-8")
            check_index = frame1.index(check)
            blank_index = frame1.index(b"\r\n\r\n")
            cuts = sorted(
                {7, check_index + 1, blank_index + 1, len(frame1)}
            )
            previous = 0
            for cut in cuts:
                write_chunk(conn, frame1[previous:cut])
                previous = cut
                time.sleep(0.008)
            write_chunk(conn, b": keepalive\r\n\r\n")
            time.sleep(0.005)
            payload2 = json.dumps(line2, separators=(",", ":"))
            frame2 = (
                f"event: message\ndata: {payload2[:1]}\n"
                f"data: {payload2[1:]}\n\n"
            ).encode("utf-8")
            close_frame = b"event: close\n\n"
            # Two frames and a close frame in one chunk/read.
            write_chunk(conn, frame2 + close_frame)
            end_chunks(conn)

        server = self.start_server(handler)
        client = self.make_client(server)
        stream = client.logs.stream(
            LogsStreamQuery(tail=2, since="2026-01-01T00:00:00Z")
        )
        self.assertIsInstance(stream, LogStream)
        self.assertEqual(server.requests, [])  # lazy: no socket until next()

        lines = list(stream)
        self.assertEqual(
            lines,
            [
                RuntimeLogLine(
                    "line_1",
                    "cid1",
                    "worker.1",
                    "2026-01-01T00:00:00.000000000Z",
                    "stdout",
                    "info",
                    "héllo ✓",
                ),
                RuntimeLogLine(
                    "line_2",
                    "cid1",
                    "worker.1",
                    "2026-01-01T00:00:01.000000000Z",
                    "stderr",
                    "warn",
                    "retrying",
                ),
            ],
        )
        self.assertEqual(len(server.requests), 1)
        request = server.requests[0]
        self.assertEqual(
            request.target,
            "/api/v1/logs/stream?tail=2&since=2026-01-01T00%3A00%3A00.000Z",
        )
        self.assertEqual(
            request.query_params,
            {"tail": ["2"], "since": ["2026-01-01T00:00:00.000Z"]},
        )
        self.assertEqual(request.headers["accept"], "text/event-stream")
        self.assertEqual(
            request.headers["authorization"], f"Bearer {STREAM_TOKEN}"
        )
        with self.assertRaises(StopIteration):
            next(stream)

    def test_stream_default_query_omits_parameters(self) -> None:
        def handler(request, conn):
            start_chunked_response(conn)
            write_chunk(conn, frame_for(LINE_1))
            write_chunk(conn, b"event: close\n\n")
            end_chunks(conn)

        server = self.start_server(handler)
        client = self.make_client(server)
        self.assertEqual(list(client.logs.stream()), [
            RuntimeLogLine(
                LINE_1["id"],
                LINE_1["containerId"],
                LINE_1["containerName"],
                LINE_1["at"],
                LINE_1["stream"],
                LINE_1["level"],
                LINE_1["text"],
            )
        ])
        self.assertEqual(server.requests[-1].target, "/api/v1/logs/stream")

    def test_stream_event_error_raises_typed_redacted_http_error(self) -> None:
        payload = {
            "defined": False,
            "code": "INTERNAL_SERVER_ERROR",
            "message": f"boom Bearer {STREAM_TOKEN} secret={STREAM_TOKEN}",
            "data": {
                "statusCode": 500,
                "code": "INTERNAL_SERVER_ERROR",
                "message": f"inner {STREAM_TOKEN}",
                "orpcCode": "INTERNAL_SERVER_ERROR",
            },
        }

        def handler(request, conn):
            start_chunked_response(conn, request_id="req-sse-error")
            write_chunk(
                conn,
                f"event: error\ndata: {json.dumps(payload)}\n\n",
            )
            end_chunks(conn)

        server = self.start_server(handler)
        client = self.make_client(server)
        stream = client.logs.stream()
        with self.assertRaises(RuntimeHttpError) as ctx:
            next(stream)
        err = ctx.exception
        self.assertEqual(err.status, 200)
        self.assertEqual(err.code, "INTERNAL_SERVER_ERROR")
        self.assertFalse(err.retryable)
        self.assertEqual(err.orpc_code, "INTERNAL_SERVER_ERROR")
        self.assertEqual(err.request_id, "req-sse-error")
        self.assertEqual(err.details["statusCode"], 500)
        self.assertNotIn(STREAM_TOKEN, err.message)
        self.assertNotIn(STREAM_TOKEN, json.dumps(err.details))
        self.assertNotIn(STREAM_TOKEN, json.dumps(err.body))
        self.assertIn("[REDACTED]", err.message)
        with self.assertRaises(StopIteration):
            next(stream)

    def test_stream_event_error_transport_envelope(self) -> None:
        payload = {"code": "BAD_GATEWAY", "message": "upstream unavailable"}

        def handler(request, conn):
            start_chunked_response(conn, request_id="req-sse-envelope")
            write_chunk(
                conn,
                f"event: error\ndata: {json.dumps(payload)}\n\n",
            )
            end_chunks(conn)

        server = self.start_server(handler)
        client = self.make_client(server)
        with self.assertRaises(RuntimeHttpError) as ctx:
            list(client.logs.stream())
        err = ctx.exception
        self.assertEqual(err.status, 200)
        self.assertEqual(err.code, "BAD_GATEWAY")
        self.assertFalse(err.retryable)
        self.assertIsNone(err.details)
        self.assertIsNone(err.orpc_code)
        self.assertEqual(err.request_id, "req-sse-envelope")
        self.assertIn("upstream unavailable", err.message)

    def test_stream_abrupt_eof_and_drop_before_close(self) -> None:
        for label, send_terminator in (("clean-eof-without-close", True), ("dropped", False)):
            with self.subTest(case=label):
                def handler(request, conn, send_terminator=send_terminator):
                    start_chunked_response(conn)
                    write_chunk(conn, frame_for(LINE_1))
                    if send_terminator:
                        end_chunks(conn)
                    # Returning without an event: close ends/drops the connection.

                server = self.start_server(handler)
                client = self.make_client(server)
                stream = client.logs.stream()
                first = next(stream)
                self.assertEqual(first.id, "line_1")
                with self.assertRaises(RuntimeNetworkError) as ctx:
                    next(stream)
                err = ctx.exception
                self.assertEqual(err.kind, "network")
                self.assertEqual(err.socket_path, server.socket_path)
                self.assertTrue(err.retryable)
                with self.assertRaises(StopIteration):
                    next(stream)

    def test_stream_malformed_frames_raise_malformed_response(self) -> None:
        cases = [
            ("bad-json", f"data: not-json-{STREAM_TOKEN}\n\n".encode("utf-8")),
            ("missing-fields", b'data: {"id":"only-id"}\n\n'),
            ("invalid-utf8", b"data: \xff\xfe\n\n"),
        ]
        for label, frame in cases:
            with self.subTest(case=label):
                def handler(request, conn, frame=frame):
                    start_chunked_response(conn, request_id="req-malformed")
                    write_chunk(conn, frame)
                    end_chunks(conn)

                server = self.start_server(handler)
                client = self.make_client(server)
                stream = client.logs.stream()
                with self.assertRaises(RuntimeHttpError) as ctx:
                    next(stream)
                err = ctx.exception
                self.assertEqual(err.status, 200)
                self.assertEqual(err.code, "MALFORMED_RESPONSE")
                self.assertFalse(err.retryable)
                self.assertEqual(err.request_id, "req-malformed")
                self.assertNotIn(STREAM_TOKEN, err.message)
                self.assertNotIn(STREAM_TOKEN, json.dumps(err.body))
                with self.assertRaises(StopIteration):
                    next(stream)

    def test_stream_content_type_version_header_and_non_2xx(self) -> None:
        def wrong_content_type(request, conn):
            send_response(
                conn,
                b"data: {}\n\n",
                status=200,
                content_type="application/json",
                request_id="req-ct",
            )

        server = self.start_server(wrong_content_type)
        client = self.make_client(server)
        with self.assertRaises(RuntimeHttpError) as ctx:
            next(client.logs.stream())
        err = ctx.exception
        self.assertEqual(err.status, 200)
        self.assertEqual(err.code, "MALFORMED_RESPONSE")
        self.assertFalse(err.retryable)
        self.assertEqual(err.request_id, "req-ct")

        def missing_version(request, conn):
            start_chunked_response(conn, version=None, request_id="req-no-ver")
            try:
                write_chunk(conn, b"event: close\n\n")
                end_chunks(conn)
            except OSError:
                pass

        server2 = self.start_server(missing_version)
        client2 = self.make_client(server2)
        with self.assertRaises(RuntimeProtocolError) as ctx:
            next(client2.logs.stream())
        err = ctx.exception
        self.assertEqual(err.expected_version, "1")
        self.assertIsNone(err.actual_version)
        self.assertFalse(err.retryable)

        contract_error = {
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

        def forbidden(request, conn):
            send_json(
                conn,
                contract_error,
                status=403,
                request_id="req-sse-403",
                version=None,
            )

        server3 = self.start_server(forbidden)
        client3 = self.make_client(server3)
        stream = client3.logs.stream()
        with self.assertRaises(RuntimeHttpError) as ctx:
            next(stream)
        err = ctx.exception
        self.assertEqual(err.status, 403)
        self.assertEqual(err.code, "FORBIDDEN")
        self.assertFalse(err.retryable)
        self.assertEqual(err.orpc_code, "FORBIDDEN")
        self.assertEqual(err.request_id, "req-sse-403")
        self.assertEqual(err.details, contract_error["data"])
        with self.assertRaises(StopIteration):
            next(stream)

    def test_stream_timeout_bounds_headers_only_not_body(self) -> None:
        def slow_body(request, conn):
            start_chunked_response(conn)
            time.sleep(0.25)
            write_chunk(conn, frame_for(LINE_1))
            write_chunk(conn, b"event: close\n\n")
            end_chunks(conn)

        server = self.start_server(slow_body)
        client = self.make_client(server, timeout_ms=80)
        lines = list(client.logs.stream())
        self.assertEqual(len(lines), 1)
        self.assertEqual(lines[0].id, "line_1")

        def slow_headers(request, conn):
            time.sleep(0.25)
            try:
                start_chunked_response(conn)
                end_chunks(conn)
            except OSError:
                pass

        server2 = self.start_server(slow_headers)
        client2 = self.make_client(server2, timeout_ms=80)
        with self.assertRaises(RuntimeTimeoutError) as ctx:
            next(client2.logs.stream())
        err = ctx.exception
        self.assertEqual(err.timeout_ms, 80)
        self.assertFalse(err.retryable)
        self.assertIn("80ms", err.message)

    def test_stream_early_close_observes_disconnect(self) -> None:
        disconnected = threading.Event()

        def handler(request, conn):
            start_chunked_response(conn)
            write_chunk(conn, frame_for(LINE_1))
            watch_disconnect(conn, disconnected)

        server = self.start_server(handler)
        client = self.make_client(server)
        stream = client.logs.stream()
        self.assertEqual(next(stream).id, "line_1")
        stream.close()
        stream.close()  # idempotent
        self.assertTrue(disconnected.wait(2.0))
        with self.assertRaises(StopIteration):
            next(stream)

    def test_stream_context_manager_closes_and_observes_disconnect(self) -> None:
        disconnected = threading.Event()

        def handler(request, conn):
            start_chunked_response(conn)
            write_chunk(conn, frame_for(LINE_1))
            watch_disconnect(conn, disconnected)

        server = self.start_server(handler)
        client = self.make_client(server)
        with client.logs.stream() as stream:
            self.assertEqual(next(stream).id, "line_1")
            self.assertIsInstance(stream, LogStream)
        self.assertTrue(disconnected.wait(2.0))
        with self.assertRaises(StopIteration):
            next(stream)

    def test_stream_break_observes_disconnect(self) -> None:
        disconnected = threading.Event()

        def handler(request, conn):
            start_chunked_response(conn)
            write_chunk(conn, frame_for(LINE_1))
            watch_disconnect(conn, disconnected)

        server = self.start_server(handler)
        client = self.make_client(server)
        seen = []
        for line in client.logs.stream():
            seen.append(line)
            break
        self.assertEqual([line.id for line in seen], ["line_1"])
        self.assertTrue(disconnected.wait(2.0))


class ClientLifecycleTest(unittest.TestCase):
    def start_server(self, handler):
        server = FakeRuntimeServer(handler).start()
        self.addCleanup(server.close)
        return server

    def make_client(self, server, *, token=STREAM_TOKEN, timeout_ms=None):
        client = RuntimeClient(
            RuntimeClientOptions(
                socket_path=server.socket_path,
                token=token,
                timeout_ms=timeout_ms,
            ),
            env={},
        )
        self.addCleanup(client.close)
        return client

    def test_client_close_cancels_active_stream_and_is_idempotent(self) -> None:
        disconnected = threading.Event()

        def handler(request, conn):
            start_chunked_response(conn)
            write_chunk(conn, frame_for(LINE_1))
            watch_disconnect(conn, disconnected)

        server = self.start_server(handler)
        client = self.make_client(server)
        stream = client.logs.stream()
        self.assertEqual(next(stream).id, "line_1")
        result = []

        def consume() -> None:
            try:
                next(stream)
            except BaseException as exc:
                result.append(exc)

        worker = threading.Thread(target=consume, daemon=True)
        worker.start()
        time.sleep(0.05)
        client.close()
        worker.join(timeout=2.0)
        self.assertFalse(worker.is_alive())
        self.assertEqual(len(result), 1)
        self.assertIsInstance(result[0], RuntimeAbortError)
        self.assertEqual(result[0].kind, "aborted")
        self.assertFalse(result[0].retryable)
        self.assertTrue(disconnected.wait(2.0))
        client.close()
        self.assertFalse(client.is_available())
        with self.assertRaises(RuntimeAbortError) as ctx:
            client.info()
        self.assertEqual(ctx.exception.kind, "aborted")

        unopened = client.logs.stream()
        with self.assertRaises(RuntimeAbortError):
            next(unopened)

    def test_client_close_cancels_blocking_unary_call(self) -> None:
        disconnected = threading.Event()

        def handler(request, conn):
            watch_disconnect(conn, disconnected)

        server = self.start_server(handler)
        client = self.make_client(server)
        result = []

        def call() -> None:
            try:
                client.info()
            except BaseException as exc:
                result.append(exc)

        worker = threading.Thread(target=call, daemon=True)
        worker.start()
        self.assertTrue(wait_until(lambda: len(server.requests) >= 1))
        time.sleep(0.03)
        client.close()
        worker.join(timeout=2.0)
        self.assertFalse(worker.is_alive())
        self.assertEqual(len(result), 1)
        self.assertIsInstance(result[0], RuntimeAbortError)
        self.assertEqual(result[0].kind, "aborted")
        self.assertFalse(result[0].retryable)
        self.assertTrue(disconnected.wait(2.0))
        with self.assertRaises(RuntimeAbortError):
            client.whoami()


if __name__ == "__main__":
    unittest.main()
