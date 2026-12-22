import '@orpc/effect/extensions/effect'

import { randomUUID } from 'node:crypto'

import { Context, Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'
import {
    WORKLOAD_ASSERTION_HEADER,
    signWorkloadAssertion,
    type WorkloadAssertionInput,
} from '@deployer/runtime-app-contracts'
import type { RuntimeAppHostnameRow } from '@deployer/schema/global/runtime/runtime-app-h04-edge'
import type { RuntimeAppHostnameInsert } from '@deployer/schema/global/runtime/runtime-app-h04-edge'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'

import { RuntimeAppNetworkController } from './runtime-app.network.controller'
import {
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
    type WorkloadUrlsSource,
} from './runtime-app.network.repository'
import { RuntimeAppNetworkService } from './runtime-app.network.service'

const SECRET = 'test-platform-secret'
const NOW = new Date('2026-01-05T00:00:00.000Z')
const NOW_SECONDS = Math.floor(Date.now() / 1000)
const ORG = '44444444-4444-4444-8444-444444444444'
const PROJECT = '33333333-3333-4333-8333-333333333333'
const SERVICE = '11111111-1111-4111-8111-111111111111'
const DEPLOYMENT = '22222222-2222-4222-8222-222222222222'
const TRACEPARENT = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'

const baseInput: WorkloadAssertionInput = {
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
    jti: 'jti_1',
    requestId: 'req_1',
    traceparent: TRACEPARENT,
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

class MemoryNetworkRepository implements RuntimeAppNetworkRepositoryShape {
    source: WorkloadUrlsSource = emptySource()
    hostnames: RuntimeAppHostnameRow[] = []
    audits: unknown[] = []
    failStore = false

    private inScope(
        claims: {
            organizationId: string
            serviceId: string
            deploymentId: string
            sub: string
        },
        row: RuntimeAppHostnameRow
    ): boolean {
        return (
            row.organizationId === claims.organizationId &&
            row.serviceId === claims.serviceId &&
            row.deploymentId === claims.deploymentId &&
            row.workloadId === claims.sub
        )
    }

    workloadUrlsSource(): Promise<WorkloadUrlsSource> {
        if (this.failStore) throw new Error('db down')
        return Promise.resolve(this.source)
    }

    listHostnameRequests(): Promise<RuntimeAppHostnameRow[]> {
        return Promise.resolve(this.hostnames)
    }

    findHostnameRequest(
        claims: {
            organizationId: string
            serviceId: string
            deploymentId: string
            sub: string
        },
        requestId: string
    ): Promise<RuntimeAppHostnameRow | null> {
        if (this.failStore) throw new Error('db down')
        return Promise.resolve(
            this.hostnames.find(
                (row) => row.id === requestId && this.inScope(claims, row)
            ) ?? null
        )
    }

    findHostnameByHost(
        claims: {
            organizationId: string
            serviceId: string
            deploymentId: string
            sub: string
        },
        host: string,
        pathPrefix: string
    ): Promise<RuntimeAppHostnameRow | null> {
        if (this.failStore) throw new Error('db down')
        return Promise.resolve(
            this.hostnames.find(
                (row) =>
                    this.inScope(claims, row) &&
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
        const at = input.createdAt ?? NOW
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
        claims: {
            organizationId: string
            serviceId: string
            deploymentId: string
            sub: string
        },
        requestId: string,
        patch: RuntimeAppHostnamePatch
    ): Promise<RuntimeAppHostnameRow | null> {
        if (this.failStore) throw new Error('db down')
        const index = this.hostnames.findIndex(
            (row) => row.id === requestId && this.inScope(claims, row)
        )
        if (index < 0) return Promise.resolve(null)
        const current = this.hostnames[index]
        if (current === undefined) return Promise.resolve(null)
        const next: Record<string, unknown> = {
            ...current,
            updatedAt: patch.updatedAt ?? NOW,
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

    countActiveHostnames(): Promise<number> {
        return Promise.resolve(
            this.hostnames.filter((row) => row.status !== 'removed').length
        )
    }

    countHostnameCreatesSince(): Promise<number> {
        return Promise.resolve(0)
    }

    findExistingMappingForHost(): Promise<ExistingDomainMappingRow | null> {
        return Promise.resolve(null)
    }

    recordAudit(
        _claims: unknown,
        action: string,
        resourceType: string,
        resourceId: string | null,
        outcome: 'allowed' | 'denied' | 'failed',
        reason?: string | null,
        metadata?: Record<string, unknown> | null
    ): Promise<void> {
        this.audits.push({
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

class MemoryDns implements HostnameDnsResolverShape {
    resolveTxt() {
        return Effect.succeed([
            ['deployer-verify-token'],
        ] as readonly (readonly string[])[])
    }
}

class MemoryRoutePort implements RuntimeAppHostnameRoutePortShape {
    applyCalls: HostnameRouteApplyInput[] = []
    removeCalls: HostnameRouteRemoveInput[] = []
    applyResult: HostnameRouteApplyResult = {
        ok: true,
        provider: 'fleet-ingress',
        ref: 'router-1',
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

function token(overrides: Partial<WorkloadAssertionInput> = {}): string {
    return signWorkloadAssertion(
        SECRET,
        { ...baseInput, ...overrides },
        NOW_SECONDS
    )
}

function makeContext(
    options: {
        readonly token?: string
        readonly repo?: MemoryNetworkRepository
        readonly dns?: MemoryDns
        readonly route?: MemoryRoutePort
    } = {}
) {
    const repo = options.repo ?? new MemoryNetworkRepository()
    const dns = options.dns ?? new MemoryDns()
    const route = options.route ?? new MemoryRoutePort()
    const headers = new Headers()
    if (options.token !== undefined) {
        headers.set(WORKLOAD_ASSERTION_HEADER, options.token)
    }
    const context = {
        request: new Request(
            'http://runtime.test/app/v1/runtime/network/urls',
            { headers }
        ),
        ...effectContext(
            Context.empty().pipe(
                Context.add(PlatformSecret, {
                    get: () => Effect.succeed(SECRET),
                    accepted: () => Effect.succeed([SECRET]),
                }),
                Context.add(RuntimeAppNetworkRepository, repo as never),
                Context.add(HostnameDnsResolver, dns as never),
                Context.add(RuntimeAppHostnameRoutePort, route as never),
                Context.add(
                    RuntimeAppNetworkService,
                    new RuntimeAppNetworkService.live({
                        now: () => NOW,
                        env: {},
                        limits: {
                            maxPerWorkload: 20,
                            createRatePerMinute: 10,
                        },
                    })
                )
            )
        ),
    }
    return { context, repo, dns, route }
}

const controller = new RuntimeAppNetworkController()

describe('RuntimeAppNetworkController domain routes', () => {
    it('enforces authentication and network.read/network.manage scopes', async () => {
        await expect(
            callProcedure(
                controller.networkUrlsList(),
                { query: {} },
                makeContext().context
            )
        ).rejects.toMatchObject({
            code: 'UNAUTHENTICATED',
            data: { statusCode: 401 },
        })

        const manageOnly = makeContext({
            token: token({ scopes: ['network.manage'] }),
        })
        await expect(
            callProcedure(
                controller.networkUrlsList(),
                { query: {} },
                manageOnly.context
            )
        ).rejects.toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { statusCode: 403, details: { reason: 'scope_missing' } },
        })

        const readOnly = makeContext({
            token: token({ scopes: ['network.read'] }),
        })
        await expect(
            callProcedure(
                controller.networkHostnameAdd(),
                {
                    host: 'api.example.com',
                    pathPrefix: '/api',
                    scheme: 'https',
                },
                readOnly.context
            )
        ).rejects.toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { statusCode: 403, details: { reason: 'scope_missing' } },
        })
        await expect(
            callProcedure(
                controller.networkHostnameVerify(),
                { params: { requestId: randomUUID() } },
                readOnly.context
            )
        ).rejects.toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { statusCode: 403 },
        })
        await expect(
            callProcedure(
                controller.networkHostnameRemove(),
                { params: { requestId: randomUUID() } },
                readOnly.context
            )
        ).rejects.toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { statusCode: 403 },
        })
    })

    it('returns the derived URL read model and maps store failures to 503', async () => {
        const ctx = makeContext({ token: token() })
        ctx.repo.source = {
            ...emptySource(),
            routes: [
                {
                    id: 'route-1',
                    name: 'web',
                    source: 'mapping',
                    sourceRef: null,
                    port: 3000,
                    externalUrl: null,
                    protocol: 'http',
                    matcher: { hosts: ['api.example.com'], pathPrefix: '/api' },
                    tls: 'none',
                    visibility: 'public',
                    enabled: true,
                    priority: null,
                    createdAt: NOW,
                    updatedAt: NOW,
                },
            ],
            availability: {
                ingress: 'available',
                domains: 'empty',
                tls: 'empty',
                bindings: 'empty',
            },
        }
        const result = await callProcedure<{
            urls: {
                host: string
                scheme: string
                path: string
                url: string
                source: string
            }[]
            sources: { source: string; status: string }[]
        }>(controller.networkUrlsList(), { query: {} }, ctx.context)
        expect(result.urls).toEqual([
            expect.objectContaining({
                host: 'api.example.com',
                scheme: 'http',
                path: '/api',
                url: 'http://api.example.com/api',
                source: 'ingress_route',
            }),
        ])
        expect(result.sources).toEqual([
            {
                source: 'ingress',
                status: 'available',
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

        ctx.repo.failStore = true
        await expect(
            callProcedure(
                controller.networkUrlsList(),
                { query: {} },
                ctx.context
            )
        ).rejects.toMatchObject({
            code: 'UNAVAILABLE',
            data: {
                statusCode: 503,
                reason: 'runtime_store_unavailable',
                details: { dependency: 'platform-database' },
            },
        })
    })

    it('adds, verifies and removes a hostname through contract procedures', async () => {
        const ctx = makeContext({ token: token() })
        const added = await callProcedure<{
            request: {
                id: string
                host: string
                status: string
                routing: { status: string }
                verification: { recordName: string; recordValue: string }
            }
            recordName: string
            recordValue: string
            routingDependency: string
        }>(
            controller.networkHostnameAdd(),
            { host: 'api.example.com', pathPrefix: '/api', scheme: 'https' },
            ctx.context
        )
        expect(added.request).toMatchObject({
            host: 'api.example.com',
            status: 'pending_verification',
            routing: { status: 'unrouted' },
            verification: {
                recordName: '_deployer-verify.api.example.com',
                recordValue: added.recordValue,
            },
        })
        expect(added.recordName).toBe('_deployer-verify.api.example.com')
        expect(added.recordValue).toMatch(/^deployer-verify-/)
        expect(added.routingDependency).toBe('project-domain-manager')

        // Match the generated token for verification.
        const row = ctx.repo.hostnames[0]!
        ctx.dns.resolveTxt = () =>
            Effect.succeed([
                [row.verificationToken],
            ] as readonly (readonly string[])[])
        const verified = await callProcedure<{
            request: {
                id: string
                status: string
                routing: {
                    status: string
                    provider: string | null
                    ref: string | null
                }
            }
            verification: { ok: boolean; reason: string | null }
        }>(
            controller.networkHostnameVerify(),
            { params: { requestId: added.request.id } },
            ctx.context
        )
        expect(verified.verification).toMatchObject({
            ok: true,
            reason: null,
        })
        expect(verified.request).toMatchObject({
            id: added.request.id,
            status: 'verified',
            routing: {
                status: 'routed',
                provider: 'fleet-ingress',
                ref: 'router-1',
            },
        })
        expect(ctx.route.applyCalls).toHaveLength(1)
        expect(ctx.route.applyCalls[0]).toMatchObject({
            host: 'api.example.com',
            pathPrefix: '/api',
            scheme: 'https',
        })

        const removed = await callProcedure<{ removed: true }>(
            controller.networkHostnameRemove(),
            { params: { requestId: added.request.id } },
            ctx.context
        )
        expect(removed).toEqual({ removed: true })
        expect(ctx.route.removeCalls).toHaveLength(1)

        await expect(
            callProcedure(
                controller.networkHostnameVerify(),
                { params: { requestId: randomUUID() } },
                ctx.context
            )
        ).rejects.toMatchObject({
            code: 'NOT_FOUND',
            data: {
                statusCode: 404,
                reason: 'hostname_request_not_found',
            },
        })

        await expect(
            callProcedure(
                controller.networkHostnameAdd(),
                { host: '*.example.com' },
                ctx.context
            )
        ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    })
})
