import { describe, expect, it } from 'vitest'

import { buildInfra, statusOf } from './build'
import {
    allowedNodes,
    expandToDepth,
    expansionForMatches,
    reveal,
    toggle,
    visibleGraph,
} from './expand'
import { countBySeverity, infraFindings } from './findings'
import { layoutCompound } from './layout'
import {
    blastRadius,
    blastRadiusOfContainer,
    breadcrumb,
    crossings,
    dependencies,
    eventsUnder,
    shortestPath,
} from './query'
import {
    DEFAULT_FILTERS,
    ORG_ID,
    type InfraEvent,
    type InfraSnapshot,
    type SnapshotDomain,
    type SnapshotEnvironment,
    type SnapshotPreview,
    type SnapshotProject,
    type SnapshotService,
} from '../types'

const HOUR = 3_600_000

/**
 * A complete snapshot for the pure graph tests: three projects, their environments, previews,
 * domains, providers, platform rows and events. Test data only; the app renders the tree graph.
 */

function env(
    id: string,
    name: string,
    kind: SnapshotEnvironment['kind'],
    extra: Partial<SnapshotEnvironment> = {}
): SnapshotEnvironment {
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
        port:
            kind === 'worker' || kind === 'job'
                ? null
                : kind === 'database'
                  ? 5432
                  : 3000,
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
    return {
        id,
        serviceId,
        label,
        branch,
        baselineEnvironmentId,
        url: `https://${label}.shop.acme.dev`,
        expiresAt,
        status,
        wiring,
    }
}

function domain(
    id: string,
    name: string,
    environmentId: string,
    targets: string[],
    extra: Partial<SnapshotDomain> = {}
): SnapshotDomain {
    return {
        id,
        domain: name,
        environmentId,
        verified: true,
        targetServiceIds: targets,
        dnsProviderId: 'cloudflare',
        viaLoadBalancer: false,
        ...extra,
    }
}

