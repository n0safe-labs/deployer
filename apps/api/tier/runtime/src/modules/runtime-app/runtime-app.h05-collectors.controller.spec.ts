import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'
import {
    WORKLOAD_ASSERTION_HEADER,
    signWorkloadAssertion,
    type WorkloadAssertionInput,
} from '@deployer/runtime-app-contracts'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'

import {
    RuntimeAppG03ConflictError,
    RuntimeAppG03PreconditionError,
    RuntimeAppG03UnavailableError,
    RuntimeAppG03InvalidArgumentError,
} from './runtime-app.g03.errors'
import { RuntimeAppH05CollectorsController } from './runtime-app.h05-collectors.controller'
import {
    RuntimeAppH05CollectorsRepository,
    type CollectorStateView,
    type MetricHistoryRunView,
    type RuntimeAppH05CollectorsRepositoryShape,
} from './runtime-app.h05-collectors.repository'
import {
    RuntimeAppH05CollectorExecutionPort,
    type CollectorExecutionOutcome,
    type CollectorInspection,
    type RuntimeAppH05CollectorExecutionPortShape,
} from './runtime-app.h05-collectors.rules'
import {
    RuntimeAppH05CollectorsService,
    type RuntimeAppH05CollectorsServiceRequirements,
} from './runtime-app.h05-collectors.service'

const NOW = new Date('2026-12-15T12:00:00.000Z')
const NOW_SECONDS = Math.floor(Date.now() / 1000)
const SECRET = 'test-platform-secret'
const TRACEPARENT = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'
const SERVICE = '22222222-2222-4222-8222-222222222222'
const PROJECT = '33333333-3333-4333-8333-333333333333'
const ORG = '44444444-4444-4444-8444-444444444444'
const ENV_ID = '55555555-5555-4555-8555-555555555555'

const baseInput: WorkloadAssertionInput = {
    aud: 'runtime',
    sub: 'wl_1',
    serviceId: SERVICE,
    deploymentId: 'dep-1',
    node: 'node_a',
    projectId: PROJECT,
    organizationId: ORG,
    environment: 'production',
    environmentId: ENV_ID,
    scopes: ['metrics.read'],
    jti: 'jti_1',
    requestId: 'req_1',
    traceparent: TRACEPARENT,
}

function token(overrides: Partial<WorkloadAssertionInput> = {}): string {
    return signWorkloadAssertion(
        SECRET,
        { ...baseInput, ...overrides },
        NOW_SECONDS
    )
}

class MemoryRepo implements RuntimeAppH05CollectorsRepositoryShape {
    metricHistoryState = null as Awaited<
        ReturnType<
            RuntimeAppH05CollectorsRepositoryShape['getMetricHistoryState']
        >
    >
    metricHistoryRun: MetricHistoryRunView | null = {
        id: 'mh-run-1',
        startedAt: new Date(NOW.getTime() - 60_000),
        finishedAt: new Date(NOW.getTime() - 59_000),
        status: 'succeeded',
        samples: 4,
        rollups: 2,
        prunedRaw: 1,
        prunedRollups: 3,
        error: null,
        refusalReason: null,
        dependency: null,
    }
    states: CollectorStateView[] = []
    runs: {
        id: string
        collectorId: 'kubernetes-logs'
        startedAt: Date
        finishedAt: Date | null
        status: 'refused'
        counts: Record<string, number>
        error: string | null
        refusalReason: string | null
        dependency: string | null
        manualPath: string | null
    }[] = []
    audits: {
        claims: WorkloadAssertionInput
        action: string
        resourceType: string
        resourceId: string | null
        outcome: string
        reason: string | null
        metadata: Record<string, unknown> | null
    }[] = []

    async getMetricHistoryState() {
        await Promise.resolve();
        return this.metricHistoryState
    }
    async getLatestMetricHistoryRun() {
        await Promise.resolve();
        return this.metricHistoryRun
    }
    async listCollectorStates() {
        await Promise.resolve();
        return this.states
    }
    async listLatestCollectorRuns() {
        await Promise.resolve();
        return this.runs as never
    }
    async insertAudit(
        input: Parameters<
            RuntimeAppH05CollectorsRepositoryShape['insertAudit']
        >[0]
    ) {
        await Promise.resolve();
        this.audits.push({
            claims: input.claims,
            action: input.action,
            resourceType: input.resourceType,
            resourceId: input.resourceId,
            outcome: input.outcome,
            reason: input.reason ?? null,
            metadata: input.metadata ?? null,
        })
    }
}

