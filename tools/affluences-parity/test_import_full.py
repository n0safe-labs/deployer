#!/usr/bin/env python3
"""Checks for import_full's route and schedule shaping, using a synthetic inventory."""

import json
import re
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

from import_full import build_tenant, path_prefix  # noqa: E402
from import_model import TENANTS  # noqa: E402

ROUTE_NAME = re.compile(r"^[a-z0-9][a-z0-9-]*$")
PATH_PREFIX = re.compile(r"^/[A-Za-z0-9/_.-]*$")


class ImportFullTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        fixture = Path(__file__).parent / "fixtures" / "synthetic-inventory.json"
        cls.inventory = json.loads(fixture.read_text())
        cls.projects = {
            tenant: build_tenant(cls.inventory, tenant, envs)
            for tenant, envs in TENANTS.items()
        }

    def test_path_prefix_keeps_only_static_prefix(self):
        self.assertEqual(path_prefix("/sitemap-{name:\\w+}.xml"), "/sitemap")
        self.assertEqual(path_prefix("/api/v1"), "/api/v1")
        self.assertIsNone(path_prefix("/{path}"))
        self.assertIsNone(path_prefix("/"))
        self.assertIsNone(path_prefix(None))

    def test_routes_are_unique_and_dns_safe(self):
        project = self.projects["affluences"]
        self.assertEqual(len(project["routes"]), 3)  # the repeated Ingress is deduplicated
        keys = {
            (route["service"], tuple(route["matcher"]["hosts"]),
             route["matcher"]["pathPrefix"], route["externalUrl"])
            for route in project["routes"]
        }
        self.assertEqual(len(keys), len(project["routes"]))
        for route in project["routes"]:
            self.assertLessEqual(len(route["name"]), 63, route["name"])
            self.assertRegex(route["name"], ROUTE_NAME)
            prefix = route["matcher"]["pathPrefix"]
            if prefix is not None:
                self.assertRegex(prefix, PATH_PREFIX)
        sitemap = next(
            r for r in project["routes"] if r["matcher"]["pathPrefix"] == "/sitemap"
        )
        self.assertEqual(sitemap["matcher"]["pathPrefix"], "/sitemap")

    def test_schedule_only_app_gets_a_scheduler_service(self):
        project = self.projects["affluences"]
        services = {
            service["name"]: service
            for group in project["groups"]
            for service in group["services"]
        }
        self.assertIn("synthetic-jobs-scheduler", services)
        scheduler = services["synthetic-jobs-scheduler"]
        self.assertEqual(scheduler["type"], "worker")
        self.assertEqual(scheduler["app"], "synthetic-jobs")
        self.assertIsNone(scheduler["port"])
        for schedule in project["schedules"]:
            self.assertIn(schedule["service"], services)
            self.assertIn(schedule["app"], {s["app"] for s in services.values()})
        jobs = [s for s in project["schedules"] if s["app"] == "synthetic-jobs"]
        self.assertEqual(len(jobs), 1)
        self.assertEqual(jobs[0]["service"], "synthetic-jobs-scheduler")


if __name__ == "__main__":
    unittest.main()
