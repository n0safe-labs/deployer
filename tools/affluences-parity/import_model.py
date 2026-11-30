#!/usr/bin/env python3
"""Turn the Affluences inventory into a deployer-shaped PROJECT → GROUPS → SERVICES plan.

This is the "put it in as services and groups" attempt: not Kubernetes manifests, but the rows a
real business would create in this application. Groups mirror the cluster namespaces (the bounded
contexts Affluences already uses); services are the long-running workloads; environments are the
two stages; settings/health/ports/domains/chains come from the rendered overlays.

What cannot be represented is listed under `unmappable` instead of being dropped: those are the
gaps a real business would hit. Nothing is written anywhere; the plan is the evidence.

    python3 tools/affluences-parity/analyze.py --source … --json /tmp/inv.json
    python3 tools/affluences-parity/import_model.py \
        --inventory /tmp/inv.json --out docs/architecture/28a-affluences-import-plan.json
"""

from __future__ import annotations

import argparse
import json
import re
from collections import Counter, defaultdict
from pathlib import Path

TENANTS = {
    'affluences': {'production': 'production', 'staging': 'staging'},
    'lineberty': {'production': 'production-lineberty', 'staging': 'staging-lineberty'},
}

CPU_SUFFIX = re.compile(r'^(\d+(?:\.\d+)?)(m)?$')
MEM_SUFFIX = re.compile(r'^(\d+(?:\.\d+)?)([KMG]i?)?$')


def cpu_cores(value: str | None) -> float | None:
    if not value:
        return None
    match = CPU_SUFFIX.fullmatch(value.strip())
    if not match:
        return None
    number = float(match.group(1))
    return number / 1000 if match.group(2) == 'm' else number


def memory_mib(value: str | None) -> int | None:
    if not value:
        return None
    match = MEM_SUFFIX.fullmatch(value.strip())
    if not match:
        return None
    number = float(match.group(1))
    unit = (match.group(2) or '').rstrip('i').upper()
    factor = {'': 1 / (1024 * 1024), 'K': 1 / 1024, 'M': 1, 'G': 1024}[unit]
    return round(number * factor)


def group_name(namespace: str | None, app: str) -> str:
    raw = namespace if namespace else app
    return re.sub(r'[^a-z0-9-]+', '-', raw.lower()).strip('-') or 'internal'


def service_name(deployment: str, app: str, seen: Counter[str]) -> str:
    base = re.sub(r'[^a-z0-9-]+', '-', deployment.lower()).strip('-')
    if seen[base] == 0:
        seen[base] += 1
        return base
    seen[base] += 1
    return f'{base}-{app}'


def health_of(container: dict) -> dict | None:
    probe = None
    for name in ('readinessProbe', 'livenessProbe', 'startupProbe'):
        if container.get(name):
            probe = container[name]
            break
    if not probe:
        return None
    health: dict = {}
    http = probe.get('httpGet') or {}
    if http.get('path'):
        health['path'] = http['path']
    if probe.get('periodSeconds'):
        health['intervalSeconds'] = probe['periodSeconds']
    if probe.get('timeoutSeconds'):
        health['timeoutSeconds'] = probe['timeoutSeconds']
    if probe.get('failureThreshold'):
        health['retries'] = probe['failureThreshold']
    return health or None


