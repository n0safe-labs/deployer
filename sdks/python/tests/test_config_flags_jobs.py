"""Config, flags, and jobs client operations, parsing, and validation tests."""

from __future__ import annotations

import json
import unittest

from deployer_runtime import (
    FlagsQuery,
    JobRunsQuery,
    RuntimeAppJob,
    RuntimeClient,
    RuntimeClientOptions,
    RuntimeConfigSnapshot,
    RuntimeConfigVariable,
    RuntimeFlagEvaluation,
    RuntimeFlagsEvaluations,
    RuntimeHttpError,
    RuntimeJobRun,
    RuntimeJobRuns,
    RuntimeJobSchedule,
    RuntimeJobs,
    RuntimeJobStep,
)
from fake_server import FakeRuntimeServer, send_json

TOKEN = "test-token"

CONFIG = {
    "deploymentId": "dep_01",
    "serviceId": "svc_01",
    "projectId": "proj_01",
    "environment": "production",
    "environmentId": "env_01",
    "environmentName": "Production",
    "environmentKind": "production",
    "variables": [
        {
            "key": "DATABASE_URL",
            "source": "project",
            "scope": "runtime",
            "secret": False,
            "value": "postgres://db/app",
        },
        {
            "key": "API_KEY",
            "source": "service",
            "scope": "both",
            "secret": True,
            "value": None,
        },
    ],
    "generatedAt": "2026-01-01T00:00:00.000Z",
}

FLAGS = {
    "evaluations": [
        {
            "key": "new-ui",
            "value": True,
            "kind": "boolean",
            "source": "flag",
            "reason": "matched",
            "flagId": "flag_1",
            "scopeKind": "project",
        },
        {
            "key": "title",
            "value": "hello",
            "kind": "string",
            "source": "flag",
            "reason": "matched",
            "flagId": "flag_2",
            "scopeKind": "service",
        },
        {
            "key": "ratio",
            "value": 3.5,
            "kind": "number",
            "source": "flag",
            "reason": "matched",
            "flagId": "flag_3",
            "scopeKind": "environment",
        },
        {
            "key": "pricing",
            "value": {"tier": "pro"},
            "kind": "json",
            "source": "fallback",
            "reason": "unknown",
            "flagId": None,
            "scopeKind": None,
        },
        {
            "key": "rollout",
            "value": [1, "two"],
            "kind": "json",
            "source": "fallback",
            "reason": "rollout_excluded",
            "flagId": None,
            "scopeKind": None,
        },
    ],
    "generatedAt": "2026-01-01T00:00:00.000Z",
}

SCHEDULE = {
    "id": "job_1",
    "serviceId": "svc_01",
    "name": "nightly",
    "enabled": True,
    "kind": "cron",
    "expression": "0 3 * * *",
    "timezone": "UTC",
    "overlap": "skip",
    "command": None,
    "steps": [
        {
            "name": "migrate",
            "image": None,
            "command": "bun run migrate",
            "timeoutSeconds": 60,
        },
        {
            "name": "seed",
            "image": "busybox:1",
            "command": None,
            "timeoutSeconds": None,
        },
    ],
    "retries": 2,
    "pausedAt": None,
    "pausedBy": None,
    "missedRunPolicy": "run_once",
    "retryBackoffSeconds": 30,
    "timeoutSeconds": 600,
    "ttlSeconds": 3600,
    "rowVersion": 4,
    "refusal": None,
    "nextRunAt": "2026-01-02T03:00:00.000Z",
    "createdAt": "2026-01-01T00:00:00.000Z",
    "updatedAt": "2026-01-01T01:00:00.000Z",
}

RUN = {
    "id": "run_1",
    "scheduleId": "job_1",
    "status": "success",
    "trigger": "clock",
    "actor": None,
    "scheduledFor": "2026-01-02T03:00:00.000Z",
    "attempt": 1,
    "hasLogs": True,
    "startedAt": "2026-01-02T03:00:01.000Z",
    "finishedAt": "2026-01-02T03:00:05.000Z",
    "exitCode": 0,
    "containerId": "container_1",
    "error": None,
    "createdAt": "2026-01-02T03:00:00.000Z",
}

