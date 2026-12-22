import { Context, Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { buildLogDrainPayload } from '../deployment/log-drains/log-drain/log-drain.payloads'
import {
    normalizeLogDrainFilter,
    matchesLogDrainFilters,
} from '../deployment/log-drains/log-drain/log-drain.rules'

import {
    RuntimeAppLogDrainRepository,
    type RuntimeAppLogDrainRepositoryShape,
    type RuntimeAppLogDrainRunInsert,
} from './runtime-app.h05-log-drain.repository'
import {
    RUNTIME_APP_LOG_DRAIN_DEFAULT_BATCH_SIZE,
    RUNTIME_APP_LOG_DRAIN_DEFAULT_INTERVAL_MS,
    RUNTIME_APP_LOG_DRAIN_DEFAULT_LEASE_MS,
    resolveRuntimeAppLogDrainConfig,
    toAppLogDrainRecord,
    type RuntimeAppLogDrainCursor,
    type RuntimeAppLogDrainSourceRow,
} from './runtime-app.h05-log-drain.rules'
import {
    RuntimeAppLogDrainPort,
    RuntimeAppLogDrainService,
    type RuntimeAppLogDrainPortShape,
} from './runtime-app.h05-log-drain.service'
import { RuntimeAppLogDrainWorker } from './runtime-app.h05-log-drain.worker'
import { prepareLogEmit } from './runtime-app.observability'

import type { LogDrainDestination } from '../deployment/log-drains/log-drain/log-drain.types'

const NOW = new Date('2026-12-16T10:00:00.000Z')

function row(
    overrides: Partial<RuntimeAppLogDrainSourceRow> = {}
): RuntimeAppLogDrainSourceRow {
    return {
        id: '00000000-0000-4000-8000-000000000001',
        fingerprint: 'fp-1',
        containerId: '',
        containerName: '',
        nodeId: 'node-1',
        serviceId: '11111111-1111-4111-8111-111111111111',
        projectId: '22222222-2222-4222-8222-222222222222',
        deploymentId: '33333333-3333-4333-8333-333333333333',
        environment: 'production',
        stream: 'stdout',
        level: 'warn',
        message: 'slow query',
        fields: { route: '/orders', password: 'hunter2', ok: true },
        traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
        traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
        spanId: '00f067aa0ba902b7',
        organizationId: '44444444-4444-4444-8444-444444444444',
        source: 'emit',
        occurredAt: new Date(NOW.getTime() - 5_000),
        receivedAt: new Date(NOW.getTime() - 4_000),
        ...overrides,
    }
}

class FakeRepository implements RuntimeAppLogDrainRepositoryShape {
    state: {
        cursor: RuntimeAppLogDrainCursor | null
        leaseOwner: string | null
        leaseExpiresAt: Date | null
        lastError: string | null
    } = {
        cursor: null,
        leaseOwner: null,
        leaseExpiresAt: null,
        lastError: null,
    }
    readonly runs: RuntimeAppLogDrainRunInsert[] = []
    failList = false

    constructor(public rows: RuntimeAppLogDrainSourceRow[] = []) {}

    async claimLease(input: {
        readonly owner: string
        readonly now: Date
        readonly leaseMs: number
    }) {
        await Promise.resolve();
        if (
            this.state.leaseOwner !== null &&
            this.state.leaseOwner !== input.owner &&
            this.state.leaseExpiresAt !== null &&
            this.state.leaseExpiresAt > input.now
        ) {
            return null
        }
        this.state.leaseOwner = input.owner
        this.state.leaseExpiresAt = new Date(
            input.now.getTime() + input.leaseMs
        )
        return { cursor: this.state.cursor }
    }

    async listSourceRows(input: {
        readonly source: string | null
        readonly after: RuntimeAppLogDrainCursor | null
        readonly limit: number
    }) {
        await Promise.resolve();
        if (this.failList) throw new Error('db down')
        const after = input.after
        return this.rows
            .filter((candidate) =>
                input.source === null ? true : candidate.source === input.source
            )
            .filter((candidate) => {
                if (after === null) return true
                if (candidate.receivedAt > after.receivedAt) return true
                return (
                    candidate.receivedAt.getTime() ===
                        after.receivedAt.getTime() && candidate.id > after.id
                )
            })
            .sort(
                (left, right) =>
                    left.receivedAt.getTime() - right.receivedAt.getTime() ||
                    left.id.localeCompare(right.id)
            )
            .slice(0, input.limit)
    }

    async completeRun(input: {
        readonly owner: string
        readonly now: Date
        readonly cursor: RuntimeAppLogDrainCursor | null
        readonly lastError: string | null
        readonly run: RuntimeAppLogDrainRunInsert
    }) {
        await Promise.resolve();
        if (this.state.leaseOwner !== input.owner) return false
        this.state.leaseOwner = null
        this.state.leaseExpiresAt = null
        this.state.lastError = input.lastError
        if (input.cursor !== null) this.state.cursor = input.cursor
        this.runs.push(input.run)
        return true
    }

    async releaseLease() {
        await Promise.resolve();
        this.state.leaseOwner = null
        this.state.leaseExpiresAt = null
    }
}

function fakePort(overrides: Partial<RuntimeAppLogDrainPortShape> = {}) {
    const recorded: unknown[] = []
    let flushCalls = 0
    const port: RuntimeAppLogDrainPortShape = {
        available: true,
        enabledDestinationCount: async () => {
            await Promise.resolve();
            return 1
        },
        record: (record) => {
            recorded.push(record)
        },
        flushNow: async () => {
            await Promise.resolve();
            flushCalls += 1
            return {
                batches: 1,
                queue: { depth: 0, capacity: 5000, dropped: 0 },
                at: NOW.toISOString(),
            }
        },
        ...overrides,
    }
    return { port, recorded, flushCalls: () => flushCalls }
}

function run(repo: FakeRepository, port?: RuntimeAppLogDrainPortShape) {
    const service = new RuntimeAppLogDrainService.live({ owner: 'worker-1' })
    let context = Context.empty().pipe(
        Context.add(RuntimeAppLogDrainRepository, repo)
    )
    if (port !== undefined) {
        context = Context.add(RuntimeAppLogDrainPort, port)(context)
    }
    return Effect.runPromise(
        service.runOnce({ now: NOW }).pipe(Effect.provide(context))
    )
}

describe('app log drain config and mapping', () => {
    it('resolves safe env defaults and clamps bounds', () => {
        expect(resolveRuntimeAppLogDrainConfig({})).toEqual({
            enabled: true,
            intervalMs: RUNTIME_APP_LOG_DRAIN_DEFAULT_INTERVAL_MS,
            batchSize: RUNTIME_APP_LOG_DRAIN_DEFAULT_BATCH_SIZE,
            leaseMs: RUNTIME_APP_LOG_DRAIN_DEFAULT_LEASE_MS,
            source: 'emit',
        })
        expect(
            resolveRuntimeAppLogDrainConfig({
                RUNTIME_APP_LOG_DRAIN_ENABLED: 'false',
                RUNTIME_APP_LOG_DRAIN_INTERVAL_MS: '10',
                RUNTIME_APP_LOG_DRAIN_BATCH_SIZE: '99999',
                RUNTIME_APP_LOG_DRAIN_LEASE_MS: '10',
                RUNTIME_APP_LOG_DRAIN_SOURCE: 'all',
            })
        ).toEqual({
            enabled: false,
            intervalMs: 1000,
            batchSize: 1000,
            leaseMs: 1000,
            source: null,
        })
    })

    it('maps source, stream, fields, trace and tenant data while redacting secrets', () => {
        const mapped = toAppLogDrainRecord(row())
        expect(mapped).toMatchObject({
            id: '00000000-0000-4000-8000-000000000001',
            deploymentId: '33333333-3333-4333-8333-333333333333',
            serviceId: '11111111-1111-4111-8111-111111111111',
            projectId: '22222222-2222-4222-8222-222222222222',
            environment: 'production',
            level: 'warn',
            source: 'emit',
            stream: 'stdout',
            traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
            organizationId: '44444444-4444-4444-8444-444444444444',
        })
        expect(mapped.fields).toEqual({ route: '/orders', ok: true })
        expect(JSON.stringify(mapped)).not.toContain('hunter2')
    })

    it('keeps prepareLogEmit redaction and feeds emitted rows to the drain mapping', () => {
        const records = prepareLogEmit({
            claims: {
                v: 1,
                kind: 'workload-delegation',
                aud: 'runtime',
                sub: 'wl_1',
                serviceId: '11111111-1111-4111-8111-111111111111',
                deploymentId: '33333333-3333-4333-8333-333333333333',
                node: 'node-1',
                projectId: '22222222-2222-4222-8222-222222222222',
                organizationId: '44444444-4444-4444-8444-444444444444',
                environment: 'production',
                environmentId: '55555555-5555-4555-8555-555555555555',
                scopes: ['logs.write'],
                act: 'node-agent',
                jti: 'jti',
                requestId: 'req',
                traceparent: null,
                iat: 0,
                exp: 0,
            },
            input: {
                lines: [
                    {
                        level: 'error',
                        message: 'failed password=hunter2',
                        fields: { authorization: 'Bearer abcdefgh12345678' },
                    },
                ],
            },
            now: NOW,
        })
        expect(records[0]?.source).toBe('emit')
        expect(records[0]?.message).not.toContain('hunter2')
        expect(JSON.stringify(records[0]?.fields)).not.toContain('Bearer')
        const mapped = toAppLogDrainRecord({
            ...row(),
            message: records[0]!.message,
            fields: records[0]!.fields,
            level: records[0]!.level,
            source: records[0]!.source,
        })
        expect(mapped.source).toBe('emit')
        expect(mapped.message).not.toContain('hunter2')
    })

    it('matches additive source/stream/level/text filters and tenant filters', () => {
        const record = toAppLogDrainRecord(row())
        expect(
            matchesLogDrainFilters(
                record,
                normalizeLogDrainFilter({
                    projectId: record.projectId,
                    serviceId: record.serviceId,
                    minLevel: 'warn',
                    textPattern: 'slow',
                    source: 'emit',
                    stream: 'stdout',
                })
            )
        ).toBe(true)
        expect(
            matchesLogDrainFilters(
                record,
                normalizeLogDrainFilter({ source: 'container' })
            )
        ).toBe(false)
        expect(
            matchesLogDrainFilters(
                record,
                normalizeLogDrainFilter({ stream: 'stderr' })
            )
        ).toBe(false)
        expect(
            matchesLogDrainFilters(
                record,
                normalizeLogDrainFilter({ projectId: 'other' })
            )
        ).toBe(false)
        expect(
            matchesLogDrainFilters(
                record,
                normalizeLogDrainFilter({ serviceId: 'other' })
            )
        ).toBe(false)
        expect(
            matchesLogDrainFilters(
                record,
                normalizeLogDrainFilter({ minLevel: 'error' })
            )
        ).toBe(false)
        expect(
            matchesLogDrainFilters(
                record,
                normalizeLogDrainFilter({ textPattern: 'missing' })
            )
        ).toBe(false)
    })
})

describe('RuntimeAppLogDrainService', () => {
    it('scans each persisted emit row once across restarts via the cursor', async () => {
        const first = row()
        const second = row({
            id: '00000000-0000-4000-8000-000000000002',
            receivedAt: new Date(NOW.getTime() - 3_000),
        })
        const repo = new FakeRepository([first, second])
        const { port, recorded, flushCalls } = fakePort()
        const result = await run(repo, port)
        expect(result).toMatchObject({
            status: 'succeeded',
            scanned: 2,
            enqueued: 2,
            batches: 1,
        })
        expect(recorded).toHaveLength(2)
        expect(flushCalls()).toBe(1)
        expect(repo.state.cursor).toEqual({
            receivedAt: second.receivedAt,
            id: second.id,
        })
        expect(repo.runs[0]).toMatchObject({
            status: 'succeeded',
            scanned: 2,
            enqueued: 2,
        })

        // Restart: new service instance sees the persisted cursor and scans zero.
        const restarted = await run(repo, port)
        expect(restarted).toMatchObject({
            status: 'succeeded',
            scanned: 0,
            enqueued: 0,
        })
        expect(recorded).toHaveLength(2)
        expect(repo.runs).toHaveLength(2)
    })

    it('dedupes a repeated log id within one bounded batch', async () => {
        const first = row()
        const repo = new FakeRepository([
            first,
            { ...first, receivedAt: new Date(first.receivedAt.getTime() + 1) },
        ])
        const { port, recorded } = fakePort()
        const result = await run(repo, port)
        expect(result.scanned).toBe(2)
        expect(result.enqueued).toBe(1)
        expect(recorded).toHaveLength(1)
    })

    it('returns honest zero when no drain is configured and keeps the cursor', async () => {
        const repo = new FakeRepository([row()])
        const { port, recorded } = fakePort({
            enabledDestinationCount: async () => {
                await Promise.resolve();
                return 0
            },
        })
        const result = await run(repo, port)
        expect(result).toMatchObject({
            status: 'skipped',
            reason: 'no_drains',
            scanned: 0,
            enqueued: 0,
            batches: 0,
        })
        expect(recorded).toHaveLength(0)
        expect(repo.state.cursor).toBeNull()
        expect(repo.runs[0]?.status).toBe('skipped')
    })

    it('returns typed refusal when the dispatcher port is missing or unavailable', async () => {
        const repo = new FakeRepository([row()])
        const missing = await run(repo)
        expect(missing).toMatchObject({
            status: 'refused',
            reason: 'log_drain_unavailable',
            dependency: 'log-drains',
            scanned: 0,
            enqueued: 0,
        })
        expect(missing.manualPath).toContain('Log drains')
        expect(repo.state.cursor).toBeNull()
        expect(repo.runs[0]).toMatchObject({
            status: 'refused',
            refusalCode: 'log_drain_unavailable',
            dependency: 'log-drains',
        })

        const unavailable = await run(repo, fakePort({ available: false }).port)
        expect(unavailable.status).toBe('refused')
        const throwing = await run(
            repo,
            fakePort({
                enabledDestinationCount: () =>
                    Promise.reject(new Error('store down')),
            }).port
        )
        expect(throwing).toMatchObject({
            status: 'refused',
            reason: 'log_drain_unavailable',
        })
    })

    it('handles partial enqueue failure and flush failure without losing the cursor contract', async () => {
        const first = row()
        const second = row({
            id: '00000000-0000-4000-8000-000000000002',
            receivedAt: new Date(NOW.getTime() - 3_000),
        })
        const repo = new FakeRepository([first, second])
        let calls = 0
        const partial = await run(
            repo,
            fakePort({
                record: () => {
                    calls += 1
                    if (calls === 2) throw new Error('sink full')
                },
            }).port
        )
        expect(partial).toMatchObject({
            status: 'partial',
            scanned: 2,
            enqueued: 1,
        })
        expect(repo.state.cursor).toEqual({
            receivedAt: first.receivedAt,
            id: first.id,
        })

        const flushRepo = new FakeRepository([row()])
        const failed = await run(
            flushRepo,
            fakePort({
                flushNow: () => Promise.reject(new Error('flush failed')),
            }).port
        )
        expect(failed).toMatchObject({
            status: 'failed',
            scanned: 1,
            enqueued: 1,
            batches: 0,
        })
        expect(flushRepo.state.cursor).toBeNull()
        expect(flushRepo.state.lastError).toContain('flush failed')
    })

    it('respects the lease and bounded batch size', async () => {
        const rows = [
            row(),
            row({
                id: '00000000-0000-4000-8000-000000000002',
                receivedAt: new Date(NOW.getTime() - 3_000),
            }),
        ]
        const repo = new FakeRepository(rows)
        const { port, recorded } = fakePort()
        const service = new RuntimeAppLogDrainService.live({
            owner: 'worker-1',
        })
        const context = Context.empty().pipe(
            Context.add(RuntimeAppLogDrainRepository, repo),
            Context.add(RuntimeAppLogDrainPort, port)
        )
        const bounded = await Effect.runPromise(
            service
                .runOnce({ now: NOW, batchSize: 1 })
                .pipe(Effect.provide(context))
        )
        expect(bounded).toMatchObject({ scanned: 1, enqueued: 1 })
        expect(recorded).toHaveLength(1)

        repo.state.leaseOwner = 'other-worker'
        repo.state.leaseExpiresAt = new Date(NOW.getTime() + 60_000)
        const held = await Effect.runPromise(
            service
                .runOnce({ now: NOW, owner: 'worker-1' })
                .pipe(Effect.provide(context))
        )
        expect(held).toMatchObject({ status: 'skipped', reason: 'lease_held' })
    })
})

describe('RuntimeAppLogDrainWorker', () => {
    it('skips disabled config and ticks through the service when enabled', async () => {
        const disabled = new RuntimeAppLogDrainWorker.live({
            env: { RUNTIME_APP_LOG_DRAIN_ENABLED: 'false' },
        })
        const disabledContext = Context.empty().pipe(
            Context.add(RuntimeAppLogDrainRepository, new FakeRepository()),
            Context.add(
                RuntimeAppLogDrainService,
                new RuntimeAppLogDrainService.live({ owner: 'worker-1' })
            )
        )
        const disabledResult = await Effect.runPromise(
            disabled.tick({ now: NOW }).pipe(Effect.provide(disabledContext))
        )
        expect(disabledResult).toMatchObject({
            skipped: true,
            reason: 'disabled',
        })

        const repo = new FakeRepository([row()])
        const { port } = fakePort()
        const worker = new RuntimeAppLogDrainWorker.live({
            env: { RUNTIME_APP_LOG_DRAIN_BATCH_SIZE: '5' },
            workerId: 'worker-1',
        })
        const service = new RuntimeAppLogDrainService.live({
            owner: 'worker-1',
        })
        const context = Context.empty().pipe(
            Context.add(RuntimeAppLogDrainRepository, repo),
            Context.add(RuntimeAppLogDrainPort, port),
            Context.add(RuntimeAppLogDrainService, service)
        )
        const result = await Effect.runPromise(
            worker
                .tick({ now: NOW })
                .pipe(Effect.provide(context))
        )
        expect(result.ran).toBe(true)
        expect(result.result?.status).toBe('succeeded')
    })
})

describe('app log drain payload extensions', () => {
    const destination = (
        kind: LogDrainDestination['kind']
    ): LogDrainDestination => ({
        id: 'drain-1',
        name: 'Drain',
        kind,
        url: 'https://logs.example.com/ingest',
        enabled: true,
        headers: { 'X-Scope-OrgID': 'tenant' },
        token: 'drain-token-secret',
        filters: normalizeLogDrainFilter(null),
        batchSize: 100,
        flushIntervalMs: 5_000,
        createdAt: NOW,
        updatedAt: NOW,
    })

    it('carries source, stream, fields and trace additively with redaction in webhook JSON', () => {
        const payload = buildLogDrainPayload(
            'webhook',
            destination('webhook'),
            [
                toAppLogDrainRecord(
                    row({
                        fields: {
                            route: '/orders',
                            api_key: 'sk-secret-value',
                            nested: { token: 'abc' },
                        },
                        message: 'slow query password=hunter2',
                    })
                ),
            ]
        )
        const body = JSON.parse(payload.body) as {
            records: {
                source?: string
                stream?: string
                fields?: Record<string, unknown>
                traceId?: string
                traceparent?: string
                organizationId?: string
            }[]
        }
        expect(body.records[0]).toMatchObject({
            source: 'emit',
            stream: 'stdout',
            traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
            traceparent:
                '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
            organizationId: '44444444-4444-4444-8444-444444444444',
            fields: { route: '/orders', nested: {} },
        })
        expect(payload.body).not.toContain('hunter2')
        expect(payload.body).not.toContain('sk-secret-value')
        expect(payload.body).not.toContain('drain-token-secret')
    })

    it('carries metadata and safe attributes in Loki and OTLP payloads', () => {
        const record = toAppLogDrainRecord(row())
        const loki = JSON.parse(
            buildLogDrainPayload('loki', destination('loki'), [record]).body
        ) as {
            streams: {
                values: [string, string, Record<string, string>][]
            }[]
        }
        const metadata = loki.streams[0]?.values[0]?.[2]
        expect(metadata).toMatchObject({
            source: 'emit',
            stream: 'stdout',
            trace_id: '4bf92f3577b34da6a3ce929d0e0e4736',
            organization_id: '44444444-4444-4444-8444-444444444444',
        })
        expect(metadata?.fields).not.toContain('hunter2')

        const otlp = JSON.parse(
            buildLogDrainPayload('otlp', destination('otlp'), [record]).body
        ) as {
            resourceLogs: {
                scopeLogs: {
                    logRecords: {
                        attributes: {
                            key: string
                            value: { stringValue: string }
                        }[]
                    }[]
                }[]
            }[]
        }
        const attributes =
            otlp.resourceLogs[0]?.scopeLogs[0]?.logRecords[0]?.attributes ?? []
        const keys = attributes.map((attribute) => attribute.key)
        expect(keys).toEqual(
            expect.arrayContaining([
                'log.source',
                'log.stream',
                'trace.id',
                'log.traceparent',
                'organization.id',
                'log.fields.route',
            ])
        )
        expect(JSON.stringify(otlp)).not.toContain('hunter2')
    })
})