function makeOutcome(
    overrides: Partial<CollectorExecutionOutcome> = {}
): CollectorExecutionOutcome {
    return {
        status: 'succeeded',
        counts: { samples: 2, rollups: 1, pruned: 1 },
        startedAt: NOW.toISOString(),
        finishedAt: NOW.toISOString(),
        error: null,
        refusalReason: null,
        dependency: null,
        manualPath: null,
        leaseConflict: false,
        upstreamFailed: false,
        runId: 'run-1',
        ...overrides,
    }
}

function makePort(
    options: {
        readonly inspections?: Partial<Record<string, CollectorInspection>>
        readonly outcome?: CollectorExecutionOutcome
        readonly fail?: Error
        readonly onTick?: () => void
    } = {}
): RuntimeAppH05CollectorExecutionPortShape {
    const outcome = options.outcome ?? makeOutcome()
    return {
        inspect: (collectorId) =>
            Effect.succeed(
                options.inspections?.[collectorId] ?? {
                    availability: 'available',
                }
            ),
        tickMetricHistory: () =>
            options.fail !== undefined
                ? Effect.fail(options.fail)
                : Effect.sync(() => {
                      options.onTick?.()
                      return outcome
                  }),
        tickProvider: () =>
            options.fail !== undefined
                ? Effect.fail(options.fail)
                : Effect.sync(() => {
                      options.onTick?.()
                      return outcome
                  }),
    }
}

function claims() {
    return {
        ...baseInput,
        v: 1,
        kind: 'workload-delegation',
        act: 'node-agent',
        scopes: ['metrics.read'],
        iat: NOW_SECONDS,
        exp: NOW_SECONDS + 60,
        traceparent: TRACEPARENT,
        sub: 'wl_1',
    } as never
}

function serviceContext(
    repo: MemoryRepo,
    port: RuntimeAppH05CollectorExecutionPortShape
): Context.Context<RuntimeAppH05CollectorsServiceRequirements> {
    return Context.empty()
        .pipe(Context.add(RuntimeAppH05CollectorsRepository, repo))
        .pipe(
            Context.add(RuntimeAppH05CollectorExecutionPort, port)
        ) as Context.Context<RuntimeAppH05CollectorsServiceRequirements>
}

function makeService(
    _repo: MemoryRepo,
    _port: RuntimeAppH05CollectorExecutionPortShape
) {
    return new RuntimeAppH05CollectorsService.live({ now: () => NOW })
}

describe('RuntimeAppH05CollectorsService list', () => {
    it('maps persisted state/runs honestly and marks refused dependencies', async () => {
        const repo = new MemoryRepo()
        repo.states = [
            {
                collectorId: 'kubernetes-logs',
                enabled: true,
                cursor: { sinceTime: NOW.toISOString() },
                checkpoint: null,
                leaseOwner: null,
                leaseExpiresAt: null,
                lastSuccessAt: null,
                lastError: 'No default Kubernetes cluster',
                refusalReason: 'collector_dependency_missing',
                dependency: 'kubernetes-cluster',
                manualPath: 'Runtime -> Runners -> Kubernetes',
            },
        ]
        repo.runs = [
            {
                id: 'kr-1',
                collectorId: 'kubernetes-logs',
                startedAt: NOW,
                finishedAt: NOW,
                status: 'refused',
                counts: { logs: 0, skipped: 0, failed: 0 },
                error: null,
                refusalReason: 'collector_dependency_missing',
                dependency: 'kubernetes-cluster',
                manualPath: 'Runtime -> Runners -> Kubernetes',
            },
        ]
        const port = makePort({
            inspections: {
                'kubernetes-logs': {
                    availability: 'refused',
                    dependency: 'kubernetes-cluster',
                    manualPath: 'Runtime -> Runners -> Kubernetes',
                    refusalReason: 'collector_dependency_missing',
                },
                'nomad-logs': {
                    availability: 'refused',
                    dependency: 'NOMAD_ADDR',
                    manualPath: 'Set NOMAD_ADDR',
                    refusalReason: 'collector_dependency_missing',
                },
            },
        })
        const result = await Effect.runPromise(
            makeService(repo, port)
                .list()
                .pipe(Effect.provide(serviceContext(repo, port)))
        )
        expect(result.generatedAt).toBe(NOW.toISOString())
        expect(result.collectors.map((entry) => entry.id)).toEqual([
            'metric-history',
            'kubernetes-logs',
            'kubernetes-metrics',
            'nomad-logs',
            'nomad-metrics',
        ])
        const history = result.collectors[0]!
        expect(history).toMatchObject({
            provider: 'runtime',
            kind: 'history',
            availability: 'available',
            lastRun: {
                status: 'succeeded',
                counts: { samples: 4, rollups: 2, pruned: 4 },
            },
        })
        const k8sLogs = result.collectors[1]!
        expect(k8sLogs).toMatchObject({
            availability: 'refused',
            dependency: 'kubernetes-cluster',
            manualPath: 'Runtime -> Runners -> Kubernetes',
            refusalReason: 'collector_dependency_missing',
            lastRun: {
                status: 'refused',
                refusalReason: 'collector_dependency_missing',
                dependency: 'kubernetes-cluster',
                counts: { logs: 0, skipped: 0, failed: 0 },
            },
            state: {
                cursor: { sinceTime: NOW.toISOString() },
                lastError: 'No default Kubernetes cluster',
            },
        })
        expect(result.collectors[3]).toMatchObject({
            availability: 'refused',
            dependency: 'NOMAD_ADDR',
        })
        expect(result.collectors[2]).toMatchObject({
            availability: 'available',
            lastRun: null,
        })
    })
})

