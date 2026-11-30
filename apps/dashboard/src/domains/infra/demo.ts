import type {
    InfraEvent,
    InfraSnapshot,
    SnapshotDomain,
    SnapshotEnvironment,
    SnapshotPreview,
    SnapshotProject,
    SnapshotService,
} from './types'

/**
 * A sample company, for specs and for the Infrastructure screen when a node has little real data
 * yet: three projects, production and staging each, previews as a mode of services, a shared mail catcher, a
 * payments API called across projects, and a few deliberate mistakes (a preview wired to a
 * production database, a staging worker reading a production queue) so the findings have
 * something real to say.
 *
 * Everything is derived from fixed values: the same call always returns the same company.
 */

const HOUR = 3_600_000

function env(id: string, name: string, kind: SnapshotEnvironment['kind'], extra: Partial<SnapshotEnvironment> = {}): SnapshotEnvironment {
    return { id, name, kind, ...extra }
}

function service(
    id: string,
    name: string,
    kind: SnapshotService['kind'],
    environmentIds: string[],
    extra: Partial<SnapshotService> = {}
): SnapshotService {
    return {
        id,
        name,
        kind,
        port: kind === 'worker' || kind === 'job' ? null : kind === 'database' ? 5432 : 3000,
        active: true,
        replicas: kind === 'database' ? 1 : 2,
        healthyReplicas: kind === 'database' ? 1 : 2,
        environmentIds,
        scope: 'project',
        gitProviderId: kind === 'database' ? null : 'github',
        registryId: null,
        ...extra,
    }
}

function preview(
    id: string,
    serviceId: string,
    label: string,
    branch: string,
    baselineEnvironmentId: string,
    expiresAt: string,
    status: SnapshotPreview['status'],
    wiring: SnapshotPreview['wiring']
): SnapshotPreview {
    return { id, serviceId, label, branch, baselineEnvironmentId, url: `https://${label}.shop.acme.dev`, expiresAt, status, wiring }
}

function domain(id: string, name: string, environmentId: string, targets: string[], extra: Partial<SnapshotDomain> = {}): SnapshotDomain {
    return { id, domain: name, environmentId, verified: true, targetServiceIds: targets, dnsProviderId: 'cloudflare', viaLoadBalancer: false, ...extra }
}

