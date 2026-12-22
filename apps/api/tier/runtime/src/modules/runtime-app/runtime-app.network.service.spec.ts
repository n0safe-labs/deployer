import { randomUUID } from 'node:crypto'

import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'
import type { RuntimeAppHostnameAddInput } from '@deployer/runtime-app-contracts/modules/network/index'
import type {
    RuntimeAppHostnameInsert,
    RuntimeAppHostnameRow,
} from '@deployer/schema/global/runtime/runtime-app-h04-edge'

import { HOSTNAME_ROUTE_REFUSAL_CODE } from './runtime-app.network.hostname-port'
import {
    HostnameDnsLookupError,
    HostnameDnsResolver,
    RuntimeAppHostnameRoutePort,
    type HostnameDnsResolverShape,
    type HostnameRouteApplyInput,
    type HostnameRouteApplyResult,
    type HostnameRouteRemoveInput,
    type HostnameRouteRemoveResult,
    type RuntimeAppHostnameRoutePortShape,
} from './runtime-app.network.hostname-port'
import {
    RuntimeAppNetworkRepository,
    type ExistingDomainMappingRow,
    type RuntimeAppHostnamePatch,
    type RuntimeAppNetworkRepositoryShape,
    type WorkloadDomainCertificateSourceRow,
    type WorkloadDomainMappingSourceRow,
    type WorkloadLanePublicationSourceRow,
    type WorkloadRouteSourceRow,
    type WorkloadRuntimeBindingSourceRow,
    type WorkloadTlsAssignmentSourceRow,
    type WorkloadUrlsSource,
} from './runtime-app.network.repository'
import { RuntimeAppNetworkService } from './runtime-app.network.service'

const NOW = new Date('2026-01-05T00:00:00.000Z')
const TRACEPARENT = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'
const ORG = '44444444-4444-4444-8444-444444444444'
const SERVICE = '11111111-1111-4111-8111-111111111111'
const DEPLOYMENT = '22222222-2222-4222-8222-222222222222'
const PROJECT = '33333333-3333-4333-8333-333333333333'

const claims: WorkloadAssertionClaims = {
    v: 1,
    kind: 'workload-delegation',
    aud: 'runtime',
    sub: 'wl_1',
    serviceId: SERVICE,
    deploymentId: DEPLOYMENT,
    node: 'node_a',
    projectId: PROJECT,
    organizationId: ORG,
    environment: 'production',
    environmentId: '55555555-5555-4555-8555-555555555555',
    scopes: ['network.read', 'network.manage'],
    act: 'node-agent',
    jti: 'jti_1',
    requestId: 'req_1',
    traceparent: TRACEPARENT,
    iat: 1_800_000_000,
    exp: 1_800_000_060,
}

const otherClaims: WorkloadAssertionClaims = {
    ...claims,
    sub: 'wl_other',
    requestId: 'req_other',
}

function scopeKey(c: WorkloadAssertionClaims): string {
    return `${c.organizationId}|${c.serviceId}|${c.deploymentId}|${c.sub}`
}

function emptySource(): WorkloadUrlsSource {
    return {
        routes: [],
        domainMappings: [],
        domainCertificates: [],
        tlsAssignments: [],
        runtimeBindings: [],
        lanePublications: [],
        hostnames: [],
        sourceErrors: {},
        availability: {
            ingress: 'empty',
            domains: 'empty',
            tls: 'empty',
            bindings: 'empty',
        },
    }
}

function route(
    overrides: Partial<WorkloadRouteSourceRow> = {}
): WorkloadRouteSourceRow {
    return {
        id: 'route-1',
        name: 'web',
        source: 'mapping',
        sourceRef: null,
        port: 8080,
        externalUrl: null,
        protocol: 'http',
        matcher: { hosts: ['api.example.com'], pathPrefix: '/api' },
        tls: 'inherit',
        visibility: 'public',
        enabled: true,
        priority: null,
        createdAt: NOW,
        updatedAt: NOW,
        ...overrides,
    }
}

function mapping(
    overrides: Partial<WorkloadDomainMappingSourceRow> = {}
): WorkloadDomainMappingSourceRow {
    return {
        mappingId: 'mapping-1',
        serviceId: SERVICE,
        subdomain: 'api',
        basePath: '/api',
        mappingIsPrimary: true,
        sslEnabled: true,
        sslProvider: 'letsencrypt',
        domainId: 'domain-1',
        projectId: PROJECT,
        domain: 'example.com',
        verificationStatus: 'verified',
        verificationMethod: 'txt_record',
        dnsRecordChecked: true,
        lastVerificationAttempt: NOW,
        verifiedAt: NOW,
        ...overrides,
    }
}

function domainCert(
    overrides: Partial<WorkloadDomainCertificateSourceRow> = {}
): WorkloadDomainCertificateSourceRow {
    return {
        id: 'cert-probe-1',
        projectDomainId: 'domain-1',
        host: 'shop.example.com',
        status: 'valid',
        issuer: 'Probe CA',
        subject: 'CN=shop.example.com',
        notBefore: new Date('2025-12-01T00:00:00.000Z'),
        notAfter: new Date('2026-06-01T00:00:00.000Z'),
        lastError: null,
        lastCheckedAt: NOW,
        ...overrides,
    }
}

function tlsAssignment(
    overrides: Partial<WorkloadTlsAssignmentSourceRow> = {}
): WorkloadTlsAssignmentSourceRow {
    return {
        assignmentId: 'assign-1',
        hostname: 'api.example.com',
        projectDomainId: 'domain-1',
        assignedAt: NOW,
        certificateId: 'cert-1',
        certificateHost: 'api.example.com',
        domains: ['api.example.com', 'www.example.com'],
        version: 1,
        source: 'acme',
        status: 'active',
        issuer: 'Example CA',
        subject: 'CN=api.example.com',
        notBefore: new Date('2025-12-01T00:00:00.000Z'),
        notAfter: new Date('2026-06-01T00:00:00.000Z'),
        ...overrides,
    }
}

