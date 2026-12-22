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
import type {
    RuntimeAppCdnPurgeRequestInsert,
    RuntimeAppCdnPurgeRequestRow,
} from '@deployer/schema/global/runtime/runtime-app-h04-cdn'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'

import {
    CdnPurgeProviderPort,
    type CdnProviderOutcome,
    type CdnPurgeInput,
} from '../cdn/cdn.provider'

import { RuntimeAppCdnPurgeController } from './runtime-app.cdn.controller'
import {
    RuntimeAppCdnRepository,
    type RuntimeAppCdnAuditOutcome,
    type RuntimeAppCdnPurgeListFilters,
    type RuntimeAppCdnPurgeUpdatePatch,
    type RuntimeAppCdnRepositoryShape,
} from './runtime-app.cdn.repository'
import { RuntimeAppCdnPurgeService } from './runtime-app.cdn.service'

const SECRET = 'test-platform-secret'
const NOW = new Date('2026-01-05T00:00:00.000Z')
const NOW_SECONDS = Math.floor(Date.now() / 1000)
const HOST = 'www.example.com'
const CONFIG_ID = '11111111-1111-4111-8111-111111111111'
const TRACEPARENT = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'

const baseInput: WorkloadAssertionInput = {
    aud: 'runtime',
    sub: 'wl_1',
    serviceId: '22222222-2222-4222-8222-222222222222',
    deploymentId: 'dep-1',
    node: 'node_a',
    projectId: '33333333-3333-4333-8333-333333333333',
    organizationId: '44444444-4444-4444-8444-444444444444',
    environment: 'production',
    environmentId: '55555555-5555-4555-8555-555555555555',
    scopes: ['cdn.read', 'cdn.write'],
    jti: 'jti_1',
    requestId: 'req_1',
    traceparent: TRACEPARENT,
}

class MemoryRepo implements RuntimeAppCdnRepositoryShape {
    readonly rows = new Map<string, RuntimeAppCdnPurgeRequestRow>()
    readonly audits: unknown[] = []

    resolveAppHostsAndConfigs() {
        return Promise.resolve({
            hosts: [HOST],
            configs: [
                {
                    id: CONFIG_ID,
                    host: HOST,
                    provider: 'http' as const,
                    enabled: true,
                },
            ],
        })
    }

    insertPurgeRequest(
        input: RuntimeAppCdnPurgeRequestInsert
    ): Promise<RuntimeAppCdnPurgeRequestRow> {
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
        return Promise.resolve(row)
    }

    findByIdempotency(
        claims: {
            organizationId: string
            serviceId: string
            deploymentId: string
            sub: string
        },
        key: string
    ) {
        return Promise.resolve(
            [...this.rows.values()].find(
                (row) =>
                    row.organizationId === claims.organizationId &&
                    row.serviceId === claims.serviceId &&
                    row.deploymentId === claims.deploymentId &&
                    row.workloadId === claims.sub &&
                    row.idempotencyKey === key
            ) ?? null
        )
    }

    findPurge(
        claims: {
            organizationId: string
            serviceId: string
            deploymentId: string
            sub: string
        },
        id: string
    ) {
        const row = this.rows.get(id)
        if (
            row?.organizationId !== claims.organizationId ||
            row.serviceId !== claims.serviceId ||
            row.deploymentId !== claims.deploymentId ||
            row.workloadId !== claims.sub
        ) {
            return Promise.resolve(null)
        }
        return Promise.resolve(row)
    }

    listPurges(
        claims: {
            organizationId: string
            serviceId: string
            deploymentId: string
            sub: string
        },
        filters: RuntimeAppCdnPurgeListFilters
    ) {
        return Promise.resolve(
            [...this.rows.values()]
                .filter(
                    (row) =>
                        row.organizationId === claims.organizationId &&
                        row.serviceId === claims.serviceId &&
                        row.deploymentId === claims.deploymentId &&
                        row.workloadId === claims.sub &&
                        (filters.status === undefined ||
                            row.status === filters.status)
                )
                .sort((left, right) =>
                    right.createdAt.getTime() !== left.createdAt.getTime()
                        ? right.createdAt.getTime() - left.createdAt.getTime()
                        : right.id.localeCompare(left.id)
                )
                .slice(0, filters.limit)
        )
    }

    updatePurge(
        claims: {
            organizationId: string
            serviceId: string
            deploymentId: string
            sub: string
        },
        id: string,
        patch: RuntimeAppCdnPurgeUpdatePatch
    ) {
        const row = this.rows.get(id)
        if (
            row?.organizationId !== claims.organizationId ||
            row.serviceId !== claims.serviceId ||
            row.deploymentId !== claims.deploymentId ||
            row.workloadId !== claims.sub
        ) {
            return Promise.resolve(null)
        }
        const updated: RuntimeAppCdnPurgeRequestRow = {
            ...row,
            ...(patch.status === undefined ? {} : { status: patch.status }),
            ...(patch.hosts === undefined ? {} : { hosts: [...patch.hosts] }),
            ...(patch.configIds === undefined
                ? {}
                : { configIds: [...patch.configIds] }),
            ...(patch.hostResults === undefined
                ? {}
                : { hostResults: [...patch.hostResults] }),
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
            updatedAt: patch.updatedAt ?? NOW,
        }
        this.rows.set(id, updated)
        return Promise.resolve(updated)
    }