function testSnapshot(
    now: number = Date.UTC(2026, 10, 25, 12, 0, 0)
): InfraSnapshot {
    const iso = (offsetHours: number) =>
        new Date(now + offsetHours * HOUR).toISOString()

    const storefront: SnapshotProject = {
        id: 'storefront',
        name: 'Storefront',
        baseDomain: 'shop.acme.com',
        environments: [
            env('sf-prod', 'production', 'production'),
            env('sf-stg', 'staging', 'staging'),
        ],
        domains: [
            domain('d-shop', 'shop.acme.com', 'sf-prod', ['sf-web'], {
                viaLoadBalancer: true,
            }),
            domain('d-api', 'api.shop.acme.com', 'sf-prod', ['sf-api'], {
                targetComponentIds: { 'sf-api': ['api'] },
            }),
            domain('d-stg', 'staging.shop.acme.com', 'sf-stg', ['sf-web']),
            domain('d-new', 'new.staging.shop.acme.com', 'sf-stg', ['sf-web'], {
                verified: false,
            }),
            domain('d-old', 'old.shop.acme.com', 'sf-prod', []),
        ],
        services: [
            service('sf-web', 'web', 'app', ['sf-prod', 'sf-stg'], {
                replicas: 3,
                healthyReplicas: 3,
            }),
            service('sf-api', 'api', 'app', ['sf-prod', 'sf-stg'], {
                port: 4000,
                components: [
                    {
                        id: 'api',
                        name: 'api',
                        primitive: 'API',
                        kind: 'app',
                        replicas: 2,
                        ports: ['http 4000 (this project)'],
                        source: 'acme/storefront-api @ main on GitHub',
                    },
                    {
                        id: 'console',
                        name: 'console',
                        primitive: 'Tool',
                        kind: 'tool',
                        replicas: 1,
                        ports: ['ui 8080 (this service)'],
                        source: 'adminer:latest from Docker Hub',
                    },
                    {
                        id: 'migrate',
                        name: 'migrate',
                        primitive: 'One-off job',
                        kind: 'job',
                        replicas: 0,
                        ports: [],
                        source: 'acme/storefront-api @ main on GitHub',
                    },
                ],
                componentLinks: [
                    {
                        fromComponentId: 'console',
                        toComponentId: 'api',
                        alias: 'api',
                    },
                ],
            }),
            service('sf-worker', 'worker', 'worker', ['sf-prod', 'sf-stg'], {
                replicas: 2,
                healthyReplicas: 1,
            }),
            service('sf-db', 'db', 'database', ['sf-prod', 'sf-stg'], {
                registryId: null,
            }),
            service('sf-cache', 'cache', 'database', ['sf-prod', 'sf-stg'], {
                port: 6379,
            }),
            service('sf-search', 'search', 'database', ['sf-prod'], {
                port: 9200,
                active: false,
                replicas: 0,
                healthyReplicas: 0,
            }),
            service('sf-reports', 'reports', 'job', []),
        ],
        previews: [
            // The api preview of #412 is pointed at the production database by hand.
            preview(
                'pv-412-api',
                'sf-api',
                'pr-412',
                'feature/checkout',
                'sf-stg',
                iso(20),
                'running',
                [
                    {
                        dependencyId: 'sf-db',
                        alias: 'db',
                        target: {
                            kind: 'instance',
                            environmentId: 'sf-prod',
                            access: 'read-write',
                        },
                        pinned: true,
                    },
                    {
                        dependencyId: 'sf-cache',
                        alias: 'cache',
                        target: {
                            kind: 'instance',
                            environmentId: 'sf-stg',
                            access: 'namespaced',
                        },
                        pinned: false,
                    },
                ]
            ),
            // The web preview of the same change uses that api preview.
            preview(
                'pv-412-web',
                'sf-web',
                'pr-412',
                'feature/checkout',
                'sf-stg',
                iso(20),
                'running',
                [
                    {
                        dependencyId: 'sf-api',
                        alias: 'api',
                        target: { kind: 'preview', previewId: 'pv-412-api' },
                        pinned: false,
                    },
                ]
            ),
            // #418 is past its time. It uses a schema of staging's database, its own empty cache and a stub search.
            preview(
                'pv-418-api',
                'sf-api',
                'pr-418',
                'fix/cart',
                'sf-stg',
                iso(-3),
                'running',
                [
                    {
                        dependencyId: 'sf-db',
                        alias: 'db',
                        target: {
                            kind: 'instance',
                            environmentId: 'sf-stg',
                            access: 'namespaced',
                        },
                        pinned: false,
                    },
                    {
                        dependencyId: 'sf-cache',
                        alias: 'cache',
                        target: { kind: 'own', summary: 'Empty copy' },
                        pinned: false,
                    },
                    {
                        dependencyId: 'sf-search',
                        alias: 'search',
                        target: { kind: 'stub', name: 'Search stub' },
                        pinned: false,
                    },
                ]
            ),
        ],
        bindings: [
            {
                id: 'b1',
                consumerId: 'sf-web',
                providerId: 'sf-api',
                alias: 'api',
                consumerEnvironmentId: null,
                providerEnvironmentId: null,
            },
            {
                id: 'b2',
                consumerId: 'sf-api',
                providerId: 'sf-db',
                alias: 'db',
                consumerEnvironmentId: null,
                providerEnvironmentId: null,
            },
            {
                id: 'b3',
                consumerId: 'sf-api',
                providerId: 'sf-cache',
                alias: 'cache',
                consumerEnvironmentId: null,
                providerEnvironmentId: null,
            },
            {
                id: 'b4',
                consumerId: 'sf-worker',
                providerId: 'sf-db',
                alias: 'db',
                consumerEnvironmentId: null,
                providerEnvironmentId: null,
            },
            {
                id: 'b5',
                consumerId: 'sf-api',
                providerId: 'sf-search',
                alias: 'search',
                consumerEnvironmentId: 'sf-prod',
                providerEnvironmentId: 'sf-prod',
            },
            // A staging worker reads a production queue.
            {
                id: 'bad2',
                consumerId: 'sf-worker',
                providerId: 'sf-db',
                alias: 'prod-db',
                consumerEnvironmentId: 'sf-stg',
                providerEnvironmentId: 'sf-prod',
            },
            // The cross-project call.
            {
                id: 'x1',
                consumerId: 'sf-api',
                providerId: 'pay-api',
                alias: 'payments',
                consumerEnvironmentId: 'sf-prod',
                providerEnvironmentId: 'pay-prod',
            },
            {
                id: 'x2',
                consumerId: 'sf-api',
                providerId: 'pay-api',
                alias: 'payments',
                consumerEnvironmentId: 'sf-stg',
                providerEnvironmentId: 'pay-stg',
            },
        ],
        tools: [
            {
                id: 'mailpit',
                name: 'Mailpit',
                scope: 'global',
                targetServiceIds: ['sf-api', 'sf-worker'],
                enabled: true,
            },
            {
                id: 'pgbouncer',
                name: 'PgBouncer',
                scope: 'project',
                targetServiceIds: ['sf-db'],
                enabled: true,
            },
            {
                id: 'adminer',
                name: 'Adminer',
                scope: 'project',
                targetServiceIds: [],
                enabled: false,
            },
        ],
        network: {
            cidr: '10.41.0.0/24',
            stance: 'allow-project',
            mutualTls: false,
        },
    }

    const payments: SnapshotProject = {
        id: 'payments',
        name: 'Payments',
        baseDomain: 'pay.acme.com',
        environments: [
            env('pay-prod', 'production', 'production'),
            env('pay-stg', 'staging', 'staging'),
        ],
        domains: [
            domain('d-pay', 'pay.acme.com', 'pay-prod', ['pay-api']),
            domain('d-pay-stg', 'pay.staging.acme.com', 'pay-stg', ['pay-api']),
        ],
        services: [
            service('pay-api', 'payments-api', 'app', ['pay-prod', 'pay-stg'], {
                port: 8080,
                gitProviderId: 'gitlab',
            }),
            service('pay-ledger', 'ledger-db', 'database', [
                'pay-prod',
                'pay-stg',
            ]),
            service('pay-recon', 'reconciler', 'worker', ['pay-prod'], {
                replicas: 1,
                healthyReplicas: 0,
            }),
        ],
        previews: [],
        bindings: [
            {
                id: 'p1',
                consumerId: 'pay-api',
                providerId: 'pay-ledger',
                alias: 'ledger',
                consumerEnvironmentId: null,
                providerEnvironmentId: null,
            },
            {
                id: 'p2',
                consumerId: 'pay-recon',
                providerId: 'pay-ledger',
                alias: 'ledger',
                consumerEnvironmentId: null,
                providerEnvironmentId: null,
            },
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
            service('data-airflow', 'airflow', 'worker', ['data-prod'], {
                replicas: 1,
                healthyReplicas: 1,
                gitProviderId: 'gitlab',
            }),
            service('data-warehouse', 'warehouse', 'database', ['data-prod'], {
                port: 5432,
            }),
            service('data-grafana', 'grafana', 'tool', [], {
                scope: 'global',
                port: 3000,
            }),
        ],
        previews: [],
        bindings: [
            {
                id: 'd1',
                consumerId: 'data-airflow',
                providerId: 'data-warehouse',
                alias: 'warehouse',
                consumerEnvironmentId: null,
                providerEnvironmentId: null,
            },
            {
                id: 'd2',
                consumerId: 'data-airflow',
                providerId: 'sf-db',
                alias: 'storefront-db',
                consumerEnvironmentId: 'data-prod',
                providerEnvironmentId: 'sf-prod',
            },
        ],
        tools: [],
        network: {
            cidr: '10.43.0.0/24',
            stance: 'allow-project',
            mutualTls: false,
        },
    }

    const events: InfraEvent[] = [
        {
            id: 'ev1',
            at: iso(-1),
            nodeId: 'inst:sf-api@sf-prod',
            kind: 'release',
            severity: 'info',
            summary: 'Released api v2.14.0 to production',
        },
        {
            id: 'ev2',
            at: iso(-2),
            nodeId: 'inst:sf-worker@sf-prod',
            kind: 'incident',
            severity: 'danger',
            summary: 'One worker replica stopped answering health checks',
        },
        {
            id: 'ev3',
            at: iso(-5),
            nodeId: 'preview:pv-412-api',
            kind: 'preview',
            severity: 'info',
            summary: 'Preview pr-412 of api created from feature/checkout',
        },
        {
            id: 'ev4',
            at: iso(-9),
            nodeId: 'inst:pay-recon@pay-prod',
            kind: 'incident',
            severity: 'danger',
            summary: 'Reconciler crashed three times in an hour',
        },
        {
            id: 'ev5',
            at: iso(-26),
            nodeId: 'inst:sf-search@sf-prod',
            kind: 'scale',
            severity: 'warn',
            summary: 'Search scaled to zero',
        },
        {
            id: 'ev6',
            at: iso(-30),
            nodeId: 'domain:d-new',
            kind: 'config',
            severity: 'warn',
            summary: 'Domain new.staging.shop.acme.com added, DNS not yet seen',
        },
        {
            id: 'ev7',
            at: iso(-50),
            nodeId: 'project:storefront',
            kind: 'access',
            severity: 'info',
            summary: 'Ada invited Grace as developer',
        },
    ]

    return {
        organization: { id: 'acme', name: 'Acme' },
        projects: [storefront, payments, data],
        providers: [
            { id: 'github', type: 'git', name: 'GitHub', status: 'live' },
            { id: 'gitlab', type: 'git', name: 'GitLab', status: 'live' },
            {
                id: 'cloudflare',
                type: 'dns',
                name: 'Cloudflare',
                status: 'live',
            },
            { id: 'ghcr', type: 'registry', name: 'GHCR', status: 'idle' },
        ],
        externals: [
            {
                id: 'stripe',
                name: 'Stripe',
                host: 'api.stripe.com',
                usedBy: ['pay-api'],
            },
            {
                id: 'sentry',
                name: 'Sentry',
                host: 'sentry.io',
                usedBy: ['sf-web', 'sf-api'],
            },
        ],
        platform: [
            {
                id: 'traefik',
                name: 'traefik',
                role: 'Edge',
                running: 1,
                total: 1,
                links: ['bff-v2', 'dashboard'],
            },
            {
                id: 'bff-v2',
                name: 'bff-v2',
                role: 'Control plane',
                running: 1,
                total: 1,
                links: ['svc-project', 'global-db'],
            },
            {
                id: 'dashboard',
                name: 'dashboard',
                role: 'Interface',
                running: 1,
                total: 1,
                links: ['bff-v2'],
            },
            {
                id: 'svc-project',
                name: 'svc-project',
                role: 'Control plane',
                running: 1,
                total: 1,
                links: ['global-db'],
            },
            {
                id: 'global-db',
                name: 'global-db',
                role: 'Data',
                running: 1,
                total: 1,
                links: [],
            },
        ],
        events,
    }
}

