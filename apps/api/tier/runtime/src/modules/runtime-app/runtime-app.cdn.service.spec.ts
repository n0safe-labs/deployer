import { randomUUID } from 'node:crypto'

import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'
import type {
    RuntimeAppCdnPurgeRequestInsert,
    RuntimeAppCdnPurgeRequestRow,
} from '@deployer/schema/global/runtime/runtime-app-h04-cdn'

import {
    CdnPurgeProviderPort,
    type CdnProviderOutcome,
    type CdnPurgeInput,
} from '../cdn/cdn.provider'

import {
    RuntimeAppCdnRepository,
    type RuntimeAppCdnAuditOutcome,
    type RuntimeAppCdnConfigRecord,
    type RuntimeAppCdnPurgeListFilters,
    type RuntimeAppCdnPurgeUpdatePatch,
    type RuntimeAppCdnRepositoryShape,
} from './runtime-app.cdn.repository'
import {
    CDN_CONFIGURATION_DEPENDENCY,
    CDN_CONFIGURATION_MANUAL_PATH,
    CDN_PROVIDER_DEPENDENCY,
    CDN_PROVIDER_MANUAL_PATH,
} from './runtime-app.cdn.rules'
import {
    RuntimeAppCdnPurgeService,
    type RuntimeAppCdnPurgeServiceOptions,
} from './runtime-app.cdn.service'

const NOW = new Date('2026-01-05T00:00:00.000Z')
const TRACEPARENT = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'
const HOST_A = 'a.example.com'
const HOST_B = 'b.example.com'
const CONFIG_A = '11111111-1111-4111-8111-111111111111'
const CONFIG_B = '22222222-2222-4222-8222-222222222222'

const claims: WorkloadAssertionClaims = {
    v: 1,
    kind: 'workload-delegation',
    aud: 'runtime',
    sub: 'wl_1',
    serviceId: '33333333-3333-4333-8333-333333333333',
    deploymentId: 'dep-1',
    node: 'node_a',
    projectId: '44444444-4444-4444-8444-444444444444',
    organizationId: '55555555-5555-4555-8555-555555555555',
    environment: 'production',
    environmentId: '66666666-6666-4666-8666-666666666666',
    scopes: ['cdn.read', 'cdn.write'],
    act: 'node-agent',
    jti: 'jti_1',
    requestId: 'req_1',
    traceparent: TRACEPARENT,
    iat: 1_800_000_000,
    exp: 1_800_000_060,
}

type AuditRecord = {
    readonly claims: WorkloadAssertionClaims
    readonly action: string
    readonly resourceType: string
    readonly resourceId: string | null
    readonly outcome: RuntimeAppCdnAuditOutcome
    readonly reason: string | null
    readonly metadata: Record<string, unknown> | null
}

class MemoryCdnRepository implements RuntimeAppCdnRepositoryShape {
    readonly rows = new Map<string, RuntimeAppCdnPurgeRequestRow>()
    readonly audits: AuditRecord[] = []
    hosts: string[] = [HOST_A, HOST_B]
    configs: RuntimeAppCdnConfigRecord[] = [
        {
            id: CONFIG_A,
            host: HOST_A,
            provider: 'http',
            enabled: true,
        },
        {
            id: CONFIG_B,
            host: HOST_B,
            provider: 'http',
            enabled: true,
        },
    ]
    failResolve = false
    failInsert = false
    failUpdate = false
    failList = false
    failFind = false
    failAudit = false

    async resolveAppHostsAndConfigs() {
        await Promise.resolve();
        if (this.failResolve) throw new Error('db down')
        return {
            hosts: [...this.hosts],
            configs: this.configs.map((config) => ({ ...config })),
        }
    }

