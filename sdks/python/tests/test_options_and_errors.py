"""Option resolution, platform checks, and error taxonomy tests."""

from __future__ import annotations

import os
import unittest
from unittest import mock

from deployer_runtime import (
    DEFAULT_SOCKET_PATH,
    DEFAULT_TIMEOUT_MS,
    DEFAULT_TOKEN_FILE,
    RUNTIME_PROTOCOL_VERSION,
    SDK_VERSION,
    PlatformAbsentError,
    RuntimeAbortError,
    RuntimeClient,
    RuntimeClientOptions,
    RuntimeError,
    RuntimeHttpError,
    RuntimeNetworkError,
    RuntimeProtocolError,
    RuntimeTimeoutError,
    is_runtime_error,
)
from fake_server import FakeRuntimeServer, send_json


class ConstantsAndErrorsTest(unittest.TestCase):
    def test_constants(self) -> None:
        self.assertEqual(DEFAULT_SOCKET_PATH, "/run/deployer-runtime/runtime.sock")
        self.assertEqual(DEFAULT_TOKEN_FILE, "/run/deployer-runtime/token")
        self.assertEqual(DEFAULT_TIMEOUT_MS, 30000)
        self.assertEqual(RUNTIME_PROTOCOL_VERSION, 1)
        self.assertEqual(SDK_VERSION, "0.1.0")

    def test_error_defaults_and_retryable_flags(self) -> None:
        self.assertTrue(RuntimeHttpError(429, "rate limited").retryable)
        self.assertTrue(RuntimeHttpError(500, "boom").retryable)
        self.assertTrue(RuntimeHttpError(502, "bad gateway").retryable)
        self.assertFalse(RuntimeHttpError(501, "not implemented").retryable)
        self.assertFalse(RuntimeHttpError(400, "bad").retryable)
        self.assertFalse(RuntimeHttpError(401, "unauth").retryable)
        self.assertFalse(RuntimeHttpError(403, "forbidden").retryable)
        self.assertFalse(RuntimeHttpError(404, "missing").retryable)
        self.assertFalse(
            RuntimeHttpError(
                200, "unreadable", code="MALFORMED_RESPONSE", retryable=False
            ).retryable
        )

        network = RuntimeNetworkError("down", errno="ENOENT", socket_path="/tmp/x")
        self.assertEqual(network.kind, "network")
        self.assertTrue(network.retryable)
        self.assertEqual(network.errno, "ENOENT")
        self.assertEqual(network.socket_path, "/tmp/x")
        self.assertTrue(is_runtime_error(network))

        timeout = RuntimeTimeoutError("slow", 250)
        self.assertEqual(timeout.kind, "timeout")
        self.assertFalse(timeout.retryable)
        self.assertEqual(timeout.timeout_ms, 250)

        aborted = RuntimeAbortError()
        self.assertEqual(aborted.kind, "aborted")
        self.assertFalse(aborted.retryable)

        absent = PlatformAbsentError("DEPLOYER_RUNTIME_TOKEN")
        self.assertEqual(absent.kind, "platform-absent")
        self.assertFalse(absent.retryable)
        self.assertEqual(absent.env_var, "DEPLOYER_RUNTIME_TOKEN")
        self.assertIn("DEPLOYER_RUNTIME_TOKEN", absent.message)

        protocol = RuntimeProtocolError("1", "2")
        self.assertEqual(protocol.kind, "protocol")
        self.assertFalse(protocol.retryable)
        self.assertEqual(protocol.expected_version, "1")
        self.assertEqual(protocol.actual_version, "2")
        self.assertEqual(
            protocol.message,
            "The Deployer Runtime API declared protocol 2; this SDK requires 1.",
        )
        missing = RuntimeProtocolError("1", None)
        self.assertEqual(
            missing.message,
            "The Deployer Runtime API did not declare a protocol version; "
            "this SDK requires 1.",
        )

        err = RuntimeHttpError(
            403,
            "nope",
            code="FORBIDDEN",
            details={"x": 1},
            orpc_code="FORBIDDEN",
            request_id="req-9",
            body={"code": "FORBIDDEN"},
        )
        self.assertIsInstance(err, RuntimeError)
        self.assertEqual(err.kind, "http")
        self.assertEqual(err.status, 403)
        self.assertEqual(err.code, "FORBIDDEN")
        self.assertEqual(err.details, {"x": 1})
        self.assertEqual(err.orpc_code, "FORBIDDEN")
        self.assertEqual(err.request_id, "req-9")
        self.assertEqual(err.body, {"code": "FORBIDDEN"})
        self.assertEqual(str(err), "nope")
        self.assertTrue(err.is_runtime_error)
        self.assertFalse(is_runtime_error("not an error"))