const NOW = new Date(Date.UTC(2026, 10, 25, 12, 0, 0))
const graph = buildInfra(testSnapshot(NOW.getTime()))
const ids = new Set(graph.nodes.map((node) => node.id))

describe('statusOf', () => {
    it('reads replicas', () => {
        expect(
            statusOf({ active: false, replicas: 2, healthyReplicas: 2 })
        ).toBe('idle')
        expect(
            statusOf({ active: true, replicas: 0, healthyReplicas: 0 })
        ).toBe('idle')
        expect(
            statusOf({ active: true, replicas: 2, healthyReplicas: 0 })
        ).toBe('fault')
        expect(
            statusOf({ active: true, replicas: 2, healthyReplicas: 1 })
        ).toBe('motion')
        expect(
            statusOf({ active: true, replicas: 2, healthyReplicas: 2 })
        ).toBe('live')
    })
})

describe('buildInfra', () => {
    it('puts everything in one hierarchy under the organization', () => {
        const roots = graph.nodes.filter((node) => node.parentId === null)
        expect(roots.map((node) => node.id)).toEqual([ORG_ID])
        for (const node of graph.nodes) {
            if (node.parentId !== null)
                expect(ids.has(node.parentId)).toBe(true)
        }
        expect(new Set(graph.nodes.map((node) => node.id)).size).toBe(
            graph.nodes.length
        )
    })

    it('opens a composite service into its components, one set per environment', () => {
        const consoleNode = graph.nodes.find(
            (node) => node.id === 'comp:sf-api@sf-prod:console'
        )
        expect(consoleNode).toMatchObject({
            kind: 'component',
            parentId: 'inst:sf-api@sf-prod',
            environmentId: 'sf-prod',
            envKind: 'production',
            label: 'console',
        })
        expect(
            graph.nodes.find((node) => node.id === 'comp:sf-api@sf-stg:console')
                ?.parentId
        ).toBe('inst:sf-api@sf-stg')
        // A job with no copies is idle even though the service around it is live.
        expect(
            graph.nodes.find(
                (node) => node.id === 'comp:sf-api@sf-prod:migrate'
            )?.status
        ).toBe('idle')
        // A service with one component draws no children.
        expect(
            graph.nodes.some(
                (node) =>
                    node.kind === 'component' &&
                    node.parentId === 'inst:sf-web@sf-prod'
            )
        ).toBe(false)
    })

    it('sends a router to the component that owns the port, not to the whole service', () => {
        const toComponent = graph.edges.find(
            (edge) =>
                edge.kind === 'routes' && edge.to === 'comp:sf-api@sf-prod:api'
        )
        expect(toComponent).toBeDefined()
        expect(
            graph.edges.some(
                (edge) =>
                    edge.kind === 'routes' && edge.to === 'inst:sf-api@sf-prod'
            )
        ).toBe(false)
        // The web service has one component, so its router still reaches the instance.
        expect(
            graph.edges.some(
                (edge) =>
                    edge.kind === 'routes' && edge.to === 'inst:sf-web@sf-prod'
            )
        ).toBe(true)
    })

    it('keeps a domain in the blast radius of a composite service through its component', () => {
        const radius = blastRadius(graph, 'inst:sf-api@sf-prod')
        expect(radius.distances.has('comp:sf-api@sf-prod:api')).toBe(true)
        expect(radius.distances.has('domain:d-api')).toBe(true)
        // A component's own radius does not include its siblings.
        expect(
            blastRadius(graph, 'comp:sf-api@sf-prod:api').distances.has(
                'comp:sf-api@sf-prod:migrate'
            )
        ).toBe(false)
    })

    it('draws a link between components inside the instance, not across environments', () => {
        const link = graph.edges.find(
            (edge) =>
                edge.from === 'comp:sf-api@sf-prod:console' &&
                edge.to === 'comp:sf-api@sf-prod:api'
        )
        expect(link).toMatchObject({
            kind: 'binds',
            label: 'api',
            crossEnv: false,
            crossProject: false,
        })
        expect(
            graph.edges.some(
                (edge) =>
                    edge.from === 'comp:sf-api@sf-prod:console' &&
                    edge.to.startsWith('comp:sf-api@sf-stg')
            )
        ).toBe(false)
    })

    it('places a service as one instance per environment it runs in', () => {
        expect(ids.has('inst:sf-web@sf-prod')).toBe(true)
        // A preview is never an environment: it hangs off the instance it was cut from.
        expect(
            graph.nodes.some(
                (node) =>
                    node.kind === 'environment' && node.label.startsWith('pr-')
            )
        ).toBe(false)
        expect(
            graph.nodes.find((node) => node.id === 'preview:pv-412-web')
        ).toMatchObject({
            kind: 'preview',
            parentId: 'inst:sf-web@sf-stg',
            environmentId: 'sf-stg',
            previewId: 'pv-412-web',
            envKind: null,
        })
        expect(
            graph.nodes.find((node) => node.id === 'inst:sf-web@sf-stg')
                ?.parentId
        ).toBe('env:sf-stg')
        expect(
            graph.nodes.find((node) => node.id === 'svc:sf-reports')?.parentId
        ).toBe('project:storefront')
        expect(
            graph.nodes.find((node) => node.id === 'svc:data-grafana')
        ).toMatchObject({ parentId: ORG_ID, scope: 'global' })
    })

    it('places domains in their environment with a router and an optional balancer', () => {
        expect(
            graph.nodes.find((node) => node.id === 'domain:d-new')?.parentId
        ).toBe('env:sf-stg')
        expect(ids.has('router:d-shop')).toBe(true)
        expect(ids.has('lb:d-shop')).toBe(true)
        expect(ids.has('lb:d-stg')).toBe(false)
        expect(
            graph.nodes.find((node) => node.id === 'domain:d-new')?.status
        ).toBe('motion')
    })

    it('draws the request path as routes edges', () => {
        const routes = graph.edges
            .filter((edge) => edge.kind === 'routes')
            .map((edge) => `${edge.from}>${edge.to}`)
        expect(routes).toEqual(
            expect.arrayContaining([
                'domain:d-shop>router:d-shop',
                'router:d-shop>lb:d-shop',
                'lb:d-shop>inst:sf-web@sf-prod',
            ])
        )
    })

    it('flags edges that cross a boundary', () => {
        const edge = (from: string, to: string) =>
            graph.edges.find((entry) => entry.from === from && entry.to === to)
        expect(edge('preview:pv-412-api', 'inst:sf-db@sf-prod')).toMatchObject({
            kind: 'binds',
            crossEnv: true,
            crossProject: false,
        })
        expect(
            edge('inst:sf-api@sf-prod', 'inst:pay-api@pay-prod')
        ).toMatchObject({ crossProject: true, crossEnv: false })
        expect(edge('inst:sf-api@sf-prod', 'inst:sf-db@sf-prod')).toMatchObject(
            { crossEnv: false, crossProject: false }
        )
        expect(edge('inst:pay-api@pay-prod', 'ext:stripe')).toMatchObject({
            external: true,
        })
    })

    it('wires a preview to what its policy chose, and draws the crossing only when it leaves the baseline', () => {
        const edge = (from: string, to: string) =>
            graph.edges.find((entry) => entry.from === from && entry.to === to)
        // Cut from staging, using a schema of staging's database: no crossing, and never production's.
        expect(edge('preview:pv-418-api', 'inst:sf-db@sf-stg')).toMatchObject({
            kind: 'binds',
            crossEnv: false,
            label: 'db (namespaced)',
        })
        expect(edge('preview:pv-418-api', 'inst:sf-db@sf-prod')).toBeUndefined()
        // The hand-made wiring to production is a crossing, and says it is pinned.
        expect(edge('preview:pv-412-api', 'inst:sf-db@sf-prod')).toMatchObject({
            crossEnv: true,
            label: 'db (read-write, pinned)',
        })
        expect(edge('preview:pv-412-api', 'inst:sf-db@sf-stg')).toBeUndefined()
    })

    it('connects a preview to another preview, to its own copy, or to a stub', () => {
        expect(
            graph.edges.find(
                (entry) =>
                    entry.kind === 'previews' &&
                    entry.from === 'preview:pv-412-web'
            )?.to
        ).toBe('preview:pv-412-api')
        const copy = graph.nodes.find(
            (node) => node.id === 'previewpart:pv-418-api:sf-cache'
        )
        expect(copy).toMatchObject({
            kind: 'database',
            parentId: 'preview:pv-418-api',
            previewId: 'pv-418-api',
        })
        expect(
            graph.nodes.find(
                (node) => node.id === 'previewpart:pv-418-api:sf-search'
            )
        ).toMatchObject({ kind: 'tool', label: 'Search stub' })
        // A preview does not need the instance it hangs from to run, so that instance has no preview among its dependents.
        expect(
            blastRadius(graph, 'inst:sf-api@sf-stg').distances.has(
                'preview:pv-418-api'
            )
        ).toBe(false)
        // But what it is wired to does take it down with it.
        expect(
            blastRadius(graph, 'preview:pv-412-api').distances.has(
                'preview:pv-412-web'
            )
        ).toBe(true)
    })

    it('connects providers to what they deliver or resolve', () => {
        expect(
            graph.edges.some(
                (edge) =>
                    edge.kind === 'deploys' &&
                    edge.from === 'provider:github' &&
                    edge.to === 'inst:sf-api@sf-prod'
            )
        ).toBe(true)
        expect(
            graph.edges.some(
                (edge) =>
                    edge.kind === 'uses' &&
                    edge.from === 'domain:d-shop' &&
                    edge.to === 'provider:cloudflare'
            )
        ).toBe(true)
    })

    it('keeps only events on nodes that exist', () => {
        expect(graph.events.every((event) => ids.has(event.nodeId))).toBe(true)
        expect(graph.events.length).toBe(7)
    })
})

