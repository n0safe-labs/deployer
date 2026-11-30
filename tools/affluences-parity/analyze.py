#!/usr/bin/env python3
"""Inventory an Affluences-style Kustomize/ArgoCD repo and map it onto the deployer model.

The question this answers is not "can we render these manifests" — kustomize does
that — but "which of the things these manifests DO can the deployer express, and
which cannot be expressed at all". It renders every overlay with kustomize, classifies
the objects, and writes a machine-readable inventory plus a markdown summary.

    python3 tools/affluences-parity/analyze.py \
        --source ~/Bureau/projects/affluences/deployments \
        --out docs/architecture

`--kustomize` defaults to `kustomize` on PATH. Overlays that need `helm` and cannot
render fall back to their base, and are reported as `renderFallback` instead of being
silently dropped. The summary markdown is always written; the full per-object JSON is
written only when `--json` names a path.
"""

from __future__ import annotations

import argparse
import json
import shutil
import subprocess
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import yaml

ENVS = ("production", "staging", "production-lineberty", "staging-lineberty")

# The deployer's middleware kinds (packages/capabilities/src/middleware.ts).
DEPLOYER_MIDDLEWARE = {
    "headers",
    "rateLimit",
    "inFlightReq",
    "retry",
    "stripPrefix",
    "redirectScheme",
    "compress",
    "ipAllowList",
    "basicAuth",
    "digestAuth",
    "cors",
    "grpcWeb",
    "forwardAuth",
}

# Traefik middleware keys an Affluences Middleware CRD can carry → deployer kind.
MIDDLEWARE_MAP = {
    "headers": "headers",
    "rateLimit": "rateLimit",
    "inFlightReq": "inFlightReq",
    "retry": "retry",
    "stripPrefix": "stripPrefix",
    "redirectScheme": "redirectScheme",
    "compress": "compress",
    "ipAllowList": "ipAllowList",
    "basicAuth": "basicAuth",
    "digestAuth": "digestAuth",
    "cors": "cors",
    "grpcWeb": "grpcWeb",
    "forwardAuth": "forwardAuth",
    "redirectRegex": "redirectRegex",
    "replacePathRegex": "replacePathRegex",
    "addPrefix": "addPrefix",
    "buffering": "buffering",
    "circuitBreaker": None,
    "errors": None,
}