    countPurgesSince() {
        return Promise.resolve(this.rows.size)
    }

    recordAudit(
        claims: unknown,
        action: string,
        resourceType: string,
        resourceId: string | null,
        outcome: RuntimeAppCdnAuditOutcome,
        reason?: string | null,
        metadata?: Record<string, unknown> | null
    ) {
        this.audits.push({
            claims,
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

class FakeProvider {
    configuredFlag = true
    readonly calls: CdnPurgeInput[] = []
    nextOutcome: CdnProviderOutcome = {
        status: 'purged',
        detail: { statusCode: 200 },
    }

    configured(): boolean {
        return this.configuredFlag
    }

    purge(input: CdnPurgeInput): Effect.Effect<CdnProviderOutcome> {
        this.calls.push(input)
        return Effect.succeed(this.nextOutcome)
    }
}

function makeProvider(): FakeProvider {
    return new FakeProvider()
}

function makeContext(options: {
    readonly token?: string
    readonly headers?: Record<string, string>
    readonly repo?: MemoryRepo
    readonly provider?: FakeProvider
    readonly rateLimitPerHour?: number
}) {
    const repo = options.repo ?? new MemoryRepo()
    const provider = options.provider ?? makeProvider()
    const headers = new Headers(options.headers)
    if (options.token !== undefined) {
        headers.set(WORKLOAD_ASSERTION_HEADER, options.token)
    }
    const context = {
        request: new Request('http://runtime.test/app/v1/runtime/cdn/purges', {
            headers,
        }),
        ...effectContext(
            Context.empty().pipe(
                Context.add(PlatformSecret, {
                    get: () => Effect.succeed(SECRET),
                    accepted: () => Effect.succeed([SECRET]),
                }),
                Context.add(RuntimeAppCdnRepository, repo as never),
                Context.add(CdnPurgeProviderPort, provider as never),
                Context.add(
                    RuntimeAppCdnPurgeService,
                    new RuntimeAppCdnPurgeService.live({
                        now: () => NOW,
                        rateLimitPerHour: options.rateLimitPerHour ?? 30,
                        env: {},
                    })
                )
            )
        ),
    }
    return { context, repo, provider }
}

function token(overrides: Partial<WorkloadAssertionInput> = {}): string {
    return signWorkloadAssertion(
        SECRET,
        { ...baseInput, ...overrides },
        NOW_SECONDS
    )
}

const controller = new RuntimeAppCdnPurgeController()

describe('RuntimeAppCdnPurgeController domain routes', () => {
    it('rejects missing authentication and missing cdn scopes', async () => {
        await expect(
            callProcedure(
                controller.list(),
                { query: {} },
                makeContext({}).context
            )
        ).rejects.toMatchObject({
            code: 'UNAUTHENTICATED',
            data: { statusCode: 401 },
        })

        const readOnly = makeContext({
            token: token({ scopes: ['cdn.read'] }),
        })
        await expect(
            callProcedure(
                controller.create(),
                { kind: 'all' },
                readOnly.context
            )
        ).rejects.toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { statusCode: 403, details: { reason: 'scope_missing' } },
        })

        const writeOnly = makeContext({
            token: token({ scopes: ['cdn.write'] }),
        })
        await expect(
            callProcedure(controller.list(), { query: {} }, writeOnly.context)
        ).rejects.toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { statusCode: 403, details: { reason: 'scope_missing' } },
        })
        await expect(
            callProcedure(
                controller.get(),
                { params: { purgeId: randomUUID() } },
                writeOnly.context
            )
        ).rejects.toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { statusCode: 403 },
        })
    })

    it('creates, replays by Idempotency-Key header, lists and gets purge requests', async () => {
        const ctx = makeContext({ token: token() })
        const created = await callProcedure<{
            request: { id: string; status: string }
            dryRun: boolean
            plan: { hosts: string[] }
        }>(controller.create(), { kind: 'all' }, ctx.context)
        expect(created.dryRun).toBe(false)
        expect(created.request.status).toBe('succeeded')
        expect(created.plan.hosts).toEqual([HOST])
        expect(ctx.repo.rows.size).toBe(1)

        const replayCtx = makeContext({
            token: token(),
            repo: ctx.repo,
            provider: ctx.provider,
            headers: { 'Idempotency-Key': 'controller-key-1' },
        })
        const first = await callProcedure<{
            request: { id: string; status: string }
        }>(
            controller.create(),
            { kind: 'tags', tags: ['release'] },
            replayCtx.context
        )
        expect(first.request.status).toBe('succeeded')
        const replay = await callProcedure<{
            request: { id: string; status: string }
        }>(
            controller.create(),
            { kind: 'tags', tags: ['release'] },
            replayCtx.context
        )
        expect(replay.request.id).toBe(first.request.id)
        expect(ctx.repo.rows.size).toBe(2)

        const dryRun = await callProcedure<{
            request: null
            dryRun: boolean
            plan: { refusal: unknown }
        }>(controller.create(), { kind: 'all', dryRun: true }, ctx.context)
        expect(dryRun.request).toBeNull()
        expect(dryRun.dryRun).toBe(true)
        expect(dryRun.plan.refusal).toBeNull()

        const list = await callProcedure<{
            purges: { id: string }[]
            nextCursor: string | null
            generatedAt: string
        }>(controller.list(), { query: { limit: 10 } }, ctx.context)
        expect(list.purges).toHaveLength(2)
        expect(list.nextCursor).toBeNull()
        expect(list.generatedAt).toBe(NOW.toISOString())

        const got = await callProcedure<{ id: string; status: string }>(
            controller.get(),
            { params: { purgeId: created.request.id } },
            ctx.context
        )
        expect(got).toMatchObject({
            id: created.request.id,
            status: 'succeeded',
        })
    })

    it('maps validation, idempotency conflict, rate limit and not-found errors', async () => {
        const ctx = makeContext({ token: token() })
        const invalid = await callProcedure(
            controller.create(),
            { kind: 'urls', urls: ['not-a-url'] },
            ctx.context
        ).catch((error: unknown) => error)
        expect(invalid).toMatchObject({
            code: 'INVALID_ARGUMENT',
            data: {
                statusCode: 400,
                reason: 'invalid_purge_targets',
                requestId: 'req_1',
            },
        })

        const conflictCtx = makeContext({
            token: token(),
            headers: { 'idempotency-key': 'conflict-key' },
        })
        await callProcedure(
            controller.create(),
            { kind: 'all' },
            conflictCtx.context
        )
        const conflict = await callProcedure(
            controller.create(),
            { kind: 'tags', tags: ['other'] },
            conflictCtx.context
        ).catch((error: unknown) => error)
        expect(conflict).toMatchObject({
            code: 'CONFLICT',
            data: { statusCode: 409, reason: 'idempotency_conflict' },
        })

        const limitedCtx = makeContext({
            token: token(),
            rateLimitPerHour: 1,
        })
        await callProcedure(
            controller.create(),
            { kind: 'all' },
            limitedCtx.context
        )
        const limited = await callProcedure(
            controller.create(),
            { kind: 'all' },
            limitedCtx.context
        ).catch((error: unknown) => error)
        expect(limited).toMatchObject({
            code: 'RESOURCE_EXHAUSTED',
            data: { statusCode: 429, reason: 'rate_limit_exceeded' },
        })

        const foreign = makeContext({
            token: token({
                organizationId: '99999999-9999-4999-8999-999999999999',
            }),
            repo: ctx.repo,
        })
        const notFound = await callProcedure(
            controller.get(),
            { params: { purgeId: randomUUID() } },
            foreign.context
        ).catch((error: unknown) => error)
        expect(notFound).toMatchObject({
            code: 'NOT_FOUND',
            data: {
                statusCode: 404,
                reason: 'cdn_purge_not_found',
                requestId: 'req_1',
            },
        })
    })

    it('returns persisted refused and failed outcomes honestly through the contract', async () => {
        const provider = makeProvider()
        provider.nextOutcome = {
            status: 'refused',
            reasonCode: 'not_configured',
            detail: { missing: ['CDN_PURGE_TOKEN'] },
        }
        const refusedCtx = makeContext({ token: token(), provider })
        const refused = await callProcedure<{
            request: {
                status: string
                refusal: {
                    code: string
                    dependency: string
                    manualPath: string
                } | null
            }
            plan: { refusal: { code: string } | null }
        }>(controller.create(), { kind: 'all' }, refusedCtx.context)
        expect(refused.request.status).toBe('refused')
        expect(refused.request.refusal).toMatchObject({
            code: 'cdn_provider_unavailable',
            dependency: 'cdn-purge-provider',
        })
        expect(refused.plan.refusal).toBeNull()

        const failedProvider = makeProvider()
        failedProvider.nextOutcome = {
            status: 'failed',
            reasonCode: 'provider_unreachable',
            detail: {},
        }
        const failedCtx = makeContext({
            token: token(),
            provider: failedProvider,
        })
        const failed = await callProcedure<{
            request: { status: string; hostResults: { status: string }[] }
        }>(controller.create(), { kind: 'all' }, failedCtx.context)
        expect(failed.request.status).toBe('failed')
        expect(
            failed.request.hostResults.every(
                (entry) => entry.status === 'failed'
            )
        ).toBe(true)
    })
})