APP_JOB = {
    "id": "app_job_1",
    "serviceId": "svc_01",
    "deploymentId": "dep_01",
    "status": "queued",
    "command": "bun run backup",
    "result": None,
    "error": None,
    "attempt": 1,
    "maxAttempts": 1,
    "timeoutSeconds": 60,
    "ttlSeconds": 120,
    "createdAt": "2026-01-01T00:00:00.000Z",
    "startedAt": None,
    "finishedAt": None,
    "expiresAt": "2026-01-01T00:02:00.000Z",
}

QUEUED_RUN = {
    "id": "run_2",
    "scheduleId": "job_1",
    "status": "queued",
    "trigger": "manual",
    "actor": "user_1",
    "scheduledFor": None,
    "attempt": 1,
    "hasLogs": False,
    "startedAt": None,
    "finishedAt": None,
    "exitCode": None,
    "containerId": None,
    "error": None,
    "createdAt": "2026-01-02T04:00:00.000Z",
}


def happy_handler(request, conn):
    if request.path == "/api/v1/config":
        send_json(conn, CONFIG, request_id="req-config")
    elif request.path == "/api/v1/flags":
        send_json(conn, FLAGS, request_id="req-flags")
    elif request.path == "/api/v1/jobs":
        send_json(conn, {"jobs": [SCHEDULE]}, request_id="req-jobs")
    elif request.path.endswith("/runs"):
        send_json(conn, {"runs": [RUN, QUEUED_RUN]}, request_id="req-runs")
    else:
        send_json(conn, {"code": "NOT_FOUND", "message": "no route"}, status=404)