function publication(
    overrides: Partial<WorkloadLanePublicationSourceRow> = {}
): WorkloadLanePublicationSourceRow {
    return {
        id: 'pub-1',
        envKind: 'production',
        lane: 'public',
        document: {
            http: {
                routers: {
                    web: {
                        rule: 'Host(`API.example.com`) && PathPrefix(`/api`)',
                    },
                },
            },
        },
        publishedAt: NOW,
        ...overrides,
    }
}

function binding(
    overrides: Partial<WorkloadRuntimeBindingSourceRow> = {}
): WorkloadRuntimeBindingSourceRow {
    return {
        id: 'binding-1',
        deploymentId: DEPLOYMENT,
        workloadId: claims.sub,
        nodeId: 'node_a',
        status: 'bound',
        boundAt: NOW,
        ...overrides,
    }
}

function hostnameRow(
    overrides: Partial<RuntimeAppHostnameRow> = {}
): RuntimeAppHostnameRow {
    return {
        id: randomUUID(),
        organizationId: claims.organizationId,
        projectId: claims.projectId,
        environmentId: claims.environmentId,
        environment: claims.environment,
        serviceId: claims.serviceId,
        deploymentId: claims.deploymentId,
        workloadId: claims.sub,
        host: 'own.example.com',
        pathPrefix: '/app',
        scheme: 'https',
        status: 'pending_verification',
        verificationToken: 'deployer-verify-token-own.example.com',
        verificationMethod: 'txt_record',
        verificationRecordName: '_deployer-verify.own.example.com',
        verifiedAt: null,
        lastCheckedAt: null,
        lastError: null,
        refusalCode: null,
        dependency: null,
        manualPath: null,
        routeStatus: 'unrouted',
        routeProvider: null,
        routeRef: null,
        routeRefusalCode: null,
        routeDependency: null,
        routeManualPath: null,
        routeAppliedAt: null,
        metadata: {},
        createdAt: NOW,
        updatedAt: NOW,
        ...overrides,
    }
}

type AuditCall = {
    readonly claims: WorkloadAssertionClaims
    readonly action: string
    readonly resourceType: string
    readonly resourceId: string | null
    readonly outcome: 'allowed' | 'denied' | 'failed'
    readonly reason: string | null
    readonly metadata: Record<string, unknown> | null
}

class FakeNetworkRepository implements RuntimeAppNetworkRepositoryShape {
    sources = new Map<string, WorkloadUrlsSource>()
    hostnames: RuntimeAppHostnameRow[] = []
    existingMappings = new Map<string, ExistingDomainMappingRow>()
    audits: AuditCall[] = []
    failStore = false
    sourceCalls: string[] = []

    private inScope(
        c: WorkloadAssertionClaims,
        row: RuntimeAppHostnameRow
    ): boolean {
        return (
            row.organizationId === c.organizationId &&
            row.serviceId === c.serviceId &&
            row.deploymentId === c.deploymentId &&
            row.workloadId === c.sub
        )
    }

    workloadUrlsSource(
        c: WorkloadAssertionClaims
    ): Promise<WorkloadUrlsSource> {
        if (this.failStore) throw new Error('db down')
        this.sourceCalls.push(scopeKey(c))
        const base = emptySource()
        const stored = this.sources.get(scopeKey(c)) ?? base
        return Promise.resolve({
            ...stored,
            hostnames: [
                ...stored.hostnames,
                ...this.hostnames.filter(
                    (row) => this.inScope(c, row) && row.status !== 'removed'
                ),
            ],
        })
    }

    listHostnameRequests(
        c: WorkloadAssertionClaims
    ): Promise<RuntimeAppHostnameRow[]> {
        if (this.failStore) throw new Error('db down')
        return Promise.resolve(
            this.hostnames.filter(
                (row) => this.inScope(c, row) && row.status !== 'removed'
            )
        )
    }

    findHostnameRequest(
        c: WorkloadAssertionClaims,
        requestId: string
    ): Promise<RuntimeAppHostnameRow | null> {
        if (this.failStore) throw new Error('db down')
        return Promise.resolve(
            this.hostnames.find(
                (row) => row.id === requestId && this.inScope(c, row)
            ) ?? null
        )
    }

    findHostnameByHost(
        c: WorkloadAssertionClaims,
        host: string,
        pathPrefix: string
    ): Promise<RuntimeAppHostnameRow | null> {
        if (this.failStore) throw new Error('db down')
        return Promise.resolve(
            this.hostnames.find(
                (row) =>
                    this.inScope(c, row) &&
                    row.host === host &&
                    row.pathPrefix === pathPrefix &&
                    row.status !== 'removed'
            ) ?? null
        )
    }

    insertHostnameRequest(
        input: RuntimeAppHostnameInsert
    ): Promise<RuntimeAppHostnameRow> {
        if (this.failStore) throw new Error('db down')
        const at = input.createdAt ?? new Date()
        const row: RuntimeAppHostnameRow = {
            id: input.id ?? randomUUID(),
            organizationId: input.organizationId,
            projectId: input.projectId ?? null,
            environmentId: input.environmentId ?? null,
            environment: input.environment ?? null,
            serviceId: input.serviceId,
            deploymentId: input.deploymentId,
            workloadId: input.workloadId,
            host: input.host,
            pathPrefix: input.pathPrefix ?? '/',
            scheme: input.scheme ?? 'https',
            status: input.status ?? 'pending_verification',
            verificationToken: input.verificationToken,
            verificationMethod: input.verificationMethod ?? 'txt_record',
            verificationRecordName: input.verificationRecordName,
            verifiedAt: input.verifiedAt ?? null,
            lastCheckedAt: input.lastCheckedAt ?? null,
            lastError: input.lastError ?? null,
            refusalCode: input.refusalCode ?? null,
            dependency: input.dependency ?? null,
            manualPath: input.manualPath ?? null,
            routeStatus: input.routeStatus ?? 'unrouted',
            routeProvider: input.routeProvider ?? null,
            routeRef: input.routeRef ?? null,
            routeRefusalCode: input.routeRefusalCode ?? null,
            routeDependency: input.routeDependency ?? null,
            routeManualPath: input.routeManualPath ?? null,
            routeAppliedAt: input.routeAppliedAt ?? null,
            metadata: input.metadata ?? {},
            createdAt: at,
            updatedAt: input.updatedAt ?? at,
        }
        this.hostnames.push(row)
        return Promise.resolve(row)
    }