class RuntimeOptionsTest(unittest.TestCase):
    def test_defaults_keep_platform_unconfigured(self) -> None:
        client = RuntimeClient(env={})
        self.assertEqual(client.socket_path, DEFAULT_SOCKET_PATH)
        self.assertEqual(client.timeout_ms, DEFAULT_TIMEOUT_MS)
        self.assertFalse(client.is_available())
        with self.assertRaises(PlatformAbsentError) as ctx:
            client.info()
        self.assertEqual(ctx.exception.env_var, "DEPLOYER_RUNTIME_SOCKET")

    def test_env_default_reads_os_environ_at_construction(self) -> None:
        with mock.patch.dict(
            os.environ,
            {
                "DEPLOYER_RUNTIME_SOCKET": "/tmp/from-os-env.sock",
                "DEPLOYER_RUNTIME_TOKEN": "os-env-token",
            },
            clear=False,
        ):
            client = RuntimeClient()
        self.assertEqual(client.socket_path, "/tmp/from-os-env.sock")

    def test_explicit_options_override_environment_and_trim(self) -> None:
        client = RuntimeClient(
            RuntimeClientOptions(
                socket_path="  /tmp/option.sock  ",
                token="  option-token  ",
                timeout_ms=500,
            ),
            env={
                "DEPLOYER_RUNTIME_SOCKET": "/tmp/env.sock",
                "DEPLOYER_RUNTIME_TOKEN": "env-token",
            },
        )
        self.assertEqual(client.socket_path, "/tmp/option.sock")
        self.assertEqual(client.timeout_ms, 500)
        self.assertEqual(client._current_token(), "option-token")

    def test_env_used_when_options_absent_and_blank_env_is_ignored(self) -> None:
        client = RuntimeClient(
            env={
                "DEPLOYER_RUNTIME_SOCKET": "  /tmp/env.sock  ",
                "DEPLOYER_RUNTIME_TOKEN": "  env-token  ",
            }
        )
        self.assertEqual(client.socket_path, "/tmp/env.sock")
        self.assertEqual(client._current_token(), "env-token")

        blank = RuntimeClient(
            env={
                "DEPLOYER_RUNTIME_SOCKET": "   ",
                "DEPLOYER_RUNTIME_TOKEN": " \t ",
            }
        )
        self.assertEqual(blank.socket_path, DEFAULT_SOCKET_PATH)
        self.assertIsNone(blank._current_token())
        self.assertFalse(blank.is_available())

    def test_blank_explicit_token_falls_back_to_env_then_file(self) -> None:
        client = RuntimeClient(
            RuntimeClientOptions(token="   "),
            env={"DEPLOYER_RUNTIME_TOKEN": " env-token "},
        )
        self.assertEqual(client._current_token(), "env-token")

    def test_invalid_options_raise_value_error(self) -> None:
        for bad in (-1, -0.5, float("nan"), float("inf"), float("-inf"), True, False, "10"):
            with self.subTest(timeout_ms=bad):
                with self.assertRaises(ValueError) as ctx:
                    RuntimeClient(RuntimeClientOptions(timeout_ms=bad), env={})
                self.assertEqual(
                    str(ctx.exception),
                    "RuntimeClient: timeoutMs must be a non-negative number.",
                )

        with self.assertRaises(ValueError) as ctx:
            RuntimeClient(RuntimeClientOptions(socket_path="  "), env={})
        self.assertEqual(
            str(ctx.exception), "RuntimeClient: socketPath must not be empty."
        )
        with self.assertRaises(ValueError):
            RuntimeClient(RuntimeClientOptions(token_file=""), env={})

        zero = RuntimeClient(RuntimeClientOptions(timeout_ms=0), env={})
        self.assertEqual(zero.timeout_ms, 0)

    def test_readiness_order_and_closed_client(self) -> None:
        no_socket = RuntimeClient(env={"DEPLOYER_RUNTIME_PROTOCOL": "2"})
        with self.assertRaises(PlatformAbsentError) as ctx:
            no_socket.info()
        self.assertEqual(ctx.exception.env_var, "DEPLOYER_RUNTIME_SOCKET")

        no_token = RuntimeClient(
            RuntimeClientOptions(socket_path="/tmp/missing-dr.sock"),
            env={},
        )
        with self.assertRaises(PlatformAbsentError) as ctx:
            no_token.info()
        self.assertEqual(ctx.exception.env_var, "DEPLOYER_RUNTIME_TOKEN")

        protocol_mismatch = RuntimeClient(
            RuntimeClientOptions(socket_path="/tmp/missing-dr.sock", token="tok"),
            env={"DEPLOYER_RUNTIME_PROTOCOL": "2"},
        )
        with self.assertRaises(RuntimeProtocolError) as ctx:
            protocol_mismatch.info()
        self.assertEqual(ctx.exception.expected_version, "1")
        self.assertEqual(ctx.exception.actual_version, "2")
        self.assertFalse(protocol_mismatch.is_available())

        unparsable = RuntimeClient(
            RuntimeClientOptions(socket_path="/tmp/missing-dr.sock", token="tok"),
            env={"DEPLOYER_RUNTIME_PROTOCOL": "not-a-number"},
        )
        self.assertFalse(unparsable.is_available())
        with self.assertRaises(RuntimeProtocolError) as ctx:
            unparsable.info()
        self.assertEqual(ctx.exception.actual_version, "not-a-number")

        prefix_ok = RuntimeClient(
            RuntimeClientOptions(socket_path="/tmp/missing-dr.sock", token="tok"),
            env={"DEPLOYER_RUNTIME_PROTOCOL": "1junk"},
        )
        with self.assertRaises(RuntimeNetworkError) as ctx:
            prefix_ok.info()
        self.assertEqual(ctx.exception.errno, "ENOENT")

        blank_protocol = RuntimeClient(
            RuntimeClientOptions(socket_path="/tmp/missing-dr.sock", token="tok"),
            env={"DEPLOYER_RUNTIME_PROTOCOL": "  "},
        )
        with self.assertRaises(RuntimeNetworkError):
            blank_protocol.info()

        closed = RuntimeClient(
            RuntimeClientOptions(socket_path="/tmp/missing-dr.sock", token="tok"),
            env={},
        )
        closed.close()
        closed.close()
        self.assertFalse(closed.is_available())
        with self.assertRaises(RuntimeAbortError) as ctx:
            closed.info()
        self.assertFalse(ctx.exception.retryable)

    def test_is_available_checks_socket_and_token_without_dialing(self) -> None:
        server = FakeRuntimeServer(
            lambda request, conn: send_json(conn, {}),
        ).start()
        self.addCleanup(server.close)
        client = RuntimeClient(
            RuntimeClientOptions(socket_path=server.socket_path, token="tok"),
            env={},
        )
        self.assertTrue(client.is_available())
        self.assertEqual(server.requests, [])

        missing_token = RuntimeClient(
            RuntimeClientOptions(
                socket_path=server.socket_path,
                token_file=os.path.join(server.temp_dir, "missing-token"),
            ),
            env={},
        )
        self.assertFalse(missing_token.is_available())
        self.assertEqual(server.requests, [])

        non_socket = os.path.join(server.temp_dir, "plain-file")
        with open(non_socket, "w", encoding="utf-8") as handle:
            handle.write("x")
        non_socket_client = RuntimeClient(
            RuntimeClientOptions(socket_path=non_socket, token="tok"),
            env={},
        )
        self.assertFalse(non_socket_client.is_available())

    def test_token_file_rotation_is_seen_by_is_available(self) -> None:
        server = FakeRuntimeServer(
            lambda request, conn: send_json(conn, {}),
        ).start()
        self.addCleanup(server.close)
        token_path = os.path.join(server.temp_dir, "token")
        with open(token_path, "w", encoding="utf-8") as handle:
            handle.write("  first-token\n")
        client = RuntimeClient(
            RuntimeClientOptions(
                socket_path=server.socket_path,
                token_file=token_path,
            ),
            env={},
        )
        self.assertTrue(client.is_available())
        self.assertEqual(client._current_token(), "first-token")
        with open(token_path, "w", encoding="utf-8") as handle:
            handle.write("second-token\n")
        self.assertEqual(client._current_token(), "second-token")
        with open(token_path, "w", encoding="utf-8") as handle:
            handle.write(" \n")
        self.assertFalse(client.is_available())
        os.unlink(token_path)
        self.assertFalse(client.is_available())


if __name__ == "__main__":
    unittest.main()
