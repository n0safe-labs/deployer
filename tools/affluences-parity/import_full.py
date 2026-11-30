#!/usr/bin/env python3
"""Full Affluences → deployer plan: every workload, schedule, secret ref, scrape, pod and route.

Unlike `import_model.py` (services + groups only), this produces the object a complete import
would post: per-environment images and settings, sidecars/config files for multi-container pods,
`secret://gcp/...` env refs, scrape settings, external-origin routes, middleware definitions,
chains and multi-step schedules. It writes a plan; it never deploys or pulls anything.

    python3 tools/affluences-parity/analyze.py --source … --json /tmp/full.json
    python3 tools/affluences-parity/import_full.py --inventory /tmp/full.json \
        --out /tmp/full-import-plan.json
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
from collections import Counter
from pathlib import Path

from import_model import (
    TENANTS,
    cpu_cores,
    health_of,
    memory_mib,
    group_name,
    service_name,
)

OVERLAP = {"Replace": "replace", "Allow": "allow", "Forbid": "skip"}
PLACEHOLDER = "example.invalid/affluences"
ROUTE_NAME_RE = re.compile(r"^[a-z0-9][a-z0-9-]*$")
PATH_PREFIX_RE = re.compile(r"^/[A-Za-z0-9/_.-]*$")
STATIC_PREFIX_RE = re.compile(r"^[A-Za-z0-9/_.-]*")


def safe_name(*parts: str, fallback: str = "item") -> str:
    """A deterministic DNS-safe name: lowercase alnum/dash, at most 63 chars."""
    raw = re.sub(r"[^a-z0-9-]+", "-", "-".join(parts).lower()).strip("-")
    if not raw:
        raw = fallback
    if len(raw) <= 63:
        return raw
    digest = hashlib.sha1(raw.encode()).hexdigest()[:8]
    return f"{raw[:54].rstrip('-')}-{digest}"


def unique_name(base: str, used: set[str]) -> str:
    """Return `base` unless taken; otherwise add the first free numeric suffix."""
    if base not in used:
        return base
    for index in range(2, 1000):
        suffix = f"-{index}"
        candidate = safe_name(f"{base[: 63 - len(suffix)]}{suffix}")
        if candidate not in used:
            return candidate
    raise RuntimeError(f"cannot find a free name for {base}")


def path_prefix(value: str | None) -> str | None:
    """Kubernetes path (often a regex template) → the deployer's static path prefix.

    `/sitemap-{name:\\w+}.xml` keeps `/sitemap`; a path with no static prefix (`/{x}`)
    becomes None, which matches the whole host.
    """
    if not value:
        return None
    static = STATIC_PREFIX_RE.match(value).group(0)
    if static != value:
        static = static.rstrip("/-_")
    if len(static) > 255:
        static = static[:255].rstrip("/-_")
    if static in ("", "/") or not PATH_PREFIX_RE.fullmatch(static):
        return None
    return static



def placeholder_image(image: str | None) -> str:
    """Affluences' registry images become placeholders; third-party images stay as written."""
    if not image:
        return f"{PLACEHOLDER}/unknown:0.0.0"
    if image.startswith("registry.gitlab.com/affluences"):
        tail = image.split("registry.gitlab.com/affluences/", 1)[-1]
        name = re.sub(r"[^a-z0-9/_-]+", "-", tail.lower())
        return f"{PLACEHOLDER}/{name}"
    return image


def command_of(step: dict) -> str:
    command = step.get("command") or []
    args = step.get("args") or []
    if isinstance(command, str):
        command = [command]
    return " ".join([*command, *args]).strip()


def secret_key_map(row: dict) -> dict[str, str]:
    """k8s Secret target → GSM key, from the row's ExternalSecret objects."""
    mapping: dict[str, str] = {}
    for external in row.get("externalSecrets") or []:
        target = external.get("target")
        keys = external.get("keys") or []
        if target is None:
            continue
        for key in keys:
            mapping[target] = key
            break
    return mapping