    updateHostnameRequest(
        c: WorkloadAssertionClaims,
        requestId: string,
        patch: RuntimeAppHostnamePatch
    ): Promise<RuntimeAppHostnameRow | null> {
        if (this.failStore) throw new Error('db down')
        const index = this.hostnames.findIndex(
            (row) => row.id === requestId && this.inScope(c, row)
        )
        if (index < 0) return Promise.resolve(null)
        const current = this.hostnames[index]
        if (current === undefined) return Promise.resolve(null)
        const next: Record<string, unknown> = {
            ...current,
            updatedAt: patch.updatedAt ?? new Date(),
        }
        for (const [key, value] of Object.entries(patch) as [
            string,
            unknown,
        ][]) {
            if (value !== undefined) next[key] = value
        }
        const updated = next as unknown as RuntimeAppHostnameRow
        this.hostnames[index] = updated
        return Promise.resolve(updated)
    }

    countActiveHostnames(c: WorkloadAssertionClaims): Promise<number> {
        if (this.failStore) throw new Error('db down')
        return Promise.resolve(
            this.hostnames.filter(
                (row) => this.inScope(c, row) && row.status !== 'removed'
            ).length
        )
    }

    countHostnameCreatesSince(
        c: WorkloadAssertionClaims,
        since: Date
    ): Promise<number> {
        if (this.failStore) throw new Error('db down')
        return Promise.resolve(
            this.hostnames.filter(
                (row) =>
                    this.inScope(c, row) &&
                    row.createdAt.getTime() >= since.getTime()
            ).length
        )
    }

    findExistingMappingForHost(
        c: WorkloadAssertionClaims,
        host: string
    ): Promise<ExistingDomainMappingRow | null> {
        if (this.failStore) throw new Error('db down')
        return Promise.resolve(
            this.existingMappings.get(`${c.projectId}|${host}`) ??
                this.existingMappings.get(host) ??
                null
        )
    }

    recordAudit(
        c: WorkloadAssertionClaims,
        action: string,
        resourceType: string,
        resourceId: string | null,
        outcome: 'allowed' | 'denied' | 'failed',
        reason?: string | null,
        metadata?: Record<string, unknown> | null
    ): Promise<void> {
        this.audits.push({
            claims: c,
            action,
            resourceType,
            resourceId,
            outcome,
            reason: reason ?? null,
            metadata: metadata ?? null,
        })
        return Promise.resolve()
    }
}

class FakeDnsResolver implements HostnameDnsResolverShape {
    calls: string[] = []
    handler: (
        name: string
    ) => Effect.Effect<readonly (readonly string[])[], HostnameDnsLookupError> =
        () => Effect.succeed([])

    resolveTxt(name: string) {
        this.calls.push(name)
        return this.handler(name)
    }
}

class FakeRoutePort implements RuntimeAppHostnameRoutePortShape {
    applyCalls: HostnameRouteApplyInput[] = []
    removeCalls: HostnameRouteRemoveInput[] = []
    applyResult: HostnameRouteApplyResult = {
        ok: false,
        refusal: {
            code: HOSTNAME_ROUTE_REFUSAL_CODE,
            dependency: 'project-domain-manager',
            manualPath:
                'Project → Networking → Domains (add the domain and map the subdomain to the service) or fleet ingress controller',
            message:
                'No hostname route provider is configured; the hostname is verified but not routed',
        },
    }
    removeResult: HostnameRouteRemoveResult = { ok: true }

    applyHostnameRoute(input: HostnameRouteApplyInput) {
        this.applyCalls.push(input)
        return Effect.succeed(this.applyResult)
    }

    removeHostnameRoute(input: HostnameRouteRemoveInput) {
        this.removeCalls.push(input)
        return Effect.succeed(this.removeResult)
    }
}

function makeEnv(
    options: {
        readonly state?: FakeNetworkRepository
        readonly now?: Date
        readonly maxPerWorkload?: number
        readonly createRatePerMinute?: number
    } = {}
) {
    const state = options.state ?? new FakeNetworkRepository()
    const dns = new FakeDnsResolver()
    const routePort = new FakeRoutePort()
    const now = options.now ?? NOW
    const service = new RuntimeAppNetworkService.live({
        now: () => now,
        env: {},
        limits: {
            maxPerWorkload: options.maxPerWorkload ?? 20,
            createRatePerMinute: options.createRatePerMinute ?? 10,
        },
    })
    const run = <T>(effect: Effect.Effect<T, unknown, unknown>): Promise<T> =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(RuntimeAppNetworkRepository, state),
                Effect.provideService(HostnameDnsResolver, dns),
                Effect.provideService(RuntimeAppHostnameRoutePort, routePort)
            ) as Effect.Effect<T>
        )
    return { state, dns, routePort, now, service, run }
}