describe('RuntimeAppH05CollectorsService run', () => {
    it('runs one tick, audits it and returns the updated collector view', async () => {
        const repo = new MemoryRepo()
        const port = makePort({
            outcome: makeOutcome({
                runId: 'mh-run-2',
                counts: { samples: 5, rollups: 2, pruned: 4 },
            }),
            onTick: () => {
                repo.metricHistoryRun = {
                    id: 'mh-run-2',
                    startedAt: NOW,
                    finishedAt: NOW,
                    status: 'succeeded',
                    samples: 5,
                    rollups: 2,
                    prunedRaw: 1,
                    prunedRollups: 3,
                    error: null,
                    refusalReason: null,
                    dependency: null,
                }
            },
        })
        const result = await Effect.runPromise(
            makeService(repo, port)
                .run(claims(), 'metric-history', { at: NOW.toISOString() })
                .pipe(Effect.provide(serviceContext(repo, port)))
        )
        expect(result.run).toMatchObject({
            id: 'mh-run-2',
            status: 'succeeded',
            counts: { samples: 5, rollups: 2, pruned: 4 },
        })
        expect(result.collector).toMatchObject({
            id: 'metric-history',
            lastRun: {
                status: 'succeeded',
                counts: { samples: 5, rollups: 2, pruned: 4 },
            },
        })
        expect(repo.audits).toHaveLength(1)
        expect(repo.audits[0]).toMatchObject({
            action: 'metrics.collector.run',
            resourceType: 'runtime_metric_collector',
            resourceId: 'metric-history',
            outcome: 'allowed',
            metadata: {
                collectorId: 'metric-history',
                status: 'succeeded',
                counts: { samples: 5, rollups: 2, pruned: 4 },
            },
        })
    })

    it('maps dependency refusal to a typed 412 with dependency/manualPath and audits', async () => {
        const repo = new MemoryRepo()
        const port = makePort({
            outcome: makeOutcome({
                status: 'refused',
                counts: { logs: 0, skipped: 0, failed: 0 },
                refusalReason: 'collector_dependency_missing',
                dependency: 'kubernetes-cluster',
                manualPath: 'Runtime -> Runners -> Kubernetes',
                error: 'No cluster',
            }),
        })
        const error = await Effect.runPromise(
            makeService(repo, port)
                .run(claims(), 'kubernetes-logs', {})
                .pipe(Effect.provide(serviceContext(repo, port)))
                .pipe(Effect.flip)
        )
        expect(error).toBeInstanceOf(RuntimeAppG03PreconditionError)
        expect(error).toMatchObject({
            code: 'FAILED_PRECONDITION',
            statusCode: 412,
            reason: 'collector_dependency_missing',
            details: {
                dependency: 'kubernetes-cluster',
                manualPath: 'Runtime -> Runners -> Kubernetes',
            },
        })
        expect(repo.audits[0]).toMatchObject({
            outcome: 'denied',
            reason: 'collector_dependency_missing',
            metadata: { collectorId: 'kubernetes-logs', status: 'refused' },
        })
    })

    it('maps lease conflict to conflict and upstream failure to retryable unavailable', async () => {
        const repo = new MemoryRepo()
        const leasePort = makePort({
            outcome: makeOutcome({
                status: 'skipped',
                counts: {},
                leaseConflict: true,
                runId: null,
            }),
        })
        const leaseError = await Effect.runPromise(
            makeService(repo, leasePort)
                .run(claims(), 'nomad-metrics', {})
                .pipe(Effect.provide(serviceContext(repo, leasePort)))
                .pipe(Effect.flip)
        )
        expect(leaseError).toBeInstanceOf(RuntimeAppG03ConflictError)
        expect(leaseError).toMatchObject({
            code: 'CONFLICT',
            statusCode: 409,
            reason: 'collector_lease_conflict',
        })
        expect(repo.audits.at(-1)).toMatchObject({
            outcome: 'failed',
            reason: 'collector_lease_conflict',
        })

        const upstreamPort = makePort({
            outcome: makeOutcome({
                status: 'failed',
                counts: { logs: 0, skipped: 0, failed: 1 },
                error: 'collector_upstream_failed: http 503',
                upstreamFailed: true,
            }),
        })
        const upstreamError = await Effect.runPromise(
            makeService(repo, upstreamPort)
                .run(claims(), 'nomad-logs', {})
                .pipe(Effect.provide(serviceContext(repo, upstreamPort)))
                .pipe(Effect.flip)
        )
        expect(upstreamError).toBeInstanceOf(RuntimeAppG03UnavailableError)
        expect(upstreamError).toMatchObject({
            code: 'UNAVAILABLE',
            statusCode: 503,
            reason: 'collector_upstream_failed',
            details: { retryable: true },
        })
        expect(repo.audits.at(-1)).toMatchObject({
            outcome: 'failed',
            reason: 'collector_upstream_failed',
        })
    })

    it('validates collector id and run time skew before ticking', async () => {
        const repo = new MemoryRepo()
        const tick = makePort()
        const service = makeService(repo, tick)
        const invalidId = await Effect.runPromise(
            service
                .run(claims(), 'bogus', {})
                .pipe(Effect.provide(serviceContext(repo, tick)))
                .pipe(Effect.flip)
        )
        expect(invalidId).toBeInstanceOf(RuntimeAppG03InvalidArgumentError)
        expect(invalidId).toMatchObject({ reason: 'invalid_collector' })

        const skew = await Effect.runPromise(
            service
                .run(claims(), 'metric-history', {
                    at: new Date(NOW.getTime() - 10 * 60_000).toISOString(),
                })
                .pipe(Effect.provide(serviceContext(repo, tick)))
                .pipe(Effect.flip)
        )
        expect(skew).toBeInstanceOf(RuntimeAppG03InvalidArgumentError)
        expect(skew).toMatchObject({ reason: 'collector_run_time_skew' })
        expect(repo.audits).toHaveLength(0)

        const portFailure = makePort({ fail: new Error('store offline') })
        const failed = await Effect.runPromise(
            service
                .run(claims(), 'metric-history', {})
                .pipe(Effect.provide(serviceContext(repo, portFailure)))
                .pipe(Effect.flip)
        )
        expect(failed).toMatchObject({
            code: 'UNAVAILABLE',
            reason: 'collector_run_failed',
            details: { retryable: true },
        })
    })
})

