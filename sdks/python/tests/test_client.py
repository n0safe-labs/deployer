import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from deployer_runtime import (  # noqa: E402
    PlatformAbsentError,
    RuntimeClient,
    RuntimeError,
    RuntimeHttpError,
    RuntimeNetworkError,
    UnixHTTPConnection,
)

from support import FakeRuntimeServer  # noqa: E402


class TestRuntimeClient(unittest.TestCase):
    def setUp(self) -> None:
        self.directory = tempfile.mkdtemp(prefix="deployer-py-test-")
        self.server = FakeRuntimeServer(self.directory).start()
        self.addCleanup(self.server.stop)
        self.addCleanup(lambda: os.path.isdir(self.directory) and __import__("shutil").rmtree(self.directory, ignore_errors=True))

    def client(self, **kwargs):
        defaults = {
            "socket_path": self.server.socket_path,
            "token": "test-token",
            "timeout": 5.0,
        }
        defaults.update(kwargs)
        return RuntimeClient(**defaults)

    def test_env_socket_and_token_file_auth_and_rotation(self) -> None:
        token_path = os.path.join(self.directory, "token")
        with open(token_path, "w", encoding="utf-8") as handle:
            handle.write("  test-token\n")
        client = RuntimeClient(
            env={
                "DEPLOYER_RUNTIME_SOCKET": self.server.socket_path,
                "DEPLOYER_RUNTIME_TOKEN_FILE": token_path,
            }
        )
        self.assertTrue(client.is_available())
        result = client.whoami()
        self.assertEqual(result["workloadId"], "wl_conformance")
        self.assertEqual(self.server.auth_headers[-1], "Bearer test-token")

        # Rotation: the token file is read per request, not captured at boot.
        with open(token_path, "w", encoding="utf-8") as handle:
            handle.write("rotated-token\n")
        result = client.whoami()
        self.assertEqual(result["serviceId"], "svc_conformance")
        self.assertEqual(self.server.auth_headers[-1], "Bearer rotated-token")

    def test_meta_info_and_feature_info(self) -> None:
        client = self.client()
        info = client.info()
        self.assertEqual(info["protocolVersion"], 1)
        self.assertTrue(client.has_feature("identity"))
        self.assertFalse(client.has_feature("database"))
        me = client.whoami()
        self.assertEqual(me["environment"], "test")

    def test_missing_platform_is_typed_and_never_dials(self) -> None:
        missing_socket = os.path.join(self.directory, "missing.sock")
        self.assertFalse(RuntimeClient(socket_path=missing_socket, token="test-token").is_available())
        with self.assertRaises(PlatformAbsentError) as ctx:
            RuntimeClient(socket_path=missing_socket, token="test-token").whoami()
        self.assertEqual(ctx.exception.reason, "missing-socket")

        client = RuntimeClient(
            socket_path=self.server.socket_path,
            env={"DEPLOYER_RUNTIME_TOKEN_FILE": os.path.join(self.directory, "absent-token")},
        )
        self.assertFalse(client.is_available())
        with self.assertRaises(PlatformAbsentError) as ctx:
            client.whoami()
        self.assertEqual(ctx.exception.reason, "missing-token")

    def test_network_error_is_typed(self) -> None:
        import socket

        from deployer_runtime import raw_request
        from deployer_runtime.errors import PlatformAbsentError

        missing = os.path.join(self.directory, "absent.sock")
        with self.assertRaises(RuntimeNetworkError) as ctx:
            raw_request(missing, "GET", "/api/v1/meta")
        self.assertEqual(ctx.exception.code, "ENOENT")
        self.assertEqual(ctx.exception.errno, "ENOENT")
        self.assertEqual(ctx.exception.socket_path, missing)

        client = RuntimeClient(socket_path=missing, token="test-token", auto_negotiate=False)
        with self.assertRaises(PlatformAbsentError) as ctx:
            client.call("GET", "/api/v1/meta")
        self.assertEqual(ctx.exception.reason, "missing-socket")

        # A bound-then-closed socket path remains on disk but refuses connections.
        stale = os.path.join(self.directory, "stale.sock")
        sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        sock.bind(stale)
        sock.close()
        stale_client = RuntimeClient(socket_path=stale, token="test-token", auto_negotiate=False)
        with self.assertRaises(RuntimeNetworkError) as ctx:
            stale_client.call("GET", "/api/v1/meta")
        self.assertIn(ctx.exception.errno, ("ECONNREFUSED", "ENOENT"))

    def test_canonical_error_parsing_redacts_token_and_details(self) -> None:
        client = self.client()
        with self.assertRaises(RuntimeHttpError) as ctx:
            client.call("GET", "/api/v1/conformance/error-details")
        error = ctx.exception
        self.assertEqual(error.status, 429)
        self.assertEqual(error.code, "RESOURCE_EXHAUSTED")
        self.assertEqual(error.reason, "quota")
        self.assertTrue(error.retryable)
        self.assertEqual(error.request_id, "req_python_test")
        self.assertNotIn("test-token", str(error))
        self.assertIn("[REDACTED]", str(error))
        self.assertEqual(error.details, {"limit": 1, "token": "[REDACTED]"})

    def test_post_json_and_204(self) -> None:
        client = self.client()
        result = client.call(
            "POST",
            "/api/v1/logs/emit",
            body={"level": "info", "message": "hello"},
        )
        self.assertEqual(result["accepted"], 1)
        self.assertEqual(result["echo"], {"level": "info", "message": "hello"})

        connection = UnixHTTPConnection(self.server.socket_path, timeout=5.0)
        connection.request(
            "GET",
            "/api/v1/conformance/no-content",
            headers={"x-deployer-runtime-version": "1", "authorization": "Bearer test-token"},
        )
        response = connection.getresponse()
        self.assertEqual(response.status, 204)
        self.assertEqual(response.read(), b"")
        connection.close()

    def test_unauthenticated_http_error(self) -> None:
        client = self.client(token="wrong")
        with self.assertRaises(RuntimeHttpError) as ctx:
            client.call("GET", "/api/v1/meta")
        self.assertEqual(ctx.exception.status, 401)
        self.assertEqual(ctx.exception.code, "UNAUTHENTICATED")
        self.assertFalse(ctx.exception.retryable)

    def test_canonical_error_class_alias(self) -> None:
        self.assertIs(RuntimeError.__name__, "RuntimeError")
        error = RuntimeError("x", code="CONFLICT", status=409)
        self.assertEqual(error.to_dict()["code"], "CONFLICT")


if __name__ == "__main__":
    unittest.main()