describe('RuntimeAppNetworkService.listUrls', () => {
    it('derives URLs from routes, mappings, external origins and own hostname requests with TLS metadata', async () => {
        const { state, service, run } = makeEnv()
        const source: WorkloadUrlsSource = {
            ...emptySource(),
            routes: [
                route(),
                route({
                    id: 'route-external',
                    name: 'cdn',
                    externalUrl: 'https://cdn.example.com/assets',
                    port: null,
                    protocol: 'http',
                    matcher: {},
                    tls: 'none',
                    visibility: 'private',
                    enabled: true,
                }),
                route({
                    id: 'route-acme',
                    name: 'certless',
                    source: 'deploy',
                    matcher: {
                        hosts: ['certless.example.com'],
                        pathPrefix: '/',
                    },
                    tls: 'acme',
                    visibility: 'private',
                    enabled: true,
                }),
                route({
                    id: 'route-disabled',
                    name: 'disabled',
                    source: 'deploy',
                    matcher: {
                        hosts: ['disabled.example.com'],
                        pathPrefix: '/',
                    },
                    tls: 'inherit',
                    visibility: 'public',
                    enabled: false,
                }),
            ],
            domainMappings: [
                mapping(),
                mapping({
                    mappingId: 'mapping-shop',
                    subdomain: 'shop',
                    basePath: '/v1',
                    domainId: 'domain-shop',
                    domain: 'shop-example.com',
                    verificationStatus: 'verified',
                    verifiedAt: NOW,
                    sslEnabled: true,
                }),
                mapping({
                    mappingId: 'mapping-plain',
                    subdomain: 'plain',
                    basePath: null,
                    domainId: 'domain-plain',
                    domain: 'plain-example.com',
                    verificationStatus: 'pending',
                    verifiedAt: null,
                    sslEnabled: false,
                    sslProvider: 'none',
                }),
            ],
            domainCertificates: [
                domainCert({
                    host: 'shop.shop-example.com',
                    projectDomainId: 'domain-shop',
                    status: 'valid',
                    notAfter: new Date('2026-01-10T00:00:00.000Z'),
                    issuer: 'Probe CA',
                }),
            ],
            tlsAssignments: [tlsAssignment()],
            runtimeBindings: [binding()],
            lanePublications: [publication()],
            hostnames: [],
            availability: {
                ingress: 'available',
                domains: 'available',
                tls: 'available',
                bindings: 'available',
            },
        }
        state.sources.set(scopeKey(claims), source)
        state.hostnames.push(
            hostnameRow(),
            hostnameRow({
                host: 'api.example.com',
                pathPrefix: '/api',
                scheme: 'https',
            }),
            hostnameRow({
                id: 'request-unrouted',
                host: 'unrouted.example.com',
                pathPrefix: '/',
                status: 'verified_unrouted',
                verifiedAt: NOW,
                lastCheckedAt: NOW,
                routeStatus: 'routing_refused',
                routeRefusalCode: HOSTNAME_ROUTE_REFUSAL_CODE,
                routeDependency: 'project-domain-manager',
                routeManualPath: 'manual path',
            })
        )

        const result = await run(service.listUrls(claims))
        expect(result).toMatchObject({
            serviceId: SERVICE,
            deploymentId: DEPLOYMENT,
            environment: 'production',
            organizationId: ORG,
            generatedAt: NOW.toISOString(),
        })
        expect(
            result.sources.map((entry) => [
                entry.source,
                entry.status,
                entry.dependency,
            ])
        ).toEqual([
            ['ingress', 'available', null],
            ['domains', 'available', null],
            ['tls', 'available', null],
            ['bindings', 'available', null],
        ])

        const api = result.urls.find(
            (entry) =>
                entry.source === 'ingress_route' &&
                entry.host === 'api.example.com'
        )
        expect(api).toMatchObject({
            scheme: 'https',
            host: 'api.example.com',
            path: '/api',
            url: 'https://api.example.com/api',
            targetPort: 8080,
            visibility: 'public',
            lane: 'public',
            source: 'ingress_route',
            status: 'active',
            verification: {
                status: 'verified',
                method: 'txt_record',
                checkedAt: NOW.toISOString(),
                verifiedAt: NOW.toISOString(),
                reason: null,
            },
            ownership: {
                routeId: 'route-1',
                projectDomainId: null,
                mappingId: null,
                hostnameRequestId: null,
            },
            tls: {
                enabled: true,
                status: 'valid',
                provider: 'acme',
                issuer: 'Example CA',
                sans: ['api.example.com', 'www.example.com'],
                notBefore: '2025-12-01T00:00:00.000Z',
                notAfter: '2026-06-01T00:00:00.000Z',
                lastCheckedAt: NOW.toISOString(),
                source: 'assignment',
                reason: null,
            },
        })

        const shop = result.urls.find((entry) =>
            entry.id.includes('mapping-shop')
        )
        expect(shop).toMatchObject({
            scheme: 'https',
            host: 'shop.shop-example.com',
            path: '/v1',
            url: 'https://shop.shop-example.com/v1',
            targetPort: null,
            visibility: 'unknown',
            source: 'service_domain_mapping',
            status: 'active',
            verification: {
                status: 'verified',
                method: 'txt_record',
                checkedAt: NOW.toISOString(),
                verifiedAt: NOW.toISOString(),
                reason: null,
            },
            ownership: {
                routeId: null,
                projectDomainId: 'domain-shop',
                mappingId: 'mapping-shop',
                hostnameRequestId: null,
            },
            tls: {
                enabled: true,
                status: 'expiring',
                provider: 'letsencrypt',
                issuer: 'Probe CA',
                sans: ['shop.shop-example.com'],
                notBefore: '2025-12-01T00:00:00.000Z',
                notAfter: '2026-01-10T00:00:00.000Z',
                lastCheckedAt: NOW.toISOString(),
                source: 'domain_probe',
                reason: null,
            },
        })

        const plain = result.urls.find((entry) =>
            entry.id.includes('mapping-plain')
        )
        expect(plain).toMatchObject({
            scheme: 'http',
            host: 'plain.plain-example.com',
            path: '/',
            url: 'http://plain.plain-example.com/',
            source: 'service_domain_mapping',
            status: 'pending',
            verification: {
                status: 'pending',
                method: 'txt_record',
                checkedAt: NOW.toISOString(),
                verifiedAt: null,
                reason: 'domain_verification_pending',
            },
            tls: {
                enabled: false,
                status: 'missing',
                provider: 'none',
                source: 'none',
                reason: 'tls_disabled',
            },
        })

        const external = result.urls.find(
            (entry) => entry.source === 'external_url'
        )
        expect(external).toMatchObject({
            id: 'external_url:route-external',
            scheme: 'https',
            host: 'cdn.example.com',
            path: '/assets',
            url: 'https://cdn.example.com/assets',
            targetPort: null,
            visibility: 'private',
            lane: 'private',
            status: 'active',
            verification: { status: 'unknown', reason: 'external_url' },
            ownership: {
                routeId: 'route-external',
                projectDomainId: null,
                mappingId: null,
                hostnameRequestId: null,
            },
            tls: {
                enabled: false,
                status: 'missing',
                provider: 'none',
                source: 'route',
                reason: 'tls_disabled',
            },
        })

        const acme = result.urls.find(
            (entry) =>
                entry.source === 'ingress_route' &&
                entry.host === 'certless.example.com'
        )
        expect(acme).toMatchObject({
            status: 'active',
            verification: {
                status: 'unknown',
                reason: 'route_verification_unknown',
            },
            tls: {
                enabled: true,
                status: 'pending',
                provider: 'acme',
                source: 'route',
                reason: 'certificate_pending',
            },
        })

        const disabled = result.urls.find(
            (entry) =>
                entry.source === 'ingress_route' &&
                entry.host === 'disabled.example.com'
        )
        expect(disabled).toMatchObject({
            status: 'disabled',
            tls: {
                enabled: true,
                status: 'unknown',
                source: 'route',
                reason: 'certificate_metadata_unavailable',
            },
        })

        const own = result.urls.find(
            (entry) => entry.host === 'own.example.com'
        )
        expect(own).toMatchObject({
            id: expect.stringMatching(/^hostname_request:/),
            scheme: 'https',
            path: '/app',
            url: 'https://own.example.com/app',
            source: 'service_domain_mapping',
            status: 'pending',
            verification: {
                status: 'pending',
                method: 'txt_record',
                checkedAt: null,
                verifiedAt: null,
                reason: null,
            },
            ownership: {
                routeId: null,
                projectDomainId: null,
                mappingId: null,
                hostnameRequestId: expect.any(String),
            },
            tls: {
                enabled: true,
                status: 'unknown',
                source: 'none',
                reason: 'certificate_metadata_unavailable',
            },
        })

        expect(
            result.urls.filter(
                (entry) =>
                    entry.host === 'api.example.com' &&
                    entry.path === '/api' &&
                    entry.source === 'service_domain_mapping'
            )
        ).toHaveLength(1)
        expect(
            result.urls.filter(
                (entry) =>
                    entry.ownership.hostnameRequestId !== null &&
                    entry.host === 'api.example.com'
            )
        ).toHaveLength(0)

        const unrouted = result.urls.find(
            (entry) => entry.host === 'unrouted.example.com'
        )
        expect(unrouted).toMatchObject({
            status: 'pending',
            verification: {
                status: 'verified',
                verifiedAt: NOW.toISOString(),
            },
        })
    })

    it('reports empty and unavailable sources honestly without inventing URLs', async () => {
        const { state, service, run } = makeEnv()
        const empty = await run(service.listUrls(claims))
        expect(empty.urls).toEqual([])
        expect(empty.sources).toEqual([
            {
                source: 'ingress',
                status: 'empty',
                dependency: null,
                manualPath: null,
                reason: null,
            },
            {
                source: 'domains',
                status: 'empty',
                dependency: null,
                manualPath: null,
                reason: null,
            },
            {
                source: 'tls',
                status: 'empty',
                dependency: null,
                manualPath: null,
                reason: null,
            },
            {
                source: 'bindings',
                status: 'empty',
                dependency: null,
                manualPath: null,
                reason: null,
            },
        ])

        state.sources.set(scopeKey(claims), {
            ...emptySource(),
            routes: [route()],
            availability: {
                ingress: 'empty',
                domains: 'unavailable',
                tls: 'unavailable',
                bindings: 'empty',
            },
            sourceErrors: { tls: 'tls_query_failed' },
        })
        const partial = await run(service.listUrls(claims))
        expect(partial.urls).toHaveLength(1)
        expect(partial.urls[0]?.source).toBe('ingress_route')
        expect(partial.sources).toEqual([
            {
                source: 'ingress',
                status: 'empty',
                dependency: null,
                manualPath: null,
                reason: null,
            },
            {
                source: 'domains',
                status: 'unavailable',
                dependency: 'platform-database',
                manualPath: expect.any(String),
                reason: 'source_unavailable',
            },
            {
                source: 'tls',
                status: 'unavailable',
                dependency: 'platform-database',
                manualPath: expect.any(String),
                reason: 'tls_query_failed',
            },
            {
                source: 'bindings',
                status: 'empty',
                dependency: null,
                manualPath: null,
                reason: null,
            },
        ])
    })

    it('maps store failures to 503 runtime_store_unavailable naming platform-database', async () => {
        const { state, service, run } = makeEnv()
        state.failStore = true
        const error = await run(service.listUrls(claims)).catch(
            (cause: unknown) => cause
        )
        expect(error).toMatchObject({
            code: 'UNAVAILABLE',
            statusCode: 503,
            reason: 'runtime_store_unavailable',
            details: { dependency: 'platform-database' },
        })
    })
})