describe('RuntimeAppH05CollectorsController', () => {
    function controllerContext(options: {
        readonly token?: string
        readonly repo?: MemoryRepo
        readonly port?: RuntimeAppH05CollectorExecutionPortShape
    }) {
        const repo = options.repo ?? new MemoryRepo()
        const port = options.port ?? makePort()
        const headers = new Headers()
        if (options.token !== undefined) {
            headers.set(WORKLOAD_ASSERTION_HEADER, options.token)
        }
        const context = {
            request: new Request(
                'http://runtime.test/app/v1/runtime/metrics/collectors',
                { headers }
            ),
            ...effectContext(
                serviceContext(repo, port).pipe(
                    Context.add(PlatformSecret, {
                        get: () => Effect.succeed(SECRET),
                        accepted: () => Effect.succeed([SECRET]),
                    }),
                    Context.add(
                        RuntimeAppH05CollectorsService,
                        makeService(repo, port)
                    )
                )
            ),
        }
        return { context, repo, port }
    }

    const controller = new RuntimeAppH05CollectorsController()

    it('lists collectors with metrics.read and rejects missing auth/scope', async () => {
        const ok = controllerContext({ token: token() })
        const listed = await callProcedure<{
            collectors: { id: string }[]
            generatedAt: string
        }>(controller.list(), {}, ok.context)
        expect(listed.collectors).toHaveLength(5)
        expect(listed.generatedAt).toBe(NOW.toISOString())

        const unauth = await callProcedure(
            controller.list(),
            {},
            controllerContext({}).context
        ).catch((error: unknown) => error)
        expect(unauth).toMatchObject({
            code: 'UNAUTHENTICATED',
            data: { statusCode: 401 },
        })

        const readOnly = controllerContext({ token: token() })
        const denied = await callProcedure(
            controller.run(),
            {
                params: { collectorId: 'metric-history' },
                body: {},
            },
            readOnly.context
        ).catch((error: unknown) => error)
        expect(denied).toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { statusCode: 403, details: { reason: 'scope_missing' } },
        })
        expect(readOnly.repo.audits).toHaveLength(0)
    })
})