describe('queries', () => {
    it('knows what a database takes down with it', () => {
        const radius = blastRadius(graph, 'inst:sf-db@sf-prod')
        const affected = new Set(radius.ordered.map((node) => node.id))
        for (const id of [
            'inst:sf-api@sf-prod',
            'inst:sf-web@sf-prod',
            'inst:sf-worker@sf-prod',
            'domain:d-shop',
            'domain:d-api',
            'preview:pv-412-api',
            'preview:pv-412-web',
        ]) {
            expect(affected.has(id)).toBe(true)
        }
        expect(radius.distances.get('inst:sf-api@sf-prod')).toBe(1)
        expect(radius.distances.get('inst:sf-web@sf-prod')).toBe(2)
        expect(affected.has('inst:sf-db@sf-prod')).toBe(false)
    })

    it('knows what a service needs, through providers and across projects', () => {
        const needs = new Set(
            dependencies(graph, 'inst:sf-web@sf-prod').ordered.map(
                (node) => node.id
            )
        )
        for (const id of [
            'inst:sf-api@sf-prod',
            'inst:sf-db@sf-prod',
            'inst:sf-cache@sf-prod',
            'inst:pay-api@pay-prod',
            'ext:stripe',
            'provider:github',
        ]) {
            expect(needs.has(id)).toBe(true)
        }
    })

    it('computes the blast radius of a whole environment from outside it', () => {
        const outside = blastRadiusOfContainer(graph, 'env:sf-prod').map(
            (node) => node.id
        )
        expect(outside).toContain('preview:pv-412-api')
        expect(outside).toContain('inst:data-airflow@data-prod')
        expect(outside).not.toContain('inst:sf-web@sf-prod')
    })

    it('finds a path between two nodes', () => {
        const path = shortestPath(graph, 'domain:d-shop', 'inst:sf-db@sf-prod')
        expect(path?.nodes[0]).toBe('domain:d-shop')
        expect(path?.nodes.at(-1)).toBe('inst:sf-db@sf-prod')
        expect(path?.edges.length).toBe((path?.nodes.length ?? 0) - 1)
        expect(shortestPath(graph, 'domain:d-shop', 'domain:d-shop')).toEqual({
            nodes: ['domain:d-shop'],
            edges: [],
        })
    })

    it('lists the crossings and the events under a container', () => {
        expect(crossings(graph).length).toBeGreaterThanOrEqual(5)
        const events = eventsUnder(graph, 'project:storefront')
        expect(events.map((event) => event.id)).toEqual([
            'ev1',
            'ev2',
            'ev3',
            'ev5',
            'ev6',
            'ev7',
        ])
        expect(
            breadcrumb(graph, 'inst:sf-api@sf-prod').map((node) => node.id)
        ).toEqual([
            'org',
            'project:storefront',
            'env:sf-prod',
            'inst:sf-api@sf-prod',
        ])
    })
})

