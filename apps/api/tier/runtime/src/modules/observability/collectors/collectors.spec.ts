import { Context, Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import type { NewRuntimeLogRow } from '@deployer/schema/global/runtime/logs'
import type { NewServiceMetricSampleRow } from '@deployer/schema/global/runtime/metric-sample'

import {
    KubernetesCollectorAdapter,
    NomadCollectorAdapter,
    type KubernetesCollectorAdapterShape,
    type NomadCollectorAdapterShape,
} from './collectors.adapters'
import {
    CollectorRepository,
    type CollectorRepositoryShape,
    type CollectorRunFinish,
    type CollectorRunRecord,
    type CollectorStateRecord,
} from './collectors.repository'
import {
    COLLECTOR_DEPENDENCY_MISSING,
    COLLECTOR_LEASE_CONFLICT,
    collectorLogFingerprint,
    collectorSeriesKey,
    isStaleReading,
    parseCollectorLogLines,
    parseCpuMillicores,
    parseKubernetesPodMetricsItems,
    parseKubernetesQuantity,
    parseMemoryBytes,
    parseNomadAllocationStats,
    resolveCollectorTenant,
    resolveRuntimeCollectorsConfig,
    tenantLabelsOf,
} from './collectors.rules'
import {
    RuntimeCollectorsService,
    type CollectorTickOutcome,
} from './collectors.service'
import {
    RuntimeMetricCollectorsWorker,
    type RuntimeMetricCollectorsWorkerTickResult,
} from './collectors.worker'

const NOW = new Date('2026-12-15T12:00:00.000Z')
const SERVICE = '11111111-1111-4111-8111-111111111111'
const PROJECT = '22222222-2222-4222-8222-222222222222'
const DEPLOYMENT = '33333333-3333-4333-8333-333333333333'
const ORG = 'org-1'

class MemoryCollectorRepository implements CollectorRepositoryShape {
    states = new Map<string, CollectorStateRecord>()
    runs: CollectorRunRecord[] = []
    logs: NewRuntimeLogRow[] = []
    metrics: NewServiceMetricSampleRow[] = []
    services = new Map<
        string,
        { id: string; organizationId: string; projectId: string; name?: string }
    >([
        [
            SERVICE,
            {
                id: SERVICE,
                organizationId: ORG,
                projectId: PROJECT,
                name: 'api',
            },
        ],
    ])
    insertLogsCalls = 0
    insertMetricsCalls = 0

    private stateOf(collectorId: string): CollectorStateRecord {
        const existing = this.states.get(collectorId)
        if (existing !== undefined) return existing
        const [provider, kind] = collectorId.startsWith('kubernetes')
            ? ([
                  'kubernetes',
                  collectorId.endsWith('logs') ? 'logs' : 'metrics',
              ] as const)
            : ([
                  'nomad',
                  collectorId.endsWith('logs') ? 'logs' : 'metrics',
              ] as const)
        const created: CollectorStateRecord = {
            collectorId: collectorId as CollectorStateRecord['collectorId'],
            provider: provider,
            kind: kind,
            enabled: true,
            leaseOwner: null,
            leaseExpiresAt: null,
            cursor: null,
            checkpoint: null,
            lastStartedAt: null,
            lastFinishedAt: null,
            lastSuccessAt: null,
            lastError: null,
            refusalReason: null,
            dependency: null,
            manualPath: null,
            updatedAt: new Date(0),
        }
        this.states.set(collectorId, created)
        return created
    }

    listStates(): Promise<CollectorStateRecord[]> {
        return Promise.resolve([...this.states.values()])
    }

    getState(collectorId: string): Promise<CollectorStateRecord> {
        return Promise.resolve(this.stateOf(collectorId))
    }

    latestRun(collectorId: string): Promise<CollectorRunRecord | null> {
        return Promise.resolve(
            [...this.runs]
                .reverse()
                .find((run) => run.collectorId === collectorId) ?? null
        )
    }

    listLatestRuns(): Promise<CollectorRunRecord[]> {
        return Promise.resolve([...this.runs].reverse())
    }

    claimLease(input: {
        collectorId: string
        owner: string
        now: Date
        leaseMs: number
    }): Promise<boolean> {
        const state = this.stateOf(input.collectorId)
        if (
            state.leaseOwner !== null &&
            state.leaseExpiresAt !== null &&
            state.leaseExpiresAt.getTime() > input.now.getTime()
        ) {
            return Promise.resolve(false)
        }
        this.states.set(input.collectorId, {
            ...state,
            leaseOwner: input.owner,
            leaseExpiresAt: new Date(input.now.getTime() + input.leaseMs),
        })
        return Promise.resolve(true)
    }

    releaseLease(input: {
        collectorId: string
        owner: string
        now: Date
    }): Promise<boolean> {
        const state = this.stateOf(input.collectorId)
        if (state.leaseOwner !== input.owner) return Promise.resolve(false)
        this.states.set(input.collectorId, {
            ...state,
            leaseOwner: null,
            leaseExpiresAt: null,
            updatedAt: input.now,
        })
        return Promise.resolve(true)
    }

    beginRun(input: {
        collectorId: string
        owner: string
        startedAt: Date
    }): Promise<boolean> {
        const state = this.stateOf(input.collectorId)
        this.states.set(input.collectorId, {
            ...state,
            lastStartedAt: input.startedAt,
            updatedAt: input.startedAt,
        })
        return Promise.resolve(true)
    }

    saveCursor(input: {
        collectorId: string
        owner: string
        cursor: Record<string, unknown>
        now: Date
    }): Promise<boolean> {
        const state = this.stateOf(input.collectorId)
        this.states.set(input.collectorId, {
            ...state,
            cursor: input.cursor,
            checkpoint: input.cursor,
            updatedAt: input.now,
        })
        return Promise.resolve(true)
    }

    finishRun(input: CollectorRunFinish): Promise<CollectorRunRecord> {
        const row: CollectorRunRecord = {
            id: `run-${String(this.runs.length + 1)}`,
            collectorId: input.collectorId,
            provider: input.provider,
            kind: input.kind,
            startedAt: input.startedAt,
            finishedAt: input.finishedAt,
            status: input.status,
            counts: input.counts,
            error: input.error ?? null,
            refusalReason: input.refusalReason ?? null,
            dependency: input.dependency ?? null,
            manualPath: input.manualPath ?? null,
            leaseOwner: input.owner,
            createdAt: input.finishedAt,
        }
        this.runs.push(row)
        const state = this.stateOf(input.collectorId)
        const refused = input.status === 'refused'
        this.states.set(input.collectorId, {
            ...state,
            lastFinishedAt: input.finishedAt,
            lastSuccessAt:
                input.status === 'succeeded'
                    ? input.finishedAt
                    : state.lastSuccessAt,
            lastError:
                input.status === 'succeeded'
                    ? null
                    : (input.error ?? input.refusalReason ?? input.status),
            refusalReason: refused
                ? (input.refusalReason ?? COLLECTOR_DEPENDENCY_MISSING)
                : null,
            dependency: refused ? (input.dependency ?? null) : null,
            manualPath: refused ? (input.manualPath ?? null) : null,
            updatedAt: input.finishedAt,
        })
        return Promise.resolve(row)
    }

    resolveServiceTenant(serviceId: string) {
        return Promise.resolve(this.services.get(serviceId) ?? null)
    }

    insertLogs(rows: readonly NewRuntimeLogRow[]): Promise<number> {
        this.insertLogsCalls += 1
        const seen = new Set(this.logs.map((row) => row.fingerprint))
        let inserted = 0
        for (const row of rows) {
            if (seen.has(row.fingerprint)) continue
            seen.add(row.fingerprint)
            this.logs.push(row)
            inserted += 1
        }
        return Promise.resolve(inserted)
    }

    insertMetricSamples(
        rows: readonly NewServiceMetricSampleRow[]
    ): Promise<number> {
        this.insertMetricsCalls += 1
        const seen = new Set(
            this.metrics.map(
                (row) =>
                    `${row.seriesKey}\u0000${row.observedAt.toISOString()}`
            )
        )
        let inserted = 0
        for (const row of rows) {
            const key = `${row.seriesKey}\u0000${row.observedAt.toISOString()}`
            if (seen.has(key)) continue
            seen.add(key)
            this.metrics.push(row)
            inserted += 1
        }
        return Promise.resolve(inserted)
    }
}

const K8S_CONFIG = {
    apiUrl: 'https://k8s.example.com',
    token: 'token',
    caCert: null,
    namespace: 'prod',
    routeBaseUrl: null,
}

const NOMAD_CONFIG = {
    address: 'http://nomad:4646',
    token: 'token',
    namespace: 'deployer',
    datacenter: 'dc1',
    routeBaseUrl: null,
}

function podItem(
    overrides: {
        name?: string
        labels?: Record<string, string>
        containers?: string[]
        nodeName?: string
    } = {}
) {
    return {
        metadata: {
            name: overrides.name ?? 'web-1',
            namespace: 'prod',
            labels: overrides.labels ?? {
                'deployer.service_id': SERVICE,
                'deployer.project_id': PROJECT,
                'deployer.deployment_id': DEPLOYMENT,
                'deployer.environment': 'production',
            },
        },
        spec: {
            nodeName: overrides.nodeName ?? 'node-a',
            containers: (overrides.containers ?? ['app']).map((name) => ({
                name,
            })),
        },
    }
}

function makeKubernetesAdapter(
    overrides: Partial<KubernetesCollectorAdapterShape> & {
        cluster?: 'ok' | 'missing'
    } = {}
): KubernetesCollectorAdapterShape {
    const { cluster, ...rest } = overrides
    return {
        resolveCluster: () =>
            Effect.succeed(
                cluster === 'missing'
                    ? {
                          ok: false as const,
                          dependency: 'kubernetes-cluster',
                          message: 'No default Kubernetes cluster',
                      }
                    : { ok: true as const, config: K8S_CONFIG }
            ),
        listPods: () => Effect.succeed([podItem()]),
        getPodLogs: () =>
            Effect.succeed('2026-12-15T11:59:30.000Z info hello from pod\n'),
        listPodMetrics: () => Effect.succeed([]),
        ...rest,
    }
}

function makeNomadAdapter(
    overrides: Partial<NomadCollectorAdapterShape> & {
        config?: 'ok' | 'missing-address' | 'missing-token'
    } = {}
): NomadCollectorAdapterShape {
    const { config, ...rest } = overrides
    return {
        resolveNomad: () =>
            Effect.succeed(
                config === 'missing-address'
                    ? {
                          ok: false as const,
                          dependency: 'NOMAD_ADDR',
                          message: 'Set NOMAD_ADDR',
                      }
                    : config === 'missing-token'
                      ? {
                            ok: false as const,
                            dependency: 'NOMAD_TOKEN',
                            message: 'Set NOMAD_TOKEN',
                        }
                      : { ok: true as const, config: NOMAD_CONFIG }
            ),
        listJobs: () =>
            Effect.succeed([
                {
                    id: 'web',
                    name: 'web',
                    namespace: 'deployer',
                    meta: {
                        'deployer.service_id': SERVICE,
                        'deployer.project_id': PROJECT,
                        'deployer.deployment_id': DEPLOYMENT,
                        'deployer.environment': 'production',
                    },
                },
            ]),
        listJobAllocations: () =>
            Effect.succeed([
                {
                    id: 'alloc-1',
                    jobId: 'web',
                    nodeId: 'nomad-node-a',
                    clientStatus: 'running',
                    taskStates: ['app'],
                },
            ]),
        getAllocationLogs: () =>
            Effect.succeed('2026-12-15T11:59:30.000Z nomad line\n'),
        getAllocationStats: () => Effect.succeed(null),
        ...rest,
    }
}

function contextFor(
    repo: MemoryCollectorRepository,
    k8s: KubernetesCollectorAdapterShape = makeKubernetesAdapter(),
    nomad: NomadCollectorAdapterShape = makeNomadAdapter()
) {
    return Context.empty()
        .pipe(Context.add(CollectorRepository, repo as never))
        .pipe(Context.add(KubernetesCollectorAdapter, k8s as never))
        .pipe(Context.add(NomadCollectorAdapter, nomad as never))
}

function serviceFor(options: Record<string, unknown> = {}) {
    return new RuntimeCollectorsService.live({
        env: {},
        now: () => NOW,
        workerId: 'worker-1',
        ...options,
    })
}

describe('collector rules and parsers', () => {
    it('parses K8s/Nomad log timestamps, levels, JSON fields, redaction and malformed lines', () => {
        const parsed = parseCollectorLogLines({
            text: [
                '2026-12-15T11:59:30.000Z warn token=supersecret hello',
                '{"level":"error","msg":"db failed","password":"hunter2","attempt":2}',
                'plain line without timestamp',
                '2026-13-99T99:99:99Z bad timestamp',
                '',
            ].join('\n'),
            fallbackAt: NOW,
            defaultStream: 'stdout',
            maxLines: 10,
            maxLineChars: 200,
        })
        expect(parsed.lines).toHaveLength(3)
        expect(parsed.skipped).toBe(1)
        expect(parsed.lines[0]).toMatchObject({
            occurredAt: new Date('2026-12-15T11:59:30.000Z'),
            level: 'warn',
            message: expect.stringContaining('[REDACTED]'),
        })
        expect(parsed.lines[0]?.message).not.toContain('supersecret')
        expect(parsed.lines[1]).toMatchObject({
            level: 'error',
            message: 'db failed',
            fields: { attempt: 2 },
        })
        expect(parsed.lines[1]?.fields).not.toHaveProperty('password')
        expect(parsed.lines[2]).toMatchObject({
            occurredAt: NOW,
            level: 'info',
            message: 'plain line without timestamp',
        })

        const limited = parseCollectorLogLines({
            text: 'l1\nl2\nl3',
            fallbackAt: NOW,
            defaultStream: 'stderr',
            maxLines: 2,
            maxLineChars: 200,
        })
        expect(limited.lines).toHaveLength(2)
        expect(limited.skipped).toBe(1)
    })

    it('parses Kubernetes quantities to millicores/bytes and rejects malformed values', () => {
        expect(parseKubernetesQuantity('250m')).toBeCloseTo(0.25)
        expect(parseKubernetesQuantity('1000000n')).toBeCloseTo(0.001)
        expect(parseKubernetesQuantity('64Mi')).toBe(64 * 1024 * 1024)
        expect(parseKubernetesQuantity('1Gi')).toBe(1024 ** 3)
        expect(parseKubernetesQuantity('1e3')).toBe(1000)
        expect(parseKubernetesQuantity('bad')).toBeNull()
        expect(parseKubernetesQuantity('-1')).toBeNull()
        expect(parseCpuMillicores('250m')).toBe(250)
        expect(parseCpuMillicores('1')).toBe(1000)
        expect(parseMemoryBytes('64Mi')).toBe(64 * 1024 * 1024)
        expect(parseMemoryBytes('nope')).toBeNull()
    })

    it('parses K8s pod metrics and Nomad allocation stats without fabricating readings', () => {
        const k8s = parseKubernetesPodMetricsItems(
            [
                {
                    metadata: {
                        name: 'web-1',
                        namespace: 'prod',
                        labels: { 'deployer.service_id': SERVICE },
                    },
                    timestamp: '2026-12-15T11:59:00Z',
                    containers: [
                        {
                            name: 'app',
                            usage: { cpu: '250m', memory: '64Mi' },
                        },
                        {
                            name: 'bad',
                            usage: { cpu: 'not-cpu', memory: 'bad-mem' },
                        },
                    ],
                },
                { metadata: {}, containers: [] },
            ],
            { namespace: 'prod', fallbackAt: NOW }
        )
        expect(k8s.measurements).toEqual([
            {
                pod: 'web-1',
                namespace: 'prod',
                container: 'app',
                observedAt: new Date('2026-12-15T11:59:00Z'),
                cpuMillicores: 250,
                memoryBytes: 64 * 1024 * 1024,
                labels: { 'deployer.service_id': SERVICE },
            },
        ])
        expect(k8s.malformed).toBeGreaterThan(0)

        const nomad = parseNomadAllocationStats(
            {
                ResourceUsage: {
                    Timestamp: 1765800000000000000,
                    CpuStats: { Percent: 12.5 },
                    MemoryStats: { RSS: 1_048_576 },
                },
            },
            { fallbackAt: NOW }
        )
        expect(nomad.measurements).toEqual([
            {
                observedAt: new Date(1765800000000),
                task: null,
                cpuMillicores: 125,
                memoryBytes: 1_048_576,
            },
        ])
        expect(
            parseNomadAllocationStats(null, { fallbackAt: NOW }).measurements
        ).toEqual([])
        expect(
            parseNomadAllocationStats(
                { ResourceUsage: { CpuStats: 'bad' } },
                { fallbackAt: NOW }
            ).measurements
        ).toEqual([])
    })

    it('rejects stale and future-skew timestamps', () => {
        expect(
            isStaleReading(new Date(NOW.getTime() - 901_000), NOW, 900, 300)
        ).toBe(true)
        expect(
            isStaleReading(new Date(NOW.getTime() - 899_000), NOW, 900, 300)
        ).toBe(false)
        expect(
            isStaleReading(new Date(NOW.getTime() + 301_000), NOW, 900, 300)
        ).toBe(true)
        expect(
            isStaleReading(new Date(NOW.getTime() + 299_000), NOW, 900, 300)
        ).toBe(false)
    })

    it('maps labels to tenants, skips unknown/cross-tenant services and hashes deterministically', () => {
        const labels = tenantLabelsOf({
            'deployer.service_id': SERVICE,
            'deployer.project_id': PROJECT,
            'deployer.deployment_id': DEPLOYMENT,
            'deployer.environment': 'production',
        })
        expect(labels).not.toBeNull()
        const service = {
            id: SERVICE,
            organizationId: ORG,
            projectId: PROJECT,
        }
        expect(resolveCollectorTenant(labels!, service)).toEqual({
            ok: true,
            tenant: {
                organizationId: ORG,
                projectId: PROJECT,
                serviceId: SERVICE,
                deploymentId: DEPLOYMENT,
                environment: 'production',
            },
        })
        expect(resolveCollectorTenant(labels!, null)).toEqual({
            ok: false,
            reason: 'unknown_service',
        })
        expect(
            resolveCollectorTenant(
                {
                    ...labels!,
                    projectId: '44444444-4444-4444-8444-444444444444',
                },
                service
            )
        ).toEqual({ ok: false, reason: 'tenant_mismatch' })
        expect(
            resolveCollectorTenant(
                { ...labels!, organizationId: 'other-org' },
                service
            )
        ).toEqual({ ok: false, reason: 'tenant_mismatch' })

        const fp1 = collectorLogFingerprint({
            provider: 'kubernetes',
            namespace: 'prod',
            pod: 'web-1',
            container: 'app',
            stream: 'stdout',
            occurredAt: new Date('2026-12-15T11:59:30Z'),
            rawLine: 'hello',
        })
        const fp2 = collectorLogFingerprint({
            provider: 'kubernetes',
            namespace: 'prod',
            pod: 'web-1',
            container: 'app',
            stream: 'stdout',
            occurredAt: new Date('2026-12-15T11:59:30Z'),
            rawLine: 'hello',
        })
        expect(fp1).toBe(fp2)
        expect(fp1).toHaveLength(64)
        expect(
            collectorSeriesKey({
                source: 'service',
                serviceId: SERVICE,
                metric: 'cpu',
                labels: { b: '2', a: '1' },
            })
        ).toBe(
            collectorSeriesKey({
                source: 'service',
                serviceId: SERVICE,
                metric: 'cpu',
                labels: { a: '1', b: '2' },
            })
        )
    })

    it('resolves collector env config', () => {
        expect(resolveRuntimeCollectorsConfig({})).toEqual({
            enabled: true,
            intervalMs: 60_000,
            leaseMs: 60_000,
            staleSeconds: 900,
            maxFutureSkewSeconds: 300,
            maxLogLines: 500,
            maxLogLineChars: 4_096,
            maxResponseBytes: 1_048_576,
            metricRetentionHours: 48,
        })
        expect(
            resolveRuntimeCollectorsConfig({
                RUNTIME_COLLECTORS_ENABLED: 'false',
                RUNTIME_COLLECTORS_INTERVAL_MS: '5000',
                RUNTIME_COLLECTORS_LEASE_MS: '30000',
                RUNTIME_COLLECTORS_STALE_SECONDS: '60',
                RUNTIME_COLLECTORS_MAX_LOG_LINES: '99999',
            })
        ).toMatchObject({
            enabled: false,
            intervalMs: 5_000,
            leaseMs: 30_000,
            staleSeconds: 60,
            maxLogLines: 5_000,
        })
    })
})

describe('RuntimeCollectorsService', () => {
    it('collects K8s logs once, is idempotent on replay, persists cursor and releases the lease', async () => {
        const repo = new MemoryCollectorRepository()
        const context = contextFor(repo)
        const service = serviceFor()
        const result = await Effect.runPromise(
            service
                .tick('kubernetes-logs', { at: NOW })
                .pipe(Effect.provide(context)) as never
        )
        expect(result).toMatchObject({
            status: 'succeeded',
            skipped: false,
            counts: { logs: 1, samples: 0, skipped: 0, failed: 0 },
            leaseConflict: false,
        })
        expect(repo.logs).toHaveLength(1)
        const row = repo.logs[0]!
        expect(row).toMatchObject({
            source: 'kubernetes',
            containerId: 'prod/web-1/app',
            containerName: 'web-1/app',
            nodeId: 'node-a',
            serviceId: SERVICE,
            projectId: PROJECT,
            deploymentId: DEPLOYMENT,
            environment: 'production',
            organizationId: ORG,
            stream: 'stdout',
            level: 'info',
        })
        expect(row.message).toBe('info hello from pod')
        expect(repo.states.get('kubernetes-logs')?.cursor).toEqual({
            sinceTime: NOW.toISOString(),
        })
        expect(repo.states.get('kubernetes-logs')?.leaseOwner).toBeNull()
        expect(repo.runs[0]).toMatchObject({
            status: 'succeeded',
            counts: { logs: 1 },
        })

        const replay = await Effect.runPromise(
            service
                .tick('kubernetes-logs', { at: NOW })
                .pipe(Effect.provide(context)) as never
        )
        expect(replay).toMatchObject({
            status: 'succeeded',
            counts: { logs: 0, skipped: 1 },
        })
        expect(repo.logs).toHaveLength(1)
    })

    it('persists typed dependency refusal with dependency/manualPath and writes nothing', async () => {
        const repo = new MemoryCollectorRepository()
        const k8s = makeKubernetesAdapter({ cluster: 'missing' })
        const service = serviceFor()
        const result = await Effect.runPromise(
            service
                .tick('kubernetes-logs', { at: NOW })
                .pipe(Effect.provide(contextFor(repo, k8s))) as Effect.Effect<
                CollectorTickOutcome,
                unknown
            >
        )
        expect(result).toMatchObject({
            status: 'refused',
            refusalReason: 'collector_dependency_missing',
            dependency: 'kubernetes-cluster',
            counts: { logs: 0, samples: 0, skipped: 0, failed: 0 },
        })
        expect(result.manualPath).toContain('Kubernetes')
        expect(repo.logs).toHaveLength(0)
        expect(repo.states.get('kubernetes-logs')).toMatchObject({
            refusalReason: 'collector_dependency_missing',
            dependency: 'kubernetes-cluster',
        })
        expect(repo.runs[0]).toMatchObject({
            status: 'refused',
            refusalReason: 'collector_dependency_missing',
            dependency: 'kubernetes-cluster',
        })
        const availability = await Effect.runPromise(
            service
                .availability('kubernetes-logs')
                .pipe(Effect.provide(contextFor(repo, k8s))) as never
        )
        expect(availability).toMatchObject({
            availability: 'refused',
            dependency: 'kubernetes-cluster',
            refusalReason: 'collector_dependency_missing',
        })
    })

    it('collects K8s metrics with stale/malformed/cross-tenant rejection and no fabricated samples', async () => {
        const repo = new MemoryCollectorRepository()
        const k8s = makeKubernetesAdapter({
            listPods: () =>
                Effect.succeed([
                    podItem(),
                    podItem({
                        name: 'foreign',
                        labels: {
                            'deployer.service_id': SERVICE,
                            'deployer.project_id':
                                '44444444-4444-4444-8444-444444444444',
                        },
                    }),
                    podItem({
                        name: 'unknown',
                        labels: {
                            'deployer.service_id':
                                '55555555-5555-4555-8555-555555555555',
                        },
                    }),
                ]),
            listPodMetrics: () =>
                Effect.succeed([
                    {
                        metadata: { name: 'web-1', namespace: 'prod' },
                        timestamp: '2026-12-15T11:59:00Z',
                        containers: [
                            {
                                name: 'app',
                                usage: { cpu: '250m', memory: '64Mi' },
                            },
                        ],
                    },
                    {
                        metadata: { name: 'web-1', namespace: 'prod' },
                        timestamp: '2026-12-15T10:00:00Z',
                        containers: [
                            {
                                name: 'app',
                                usage: { cpu: '999m', memory: '1Gi' },
                            },
                        ],
                    },
                    {
                        metadata: { name: 'web-1', namespace: 'prod' },
                        timestamp: '2026-12-15T11:59:00Z',
                        containers: [
                            {
                                name: 'app',
                                usage: { cpu: 'bad', memory: 'bad' },
                            },
                        ],
                    },
                    {
                        metadata: { name: 'foreign', namespace: 'prod' },
                        timestamp: '2026-12-15T11:59:00Z',
                        containers: [
                            {
                                name: 'app',
                                usage: { cpu: '100m', memory: '16Mi' },
                            },
                        ],
                    },
                ]),
        })
        const service = serviceFor()
        const result = await Effect.runPromise(
            service
                .tick('kubernetes-metrics', { at: NOW })
                .pipe(Effect.provide(contextFor(repo, k8s))) as Effect.Effect<
                CollectorTickOutcome,
                unknown
            >
        )
        expect(result).toMatchObject({
            status: 'succeeded',
            counts: { samples: 2, logs: 0, failed: 0 },
        })
        expect(result.counts.skipped).toBeGreaterThanOrEqual(4)
        expect(repo.metrics).toHaveLength(2)
        const cpu = repo.metrics.find(
            (row) => row.metric === 'kubernetes.pod.cpu.millicores'
        )
        const memory = repo.metrics.find(
            (row) => row.metric === 'kubernetes.pod.memory.bytes'
        )
        expect(cpu).toMatchObject({
            source: 'service',
            kind: 'gauge',
            value: 250,
            organizationId: ORG,
            projectId: PROJECT,
            serviceId: SERVICE,
            environment: 'production',
        })
        expect(cpu?.labels).toMatchObject({
            provider: 'kubernetes',
            namespace: 'prod',
            pod: 'web-1',
            container: 'app',
            node: 'node-a',
        })
        expect(memory?.value).toBe(64 * 1024 * 1024)
        expect(cpu?.expiresAt.getTime()).toBeGreaterThan(NOW.getTime())
        expect(cpu?.observedAt).toEqual(new Date('2026-12-15T11:59:00Z'))
    })

    it('records upstream K8s metrics failure honestly and invents no samples', async () => {
        const repo = new MemoryCollectorRepository()
        const k8s = makeKubernetesAdapter({
            listPodMetrics: () => Effect.fail(new Error('metrics API 503')),
        })
        const service = serviceFor()
        const result = await Effect.runPromise(
            service
                .tick('kubernetes-metrics', { at: NOW })
                .pipe(Effect.provide(contextFor(repo, k8s))) as Effect.Effect<
                CollectorTickOutcome,
                unknown
            >
        )
        expect(result).toMatchObject({
            status: 'failed',
            upstreamFailed: true,
            counts: { samples: 0, logs: 0 },
        })
        expect(result.error).toContain('metrics API 503')
        expect(repo.metrics).toHaveLength(0)
        expect(repo.runs[0]).toMatchObject({
            status: 'failed',
            error: expect.stringContaining('metrics API 503'),
        })
    })

    it('collects Nomad logs with offsets, counts partial failures and refuses missing token', async () => {
        const repo = new MemoryCollectorRepository()
        let offsetSeen: number | undefined
        const nomad = makeNomadAdapter({
            getAllocationLogs: (_config, _alloc, options) => {
                offsetSeen = options.offset
                return Effect.succeed('2026-12-15T11:59:30.000Z nomad line\n')
            },
        })
        const service = serviceFor()
        const result = await Effect.runPromise(
            service
                .tick('nomad-logs', { at: NOW })
                .pipe(
                    Effect.provide(contextFor(repo, undefined, nomad))
                ) as never
        )
        expect(result).toMatchObject({
            status: 'succeeded',
            counts: { logs: 2, samples: 0, failed: 0 },
        })
        expect(offsetSeen).toBe(0)
        const cursor = repo.states.get('nomad-logs')?.cursor as {
            offsets?: Record<string, number>
        }
        expect(cursor.offsets?.['web:alloc-1:app:stdout']).toBeGreaterThan(0)
        expect(cursor.offsets?.['web:alloc-1:app:stderr']).toBeGreaterThan(0)
        expect(repo.logs[0]).toMatchObject({
            source: 'nomad',
            containerId: 'alloc-1/app',
            containerName: 'web/app',
            nodeId: 'nomad-node-a',
            serviceId: SERVICE,
            organizationId: ORG,
        })

        const offsetBefore = offsetSeen
        await Effect.runPromise(
            service
                .tick('nomad-logs', { at: NOW })
                .pipe(
                    Effect.provide(contextFor(repo, undefined, nomad))
                ) as never
        )
        expect(offsetSeen).toBeGreaterThan(offsetBefore ?? 0)

        const repoPartial = new MemoryCollectorRepository()
        const partialNomad = makeNomadAdapter({
            listJobs: () =>
                Effect.succeed([
                    {
                        id: 'web',
                        name: 'web',
                        namespace: 'deployer',
                        meta: {
                            'deployer.service_id': SERVICE,
                            'deployer.project_id': PROJECT,
                        },
                    },
                    {
                        id: 'broken',
                        name: 'broken',
                        namespace: 'deployer',
                        meta: {
                            'deployer.service_id': SERVICE,
                            'deployer.project_id': PROJECT,
                        },
                    },
                ]),
            listJobAllocations: (_config, jobId) =>
                Effect.succeed([
                    {
                        id: jobId === 'web' ? 'alloc-ok' : 'alloc-bad',
                        jobId,
                        nodeId: 'node',
                        clientStatus: 'running',
                        taskStates: ['app'],
                    },
                ]),
            getAllocationLogs: (_config, allocationId) =>
                allocationId === 'alloc-ok'
                    ? Effect.succeed('2026-12-15T11:59:30.000Z ok line\n')
                    : Effect.fail(new Error('nomad log stream failed')),
        })
        const partial = await Effect.runPromise(
            service
                .tick('nomad-logs', { at: NOW })
                .pipe(
                    Effect.provide(
                        contextFor(repoPartial, undefined, partialNomad)
                    )
                ) as never
        )
        expect(partial).toMatchObject({
            status: 'partial',
            counts: { logs: 2, failed: 2 },
        })

        const repoRefused = new MemoryCollectorRepository()
        const missingToken = makeNomadAdapter({ config: 'missing-token' })
        const refused = await Effect.runPromise(
            service
                .tick('nomad-metrics', { at: NOW })
                .pipe(
                    Effect.provide(
                        contextFor(repoRefused, undefined, missingToken)
                    )
                ) as Effect.Effect<CollectorTickOutcome, unknown>
        )
        expect(refused).toMatchObject({
            status: 'refused',
            refusalReason: 'collector_dependency_missing',
            dependency: 'NOMAD_TOKEN',
        })
        expect(refused.manualPath).toContain('NOMAD_TOKEN')
        expect(repoRefused.metrics).toHaveLength(0)
    })

    it('collects Nomad metrics and skips stale readings', async () => {
        const repo = new MemoryCollectorRepository()
        const nomad = makeNomadAdapter({
            getAllocationStats: () =>
                Effect.succeed({
                    ResourceUsage: {
                        Timestamp: '2026-12-15T11:59:00Z',
                        CpuStats: { Percent: 25 },
                        MemoryStats: { RSS: 2_097_152 },
                    },
                }),
        })
        const service = serviceFor()
        const result = await Effect.runPromise(
            service
                .tick('nomad-metrics', { at: NOW })
                .pipe(
                    Effect.provide(contextFor(repo, undefined, nomad))
                ) as never
        )
        expect(result).toMatchObject({
            status: 'succeeded',
            counts: { samples: 2, logs: 0 },
        })
        expect(repo.metrics[0]).toMatchObject({
            source: 'service',
            metric: 'nomad.alloc.cpu.millicores',
            value: 250,
            organizationId: ORG,
        })
        expect(repo.metrics[0]?.labels).toMatchObject({
            provider: 'nomad',
            job_id: 'web',
            alloc_id: 'alloc-1',
            node: 'nomad-node-a',
        })
        expect(repo.metrics[1]?.value).toBe(2_097_152)
    })

    it('skips lease conflict without writing ledger rows', async () => {
        const repo = new MemoryCollectorRepository()
        const state = await repo.getState('kubernetes-logs')
        repo.states.set('kubernetes-logs', {
            ...state,
            leaseOwner: 'peer',
            leaseExpiresAt: new Date(NOW.getTime() + 60_000),
        })
        const service = serviceFor()
        const result = await Effect.runPromise(
            service
                .tick('kubernetes-logs', { at: NOW })
                .pipe(Effect.provide(contextFor(repo))) as never
        )
        expect(result).toMatchObject({
            status: 'skipped',
            skipped: true,
            leaseConflict: true,
            reason: COLLECTOR_LEASE_CONFLICT,
            runId: null,
        })
        expect(repo.runs).toHaveLength(0)
        expect(repo.logs).toHaveLength(0)
        expect(repo.insertLogsCalls).toBe(0)
        expect(repo.states.get('kubernetes-logs')?.leaseOwner).toBe('peer')
    })

    it('isolates collector failures sequentially in the lifecycle worker', async () => {
        const calls: string[] = []
        const fakeService = {
            availability: () =>
                Effect.succeed({ availability: 'available' as const }),
            tick: (collectorId: string) => {
                calls.push(collectorId)
                return collectorId === 'nomad-logs'
                    ? Effect.fail(new Error('nomad down'))
                    : Effect.succeed({
                          collectorId,
                          provider: collectorId.startsWith('kubernetes')
                              ? 'kubernetes'
                              : 'nomad',
                          kind: collectorId.endsWith('logs')
                              ? 'logs'
                              : 'metrics',
                          status: 'succeeded',
                          skipped: false,
                          reason: null,
                          counts: {
                              samples: 0,
                              logs: 0,
                              skipped: 0,
                              failed: 0,
                          },
                          error: null,
                          refusalReason: null,
                          dependency: null,
                          manualPath: null,
                          upstreamFailed: false,
                          leaseConflict: false,
                          runId: 'run-1',
                          startedAt: NOW.toISOString(),
                          finishedAt: NOW.toISOString(),
                      })
            },
        }
        const worker = new RuntimeMetricCollectorsWorker.live({
            env: {},
            now: () => NOW,
            workerId: 'worker-1',
        })
        const disabled = new RuntimeMetricCollectorsWorker.live({
            env: { RUNTIME_COLLECTORS_ENABLED: 'false' },
            now: () => NOW,
        })
        const context = Context.make(
            RuntimeCollectorsService,
            fakeService as never
        )
        const result = await Effect.runPromise(
            worker
                .tick({ now: NOW })
                .pipe(Effect.provide(context)) as unknown as Effect.Effect<
                RuntimeMetricCollectorsWorkerTickResult,
                unknown
            >
        )
        expect(calls).toEqual([
            'kubernetes-logs',
            'kubernetes-metrics',
            'nomad-logs',
            'nomad-metrics',
        ])
        expect(result.ran).toBe(true)
        expect(result.error).toContain('nomad-logs: nomad down')
        expect(result.results).toHaveLength(4)
        expect(result.results[2]).toMatchObject({
            ok: false,
            error: 'nomad down',
        })
        expect(result.results[3]).toMatchObject({ ok: true })

        const disabledResult = await Effect.runPromise(
            disabled.tick({ now: NOW }).pipe(Effect.provide(context)) as never
        )
        expect(disabledResult).toEqual({
            ran: false,
            skipped: true,
            reason: 'disabled',
            results: [],
            error: null,
        })
        await expect(
            Effect.runPromise(
                disabled.run().pipe(Effect.provide(context)) as never
            )
        ).resolves.toBeUndefined()
    })
})