export function demoSnapshot(now: number = Date.UTC(2026, 10, 25, 12, 0, 0)): InfraSnapshot {
    const iso = (offsetHours: number) => new Date(now + offsetHours * HOUR).toISOString()

    const storefront: SnapshotProject = {
        id: 'storefront',
        name: 'Storefront',
        baseDomain: 'shop.acme.com',
        environments: [
            env('sf-prod', 'production', 'production'),
            env('sf-stg', 'staging', 'staging'),
        ],
        domains: [
            domain('d-shop', 'shop.acme.com', 'sf-prod', ['sf-web'], { viaLoadBalancer: true }),
            domain('d-api', 'api.shop.acme.com', 'sf-prod', ['sf-api'], { targetComponentIds: { 'sf-api': ['api'] } }),
            domain('d-stg', 'staging.shop.acme.com', 'sf-stg', ['sf-web']),
            domain('d-new', 'new.staging.shop.acme.com', 'sf-stg', ['sf-web'], { verified: false }),
            domain('d-old', 'old.shop.acme.com', 'sf-prod', []),
        ],
        services: [
            service('sf-web', 'web', 'app', ['sf-prod', 'sf-stg'], { replicas: 3, healthyReplicas: 3 }),
            service('sf-api', 'api', 'app', ['sf-prod', 'sf-stg'], {
                port: 4000,
                components: [
                    { id: 'api', name: 'api', primitive: 'API', kind: 'app', replicas: 2, ports: ['http 4000 (this project)'], source: 'acme/storefront-api @ main on GitHub' },
                    { id: 'console', name: 'console', primitive: 'Tool', kind: 'tool', replicas: 1, ports: ['ui 8080 (this service)'], source: 'adminer:latest from Docker Hub' },
                    { id: 'migrate', name: 'migrate', primitive: 'One-off job', kind: 'job', replicas: 0, ports: [], source: 'acme/storefront-api @ main on GitHub' },
                ],
                componentLinks: [{ fromComponentId: 'console', toComponentId: 'api', alias: 'api' }],
            }),
            service('sf-worker', 'worker', 'worker', ['sf-prod', 'sf-stg'], { replicas: 2, healthyReplicas: 1 }),
            service('sf-db', 'db', 'database', ['sf-prod', 'sf-stg'], { registryId: null }),
            service('sf-cache', 'cache', 'database', ['sf-prod', 'sf-stg'], { port: 6379 }),
            service('sf-search', 'search', 'database', ['sf-prod'], { port: 9200, active: false, replicas: 0, healthyReplicas: 0 }),
            service('sf-reports', 'reports', 'job', []),
        ],
        previews: [
            // The api preview of #412 was pointed at the production database by hand: the mistake.
            preview('pv-412-api', 'sf-api', 'pr-412', 'feature/checkout', 'sf-stg', iso(20), 'running', [
                { dependencyId: 'sf-db', alias: 'db', target: { kind: 'instance', environmentId: 'sf-prod', access: 'read-write' }, pinned: true },
                { dependencyId: 'sf-cache', alias: 'cache', target: { kind: 'instance', environmentId: 'sf-stg', access: 'namespaced' }, pinned: false },
            ]),
            // The web preview of the same change uses that api preview.
            preview('pv-412-web', 'sf-web', 'pr-412', 'feature/checkout', 'sf-stg', iso(20), 'running', [
                { dependencyId: 'sf-api', alias: 'api', target: { kind: 'preview', previewId: 'pv-412-api' }, pinned: false },
            ]),
            // #418 is past its time. It uses a schema of staging's database, its own empty cache and a stub search.
            preview('pv-418-api', 'sf-api', 'pr-418', 'fix/cart', 'sf-stg', iso(-3), 'running', [
                { dependencyId: 'sf-db', alias: 'db', target: { kind: 'instance', environmentId: 'sf-stg', access: 'namespaced' }, pinned: false },
                { dependencyId: 'sf-cache', alias: 'cache', target: { kind: 'own', summary: 'Empty copy' }, pinned: false },
                { dependencyId: 'sf-search', alias: 'search', target: { kind: 'stub', name: 'Search stub' }, pinned: false },
            ]),
        ],
        bindings: [
            { id: 'b1', consumerId: 'sf-web', providerId: 'sf-api', alias: 'api', consumerEnvironmentId: null, providerEnvironmentId: null },
            { id: 'b2', consumerId: 'sf-api', providerId: 'sf-db', alias: 'db', consumerEnvironmentId: null, providerEnvironmentId: null },
            { id: 'b3', consumerId: 'sf-api', providerId: 'sf-cache', alias: 'cache', consumerEnvironmentId: null, providerEnvironmentId: null },
            { id: 'b4', consumerId: 'sf-worker', providerId: 'sf-db', alias: 'db', consumerEnvironmentId: null, providerEnvironmentId: null },
            { id: 'b5', consumerId: 'sf-api', providerId: 'sf-search', alias: 'search', consumerEnvironmentId: 'sf-prod', providerEnvironmentId: 'sf-prod' },
            // The mistake.
            { id: 'bad2', consumerId: 'sf-worker', providerId: 'sf-db', alias: 'prod-db', consumerEnvironmentId: 'sf-stg', providerEnvironmentId: 'sf-prod' },
            // The cross-project call.
            { id: 'x1', consumerId: 'sf-api', providerId: 'pay-api', alias: 'payments', consumerEnvironmentId: 'sf-prod', providerEnvironmentId: 'pay-prod' },
            { id: 'x2', consumerId: 'sf-api', providerId: 'pay-api', alias: 'payments', consumerEnvironmentId: 'sf-stg', providerEnvironmentId: 'pay-stg' },
        ],
        tools: [
            { id: 'mailpit', name: 'Mailpit', scope: 'global', targetServiceIds: ['sf-api', 'sf-worker'], enabled: true },
            { id: 'pgbouncer', name: 'PgBouncer', scope: 'project', targetServiceIds: ['sf-db'], enabled: true },
            { id: 'adminer', name: 'Adminer', scope: 'project', targetServiceIds: [], enabled: false },
        ],
        network: { cidr: '10.41.0.0/24', stance: 'allow-project', mutualTls: false },
    }

    const payments: SnapshotProject = {
        id: 'payments',
        name: 'Payments',
        baseDomain: 'pay.acme.com',
        environments: [env('pay-prod', 'production', 'production'), env('pay-stg', 'staging', 'staging')],
        domains: [domain('d-pay', 'pay.acme.com', 'pay-prod', ['pay-api']), domain('d-pay-stg', 'pay.staging.acme.com', 'pay-stg', ['pay-api'])],
        services: [
            service('pay-api', 'payments-api', 'app', ['pay-prod', 'pay-stg'], { port: 8080, gitProviderId: 'gitlab' }),
            service('pay-ledger', 'ledger-db', 'database', ['pay-prod', 'pay-stg']),
            service('pay-recon', 'reconciler', 'worker', ['pay-prod'], { replicas: 1, healthyReplicas: 0 }),
        ],
        previews: [],
        bindings: [
            { id: 'p1', consumerId: 'pay-api', providerId: 'pay-ledger', alias: 'ledger', consumerEnvironmentId: null, providerEnvironmentId: null },
            { id: 'p2', consumerId: 'pay-recon', providerId: 'pay-ledger', alias: 'ledger', consumerEnvironmentId: null, providerEnvironmentId: null },
        ],
        tools: [],
        network: { cidr: '10.42.0.0/24', stance: 'deny-all', mutualTls: true },
    }

    const data: SnapshotProject = {
        id: 'data',
        name: 'Data platform',
        baseDomain: null,
        environments: [env('data-prod', 'production', 'production')],
        domains: [],
        services: [
            service('data-airflow', 'airflow', 'worker', ['data-prod'], { replicas: 1, healthyReplicas: 1, gitProviderId: 'gitlab' }),
            service('data-warehouse', 'warehouse', 'database', ['data-prod'], { port: 5432 }),
            service('data-grafana', 'grafana', 'tool', [], { scope: 'global', port: 3000 }),
        ],
        previews: [],
        bindings: [
            { id: 'd1', consumerId: 'data-airflow', providerId: 'data-warehouse', alias: 'warehouse', consumerEnvironmentId: null, providerEnvironmentId: null },
            { id: 'd2', consumerId: 'data-airflow', providerId: 'sf-db', alias: 'storefront-db', consumerEnvironmentId: 'data-prod', providerEnvironmentId: 'sf-prod' },
        ],
        tools: [],
        network: { cidr: '10.43.0.0/24', stance: 'allow-project', mutualTls: false },
    }

    const events: InfraEvent[] = [
        { id: 'ev1', at: iso(-1), nodeId: 'inst:sf-api@sf-prod', kind: 'release', severity: 'info', summary: 'Released api v2.14.0 to production' },
        { id: 'ev2', at: iso(-2), nodeId: 'inst:sf-worker@sf-prod', kind: 'incident', severity: 'danger', summary: 'One worker replica stopped answering health checks' },
        { id: 'ev3', at: iso(-5), nodeId: 'preview:pv-412-api', kind: 'preview', severity: 'info', summary: 'Preview pr-412 of api created from feature/checkout' },
        { id: 'ev4', at: iso(-9), nodeId: 'inst:pay-recon@pay-prod', kind: 'incident', severity: 'danger', summary: 'Reconciler crashed three times in an hour' },
        { id: 'ev5', at: iso(-26), nodeId: 'inst:sf-search@sf-prod', kind: 'scale', severity: 'warn', summary: 'Search scaled to zero' },
        { id: 'ev6', at: iso(-30), nodeId: 'domain:d-new', kind: 'config', severity: 'warn', summary: 'Domain new.staging.shop.acme.com added, DNS not yet seen' },
        { id: 'ev7', at: iso(-50), nodeId: 'project:storefront', kind: 'access', severity: 'info', summary: 'Ada invited Grace as developer' },
    ]

    return {
        organization: { id: 'acme', name: 'Acme' },
        projects: [storefront, payments, data],
        providers: [
            { id: 'github', type: 'git', name: 'GitHub', status: 'live' },
            { id: 'gitlab', type: 'git', name: 'GitLab', status: 'live' },
            { id: 'cloudflare', type: 'dns', name: 'Cloudflare', status: 'live' },
            { id: 'ghcr', type: 'registry', name: 'GHCR', status: 'idle' },
        ],
        externals: [
            { id: 'stripe', name: 'Stripe', host: 'api.stripe.com', usedBy: ['pay-api'] },
            { id: 'sentry', name: 'Sentry', host: 'sentry.io', usedBy: ['sf-web', 'sf-api'] },
        ],
        platform: [
            { id: 'traefik', name: 'traefik', role: 'Edge', running: 1, total: 1, links: ['bff-v2', 'dashboard'] },
            { id: 'bff-v2', name: 'bff-v2', role: 'Control plane', running: 1, total: 1, links: ['svc-project', 'global-db'] },
            { id: 'dashboard', name: 'dashboard', role: 'Interface', running: 1, total: 1, links: ['bff-v2'] },
            { id: 'svc-project', name: 'svc-project', role: 'Control plane', running: 1, total: 1, links: ['global-db'] },
            { id: 'global-db', name: 'global-db', role: 'Data', running: 1, total: 1, links: [] },
        ],
        events,
    }
}