describe('RuntimeAppNetworkService.addHostname', () => {
    it('validates host/path/scheme, audits denials and rejects duplicates', async () => {
        const { state, service, run } = makeEnv()
        const badHost = await run(
            service.addHostname(claims, {
                host: '*.example.com',
                pathPrefix: '/',
                scheme: 'https',
            })
        ).catch((cause: unknown) => cause)
        expect(badHost).toMatchObject({
            code: 'INVALID_ARGUMENT',
            statusCode: 400,
            reason: 'hostname_wildcard',
        })
        expect(state.audits).toContainEqual(
            expect.objectContaining({
                action: 'network.hostname.add',
                outcome: 'denied',
                reason: 'hostname_wildcard',
            })
        )

        const badPath = await run(
            service.addHostname(claims, {
                host: 'api.example.com',
                pathPrefix: '/a/../b',
                scheme: 'https',
            })
        ).catch((cause: unknown) => cause)
        expect(badPath).toMatchObject({
            code: 'INVALID_ARGUMENT',
            reason: 'invalid_path_prefix',
        })

        state.hostnames.push(
            hostnameRow({ host: 'api.example.com', pathPrefix: '/app' })
        )
        const duplicate = await run(
            service.addHostname(claims, {
                host: 'API.example.com',
                pathPrefix: '/app',
                scheme: 'https',
            })
        ).catch((cause: unknown) => cause)
        expect(duplicate).toMatchObject({
            code: 'CONFLICT',
            statusCode: 409,
            reason: 'hostname_exists',
        })
    })

    it('enforces quota and create rate limits with 429 typed errors', async () => {
        const quotaEnv = makeEnv({ maxPerWorkload: 2 })
        quotaEnv.state.hostnames.push(
            hostnameRow({ id: 'a', host: 'a.example.com' }),
            hostnameRow({ id: 'b', host: 'b.example.com' })
        )
        const quota = await quotaEnv
            .run(
                quotaEnv.service.addHostname(claims, {
                    host: 'c.example.com',
                    pathPrefix: '/',
                    scheme: 'https',
                })
            )
            .catch((cause: unknown) => cause)
        expect(quota).toMatchObject({
            code: 'RESOURCE_EXHAUSTED',
            statusCode: 429,
            reason: 'quota_exceeded',
            details: { limit: 2 },
        })

        const rateEnv = makeEnv({ maxPerWorkload: 20, createRatePerMinute: 1 })
        rateEnv.state.hostnames.push(
            hostnameRow({
                id: 'recent',
                host: 'recent.example.com',
                createdAt: new Date(NOW.getTime() - 10_000),
            })
        )
        const rate = await rateEnv
            .run(
                rateEnv.service.addHostname(claims, {
                    host: 'new.example.com',
                    pathPrefix: '/',
                    scheme: 'https',
                })
            )
            .catch((cause: unknown) => cause)
        expect(rate).toMatchObject({
            code: 'RESOURCE_EXHAUSTED',
            statusCode: 429,
            reason: 'rate_limit_exceeded',
            details: { limit: 1 },
        })
    })

    it('persists a pending hostname request with DNS TXT instructions and audit', async () => {
        const { state, service, run } = makeEnv()
        const input: RuntimeAppHostnameAddInput = {
            host: 'API.Example.com',
            pathPrefix: '/app',
            scheme: 'https',
        }
        const result = await run(service.addHostname(claims, input))
        expect(result.request).toMatchObject({
            host: 'api.example.com',
            pathPrefix: '/app',
            scheme: 'https',
            status: 'pending_verification',
            verification: {
                method: 'txt_record',
                recordName: '_deployer-verify.api.example.com',
                recordValue: result.recordValue,
                verifiedAt: null,
                lastCheckedAt: null,
            },
            routing: {
                status: 'unrouted',
                provider: null,
                ref: null,
                refusal: null,
            },
            createdAt: NOW.toISOString(),
            updatedAt: NOW.toISOString(),
        })
        expect(result.recordName).toBe('_deployer-verify.api.example.com')
        expect(result.recordValue).toMatch(
            /^deployer-verify-[0-9a-f]+-api\.example\.com$/
        )
        expect(result.instructions).toContain(result.recordName)
        expect(result.instructions).toContain(result.recordValue)
        expect(result.routingDependency).toBe('project-domain-manager')
        expect(result.routingManualPath).toContain('Networking')
        expect(state.hostnames).toHaveLength(1)
        expect(state.audits).toContainEqual(
            expect.objectContaining({
                action: 'network.hostname.add',
                resourceType: 'network_hostname',
                resourceId: result.request.id,
                outcome: 'allowed',
                metadata: expect.objectContaining({
                    host: 'api.example.com',
                    pathPrefix: '/app',
                    existingMapping: false,
                }),
            })
        )
    })

    it('reuses a verified existing project domain mapping as routed, and keeps unverified mappings pending', async () => {
        const { state, service, run } = makeEnv()
        const verifiedAt = new Date('2025-12-20T00:00:00.000Z')
        state.existingMappings.set('shop.example.com', {
            domainId: 'domain-main',
            domain: 'example.com',
            projectId: PROJECT,
            verificationStatus: 'verified',
            verifiedAt,
            verificationToken: 'domain-token',
            mappingId: 'mapping-123',
            subdomain: 'shop',
            basePath: '/',
            sslEnabled: true,
            sslProvider: 'letsencrypt',
        })
        const verified = await run(
            service.addHostname(claims, {
                host: 'shop.example.com',
                pathPrefix: '/',
                scheme: 'https',
            })
        )
        expect(verified).toMatchObject({
            recordName: '_deployer-verify.example.com',
            recordValue: 'domain-token',
            routingDependency: 'project-domain-manager',
            request: {
                host: 'shop.example.com',
                status: 'verified',
                verification: {
                    recordName: '_deployer-verify.example.com',
                    recordValue: 'domain-token',
                    verifiedAt: verifiedAt.toISOString(),
                    lastCheckedAt: NOW.toISOString(),
                },
                routing: {
                    status: 'routed',
                    provider: 'project-domain',
                    ref: 'mapping-123',
                    refusal: null,
                },
            },
        })
        expect(verified.instructions).toContain('No DNS TXT record is required')
        expect(state.hostnames[0]).toMatchObject({
            status: 'verified',
            routeStatus: 'routed',
            routeProvider: 'project-domain',
            routeRef: 'mapping-123',
            routeAppliedAt: verifiedAt,
        })

        state.existingMappings.set('pending.example.com', {
            domainId: 'domain-pending',
            domain: 'example.com',
            projectId: PROJECT,
            verificationStatus: 'pending',
            verifiedAt: null,
            verificationToken: 'other-token',
            mappingId: null,
            subdomain: null,
            basePath: null,
            sslEnabled: true,
            sslProvider: 'letsencrypt',
        })
        const pending = await run(
            service.addHostname(claims, {
                host: 'pending.example.com',
                pathPrefix: '/',
                scheme: 'https',
            })
        )
        expect(pending).toMatchObject({
            recordName: '_deployer-verify.pending.example.com',
            request: {
                status: 'pending_verification',
                routing: { status: 'unrouted' },
            },
        })
        expect(pending.recordValue).toMatch(/^deployer-verify-/)
        expect(state.audits).toContainEqual(
            expect.objectContaining({
                action: 'network.hostname.add',
                outcome: 'allowed',
                metadata: expect.objectContaining({ existingMapping: true }),
            })
        )
    })
})