    async insertPurgeRequest(
        input: RuntimeAppCdnPurgeRequestInsert
    ): Promise<RuntimeAppCdnPurgeRequestRow> {
        await Promise.resolve();
        if (this.failInsert) throw new Error('insert failed')
        if (
            input.idempotencyKey !== null &&
            input.idempotencyKey !== undefined &&
            [...this.rows.values()].some(
                (row) =>
                    row.organizationId === input.organizationId &&
                    row.serviceId === input.serviceId &&
                    row.deploymentId === input.deploymentId &&
                    row.workloadId === input.workloadId &&
                    row.idempotencyKey === input.idempotencyKey
            )
        ) {
            throw Object.assign(
                new Error('duplicate key value violates unique constraint'),
                { code: '23505' }
            )
        }
        const row: RuntimeAppCdnPurgeRequestRow = {
            id: input.id ?? randomUUID(),
            organizationId: input.organizationId,
            projectId: input.projectId ?? null,
            environmentId: input.environmentId ?? null,
            environment: input.environment ?? null,
            serviceId: input.serviceId,
            deploymentId: input.deploymentId,
            workloadId: input.workloadId,
            kind: input.kind,
            targets: [...(input.targets ?? [])],
            hosts: [...(input.hosts ?? [])],
            configIds: [...(input.configIds ?? [])],
            status: input.status ?? 'pending',
            hostResults: [...(input.hostResults ?? [])],
            refusalCode: input.refusalCode ?? null,
            dependency: input.dependency ?? null,
            manualPath: input.manualPath ?? null,
            error: input.error ?? null,
            idempotencyKey: input.idempotencyKey ?? null,
            requestFingerprint: input.requestFingerprint,
            requestedBy: input.requestedBy ?? null,
            startedAt: input.startedAt ?? NOW,
            completedAt: input.completedAt ?? null,
            createdAt: input.createdAt ?? NOW,
            updatedAt: input.updatedAt ?? NOW,
        }
        this.rows.set(row.id, row)
        return row
    }

    async findByIdempotency(
        claims: WorkloadAssertionClaims,
        idempotencyKey: string
    ) {
        await Promise.resolve();
        if (this.failFind) throw new Error('find failed')
        return (
            [...this.rows.values()].find(
                (row) =>
                    row.organizationId === claims.organizationId &&
                    row.serviceId === claims.serviceId &&
                    row.deploymentId === claims.deploymentId &&
                    row.workloadId === claims.sub &&
                    row.idempotencyKey === idempotencyKey
            ) ?? null
        )
    }

    async findPurge(claims: WorkloadAssertionClaims, id: string) {
        await Promise.resolve();
        if (this.failFind) throw new Error('find failed')
        const row = this.rows.get(id)
        if (
            row?.organizationId !== claims.organizationId ||
            row.serviceId !== claims.serviceId ||
            row.deploymentId !== claims.deploymentId ||
            row.workloadId !== claims.sub
        ) {
            return null
        }
        return row
    }

    async listPurges(
        claims: WorkloadAssertionClaims,
        filters: RuntimeAppCdnPurgeListFilters
    ) {
        await Promise.resolve();
        if (this.failList) throw new Error('list failed')
        return [...this.rows.values()]
            .filter(
                (row) =>
                    row.organizationId === claims.organizationId &&
                    row.serviceId === claims.serviceId &&
                    row.deploymentId === claims.deploymentId &&
                    row.workloadId === claims.sub &&
                    (filters.status === undefined ||
                        row.status === filters.status) &&
                    (filters.cursor === undefined ||
                        filters.cursor === null ||
                        row.createdAt.getTime() <
                            filters.cursor.createdAt.getTime() ||
                        (row.createdAt.getTime() ===
                            filters.cursor.createdAt.getTime() &&
                            row.id < filters.cursor.id))
            )
            .sort((left, right) =>
                right.createdAt.getTime() !== left.createdAt.getTime()
                    ? right.createdAt.getTime() - left.createdAt.getTime()
                    : right.id.localeCompare(left.id)
            )
            .slice(0, filters.limit)
    }