def build_tenant(inventory: dict, tenant: str, envs: dict[str, str]) -> dict:
    production = [r for r in inventory["rows"] if r["env"] == envs["production"]]
    staging: dict[tuple[str, str], dict] = {
        (r["app"], d["name"]): d
        for r in inventory["rows"]
        if r["env"] == envs["staging"]
        for d in r["deployments"]
    }

    groups: dict[str, dict] = {}
    definitions: dict[str, dict] = {}
    chains: dict[str, dict] = {}
    routes: list[dict] = []
    schedules: list[dict] = []
    unmappable: dict[str, list] = {
        "unknownMiddlewares": [],
        "unknownSecretTargets": [],
        "missingConfigMaps": [],
        "schedulesWithoutCommand": [],
    }
    seen: Counter[str] = Counter()
    seen_routes: set[tuple[str, str, str | None, str | None]] = set()
    used_route_names: set[str] = set()

    # Middleware definitions are global; an Ingress can belong to another app than the one that
    # declares the object it references (namespace-prefixed annotations), so resolve globally.
    all_middleware: dict[str, dict] = {}
    for row in production:
        for definition in row.get("middleware") or []:
            all_middleware.setdefault(definition["name"], definition)

    for row in production:
        app = row["app"]
        secrets = secret_key_map(row)
        config_maps = {
            entry["name"]: entry
            for entry in row.get("configMaps") or []
        }
        k8s_services = {entry["name"]: entry for entry in row.get("services") or []}

        # ── middleware definitions + one chain per app ───────────────────────
        for name, definition in all_middleware.items():
            definitions[name] = {
                "name": name,
                "kind": definition["traefikKey"],
                "config": definition.get("config") or {},
                "scope": "global",
            }

        def resolve_middleware(reference: str) -> str | None:
            if reference in all_middleware:
                return reference
            for name in all_middleware:
                if reference.endswith(name):
                    return name
            return None

        referenced: set[str] = set()
        for ingress in row.get("ingress") or []:
            for reference in ingress.get("middlewares") or []:
                resolved = resolve_middleware(reference)
                if resolved is None:
                    unmappable["unknownMiddlewares"].append(reference)
                else:
                    referenced.add(resolved)
        chain_name = re.sub(r"[^a-z0-9-]+", "-", app.lower())
        if referenced:
            chains[chain_name] = {
                "name": chain_name,
                "definitions": sorted(referenced),
            }

        # ── services ─────────────────────────────────────────────────────────
        app_services: list[str] = []
        for deployment in row.get("deployments") or []:
            containers = deployment.get("containers") or []
            if not containers:
                continue
            primary = containers[0]
            sidecars = containers[1:]
            group = group_name(deployment.get("namespace"), app)
            bucket = groups.setdefault(group, {"name": group, "services": []})
            name = service_name(deployment["name"], app, seen)
            app_services.append(name)

            settings: dict = {}
            limits = primary.get("resources") or {}
            requests = limits.get("requests") or {}
            caps = limits.get("limits") or {}
            cpu = cpu_cores(requests.get("cpu") or caps.get("cpu"))
            memory = memory_mib(caps.get("memory") or requests.get("memory"))
            if cpu:
                settings["runtime.cpuCores"] = cpu
            if memory:
                settings["runtime.memoryMiB"] = memory
            if deployment.get("replicas") is not None:
                settings["runtime.replicas"] = deployment["replicas"]
            health = health_of(primary)
            for key, value in (health or {}).items():
                settings[f"runtime.health.{key}"] = value
            if primary.get("ports"):
                settings["runtime.port"] = primary["ports"][0]
            if row.get("scrape"):
                settings["observability.metrics.enabled"] = True
                settings["observability.metrics.path"] = (
                    (row["scrape"][0].get("paths") or ["/metrics"])[0]
                )
                if primary.get("ports"):
                    settings["observability.metrics.port"] = primary["ports"][0]
                settings["observability.metrics.intervalSeconds"] = 30
                settings["observability.metrics.scheme"] = "http"

            env: dict[str, str] = {}
            secret_env: dict[str, str] = {}
            for entry in primary.get("env") or []:
                key = entry.get("name")
                if not key:
                    continue
                if entry.get("secretName"):
                    gsm_key = secrets.get(entry["secretName"])
                    if gsm_key is None:
                        # The Secret is not produced by an ExternalSecret in this app (created
                        # elsewhere). Reference the provider by the secret's own name; the
                        # theoretical run reads it under that id.
                        unmappable.setdefault("assumedSecretIds", []).append(
                            {"app": app, "service": name, "key": key, "secret": entry["secretName"]}
                        )
                        gsm_key = entry["secretName"]
                    secret_env[key] = f"secret://gcp/{gsm_key}"
                elif entry.get("value") is not None:
                    env[key] = str(entry["value"])

            # Sidecars and config files (multi-container pod → compose path).
            sidecar_models = []
            for sidecar in sidecars:
                sidecar_env = {
                    e["name"]: str(e["value"])
                    for e in sidecar.get("env") or []
                    if e.get("name") and e.get("value") is not None
                }
                sidecar_secrets = [
                    e["name"]
                    for e in sidecar.get("env") or []
                    if e.get("name") and e.get("secretName")
                ]
                sidecar_models.append(
                    {
                        "name": sidecar["name"],
                        "image": placeholder_image(sidecar.get("image")),
                        "command": sidecar.get("command") or [],
                        "args": sidecar.get("args") or [],
                        "env": sidecar_env,
                        "envSecretKeys": sidecar_secrets,
                        "cpu": str(
                            cpu_cores(
                                (sidecar.get("resources") or {}).get("requests", {}).get("cpu")
                            )
                            or ""
                        )
                        or None,
                        "memory": (
                            f"{memory_mib((sidecar.get('resources') or {}).get('limits', {}).get('memory'))}m"
                            if memory_mib(
                                (sidecar.get("resources") or {}).get("limits", {}).get("memory")
                            )
                            else None
                        ),
                        "ports": sidecar.get("ports") or [],
                        "readOnlyRoot": False,
                    }
                )

            config_files = []
            if deployment.get("volumes"):
                mounts = primary.get("mounts") or []
                for volume in deployment["volumes"]:
                    if volume.get("sourceKind") != "configMap":
                        continue
                    config_map = config_maps.get(volume.get("sourceName"))
                    mount = next(
                        (m for m in mounts if m.get("name") == volume.get("name")),
                        None,
                    )
                    if config_map is None or mount is None:
                        unmappable["missingConfigMaps"].append(
                            {"app": app, "volume": volume.get("name")}
                        )
                        continue
                    for key, content in (config_map.get("data") or {}).items():
                        config_files.append(
                            {
                                "name": key,
                                "target": f"{mount['mountPath'].rstrip('/')}/{key}",
                                "content": content,
                                "readOnly": True,
                            }
                        )

            service = {
                "name": name,
                "app": app,
                "group": group,
                "type": "worker" if deployment.get("role") == "worker" else "application",
                "builder": "compose" if sidecar_models or config_files else "container-registry-manual",
                **(
                    {
                        "builderConfig": {
                            "strategy": "rolling",
                            "networkMode": "overlay",
                            "gracefulShutdownSeconds": 30,
                            "appName": name,
                            "profiles": [],
                            "environment": {},
                            "declaredServices": [],
                        }
                    }
                    if sidecar_models or config_files
                    else {}
                ),
                "provider": "container-registry",
                "image": placeholder_image(primary.get("image")),
                "port": (primary.get("ports") or [None])[0],
                "replicas": deployment.get("replicas"),
                "settings": settings,
                "env": env,
                "secretEnv": secret_env,
                "sidecars": sidecar_models,
                "configFiles": config_files,
                "domains": [],
                "chains": [chain_name] if referenced else [],
                "environments": {},
            }

            staging_deployment = staging.get((app, deployment["name"]))
            if staging_deployment is not None:
                staging_container = (staging_deployment.get("containers") or [{}])[0]
                staging_image = placeholder_image(staging_container.get("image"))
                staging_settings: dict = {}
                if staging_deployment.get("replicas") is not None:
                    staging_settings["runtime.replicas"] = staging_deployment["replicas"]
                service["environments"]["staging"] = {
                    "image": staging_image,
                    "settings": staging_settings,
                }

            bucket["services"].append(service)

            # ── routes for this app's hosts ──────────────────────────────────
            for ingress in row.get("ingress") or []:
                prefix = path_prefix((ingress.get("paths") or [None])[0])
                for backend in ingress.get("backends") or []:
                    k8s_name = backend.get("service")
                    target = k8s_services.get(k8s_name)
                    if target is None:
                        continue
                    external_name = target.get("externalName")
                    external_url = (
                        f"{'https' if ingress.get('tls') else 'http'}://{external_name}"
                        if external_name
                        else None
                    )
                    for host in ingress.get("hosts") or []:
                        key = (name, host, prefix, external_url)
                        if key in seen_routes:
                            continue
                        seen_routes.add(key)
                        route_name = unique_name(
                            safe_name(
                                app,
                                host,
                                str(k8s_name),
                                prefix or "root",
                                fallback="route",
                            ),
                            used_route_names,
                        )
                        used_route_names.add(route_name)
                        routes.append(
                            {
                                "name": route_name,
                                "service": name,
                                "matcher": {
                                    "hosts": [host],
                                    "pathPrefix": prefix,
                                    "methods": [],
                                    "headers": {},
                                },
                                "protocol": "http",
                                "externalUrl": external_url,
                                "tls": "edge" if ingress.get("tls") else "none",
                                "chains": [chain_name] if referenced else [],
                                "visibility": "public",
                                "split": None,
                            }
                        )
                        service["domains"].append(host)

        # ── schedule host ───────────────────────────────────────────────────
        # A schedule is owned by a service. Apps whose only workloads are schedules have no
        # deployment to own them, so give them a worker service named `<app>-scheduler`.
        scheduled = row.get("scheduled") or []
        schedule_host = app_services[0] if app_services else None
        if scheduled and schedule_host is None:
            group = group_name(None, app)
            bucket = groups.setdefault(group, {"name": group, "services": []})
            scheduler_name = safe_name(app, "scheduler", fallback="scheduler")
            if seen[scheduler_name]:
                scheduler_name = unique_name(
                    safe_name(
                        scheduler_name,
                        str(seen[scheduler_name] + 1),
                        fallback="scheduler",
                    ),
                    {
                        service["name"]
                        for group_entry in groups.values()
                        for service in group_entry["services"]
                    },
                )
            seen[scheduler_name] += 1
            job_image = next(
                (
                    step.get("image")
                    for entry in scheduled
                    for step in entry.get("steps") or []
                    if step.get("image")
                ),
                None,
            )
            bucket["services"].append(
                {
                    "name": scheduler_name,
                    "app": app,
                    "group": group,
                    "type": "worker",
                    "builder": "container-registry-manual",
                    "provider": "container-registry",
                    "image": placeholder_image(job_image),
                    "port": None,
                    "replicas": None,
                    "settings": {},
                    "env": {},
                    "secretEnv": {},
                    "sidecars": [],
                    "configFiles": [],
                    "domains": [],
                    "chains": [],
                    "environments": {},
                }
            )
            schedule_host = scheduler_name

        # ── schedules ────────────────────────────────────────────────────────
        for entry in scheduled:
            steps = []
            for index, step in enumerate(entry.get("steps") or []):
                command = command_of(step)
                steps.append(
                    {
                        "name": step.get("name") or f"step-{index + 1}",
                        "image": placeholder_image(step.get("image")),
                        # No command means "run the image entrypoint", as the CronJob does.
                        "command": command or None,
                    }
                )
            if not steps:
                continue
            expression = (entry.get("schedules") or ["* * * * *"])[0]
            schedules.append(
                {
                    "app": app,
                    "service": schedule_host,
                    "name": entry["name"],
                    "kind": "cron",
                    "expression": expression,
                    "timezone": "UTC",
                    "overlap": OVERLAP.get(entry.get("concurrencyPolicy") or "", "skip"),
                    "steps": steps,
                    "enabled": True,
                }
            )

    return {
        "tenant": tenant,
        "project": {"name": tenant},
        "environments": [
            {"name": "staging", "kind": "stable"},
            {"name": "production", "kind": "stable"},
        ],
        "groups": sorted(groups.values(), key=lambda entry: entry["name"]),
        "definitions": sorted(definitions.values(), key=lambda entry: entry["name"]),
        "chains": sorted(chains.values(), key=lambda entry: entry["name"]),
        "routes": routes,
        "schedules": schedules,
        "unmappable": {key: value for key, value in unmappable.items() if value},
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--inventory", required=True)
    parser.add_argument("--out", required=True)
    args = parser.parse_args()

    inventory = json.loads(Path(args.inventory).read_text())
    projects = [
        build_tenant(inventory, tenant, envs) for tenant, envs in TENANTS.items()
    ]
    plan = {"projects": projects}
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(plan, indent=2))

    for project in projects:
        services = sum(len(g["services"]) for g in project["groups"])
        sidecars = sum(len(s["sidecars"]) for g in project["groups"] for s in g["services"])
        files = sum(len(s["configFiles"]) for g in project["groups"] for s in g["services"])
        print(
            f"{project['tenant']}: {len(project['groups'])} groups, {services} services, "
            f"{sidecars} sidecars, {files} config files, {len(project['routes'])} routes, "
            f"{len(project['schedules'])} schedules, "
            f"unmappable={sum(len(v) for v in project['unmappable'].values())}"
        )


if __name__ == "__main__":
    main()