def build_tenant(inventory: dict, tenant: str, envs: dict[str, str]) -> dict:
    production_rows = [
        row for row in inventory['rows'] if row['env'] == envs['production']
    ]
    staging_rows = {
        (row['app'], deployment['name']): deployment
        for row in inventory['rows']
        if row['env'] == envs['staging']
        for deployment in row['deployments']
    }

    groups: dict[str, dict] = {}
    definitions: dict[str, dict] = {}
    chains: dict[str, dict] = {}
    domains: list[dict] = []
    tunnels: list[dict] = []
    unmappable = {
        'scheduledWorkloads': [],
        'unassignedHosts': [],
        'multiContainerPods': [],
        'secretReferences': 0,
        'scrapeTargets': 0,
    }
    seen_names: Counter[str] = Counter()
    image_diffs = 0
    paired = 0

    for row in production_rows:
        app = row['app']
        deployments = [d for d in row['deployments'] if d.get('sidecars', 0) == 0 or d['name'] != 'sites-service-redis']
        for deployment in deployments:
            container = (deployment.get('containers') or [{}])[0]
            group = group_name(deployment.get('namespace'), app)
            bucket = groups.setdefault(group, {'name': group, 'services': []})
            staging = staging_rows.get((app, deployment['name']))
            if staging is not None:
                paired += 1
                if staging['containers'][0].get('image') != container.get('image'):
                    image_diffs += 1

            settings: dict = {}
            limits = container.get('resources') or {}
            requests = limits.get('requests') or {}
            caps = limits.get('limits') or {}
            cpu = cpu_cores(requests.get('cpu') or caps.get('cpu'))
            memory = memory_mib(caps.get('memory') or requests.get('memory'))
            if cpu:
                settings['runtime.cpuCores'] = cpu
            if memory:
                settings['runtime.memoryMiB'] = memory
            if deployment.get('replicas') is not None:
                settings['runtime.replicas'] = deployment['replicas']
            health = health_of(container)
            if health:
                for key, value in health.items():
                    settings[f'runtime.health.{key}'] = value
            if container.get('ports'):
                settings['runtime.port'] = container['ports'][0]

            env_keys = [entry.get('name') for entry in container.get('env') or [] if entry.get('name')]
            secret_keys = [
                entry.get('name')
                for entry in container.get('env') or []
                if entry.get('secretName')
            ]
            unmappable['secretReferences'] += len(secret_keys)

            service = {
                'name': service_name(deployment['name'], app, seen_names),
                'source': 'container-registry',
                'type': 'worker' if deployment.get('role') == 'worker' else 'application',
                'image': 'example.invalid/affluences/{0}:0.0.0'.format(app),
                'port': (container.get('ports') or [None])[0],
                'replicas': deployment.get('replicas'),
                'settings': settings,
                'envKeys': env_keys,
                'secretKeys': secret_keys,
                'domains': [],
                'chains': [],
            }
            bucket['services'].append(service)

            # Middleware definitions and one chain per app that references them.
            # Every Middleware of the app is imported as a definition; the Ingress annotation
            # refers to it namespace-prefixed (`ingest-collector-api-…@kubernetescrd`), so the
            # reference is resolved to the object's own metadata name.
            mw_by_name = {m['name']: m for m in row['middleware']}
            for definition in row['middleware']:
                definitions[definition['name']] = {
                    'name': definition['name'],
                    'kind': definition['traefikKey'],
                    'config': definition.get('config') or {},
                    'scope': 'global',
                }

            def resolve_middleware(reference: str) -> str | None:
                if reference in mw_by_name:
                    return reference
                for name in mw_by_name:
                    if reference.endswith('-' + name) or reference.endswith(name):
                        return name
                return None

            mw_names: set[str] = set()
            for ingress in row['ingress']:
                for reference in ingress.get('middlewares', []):
                    resolved = resolve_middleware(reference)
                    if resolved is None:
                        unmappable.setdefault('unknownMiddlewares', []).append(
                            reference
                        )
                    else:
                        mw_names.add(resolved)
            if mw_names:
                chain_name = re.sub(r'[^a-z0-9-]+', '-', app.lower())
                chains[chain_name] = {
                    'name': chain_name,
                    'definitions': sorted(mw_names),
                }
                service['chains'] = [chain_name]

            # Hosts whose backend is one of this app's Services.
            service_names = {entry['name'] for entry in row['services']}
            for ingress in row['ingress']:
                for backend in ingress.get('backends', []):
                    if backend.get('service') not in service_names:
                        continue
                    for host in ingress.get('hosts', []):
                        service['domains'].append(host)
                        domains.append(
                            {
                                'host': host,
                                'service': service['name'],
                                'group': group,
                                'tls': ingress.get('tls', False),
                            }
                        )
                for ingress_backend in ingress.get('backends', []):
                    if (
                        ingress_backend.get('service')
                        and ingress_backend.get('service') not in service_names
                    ):
                        unmappable['unassignedHosts'].append(
                            {
                                'host': ingress.get('hosts', [None])[0],
                                'backend': ingress_backend.get('service'),
                                'app': app,
                            }
                        )

            tunnels.extend(
                {
                    'app': app,
                    'service': service['name'],
                    'fqdns': tunnel.get('fqdns', []),
                }
                for tunnel in row['tunnels']
                if tunnel.get('fqdns')
            )

        unmappable['scheduledWorkloads'].extend(
            {
                'app': app,
                'name': entry['name'],
                'kind': entry['kind'],
                'schedules': entry['schedules'],
            }
            for entry in row['scheduled']
        )
        if any(d.get('sidecars') for d in row['deployments']):
            unmappable['multiContainerPods'].extend(
                d['name'] for d in row['deployments'] if d.get('sidecars')
            )
        unmappable['scrapeTargets'] += len(row['scrape'])

    return {
        'tenant': tenant,
        'project': {'name': tenant},
        'environments': [
            {'name': 'staging', 'kind': 'stable'},
            {'name': 'production', 'kind': 'stable'},
        ],
        'groups': sorted(groups.values(), key=lambda entry: entry['name']),
        'definitions': sorted(definitions.values(), key=lambda entry: entry['name']),
        'chains': sorted(chains.values(), key=lambda entry: entry['name']),
        'domains': domains,
        'tunnels': tunnels,
        'pairedServices': paired,
        'servicesWithDifferentImagesBetweenStages': image_diffs,
        'unmappable': {
            **unmappable,
            'scheduledCount': len(unmappable['scheduledWorkloads']),
        },
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument('--inventory', required=True)
    parser.add_argument('--out', required=True)
    args = parser.parse_args()

    inventory = json.loads(Path(args.inventory).read_text())
    projects = [build_tenant(inventory, tenant, envs) for tenant, envs in TENANTS.items()]

    plan = {'projects': projects}
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(plan, indent=2))

    for project in projects:
        services = sum(len(group['services']) for group in project['groups'])
        domains = len(project['domains'])
        print(
            f"{project['tenant']}: {len(project['groups'])} groups, {services} services, "
            f"{domains} hosts, {len(project['definitions'])} definitions, "
            f"{len(project['chains'])} chains, "
            f"{project['unmappable']['scheduledCount']} scheduled (unmappable), "
            f"{project['servicesWithDifferentImagesBetweenStages']} image diffs across stages"
        )


if __name__ == '__main__':
    main()