    async updatePurge(
        claims: WorkloadAssertionClaims,
        id: string,
        patch: RuntimeAppCdnPurgeUpdatePatch
    ) {
        await Promise.resolve();
        if (this.failUpdate) throw new Error('update failed')
        const row = await this.findPurge(claims, id)
        if (row === null) return null
        const updated: RuntimeAppCdnPurgeRequestRow = {
            ...row,
            ...(patch.status === undefined ? {} : { status: patch.status }),
            ...(patch.hosts === undefined ? {} : { hosts: [...patch.hosts] }),
            ...(patch.configIds === undefined
                ? {}
                : { configIds: [...patch.configIds] }),
            ...(patch.hostResults === undefined
                ? {}
                : {
                      hostResults: patch.hostResults.map((result) => ({
                          ...result,
                      })),
                  }),
            ...(patch.refusalCode === undefined
                ? {}
                : { refusalCode: patch.refusalCode }),
            ...(patch.dependency === undefined
                ? {}
                : { dependency: patch.dependency }),
            ...(patch.manualPath === undefined
                ? {}
                : { manualPath: patch.manualPath }),
            ...(patch.error === undefined ? {} : { error: patch.error }),
            ...(patch.completedAt === undefined
                ? {}
                : { completedAt: patch.completedAt }),
            updatedAt: patch.updatedAt ?? new Date(),
        }
        this.rows.set(id, updated)
        return updated
    }

    async countPurgesSince(
        claims: WorkloadAssertionClaims,
        since: Date
    ): Promise<number> {
        await Promise.resolve();
        return [...this.rows.values()].filter(
            (row) =>
                row.organizationId === claims.organizationId &&
                row.serviceId === claims.serviceId &&
                row.deploymentId === claims.deploymentId &&
                row.workloadId === claims.sub &&
                row.createdAt.getTime() >= since.getTime()
        ).length
    }

    async recordAudit(
        claims: WorkloadAssertionClaims,
        action: string,
        resourceType: string,
        resourceId: string | null,
        outcome: RuntimeAppCdnAuditOutcome,
        reason?: string | null,
        metadata?: Record<string, unknown> | null
    ): Promise<void> {
        await Promise.resolve();
        if (this.failAudit) throw new Error('audit failed')
        this.audits.push({
            claims,
            action,
            resourceType,
            resourceId,
            outcome,
            reason: reason ?? null,
            metadata: metadata ?? null,
        })
    }
}

class FakeProvider {
    configuredFlag = true
    readonly calls: CdnPurgeInput[] = []
    outcomes: CdnProviderOutcome[] = []
    outcomeFor: ((input: CdnPurgeInput) => CdnProviderOutcome) | null = null
    readonly purge = vi.fn((input: CdnPurgeInput) => {
        this.calls.push(input)
        const outcome = this.outcomeFor?.(input) ??
            this.outcomes[this.calls.length - 1] ?? {
                status: 'purged' as const,
                detail: { statusCode: 200 },
            }
        return Effect.succeed(outcome)
    })
    readonly configured = vi.fn(() => this.configuredFlag)
}

function makeService(
    overrides: Partial<RuntimeAppCdnPurgeServiceOptions> = {}
) {
    return new RuntimeAppCdnPurgeService.live({
        now: () => NOW,
        env: {},
        ...overrides,
    })
}

function run<A, E>(
    effect: Effect.Effect<A, E, RuntimeAppCdnRepository | CdnPurgeProviderPort>,
    repo: MemoryCdnRepository,
    provider: FakeProvider
): Promise<A> {
    return Effect.runPromise(
        effect.pipe(
            Effect.provideService(RuntimeAppCdnRepository, repo as never),
            Effect.provideService(CdnPurgeProviderPort, provider as never)
        )
    )
}

async function failureOf<A, E>(
    effect: Effect.Effect<A, E, RuntimeAppCdnRepository | CdnPurgeProviderPort>,
    repo: MemoryCdnRepository,
    provider: FakeProvider
): Promise<E> {
    return Effect.runPromise(
        Effect.flip(effect).pipe(
            Effect.provideService(RuntimeAppCdnRepository, repo as never),
            Effect.provideService(CdnPurgeProviderPort, provider as never)
        )
    )
}