describe('findings', () => {
    const findings = infraFindings(graph, NOW)
    const titles = findings.map((finding) => finding.title)

    it('catches the deliberate mistakes', () => {
        const reaches = findings.find(
            (finding) => finding.title === 'A preview reaches production'
        )
        expect(reaches).toMatchObject({
            severity: 'danger',
            nodeId: 'preview:pv-412-api',
        })
        expect(titles).toContain('Staging reads production')
        expect(titles).toContain('A domain points nowhere')
        expect(titles).toContain('A domain is routed but not verified')
        expect(titles).toContain('A preview is past its time')
        expect(titles).toContain(
            'A production service is stopped but still routed'
        )
        expect(titles).toContain('A tool has no target')
        expect(titles).toContain('A service is not deployed')
    })

    it('does not flag a preview using staging data', () => {
        expect(
            findings.some(
                (finding) =>
                    finding.nodeId === 'preview:pv-418-api' &&
                    finding.severity === 'danger'
            )
        ).toBe(false)
        const expired = findings.find(
            (finding) => finding.title === 'A preview is past its time'
        )
        expect(expired?.nodeId).toBe('preview:pv-418-api')
    })

    it('puts the worst first and counts by severity', () => {
        expect(findings[0]?.severity).toBe('danger')
        const counts = countBySeverity(findings)
        expect(counts.danger).toBeGreaterThanOrEqual(2)
        expect(counts.danger + counts.warn + counts.info).toBe(findings.length)
    })
})