describe('RuntimeAppNetworkService.verifyHostname', () => {
    it('404s missing/foreign requests and 412s removed requests', async () => {
        const { state, service, run } = makeEnv()
        const missing = await run(
            service.verifyHostname(
                claims,
                'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
            )
        ).catch((cause: unknown) => cause)
        expect(missing).toMatchObject({
            code: 'NOT_FOUND',
            statusCode: 404,
            reason: 'hostname_request_not_found',
        })

        const row = hostnameRow({ id: 'request-1' })
        state.hostnames.push(row)
        const foreign = await run(
            service.verifyHostname(otherClaims, row.id)
        ).catch((cause: unknown) => cause)
        expect(foreign).toMatchObject({
            code: 'NOT_FOUND',
            reason: 'hostname_request_not_found',
        })

        row.status = 'removed'
        const removed = await run(service.verifyHostname(claims, row.id)).catch(
            (cause: unknown) => cause
        )
        expect(removed).toMatchObject({
            code: 'FAILED_PRECONDITION',
            statusCode: 412,
            reason: 'hostname_removed',
        })
    })

    it('returns honest DNS mismatch/error outcomes without routing', async () => {
        const { state, dns, routePort, service, run } = makeEnv()
        const row = hostnameRow({
            id: 'request-mismatch',
            verificationToken: 'deployer-verify-token',
            verificationRecordName: '_deployer-verify.own.example.com',
        })
        state.hostnames.push(row)

        dns.handler = () => Effect.succeed([['other-token']])
        const mismatch = await run(service.verifyHostname(claims, row.id))
        expect(mismatch.verification).toEqual({
            ok: false,
            reason: 'record_mismatch',
            checkedAt: NOW.toISOString(),
            recordName: '_deployer-verify.own.example.com',
            recordValue: 'deployer-verify-token',
        })
        expect(mismatch.request).toMatchObject({
            status: 'failed',
            verification: {
                lastCheckedAt: NOW.toISOString(),
            },
        })
        expect(state.hostnames[0]).toMatchObject({
            status: 'failed',
            lastError: 'record_mismatch',
            lastCheckedAt: NOW,
        })
        expect(routePort.applyCalls).toHaveLength(0)
        expect(state.audits).toContainEqual(
            expect.objectContaining({
                action: 'network.hostname.verify',
                outcome: 'failed',
                reason: 'record_mismatch',
            })
        )

        const rowEmpty = hostnameRow({
            id: 'request-empty',
            verificationToken: 'deployer-verify-token',
        })
        state.hostnames.push(rowEmpty)
        dns.handler = () => Effect.succeed([])
        const notFound = await run(service.verifyHostname(claims, rowEmpty.id))
        expect(notFound.verification).toMatchObject({
            ok: false,
            reason: 'record_not_found',
        })

        const rowError = hostnameRow({
            id: 'request-error',
            verificationToken: 'deployer-verify-token',
        })
        state.hostnames.push(rowError)
        dns.handler = () => Effect.fail(new HostnameDnsLookupError('ENOTFOUND'))
        const dnsError = await run(service.verifyHostname(claims, rowError.id))
        expect(dnsError.verification).toMatchObject({
            ok: false,
            reason: 'dns_lookup_failed',
        })
        expect(dnsError.request.status).toBe('pending_verification')
        expect(state.hostnames.find((r) => r.id === rowError.id)).toMatchObject(
            {
                status: 'pending_verification',
                lastError: 'ENOTFOUND',
                lastCheckedAt: NOW,
            }
        )
        expect(routePort.applyCalls).toHaveLength(0)
        expect(dns.calls).toContain('_deployer-verify.own.example.com')
    })

    it('marks verified + routed on matching TXT and route provider success', async () => {
        const { state, dns, routePort, service, run } = makeEnv()
        const row = hostnameRow({
            id: 'request-route',
            verificationToken: 'deployer-verify-token',
        })
        state.hostnames.push(row)
        dns.handler = () => Effect.succeed([['deployer-verify-', 'token']])
        routePort.applyResult = {
            ok: true,
            provider: 'fleet-ingress',
            ref: 'router-123',
        }
        const result = await run(service.verifyHostname(claims, row.id))
        expect(result.verification).toEqual({
            ok: true,
            reason: null,
            checkedAt: NOW.toISOString(),
            recordName: '_deployer-verify.own.example.com',
            recordValue: 'deployer-verify-token',
        })
        expect(result.request).toMatchObject({
            status: 'verified',
            verification: {
                verifiedAt: NOW.toISOString(),
                lastCheckedAt: NOW.toISOString(),
            },
            routing: {
                status: 'routed',
                provider: 'fleet-ingress',
                ref: 'router-123',
                refusal: null,
            },
        })
        expect(routePort.applyCalls).toEqual([
            {
                claims,
                recordId: row.id,
                host: 'own.example.com',
                pathPrefix: '/app',
                scheme: 'https',
            },
        ])
        expect(state.hostnames[0]).toMatchObject({
            status: 'verified',
            routeStatus: 'routed',
            routeProvider: 'fleet-ingress',
            routeRef: 'router-123',
            routeAppliedAt: NOW,
            verifiedAt: NOW,
            lastCheckedAt: NOW,
            lastError: null,
        })
        expect(state.audits).toContainEqual(
            expect.objectContaining({
                action: 'network.hostname.verify',
                resourceType: 'network_hostname',
                resourceId: row.id,
                outcome: 'allowed',
                metadata: expect.objectContaining({
                    routeStatus: 'routed',
                    provider: 'fleet-ingress',
                    ref: 'router-123',
                }),
            })
        )
    })

    it('marks verified_unrouted and persists typed route refusal on matching TXT', async () => {
        const { state, dns, routePort, service, run } = makeEnv()
        const row = hostnameRow({
            id: 'request-refused',
            verificationToken: 'deployer-verify-token',
        })
        state.hostnames.push(row)
        dns.handler = () => Effect.succeed([['deployer-verify-token']])

        const result = await run(service.verifyHostname(claims, row.id))
        expect(result.verification).toMatchObject({
            ok: true,
            reason: null,
        })
        expect(result.request).toMatchObject({
            status: 'verified_unrouted',
            verification: { verifiedAt: NOW.toISOString() },
            routing: {
                status: 'routing_refused',
                provider: null,
                ref: null,
                refusal: {
                    code: 'hostname_routing_unavailable',
                    dependency: 'project-domain-manager',
                    manualPath: expect.stringContaining('Networking'),
                    message: expect.stringContaining(
                        'No hostname route provider'
                    ),
                },
            },
        })
        expect(routePort.applyCalls).toHaveLength(1)
        expect(state.hostnames[0]).toMatchObject({
            status: 'verified_unrouted',
            routeStatus: 'routing_refused',
            routeRefusalCode: 'hostname_routing_unavailable',
            routeDependency: 'project-domain-manager',
            routeManualPath: expect.stringContaining('Networking'),
            routeAppliedAt: null,
        })
        expect(state.audits).toContainEqual(
            expect.objectContaining({
                action: 'network.hostname.verify',
                outcome: 'allowed',
                metadata: expect.objectContaining({
                    routeStatus: 'routing_refused',
                    routeRefusalCode: 'hostname_routing_unavailable',
                }),
            })
        )
    })
})