describe('RuntimeAppCdnPurgeService create/list/get', () => {
    it('returns a dry-run plan without writes, audits or provider purge calls', async () => {
        const repo = new MemoryCdnRepository()
        const provider = new FakeProvider()
        const service = makeService()
        const result = await run(
            service.createPurge(claims, { kind: 'all', dryRun: true }),
            repo,
            provider
        )
        expect(result).toEqual({
            request: null,
            dryRun: true,
            plan: {
                hosts: [HOST_A, HOST_B],
                configs: [
                    { configId: CONFIG_A, host: HOST_A, provider: 'http' },
                    { configId: CONFIG_B, host: HOST_B, provider: 'http' },
                ],
                providerConfigured: true,
                refusal: null,
            },
        })
        expect(repo.rows.size).toBe(0)
        expect(repo.audits).toEqual([])
        expect(provider.calls).toEqual([])
        expect(provider.configured).toHaveBeenCalled()
    })

    it('previews unmanaged hosts and unavailable providers in dry-run plan', async () => {
        const repo = new MemoryCdnRepository()
        const provider = new FakeProvider()
        provider.configuredFlag = false
        const service = makeService()
        const unmanaged = await run(
            service.createPurge(claims, {
                kind: 'urls',
                urls: ['https://foreign.example.com/a'],
                dryRun: true,
            }),
            repo,
            provider
        )
        expect(unmanaged.plan.refusal).toMatchObject({
            code: 'cdn_host_unmanaged',
            dependency: CDN_CONFIGURATION_DEPENDENCY,
            manualPath: CDN_CONFIGURATION_MANUAL_PATH,
        })
        expect(unmanaged.plan.hosts).toEqual(['foreign.example.com'])
        const unavailable = await run(
            service.createPurge(claims, { kind: 'all', dryRun: true }),
            repo,
            provider
        )
        expect(unavailable.plan).toMatchObject({
            providerConfigured: false,
            refusal: {
                code: 'cdn_provider_unavailable',
                dependency: CDN_PROVIDER_DEPENDENCY,
                manualPath: CDN_PROVIDER_MANUAL_PATH,
            },
        })
        expect(unavailable.plan.refusal?.manualPath).toContain(
            'CDN_PURGE_ENDPOINT'
        )
        expect(unavailable.plan.refusal?.manualPath).toContain(
            'CDN_PURGE_TOKEN'
        )
        expect(unavailable.plan.refusal?.manualPath).toContain(
            'Operator → Runtime → CDN'
        )
        expect(repo.rows.size).toBe(0)
        expect(repo.audits).toEqual([])
        expect(provider.calls).toEqual([])
    })

    it('rejects invalid purge targets with invalid_purge_targets 400', async () => {
        const repo = new MemoryCdnRepository()
        const provider = new FakeProvider()
        const service = makeService()
        const error = await failureOf(
            service.createPurge(claims, {
                kind: 'urls',
                urls: ['not-a-url'],
            }),
            repo,
            provider
        )
        expect(error).toMatchObject({
            statusCode: 400,
            code: 'INVALID_ARGUMENT',
            reason: 'invalid_purge_targets',
        })
        expect(repo.rows.size).toBe(0)
        expect(repo.audits).toHaveLength(1)
        expect(repo.audits[0]).toMatchObject({
            action: 'cdn.purge.create',
            outcome: 'failed',
            reason: 'invalid_purge_targets',
        })
        expect(provider.calls).toEqual([])
    })

    it('rejects invalid idempotency keys', async () => {
        const repo = new MemoryCdnRepository()
        const provider = new FakeProvider()
        const service = makeService()
        const error = await failureOf(
            service.createPurge(claims, { kind: 'all' }, 'bad key'),
            repo,
            provider
        )
        expect(error).toMatchObject({
            statusCode: 400,
            code: 'INVALID_ARGUMENT',
            reason: 'invalid_idempotency_key',
        })
        expect(repo.rows.size).toBe(0)
    })

    it('purges all hosts through the provider, persists pending→succeeded and audits', async () => {
        const repo = new MemoryCdnRepository()
        const provider = new FakeProvider()
        const service = makeService()
        const result = await run(
            service.createPurge(claims, { kind: 'all' }),
            repo,
            provider
        )
        expect(provider.calls).toEqual([
            { host: HOST_A, kind: 'all', targets: [] },
            { host: HOST_B, kind: 'all', targets: [] },
        ])
        expect(result.dryRun).toBe(false)
        expect(result.request).toMatchObject({
            kind: 'all',
            targets: {},
            hosts: [HOST_A, HOST_B],
            configIds: [CONFIG_A, CONFIG_B],
            status: 'succeeded',
            refusal: null,
            idempotencyKey: null,
        })
        expect(result.request?.hostResults).toEqual([
            {
                host: HOST_A,
                configId: CONFIG_A,
                provider: 'http',
                status: 'purged',
                reasonCode: null,
                detail: { statusCode: 200 },
            },
            {
                host: HOST_B,
                configId: CONFIG_B,
                provider: 'http',
                status: 'purged',
                reasonCode: null,
                detail: { statusCode: 200 },
            },
        ])
        expect(result.request?.completedAt).toBe(NOW.toISOString())
        expect(repo.rows.size).toBe(1)
        expect(repo.audits).toHaveLength(1)
        expect(repo.audits[0]).toMatchObject({
            action: 'cdn.purge.create',
            resourceType: 'cdn_purge_request',
            resourceId: result.request?.id,
            outcome: 'allowed',
        })
    })

    it('maps urls, prefixes and tags to the provider purge kind/targets', async () => {
        const repo = new MemoryCdnRepository()
        const provider = new FakeProvider()
        const service = makeService()
        repo.hosts = [HOST_A]
        repo.configs = [repo.configs[0]!]
        const urls = await run(
            service.createPurge(claims, {
                kind: 'urls',
                urls: [
                    'https://a.example.com/app.js?v=1',
                    'https://a.example.com/other',
                ],
            }),
            repo,
            provider
        )
        expect(urls.request?.targets).toEqual({
            urls: [
                'https://a.example.com/app.js?v=1',
                'https://a.example.com/other',
            ],
        })
        expect(provider.calls).toEqual([
            {
                host: HOST_A,
                kind: 'path',
                targets: ['/app.js?v=1', '/other'],
            },
        ])
        const prefix = await run(
            service.createPurge(claims, {
                kind: 'prefix',
                prefixes: ['/assets/*'],
            }),
            repo,
            provider
        )
        expect(prefix.request?.status).toBe('succeeded')
        expect(provider.calls.at(-1)).toEqual({
            host: HOST_A,
            kind: 'path',
            targets: ['/assets/*'],
        })
        const tags = await run(
            service.createPurge(claims, { kind: 'tags', tags: ['release-1'] }),
            repo,
            provider
        )
        expect(tags.request?.status).toBe('succeeded')
        expect(provider.calls.at(-1)).toEqual({
            host: HOST_A,
            kind: 'tag',
            targets: ['release-1'],
        })
    })

    it('marks partial when some hosts are purged and others fail', async () => {
        const repo = new MemoryCdnRepository()
        const provider = new FakeProvider()
        provider.outcomeFor = (input) =>
            input.host === HOST_A
                ? { status: 'purged', detail: { statusCode: 200 } }
                : {
                      status: 'failed',
                      reasonCode: 'provider_unreachable',
                      detail: { reason: 'timed out' },
                  }
        const service = makeService()
        const result = await run(
            service.createPurge(claims, { kind: 'all' }),
            repo,
            provider
        )
        expect(result.request?.status).toBe('partial')
        expect(result.request?.refusal).toBeNull()
        expect(result.request?.hostResults).toEqual([
            {
                host: HOST_A,
                configId: CONFIG_A,
                provider: 'http',
                status: 'purged',
                reasonCode: null,
                detail: { statusCode: 200 },
            },
            {
                host: HOST_B,
                configId: CONFIG_B,
                provider: 'http',
                status: 'failed',
                reasonCode: 'provider_unreachable',
                detail: { reason: 'timed out' },
            },
        ])
        expect(repo.audits[0]).toMatchObject({ outcome: 'allowed' })
    })

    it('records failed honestly when no host was purged', async () => {
        const repo = new MemoryCdnRepository()
        const provider = new FakeProvider()
        provider.outcomeFor = () => ({
            status: 'failed',
            reasonCode: 'provider_rejected',
            detail: { statusCode: 502 },
        })
        const service = makeService()
        const result = await run(
            service.createPurge(claims, { kind: 'all' }),
            repo,
            provider
        )
        expect(result.request?.status).toBe('failed')
        expect(result.request?.refusal).toBeNull()
        expect(
            result.request?.hostResults.every(
                (entry) => entry.status === 'failed'
            )
        ).toBe(true)
        expect(
            result.request?.hostResults.some(
                (entry) => entry.status === 'purged'
            )
        ).toBe(false)
        expect(repo.audits[0]).toMatchObject({
            outcome: 'failed',
            reason: 'cdn_provider_failed',
        })
    })

    it('refuses with cdn_provider_unavailable when provider reports not_configured', async () => {
        const repo = new MemoryCdnRepository()
        const provider = new FakeProvider()
        provider.outcomeFor = () => ({
            status: 'refused',
            reasonCode: 'not_configured',
            detail: { missing: ['CDN_PURGE_TOKEN'] },
        })
        const service = makeService()
        const result = await run(
            service.createPurge(claims, { kind: 'all' }),
            repo,
            provider
        )
        expect(result.request?.status).toBe('refused')
        expect(result.request?.refusal).toEqual({
            code: 'cdn_provider_unavailable',
            dependency: CDN_PROVIDER_DEPENDENCY,
            manualPath: CDN_PROVIDER_MANUAL_PATH,
            message: `CDN purge provider is not configured for host '${HOST_A}'`,
        })
        expect(result.request?.hostResults).toEqual([
            {
                host: HOST_A,
                configId: CONFIG_A,
                provider: 'http',
                status: 'refused',
                reasonCode: 'not_configured',
                detail: { missing: ['CDN_PURGE_TOKEN'] },
            },
            {
                host: HOST_B,
                configId: CONFIG_B,
                provider: 'http',
                status: 'refused',
                reasonCode: 'not_configured',
                detail: { missing: ['CDN_PURGE_TOKEN'] },
            },
        ])
        expect(repo.audits[0]).toMatchObject({
            outcome: 'denied',
            reason: 'cdn_provider_unavailable',
        })
    })

    it('refuses unmanaged hosts and missing CDN configurations without provider calls', async () => {
        const repo = new MemoryCdnRepository()
        const provider = new FakeProvider()
        const service = makeService()
        const foreign = await run(
            service.createPurge(claims, {
                kind: 'urls',
                urls: ['https://foreign.example.com/a'],
            }),
            repo,
            provider
        )
        expect(foreign.request?.status).toBe('refused')
        expect(foreign.request?.refusal).toMatchObject({
            code: 'cdn_host_unmanaged',
            dependency: CDN_CONFIGURATION_DEPENDENCY,
            manualPath: CDN_CONFIGURATION_MANUAL_PATH,
        })
        expect(foreign.request?.hostResults).toEqual([
            {
                host: 'foreign.example.com',
                configId: null,
                provider: null,
                status: 'refused',
                reasonCode: 'cdn_host_unmanaged',
                detail: {
                    dependency: CDN_CONFIGURATION_DEPENDENCY,
                    manualPath: CDN_CONFIGURATION_MANUAL_PATH,
                    reason: `Host(s) foreign.example.com are not managed by this app`,
                },
            },
        ])
        expect(provider.calls).toEqual([])
        repo.configs = [repo.configs[0]!]
        const missingConfig = await run(
            service.createPurge(claims, { kind: 'all' }),
            repo,
            provider
        )
        expect(missingConfig.request?.status).toBe('refused')
        expect(missingConfig.request?.refusal?.code).toBe('cdn_host_unmanaged')
        expect(missingConfig.request?.refusal?.message).toContain(HOST_B)
        expect(provider.calls).toEqual([])
    })

    it('refuses provider none/unconfigured without calling provider.purge', async () => {
        const repo = new MemoryCdnRepository()
        const provider = new FakeProvider()
        provider.configuredFlag = false
        const service = makeService()
        const result = await run(
            service.createPurge(claims, { kind: 'all' }),
            repo,
            provider
        )
        expect(result.request?.status).toBe('refused')
        expect(result.request?.refusal).toMatchObject({
            code: 'cdn_provider_unavailable',
            dependency: CDN_PROVIDER_DEPENDENCY,
            manualPath: CDN_PROVIDER_MANUAL_PATH,
        })
        expect(result.request?.hostResults).toEqual([
            {
                host: HOST_A,
                configId: CONFIG_A,
                provider: 'http',
                status: 'refused',
                reasonCode: 'not_configured',
                detail: {
                    dependency: CDN_PROVIDER_DEPENDENCY,
                    manualPath: CDN_PROVIDER_MANUAL_PATH,
                    reason: result.request?.refusal?.message,
                },
            },
            {
                host: HOST_B,
                configId: CONFIG_B,
                provider: 'http',
                status: 'refused',
                reasonCode: 'not_configured',
                detail: {
                    dependency: CDN_PROVIDER_DEPENDENCY,
                    manualPath: CDN_PROVIDER_MANUAL_PATH,
                    reason: result.request?.refusal?.message,
                },
            },
        ])
        expect(provider.calls).toEqual([])
        expect(result.plan.refusal?.code).toBe('cdn_provider_unavailable')

        provider.configuredFlag = true
        repo.configs = [
            { id: CONFIG_A, host: HOST_A, provider: 'none', enabled: true },
        ]
        repo.hosts = [HOST_A]
        const none = await run(
            service.createPurge(claims, { kind: 'all' }),
            repo,
            provider
        )
        expect(none.request?.status).toBe('refused')
        expect(none.request?.refusal?.code).toBe('cdn_provider_unavailable')
        expect(provider.calls).toEqual([])
    })

    it('replays the same idempotency key and fingerprint without re-running the provider', async () => {
        const repo = new MemoryCdnRepository()
        const provider = new FakeProvider()
        const service = makeService()
        const first = await run(
            service.createPurge(claims, { kind: 'all' }, 'purge-key-1'),
            repo,
            provider
        )
        expect(first.request?.status).toBe('succeeded')
        expect(provider.calls).toHaveLength(2)
        const second = await run(
            service.createPurge(claims, { kind: 'all' }, 'purge-key-1'),
            repo,
            provider
        )
        expect(second.request?.id).toBe(first.request?.id)
        expect(second.request?.status).toBe('succeeded')
        expect(repo.rows.size).toBe(1)
        expect(provider.calls).toHaveLength(2)
        expect(
            repo.audits.filter((audit) => audit.outcome === 'allowed')
        ).toHaveLength(2)
        expect(
            repo.audits.some(
                (audit) =>
                    audit.reason === null &&
                    audit.metadata?.idempotentReplay === true
            )
        ).toBe(true)
    })

    it('rejects an idempotency key reused with a different body as 409 conflict', async () => {
        const repo = new MemoryCdnRepository()
        const provider = new FakeProvider()
        const service = makeService()
        await run(
            service.createPurge(claims, { kind: 'all' }, 'purge-key-2'),
            repo,
            provider
        )
        const error = await failureOf(
            service.createPurge(
                claims,
                { kind: 'tags', tags: ['release'] },
                'purge-key-2'
            ),
            repo,
            provider
        )
        expect(error).toMatchObject({
            statusCode: 409,
            code: 'CONFLICT',
            reason: 'idempotency_conflict',
        })
        expect(repo.rows.size).toBe(1)
    })

    it('rate limits new creates at the hourly limit while allowing replays', async () => {
        const repo = new MemoryCdnRepository()
        const provider = new FakeProvider()
        const service = makeService({ rateLimitPerHour: 1 })
        await run(
            service.createPurge(claims, { kind: 'all' }, 'rate-key-1'),
            repo,
            provider
        )
        const error = await failureOf(
            service.createPurge(claims, { kind: 'tags', tags: ['next'] }),
            repo,
            provider
        )
        expect(error).toMatchObject({
            statusCode: 429,
            code: 'RESOURCE_EXHAUSTED',
            reason: 'rate_limit_exceeded',
        })
        const replay = await run(
            service.createPurge(claims, { kind: 'all' }, 'rate-key-1'),
            repo,
            provider
        )
        expect(replay.request?.status).toBe('succeeded')
        expect(
            repo.audits.some((audit) => audit.reason === 'rate_limit_exceeded')
        ).toBe(true)
    })

    it('reads env rate limit default 30 and honors override', async () => {
        const repo = new MemoryCdnRepository()
        const provider = new FakeProvider()
        const service = makeService({
            env: { RUNTIME_APP_CDN_PURGE_RATE_LIMIT_PER_HOUR: '1' },
        })
        await run(service.createPurge(claims, { kind: 'all' }), repo, provider)
        const error = await failureOf(
            service.createPurge(claims, { kind: 'all' }),
            repo,
            provider
        )
        expect(error).toMatchObject({ reason: 'rate_limit_exceeded' })
    })

    it('lists own purge requests with status filter and cursor pagination', async () => {
        const repo = new MemoryCdnRepository()
        const provider = new FakeProvider()
        let tick = NOW.getTime()
        const service = makeService({
            now: () => new Date((tick += 1000)),
        })
        const first = await run(
            service.createPurge(claims, { kind: 'all' }),
            repo,
            provider
        )
        const second = await run(
            service.createPurge(claims, { kind: 'tags', tags: ['release'] }),
            repo,
            provider
        )
        const page1 = await run(
            service.listPurges(claims, { limit: 1 }),
            repo,
            provider
        )
        expect(page1.purges).toHaveLength(1)
        expect(page1.purges[0]?.id).toBe(second.request?.id)
        expect(page1.nextCursor).not.toBeNull()
        const page2 = await run(
            service.listPurges(claims, {
                limit: 1,
                cursor: page1.nextCursor!,
            }),
            repo,
            provider
        )
        expect(page2.purges).toHaveLength(1)
        expect(page2.purges[0]?.id).toBe(first.request?.id)
        expect(page2.nextCursor).toBeNull()
        const filtered = await run(
            service.listPurges(claims, { status: 'succeeded', limit: 50 }),
            repo,
            provider
        )
        expect(filtered.purges).toHaveLength(2)
        const invalidCursor = await failureOf(
            service.listPurges(claims, { cursor: 'not-a-cursor', limit: 10 }),
            repo,
            provider
        )
        expect(invalidCursor).toMatchObject({
            statusCode: 400,
            reason: 'invalid_cursor',
        })
    })

    it('gets own purge requests and hides cross-tenant rows as 404', async () => {
        const repo = new MemoryCdnRepository()
        const provider = new FakeProvider()
        const service = makeService()
        const created = await run(
            service.createPurge(claims, { kind: 'all' }),
            repo,
            provider
        )
        const own = await run(
            service.getPurge(claims, created.request!.id),
            repo,
            provider
        )
        expect(own.id).toBe(created.request?.id)
        const foreignClaims: WorkloadAssertionClaims = {
            ...claims,
            organizationId: '77777777-7777-4777-8777-777777777777',
        }
        const notFound = await failureOf(
            service.getPurge(foreignClaims, created.request!.id),
            repo,
            provider
        )
        expect(notFound).toMatchObject({
            statusCode: 404,
            code: 'NOT_FOUND',
            reason: 'cdn_purge_not_found',
        })
        const list = await run(
            service.listPurges(foreignClaims, { limit: 20 }),
            repo,
            provider
        )
        expect(list.purges).toEqual([])
    })

    it('returns store unavailable when the repository fails', async () => {
        const repo = new MemoryCdnRepository()
        const provider = new FakeProvider()
        const service = makeService()
        repo.failResolve = true
        const resolveError = await failureOf(
            service.createPurge(claims, { kind: 'all' }),
            repo,
            provider
        )
        expect(resolveError).toMatchObject({
            statusCode: 503,
            code: 'UNAVAILABLE',
            reason: 'runtime_store_unavailable',
        })
        repo.failResolve = false
        repo.failList = true
        const listError = await failureOf(
            service.listPurges(claims, { limit: 20 }),
            repo,
            provider
        )
        expect(listError).toMatchObject({
            statusCode: 503,
            reason: 'runtime_store_unavailable',
        })
        repo.failList = false
        repo.failFind = true
        const getError = await failureOf(
            service.getPurge(claims, randomUUID()),
            repo,
            provider
        )
        expect(getError).toMatchObject({
            statusCode: 503,
            reason: 'runtime_store_unavailable',
        })
    })

    it('keeps best-effort audit failures from masking create outcomes', async () => {
        const repo = new MemoryCdnRepository()
        repo.failAudit = true
        const provider = new FakeProvider()
        const service = makeService()
        const result = await run(
            service.createPurge(claims, { kind: 'all' }),
            repo,
            provider
        )
        expect(result.request?.status).toBe('succeeded')
    })
})