describe('visibleGraph', () => {
    const closed = new Set([ORG_ID])

    it('starts closed: only the organization and what sits directly in it', () => {
        const visible = visibleGraph(graph, closed, DEFAULT_FILTERS)
        expect(visible.roots).toHaveLength(1)
        const top = visible.roots[0]!.children.map((child) => child.node.id)
        expect(top).toEqual(
            expect.arrayContaining([
                'project:storefront',
                'project:payments',
                'project:data',
                'provider:github',
            ])
        )
        // The platform is hidden by default and its container is not drawn.
        expect(top).not.toContain('project:_internal')
        expect(visible.byId.has('env:sf-prod')).toBe(false)
    })

    it('lifts hidden edges to the nearest visible ancestor and merges them', () => {
        const visible = visibleGraph(graph, closed, DEFAULT_FILTERS)
        const lifted = visible.edges.find(
            (edge) =>
                edge.kind === 'binds' &&
                edge.from === 'project:storefront' &&
                edge.to === 'project:payments'
        )
        expect(lifted?.count).toBe(2)
        expect(lifted?.label).toBe('2 links')
        expect(lifted?.crossProject).toBe(true)
        // Nothing connects a node to itself.
        expect(visible.edges.every((edge) => edge.from !== edge.to)).toBe(true)
        // Every edge ends at something drawn.
        expect(
            visible.edges.every(
                (edge) =>
                    visible.byId.has(edge.from) && visible.byId.has(edge.to)
            )
        ).toBe(true)
    })

    it('opening a container shows its children and un-merges their edges', () => {
        const open = new Set([ORG_ID, 'project:storefront', 'env:sf-prod'])
        const visible = visibleGraph(graph, open, DEFAULT_FILTERS)
        expect(visible.byId.has('inst:sf-api@sf-prod')).toBe(true)
        expect(visible.byId.has('inst:sf-api@sf-stg')).toBe(false)
        // Both ends are drawn now, so the connection between them is a plain edge, not a lifted one.
        const direct = visible.edges.find(
            (edge) =>
                edge.from === 'inst:sf-api@sf-prod' &&
                edge.to === 'inst:sf-db@sf-prod'
        )
        expect(direct).toMatchObject({ count: 1, label: 'db' })
    })

    it('summarises what a closed node holds, including the worst status', () => {
        const visible = visibleGraph(graph, closed, DEFAULT_FILTERS)
        const storefront = visible.byId.get('project:storefront')!
        expect(storefront.below.service).toBeGreaterThan(0)
        expect(storefront.below.database).toBeGreaterThan(0)
        expect(storefront.worst).toBe('motion')
        expect(storefront.events).toBeGreaterThan(0)
        expect(visible.byId.get('project:payments')?.worst).toBe('fault')
    })

    it('filters environment kinds, previews and the platform', () => {
        const withPreviews = visibleGraph(
            graph,
            expandToDepth(graph, 5),
            DEFAULT_FILTERS
        )
        expect(withPreviews.byId.has('preview:pv-412-api')).toBe(true)
        const noPreviews = visibleGraph(graph, expandToDepth(graph, 5), {
            ...DEFAULT_FILTERS,
            showPreviews: false,
        })
        expect(noPreviews.byId.has('preview:pv-412-api')).toBe(false)
        expect(noPreviews.byId.has('previewpart:pv-418-api:sf-cache')).toBe(
            false
        )
        expect(noPreviews.byId.has('env:sf-prod')).toBe(true)
        const onlyProd = visibleGraph(graph, expandToDepth(graph, 3), {
            ...DEFAULT_FILTERS,
            envKinds: ['production'],
        })
        expect(onlyProd.byId.has('env:sf-stg')).toBe(false)
        expect(onlyProd.byId.has('inst:sf-web@sf-prod')).toBe(true)
        const withPlatform = visibleGraph(graph, new Set([ORG_ID]), {
            ...DEFAULT_FILTERS,
            showPlatform: true,
        })
        expect(withPlatform.byId.has('project:_internal')).toBe(true)
    })

    it('hiding a kind never drops its children', () => {
        const filters = {
            ...DEFAULT_FILTERS,
            kinds: DEFAULT_FILTERS.kinds.filter(
                (kind) => kind !== 'environment'
            ),
        }
        const visible = visibleGraph(
            graph,
            new Set([ORG_ID, 'project:storefront']),
            filters
        )
        // Instances now hang straight under the project.
        expect(
            visible.byId
                .get('project:storefront')
                ?.children.some(
                    (child) => child.node.id === 'inst:sf-api@sf-prod'
                )
        ).toBe(true)
    })

    it('search keeps matches and their ancestors, and says which ids to open', () => {
        const filters = { ...DEFAULT_FILTERS, query: 'pr-412' }
        const { allowed, matches } = allowedNodes(graph, filters)
        expect(matches.has('preview:pv-412-api')).toBe(true)
        expect(matches.has('preview:pv-412-web')).toBe(true)
        expect(allowed.has('project:storefront')).toBe(true)
        expect(allowed.has('env:sf-prod')).toBe(false)
        const open = expansionForMatches(graph, matches)
        expect(open.has('project:storefront')).toBe(true)
        expect(open.has(ORG_ID)).toBe(true)
    })

    it('the crossings-only view keeps just the ends of risky edges and what holds them', () => {
        const visible = visibleGraph(graph, expandToDepth(graph, 5), {
            ...DEFAULT_FILTERS,
            onlyCrossings: true,
        })
        expect(
            visible.edges.every(
                (edge) => edge.crossEnv || edge.crossProject || edge.external
            )
        ).toBe(true)
        expect(visible.byId.has('preview:pv-412-api')).toBe(true)
        expect(visible.byId.has('inst:sf-search@sf-prod')).toBe(false)
    })
})

