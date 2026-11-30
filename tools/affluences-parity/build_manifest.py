#!/usr/bin/env python3
"""Emit a `deployer.yaml` from the Affluences inventory — the import proof.

`analyze.py` answers "what is in there". This answers "can the deployer's own
declarative format carry it". It reads the inventory JSON, emits one service per
Deployment for one tenant/environment, and counts every field it must skip. The
manifest is NOT applied; `build_manifest.py --check` parses it with the real
`deployerManifestSchema` so the proof is the schema, not this script.

    python3 tools/affluences-parity/analyze.py --source … --out docs/architecture
    python3 tools/affluences-parity/build_manifest.py \
        --inventory docs/architecture/25a-affluences-inventory.json \
        --tenant affluences --env production \
        --out docs/architecture/25b-affluences-manifest.yaml --check
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess
from pathlib import Path

import yaml

APP_VERSION = "deployer/v1"


def cpu_to_cores(value: str | None) -> str | None:
    """`400m` → `0.4`, `1` → `1`. The settings registry wants cores, not millicores."""
    if not value:
        return None
    match = re.fullmatch(r"(\d+(?:\.\d+)?)(m?)", value.strip())
    if not match:
        return None
    number = float(match.group(1))
    return str(number / 1000 if match.group(2) == "m" else number)


def memory_to_mi(value: str | None) -> str | None:
    if not value:
        return None
    match = re.fullmatch(r"(\d+(?:\.\d+)?)([KMG]i?|)", value.strip())
    if not match:
        return None
    number = float(match.group(1))
    unit = match.group(2).rstrip("i").upper()
    factor = {"": 1 / (1024 * 1024), "K": 1 / 1024, "M": 1, "G": 1024}[unit or ""]
    return str(round(number * factor))


def health_of(container: dict) -> dict | None:
    probe = None
    for name in ("readinessProbe", "livenessProbe", "startupProbe"):
        if container.get(name):
            probe = container[name]
            break
    if not probe:
        return None
    health: dict = {}
    http = probe.get("httpGet") or {}
    tcp = probe.get("tcpSocket") or {}
    if http.get("path"):
        health["path"] = http["path"]
    elif tcp:
        health["path"] = "/"
    if probe.get("periodSeconds"):
        health["interval"] = probe["periodSeconds"]
    if probe.get("timeoutSeconds"):
        health["timeout"] = probe["timeoutSeconds"]
    if probe.get("failureThreshold"):
        health["retries"] = probe["failureThreshold"]
    return health or None


def env_of(container: dict, skipped: list[str], service: str) -> dict:
    env: dict = {}
    for entry in container.get("env") or []:
        key = entry.get("name")
        if not key:
            continue
        if "value" in entry:
            env[key] = str(entry["value"])
        elif (entry.get("valueFrom") or {}).get("secretKeyRef"):
            # `sync: false` = declared, value never read or written by plan/apply.
            env[key] = {"sync": False}
        else:
            skipped.append(f"{service}: env `{key}` uses a valueFrom source other than a secret")
    return env


def build(inventory: dict, tenant: str, env: str) -> tuple[dict, dict]:
    # Affluences overlays are `<stage>` or `<stage>-<tenant>`, so the tenant is the
    # SUFFIX and the stage is the first segment. `--env production --tenant lineberty`
    # therefore selects `production-lineberty`.
    expected = env if tenant == "affluences" else f"{env}-{tenant}"
    rows = [row for row in inventory["rows"] if row["env"] == expected]
    if not rows:
        raise SystemExit(f"no rows for tenant={tenant} env={expected}")

    skipped: list[str] = []
    services: list[dict] = []
    seen: dict[str, int] = {}

    for row in rows:
        for deployment in row["deployments"]:
            container = (deployment.get("containers") or [{}])[0]
            base = deployment["name"]
            seen[base] = seen.get(base, 0) + 1
            name = base if seen[base] == 1 else f"{base}-{seen[base]}"

            if deployment.get("sidecars"):
                skipped.append(
                    f"{row['app']}/{name}: {deployment['sidecars']} extra container(s) in the pod"
                )
            if deployment.get("initContainers"):
                skipped.append(f"{row['app']}/{name}: init containers")
            for volume in deployment.get("volumeKinds") or []:
                if volume not in {"hostPath", "emptyDir"}:
                    skipped.append(f"{row['app']}/{name}: volume kind `{volume}`")

            service = {
                "name": name,
                "type": "worker" if deployment.get("role") == "worker" else "application",
                "provider": {
                    "id": "container-registry",
                    "config": {"image": container.get("image") or ""},
                },
                "builder": {"id": "manual"},
            }
            if container.get("ports"):
                service["port"] = container["ports"][0]
            if container.get("command"):
                skipped.append(
                    f"{row['app']}/{name}: command/args are runner config, not manifest fields"
                )
            env_map = env_of(container, skipped, name)
            if env_map:
                service["env"] = env_map
            health = health_of(container)
            if health:
                service["health"] = health

            settings: dict = {}
            limits = container.get("resources") or {}
            requests = limits.get("requests") or {}
            caps = limits.get("limits") or {}
            memory = memory_to_mi(caps.get("memory") or requests.get("memory"))
            cpu = cpu_to_cores(requests.get("cpu") or caps.get("cpu"))
            if memory:
                settings["runtime.memoryMiB"] = int(memory)
            if cpu:
                settings["runtime.cpuCores"] = float(cpu)
            if deployment.get("replicas") is not None:
                settings["runtime.replicas"] = deployment["replicas"]
            if settings:
                service.setdefault("_settings", settings)
            services.append(service)

    config = {
        "managedBy": "file",
        "organization": {},
        "project": {},
        "services": {
            service["name"]: service.pop("_settings")
            for service in services
            if "_settings" in service
        },
    }

    manifest = {
        "apiVersion": APP_VERSION,
        "kind": "Project",
        "project": {"name": f"affluences-{tenant}"},
        "environments": [
            {"name": "staging", "kind": "stable"},
            {"name": "production", "kind": "stable"},
        ],
        "config": config,
        "services": services,
    }

    report = {
        "tenant": tenant,
        "env": expected,
        "apps": len({row["app"] for row in rows}),
        "rows": len(rows),
        "services": len(services),
        "skipped": skipped,
        "notInManifest": {
            "scheduledWorkloads": sum(len(row["scheduled"]) for row in rows),
            "externalSecretObjects": sum(len(row["externalSecrets"]) for row in rows),
            "ingressObjects": sum(len(row["ingress"]) for row in rows),
            "tunnelBindings": sum(len(row["tunnels"]) for row in rows),
            "middlewares": sum(len(row["middleware"]) for row in rows),
            "scrapeTargets": sum(len(row["scrape"]) for row in rows),
            "udpRoutes": sum(len(row["udp"]) for row in rows),
            "configMaps": sum(len(row["configMaps"]) for row in rows),
        },
    }
    return manifest, report


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--inventory", required=True)
    parser.add_argument("--tenant", required=True)
    parser.add_argument("--env", default="production")
    parser.add_argument("--out", required=True)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()

    inventory = json.loads(Path(args.inventory).read_text())
    manifest, report = build(inventory, args.tenant, args.env)

    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    header = (
        "# GENERATED by tools/affluences-parity/build_manifest.py — not applied.\n"
        f"# source: {args.tenant}/{args.env}\n"
    )
    out.write_text(header + yaml.safe_dump(manifest, sort_keys=False))

    print(json.dumps({k: v for k, v in report.items() if k != "skipped"}, indent=2))
    print(f"skipped fields: {len(report['skipped'])}")
    for line in report["skipped"][:10]:
        print(f"  - {line}")

    if args.check:
        # The schema check reads JSON, not YAML: `yaml` is not a dependency of the
        # deployer and the manifest is already a plain object here.
        check_file = out.with_suffix(".check.json")
        check_file.write_text(json.dumps(manifest))
        script = (
            "import { deployerManifestSchema } from "
            "'./packages/contracts/project/modules/manifest/schemas.ts';"
            "import { readFileSync } from 'node:fs';"
            f"const parsed = deployerManifestSchema.safeParse("
            f"JSON.parse(readFileSync({str(check_file)!r}, 'utf8')));"
            "console.log(JSON.stringify({ ok: parsed.success,"
            " issues: parsed.success ? [] : parsed.error.issues }, null, 2));"
            "process.exit(parsed.success ? 0 : 1);"
        )
        result = subprocess.run(
            ["bun", "-e", script],
            capture_output=True,
            text=True,
            cwd=Path(__file__).resolve().parents[2],
        )
        check_file.unlink(missing_ok=True)
        print(result.stdout.strip())
        if result.returncode != 0:
            print(result.stderr.strip())
            raise SystemExit(1)


if __name__ == "__main__":
    main()
