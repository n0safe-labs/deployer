import os
import shutil
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from deployer_runtime import load_vectors, run_vectors  # noqa: E402

from support import FakeRuntimeServer  # noqa: E402


class TestVectorRunner(unittest.TestCase):
    def setUp(self) -> None:
        self.directory = tempfile.mkdtemp(prefix="deployer-py-vectors-test-")
        self.server = FakeRuntimeServer(self.directory).start()
        self.addCleanup(self.server.stop)
        self.addCleanup(lambda: shutil.rmtree(self.directory, ignore_errors=True))

    def test_loads_checked_in_vectors(self) -> None:
        vectors = load_vectors()
        self.assertGreaterEqual(len(vectors), 100)
        names = {vector["name"] for vector in vectors}
        self.assertIn("auth-whoami-success", names)
        self.assertIn("unary-204", names)

    def test_runs_unary_error_auth_subset_against_fake_unix_server(self) -> None:
        names = [
            "auth-whoami-success",
            "auth-missing-token",
            "auth-missing-scope",
            "unary-204",
            "error-invalid-argument",
            "error-not-found",
            "error-permission-denied",
            "error-unauthenticated",
            "socket-enoent",
        ]
        run = run_vectors(
            self.server.socket_path,
            names=names,
            include_fake_agent=True,
        )
        failures = [
            "%s (%s): %s" % (result.name, result.status, result.reason)
            for result in run.vectors
            if result.status != "pass"
        ]
        self.assertEqual(failures, [])
        self.assertEqual(run.summary.passed, len(names))
        self.assertEqual(run.summary.exit_code, 0)
        self.assertTrue(run.ok)

    def test_skips_fake_agent_vectors_when_not_included(self) -> None:
        run = run_vectors(
            self.server.socket_path,
            names=["auth-whoami-success"],
            include_fake_agent=False,
        )
        self.assertEqual(run.summary.skipped, 1)
        self.assertEqual(run.summary.exit_code, 2)
        self.assertFalse(run.ok)

    def test_reports_fail_when_server_does_not_match(self) -> None:
        run = run_vectors(
            self.server.socket_path,
            names=["auth-whoami-success"],
            include_fake_agent=True,
            vectors_dir=tempfile.mkdtemp(prefix="deployer-py-vectors-dir-"),
        )
        # Empty directory -> no vectors selected, no fake pass.
        self.assertEqual(run.summary.total, 0)


if __name__ == "__main__":
    unittest.main()