describe('expansion helpers', () => {
    it('toggles without mutating', () => {
        const start = new Set([ORG_ID])
        const next = toggle(start, 'project:storefront')
        expect(next.has('project:storefront')).toBe(true)
        expect(start.has('project:storefront')).toBe(false)
        expect(
            toggle(next, 'project:storefront').has('project:storefront')
        ).toBe(false)
    })

    it('reveals every ancestor of a node', () => {
        const open = reveal(graph, new Set(), 'preview:pv-412-api')
        expect([...open].sort()).toEqual(
            [
                'env:sf-stg',
                'inst:sf-api@sf-stg',
                'org',
                'project:storefront',
            ].sort()
        )
    })

    it('opens to a depth', () => {
        expect(expandToDepth(graph, 0).size).toBe(0)
        expect([...expandToDepth(graph, 1)]).toEqual([ORG_ID])
        const two = expandToDepth(graph, 2)
        expect(two.has('project:storefront')).toBe(true)
        expect(two.has('env:sf-prod')).toBe(false)
    })
})

describe('layoutCompound', () => {
    const visible = visibleGraph(graph, expandToDepth(graph, 4), {
        ...DEFAULT_FILTERS,
        showPlatform: true,
    })
    const layout = layoutCompound(visible)

    it('gives every visible node a rectangle', () => {
        for (const id of visible.byId.keys())
            expect(layout.rects.has(id)).toBe(true)
        expect(layout.width).toBeGreaterThan(0)
        expect(layout.height).toBeGreaterThan(0)
    })

    it('keeps children inside their container and siblings apart', () => {
        const walk = (nodes: typeof visible.roots) => {
            for (const parent of nodes) {
                const outer = layout.rects.get(parent.node.id)!
                const kids = parent.children.map((child) =>
                    layout.rects.get(child.node.id)!
                )
                for (const rect of kids) {
                    expect(rect.x).toBeGreaterThanOrEqual(outer.x)
                    expect(rect.y).toBeGreaterThanOrEqual(outer.y)
                    expect(rect.x + rect.w).toBeLessThanOrEqual(
                        outer.x + outer.w
                    )
                    expect(rect.y + rect.h).toBeLessThanOrEqual(
                        outer.y + outer.h
                    )
                }
                for (let a = 0; a < kids.length; a += 1) {
                    for (let b = a + 1; b < kids.length; b += 1) {
                        const p = kids[a]!
                        const q = kids[b]!
                        const apart =
                            p.x + p.w <= q.x ||
                            q.x + q.w <= p.x ||
                            p.y + p.h <= q.y ||
                            q.y + q.h <= p.y
                        expect(apart).toBe(true)
                    }
                }
                walk(parent.children)
            }
        }
        walk(visible.roots)
    })

    it('is stable: the same view lays out the same way', () => {
        const again = layoutCompound(visible)
        expect([...again.rects.entries()]).toEqual([...layout.rects.entries()])
    })

    it('a closed graph is one card', () => {
        const closed = layoutCompound(
            visibleGraph(graph, new Set(), DEFAULT_FILTERS)
        )
        expect(closed.rects.size).toBe(1)
    })
})