class ConfigFlagsJobsTest(unittest.TestCase):
    def start_server(self, handler):
        server = FakeRuntimeServer(handler).start()
        self.addCleanup(server.close)
        return server

    def make_client(self, server):
        client = RuntimeClient(
            RuntimeClientOptions(socket_path=server.socket_path, token=TOKEN),
            env={},
        )
        self.addCleanup(client.close)
        return client

    def test_happy_paths_headers_query_serialization_and_parsing(self) -> None:
        server = self.start_server(happy_handler)
        client = self.make_client(server)

        snapshot = client.config.get()
        self.assertEqual(
            snapshot,
            RuntimeConfigSnapshot(
                "dep_01",
                "svc_01",
                "proj_01",
                "production",
                "env_01",
                "Production",
                "production",
                [
                    RuntimeConfigVariable(
                        "DATABASE_URL",
                        "project",
                        "runtime",
                        False,
                        "postgres://db/app",
                    ),
                    RuntimeConfigVariable(
                        "API_KEY", "service", "both", True, None
                    ),
                ],
                "2026-01-01T00:00:00.000Z",
            ),
        )

        evaluations = client.flags.evaluate()
        self.assertEqual(
            evaluations,
            RuntimeFlagsEvaluations(
                [
                    RuntimeFlagEvaluation(
                        "new-ui", True, "boolean", "flag", "matched", "flag_1", "project"
                    ),
                    RuntimeFlagEvaluation(
                        "title", "hello", "string", "flag", "matched", "flag_2", "service"
                    ),
                    RuntimeFlagEvaluation(
                        "ratio", 3.5, "number", "flag", "matched", "flag_3", "environment"
                    ),
                    RuntimeFlagEvaluation(
                        "pricing",
                        {"tier": "pro"},
                        "json",
                        "fallback",
                        "unknown",
                        None,
                        None,
                    ),
                    RuntimeFlagEvaluation(
                        "rollout",
                        [1, "two"],
                        "json",
                        "fallback",
                        "rollout_excluded",
                        None,
                        None,
                    ),
                ],
                "2026-01-01T00:00:00.000Z",
            ),
        )

        filtered = client.flags.evaluate(
            FlagsQuery(keys=("a", "b"), subject_id="user-1")
        )
        self.assertEqual(filtered.evaluations[0].key, "new-ui")
        client.flags.evaluate(FlagsQuery(keys=["a", "b"]))
        client.flags.evaluate(FlagsQuery(keys="a,b"))

        jobs = client.jobs.list()
        self.assertEqual(jobs, RuntimeJobs([RuntimeJobSchedule(
            "job_1",
            "svc_01",
            "nightly",
            True,
            "cron",
            "0 3 * * *",
            "UTC",
            "skip",
            None,
            [
                RuntimeJobStep("migrate", None, "bun run migrate", 60),
                RuntimeJobStep("seed", "busybox:1", None, None),
            ],
            2,
            None,
            None,
            "run_once",
            30,
            600,
            3600,
            4,
            None,
            "2026-01-02T03:00:00.000Z",
            "2026-01-01T00:00:00.000Z",
            "2026-01-01T01:00:00.000Z",
        )]))

        runs = client.jobs.list_runs("job 1")
        self.assertEqual(
            runs,
            RuntimeJobRuns(
                [
                    RuntimeJobRun(
                        "run_1",
                        "job_1",
                        "success",
                        "clock",
                        None,
                        "2026-01-02T03:00:00.000Z",
                        1,
                        True,
                        "2026-01-02T03:00:01.000Z",
                        "2026-01-02T03:00:05.000Z",
                        0,
                        "container_1",
                        None,
                        "2026-01-02T03:00:00.000Z",
                    ),
                    RuntimeJobRun(
                        "run_2",
                        "job_1",
                        "queued",
                        "manual",
                        "user_1",
                        None,
                        1,
                        False,
                        None,
                        None,
                        None,
                        None,
                        None,
                        "2026-01-02T04:00:00.000Z",
                    ),
                ]
            ),
        )
        client.jobs.list_runs("job 1", JobRunsQuery(limit=10))
        client.jobs.list_runs("job 1", JobRunsQuery())

        self.assertEqual(
            [request.target for request in server.requests],
            [
                "/api/v1/config",
                "/api/v1/flags",
                "/api/v1/flags?keys=a%2Cb&subjectId=user-1",
                "/api/v1/flags?keys=a%2Cb",
                "/api/v1/flags?keys=a%2Cb",
                "/api/v1/jobs",
                "/api/v1/jobs/job%201/runs?limit=50",
                "/api/v1/jobs/job%201/runs?limit=10",
                "/api/v1/jobs/job%201/runs?limit=50",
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
        self.assertEqual(server.errors, [])

    def test_flags_query_validation_and_bounds(self) -> None:
        server = self.start_server(happy_handler)
        client = self.make_client(server)

        for bad in (
            "x" * 1001,
            ["a", 1],
            ("a", None),
            123,
            True,
            {"a": "b"},
        ):
            with self.subTest(keys=bad):
                with self.assertRaises(ValueError):
                    client.flags.evaluate(FlagsQuery(keys=bad))

        for bad in ("", "x" * 257, 1, True, ["u"]):
            with self.subTest(subject_id=bad):
                with self.assertRaises(ValueError):
                    client.flags.evaluate(FlagsQuery(subject_id=bad))

        with self.assertRaises(ValueError):
            client.flags.evaluate("not-a-query")  # type: ignore[arg-type]

        with self.assertRaises(ValueError):
            client.jobs.list_runs("job_1", "not-a-query")  # type: ignore[arg-type]

        for bad_limit in (0, 201, -1, True, False, 1.5, "10"):
            with self.subTest(limit=bad_limit):
                with self.assertRaises(ValueError):
                    client.jobs.list_runs("job_1", JobRunsQuery(limit=bad_limit))
        self.assertEqual(server.requests, [])

        client.flags.evaluate(
            FlagsQuery(keys="x" * 1000, subject_id="y" * 256)
        )
        self.assertEqual(
            server.requests[-1].query_params,
            {"keys": ["x" * 1000], "subjectId": ["y" * 256]},
        )

        client.jobs.list_runs("job_1", JobRunsQuery(limit=1))
        self.assertEqual(server.requests[-1].target, "/api/v1/jobs/job_1/runs?limit=1")
        client.jobs.list_runs("job_1", JobRunsQuery(limit=200))
        self.assertEqual(
            server.requests[-1].target, "/api/v1/jobs/job_1/runs?limit=200"
        )

    def test_list_runs_escapes_schedule_id(self) -> None:
        server = self.start_server(happy_handler)
        client = self.make_client(server)

        client.jobs.list_runs("bad name/slash?x#y")

        self.assertEqual(
            server.requests[-1].target,
            "/api/v1/jobs/bad%20name%2Fslash%3Fx%23y/runs?limit=50",
        )

    def test_malformed_responses_raise_malformed_response(self) -> None:
        cases = [
            ("/api/v1/config", {"deploymentId": "dep_01"}),
            (
                "/api/v1/config",
                {
                    **CONFIG,
                    "variables": [{**CONFIG["variables"][0], "source": "unknown"}],
                },
            ),
            (
                "/api/v1/flags",
                {
                    **FLAGS,
                    "evaluations": [
                        {**FLAGS["evaluations"][0], "value": None}
                    ],
                },
            ),
            (
                "/api/v1/flags",
                {
                    **FLAGS,
                    "evaluations": [
                        {**FLAGS["evaluations"][0], "kind": "date"}
                    ],
                },
            ),
            ("/api/v1/jobs", {"jobs": [{"id": "job_1"}]}),
            (
                "/api/v1/jobs",
                {"jobs": [{**SCHEDULE, "steps": "not-an-array"}]},
            ),
            (
                "/api/v1/jobs/job_1/runs",
                {"runs": [{**RUN, "attempt": 0}]},
            ),
            (
                "/api/v1/jobs/job_1/runs",
                {"runs": [{**RUN, "status": "cancelled"}]},
            ),
        ]
        for path, payload in cases:
            with self.subTest(path=path, payload=payload):
                def handler(request, conn, payload=payload):
                    send_json(
                        conn, payload, request_id="hdr-malformed"
                    )

                server = self.start_server(handler)
                client = self.make_client(server)
                with self.assertRaises(RuntimeHttpError) as ctx:
                    if path == "/api/v1/config":
                        client.config.get()
                    elif path == "/api/v1/flags":
                        client.flags.evaluate()
                    elif path == "/api/v1/jobs":
                        client.jobs.list()
                    else:
                        client.jobs.list_runs("job_1")
                err = ctx.exception
                self.assertEqual(err.status, 200)
                self.assertEqual(err.code, "MALFORMED_RESPONSE")
                self.assertFalse(err.retryable)
                self.assertEqual(err.request_id, "hdr-malformed")

    def test_app_job_enqueue_and_get_happy_paths(self) -> None:
        def handler(request, conn):
            if request.method == "POST" and request.path == "/api/v1/jobs":
                send_json(conn, APP_JOB, request_id="req-enqueue")
            elif request.method == "GET" and request.path.startswith("/api/v1/jobs/"):
                send_json(conn, APP_JOB, request_id="req-get")
            else:
                send_json(conn, {"code": "NOT_FOUND", "message": "no route"}, status=404)

        server = self.start_server(handler)
        client = self.make_client(server)

        job = client.jobs.enqueue(
            " bun run backup ",
            {"dryRun": False, "nested": [1, 2]},
            idempotency_key=" backup-1 ",
            timeout_seconds=60,
        )
        self.assertEqual(
            job,
            RuntimeAppJob(
                "app_job_1",
                "svc_01",
                "dep_01",
                "queued",
                "bun run backup",
                None,
                None,
                1,
                1,
                60,
                120,
                "2026-01-01T00:00:00.000Z",
                None,
                None,
                "2026-01-01T00:02:00.000Z",
            ),
        )
        enqueue_request = server.requests[0]
        self.assertEqual(enqueue_request.method, "POST")
        self.assertEqual(enqueue_request.target, "/api/v1/jobs")
        self.assertEqual(
            enqueue_request.headers.get("content-type"), "application/json"
        )
        self.assertEqual(
            enqueue_request.headers.get("content-length"),
            str(len(enqueue_request.body)),
        )
        self.assertEqual(
            json.loads(enqueue_request.body.decode("utf-8")),
            {
                "command": "bun run backup",
                "payload": {"dryRun": False, "nested": [1, 2]},
                "idempotencyKey": "backup-1",
                "timeoutSeconds": 60,
            },
        )
        for name in ("host", "authorization", "x-deployer-runtime-version", "accept"):
            self.assertEqual(
                enqueue_request.headers.get(name),
                {
                    "host": "deployer",
                    "authorization": f"Bearer {TOKEN}",
                    "x-deployer-runtime-version": "1",
                    "accept": "application/json",
                }[name],
            )

        fetched = client.jobs.get("app job/1")
        self.assertEqual(fetched.id, "app_job_1")
        get_request = server.requests[1]
        self.assertEqual(get_request.method, "GET")
        self.assertEqual(
            get_request.target, "/api/v1/jobs/app%20job%2F1"
        )

        client.jobs.enqueue("echo hi")
        minimal = json.loads(server.requests[2].body.decode("utf-8"))
        self.assertEqual(minimal, {"command": "echo hi", "payload": {}})
        self.assertEqual(server.errors, [])

    def test_app_job_enqueue_validation_happens_before_io(self) -> None:
        server = self.start_server(happy_handler)
        client = self.make_client(server)

        for args, kwargs in (
            (("",), {}),
            (("   ",), {}),
            (("x" * 1025,), {}),
            ((123,), {}),
            (("echo hi", []), {}),
            (("echo hi", {"blob": "x" * 16385}), {}),
            (("echo hi",), {"idempotency_key": ""}),
            (("echo hi",), {"idempotency_key": "x" * 201}),
            (("echo hi",), {"idempotency_key": 1}),
            (("echo hi",), {"timeout_seconds": 0}),
            (("echo hi",), {"timeout_seconds": 3601}),
            (("echo hi",), {"timeout_seconds": 1.5}),
            (("echo hi",), {"timeout_seconds": True}),
        ):
            with self.subTest(args=args, kwargs=kwargs):
                with self.assertRaises(ValueError):
                    client.jobs.enqueue(*args, **kwargs)
        self.assertEqual(server.requests, [])

    def test_app_job_malformed_response(self) -> None:
        def handler(request, conn):
            send_json(conn, {"id": "app_job_1"}, request_id="hdr-malformed")

        server = self.start_server(handler)
        client = self.make_client(server)
        for call in (
            lambda: client.jobs.enqueue("echo hi"),
            lambda: client.jobs.get("app_job_1"),
        ):
            with self.assertRaises(RuntimeHttpError) as ctx:
                call()
            err = ctx.exception
            self.assertEqual(err.status, 200)
            self.assertEqual(err.code, "MALFORMED_RESPONSE")
            self.assertFalse(err.retryable)
            self.assertEqual(err.request_id, "hdr-malformed")

    def test_403_and_502_contract_errors(self) -> None:
        forbidden = {
            "defined": True,
            "code": "FORBIDDEN",
            "message": "Workload token lacks required scope: flags.read",
            "data": {
                "statusCode": 403,
                "code": "FORBIDDEN",
                "message": "Workload token lacks required scope: flags.read",
                "orpcCode": "FORBIDDEN",
            },
        }
        bad_gateway = {
            "defined": True,
            "code": "BAD_GATEWAY",
            "message": "Could not read job runs: docker down",
            "data": {
                "statusCode": 502,
                "code": "BAD_GATEWAY",
                "message": "Could not read job runs: docker down",
                "orpcCode": "BAD_GATEWAY",
            },
        }

        server = self.start_server(
            lambda request, conn: send_json(
                conn, forbidden, status=403, request_id="hdr-403"
            )
        )
        client = self.make_client(server)
        with self.assertRaises(RuntimeHttpError) as ctx:
            client.flags.evaluate()
        err = ctx.exception
        self.assertEqual(err.status, 403)
        self.assertEqual(err.code, "FORBIDDEN")
        self.assertFalse(err.retryable)
        self.assertEqual(err.orpc_code, "FORBIDDEN")
        self.assertEqual(err.request_id, "hdr-403")
        self.assertEqual(err.details, forbidden["data"])

        server502 = self.start_server(
            lambda request, conn: send_json(
                conn, bad_gateway, status=502, request_id="hdr-502"
            )
        )
        client502 = self.make_client(server502)
        with self.assertRaises(RuntimeHttpError) as ctx:
            client502.jobs.list_runs("job_1")
        err = ctx.exception
        self.assertEqual(err.status, 502)
        self.assertEqual(err.code, "BAD_GATEWAY")
        self.assertTrue(err.retryable)
        self.assertEqual(err.orpc_code, "BAD_GATEWAY")
        self.assertEqual(err.request_id, "hdr-502")


if __name__ == "__main__":
    unittest.main()