describe('RuntimeAppNetworkService.removeHostname', () => {
    it('404s foreign/missing, is idempotent for removed, and removes unrouted rows directly', async () => {
        const { state, routePort, service, run } = makeEnv()
        const missing = await run(
            service.removeHostname(
                claims,
                'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
            )
        ).catch((cause: unknown) => cause)
        expect(missing).toMatchObject({
            code: 'NOT_FOUND',
            reason: 'hostname_request_not_found',
        })

        const foreignRow = hostnameRow({ id: 'foreign' })
        state.hostnames.push(foreignRow)
        const foreign = await run(
            service.removeHostname(otherClaims, foreignRow.id)
        ).catch((cause: unknown) => cause)
        expect(foreign).toMatchObject({ code: 'NOT_FOUND' })

        const removedRow = hostnameRow({
            id: 'removed',
            status: 'removed',
            routeStatus: 'removed',
        })
        state.hostnames.push(removedRow)
        expect(
            await run(service.removeHostname(claims, removedRow.id))
        ).toEqual({
            removed: true,
        })
        expect(routePort.removeCalls).toHaveLength(0)

        const unrouted = hostnameRow({
            id: 'unrouted',
            status: 'pending_verification',
            routeStatus: 'unrouted',
        })
        state.hostnames.push(unrouted)
        expect(await run(service.removeHostname(claims, unrouted.id))).toEqual({
            removed: true,
        })
        expect(
            state.hostnames.find((row) => row.id === unrouted.id)
        ).toMatchObject({ status: 'removed', routeStatus: 'removed' })
        expect(routePort.removeCalls).toHaveLength(0)
        expect(state.audits).toContainEqual(
            expect.objectContaining({
                action: 'network.hostname.remove',
                resourceId: unrouted.id,
                outcome: 'allowed',
                metadata: expect.objectContaining({
                    previousRouteStatus: 'unrouted',
                    removed: true,
                }),
            })
        )
    })

    it('revokes routed hostnames through the route port and removes the row on success', async () => {
        const { state, routePort, service, run } = makeEnv()
        const routed = hostnameRow({
            id: 'routed',
            status: 'verified',
            routeStatus: 'routed',
            routeProvider: 'fleet-ingress',
            routeRef: 'router-1',
            verifiedAt: NOW,
            routeAppliedAt: NOW,
        })
        state.hostnames.push(routed)
        routePort.removeResult = { ok: true }
        expect(await run(service.removeHostname(claims, routed.id))).toEqual({
            removed: true,
        })
        expect(routePort.removeCalls).toEqual([
            {
                claims,
                recordId: routed.id,
                host: routed.host,
                pathPrefix: routed.pathPrefix,
                scheme: routed.scheme,
                provider: 'fleet-ingress',
                ref: 'router-1',
            },
        ])
        expect(state.hostnames[0]).toMatchObject({
            status: 'removed',
            routeStatus: 'removed',
            routeRefusalCode: null,
            lastError: null,
        })
        expect(state.audits).toContainEqual(
            expect.objectContaining({
                action: 'network.hostname.remove',
                resourceId: routed.id,
                outcome: 'allowed',
                metadata: expect.objectContaining({
                    previousRouteStatus: 'routed',
                    removed: true,
                }),
            })
        )
    })

    it('persists route removal refusal, leaves the row routed and fails with 412', async () => {
        const { state, routePort, service, run } = makeEnv()
        const routed = hostnameRow({
            id: 'routed-refusal',
            status: 'verified',
            routeStatus: 'routed',
            routeProvider: 'fleet-ingress',
            routeRef: 'router-1',
            verifiedAt: NOW,
            routeAppliedAt: NOW,
        })
        state.hostnames.push(routed)
        routePort.removeResult = {
            ok: false,
            refusal: {
                code: HOSTNAME_ROUTE_REFUSAL_CODE,
                dependency: 'fleet-ingress',
                manualPath: 'Remove the route manually',
                message: 'Route provider unavailable',
            },
        }
        const error = await run(
            service.removeHostname(claims, routed.id)
        ).catch((cause: unknown) => cause)
        expect(error).toMatchObject({
            code: 'FAILED_PRECONDITION',
            statusCode: 412,
            reason: 'hostname_routing_unavailable',
            details: {
                refusalCode: 'hostname_routing_unavailable',
                dependency: 'fleet-ingress',
                manualPath: 'Remove the route manually',
            },
        })
        expect(state.hostnames[0]).toMatchObject({
            status: 'verified',
            routeStatus: 'routed',
            routeRefusalCode: 'hostname_routing_unavailable',
            routeDependency: 'fleet-ingress',
            routeManualPath: 'Remove the route manually',
            lastError: 'Route provider unavailable',
        })
        expect(state.audits).toContainEqual(
            expect.objectContaining({
                action: 'network.hostname.remove',
                outcome: 'failed',
                reason: 'hostname_routing_unavailable',
            })
        )
    })
})