def render(kustomize: str, path: Path) -> tuple[list[dict], str]:
    try:
        proc = subprocess.run(
            [kustomize, "build", "--enable-helm", str(path)],
            capture_output=True,
            text=True,
            timeout=180,
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        return [], f"error: {exc}"
    if proc.returncode != 0:
        return [], proc.stderr.strip().splitlines()[-1] if proc.stderr else "error"
    docs = []
    try:
        for doc in yaml.safe_load_all(proc.stdout):
            if isinstance(doc, dict) and doc.get("kind"):
                docs.append(doc)
    except yaml.YAMLError as exc:
        return [], f"yaml: {exc}"
    return docs, ""


def image_name(image: str) -> str:
    return image.rsplit("/", 1)[-1] if image else ""


def classify(app: str, env: str, docs: list[dict], render_error: str) -> dict:
    row = {
        "app": app,
        "env": env,
        "renderError": render_error or None,
        "deployments": [],
        "scheduled": [],
        "externalSecrets": [],
        "ingress": [],
        "tunnels": [],
        "middleware": [],
        "scrape": [],
        "configMaps": [],
        "udp": [],
        "services": [],
        "unmapped": [],
    }

    for doc in docs:
        kind = doc.get("kind")
        meta = doc.get("metadata") or {}
        name = meta.get("name") or "?"

        if kind == "Deployment":
            spec = doc.get("spec") or {}
            pod = (spec.get("template") or {}).get("spec") or {}
            containers = pod.get("containers") or []
            row["deployments"].append(
                {
                    "name": name,
                    "namespace": meta.get("namespace"),
                    "replicas": spec.get("replicas"),
                    "strategy": (spec.get("strategy") or {}).get("type"),
                    "containers": [
                        {
                            "name": c.get("name"),
                            "image": c.get("image"),
                            "imageName": image_name(c.get("image", "")),
                            "command": c.get("command"),
                            "args": c.get("args"),
                            "env": [
                                {
                                    "name": e.get("name"),
                                    "value": e.get("value"),
                                    "secretName": (
                                        (e.get("valueFrom") or {}).get("secretKeyRef") or {}
                                    ).get("name"),
                                    "secretKey": (
                                        (e.get("valueFrom") or {}).get("secretKeyRef") or {}
                                    ).get("key"),
                                    "other": bool(
                                        e.get("valueFrom")
                                        and not (e.get("valueFrom") or {}).get(
                                            "secretKeyRef"
                                        )
                                    ),
                                }
                                for e in c.get("env") or []
                            ],
                            "envFrom": [
                                {
                                    "prefix": f.get("prefix"),
                                    "secretRef": (f.get("secretRef") or {}).get("name"),
                                    "configMapRef": (f.get("configMapRef") or {}).get(
                                        "name"
                                    ),
                                }
                                for f in c.get("envFrom") or []
                            ],
                            "resources": c.get("resources") or {},
                            "probes": [
                                p
                                for p in (
                                    "startupProbe",
                                    "readinessProbe",
                                    "livenessProbe",
                                )
                                if c.get(p)
                            ],
                            "ports": [
                                p.get("containerPort")
                                for p in c.get("ports") or []
                                if p.get("containerPort")
                            ],
                            "volumeMounts": [
                                m.get("mountPath") for m in c.get("volumeMounts") or []
                            ],
                            "mounts": [
                                {
                                    "name": m.get("name"),
                                    "mountPath": m.get("mountPath"),
                                    "readOnly": m.get("readOnly", False),
                                }
                                for m in c.get("volumeMounts") or []
                            ],
                        }
                        for c in containers
                    ],
                    "sidecars": len(containers) - 1,
                    "initContainers": len(pod.get("initContainers") or []),
                    "volumeKinds": sorted(
                        {
                            next(iter(v.keys()))
                            for v in pod.get("volumes") or []
                            if v
                        }
                        - {"name"}
                    ),
                    "volumes": [
                        {
                            "name": v.get("name"),
                            "sourceKind": next(
                                (
                                    key
                                    for key in v
                                    if key not in {"name"}
                                ),
                                None,
                            ),
                            "sourceName": (
                                (v.get("configMap") or {}).get("name")
                                or (v.get("secret") or {}).get("secretName")
                                or (v.get("persistentVolumeClaim") or {}).get(
                                    "claimName"
                                )
                                or v.get("hostPath", {}).get("path")
                            ),
                        }
                        for v in pod.get("volumes") or []
                        if v
                    ],
                    "role": (meta.get("labels") or {}).get("affluences.com/role"),
                    "group": (meta.get("labels") or {}).get(
                        "affluences.com/group"
                    ),
                }
            )
            if len(containers) > 1:
                row["unmapped"].append(
                    f"Deployment/{name}: {len(containers)} containers in one pod "
                    "(deployer: one image per process; compose type can hold many)"
                )
            if pod.get("initContainers"):
                row["unmapped"].append(
                    f"Deployment/{name}: initContainers (no deployer equivalent)"
                )

        elif kind in {"CronWorkflow", "CronJob"}:
            spec = doc.get("spec") or {}
            if kind == "CronWorkflow":
                schedules = spec.get("schedules") or []
                templates = (spec.get("workflowSpec") or {}).get("templates") or []
            else:
                schedules = [spec.get("schedule")] if spec.get("schedule") else []
                templates = [{"container": spec.get("jobTemplate", {}).get("spec", {}).get("template", {}).get("spec", {}).get("containers", [{}])[0]}]
            steps = []
            for template in templates:
                container = template.get("container") or template.get("script") or {}
                if not container:
                    continue
                command = container.get("command")
                args = container.get("args") or []
                steps.append(
                    {
                        "name": template.get("name") or name,
                        "image": container.get("image"),
                        "command": command,
                        "args": args,
                        "env": [
                            entry.get("name")
                            for entry in container.get("env") or []
                            if entry.get("name")
                        ],
                    }
                )
            row["scheduled"].append(
                {
                    "kind": kind,
                    "name": name,
                    "schedules": schedules,
                    "concurrencyPolicy": spec.get("concurrencyPolicy"),
                    "steps": steps,
                    "images": [
                        image_name((t.get("container") or {}).get("image", ""))
                        for t in templates
                        if (t.get("container") or {}).get("image")
                    ],
                }
            )

        elif kind == "ExternalSecret":
            spec = doc.get("spec") or {}
            keys = []
            for item in spec.get("dataFrom") or []:
                key = (item.get("extract") or {}).get("key")
                if key:
                    keys.append(key)
            for item in spec.get("data") or []:
                key = ((item.get("remoteRef") or {}).get("key"))
                if key:
                    keys.append(key)
            row["externalSecrets"].append(
                {
                    "name": name,
                    "target": (spec.get("target") or {}).get("name"),
                    "store": (spec.get("secretStoreRef") or {}).get("name"),
                    "keys": keys,
                }
            )

        elif kind == "Ingress":
            spec = doc.get("spec") or {}
            row["ingress"].append(
                {
                    "name": name,
                    "class": spec.get("ingressClassName"),
                    "hosts": [
                        r.get("host") for r in spec.get("rules") or [] if r.get("host")
                    ],
                    "paths": [
                        p.get("path")
                        for r in spec.get("rules") or []
                        for p in ((r.get("http") or {}).get("paths") or [])
                    ],
                    "tls": bool(spec.get("tls")),
                    "backends": [
                        {
                            "service": (
                                (p.get("backend") or {}).get("service") or {}
                            ).get("name"),
                            "port": (
                                ((p.get("backend") or {}).get("service") or {}).get(
                                    "port"
                                )
                                or {}
                            ).get("number"),
                        }
                        for r in spec.get("rules") or []
                        for p in ((r.get("http") or {}).get("paths") or [])
                    ],
                    "middlewares": [
                        entry.split("@")[0]
                        for entry in (
                            (meta.get("annotations") or {}).get(
                                "traefik.ingress.kubernetes.io/router.middlewares",
                                "",
                            )
                        ).split(",")
                        if entry.strip() != ""
                    ],
                    "annotations": meta.get("annotations") or {},
                }
            )

        elif kind == "TunnelBinding":
            subjects = doc.get("subjects") or []
            row["tunnels"].append(
                {
                    "name": name,
                    "fqdns": [
                        (s.get("spec") or {}).get("fqdn")
                        for s in subjects
                        if (s.get("spec") or {}).get("fqdn")
                    ],
                    "tunnel": (doc.get("tunnelRef") or {}).get("name"),
                }
            )

        elif kind == "Middleware":
            spec = doc.get("spec") or {}
            for key in spec:
                kind_id = MIDDLEWARE_MAP.get(key)
                row["middleware"].append(
                    {
                        "name": name,
                        "traefikKey": key,
                        "deployerKind": kind_id,
                        "config": spec[key],
                    }
                )
                if kind_id is None:
                    row["unmapped"].append(
                        f"Middleware/{name}: `{key}` has no deployer kind"
                    )

        elif kind in {"ServiceMonitor", "PodMonitor", "PodMonitoring"}:
            spec = doc.get("spec") or {}
            endpoints = spec.get("endpoints") or (spec.get("podMetricsEndpoints") or [])
            row["scrape"].append(
                {
                    "kind": kind,
                    "name": name,
                    "paths": [e.get("path") for e in endpoints if e.get("path")],
                    "ports": [e.get("port") for e in endpoints if e.get("port")],
                }
            )

        elif kind == "ConfigMap":
            data = doc.get("data") or {}
            row["configMaps"].append(
                {
                    "name": name,
                    "keys": list(data.keys()),
                    "data": {
                        key: value
                        for key, value in data.items()
                        if isinstance(value, str)
                    },
                }
            )

        elif kind == "IngressRouteUDP":
            row["udp"].append({"name": name})

        elif kind == "Service":
            spec = doc.get("spec") or {}
            row["services"].append(
                {
                    "name": name,
                    "type": spec.get("type"),
                    "externalName": spec.get("externalName"),
                    "ports": [p.get("port") for p in spec.get("ports") or []],
                }
            )

        elif kind == "Namespace":
            continue
        else:
            row["unmapped"].append(f"{kind}/{name}")

    return row


def summarise(rows: list[dict]) -> dict:
    def flat(key: str) -> list[dict]:
        return [item for row in rows for item in row[key]]

    deployments = flat("deployments")
    containers = [c for d in deployments for c in d["containers"]]
    images = {c["imageName"] for c in containers if c.get("imageName")}
    middleware = flat("middleware")
    unsupported = [m for m in middleware if m["deployerKind"] is None]
    return {
        "rows": len(rows),
        "apps": len({row["app"] for row in rows}),
        "envs": sorted({row["env"] for row in rows}),
        "renderErrors": sum(1 for row in rows if row["renderError"]),
        "deployments": len(deployments),
        "containers": len(containers),
        "images": len(images),
        "multiContainerPods": sum(1 for d in deployments if d["sidecars"] > 0),
        "initContainerPods": sum(1 for d in deployments if d["initContainers"] > 0),
        "scheduled": len(flat("scheduled")),
        "scheduledKinds": sorted({s["kind"] for s in flat("scheduled")}),
        "externalSecrets": len(flat("externalSecrets")),
        "secretKeys": len({k for s in flat("externalSecrets") for k in s["keys"]}),
        "ingresses": len(flat("ingress")),
        "hosts": len({h for i in flat("ingress") for h in i["hosts"]}),
        "tunnels": len(flat("tunnels")),
        "tunnelFqdns": len({f for t in flat("tunnels") for f in t["fqdns"]}),
        "middleware": len(middleware),
        "middlewareKinds": sorted({m["traefikKey"] for m in middleware}),
        "middlewareUnsupported": sorted({m["traefikKey"] for m in unsupported}),
        "scrapeTargets": len(flat("scrape")),
        "configMaps": len(flat("configMaps")),
        "udpRoutes": len(flat("udp")),
        "unmapped": sorted({u.split(":")[0] for row in rows for u in row["unmapped"]}),
    }


def markdown(summary: dict) -> str:
    envs = ", ".join(summary["envs"])
    unsupported = ", ".join(f"`{k}`" for k in summary["middlewareUnsupported"]) or "none"
    return f"""# Affluences deployment inventory (generated)

Rendered by `tools/affluences-parity/analyze.py` from the real repository. Do not edit.

| | count |
|---|---|
| apps (manifest trees) | {summary['apps']} |
| app × environment overlays rendered | {summary['rows']} |
| overlays needing a base fallback | {summary['renderErrors']} |
| Deployments | {summary['deployments']} |
| containers | {summary['containers']} |
| distinct images | {summary['images']} |
| pods with more than one container | {summary['multiContainerPods']} |
| pods with init containers | {summary['initContainerPods']} |
| scheduled workloads | {summary['scheduled']} ({', '.join(summary['scheduledKinds'])}) |
| ExternalSecrets | {summary['externalSecrets']} |
| distinct secret keys | {summary['secretKeys']} |
| Ingresses | {summary['ingresses']} |
| distinct hosts | {summary['hosts']} |
| TunnelBindings | {summary['tunnels']} |
| distinct tunnel FQDNs | {summary['tunnelFqdns']} |
| Middlewares | {summary['middleware']} |
| Middleware kinds | {', '.join(f'`{k}`' for k in summary['middlewareKinds'])} |
| Middleware kinds the deployer cannot compile | {unsupported} |
| scrape targets (Service/PodMonitor) | {summary['scrapeTargets']} |
| ConfigMaps | {summary['configMaps']} |
| UDP routes | {summary['udpRoutes']} |

Environments found: {envs}.

Object kinds with no mapping at all: {', '.join(summary['unmapped'])}.
"""


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--kustomize", default="kustomize")
    # The full per-object inventory is ~1.6 MB of generated JSON; keep it out of the
    # repo unless a caller asks for it (build_manifest.py does).
    parser.add_argument("--json", default=None)
    parser.add_argument("--jobs", type=int, default=8)
    args = parser.parse_args()

    kustomize = shutil.which(args.kustomize) or args.kustomize
    source = Path(args.source).expanduser().resolve()
    manifests = source / "manifests"

    targets: list[tuple[str, str, Path]] = []
    # `_template` is scaffolding, not a deployed app: counting it would add a fake
    # workload and a fake image to every total.
    for app in sorted(
        p for p in manifests.iterdir() if p.is_dir() and not p.name.startswith("_")
    ):
        for env in ENVS:
            if (app / env).is_dir():
                targets.append((app.name, env, app / env))

    def run(target: tuple[str, str, Path]) -> dict:
        app, env, path = target
        docs, error = render(kustomize, path)
        fallback = ""
        if error and (path.parent / "base").is_dir():
            docs, base_error = render(kustomize, path.parent / "base")
            fallback = f"overlay: {error}" + (f"; base: {base_error}" if base_error else "")
            error = fallback if base_error else ""
        return classify(app, env, docs, error)

    with ThreadPoolExecutor(max_workers=args.jobs) as pool:
        rows = list(pool.map(run, targets))

    summary = summarise(rows)
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    (out / "25a-affluences-inventory.md").write_text(markdown(summary))
    if args.json:
        Path(args.json).write_text(
            json.dumps({"summary": summary, "rows": rows}, indent=2)
        )
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
